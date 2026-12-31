import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Coins,
  ExternalLink,
  Lock,
  LogIn,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Swords,
  Trophy,
  Users,
  Wallet,
} from 'lucide-react';
import { ELO_SCORING_TIERS, computeStandingsAndPrizePool, formatPtsDelta } from '../chess/scoring';
import {
  MatchGame,
  ResolvedIdentity,
  Tournament,
  TournamentRuntimeConfig,
} from '../types/tournament';
import { DisciplineBadge, EntryTierBadge, PlayerAvatar, TrustBadge } from './Badges';

interface HubViewProps {
  config: TournamentRuntimeConfig;
  tournament: Tournament | null;
  identity: ResolvedIdentity;
  sheetSyncing?: boolean;
  sheetLastSyncedAt?: number | null;
  sheetSyncError?: string | null;
  onRefreshSheet?: () => void;
  onOpenAuth: () => void;
  onOpenStandings: () => void;
  onOpenMatch: (matchId: string) => void;
  onOpenBots: () => void;
  onOpenReview: () => void;
  onOpenHost?: () => void;
}

function useCountdown(targetIso: string, endIso: string) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const startMs = Date.parse(targetIso) || Date.now();
  const endMs = Date.parse(endIso) || startMs;
  if (now >= endMs) return { phase: 'ended' as const, d: 0, h: 0, m: 0, s: 0 };
  if (now >= startMs) return { phase: 'live' as const, d: 0, h: 0, m: 0, s: 0 };

  const diff = Math.max(0, startMs - now);
  const d = Math.floor(diff / 86_400_000);
  const h = Math.floor((diff % 86_400_000) / 3_600_000);
  const m = Math.floor((diff % 3_600_000) / 60_000);
  const s = Math.floor((diff % 60_000) / 1000);
  return { phase: 'upcoming' as const, d, h, m, s };
}

export const HubView: React.FC<HubViewProps> = ({
  config,
  tournament,
  identity,
  sheetSyncing,
  sheetLastSyncedAt,
  sheetSyncError,
  onRefreshSheet,
  onOpenAuth,
  onOpenStandings,
  onOpenMatch,
  onOpenBots,
  onOpenReview,
  onOpenHost,
}) => {
  const countdown = useCountdown(config.startIso, config.endIso);
  const sym = config.currencySymbol || '₹';

  const computed = useMemo(
    () => (tournament ? computeStandingsAndPrizePool(tournament) : null),
    [tournament]
  );

  const standings = computed?.standings || [];
  const isFree = Boolean(
    config.isFreeTournament ||
      tournament?.isFreeTournament ||
      (computed ? computed.prizePool.isFreeTournament : config.entryFeePaid === 0)
  );
  const regOpen = config.registrationOpen === true && tournament?.registrationOpen !== false;

  const pool = computed?.prizePool || {
    isFreeTournament: isFree,
    totalPlayers: 0,
    totalPaidCount: 0,
    eligiblePaidCount: 0,
    dqPaidCount: 0,
    freeCount: 0,
    entryFee: isFree ? 0 : config.entryFeePaid,
    totalPool: 0,
    brilliancyUnlocked: isFree,
    brilliancyPrize: 0,
    brilliancyPaidNeeded: isFree ? 0 : config.brilliancyUnlockPaidCount,
    guaranteedTop5Total: 0,
    refund6PlusTotal: 0,
    profitSurplus: 0,
    firstPaidPayout: 0,
    secondPaidPayout: 0,
    thirdPaidPayout: 0,
    fourthFifthPaidPayout: 0,
    sixthPlusPaidPayout: isFree ? 0 : Math.round(config.entryFeePaid * 0.5),
    payoutsByPlayerId: {},
    paidRankByPlayerId: {},
  };

  const allMatches: MatchGame[] = tournament ? Object.values(tournament.matches || {}) : [];
  const liveMatches = allMatches.filter((m) => m.status === 'live');
  const myActiveMatch = identity.player
    ? allMatches.find(
        (m) =>
          (m.whiteId === identity.player!.id || m.blackId === identity.player!.id) &&
          m.status !== 'finished'
      )
    : undefined;

  const avgElo =
    standings.length > 0
      ? Math.round(standings.reduce((s, r) => s + r.player.elo, 0) / standings.length)
      : 0;

  return (
    <div className="space-y-6">
      {/* Hero Broadcast Banner */}
      <section className="relative overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-[#131a29] via-[#151c27] to-[#11241f] p-5 shadow-2xl sm:p-8">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-emerald-500/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-16 h-64 w-64 rounded-full bg-[#f5b82e]/10 blur-3xl" />

        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#f5b82e]/40 bg-[#f5b82e]/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#fcd34d]">
                <Calendar className="h-3.5 w-3.5" />
                {config.datesLabel}
              </span>
              {isFree && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/45 bg-emerald-500/15 px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  100% Free Entry
                </span>
              )}
              {!regOpen && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-500/15 px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider text-amber-200">
                  <Lock className="h-3.5 w-3.5" />
                  Registration Closed
                </span>
              )}
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                Strict Proctoring
              </span>
              {liveMatches.length > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-red-500/45 bg-red-500/15 px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider text-red-300">
                  <span className="animate-pulse-soft h-2 w-2 rounded-full bg-red-400" />
                  {liveMatches.length} Live Now
                </span>
              )}
            </div>

            <h1 className="text-3xl font-black tracking-tight text-white sm:text-4xl lg:text-5xl">
              {config.name}
            </h1>
            <p className="text-sm leading-relaxed text-slate-300 sm:text-base">
              {isFree ? (
                <>
                  {config.subtitle} • <strong className="text-emerald-300">100% Free Entry ({sym}0)</strong> • Player-Agreed Time Controls • Elo-Weighted Scoring.
                </>
              ) : (
                <>
                  {config.subtitle} • Hybrid <strong className="text-[#fcd34d]">Paid ({sym}{config.entryFeePaid})</strong> &amp;{' '}
                  <strong className="text-slate-200">Free ({sym}0)</strong> Entry • Player-Agreed Time Controls • Elo-Weighted Scoring.
                </>
              )}
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              {!regOpen ? (
                <button
                  type="button"
                  disabled
                  title="Registration is closed and the Google Form is locked."
                  className="inline-flex cursor-not-allowed items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/15 px-5 py-2.5 text-sm font-bold text-amber-200 opacity-90"
                >
                  <Lock className="h-4 w-4" />
                  Registration Closed
                </button>
              ) : config.googleFormUrl ? (
                <a
                  href={config.googleFormUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-chess-gold inline-flex items-center gap-2 px-5 py-2.5 text-sm"
                >
                  Register via Google Form
                  <ExternalLink className="h-4 w-4" />
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  title="Host can configure the Google Form URL in Host Panel → Settings"
                  className="btn-chess-gold inline-flex items-center gap-2 px-5 py-2.5 text-sm opacity-55"
                >
                  Register via Google Form
                  <ExternalLink className="h-4 w-4" />
                </button>
              )}

              {!identity.user ? (
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="btn-chess-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm"
                >
                  <LogIn className="h-4 w-4" />
                  Player / Host Sign In
                </button>
              ) : myActiveMatch ? (
                <button
                  type="button"
                  onClick={() => onOpenMatch(myActiveMatch.id)}
                  className="btn-chess-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm"
                >
                  <Swords className="h-4 w-4" />
                  Enter My Match
                </button>
              ) : identity.role === 'host' && onOpenHost ? (
                <button
                  type="button"
                  onClick={onOpenHost}
                  className="btn-chess-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm"
                >
                  <ShieldCheck className="h-4 w-4" />
                  Open Host Console
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenStandings}
                  className="btn-chess-secondary inline-flex items-center gap-2 px-5 py-2.5 text-sm"
                >
                  <Trophy className="h-4 w-4 text-[#f5b82e]" />
                  View Standings
                </button>
              )}

              <button
                type="button"
                onClick={onOpenStandings}
                className="btn-chess-secondary inline-flex items-center gap-2 px-4 py-2.5 text-sm"
              >
                <Trophy className="h-4 w-4 text-emerald-400" />
                Standings &amp; Playoffs
              </button>
            </div>
          </div>

          {/* Countdown Panel */}
          <div className="shrink-0 rounded-2xl border border-white/10 bg-[#0e1117]/75 p-5 backdrop-blur-md lg:min-w-[290px]">
            <div className="text-[11px] font-bold uppercase tracking-widest text-slate-400">
              {countdown.phase === 'upcoming'
                ? 'Countdown to Opening Round'
                : countdown.phase === 'live'
                ? 'Event Status'
                : 'Tournament Status'}
            </div>
            {countdown.phase === 'upcoming' ? (
              <div className="mt-3 grid grid-cols-4 gap-2 text-center">
                {[
                  { label: 'Days', value: countdown.d },
                  { label: 'Hrs', value: countdown.h },
                  { label: 'Min', value: countdown.m },
                  { label: 'Sec', value: countdown.s },
                ].map((u) => (
                  <div key={u.label} className="rounded-xl border border-white/8 bg-[#181d27] py-2.5">
                    <div className="font-mono-tabular text-2xl font-black text-white">
                      {String(u.value).padStart(2, '0')}
                    </div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      {u.label}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-3 flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                <span className="h-3 w-3 rounded-full bg-emerald-400 animate-pulse-soft" />
                <div className="text-base font-extrabold text-emerald-300">
                  {countdown.phase === 'live' ? 'Tournament Window Active' : 'Tournament Completed'}
                </div>
              </div>
            )}

            <div className="mt-4 flex items-center justify-between border-t border-white/8 pt-3 text-xs">
              <span className="text-slate-400">Time Control</span>
              <span className="font-bold text-emerald-300">
                Player-Agreed (Host Set)
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Announcement Banner: Free Tournament / Registration Closed */}
      {(isFree || !regOpen) && (
        <section className="flex flex-col gap-3 rounded-2xl border border-emerald-400/35 bg-gradient-to-r from-emerald-500/12 via-[#131d1f] to-amber-500/10 p-4 shadow-lg sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-400/35 bg-emerald-500/15 text-emerald-300">
              {isFree ? <CheckCircle2 className="h-5 w-5" /> : <Lock className="h-5 w-5 text-amber-300" />}
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-extrabold text-white sm:text-base">
                  {isFree && !regOpen
                    ? 'Now a 100% Free Tournament — Registration Closed'
                    : isFree
                    ? 'Now a 100% Free Tournament — No Entry Fee'
                    : 'Registration Is Closed'}
                </h2>
                {isFree && (
                  <span className="rounded-md border border-emerald-400/40 bg-emerald-500/20 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-emerald-200">
                    No Payment Needed
                  </span>
                )}
              </div>
              <p className="text-xs leading-relaxed text-slate-300">
                {isFree && !regOpen ? (
                  <>
                    Registration is closed and the Google Form is locked. Because only a small group opted for paid entry,
                    the entry fee has been completely waived — <strong className="text-emerald-200">no payment is required</strong>{' '}
                    (even if you selected Paid on the form). Everyone competes free for the{' '}
                    <strong className="text-white">Overall Champion Title</strong>,{' '}
                    <strong className="text-white">Top 4 Playoffs</strong>, and the{' '}
                    <strong className="text-teal-300">Best Brilliant Move Award (+1.0 pt)</strong>.
                  </>
                ) : isFree ? (
                  <>
                    The entry fee has been waived completely — <strong className="text-emerald-200">no payment is required</strong>.
                    Everyone competes free for the Champion Title, Top 4 Playoffs, and Best Brilliant Move recognition.
                  </>
                ) : (
                  <>
                    Registration is closed and the Google Form is locked. The registered roster below is final.
                  </>
                )}
              </p>
            </div>
          </div>
          {!regOpen && (
            <span className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-xl border border-amber-400/35 bg-amber-500/15 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-200 sm:self-center">
              <Lock className="h-3.5 w-3.5" />
              Form Locked
            </span>
          )}
        </section>
      )}

      {/* Stat Strip */}
      {isFree ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="surface-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-400">
              <span>Entry Fee</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="font-mono-tabular mt-2 text-3xl font-black text-emerald-300">
              FREE
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              {sym}0 • No payment required
            </div>
          </div>

          <div className="surface-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-400">
              <span>Registration</span>
              <Lock className="h-4 w-4 text-amber-300" />
            </div>
            <div className="mt-2 text-3xl font-black text-white">
              {regOpen ? 'Open' : 'Closed'}
            </div>
            <div className="mt-1 text-[11px] text-amber-200/90">
              {regOpen ? 'Accepting responses' : 'Google Form locked'}
            </div>
          </div>

          <div className="surface-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-400">
              <span>Best Brilliancy</span>
              <Sparkles className="h-4 w-4 text-teal-400" />
            </div>
            <div className="font-mono-tabular mt-2 text-3xl font-black text-teal-300">
              +1.0 pt
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              Open to all • Title award
            </div>
          </div>

          <div className="surface-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-400">
              <span>Registered Players</span>
              <Trophy className="h-4 w-4 text-[#f5b82e]" />
            </div>
            <div className="font-mono-tabular mt-2 text-3xl font-black text-white">
              {pool.totalPlayers}
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              {avgElo > 0 ? `Final roster • Avg Elo: ${avgElo}` : 'Awaiting sync'}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="surface-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-400">
              <span>Total Prize Pool</span>
              <Wallet className="h-4 w-4 text-[#f5b82e]" />
            </div>
            <div className="font-mono-tabular mt-2 text-3xl font-black text-[#fcd34d]">
              {sym}{pool.totalPool}
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              {pool.totalPaidCount} Paid × {sym}{pool.entryFee} only
            </div>
          </div>

          <div className="surface-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-400">
              <span>Paid Players</span>
              <Coins className="h-4 w-4 text-[#f5b82e]" />
            </div>
            <div className="font-mono-tabular mt-2 text-3xl font-black text-white">
              {pool.totalPaidCount}
            </div>
            <div className="mt-1 text-[11px] text-[#fcd34d]">
              {pool.dqPaidCount > 0
                ? `${pool.eligiblePaidCount} active • ${pool.dqPaidCount} DQ`
                : 'Eligible for ₹ roll-down'}
            </div>
          </div>

          <div className="surface-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-400">
              <span>Free Players</span>
              <Users className="h-4 w-4 text-slate-300" />
            </div>
            <div className="font-mono-tabular mt-2 text-3xl font-black text-white">
              {pool.freeCount}
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              Compete for Champion Title
            </div>
          </div>

          <div className="surface-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-400">
              <span>Total Registered</span>
              <Trophy className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="font-mono-tabular mt-2 text-3xl font-black text-white">
              {pool.totalPlayers}
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              {avgElo > 0 ? `Avg Elo: ${avgElo}` : 'Awaiting registrations'}
            </div>
          </div>
        </div>
      )}

      {/* Free Titles & Awards OR Paid Prize Pool Roll-Down Breakdown */}
      {isFree ? (
        <section className="surface-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-extrabold text-white">
                <Trophy className="h-5 w-5 text-[#f5b82e]" />
                Free Tournament — Titles &amp; Honors
              </h2>
              <p className="text-xs text-slate-400">
                No entry fees and no cash payouts — everyone plays free for championship titles, playoff glory, and Stockfish-verified awards.
              </p>
            </div>
            <span className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-emerald-300">
              Free Entry • {sym}0
            </span>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {[
              { label: 'Overall Champion', value: 'Title', sub: 'Grand Final Winner', highlight: true },
              { label: 'Runner-Up', value: '2nd Place', sub: 'Grand Final Finalist', highlight: false },
              { label: '3rd Place', value: 'Podium', sub: '3rd Place Match Winner', highlight: false },
              { label: 'Top 4 Playoffs', value: '#1 – #4', sub: 'League Stage Qualifiers', highlight: false },
              { label: 'Best Brilliant Move', value: '+1.0 pt', sub: 'Stockfish Verified', highlight: false },
            ].map((award) => (
              <div
                key={award.label}
                className={`rounded-xl border p-3.5 ${
                  award.highlight
                    ? 'border-[#f5b82e]/45 bg-[#f5b82e]/10'
                    : 'border-white/8 bg-[#131720]'
                }`}
              >
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  {award.label}
                </div>
                <div className={`mt-1 text-2xl font-black ${award.highlight ? 'text-[#fcd34d]' : 'text-white'}`}>
                  {award.value}
                </div>
                <div className="mt-0.5 text-[10px] text-slate-400">{award.sub}</div>
              </div>
            ))}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-500/30 bg-teal-500/10 px-4 py-3 text-xs">
            <div className="flex items-center gap-2.5">
              <Sparkles className="h-4 w-4 shrink-0 text-teal-400" />
              <span className="text-slate-200">
                <strong className="text-teal-300">Best Brilliant Move Award (+1.0 pt)</strong> — Open to{' '}
                <strong>all registered players</strong>, verified via Stockfish Game Review.
              </span>
            </div>
            <span className="rounded-md bg-emerald-500/20 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-300">
              Unlocked
            </span>
          </div>
        </section>
      ) : (
        <section className="surface-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-extrabold text-white">
                <Coins className="h-5 w-5 text-[#f5b82e]" />
                Live Hybrid Prize Pool Breakdown
              </h2>
              <p className="text-xs text-slate-400">
                Community-funded roll-down across Paid ({sym}{pool.entryFee}) finishers only. Free players contribute {sym}0 and remain eligible for Overall Champion &amp; Brilliant Move.
              </p>
            </div>
            <span className="font-mono-tabular rounded-lg border border-[#f5b82e]/30 bg-[#f5b82e]/10 px-3 py-1 text-xs font-bold text-[#fcd34d]">
              Surplus Split Pool: {sym}{pool.profitSurplus}
            </span>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {[
              { label: '1st Paid', amount: pool.firstPaidPayout, sub: `${sym}${pool.entryFee} base + 50% surplus`, highlight: true },
              { label: '2nd Paid', amount: pool.secondPaidPayout, sub: `${sym}${pool.entryFee} base + 30% surplus`, highlight: false },
              { label: '3rd Paid', amount: pool.thirdPaidPayout, sub: `${sym}${pool.entryFee} base + 20% surplus`, highlight: false },
              { label: '4th–5th Paid', amount: pool.fourthFifthPaidPayout, sub: 'Break-even guarantee', highlight: false },
              { label: '6th+ Paid', amount: pool.sixthPlusPaidPayout, sub: '50% entry refund', highlight: false },
            ].map((tier) => (
              <div
                key={tier.label}
                className={`rounded-xl border p-3.5 ${
                  tier.highlight
                    ? 'border-[#f5b82e]/45 bg-[#f5b82e]/10'
                    : 'border-white/8 bg-[#131720]'
                }`}
              >
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  {tier.label}
                </div>
                <div className={`font-mono-tabular mt-1 text-2xl font-black ${tier.highlight ? 'text-[#fcd34d]' : 'text-white'}`}>
                  {sym}{tier.amount}
                </div>
                <div className="mt-0.5 text-[10px] text-slate-400">{tier.sub}</div>
              </div>
            ))}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-500/30 bg-teal-500/10 px-4 py-3 text-xs">
            <div className="flex items-center gap-2.5">
              <Sparkles className="h-4 w-4 shrink-0 text-teal-400" />
              <span className="text-slate-200">
                <strong className="text-teal-300">{sym}{config.brilliancyPrizeAmount} Best Brilliant Move Award</strong> — Open to{' '}
                <strong>ALL players (Free &amp; Paid)</strong>, verified via Stockfish Game Review.
              </span>
            </div>
            {pool.brilliancyUnlocked ? (
              <span className="rounded-md bg-emerald-500/20 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-emerald-300">
                Unlocked
              </span>
            ) : (
              <span className="rounded-md bg-slate-800 px-2.5 py-1 font-mono-tabular text-[10px] font-bold text-slate-300">
                Unlocks at {config.brilliancyUnlockPaidCount}+ Paid ({pool.brilliancyPaidNeeded} more)
              </span>
            )}
          </div>
        </section>
      )}

      {/* Format & Elo-Weighted Scoring System */}
      <section className="surface-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-extrabold text-white">
              <Swords className="h-5 w-5 text-emerald-400" />
              Format &amp; Elo-Weighted Point System
            </h2>
            <p className="text-xs text-slate-400">
              When a lower-Elo player beats a higher-Elo player in the league, the underdog gains <strong className="text-emerald-300">bonus points</strong> and the higher-Elo player <strong className="text-rose-400">loses points</strong> in the standings table.
            </p>
          </div>
          <span className="rounded-lg border border-white/10 bg-[#131720] px-3 py-1 text-[11px] font-bold text-slate-200">
            Clocks: Agreed by players, entered by Host
          </span>
        </div>

        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <div className="rounded-xl border border-white/8 bg-[#131720] px-3.5 py-2.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Stage 1 • League</div>
            <div className="mt-0.5 text-sm font-black text-white">3× Round-Robin</div>
            <div className="text-[11px] text-slate-400">3 matches between every pair</div>
          </div>
          <div className="rounded-xl border border-white/8 bg-[#131720] px-3.5 py-2.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Stage 2 • Semifinals</div>
            <div className="mt-0.5 text-sm font-black text-white">Best of 3 Matches</div>
            <div className="text-[11px] text-slate-400">#1 vs #4 &amp; #2 vs #3 • First to 2.0</div>
          </div>
          <div className="rounded-xl border border-[#f5b82e]/35 bg-[#f5b82e]/10 px-3.5 py-2.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#fcd34d]">Stage 3 • Grand Final</div>
            <div className="mt-0.5 text-sm font-black text-white">Best of 5 Matches</div>
            <div className="text-[11px] text-[#fcd34d]/85">Championship series • First to 3.0</div>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto rounded-xl border border-white/8">
          <table className="w-full min-w-[600px] text-left text-xs">
            <thead className="border-b border-white/8 bg-[#131720] text-[10px] font-bold uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-3.5 py-2.5">Tier</th>
                <th className="px-3.5 py-2.5">Elo Gap</th>
                <th className="px-3.5 py-2.5 text-right">Lower Beats Higher</th>
                <th className="px-3.5 py-2.5 text-right">Higher Loses</th>
                <th className="px-3.5 py-2.5 text-center">Draw (Low / High)</th>
                <th className="px-3.5 py-2.5 text-right">Higher Beats Lower</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] font-mono-tabular">
              {ELO_SCORING_TIERS.map((t) => (
                <tr key={t.tier} className="hover:bg-white/[0.02]">
                  <td className="px-3.5 py-2 font-sans font-bold text-white">{t.label}</td>
                  <td className="px-3.5 py-2 text-slate-300">{t.gapRange}</td>
                  <td className="px-3.5 py-2 text-right font-bold text-emerald-300">
                    {formatPtsDelta(t.underdogWin)}
                  </td>
                  <td className={`px-3.5 py-2 text-right font-bold ${t.favoriteLoss < 0 ? 'text-rose-400' : 'text-slate-400'}`}>
                    {formatPtsDelta(t.favoriteLoss)}
                  </td>
                  <td className="px-3.5 py-2 text-center text-slate-300">
                    <span className="text-emerald-300">{formatPtsDelta(t.underdogDraw)}</span>
                    <span className="mx-1 text-slate-600">/</span>
                    <span className={t.favoriteDraw < 0 ? 'text-rose-400' : 'text-slate-300'}>
                      {formatPtsDelta(t.favoriteDraw)}
                    </span>
                  </td>
                  <td className="px-3.5 py-2 text-right text-slate-200">
                    {formatPtsDelta(t.favoriteWin)} <span className="text-slate-500">/ 0.0</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-slate-400">
          League points apply to Stage 1 (3× Round-Robin). Playoff series (Semifinals Bo3 &amp; Grand Final Bo5) use standard match scoring: Win 1.0, Draw 0.5, Loss 0.0.
        </p>
      </section>

      {/* Live Matches Banner (if any running) */}
      {liveMatches.length > 0 && (
        <section className="surface-card p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-white">
              <span className="h-2.5 w-2.5 rounded-full bg-red-500 animate-pulse-soft" />
              Live Broadcast Boards
            </h2>
            <span className="text-xs text-slate-400">Spectators see live webcam &amp; screen feeds</span>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {liveMatches.map((m) => {
              const wp = tournament?.players.find((p) => p.id === m.whiteId);
              const bp = tournament?.players.find((p) => p.id === m.blackId);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onOpenMatch(m.id)}
                  className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-[#131720] p-3.5 text-left transition hover:border-emerald-400 hover:bg-[#1a2230]"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                      <span>{m.roundName}</span>
                      <span className="font-mono-tabular text-slate-400">• {m.oddsLabel || m.timeControl?.label || '10+0'}</span>
                    </div>
                    <div className="truncate text-sm font-bold text-white">
                      {wp?.name || 'TBD'} <span className="text-slate-500">vs</span> {bp?.name || 'TBD'}
                    </div>
                  </div>
                  <span className="btn-chess-primary inline-flex shrink-0 items-center gap-1.5 px-3 py-1.5 text-xs">
                    <Play className="h-3.5 w-3.5" />
                    Watch
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Registered Player Roster */}
      <section className="surface-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-extrabold text-white">
              <Users className="h-5 w-5 text-emerald-400" />
              Registered Player Roster
            </h2>
            <p className="text-xs text-slate-400">
              {regOpen
                ? 'Auto-synced live from Google Form / Google Sheet every 30s. Ranked by Elo seed.'
                : 'Final registered roster synced from Google Sheet (registration closed). Ranked by Elo seed.'}
              {sheetSyncing ? (
                <span className="ml-2 font-semibold text-emerald-400">Syncing...</span>
              ) : sheetLastSyncedAt ? (
                <span className="ml-2 font-mono-tabular text-emerald-400/90">
                  Live • {new Date(sheetLastSyncedAt).toLocaleTimeString()}
                </span>
              ) : sheetSyncError ? (
                <span className="ml-2 text-amber-300">Sheet offline</span>
              ) : null}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {onRefreshSheet && (
              <button
                type="button"
                disabled={sheetSyncing}
                onClick={onRefreshSheet}
                className="btn-chess-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs disabled:opacity-60"
                title="Refresh live registrations from Google Sheet"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${sheetSyncing ? 'animate-spin text-emerald-400' : ''}`} />
                Refresh
              </button>
            )}
            <button type="button" onClick={onOpenBots} className="btn-chess-secondary px-3 py-1.5 text-xs">
              Practice vs Bots
            </button>
            <button type="button" onClick={onOpenReview} className="btn-chess-secondary px-3 py-1.5 text-xs">
              Game Review
            </button>
          </div>
        </div>

        {standings.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-[#131720] text-slate-400">
              {sheetSyncing ? (
                <RefreshCw className="h-7 w-7 animate-spin text-emerald-400" />
              ) : (
                <Users className="h-7 w-7" />
              )}
            </div>
            <h3 className="text-base font-bold text-white">
              {sheetSyncing
                ? 'Loading registrations from Google Sheet...'
                : sheetSyncError
                ? 'Could not load live registrations right now'
                : regOpen
                ? 'Waiting for players to register / sync from Google Sheet'
                : 'No registered players found in sheet'}
            </h3>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
              {sheetSyncing
                ? 'Checking the registration sheet for players.'
                : sheetSyncError
                ? sheetSyncError
                : regOpen
                ? 'No players have registered yet. Register using the Google Form button above and the roster will update here automatically.'
                : 'Registration is closed and the Google Form is locked. Refresh to re-check synced players from the Google Sheet.'}
            </p>
            {!sheetSyncing && sheetSyncError && onRefreshSheet && (
              <button
                type="button"
                onClick={onRefreshSheet}
                className="btn-chess-primary mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry Live Sync
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-left text-xs">
              <thead className="border-b border-white/8 bg-[#131720] text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-3">Seed</th>
                  <th className="px-4 py-3">Player</th>
                  <th className="px-4 py-3">Class</th>
                  <th className="px-4 py-3 text-right">Elo</th>
                  <th className="px-4 py-3">Entry</th>
                  <th className="px-4 py-3">Fair Play</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {[...standings]
                  .sort((a, b) => a.player.seed - b.player.seed)
                  .map((row) => (
                    <tr
                      key={row.player.id}
                      className={`transition hover:bg-white/[0.03] ${row.isDisqualified ? 'opacity-65' : ''}`}
                    >
                      <td className="font-mono-tabular px-4 py-3 font-bold text-slate-400">
                        #{row.player.seed}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <PlayerAvatar player={row.player} size="sm" />
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-white">{row.player.name}</span>
                            <DisciplineBadge status={row.player.disciplineStatus} />
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-300">{row.player.className}</td>
                      <td className="font-mono-tabular px-4 py-3 text-right font-bold text-emerald-300">
                        {row.player.elo}
                      </td>
                      <td className="px-4 py-3">
                        <EntryTierBadge tier={isFree ? 'FREE' : row.player.entryTier} />
                      </td>
                      <td className="px-4 py-3">
                        <TrustBadge trust={row.trust} />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
