import { Chess } from 'chess.js';
import {
  START_FEN,
  advanceMatchWinner,
  createPlayer,
  generateKnockoutBracket,
  recomputeTournamentStandings,
  uid,
} from './bracket';
import {
  Color,
  EndReason,
  IntegrityEvent,
  MatchGame,
  ProctorPolicy,
  ProctorStatus,
  TimeControl,
  Tournament,
} from '../types/tournament';

export type TournamentAction =
  | { type: 'UPDATE_META'; name?: string; subtitle?: string; defaultTimeControl?: TimeControl; proctorPolicy?: ProctorPolicy; includeThirdPlace?: boolean; allowSpectatorChat?: boolean; allowTakebacks?: boolean }
  | { type: 'SET_PRIZES'; prizes: Tournament['prizes'] }
  | { type: 'TOGGLE_PRIZE_PAID'; prizeId: string; paid: boolean }
  | { type: 'ADD_PLAYER'; name: string }
  | { type: 'BULK_ADD_PLAYERS'; names: string[] }
  | { type: 'REMOVE_PLAYER'; playerId: string }
  | { type: 'UPDATE_PLAYER'; playerId: string; name?: string; emoji?: string; avatarColor?: string }
  | { type: 'MOVE_SEED'; playerId: string; direction: 'up' | 'down' }
  | { type: 'REBUILD_BRACKET'; shuffle: boolean }
  | { type: 'SWAP_MATCH_PLAYERS'; matchAId: string; slotA: 'white' | 'black'; matchBId: string; slotB: 'white' | 'black' }
  | { type: 'START_TOURNAMENT' }
  | { type: 'CONFIGURE_MATCH'; matchId: string; timeControl?: TimeControl; proctorPolicy?: ProctorPolicy; whiteId?: string | null; blackId?: string | null; isArmageddon?: boolean }
  | { type: 'SWAP_MATCH_COLORS'; matchId: string }
  | { type: 'OPEN_MATCH'; matchId: string }
  | { type: 'PLAYER_READY'; matchId: string; playerId: string; ready: boolean }
  | { type: 'START_MATCH'; matchId: string }
  | { type: 'PAUSE_MATCH'; matchId: string }
  | { type: 'RESUME_MATCH'; matchId: string }
  | { type: 'MAKE_MOVE'; matchId: string; playerId: string; from: string; to: string; promotion?: string; clientNow?: number }
  | { type: 'OFFER_DRAW'; matchId: string; playerId: string }
  | { type: 'RESPOND_DRAW'; matchId: string; playerId: string; accept: boolean }
  | { type: 'REQUEST_TAKEBACK'; matchId: string; playerId: string }
  | { type: 'RESPOND_TAKEBACK'; matchId: string; playerId: string; accept: boolean }
  | { type: 'RESIGN'; matchId: string; playerId: string }
  | { type: 'CLAIM_TIMEOUT'; matchId: string }
  | { type: 'HOST_OVERRIDE_RESULT'; matchId: string; winnerId: string | null; reason?: EndReason; resultText?: string }
  | { type: 'REMATCH_MATCH'; matchId: string; armageddon?: boolean }
  | { type: 'RESET_MATCH'; matchId: string }
  | { type: 'UPDATE_PROCTOR_STATUS'; status: ProctorStatus }
  | { type: 'ADD_INTEGRITY_EVENT'; event: IntegrityEvent }
  | { type: 'HOST_SEND_WARNING'; matchId: string; playerId: string; message: string };

export const HOST_ONLY_ACTIONS = new Set<TournamentAction['type']>([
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

function cloneTournament(t: Tournament): Tournament {
  return JSON.parse(JSON.stringify(t)) as Tournament;
}

function finalizeMatchFromChess(
  matches: Record<string, MatchGame>,
  match: MatchGame,
  chess: Chess
): boolean {
  if (!chess.isGameOver()) return false;

  if (chess.isCheckmate()) {
    const loserColor = chess.turn();
    const winnerColor: Color = loserColor === 'w' ? 'b' : 'w';
    const winnerId = winnerColor === 'w' ? match.whiteId : match.blackId;
    advanceMatchWinner(
      matches,
      match.id,
      winnerId,
      winnerColor,
      'checkmate',
      winnerColor === 'w' ? '1-0' : '0-1'
    );
    return true;
  }

  let reason: EndReason = 'stalemate';
  if (chess.isInsufficientMaterial()) reason = 'insufficient_material';
  else if (chess.isThreefoldRepetition()) reason = 'threefold_repetition';
  else if (chess.isDraw()) reason = 'fifty_move';

  if (match.isArmageddon && match.blackId) {
    // Black wins draws in Armageddon!
    advanceMatchWinner(matches, match.id, match.blackId, 'b', 'armageddon_draw', '0-1 (Armageddon Draw Odds)');
  } else {
    match.status = 'finished';
    match.winnerId = null;
    match.winnerColor = null;
    match.endReason = reason;
    match.resultText = '½-½';
    match.endedAt = Date.now();
    match.lastMoveAt = null;
    match.drawOfferFrom = null;
  }
  return true;
}

function resetGameBoard(match: MatchGame, swapColors: boolean, armageddon?: boolean) {
  if (swapColors) {
    const tmp = match.whiteId;
    match.whiteId = match.blackId;
    match.blackId = tmp;
  }
  if (armageddon) {
    match.isArmageddon = true;
    match.timeControl = {
      id: 'armageddon',
      label: 'Armageddon 5 | 4',
      category: 'Custom',
      baseMs: 300_000,
      incrementMs: 0,
    };
    match.whiteClockMs = 300_000;
    match.blackClockMs = 240_000;
  } else {
    match.isArmageddon = false;
    match.whiteClockMs = match.timeControl.baseMs;
    match.blackClockMs = match.timeControl.baseMs;
  }
  match.fen = START_FEN;
  match.moves = [];
  match.pgn = '';
  match.turn = 'w';
  match.lastMoveAt = null;
  match.pausedRemainingMs = null;
  match.whiteReady = false;
  match.blackReady = false;
  match.drawOfferFrom = null;
  match.takebackOfferFrom = null;
  match.winnerId = null;
  match.winnerColor = null;
  match.endReason = null;
  match.resultText = null;
  match.startedAt = null;
  match.endedAt = null;
  match.status = match.whiteId && match.blackId ? 'waiting' : 'pending';
}

function checkSuspiciousTiming(match: MatchGame, playerId: string, color: Color) {
  const playerMoves = match.moves.filter((m) => m.color === color && m.ply > 8 && m.thinkMs > 500);
  if (playerMoves.length < 8) return;
  const recent = playerMoves.slice(-8).map((m) => m.thinkMs);
  const mean = recent.reduce((a, b) => a + b, 0) / recent.length;
  if (mean < 2000) return;
  const variance = recent.reduce((s, v) => s + (v - mean) ** 2, 0) / recent.length;
  const stdDev = Math.sqrt(variance);
  const cv = stdDev / mean; // coefficient of variation
  // Suspiciously metronomic pace (very low variance over 8 non-trivial moves)
  if (cv < 0.14) {
    const alreadyFlagged = match.integrityEvents.some(
      (e) => e.playerId === playerId && e.type === 'suspicious_timing' && match.moves.length - e.ply < 12
    );
    if (!alreadyFlagged) {
      match.integrityEvents.push({
        id: uid('ev'),
        matchId: match.id,
        playerId,
        type: 'suspicious_timing',
        severity: 'warn',
        message: `Unusually steady move timing (~${(mean / 1000).toFixed(1)}s/move over last 8 moves)`,
        timestamp: Date.now(),
        ply: match.moves.length,
      });
    }
  }
}

export function applyTournamentAction(
  current: Tournament,
  action: TournamentAction,
  nowMs = Date.now()
): { tournament: Tournament; error?: string } {
  const t = cloneTournament(current);

  switch (action.type) {
    case 'UPDATE_META': {
      if (action.name !== undefined) t.name = action.name.trim() || t.name;
      if (action.subtitle !== undefined) t.subtitle = action.subtitle.trim();
      if (action.defaultTimeControl) t.defaultTimeControl = action.defaultTimeControl;
      if (action.proctorPolicy) t.proctorPolicy = action.proctorPolicy;
      if (action.includeThirdPlace !== undefined) t.includeThirdPlace = action.includeThirdPlace;
      if (action.allowSpectatorChat !== undefined) t.allowSpectatorChat = action.allowSpectatorChat;
      if (action.allowTakebacks !== undefined) t.allowTakebacks = action.allowTakebacks;
      break;
    }

    case 'SET_PRIZES': {
      t.prizes = action.prizes;
      break;
    }

    case 'TOGGLE_PRIZE_PAID': {
      t.prizes = t.prizes.map((p) => (p.id === action.prizeId ? { ...p, paid: action.paid } : p));
      break;
    }

    case 'ADD_PLAYER': {
      const name = action.name.trim();
      if (!name) return { tournament: current, error: 'Player name cannot be empty.' };
      if (t.started) return { tournament: current, error: 'Cannot add players after tournament starts.' };
      t.players.push(createPlayer(name, t.players.length + 1));
      const b = generateKnockoutBracket({
        tournamentId: t.id,
        players: t.players,
        defaultTimeControl: t.defaultTimeControl,
        proctorPolicy: t.proctorPolicy,
        includeThirdPlace: t.includeThirdPlace,
      });
      t.matches = b.matches;
      t.totalRounds = b.totalRounds;
      t.players = b.players;
      break;
    }

    case 'BULK_ADD_PLAYERS': {
      if (t.started) return { tournament: current, error: 'Cannot edit roster after tournament starts.' };
      const cleaned = action.names.map((n) => n.trim()).filter(Boolean);
      for (const name of cleaned) {
        t.players.push(createPlayer(name, t.players.length + 1));
      }
      const b = generateKnockoutBracket({
        tournamentId: t.id,
        players: t.players,
        defaultTimeControl: t.defaultTimeControl,
        proctorPolicy: t.proctorPolicy,
        includeThirdPlace: t.includeThirdPlace,
      });
      t.matches = b.matches;
      t.totalRounds = b.totalRounds;
      t.players = b.players;
      break;
    }

    case 'REMOVE_PLAYER': {
      if (t.started) return { tournament: current, error: 'Cannot remove players after tournament starts.' };
      if (t.players.length <= 2) return { tournament: current, error: 'Need at least 2 players.' };
      t.players = t.players
        .filter((p) => p.id !== action.playerId)
        .map((p, i) => ({ ...p, seed: i + 1 }));
      const b = generateKnockoutBracket({
        tournamentId: t.id,
        players: t.players,
        defaultTimeControl: t.defaultTimeControl,
        proctorPolicy: t.proctorPolicy,
        includeThirdPlace: t.includeThirdPlace,
      });
      t.matches = b.matches;
      t.totalRounds = b.totalRounds;
      t.players = b.players;
      break;
    }

    case 'UPDATE_PLAYER': {
      t.players = t.players.map((p) => {
        if (p.id !== action.playerId) return p;
        return {
          ...p,
          name: action.name !== undefined ? action.name.trim() || p.name : p.name,
          emoji: action.emoji !== undefined ? action.emoji : p.emoji,
          avatarColor: action.avatarColor !== undefined ? action.avatarColor : p.avatarColor,
        };
      });
      break;
    }

    case 'MOVE_SEED': {
      if (t.started) return { tournament: current, error: 'Bracket is locked while tournament is live.' };
      const sorted = [...t.players].sort((a, b) => a.seed - b.seed);
      const idx = sorted.findIndex((p) => p.id === action.playerId);
      if (idx === -1) break;
      const targetIdx = action.direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= sorted.length) break;
      [sorted[idx], sorted[targetIdx]] = [sorted[targetIdx], sorted[idx]];
      const reseeded = sorted.map((p, i) => ({ ...p, seed: i + 1 }));
      const b = generateKnockoutBracket({
        tournamentId: t.id,
        players: reseeded,
        defaultTimeControl: t.defaultTimeControl,
        proctorPolicy: t.proctorPolicy,
        includeThirdPlace: t.includeThirdPlace,
      });
      t.matches = b.matches;
      t.totalRounds = b.totalRounds;
      t.players = b.players;
      break;
    }

    case 'REBUILD_BRACKET': {
      const b = generateKnockoutBracket({
        tournamentId: t.id,
        players: t.players,
        defaultTimeControl: t.defaultTimeControl,
        proctorPolicy: t.proctorPolicy,
        includeThirdPlace: t.includeThirdPlace,
        shuffle: action.shuffle,
      });
      t.matches = b.matches;
      t.totalRounds = b.totalRounds;
      t.players = b.players;
      t.started = false;
      t.completed = false;
      t.championId = null;
      t.runnerUpId = null;
      t.thirdPlaceId = null;
      t.proctorStatuses = {};
      break;
    }

    case 'SWAP_MATCH_PLAYERS': {
      const mA = t.matches[action.matchAId];
      const mB = t.matches[action.matchBId];
      if (!mA || !mB) return { tournament: current, error: 'Match not found.' };
      if (mA.status === 'live' || mB.status === 'live') {
        return { tournament: current, error: 'Cannot swap players in a live game.' };
      }
      const pA = action.slotA === 'white' ? mA.whiteId : mA.blackId;
      const pB = action.slotB === 'white' ? mB.whiteId : mB.blackId;
      if (action.slotA === 'white') mA.whiteId = pB;
      else mA.blackId = pB;
      if (action.slotB === 'white') mB.whiteId = pA;
      else mB.blackId = pA;
      break;
    }

    case 'START_TOURNAMENT': {
      if (t.players.length < 2) return { tournament: current, error: 'Add at least 2 players to start.' };
      t.started = true;
      break;
    }

    case 'CONFIGURE_MATCH': {
      const m = t.matches[action.matchId];
      if (!m) return { tournament: current, error: 'Match not found.' };
      if (action.timeControl && m.status !== 'live') {
        m.timeControl = action.timeControl;
        m.whiteClockMs = action.timeControl.baseMs;
        m.blackClockMs = action.timeControl.baseMs;
      }
      if (action.isArmageddon && m.status !== 'live') {
        m.isArmageddon = true;
        m.whiteClockMs = 300_000;
        m.blackClockMs = 240_000;
      }
      if (action.proctorPolicy) m.proctorPolicy = action.proctorPolicy;
      if (action.whiteId !== undefined) m.whiteId = action.whiteId;
      if (action.blackId !== undefined) m.blackId = action.blackId;
      break;
    }

    case 'SWAP_MATCH_COLORS': {
      const m = t.matches[action.matchId];
      if (!m) return { tournament: current, error: 'Match not found.' };
      if (m.status === 'live') return { tournament: current, error: 'Cannot swap colors during a live match.' };
      const tmp = m.whiteId;
      m.whiteId = m.blackId;
      m.blackId = tmp;
      break;
    }

    case 'OPEN_MATCH': {
      const m = t.matches[action.matchId];
      if (!m) return { tournament: current, error: 'Match not found.' };
      if (!m.whiteId || !m.blackId) return { tournament: current, error: 'Both players must be assigned first.' };
      if (m.status === 'pending') {
        m.status = 'waiting';
        m.whiteReady = false;
        m.blackReady = false;
      }
      t.started = true;
      break;
    }

    case 'PLAYER_READY': {
      const m = t.matches[action.matchId];
      if (!m || m.status === 'finished') break;
      if (m.whiteId === action.playerId) m.whiteReady = action.ready;
      if (m.blackId === action.playerId) m.blackReady = action.ready;
      if (m.status === 'pending') m.status = 'waiting';
      if (m.status === 'waiting' && m.whiteReady && m.blackReady && m.whiteId && m.blackId) {
        m.status = 'live';
        m.startedAt = nowMs;
        m.lastMoveAt = null; // clock begins ticking after first move (or immediately on move 1!)
      }
      break;
    }

    case 'START_MATCH': {
      const m = t.matches[action.matchId];
      if (!m) return { tournament: current, error: 'Match not found.' };
      if (!m.whiteId || !m.blackId) return { tournament: current, error: 'Both players must be assigned.' };
      m.status = 'live';
      m.startedAt = m.startedAt || nowMs;
      m.lastMoveAt = m.moves.length > 0 ? nowMs : null;
      m.pausedRemainingMs = null;
      t.started = true;
      break;
    }

    case 'PAUSE_MATCH': {
      const m = t.matches[action.matchId];
      if (!m || m.status !== 'live') break;
      if (m.lastMoveAt && m.moves.length > 0) {
        const elapsed = Math.max(0, nowMs - m.lastMoveAt);
        if (m.turn === 'w') m.whiteClockMs = Math.max(0, m.whiteClockMs - elapsed);
        else m.blackClockMs = Math.max(0, m.blackClockMs - elapsed);
      }
      m.pausedRemainingMs = { w: m.whiteClockMs, b: m.blackClockMs };
      m.lastMoveAt = null;
      m.status = 'paused';
      break;
    }

    case 'RESUME_MATCH': {
      const m = t.matches[action.matchId];
      if (!m || m.status !== 'paused') break;
      m.status = 'live';
      m.lastMoveAt = m.moves.length > 0 ? nowMs : null;
      m.pausedRemainingMs = null;
      break;
    }

    case 'MAKE_MOVE': {
      const m = t.matches[action.matchId];
      if (!m) return { tournament: current, error: 'Match not found.' };
      if (m.status !== 'live') return { tournament: current, error: 'Match is not live.' };

      const expectedPlayer = m.turn === 'w' ? m.whiteId : m.blackId;
      if (action.playerId !== expectedPlayer) {
        return { tournament: current, error: 'Not your turn.' };
      }

      const chess = new Chess(m.fen);
      const elapsed = m.lastMoveAt && m.moves.length > 0 ? Math.max(0, nowMs - m.lastMoveAt) : 0;

      // Check timeout before applying move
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

      let moved;
      try {
        moved = chess.move({
          from: action.from,
          to: action.to,
          promotion: (action.promotion as 'q' | 'r' | 'b' | 'n' | undefined) || undefined,
        });
      } catch {
        return { tournament: current, error: 'Illegal move.' };
      }
      if (!moved) return { tournament: current, error: 'Illegal move.' };

      const moverColor: Color = moved.color;
      if (moverColor === 'w') {
        m.whiteClockMs = Math.max(0, m.whiteClockMs - elapsed) + (m.moves.length > 0 ? m.timeControl.incrementMs : 0);
      } else {
        m.blackClockMs = Math.max(0, m.blackClockMs - elapsed) + m.timeControl.incrementMs;
      }

      m.fen = chess.fen();
      m.turn = chess.turn();
      m.lastMoveAt = nowMs;
      m.drawOfferFrom = null;
      m.takebackOfferFrom = null;

      m.moves.push({
        ply: m.moves.length + 1,
        san: moved.san,
        uci: `${moved.from}${moved.to}${moved.promotion || ''}`,
        from: moved.from,
        to: moved.to,
        promotion: moved.promotion,
        color: moverColor,
        fen: m.fen,
        timestamp: nowMs,
        thinkMs: elapsed,
        whiteClockMs: m.whiteClockMs,
        blackClockMs: m.blackClockMs,
      });

      // Build clean PGN with headers
      const pgnChess = new Chess();
      for (const mv of m.moves) pgnChess.move({ from: mv.from, to: mv.to, promotion: mv.promotion as 'q' | 'r' | 'b' | 'n' | undefined });
      const wName = t.players.find((p) => p.id === m.whiteId)?.name || 'White';
      const bName = t.players.find((p) => p.id === m.blackId)?.name || 'Black';
      pgnChess.setHeader('Event', t.name);
      pgnChess.setHeader('Round', m.roundName);
      pgnChess.setHeader('White', wName);
      pgnChess.setHeader('Black', bName);
      pgnChess.setHeader('TimeControl', `${m.timeControl.baseMs / 1000}+${m.timeControl.incrementMs / 1000}`);
      m.pgn = pgnChess.pgn();

      checkSuspiciousTiming(m, action.playerId, moverColor);
      finalizeMatchFromChess(t.matches, m, chess);
      break;
    }

    case 'OFFER_DRAW': {
      const m = t.matches[action.matchId];
      if (!m || m.status !== 'live') break;
      if (m.whiteId === action.playerId) m.drawOfferFrom = 'w';
      else if (m.blackId === action.playerId) m.drawOfferFrom = 'b';
      break;
    }

    case 'RESPOND_DRAW': {
      const m = t.matches[action.matchId];
      if (!m || m.status !== 'live' || !m.drawOfferFrom) break;
      const responderColor: Color | null =
        m.whiteId === action.playerId ? 'w' : m.blackId === action.playerId ? 'b' : null;
      if (!responderColor || responderColor === m.drawOfferFrom) break;

      if (action.accept) {
        if (m.isArmageddon && m.blackId) {
          advanceMatchWinner(t.matches, m.id, m.blackId, 'b', 'armageddon_draw', '0-1 (Draw Odds)');
        } else {
          m.status = 'finished';
          m.winnerId = null;
          m.winnerColor = null;
          m.endReason = 'draw_agreement';
          m.resultText = '½-½';
          m.endedAt = nowMs;
          m.lastMoveAt = null;
          m.drawOfferFrom = null;
        }
      } else {
        m.drawOfferFrom = null;
      }
      break;
    }

    case 'REQUEST_TAKEBACK': {
      if (t.allowTakebacks === false) {
        return { tournament: current, error: 'Takebacks are disabled by the host.' };
      }
      const m = t.matches[action.matchId];
      if (!m || m.status !== 'live' || m.moves.length === 0) break;
      const color: Color | null =
        m.whiteId === action.playerId ? 'w' : m.blackId === action.playerId ? 'b' : null;
      if (!color) break;
      const hasMoved = m.moves.some((mv) => mv.color === color);
      if (!hasMoved) {
        return { tournament: current, error: 'You have not made a move to take back yet.' };
      }
      m.takebackOfferFrom = color;
      break;
    }

    case 'RESPOND_TAKEBACK': {
      const m = t.matches[action.matchId];
      if (!m || m.status !== 'live' || !m.takebackOfferFrom) break;
      const responderColor: Color | null =
        m.whiteId === action.playerId ? 'w' : m.blackId === action.playerId ? 'b' : null;
      if (!responderColor || responderColor === m.takebackOfferFrom) break;

      const requester = m.takebackOfferFrom;
      m.takebackOfferFrom = null;
      if (!action.accept) break;

      // Pop back until the requester's last move is undone (1 ply if it's responder's turn, 2 plies if responder already replied)
      const lastMove = m.moves[m.moves.length - 1];
      if (!lastMove) break;
      const popCount = lastMove.color === requester ? 1 : m.moves.length >= 2 ? 2 : 1;
      m.moves = m.moves.slice(0, Math.max(0, m.moves.length - popCount));

      const replay = new Chess();
      for (const mv of m.moves) {
        replay.move({ from: mv.from, to: mv.to, promotion: mv.promotion as 'q' | 'r' | 'b' | 'n' | undefined });
      }
      const wName = t.players.find((p) => p.id === m.whiteId)?.name || 'White';
      const bName = t.players.find((p) => p.id === m.blackId)?.name || 'Black';
      replay.setHeader('Event', t.name);
      replay.setHeader('Round', m.roundName);
      replay.setHeader('White', wName);
      replay.setHeader('Black', bName);

      m.fen = replay.fen();
      m.turn = replay.turn();
      m.pgn = m.moves.length ? replay.pgn() : '';
      m.drawOfferFrom = null;

      if (m.moves.length === 0) {
        m.whiteClockMs = m.isArmageddon ? 300_000 : m.timeControl.baseMs;
        m.blackClockMs = m.isArmageddon ? 240_000 : m.timeControl.baseMs;
        m.lastMoveAt = null;
      } else {
        const prev = m.moves[m.moves.length - 1];
        m.whiteClockMs = prev.whiteClockMs;
        m.blackClockMs = prev.blackClockMs;
        m.lastMoveAt = nowMs;
      }
      break;
    }

    case 'RESIGN': {
      const m = t.matches[action.matchId];
      if (!m || (m.status !== 'live' && m.status !== 'paused')) break;
      if (m.whiteId === action.playerId) {
        advanceMatchWinner(t.matches, m.id, m.blackId, 'b', 'resignation', '0-1');
      } else if (m.blackId === action.playerId) {
        advanceMatchWinner(t.matches, m.id, m.whiteId, 'w', 'resignation', '1-0');
      }
      break;
    }

    case 'CLAIM_TIMEOUT': {
      const m = t.matches[action.matchId];
      if (!m || m.status !== 'live' || !m.lastMoveAt || m.moves.length === 0) break;
      const elapsed = Math.max(0, nowMs - m.lastMoveAt);
      if (m.turn === 'w' && m.whiteClockMs - elapsed <= 0) {
        m.whiteClockMs = 0;
        advanceMatchWinner(t.matches, m.id, m.blackId, 'b', 'timeout', '0-1');
      } else if (m.turn === 'b' && m.blackClockMs - elapsed <= 0) {
        m.blackClockMs = 0;
        advanceMatchWinner(t.matches, m.id, m.whiteId, 'w', 'timeout', '1-0');
      }
      break;
    }

    case 'HOST_OVERRIDE_RESULT': {
      const m = t.matches[action.matchId];
      if (!m) return { tournament: current, error: 'Match not found.' };
      if (!action.winnerId) {
        m.status = 'finished';
        m.winnerId = null;
        m.winnerColor = null;
        m.endReason = action.reason || 'host_decision';
        m.resultText = action.resultText || '½-½';
        m.endedAt = nowMs;
        m.lastMoveAt = null;
        m.drawOfferFrom = null;
      } else {
        const wc: Color = action.winnerId === m.whiteId ? 'w' : 'b';
        advanceMatchWinner(
          t.matches,
          m.id,
          action.winnerId,
          wc,
          action.reason || 'host_decision',
          action.resultText || (wc === 'w' ? '1-0 (Host)' : '0-1 (Host)')
        );
      }
      break;
    }

    case 'REMATCH_MATCH': {
      const m = t.matches[action.matchId];
      if (!m || !m.whiteId || !m.blackId) break;
      if (m.moves.length > 0) {
        m.previousGames = m.previousGames || [];
        m.previousGames.push({
          gameNumber: m.gameNumber,
          pgn: m.pgn,
          moves: m.moves,
          whiteId: m.whiteId,
          blackId: m.blackId,
          winnerId: m.winnerId,
          resultText: m.resultText || '½-½',
          endReason: m.endReason,
          timeControlLabel: m.timeControl.label,
        });
      }
      m.gameNumber += 1;
      resetGameBoard(m, true, action.armageddon);
      break;
    }

    case 'RESET_MATCH': {
      const m = t.matches[action.matchId];
      if (!m) break;
      m.integrityEvents = [];
      resetGameBoard(m, false, false);
      break;
    }

    case 'UPDATE_PROCTOR_STATUS': {
      const key = `${action.status.matchId}:${action.status.playerId}`;
      t.proctorStatuses[key] = { ...action.status, updatedAt: nowMs };
      break;
    }

    case 'ADD_INTEGRITY_EVENT': {
      const m = t.matches[action.event.matchId];
      if (!m) break;
      m.integrityEvents = [...m.integrityEvents.slice(-80), action.event];
      break;
    }

    case 'HOST_SEND_WARNING': {
      const m = t.matches[action.matchId];
      if (!m) break;
      m.integrityEvents = [
        ...m.integrityEvents.slice(-80),
        {
          id: uid('ev'),
          matchId: m.id,
          playerId: action.playerId,
          type: 'host_warning',
          severity: 'critical',
          message: action.message,
          timestamp: nowMs,
          ply: m.moves.length,
        },
      ];
      const key = `${action.matchId}:${action.playerId}`;
      if (t.proctorStatuses[key]) {
        t.proctorStatuses[key].warningMessage = action.message;
        t.proctorStatuses[key].updatedAt = nowMs;
      }
      break;
    }
  }

  return { tournament: recomputeTournamentStandings(t) };
}
