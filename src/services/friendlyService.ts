import { Chess } from 'chess.js';
import { onValue, ref, runTransaction, set } from 'firebase/database';
import { START_FEN, uid } from '../chess/bracket';
import { isPlayerBannedOrDQ } from '../chess/scoring';
import { getModePreference, normalizeEmail } from '../config/tournamentConfig';
import { getFirebaseBundle, runSafeRtdbTransaction, stripUndefined } from './firebaseApp';
import {
  Color,
  FriendlyGame,
  FriendlyRoom,
  Tournament,
  TournamentRuntimeConfig,
} from '../types/tournament';

const LS_FRIENDLY = 'nyca27_friendly_games_v1';
const LS_FRIENDLY_ROOMS = 'nyca27_friendly_rooms_v1';
const LS_GUEST_ID = 'nyca27_guest_id_v1';
const LS_GUEST_NAME = 'nyca27_guest_name_v1';
const BC_NAME = 'nyca27-friendly-v1';
const BC_ROOMS = 'nyca27-friendly-rooms-v1';

export interface FriendlyDirectoryMember {
  email: string;
  name: string;
  elo?: number;
  isHost: boolean;
  initials: string;
  avatarColor: string;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase() || '??';
}

/**
 * Allowed players for Friendly (unrated) Challenges:
 * ONLY registered non-banned tournament players + authorized Host email(s).
 */
export function buildFriendlyDirectory(
  tournament: Tournament | null,
  config: TournamentRuntimeConfig
): FriendlyDirectoryMember[] {
  const byEmail = new Map<string, FriendlyDirectoryMember>();

  for (const p of tournament?.players || []) {
    const email = normalizeEmail(p.email);
    if (!email || isPlayerBannedOrDQ(p, tournament)) continue;
    byEmail.set(email, {
      email,
      name: p.name.trim() || email.split('@')[0],
      elo: p.elo,
      isHost: false,
      initials: p.initials || getInitials(p.name),
      avatarColor: p.avatarColor || '#059669',
    });
  }

  for (const rawHostEmail of config.hostEmails || []) {
    const email = normalizeEmail(rawHostEmail);
    if (!email) continue;
    const existing = byEmail.get(email);
    if (existing) {
      existing.isHost = true;
    } else {
      const label = email.split('@')[0];
      byEmail.set(email, {
        email,
        name: `${label.charAt(0).toUpperCase()}${label.slice(1)} (Host)`,
        isHost: true,
        initials: 'HT',
        avatarColor: '#b47d0d',
      });
    }
  }

  return Array.from(byEmail.values()).sort((a, b) => {
    if (a.isHost !== b.isHost) return a.isHost ? -1 : 1;
    return (b.elo || 0) - (a.elo || 0) || a.name.localeCompare(b.name);
  });
}

function normalizeGame(g: FriendlyGame): FriendlyGame {
  return {
    ...g,
    moves: Array.isArray(g.moves) ? g.moves : Object.values(g.moves || {}),
    challengerEmail: normalizeEmail(g.challengerEmail),
    opponentEmail: normalizeEmail(g.opponentEmail),
    whiteEmail: g.whiteEmail ? normalizeEmail(g.whiteEmail) : null,
    blackEmail: g.blackEmail ? normalizeEmail(g.blackEmail) : null,
    winnerEmail: g.winnerEmail ? normalizeEmail(g.winnerEmail) : null,
    fen: g.fen || START_FEN,
    pgn: g.pgn || '',
    turn: g.turn === 'b' ? 'b' : 'w',
  };
}

function readLocalFriendly(): Record<string, Record<string, FriendlyGame>> {
  try {
    const raw = localStorage.getItem(LS_FRIENDLY);
    return raw ? (JSON.parse(raw) as Record<string, Record<string, FriendlyGame>>) : {};
  } catch {
    return {};
  }
}

function writeLocalFriendly(store: Record<string, Record<string, FriendlyGame>>) {
  try {
    localStorage.setItem(LS_FRIENDLY, JSON.stringify(store));
  } catch {
    // ignore storage quota
  }
}

function emitLocal(code: string) {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel(BC_NAME);
      bc.postMessage({ code });
      bc.close();
    }
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent('nyca-local-friendly', { detail: { code } }));
}

function getFriendlyRtdb() {
  const pref = getModePreference();
  if (pref === 'local' || pref === 'ws') return null;
  return getFirebaseBundle()?.rtdb || null;
}

function isUsingFirebase(): boolean {
  return Boolean(getFriendlyRtdb());
}

export function subscribeFriendlyGames(
  rawCode: string,
  cb: (games: FriendlyGame[]) => void
): () => void {
  const code = rawCode.toUpperCase();
  const rtdb = getFriendlyRtdb();
  if (rtdb) {
    return onValue(
      ref(rtdb, `friendly/${code}`),
      (snap) => {
        const val = snap.val() as Record<string, FriendlyGame> | null;
        const list = val
          ? Object.values(val)
              .filter(Boolean)
              .map(normalizeGame)
              .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
          : [];
        cb(list);
      },
      () => {
        // Keep existing games on transient permission/offline errors instead of wiping UI.
      }
    );
  }

  const readList = () => {
    const map = readLocalFriendly()[code] || {};
    cb(
      Object.values(map)
        .map(normalizeGame)
        .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
    );
  };
  readList();

  let bc: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      bc = new BroadcastChannel(BC_NAME);
      bc.onmessage = (ev) => {
        if (ev.data?.code === code) readList();
      };
    }
  } catch {
    bc = null;
  }
  const onCustom = (ev: Event) => {
    if ((ev as CustomEvent).detail?.code === code) readList();
  };
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === LS_FRIENDLY) readList();
  };
  window.addEventListener('nyca-local-friendly', onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    bc?.close();
    window.removeEventListener('nyca-local-friendly', onCustom);
    window.removeEventListener('storage', onStorage);
  };
}

async function mutateFriendlyGame(
  rawCode: string,
  gameId: string,
  updater: (g: FriendlyGame, nowMs: number) => { game: FriendlyGame; error?: string },
  getServerNow: () => number
): Promise<{ ok: boolean; error?: string; game?: FriendlyGame }> {
  const code = rawCode.toUpperCase();
  const rtdb = getFriendlyRtdb();
  const nowMs = getServerNow();

  if (rtdb) {
    try {
      const txRes = await runSafeRtdbTransaction<FriendlyGame>(
        ref(rtdb, `friendly/${code}/${gameId}`),
        (raw) => {
          const res = updater(normalizeGame(raw), nowMs);
          if (res.error) return { error: res.error };
          return { value: { ...res.game, updatedAt: nowMs } };
        },
        'Friendly game not found.'
      );
      if (!txRes.ok) {
        return { ok: false, error: txRes.error || 'Update rejected by database.' };
      }
      return { ok: true, game: txRes.value ? normalizeGame(txRes.value) : undefined };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Database write failed. Check Firebase RTDB rules for /friendly.',
      };
    }
  }

  // Local fallback
  const store = readLocalFriendly();
  const current = store[code]?.[gameId];
  if (!current) return { ok: false, error: 'Friendly game not found.' };
  const res = updater(normalizeGame(current), nowMs);
  if (res.error) return { ok: false, error: res.error };
  store[code] = store[code] || {};
  store[code][gameId] = { ...res.game, updatedAt: nowMs };
  writeLocalFriendly(store);
  emitLocal(code);
  return { ok: true, game: store[code][gameId] };
}

export function getFriendlyLiveClocks(g: FriendlyGame, nowMs: number): { w: number; b: number } {
  let w = g.whiteClockMs;
  let b = g.blackClockMs;
  if (g.status === 'active' && g.lastMoveAt && g.moves.length > 0) {
    const elapsed = Math.max(0, nowMs - g.lastMoveAt);
    if (g.turn === 'w') w = Math.max(0, w - elapsed);
    else b = Math.max(0, b - elapsed);
  }
  return { w, b };
}

function finalizeFriendlyFromChess(g: FriendlyGame, chess: Chess, nowMs: number) {
  if (!chess.isGameOver()) return;
  g.status = 'finished';
  g.endedAt = nowMs;
  g.lastMoveAt = null;
  g.drawOfferFrom = null;
  g.takebackOfferFrom = null;
  if (chess.isCheckmate()) {
    const winnerColor: Color = chess.turn() === 'w' ? 'b' : 'w';
    g.winnerColor = winnerColor;
    g.winnerEmail = winnerColor === 'w' ? g.whiteEmail : g.blackEmail;
    g.resultText = winnerColor === 'w' ? '1-0' : '0-1';
    g.endReason = 'checkmate';
    return;
  }
  g.winnerColor = null;
  g.winnerEmail = null;
  g.resultText = '½-½';
  if (chess.isInsufficientMaterial()) g.endReason = 'insufficient_material';
  else if (chess.isThreefoldRepetition()) g.endReason = 'threefold_repetition';
  else if (chess.isStalemate()) g.endReason = 'stalemate';
  else g.endReason = 'fifty_move';
}

function applyTakebackRollback(
  moves: FriendlyGame['moves'],
  requester: Color,
  baseMs: number,
  nowMs: number,
  headers: { event: string; white: string; black: string; timeControl: string }
) {
  const lastMove = moves[moves.length - 1];
  const popCount = lastMove && lastMove.color === requester ? 1 : moves.length >= 2 ? 2 : 1;
  const remaining = moves.slice(0, Math.max(0, moves.length - popCount));
  const replay = new Chess();
  for (const mv of remaining) {
    replay.move({
      from: mv.from,
      to: mv.to,
      promotion: mv.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
    });
  }
  replay.setHeader('Event', headers.event);
  replay.setHeader('White', headers.white);
  replay.setHeader('Black', headers.black);
  replay.setHeader('TimeControl', headers.timeControl);
  replay.setHeader('Result', '*');
  const prev = remaining.length > 0 ? remaining[remaining.length - 1] : null;
  return {
    moves: remaining,
    fen: replay.fen(),
    turn: replay.turn(),
    pgn: remaining.length ? replay.pgn() : '',
    whiteClockMs: prev ? prev.whiteClockMs : baseMs,
    blackClockMs: prev ? prev.blackClockMs : baseMs,
    lastMoveAt: prev ? nowMs : null,
  };
}

export async function createFriendlyChallenge(opts: {
  code: string;
  challengerEmail: string;
  challengerName: string;
  opponentEmail: string;
  opponentName: string;
  colorPref: 'random' | 'w' | 'b';
  baseMinutes: number;
  incrementSec: number;
  getServerNow: () => number;
}): Promise<{ ok: boolean; error?: string; game?: FriendlyGame }> {
  const code = opts.code.toUpperCase();
  const cEmail = normalizeEmail(opts.challengerEmail);
  const oEmail = normalizeEmail(opts.opponentEmail);
  if (!cEmail || !oEmail) return { ok: false, error: 'Missing player email.' };
  if (cEmail === oEmail) return { ok: false, error: 'Choose a different registered player to challenge.' };

  const baseMin = Math.max(1, Math.min(120, Math.round(opts.baseMinutes || 5)));
  const incSec = Math.max(0, Math.min(60, Math.round(opts.incrementSec || 0)));
  const baseMs = baseMin * 60_000;
  const incrementMs = incSec * 1000;
  const nowMs = opts.getServerNow();
  const id = uid('fg');

  const game: FriendlyGame = {
    id,
    tournamentCode: code,
    challengerEmail: cEmail,
    challengerName: opts.challengerName.trim() || cEmail.split('@')[0],
    challengerColorPref: opts.colorPref,
    opponentEmail: oEmail,
    opponentName: opts.opponentName.trim() || oEmail.split('@')[0],
    whiteEmail: null,
    whiteName: null,
    blackEmail: null,
    blackName: null,
    status: 'pending',
    timeControlLabel: `${baseMin}+${incSec}`,
    baseMs,
    incrementMs,
    fen: START_FEN,
    moves: [],
    pgn: '',
    whiteClockMs: baseMs,
    blackClockMs: baseMs,
    turn: 'w',
    lastMoveAt: null,
    drawOfferFrom: null,
    takebackOfferFrom: null,
    winnerEmail: null,
    winnerColor: null,
    resultText: null,
    endReason: null,
    createdAt: nowMs,
    startedAt: null,
    endedAt: null,
    updatedAt: nowMs,
  };

  const rtdb = getFriendlyRtdb();
  if (rtdb) {
    try {
      await set(ref(rtdb, `friendly/${code}/${id}`), stripUndefined(game));
      return { ok: true, game };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? `Could not send challenge: ${err.message}. Verify Firebase RTDB rules allow /friendly writes.`
            : 'Could not send challenge.',
      };
    }
  }

  const store = readLocalFriendly();
  store[code] = store[code] || {};
  store[code][id] = game;
  writeLocalFriendly(store);
  emitLocal(code);
  return { ok: true, game };
}

export async function respondFriendlyChallenge(
  code: string,
  gameId: string,
  userEmail: string,
  action: 'accept' | 'decline' | 'cancel',
  getServerNow: () => number
) {
  const email = normalizeEmail(userEmail);
  return mutateFriendlyGame(
    code,
    gameId,
    (g, nowMs) => {
      if (g.status !== 'pending') return { game: g, error: 'Challenge is no longer pending.' };
      if (action === 'cancel') {
        if (g.challengerEmail !== email) return { game: g, error: 'Only the challenger can cancel.' };
        return { game: { ...g, status: 'cancelled', endedAt: nowMs } };
      }
      if (g.opponentEmail !== email) return { game: g, error: 'Only the challenged player can respond.' };
      if (action === 'decline') {
        return { game: { ...g, status: 'declined', endedAt: nowMs } };
      }
      const challengerIsWhite =
        g.challengerColorPref === 'w'
          ? true
          : g.challengerColorPref === 'b'
          ? false
          : Math.random() < 0.5;
      return {
        game: {
          ...g,
          status: 'active',
          whiteEmail: challengerIsWhite ? g.challengerEmail : g.opponentEmail,
          whiteName: challengerIsWhite ? g.challengerName : g.opponentName,
          blackEmail: challengerIsWhite ? g.opponentEmail : g.challengerEmail,
          blackName: challengerIsWhite ? g.opponentName : g.challengerName,
          whiteClockMs: g.baseMs,
          blackClockMs: g.baseMs,
          startedAt: nowMs,
          lastMoveAt: null,
        },
      };
    },
    getServerNow
  );
}

export async function makeFriendlyMove(
  code: string,
  gameId: string,
  userEmail: string,
  from: string,
  to: string,
  promotion: string | undefined,
  getServerNow: () => number
) {
  const email = normalizeEmail(userEmail);
  return mutateFriendlyGame(
    code,
    gameId,
    (g, nowMs) => {
      if (g.status !== 'active') return { game: g, error: 'Game is not active.' };
      const expected = g.turn === 'w' ? g.whiteEmail : g.blackEmail;
      if (email !== expected) return { game: g, error: 'Not your turn.' };

      const elapsed = g.lastMoveAt && g.moves.length > 0 ? Math.max(0, nowMs - g.lastMoveAt) : 0;
      if (g.turn === 'w' && g.whiteClockMs - elapsed <= 0) {
        return {
          game: {
            ...g,
            whiteClockMs: 0,
            status: 'finished',
            winnerColor: 'b',
            winnerEmail: g.blackEmail,
            resultText: '0-1',
            endReason: 'timeout',
            endedAt: nowMs,
            lastMoveAt: null,
            drawOfferFrom: null,
            takebackOfferFrom: null,
          },
        };
      }
      if (g.turn === 'b' && g.blackClockMs - elapsed <= 0) {
        return {
          game: {
            ...g,
            blackClockMs: 0,
            status: 'finished',
            winnerColor: 'w',
            winnerEmail: g.whiteEmail,
            resultText: '1-0',
            endReason: 'timeout',
            endedAt: nowMs,
            lastMoveAt: null,
            drawOfferFrom: null,
            takebackOfferFrom: null,
          },
        };
      }

      const chess = new Chess(g.fen);
      let moved;
      try {
        moved = chess.move({
          from,
          to,
          promotion: (promotion as 'q' | 'r' | 'b' | 'n' | undefined) || undefined,
        });
      } catch {
        return { game: g, error: 'Illegal move.' };
      }
      if (!moved) return { game: g, error: 'Illegal move.' };

      const next: FriendlyGame = {
        ...g,
        moves: [...g.moves],
      };

      if (moved.color === 'w') {
        next.whiteClockMs = Math.max(0, g.whiteClockMs - elapsed) + (g.moves.length > 0 ? g.incrementMs : 0);
      } else {
        next.blackClockMs = Math.max(0, g.blackClockMs - elapsed) + g.incrementMs;
      }

      next.fen = chess.fen();
      next.turn = chess.turn();
      next.lastMoveAt = nowMs;
      next.drawOfferFrom = null;
      next.takebackOfferFrom = null;
      next.moves.push({
        ply: next.moves.length + 1,
        san: moved.san,
        uci: `${moved.from}${moved.to}${moved.promotion || ''}`,
        from: moved.from,
        to: moved.to,
        ...(moved.promotion ? { promotion: moved.promotion } : {}),
        color: moved.color,
        fen: next.fen,
        timestamp: nowMs,
        thinkMs: elapsed,
        whiteClockMs: next.whiteClockMs,
        blackClockMs: next.blackClockMs,
      });

      const pgnChess = new Chess();
      for (const mv of next.moves) {
        pgnChess.move({ from: mv.from, to: mv.to, promotion: mv.promotion as 'q' | 'r' | 'b' | 'n' | undefined });
      }
      pgnChess.setHeader('Event', 'Unrated Friendly Match');
      pgnChess.setHeader('White', next.whiteName || 'White');
      pgnChess.setHeader('Black', next.blackName || 'Black');
      pgnChess.setHeader('TimeControl', next.timeControlLabel);
      finalizeFriendlyFromChess(next, pgnChess, nowMs);
      pgnChess.setHeader(
        'Result',
        next.status === 'finished'
          ? next.winnerColor === 'w'
            ? '1-0'
            : next.winnerColor === 'b'
            ? '0-1'
            : '1/2-1/2'
          : '*'
      );
      next.pgn = pgnChess.pgn();
      return { game: next };
    },
    getServerNow
  );
}

export async function resignFriendlyGame(
  code: string,
  gameId: string,
  userEmail: string,
  getServerNow: () => number
) {
  const email = normalizeEmail(userEmail);
  return mutateFriendlyGame(
    code,
    gameId,
    (g, nowMs) => {
      if (g.status !== 'active') return { game: g };
      if (email === g.whiteEmail) {
        return {
          game: {
            ...g,
            status: 'finished',
            winnerColor: 'b',
            winnerEmail: g.blackEmail,
            resultText: '0-1',
            endReason: 'resignation',
            endedAt: nowMs,
            lastMoveAt: null,
            drawOfferFrom: null,
            takebackOfferFrom: null,
          },
        };
      }
      if (email === g.blackEmail) {
        return {
          game: {
            ...g,
            status: 'finished',
            winnerColor: 'w',
            winnerEmail: g.whiteEmail,
            resultText: '1-0',
            endReason: 'resignation',
            endedAt: nowMs,
            lastMoveAt: null,
            drawOfferFrom: null,
            takebackOfferFrom: null,
          },
        };
      }
      return { game: g, error: 'Only participants can resign.' };
    },
    getServerNow
  );
}

export async function offerFriendlyDraw(
  code: string,
  gameId: string,
  userEmail: string,
  getServerNow: () => number
) {
  const email = normalizeEmail(userEmail);
  return mutateFriendlyGame(
    code,
    gameId,
    (g) => {
      if (g.status !== 'active') return { game: g };
      if (email === g.whiteEmail) return { game: { ...g, drawOfferFrom: 'w' } };
      if (email === g.blackEmail) return { game: { ...g, drawOfferFrom: 'b' } };
      return { game: g, error: 'Only participants can offer a draw.' };
    },
    getServerNow
  );
}

export async function respondFriendlyDraw(
  code: string,
  gameId: string,
  userEmail: string,
  accept: boolean,
  getServerNow: () => number
) {
  const email = normalizeEmail(userEmail);
  return mutateFriendlyGame(
    code,
    gameId,
    (g, nowMs) => {
      if (g.status !== 'active' || !g.drawOfferFrom) return { game: g, error: 'No draw offer to respond to.' };
      const myColor: Color | null =
        email === g.whiteEmail ? 'w' : email === g.blackEmail ? 'b' : null;
      if (!myColor || myColor === g.drawOfferFrom) return { game: g, error: 'Invalid draw response.' };
      if (!accept) return { game: { ...g, drawOfferFrom: null } };
      return {
        game: {
          ...g,
          status: 'finished',
          winnerColor: null,
          winnerEmail: null,
          resultText: '½-½',
          endReason: 'draw_agreement',
          endedAt: nowMs,
          lastMoveAt: null,
          drawOfferFrom: null,
          takebackOfferFrom: null,
        },
      };
    },
    getServerNow
  );
}

export async function requestFriendlyTakeback(
  code: string,
  gameId: string,
  userEmail: string,
  getServerNow: () => number
) {
  const email = normalizeEmail(userEmail);
  return mutateFriendlyGame(
    code,
    gameId,
    (g) => {
      if (g.status !== 'active') return { game: g, error: 'Game is not active.' };
      const myColor: Color | null =
        email === g.whiteEmail ? 'w' : email === g.blackEmail ? 'b' : null;
      if (!myColor) return { game: g, error: 'Only participants can request a takeback.' };
      if (!g.moves.some((mv) => mv.color === myColor)) {
        return { game: g, error: 'Make a move before requesting a takeback.' };
      }
      if (g.takebackOfferFrom === myColor) {
        return { game: g, error: 'Takeback request already sent.' };
      }
      return { game: { ...g, takebackOfferFrom: myColor } };
    },
    getServerNow
  );
}

export async function respondFriendlyTakeback(
  code: string,
  gameId: string,
  userEmail: string,
  accept: boolean,
  getServerNow: () => number
) {
  const email = normalizeEmail(userEmail);
  return mutateFriendlyGame(
    code,
    gameId,
    (g, nowMs) => {
      if (g.status !== 'active' || !g.takebackOfferFrom) {
        return { game: g, error: 'No takeback request to respond to.' };
      }
      const myColor: Color | null =
        email === g.whiteEmail ? 'w' : email === g.blackEmail ? 'b' : null;
      if (!myColor || myColor === g.takebackOfferFrom) {
        return { game: g, error: 'Invalid takeback response.' };
      }
      if (!accept) {
        return { game: { ...g, takebackOfferFrom: null } };
      }
      const rolled = applyTakebackRollback(g.moves, g.takebackOfferFrom, g.baseMs, nowMs, {
        event: 'Unrated Friendly Match',
        white: g.whiteName || 'White',
        black: g.blackName || 'Black',
        timeControl: g.timeControlLabel,
      });
      return {
        game: {
          ...g,
          ...rolled,
          drawOfferFrom: null,
          takebackOfferFrom: null,
        },
      };
    },
    getServerNow
  );
}

export async function claimFriendlyTimeout(
  code: string,
  gameId: string,
  getServerNow: () => number
) {
  return mutateFriendlyGame(
    code,
    gameId,
    (g, nowMs) => {
      if (g.status !== 'active' || !g.lastMoveAt || g.moves.length === 0) {
        return { game: g, error: 'Clock not running.' };
      }
      const elapsed = Math.max(0, nowMs - g.lastMoveAt);
      if (g.turn === 'w' && g.whiteClockMs - elapsed <= 0) {
        return {
          game: {
            ...g,
            whiteClockMs: 0,
            status: 'finished',
            winnerColor: 'b',
            winnerEmail: g.blackEmail,
            resultText: '0-1',
            endReason: 'timeout',
            endedAt: nowMs,
            lastMoveAt: null,
            drawOfferFrom: null,
            takebackOfferFrom: null,
          },
        };
      }
      if (g.turn === 'b' && g.blackClockMs - elapsed <= 0) {
        return {
          game: {
            ...g,
            blackClockMs: 0,
            status: 'finished',
            winnerColor: 'w',
            winnerEmail: g.whiteEmail,
            resultText: '1-0',
            endReason: 'timeout',
            endedAt: nowMs,
            lastMoveAt: null,
            drawOfferFrom: null,
            takebackOfferFrom: null,
          },
        };
      }
      return { game: g, error: 'Clock has not expired yet.' };
    },
    getServerNow
  );
}

export function isFriendlyCloudReady(): boolean {
  return isUsingFirebase();
}

// ============================================================================
// SHAREABLE CODE ROOMS (Play a friend even WITHOUT logging in!)
// Stored under /friendlyRooms/{roomCode} — completely isolated from tournament
// ============================================================================

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizeRoomCode(raw: string): string {
  return (raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

export function generateRoomCode(): string {
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
  }
  return out;
}

export function getOrCreateGuestId(): string {
  try {
    const existing = localStorage.getItem(LS_GUEST_ID);
    if (existing) return existing;
    const fresh = uid('guest');
    localStorage.setItem(LS_GUEST_ID, fresh);
    return fresh;
  } catch {
    return uid('guest');
  }
}

export function getSavedGuestName(): string {
  try {
    return localStorage.getItem(LS_GUEST_NAME) || '';
  } catch {
    return '';
  }
}

export function saveGuestName(name: string) {
  try {
    if (name.trim()) localStorage.setItem(LS_GUEST_NAME, name.trim().slice(0, 32));
  } catch {
    // ignore
  }
}

function normalizeRoom(r: FriendlyRoom): FriendlyRoom {
  return {
    ...r,
    roomCode: normalizeRoomCode(r.roomCode),
    moves: Array.isArray(r.moves) ? r.moves : Object.values(r.moves || {}),
    fen: r.fen || START_FEN,
    pgn: r.pgn || '',
    turn: r.turn === 'b' ? 'b' : 'w',
    whiteId: r.whiteId || null,
    blackId: r.blackId || null,
    winnerId: r.winnerId || null,
  };
}

function readLocalRooms(): Record<string, FriendlyRoom> {
  try {
    const raw = localStorage.getItem(LS_FRIENDLY_ROOMS);
    return raw ? (JSON.parse(raw) as Record<string, FriendlyRoom>) : {};
  } catch {
    return {};
  }
}

function writeLocalRooms(map: Record<string, FriendlyRoom>) {
  try {
    localStorage.setItem(LS_FRIENDLY_ROOMS, JSON.stringify(map));
  } catch {
    // ignore
  }
}

function emitLocalRoom(roomCode: string) {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel(BC_ROOMS);
      bc.postMessage({ roomCode });
      bc.close();
    }
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent('nyca-local-room', { detail: { roomCode } }));
}

export function getRoomLiveClocks(r: FriendlyRoom, nowMs: number): { w: number; b: number } {
  let w = r.whiteClockMs;
  let b = r.blackClockMs;
  if (r.status === 'active' && r.lastMoveAt && r.moves.length > 0) {
    const elapsed = Math.max(0, nowMs - r.lastMoveAt);
    if (r.turn === 'w') w = Math.max(0, w - elapsed);
    else b = Math.max(0, b - elapsed);
  }
  return { w, b };
}

export function subscribeFriendlyRoom(
  rawRoomCode: string,
  cb: (room: FriendlyRoom | null) => void
): () => void {
  const roomCode = normalizeRoomCode(rawRoomCode);
  if (!roomCode) {
    cb(null);
    return () => {};
  }
  const rtdb = getFriendlyRtdb();
  if (rtdb) {
    return onValue(
      ref(rtdb, `friendlyRooms/${roomCode}`),
      (snap) => {
        const val = snap.val() as FriendlyRoom | null;
        cb(val ? normalizeRoom(val) : null);
      },
      () => {
        // Keep current room view on transient read errors
      }
    );
  }

  const read = () => {
    const r = readLocalRooms()[roomCode];
    cb(r ? normalizeRoom(r) : null);
  };
  read();

  let bc: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      bc = new BroadcastChannel(BC_ROOMS);
      bc.onmessage = (ev) => {
        if (ev.data?.roomCode === roomCode) read();
      };
    }
  } catch {
    bc = null;
  }
  const onCustom = (ev: Event) => {
    if ((ev as CustomEvent).detail?.roomCode === roomCode) read();
  };
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === LS_FRIENDLY_ROOMS) read();
  };
  window.addEventListener('nyca-local-room', onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    bc?.close();
    window.removeEventListener('nyca-local-room', onCustom);
    window.removeEventListener('storage', onStorage);
  };
}

async function mutateRoom(
  rawRoomCode: string,
  updater: (r: FriendlyRoom, nowMs: number) => { room: FriendlyRoom; error?: string },
  getServerNow: () => number
): Promise<{ ok: boolean; error?: string; room?: FriendlyRoom }> {
  const roomCode = normalizeRoomCode(rawRoomCode);
  const rtdb = getFriendlyRtdb();
  const nowMs = getServerNow();

  if (rtdb) {
    try {
      const txRes = await runSafeRtdbTransaction<FriendlyRoom>(
        ref(rtdb, `friendlyRooms/${roomCode}`),
        (raw) => {
          const res = updater(normalizeRoom(raw), nowMs);
          if (res.error) return { error: res.error };
          return { value: { ...res.room, updatedAt: nowMs } };
        },
        `Room ${roomCode} not found.`
      );
      if (!txRes.ok) {
        return { ok: false, error: txRes.error || 'Update rejected by database.' };
      }
      return { ok: true, room: txRes.value ? normalizeRoom(txRes.value) : undefined };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? `${err.message} — Make sure Firebase RTDB rules allow /friendlyRooms.`
            : 'Could not update room.',
      };
    }
  }

  const map = readLocalRooms();
  const cur = map[roomCode];
  if (!cur) return { ok: false, error: `Room ${roomCode} not found.` };
  const res = updater(normalizeRoom(cur), nowMs);
  if (res.error) return { ok: false, error: res.error };
  map[roomCode] = { ...res.room, updatedAt: nowMs };
  writeLocalRooms(map);
  emitLocalRoom(roomCode);
  return { ok: true, room: map[roomCode] };
}

export async function createFriendlyRoom(opts: {
  hostId: string;
  hostName: string;
  colorPref: 'random' | 'w' | 'b';
  baseMinutes: number;
  incrementSec: number;
  getServerNow: () => number;
}): Promise<{ ok: boolean; error?: string; room?: FriendlyRoom }> {
  const roomCode = generateRoomCode();
  const baseMin = Math.max(1, Math.min(120, Math.round(opts.baseMinutes || 5)));
  const incSec = Math.max(0, Math.min(60, Math.round(opts.incrementSec || 0)));
  const baseMs = baseMin * 60_000;
  const incrementMs = incSec * 1000;
  const nowMs = opts.getServerNow();
  const cleanHost = (opts.hostName || 'Player 1').trim().slice(0, 32) || 'Player 1';

  const room: FriendlyRoom = {
    roomCode,
    status: 'waiting',
    hostId: opts.hostId,
    hostName: cleanHost,
    hostColorPref: opts.colorPref,
    whiteId: null,
    whiteName: null,
    blackId: null,
    blackName: null,
    timeControlLabel: `${baseMin}+${incSec}`,
    baseMs,
    incrementMs,
    fen: START_FEN,
    moves: [],
    pgn: '',
    whiteClockMs: baseMs,
    blackClockMs: baseMs,
    turn: 'w',
    lastMoveAt: null,
    drawOfferFrom: null,
    takebackOfferFrom: null,
    winnerId: null,
    winnerColor: null,
    resultText: null,
    endReason: null,
    createdAt: nowMs,
    startedAt: null,
    endedAt: null,
    updatedAt: nowMs,
  };

  const rtdb = getFriendlyRtdb();
  if (rtdb) {
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const candidateCode = attempt === 0 ? roomCode : generateRoomCode();
        const candidateRoom: FriendlyRoom = { ...room, roomCode: candidateCode };
        const tx = await runTransaction(
          ref(rtdb, `friendlyRooms/${candidateCode}`),
          (existing) => (existing ? undefined : stripUndefined(candidateRoom)),
          { applyLocally: false }
        );
        if (tx.committed) {
          return { ok: true, room: candidateRoom };
        }
      }
      return { ok: false, error: 'Could not allocate an unused room code. Please try again.' };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? `Could not create room: ${err.message}. Publish /friendlyRooms rule in Firebase RTDB.`
            : 'Could not create room.',
      };
    }
  }

  const map = readLocalRooms();
  let localCode = roomCode;
  for (let attempt = 0; attempt < 3 && map[localCode]; attempt++) {
    localCode = generateRoomCode();
  }
  const finalRoom: FriendlyRoom = { ...room, roomCode: localCode };
  map[localCode] = finalRoom;
  writeLocalRooms(map);
  emitLocalRoom(localCode);
  return { ok: true, room: finalRoom };
}

export async function joinFriendlyRoom(
  rawRoomCode: string,
  playerId: string,
  playerName: string,
  getServerNow: () => number
): Promise<{ ok: boolean; error?: string; room?: FriendlyRoom; role?: 'player' | 'spectator' }> {
  const roomCode = normalizeRoomCode(rawRoomCode);
  if (!roomCode) return { ok: false, error: 'Enter a valid room code.' };
  const cleanName = (playerName || 'Friend').trim().slice(0, 32) || 'Friend';

  let role: 'player' | 'spectator' = 'spectator';
  const res = await mutateRoom(
    roomCode,
    (r, nowMs) => {
      if (r.hostId === playerId || r.whiteId === playerId || r.blackId === playerId) {
        role = 'player';
        return { room: r };
      }
      if (r.status !== 'waiting') {
        role = 'spectator';
        return { room: r };
      }
      role = 'player';
      const hostIsWhite =
        r.hostColorPref === 'w'
          ? true
          : r.hostColorPref === 'b'
          ? false
          : Math.random() < 0.5;
      return {
        room: {
          ...r,
          status: 'active',
          whiteId: hostIsWhite ? r.hostId : playerId,
          whiteName: hostIsWhite ? r.hostName : cleanName,
          blackId: hostIsWhite ? playerId : r.hostId,
          blackName: hostIsWhite ? cleanName : r.hostName,
          whiteClockMs: r.baseMs,
          blackClockMs: r.baseMs,
          startedAt: nowMs,
          lastMoveAt: null,
        },
      };
    },
    getServerNow
  );
  return { ...res, role };
}

function finalizeRoomFromChess(r: FriendlyRoom, chess: Chess, nowMs: number) {
  if (!chess.isGameOver()) return;
  r.status = 'finished';
  r.endedAt = nowMs;
  r.lastMoveAt = null;
  r.drawOfferFrom = null;
  r.takebackOfferFrom = null;
  if (chess.isCheckmate()) {
    const wc: Color = chess.turn() === 'w' ? 'b' : 'w';
    r.winnerColor = wc;
    r.winnerId = wc === 'w' ? r.whiteId : r.blackId;
    r.resultText = wc === 'w' ? '1-0' : '0-1';
    r.endReason = 'checkmate';
    return;
  }
  r.winnerColor = null;
  r.winnerId = null;
  r.resultText = '½-½';
  if (chess.isInsufficientMaterial()) r.endReason = 'insufficient_material';
  else if (chess.isThreefoldRepetition()) r.endReason = 'threefold_repetition';
  else if (chess.isStalemate()) r.endReason = 'stalemate';
  else r.endReason = 'fifty_move';
}

export async function makeRoomMove(
  roomCode: string,
  playerId: string,
  from: string,
  to: string,
  promotion: string | undefined,
  getServerNow: () => number
) {
  return mutateRoom(
    roomCode,
    (r, nowMs) => {
      if (r.status !== 'active') return { room: r, error: 'Game is not active.' };
      const expected = r.turn === 'w' ? r.whiteId : r.blackId;
      if (playerId !== expected) return { room: r, error: 'Not your turn.' };

      const elapsed = r.lastMoveAt && r.moves.length > 0 ? Math.max(0, nowMs - r.lastMoveAt) : 0;
      if (r.turn === 'w' && r.whiteClockMs - elapsed <= 0) {
        return {
          room: {
            ...r,
            whiteClockMs: 0,
            status: 'finished',
            winnerColor: 'b',
            winnerId: r.blackId,
            resultText: '0-1',
            endReason: 'timeout',
            endedAt: nowMs,
            lastMoveAt: null,
            drawOfferFrom: null,
            takebackOfferFrom: null,
          },
        };
      }
      if (r.turn === 'b' && r.blackClockMs - elapsed <= 0) {
        return {
          room: {
            ...r,
            blackClockMs: 0,
            status: 'finished',
            winnerColor: 'w',
            winnerId: r.whiteId,
            resultText: '1-0',
            endReason: 'timeout',
            endedAt: nowMs,
            lastMoveAt: null,
            drawOfferFrom: null,
            takebackOfferFrom: null,
          },
        };
      }

      const chess = new Chess(r.fen);
      let moved;
      try {
        moved = chess.move({
          from,
          to,
          promotion: (promotion as 'q' | 'r' | 'b' | 'n' | undefined) || undefined,
        });
      } catch {
        return { room: r, error: 'Illegal move.' };
      }
      if (!moved) return { room: r, error: 'Illegal move.' };

      const next: FriendlyRoom = { ...r, moves: [...r.moves] };
      if (moved.color === 'w') {
        next.whiteClockMs = Math.max(0, r.whiteClockMs - elapsed) + (r.moves.length > 0 ? r.incrementMs : 0);
      } else {
        next.blackClockMs = Math.max(0, r.blackClockMs - elapsed) + r.incrementMs;
      }
      next.fen = chess.fen();
      next.turn = chess.turn();
      next.lastMoveAt = nowMs;
      next.drawOfferFrom = null;
      next.takebackOfferFrom = null;
      next.moves.push({
        ply: next.moves.length + 1,
        san: moved.san,
        uci: `${moved.from}${moved.to}${moved.promotion || ''}`,
        from: moved.from,
        to: moved.to,
        ...(moved.promotion ? { promotion: moved.promotion } : {}),
        color: moved.color,
        fen: next.fen,
        timestamp: nowMs,
        thinkMs: elapsed,
        whiteClockMs: next.whiteClockMs,
        blackClockMs: next.blackClockMs,
      });

      const pgnChess = new Chess();
      for (const mv of next.moves) {
        pgnChess.move({ from: mv.from, to: mv.to, promotion: mv.promotion as 'q' | 'r' | 'b' | 'n' | undefined });
      }
      pgnChess.setHeader('Event', `Friendly Room ${r.roomCode}`);
      pgnChess.setHeader('White', next.whiteName || 'White');
      pgnChess.setHeader('Black', next.blackName || 'Black');
      pgnChess.setHeader('TimeControl', next.timeControlLabel);
      finalizeRoomFromChess(next, pgnChess, nowMs);
      pgnChess.setHeader(
        'Result',
        next.status === 'finished'
          ? next.winnerColor === 'w'
            ? '1-0'
            : next.winnerColor === 'b'
            ? '0-1'
            : '1/2-1/2'
          : '*'
      );
      next.pgn = pgnChess.pgn();
      return { room: next };
    },
    getServerNow
  );
}

export async function resignFriendlyRoom(
  roomCode: string,
  playerId: string,
  getServerNow: () => number
) {
  return mutateRoom(
    roomCode,
    (r, nowMs) => {
      if (r.status !== 'active') return { room: r };
      if (playerId === r.whiteId) {
        return {
          room: {
            ...r,
            status: 'finished',
            winnerColor: 'b',
            winnerId: r.blackId,
            resultText: '0-1',
            endReason: 'resignation',
            endedAt: nowMs,
            lastMoveAt: null,
            drawOfferFrom: null,
            takebackOfferFrom: null,
          },
        };
      }
      if (playerId === r.blackId) {
        return {
          room: {
            ...r,
            status: 'finished',
            winnerColor: 'w',
            winnerId: r.whiteId,
            resultText: '1-0',
            endReason: 'resignation',
            endedAt: nowMs,
            lastMoveAt: null,
            drawOfferFrom: null,
            takebackOfferFrom: null,
          },
        };
      }
      return { room: r, error: 'Only seated players can resign.' };
    },
    getServerNow
  );
}

export async function offerRoomDraw(
  roomCode: string,
  playerId: string,
  getServerNow: () => number
) {
  return mutateRoom(
    roomCode,
    (r) => {
      if (r.status !== 'active') return { room: r };
      if (playerId === r.whiteId) return { room: { ...r, drawOfferFrom: 'w' } };
      if (playerId === r.blackId) return { room: { ...r, drawOfferFrom: 'b' } };
      return { room: r, error: 'Only seated players can offer a draw.' };
    },
    getServerNow
  );
}

export async function respondRoomDraw(
  roomCode: string,
  playerId: string,
  accept: boolean,
  getServerNow: () => number
) {
  return mutateRoom(
    roomCode,
    (r, nowMs) => {
      if (r.status !== 'active' || !r.drawOfferFrom) return { room: r, error: 'No draw offer to respond to.' };
      const myColor: Color | null =
        playerId === r.whiteId ? 'w' : playerId === r.blackId ? 'b' : null;
      if (!myColor || myColor === r.drawOfferFrom) return { room: r, error: 'Invalid draw response.' };
      if (!accept) return { room: { ...r, drawOfferFrom: null } };
      return {
        room: {
          ...r,
          status: 'finished',
          winnerColor: null,
          winnerId: null,
          resultText: '½-½',
          endReason: 'draw_agreement',
          endedAt: nowMs,
          lastMoveAt: null,
          drawOfferFrom: null,
          takebackOfferFrom: null,
        },
      };
    },
    getServerNow
  );
}

export async function requestRoomTakeback(
  roomCode: string,
  playerId: string,
  getServerNow: () => number
) {
  return mutateRoom(
    roomCode,
    (r) => {
      if (r.status !== 'active') return { room: r, error: 'Game is not active.' };
      const myColor: Color | null =
        playerId === r.whiteId ? 'w' : playerId === r.blackId ? 'b' : null;
      if (!myColor) return { room: r, error: 'Only seated players can request a takeback.' };
      if (!r.moves.some((mv) => mv.color === myColor)) {
        return { room: r, error: 'Make a move before requesting a takeback.' };
      }
      if (r.takebackOfferFrom === myColor) {
        return { room: r, error: 'Takeback request already sent.' };
      }
      return { room: { ...r, takebackOfferFrom: myColor } };
    },
    getServerNow
  );
}

export async function respondRoomTakeback(
  roomCode: string,
  playerId: string,
  accept: boolean,
  getServerNow: () => number
) {
  return mutateRoom(
    roomCode,
    (r, nowMs) => {
      if (r.status !== 'active' || !r.takebackOfferFrom) {
        return { room: r, error: 'No takeback request to respond to.' };
      }
      const myColor: Color | null =
        playerId === r.whiteId ? 'w' : playerId === r.blackId ? 'b' : null;
      if (!myColor || myColor === r.takebackOfferFrom) {
        return { room: r, error: 'Invalid takeback response.' };
      }
      if (!accept) {
        return { room: { ...r, takebackOfferFrom: null } };
      }
      const rolled = applyTakebackRollback(r.moves, r.takebackOfferFrom, r.baseMs, nowMs, {
        event: `Friendly Room ${r.roomCode}`,
        white: r.whiteName || 'White',
        black: r.blackName || 'Black',
        timeControl: r.timeControlLabel,
      });
      return {
        room: {
          ...r,
          ...rolled,
          drawOfferFrom: null,
          takebackOfferFrom: null,
        },
      };
    },
    getServerNow
  );
}

export async function claimRoomTimeout(
  roomCode: string,
  getServerNow: () => number
) {
  return mutateRoom(
    roomCode,
    (r, nowMs) => {
      if (r.status !== 'active' || !r.lastMoveAt || r.moves.length === 0) {
        return { room: r, error: 'Clock not running.' };
      }
      const elapsed = Math.max(0, nowMs - r.lastMoveAt);
      if (r.turn === 'w' && r.whiteClockMs - elapsed <= 0) {
        return {
          room: {
            ...r,
            whiteClockMs: 0,
            status: 'finished',
            winnerColor: 'b',
            winnerId: r.blackId,
            resultText: '0-1',
            endReason: 'timeout',
            endedAt: nowMs,
            lastMoveAt: null,
            drawOfferFrom: null,
            takebackOfferFrom: null,
          },
        };
      }
      if (r.turn === 'b' && r.blackClockMs - elapsed <= 0) {
        return {
          room: {
            ...r,
            blackClockMs: 0,
            status: 'finished',
            winnerColor: 'w',
            winnerId: r.whiteId,
            resultText: '1-0',
            endReason: 'timeout',
            endedAt: nowMs,
            lastMoveAt: null,
            drawOfferFrom: null,
            takebackOfferFrom: null,
          },
        };
      }
      return { room: r, error: 'Clock has not expired yet.' };
    },
    getServerNow
  );
}

export async function rematchFriendlyRoom(
  roomCode: string,
  playerId: string,
  getServerNow: () => number
) {
  return mutateRoom(
    roomCode,
    (r, nowMs) => {
      if (r.status !== 'finished') return { room: r, error: 'Finish the current game first.' };
      if (playerId !== r.whiteId && playerId !== r.blackId) {
        return { room: r, error: 'Only seated players can start a rematch.' };
      }
      return {
        room: {
          ...r,
          status: 'active',
          whiteId: r.blackId,
          whiteName: r.blackName,
          blackId: r.whiteId,
          blackName: r.whiteName,
          fen: START_FEN,
          moves: [],
          pgn: '',
          whiteClockMs: r.baseMs,
          blackClockMs: r.baseMs,
          turn: 'w',
          lastMoveAt: null,
          drawOfferFrom: null,
          takebackOfferFrom: null,
          winnerId: null,
          winnerColor: null,
          resultText: null,
          endReason: null,
          startedAt: nowMs,
          endedAt: null,
        },
      };
    },
    getServerNow
  );
}
