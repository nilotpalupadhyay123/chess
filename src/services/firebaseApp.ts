import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import { Auth, getAuth } from 'firebase/auth';
import { Database, DatabaseReference, getDatabase, onValue, runTransaction } from 'firebase/database';
import { Firestore, getFirestore } from 'firebase/firestore';
import { getSavedFirebaseConfig } from '../config/tournamentConfig';
import { FirebaseConfigJson } from '../types/tournament';

export function stripUndefined<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(message));
    }, ms);
    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Hydrates `nodeRef` via an active `onValue` listener before calling `runTransaction`
 * and keeps the listener attached until the transaction completes.
 * Fixes Firebase RTDB JS SDK passing `null` on a cold cache (even right after `get()`),
 * which otherwise aborts transactions falsely with "not found".
 * Also enforces a hard timeout so slow/stalled connections fail fast instead of freezing UI.
 */
export async function runSafeRtdbTransaction<T>(
  nodeRef: DatabaseReference,
  updater: (current: T) => { value?: T; error?: string },
  notFoundError: string,
  timeoutMs = 15_000
): Promise<{ ok: boolean; error?: string; value?: T }> {
  const listener: { unsub: (() => void) | null } = { unsub: null };
  let errorMsg: string | undefined;
  let committed = false;

  try {
    const hydrated = await new Promise<{ exists: boolean; value: T | null }>((resolve, reject) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('Timed out connecting to Firebase Realtime Database.'));
      }, Math.min(timeoutMs, 10_000));
      listener.unsub = onValue(
        nodeRef,
        (snap) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve({ exists: snap.exists(), value: snap.val() as T | null });
        },
        (err) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          reject(err);
        }
      );
    });

    if (!hydrated.exists || hydrated.value === null) {
      return { ok: false, error: notFoundError };
    }

    const tx = await withTimeout(
      runTransaction(
        nodeRef,
        (raw: T | null) => {
          if (raw === null) {
            errorMsg = notFoundError;
            committed = false;
            return undefined; // Never delete the node by returning null
          }
          const res = updater(raw);
          if (res.error !== undefined || res.value === undefined) {
            errorMsg = res.error || 'Update rejected.';
            committed = false;
            return undefined;
          }
          committed = true;
          return stripUndefined(res.value);
        },
        { applyLocally: false }
      ),
      timeoutMs,
      'Database update timed out — check your internet connection and retry.'
    );

    if (!committed || !tx.committed) {
      return { ok: false, error: errorMsg || 'Update rejected by database.' };
    }
    return { ok: true, value: tx.snapshot.val() as T };
  } finally {
    if (listener.unsub) listener.unsub();
  }
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Database | null = null;
let cachedFs: Firestore | null = null;

export function getFirebaseBundle(explicitCfg?: FirebaseConfigJson | null): {
  app: FirebaseApp;
  auth: Auth;
  rtdb: Database | null;
  firestore: Firestore;
} | null {
  const cfg = explicitCfg || getSavedFirebaseConfig();
  if (!cfg || !cfg.apiKey) return null;

  try {
    if (!cachedApp) {
      cachedApp = getApps()[0] || initializeApp(cfg);
    }
    if (!cachedAuth) {
      cachedAuth = getAuth(cachedApp);
    }
    if (!cachedDb && cfg.databaseURL) {
      try {
        cachedDb = getDatabase(cachedApp);
      } catch {
        cachedDb = null;
      }
    }
    if (!cachedFs) {
      cachedFs = getFirestore(cachedApp);
    }
  } catch (err) {
    console.warn('Firebase initialization failed; falling back to local mode:', err);
    return null;
  }

  return {
    app: cachedApp,
    auth: cachedAuth,
    rtdb: cachedDb,
    firestore: cachedFs,
  };
}
