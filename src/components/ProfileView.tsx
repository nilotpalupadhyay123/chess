import React from 'react';
import {
  Crown,
  Eye,
  LogIn,
  LogOut,
  Mail,
  ShieldCheck,
  Swords,
  UserCheck,
} from 'lucide-react';
import { computeStandingsAndPrizePool } from '../chess/scoring';
import { MatchGame, ResolvedIdentity, Tournament } from '../types/tournament';
import { DisciplineBadge, EntryTierBadge, PlayerAvatar, TrustBadge } from './Badges';

interface ProfileViewProps {
  identity: ResolvedIdentity;
  tournament: Tournament | null;
  onOpenAuth: () => void;
  onSignOut: () => void;
  onOpenMatch: (matchId: string) => void;
  onClearMyFlags?: () => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  identity,
  tournament,
  onOpenAuth,
  onSignOut,
  onOpenMatch,
  onClearMyFlags,
}) => {
  if (!identity.user) {
    return (
      <div className="surface-card mx-auto max-w-lg p-8 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
          <LogIn className="h-7 w-7" />
        </div>
        <h2 className="text-xl font-extrabold text-white">Guest Spectator Mode</h2>
        <p className="mt-2 text-xs leading-relaxed text-slate-400">
          Sign in with your registered Email ID (or Google Account) to link your player profile, play assigned
          tournament matches, or unlock Host Controls if you are an organizer.
        </p>
        <button type="button" onClick={onOpenAuth} className="btn-chess-primary mt-5 inline-flex items-center gap-2 px-6 py-2.5 text-sm">
          <LogIn className="h-4 w-4" />
          Sign In with Email / Google
        </button>
      </div>
    );
  }

  const isFree = Boolean(tournament?.isFreeTournament || tournament?.entryFeePaid === 0);

  const standingRow =
    tournament && identity.player
      ? computeStandingsAndPrizePool(tournament).standings.find(
          (r) => r.player.id === identity.player!.id
        )
      : undefined;

  const myMatches: MatchGame[] =
    tournament && identity.player
      ? Object.values(tournament.matches || {})
          .filter((m) => m.whiteId === identity.player!.id || m.blackId === identity.player!.id)
          .sort((a, b) => {
            const stageA = a.stage === 'playoffs' ? 1 : 0;
            const stageB = b.stage === 'playoffs' ? 1 : 0;
            if (stageA !== stageB) return stageA - stageB;
            if (stageA === 0) {
              const legDiff = (a.leg || 1) - (b.leg || 1);
              if (legDiff !== 0) return legDiff;
            }
            const roundDiff = a.round - b.round;
            if (roundDiff !== 0) return roundDiff;
            return (a.seriesGame || 0) - (b.seriesGame || 0);
          })
      : [];
  const leagueCount = myMatches.filter((m) => m.stage !== 'playoffs').length;
  const playoffCount = myMatches.length - leagueCount;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="surface-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <PlayerAvatar
              player={
                identity.player || {
                  name: identity.user.displayName || identity.user.email || 'User',
                  initials: (identity.user.displayName || identity.user.email || 'U').slice(0, 2).toUpperCase(),
                  avatarColor: identity.role === 'host' ? '#b47d0d' : '#334155',
                }
              }
              size="lg"
            />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-black text-white">
                  {identity.player?.name || identity.user.displayName}
                </h2>
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${
                    identity.role === 'host'
                      ? 'border border-[#f5b82e]/50 bg-[#f5b82e]/15 text-[#fcd34d]'
                      : identity.role === 'player'
                      ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border border-slate-500/40 bg-slate-500/15 text-slate-300'
                  }`}
                >
                  {identity.role === 'host' && <Crown className="h-3 w-3" />}
                  {identity.role === 'player' && <UserCheck className="h-3 w-3" />}
                  {identity.role === 'spectator' && <Eye className="h-3 w-3" />}
                  {identity.role}
                </span>
                {identity.player && !isFree && <EntryTierBadge tier={identity.player.entryTier} />}
                {identity.player && isFree && <EntryTierBadge tier="FREE" />}
                {identity.player && <DisciplineBadge status={identity.player.disciplineStatus} />}
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-400">
                <Mail className="h-3.5 w-3.5" />
                <span className="font-mono-tabular">{identity.user.email}</span>
              </div>
            </div>
          </div>

          <button type="button" onClick={onSignOut} className="btn-chess-secondary inline-flex items-center gap-2 px-4 py-2 text-xs">
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>

        {identity.player && standingRow && (
          <div className="mt-5 grid grid-cols-2 gap-3 border-t border-white/8 pt-5 sm:grid-cols-4">
            <div className="rounded-xl bg-[#131720] p-3">
              <div className="text-[10px] font-bold uppercase text-slate-400">Class</div>
              <div className="mt-1 text-sm font-bold text-white">{identity.player.className}</div>
            </div>
            <div className="rounded-xl bg-[#131720] p-3">
              <div className="text-[10px] font-bold uppercase text-slate-400">Elo Rating</div>
              <div className="font-mono-tabular mt-1 text-lg font-black text-emerald-300">
                {identity.player.elo}
              </div>
            </div>
            <div className="rounded-xl bg-[#131720] p-3">
              <div className="text-[10px] font-bold uppercase text-slate-400">
                {isFree ? 'Entry Fee' : 'Projected Payout'}
              </div>
              <div
                className={`font-mono-tabular mt-1 text-lg font-black ${
                  isFree ? 'text-emerald-300' : 'text-[#fcd34d]'
                }`}
              >
                {isFree
                  ? `FREE (${tournament?.currencySymbol || '₹'}0)`
                  : identity.player.entryTier === 'PAID'
                  ? `${tournament?.currencySymbol || '₹'}${standingRow.projectedPayout ?? 0}`
                  : 'Title Only'}
              </div>
            </div>
            <div className="rounded-xl bg-[#131720] p-3">
              <div className="text-[10px] font-bold uppercase text-slate-400">Fair Play Status</div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <TrustBadge trust={standingRow.trust} showScore />
                {onClearMyFlags && (standingRow.trust.score > 0 || identity.player.disciplineStatus === 'warned') && (
                  <button
                    type="button"
                    onClick={onClearMyFlags}
                    className="cursor-pointer rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300 transition hover:bg-emerald-500/30"
                    title="Clear host coordination flags and reset your Trust badge to Verified"
                  >
                    Reset My Trust to Verified
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {identity.role === 'spectator' && (
          <div className="mt-5 rounded-xl border border-slate-600/35 bg-[#131720] p-3.5 text-xs text-slate-300">
            Your email (<span className="font-mono-tabular text-white">{identity.user.email}</span>) is not
            currently matched to a player on the tournament roster. You have full read-only Spectator access to
            Standings, Playoffs, and live proctored video feeds.
          </div>
        )}
      </div>

      {identity.player && (
        <div className="surface-card p-5">
          <h3 className="mb-3 flex flex-wrap items-center gap-2 text-sm font-extrabold text-white">
            <Swords className="h-4 w-4 text-emerald-400" />
            <span>My Assigned Matches ({myMatches.length})</span>
            {myMatches.length > 0 && (
              <span className="font-mono-tabular text-xs font-semibold text-slate-400">
                ({leagueCount} League • {playoffCount} Playoff)
              </span>
            )}
          </h3>
          {myMatches.length === 0 ? (
            <div className="text-xs text-slate-400">No matches scheduled yet.</div>
          ) : (
            <div className="space-y-2">
              {myMatches.map((m) => {
                const iAmWhite = m.whiteId === identity.player!.id;
                const oppId = iAmWhite ? m.blackId : m.whiteId;
                const opp = tournament?.players.find((p) => p.id === oppId);
                return (
                  <div
                    key={m.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#131720] px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-white">
                        <span
                          className={`h-2.5 w-2.5 shrink-0 rounded-[2px] border ${
                            iAmWhite ? 'border-slate-400 bg-slate-100' : 'border-slate-500 bg-slate-900'
                          }`}
                          title={iAmWhite ? 'You play White' : 'You play Black'}
                        />
                        <span>
                          {m.roundName} — vs {opp?.name || 'TBD'}
                          {opp ? ` (${opp.elo})` : ''}
                        </span>
                        <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-300">
                          {iAmWhite ? 'White' : 'Black'}
                        </span>
                      </div>
                      <div className="font-mono-tabular mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                        <span>{m.oddsLabel || m.timeControl?.label || '10+3'}</span>
                        <span>• {m.status.toUpperCase()}</span>
                        {m.status === 'waiting' && m.whiteReady && m.blackReady && (
                          <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-sans text-[10px] font-bold text-emerald-300">
                            Waiting for Host to start
                          </span>
                        )}
                        {m.resultText && <span className="text-emerald-300">• {m.resultText}</span>}
                        <span className={m.scheduledLabel ? 'font-sans font-semibold text-sky-300' : 'font-sans text-slate-500'}>
                          • {m.scheduledLabel || 'Time TBD (coordinate with Host)'}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenMatch(m.id)}
                      className={
                        m.status === 'finished'
                          ? 'btn-chess-secondary px-3 py-1.5 text-xs'
                          : 'btn-chess-primary px-3 py-1.5 text-xs'
                      }
                    >
                      {m.status === 'finished' ? 'View' : 'Open Match'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {identity.role === 'host' && (
        <div className="flex flex-col gap-1.5 rounded-xl border border-[#f5b82e]/35 bg-[#f5b82e]/10 p-3.5 text-xs text-[#fcd34d]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>Authorized Host account verified by email allowlist. Full admin &amp; proctoring controls unlocked.</span>
          </div>
          {!identity.player && (
            <div className="pl-6 text-[11px] text-amber-100/90">
              Playing under an alternate email? Open <strong>Host Panel → Roster &amp; Sync</strong>, click{' '}
              <strong>Edit email</strong> on your player row, then click <strong>Use Host Email</strong> to move
              your slot to <span className="font-mono-tabular">{identity.user.email}</span> without losing any matches.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
