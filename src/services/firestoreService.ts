import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { getFirebaseBundle } from './firebaseApp';
import { emailToDocKey, normalizeEmail } from '../config/tournamentConfig';
import {
  BanRecord,
  BrilliantMoveAward,
  Player,
  Tournament,
  TournamentRuntimeConfig,
} from '../types/tournament';

export function isFirestoreAvailable(): boolean {
  return Boolean(getFirebaseBundle()?.firestore);
}

/**
 * Subscribe to central tournament config stored in Firestore: `config/tournament`.
 */
export function subscribeFirestoreConfig(
  cb: (cfg: Partial<TournamentRuntimeConfig> | null) => void
): () => void {
  const bundle = getFirebaseBundle();
  if (!bundle?.firestore) return () => {};
  return onSnapshot(
    doc(bundle.firestore, 'config', 'tournament'),
    (snap) => {
      cb(snap.exists() ? (snap.data() as Partial<TournamentRuntimeConfig>) : null);
    },
    () => {
      // Ignore permission/offline noise silently in console
    }
  );
}

export async function saveFirestoreConfig(cfg: Partial<TournamentRuntimeConfig>): Promise<void> {
  const bundle = getFirebaseBundle();
  if (!bundle?.firestore) return;
  await setDoc(
    doc(bundle.firestore, 'config', 'tournament'),
    { ...cfg, updatedAt: Date.now() },
    { merge: true }
  );
}

/**
 * Subscribe to Firestore `bans` collection (tied to both email key and UID).
 */
export function subscribeFirestoreBans(
  cb: (bans: Record<string, BanRecord>) => void
): () => void {
  const bundle = getFirebaseBundle();
  if (!bundle?.firestore) return () => {};
  return onSnapshot(
    collection(bundle.firestore, 'bans'),
    (snap) => {
      const out: Record<string, BanRecord> = {};
      snap.forEach((d) => {
        out[d.id] = d.data() as BanRecord;
      });
      cb(out);
    },
    () => {}
  );
}

export async function persistBanToFirestore(ban: BanRecord): Promise<void> {
  const bundle = getFirebaseBundle();
  if (!bundle?.firestore) return;
  const emailKey = emailToDocKey(ban.email || ban.id);
  const payload: BanRecord = {
    ...ban,
    id: emailKey,
    email: normalizeEmail(ban.email),
    updatedAt: Date.now(),
  };
  await setDoc(doc(bundle.firestore, 'bans', emailKey), payload, { merge: true });
  if (ban.uid) {
    await setDoc(doc(bundle.firestore, 'bannedUids', ban.uid), payload, { merge: true });
  }
}

export async function removeBanFromFirestore(email: string, uid?: string | null): Promise<void> {
  const bundle = getFirebaseBundle();
  if (!bundle?.firestore) return;
  const emailKey = emailToDocKey(email);
  await deleteDoc(doc(bundle.firestore, 'bans', emailKey)).catch(() => {});
  if (uid) {
    await deleteDoc(doc(bundle.firestore, 'bannedUids', uid)).catch(() => {});
  }
}

/**
 * Mirror verified tournament roster to Firestore `roster/{emailKey}` so Firestore security rules
 * and external tools stay synchronized with RTDB.
 */
export async function syncRosterToFirestore(players: Player[]): Promise<void> {
  const bundle = getFirebaseBundle();
  if (!bundle?.firestore || players.length === 0) return;
  const batch = writeBatch(bundle.firestore);
  for (const p of players) {
    const key = emailToDocKey(p.email || p.id);
    batch.set(
      doc(bundle.firestore, 'roster', key),
      {
        id: p.id,
        name: p.name,
        email: normalizeEmail(p.email),
        uid: p.uid || null,
        className: p.className,
        elo: p.elo,
        entryTier: p.entryTier,
        paymentRef: p.paymentRef || '',
        seed: p.seed,
        disciplineStatus: p.disciplineStatus || 'active',
        updatedAt: Date.now(),
      },
      { merge: true }
    );
  }
  await batch.commit().catch(() => {});
}

export async function persistBrilliancyToFirestore(award: BrilliantMoveAward): Promise<void> {
  const bundle = getFirebaseBundle();
  if (!bundle?.firestore) return;
  await setDoc(doc(bundle.firestore, 'brilliancies', award.id), award, { merge: true }).catch(() => {});
}

export async function deleteBrilliancyFromFirestore(awardId: string): Promise<void> {
  const bundle = getFirebaseBundle();
  if (!bundle?.firestore) return;
  await deleteDoc(doc(bundle.firestore, 'brilliancies', awardId)).catch(() => {});
}

/**
 * Helper to check if a user (by uid OR email) is banned or suspended in either Firestore bans map or tournament bans.
 */
export function findUserBanRecord(
  email: string | null | undefined,
  uid: string | null | undefined,
  firestoreBans: Record<string, BanRecord>,
  tournament?: Tournament | null
): BanRecord | null {
  const normEmail = normalizeEmail(email);
  const emailKey = normEmail ? emailToDocKey(normEmail) : '';

  const candidates = [
    ...Object.values(firestoreBans || {}),
    ...Object.values(tournament?.bans || {}),
  ];

  // Priority: banned > suspended > warned
  const matching = candidates.filter(
    (b) =>
      (normEmail && normalizeEmail(b.email) === normEmail) ||
      (emailKey && b.id === emailKey) ||
      (uid && b.uid === uid)
  );
  if (matching.length === 0) return null;

  const banned = matching.find((b) => b.status === 'banned');
  if (banned) return banned;
  const suspended = matching.find((b) => b.status === 'suspended');
  if (suspended) return suspended;
  return matching.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
}
