import {
  IntegrityEvent,
  MatchGame,
  Player,
  ProctorStatus,
  Tournament,
} from '../types/tournament';

export const STANDARD_SCORING = { win: 1, draw: 0.5, loss: 0 } as const;

export interface EloScoringTierRow {
  tier: 0 | 1 | 2 | 3;
  label: string;
  gapRange: string;
  underdogWin: number;
  favoriteLoss: number;
  underdogDraw: number;
  favoriteDraw: number;
  favoriteWin: number;
  underdogLoss: number;
}

export const ELO_SCORING_TIERS: EloScoringTierRow[] = [
  {
    tier: 0,
    label: 'Standard',
    gapRange: 'All Elo ratings',
    underdogWin: STANDARD_SCORING.win,
    favoriteLoss: STANDARD_SCORING.loss,
    underdogDraw: STANDARD_SCORING.draw,
    favoriteDraw: STANDARD_SCORING.draw,
    favoriteWin: STANDARD_SCORING.win,
    underdogLoss: STANDARD_SCORING.loss,
  },
];

export interface PointsBreakdown {
  diff: number;
  tier: 0 | 1 | 2 | 3;
  tierLabel: string;
  favoriteColor: 'w' | 'b' | null;
  whiteWin: { w: number; b: number };
  draw: { w: number; b: number };
  blackWin: { w: number; b: number };
}

/**
 * Equal Standard Chess Scoring (identical for all players regardless of Elo):
 * - Win:  1.0
 * - Draw: 0.5
 * - Loss: 0.0
 */
export function computePointsBreakdown(_whiteElo?: number, _blackElo?: number): PointsBreakdown {
  return {
    diff: 0,
    tier: 0,
    tierLabel: 'Equal Scoring (1 / 0.5 / 0)',
    favoriteColor: null,
    whiteWin: { w: STANDARD_SCORING.win, b: STANDARD_SCORING.loss },
    draw: { w: STANDARD_SCORING.draw, b: STANDARD_SCORING.draw },
    blackWin: { w: STANDARD_SCORING.loss, b: STANDARD_SCORING.win },
  };
}

export function formatPtsDelta(val: number): string {
  const fixed = Number.isInteger(val) ? `${val}.0` : val.toFixed(2).replace(/0$/, '');
  return val > 0 ? `+${fixed}` : fixed;
}

export interface TimeOddsSuggestion {
  diff: number;
  whiteBaseMs: number;
  whiteIncrementMs: number;
  blackBaseMs: number;
  blackIncrementMs: number;
  label: string;
  description: string;
}

export function formatTimeOddsLabel(
  whiteBaseMs: number,
  whiteIncrementMs: number,
  blackBaseMs: number,
  blackIncrementMs: number
): string {
  const fmt = (b: number, inc: number) => `${Math.round(b / 60000)}+${Math.round(inc / 1000)}`;
  const wStr = fmt(whiteBaseMs, whiteIncrementMs);
  const bStr = fmt(blackBaseMs, blackIncrementMs);
  return wStr === bStr ? wStr : `${wStr} vs ${bStr}`;
}

/**
 * Auto-suggest Asymmetric Time Odds based on Elo difference:
 *   0–100:   10+0 vs 10+0
 *   101–250: Lower 10+0 | Higher 8+0
 *   251–450: Lower 10+0 | Higher 6+0
 *   451–700: Lower 10+0 | Higher 5+0
 *   701+:    Lower 10+2 | Higher 3+2
 */
export function suggestTimeOdds(whiteElo: number, blackElo: number): TimeOddsSuggestion {
  const wE = Number.isFinite(whiteElo) ? whiteElo : 1000;
  const bE = Number.isFinite(blackElo) ? blackElo : 1000;
  const diff = Math.abs(wE - bE);

  let lowerMin = 10;
  let lowerInc = 0;
  let higherMin = 10;
  let higherInc = 0;
  let description = 'Balanced Rapid (≤100 Elo gap)';

  if (diff >= 701) {
    lowerMin = 10; lowerInc = 2; higherMin = 3; higherInc = 2;
    description = 'Extreme Odds (701+ Elo gap)';
  } else if (diff >= 451) {
    lowerMin = 10; lowerInc = 0; higherMin = 5; higherInc = 0;
    description = 'Heavy Odds (451–700 Elo gap)';
  } else if (diff >= 251) {
    lowerMin = 10; lowerInc = 0; higherMin = 6; higherInc = 0;
    description = 'Medium Odds (251–450 Elo gap)';
  } else if (diff >= 101) {
    lowerMin = 10; lowerInc = 0; higherMin = 8; higherInc = 0;
    description = 'Light Odds (101–250 Elo gap)';
  }

  const wIsHigher = wE > bE;
  const whiteBaseMs = (wIsHigher ? higherMin : lowerMin) * 60_000;
  const whiteIncrementMs = (wIsHigher ? higherInc : lowerInc) * 1000;
  const blackBaseMs = (wIsHigher ? lowerMin : higherMin) * 60_000;
  const blackIncrementMs = (wIsHigher ? lowerInc : higherInc) * 1000;

  return {
    diff,
    whiteBaseMs,
    whiteIncrementMs,
    blackBaseMs,
    blackIncrementMs,
    label: formatTimeOddsLabel(whiteBaseMs, whiteIncrementMs, blackBaseMs, blackIncrementMs),
    description,
  };
}

export interface PrizePoolSummary {
  isFreeTournament: boolean;
  totalPlayers: number;
  totalPaidCount: number;
  eligiblePaidCount: number;
  dqPaidCount: number;
  freeCount: number;
  entryFee: number;
  totalPool: number;
  brilliancyUnlocked: boolean;
  brilliancyPrize: number;
  brilliancyPaidNeeded: number;
  guaranteedTop5Total: number;
  refund6PlusTotal: number;
  profitSurplus: number;
  firstPaidPayout: number;
  secondPaidPayout: number;
  thirdPaidPayout: number;
  fourthFifthPaidPayout: number;
  sixthPlusPaidPayout: number;
  payoutsByPlayerId: Record<string, number>;
  paidRankByPlayerId: Record<string, number>;
}

export interface StandingRow {
  rank: number;
  paidRank: number | null;
  player: Player;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  leaguePoints: number;
  brilliancyBonus: number;
  totalPoints: number;
  tiebreakSB: number;
  projectedPayout: number | null; // null = Title Only (Free)
  isDisqualified: boolean;
  isSuspended: boolean;
  isWithdrawn: boolean;
  playoffSeed: number | null;
  trust: TrustAssessment;
}

export interface TrustAssessment {
  level: 'green' | 'yellow' | 'red';
  label: string;
  score: number; // higher = more suspicion
  issues: string[];
}

export function getSuspicionDeltaForEvent(type: IntegrityEvent['type']): number {
  switch (type) {
    case 'screen_not_monitor':
      return 25;
    case 'screen_stopped':
      return 30;
    case 'camera_stopped':
      return 20;
    case 'tab_hidden':
      return 10;
    case 'window_blur':
      return 5;
    case 'fullscreen_exit':
      return 5;
    case 'suspicious_timing':
      return 15;
    case 'host_warning':
      return 15;
    case 'player_suspended':
      return 50;
    case 'player_banned':
      return 100;
    default:
      return 0;
  }
}

export const HOST_IGNORED_INTEGRITY_TYPES = new Set<IntegrityEvent['type']>([
  'tab_hidden',
  'tab_visible',
  'window_blur',
  'fullscreen_exit',
  'screen_not_monitor',
]);

export function isHostPlayerEmail(
  email: string | null | undefined,
  hostEmails?: string[]
): boolean {
  const norm = (email || '').trim().toLowerCase();
  if (!norm || !hostEmails?.length) return false;
  return hostEmails.some((h) => (h || '').trim().toLowerCase() === norm);
}

export function computePlayerTrust(
  player: Player,
  allMatches: MatchGame[],
  proctorStatuses: Record<string, ProctorStatus>,
  hostEmails?: string[]
): TrustAssessment {
  if (player.disciplineStatus === 'banned') {
    return { level: 'red', label: 'BANNED', score: 100, issues: [player.disciplineReason || 'Disqualified'] };
  }
  if (player.disciplineStatus === 'suspended') {
    return { level: 'red', label: 'SUSPENDED', score: 80, issues: [player.disciplineReason || 'Suspended'] };
  }
  if (player.disciplineStatus === 'withdrawn') {
    return { level: 'green', label: 'Withdrawn', score: player.suspicionScore || 0, issues: [player.disciplineReason || 'Withdrew from tournament'] };
  }
  // Tournament Host coordinates matches across tabs/windows and must never be auto-flagged for proctor/tab events
  if (isHostPlayerEmail(player.email, hostEmails)) {
    return { level: 'green', label: 'Verified', score: 0, issues: [] };
  }

  let score = player.suspicionScore || 0;
  const clearedAt = player.trustClearedAt || 0;
  const issues: string[] = [];
  let computedFromEvents = 0;

  for (const m of allMatches) {
    if (m.whiteId !== player.id && m.blackId !== player.id) continue;
    for (const ev of m.integrityEvents || []) {
      if (ev.playerId !== player.id) continue;
      if (clearedAt > 0 && ev.timestamp <= clearedAt) continue;
      const d = ev.suspicionDelta ?? getSuspicionDeltaForEvent(ev.type);
      computedFromEvents += d;
      if (d >= 10 && issues.length < 4) {
        issues.push(ev.message);
      }
    }

    const st = proctorStatuses[`${m.id}:${player.id}`];
    if (st && (m.status === 'live' || m.status === 'paused')) {
      if ((m.proctorPolicy === 'strict' || m.proctorPolicy === 'screen-only') && !st.screenActive) {
        computedFromEvents = Math.max(computedFromEvents, 45);
        issues.unshift('Screen share inactive during live match');
      } else if (st.screenActive && st.displaySurface !== 'monitor') {
        computedFromEvents = Math.max(computedFromEvents, 40);
        issues.unshift('Non-monitor share blocked');
      }
      if (m.proctorPolicy === 'strict' && !st.cameraActive) {
        computedFromEvents += 15;
        issues.unshift('Webcam inactive during live match');
      }
    }
  }

  score = Math.max(score, computedFromEvents);

  if (score >= 40) return { level: 'red', label: 'High Risk', score, issues };
  if (score >= 15) return { level: 'yellow', label: 'Flagged', score, issues };
  return { level: 'green', label: 'Verified', score, issues };
}

export function isPlayerBannedOrDQ(player: Player | undefined, tournament?: Tournament | null): boolean {
  if (!player) return false;
  if (player.disciplineStatus === 'banned') return true;
  if (tournament?.bans) {
    const emailKey = player.email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
    const rec = tournament.bans[emailKey];
    if (rec?.status === 'banned') return true;
  }
  return false;
}

export function isPlayerWithdrawn(player: Player | undefined): boolean {
  return player?.disciplineStatus === 'withdrawn';
}

export function isPlayerUnavailable(player: Player | undefined, tournament?: Tournament | null): boolean {
  return isPlayerBannedOrDQ(player, tournament) || isPlayerWithdrawn(player);
}

export function computeStandingsAndPrizePool(tournament: Tournament): {
  standings: StandingRow[];
  cashStandings: StandingRow[];
  prizePool: PrizePoolSummary;
  top4PlayoffSeeds: Player[];
} {
  const players = tournament.players || [];
  const allMatches = Object.values(tournament.matches || {});
  const leagueMatches = allMatches.filter((m) => m.stage === 'league' || !m.stage);

  const playerMap = new Map(players.map((p) => [p.id, p]));
  const stats = new Map<
    string,
    {
      played: number;
      wins: number;
      draws: number;
      losses: number;
      leaguePoints: number;
      brilliancyBonus: number;
      opponentsDefeated: string[];
      opponentsDrawn: string[];
    }
  >();

  for (const p of players) {
    stats.set(p.id, {
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      leaguePoints: 0,
      brilliancyBonus: 0,
      opponentsDefeated: [],
      opponentsDrawn: [],
    });
  }

  // Score all finished league matches
  for (const m of leagueMatches) {
    if (m.status !== 'finished' || m.endReason === 'bye' || !m.whiteId || !m.blackId) continue;
    const wPlayer = playerMap.get(m.whiteId);
    const bPlayer = playerMap.get(m.blackId);
    const wStat = stats.get(m.whiteId);
    const bStat = stats.get(m.blackId);
    if (!wPlayer || !bPlayer || !wStat || !bStat) continue;

    if (
      m.winnerId !== m.whiteId &&
      m.winnerId !== m.blackId &&
      (m.endReason === 'disqualification' || m.endReason === 'forfeit')
    ) {
      // Do not score null-winner DQ/forfeit games as draws or inflate played count!
      continue;
    }

    wStat.played += 1;
    bStat.played += 1;

    if (m.winnerId === m.whiteId) {
      wStat.wins += 1;
      bStat.losses += 1;
      wStat.leaguePoints += STANDARD_SCORING.win;
      bStat.leaguePoints += STANDARD_SCORING.loss;
      wStat.opponentsDefeated.push(m.blackId);
    } else if (m.winnerId === m.blackId) {
      bStat.wins += 1;
      wStat.losses += 1;
      bStat.leaguePoints += STANDARD_SCORING.win;
      wStat.leaguePoints += STANDARD_SCORING.loss;
      bStat.opponentsDefeated.push(m.whiteId);
    } else {
      wStat.draws += 1;
      bStat.draws += 1;
      wStat.leaguePoints += STANDARD_SCORING.draw;
      bStat.leaguePoints += STANDARD_SCORING.draw;
      wStat.opponentsDrawn.push(m.blackId);
      bStat.opponentsDrawn.push(m.whiteId);
    }
  }

  // Count verified Brilliant Move awards separately across ALL matches (league + playoffs) for non-DQ players.
  // These do NOT stack onto league match points / totalPoints.
  for (const m of allMatches) {
    const aw = m.brilliantAward;
    if (!aw) continue;
    const p = playerMap.get(aw.playerId);
    const st = stats.get(aw.playerId);
    if (!p || !st || isPlayerBannedOrDQ(p, tournament)) continue;
    st.brilliancyBonus += 1;
  }

  // Build initial rows & compute Sonneborn-Berger tiebreak strictly from pure leaguePoints
  const rawRows: StandingRow[] = players.map((p) => {
    const st = stats.get(p.id)!;
    const isDQ = isPlayerBannedOrDQ(p, tournament);
    const isWithdrawn = !isDQ && isPlayerWithdrawn(p);
    const isSuspended = !isDQ && !isWithdrawn && p.disciplineStatus === 'suspended';
    const totalPoints = Number((isDQ ? 0 : st.leaguePoints).toFixed(2));
    const trust = computePlayerTrust(
      p,
      allMatches,
      tournament.proctorStatuses || {},
      tournament.hostEmails
    );
    return {
      rank: 0,
      paidRank: null,
      player: p,
      played: st.played,
      wins: st.wins,
      draws: st.draws,
      losses: st.losses,
      leaguePoints: Number(st.leaguePoints.toFixed(2)),
      brilliancyBonus: Number(st.brilliancyBonus.toFixed(2)),
      totalPoints,
      tiebreakSB: 0,
      projectedPayout: p.entryTier === 'PAID' ? 0 : null,
      isDisqualified: isDQ,
      isSuspended,
      isWithdrawn,
      playoffSeed: null,
      trust,
    };
  });

  const ptsMap = new Map(rawRows.map((r) => [r.player.id, Math.max(0, r.totalPoints)]));
  for (const row of rawRows) {
    if (row.isDisqualified) {
      row.tiebreakSB = 0;
      continue;
    }
    const st = stats.get(row.player.id)!;
    let sb = 0;
    for (const oppId of st.opponentsDefeated) sb += ptsMap.get(oppId) || 0;
    for (const oppId of st.opponentsDrawn) sb += (ptsMap.get(oppId) || 0) * 0.5;
    row.tiebreakSB = Number(sb.toFixed(2));
  }

  // Sort overall leaderboard: active first, withdrawn after active (keeping earned points!), DQ last
  rawRows.sort((a, b) => {
    if (a.isDisqualified !== b.isDisqualified) return a.isDisqualified ? 1 : -1;
    if (a.isWithdrawn !== b.isWithdrawn) return a.isWithdrawn ? 1 : -1;
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.tiebreakSB !== a.tiebreakSB) return b.tiebreakSB - a.tiebreakSB;
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.player.elo !== a.player.elo) return b.player.elo - a.player.elo;
    return a.player.seed - b.player.seed;
  });

  // Assign overall rank & Top 4 playoff seeds (eligible active non-DQ, non-withdrawn players)
  let eligibleSeed = 0;
  const top4PlayoffSeeds: Player[] = [];
  rawRows.forEach((row, idx) => {
    row.rank = idx + 1;
    if (!row.isDisqualified && !row.isWithdrawn) {
      eligibleSeed += 1;
      if (eligibleSeed <= 4) {
        row.playoffSeed = eligibleSeed;
        top4PlayoffSeeds.push(row.player);
      }
    }
  });

  // Compute Free Mode vs Hybrid Community-Funded Roll-Down ₹ Prize Pool
  const isFreeTournament =
    Boolean(tournament.isFreeTournament) ||
    (typeof tournament.entryFeePaid === 'number' && tournament.entryFeePaid <= 0);
  const entryFee = isFreeTournament
    ? 0
    : Number.isFinite(tournament.entryFeePaid)
    ? tournament.entryFeePaid
    : 50;
  const unlockCount = isFreeTournament
    ? 0
    : Number.isFinite(tournament.brilliancyUnlockPaidCount)
    ? tournament.brilliancyUnlockPaidCount
    : 7;
  const allPaidRows = isFreeTournament ? [] : rawRows.filter((r) => r.player.entryTier === 'PAID');
  const eligiblePaidRows = allPaidRows.filter((r) => !r.isDisqualified);
  const dqPaidCount = allPaidRows.length - eligiblePaidRows.length;
  const freeCount = rawRows.length - allPaidRows.length;

  const totalPool = isFreeTournament ? 0 : allPaidRows.length * entryFee;
  const brilliancyUnlocked = isFreeTournament ? true : allPaidRows.length >= unlockCount;
  const brilliancyPrize =
    isFreeTournament || !brilliancyUnlocked
      ? 0
      : Number.isFinite(tournament.brilliancyPrizeAmount)
      ? Math.max(0, tournament.brilliancyPrizeAmount)
      : 25;

  const nElig = eligiblePaidRows.length;
  const top5Count = Math.min(5, nElig);
  const sixPlusCount = Math.max(0, nElig - 5);
  const basePerTop5 = entryFee; // ₹50 guaranteed back in paid mode, 0 in free mode
  const basePer6Plus = Math.round(entryFee * 0.5); // ₹25 refund in paid mode, 0 in free mode
  const guaranteedTop5Total = top5Count * basePerTop5;
  const refund6PlusTotal = sixPlusCount * basePer6Plus;

  const profitSurplus = Math.max(0, totalPool - brilliancyPrize - guaranteedTop5Total - refund6PlusTotal);

  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  if (nElig >= 3 && profitSurplus > 0) {
    s2 = Math.round(profitSurplus * 0.3);
    s3 = Math.round(profitSurplus * 0.2);
    s1 = profitSurplus - s2 - s3;
  } else if (nElig === 2 && profitSurplus > 0) {
    s2 = Math.round(profitSurplus * 0.4);
    s1 = profitSurplus - s2;
  } else if (nElig === 1 && profitSurplus > 0) {
    s1 = profitSurplus;
  }

  const payoutsByPlayerId: Record<string, number> = {};
  const paidRankByPlayerId: Record<string, number> = {};

  if (isFreeTournament) {
    for (const row of rawRows) {
      row.projectedPayout = null;
      row.paidRank = null;
    }
  } else {
    eligiblePaidRows.forEach((row, idx) => {
      const pRank = idx + 1;
      row.paidRank = pRank;
      paidRankByPlayerId[row.player.id] = pRank;

      let amount = 0;
      if (pRank === 1) amount = basePerTop5 + s1;
      else if (pRank === 2) amount = basePerTop5 + s2;
      else if (pRank === 3) amount = basePerTop5 + s3;
      else if (pRank === 4 || pRank === 5) amount = basePerTop5;
      else amount = basePer6Plus;

      row.projectedPayout = amount;
      payoutsByPlayerId[row.player.id] = amount;
    });

    // DQ paid players strictly get ₹0 (forfeited)
    for (const row of allPaidRows) {
      if (row.isDisqualified) {
        row.projectedPayout = 0;
        payoutsByPlayerId[row.player.id] = 0;
      }
    }
  }

  const prizePool: PrizePoolSummary = {
    isFreeTournament,
    totalPlayers: rawRows.length,
    totalPaidCount: allPaidRows.length,
    eligiblePaidCount: nElig,
    dqPaidCount,
    freeCount,
    entryFee,
    totalPool,
    brilliancyUnlocked,
    brilliancyPrize,
    brilliancyPaidNeeded: isFreeTournament ? 0 : Math.max(0, unlockCount - allPaidRows.length),
    guaranteedTop5Total,
    refund6PlusTotal,
    profitSurplus,
    firstPaidPayout: nElig >= 1 ? basePerTop5 + s1 : 0,
    secondPaidPayout: nElig >= 2 ? basePerTop5 + s2 : 0,
    thirdPaidPayout: nElig >= 3 ? basePerTop5 + s3 : 0,
    fourthFifthPaidPayout: nElig >= 4 ? basePerTop5 : 0,
    sixthPlusPaidPayout: basePer6Plus,
    payoutsByPlayerId,
    paidRankByPlayerId,
  };

  return {
    standings: rawRows,
    cashStandings: allPaidRows,
    prizePool,
    top4PlayoffSeeds,
  };
}

export interface BrilliancyLeaderboardRow {
  rank: number;
  player: Player;
  count: number;
  awards: Array<{ award: NonNullable<MatchGame['brilliantAward']>; roundName: string; matchId: string }>;
  isCrownedWinner: boolean;
}

export function computeBrilliancyLeaderboard(tournament: Tournament): {
  rows: BrilliancyLeaderboardRow[];
  allAwards: Array<{ award: NonNullable<MatchGame['brilliantAward']>; roundName: string; matchId: string }>;
} {
  const players = tournament.players || [];
  const playerMap = new Map(players.map((p) => [p.id, p]));
  const allMatches = Object.values(tournament.matches || {});

  const allAwards: Array<{
    award: NonNullable<MatchGame['brilliantAward']>;
    roundName: string;
    matchId: string;
  }> = [];
  const awardsByPlayer = new Map<
    string,
    Array<{ award: NonNullable<MatchGame['brilliantAward']>; roundName: string; matchId: string }>
  >();

  for (const m of allMatches) {
    const aw = m.brilliantAward;
    if (!aw) continue;
    const p = playerMap.get(aw.playerId);
    if (!p || isPlayerBannedOrDQ(p, tournament)) continue;
    const entry = {
      award: aw,
      roundName: m.roundName || (m.stage === 'playoffs' ? 'Playoffs' : `Round ${m.round}`),
      matchId: m.id,
    };
    allAwards.push(entry);
    const list = awardsByPlayer.get(p.id) || [];
    list.push(entry);
    awardsByPlayer.set(p.id, list);
  }

  allAwards.sort((a, b) => (b.award.awardedAt || 0) - (a.award.awardedAt || 0));

  const rows: BrilliancyLeaderboardRow[] = [];
  for (const [playerId, awards] of awardsByPlayer.entries()) {
    const player = playerMap.get(playerId);
    if (!player) continue;
    awards.sort((a, b) => (b.award.awardedAt || 0) - (a.award.awardedAt || 0));
    const isCrownedWinner =
      Boolean(
        tournament.brilliancyWinnerAwardId &&
          awards.some((item) => item.award.id === tournament.brilliancyWinnerAwardId)
      ) || Boolean(tournament.brilliancyWinnerId && tournament.brilliancyWinnerId === player.id);

    rows.push({
      rank: 0,
      player,
      count: awards.length,
      awards,
      isCrownedWinner,
    });
  }

  rows.sort((a, b) => {
    if (a.isCrownedWinner !== b.isCrownedWinner) return a.isCrownedWinner ? -1 : 1;
    if (b.count !== a.count) return b.count - a.count;
    const aLatest = a.awards[0]?.award.awardedAt || 0;
    const bLatest = b.awards[0]?.award.awardedAt || 0;
    if (bLatest !== aLatest) return bLatest - aLatest;
    return a.player.name.localeCompare(b.player.name);
  });

  rows.forEach((row, idx) => {
    row.rank = idx + 1;
  });

  return { rows, allAwards };
}

/**
 * Returns true if the given player currently has a match in progress (live, paused, or waiting check-in).
 * Used to strictly lock Bots & Game Review (Stockfish) and hide live Eval toggles.
 */
export function getPlayerActiveMatch(tournament: Tournament | null, playerId?: string | null): MatchGame | null {
  if (!tournament || !playerId) return null;
  const matches = Object.values(tournament.matches || {});
  return (
    matches.find(
      (m) =>
        (m.whiteId === playerId || m.blackId === playerId) &&
        (m.status === 'live' || m.status === 'paused' || m.status === 'waiting')
    ) || null
  );
}
