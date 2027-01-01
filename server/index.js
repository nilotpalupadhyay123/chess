/**
 * Legacy local HTTP + WebSocket tournament server.
 * Production uses Firebase (Auth + Cloud Firestore + Realtime Database).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { Chess } from 'chess.js';

const PORT = Number(process.env.PORT || 3001);
const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const DATA_DIR = path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'tournaments.json');

fs.mkdirSync(DATA_DIR, { recursive: true });

/** @type {Record<string, any>} */
let tournaments = {};
try {
  if (fs.existsSync(DATA_FILE)) {
    tournaments = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  }
} catch (err) {
  console.warn('[server] Failed to load tournaments.json, starting empty:', err.message);
}

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(DATA_FILE, JSON.stringify(tournaments, null, 2));
    } catch (err) {
      console.error('[server] Failed to persist tournaments:', err);
    }
  }, 250);
}

// ---------- Server-side tournament helpers (authoritative clocks + moves) ----------

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AVATAR_COLORS = ['#81b64c', '#5c8bb0', '#e58f2a', '#ca3431', '#9c6ade', '#1baca6', '#d97706', '#ec4899'];
const PLAYER_EMOJIS = ['🦁', '🐯', '🐺', '🦊', '🐼', '🦅', '🐉', '🦈', '⚡', '🔥', '👑', '🎯'];

const HOST_ONLY_ACTIONS = new Set([
  'UPDATE_META',
  'SET_PRIZES',
  'TOGGLE_PRIZE_PAID',
  'ADD_PLAYER',
  'BULK_ADD_PLAYERS',
  'REMOVE_PLAYER',
  'UPDATE_PLAYER',
  'MOVE_SEED',
  'REBUILD_BRACKET',
  'SWAP_MATCH_PLAYERS',
  'START_TOURNAMENT',
  'CONFIGURE_MATCH',
  'SWAP_MATCH_COLORS',
  'OPEN_MATCH',
  'START_MATCH',
  'PAUSE_MATCH',
  'RESUME_MATCH',
  'HOST_OVERRIDE_RESULT',
  'REMATCH_MATCH',
  'RESET_MATCH',
  'HOST_SEND_WARNING',
]);

function uid(prefix = '') {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36).slice(-4);
  return prefix ? `${prefix}_${ts}${rand}` : `${ts}${rand}`;
}

function createPlayer(name, seed) {
  const idx = (seed - 1) % AVATAR_COLORS.length;
  return {
    id: uid('p'),
    name: name.trim(),
    seed,
    avatarColor: AVATAR_COLORS[idx],
    emoji: PLAYER_EMOJIS[(seed - 1) % PLAYER_EMOJIS.length],
  };
}

function seededOrder(size) {
  let order = [1, 2];
  while (order.length < size) {
    const next = [];
    const sum = order.length * 2 + 1;
    for (const s of order) {
      next.push(s);
      next.push(sum - s);
    }
    order = next;
  }
  return order;
}

function roundLabel(round, totalRounds, isThirdPlace = false) {
  if (isThirdPlace) return '3rd Place Match';
  const fromFinal = totalRounds - round;
  if (fromFinal === 0) return 'Grand Final';
  if (fromFinal === 1) return 'Semifinals';
  if (fromFinal === 2) return 'Quarterfinals';
  return `Round ${round}`;
}

function advanceMatchWinner(matches, matchId, winnerId, winnerColor, endReason, resultText) {
  const m = matches[matchId];
  if (!m) return;
  m.status = 'finished';
  m.winnerId = winnerId;
  m.winnerColor = winnerColor;
  m.endReason = endReason;
  m.resultText = resultText;
  m.endedAt = Date.now();
  m.lastMoveAt = null;
  m.drawOfferFrom = null;

  if (winnerId && m.nextMatchId && matches[m.nextMatchId] && m.nextSlot) {
    if (m.nextSlot === 'white') matches[m.nextMatchId].whiteId = winnerId;
    else matches[m.nextMatchId].blackId = winnerId;
  }
  if (winnerId && m.loserNextMatchId && matches[m.loserNextMatchId] && m.loserNextSlot) {
    const loserId = m.whiteId === winnerId ? m.blackId : m.whiteId;
    if (loserId) {
      if (m.loserNextSlot === 'white') matches[m.loserNextMatchId].whiteId = loserId;
      else matches[m.loserNextMatchId].blackId = loserId;
    }
  }
}

function generateKnockoutBracket(opts) {
  const ordered = opts.shuffle
    ? [...opts.players].sort(() => Math.random() - 0.5).map((p, i) => ({ ...p, seed: i + 1, eliminated: false }))
    : [...opts.players].sort((a, b) => a.seed - b.seed).map((p, i) => ({ ...p, seed: i + 1, eliminated: false }));

  const n = Math.max(2, ordered.length);
  let bracketSize = 2;
  while (bracketSize < n) bracketSize *= 2;
  const totalRounds = Math.log2(bracketSize);
  const matches = {};
  const roundIds = [];

  for (let r = 1; r <= totalRounds; r++) {
    const count = bracketSize / Math.pow(2, r);
    const ids = [];
    for (let pos = 0; pos < count; pos++) {
      const id = `m_r${r}_${pos}`;
      ids.push(id);
      matches[id] = {
        id,
        tournamentId: opts.tournamentId,
        round: r,
        roundName: roundLabel(r, totalRounds),
        position: pos,
        nextMatchId: null,
        nextSlot: null,
        whiteId: null,
        blackId: null,
        status: 'pending',
        timeControl: { ...opts.defaultTimeControl },
        proctorPolicy: opts.proctorPolicy,
        fen: START_FEN,
        moves: [],
        pgn: '',
        whiteClockMs: opts.defaultTimeControl.baseMs,
        blackClockMs: opts.defaultTimeControl.baseMs,
        turn: 'w',
        lastMoveAt: null,
        pausedRemainingMs: null,
        whiteReady: false,
        blackReady: false,
        drawOfferFrom: null,
        winnerId: null,
        winnerColor: null,
        endReason: null,
        resultText: null,
        startedAt: null,
        endedAt: null,
        gameNumber: 1,
        previousGames: [],
        integrityEvents: [],
      };
    }
    roundIds.push(ids);
  }

  for (let r = 0; r < totalRounds - 1; r++) {
    roundIds[r].forEach((mId, i) => {
      matches[mId].nextMatchId = roundIds[r + 1][Math.floor(i / 2)];
      matches[mId].nextSlot = i % 2 === 0 ? 'white' : 'black';
    });
  }

  if (opts.includeThirdPlace && totalRounds >= 2) {
    const tpId = 'm_third_place';
    matches[tpId] = {
      id: tpId,
      tournamentId: opts.tournamentId,
      round: totalRounds,
      roundName: '3rd Place Match',
      position: 1,
      isThirdPlace: true,
      nextMatchId: null,
      nextSlot: null,
      whiteId: null,
      blackId: null,
      status: 'pending',
      timeControl: { ...opts.defaultTimeControl },
      proctorPolicy: opts.proctorPolicy,
      fen: START_FEN,
      moves: [],
      pgn: '',
      whiteClockMs: opts.defaultTimeControl.baseMs,
      blackClockMs: opts.defaultTimeControl.baseMs,
      turn: 'w',
      lastMoveAt: null,
      pausedRemainingMs: null,
      whiteReady: false,
      blackReady: false,
      drawOfferFrom: null,
      winnerId: null,
      winnerColor: null,
      endReason: null,
      resultText: null,
      startedAt: null,
      endedAt: null,
      gameNumber: 1,
      previousGames: [],
      integrityEvents: [],
    };
    const semis = roundIds[totalRounds - 2];
    if (semis[0]) {
      matches[semis[0]].loserNextMatchId = tpId;
      matches[semis[0]].loserNextSlot = 'white';
    }
    if (semis[1]) {
      matches[semis[1]].loserNextMatchId = tpId;
      matches[semis[1]].loserNextSlot = 'black';
    }
  }

  const seedSlots = seededOrder(bracketSize);
  const bySeed = new Map(ordered.map((p) => [p.seed, p]));
  const r1 = roundIds[0];
  for (let i = 0; i < r1.length; i++) {
    const m = matches[r1[i]];
    m.whiteId = bySeed.get(seedSlots[i * 2])?.id || null;
    m.blackId = bySeed.get(seedSlots[i * 2 + 1])?.id || null;
  }
  for (const mId of r1) {
    const m = matches[mId];
    if (m.whiteId && !m.blackId) advanceMatchWinner(matches, mId, m.whiteId, 'w', 'bye', 'BYE');
    else if (!m.whiteId && m.blackId) advanceMatchWinner(matches, mId, m.blackId, 'b', 'bye', 'BYE');
  }
  return { matches, totalRounds, players: ordered };
}

function recomputeStandings(t) {
  const matches = Object.values(t.matches);
  const finalMatch = matches.find((m) => m.round === t.totalRounds && !m.isThirdPlace);
  const thirdMatch = matches.find((m) => m.isThirdPlace);
  const eliminated = new Set();
  for (const m of matches) {
    if (m.status === 'finished' && m.winnerId && !m.isThirdPlace) {
      const loser = m.whiteId === m.winnerId ? m.blackId : m.whiteId;
      if (loser) eliminated.add(loser);
    }
  }
  t.players = t.players.map((p) => ({ ...p, eliminated: eliminated.has(p.id) }));
  t.championId = finalMatch?.status === 'finished' ? finalMatch.winnerId : null;
  t.runnerUpId =
    finalMatch?.status === 'finished' && finalMatch.winnerId
      ? finalMatch.whiteId === finalMatch.winnerId
        ? finalMatch.blackId
        : finalMatch.whiteId
      : null;
  t.thirdPlaceId = thirdMatch?.status === 'finished' ? thirdMatch.winnerId : null;
  t.prizes = (t.prizes || []).map((pr, idx) => {
    if (idx === 0 && t.championId) return { ...pr, winnerId: t.championId };
    if (idx === 1 && t.runnerUpId) return { ...pr, winnerId: t.runnerUpId };
    if (idx === 2 && t.thirdPlaceId) return { ...pr, winnerId: t.thirdPlaceId };
    return pr;
  });
  t.completed = Boolean(t.championId && (!thirdMatch || thirdMatch.status === 'finished'));
  t.updatedAt = Date.now();
  return t;
}

function resetGameBoard(m, swapColors, armageddon) {
  if (swapColors) {
    [m.whiteId, m.blackId] = [m.blackId, m.whiteId];
  }
  if (armageddon) {
    m.isArmageddon = true;
    m.timeControl = { id: 'armageddon', label: 'Armageddon 5 | 4', category: 'Custom', baseMs: 300000, incrementMs: 0 };
    m.whiteClockMs = 300000;
    m.blackClockMs = 240000;
  } else {
    m.isArmageddon = false;
    m.whiteClockMs = m.timeControl.baseMs;
    m.blackClockMs = m.timeControl.baseMs;
  }
  m.fen = START_FEN;
  m.moves = [];
  m.pgn = '';
  m.turn = 'w';
  m.lastMoveAt = null;
  m.pausedRemainingMs = null;
  m.whiteReady = false;
  m.blackReady = false;
  m.drawOfferFrom = null;
  m.takebackOfferFrom = null;
  m.winnerId = null;
  m.winnerColor = null;
  m.endReason = null;
  m.resultText = null;
  m.startedAt = null;
  m.endedAt = null;
  m.status = m.whiteId && m.blackId ? 'waiting' : 'pending';
}

function applyAction(current, action, hostPassHash) {
  if (HOST_ONLY_ACTIONS.has(action.type)) {
    const expected = current.hostPassHash;
    if (typeof expected !== 'string' || expected.length === 0 || hostPassHash !== expected) {
      return { error: 'Host passcode required for this action.' };
    }
  }
  const t = JSON.parse(JSON.stringify(current));
  const now = Date.now();

  switch (action.type) {
    case 'UPDATE_META':
      if (action.name !== undefined) t.name = String(action.name).trim() || t.name;
      if (action.subtitle !== undefined) t.subtitle = String(action.subtitle).trim();
      if (action.defaultTimeControl) t.defaultTimeControl = action.defaultTimeControl;
      if (action.proctorPolicy) t.proctorPolicy = action.proctorPolicy;
      if (action.includeThirdPlace !== undefined) t.includeThirdPlace = action.includeThirdPlace;
      if (action.allowSpectatorChat !== undefined) t.allowSpectatorChat = action.allowSpectatorChat;
      if (action.allowTakebacks !== undefined) t.allowTakebacks = action.allowTakebacks;
      break;
    case 'SET_PRIZES':
      t.prizes = action.prizes;
      break;
    case 'TOGGLE_PRIZE_PAID':
      t.prizes = t.prizes.map((p) => (p.id === action.prizeId ? { ...p, paid: action.paid } : p));
      break;
    case 'ADD_PLAYER': {
      if (t.started) return { error: 'Cannot add players after tournament starts.' };
      if (!String(action.name || '').trim()) return { error: 'Empty name.' };
      t.players.push(createPlayer(action.name, t.players.length + 1));
      const b = generateKnockoutBracket({ tournamentId: t.id, ...t });
      t.matches = b.matches; t.totalRounds = b.totalRounds; t.players = b.players;
      break;
    }
    case 'BULK_ADD_PLAYERS': {
      if (t.started) return { error: 'Cannot edit roster after tournament starts.' };
      for (const n of (action.names || []).filter((x) => String(x).trim())) {
        t.players.push(createPlayer(String(n), t.players.length + 1));
      }
      const b = generateKnockoutBracket({ tournamentId: t.id, ...t });
      t.matches = b.matches; t.totalRounds = b.totalRounds; t.players = b.players;
      break;
    }
    case 'REMOVE_PLAYER': {
      if (t.started) return { error: 'Cannot remove players after tournament starts.' };
      if (t.players.length <= 2) return { error: 'Need at least 2 players.' };
      t.players = t.players.filter((p) => p.id !== action.playerId).map((p, i) => ({ ...p, seed: i + 1 }));
      const b = generateKnockoutBracket({ tournamentId: t.id, ...t });
      t.matches = b.matches; t.totalRounds = b.totalRounds; t.players = b.players;
      break;
    }
    case 'UPDATE_PLAYER':
      t.players = t.players.map((p) =>
        p.id === action.playerId
          ? {
              ...p,
              name: action.name !== undefined ? String(action.name).trim() || p.name : p.name,
              emoji: action.emoji ?? p.emoji,
              avatarColor: action.avatarColor ?? p.avatarColor,
            }
          : p
      );
      break;
    case 'MOVE_SEED': {
      if (t.started) return { error: 'Bracket is locked.' };
      const sorted = [...t.players].sort((a, b) => a.seed - b.seed);
      const idx = sorted.findIndex((p) => p.id === action.playerId);
      const target = action.direction === 'up' ? idx - 1 : idx + 1;
      if (idx !== -1 && target >= 0 && target < sorted.length) {
        [sorted[idx], sorted[target]] = [sorted[target], sorted[idx]];
        const b = generateKnockoutBracket({ tournamentId: t.id, ...t, players: sorted.map((p, i) => ({ ...p, seed: i + 1 })) });
        t.matches = b.matches; t.totalRounds = b.totalRounds; t.players = b.players;
      }
      break;
    }
    case 'REBUILD_BRACKET': {
      const b = generateKnockoutBracket({ tournamentId: t.id, ...t, shuffle: Boolean(action.shuffle) });
      t.matches = b.matches; t.totalRounds = b.totalRounds; t.players = b.players;
      t.started = false; t.completed = false; t.championId = null; t.runnerUpId = null; t.thirdPlaceId = null;
      t.proctorStatuses = {};
      break;
    }
    case 'SWAP_MATCH_PLAYERS': {
      const mA = t.matches[action.matchAId];
      const mB = t.matches[action.matchBId];
      if (!mA || !mB) return { error: 'Match not found.' };
      if (mA.status === 'live' || mB.status === 'live') return { error: 'Match is live.' };
      const pA = action.slotA === 'white' ? mA.whiteId : mA.blackId;
      const pB = action.slotB === 'white' ? mB.whiteId : mB.blackId;
      if (action.slotA === 'white') mA.whiteId = pB; else mA.blackId = pB;
      if (action.slotB === 'white') mB.whiteId = pA; else mB.blackId = pA;
      break;
    }
    case 'START_TOURNAMENT':
      t.started = true;
      break;
    case 'CONFIGURE_MATCH': {
      const m = t.matches[action.matchId];
      if (!m) return { error: 'Match not found.' };
      if (action.timeControl && m.status !== 'live') {
        m.timeControl = action.timeControl;
        m.whiteClockMs = action.timeControl.baseMs;
        m.blackClockMs = action.timeControl.baseMs;
      }
      if (action.proctorPolicy) m.proctorPolicy = action.proctorPolicy;
      if (action.whiteId !== undefined) m.whiteId = action.whiteId;
      if (action.blackId !== undefined) m.blackId = action.blackId;
      break;
    }
    case 'SWAP_MATCH_COLORS': {
      const m = t.matches[action.matchId];
      if (m && m.status !== 'live') [m.whiteId, m.blackId] = [m.blackId, m.whiteId];
      break;
    }
    case 'OPEN_MATCH': {
      const m = t.matches[action.matchId];
      if (!m || !m.whiteId || !m.blackId) return { error: 'Assign both players first.' };
      if (m.status === 'pending') { m.status = 'waiting'; m.whiteReady = false; m.blackReady = false; }
      t.started = true;
      break;
    }
    case 'PLAYER_READY': {
      const m = t.matches[action.matchId];
      if (!m || m.status === 'finished') break;
      if (m.whiteId === action.playerId) m.whiteReady = action.ready;
      if (m.blackId === action.playerId) m.blackReady = action.ready;
      if (m.status === 'pending') m.status = 'waiting';
      if (m.status === 'waiting' && m.whiteReady && m.blackReady) {
        m.status = 'live';
        m.startedAt = now;
        m.lastMoveAt = null;
      }
      break;
    }
    case 'START_MATCH': {
      const m = t.matches[action.matchId];
      if (!m || !m.whiteId || !m.blackId) return { error: 'Assign both players.' };
      if (m.status === 'finished') return { error: 'Match is already finished.' };
      m.status = 'live';
      m.startedAt = m.startedAt || now;
      m.lastMoveAt = m.moves.length > 0 ? now : null;
      t.started = true;
      break;
    }
    case 'PAUSE_MATCH': {
      const m = t.matches[action.matchId];
      if (m && m.status === 'live') {
        if (m.lastMoveAt && m.moves.length > 0) {
          const elapsed = Math.max(0, now - m.lastMoveAt);
          if (m.turn === 'w') m.whiteClockMs = Math.max(0, m.whiteClockMs - elapsed);
          else m.blackClockMs = Math.max(0, m.blackClockMs - elapsed);
        }
        m.lastMoveAt = null;
        m.status = 'paused';
      }
      break;
    }
    case 'RESUME_MATCH': {
      const m = t.matches[action.matchId];
      if (m && m.status === 'paused') {
        m.status = 'live';
        m.lastMoveAt = m.moves.length > 0 ? now : null;
      }
      break;
    }
    case 'MAKE_MOVE': {
      const m = t.matches[action.matchId];
      if (!m || m.status !== 'live') return { error: 'Match is not live.' };
      const expected = m.turn === 'w' ? m.whiteId : m.blackId;
      if (action.playerId !== expected) return { error: 'Not your turn.' };
      const elapsed = m.lastMoveAt && m.moves.length > 0 ? Math.max(0, now - m.lastMoveAt) : 0;
      if (m.turn === 'w' && m.whiteClockMs - elapsed <= 0) {
        m.whiteClockMs = 0;
        advanceMatchWinner(t.matches, m.id, m.blackId, 'b', 'timeout', '0-1');
        break;
      }
      if (m.turn === 'b' && m.blackClockMs - elapsed <= 0) {
        m.blackClockMs = 0;
        advanceMatchWinner(t.matches, m.id, m.whiteId, 'w', 'timeout', '1-0');
        break;
      }
      const chess = new Chess(m.fen);
      let moved;
      try {
        moved = chess.move({ from: action.from, to: action.to, promotion: action.promotion || undefined });
      } catch {
        return { error: 'Illegal move.' };
      }
      if (!moved) return { error: 'Illegal move.' };

      if (moved.color === 'w') {
        m.whiteClockMs = Math.max(0, m.whiteClockMs - elapsed) + (m.moves.length > 0 ? m.timeControl.incrementMs : 0);
      } else {
        m.blackClockMs = Math.max(0, m.blackClockMs - elapsed) + m.timeControl.incrementMs;
      }
      m.fen = chess.fen();
      m.turn = chess.turn();
      m.lastMoveAt = now;
      m.drawOfferFrom = null;
      m.takebackOfferFrom = null;
      m.moves.push({
        ply: m.moves.length + 1,
        san: moved.san,
        uci: `${moved.from}${moved.to}${moved.promotion || ''}`,
        from: moved.from,
        to: moved.to,
        promotion: moved.promotion,
        color: moved.color,
        fen: m.fen,
        timestamp: now,
        thinkMs: elapsed,
        whiteClockMs: m.whiteClockMs,
        blackClockMs: m.blackClockMs,
      });

      const pgnChess = new Chess();
      for (const mv of m.moves) {
        try {
          pgnChess.move({ from: mv.from, to: mv.to, promotion: mv.promotion || undefined });
        } catch {
          break;
        }
      }
      pgnChess.setHeader('Event', t.name);
      pgnChess.setHeader('Round', m.roundName);
      pgnChess.setHeader('White', t.players.find((p) => p.id === m.whiteId)?.name || 'White');
      pgnChess.setHeader('Black', t.players.find((p) => p.id === m.blackId)?.name || 'Black');
      m.pgn = pgnChess.pgn();

      if (pgnChess.isCheckmate()) {
        const wc = pgnChess.turn() === 'w' ? 'b' : 'w';
        advanceMatchWinner(t.matches, m.id, wc === 'w' ? m.whiteId : m.blackId, wc, 'checkmate', wc === 'w' ? '1-0' : '0-1');
      } else if (pgnChess.isGameOver()) {
        if (m.isArmageddon && m.blackId) {
          advanceMatchWinner(t.matches, m.id, m.blackId, 'b', 'armageddon_draw', '0-1 (Draw Odds)');
        } else {
          m.status = 'finished'; m.winnerId = null; m.winnerColor = null;
          m.endReason = pgnChess.isInsufficientMaterial()
            ? 'insufficient_material'
            : pgnChess.isThreefoldRepetition()
            ? 'threefold_repetition'
            : pgnChess.isStalemate()
            ? 'stalemate'
            : pgnChess.isDraw()
            ? 'fifty_move'
            : 'stalemate';
          m.resultText = '½-½'; m.endedAt = now; m.lastMoveAt = null;
        }
      }
      break;
    }
    case 'OFFER_DRAW': {
      const m = t.matches[action.matchId];
      if (m && m.status === 'live') {
        if (m.whiteId === action.playerId) m.drawOfferFrom = 'w';
        else if (m.blackId === action.playerId) m.drawOfferFrom = 'b';
      }
      break;
    }
    case 'RESPOND_DRAW': {
      const m = t.matches[action.matchId];
      if (m && m.status === 'live' && m.drawOfferFrom) {
        const responder = m.whiteId === action.playerId ? 'w' : m.blackId === action.playerId ? 'b' : null;
        if (!responder || responder === m.drawOfferFrom) {
          return { error: 'Only the opponent can respond to a draw offer.' };
        }
        if (action.accept) {
          if (m.isArmageddon && m.blackId) advanceMatchWinner(t.matches, m.id, m.blackId, 'b', 'armageddon_draw', '0-1');
          else { m.status = 'finished'; m.winnerId = null; m.resultText = '½-½'; m.endReason = 'draw_agreement'; m.endedAt = now; m.lastMoveAt = null; }
        } else m.drawOfferFrom = null;
      }
      break;
    }
    case 'REQUEST_TAKEBACK': {
      if (t.allowTakebacks === false) return { error: 'Takebacks are disabled by the host.' };
      const m = t.matches[action.matchId];
      if (!m || m.status !== 'live' || m.moves.length === 0) break;
      const color = m.whiteId === action.playerId ? 'w' : m.blackId === action.playerId ? 'b' : null;
      if (!color) break;
      if (!m.moves.some((mv) => mv.color === color)) return { error: 'No move to take back yet.' };
      m.takebackOfferFrom = color;
      break;
    }
    case 'RESPOND_TAKEBACK': {
      const m = t.matches[action.matchId];
      if (!m || m.status !== 'live' || !m.takebackOfferFrom) break;
      const responder = m.whiteId === action.playerId ? 'w' : m.blackId === action.playerId ? 'b' : null;
      if (!responder || responder === m.takebackOfferFrom) break;
      const requester = m.takebackOfferFrom;
      m.takebackOfferFrom = null;
      if (!action.accept) break;
      const lastMv = m.moves[m.moves.length - 1];
      if (!lastMv) break;
      const popCount = lastMv.color === requester ? 1 : m.moves.length >= 2 ? 2 : 1;
      m.moves = m.moves.slice(0, Math.max(0, m.moves.length - popCount));
      const replay = new Chess();
      for (const mv of m.moves) replay.move({ from: mv.from, to: mv.to, promotion: mv.promotion || undefined });
      replay.setHeader('Event', t.name);
      replay.setHeader('Round', m.roundName);
      replay.setHeader('White', t.players.find((p) => p.id === m.whiteId)?.name || 'White');
      replay.setHeader('Black', t.players.find((p) => p.id === m.blackId)?.name || 'Black');
      m.fen = replay.fen();
      m.turn = replay.turn();
      m.pgn = m.moves.length ? replay.pgn() : '';
      m.drawOfferFrom = null;
      if (m.moves.length === 0) {
        m.whiteClockMs = m.isArmageddon ? 300000 : m.timeControl.baseMs;
        m.blackClockMs = m.isArmageddon ? 240000 : m.timeControl.baseMs;
        m.lastMoveAt = null;
      } else {
        const prev = m.moves[m.moves.length - 1];
        m.whiteClockMs = prev.whiteClockMs;
        m.blackClockMs = prev.blackClockMs;
        m.lastMoveAt = now;
      }
      break;
    }
    case 'RESIGN': {
      const m = t.matches[action.matchId];
      if (m && (m.status === 'live' || m.status === 'paused')) {
        if (m.whiteId === action.playerId) advanceMatchWinner(t.matches, m.id, m.blackId, 'b', 'resignation', '0-1');
        else if (m.blackId === action.playerId) advanceMatchWinner(t.matches, m.id, m.whiteId, 'w', 'resignation', '1-0');
      }
      break;
    }
    case 'CLAIM_TIMEOUT': {
      const m = t.matches[action.matchId];
      if (m && m.status === 'live' && m.lastMoveAt && m.moves.length > 0) {
        const elapsed = Math.max(0, now - m.lastMoveAt);
        if (m.turn === 'w' && m.whiteClockMs - elapsed <= 0) { m.whiteClockMs = 0; advanceMatchWinner(t.matches, m.id, m.blackId, 'b', 'timeout', '0-1'); }
        else if (m.turn === 'b' && m.blackClockMs - elapsed <= 0) { m.blackClockMs = 0; advanceMatchWinner(t.matches, m.id, m.whiteId, 'w', 'timeout', '1-0'); }
      }
      break;
    }
    case 'HOST_OVERRIDE_RESULT': {
      const m = t.matches[action.matchId];
      if (m) {
        if (!action.winnerId) { m.status = 'finished'; m.winnerId = null; m.endReason = action.reason || 'host_decision'; m.resultText = action.resultText || '½-½'; m.endedAt = now; m.lastMoveAt = null; }
        else {
          if (action.winnerId !== m.whiteId && action.winnerId !== m.blackId) {
            return { error: 'winnerId must be one of the match players.' };
          }
          const wc = action.winnerId === m.whiteId ? 'w' : 'b';
          advanceMatchWinner(t.matches, m.id, action.winnerId, wc, action.reason || 'host_decision', action.resultText || (wc === 'w' ? '1-0 (Host)' : '0-1 (Host)'));
        }
      }
      break;
    }
    case 'REMATCH_MATCH': {
      const m = t.matches[action.matchId];
      if (m && m.whiteId && m.blackId) {
        if (m.status === 'live') return { error: 'Cannot start a rematch while the match is live.' };
        if (m.moves.length > 0) {
          m.previousGames = m.previousGames || [];
          m.previousGames.push({
            gameNumber: m.gameNumber, pgn: m.pgn, moves: m.moves, whiteId: m.whiteId, blackId: m.blackId,
            winnerId: m.winnerId, resultText: m.resultText || '½-½', endReason: m.endReason, timeControlLabel: m.timeControl.label,
          });
        }
        m.gameNumber += 1;
        resetGameBoard(m, true, Boolean(action.armageddon));
      }
      break;
    }
    case 'RESET_MATCH': {
      const m = t.matches[action.matchId];
      if (m) { m.integrityEvents = []; resetGameBoard(m, false, false); }
      break;
    }
    case 'UPDATE_PROCTOR_STATUS':
      t.proctorStatuses[`${action.status.matchId}:${action.status.playerId}`] = { ...action.status, updatedAt: now };
      break;
    case 'ADD_INTEGRITY_EVENT': {
      const m = t.matches[action.event.matchId];
      if (m) m.integrityEvents = [...m.integrityEvents.slice(-80), action.event];
      break;
    }
    case 'HOST_SEND_WARNING': {
      const m = t.matches[action.matchId];
      if (m) {
        m.integrityEvents = [...m.integrityEvents.slice(-80), {
          id: uid('ev'), matchId: m.id, playerId: action.playerId, type: 'host_warning',
          severity: 'critical', message: action.message, timestamp: now, ply: m.moves.length,
        }];
        const k = `${action.matchId}:${action.playerId}`;
        if (t.proctorStatuses[k]) { t.proctorStatuses[k].warningMessage = action.message; t.proctorStatuses[k].updatedAt = now; }
      }
      break;
    }
  }

  return { tournament: recomputeStandings(t) };
}

// ---------- HTTP + WebSocket Server ----------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let aborted = false;
    req.on('data', (c) => {
      if (aborted) return;
      raw += c;
      if (raw.length > 2e6) {
        aborted = true;
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (aborted) return;
      try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

const server = http.createServer(async (req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const url = new URL(req.url || '/', `http://localhost:${PORT}`);

  if (url.pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'winter-chess-arena', serverNow: Date.now() }));
    return;
  }

  if (url.pathname === '/api/tournaments' && req.method === 'GET') {
    const list = Object.values(tournaments)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map((t) => ({ code: t.code, name: t.name, players: Array.isArray(t.players) ? t.players.length : 0, started: t.started }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(list));
    return;
  }

  if (url.pathname === '/api/tournaments' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const code = String(body.code || '').toUpperCase();
      if (!code || !Array.isArray(body.players)) { res.writeHead(400); res.end(JSON.stringify({ error: 'Missing code or invalid players array' })); return; }
      if (tournaments[code]) {
        const expected = tournaments[code].hostPassHash;
        if (typeof expected !== 'string' || expected.length === 0 || body.hostPassHash !== expected) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Tournament already exists; matching hostPassHash required.' }));
          return;
        }
      }
      tournaments[code] = body;
      scheduleSave();
      broadcast(code, { kind: 'tournament', code, tournament: body });
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, code }));
    } catch {
      res.writeHead(400); res.end(JSON.stringify({ error: 'Invalid JSON' }));
    }
    return;
  }

  const mGet = url.pathname.match(/^\/api\/tournaments\/([A-Za-z0-9]+)$/);
  if (mGet && req.method === 'GET') {
    const code = mGet[1].toUpperCase();
    const t = tournaments[code];
    if (!t) { res.writeHead(404); res.end(JSON.stringify({ error: 'Not found' })); return; }
    const { hostPassHash: _omitted, ...publicTournament } = t;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(publicTournament));
    return;
  }

  const mAct = url.pathname.match(/^\/api\/tournaments\/([A-Za-z0-9]+)\/action$/);
  if (mAct && req.method === 'POST') {
    const code = mAct[1].toUpperCase();
    const current = tournaments[code];
    if (!current) { res.writeHead(404); res.end(JSON.stringify({ ok: false, error: 'Not found' })); return; }
    try {
      const { action, hostPassHash } = await readBody(req);
      const r = applyAction(current, action, hostPassHash);
      if (r.error) { res.writeHead(400); res.end(JSON.stringify({ ok: false, error: r.error })); return; }
      tournaments[code] = r.tournament;
      scheduleSave();
      broadcast(code, { kind: 'tournament', code, tournament: r.tournament });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400); res.end(JSON.stringify({ ok: false, error: 'Bad action payload' }));
    }
    return;
  }

  // Serve built static frontend from dist/
  if (fs.existsSync(DIST_DIR)) {
    let reqPath;
    try {
      reqPath = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('Malformed URL path');
      return;
    }
    if (reqPath === '/') reqPath = '/index.html';
    const filePath = path.join(DIST_DIR, reqPath);
    if (filePath.startsWith(DIST_DIR + path.sep) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
      return;
    }
    const indexHtml = path.join(DIST_DIR, 'index.html');
    if (fs.existsSync(indexHtml)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      fs.createReadStream(indexHtml).pipe(res);
      return;
    }
  }

  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Winter Arena Server running. Run `npm run build` to serve the frontend here.');
});

const wss = new WebSocketServer({ server, path: '/ws' });
/** @type {Map<string, Set<import('ws').WebSocket>>} */
const rooms = new Map();

function broadcast(code, msg, exclude = null) {
  const peers = rooms.get(code);
  if (!peers) return;
  const raw = JSON.stringify(msg);
  for (const ws of peers) {
    if (ws !== exclude && ws.readyState === 1) ws.send(raw);
  }
}

wss.on('connection', (ws) => {
  let joinedCode = null;

  ws.on('message', (rawBuf) => {
    let data;
    try { data = JSON.parse(String(rawBuf)); } catch { return; }

    if (data.kind === 'ping') {
      ws.send(JSON.stringify({ kind: 'pong', clientNow: data.clientNow, serverNow: Date.now() }));
      return;
    }

    if (data.kind === 'join' && data.code) {
      const code = String(data.code).toUpperCase();
      if (joinedCode && rooms.has(joinedCode)) rooms.get(joinedCode).delete(ws);
      joinedCode = code;
      if (!rooms.has(code)) rooms.set(code, new Set());
      rooms.get(code).add(ws);
      if (tournaments[code]) {
        ws.send(JSON.stringify({ kind: 'tournament', code, tournament: tournaments[code] }));
      }
      return;
    }

    if (data.kind === 'action' && data.code && data.action) {
      const code = String(data.code).toUpperCase();
      const current = tournaments[code];
      if (!current) {
        ws.send(JSON.stringify({ kind: 'ack', reqId: data.reqId, ok: false, error: 'Tournament not found.' }));
        return;
      }
      let res;
      try {
        res = applyAction(current, data.action, data.hostPassHash);
      } catch (err) {
        ws.send(JSON.stringify({ kind: 'ack', reqId: data.reqId, ok: false, error: err instanceof Error ? err.message : 'Action failed.' }));
        return;
      }
      if (res.error) {
        ws.send(JSON.stringify({ kind: 'ack', reqId: data.reqId, ok: false, error: res.error }));
        return;
      }
      tournaments[code] = res.tournament;
      scheduleSave();
      broadcast(code, { kind: 'tournament', code, tournament: res.tournament });
      ws.send(JSON.stringify({ kind: 'ack', reqId: data.reqId, ok: true }));
      return;
    }

    if ((data.kind === 'chat' || data.kind === 'reaction') && data.code) {
      const code = String(data.code).toUpperCase();
      broadcast(code, { kind: data.kind, code, payload: data.payload });
      return;
    }

    if (data.kind === 'signal' && data.code) {
      const code = String(data.code).toUpperCase();
      broadcast(code, { kind: 'signal', code, payload: data.payload }, ws);
    }
  });

  ws.on('close', () => {
    if (joinedCode && rooms.has(joinedCode)) {
      rooms.get(joinedCode).delete(ws);
    }
  });
});

server.listen(PORT, () => {
  console.log(`♟️  Winter Arena server listening on http://localhost:${PORT}`);
});
