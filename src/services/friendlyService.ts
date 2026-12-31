import { Chess } from 'chess.js';
import { onValue, ref, runTransaction, set } from 'firebase/database';
import { START_FEN, uid } from '../chess/bracket';
import { isPlayerBannedOrDQ } from '../chess/scoring';
import { normalizeEmail } from '../config/tournamentConfig';
import { getFirebaseBundle } from './firebaseApp';
import {
  Color,
  FriendlyGame,
  Tournament,
  TournamentRuntimeConfig,
} from '../types/tournament';

const LS_FRIENDLY = 'nyca27_friendly_games_v1';
const BC_NAME = 'nyca27-friendly-v1';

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

function isUsingFirebase(): boolean {
  return Boolean(getFirebaseBundle()?.rtdb);
}

export function subscribeFriendlyGames(
  rawCode: string,
  cb: (games: FriendlyGame[]) => void
): () => void {
  const code = rawCode.toUpperCase();
  const bundle = getFirebaseBundle();
  if (bundle?.rtdb) {
    return onValue(
      ref(bundle.rtdb, `friendly/${code}`),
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
        // Silent fallback if rules haven't been updated yet
        cb([]);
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
  const bundle = getFirebaseBundle();
  const nowMs = getServerNow();

  if (bundle?.rtdb) {
    let errorMsg: string | undefined;
    let committed = false;
    try {
      const tx = await runTransaction(
        ref(bundle.rtdb, `friendly/${code}/${gameId}`),
        (raw: FriendlyGame | null) => {
          if (!raw) {
            errorMsg = 'Friendly game not found.';
            committed = false;
            return undefined; // Never return null (would delete node on cold cache!)
          }
          const res = updater(normalizeGame(raw), nowMs);
          if (res.error) {
            errorMsg = res.error;
            committed = false;
            return undefined;
          }
          committed = true;
          return { ...res.game, updatedAt: nowMs };
        }
      );
      if (!committed || !tx.committed) {
        return { ok: false, error: errorMsg || 'Update rejected by database.' };
      }
      const after = tx.snapshot.val() as FriendlyGame | null;
      return { ok: true, game: after ? normalizeGame(after) : undefined };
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
    winnerEmail: null,
    winnerColor: null,
    resultText: null,
    endReason: null,
    createdAt: nowMs,
    startedAt: null,
    endedAt: null,
    updatedAt: nowMs,
  };

  const bundle = getFirebaseBundle();
  if (bundle?.rtdb) {
    try {
      await set(ref(bundle.rtdb, `friendly/${code}/${id}`), game);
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
      next.moves.push({
        ply: next.moves.length + 1,
        san: moved.san,
        uci: `${moved.from}${moved.to}${moved.promotion || ''}`,
        from: moved.from,
        to: moved.to,
        promotion: moved.promotion,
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
      next.pgn = pgnChess.pgn();

      finalizeFriendlyFromChess(next, chess, nowMs);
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
      if (g.status !== 'active' || !g.drawOfferFrom) return { game: g };
      const myColor: Color | null =
        email === g.whiteEmail ? 'w' : email === g.blackEmail ? 'b' : null;
      if (!myColor || myColor === g.drawOfferFrom) return { game: g };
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
      if (g.status !== 'active' || !g.lastMoveAt || g.moves.length === 0) return { game: g };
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
          },
        };
      }
      return { game: g };
    },
    getServerNow
  );
}

export function isFriendlyCloudReady(): boolean {
  return isUsingFirebase();
}
