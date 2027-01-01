import {
  AVATAR_COLORS,
  DEFAULT_TOURNAMENT_TIME_CONTROL,
  EndReason,
  EntryTier,
  FINAL_OPENING_TIME_CONTROL,
  MatchGame,
  Player,
  ProctorPolicy,
  TimeControl,
  Tournament,
  TournamentRuntimeConfig,
} from '../types/tournament';
import {
  formatTimeOddsLabel,
  isPlayerBannedOrDQ,
  isPlayerUnavailable,
  isPlayerWithdrawn,
  suggestTimeOdds,
} from './scoring';
import { emailToDocKey, normalizeEmail } from '../config/tournamentConfig';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function getLeaguePairKey(whiteId: string, blackId: string): string {
  return [whiteId, blackId].sort().join('__vs__');
}

export interface FormatSummary {
  playerCount: number;
  legs: 1 | 2 | 3;
  opponentsPerPlayer: number;
  gamesPerPair: number;
  uniquePairings: number;
  roundsPerLeg: number;
  totalLeagueRounds: number;
  matchesPerRound: number;
  leagueGamesPerPlayer: number;
  totalLeagueGames: number;
  playoffMaxGames: number;
  totalGamesNonQualifiers: number;
  totalGamesSemiLoserMin: number;
  totalGamesSemiLoserMax: number;
  totalGamesFinalistMin: number;
  totalGamesFinalistMax: number;
  totalTournamentMaxGames: number;
}

export function computeFormatSummary(opts: {
  playerCount: number;
  legs: 1 | 2 | 3;
  includeThirdPlace?: boolean;
  semiBestOf?: number;
  finalBestOf?: number;
  thirdBestOf?: number;
}): FormatSummary {
  const playerCount = Math.max(0, Math.floor(opts.playerCount));
  const legs = opts.legs;
  const includeThirdPlace = opts.includeThirdPlace !== false;
  const semiBestOf = Math.max(1, Math.floor(opts.semiBestOf ?? 3));
  const finalBestOf = Math.max(1, Math.floor(opts.finalBestOf ?? 5));
  const thirdBestOf = Math.max(1, Math.floor(opts.thirdBestOf ?? 1));

  if (playerCount < 2) {
    return {
      playerCount,
      legs,
      opponentsPerPlayer: 0,
      gamesPerPair: 0,
      uniquePairings: 0,
      roundsPerLeg: 0,
      totalLeagueRounds: 0,
      matchesPerRound: 0,
      leagueGamesPerPlayer: 0,
      totalLeagueGames: 0,
      playoffMaxGames: 0,
      totalGamesNonQualifiers: 0,
      totalGamesSemiLoserMin: 0,
      totalGamesSemiLoserMax: 0,
      totalGamesFinalistMin: 0,
      totalGamesFinalistMax: 0,
      totalTournamentMaxGames: 0,
    };
  }

  const opponentsPerPlayer = playerCount - 1;
  const gamesPerPair = legs;
  const uniquePairings = (playerCount * (playerCount - 1)) / 2;
  const roundsPerLeg = playerCount % 2 === 0 ? playerCount - 1 : playerCount;
  const totalLeagueRounds = roundsPerLeg * legs;
  const matchesPerRound = Math.floor(playerCount / 2);
  const leagueGamesPerPlayer = opponentsPerPlayer * legs;
  const totalLeagueGames = uniquePairings * legs;

  const finalMinGames = Math.floor(finalBestOf / 2) + 1;

  if (playerCount < 4) {
    // Direct Grand Final (#1 vs #2), no semifinals or 3rd place match
    const playoffMaxGames = finalBestOf;
    return {
      playerCount,
      legs,
      opponentsPerPlayer,
      gamesPerPair,
      uniquePairings,
      roundsPerLeg,
      totalLeagueRounds,
      matchesPerRound,
      leagueGamesPerPlayer,
      totalLeagueGames,
      playoffMaxGames,
      totalGamesNonQualifiers: playerCount > 2 ? leagueGamesPerPlayer : 0,
      totalGamesSemiLoserMin: 0,
      totalGamesSemiLoserMax: 0,
      totalGamesFinalistMin: leagueGamesPerPlayer + finalMinGames,
      totalGamesFinalistMax: leagueGamesPerPlayer + finalBestOf,
      totalTournamentMaxGames: totalLeagueGames + playoffMaxGames,
    };
  }

  const semiMinGames = Math.floor(semiBestOf / 2) + 1;
  const thirdMinGames = includeThirdPlace ? Math.floor(thirdBestOf / 2) + 1 : 0;
  const thirdMaxGames = includeThirdPlace ? thirdBestOf : 0;
  const playoffMaxGames = semiBestOf * 2 + thirdMaxGames + finalBestOf;

  return {
    playerCount,
    legs,
    opponentsPerPlayer,
    gamesPerPair,
    uniquePairings,
    roundsPerLeg,
    totalLeagueRounds,
    matchesPerRound,
    leagueGamesPerPlayer,
    totalLeagueGames,
    playoffMaxGames,
    totalGamesNonQualifiers: playerCount > 4 ? leagueGamesPerPlayer : 0,
    totalGamesSemiLoserMin: leagueGamesPerPlayer + semiMinGames + thirdMinGames,
    totalGamesSemiLoserMax: leagueGamesPerPlayer + semiBestOf + thirdMaxGames,
    totalGamesFinalistMin: leagueGamesPerPlayer + semiMinGames + finalMinGames,
    totalGamesFinalistMax: leagueGamesPerPlayer + semiBestOf + finalBestOf,
    totalTournamentMaxGames: totalLeagueGames + playoffMaxGames,
  };
}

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
  leg?: 1 | 2 | 3;
  legRound?: number;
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
  seriesId?: string | null;
  seriesGame?: number;
  seriesBestOf?: number;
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
    ...(opts.leg !== undefined ? { leg: opts.leg } : {}),
    ...(opts.legRound !== undefined ? { legRound: opts.legRound } : {}),
    round: opts.round,
    roundName: opts.roundName,
    position: opts.position,
    isThirdPlace: Boolean(opts.isThirdPlace),
    isFinal: Boolean(opts.isFinal),
    isSemifinal: Boolean(opts.isSemifinal),
    seriesId: opts.seriesId || null,
    ...(opts.seriesGame !== undefined ? { seriesGame: opts.seriesGame } : {}),
    ...(opts.seriesBestOf !== undefined ? { seriesBestOf: opts.seriesBestOf } : {}),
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
    isArmageddon: false,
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
 * Supports Single (1x), Double (2x), or Triple (3x) Round-Robin.
 * Handles both even and odd player counts (inserting virtual BYE slot).
 * Defaults to player-agreed / default time control (autoOdds = false) unless explicitly enabled.
 */
export function generateBergerRoundRobin(opts: {
  tournamentId: string;
  players: Player[];
  legs: 1 | 2 | 3;
  defaultTimeControl?: TimeControl;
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

  // Balance pass: flip any pairing (W, B) where whiteBalance(W) - whiteBalance(B) > 2
  // Guarantees every player is within ±1 of an exact 50/50 White/Black split without oscillating!
  const flatPairs = leg1Pairings.flat();
  for (let iter = 0; iter < 120; iter++) {
    let improved = false;
    for (const pair of flatPairs) {
      const balW = colorBalance.get(pair.white.id) || 0;
      const balB = colorBalance.get(pair.black.id) || 0;
      if (balW - balB > 2) {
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

  const useAutoOdds = Boolean(opts.autoOdds);
  const timeControl = opts.defaultTimeControl || { ...DEFAULT_TOURNAMENT_TIME_CONTROL };

  // Create Leg 1..N matches (Leg 2 reverses colors; Leg 3 flips back so every player stays within ±1 of 50/50)
  for (let legNum = 1 as 1 | 2 | 3; legNum <= opts.legs; legNum = (legNum + 1) as 1 | 2 | 3) {
    const swapColors = legNum === 2;
    leg1Pairings.forEach((pairs, rIdx) => {
      const roundNum = (legNum - 1) * roundsPerLeg + rIdx + 1;
      pairs.forEach((pair, pos) => {
        const id = `lg_l${legNum}_r${roundNum}_${pos}`;
        matches[id] = makeMatchBase({
          id,
          tournamentId: opts.tournamentId,
          stage: 'league',
          leg: legNum,
          legRound: rIdx + 1,
          round: roundNum,
          roundName: opts.legs > 1 ? `Leg ${legNum}/${opts.legs} • Rd ${rIdx + 1}` : `League • Rd ${rIdx + 1}`,
          position: pos,
          whitePlayer: swapColors ? pair.black : pair.white,
          blackPlayer: swapColors ? pair.white : pair.black,
          defaultTimeControl: timeControl,
          proctorPolicy: opts.proctorPolicy,
          autoOdds: useAutoOdds,
        });
      });
    });
  }

  return {
    matches,
    totalRounds: roundsPerLeg * opts.legs,
    players: ordered,
  };
}

export interface PlayoffSeriesSummary {
  seriesId: string;
  matches: MatchGame[];
  bestOf: number;
  regulationBestOf?: number;
  hasTiebreak?: boolean;
  targetPoints: number;
  playerAId: string | null; // Seed slot A (White in odd games)
  playerBId: string | null; // Seed slot B (White in even games)
  scoreA: number;
  scoreB: number;
  finishedCount: number;
  totalGames: number;
  winnerId: string | null;
  loserId: string | null;
  clinched: boolean;
  isTiedAfterAllGames: boolean;
}

/**
 * Computes live Best-of-N series score for a playoff pairing.
 * Supports both multi-game series (seriesId) and legacy single-match IDs.
 * Win = 1.0, Draw = 0.5, Loss = 0.0. First to Math.floor(bestOf/2)+1 clinches.
 */
export function computePlayoffSeriesSummary(
  matchesOrMap: Record<string, MatchGame> | MatchGame[],
  seriesId: string
): PlayoffSeriesSummary | null {
  const all = Array.isArray(matchesOrMap) ? matchesOrMap : Object.values(matchesOrMap || {});
  const seriesMatches = all
    .filter((m) => (m.seriesId || m.id) === seriesId)
    .sort((a, b) => (a.seriesGame ?? 1) - (b.seriesGame ?? 1) || a.position - b.position);

  if (seriesMatches.length === 0) return null;

  const first = seriesMatches[0];
  const regulationMatches = seriesMatches.filter((m) => !m.isTiebreak);
  const regulationBestOf = first.seriesBestOf || regulationMatches.length || 1;
  const hasTiebreak = seriesMatches.some((m) => Boolean(m.isTiebreak));
  const bestOf = regulationBestOf;
  const targetPoints = Math.floor(regulationBestOf / 2) + 1;

  // Game 1 defines canonical Slot A (White) & Slot B (Black)
  const playerAId = first.whiteId || null;
  const playerBId = first.blackId || null;

  let scoreA = 0;
  let scoreB = 0;
  let finishedCount = 0;

  for (const m of seriesMatches) {
    if (m.status !== 'finished') continue;
    finishedCount += 1;
    if (m.winnerId) {
      if (playerAId && m.winnerId === playerAId) scoreA += 1;
      else if (playerBId && m.winnerId === playerBId) scoreB += 1;
    } else if (m.endReason !== 'bye' && m.endReason !== 'disqualification' && m.endReason !== 'forfeit') {
      if (playerAId) scoreA += 0.5;
      if (playerBId) scoreB += 0.5;
    }
  }

  let winnerId: string | null = null;
  let loserId: string | null = null;
  let clinched = false;
  let isTiedAfterAllGames = false;

  if (playerAId && playerBId) {
    if (scoreA >= targetPoints && scoreA > scoreB) {
      winnerId = playerAId;
      loserId = playerBId;
      clinched = true;
    } else if (scoreB >= targetPoints && scoreB > scoreA) {
      winnerId = playerBId;
      loserId = playerAId;
      clinched = true;
    } else if (finishedCount >= seriesMatches.length) {
      if (scoreA > scoreB) {
        winnerId = playerAId;
        loserId = playerBId;
        clinched = true;
      } else if (scoreB > scoreA) {
        winnerId = playerBId;
        loserId = playerAId;
        clinched = true;
      } else {
        isTiedAfterAllGames = true;
      }
    }
  }

  return {
    seriesId,
    matches: seriesMatches,
    bestOf,
    regulationBestOf,
    hasTiebreak,
    targetPoints,
    playerAId,
    playerBId,
    scoreA: Number(scoreA.toFixed(1)),
    scoreB: Number(scoreB.toFixed(1)),
    finishedCount,
    totalGames: seriesMatches.length,
    winnerId,
    loserId,
    clinched,
    isTiedAfterAllGames,
  };
}

export function getFinalGameTimeControl(gameNumber: number): TimeControl {
  return gameNumber <= 2
    ? { ...FINAL_OPENING_TIME_CONTROL }
    : { ...DEFAULT_TOURNAMENT_TIME_CONTROL };
}

function buildPlayoffSeries(opts: {
  seriesId: string;
  tournamentId: string;
  round: number;
  baseName: string;
  basePosition: number;
  bestOf: number;
  playerA: Player | null;
  playerB: Player | null;
  defaultTimeControl: TimeControl;
  getGameTimeControl?: (gameNumber: number) => TimeControl;
  proctorPolicy: ProctorPolicy;
  autoOdds: boolean;
  isSemifinal?: boolean;
  isFinal?: boolean;
  isThirdPlace?: boolean;
  nextMatchId?: string | null;
  nextSlot?: 'white' | 'black' | null;
  loserNextMatchId?: string | null;
  loserNextSlot?: 'white' | 'black' | null;
}): Record<string, MatchGame> {
  const out: Record<string, MatchGame> = {};
  for (let g = 1; g <= opts.bestOf; g++) {
    const id = opts.bestOf > 1 ? `${opts.seriesId}_g${g}` : opts.seriesId;
    const swap = g % 2 === 0; // Higher seed / Slot A plays White in Games 1, 3, 5; Black in 2, 4
    const gameTimeControl = opts.getGameTimeControl
      ? opts.getGameTimeControl(g)
      : opts.defaultTimeControl;
    out[id] = makeMatchBase({
      id,
      tournamentId: opts.tournamentId,
      stage: 'playoffs',
      round: opts.round,
      roundName: opts.bestOf > 1 ? `${opts.baseName} • Game ${g}/${opts.bestOf}` : opts.baseName,
      position: opts.basePosition * 10 + g,
      whitePlayer: swap ? opts.playerB : opts.playerA,
      blackPlayer: swap ? opts.playerA : opts.playerB,
      defaultTimeControl: gameTimeControl,
      proctorPolicy: opts.proctorPolicy,
      autoOdds: opts.autoOdds,
      isSemifinal: opts.isSemifinal,
      isFinal: opts.isFinal,
      isThirdPlace: opts.isThirdPlace,
      seriesId: opts.seriesId,
      seriesGame: g,
      seriesBestOf: opts.bestOf,
      nextMatchId: opts.nextMatchId || null,
      nextSlot: opts.nextSlot || null,
      loserNextMatchId: opts.loserNextMatchId || null,
      loserNextSlot: opts.loserNextSlot || null,
    });
  }
  return out;
}

/**
 * Generates Top 4 Playoffs bracket:
 *   Semifinal 1: #1 vs #4 (Best of 3, 10+3, alternating colors)
 *   Semifinal 2: #2 vs #3 (Best of 3, 10+3, alternating colors)
 *   3rd Place Match: Loser SF1 vs Loser SF2 (1 match, 10+3)
 *   Grand Final: Winner SF1 vs Winner SF2 (Best of 5: Games 1-2 15+10, Games 3-5 10+3, alternating colors)
 * Handles 2 or 3 eligible players gracefully too (Direct Grand Final Best of 5).
 */
export function generateTop4Playoffs(opts: {
  tournamentId: string;
  topSeeds: Player[];
  baseRoundOffset: number;
  defaultTimeControl: TimeControl;
  proctorPolicy: ProctorPolicy;
  includeThirdPlace: boolean;
  semiBestOf?: number;
  finalBestOf?: number;
  thirdBestOf?: number;
  autoOdds?: boolean;
}): Record<string, MatchGame> {
  const matches: Record<string, MatchGame> = {};
  const seeds = opts.topSeeds.slice(0, 4);
  if (seeds.length < 2) return matches;

  const semiBestOf = opts.semiBestOf ?? 3;
  const finalBestOf = opts.finalBestOf ?? 5;
  const thirdBestOf = opts.thirdBestOf ?? 1;
  const useAutoOdds = Boolean(opts.autoOdds);
  const finalRound = opts.baseRoundOffset + 2;
  const semiRound = opts.baseRoundOffset + 1;

  if (seeds.length < 4) {
    // Fallback for small tournaments (2-3 eligible players): Direct Grand Final (#1 vs #2)
    Object.assign(
      matches,
      buildPlayoffSeries({
        seriesId: 'pf_final',
        tournamentId: opts.tournamentId,
        round: semiRound,
        baseName: 'Grand Final',
        basePosition: 0,
        bestOf: finalBestOf,
        playerA: seeds[0],
        playerB: seeds[1],
        defaultTimeControl: opts.defaultTimeControl,
        getGameTimeControl: getFinalGameTimeControl,
        proctorPolicy: opts.proctorPolicy,
        autoOdds: useAutoOdds,
        isFinal: true,
      })
    );
    return matches;
  }

  Object.assign(
    matches,
    buildPlayoffSeries({
      seriesId: 'pf_final',
      tournamentId: opts.tournamentId,
      round: finalRound,
      baseName: 'Grand Final',
      basePosition: 0,
      bestOf: finalBestOf,
      playerA: null,
      playerB: null,
      defaultTimeControl: opts.defaultTimeControl,
      getGameTimeControl: getFinalGameTimeControl,
      proctorPolicy: opts.proctorPolicy,
      autoOdds: useAutoOdds,
      isFinal: true,
    })
  );

  if (opts.includeThirdPlace) {
    Object.assign(
      matches,
      buildPlayoffSeries({
        seriesId: 'pf_third_place',
        tournamentId: opts.tournamentId,
        round: finalRound,
        baseName: '3rd Place Match',
        basePosition: 1,
        bestOf: thirdBestOf,
        playerA: null,
        playerB: null,
        defaultTimeControl: opts.defaultTimeControl,
        proctorPolicy: opts.proctorPolicy,
        autoOdds: useAutoOdds,
        isThirdPlace: true,
      })
    );
  }

  // SF1: #1 vs #4 (Best of 3)
  Object.assign(
    matches,
    buildPlayoffSeries({
      seriesId: 'pf_sf_1',
      tournamentId: opts.tournamentId,
      round: semiRound,
      baseName: 'Semifinal 1 (#1 vs #4)',
      basePosition: 0,
      bestOf: semiBestOf,
      playerA: seeds[0],
      playerB: seeds[3],
      defaultTimeControl: opts.defaultTimeControl,
      proctorPolicy: opts.proctorPolicy,
      autoOdds: useAutoOdds,
      isSemifinal: true,
      nextMatchId: 'pf_final',
      nextSlot: 'white',
      loserNextMatchId: opts.includeThirdPlace ? 'pf_third_place' : null,
      loserNextSlot: opts.includeThirdPlace ? 'white' : null,
    })
  );

  // SF2: #2 vs #3 (Best of 3)
  Object.assign(
    matches,
    buildPlayoffSeries({
      seriesId: 'pf_sf_2',
      tournamentId: opts.tournamentId,
      round: semiRound,
      baseName: 'Semifinal 2 (#2 vs #3)',
      basePosition: 1,
      bestOf: semiBestOf,
      playerA: seeds[1],
      playerB: seeds[2],
      defaultTimeControl: opts.defaultTimeControl,
      proctorPolicy: opts.proctorPolicy,
      autoOdds: useAutoOdds,
      isSemifinal: true,
      nextMatchId: 'pf_final',
      nextSlot: 'black',
      loserNextMatchId: opts.includeThirdPlace ? 'pf_third_place' : null,
      loserNextSlot: opts.includeThirdPlace ? 'black' : null,
    })
  );

  return matches;
}

export function advanceMatchWinner(
  matches: Record<string, MatchGame>,
  matchId: string,
  winnerId: string | null,
  winnerColor: 'w' | 'b' | null,
  endReason: EndReason,
  resultText: string,
  _playersMap?: Map<string, Player>,
  nowMs = Date.now()
) {
  const m = matches[matchId];
  if (!m) return;
  m.status = 'finished';
  m.winnerId = winnerId;
  m.winnerColor = winnerColor;
  m.endReason = endReason;
  m.resultText = resultText;
  m.endedAt = nowMs;
  m.lastMoveAt = null;
  m.drawOfferFrom = null;
  m.takebackOfferFrom = null;

  // Legacy single-game bracket advancement (multi-game series advancement runs in recomputeTournamentStandings).
  // Intentionally preserves configured / player-agreed time controls without overwriting them with Elo odds.
  const isSeriesGame = Boolean(m.seriesBestOf && m.seriesBestOf > 1);
  if (!isSeriesGame) {
    if (winnerId && m.nextMatchId && matches[m.nextMatchId] && m.nextSlot) {
      const next = matches[m.nextMatchId];
      if (m.nextSlot === 'white') next.whiteId = winnerId;
      else next.blackId = winnerId;
    }
    if (winnerId && m.loserNextMatchId && matches[m.loserNextMatchId] && m.loserNextSlot) {
      const loserId = m.whiteId === winnerId ? m.blackId : m.whiteId;
      if (loserId) {
        const tp = matches[m.loserNextMatchId];
        if (m.loserNextSlot === 'white') tp.whiteId = loserId;
        else tp.blackId = loserId;
      }
    }
  }
}

export function recomputeTournamentStandings(t: Tournament): Tournament {
  const matches = Object.values(t.matches || {});
  const hasPlayoffs = matches.some((m) => m.stage === 'playoffs');
  const leagueMatches = matches.filter((m) => m.stage === 'league' || !m.stage);
  const allLeagueDone = leagueMatches.length > 0 && leagueMatches.every((m) => m.status === 'finished');

  // Evaluate Best-of-N playoff series & populate Final / 3rd Place slots without overwriting agreed clocks
  const pMap = new Map((t.players || []).map((p) => [p.id, p]));
  const sf1Series = computePlayoffSeriesSummary(t.matches || {}, 'pf_sf_1');
  const sf2Series = computePlayoffSeriesSummary(t.matches || {}, 'pf_sf_2');
  const finalSeriesBefore = computePlayoffSeriesSummary(t.matches || {}, 'pf_final');
  const thirdSeriesBefore = computePlayoffSeriesSummary(t.matches || {}, 'pf_third_place');

  const assignSeriesSlot = (
    targetSeries: PlayoffSeriesSummary | null,
    slot: 'A' | 'B',
    playerId: string | null
  ) => {
    if (!targetSeries) return;
    for (const gm of targetSeries.matches) {
      if (gm.status !== 'pending' || gm.moves.length > 0) continue;
      const gNum = gm.seriesGame ?? 1;
      const slotIsWhite = slot === 'A' ? gNum % 2 === 1 : gNum % 2 === 0;
      if (slotIsWhite) gm.whiteId = playerId;
      else gm.blackId = playerId;
    }
  };

  const resolveSafeAdvancement = (series: PlayoffSeriesSummary | null) => {
    if (!series?.clinched || !series.winnerId) return null;
    const winUnavailable = isPlayerUnavailable(pMap.get(series.winnerId), t);
    const loseUnavailable = series.loserId ? isPlayerUnavailable(pMap.get(series.loserId), t) : true;
    if (!winUnavailable) {
      return {
        finalistId: series.winnerId,
        thirdId: series.loserId && !loseUnavailable ? series.loserId : null,
      };
    }
    // Disqualified or withdrawn SF winner cannot advance into the Grand Final; promote active SF opponent instead
    return {
      finalistId: series.loserId && !loseUnavailable ? series.loserId : null,
      thirdId: null,
    };
  };

  const sf1Adv = resolveSafeAdvancement(sf1Series);
  if (sf1Adv) {
    assignSeriesSlot(finalSeriesBefore, 'A', sf1Adv.finalistId);
    assignSeriesSlot(thirdSeriesBefore, 'A', sf1Adv.thirdId);
  }
  const sf2Adv = resolveSafeAdvancement(sf2Series);
  if (sf2Adv) {
    assignSeriesSlot(finalSeriesBefore, 'B', sf2Adv.finalistId);
    assignSeriesSlot(thirdSeriesBefore, 'B', sf2Adv.thirdId);
  }

  // Prevent 3rd-place soft-lock when one or both losers are already banned/DQ or withdrawn
  if (thirdSeriesBefore) {
    for (const gm of thirdSeriesBefore.matches) {
      if (gm.status !== 'pending' && gm.status !== 'waiting') continue;
      if (!gm.whiteId || !gm.blackId) continue;
      const wp = pMap.get(gm.whiteId);
      const bp = pMap.get(gm.blackId);
      const wOut = isPlayerUnavailable(wp, t);
      const bOut = isPlayerUnavailable(bp, t);
      const wIsWithdrawnOnly = isPlayerWithdrawn(wp) && !isPlayerBannedOrDQ(wp, t);
      const bIsWithdrawnOnly = isPlayerWithdrawn(bp) && !isPlayerBannedOrDQ(bp, t);
      if (wOut && !bOut) {
        gm.status = 'finished';
        gm.winnerId = gm.blackId;
        gm.winnerColor = 'b';
        gm.endReason = wIsWithdrawnOnly ? 'forfeit' : 'disqualification';
        gm.resultText = wIsWithdrawnOnly ? '0-1 (Forfeit)' : '0-1 (DQ)';
        gm.endedAt = gm.endedAt || Date.now();
        gm.lastMoveAt = null;
      } else if (bOut && !wOut) {
        gm.status = 'finished';
        gm.winnerId = gm.whiteId;
        gm.winnerColor = 'w';
        gm.endReason = bIsWithdrawnOnly ? 'forfeit' : 'disqualification';
        gm.resultText = bIsWithdrawnOnly ? '1-0 (Forfeit)' : '1-0 (DQ)';
        gm.endedAt = gm.endedAt || Date.now();
        gm.lastMoveAt = null;
      } else if (wOut && bOut) {
        gm.status = 'finished';
        gm.winnerId = null;
        gm.winnerColor = null;
        gm.endReason = wIsWithdrawnOnly && bIsWithdrawnOnly ? 'forfeit' : 'disqualification';
        gm.resultText = wIsWithdrawnOnly && bIsWithdrawnOnly ? 'Forfeit' : 'DQ';
        gm.endedAt = gm.endedAt || Date.now();
        gm.lastMoveAt = null;
      }
    }
  }

  const finalSeries = computePlayoffSeriesSummary(t.matches || {}, 'pf_final');
  const thirdSeries = computePlayoffSeriesSummary(t.matches || {}, 'pf_third_place');

  let championId: string | null = null;
  let runnerUpId: string | null = null;
  let thirdPlaceId: string | null = null;

  const isEligible = (id: string | null | undefined): id is string => {
    if (!id) return false;
    const p = t.players.find((pl) => pl.id === id);
    return Boolean(p && !isPlayerBannedOrDQ(p, t));
  };

  if (finalSeries?.clinched && finalSeries.winnerId) {
    championId = isEligible(finalSeries.winnerId) ? finalSeries.winnerId : null;
    runnerUpId = isEligible(finalSeries.loserId) ? finalSeries.loserId : null;
  }
  if (thirdSeries?.clinched && thirdSeries.winnerId) {
    thirdPlaceId = isEligible(thirdSeries.winnerId) ? thirdSeries.winnerId : null;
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

  const thirdResolved =
    !thirdSeries ||
    thirdSeries.clinched ||
    Boolean(sf1Adv && sf2Adv && !sf1Adv.thirdId && !sf2Adv.thirdId);
  const completed = Boolean(championId && thirdResolved);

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
    const wi = m.whiteIncrementMs ?? m.timeControl?.incrementMs ?? 3_000;
    const bb = m.blackBaseMs ?? m.timeControl?.baseMs ?? 600_000;
    const bi = m.blackIncrementMs ?? m.timeControl?.incrementMs ?? 3_000;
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

  // Update eliminated flag only for playoff series losers / DQ players
  const playoffLosers = new Set<string>();
  for (const sid of ['pf_sf_1', 'pf_sf_2', 'pf_final']) {
    const s = computePlayoffSeriesSummary(normalizedMatches, sid);
    if (s?.clinched && s.loserId) playoffLosers.add(s.loserId);
  }

  const nextPlayers = (t.players || []).map((p) => ({
    ...p,
    eliminated:
      p.disciplineStatus === 'banned' ||
      p.disciplineStatus === 'withdrawn' ||
      playoffLosers.has(p.id),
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
  if (match.status === 'live' && match.lastMoveAt) {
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
  defaultTimeControl: TimeControl = { ...DEFAULT_TOURNAMENT_TIME_CONTROL }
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
    isFreeTournament: Boolean(config.isFreeTournament),
    registrationOpen: Boolean(config.registrationOpen),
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
    allowTakebacks: true,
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
