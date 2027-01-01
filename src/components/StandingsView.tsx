import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  Coins,
  Copy,
  Crown,
  Download,
  Eye,
  Filter,
  Play,
  Sparkles,
  Swords,
  Trophy,
  Users,
} from 'lucide-react';
import { computeFormatSummary, computePlayoffSeriesSummary, getLeaguePairKey } from '../chess/bracket';
import {
  buildAllTournamentPgns,
  buildCleanMatchPgn,
  downloadTextFile,
  getMatchPgnFilename,
} from '../chess/pgnExport';
import { computeBrilliancyLeaderboard, computeStandingsAndPrizePool } from '../chess/scoring';
import { MatchGame, Player, Tournament } from '../types/tournament';
import { DisciplineBadge, EntryTierBadge, PlayerAvatar, TrustBadge } from './Badges';

interface StandingsViewProps {
  tournament: Tournament;
  currentPlayerId?: string;
  isHost: boolean;
  initialSubTab?: 'table' | 'league' | 'playoffs';
  subTabSignal?: number;
  onOpenMatch: (matchId: string) => void;
  onReviewMatch: (matchId: string) => void;
  onAddTiebreak?: (seriesId: string) => void;
}

export const StandingsView: React.FC<StandingsViewProps> = ({
  tournament,
  currentPlayerId,
  isHost,
  initialSubTab = 'table',
  subTabSignal = 0,
  onOpenMatch,
  onReviewMatch,
  onAddTiebreak,
}) => {
  const [subTab, setSubTab] = useState<'table' | 'league' | 'playoffs'>(initialSubTab);
  const [cashOnly, setCashOnly] = useState(false);
  const [leagueViewChoice, setLeagueViewChoice] = useState<'auto' | 'matchup' | 'round'>('auto');
  const [legRoundFilter, setLegRoundFilter] = useState<number | 'all'>('all');
  const [legFilter, setLegFilter] = useState<number | 'all'>('all');
  const [playerFilter, setPlayerFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'upcoming' | 'live' | 'finished'>('all');
  const [copiedPgnKey, setCopiedPgnKey] = useState<string | null>(null);

  React.useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab, subTabSignal]);

  const sym = tournament.currencySymbol || '₹';
  const { standings, cashStandings, prizePool } = useMemo(
    () => computeStandingsAndPrizePool(tournament),
    [tournament]
  );
  const brilliancyLeaderboard = useMemo(
    () => computeBrilliancyLeaderboard(tournament),
    [tournament]
  );
  const isFree = Boolean(
    tournament.isFreeTournament || prizePool.isFreeTournament || prizePool.entryFee === 0
  );
  const effectiveCashOnly = !isFree && cashOnly;

  const playerMap = useMemo(
    () => new Map<string, Player>((tournament.players || []).map((p) => [p.id, p])),
    [tournament.players]
  );

  const allMatches = useMemo(() => Object.values(tournament.matches || {}), [tournament.matches]);
  const pgnExport = useMemo(() => buildAllTournamentPgns(tournament), [tournament]);
  const copyPgnText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedPgnKey(key);
    window.setTimeout(() => setCopiedPgnKey((prev) => (prev === key ? null : prev)), 1600);
  };
  const leagueMatches = useMemo(
    () =>
      allMatches
        .filter((m) => m.stage === 'league' || !m.stage)
        .sort((a, b) => a.round - b.round || a.position - b.position),
    [allMatches]
  );
  const playoffMatches = useMemo(
    () => allMatches.filter((m) => m.stage === 'playoffs').sort((a, b) => a.round - b.round || a.position - b.position),
    [allMatches]
  );
  const leagueLegs = useMemo(
    () => Array.from(new Set(leagueMatches.map((m) => m.leg || 1))).sort((a, b) => a - b),
    [leagueMatches]
  );

  // Map each league match to its 1-based round number within its leg (uses m.legRound when present, falls back for legacy schedules)
  const legRoundMeta = useMemo(() => {
    const byMatchId = new Map<string, number>();
    const roundsByLeg = new Map<number, number[]>();
    const uniqueAllLegRounds = new Set<number>();
    for (const legNum of leagueLegs) {
      const legGames = leagueMatches.filter((m) => (m.leg || 1) === legNum);
      const uniqueRounds = Array.from(new Set(legGames.map((m) => m.round))).sort((a, b) => a - b);
      const fallbackMap = new Map<number, number>(uniqueRounds.map((r, i) => [r, i + 1]));
      const legRdSet = new Set<number>();
      for (const m of legGames) {
        const lr = m.legRound ?? fallbackMap.get(m.round) ?? m.round;
        byMatchId.set(m.id, lr);
        legRdSet.add(lr);
        uniqueAllLegRounds.add(lr);
      }
      roundsByLeg.set(legNum, Array.from(legRdSet).sort((a, b) => a - b));
    }
    return {
      byMatchId,
      roundsByLeg,
      allLegRounds: Array.from(uniqueAllLegRounds).sort((a, b) => a - b),
    };
  }, [leagueMatches, leagueLegs]);

  const effectiveLeagueView: 'matchup' | 'round' =
    leagueViewChoice === 'auto'
      ? leagueMatches.length > 0 && leagueLegs.length > 1
        ? 'matchup'
        : 'round'
      : leagueViewChoice;

  const activeLegRounds = useMemo(
    () =>
      legFilter === 'all'
        ? legRoundMeta.allLegRounds
        : legRoundMeta.roundsByLeg.get(legFilter) || [],
    [legFilter, legRoundMeta]
  );

  const rrLegs = (tournament.roundRobinLegs || (leagueLegs.length > 0 ? Math.min(3, leagueLegs.length) : 1)) as 1 | 2 | 3;
  const formatSummary = useMemo(
    () =>
      computeFormatSummary({
        playerCount: tournament.players?.length || 0,
        legs: rrLegs,
        includeThirdPlace: tournament.includeThirdPlace ?? true,
        semiBestOf: 3,
        finalBestOf: 5,
        thirdBestOf: 1,
      }),
    [tournament.players?.length, rrLegs, tournament.includeThirdPlace]
  );

  // Reset stale filters if the Host rebuilds the schedule (e.g. 3x -> 1x)
  React.useEffect(() => {
    if (legFilter !== 'all' && !(leagueLegs as number[]).includes(legFilter)) setLegFilter('all');
    if (legRoundFilter !== 'all' && !activeLegRounds.includes(legRoundFilter)) setLegRoundFilter('all');
  }, [leagueLegs, activeLegRounds, legFilter, legRoundFilter]);

  const matchesPlayerAndStatus = (m: MatchGame): boolean => {
    if (playerFilter === 'me' && currentPlayerId) {
      if (m.whiteId !== currentPlayerId && m.blackId !== currentPlayerId) return false;
    } else if (playerFilter !== 'all' && playerFilter !== 'me') {
      if (m.whiteId !== playerFilter && m.blackId !== playerFilter) return false;
    }
    if (statusFilter === 'upcoming' && m.status !== 'pending' && m.status !== 'waiting') return false;
    if (statusFilter === 'live' && m.status !== 'live' && m.status !== 'paused') return false;
    if (statusFilter === 'finished' && m.status !== 'finished') return false;
    return true;
  };

  const filteredLeague = leagueMatches.filter((m) => {
    if (legFilter !== 'all' && (m.leg || 1) !== legFilter) return false;
    const lr = legRoundMeta.byMatchId.get(m.id) ?? m.legRound ?? m.round;
    if (legRoundFilter !== 'all' && lr !== legRoundFilter) return false;
    return matchesPlayerAndStatus(m);
  });

  const leagueFinishedCount = leagueMatches.filter((m) => m.status === 'finished').length;
  const leagueLiveCount = leagueMatches.filter((m) => m.status === 'live' || m.status === 'paused').length;
  const leaguePendingCount = leagueMatches.length - leagueFinishedCount - leagueLiveCount;
  const leagueProgressPct =
    leagueMatches.length > 0 ? Math.round((leagueFinishedCount / leagueMatches.length) * 100) : 0;

  const matchupGroups = useMemo(() => {
    const groups = new Map<string, { key: string; playerAId: string | null; playerBId: string | null; games: MatchGame[] }>();
    for (const m of leagueMatches) {
      if (!matchesPlayerAndStatus(m)) continue;
      const key =
        m.whiteId && m.blackId ? getLeaguePairKey(m.whiteId, m.blackId) : m.id;
      const existing = groups.get(key);
      if (existing) {
        existing.games.push(m);
      } else {
        let playerAId = m.whiteId;
        let playerBId = m.blackId;
        if (m.whiteId && m.blackId) {
          const pW = playerMap.get(m.whiteId);
          const pB = playerMap.get(m.blackId);
          if (pW && pB && pW.seed > pB.seed) {
            playerAId = m.blackId;
            playerBId = m.whiteId;
          } else if (m.whiteId > m.blackId && !(pW && pB && pW.seed < pB.seed)) {
            playerAId = m.blackId;
            playerBId = m.whiteId;
          }
        }
        groups.set(key, { key, playerAId, playerBId, games: [m] });
      }
    }
    return Array.from(groups.values())
      .map((g) => ({
        ...g,
        games: [...g.games].sort(
          (a, b) => (a.leg || 1) - (b.leg || 1) || a.round - b.round || a.position - b.position
        ),
      }))
      .sort((a, b) => {
        const seedA1 = (a.playerAId && playerMap.get(a.playerAId)?.seed) || 999;
        const seedB1 = (b.playerAId && playerMap.get(b.playerAId)?.seed) || 999;
        if (seedA1 !== seedB1) return seedA1 - seedB1;
        const seedA2 = (a.playerBId && playerMap.get(a.playerBId)?.seed) || 999;
        const seedB2 = (b.playerBId && playerMap.get(b.playerBId)?.seed) || 999;
        return seedA2 - seedB2;
      });
  }, [leagueMatches, playerMap, playerFilter, statusFilter, currentPlayerId]);

  const shownRows = effectiveCashOnly ? cashStandings : standings;

  const champion = tournament.championId ? playerMap.get(tournament.championId) : undefined;
  const runnerUp = tournament.runnerUpId ? playerMap.get(tournament.runnerUpId) : undefined;
  const thirdPlace = tournament.thirdPlaceId ? playerMap.get(tournament.thirdPlaceId) : undefined;
  const brilliancyWinner = tournament.brilliancyWinnerId
    ? playerMap.get(tournament.brilliancyWinnerId)
    : undefined;
  const brilliancyWinnerSan = useMemo(() => {
    if (!brilliancyWinner) return undefined;
    const byId = tournament.brilliancyWinnerAwardId
      ? brilliancyLeaderboard.allAwards.find((item) => item.award.id === tournament.brilliancyWinnerAwardId)
      : undefined;
    if (byId) return byId.award.san;
    return brilliancyLeaderboard.allAwards.find((item) => item.award.playerId === brilliancyWinner.id)?.award.san;
  }, [brilliancyWinner, tournament.brilliancyWinnerAwardId, brilliancyLeaderboard.allAwards]);

  const renderMatchCard = (m: MatchGame) => {
    const wp = m.whiteId ? playerMap.get(m.whiteId) : undefined;
    const bp = m.blackId ? playerMap.get(m.blackId) : undefined;
    const isMyMatch = Boolean(currentPlayerId && (m.whiteId === currentPlayerId || m.blackId === currentPlayerId));
    const isLive = m.status === 'live';
    const isDone = m.status === 'finished';

    return (
      <div
        key={m.id}
        className={`rounded-xl border p-3.5 transition ${
          isLive
            ? 'border-emerald-500/60 bg-[#14201c]'
            : isMyMatch && !isDone
            ? 'border-sky-500/50 bg-[#141c29]'
            : 'border-white/8 bg-[#131720] hover:border-white/15'
        }`}
      >
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-[10px]">
          <div className="flex items-center gap-1.5">
            <span className="font-bold uppercase tracking-wider text-slate-400">
              {m.stage === 'playoffs'
                ? m.roundName
                : `Leg ${m.leg || 1} • Rd ${legRoundMeta.byMatchId.get(m.id) ?? m.legRound ?? m.round}`}
            </span>
            {isLive && (
              <span className="inline-flex items-center gap-1 rounded bg-red-600 px-1.5 py-0.5 font-extrabold uppercase text-white">
                <span className="animate-pulse-soft h-1.5 w-1.5 rounded-full bg-white" /> Live
              </span>
            )}
            {m.status === 'paused' && (
              <span className="rounded bg-amber-500 px-1.5 py-0.5 font-extrabold uppercase text-slate-950">
                Paused
              </span>
            )}
            {m.status === 'waiting' && (
              m.whiteReady && m.blackReady ? (
                <span className="rounded bg-emerald-500 px-1.5 py-0.5 font-extrabold uppercase text-slate-950 shadow-[0_0_10px_rgba(16,185,129,0.5)]">
                  Both Ready
                </span>
              ) : (
                <span className="rounded bg-sky-600 px-1.5 py-0.5 font-bold uppercase text-white">
                  Check-In
                </span>
              )
            )}
            {isDone && (
              <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono-tabular font-bold text-emerald-300">
                {m.resultText || 'Final'}
              </span>
            )}
          </div>
          <span className="font-mono-tabular inline-flex items-center gap-1 text-slate-400">
            <Clock className="h-3 w-3" />
            {m.oddsLabel || m.timeControl?.label || '10+3'}
          </span>
        </div>

        {(m.scheduledLabel || !isDone) && (
          <div className={`mb-2 inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold ${
            m.scheduledLabel ? 'bg-sky-500/15 text-sky-300' : 'bg-white/5 text-slate-500'
          }`}>
            <Calendar className="h-2.5 w-2.5" />
            {m.scheduledLabel || 'Time TBD (coordinate with Host)'}
          </div>
        )}

        <div className="space-y-1.5">
          {[
            { p: wp, side: 'w' as const, isWin: isDone && m.winnerId === m.whiteId && Boolean(m.whiteId) },
            { p: bp, side: 'b' as const, isWin: isDone && m.winnerId === m.blackId && Boolean(m.blackId) },
          ].map(({ p, side, isWin }) => (
            <div
              key={side}
              className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 ${
                isWin ? 'bg-emerald-500/15 ring-1 ring-emerald-500/40' : 'bg-[#181d27]'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={`h-2.5 w-2.5 shrink-0 rounded-[2px] border ${
                    side === 'w' ? 'border-slate-500 bg-slate-100' : 'border-slate-500 bg-slate-900'
                  }`}
                />
                {p ? (
                  <>
                    <span className="truncate text-xs font-bold text-white">{p.name}</span>
                    <span className="font-mono-tabular text-[10px] text-slate-400">{p.elo}</span>
                    {!isFree && <EntryTierBadge tier={p.entryTier} compact />}
                    <DisciplineBadge status={p.disciplineStatus} />
                  </>
                ) : (
                  <span className="text-xs italic text-slate-500">TBD</span>
                )}
              </div>
              {isWin && <Crown className="h-3.5 w-3.5 shrink-0 text-[#f5b82e]" />}
            </div>
          ))}
        </div>

        {m.brilliantAward && (
          <div className="mt-2 flex items-center gap-1.5 rounded-lg bg-teal-500/15 px-2.5 py-1 text-[10px] font-semibold text-teal-300">
            <Sparkles className="h-3 w-3" />
            Brilliant ★: {m.brilliantAward.playerName} — {m.brilliantAward.san}
          </div>
        )}

        {wp && bp && (
          <div className="mt-2.5 flex gap-1.5">
            {isMyMatch && !isDone && (
              <button
                type="button"
                onClick={() => onOpenMatch(m.id)}
                className="btn-chess-primary flex flex-1 items-center justify-center gap-1.5 py-1.5 text-xs"
              >
                <Swords className="h-3.5 w-3.5" />
                {isLive ? 'Rejoin Match' : 'Enter Match'}
              </button>
            )}
            {(!isMyMatch || isDone) && !isDone && (
              <button
                type="button"
                onClick={() => onOpenMatch(m.id)}
                className="btn-chess-secondary flex flex-1 items-center justify-center gap-1.5 py-1.5 text-xs"
              >
                {isLive ? <Eye className="h-3.5 w-3.5 text-emerald-400" /> : <Play className="h-3.5 w-3.5" />}
                {isLive ? 'Watch Live' : isHost ? 'Control Match' : 'Match Room'}
              </button>
            )}
            {isDone && (m.moves || []).length > 0 && (
              <button
                type="button"
                onClick={() => onReviewMatch(m.id)}
                className="btn-chess-primary flex flex-1 items-center justify-center gap-1.5 py-1.5 text-xs"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Game Review
              </button>
            )}
            {isDone && (m.moves || []).length > 0 && (
              <button
                type="button"
                onClick={() => copyPgnText(m.id, buildCleanMatchPgn(m, tournament))}
                className="btn-chess-secondary px-2.5 py-1.5 text-xs"
                title="Copy PGN for En Croissant / Stockfish"
              >
                {copiedPgnKey === m.id ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            )}
            {isDone && (
              <button
                type="button"
                onClick={() => onOpenMatch(m.id)}
                className="btn-chess-secondary px-2.5 py-1.5 text-xs"
                title="Inspect match"
              >
                <Eye className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Champion Podium */}
      {champion && (
        <div className="overflow-hidden rounded-2xl border border-[#f5b82e]/45 bg-gradient-to-r from-[#2c2310] via-[#1c1a16] to-[#2c2310] p-6 shadow-2xl">
          <div className="flex flex-col items-center justify-between gap-4 sm:flex-row">
            <div className="flex items-center gap-4">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#f5b82e]/20 text-[#fcd34d] ring-2 ring-[#f5b82e]/50">
                <Crown className="h-8 w-8" />
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-widest text-[#fcd34d]">
                  Overall Champion — {tournament.name}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-2xl font-black text-white">
                  <span>{champion.name}</span>
                  {!isFree && <EntryTierBadge tier={champion.entryTier} />}
                </div>
                <div className="mt-1 flex flex-wrap gap-3 text-xs text-slate-300">
                  {runnerUp && <span>Runner-Up: {runnerUp.name}</span>}
                  {thirdPlace && <span>3rd Place: {thirdPlace.name}</span>}
                  {brilliancyWinner && (
                    <span className="text-teal-300">
                      Brilliant ★: {brilliancyWinner.name}
                      {brilliancyWinnerSan ? ` — ${brilliancyWinnerSan}` : ''}
                      {!isFree && tournament.brilliancyPrizeAmount > 0 ? ` (${sym}${tournament.brilliancyPrizeAmount})` : ''}
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div
              className={`rounded-xl border px-4 py-3 text-center ${
                isFree
                  ? 'border-emerald-500/35 bg-emerald-500/10'
                  : 'border-[#f5b82e]/30 bg-black/35'
              }`}
            >
              <div
                className={`text-[10px] font-bold uppercase tracking-wider ${
                  isFree ? 'text-emerald-300' : 'text-[#fcd34d]'
                }`}
              >
                {isFree ? 'Tournament Entry' : `Cash Pool (${prizePool.totalPaidCount} Paid)`}
              </div>
              <div className="font-mono-tabular text-2xl font-black text-white">
                {isFree ? 'FREE' : `${sym}${prizePool.totalPool}`}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/8 bg-[#181d27] p-2">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'table' as const, label: 'Standings Table', icon: Trophy },
            { id: 'league' as const, label: `Schedule & Fixtures (${leagueMatches.length})`, icon: Calendar },
            { id: 'playoffs' as const, label: `Top 4 Playoffs (${playoffMatches.length})`, icon: Crown },
          ].map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                  active
                    ? 'bg-emerald-500 text-white shadow'
                    : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {subTab === 'table' && !isFree && (
          <div className="inline-flex rounded-xl border border-white/10 bg-[#0e1117] p-1 text-xs font-bold">
            <button
              type="button"
              onClick={() => setCashOnly(false)}
              className={`cursor-pointer rounded-lg px-3 py-1.5 transition ${
                !cashOnly ? 'bg-[#202634] text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              All Players ({standings.length})
            </button>
            <button
              type="button"
              onClick={() => setCashOnly(true)}
              className={`cursor-pointer rounded-lg px-3 py-1.5 transition ${
                cashOnly ? 'bg-[#f5b82e]/20 text-[#fcd34d]' : 'text-slate-400 hover:text-white'
              }`}
            >
              Cash Standings ({cashStandings.length})
            </button>
          </div>
        )}
      </div>

      {/* 1. STANDINGS TABLE */}
      {subTab === 'table' && (
        <div className="space-y-5">
          <div className="surface-card overflow-hidden">
            {shownRows.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                <Users className="mb-3 h-9 w-9 text-slate-500" />
                <h3 className="text-sm font-bold text-white">
                  {effectiveCashOnly
                    ? 'No Paid players registered yet'
                    : 'Waiting for players to sync from Google Sheet'}
                </h3>
                <p className="mt-1 text-xs text-slate-400">
                  {effectiveCashOnly
                    ? `Toggle a player to PAID (${sym}${tournament.entryFeePaid}) in Host Panel after verifying UPI payment.`
                    : isFree
                    ? 'Standings, equal chess points (1 / 0.5 / 0), and Top 4 playoff seeds appear automatically.'
                    : 'Standings, equal chess points (1 / 0.5 / 0), and projected roll-down cash payouts appear automatically.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className={`w-full ${isFree ? 'min-w-[700px]' : 'min-w-[820px]'} text-left text-xs`}>
                  <thead className="border-b border-white/8 bg-[#131720] text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-4 py-3">{effectiveCashOnly ? 'Cash Rank' : 'Rank'}</th>
                      <th className="px-4 py-3">Player</th>
                      <th className="px-4 py-3">Class</th>
                      <th className="px-4 py-3 text-right">Elo</th>
                      <th className="px-4 py-3 text-center">W / D / L</th>
                      <th
                        className="px-4 py-3 text-right"
                        title="Separate honor count — does NOT add to match points"
                      >
                        Brilliant ★
                      </th>
                      <th className="px-4 py-3 text-right">Points</th>
                      <th className="px-4 py-3 text-right">SB</th>
                      {!isFree && <th className="px-4 py-3 text-right">Projected Payout</th>}
                      <th className="px-4 py-3">Trust</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {shownRows.map((row) => {
                      const top4 = !effectiveCashOnly && row.playoffSeed !== null && row.playoffSeed <= 4;
                      return (
                        <tr
                          key={row.player.id}
                          className={`transition hover:bg-white/[0.03] ${
                            row.isDisqualified
                              ? 'bg-red-950/20 opacity-75'
                              : row.isWithdrawn
                              ? 'bg-slate-800/25 opacity-70'
                              : top4
                              ? 'bg-emerald-950/15'
                              : ''
                          }`}
                        >
                          <td className="font-mono-tabular px-4 py-3 font-black text-white">
                            {row.isDisqualified ? (
                              <span className="text-red-400">DQ</span>
                            ) : row.isWithdrawn ? (
                              <span className="text-slate-400">WD</span>
                            ) : effectiveCashOnly ? (
                              `#${row.paidRank ?? '-'}`
                            ) : (
                              <span className="inline-flex items-center gap-1.5">
                                <span>#{row.rank}</span>
                                {top4 && (
                                  <span className="rounded bg-emerald-500/20 px-1 py-0.5 text-[9px] font-bold text-emerald-300">
                                    Q
                                  </span>
                                )}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2.5">
                              <PlayerAvatar player={row.player} size="sm" />
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`font-bold ${
                                    row.isDisqualified
                                      ? 'line-through text-red-300'
                                      : row.isWithdrawn
                                      ? 'text-slate-300'
                                      : 'text-white'
                                  }`}
                                >
                                  {row.player.name}
                                </span>
                                {!isFree && <EntryTierBadge tier={row.player.entryTier} compact />}
                                <DisciplineBadge status={row.player.disciplineStatus} />
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-slate-300">{row.player.className}</td>
                          <td className="font-mono-tabular px-4 py-3 text-right font-semibold text-slate-200">
                            {row.player.elo}
                          </td>
                          <td className="font-mono-tabular px-4 py-3 text-center text-slate-300">
                            {row.wins}/{row.draws}/{row.losses}
                          </td>
                          <td
                            className="font-mono-tabular px-4 py-3 text-right text-teal-300"
                            title="Separate honor count — does NOT add to match points"
                          >
                            {row.brilliancyBonus > 0 ? `★ ${row.brilliancyBonus}` : '—'}
                          </td>
                          <td
                            className={`font-mono-tabular px-4 py-3 text-right text-sm font-black ${
                              row.isDisqualified ? 'text-slate-500' : 'text-emerald-300'
                            }`}
                          >
                            {row.isDisqualified ? '0.0' : row.totalPoints.toFixed(1)}
                          </td>
                          <td className="font-mono-tabular px-4 py-3 text-right text-slate-400">
                            {row.tiebreakSB.toFixed(1)}
                          </td>
                          {!isFree && (
                            <td className="font-mono-tabular px-4 py-3 text-right font-bold">
                              {row.isDisqualified ? (
                                <span className="text-red-400">{sym}0 (DQ)</span>
                              ) : row.player.entryTier === 'PAID' ? (
                                <span className="inline-flex items-center gap-1 text-[#fcd34d]">
                                  <Coins className="h-3 w-3" />
                                  {sym}{row.projectedPayout ?? 0}
                                </span>
                              ) : (
                                <span className="text-slate-400">Title Only</span>
                              )}
                            </td>
                          )}
                          <td className="px-4 py-3">
                            <TrustBadge trust={row.trust} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <div className="border-t border-white/8 bg-[#131720]/70 px-4 py-3 text-[11px] text-slate-400">
              <strong className="text-slate-200">Equal Standard Scoring:</strong>{' '}
              Win = 1.0 • Draw = 0.5 • Loss = 0.0 (same for all players regardless of Elo). Brilliant ★ awards are tracked separately and do NOT add to match points.
            </div>
          </div>

          {/* Separate Brilliant Move Honors Card & Table */}
          <div className="surface-card overflow-hidden">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-white/8 px-5 py-4">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-extrabold text-white sm:text-base">
                  <Sparkles className="h-4 w-4 text-teal-400" />
                  Brilliant Move Honors
                </h3>
                <p className="mt-0.5 text-xs text-slate-400">
                  Stockfish-verified tactical brilliancies awarded by the Host. Listed separately so they never stack with league points.
                </p>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-teal-400/35 bg-teal-500/10 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-teal-300">
                Separate from Match Points
              </span>
            </div>

            {brilliancyLeaderboard.rows.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
                <Sparkles className="mb-2 h-7 w-7 text-teal-500/50" />
                <p className="text-xs text-slate-400">
                  No Brilliant Moves awarded yet — the Host can award Stockfish-verified moves inside Game Review.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[600px] text-left text-xs">
                  <thead className="border-b border-white/8 bg-[#131720] text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-4 py-3">#</th>
                      <th className="px-4 py-3">Player</th>
                      <th className="px-4 py-3 text-center">Awards</th>
                      <th className="px-4 py-3">Highlighted Move(s)</th>
                      <th className="px-4 py-3 text-right">Honor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {brilliancyLeaderboard.rows.map((bRow) => (
                      <tr
                        key={bRow.player.id}
                        className={`transition hover:bg-white/[0.03] ${
                          bRow.isCrownedWinner ? 'bg-teal-950/20' : ''
                        }`}
                      >
                        <td className="font-mono-tabular px-4 py-3 font-black text-white">
                          #{bRow.rank}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <PlayerAvatar player={bRow.player} size="sm" />
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-white">{bRow.player.name}</span>
                              {!isFree && <EntryTierBadge tier={bRow.player.entryTier} compact />}
                              <DisciplineBadge status={bRow.player.disciplineStatus} />
                            </div>
                          </div>
                        </td>
                        <td className="font-mono-tabular px-4 py-3 text-center font-bold text-teal-300">
                          ★ {bRow.count}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1.5">
                            {bRow.awards.map((item) => (
                              <span
                                key={item.award.id}
                                className="inline-flex items-center gap-1 rounded-md border border-teal-500/25 bg-teal-500/10 px-2 py-0.5 font-mono-tabular text-[11px] font-semibold text-teal-200"
                              >
                                <span>{item.award.san}</span>
                                {item.roundName && (
                                  <span className="font-sans text-[10px] font-normal text-teal-300/75">
                                    • {item.roundName}
                                  </span>
                                )}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {bRow.isCrownedWinner ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[#f5b82e]/45 bg-[#f5b82e]/15 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#fcd34d]">
                              Crowned Winner ★
                            </span>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. ROUND-ROBIN LEAGUE FIXTURES */}
      {subTab === 'league' && (
        <div className="space-y-4">
          {/* Format & Games Breakdown Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#131720] px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-300">
              {formatSummary.playerCount >= 2 ? (
                <>
                  <strong className="text-white">{formatSummary.playerCount} Players</strong>
                  <span className="text-slate-600">•</span>
                  <span>{formatSummary.opponentsPerPlayer} opponents each</span>
                  <span className="text-slate-600">•</span>
                  <span>{formatSummary.gamesPerPair} {formatSummary.gamesPerPair === 1 ? 'game' : 'games'}/pair</span>
                  <span className="text-slate-600">•</span>
                  <span className="text-emerald-300 font-semibold">{formatSummary.leagueGamesPerPlayer} league games/player</span>
                  <span className="text-slate-600">•</span>
                  <span className="font-semibold text-white">{formatSummary.totalLeagueGames} total league games</span>
                  <span className="text-slate-600">•</span>
                </>
              ) : (
                <>
                  <strong className="text-white">{rrLegs}× Round-Robin</strong>
                  <span className="text-slate-600">•</span>
                </>
              )}
              <span className="font-mono-tabular font-bold text-[#fcd34d]">Rapid 10+3</span>
            </div>

            {leagueMatches.length > 0 && (
              <div className="inline-flex rounded-lg border border-white/10 bg-[#0e1117] p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setLeagueViewChoice('matchup')}
                  className={`cursor-pointer rounded-md px-2.5 py-1 transition ${
                    effectiveLeagueView === 'matchup'
                      ? 'bg-emerald-500 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  By Matchup ({rrLegs} {rrLegs === 1 ? 'game' : 'games'}/pair)
                </button>
                <button
                  type="button"
                  onClick={() => setLeagueViewChoice('round')}
                  className={`cursor-pointer rounded-md px-2.5 py-1 transition ${
                    effectiveLeagueView === 'round'
                      ? 'bg-emerald-500 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  By Leg / Round
                </button>
              </div>
            )}
          </div>

          {/* Tournament Schedule Progress & Filters */}
          {leagueMatches.length > 0 && (
            <div className="space-y-3 rounded-xl border border-white/8 bg-[#131720] px-4 py-3 text-xs">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="flex items-center gap-1.5 font-bold text-slate-200">
                    <Calendar className="h-3.5 w-3.5 text-sky-400" />
                    League Schedule Progress ({tournament.datesLabel})
                  </span>
                  <span className="font-mono-tabular text-slate-300">
                    <strong className="text-emerald-300">{leagueFinishedCount}</strong> done •{' '}
                    <strong className="text-red-300">{leagueLiveCount}</strong> live •{' '}
                    <strong className="text-slate-200">{leaguePendingCount}</strong> upcoming ({leagueProgressPct}%)
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all"
                    style={{ width: `${Math.min(100, leagueProgressPct)}%` }}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/5 pt-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-slate-400">
                    <Filter className="h-3 w-3" /> Player:
                  </span>
                  <select
                    value={playerFilter}
                    onChange={(e) => setPlayerFilter(e.target.value)}
                    className="rounded-lg border border-white/12 bg-[#0e1117] px-2.5 py-1 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="all">All Players</option>
                    {currentPlayerId && <option value="me">My Matches Only</option>}
                    {(tournament.players || [])
                      .slice()
                      .sort((a, b) => a.seed - b.seed || a.name.localeCompare(b.name))
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.elo})
                        </option>
                      ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {([
                    { id: 'all' as const, label: 'All' },
                    { id: 'upcoming' as const, label: 'Upcoming' },
                    { id: 'live' as const, label: 'Live' },
                    { id: 'finished' as const, label: 'Finished' },
                  ]).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setStatusFilter(st.id)}
                      className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-bold transition ${
                        statusFilter === st.id
                          ? 'bg-emerald-500 text-white'
                          : 'bg-[#181d27] text-slate-400 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                  {pgnExport.gameCount > 0 && (
                    <>
                      <span className="mx-0.5 hidden h-4 w-px bg-white/10 sm:inline-block" />
                      <button
                        type="button"
                        onClick={() => copyPgnText('__all__', pgnExport.text)}
                        className="btn-chess-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
                        title="Copy all played games as En Croissant–ready multi-game PGN"
                      >
                        {copiedPgnKey === '__all__' ? (
                          <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        {copiedPgnKey === '__all__' ? 'Copied All!' : `Copy All PGNs (${pgnExport.gameCount})`}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadTextFile(
                            `${(tournament.code || 'NYCA27').replace(/[^a-zA-Z0-9_-]/g, '_')}_All_Games.pgn`,
                            pgnExport.text
                          )
                        }
                        className="btn-chess-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
                        title="Download single .pgn file with all played games for En Croissant / Stockfish"
                      >
                        <Download className="h-3 w-3" />
                        .pgn
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {leagueMatches.length === 0 ? (
            <div className="surface-card p-12 text-center">
              <Swords className="mx-auto mb-2.5 h-8 w-8 text-slate-500" />
              <div className="text-sm font-bold text-white">No League fixtures generated yet</div>
              <p className="mt-1 text-xs text-slate-400">
                Once players are synced, the Host can generate the {rrLegs}× Round-Robin schedule ({rrLegs} {rrLegs === 1 ? 'game' : 'games'} per pair) in Host Panel.
              </p>
            </div>
          ) : effectiveLeagueView === 'matchup' ? (
            matchupGroups.length === 0 ? (
              <div className="surface-card p-8 text-center text-xs text-slate-400">
                No matchups match the selected player or status filter.
              </div>
            ) : (
            <div className="space-y-3">
              {matchupGroups.map((grp) => {
                const pA = grp.playerAId ? playerMap.get(grp.playerAId) : undefined;
                const pB = grp.playerBId ? playerMap.get(grp.playerBId) : undefined;
                const completedCount = grp.games.filter((g) => g.status === 'finished').length;
                let scoreA = 0;
                let scoreB = 0;
                for (const g of grp.games) {
                  if (g.status !== 'finished') continue;
                  if (g.winnerId === grp.playerAId) scoreA += 1;
                  else if (g.winnerId === grp.playerBId) scoreB += 1;
                  else {
                    scoreA += 0.5;
                    scoreB += 0.5;
                  }
                }
                const hasMyGame = Boolean(
                  currentPlayerId && (grp.playerAId === currentPlayerId || grp.playerBId === currentPlayerId)
                );

                return (
                  <div
                    key={grp.key}
                    className={`rounded-2xl border p-3.5 ${
                      hasMyGame
                        ? 'border-sky-500/40 bg-[#141c29]'
                        : 'border-white/8 bg-[#131720]'
                    }`}
                  >
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-2.5">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-extrabold text-white">
                        <span className="inline-flex items-center gap-1.5">
                          {pA ? (
                            <>
                              <span>{pA.name}</span>
                              <span className="font-mono-tabular text-[11px] font-semibold text-slate-400">({pA.elo})</span>
                              {!isFree && <EntryTierBadge tier={pA.entryTier} compact />}
                              <DisciplineBadge status={pA.disciplineStatus} />
                            </>
                          ) : (
                            <span className="italic text-slate-500">TBD</span>
                          )}
                        </span>
                        <span className="text-xs font-semibold text-slate-500">vs</span>
                        <span className="inline-flex items-center gap-1.5">
                          {pB ? (
                            <>
                              <span>{pB.name}</span>
                              <span className="font-mono-tabular text-[11px] font-semibold text-slate-400">({pB.elo})</span>
                              {!isFree && <EntryTierBadge tier={pB.entryTier} compact />}
                              <DisciplineBadge status={pB.disciplineStatus} />
                            </>
                          ) : (
                            <span className="italic text-slate-500">TBD</span>
                          )}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-tabular">
                        <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-bold text-emerald-300">
                          {completedCount > 0 ? `${scoreA.toFixed(1)} – ${scoreB.toFixed(1)}` : `0/${grp.games.length} played`}
                        </span>
                        {completedCount > 0 && (
                          <span className="text-[10px] text-slate-400">{completedCount}/{grp.games.length} done</span>
                        )}
                      </div>
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                      {grp.games.map((m, idx) => {
                        const wp = m.whiteId ? playerMap.get(m.whiteId) : undefined;
                        const bp = m.blackId ? playerMap.get(m.blackId) : undefined;
                        const isMyMatch = Boolean(
                          currentPlayerId && (m.whiteId === currentPlayerId || m.blackId === currentPlayerId)
                        );
                        const isLive = m.status === 'live';
                        const isDone = m.status === 'finished';
                        const legNum = m.leg || 1;
                        const legRd = legRoundMeta.byMatchId.get(m.id) ?? m.legRound ?? m.round;
                        return (
                          <div
                            key={m.id}
                            className={`rounded-xl border p-3 transition ${
                              isLive
                                ? 'border-emerald-500/60 bg-[#14201c]'
                                : isDone
                                ? 'border-white/8 bg-[#181d27]/80'
                                : 'border-white/8 bg-[#181d27] hover:border-white/15'
                            }`}
                          >
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
                              <div className="flex items-center gap-1.5">
                                <span className="font-extrabold uppercase tracking-wider text-slate-200">
                                  Game {idx + 1}
                                </span>
                                <span className="text-slate-500">• Leg {legNum} Rd {legRd}</span>
                                {isLive && (
                                  <span className="inline-flex items-center gap-1 rounded bg-red-600 px-1.5 py-0.5 font-extrabold uppercase text-white">
                                    <span className="animate-pulse-soft h-1.5 w-1.5 rounded-full bg-white" /> Live
                                  </span>
                                )}
                                {m.status === 'paused' && (
                                  <span className="rounded bg-amber-500 px-1.5 py-0.5 font-extrabold uppercase text-slate-950">
                                    Paused
                                  </span>
                                )}
                                {m.status === 'waiting' && (
                                  m.whiteReady && m.blackReady ? (
                                    <span className="rounded bg-emerald-500 px-1.5 py-0.5 font-extrabold uppercase text-slate-950 shadow-[0_0_10px_rgba(16,185,129,0.5)]">
                                      Both Ready
                                    </span>
                                  ) : (
                                    <span className="rounded bg-sky-600 px-1.5 py-0.5 font-bold uppercase text-white">
                                      Check-In
                                    </span>
                                  )
                                )}
                                {isDone && (
                                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono-tabular font-bold text-emerald-300">
                                    {m.resultText || 'Final'}
                                  </span>
                                )}
                              </div>
                              <span className="font-mono-tabular inline-flex items-center gap-1 text-slate-400">
                                <Clock className="h-3 w-3" />
                                {m.oddsLabel || m.timeControl?.label || '10+3'}
                              </span>
                            </div>

                            {(m.scheduledLabel || !isDone) && (
                              <div className={`mb-1.5 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                m.scheduledLabel ? 'bg-sky-500/15 text-sky-300' : 'bg-white/5 text-slate-500'
                              }`}>
                                <Calendar className="h-2.5 w-2.5" />
                                {m.scheduledLabel || 'Time TBD'}
                              </div>
                            )}

                            <div className="space-y-1 text-[11px]">
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <span className="h-2.5 w-2.5 shrink-0 rounded-[2px] border border-slate-500 bg-slate-100" />
                                  <span className="truncate font-semibold text-white">{wp?.name || 'TBD'}</span>
                                </span>
                                {isDone && m.winnerId === m.whiteId && Boolean(m.whiteId) && (
                                  <Crown className="h-3 w-3 shrink-0 text-[#f5b82e]" />
                                )}
                              </div>
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <span className="h-2.5 w-2.5 shrink-0 rounded-[2px] border border-slate-500 bg-slate-900" />
                                  <span className="truncate font-semibold text-white">{bp?.name || 'TBD'}</span>
                                </span>
                                {isDone && m.winnerId === m.blackId && Boolean(m.blackId) && (
                                  <Crown className="h-3 w-3 shrink-0 text-[#f5b82e]" />
                                )}
                              </div>
                            </div>

                            {m.brilliantAward && (
                              <div className="mt-2 flex items-center gap-1 rounded bg-teal-500/15 px-2 py-0.5 text-[10px] font-semibold text-teal-300">
                                <Sparkles className="h-3 w-3 shrink-0" />
                                <span className="truncate">Brilliant ★: {m.brilliantAward.san}</span>
                              </div>
                            )}

                            {wp && bp && (
                              <div className="mt-2 flex gap-1.5">
                                {!isDone && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenMatch(m.id)}
                                    className={`${isMyMatch ? 'btn-chess-primary' : 'btn-chess-secondary'} flex flex-1 items-center justify-center gap-1 py-1 text-[11px]`}
                                  >
                                    {isMyMatch ? (
                                      <>
                                        <Swords className="h-3 w-3" />
                                        {isLive ? 'Rejoin' : 'Enter'}
                                      </>
                                    ) : (
                                      <>
                                        {isLive ? <Eye className="h-3 w-3 text-emerald-400" /> : <Play className="h-3 w-3" />}
                                        {isLive ? 'Watch' : isHost ? 'Control' : 'Room'}
                                      </>
                                    )}
                                  </button>
                                )}
                                {isDone && (m.moves || []).length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => onReviewMatch(m.id)}
                                    className="btn-chess-primary flex flex-1 items-center justify-center gap-1 py-1 text-[11px]"
                                  >
                                    <Sparkles className="h-3 w-3" /> Review
                                  </button>
                                )}
                                {isDone && (m.moves || []).length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => copyPgnText(m.id, buildCleanMatchPgn(m, tournament))}
                                    className="btn-chess-secondary px-2 py-1 text-[11px]"
                                    title="Copy PGN for En Croissant / Stockfish"
                                  >
                                    {copiedPgnKey === m.id ? (
                                      <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                                    ) : (
                                      <Copy className="h-3 w-3" />
                                    )}
                                  </button>
                                )}
                                {isDone && (m.moves || []).length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => downloadTextFile(getMatchPgnFilename(m, tournament), buildCleanMatchPgn(m, tournament))}
                                    className="btn-chess-secondary px-2 py-1 text-[11px]"
                                    title="Download .pgn file"
                                  >
                                    <Download className="h-3 w-3" />
                                  </button>
                                )}
                                {isDone && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenMatch(m.id)}
                                    className="btn-chess-secondary px-2 py-1 text-[11px]"
                                    title="Inspect match"
                                  >
                                    <Eye className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
            )
          ) : (
            <div className="space-y-4">
              {leagueLegs.length > 1 && (
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => { setLegFilter('all'); setLegRoundFilter('all'); }}
                    className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold ${
                      legFilter === 'all' ? 'bg-emerald-500 text-white' : 'bg-[#181d27] text-slate-300 hover:bg-[#202634]'
                    }`}
                  >
                    All Legs ({leagueMatches.length})
                  </button>
                  {leagueLegs.map((legNum) => (
                    <button
                      key={legNum}
                      type="button"
                      onClick={() => { setLegFilter(legNum); setLegRoundFilter('all'); }}
                      className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold ${
                        legFilter === legNum ? 'bg-emerald-500 text-white' : 'bg-[#181d27] text-slate-300 hover:bg-[#202634]'
                      }`}
                    >
                      Leg {legNum} ({leagueMatches.filter((m) => (m.leg || 1) === legNum).length})
                    </button>
                  ))}
                </div>
              )}

              {activeLegRounds.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setLegRoundFilter('all')}
                    className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold ${
                      legRoundFilter === 'all' ? 'bg-emerald-500 text-white' : 'bg-[#181d27] text-slate-300 hover:bg-[#202634]'
                    }`}
                  >
                    {legFilter === 'all' && leagueLegs.length > 1 ? 'All Rounds (Per Leg)' : 'All Rounds'}
                  </button>
                  {activeLegRounds.map((lr) => (
                    <button
                      key={lr}
                      type="button"
                      onClick={() => setLegRoundFilter(lr)}
                      className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold ${
                        legRoundFilter === lr ? 'bg-emerald-500 text-white' : 'bg-[#181d27] text-slate-300 hover:bg-[#202634]'
                      }`}
                    >
                      Rd {lr}
                    </button>
                  ))}
                </div>
              )}

              {filteredLeague.length === 0 ? (
                <div className="surface-card p-8 text-center text-xs text-slate-400">
                  No fixtures match the selected leg/round filter.
                </div>
              ) : legFilter === 'all' && leagueLegs.length > 1 ? (
                <div className="space-y-5">
                  {leagueLegs.map((legNum) => {
                    const legGames = filteredLeague.filter((m) => (m.leg || 1) === legNum);
                    if (legGames.length === 0) return null;
                    return (
                      <div key={legNum} className="space-y-2.5">
                        <div className="flex items-center justify-between border-b border-white/8 pb-1.5">
                          <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-300">
                            Leg {legNum}
                          </span>
                          <span className="font-mono-tabular text-[11px] text-slate-400">
                            {legGames.length} {legGames.length === 1 ? 'game' : 'games'}
                            {legRoundFilter !== 'all' ? ` • Rd ${legRoundFilter}` : ` • ${(legRoundMeta.roundsByLeg.get(legNum) || []).length} rounds`}
                          </span>
                        </div>
                        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                          {legGames.map(renderMatchCard)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                  {filteredLeague.map(renderMatchCard)}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 3. TOP 4 PLAYOFFS (SF Bo3 • Final Bo5) */}
      {subTab === 'playoffs' && (
        <div className="surface-card p-5">
          {playoffMatches.length === 0 ? (
            <div className="py-10 text-center">
              <Crown className="mx-auto mb-2.5 h-9 w-9 text-[#f5b82e]/60" />
              <h3 className="text-base font-bold text-white">Top 4 Playoffs Not Seeded Yet</h3>
              <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">
                {isFree
                  ? `After Stage 1 (${rrLegs}× Round-Robin, 10+3) completes, the Top 4 overall (non-DQ) enter Best-of-3 Semifinals (10+3), a 3rd Place Match (1 game, 10+3), and a Best-of-5 Grand Final (G1–2: 15+10, G3–5: 10+3).`
                  : `After Stage 1 (${rrLegs}× Round-Robin, 10+3) completes, the Top 4 overall (Free or Paid, non-DQ) enter Best-of-3 Semifinals (10+3), a 3rd Place Match (1 game, 10+3), and a Best-of-5 Grand Final (G1–2: 15+10, G3–5: 10+3).`}
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {[
                { sid: 'pf_sf_1', title: 'Semifinal 1 (#1 vs #4)', accent: 'text-slate-200', formatLabel: 'Best of 3 • 10+3' },
                { sid: 'pf_sf_2', title: 'Semifinal 2 (#2 vs #3)', accent: 'text-slate-200', formatLabel: 'Best of 3 • 10+3' },
                { sid: 'pf_final', title: 'Grand Final', accent: 'text-[#fcd34d]', formatLabel: 'Best of 5 • G1–2: 15+10, G3–5: 10+3' },
                { sid: 'pf_third_place', title: '3rd Place Match', accent: 'text-slate-300', formatLabel: '1 game • 10+3' },
              ].map(({ sid, title, accent, formatLabel }) => {
                const s = computePlayoffSeriesSummary(tournament.matches || {}, sid);
                if (!s) return null;
                const pA = s.playerAId ? playerMap.get(s.playerAId) : undefined;
                const pB = s.playerBId ? playerMap.get(s.playerBId) : undefined;
                const winName = s.winnerId ? playerMap.get(s.winnerId)?.name : null;
                return (
                  <div key={sid} className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#131720] px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`text-xs font-extrabold uppercase tracking-wider ${accent}`}>
                          {title}
                        </span>
                        {s.hasTiebreak ? (
                          <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                            {(s.regulationBestOf || s.bestOf) > 1
                              ? `Best of ${s.regulationBestOf || s.bestOf}`
                              : 'Single Match'}{' '}
                            + Tiebreak (Sudden Death)
                          </span>
                        ) : (
                          <span className="rounded bg-white/10 px-2 py-0.5 font-mono-tabular text-[10px] font-bold text-slate-300">
                            {formatLabel}
                            {s.bestOf > 1 ? ` • First to ${s.targetPoints}.0` : ''}
                          </span>
                        )}
                      </div>
                      <div className="font-mono-tabular flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-bold text-white">{pA?.name || 'TBD'}</span>
                        <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-black text-emerald-300">
                          {s.scoreA.toFixed(1)} – {s.scoreB.toFixed(1)}
                        </span>
                        <span className="font-bold text-white">{pB?.name || 'TBD'}</span>
                        {s.clinched && winName && (
                          <span className="rounded border border-[#f5b82e]/40 bg-[#f5b82e]/15 px-2 py-0.5 text-[10px] font-extrabold uppercase text-[#fcd34d]">
                            Winner: {winName}
                          </span>
                        )}
                        {s.isTiedAfterAllGames && (
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="rounded border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-200">
                              Series Tied
                            </span>
                            {isHost && onAddTiebreak && (
                              <button
                                type="button"
                                onClick={() => onAddTiebreak(sid)}
                                className="btn-chess-primary px-2.5 py-1 text-[10px]"
                              >
                                + Add Armageddon Tiebreak
                              </button>
                            )}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                      {s.matches.map((m) => (
                        <div key={m.id} className={s.clinched && m.status === 'pending' && (m.moves || []).length === 0 ? 'opacity-60' : ''}>
                          {renderMatchCard(m)}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
