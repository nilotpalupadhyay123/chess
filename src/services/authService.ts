import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as fbSignOut,
  updateProfile,
} from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import { getFirebaseBundle } from './firebaseApp';
import { normalizeEmail } from '../config/tournamentConfig';
import { AuthenticatedUser } from '../types/tournament';

const LS_LOCAL_USER = 'nyca27_local_auth_user_v1';

export function isFirebaseAuthAvailable(): boolean {
  return Boolean(getFirebaseBundle()?.auth);
}

export function subscribeAuthState(cb: (user: AuthenticatedUser | null) => void): () => void {
  const bundle = getFirebaseBundle();
  if (bundle?.auth) {
    const emitFirebaseUser = (fbUser: typeof bundle.auth.currentUser) => {
      if (!fbUser || !fbUser.email) {
        cb(null);
        return;
      }
      const user: AuthenticatedUser = {
        uid: fbUser.uid,
        email: normalizeEmail(fbUser.email),
        displayName: fbUser.displayName || fbUser.email.split('@')[0],
        photoURL: fbUser.photoURL,
        provider: fbUser.providerData.some((p) => p.providerId === 'google.com')
          ? 'google'
          : 'password',
      };
      // Keep user profile doc updated in Firestore
      if (bundle.firestore) {
        setDoc(
          doc(bundle.firestore, 'users', fbUser.uid),
          {
            uid: user.uid,
            email: user.email,
            displayName: user.displayName,
            photoURL: user.photoURL || null,
            provider: user.provider,
            lastSeenAt: Date.now(),
          },
          { merge: true }
        ).catch(() => {});
      }
      cb(user);
    };
    const onProfileUpdated = () => emitFirebaseUser(bundle.auth!.currentUser);
    window.addEventListener('nyca-auth-profile-updated', onProfileUpdated);
    const unsub = onAuthStateChanged(bundle.auth, emitFirebaseUser);
    return () => {
      window.removeEventListener('nyca-auth-profile-updated', onProfileUpdated);
      unsub();
    };
  }

  // Local Demo fallback auth observer (only active when Firebase is not configured)
  const readLocal = (): AuthenticatedUser | null => {
    try {
      const raw = localStorage.getItem(LS_LOCAL_USER);
      return raw ? (JSON.parse(raw) as AuthenticatedUser) : null;
    } catch {
      return null;
    }
  };
  cb(readLocal());

  const onLocalChange = () => cb(readLocal());
  window.addEventListener('nyca-local-auth', onLocalChange);
  window.addEventListener('storage', onLocalChange);
  return () => {
    window.removeEventListener('nyca-local-auth', onLocalChange);
    window.removeEventListener('storage', onLocalChange);
  };
}

function humanAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password.';
    case 'auth/email-already-in-use':
      return 'An account already exists for this email. Try signing in instead.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/popup-closed-by-user':
      return 'Google Sign-In popup was closed before completing.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized in Firebase Auth → Settings → Authorized domains.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is disabled. Enable it in Firebase Console → Authentication → Sign-in method.';
    case 'auth/popup-blocked':
      return 'Popup blocked by browser. Allow popups or sign in with Email + Password.';
    default:
      return err instanceof Error ? err.message : 'Authentication failed.';
  }
}

export async function signInWithEmail(email: string, password: string): Promise<{ ok: boolean; error?: string }> {
  const bundle = getFirebaseBundle();
  const cleanEmail = normalizeEmail(email);
  if (!bundle?.auth) {
    // Local dev email-only fallback
    if (!cleanEmail || !cleanEmail.includes('@')) {
      return { ok: false, error: 'Enter a valid email address.' };
    }
    const localUser: AuthenticatedUser = {
      uid: `local_${cleanEmail.replace(/[^a-z0-9]/g, '_')}`,
      email: cleanEmail,
      displayName: cleanEmail.split('@')[0],
      provider: 'local',
    };
    try {
      localStorage.setItem(LS_LOCAL_USER, JSON.stringify(localUser));
    } catch {
      return { ok: false, error: 'Browser storage is blocked or full.' };
    }
    window.dispatchEvent(new Event('nyca-local-auth'));
    return { ok: true };
  }

  try {
    await signInWithEmailAndPassword(bundle.auth, cleanEmail, password);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: humanAuthError(err) };
  }
}

export async function registerWithEmail(
  email: string,
  password: string,
  displayName: string
): Promise<{ ok: boolean; error?: string }> {
  const bundle = getFirebaseBundle();
  const cleanEmail = normalizeEmail(email);
  const cleanName = displayName.trim() || cleanEmail.split('@')[0];

  if (!bundle?.auth) {
    if (!cleanEmail || !cleanEmail.includes('@')) {
      return { ok: false, error: 'Enter a valid email address.' };
    }
    const localUser: AuthenticatedUser = {
      uid: `local_${cleanEmail.replace(/[^a-z0-9]/g, '_')}`,
      email: cleanEmail,
      displayName: cleanName,
      provider: 'local',
    };
    try {
      localStorage.setItem(LS_LOCAL_USER, JSON.stringify(localUser));
    } catch {
      return { ok: false, error: 'Browser storage is blocked or full.' };
    }
    window.dispatchEvent(new Event('nyca-local-auth'));
    return { ok: true };
  }

  try {
    const cred = await createUserWithEmailAndPassword(bundle.auth, cleanEmail, password);
    if (cleanName) {
      await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
      window.dispatchEvent(new Event('nyca-auth-profile-updated'));
      if (bundle.firestore) {
        await setDoc(
          doc(bundle.firestore, 'users', cred.user.uid),
          { displayName: cleanName, email: cleanEmail, uid: cred.user.uid, lastSeenAt: Date.now() },
          { merge: true }
        ).catch(() => {});
      }
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: humanAuthError(err) };
  }
}

export async function signInWithGoogle(): Promise<{ ok: boolean; error?: string }> {
  const bundle = getFirebaseBundle();
  if (!bundle?.auth) {
    return {
      ok: false,
      error: 'Connect Firebase first (Cloud Setup) to enable Google Sign-In.',
    };
  }
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    await signInWithPopup(bundle.auth, provider);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: humanAuthError(err) };
  }
}

export async function resetUserPassword(email: string): Promise<{ ok: boolean; error?: string }> {
  const bundle = getFirebaseBundle();
  if (!bundle?.auth) {
    return { ok: false, error: 'Password reset requires Firebase Authentication.' };
  }
  try {
    await sendPasswordResetEmail(bundle.auth, normalizeEmail(email));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: humanAuthError(err) };
  }
}

export async function signOutUser(): Promise<void> {
  const bundle = getFirebaseBundle();
  if (bundle?.auth) {
    await fbSignOut(bundle.auth).catch(() => {});
  }
  try {
    localStorage.removeItem(LS_LOCAL_USER);
    window.dispatchEvent(new Event('nyca-local-auth'));
  } catch {
    // ignore
  }
}
