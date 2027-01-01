import { Chess } from 'chess.js';
import {
  computePlayoffSeriesSummary,
  START_FEN,
  advanceMatchWinner,
  createPlayer,
  generateBergerRoundRobin,
  generateTop4Playoffs,
  getFinalGameTimeControl,
  recomputeTournamentStandings,
  uid,
} from './bracket';
import {
  HOST_IGNORED_INTEGRITY_TYPES,
  computeStandingsAndPrizePool,
  formatTimeOddsLabel,
  getSuspicionDeltaForEvent,
  isPlayerBannedOrDQ,
  isPlayerUnavailable,
  isPlayerWithdrawn,
  suggestTimeOdds,
} from './scoring';
import { emailToDocKey, isHostEmail, normalizeEmail } from '../config/tournamentConfig';
import {
  BanRecord,
  Color,
  DEFAULT_TOURNAMENT_TIME_CONTROL,
  EndReason,
  EntryTier,
  IntegrityEvent,
  MatchGame,
  Player,
  ProctorPolicy,
  ProctorStatus,
  SheetPlayerRow,
  TimeControl,
  Tournament,
  UserRole,
} from '../types/tournament';

export interface ActionActor {
  role: UserRole;
  email?: string;
  uid?: string;
  playerId?: string;
}

export type TournamentAction =
  | {
      type: 'UPDATE_META';
      name?: string;
      subtitle?: string;
      datesLabel?: string;
      startIso?: string;
      endIso?: string;
      googleFormUrl?: string;
      appsScriptUrl?: string;
      hostEmails?: string[];
      entryFeePaid?: number;
      brilliancyPrizeAmount?: number;
      brilliancyUnlockPaidCount?: number;
      isFreeTournament?: boolean;
      registrationOpen?: boolean;
      roundRobinLegs?: 1 | 2 | 3;
      defaultTimeControl?: TimeControl;
      proctorPolicy?: ProctorPolicy;
      includeThirdPlace?: boolean;
      allowSpectatorChat?: boolean;
      allowTakebacks?: boolean;
    }
  | { type: 'ADD_PLAYER'; name: string; email: string; className?: string; elo?: number; entryTier?: EntryTier; paymentRef?: string }
  | { type: 'SYNC_SHEET_PLAYERS'; rows: SheetPlayerRow[]; overwriteExistingTier?: boolean; onlyAddNew?: boolean }
  | { type: 'CLEAR_REMOVED_EMAILS' }
  | { type: 'REMOVE_PLAYER'; playerId: string }
  | { type: 'UPDATE_PLAYER'; playerId: string; name?: string; email?: string; className?: string; elo?: number; entryTier?: EntryTier; paymentRef?: string }
  | { type: 'TOGGLE_PLAYER_PAID'; playerId: string; entryTier: EntryTier }
  | { type: 'CONVERT_ALL_TO_FREE' }
  | { type: 'LINK_PLAYER_UID'; playerId: string; uid: string; email: string }
  | { type: 'BUILD_LEAGUE_SCHEDULE'; legs: 1 | 2 | 3; shuffle?: boolean; autoOdds?: boolean; timeControl?: TimeControl }
  | { type: 'AUTO_APPLY_TIME_ODDS' }
  | { type: 'APPLY_OFFICIAL_FORMAT_CLOCKS' }
  | { type: 'SET_ALL_MATCHES_TIME_CONTROL'; baseMs: number; incrementMs: number; includePlayoffs?: boolean }
  | { type: 'SET_ALL_PROCTOR_POLICY'; policy: ProctorPolicy; includeLive?: boolean }
  | { type: 'SEED_PLAYOFFS'; includeThirdPlace?: boolean; semiBestOf?: number; finalBestOf?: number; thirdBestOf?: number; autoOdds?: boolean; useOfficialFormat?: boolean }
  | { type: 'RESET_ALL_MATCHES' }
  | { type: 'START_TOURNAMENT' }
  | { type: 'START_ROUND_PARALLEL'; round: number; leg?: number }
  | {
      type: 'CONFIGURE_MATCH';
      matchId: string;
      whiteBaseMs?: number;
      whiteIncrementMs?: number;
      blackBaseMs?: number;
      blackIncrementMs?: number;
      proctorPolicy?: ProctorPolicy;
      whiteId?: string | null;
      blackId?: string | null;
      isArmageddon?: boolean;
      scheduledLabel?: string;
    }
  | { type: 'SWAP_MATCH_COLORS'; matchId: string }
  | { type: 'OPEN_MATCH'; matchId: string }
  | { type: 'PLAYER_READY'; matchId: string; playerId: string; ready: boolean }
  | { type: 'START_MATCH'; matchId: string }
  | { type: 'PAUSE_MATCH'; matchId: string; reason?: string }
  | { type: 'RESUME_MATCH'; matchId: string }
  | { type: 'MAKE_MOVE'; matchId: string; playerId: string; from: string; to: string; promotion?: string }
  | { type: 'OFFER_DRAW'; matchId: string; playerId: string }
  | { type: 'RESPOND_DRAW'; matchId: string; playerId: string; accept: boolean }
  | { type: 'REQUEST_TAKEBACK'; matchId: string; playerId: string }
  | { type: 'RESPOND_TAKEBACK'; matchId: string; playerId: string; accept: boolean }
  | { type: 'RESIGN'; matchId: string; playerId: string }
  | { type: 'CLAIM_TIMEOUT'; matchId: string }
  | { type: 'HOST_OVERRIDE_RESULT'; matchId: string; winnerId: string | null; reason?: EndReason; resultText?: string }
  | { type: 'REMATCH_MATCH'; matchId: string; armageddon?: boolean }
  | { type: 'ADD_SERIES_TIEBREAK'; seriesId: string; armageddon?: boolean }
  | { type: 'RESET_MATCH'; matchId: string }
  | { type: 'UPDATE_PROCTOR_STATUS'; status: ProctorStatus }
  | { type: 'ADD_INTEGRITY_EVENT'; event: IntegrityEvent }
  | { type: 'ISSUE_WARNING'; matchId?: string; playerId: string; message: string }
  | { type: 'CLEAR_PLAYER_FLAGS'; playerId: string }
  | { type: 'CLEAR_ALL_FLAGS' }
  | { type: 'SUSPEND_PLAYER'; playerId: string; reason: string }
  | { type: 'WITHDRAW_PLAYER'; playerId: string; reason?: string; forfeitFinished?: boolean }
  | { type: 'BAN_PLAYER'; playerId: string; reason: string }
  | { type: 'REINSTATE_PLAYER'; playerId: string; reason?: string; revertForfeits?: boolean }
  | { type: 'AWARD_BRILLIANT_MOVE'; matchId: string; playerId: string; ply: number; san: string; note: string; nominateForCash: boolean }
  | { type: 'REMOVE_BRILLIANT_AWARD'; matchId: string }
  | { type: 'SET_BRILLIANCY_WINNER'; awardId: string | null; playerId: string | null; paid?: boolean };

export const HOST_ONLY_ACTIONS = new Set<TournamentAction['type']>([
  'UPDATE_META',
  'ADD_PLAYER',
  'SYNC_SHEET_PLAYERS',
  'CLEAR_REMOVED_EMAILS',
  'REMOVE_PLAYER',
  'UPDATE_PLAYER',
  'TOGGLE_PLAYER_PAID',
  'CONVERT_ALL_TO_FREE',
  'BUILD_LEAGUE_SCHEDULE',
  'AUTO_APPLY_TIME_ODDS',
  'APPLY_OFFICIAL_FORMAT_CLOCKS',
  'SET_ALL_MATCHES_TIME_CONTROL',
  'SET_ALL_PROCTOR_POLICY',
  'SEED_PLAYOFFS',
  'RESET_ALL_MATCHES',
  'START_TOURNAMENT',
  'START_ROUND_PARALLEL',
  'CONFIGURE_MATCH',
  'SWAP_MATCH_COLORS',
  'OPEN_MATCH',
  'START_MATCH',
  'RESUME_MATCH',
  'HOST_OVERRIDE_RESULT',
  'REMATCH_MATCH',
  'ADD_SERIES_TIEBREAK',
  'RESET_MATCH',
  'ISSUE_WARNING',
  'CLEAR_PLAYER_FLAGS',
  'CLEAR_ALL_FLAGS',
  'SUSPEND_PLAYER',
  'WITHDRAW_PLAYER',
  'BAN_PLAYER',
  'REINSTATE_PLAYER',
  'AWARD_BRILLIANT_MOVE',
  'REMOVE_BRILLIANT_AWARD',
  'SET_BRILLIANCY_WINNER',
]);

function cloneTournament(t: Tournament): Tournament {
  return JSON.parse(JSON.stringify(t)) as Tournament;
}

function updateMatchPgnResult(
  match: MatchGame,
  tournamentName: string,
  playersMap: Map<string, Player>
) {
  const pgnChess = new Chess();
  for (const mv of match.moves) {
    pgnChess.move({
      from: mv.from,
      to: mv.to,
      promotion: mv.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
    });
  }
  const wName = playersMap.get(match.whiteId || '')?.name || 'White';
  const bName = playersMap.get(match.blackId || '')?.name || 'Black';
  pgnChess.setHeader('Event', tournamentName);
  pgnChess.setHeader('Round', match.roundName);
  pgnChess.setHeader('White', wName);
  pgnChess.setHeader('Black', bName);
  pgnChess.setHeader('TimeControl', match.oddsLabel || match.timeControl.label);
  pgnChess.setHeader(
    'Result',
    match.status === 'finished'
      ? match.winnerColor === 'w'
        ? '1-0'
        : match.winnerColor === 'b'
        ? '0-1'
        : match.endReason === 'disqualification' || match.endReason === 'forfeit'
        ? '*'
        : '1/2-1/2'
      : '*'
  );
  match.pgn = pgnChess.pgn();
}

function finalizeMatchFromChess(
  matches: Record<string, MatchGame>,
  match: MatchGame,
  chess: Chess,
  playersMap: Map<string, Player>,
  nowMs = Date.now()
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
      winnerColor === 'w' ? '1-0' : '0-1',
      playersMap,
      nowMs
    );
    return true;
  }

  let reason: EndReason = 'stalemate';
  if (chess.isInsufficientMaterial()) reason = 'insufficient_material';
  else if (chess.isThreefoldRepetition()) reason = 'threefold_repetition';
  else if (chess.isDraw()) reason = 'fifty_move';

  if (match.isArmageddon && match.blackId) {
    advanceMatchWinner(matches, match.id, match.blackId, 'b', 'armageddon_draw', '0-1 (Armageddon Draw)', playersMap, nowMs);
  } else {
    match.status = 'finished';
    match.winnerId = null;
    match.winnerColor = null;
    match.endReason = reason;
    match.resultText = '½-½';
    match.endedAt = nowMs;
    match.lastMoveAt = null;
    match.drawOfferFrom = null;
    match.takebackOfferFrom = null;
  }
  return true;
}

function resetGameBoard(
  match: MatchGame,
  swapColors: boolean,
  armageddon?: boolean,
  defaultTimeControl?: TimeControl
) {
  if (swapColors) {
    const tmp = match.whiteId;
    match.whiteId = match.blackId;
    match.blackId = tmp;
    const tmpB = match.whiteBaseMs;
    const tmpI = match.whiteIncrementMs;
    match.whiteBaseMs = match.blackBaseMs;
    match.whiteIncrementMs = match.blackIncrementMs;
    match.blackBaseMs = tmpB;
    match.blackIncrementMs = tmpI;
  }
  if (armageddon) {
    match.isArmageddon = true;
    match.whiteBaseMs = 300_000;
    match.whiteIncrementMs = 0;
    match.blackBaseMs = 240_000;
    match.blackIncrementMs = 0;
    match.oddsLabel = 'Armageddon 5+0 vs 4+0';
    match.timeControl = {
      id: 'armageddon',
      label: 'Armageddon 5+0 vs 4+0',
      category: 'Custom',
      baseMs: 300_000,
      incrementMs: 0,
    };
  } else {
    if (match.isArmageddon) {
      const tc = defaultTimeControl || DEFAULT_TOURNAMENT_TIME_CONTROL;
      match.whiteBaseMs = tc.baseMs;
      match.whiteIncrementMs = tc.incrementMs;
      match.blackBaseMs = tc.baseMs;
      match.blackIncrementMs = tc.incrementMs;
    }
    match.isArmageddon = false;
    match.oddsLabel = formatTimeOddsLabel(
      match.whiteBaseMs,
      match.whiteIncrementMs,
      match.blackBaseMs,
      match.blackIncrementMs
    );
    match.timeControl = {
      id: `${Math.round(match.whiteBaseMs / 60000)}+${Math.round(match.whiteIncrementMs / 1000)}_vs_${Math.round(match.blackBaseMs / 60000)}+${Math.round(match.blackIncrementMs / 1000)}`,
      label: match.oddsLabel,
      category: 'Custom',
      baseMs: match.whiteBaseMs,
      incrementMs: match.whiteIncrementMs,
    };
  }

  match.whiteClockMs = match.whiteBaseMs;
  match.blackClockMs = match.blackBaseMs;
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

function detectSuspiciousTimingEvent(
  match: MatchGame,
  playerId: string,
  color: Color,
  nowMs = Date.now()
): IntegrityEvent | null {
  const playerMoves = match.moves.filter((m) => m.color === color && m.ply > 8 && m.thinkMs > 500);
  if (playerMoves.length < 8) return null;
  const recent = playerMoves.slice(-8).map((m) => m.thinkMs);
  const mean = recent.reduce((a, b) => a + b, 0) / recent.length;
  if (mean < 2000) return null;
  const variance = recent.reduce((s, v) => s + (v - mean) ** 2, 0) / recent.length;
  const stdDev = Math.sqrt(variance);
  const cv = stdDev / mean;
  if (cv < 0.14) {
    const alreadyFlagged = (match.integrityEvents || []).some(
      (e) => e.playerId === playerId && e.type === 'suspicious_timing' && match.moves.length - e.ply < 12
    );
    if (!alreadyFlagged) {
      return {
        id: uid('ev'),
        matchId: match.id,
        playerId,
        type: 'suspicious_timing',
        severity: 'warn',
        message: `Unusually steady move timing (~${(mean / 1000).toFixed(1)}s/move over last 8 moves)`,
        suspicionDelta: 15,
        timestamp: nowMs,
        ply: match.moves.length,
      };
    }
  }
  return null;
}

function checkSuspiciousTiming(
  match: MatchGame,
  playerId: string,
  color: Color,
  player: Player | undefined,
  nowMs = Date.now()
) {
  const ev = detectSuspiciousTimingEvent(match, playerId, color, nowMs);
  if (ev) {
    match.integrityEvents.push(ev);
    if (player) player.suspicionScore = (player.suspicionScore || 0) + (ev.suspicionDelta || 0);
  }
}

export type SingleMatchActionType =
  | 'OPEN_MATCH'
  | 'PLAYER_READY'
  | 'START_MATCH'
  | 'PAUSE_MATCH'
  | 'RESUME_MATCH'
  | 'MAKE_MOVE'
  | 'OFFER_DRAW'
  | 'RESPOND_DRAW'
  | 'REQUEST_TAKEBACK'
  | 'RESPOND_TAKEBACK'
  | 'RESIGN'
  | 'CLAIM_TIMEOUT';

export const SINGLE_MATCH_SCOPED_ACTIONS = new Set<TournamentAction['type']>([
  'OPEN_MATCH',
  'PLAYER_READY',
  'START_MATCH',
  'PAUSE_MATCH',
  'RESUME_MATCH',
  'MAKE_MOVE',
  'OFFER_DRAW',
  'RESPOND_DRAW',
  'REQUEST_TAKEBACK',
  'RESPOND_TAKEBACK',
  'RESIGN',
  'CLAIM_TIMEOUT',
]);

/**
 * Fast, pure single-match reducer used for scoped Firebase RTDB transactions on
 * `tournaments/{code}/matches/{matchId}` so moves never contend with proctor heartbeats
 * or parallel boards. Returns `needsFullTx: true` when a playoff match finishes so the
 * full bracket advances atomically.
 */
export function applySingleMatchAction(
  ctx: Pick<Tournament, 'name' | 'players' | 'bans' | 'hostEmails' | 'allowTakebacks'>,
  currentMatch: MatchGame,
  action: TournamentAction,
  nowMs = Date.now(),
  actor?: ActionActor
): {
  match: MatchGame;
  error?: string;
  needsFullTx?: boolean;
  newIntegrityEvent?: IntegrityEvent;
} {
  if (!SINGLE_MATCH_SCOPED_ACTIONS.has(action.type)) {
    return { match: currentMatch, error: 'Not a single-match action.', needsFullTx: true };
  }

  const fakeTournament = {
    name: ctx.name,
    players: ctx.players || [],
    bans: ctx.bans || {},
    hostEmails: ctx.hostEmails || [],
  } as Tournament;

  if (actor) {
    const actorEmail = normalizeEmail(actor.email);
    const isAuthorizedHost =
      actor.role === 'host' || (actorEmail && isHostEmail(actorEmail, fakeTournament));

    if (HOST_ONLY_ACTIONS.has(action.type) && !isAuthorizedHost) {
      return { match: currentMatch, error: 'Host authorization required for this action.' };
    }

    if (actor.playerId) {
      const actingPlayer = fakeTournament.players.find((p) => p.id === actor.playerId);
      if (isPlayerBannedOrDQ(actingPlayer, fakeTournament)) {
        return { match: currentMatch, error: 'Account permanently banned for Fair Play violation.' };
      }
      if (
        isPlayerWithdrawn(actingPlayer) &&
        (action.type === 'PLAYER_READY' || action.type === 'MAKE_MOVE')
      ) {
        return { match: currentMatch, error: 'You have withdrawn from this tournament.' };
      }
      if (
        actingPlayer?.disciplineStatus === 'suspended' &&
        (action.type === 'PLAYER_READY' || action.type === 'MAKE_MOVE')
      ) {
        return { match: currentMatch, error: 'Your account is currently suspended by the Host.' };
      }
    }

    if (
      action.type === 'MAKE_MOVE' ||
      action.type === 'PLAYER_READY' ||
      action.type === 'RESIGN' ||
      action.type === 'OFFER_DRAW' ||
      action.type === 'RESPOND_DRAW' ||
      action.type === 'REQUEST_TAKEBACK' ||
      action.type === 'RESPOND_TAKEBACK'
    ) {
      if (!isAuthorizedHost && action.playerId !== actor.playerId) {
        return { match: currentMatch, error: 'You can only act in matches assigned to your own email.' };
      }
    }
  }

  const m = JSON.parse(JSON.stringify(currentMatch)) as MatchGame;
  m.moves = Array.isArray(m.moves) ? m.moves : [];
  m.integrityEvents = Array.isArray(m.integrityEvents) ? m.integrityEvents : [];
  const playersMap = new Map(fakeTournament.players.map((p) => [p.id, p]));
  const matchesBox: Record<string, MatchGame> = { [m.id]: m };
  let newIntegrityEvent: IntegrityEvent | undefined;

  switch (action.type) {
    case 'OPEN_MATCH': {
      if (!m.whiteId || !m.blackId) return { match: currentMatch, error: 'Both players must be assigned first.' };
      if (isPlayerBannedOrDQ(playersMap.get(m.whiteId), fakeTournament) || isPlayerBannedOrDQ(playersMap.get(m.blackId), fakeTournament)) {
        return { match: currentMatch, error: 'Cannot open a match with a disqualified player.' };
      }
      if (isPlayerWithdrawn(playersMap.get(m.whiteId)) || isPlayerWithdrawn(playersMap.get(m.blackId))) {
        return { match: currentMatch, error: 'Cannot open a match with a withdrawn player.' };
      }
      if (m.status === 'pending') {
        m.status = 'waiting';
        m.whiteReady = false;
        m.blackReady = false;
      }
      return { match: m };
    }

    case 'PLAYER_READY': {
      if (m.status === 'finished') return { match: currentMatch };
      if (m.whiteId !== action.playerId && m.blackId !== action.playerId) {
        return { match: currentMatch, error: 'You are not assigned to this match.' };
      }
      if (!m.whiteId || !m.blackId) {
        return { match: currentMatch, error: 'Both players must be assigned first.' };
      }
      const p = playersMap.get(action.playerId);
      if (isPlayerBannedOrDQ(p, fakeTournament)) return { match: currentMatch, error: 'Banned player cannot check in.' };
      if (isPlayerWithdrawn(p)) return { match: currentMatch, error: 'Withdrawn player cannot check in.' };
      if (p?.disciplineStatus === 'suspended') return { match: currentMatch, error: 'Suspended player cannot check in.' };
      const oppId = m.whiteId === action.playerId ? m.blackId : m.whiteId;
      const opp = playersMap.get(oppId);
      if (isPlayerBannedOrDQ(opp, fakeTournament)) return { match: currentMatch, error: 'Opponent is disqualified.' };
      if (isPlayerWithdrawn(opp)) return { match: currentMatch, error: 'Opponent has withdrawn.' };
      if (m.whiteId === action.playerId) m.whiteReady = action.ready;
      if (m.blackId === action.playerId) m.blackReady = action.ready;
      if (m.status === 'pending') m.status = 'waiting';
      return { match: m };
    }

    case 'START_MATCH': {
      if (!m.whiteId || !m.blackId) return { match: currentMatch, error: 'Both players must be assigned.' };
      if (m.status === 'finished') {
        return { match: currentMatch, error: 'Match is already finished. Use Reset or Rematch instead.' };
      }
      if (isPlayerBannedOrDQ(playersMap.get(m.whiteId), fakeTournament) || isPlayerBannedOrDQ(playersMap.get(m.blackId), fakeTournament)) {
        return { match: currentMatch, error: 'Cannot start a match involving a disqualified player.' };
      }
      if (isPlayerWithdrawn(playersMap.get(m.whiteId)) || isPlayerWithdrawn(playersMap.get(m.blackId))) {
        return { match: currentMatch, error: 'Cannot start a match involving a withdrawn player.' };
      }
      m.status = 'live';
      m.startedAt = m.startedAt || nowMs;
      m.lastMoveAt = nowMs;
      m.pausedRemainingMs = null;
      return { match: m };
    }

    case 'PAUSE_MATCH': {
      if (m.status !== 'live') return { match: currentMatch };
      if (actor) {
        const actorEmail = normalizeEmail(actor.email);
        const isHostActor = actor.role === 'host' || (actorEmail && isHostEmail(actorEmail, fakeTournament));
        if (!isHostActor && m.whiteId !== actor.playerId && m.blackId !== actor.playerId) {
          return { match: currentMatch, error: 'Not authorized to pause this match.' };
        }
      }
      if (m.lastMoveAt) {
        const elapsed = Math.max(0, nowMs - m.lastMoveAt);
        if (m.turn === 'w') m.whiteClockMs = Math.max(0, m.whiteClockMs - elapsed);
        else m.blackClockMs = Math.max(0, m.blackClockMs - elapsed);
      }
      m.pausedRemainingMs = { w: m.whiteClockMs, b: m.blackClockMs };
      m.lastMoveAt = null;
      m.status = 'paused';
      if (action.reason && actor?.playerId) {
        newIntegrityEvent = {
          id: uid('ev'),
          matchId: m.id,
          playerId: actor.playerId,
          type: 'screen_not_monitor',
          severity: 'critical',
          message: action.reason,
          suspicionDelta: 0,
          timestamp: nowMs,
          ply: m.moves.length,
        };
      }
      return { match: m, newIntegrityEvent };
    }

    case 'RESUME_MATCH': {
      if (m.status !== 'paused') return { match: currentMatch };
      m.status = 'live';
      m.lastMoveAt = nowMs;
      m.pausedRemainingMs = null;
      return { match: m };
    }

    case 'MAKE_MOVE': {
      if (m.status !== 'live') return { match: currentMatch, error: 'Match is not live.' };
      const expectedPlayer = m.turn === 'w' ? m.whiteId : m.blackId;
      if (action.playerId !== expectedPlayer) {
        return { match: currentMatch, error: 'Not your turn.' };
      }
      const chess = new Chess(m.fen);
      const elapsed = m.lastMoveAt ? Math.max(0, nowMs - m.lastMoveAt) : 0;

      if (m.turn === 'w' && m.whiteClockMs - elapsed <= 0) {
        if (m.stage === 'playoffs') return { match: currentMatch, needsFullTx: true };
        m.whiteClockMs = 0;
        advanceMatchWinner(matchesBox, m.id, m.blackId, 'b', 'timeout', '0-1', playersMap, nowMs);
        if (m.moves.length > 0) updateMatchPgnResult(m, ctx.name, playersMap);
        return { match: m };
      }
      if (m.turn === 'b' && m.blackClockMs - elapsed <= 0) {
        if (m.stage === 'playoffs') return { match: currentMatch, needsFullTx: true };
        m.blackClockMs = 0;
        advanceMatchWinner(matchesBox, m.id, m.whiteId, 'w', 'timeout', '1-0', playersMap, nowMs);
        if (m.moves.length > 0) updateMatchPgnResult(m, ctx.name, playersMap);
        return { match: m };
      }

      let moved;
      try {
        moved = chess.move({
          from: action.from,
          to: action.to,
          promotion: (action.promotion as 'q' | 'r' | 'b' | 'n' | undefined) || undefined,
        });
      } catch {
        return { match: currentMatch, error: 'Illegal move.' };
      }
      if (!moved) return { match: currentMatch, error: 'Illegal move.' };

      const moverColor: Color = moved.color;
      const whiteInc = m.whiteIncrementMs ?? m.timeControl.incrementMs ?? 0;
      const blackInc = m.blackIncrementMs ?? m.timeControl.incrementMs ?? 0;
      if (moverColor === 'w') {
        m.whiteClockMs = Math.max(0, m.whiteClockMs - elapsed) + whiteInc;
      } else {
        m.blackClockMs = Math.max(0, m.blackClockMs - elapsed) + blackInc;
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
        ...(moved.promotion ? { promotion: moved.promotion } : {}),
        color: moverColor,
        fen: m.fen,
        timestamp: nowMs,
        thinkMs: elapsed,
        whiteClockMs: m.whiteClockMs,
        blackClockMs: m.blackClockMs,
      });

      const pgnChess = new Chess();
      for (const mv of m.moves) {
        pgnChess.move({ from: mv.from, to: mv.to, promotion: mv.promotion as 'q' | 'r' | 'b' | 'n' | undefined });
      }
      const wName = playersMap.get(m.whiteId || '')?.name || 'White';
      const bName = playersMap.get(m.blackId || '')?.name || 'Black';
      pgnChess.setHeader('Event', ctx.name);
      pgnChess.setHeader('Round', m.roundName);
      pgnChess.setHeader('White', wName);
      pgnChess.setHeader('Black', bName);
      pgnChess.setHeader('TimeControl', m.oddsLabel || m.timeControl.label);

      const isOver = pgnChess.isGameOver();
      if (isOver && m.stage === 'playoffs') {
        // Defer finishing playoff move to full tournament tx so series advancement stays atomic
        return { match: currentMatch, needsFullTx: true };
      }

      newIntegrityEvent = detectSuspiciousTimingEvent(m, action.playerId, moverColor, nowMs) || undefined;
      if (isOver) {
        finalizeMatchFromChess(matchesBox, m, pgnChess, playersMap, nowMs);
      }
      const afterStatus: string = m.status;
      pgnChess.setHeader(
        'Result',
        afterStatus === 'finished'
          ? m.winnerColor === 'w'
            ? '1-0'
            : m.winnerColor === 'b'
            ? '0-1'
            : '1/2-1/2'
          : '*'
      );
      m.pgn = pgnChess.pgn();
      return { match: m, newIntegrityEvent };
    }

    case 'OFFER_DRAW': {
      if (m.status !== 'live') return { match: currentMatch };
      if (m.whiteId === action.playerId) m.drawOfferFrom = 'w';
      else if (m.blackId === action.playerId) m.drawOfferFrom = 'b';
      return { match: m };
    }

    case 'RESPOND_DRAW': {
      if (m.status !== 'live' || !m.drawOfferFrom) return { match: currentMatch };
      const responderColor: Color | null =
        m.whiteId === action.playerId ? 'w' : m.blackId === action.playerId ? 'b' : null;
      if (!responderColor || responderColor === m.drawOfferFrom) return { match: currentMatch };
      if (action.accept) {
        if (m.stage === 'playoffs') return { match: currentMatch, needsFullTx: true };
        if (m.isArmageddon && m.blackId) {
          advanceMatchWinner(matchesBox, m.id, m.blackId, 'b', 'armageddon_draw', '0-1 (Draw Odds)', playersMap, nowMs);
        } else {
          m.status = 'finished';
          m.winnerId = null;
          m.winnerColor = null;
          m.endReason = 'draw_agreement';
          m.resultText = '½-½';
          m.endedAt = nowMs;
          m.lastMoveAt = null;
          m.drawOfferFrom = null;
          m.takebackOfferFrom = null;
        }
      } else {
        m.drawOfferFrom = null;
      }
      return { match: m };
    }

    case 'REQUEST_TAKEBACK': {
      if (!ctx.allowTakebacks) return { match: currentMatch, error: 'Takebacks are disabled by the host.' };
      if (m.status !== 'live' || m.moves.length === 0) return { match: currentMatch };
      const color: Color | null =
        m.whiteId === action.playerId ? 'w' : m.blackId === action.playerId ? 'b' : null;
      if (!color || !m.moves.some((mv) => mv.color === color)) return { match: currentMatch };
      m.takebackOfferFrom = color;
      return { match: m };
    }

    case 'RESPOND_TAKEBACK': {
      if (m.status !== 'live' || !m.takebackOfferFrom) return { match: currentMatch };
      const responderColor: Color | null =
        m.whiteId === action.playerId ? 'w' : m.blackId === action.playerId ? 'b' : null;
      if (!responderColor || responderColor === m.takebackOfferFrom) return { match: currentMatch };
      const requester = m.takebackOfferFrom;
      m.takebackOfferFrom = null;
      if (!action.accept) return { match: m };
      const lastMove = m.moves[m.moves.length - 1];
      if (!lastMove) return { match: m };
      const popCount = lastMove.color === requester ? 1 : m.moves.length >= 2 ? 2 : 1;
      m.moves = m.moves.slice(0, Math.max(0, m.moves.length - popCount));
      const replay = new Chess();
      for (const mv of m.moves) {
        replay.move({ from: mv.from, to: mv.to, promotion: mv.promotion as 'q' | 'r' | 'b' | 'n' | undefined });
      }
      m.fen = replay.fen();
      m.turn = replay.turn();
      replay.setHeader('Event', ctx.name);
      replay.setHeader('Round', m.roundName);
      replay.setHeader('White', playersMap.get(m.whiteId || '')?.name || 'White');
      replay.setHeader('Black', playersMap.get(m.blackId || '')?.name || 'Black');
      replay.setHeader('TimeControl', m.oddsLabel || m.timeControl.label);
      replay.setHeader('Result', '*');
      m.pgn = m.moves.length ? replay.pgn() : '';
      m.drawOfferFrom = null;
      if (m.moves.length === 0) {
        m.whiteClockMs = m.whiteBaseMs;
        m.blackClockMs = m.blackBaseMs;
        m.lastMoveAt = nowMs;
      } else {
        const prev = m.moves[m.moves.length - 1];
        m.whiteClockMs = prev.whiteClockMs;
        m.blackClockMs = prev.blackClockMs;
        m.lastMoveAt = nowMs;
      }
      return { match: m };
    }

    case 'RESIGN': {
      if (m.status !== 'live' && m.status !== 'paused') return { match: currentMatch };
      if (m.stage === 'playoffs') return { match: currentMatch, needsFullTx: true };
      if (m.whiteId === action.playerId) {
        advanceMatchWinner(matchesBox, m.id, m.blackId, 'b', 'resignation', '0-1', playersMap, nowMs);
        if (m.moves.length > 0) updateMatchPgnResult(m, ctx.name, playersMap);
      } else if (m.blackId === action.playerId) {
        advanceMatchWinner(matchesBox, m.id, m.whiteId, 'w', 'resignation', '1-0', playersMap, nowMs);
        if (m.moves.length > 0) updateMatchPgnResult(m, ctx.name, playersMap);
      }
      return { match: m };
    }

    case 'CLAIM_TIMEOUT': {
      if (m.status !== 'live' || !m.lastMoveAt) return { match: currentMatch };
      const elapsed = Math.max(0, nowMs - m.lastMoveAt);
      if (m.turn === 'w' && m.whiteClockMs - elapsed <= 0) {
        if (m.stage === 'playoffs') return { match: currentMatch, needsFullTx: true };
        m.whiteClockMs = 0;
        advanceMatchWinner(matchesBox, m.id, m.blackId, 'b', 'timeout', '0-1', playersMap, nowMs);
        if (m.moves.length > 0) updateMatchPgnResult(m, ctx.name, playersMap);
      } else if (m.turn === 'b' && m.blackClockMs - elapsed <= 0) {
        if (m.stage === 'playoffs') return { match: currentMatch, needsFullTx: true };
        m.blackClockMs = 0;
        advanceMatchWinner(matchesBox, m.id, m.whiteId, 'w', 'timeout', '1-0', playersMap, nowMs);
        if (m.moves.length > 0) updateMatchPgnResult(m, ctx.name, playersMap);
      }
      return { match: m };
    }

    default:
      return { match: currentMatch, needsFullTx: true };
  }
}

export function applyTournamentAction(
  current: Tournament,
  action: TournamentAction,
  nowMs = Date.now(),
  actor?: ActionActor
): { tournament: Tournament; error?: string } {
  // Strictly validate role permissions when actor is provided
  if (actor) {
    const actorEmail = normalizeEmail(actor.email);
    const isAuthorizedHost =
      actor.role === 'host' || (actorEmail && isHostEmail(actorEmail, current));

    if (HOST_ONLY_ACTIONS.has(action.type) && !isAuthorizedHost) {
      return { tournament: current, error: 'Host authorization required for this action.' };
    }

    // Block banned / suspended players from any player action
    if (actor.playerId) {
      const actingPlayer = current.players.find((p) => p.id === actor.playerId);
      if (isPlayerBannedOrDQ(actingPlayer, current)) {
        return { tournament: current, error: 'Account permanently banned for Fair Play violation.' };
      }
      if (
        actingPlayer?.disciplineStatus === 'suspended' &&
        (action.type === 'PLAYER_READY' || action.type === 'MAKE_MOVE')
      ) {
        return { tournament: current, error: 'Your account is currently suspended by the Host.' };
      }
      if (
        isPlayerWithdrawn(actingPlayer) &&
        (action.type === 'PLAYER_READY' || action.type === 'MAKE_MOVE')
      ) {
        return { tournament: current, error: 'You have withdrawn from this tournament.' };
      }
    }

    // Prevent impersonation on player-scoped actions
    if (
      action.type === 'MAKE_MOVE' ||
      action.type === 'PLAYER_READY' ||
      action.type === 'RESIGN' ||
      action.type === 'OFFER_DRAW' ||
      action.type === 'RESPOND_DRAW' ||
      action.type === 'REQUEST_TAKEBACK' ||
      action.type === 'RESPOND_TAKEBACK'
    ) {
      if (!isAuthorizedHost && action.playerId !== actor.playerId) {
        return { tournament: current, error: 'You can only act in matches assigned to your own email.' };
      }
    }
  }

  const t = cloneTournament(current);
  t.bans = t.bans || {};
  t.removedEmails = t.removedEmails || {};
  const playersMap = new Map(t.players.map((p) => [p.id, p]));

  switch (action.type) {
    case 'UPDATE_META': {
      if (action.name !== undefined) t.name = action.name.trim() || t.name;
      if (action.subtitle !== undefined) t.subtitle = action.subtitle.trim();
      if (action.datesLabel !== undefined) t.datesLabel = action.datesLabel.trim();
      if (action.startIso !== undefined) t.startIso = action.startIso;
      if (action.endIso !== undefined) t.endIso = action.endIso;
      if (action.googleFormUrl !== undefined) t.googleFormUrl = action.googleFormUrl.trim();
      if (action.appsScriptUrl !== undefined) t.appsScriptUrl = action.appsScriptUrl.trim();
      if (action.hostEmails) {
        t.hostEmails = Array.from(new Set(action.hostEmails.map(normalizeEmail).filter(Boolean)));
      }
      if (action.isFreeTournament !== undefined) {
        t.isFreeTournament = action.isFreeTournament;
        if (action.isFreeTournament) {
          t.entryFeePaid = 0;
          t.brilliancyPrizeAmount = 0;
          t.brilliancyUnlockPaidCount = 0;
        }
      }
      if (action.registrationOpen !== undefined) {
        t.registrationOpen = action.registrationOpen;
      }
      if (action.entryFeePaid !== undefined && action.entryFeePaid >= 0 && !t.isFreeTournament) {
        t.entryFeePaid = Math.round(action.entryFeePaid);
      }
      if (action.brilliancyPrizeAmount !== undefined && action.brilliancyPrizeAmount >= 0 && !t.isFreeTournament) {
        t.brilliancyPrizeAmount = Math.round(action.brilliancyPrizeAmount);
      }
      if (action.brilliancyUnlockPaidCount !== undefined && action.brilliancyUnlockPaidCount >= 0 && !t.isFreeTournament) {
        t.brilliancyUnlockPaidCount = Math.round(action.brilliancyUnlockPaidCount);
      }
      if (action.roundRobinLegs === 1 || action.roundRobinLegs === 2 || action.roundRobinLegs === 3) {
        t.roundRobinLegs = action.roundRobinLegs;
      }
      if (action.defaultTimeControl) t.defaultTimeControl = action.defaultTimeControl;
      if (action.proctorPolicy) t.proctorPolicy = action.proctorPolicy;
      if (action.includeThirdPlace !== undefined) t.includeThirdPlace = action.includeThirdPlace;
      if (action.allowSpectatorChat !== undefined) t.allowSpectatorChat = action.allowSpectatorChat;
      if (action.allowTakebacks !== undefined) t.allowTakebacks = action.allowTakebacks;
      break;
    }

    case 'ADD_PLAYER': {
      const name = action.name.trim();
      const email = normalizeEmail(action.email);
      if (!name || !email) return { tournament: current, error: 'Name and registered Email ID are required.' };
      if (t.players.some((p) => normalizeEmail(p.email) === email || p.id === `p_${emailToDocKey(email)}`.slice(0, 48))) {
        return { tournament: current, error: `Player with email ${email} already exists.` };
      }
      const p = createPlayer({
        name,
        email,
        className: action.className,
        elo: action.elo,
        entryTier: t.isFreeTournament ? 'FREE' : action.entryTier,
        paymentRef: t.isFreeTournament ? '' : action.paymentRef,
        seed: t.players.length + 1,
      });
      // Re-apply ban if previously banned by email, and allow re-adding previously removed emails
      const banKey = emailToDocKey(email);
      delete t.removedEmails[banKey];
      if (t.bans[banKey]) {
        p.disciplineStatus = t.bans[banKey].status;
        p.disciplineReason = t.bans[banKey].reason;
        p.disciplineAt = t.bans[banKey].issuedAt;
      }
      t.players.push(p);
      const allMatches = Object.values(t.matches);
      const leagueMatches = allMatches.filter((m) => m.stage === 'league' || !m.stage);
      const hasPlayoffs = allMatches.some((m) => m.stage === 'playoffs');
      if (allMatches.length === 0) {
        // Re-seed by Elo desc before matches are generated so manually adding an 8th player seeds accurately
        t.players.sort((a, b) => b.elo - a.elo || a.name.localeCompare(b.name));
        t.players.forEach((pl, idx) => { pl.seed = idx + 1; });
      } else if (
        !hasPlayoffs &&
        leagueMatches.length > 0 &&
        leagueMatches.every((m) => m.status === 'pending' && m.moves.length === 0)
      ) {
        // All league matches are still pending with no moves — rebuild cleanly with zero byes
        const activePlayers = t.players.filter((pl) => !isPlayerUnavailable(pl, t));
        const inactivePlayers = t.players.filter((pl) => isPlayerUnavailable(pl, t));
        const sched = generateBergerRoundRobin({
          tournamentId: t.id,
          players: activePlayers,
          legs: t.roundRobinLegs,
          defaultTimeControl: t.defaultTimeControl || DEFAULT_TOURNAMENT_TIME_CONTROL,
          proctorPolicy: t.proctorPolicy,
          autoOdds: false,
        });
        t.players = [
          ...sched.players,
          ...inactivePlayers.map((pl, idx) => ({ ...pl, seed: sched.players.length + idx + 1 })),
        ];
        t.matches = sched.matches;
        t.totalRounds = sched.totalRounds;
      } else if (!hasPlayoffs && leagueMatches.length > 0 && !isPlayerUnavailable(p, t)) {
        // Mid-league late join: append pending fixtures against every existing active opponent
        const opponents = t.players.filter((other) => other.id !== p.id && !isPlayerUnavailable(other, t));
        const maxLeagueRound = leagueMatches.reduce((max, m) => Math.max(max, m.round), 0);
        const tc = t.defaultTimeControl || DEFAULT_TOURNAMENT_TIME_CONTROL;
        const oddsLabel = formatTimeOddsLabel(tc.baseMs, tc.incrementMs, tc.baseMs, tc.incrementMs);
        for (let legNum = 1 as 1 | 2 | 3; legNum <= t.roundRobinLegs; legNum = (legNum + 1) as 1 | 2 | 3) {
          const r = maxLeagueRound + legNum;
          opponents.forEach((other, idx) => {
            let id = `lg_add_${p.id.slice(-6)}_l${legNum}_${idx}`;
            let suffix = 1;
            while (t.matches[id]) {
              id = `lg_add_${p.id.slice(-6)}_l${legNum}_${idx}_${suffix++}`;
            }
            const pIsWhite = (idx + legNum) % 2 === 0;
            t.matches[id] = {
              id,
              tournamentId: t.id,
              stage: 'league',
              leg: legNum,
              legRound: r,
              round: r,
              roundName: t.roundRobinLegs > 1 ? `Leg ${legNum}/${t.roundRobinLegs} • Late Join` : `Added • Rd ${r}`,
              position: idx,
              isThirdPlace: false,
              isFinal: false,
              isSemifinal: false,
              seriesId: null,
              nextMatchId: null,
              nextSlot: null,
              loserNextMatchId: null,
              loserNextSlot: null,
              whiteId: pIsWhite ? p.id : other.id,
              blackId: pIsWhite ? other.id : p.id,
              status: 'pending',
              timeControl: { ...tc },
              whiteBaseMs: tc.baseMs,
              whiteIncrementMs: tc.incrementMs,
              blackBaseMs: tc.baseMs,
              blackIncrementMs: tc.incrementMs,
              oddsLabel,
              isArmageddon: false,
              proctorPolicy: t.proctorPolicy,
              fen: START_FEN,
              moves: [],
              pgn: '',
              whiteClockMs: tc.baseMs,
              blackClockMs: tc.baseMs,
              turn: 'w',
              lastMoveAt: null,
              pausedRemainingMs: null,
              whiteReady: false,
              blackReady: false,
              drawOfferFrom: null,
              takebackOfferFrom: null,
              winnerId: null,
              winnerColor: null,
              endReason: null,
              resultText: null,
              brilliantAward: null,
              startedAt: null,
              endedAt: null,
              gameNumber: 1,
              previousGames: [],
              integrityEvents: [],
            };
          });
          t.totalRounds = Math.max(t.totalRounds, r);
        }
      }
      break;
    }

    case 'SYNC_SHEET_PLAYERS': {
      if (!Array.isArray(action.rows)) break;
      const byEmail = new Map(t.players.map((p) => [normalizeEmail(p.email), p]));
      const usedIds = new Set(t.players.map((p) => p.id));
      let addedCount = 0;
      let updatedCount = 0;
      for (const row of action.rows) {
        const email = normalizeEmail(row.email);
        if (!email || !row.name?.trim()) continue;
        const emailKey = emailToDocKey(email);
        if (t.removedEmails[emailKey]) continue;
        const existing = byEmail.get(email);
        if (existing) {
          if (action.onlyAddNew) continue;
          existing.name = row.name.trim();
          if (row.className) existing.className = row.className.trim();
          if (Number.isFinite(row.elo) && row.elo >= 100) existing.elo = Math.round(row.elo);
          if (t.isFreeTournament) {
            existing.entryTier = 'FREE';
            existing.paymentRef = '';
          } else {
            if (action.overwriteExistingTier !== false && row.entryTier) {
              existing.entryTier = row.entryTier;
            }
            if (row.paymentRef) existing.paymentRef = row.paymentRef;
          }
          existing.syncedFromSheet = true;
          updatedCount += 1;
        } else {
          const created = createPlayer({
            name: row.name.trim(),
            email,
            className: row.className,
            elo: row.elo,
            entryTier: t.isFreeTournament ? 'FREE' : row.entryTier,
            paymentRef: t.isFreeTournament ? '' : row.paymentRef,
            seed: t.players.length + 1,
            syncedFromSheet: true,
          });
          if (usedIds.has(created.id)) continue;
          usedIds.add(created.id);
          if (t.bans[emailKey]) {
            created.disciplineStatus = t.bans[emailKey].status;
            created.disciplineReason = t.bans[emailKey].reason;
            created.disciplineAt = t.bans[emailKey].issuedAt;
          }
          t.players.push(created);
          byEmail.set(email, created);
          addedCount += 1;
        }
      }
      if (addedCount === 0 && updatedCount === 0) {
        return { tournament: current };
      }
      // Only re-seed by Elo desc before matches are generated so active brackets/fixtures never shift
      if (Object.keys(t.matches).length === 0) {
        t.players.sort((a, b) => b.elo - a.elo || a.name.localeCompare(b.name));
        t.players.forEach((p, idx) => { p.seed = idx + 1; });
      }
      break;
    }

    case 'CLEAR_REMOVED_EMAILS': {
      t.removedEmails = {};
      break;
    }

    case 'REMOVE_PLAYER': {
      const removed = t.players.find((p) => p.id === action.playerId);
      const hasLockedMatch = Object.values(t.matches).some(
        (m) =>
          (m.whiteId === action.playerId || m.blackId === action.playerId) &&
          (m.moves.length > 0 || m.status !== 'pending' || m.stage === 'playoffs')
      );
      if (hasLockedMatch) {
        return { tournament: current, error: 'Player has active, completed, or playoff matches. Ban/Disqualify instead of deleting.' };
      }
      if (removed?.email) {
        t.removedEmails[emailToDocKey(removed.email)] = nowMs;
      }
      t.players = t.players
        .filter((p) => p.id !== action.playerId)
        .map((p, i) => ({ ...p, seed: i + 1 }));
      // Remove any unplayed league matches involving removed player
      for (const [mid, m] of Object.entries(t.matches)) {
        if ((m.whiteId === action.playerId || m.blackId === action.playerId) && m.status === 'pending') {
          delete t.matches[mid];
        }
      }
      break;
    }

    case 'UPDATE_PLAYER': {
      const targetEmail = action.email !== undefined ? normalizeEmail(action.email) : undefined;
      if (
        targetEmail &&
        t.players.some((other) => other.id !== action.playerId && normalizeEmail(other.email) === targetEmail)
      ) {
        return { tournament: current, error: `Another player already uses ${targetEmail}.` };
      }
      t.players = t.players.map((p) => {
        if (p.id !== action.playerId) return p;
        const oldEmail = normalizeEmail(p.email);
        const nextEmail = targetEmail || p.email;
        const normNext = normalizeEmail(nextEmail);
        const oldKey = emailToDocKey(oldEmail || p.id);
        const newKey = emailToDocKey(normNext || p.id);
        const emailChanged = Boolean(oldKey && newKey && oldKey !== newKey);
        const nextIsHost = Boolean(normNext && isHostEmail(normNext, t));
        if (emailChanged) {
          if (t.bans[oldKey]) {
            if (nextIsHost && t.bans[oldKey].status === 'warned') {
              delete t.bans[oldKey];
            } else {
              t.bans[newKey] = { ...t.bans[oldKey], id: newKey, email: normNext };
              delete t.bans[oldKey];
            }
          }
          if (oldEmail && oldEmail !== normNext) {
            t.removedEmails = t.removedEmails || {};
            t.removedEmails[oldKey] = nowMs;
            delete t.removedEmails[newKey];
          }
        }
        const banRec = t.bans[newKey];
        return {
          ...p,
          name: action.name !== undefined ? action.name.trim() || p.name : p.name,
          email: nextEmail,
          uid: emailChanged ? null : p.uid,
          className: action.className !== undefined ? action.className.trim() || p.className : p.className,
          elo: action.elo !== undefined && Number.isFinite(action.elo) ? Math.max(100, Math.min(3500, Math.round(action.elo))) : p.elo,
          entryTier: t.isFreeTournament ? 'FREE' : action.entryTier !== undefined ? action.entryTier : p.entryTier,
          paymentRef: t.isFreeTournament ? '' : action.paymentRef !== undefined ? action.paymentRef.trim() : p.paymentRef,
          ...(nextIsHost
            ? {
                disciplineStatus: 'active',
                disciplineReason: '',
                suspicionScore: 0,
                trustClearedAt: nowMs,
              }
            : banRec
            ? { disciplineStatus: banRec.status, disciplineReason: banRec.reason, disciplineAt: banRec.issuedAt }
            : {}),
        };
      });
      break;
    }

    case 'TOGGLE_PLAYER_PAID': {
      if (t.isFreeTournament) {
        return { tournament: current, error: 'Tournament is in Free Mode. Disable Free Mode in Config first.' };
      }
      const p = playersMap.get(action.playerId);
      if (!p) return { tournament: current, error: 'Player not found.' };
      p.entryTier = action.entryTier;
      break;
    }

    case 'CONVERT_ALL_TO_FREE': {
      t.isFreeTournament = true;
      t.entryFeePaid = 0;
      t.brilliancyPrizeAmount = 0;
      t.brilliancyUnlockPaidCount = 0;
      t.players = t.players.map((p) => ({
        ...p,
        entryTier: 'FREE',
        paymentRef: '',
      }));
      break;
    }

    case 'LINK_PLAYER_UID': {
      const email = normalizeEmail(action.email);
      const p = t.players.find((x) => x.id === action.playerId || normalizeEmail(x.email) === email);
      if (p) {
        p.uid = action.uid;
        const banKey = emailToDocKey(email);
        if (t.bans[banKey] && !t.bans[banKey].uid) {
          t.bans[banKey].uid = action.uid;
        }
      }
      break;
    }

    case 'BUILD_LEAGUE_SCHEDULE': {
      const activePlayers = t.players.filter((p) => !isPlayerUnavailable(p, t));
      if (activePlayers.length < 2) {
        return { tournament: current, error: 'Need at least 2 active players to build a Round-Robin schedule.' };
      }
      const tc = action.timeControl ? { ...action.timeControl } : { ...DEFAULT_TOURNAMENT_TIME_CONTROL };
      t.defaultTimeControl = tc;
      const sched = generateBergerRoundRobin({
        tournamentId: t.id,
        players: activePlayers,
        legs: action.legs,
        defaultTimeControl: tc,
        proctorPolicy: t.proctorPolicy,
        autoOdds: Boolean(action.autoOdds),
        shuffle: Boolean(action.shuffle),
      });
      // Keep banned/withdrawn players in roster for records
      const inactivePlayers = t.players.filter((p) => isPlayerUnavailable(p, t));
      t.players = [...sched.players, ...inactivePlayers.map((p, idx) => ({ ...p, seed: sched.players.length + idx + 1 }))];
      t.matches = sched.matches;
      t.totalRounds = sched.totalRounds;
      t.roundRobinLegs = action.legs;
      t.playoffsSeeded = false;
      t.completed = false;
      t.championId = null;
      t.runnerUpId = null;
      t.thirdPlaceId = null;
      t.brilliancyWinnerId = null;
      t.brilliancyWinnerAwardId = null;
      t.brilliancyPaid = false;
      t.proctorStatuses = {};
      t.stage = 'league';
      t.started = false;
      break;
    }

    case 'AUTO_APPLY_TIME_ODDS': {
      for (const m of Object.values(t.matches)) {
        if (m.status === 'live' || m.status === 'finished') continue;
        if (!m.whiteId || !m.blackId) continue;
        const wp = playersMap.get(m.whiteId);
        const bp = playersMap.get(m.blackId);
        if (!wp || !bp) continue;
        const sug = suggestTimeOdds(wp.elo, bp.elo);
        m.whiteBaseMs = sug.whiteBaseMs;
        m.whiteIncrementMs = sug.whiteIncrementMs;
        m.blackBaseMs = sug.blackBaseMs;
        m.blackIncrementMs = sug.blackIncrementMs;
        m.whiteClockMs = sug.whiteBaseMs;
        m.blackClockMs = sug.blackBaseMs;
        m.oddsLabel = sug.label;
        m.timeControl = {
          id: `${Math.round(sug.whiteBaseMs / 60000)}+${Math.round(sug.whiteIncrementMs / 1000)}_vs_${Math.round(sug.blackBaseMs / 60000)}+${Math.round(sug.blackIncrementMs / 1000)}`,
          label: sug.label,
          category: 'Custom',
          baseMs: sug.whiteBaseMs,
          incrementMs: sug.whiteIncrementMs,
        };
      }
      break;
    }

    case 'APPLY_OFFICIAL_FORMAT_CLOCKS': {
      t.defaultTimeControl = { ...DEFAULT_TOURNAMENT_TIME_CONTROL };
      for (const m of Object.values(t.matches)) {
        if (m.status === 'live' || m.status === 'finished') continue;
        const isFinalMatch = Boolean(m.isFinal || m.seriesId === 'pf_final');
        const tc = isFinalMatch
          ? getFinalGameTimeControl(m.seriesGame ?? 1)
          : { ...DEFAULT_TOURNAMENT_TIME_CONTROL };
        const label = formatTimeOddsLabel(tc.baseMs, tc.incrementMs, tc.baseMs, tc.incrementMs);
        m.isArmageddon = false;
        m.whiteBaseMs = tc.baseMs;
        m.whiteIncrementMs = tc.incrementMs;
        m.blackBaseMs = tc.baseMs;
        m.blackIncrementMs = tc.incrementMs;
        m.whiteClockMs = tc.baseMs;
        m.blackClockMs = tc.baseMs;
        m.pausedRemainingMs = m.status === 'paused' ? { w: tc.baseMs, b: tc.baseMs } : null;
        m.oddsLabel = label;
        m.timeControl = { ...tc };
      }
      break;
    }

    case 'SET_ALL_MATCHES_TIME_CONTROL': {
      const baseMs = Number.isFinite(action.baseMs)
        ? Math.max(30_000, Math.min(7_200_000, Math.round(action.baseMs)))
        : DEFAULT_TOURNAMENT_TIME_CONTROL.baseMs;
      const incrementMs = Number.isFinite(action.incrementMs)
        ? Math.max(0, Math.min(120_000, Math.round(action.incrementMs)))
        : DEFAULT_TOURNAMENT_TIME_CONTROL.incrementMs;
      const includePlayoffs = action.includePlayoffs !== false;
      const label = formatTimeOddsLabel(baseMs, incrementMs, baseMs, incrementMs);
      const mins = Math.round(baseMs / 60_000);
      const secs = Math.round(incrementMs / 1_000);
      const category: TimeControl['category'] =
        baseMs < 180_000 ? 'Bullet' : baseMs < 480_000 ? 'Blitz' : 'Rapid';
      const tc: TimeControl = {
        id: `${mins}+${secs}`,
        label,
        category,
        baseMs,
        incrementMs,
      };
      for (const m of Object.values(t.matches)) {
        if (m.status === 'live' || m.status === 'finished') continue;
        if (!includePlayoffs && m.stage !== 'league') continue;
        m.isArmageddon = false;
        m.whiteBaseMs = baseMs;
        m.whiteIncrementMs = incrementMs;
        m.blackBaseMs = baseMs;
        m.blackIncrementMs = incrementMs;
        m.whiteClockMs = baseMs;
        m.blackClockMs = baseMs;
        m.pausedRemainingMs = m.status === 'paused' ? { w: baseMs, b: baseMs } : null;
        m.oddsLabel = label;
        m.timeControl = { ...tc };
      }
      break;
    }

    case 'SET_ALL_PROCTOR_POLICY': {
      t.proctorPolicy = action.policy;
      const includeLive = action.includeLive !== false;
      for (const m of Object.values(t.matches)) {
        if (m.status === 'finished') continue;
        if (!includeLive && m.status === 'live') continue;
        m.proctorPolicy = action.policy;
      }
      break;
    }

    case 'SEED_PLAYOFFS': {
      const { top4PlayoffSeeds } = computeStandingsAndPrizePool(t);
      if (top4PlayoffSeeds.length < 2) {
        return { tournament: current, error: 'Need at least 2 eligible (non-DQ) players to seed Playoffs.' };
      }
      // Reject re-seeding if any playoff match already started, is waiting, or has moves
      for (const m of Object.values(t.matches)) {
        if (m.stage === 'playoffs' && (m.status !== 'pending' || m.moves.length > 0)) {
          return { tournament: current, error: 'Cannot re-seed playoffs after a playoff match has opened or been played.' };
        }
      }
      for (const [mid, m] of Object.entries(t.matches)) {
        if (m.stage === 'playoffs') delete t.matches[mid];
      }
      const leagueRounds = Object.values(t.matches)
        .filter((m) => m.stage === 'league')
        .reduce((max, m) => Math.max(max, m.round), 0);
      const pfDefaultTc =
        action.useOfficialFormat === false
          ? t.defaultTimeControl || DEFAULT_TOURNAMENT_TIME_CONTROL
          : { ...DEFAULT_TOURNAMENT_TIME_CONTROL };
      const pfMatches = generateTop4Playoffs({
        tournamentId: t.id,
        topSeeds: top4PlayoffSeeds,
        baseRoundOffset: leagueRounds,
        defaultTimeControl: pfDefaultTc,
        proctorPolicy: t.proctorPolicy,
        includeThirdPlace: action.includeThirdPlace ?? t.includeThirdPlace,
        semiBestOf: action.semiBestOf ?? 3,
        finalBestOf: action.finalBestOf ?? 5,
        thirdBestOf: action.thirdBestOf ?? 1,
        autoOdds: Boolean(action.autoOdds),
      });
      t.matches = { ...t.matches, ...pfMatches };
      t.totalRounds = leagueRounds + (top4PlayoffSeeds.length >= 4 ? 2 : 1);
      t.playoffsSeeded = true;
      t.stage = 'playoffs';
      t.started = true;
      break;
    }

    case 'RESET_ALL_MATCHES': {
      t.matches = {};
      t.totalRounds = 0;
      t.started = false;
      t.playoffsSeeded = false;
      t.completed = false;
      t.championId = null;
      t.runnerUpId = null;
      t.thirdPlaceId = null;
      t.brilliancyWinnerId = null;
      t.brilliancyWinnerAwardId = null;
      t.brilliancyPaid = false;
      t.proctorStatuses = {};
      t.stage = 'registration';
      break;
    }

    case 'START_TOURNAMENT': {
      const activePlayers = t.players.filter((p) => !isPlayerBannedOrDQ(p, t));
      if (activePlayers.length < 2) {
        return { tournament: current, error: 'Need at least 2 active (non-DQ) players first.' };
      }
      if (Object.keys(t.matches).length === 0) {
        const sched = generateBergerRoundRobin({
          tournamentId: t.id,
          players: activePlayers,
          legs: t.roundRobinLegs,
          defaultTimeControl: t.defaultTimeControl,
          proctorPolicy: t.proctorPolicy,
          autoOdds: false,
        });
        const bannedPlayers = t.players.filter((p) => isPlayerBannedOrDQ(p, t));
        t.players = [...sched.players, ...bannedPlayers.map((p, idx) => ({ ...p, seed: sched.players.length + idx + 1 }))];
        t.matches = sched.matches;
        t.totalRounds = sched.totalRounds;
      }
      t.started = true;
      t.stage = t.playoffsSeeded ? 'playoffs' : 'league';
      break;
    }

    case 'START_ROUND_PARALLEL': {
      const eligible = Object.values(t.matches).filter(
        (m) =>
          m.round === action.round &&
          (action.leg === undefined || (m.leg || 1) === action.leg) &&
          (m.status === 'pending' || m.status === 'waiting') &&
          Boolean(m.whiteId && m.blackId) &&
          !isPlayerUnavailable(playersMap.get(m.whiteId!), t) &&
          !isPlayerUnavailable(playersMap.get(m.blackId!), t)
      );
      if (eligible.length === 0) {
        return { tournament: current, error: 'No ready pending/waiting matches in this round.' };
      }
      for (const m of eligible) {
        m.status = 'live';
        m.startedAt = m.startedAt || nowMs;
        m.lastMoveAt = nowMs;
        m.pausedRemainingMs = null;
      }
      t.started = true;
      break;
    }

    case 'CONFIGURE_MATCH': {
      const m = t.matches[action.matchId];
      if (!m) return { tournament: current, error: 'Match not found.' };
      if (m.status !== 'live') {
        const nextWhite = action.whiteId !== undefined ? action.whiteId : m.whiteId;
        const nextBlack = action.blackId !== undefined ? action.blackId : m.blackId;
        if (nextWhite && nextBlack && nextWhite === nextBlack) {
          return { tournament: current, error: 'A player cannot play against themselves.' };
        }
        if (action.whiteId !== undefined && action.whiteId !== m.whiteId) {
          m.whiteId = action.whiteId;
          m.whiteReady = false;
        }
        if (action.blackId !== undefined && action.blackId !== m.blackId) {
          m.blackId = action.blackId;
          m.blackReady = false;
        }

        if (action.isArmageddon === true) {
          m.isArmageddon = true;
          m.whiteBaseMs = 300_000;
          m.whiteIncrementMs = 0;
          m.blackBaseMs = 240_000;
          m.blackIncrementMs = 0;
          m.whiteClockMs = m.whiteBaseMs;
          m.blackClockMs = m.blackBaseMs;
        } else {
          const hasExplicitClock =
            action.whiteBaseMs !== undefined ||
            action.whiteIncrementMs !== undefined ||
            action.blackBaseMs !== undefined ||
            action.blackIncrementMs !== undefined;
          if (action.isArmageddon === false || hasExplicitClock) {
            m.isArmageddon = false;
          }
          if (action.whiteBaseMs !== undefined && Number.isFinite(action.whiteBaseMs)) {
            m.whiteBaseMs = Math.max(30_000, Math.min(7_200_000, Math.round(action.whiteBaseMs)));
            m.whiteClockMs = m.whiteBaseMs;
          }
          if (action.whiteIncrementMs !== undefined && Number.isFinite(action.whiteIncrementMs)) {
            m.whiteIncrementMs = Math.max(0, Math.min(120_000, Math.round(action.whiteIncrementMs)));
          }
          if (action.blackBaseMs !== undefined && Number.isFinite(action.blackBaseMs)) {
            m.blackBaseMs = Math.max(30_000, Math.min(7_200_000, Math.round(action.blackBaseMs)));
            m.blackClockMs = m.blackBaseMs;
          }
          if (action.blackIncrementMs !== undefined && Number.isFinite(action.blackIncrementMs)) {
            m.blackIncrementMs = Math.max(0, Math.min(120_000, Math.round(action.blackIncrementMs)));
          }
        }
        if (m.status === 'paused') {
          m.pausedRemainingMs = { w: m.whiteClockMs, b: m.blackClockMs };
        }
        m.oddsLabel = m.isArmageddon
          ? 'Armageddon 5+0 vs 4+0'
          : formatTimeOddsLabel(m.whiteBaseMs, m.whiteIncrementMs, m.blackBaseMs, m.blackIncrementMs);
        m.timeControl = {
          id: `${Math.round(m.whiteBaseMs / 60000)}+${Math.round(m.whiteIncrementMs / 1000)}_vs_${Math.round(m.blackBaseMs / 60000)}+${Math.round(m.blackIncrementMs / 1000)}`,
          label: m.oddsLabel,
          category: 'Custom',
          baseMs: m.whiteBaseMs,
          incrementMs: m.whiteIncrementMs,
        };
      }
      if (action.proctorPolicy) m.proctorPolicy = action.proctorPolicy;
      if (action.scheduledLabel !== undefined) {
        m.scheduledLabel = action.scheduledLabel.trim().slice(0, 80);
      }
      break;
    }

    case 'SWAP_MATCH_COLORS': {
      const m = t.matches[action.matchId];
      if (!m) return { tournament: current, error: 'Match not found.' };
      if ((m.status !== 'pending' && m.status !== 'waiting') || m.moves.length > 0) {
        return { tournament: current, error: 'Colors can only be swapped before a match starts.' };
      }
      const swapSingleMatch = (target: MatchGame, swapClocks: boolean) => {
        const tmp = target.whiteId;
        target.whiteId = target.blackId;
        target.blackId = tmp;
        const tmpReady = target.whiteReady;
        target.whiteReady = target.blackReady;
        target.blackReady = tmpReady;
        if (swapClocks) {
          const tmpB = target.whiteBaseMs;
          const tmpI = target.whiteIncrementMs;
          target.whiteBaseMs = target.blackBaseMs;
          target.whiteIncrementMs = target.blackIncrementMs;
          target.blackBaseMs = tmpB;
          target.blackIncrementMs = tmpI;
          target.whiteClockMs = target.whiteBaseMs;
          target.blackClockMs = target.blackBaseMs;
          target.oddsLabel = formatTimeOddsLabel(
            target.whiteBaseMs,
            target.whiteIncrementMs,
            target.blackBaseMs,
            target.blackIncrementMs
          );
          target.timeControl = {
            ...target.timeControl,
            label: target.oddsLabel,
            baseMs: target.whiteBaseMs,
            incrementMs: target.whiteIncrementMs,
          };
        }
      };

      if (m.isArmageddon) {
        swapSingleMatch(m, false);
      } else if (m.stage === 'playoffs' && m.seriesId && (m.seriesBestOf || 1) > 1 && m.seriesGame === 1) {
        const seriesGames = Object.values(t.matches).filter((gm) => gm.seriesId === m.seriesId);
        const anyStarted = seriesGames.some(
          (gm) =>
            gm.moves.length > 0 ||
            gm.status === 'live' ||
            gm.status === 'paused' ||
            gm.status === 'finished'
        );
        if (anyStarted) {
          return {
            tournament: current,
            error: 'Cannot swap series colors after another game in this series has started or finished.',
          };
        }
        for (const gm of seriesGames) {
          swapSingleMatch(gm, !gm.isArmageddon);
        }
      } else {
        swapSingleMatch(m, true);
      }
      break;
    }

    case 'OPEN_MATCH': {
      const m = t.matches[action.matchId];
      if (!m) return { tournament: current, error: 'Match not found.' };
      if (!m.whiteId || !m.blackId) return { tournament: current, error: 'Both players must be assigned first.' };
      if (isPlayerBannedOrDQ(playersMap.get(m.whiteId), t) || isPlayerBannedOrDQ(playersMap.get(m.blackId), t)) {
        return { tournament: current, error: 'Cannot open a match with a disqualified player.' };
      }
      if (isPlayerWithdrawn(playersMap.get(m.whiteId)) || isPlayerWithdrawn(playersMap.get(m.blackId))) {
        return { tournament: current, error: 'Cannot open a match with a withdrawn player.' };
      }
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
      if (m.whiteId !== action.playerId && m.blackId !== action.playerId) {
        return { tournament: current, error: 'You are not assigned to this match.' };
      }
      if (!m.whiteId || !m.blackId) {
        return { tournament: current, error: 'Both players must be assigned first.' };
      }
      const p = playersMap.get(action.playerId);
      if (isPlayerBannedOrDQ(p, t)) return { tournament: current, error: 'Banned player cannot check in.' };
      if (isPlayerWithdrawn(p)) return { tournament: current, error: 'Withdrawn player cannot check in.' };
      if (p?.disciplineStatus === 'suspended') return { tournament: current, error: 'Suspended player cannot check in.' };
      const oppId = m.whiteId === action.playerId ? m.blackId : m.whiteId;
      if (isPlayerBannedOrDQ(playersMap.get(oppId), t)) {
        return { tournament: current, error: 'Opponent is disqualified.' };
      }
      if (isPlayerWithdrawn(playersMap.get(oppId))) {
        return { tournament: current, error: 'Opponent has withdrawn.' };
      }

      if (m.whiteId === action.playerId) m.whiteReady = action.ready;
      if (m.blackId === action.playerId) m.blackReady = action.ready;
      if (m.status === 'pending') m.status = 'waiting';
      break;
    }

    case 'START_MATCH': {
      const m = t.matches[action.matchId];
      if (!m) return { tournament: current, error: 'Match not found.' };
      if (!m.whiteId || !m.blackId) return { tournament: current, error: 'Both players must be assigned.' };
      if (m.status === 'finished') {
        return { tournament: current, error: 'Match is already finished. Use Reset or Rematch instead.' };
      }
      if (isPlayerBannedOrDQ(playersMap.get(m.whiteId), t) || isPlayerBannedOrDQ(playersMap.get(m.blackId), t)) {
        return { tournament: current, error: 'Cannot start a match involving a disqualified player.' };
      }
      if (isPlayerWithdrawn(playersMap.get(m.whiteId)) || isPlayerWithdrawn(playersMap.get(m.blackId))) {
        return { tournament: current, error: 'Cannot start a match involving a withdrawn player.' };
      }
      m.status = 'live';
      m.startedAt = m.startedAt || nowMs;
      m.lastMoveAt = nowMs;
      m.pausedRemainingMs = null;
      t.started = true;
      break;
    }

    case 'PAUSE_MATCH': {
      const m = t.matches[action.matchId];
      if (!m || m.status !== 'live') break;
      // Allow Host OR active participant triggering anti-cheat monitor block pause
      if (actor) {
        const actorEmail = normalizeEmail(actor.email);
        const isHostActor = actor.role === 'host' || (actorEmail && isHostEmail(actorEmail, current));
        if (!isHostActor && m.whiteId !== actor.playerId && m.blackId !== actor.playerId) {
          return { tournament: current, error: 'Not authorized to pause this match.' };
        }
      }
      if (m.lastMoveAt) {
        const elapsed = Math.max(0, nowMs - m.lastMoveAt);
        if (m.turn === 'w') m.whiteClockMs = Math.max(0, m.whiteClockMs - elapsed);
        else m.blackClockMs = Math.max(0, m.blackClockMs - elapsed);
      }
      m.pausedRemainingMs = { w: m.whiteClockMs, b: m.blackClockMs };
      m.lastMoveAt = null;
      m.status = 'paused';
      if (action.reason && actor?.playerId) {
        m.integrityEvents.push({
          id: uid('ev'),
          matchId: m.id,
          playerId: actor.playerId,
          type: 'screen_not_monitor',
          severity: 'critical',
          message: action.reason,
          suspicionDelta: 0,
          timestamp: nowMs,
          ply: m.moves.length,
        });
      }
      break;
    }

    case 'RESUME_MATCH': {
      const m = t.matches[action.matchId];
      if (!m || m.status !== 'paused') break;
      m.status = 'live';
      m.lastMoveAt = nowMs;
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
      const elapsed = m.lastMoveAt ? Math.max(0, nowMs - m.lastMoveAt) : 0;

      if (m.turn === 'w' && m.whiteClockMs - elapsed <= 0) {
        m.whiteClockMs = 0;
        advanceMatchWinner(t.matches, m.id, m.blackId, 'b', 'timeout', '0-1', playersMap, nowMs);
        if (m.moves.length > 0) updateMatchPgnResult(m, t.name, playersMap);
        break;
      }
      if (m.turn === 'b' && m.blackClockMs - elapsed <= 0) {
        m.blackClockMs = 0;
        advanceMatchWinner(t.matches, m.id, m.whiteId, 'w', 'timeout', '1-0', playersMap, nowMs);
        if (m.moves.length > 0) updateMatchPgnResult(m, t.name, playersMap);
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
      const whiteInc = m.whiteIncrementMs ?? m.timeControl.incrementMs ?? 0;
      const blackInc = m.blackIncrementMs ?? m.timeControl.incrementMs ?? 0;
      if (moverColor === 'w') {
        m.whiteClockMs = Math.max(0, m.whiteClockMs - elapsed) + whiteInc;
      } else {
        m.blackClockMs = Math.max(0, m.blackClockMs - elapsed) + blackInc;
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
        ...(moved.promotion ? { promotion: moved.promotion } : {}),
        color: moverColor,
        fen: m.fen,
        timestamp: nowMs,
        thinkMs: elapsed,
        whiteClockMs: m.whiteClockMs,
        blackClockMs: m.blackClockMs,
      });

      const pgnChess = new Chess();
      for (const mv of m.moves) {
        pgnChess.move({ from: mv.from, to: mv.to, promotion: mv.promotion as 'q' | 'r' | 'b' | 'n' | undefined });
      }
      const wName = playersMap.get(m.whiteId || '')?.name || 'White';
      const bName = playersMap.get(m.blackId || '')?.name || 'Black';
      pgnChess.setHeader('Event', t.name);
      pgnChess.setHeader('Round', m.roundName);
      pgnChess.setHeader('White', wName);
      pgnChess.setHeader('Black', bName);
      pgnChess.setHeader('TimeControl', m.oddsLabel || m.timeControl.label);

      checkSuspiciousTiming(m, action.playerId, moverColor, playersMap.get(action.playerId), nowMs);
      // Pass pgnChess (full move history) so Threefold Repetition actually triggers!
      finalizeMatchFromChess(t.matches, m, pgnChess, playersMap, nowMs);
      const mAfter = t.matches[m.id];
      const afterStatus: string = mAfter.status;
      pgnChess.setHeader(
        'Result',
        afterStatus === 'finished'
          ? mAfter.winnerColor === 'w'
            ? '1-0'
            : mAfter.winnerColor === 'b'
            ? '0-1'
            : '1/2-1/2'
          : '*'
      );
      mAfter.pgn = pgnChess.pgn();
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
          advanceMatchWinner(t.matches, m.id, m.blackId, 'b', 'armageddon_draw', '0-1 (Draw Odds)', playersMap, nowMs);
        } else {
          m.status = 'finished';
          m.winnerId = null;
          m.winnerColor = null;
          m.endReason = 'draw_agreement';
          m.resultText = '½-½';
          m.endedAt = nowMs;
          m.lastMoveAt = null;
          m.drawOfferFrom = null;
          m.takebackOfferFrom = null;
        }
      } else {
        m.drawOfferFrom = null;
      }
      break;
    }

    case 'REQUEST_TAKEBACK': {
      if (!t.allowTakebacks) return { tournament: current, error: 'Takebacks are disabled by the host.' };
      const m = t.matches[action.matchId];
      if (!m || m.status !== 'live' || m.moves.length === 0) break;
      const color: Color | null =
        m.whiteId === action.playerId ? 'w' : m.blackId === action.playerId ? 'b' : null;
      if (!color || !m.moves.some((mv) => mv.color === color)) break;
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
      const lastMove = m.moves[m.moves.length - 1];
      if (!lastMove) break;
      const popCount = lastMove.color === requester ? 1 : m.moves.length >= 2 ? 2 : 1;
      m.moves = m.moves.slice(0, Math.max(0, m.moves.length - popCount));
      const replay = new Chess();
      for (const mv of m.moves) {
        replay.move({ from: mv.from, to: mv.to, promotion: mv.promotion as 'q' | 'r' | 'b' | 'n' | undefined });
      }
      m.fen = replay.fen();
      m.turn = replay.turn();
      replay.setHeader('Event', t.name);
      replay.setHeader('Round', m.roundName);
      replay.setHeader('White', playersMap.get(m.whiteId || '')?.name || 'White');
      replay.setHeader('Black', playersMap.get(m.blackId || '')?.name || 'Black');
      replay.setHeader('TimeControl', m.oddsLabel || m.timeControl.label);
      replay.setHeader('Result', '*');
      m.pgn = m.moves.length ? replay.pgn() : '';
      m.drawOfferFrom = null;
      if (m.moves.length === 0) {
        m.whiteClockMs = m.whiteBaseMs;
        m.blackClockMs = m.blackBaseMs;
        m.lastMoveAt = m.status === 'live' ? nowMs : null;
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
        advanceMatchWinner(t.matches, m.id, m.blackId, 'b', 'resignation', '0-1', playersMap, nowMs);
        if (m.moves.length > 0) updateMatchPgnResult(m, t.name, playersMap);
      } else if (m.blackId === action.playerId) {
        advanceMatchWinner(t.matches, m.id, m.whiteId, 'w', 'resignation', '1-0', playersMap, nowMs);
        if (m.moves.length > 0) updateMatchPgnResult(m, t.name, playersMap);
      }
      break;
    }

    case 'CLAIM_TIMEOUT': {
      const m = t.matches[action.matchId];
      if (!m || m.status !== 'live' || !m.lastMoveAt) break;
      const elapsed = Math.max(0, nowMs - m.lastMoveAt);
      if (m.turn === 'w' && m.whiteClockMs - elapsed <= 0) {
        m.whiteClockMs = 0;
        advanceMatchWinner(t.matches, m.id, m.blackId, 'b', 'timeout', '0-1', playersMap, nowMs);
        if (m.moves.length > 0) updateMatchPgnResult(m, t.name, playersMap);
      } else if (m.turn === 'b' && m.blackClockMs - elapsed <= 0) {
        m.blackClockMs = 0;
        advanceMatchWinner(t.matches, m.id, m.whiteId, 'w', 'timeout', '1-0', playersMap, nowMs);
        if (m.moves.length > 0) updateMatchPgnResult(m, t.name, playersMap);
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
        m.takebackOfferFrom = null;
      } else {
        if (action.winnerId !== m.whiteId && action.winnerId !== m.blackId) {
          return { tournament: current, error: 'Winner must be one of the two assigned players.' };
        }
        const wc: Color = action.winnerId === m.whiteId ? 'w' : 'b';
        advanceMatchWinner(
          t.matches,
          m.id,
          action.winnerId,
          wc,
          action.reason || 'host_decision',
          action.resultText || (wc === 'w' ? '1-0 (Host)' : '0-1 (Host)'),
          playersMap,
          nowMs
        );
      }
      if (m.moves.length > 0) updateMatchPgnResult(m, t.name, playersMap);
      break;
    }

    case 'REMATCH_MATCH': {
      const m = t.matches[action.matchId];
      if (!m || !m.whiteId || !m.blackId) break;
      if (m.status === 'live') {
        return { tournament: current, error: 'Cannot rematch while the match is live.' };
      }
      if (m.brilliantAward && t.brilliancyWinnerAwardId === m.brilliantAward.id) {
        t.brilliancyWinnerAwardId = null;
        t.brilliancyWinnerId = null;
        t.brilliancyPaid = false;
      }
      m.brilliantAward = null;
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
          timeControlLabel: m.oddsLabel || m.timeControl.label,
        });
      }
      m.gameNumber += 1;
      const isMultiGameSeries = Boolean(m.seriesBestOf && m.seriesBestOf > 1);
      resetGameBoard(m, !isMultiGameSeries, action.armageddon, t.defaultTimeControl);
      break;
    }

    case 'ADD_SERIES_TIEBREAK': {
      const seriesGames = Object.values(t.matches)
        .filter((m) => (m.seriesId || m.id) === action.seriesId)
        .sort((a, b) => (a.seriesGame ?? 1) - (b.seriesGame ?? 1));
      if (seriesGames.length === 0) return { tournament: current, error: 'Playoff series not found.' };
      const first = seriesGames[0];
      if (first.stage !== 'playoffs') {
        return { tournament: current, error: 'Tiebreak games can only be added to playoff series.' };
      }
      const summary = computePlayoffSeriesSummary(t.matches, action.seriesId);
      if (!summary || !summary.isTiedAfterAllGames) {
        return { tournament: current, error: 'Tiebreak game can only be added when the series is finished and tied.' };
      }
      if (!first.whiteId || !first.blackId) return { tournament: current, error: 'Both players must be assigned first.' };
      const nextGameNum = Math.max(...seriesGames.map((g) => g.seriesGame ?? 1)) + 1;
      const regulationBestOf =
        first.seriesBestOf || seriesGames.filter((g) => !g.isTiebreak).length || 1;
      const id = `${action.seriesId}_g${nextGameNum}`;
      const isArmageddon = action.armageddon !== false;
      const swap = nextGameNum % 2 === 0;
      const baseName = first.roundName.split(' • ')[0] || 'Playoff Series';
      const regWhiteBase = first.isArmageddon
        ? DEFAULT_TOURNAMENT_TIME_CONTROL.baseMs
        : first.whiteBaseMs;
      const regWhiteInc = first.isArmageddon
        ? DEFAULT_TOURNAMENT_TIME_CONTROL.incrementMs
        : first.whiteIncrementMs;
      const regBlackBase = first.isArmageddon
        ? DEFAULT_TOURNAMENT_TIME_CONTROL.baseMs
        : first.blackBaseMs;
      const regBlackInc = first.isArmageddon
        ? DEFAULT_TOURNAMENT_TIME_CONTROL.incrementMs
        : first.blackIncrementMs;
      const wBase = isArmageddon ? 300_000 : swap ? regBlackBase : regWhiteBase;
      const wInc = isArmageddon ? 0 : swap ? regBlackInc : regWhiteInc;
      const bBase = isArmageddon ? 240_000 : swap ? regWhiteBase : regBlackBase;
      const bInc = isArmageddon ? 0 : swap ? regWhiteInc : regBlackInc;
      const label = isArmageddon ? 'Armageddon 5+0 vs 4+0' : formatTimeOddsLabel(wBase, wInc, bBase, bInc);
      for (const gm of seriesGames) {
        gm.seriesId = action.seriesId;
        if (!gm.seriesBestOf) gm.seriesBestOf = regulationBestOf;
      }
      t.matches[id] = {
        ...first,
        id,
        seriesId: action.seriesId,
        seriesGame: nextGameNum,
        seriesBestOf: regulationBestOf,
        isTiebreak: true,
        roundName: `${baseName} • Tiebreak G${nextGameNum}${isArmageddon ? ' (Armageddon)' : ''}`,
        position: Math.max(...seriesGames.map((g) => g.position)) + 1,
        whiteId: swap ? first.blackId : first.whiteId,
        blackId: swap ? first.whiteId : first.blackId,
        status: 'waiting',
        isArmageddon,
        whiteBaseMs: wBase,
        whiteIncrementMs: wInc,
        blackBaseMs: bBase,
        blackIncrementMs: bInc,
        whiteClockMs: wBase,
        blackClockMs: bBase,
        oddsLabel: label,
        timeControl: {
          id: isArmageddon
            ? 'armageddon'
            : wBase === bBase && wInc === bInc && wBase === DEFAULT_TOURNAMENT_TIME_CONTROL.baseMs && wInc === DEFAULT_TOURNAMENT_TIME_CONTROL.incrementMs
            ? DEFAULT_TOURNAMENT_TIME_CONTROL.id
            : 'custom_tb',
          label,
          category: isArmageddon
            ? 'Custom'
            : wBase === bBase && wInc === bInc && wBase === DEFAULT_TOURNAMENT_TIME_CONTROL.baseMs && wInc === DEFAULT_TOURNAMENT_TIME_CONTROL.incrementMs
            ? DEFAULT_TOURNAMENT_TIME_CONTROL.category
            : 'Custom',
          baseMs: wBase,
          incrementMs: wInc,
        },
        fen: START_FEN,
        moves: [],
        pgn: '',
        turn: 'w',
        lastMoveAt: null,
        pausedRemainingMs: null,
        whiteReady: false,
        blackReady: false,
        drawOfferFrom: null,
        takebackOfferFrom: null,
        winnerId: null,
        winnerColor: null,
        endReason: null,
        resultText: null,
        brilliantAward: null,
        startedAt: null,
        endedAt: null,
        gameNumber: 1,
        previousGames: [],
        integrityEvents: [],
      };
      break;
    }

    case 'RESET_MATCH': {
      const m = t.matches[action.matchId];
      if (!m) break;
      if (m.brilliantAward && t.brilliancyWinnerAwardId === m.brilliantAward.id) {
        t.brilliancyWinnerAwardId = null;
        t.brilliancyWinnerId = null;
        t.brilliancyPaid = false;
      }
      m.brilliantAward = null;
      m.integrityEvents = [];
      resetGameBoard(m, false, false, t.defaultTimeControl);
      break;
    }

    case 'UPDATE_PROCTOR_STATUS': {
      if (actor) {
        const actorEmail = normalizeEmail(actor.email);
        const isHostActor = actor.role === 'host' || (actorEmail && isHostEmail(actorEmail, current));
        const m = t.matches[action.status.matchId];
        if (!isHostActor && (!m || actor.playerId !== action.status.playerId || (m.whiteId !== actor.playerId && m.blackId !== actor.playerId))) {
          return { tournament: current, error: 'Not authorized to update this proctor status.' };
        }
      }
      const key = `${action.status.matchId}:${action.status.playerId}`;
      const prev = t.proctorStatuses[key];
      const targetPlayer = playersMap.get(action.status.playerId);
      const targetIsHost = Boolean(targetPlayer && isHostEmail(targetPlayer.email, current));
      t.proctorStatuses[key] = targetIsHost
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
            warningMessage: action.status.warningMessage ?? prev?.warningMessage ?? null,
            updatedAt: nowMs,
          };
      break;
    }

    case 'ADD_INTEGRITY_EVENT': {
      if (actor) {
        const actorEmail = normalizeEmail(actor.email);
        const isHostActor = actor.role === 'host' || (actorEmail && isHostEmail(actorEmail, current));
        const m = t.matches[action.event.matchId];
        if (!isHostActor && (!m || actor.playerId !== action.event.playerId || (m.whiteId !== actor.playerId && m.blackId !== actor.playerId))) {
          return { tournament: current, error: 'Not authorized to log events for this player.' };
        }
      }
      const m = t.matches[action.event.matchId];
      if (!m) break;
      const p = playersMap.get(action.event.playerId);
      const targetIsHost = Boolean(p && isHostEmail(p.email, current));
      // Never record tab-switch, alt-tab, blur, fullscreen-exit, or non-monitor share events for the Host!
      if (targetIsHost && HOST_IGNORED_INTEGRITY_TYPES.has(action.event.type)) {
        break;
      }
      const delta = targetIsHost
        ? 0
        : action.event.suspicionDelta ?? getSuspicionDeltaForEvent(action.event.type);
      const ev: IntegrityEvent = { ...action.event, suspicionDelta: delta, timestamp: nowMs };
      m.integrityEvents = [...m.integrityEvents.slice(-100), ev];
      if (p && delta > 0) {
        p.suspicionScore = (p.suspicionScore || 0) + delta;
      }
      break;
    }

    case 'ISSUE_WARNING': {
      const p = playersMap.get(action.playerId);
      if (!p) return { tournament: current, error: 'Player not found.' };
      const msg = action.message.trim() || 'Fair Play Warning issued by Host.';
      p.warningsCount = (p.warningsCount || 0) + 1;
      p.suspicionScore = (p.suspicionScore || 0) + 15;
      if (p.disciplineStatus === 'active') p.disciplineStatus = 'warned';
      p.disciplineReason = msg;
      p.disciplineAt = nowMs;

      const banKey = emailToDocKey(p.email || p.id);
      const existingBan = t.bans[banKey];
      const alreadyBanned = existingBan?.status === 'banned' || p.disciplineStatus === 'banned';
      t.bans[banKey] = {
        id: banKey,
        email: p.email,
        uid: p.uid || null,
        playerId: p.id,
        playerName: p.name,
        status: alreadyBanned ? 'banned' : p.disciplineStatus || 'warned',
        reason: alreadyBanned ? existingBan?.reason || p.disciplineReason || msg : msg,
        warningsCount: p.warningsCount,
        issuedBy: normalizeEmail(actor?.email) || existingBan?.issuedBy || 'host',
        issuedAt: existingBan?.issuedAt || nowMs,
        updatedAt: nowMs,
      };

      const targetMatch = action.matchId
        ? t.matches[action.matchId]
        : Object.values(t.matches).find(
            (m) => (m.whiteId === p.id || m.blackId === p.id) && m.status !== 'finished'
          );
      if (targetMatch) {
        targetMatch.integrityEvents = [
          ...targetMatch.integrityEvents.slice(-100),
          {
            id: uid('ev'),
            matchId: targetMatch.id,
            playerId: p.id,
            type: 'host_warning',
            severity: 'critical',
            message: `HOST WARNING: ${msg}`,
            suspicionDelta: 15,
            timestamp: nowMs,
            ply: targetMatch.moves.length,
          },
        ];
        const key = `${targetMatch.id}:${p.id}`;
        if (t.proctorStatuses[key]) {
          t.proctorStatuses[key].warningMessage = msg;
          t.proctorStatuses[key].updatedAt = nowMs;
        }
      }
      break;
    }

    case 'CLEAR_PLAYER_FLAGS': {
      const p = playersMap.get(action.playerId);
      if (!p) return { tournament: current, error: 'Player not found.' };
      p.suspicionScore = 0;
      p.trustClearedAt = nowMs;
      p.warningsCount = 0;
      if (p.disciplineStatus === 'warned') {
        p.disciplineStatus = 'active';
        p.disciplineReason = '';
      }
      const banKey = emailToDocKey(p.email || p.id);
      if (t.bans[banKey]?.status === 'warned') {
        delete t.bans[banKey];
      }
      // Clear any stale host warningMessage on proctor statuses for this player
      for (const [k, st] of Object.entries(t.proctorStatuses || {})) {
        if (st?.playerId === p.id && st.warningMessage) {
          t.proctorStatuses[k] = { ...st, warningMessage: null, updatedAt: nowMs };
        }
      }
      break;
    }

    case 'CLEAR_ALL_FLAGS': {
      const clearedIds = new Set<string>();
      for (const p of t.players) {
        const banKey = emailToDocKey(p.email || p.id);
        const isBannedOrSusp =
          p.disciplineStatus === 'banned' ||
          p.disciplineStatus === 'suspended' ||
          t.bans[banKey]?.status === 'banned' ||
          t.bans[banKey]?.status === 'suspended';
        if (isBannedOrSusp) continue;
        p.suspicionScore = 0;
        p.trustClearedAt = nowMs;
        p.warningsCount = 0;
        if (p.disciplineStatus === 'warned') {
          p.disciplineStatus = 'active';
          p.disciplineReason = '';
        }
        if (t.bans[banKey]?.status === 'warned') {
          delete t.bans[banKey];
        }
        clearedIds.add(p.id);
      }
      for (const [k, st] of Object.entries(t.proctorStatuses || {})) {
        if (st && clearedIds.has(st.playerId) && st.warningMessage) {
          t.proctorStatuses[k] = { ...st, warningMessage: null, updatedAt: nowMs };
        }
      }
      break;
    }

    case 'SUSPEND_PLAYER': {
      const p = playersMap.get(action.playerId);
      if (!p) return { tournament: current, error: 'Player not found.' };
      const banKey = emailToDocKey(p.email || p.id);
      if (p.disciplineStatus === 'banned' || t.bans[banKey]?.status === 'banned') {
        return { tournament: current, error: 'Player is already permanently banned.' };
      }
      const reason = action.reason.trim() || 'Suspended pending Fair Play review.';
      p.disciplineStatus = 'suspended';
      p.disciplineReason = reason;
      p.disciplineAt = nowMs;
      p.suspicionScore = Math.max(p.suspicionScore || 0, 80);

      t.bans[banKey] = {
        id: banKey,
        email: p.email,
        uid: p.uid || null,
        playerId: p.id,
        playerName: p.name,
        status: 'suspended',
        reason,
        warningsCount: p.warningsCount || 0,
        issuedBy: normalizeEmail(actor?.email) || 'host',
        issuedAt: nowMs,
        updatedAt: nowMs,
      };

      // Pause any live match involving the suspended player immediately
      for (const m of Object.values(t.matches)) {
        if ((m.whiteId === p.id || m.blackId === p.id) && m.status === 'live') {
          if (m.lastMoveAt) {
            const elapsed = Math.max(0, nowMs - m.lastMoveAt);
            if (m.turn === 'w') m.whiteClockMs = Math.max(0, m.whiteClockMs - elapsed);
            else m.blackClockMs = Math.max(0, m.blackClockMs - elapsed);
          }
          m.lastMoveAt = null;
          m.pausedRemainingMs = { w: m.whiteClockMs, b: m.blackClockMs };
          m.status = 'paused';
          m.integrityEvents.push({
            id: uid('ev'),
            matchId: m.id,
            playerId: p.id,
            type: 'player_suspended',
            severity: 'critical',
            message: `Player suspended by Host: ${reason}`,
            suspicionDelta: 50,
            timestamp: nowMs,
            ply: m.moves.length,
          });
        }
      }
      break;
    }

    case 'WITHDRAW_PLAYER': {
      const p = playersMap.get(action.playerId);
      if (!p) return { tournament: current, error: 'Player not found.' };
      if (p.disciplineStatus === 'banned') {
        return { tournament: current, error: 'Player is already permanently banned.' };
      }
      const reason = (action.reason || '').trim() || 'Withdrew from tournament (personal reason).';
      p.disciplineStatus = 'withdrawn';
      p.disciplineReason = reason;
      p.disciplineAt = nowMs;
      p.eliminated = true;

      // Intentionally do NOT add to t.bans and do NOT strip Brilliant Move awards —
      // this is a respectful withdrawal, not a cheating ban!
      for (const m of Object.values(t.matches)) {
        const inMatch = m.whiteId === p.id || m.blackId === p.id;
        if (!inMatch) continue;
        const shouldForfeit = m.status !== 'finished' || Boolean(action.forfeitFinished);
        if (!shouldForfeit) continue;

        const oppId = m.whiteId === p.id ? m.blackId : m.whiteId;
        if (!oppId) {
          // Unpopulated playoff slot: clear cleanly instead of soft-locking
          if (m.whiteId === p.id) m.whiteId = null;
          if (m.blackId === p.id) m.blackId = null;
          m.status = 'pending';
          continue;
        }
        const opp = playersMap.get(oppId);
        // If opponent is also banned/withdrawn, do not award them a win
        if (isPlayerUnavailable(opp, t)) {
          m.status = 'finished';
          m.winnerId = null;
          m.winnerColor = null;
          m.endReason = 'forfeit';
          m.resultText = 'Forfeit';
          m.endedAt = nowMs;
          m.lastMoveAt = null;
          m.drawOfferFrom = null;
          m.takebackOfferFrom = null;
          continue;
        }
        const oppColor: Color = oppId === m.whiteId ? 'w' : 'b';
        m.integrityEvents = [
          ...(m.integrityEvents || []).slice(-100),
          {
            id: uid('ev'),
            matchId: m.id,
            playerId: p.id,
            type: 'player_withdrawn',
            severity: 'info',
            message: `Withdrew / Forfeited: ${reason}`,
            suspicionDelta: 0,
            timestamp: nowMs,
            ply: m.moves.length,
          },
        ];
        advanceMatchWinner(
          t.matches,
          m.id,
          oppId,
          oppColor,
          'forfeit',
          oppColor === 'w' ? '1-0 (Forfeit)' : '0-1 (Forfeit)',
          playersMap,
          nowMs
        );
        if (m.moves.length > 0) updateMatchPgnResult(m, t.name, playersMap);
      }
      break;
    }

    case 'BAN_PLAYER': {
      const p = playersMap.get(action.playerId);
      if (!p) return { tournament: current, error: 'Player not found.' };
      const reason = action.reason.trim() || 'Fair Play Violation — Cheating detected.';
      p.disciplineStatus = 'banned';
      p.disciplineReason = reason;
      p.disciplineAt = nowMs;
      p.eliminated = true;
      p.suspicionScore = 100;

      const existingBan = t.bans[emailToDocKey(p.email || p.id)];
      const banRec: BanRecord = {
        id: emailToDocKey(p.email || p.id),
        email: normalizeEmail(p.email),
        uid: p.uid || null,
        playerId: p.id,
        playerName: p.name,
        status: 'banned',
        reason,
        warningsCount: p.warningsCount || 0,
        issuedBy: normalizeEmail(actor?.email) || existingBan?.issuedBy || 'host',
        issuedAt: existingBan?.issuedAt || nowMs,
        updatedAt: nowMs,
      };
      t.bans[banRec.id] = banRec;

      // Immediately forfeit active match & ALL remaining scheduled matches, and strip Brilliant Move awards!
      for (const m of Object.values(t.matches)) {
        if (m.brilliantAward?.playerId === p.id) {
          m.brilliantAward = null;
        }
        const inMatch = m.whiteId === p.id || m.blackId === p.id;
        if (!inMatch) continue;
        if (m.status !== 'finished') {
          const oppId = m.whiteId === p.id ? m.blackId : m.whiteId;
          if (!oppId) {
            // Unpopulated Final/3rd-place slot: clear banned player's slot instead of soft-locking as finished DQ!
            if (m.whiteId === p.id) m.whiteId = null;
            if (m.blackId === p.id) m.blackId = null;
            m.status = 'pending';
            continue;
          }
          const oppColor: Color = oppId === m.whiteId ? 'w' : 'b';
          m.integrityEvents.push({
            id: uid('ev'),
            matchId: m.id,
            playerId: p.id,
            type: 'player_banned',
            severity: 'critical',
            message: `DISQUALIFIED & BANNED: ${reason}`,
            suspicionDelta: 100,
            timestamp: nowMs,
            ply: m.moves.length,
          });
          advanceMatchWinner(
            t.matches,
            m.id,
            oppId,
            oppColor,
            'disqualification',
            oppColor === 'w' ? '1-0 (DQ)' : '0-1 (DQ)',
            playersMap,
            nowMs
          );
          if (m.moves.length > 0) updateMatchPgnResult(m, t.name, playersMap);
        }
      }

      if (t.brilliancyWinnerId === p.id) {
        t.brilliancyWinnerId = null;
        t.brilliancyWinnerAwardId = null;
        t.brilliancyPaid = false;
      }
      break;
    }

    case 'REINSTATE_PLAYER': {
      const p = playersMap.get(action.playerId);
      if (!p) return { tournament: current, error: 'Player not found.' };
      const wasWithdrawn = p.disciplineStatus === 'withdrawn';
      p.disciplineStatus = 'active';
      p.disciplineReason = '';
      p.eliminated = false;
      p.suspicionScore = 0;
      p.trustClearedAt = nowMs;
      const banKey = emailToDocKey(p.email || p.id);
      delete t.bans[banKey];

      if (action.revertForfeits) {
        for (const m of Object.values(t.matches)) {
          const inMatch = m.whiteId === p.id || m.blackId === p.id;
          if (!inMatch) continue;
          if (m.status === 'finished' && m.endReason === 'forfeit' && (m.moves || []).length === 0) {
            const oppId = m.whiteId === p.id ? m.blackId : m.whiteId;
            if (!oppId || isPlayerUnavailable(playersMap.get(oppId), t)) continue;
            resetGameBoard(m, false, m.isArmageddon, t.defaultTimeControl);
            m.status = 'pending';
          }
        }
      }

      const activeMatch = Object.values(t.matches).find(
        (m) => (m.whiteId === p.id || m.blackId === p.id) && m.status !== 'finished'
      );
      if (activeMatch) {
        activeMatch.integrityEvents.push({
          id: uid('ev'),
          matchId: activeMatch.id,
          playerId: p.id,
          type: 'player_reinstated',
          severity: 'info',
          message:
            action.reason?.trim() ||
            (wasWithdrawn ? 'Player rejoined tournament (reinstated by Host).' : 'Player reinstated by Host.'),
          timestamp: nowMs,
          ply: activeMatch.moves.length,
        });
      }
      break;
    }

    case 'AWARD_BRILLIANT_MOVE': {
      const m = t.matches[action.matchId];
      if (!m) return { tournament: current, error: 'Match not found.' };
      const p = playersMap.get(action.playerId);
      if (!p) return { tournament: current, error: 'Player not found.' };
      if (m.whiteId !== p.id && m.blackId !== p.id) {
        return { tournament: current, error: 'Selected player is not a participant in this match.' };
      }
      if (isPlayerBannedOrDQ(p, t)) {
        return { tournament: current, error: 'Disqualified players are not eligible for Brilliant Move awards.' };
      }
      const color: Color = m.whiteId === p.id ? 'w' : 'b';
      m.brilliantAward = {
        id: uid('bril'),
        matchId: m.id,
        playerId: p.id,
        playerName: p.name,
        color,
        ply: action.ply,
        san: action.san,
        note: action.note.trim() || 'Verified Brilliant Move',
        nominatedForCash: action.nominateForCash,
        awardedBy: normalizeEmail(actor?.email) || 'host',
        awardedAt: nowMs,
      };
      break;
    }

    case 'REMOVE_BRILLIANT_AWARD': {
      const m = t.matches[action.matchId];
      if (!m) return { tournament: current, error: 'Match not found.' };
      if (m.brilliantAward && t.brilliancyWinnerAwardId === m.brilliantAward.id) {
        t.brilliancyWinnerAwardId = null;
        t.brilliancyWinnerId = null;
        t.brilliancyPaid = false;
      }
      m.brilliantAward = null;
      break;
    }

    case 'SET_BRILLIANCY_WINNER': {
      if (!action.playerId || !action.awardId) {
        t.brilliancyWinnerId = null;
        t.brilliancyWinnerAwardId = null;
        t.brilliancyPaid = false;
        break;
      }
      const p = playersMap.get(action.playerId);
      if (!p || isPlayerBannedOrDQ(p, t)) {
        return { tournament: current, error: 'Selected player is disqualified or not eligible.' };
      }
      t.brilliancyWinnerId = action.playerId;
      t.brilliancyWinnerAwardId = action.awardId;
      t.brilliancyPaid = Boolean(action.paid);
      break;
    }
  }

  return { tournament: recomputeTournamentStandings(t) };
}
