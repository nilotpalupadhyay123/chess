import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { getFirebaseBundle, stripUndefined } from './firebaseApp';
export { stripUndefined };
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

export async function saveFirestoreConfig(cfg: Partial<TournamentRuntimeConfig>): Promise<{ ok: boolean; error?: string }> {
  const bundle = getFirebaseBundle();
  if (!bundle?.firestore) return { ok: true };
  try {
    const clean = stripUndefined({
      ...cfg,
      ...(Array.isArray(cfg.hostEmails)
        ? { hostEmails: Array.from(new Set(cfg.hostEmails.map(normalizeEmail).filter(Boolean))) }
        : {}),
      updatedAt: Date.now(),
    });
    await setDoc(doc(bundle.firestore, 'config', 'tournament'), clean, { merge: true });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to save Firestore config.' };
  }
}

/**
 * Subscribe to Firestore `bans`:
 * - Hosts subscribe to the full `bans` collection.
 * - Non-hosts subscribe ONLY to their own `bans/{emailKey}` and `bannedUids/{uid}` docs
 *   so Firestore security rules never reject the listener with permission-denied!
 */
export function subscribeFirestoreBans(
  cb: (bans: Record<string, BanRecord>) => void,
  viewer?: { email?: string | null; uid?: string | null; isHost?: boolean }
): () => void {
  const bundle = getFirebaseBundle();
  if (!bundle?.firestore) return () => {};

  if (viewer?.isHost) {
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

  const emailKey = viewer?.email ? emailToDocKey(viewer.email) : '';
  const uid = viewer?.uid || '';
  if (!emailKey && !uid) {
    cb({});
    return () => {};
  }

  const merged: Record<string, BanRecord> = {};
  const emit = () => cb({ ...merged });
  const unsubs: Array<() => void> = [];

  if (emailKey) {
    unsubs.push(
      onSnapshot(
        doc(bundle.firestore, 'bans', emailKey),
        (snap) => {
          if (snap.exists()) merged[snap.id] = snap.data() as BanRecord;
          else delete merged[emailKey];
          emit();
        },
        () => {}
      )
    );
  }

  if (uid) {
    unsubs.push(
      onSnapshot(
        doc(bundle.firestore, 'bannedUids', uid),
        (snap) => {
          if (snap.exists()) merged[`uid_${uid}`] = snap.data() as BanRecord;
          else delete merged[`uid_${uid}`];
          emit();
        },
        () => {}
      )
    );
  }

  return () => {
    for (const u of unsubs) u();
  };
}

export async function persistBanToFirestore(ban: BanRecord): Promise<{ ok: boolean; error?: string }> {
  const bundle = getFirebaseBundle();
  if (!bundle?.firestore || !ban) return { ok: true };
  const emailKey = emailToDocKey(ban.email || ban.id || '');
  if (!emailKey && !ban.uid) return { ok: true };
  const payload = stripUndefined<BanRecord>({
    ...ban,
    id: emailKey || ban.id,
    email: normalizeEmail(ban.email),
    updatedAt: Date.now(),
  });
  try {
    const batch = writeBatch(bundle.firestore);
    if (emailKey) {
      batch.set(doc(bundle.firestore, 'bans', emailKey), payload, { merge: true });
    }
    if (ban.uid) {
      batch.set(doc(bundle.firestore, 'bannedUids', ban.uid), payload, { merge: true });
    }
    await batch.commit();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to save Firestore ban record.' };
  }
}

export async function removeBanFromFirestore(email: string, uid?: string | null): Promise<{ ok: boolean; error?: string }> {
  const bundle = getFirebaseBundle();
  if (!bundle?.firestore) return { ok: true };
  const emailKey = emailToDocKey(email || '');
  if (!emailKey && !uid) return { ok: true };
  try {
    const batch = writeBatch(bundle.firestore);
    if (emailKey) {
      batch.delete(doc(bundle.firestore, 'bans', emailKey));
    }
    if (uid) {
      batch.delete(doc(bundle.firestore, 'bannedUids', uid));
    }
    await batch.commit();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to remove Firestore ban record.' };
  }
}

/**
 * Subscribe to Firestore `roster` collection (publicly readable backup/mirror of tournament players).
 */
export function subscribeFirestoreRoster(
  cb: (players: Player[]) => void
): () => void {
  const bundle = getFirebaseBundle();
  if (!bundle?.firestore) return () => {};
  return onSnapshot(
    collection(bundle.firestore, 'roster'),
    (snap) => {
      const out: Player[] = [];
      snap.forEach((d) => {
        const data = d.data() as Partial<Player>;
        const email = normalizeEmail(data.email);
        const name = String(data.name || '').trim();
        if (!email || !name) return;
        const eloNum = Number(data.elo);
        out.push({
          id: String(data.id || `p_${emailToDocKey(email)}`.slice(0, 48)),
          name,
          email,
          uid: data.uid || null,
          className: String(data.className || 'Open').trim(),
          elo: Number.isFinite(eloNum) && eloNum >= 100 ? Math.min(3500, Math.round(eloNum)) : 1000,
          entryTier: data.entryTier === 'PAID' ? 'PAID' : 'FREE',
          paymentRef: String(data.paymentRef || '').trim(),
          seed: Number(data.seed) || 0,
          avatarColor: String(data.avatarColor || '#2563eb'),
          initials: String(data.initials || name.slice(0, 2).toUpperCase()),
          disciplineStatus: data.disciplineStatus || 'active',
          disciplineReason: data.disciplineReason,
          disciplineAt: data.disciplineAt,
          warningsCount: Number(data.warningsCount) || 0,
          suspicionScore: Number(data.suspicionScore) || 0,
          trustClearedAt: Number(data.trustClearedAt) || undefined,
          eliminated: Boolean(data.eliminated),
          registeredAt: Number(data.registeredAt) || undefined,
          syncedFromSheet: Boolean(data.syncedFromSheet),
        });
      });
      cb(out);
    },
    () => {}
  );
}

/**
 * Mirror verified tournament roster to Firestore `roster/{emailKey}` so Firestore security rules,
 * public visitors, and external tools stay synchronized with RTDB.
 */
export async function syncRosterToFirestore(players: Player[]): Promise<{ ok: boolean; error?: string }> {
  const bundle = getFirebaseBundle();
  if (!bundle?.firestore || players.length === 0) return { ok: true };
  try {
    for (let i = 0; i < players.length; i += 400) {
      const batch = writeBatch(bundle.firestore);
      for (const p of players.slice(i, i + 400)) {
        const key = emailToDocKey(p.email || p.id);
        batch.set(
          doc(bundle.firestore, 'roster', key),
          stripUndefined({
            id: p.id,
            name: p.name,
            email: normalizeEmail(p.email),
            uid: p.uid || null,
            className: p.className,
            elo: p.elo,
            entryTier: p.entryTier,
            paymentRef: p.paymentRef || '',
            seed: p.seed,
            avatarColor: p.avatarColor || '#2563eb',
            initials: p.initials || p.name.slice(0, 2).toUpperCase(),
            disciplineStatus: p.disciplineStatus || 'active',
            disciplineReason: p.disciplineReason || '',
            warningsCount: p.warningsCount || 0,
            suspicionScore: p.suspicionScore || 0,
            trustClearedAt: p.trustClearedAt || undefined,
            eliminated: Boolean(p.eliminated),
            syncedFromSheet: Boolean(p.syncedFromSheet),
            updatedAt: Date.now(),
          }),
          { merge: true }
        );
      }
      await batch.commit();
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to sync Firestore roster.' };
  }
}

export async function removePlayerFromFirestoreRoster(email: string): Promise<{ ok: boolean; error?: string }> {
  const bundle = getFirebaseBundle();
  if (!bundle?.firestore) return { ok: true };
  const key = emailToDocKey(email || '');
  if (!key) return { ok: true };
  try {
    await deleteDoc(doc(bundle.firestore, 'roster', key));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to delete player from Firestore roster.' };
  }
}

/**
 * Deletes orphaned documents in Firestore `roster` whose doc ID and normalized email key
 * are not present in `keepEmailKeys` (e.g. legacy duplicates removed from RTDB/Sheets).
 */
export async function pruneOrphanedFirestoreRoster(
  keepEmailKeys: Set<string>
): Promise<{ deleted: number; error?: string }> {
  const bundle = getFirebaseBundle();
  if (!bundle?.firestore) return { deleted: 0 };
  try {
    const snap = await getDocs(collection(bundle.firestore, 'roster'));
    const toDelete = snap.docs.filter((d) => {
      const data = d.data() as Partial<Player>;
      const docEmailKey = emailToDocKey(String(data.email || ''));
      if (keepEmailKeys.has(d.id)) return false;
      if (docEmailKey && keepEmailKeys.has(docEmailKey)) return false;
      return true;
    });
    if (toDelete.length === 0) return { deleted: 0 };

    for (let i = 0; i < toDelete.length; i += 400) {
      const batch = writeBatch(bundle.firestore);
      for (const d of toDelete.slice(i, i + 400)) {
        batch.delete(doc(bundle.firestore, 'roster', d.id));
      }
      await batch.commit();
    }
    return { deleted: toDelete.length };
  } catch (err) {
    return {
      deleted: 0,
      error: err instanceof Error ? err.message : 'Failed to prune orphaned Firestore roster documents.',
    };
  }
}

export async function persistBrilliancyToFirestore(award: BrilliantMoveAward): Promise<{ ok: boolean; error?: string }> {
  const bundle = getFirebaseBundle();
  if (!bundle?.firestore) return { ok: true };
  try {
    await setDoc(doc(bundle.firestore, 'brilliancies', award.id), stripUndefined(award), { merge: true });
    return { ok: true };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Failed to persist brilliancy award.';
    console.warn('Firestore brilliancy save failed:', error);
    return { ok: false, error };
  }
}

export async function deleteBrilliancyFromFirestore(awardId: string): Promise<{ ok: boolean; error?: string }> {
  const bundle = getFirebaseBundle();
  if (!bundle?.firestore) return { ok: true };
  try {
    await deleteDoc(doc(bundle.firestore, 'brilliancies', awardId));
    return { ok: true };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Failed to delete brilliancy award.';
    console.warn('Firestore brilliancy delete failed:', error);
    return { ok: false, error };
  }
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
