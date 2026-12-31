import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import { Auth, getAuth } from 'firebase/auth';
import { Database, getDatabase } from 'firebase/database';
import { Firestore, getFirestore } from 'firebase/firestore';
import { getSavedFirebaseConfig } from '../config/tournamentConfig';
import { FirebaseConfigJson } from '../types/tournament';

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
