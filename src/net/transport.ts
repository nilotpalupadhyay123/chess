import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import {
  Database,
  getDatabase,
  onValue,
  push,
  ref,
  runTransaction,
  set,
  onChildAdded,
  query,
  limitToLast,
  get,
} from 'firebase/database';
import { HOST_ONLY_ACTIONS, TournamentAction, applyTournamentAction } from '../chess/actions';
import { uid } from '../chess/bracket';
import {
  ChatMessage,
  FirebaseConfigJson,
  ReactionBurst,
  Tournament,
  TransportMode,
  WebRTCSignal,
} from '../types/tournament';

const LS_TOURNAMENTS = 'wca_tournaments_v1';
const LS_FIREBASE_CFG = 'wca_firebase_config_v1';
const LS_WS_URL = 'wca_ws_url_v1';
const LS_MODE_PREF = 'wca_mode_pref_v1';

export interface TransportCallbacks {
  onTournament: (t: Tournament | null) => void;
  onChat: (msg: ChatMessage) => void;
  onReaction: (rx: ReactionBurst) => void;
  onSignal: (sig: WebRTCSignal) => void;
  onError?: (err: string) => void;
  onConnectedChange?: (connected: boolean) => void;
}

export interface TournamentTransport {
  mode: TransportMode;
  getServerNow: () => number;
  listTournamentCodes: () => Promise<Array<{ code: string; name: string; players: number; started: boolean }>>;
  createTournament: (t: Tournament) => Promise<void>;
  subscribeTournament: (code: string, cb: TransportCallbacks) => () => void;
  dispatchAction: (
    code: string,
    action: TournamentAction,
    hostPassHash?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  sendChat: (code: string, msg: Omit<ChatMessage, 'id' | 'timestamp'>) => void;
  sendReaction: (code: string, rx: Omit<ReactionBurst, 'id' | 'timestamp'>) => void;
  sendSignal: (code: string, sig: Omit<WebRTCSignal, 'id' | 'timestamp'>) => void;
}

export function getSavedFirebaseConfig(): FirebaseConfigJson | null {
  const envCfg = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_FIREBASE_CONFIG;
  if (envCfg) {
    try {
      const parsed = JSON.parse(envCfg) as FirebaseConfigJson;
      if (parsed.databaseURL && parsed.apiKey) return parsed;
    } catch {
      // ignore invalid env json
    }
  }
  try {
    const raw = localStorage.getItem(LS_FIREBASE_CFG);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FirebaseConfigJson;
    if (parsed.databaseURL && parsed.apiKey) return parsed;
  } catch {
    return null;
  }
  return null;
}

export function saveFirebaseConfig(cfg: FirebaseConfigJson | null) {
  try {
    if (cfg) localStorage.setItem(LS_FIREBASE_CFG, JSON.stringify(cfg));
    else localStorage.removeItem(LS_FIREBASE_CFG);
  } catch {
    // ignore
  }
}

export function getSavedWsUrl(): string {
  const envUrl = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_WS_URL;
  if (envUrl) return envUrl;
  try {
    return localStorage.getItem(LS_WS_URL) || '';
  } catch {
    return '';
  }
}

export function saveWsUrl(url: string) {
  try {
    if (url.trim()) localStorage.setItem(LS_WS_URL, url.trim());
    else localStorage.removeItem(LS_WS_URL);
  } catch {
    // ignore
  }
}

export function getModePreference(): TransportMode | 'auto' {
  try {
    const v = localStorage.getItem(LS_MODE_PREF);
    if (v === 'local' || v === 'ws' || v === 'firebase') return v;
  } catch {
    // ignore
  }
  return 'auto';
}

export function saveModePreference(mode: TransportMode | 'auto') {
  try {
    localStorage.setItem(LS_MODE_PREF, mode);
  } catch {
    // ignore
  }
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
    // ignore quota errors
  }
}

function createLocalTransport(): TournamentTransport {
  const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('winter-chess-arena-v1') : null;

  return {
    mode: 'local',
    getServerNow: () => Date.now(),

    async listTournamentCodes() {
      const store = readLocalStore();
      return Object.values(store)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((t) => ({ code: t.code, name: t.name, players: t.players.length, started: t.started }));
    },

    async createTournament(t) {
      const store = readLocalStore();
      store[t.code.toUpperCase()] = t;
      writeLocalStore(store);
      bc?.postMessage({ kind: 'tournament', code: t.code.toUpperCase(), tournament: t });
    },

    subscribeTournament(rawCode, cb) {
      const code = rawCode.toUpperCase();
      const store = readLocalStore();
      cb.onTournament(store[code] || null);
      cb.onConnectedChange?.(true);

      const onBc = (ev: MessageEvent) => {
        const data = ev.data;
        if (!data || data.code !== code) return;
        if (data.kind === 'tournament') cb.onTournament(data.tournament);
        else if (data.kind === 'chat') cb.onChat(data.payload);
        else if (data.kind === 'reaction') cb.onReaction(data.payload);
        else if (data.kind === 'signal') cb.onSignal(data.payload);
      };

      const onStorage = (ev: StorageEvent) => {
        if (ev.key !== LS_TOURNAMENTS || !ev.newValue) return;
        try {
          const parsed = JSON.parse(ev.newValue) as Record<string, Tournament>;
          if (parsed[code]) cb.onTournament(parsed[code]);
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

    async dispatchAction(rawCode, action, hostPassHash) {
      const code = rawCode.toUpperCase();
      const store = readLocalStore();
      const current = store[code];
      if (!current) return { ok: false, error: 'Tournament not found.' };
      if (HOST_ONLY_ACTIONS.has(action.type) && hostPassHash !== current.hostPassHash) {
        return { ok: false, error: 'Host passcode required for this action.' };
      }
      const res = applyTournamentAction(current, action, Date.now());
      if (res.error) return { ok: false, error: res.error };
      store[code] = res.tournament;
      writeLocalStore(store);
      bc?.postMessage({ kind: 'tournament', code, tournament: res.tournament });
      return { ok: true };
    },

    sendChat(rawCode, msg) {
      const code = rawCode.toUpperCase();
      const payload: ChatMessage = { ...msg, id: uid('msg'), timestamp: Date.now() };
      bc?.postMessage({ kind: 'chat', code, payload });
      // Also dispatch locally via custom event so sender sees it
      window.dispatchEvent(new CustomEvent('wca-local-echo', { detail: { kind: 'chat', code, payload } }));
    },

    sendReaction(rawCode, rx) {
      const code = rawCode.toUpperCase();
      const payload: ReactionBurst = { ...rx, id: uid('rx'), timestamp: Date.now() };
      bc?.postMessage({ kind: 'reaction', code, payload });
      window.dispatchEvent(new CustomEvent('wca-local-echo', { detail: { kind: 'reaction', code, payload } }));
    },

    sendSignal(rawCode, sig) {
      const code = rawCode.toUpperCase();
      const payload: WebRTCSignal = { ...sig, id: uid('sig'), timestamp: Date.now() };
      bc?.postMessage({ kind: 'signal', code, payload });
    },
  };
}

// ---------- 2. WEBSOCKET SERVER TRANSPORT (Node.js + ws) ----------

function resolveWsEndpoint(customUrl?: string): string {
  if (customUrl?.trim()) {
    const u = customUrl.trim();
    if (u.startsWith('ws://') || u.startsWith('wss://')) return u;
    if (u.startsWith('https://')) return u.replace(/^https:\/\//, 'wss://').replace(/\/$/, '') + '/ws';
    if (u.startsWith('http://')) return u.replace(/^http:\/\//, 'ws://').replace(/\/$/, '') + '/ws';
    return `wss://${u}/ws`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

function resolveHttpBase(customUrl?: string): string {
  if (customUrl?.trim()) {
    const u = customUrl.trim().replace(/\/ws\/?$/, '');
    if (u.startsWith('wss://')) return u.replace(/^wss:\/\//, 'https://');
    if (u.startsWith('ws://')) return u.replace(/^ws:\/\//, 'http://');
    if (u.startsWith('http://') || u.startsWith('https://')) return u.replace(/\/$/, '');
    return `https://${u}`;
  }
  return '';
}

function createWsTransport(customUrl?: string): TournamentTransport {
  const wsEndpoint = resolveWsEndpoint(customUrl);
  const httpBase = resolveHttpBase(customUrl);
  let socket: WebSocket | null = null;
  let activeCode: string | null = null;
  let activeCb: TransportCallbacks | null = null;
  let serverOffsetMs = 0;
  let reconnectTimer: number | null = null;
  let intentionalClose = false;
  let pendingAcks = new Map<string, (res: { ok: boolean; error?: string }) => void>();

  const connect = (code: string) => {
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ kind: 'join', code }));
      }
      return;
    }
    intentionalClose = false;
    const ws = new WebSocket(wsEndpoint);
    socket = ws;

    ws.onopen = () => {
      activeCb?.onConnectedChange?.(true);
      ws.send(JSON.stringify({ kind: 'ping', clientNow: Date.now() }));
      if (activeCode) ws.send(JSON.stringify({ kind: 'join', code: activeCode }));
    };

    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(String(ev.data));
        if (data.kind === 'pong') {
          const rtt = Date.now() - data.clientNow;
          serverOffsetMs = data.serverNow + rtt / 2 - Date.now();
        } else if (data.kind === 'tournament') {
          activeCb?.onTournament(data.tournament);
        } else if (data.kind === 'chat') {
          activeCb?.onChat(data.payload);
        } else if (data.kind === 'reaction') {
          activeCb?.onReaction(data.payload);
        } else if (data.kind === 'signal') {
          activeCb?.onSignal(data.payload);
        } else if (data.kind === 'ack' && data.reqId) {
          const fn = pendingAcks.get(data.reqId);
          if (fn) {
            pendingAcks.delete(data.reqId);
            fn({ ok: Boolean(data.ok), error: data.error });
          }
        } else if (data.kind === 'error') {
          activeCb?.onError?.(data.error || 'Server error');
        }
      } catch {
        // ignore bad frame
      }
    };

    ws.onclose = () => {
      activeCb?.onConnectedChange?.(false);
      socket = null;
      if (!intentionalClose && activeCode) {
        reconnectTimer = window.setTimeout(() => connect(activeCode!), 1800);
      }
    };
  };

  return {
    mode: 'ws',
    getServerNow: () => Date.now() + serverOffsetMs,

    async listTournamentCodes() {
      try {
        const res = await fetch(`${httpBase}/api/tournaments`);
        if (!res.ok) return [];
        return await res.json();
      } catch {
        return [];
      }
    },

    async createTournament(t) {
      const res = await fetch(`${httpBase}/api/tournaments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(t),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Failed to create tournament.' }));
        throw new Error(err.error || 'Failed to create tournament.');
      }
    },

    subscribeTournament(rawCode, cb) {
      const code = rawCode.toUpperCase();
      activeCode = code;
      activeCb = cb;
      connect(code);

      // Initial HTTP fetch for instant hydration
      fetch(`${httpBase}/api/tournaments/${encodeURIComponent(code)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((t) => {
          if (t && activeCode === code) cb.onTournament(t);
        })
        .catch(() => {});

      return () => {
        intentionalClose = true;
        activeCode = null;
        activeCb = null;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        if (socket) {
          socket.close();
          socket = null;
        }
      };
    },

    async dispatchAction(rawCode, action, hostPassHash) {
      const code = rawCode.toUpperCase();
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        try {
          const res = await fetch(`${httpBase}/api/tournaments/${encodeURIComponent(code)}/action`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, hostPassHash }),
          });
          const data = await res.json();
          return { ok: Boolean(data.ok), error: data.error };
        } catch {
          return { ok: false, error: 'Disconnected from tournament server.' };
        }
      }
      const reqId = uid('req');
      return new Promise((resolve) => {
        const timeout = setTimeout(() => {
          pendingAcks.delete(reqId);
          resolve({ ok: false, error: 'Action timed out.' });
        }, 6000);
        pendingAcks.set(reqId, (r) => {
          clearTimeout(timeout);
          resolve(r);
        });
        socket!.send(JSON.stringify({ kind: 'action', reqId, code, action, hostPassHash }));
      });
    },

    sendChat(rawCode, msg) {
      const payload: ChatMessage = { ...msg, id: uid('msg'), timestamp: Date.now() };
      socket?.send(JSON.stringify({ kind: 'chat', code: rawCode.toUpperCase(), payload }));
    },

    sendReaction(rawCode, rx) {
      const payload: ReactionBurst = { ...rx, id: uid('rx'), timestamp: Date.now() };
      socket?.send(JSON.stringify({ kind: 'reaction', code: rawCode.toUpperCase(), payload }));
    },

    sendSignal(rawCode, sig) {
      const payload: WebRTCSignal = { ...sig, id: uid('sig'), timestamp: Date.now() };
      socket?.send(JSON.stringify({ kind: 'signal', code: rawCode.toUpperCase(), payload }));
    },
  };
}

// ---------- 3. FIREBASE REALTIME DATABASE TRANSPORT (100% Free 24/7, GitHub Pages ready!) ----------

let fbApp: FirebaseApp | null = null;
let fbDb: Database | null = null;

function ensureFirebase(cfg: FirebaseConfigJson): Database {
  if (fbDb) return fbDb;
  const existing = getApps()[0];
  fbApp = existing || initializeApp(cfg);
  fbDb = getDatabase(fbApp);
  return fbDb;
}

function createFirebaseTransport(cfg: FirebaseConfigJson): TournamentTransport {
  const db = ensureFirebase(cfg);
  let serverOffsetMs = 0;

  onValue(ref(db, '.info/serverTimeOffset'), (snap) => {
    const val = snap.val();
    if (typeof val === 'number') serverOffsetMs = val;
  });

  return {
    mode: 'firebase',
    getServerNow: () => Date.now() + serverOffsetMs,

    async listTournamentCodes() {
      try {
        const snap = await get(ref(db, 'index'));
        const val = snap.val() as Record<string, { code: string; name: string; players: number; started: boolean; updatedAt: number }> | null;
        if (!val) return [];
        return Object.values(val).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      } catch {
        return [];
      }
    },

    async createTournament(t) {
      const code = t.code.toUpperCase();
      await set(ref(db, `tournaments/${code}`), t);
      await set(ref(db, `index/${code}`), {
        code,
        name: t.name,
        players: t.players.length,
        started: t.started,
        updatedAt: t.updatedAt,
      });
    },

    subscribeTournament(rawCode, cb) {
      const code = rawCode.toUpperCase();
      const unsubConn = onValue(ref(db, '.info/connected'), (snap) => {
        cb.onConnectedChange?.(Boolean(snap.val()));
      });

      const unsubT = onValue(ref(db, `tournaments/${code}`), (snap) => {
        const val = snap.val() as Tournament | null;
        if (val) {
          // Firebase strips empty objects/arrays — restore required structures cleanly
          val.players = Array.isArray(val.players) ? val.players : Object.values(val.players || {});
          val.prizes = Array.isArray(val.prizes) ? val.prizes : Object.values(val.prizes || {});
          val.matches = val.matches || {};
          for (const m of Object.values(val.matches)) {
            m.moves = Array.isArray(m.moves) ? m.moves : Object.values(m.moves || {});
            m.integrityEvents = Array.isArray(m.integrityEvents)
              ? m.integrityEvents
              : Object.values(m.integrityEvents || {});
            m.previousGames = Array.isArray(m.previousGames)
              ? m.previousGames
              : Object.values(m.previousGames || {});
          }
          val.proctorStatuses = val.proctorStatuses || {};
        }
        cb.onTournament(val);
      });

      const joinTime = Date.now() + serverOffsetMs - 2000;

      const unsubChat = onChildAdded(query(ref(db, `chat/${code}`), limitToLast(40)), (snap) => {
        const msg = snap.val() as ChatMessage | null;
        if (msg) cb.onChat(msg);
      });

      const unsubRx = onChildAdded(query(ref(db, `reactions/${code}`), limitToLast(20)), (snap) => {
        const rx = snap.val() as ReactionBurst | null;
        if (rx && rx.timestamp >= joinTime) cb.onReaction(rx);
      });

      const unsubSig = onChildAdded(query(ref(db, `signals/${code}`), limitToLast(50)), (snap) => {
        const sig = snap.val() as WebRTCSignal | null;
        if (sig && sig.timestamp >= joinTime - 15000) cb.onSignal(sig);
      });

      return () => {
        unsubConn();
        unsubT();
        unsubChat();
        unsubRx();
        unsubSig();
      };
    },

    async dispatchAction(rawCode, action, hostPassHash) {
      const code = rawCode.toUpperCase();
      let errorMsg: string | undefined;
      let committed = false;

      const tx = await runTransaction(ref(db, `tournaments/${code}`), (currentRaw: Tournament | null) => {
        if (!currentRaw) {
          errorMsg = 'Tournament not found.';
          return currentRaw;
        }
        // Normalize arrays stripped by RTDB
        currentRaw.players = Array.isArray(currentRaw.players)
          ? currentRaw.players
          : Object.values(currentRaw.players || {});
        currentRaw.prizes = Array.isArray(currentRaw.prizes)
          ? currentRaw.prizes
          : Object.values(currentRaw.prizes || {});
        currentRaw.matches = currentRaw.matches || {};
        for (const m of Object.values(currentRaw.matches)) {
          m.moves = Array.isArray(m.moves) ? m.moves : Object.values(m.moves || {});
          m.integrityEvents = Array.isArray(m.integrityEvents)
            ? m.integrityEvents
            : Object.values(m.integrityEvents || {});
          m.previousGames = Array.isArray(m.previousGames)
            ? m.previousGames
            : Object.values(m.previousGames || {});
        }
        currentRaw.proctorStatuses = currentRaw.proctorStatuses || {};

        if (HOST_ONLY_ACTIONS.has(action.type) && hostPassHash !== currentRaw.hostPassHash) {
          errorMsg = 'Host passcode required for this action.';
          return undefined; // abort
        }
        const res = applyTournamentAction(currentRaw, action, Date.now() + serverOffsetMs);
        if (res.error) {
          errorMsg = res.error;
          return undefined;
        }
        committed = true;
        return res.tournament;
      });

      if (!committed && !tx.committed) {
        return { ok: false, error: errorMsg || 'Update rejected.' };
      }
      if (tx.snapshot.val()) {
        const t = tx.snapshot.val() as Tournament;
        set(ref(db, `index/${code}`), {
          code,
          name: t.name,
          players: Array.isArray(t.players) ? t.players.length : Object.keys(t.players || {}).length,
          started: t.started,
          updatedAt: t.updatedAt,
        }).catch(() => {});
      }
      return { ok: true };
    },

    sendChat(rawCode, msg) {
      const code = rawCode.toUpperCase();
      const payload: ChatMessage = { ...msg, id: uid('msg'), timestamp: Date.now() + serverOffsetMs };
      push(ref(db, `chat/${code}`), payload).catch(() => {});
    },

    sendReaction(rawCode, rx) {
      const code = rawCode.toUpperCase();
      const payload: ReactionBurst = { ...rx, id: uid('rx'), timestamp: Date.now() + serverOffsetMs };
      push(ref(db, `reactions/${code}`), payload).catch(() => {});
    },

    sendSignal(rawCode, sig) {
      const code = rawCode.toUpperCase();
      const payload: WebRTCSignal = { ...sig, id: uid('sig'), timestamp: Date.now() + serverOffsetMs };
      push(ref(db, `signals/${code}`), payload).catch(() => {});
    },
  };
}

// ---------- AUTO-DETECTION FACTORY ----------

export async function initializeTransport(): Promise<TournamentTransport> {
  const pref = getModePreference();
  const fbCfg = getSavedFirebaseConfig();
  const wsUrl = getSavedWsUrl();

  if (pref === 'firebase' && fbCfg) {
    return createFirebaseTransport(fbCfg);
  }
  if (pref === 'local') {
    return createLocalTransport();
  }
  if (pref === 'ws') {
    return createWsTransport(wsUrl);
  }

  // Auto priority: 1) Firebase (if configured), 2) WS backend (if /api/health responds), 3) Local Demo
  if (fbCfg) {
    return createFirebaseTransport(fbCfg);
  }

  try {
    const httpBase = resolveHttpBase(wsUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1400);
    const res = await fetch(`${httpBase}/api/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      if (data?.service === 'winter-chess-arena') {
        return createWsTransport(wsUrl);
      }
    }
  } catch {
    // No live WS server reachable — fall back to Local Demo mode gracefully
  }

  return createLocalTransport();
}
