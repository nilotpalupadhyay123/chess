import {
  AVATAR_COLORS,
  EndReason,
  EntryTier,
  MatchGame,
  Player,
  ProctorPolicy,
  TimeControl,
  Tournament,
  TournamentRuntimeConfig,
} from '../types/tournament';
import {
  computeStandingsAndPrizePool,
  formatTimeOddsLabel,
  isPlayerBannedOrDQ,
  suggestTimeOdds,
} from './scoring';
import { emailToDocKey, normalizeEmail } from '../config/tournamentConfig';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function uid(prefix = ''): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36).slice(-4);
  return prefix ? `${prefix}_${ts}${rand}` : `${ts}${rand}`;
}

export async function sha256Hex(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const enc = new TextEncoder().encode(text);
    const buf = await crypto.subtle.digest('SHA-256', enc);
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '??';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function createPlayer(opts: {
  name: string;
  email: string;
  className?: string;
  elo?: number;
  entryTier?: EntryTier;
  paymentRef?: string;
  seed: number;
  uid?: string | null;
  syncedFromSheet?: boolean;
}): Player {
  const cleanName = opts.name.trim();
  const idx = Math.max(0, (opts.seed - 1) % AVATAR_COLORS.length);
  const safeElo = Number.isFinite(opts.elo) ? Math.max(100, Math.min(3500, Math.round(opts.elo!))) : 1000;
  return {
    id: `p_${emailToDocKey(opts.email || cleanName)}`.slice(0, 48),
    name: cleanName,
    email: normalizeEmail(opts.email),
    uid: opts.uid || null,
    className: (opts.className || 'Open').trim(),
    elo: safeElo,
    entryTier: opts.entryTier === 'PAID' ? 'PAID' : 'FREE',
    paymentRef: opts.paymentRef?.trim() || '',
    seed: opts.seed,
    avatarColor: AVATAR_COLORS[idx],
    initials: getInitials(cleanName),
    warningsCount: 0,
    disciplineStatus: 'active',
    suspicionScore: 0,
    eliminated: false,
    registeredAt: Date.now(),
    syncedFromSheet: Boolean(opts.syncedFromSheet),
  };
}

function makeMatchBase(opts: {
  id: string;
  tournamentId: string;
  stage: 'league' | 'playoffs';
  leg?: 1 | 2;
  round: number;
  roundName: string;
  position: number;
  whitePlayer: Player | null;
  blackPlayer: Player | null;
  defaultTimeControl: TimeControl;
  proctorPolicy: ProctorPolicy;
  autoOdds: boolean;
  isSemifinal?: boolean;
  isFinal?: boolean;
  isThirdPlace?: boolean;
  nextMatchId?: string | null;
  nextSlot?: 'white' | 'black' | null;
  loserNextMatchId?: string | null;
  loserNextSlot?: 'white' | 'black' | null;
}): MatchGame {
  let wBase = opts.defaultTimeControl.baseMs;
  let wInc = opts.defaultTimeControl.incrementMs;
  let bBase = opts.defaultTimeControl.baseMs;
  let bInc = opts.defaultTimeControl.incrementMs;
  let oddsLabel = formatTimeOddsLabel(wBase, wInc, bBase, bInc);

  if (opts.autoOdds && opts.whitePlayer && opts.blackPlayer) {
    const suggested = suggestTimeOdds(opts.whitePlayer.elo, opts.blackPlayer.elo);
    wBase = suggested.whiteBaseMs;
    wInc = suggested.whiteIncrementMs;
    bBase = suggested.blackBaseMs;
    bInc = suggested.blackIncrementMs;
    oddsLabel = suggested.label;
  }

  return {
    id: opts.id,
    tournamentId: opts.tournamentId,
    stage: opts.stage,
    leg: opts.leg,
    round: opts.round,
    roundName: opts.roundName,
    position: opts.position,
    isThirdPlace: opts.isThirdPlace,
    isFinal: opts.isFinal,
    isSemifinal: opts.isSemifinal,
    nextMatchId: opts.nextMatchId || null,
    nextSlot: opts.nextSlot || null,
    loserNextMatchId: opts.loserNextMatchId || null,
    loserNextSlot: opts.loserNextSlot || null,
    whiteId: opts.whitePlayer?.id || null,
    blackId: opts.blackPlayer?.id || null,
    status: 'pending',
    timeControl: {
      id: `${Math.round(wBase / 60000)}+${Math.round(wInc / 1000)}_vs_${Math.round(bBase / 60000)}+${Math.round(bInc / 1000)}`,
      label: oddsLabel,
      category: wBase === bBase && wInc === bInc ? opts.defaultTimeControl.category : 'Custom',
      baseMs: wBase,
      incrementMs: wInc,
    },
    whiteBaseMs: wBase,
    whiteIncrementMs: wInc,
    blackBaseMs: bBase,
    blackIncrementMs: bInc,
    oddsLabel,
    proctorPolicy: opts.proctorPolicy,
    fen: START_FEN,
    moves: [],
    pgn: '',
    whiteClockMs: wBase,
    blackClockMs: bBase,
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
}

/**
 * Berger Round-Robin Scheduler (circle method with balanced White/Black alternation).
 * Supports Single (1x) or Double (2x, reversed colors in Leg 2) Round-Robin.
 * Handles both even and odd player counts (inserting virtual BYE slot).
 */
export function generateBergerRoundRobin(opts: {
  tournamentId: string;
  players: Player[];
  legs: 1 | 2;
  defaultTimeControl: TimeControl;
  proctorPolicy: ProctorPolicy;
  autoOdds?: boolean;
  shuffle?: boolean;
}): { matches: Record<string, MatchGame>; totalRounds: number; players: Player[] } {
  const ordered = opts.shuffle
    ? [...opts.players]
        .sort(() => Math.random() - 0.5)
        .map((p, i) => ({ ...p, seed: i + 1 }))
    : [...opts.players]
        .sort((a, b) => b.elo - a.elo || a.seed - b.seed)
        .map((p, i) => ({ ...p, seed: i + 1 }));

  const matches: Record<string, MatchGame> = {};
  if (ordered.length < 2) {
    return { matches, totalRounds: 0, players: ordered };
  }

  // Circle method: pad odd counts with null (BYE)
  const slots: Array<Player | null> = [...ordered];
  if (slots.length % 2 === 1) slots.push(null);

  const n = slots.length;
  const roundsPerLeg = n - 1;
  const half = n / 2;

  // Track White/Black balance per player across rounds
  const colorBalance = new Map<string, number>(); // +1 per White, -1 per Black
  ordered.forEach((p) => colorBalance.set(p.id, 0));

  const leg1Pairings: Array<Array<{ white: Player; black: Player }>> = [];

  for (let r = 0; r < roundsPerLeg; r++) {
    const roundPairs: Array<{ white: Player; black: Player }> = [];
    for (let i = 0; i < half; i++) {
      const a = slots[i];
      const b = slots[n - 1 - i];
      if (!a || !b) continue; // BYE pairing skipped

      let white: Player;
      let black: Player;
      if (i === 0) {
        // Berger rule: pivot player alternates White/Black every round
        if (r % 2 === 0) {
          white = a;
          black = b;
        } else {
          white = b;
          black = a;
        }
      } else {
        const balA = colorBalance.get(a.id) || 0;
        const balB = colorBalance.get(b.id) || 0;
        if (balA > balB) {
          white = b;
          black = a;
        } else if (balB > balA) {
          white = a;
          black = b;
        } else if ((r + i) % 2 === 0) {
          white = a;
          black = b;
        } else {
          white = b;
          black = a;
        }
      }

      colorBalance.set(white.id, (colorBalance.get(white.id) || 0) + 1);
      colorBalance.set(black.id, (colorBalance.get(black.id) || 0) - 1);
      roundPairs.push({ white, black });
    }
    leg1Pairings.push(roundPairs);

    // Rotate slots 1..n-1 clockwise while slot 0 stays fixed
    const fixed = slots[0];
    const tail = slots.slice(1);
    const last = tail.pop()!;
    tail.unshift(last);
    slots.splice(0, slots.length, fixed, ...tail);
  }

  // Balance pass: flip any pairing (W, B) where whiteBalance(W) - whiteBalance(B) >= 2
  // Guarantees every player is within ±1 of an exact 50/50 White/Black split!
  const flatPairs = leg1Pairings.flat();
  for (let iter = 0; iter < 120; iter++) {
    let improved = false;
    for (const pair of flatPairs) {
      const balW = colorBalance.get(pair.white.id) || 0;
      const balB = colorBalance.get(pair.black.id) || 0;
      if (balW - balB >= 2) {
        const tmp = pair.white;
        pair.white = pair.black;
        pair.black = tmp;
        colorBalance.set(pair.white.id, balB + 2);
        colorBalance.set(pair.black.id, balW - 2);
        improved = true;
      }
    }
    if (!improved) break;
  }

  // Create Leg 1 matches
  leg1Pairings.forEach((pairs, rIdx) => {
    const roundNum = rIdx + 1;
    pairs.forEach((pair, pos) => {
      const id = `lg_l1_r${roundNum}_${pos}`;
      matches[id] = makeMatchBase({
        id,
        tournamentId: opts.tournamentId,
        stage: 'league',
        leg: 1,
        round: roundNum,
        roundName: opts.legs === 2 ? `Leg 1 • Rd ${roundNum}` : `League • Rd ${roundNum}`,
        position: pos,
        whitePlayer: pair.white,
        blackPlayer: pair.black,
        defaultTimeControl: opts.defaultTimeControl,
        proctorPolicy: opts.proctorPolicy,
        autoOdds: opts.autoOdds !== false,
      });
    });
  });

  // Create Leg 2 matches (exact reversed colors for perfect fairness)
  if (opts.legs === 2) {
    leg1Pairings.forEach((pairs, rIdx) => {
      const roundNum = roundsPerLeg + rIdx + 1;
      pairs.forEach((pair, pos) => {
        const id = `lg_l2_r${roundNum}_${pos}`;
        matches[id] = makeMatchBase({
          id,
          tournamentId: opts.tournamentId,
          stage: 'league',
          leg: 2,
          round: roundNum,
          roundName: `Leg 2 • Rd ${rIdx + 1}`,
          position: pos,
          whitePlayer: pair.black,
          blackPlayer: pair.white,
          defaultTimeControl: opts.defaultTimeControl,
          proctorPolicy: opts.proctorPolicy,
          autoOdds: opts.autoOdds !== false,
        });
      });
    });
  }

  return {
    matches,
    totalRounds: opts.legs === 2 ? roundsPerLeg * 2 : roundsPerLeg,
    players: ordered,
  };
}

/**
 * Generates Top 4 Playoffs bracket:
 *   Semifinal 1: #1 vs #4 (higher seed gets White)
 *   Semifinal 2: #2 vs #3 (higher seed gets White)
 *   3rd Place Match: Loser SF1 vs Loser SF2
 *   Grand Final: Winner SF1 vs Winner SF2
 * Handles 2 or 3 eligible players gracefully too (Grand Final directly if only 2).
 */
export function generateTop4Playoffs(opts: {
  tournamentId: string;
  topSeeds: Player[];
  baseRoundOffset: number;
  defaultTimeControl: TimeControl;
  proctorPolicy: ProctorPolicy;
  includeThirdPlace: boolean;
  autoOdds?: boolean;
}): Record<string, MatchGame> {
  const matches: Record<string, MatchGame> = {};
  const seeds = opts.topSeeds.slice(0, 4);
  if (seeds.length < 2) return matches;

  const finalRound = opts.baseRoundOffset + 2;
  const semiRound = opts.baseRoundOffset + 1;

  if (seeds.length < 4) {
    // Fallback for small tournaments (2-3 eligible players): Direct Grand Final (#1 vs #2)
    matches['pf_final'] = makeMatchBase({
      id: 'pf_final',
      tournamentId: opts.tournamentId,
      stage: 'playoffs',
      round: semiRound,
      roundName: 'Grand Final',
      position: 0,
      whitePlayer: seeds[0],
      blackPlayer: seeds[1],
      defaultTimeControl: opts.defaultTimeControl,
      proctorPolicy: opts.proctorPolicy,
      autoOdds: opts.autoOdds !== false,
      isFinal: true,
    });
    return matches;
  }

  matches['pf_final'] = makeMatchBase({
    id: 'pf_final',
    tournamentId: opts.tournamentId,
    stage: 'playoffs',
    round: finalRound,
    roundName: 'Grand Final',
    position: 0,
    whitePlayer: null,
    blackPlayer: null,
    defaultTimeControl: opts.defaultTimeControl,
    proctorPolicy: opts.proctorPolicy,
    autoOdds: opts.autoOdds !== false,
    isFinal: true,
  });

  if (opts.includeThirdPlace) {
    matches['pf_third_place'] = makeMatchBase({
      id: 'pf_third_place',
      tournamentId: opts.tournamentId,
      stage: 'playoffs',
      round: finalRound,
      roundName: '3rd Place Match',
      position: 1,
      whitePlayer: null,
      blackPlayer: null,
      defaultTimeControl: opts.defaultTimeControl,
      proctorPolicy: opts.proctorPolicy,
      autoOdds: opts.autoOdds !== false,
      isThirdPlace: true,
    });
  }

  // SF1: #1 vs #4
  matches['pf_sf_1'] = makeMatchBase({
    id: 'pf_sf_1',
    tournamentId: opts.tournamentId,
    stage: 'playoffs',
    round: semiRound,
    roundName: 'Semifinal 1 (#1 vs #4)',
    position: 0,
    whitePlayer: seeds[0],
    blackPlayer: seeds[3],
    defaultTimeControl: opts.defaultTimeControl,
    proctorPolicy: opts.proctorPolicy,
    autoOdds: opts.autoOdds !== false,
    isSemifinal: true,
    nextMatchId: 'pf_final',
    nextSlot: 'white',
    loserNextMatchId: opts.includeThirdPlace ? 'pf_third_place' : null,
    loserNextSlot: opts.includeThirdPlace ? 'white' : null,
  });

  // SF2: #2 vs #3
  matches['pf_sf_2'] = makeMatchBase({
    id: 'pf_sf_2',
    tournamentId: opts.tournamentId,
    stage: 'playoffs',
    round: semiRound,
    roundName: 'Semifinal 2 (#2 vs #3)',
    position: 1,
    whitePlayer: seeds[1],
    blackPlayer: seeds[2],
    defaultTimeControl: opts.defaultTimeControl,
    proctorPolicy: opts.proctorPolicy,
    autoOdds: opts.autoOdds !== false,
    isSemifinal: true,
    nextMatchId: 'pf_final',
    nextSlot: 'black',
    loserNextMatchId: opts.includeThirdPlace ? 'pf_third_place' : null,
    loserNextSlot: opts.includeThirdPlace ? 'black' : null,
  });

  return matches;
}

export function advanceMatchWinner(
  matches: Record<string, MatchGame>,
  matchId: string,
  winnerId: string | null,
  winnerColor: 'w' | 'b' | null,
  endReason: EndReason,
  resultText: string,
  playersMap?: Map<string, Player>
) {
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
  m.takebackOfferFrom = null;

  if (winnerId && m.nextMatchId && matches[m.nextMatchId] && m.nextSlot) {
    const next = matches[m.nextMatchId];
    if (m.nextSlot === 'white') next.whiteId = winnerId;
    else next.blackId = winnerId;
    // Refresh asymmetric odds when both playoff slots become populated
    if (next.whiteId && next.blackId && playersMap && next.status === 'pending') {
      const wp = playersMap.get(next.whiteId);
      const bp = playersMap.get(next.blackId);
      if (wp && bp) {
        const sug = suggestTimeOdds(wp.elo, bp.elo);
        next.whiteBaseMs = sug.whiteBaseMs;
        next.whiteIncrementMs = sug.whiteIncrementMs;
        next.blackBaseMs = sug.blackBaseMs;
        next.blackIncrementMs = sug.blackIncrementMs;
        next.whiteClockMs = sug.whiteBaseMs;
        next.blackClockMs = sug.blackBaseMs;
        next.oddsLabel = sug.label;
        next.timeControl = {
          id: `${Math.round(sug.whiteBaseMs / 60000)}+${Math.round(sug.whiteIncrementMs / 1000)}_vs_${Math.round(sug.blackBaseMs / 60000)}+${Math.round(sug.blackIncrementMs / 1000)}`,
          label: sug.label,
          category: 'Custom',
          baseMs: sug.whiteBaseMs,
          incrementMs: sug.whiteIncrementMs,
        };
      }
    }
  }

  if (winnerId && m.loserNextMatchId && matches[m.loserNextMatchId] && m.loserNextSlot) {
    const loserId = m.whiteId === winnerId ? m.blackId : m.whiteId;
    if (loserId) {
      const tp = matches[m.loserNextMatchId];
      if (m.loserNextSlot === 'white') tp.whiteId = loserId;
      else tp.blackId = loserId;
      if (tp.whiteId && tp.blackId && playersMap && tp.status === 'pending') {
        const wp = playersMap.get(tp.whiteId);
        const bp = playersMap.get(tp.blackId);
        if (wp && bp) {
          const sug = suggestTimeOdds(wp.elo, bp.elo);
          tp.whiteBaseMs = sug.whiteBaseMs;
          tp.whiteIncrementMs = sug.whiteIncrementMs;
          tp.blackBaseMs = sug.blackBaseMs;
          tp.blackIncrementMs = sug.blackIncrementMs;
          tp.whiteClockMs = sug.whiteBaseMs;
          tp.blackClockMs = sug.blackBaseMs;
          tp.oddsLabel = sug.label;
          tp.timeControl = {
            id: `${Math.round(sug.whiteBaseMs / 60000)}+${Math.round(sug.whiteIncrementMs / 1000)}_vs_${Math.round(sug.blackBaseMs / 60000)}+${Math.round(sug.blackIncrementMs / 1000)}`,
            label: sug.label,
            category: 'Custom',
            baseMs: sug.whiteBaseMs,
            incrementMs: sug.whiteIncrementMs,
          };
        }
      }
    }
  }
}

export function recomputeTournamentStandings(t: Tournament): Tournament {
  const matches = Object.values(t.matches || {});
  const finalMatch = matches.find((m) => m.stage === 'playoffs' && m.isFinal);
  const thirdMatch = matches.find((m) => m.stage === 'playoffs' && m.isThirdPlace);
  const hasPlayoffs = matches.some((m) => m.stage === 'playoffs');
  const leagueMatches = matches.filter((m) => m.stage === 'league' || !m.stage);
  const allLeagueDone = leagueMatches.length > 0 && leagueMatches.every((m) => m.status === 'finished');

  let championId: string | null = null;
  let runnerUpId: string | null = null;
  let thirdPlaceId: string | null = null;

  if (finalMatch?.status === 'finished' && finalMatch.winnerId) {
    championId = finalMatch.winnerId;
    runnerUpId = finalMatch.whiteId === finalMatch.winnerId ? finalMatch.blackId : finalMatch.whiteId;
  }
  if (thirdMatch?.status === 'finished' && thirdMatch.winnerId) {
    thirdPlaceId = thirdMatch.winnerId;
  }

  // Strip brilliancy winner if that player is banned/DQ
  let brilliancyWinnerId = t.brilliancyWinnerId || null;
  let brilliancyWinnerAwardId = t.brilliancyWinnerAwardId || null;
  if (brilliancyWinnerId) {
    const bw = t.players.find((p) => p.id === brilliancyWinnerId);
    if (!bw || isPlayerBannedOrDQ(bw, t)) {
      brilliancyWinnerId = null;
      brilliancyWinnerAwardId = null;
    }
  }

  const completed = Boolean(championId && (!thirdMatch || thirdMatch.status === 'finished'));

  const nextStage: Tournament['stage'] = completed
    ? 'completed'
    : hasPlayoffs
    ? 'playoffs'
    : t.started || leagueMatches.some((m) => m.status !== 'pending')
    ? 'league'
    : 'registration';

  // Ensure every match always exposes independent clock base/increment values
  const normalizedMatches: Record<string, MatchGame> = {};
  for (const [k, m] of Object.entries(t.matches || {})) {
    const wb = m.whiteBaseMs ?? m.timeControl?.baseMs ?? 600_000;
    const wi = m.whiteIncrementMs ?? m.timeControl?.incrementMs ?? 0;
    const bb = m.blackBaseMs ?? m.timeControl?.baseMs ?? 600_000;
    const bi = m.blackIncrementMs ?? m.timeControl?.incrementMs ?? 0;
    normalizedMatches[k] = {
      ...m,
      stage: m.stage || 'league',
      whiteBaseMs: wb,
      whiteIncrementMs: wi,
      blackBaseMs: bb,
      blackIncrementMs: bi,
      oddsLabel: m.oddsLabel || formatTimeOddsLabel(wb, wi, bb, bi),
      moves: Array.isArray(m.moves) ? m.moves : [],
      integrityEvents: Array.isArray(m.integrityEvents) ? m.integrityEvents : [],
      previousGames: Array.isArray(m.previousGames) ? m.previousGames : [],
    };
  }

  // Update eliminated flag only for playoff losers / DQ players
  const playoffLosers = new Set<string>();
  for (const m of Object.values(normalizedMatches)) {
    if (m.stage === 'playoffs' && m.status === 'finished' && m.winnerId && !m.isThirdPlace) {
      const loser = m.whiteId === m.winnerId ? m.blackId : m.whiteId;
      if (loser) playoffLosers.add(loser);
    }
  }

  const nextPlayers = (t.players || []).map((p) => ({
    ...p,
    eliminated: p.disciplineStatus === 'banned' || playoffLosers.has(p.id),
  }));

  const out: Tournament = {
    ...t,
    players: nextPlayers,
    matches: normalizedMatches,
    playoffsSeeded: hasPlayoffs,
    stage: nextStage,
    championId,
    runnerUpId,
    thirdPlaceId,
    brilliancyWinnerId,
    brilliancyWinnerAwardId,
    completed,
    updatedAt: Date.now(),
  };

  // Validate league completion doesn't falsely override empty states
  if (allLeagueDone && !hasPlayoffs && out.players.length >= 2) {
    out.stage = 'league';
  }

  // Touch standings computation to ensure integrity if needed
  computeStandingsAndPrizePool(out);
  return out;
}

export function getMatchClockLabel(match: MatchGame): string {
  if (match.isArmageddon) return 'Armageddon 5+0 vs 4+0';
  const wb = match.whiteBaseMs ?? match.timeControl.baseMs;
  const wi = match.whiteIncrementMs ?? match.timeControl.incrementMs;
  const bb = match.blackBaseMs ?? match.timeControl.baseMs;
  const bi = match.blackIncrementMs ?? match.timeControl.incrementMs;
  return formatTimeOddsLabel(wb, wi, bb, bi);
}

export function formatClock(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const totalSeconds = Math.floor(safe / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const tenths = Math.floor((safe % 1000) / 100);

  if (safe < 20_000 && hours === 0) {
    return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`;
  }
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function getLiveClocks(match: MatchGame, nowMs: number): { w: number; b: number } {
  let w = match.whiteClockMs;
  let b = match.blackClockMs;
  if (match.status === 'live' && match.lastMoveAt && match.moves.length > 0) {
    const elapsed = Math.max(0, nowMs - match.lastMoveAt);
    if (match.turn === 'w') w = Math.max(0, w - elapsed);
    else b = Math.max(0, b - elapsed);
  }
  return { w, b };
}

/**
 * Creates a completely clean, zero-placeholder tournament driven from central runtime config.
 * Starts with 0 players until registered / synced from Google Sheet (or added by Host).
 */
export function createEmptyTournament(
  config: TournamentRuntimeConfig,
  defaultTimeControl: TimeControl = {
    id: '10+0',
    label: '10 | 0',
    category: 'Rapid',
    baseMs: 600_000,
    incrementMs: 0,
  }
): Tournament {
  const t: Tournament = {
    id: `t_${config.code.toLowerCase()}`,
    code: config.code.toUpperCase(),
    name: config.name,
    subtitle: config.subtitle,
    datesLabel: config.datesLabel,
    startIso: config.startIso,
    endIso: config.endIso,
    currencySymbol: config.currencySymbol,
    entryFeePaid: config.entryFeePaid,
    brilliancyUnlockPaidCount: config.brilliancyUnlockPaidCount,
    brilliancyPrizeAmount: config.brilliancyPrizeAmount,
    hostEmails: [...config.hostEmails],
    googleFormUrl: config.googleFormUrl,
    appsScriptUrl: config.appsScriptUrl,
    roundRobinLegs: config.roundRobinLegs,
    format: 'league_playoffs',
    stage: 'registration',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    started: false,
    playoffsSeeded: false,
    completed: false,
    championId: null,
    runnerUpId: null,
    thirdPlaceId: null,
    brilliancyWinnerId: null,
    brilliancyWinnerAwardId: null,
    brilliancyPaid: false,
    defaultTimeControl,
    proctorPolicy: 'strict',
    includeThirdPlace: true,
    allowSpectatorChat: true,
    allowTakebacks: false,
    players: [],
    matches: {},
    totalRounds: 0,
    proctorStatuses: {},
    bans: {},
    removedEmails: {},
  };

  return t;
}

export function getMaterialDiff(fen: string): {
  whiteCaptured: string[];
  blackCaptured: string[];
  whiteAdvantage: number;
} {
  const startCounts: Record<string, number> = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const values: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  const currW: Record<string, number> = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  const currB: Record<string, number> = { p: 0, n: 0, b: 0, r: 0, q: 0 };

  const placement = fen.split(' ')[0] || '';
  for (const ch of placement) {
    const lower = ch.toLowerCase();
    if (!(lower in currW)) continue;
    if (ch === ch.toUpperCase()) currW[lower]++;
    else currB[lower]++;
  }

  const order = ['q', 'r', 'b', 'n', 'p'];
  const whiteCaptured: string[] = [];
  const blackCaptured: string[] = [];
  let wMat = 0;
  let bMat = 0;

  for (const k of order) {
    wMat += currW[k] * values[k];
    bMat += currB[k] * values[k];
    const missingB = Math.max(0, startCounts[k] - currB[k]);
    const missingW = Math.max(0, startCounts[k] - currW[k]);
    for (let i = 0; i < missingB; i++) whiteCaptured.push(`b${k.toUpperCase()}`);
    for (let i = 0; i < missingW; i++) blackCaptured.push(`w${k.toUpperCase()}`);
  }

  return { whiteCaptured, blackCaptured, whiteAdvantage: wMat - bMat };
}
