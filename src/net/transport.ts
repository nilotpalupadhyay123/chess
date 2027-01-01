import {
  Database,
  onChildAdded,
  onValue,
  push,
  query,
  ref,
  runTransaction,
  set,
  update,
  limitToLast,
} from 'firebase/database';
import {
  ActionActor,
  HOST_ONLY_ACTIONS,
  SINGLE_MATCH_SCOPED_ACTIONS,
  TournamentAction,
  applySingleMatchAction,
  applyTournamentAction,
} from '../chess/actions';
import { uid } from '../chess/bracket';
import { HOST_IGNORED_INTEGRITY_TYPES, getSuspicionDeltaForEvent } from '../chess/scoring';
import {
  getModePreference,
  getSavedFirebaseConfig,
  getSavedWsUrl,
  isHostEmail,
  normalizeEmail,
} from '../config/tournamentConfig';
import { getFirebaseBundle, runSafeRtdbTransaction, stripUndefined, withTimeout } from '../services/firebaseApp';
import {
  ChatMessage,
  FirebaseConfigJson,
  MatchGame,
  ProctorSnapshotFrame,
  ReactionBurst,
  Tournament,
  TransportMode,
  WebRTCSignal,
} from '../types/tournament';

const LS_TOURNAMENTS = 'nyca27_tournaments_v1';
const LS_SNAPSHOTS = 'nyca27_snapshots_v1';

export interface TransportCallbacks {
  onTournament: (t: Tournament | null) => void;
  onChat: (msg: ChatMessage) => void;
  onReaction: (rx: ReactionBurst) => void;
  onSignal: (sig: WebRTCSignal) => void;
  onSnapshot?: (frame: ProctorSnapshotFrame) => void;
  onError?: (err: string) => void;
  onConnectedChange?: (connected: boolean) => void;
}

export interface TournamentTransport {
  mode: TransportMode;
  getServerNow: () => number;
  createTournament: (t: Tournament) => Promise<void>;
  ensureTournamentExists: (t: Tournament) => Promise<{ created: boolean; error?: string }>;
  subscribeTournament: (code: string, cb: TransportCallbacks) => () => void;
  dispatchAction: (
    code: string,
    action: TournamentAction,
    actor?: ActionActor
  ) => Promise<{ ok: boolean; error?: string; tournament?: Tournament }>;
  sendChat: (code: string, msg: Omit<ChatMessage, 'id' | 'timestamp'>) => void;
  sendReaction: (code: string, rx: Omit<ReactionBurst, 'id' | 'timestamp'>) => void;
  sendSignal: (code: string, sig: Omit<WebRTCSignal, 'id' | 'timestamp'>) => void;
  publishProctorSnapshot: (code: string, frame: Omit<ProctorSnapshotFrame, 'updatedAt'>) => void;
  subscribeProctorSnapshots: (
    code: string,
    matchId: string,
    cb: (frames: Record<string, ProctorSnapshotFrame>) => void
  ) => () => void;
}

function toDenseArray<T>(raw: unknown): T[] {
  if (!raw) return [];
  return (Array.isArray(raw) ? raw : Object.values(raw as Record<string, T>)).filter(Boolean) as T[];
}

function normalizeMatch(m: MatchGame): MatchGame {
  m.moves = toDenseArray(m.moves);
  m.integrityEvents = toDenseArray(m.integrityEvents);
  m.previousGames = toDenseArray(m.previousGames);
  m.stage = m.stage || 'league';
  m.whiteBaseMs = m.whiteBaseMs ?? m.timeControl?.baseMs ?? 600_000;
  m.whiteIncrementMs = m.whiteIncrementMs ?? m.timeControl?.incrementMs ?? 3_000;
  m.blackBaseMs = m.blackBaseMs ?? m.timeControl?.baseMs ?? 600_000;
  m.blackIncrementMs = m.blackIncrementMs ?? m.timeControl?.incrementMs ?? 3_000;
  return m;
}

function normalizeTournamentArrays(val: Tournament): Tournament {
  val.players = toDenseArray(val.players);
  val.hostEmails = toDenseArray<string>(val.hostEmails)
    .map((e) => normalizeEmail(String(e)))
    .filter(Boolean);
  val.matches = val.matches || {};
  for (const [k, m] of Object.entries(val.matches)) {
    if (!m) {
      delete val.matches[k];
      continue;
    }
    normalizeMatch(m);
  }
  val.proctorStatuses = val.proctorStatuses || {};
  val.bans = val.bans || {};
  val.removedEmails = val.removedEmails || {};
  // Default takebacks ON when unset on legacy tournament documents
  if (val.allowTakebacks === undefined) val.allowTakebacks = true;
  val.defaultTimeControl = val.defaultTimeControl || {
    id: '10+3',
    label: '10 | 3',
    category: 'Rapid',
    baseMs: 600_000,
    incrementMs: 3_000,
  };
  return val;
}

// ---------- 1. LOCAL DEMO TRANSPORT (BroadcastChannel + localStorage) ----------

function readLocalStore(): Record<string, Tournament> {
  try {
    const raw = localStorage.getItem(LS_TOURNAMENTS);
    return raw ? (JSON.parse(raw) as Record<string, Tournament>) : {};
  } catch {
    return {};
  }
}

function writeLocalStore(map: Record<string, Tournament>) {
  try {
    localStorage.setItem(LS_TOURNAMENTS, JSON.stringify(map));
  } catch {
    // ignore quota
  }
}

function readLocalSnapshots(): Record<string, ProctorSnapshotFrame> {
  try {
    const raw = localStorage.getItem(LS_SNAPSHOTS);
    return raw ? (JSON.parse(raw) as Record<string, ProctorSnapshotFrame>) : {};
  } catch {
    return {};
  }
}

function createLocalTransport(): TournamentTransport {
  const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('nyca27-arena-v1') : null;

  return {
    mode: 'local',
    getServerNow: () => Date.now(),

    async createTournament(t) {
      const store = readLocalStore();
      store[t.code.toUpperCase()] = t;
      writeLocalStore(store);
      bc?.postMessage({ kind: 'tournament', code: t.code.toUpperCase(), tournament: t });
    },

    async ensureTournamentExists(t) {
      const code = t.code.toUpperCase();
      const store = readLocalStore();
      if (store[code]) return { created: false };
      store[code] = t;
      writeLocalStore(store);
      bc?.postMessage({ kind: 'tournament', code, tournament: t });
      return { created: true };
    },

    subscribeTournament(rawCode, cb) {
      const code = rawCode.toUpperCase();
      const store = readLocalStore();
      cb.onTournament(store[code] ? normalizeTournamentArrays(store[code]) : null);
      cb.onConnectedChange?.(true);

      const onBc = (ev: MessageEvent) => {
        const data = ev.data;
        if (!data || data.code !== code) return;
        if (data.kind === 'tournament') cb.onTournament(normalizeTournamentArrays(data.tournament));
        else if (data.kind === 'chat') cb.onChat(data.payload);
        else if (data.kind === 'reaction') cb.onReaction(data.payload);
        else if (data.kind === 'signal') cb.onSignal(data.payload);
        else if (data.kind === 'snapshot') cb.onSnapshot?.(data.payload);
      };

      const onStorage = (ev: StorageEvent) => {
        if (ev.key !== LS_TOURNAMENTS || !ev.newValue) return;
        try {
          const parsed = JSON.parse(ev.newValue) as Record<string, Tournament>;
          if (parsed[code]) cb.onTournament(normalizeTournamentArrays(parsed[code]));
        } catch {
          // ignore
        }
      };

      bc?.addEventListener('message', onBc);
      window.addEventListener('storage', onStorage);

      return () => {
        bc?.removeEventListener('message', onBc);
        window.removeEventListener('storage', onStorage);
      };
    },

    async dispatchAction(rawCode, action, actor) {
      const code = rawCode.toUpperCase();
      const store = readLocalStore();
      const current = store[code];
      if (!current) return { ok: false, error: 'Tournament not initialized yet.' };
      if (HOST_ONLY_ACTIONS.has(action.type) && actor && actor.role !== 'host' && !isHostEmail(actor.email, current)) {
        return { ok: false, error: 'Host authorization required.' };
      }
      const res = applyTournamentAction(normalizeTournamentArrays(current), action, Date.now(), actor);
      if (res.error) return { ok: false, error: res.error };
      store[code] = res.tournament;
      writeLocalStore(store);
      bc?.postMessage({ kind: 'tournament', code, tournament: res.tournament });
      return { ok: true, tournament: res.tournament };
    },

    sendChat(rawCode, msg) {
      const code = rawCode.toUpperCase();
      const payload: ChatMessage = { ...msg, id: uid('msg'), timestamp: Date.now() };
      bc?.postMessage({ kind: 'chat', code, payload });
      window.dispatchEvent(new CustomEvent('nyca-local-echo', { detail: { kind: 'chat', code, payload } }));
    },

    sendReaction(rawCode, rx) {
      const code = rawCode.toUpperCase();
      const payload: ReactionBurst = { ...rx, id: uid('rx'), timestamp: Date.now() };
      bc?.postMessage({ kind: 'reaction', code, payload });
      window.dispatchEvent(new CustomEvent('nyca-local-echo', { detail: { kind: 'reaction', code, payload } }));
    },

    sendSignal(rawCode, sig) {
      const code = rawCode.toUpperCase();
      const payload: WebRTCSignal = { ...sig, id: uid('sig'), timestamp: Date.now() };
      bc?.postMessage({ kind: 'signal', code, payload });
    },

    publishProctorSnapshot(rawCode, frame) {
      const code = rawCode.toUpperCase();
      const payload: ProctorSnapshotFrame = { ...frame, updatedAt: Date.now() };
      const all = readLocalSnapshots();
      all[`${code}:${frame.matchId}:${frame.playerId}`] = payload;
      try {
        localStorage.setItem(LS_SNAPSHOTS, JSON.stringify(all));
      } catch {
        // ignore quota for local frames
      }
      bc?.postMessage({ kind: 'snapshot', code, payload });
      window.dispatchEvent(new CustomEvent('nyca-local-snapshot', { detail: { code, payload } }));
    },

    subscribeProctorSnapshots(rawCode, matchId, cb) {
      const code = rawCode.toUpperCase();
      const collect = () => {
        const all = readLocalSnapshots();
        const out: Record<string, ProctorSnapshotFrame> = {};
        const prefix = `${code}:${matchId}:`;
        for (const [k, v] of Object.entries(all)) {
          if (k.startsWith(prefix)) out[v.playerId] = v;
        }
        return out;
      };
      cb(collect());

      const map: Record<string, ProctorSnapshotFrame> = collect();
      const onBc = (ev: MessageEvent) => {
        const data = ev.data;
        if (data?.kind === 'snapshot' && data.code === code && data.payload?.matchId === matchId) {
          map[data.payload.playerId] = data.payload;
          cb({ ...map });
        }
      };
      const onLocal = (ev: Event) => {
        const d = (ev as CustomEvent).detail;
        if (d?.code === code && d.payload?.matchId === matchId) {
          map[d.payload.playerId] = d.payload;
          cb({ ...map });
        }
      };
      bc?.addEventListener('message', onBc);
      window.addEventListener('nyca-local-snapshot', onLocal);
      return () => {
        bc?.removeEventListener('message', onBc);
        window.removeEventListener('nyca-local-snapshot', onLocal);
      };
    },
  };
}

// ---------- 2. FIREBASE REALTIME DATABASE TRANSPORT (Auth + RTDB + Firestore ready) ----------

const INDEX_SYNC_ACTIONS = new Set<TournamentAction['type']>([
  'ADD_PLAYER',
  'SYNC_SHEET_PLAYERS',
  'REMOVE_PLAYER',
  'START_TOURNAMENT',
  'START_ROUND_PARALLEL',
  'BUILD_LEAGUE_SCHEDULE',
  'APPLY_OFFICIAL_FORMAT_CLOCKS',
  'SEED_PLAYOFFS',
  'RESET_ALL_MATCHES',
  'OPEN_MATCH',
]);

function createFirebaseTransport(cfg: FirebaseConfigJson): TournamentTransport {
  const bundle = getFirebaseBundle(cfg);
  if (!bundle?.rtdb) {
    throw new Error('Firebase Realtime Database URL is missing in firebaseConfig.');
  }
  const db: Database = bundle.rtdb;
  let serverOffsetMs = 0;
  const latestTournamentByCode = new Map<string, Tournament>();

  onValue(ref(db, '.info/serverTimeOffset'), (snap) => {
    const val = snap.val();
    if (typeof val === 'number') serverOffsetMs = val;
  });

  return {
    mode: 'firebase',
    getServerNow: () => Date.now() + serverOffsetMs,

    async createTournament(t) {
      const code = t.code.toUpperCase();
      await set(ref(db, `tournaments/${code}`), stripUndefined(t));
      await set(ref(db, `index/${code}`), stripUndefined({
        code,
        name: t.name,
        players: t.players.length,
        started: t.started,
        updatedAt: t.updatedAt,
      })).catch(() => {});
    },

    async ensureTournamentExists(t) {
      const code = t.code.toUpperCase();
      const cleanT = stripUndefined(t);
      const nodeRef = ref(db, `tournaments/${code}`);
      const listener: { unsub: (() => void) | null } = { unsub: null };
      try {
        // Hydrate via active onValue listener first so cold cache never falsely reads null
        const hydrated = await new Promise<{ exists: boolean }>((resolve, reject) => {
          let settled = false;
          const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            reject(new Error('Timed out connecting to Firebase Realtime Database.'));
          }, 10_000);
          listener.unsub = onValue(
            nodeRef,
            (snap) => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              resolve({ exists: snap.exists() });
            },
            (err) => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              reject(err);
            }
          );
        });

        if (hydrated.exists) {
          return { created: false };
        }

        // Atomic create-only-if-missing: NEVER overwrites an existing tournament document!
        const tx = await runTransaction(
          nodeRef,
          (currentRaw: Tournament | null) => {
            if (currentRaw !== null) {
              return undefined; // Already exists on server — abort safely!
            }
            return cleanT;
          },
          { applyLocally: false }
        );
        if (tx.committed) {
          await set(ref(db, `index/${code}`), stripUndefined({
            code,
            name: cleanT.name,
            players: cleanT.players.length,
            started: cleanT.started,
            updatedAt: cleanT.updatedAt,
          })).catch(() => {});
          return { created: true };
        }
        return { created: false };
      } catch (err) {
        return {
          created: false,
          error: err instanceof Error ? err.message : 'Failed to initialize tournament in Firebase.',
        };
      } finally {
        if (listener.unsub) listener.unsub();
      }
    },

    subscribeTournament(rawCode, cb) {
      const code = rawCode.toUpperCase();
      const unsubConn = onValue(ref(db, '.info/connected'), (snap) => {
        cb.onConnectedChange?.(Boolean(snap.val()));
      });

      const unsubT = onValue(
        ref(db, `tournaments/${code}`),
        (snap) => {
          const val = snap.val() as Tournament | null;
          if (val) {
            const norm = normalizeTournamentArrays(val);
            latestTournamentByCode.set(code, norm);
            cb.onTournament(norm);
          } else {
            latestTournamentByCode.delete(code);
            cb.onTournament(null);
          }
        },
        (err) => {
          cb.onError?.(err.message);
        }
      );

      const unsubChat = onChildAdded(
        query(ref(db, `chat/${code}`), limitToLast(50)),
        (snap) => {
          const msg = snap.val() as ChatMessage | null;
          if (msg) cb.onChat(msg);
        },
        () => {}
      );

      const unsubRx = onChildAdded(
        query(ref(db, `reactions/${code}`), limitToLast(20)),
        (snap) => {
          const rx = snap.val() as ReactionBurst | null;
          const cutoff = Date.now() + serverOffsetMs - 5000;
          if (rx && rx.timestamp >= cutoff) cb.onReaction(rx);
        },
        () => {}
      );

      // Only subscribe to signals when authenticated (database.rules.json requires auth != null for /signals)
      let unsubSig: (() => void) | null = null;
      const attachSignals = () => {
        if (unsubSig || !bundle.auth.currentUser) return;
        unsubSig = onChildAdded(
          query(ref(db, `signals/${code}`), limitToLast(60)),
          (snap) => {
            const sig = snap.val() as WebRTCSignal | null;
            const cutoff = Date.now() + serverOffsetMs - 20000;
            if (sig && sig.timestamp >= cutoff) cb.onSignal(sig);
          },
          () => {}
        );
      };
      attachSignals();
      const unsubAuthForSig = bundle.auth.onAuthStateChanged(() => {
        if (bundle.auth.currentUser) {
          attachSignals();
        } else if (unsubSig) {
          unsubSig();
          unsubSig = null;
        }
      });

      return () => {
        unsubConn();
        unsubT();
        unsubChat();
        unsubRx();
        unsubAuthForSig();
        if (unsubSig) unsubSig();
      };
    },

    async dispatchAction(rawCode, action, actor) {
      const code = rawCode.toUpperCase();
      const nowMs = Date.now() + serverOffsetMs;
      const cachedT = latestTournamentByCode.get(code);

      try {
        // 1. FAST PATH: Proctor heartbeat writes ONLY to its tiny leaf node (ZERO transaction contention!)
        if (action.type === 'UPDATE_PROCTOR_STATUS') {
          if (actor && cachedT) {
            const actorEmail = normalizeEmail(actor.email);
            const isHostActor = actor.role === 'host' || (actorEmail && isHostEmail(actorEmail, cachedT));
            const m = cachedT.matches[action.status.matchId];
            if (
              !isHostActor &&
              (!m || actor.playerId !== action.status.playerId || (m.whiteId !== actor.playerId && m.blackId !== actor.playerId))
            ) {
              return { ok: false, error: 'Not authorized to update this proctor status.' };
            }
          }
          const key = `${action.status.matchId}:${action.status.playerId}`;
          const targetPlayer = cachedT?.players?.find((p) => p.id === action.status.playerId);
          const targetIsHost = Boolean(cachedT && targetPlayer && isHostEmail(targetPlayer.email, cachedT));
          const payload: Record<string, unknown> = targetIsHost
            ? {
                ...action.status,
                tabVisible: true,
                tabSwitchCount: 0,
                blurCount: 0,
                totalAwayMs: 0,
                suspicionPoints: 0,
                blockedReason: null,
                warningMessage: null,
                updatedAt: nowMs,
              }
            : {
                ...action.status,
                updatedAt: nowMs,
              };
          // Preserve Host warningMessage on player heartbeats by omitting undefined/null unless explicitly issued
          if (!targetIsHost && action.status.warningMessage === undefined) {
            delete payload.warningMessage;
          }
          await withTimeout(
            update(ref(db, `tournaments/${code}/proctorStatuses/${key}`), stripUndefined(payload)),
            10_000,
            'Proctor status update timed out.'
          );
          return { ok: true };
        }

        // 2. FAST PATH: Integrity events write directly to an ID-keyed child (NEVER collides with MAKE_MOVE!)
        if (action.type === 'ADD_INTEGRITY_EVENT') {
          if (actor && cachedT) {
            const actorEmail = normalizeEmail(actor.email);
            const isHostActor = actor.role === 'host' || (actorEmail && isHostEmail(actorEmail, cachedT));
            const m = cachedT.matches[action.event.matchId];
            if (
              !isHostActor &&
              (!m || actor.playerId !== action.event.playerId || (m.whiteId !== actor.playerId && m.blackId !== actor.playerId))
            ) {
              return { ok: false, error: 'Not authorized to log events for this player.' };
            }
          }
          const targetPlayer = cachedT?.players?.find((p) => p.id === action.event.playerId);
          const targetIsHost = Boolean(cachedT && targetPlayer && isHostEmail(targetPlayer.email, cachedT));
          // Drop Host tab-switch / alt-tab / blur / fullscreen-exit / non-monitor events completely — never write to RTDB!
          if (targetIsHost && HOST_IGNORED_INTEGRITY_TYPES.has(action.event.type)) {
            return { ok: true };
          }
          const ev = stripUndefined({
            ...action.event,
            suspicionDelta: targetIsHost
              ? 0
              : action.event.suspicionDelta ?? getSuspicionDeltaForEvent(action.event.type),
            timestamp: nowMs,
          });
          await withTimeout(
            set(ref(db, `tournaments/${code}/matches/${ev.matchId}/integrityEvents/${ev.id}`), ev),
            10_000,
            'Integrity event write timed out.'
          );
          return { ok: true };
        }

        // 3. FAST PATH: Single-match scoped RTDB transaction (zero contention with proctor/other boards!)
        if (
          cachedT &&
          SINGLE_MATCH_SCOPED_ACTIONS.has(action.type) &&
          'matchId' in action &&
          action.matchId &&
          !((action.type === 'START_MATCH' || action.type === 'OPEN_MATCH') && !cachedT.started)
        ) {
          const matchId = action.matchId;
          const matchRef = ref(db, `tournaments/${code}/matches/${matchId}`);
          let txError: string | undefined;
          let needsFullTx = false;
          let committed = false;
          let sawColdNull = false;
          let pendingIntegrityEvent: Record<string, unknown> | undefined;

          const tx = await withTimeout(
            runTransaction(
              matchRef,
              (rawMatch: MatchGame | null) => {
                if (rawMatch === null) {
                  sawColdNull = true;
                  committed = false;
                  return undefined;
                }
                const preservedIntegrityEvents = rawMatch.integrityEvents;
                const normalizedMatch = normalizeMatch({ ...rawMatch });
                const res = applySingleMatchAction(cachedT, normalizedMatch, action, Date.now() + serverOffsetMs, actor);
                if (res.needsFullTx) {
                  needsFullTx = true;
                  committed = false;
                  return undefined;
                }
                if (res.error) {
                  txError = res.error;
                  committed = false;
                  return undefined;
                }
                pendingIntegrityEvent = res.newIntegrityEvent
                  ? stripUndefined({ ...res.newIntegrityEvent })
                  : undefined;
                committed = true;
                const out = stripUndefined(res.match) as Omit<MatchGame, 'integrityEvents'> & {
                  integrityEvents?: unknown;
                };
                // Keep integrityEvents untouched so concurrent event writes are never overwritten!
                if (preservedIntegrityEvents !== undefined) {
                  out.integrityEvents = preservedIntegrityEvents;
                } else {
                  delete out.integrityEvents;
                }
                return out;
              },
              { applyLocally: false }
            ),
            12_000,
            'Move timed out — check your internet connection and retry.'
          );

          if (needsFullTx || sawColdNull) {
            // Fall through cleanly to full tournament transaction below
          } else if (!committed || !tx.committed) {
            return { ok: false, error: txError || 'Move rejected — please retry.' };
          } else {
            if (pendingIntegrityEvent && typeof pendingIntegrityEvent.id === 'string') {
              set(
                ref(db, `tournaments/${code}/matches/${matchId}/integrityEvents/${pendingIntegrityEvent.id}`),
                pendingIntegrityEvent
              ).catch(() => {});
            }
            const rawUpdatedMatch = tx.snapshot.val() as MatchGame | null;
            if (rawUpdatedMatch) {
              const updatedMatch = normalizeMatch({ ...rawUpdatedMatch });
              const nextCached: Tournament = {
                ...cachedT,
                matches: { ...cachedT.matches, [matchId]: updatedMatch },
              };
              latestTournamentByCode.set(code, nextCached);
              if (INDEX_SYNC_ACTIONS.has(action.type)) {
                set(ref(db, `index/${code}`), stripUndefined({
                  code,
                  name: nextCached.name,
                  players: nextCached.players.length,
                  started: nextCached.started,
                  updatedAt: nextCached.updatedAt,
                })).catch(() => {});
              }
              return { ok: true, tournament: nextCached };
            }
            return { ok: true };
          }
        }

        // 4. FULL TOURNAMENT TRANSACTION (structural edits, bans/withdrawals, playoff finishes, cold cache)
        const txRes = await runSafeRtdbTransaction<Tournament>(
          ref(db, `tournaments/${code}`),
          (currentRaw) => {
            const normalized = normalizeTournamentArrays(currentRaw);
            const res = applyTournamentAction(normalized, action, Date.now() + serverOffsetMs, actor);
            if (res.error) return { error: res.error };
            return { value: res.tournament };
          },
          'Tournament document not initialized yet.',
          15_000
        );

        if (!txRes.ok) {
          return { ok: false, error: txRes.error || 'Update rejected by database rules or validation.' };
        }
        const updated = txRes.value ? normalizeTournamentArrays(txRes.value) : undefined;
        if (updated) {
          latestTournamentByCode.set(code, updated);
        }
        if (updated && INDEX_SYNC_ACTIONS.has(action.type)) {
          set(ref(db, `index/${code}`), stripUndefined({
            code,
            name: updated.name,
            players: updated.players.length,
            started: updated.started,
            updatedAt: updated.updatedAt,
          })).catch(() => {});
        }
        return { ok: true, tournament: updated };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Database write denied. Check Firebase sign-in & rules.',
        };
      }
    },

    sendChat(rawCode, msg) {
      const code = rawCode.toUpperCase();
      try {
        const payload = stripUndefined<ChatMessage>({
          ...msg,
          id: uid('msg'),
          timestamp: Date.now() + serverOffsetMs,
        });
        push(ref(db, `chat/${code}`), payload).catch(() => {});
      } catch {
        // ignore synchronous validation error
      }
    },

    sendReaction(rawCode, rx) {
      const code = rawCode.toUpperCase();
      try {
        const payload = stripUndefined<ReactionBurst>({
          ...rx,
          id: uid('rx'),
          timestamp: Date.now() + serverOffsetMs,
        });
        push(ref(db, `reactions/${code}`), payload).catch(() => {});
      } catch {
        // ignore
      }
    },

    sendSignal(rawCode, sig) {
      const code = rawCode.toUpperCase();
      try {
        const payload = stripUndefined<WebRTCSignal>({
          ...sig,
          id: uid('sig'),
          timestamp: Date.now() + serverOffsetMs,
        });
        push(ref(db, `signals/${code}`), payload).catch(() => {});
      } catch {
        // ignore
      }
    },

    publishProctorSnapshot(rawCode, frame) {
      const code = rawCode.toUpperCase();
      try {
        const payload = stripUndefined<ProctorSnapshotFrame>({
          ...frame,
          updatedAt: Date.now() + serverOffsetMs,
        });
        // Overwrites a single node per player so RTDB storage NEVER bloats!
        set(ref(db, `proctorSnapshots/${code}/${frame.matchId}/${frame.playerId}`), payload).catch(() => {});
      } catch {
        // ignore
      }
    },

    subscribeProctorSnapshots(rawCode, matchId, cb) {
      const code = rawCode.toUpperCase();
      return onValue(
        ref(db, `proctorSnapshots/${code}/${matchId}`),
        (snap) => {
          const val = snap.val() as Record<string, ProctorSnapshotFrame> | null;
          cb(val || {});
        },
        () => {}
      );
    },
  };
}

// ---------- AUTO-DETECTION FACTORY ----------

export async function initializeTransport(): Promise<TournamentTransport> {
  const pref = getModePreference();
  const fbCfg = getSavedFirebaseConfig();
  getSavedWsUrl(); // keep helper referenced cleanly

  if ((pref === 'firebase' || pref === 'auto') && fbCfg?.databaseURL) {
    try {
      return createFirebaseTransport(fbCfg);
    } catch {
      return createLocalTransport();
    }
  }

  return createLocalTransport();
}
