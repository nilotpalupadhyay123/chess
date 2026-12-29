import React from 'react';
import {
  CheckCircle2,
  Clock,
  Crown,
  Eye,
  Play,
  Shield,
  Sparkles,
  Swords,
  Trophy,
  Gift,
} from 'lucide-react';
import { MatchGame, Player, Tournament } from '../types/tournament';

interface BracketViewProps {
  tournament: Tournament;
  currentPlayerId?: string;
  isHost: boolean;
  onOpenMatch: (matchId: string) => void;
  onReviewMatch: (matchId: string) => void;
}

function PlayerSlot({
  player,
  isWinner,
  isLoser,
  isYou,
  colorSide,
  ready,
  showReady,
}: {
  player: Player | undefined;
  isWinner: boolean;
  isLoser: boolean;
  isYou: boolean;
  colorSide: 'w' | 'b';
  ready?: boolean;
  showReady?: boolean;
}) {
  if (!player) {
    return (
      <div className="flex items-center gap-2 rounded-md bg-[#262421]/60 px-2.5 py-2 text-xs text-[#6f6b64]">
        <div className="flex h-6 w-6 items-center justify-center rounded-full bg-white/5 text-[10px]">
          —
        </div>
        <span className="italic">TBD / BYE</span>
      </div>
    );
  }

  return (
    <div
      className={`flex items-center justify-between gap-2 rounded-md px-2.5 py-2 transition ${
        isWinner
          ? 'bg-[#81b64c]/20 ring-1 ring-[#81b64c]/60'
          : isYou
          ? 'bg-[#5c8bb0]/20 ring-1 ring-[#5c8bb0]/50'
          : 'bg-[#2a2825]'
      } ${isLoser ? 'opacity-55' : ''}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={`h-2.5 w-2.5 shrink-0 rounded-[2px] border ${
            colorSide === 'w' ? 'border-black/40 bg-[#f8f8f5]' : 'border-white/30 bg-[#1f1e1c]'
          }`}
          title={colorSide === 'w' ? 'White' : 'Black'}
        />
        <div
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs shadow-inner"
          style={{ backgroundColor: player.avatarColor }}
        >
          {player.emoji}
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-xs font-bold text-white sm:text-[13px]">
              {player.name}
            </span>
            {isYou && (
              <span className="rounded bg-[#5c8bb0]/40 px-1 text-[9px] font-bold text-[#cfe8ff]">
                YOU
              </span>
            )}
          </div>
          <span className="text-[10px] text-[#8b877f]">Seed #{player.seed}</span>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {showReady && ready && (
          <CheckCircle2 className="h-3.5 w-3.5 text-[#81b64c]" aria-label="Ready" />
        )}
        {isWinner && <Crown className="h-3.5 w-3.5 text-[#f5b82e]" />}
      </div>
    </div>
  );
}

export const BracketView: React.FC<BracketViewProps> = ({
  tournament,
  currentPlayerId,
  isHost,
  onOpenMatch,
  onReviewMatch,
}) => {
  const playerMap = new Map<string, Player>(tournament.players.map((p) => [p.id, p]));
  const allMatches = Object.values(tournament.matches);
  const thirdPlaceMatch = allMatches.find((m) => m.isThirdPlace);

  const rounds: Array<{ round: number; label: string; matches: MatchGame[] }> = [];
  for (let r = 1; r <= tournament.totalRounds; r++) {
    const ms = allMatches
      .filter((m) => m.round === r && !m.isThirdPlace)
      .sort((a, b) => a.position - b.position);
    if (ms.length) rounds.push({ round: r, label: ms[0].roundName, matches: ms });
  }

  const champion = tournament.championId ? playerMap.get(tournament.championId) : undefined;
  const runnerUp = tournament.runnerUpId ? playerMap.get(tournament.runnerUpId) : undefined;
  const third = tournament.thirdPlaceId ? playerMap.get(tournament.thirdPlaceId) : undefined;

  const renderMatchCard = (m: MatchGame) => {
    const white = m.whiteId ? playerMap.get(m.whiteId) : undefined;
    const black = m.blackId ? playerMap.get(m.blackId) : undefined;
    const isMyMatch =
      Boolean(currentPlayerId) &&
      (m.whiteId === currentPlayerId || m.blackId === currentPlayerId);
    const isLive = m.status === 'live';
    const isPaused = m.status === 'paused';
    const isWaiting = m.status === 'waiting';
    const isDone = m.status === 'finished';
    const isBye = m.endReason === 'bye';
    const canReview = m.moves.length > 0;
    const alertCount = (m.integrityEvents || []).filter((e) => e.severity !== 'info').length;

    return (
      <div
        key={m.id}
        className={`w-[248px] shrink-0 rounded-xl border p-2.5 shadow-lg transition sm:w-[264px] ${
          isLive
            ? 'border-[#81b64c]/80 bg-[#262a21] shadow-[#81b64c]/15'
            : isMyMatch && !isDone
            ? 'border-[#5c8bb0]/70 bg-[#212529]'
            : 'border-white/10 bg-[#21201d] hover:border-white/20'
        }`}
      >
        {/* Header bar */}
        <div className="mb-2 flex items-center justify-between gap-2 text-[10px]">
          <div className="flex items-center gap-1.5">
            {isLive && (
              <span className="flex items-center gap-1 rounded bg-[#ca3431] px-1.5 py-0.5 font-extrabold uppercase tracking-wide text-white">
                <span className="animate-pulse-soft h-1.5 w-1.5 rounded-full bg-white" />
                Live
              </span>
            )}
            {isPaused && (
              <span className="rounded bg-[#e58f2a] px-1.5 py-0.5 font-extrabold uppercase text-[#21201d]">
                Paused
              </span>
            )}
            {isWaiting && (
              <span className="rounded bg-[#5c8bb0] px-1.5 py-0.5 font-bold uppercase text-white">
                Check-In
              </span>
            )}
            {isDone && !isBye && (
              <span className="rounded bg-white/10 px-1.5 py-0.5 font-bold text-[#c7e09f]">
                {m.resultText || 'Final'}
              </span>
            )}
            {isBye && (
              <span className="rounded bg-white/10 px-1.5 py-0.5 font-semibold text-[#8b877f]">
                BYE
              </span>
            )}
            {m.status === 'pending' && !isBye && (
              <span className="rounded bg-white/5 px-1.5 py-0.5 font-medium text-[#8b877f]">
                {m.isThirdPlace ? '3rd Place' : 'Scheduled'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 text-[#8b877f]">
            {m.proctorPolicy !== 'honor' && !isBye && (
              <span title={`Proctor: ${m.proctorPolicy}`}>
                <Shield className={`h-3 w-3 ${alertCount > 0 ? 'text-[#ca3431]' : 'text-[#81b64c]'}`} />
              </span>
            )}
            <span className="flex items-center gap-0.5 font-mono-tabular">
              <Clock className="h-2.5 w-2.5" />
              {m.timeControl.label}
            </span>
          </div>
        </div>

        {/* Player rows */}
        <div className="space-y-1.5">
          <PlayerSlot
            player={white}
            isWinner={isDone && m.winnerId === m.whiteId && Boolean(m.whiteId)}
            isLoser={isDone && Boolean(m.winnerId) && m.winnerId !== m.whiteId}
            isYou={Boolean(currentPlayerId && m.whiteId === currentPlayerId)}
            colorSide="w"
            ready={m.whiteReady}
            showReady={isWaiting}
          />
          <PlayerSlot
            player={black}
            isWinner={isDone && m.winnerId === m.blackId && Boolean(m.blackId)}
            isLoser={isDone && Boolean(m.winnerId) && m.winnerId !== m.blackId}
            isYou={Boolean(currentPlayerId && m.blackId === currentPlayerId)}
            colorSide="b"
            ready={m.blackReady}
            showReady={isWaiting}
          />
        </div>

        {/* Action buttons */}
        {!isBye && (white || black) && (
          <div className="mt-2.5 flex gap-1.5">
            {isMyMatch && !isDone && m.whiteId && m.blackId && (
              <button
                type="button"
                onClick={() => onOpenMatch(m.id)}
                className="btn-chess-primary flex flex-1 items-center justify-center gap-1.5 py-1.5 text-xs"
              >
                <Swords className="h-3.5 w-3.5" />
                {isLive ? 'Rejoin Match' : 'Enter Match'}
              </button>
            )}
            {(!isMyMatch || isDone) && m.whiteId && m.blackId && !isDone && (
              <button
                type="button"
                onClick={() => onOpenMatch(m.id)}
                className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-semibold transition ${
                  isLive
                    ? 'bg-[#81b64c]/20 text-[#c7e09f] hover:bg-[#81b64c]/30'
                    : 'bg-white/10 text-white hover:bg-white/15'
                }`}
              >
                {isLive ? <Eye className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {isLive ? 'Watch Live' : isHost ? 'Open / Control' : 'View Lobby'}
              </button>
            )}
            {canReview && isDone && (
              <button
                type="button"
                onClick={() => onReviewMatch(m.id)}
                className="btn-chess-primary flex flex-1 items-center justify-center gap-1.5 py-1.5 text-xs"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Game Review
              </button>
            )}
            {isDone && (
              <button
                type="button"
                onClick={() => onOpenMatch(m.id)}
                className="btn-chess-secondary px-2.5 py-1.5 text-xs"
                title="Open match details"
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
    <div className="space-y-6">
      {/* Champion Podium Banner */}
      {champion && (
        <div className="overflow-hidden rounded-2xl border border-[#f5b82e]/40 bg-gradient-to-r from-[#3a3019] via-[#2b261d] to-[#3a3019] p-6 shadow-2xl">
          <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:justify-between sm:text-left">
            <div className="flex items-center gap-4">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#f5b82e]/20 text-4xl ring-2 ring-[#f5b82e]/60">
                🏆
              </div>
              <div>
                <div className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#f5b82e]">
                  Tournament Champion
                </div>
                <div className="text-2xl font-extrabold text-white sm:text-3xl">
                  {champion.emoji} {champion.name}
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-center gap-3 text-xs text-[#d6c9a5] sm:justify-start">
                  {runnerUp && <span>🥈 2nd: {runnerUp.name}</span>}
                  {third && <span>🥉 3rd: {third.name}</span>}
                </div>
              </div>
            </div>
            {tournament.prizes[0] && (
              <div className="rounded-xl border border-[#f5b82e]/30 bg-black/25 px-4 py-3 text-center">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#f5b82e]">
                  Grand Prize
                </div>
                <div className="text-sm font-bold text-white">
                  {tournament.prizes[0].emoji} {tournament.prizes[0].reward}
                </div>
                <div className="mt-0.5 text-[11px] font-semibold text-[#81b64c]">
                  {tournament.prizes[0].paid ? '✓ Paid & Delivered' : 'Pending payout'}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Prizes & Quick Stats Row */}
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
        {tournament.prizes.slice(0, 4).map((pr) => {
          const winner = pr.winnerId ? playerMap.get(pr.winnerId) : undefined;
          return (
            <div
              key={pr.id}
              className="flex items-center gap-3 rounded-xl border border-white/10 bg-[#262421] p-3.5"
            >
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#312e2b] text-2xl">
                {pr.emoji || '🎁'}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#f5b82e]">
                    {pr.place}
                  </span>
                  {pr.paid && (
                    <span className="rounded bg-[#81b64c]/20 px-1.5 py-0.5 text-[9px] font-bold text-[#96c762]">
                      PAID ✓
                    </span>
                  )}
                </div>
                <div className="truncate text-sm font-bold text-white">{pr.reward}</div>
                {winner ? (
                  <div className="truncate text-[11px] text-[#c7e09f]">
                    Won by {winner.emoji} {winner.name}
                  </div>
                ) : (
                  <div className="flex items-center gap-1 text-[11px] text-[#8b877f]">
                    <Gift className="h-3 w-3" /> Up for grabs
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Knockout Bracket Tree */}
      <div className="min-w-0 rounded-2xl border border-white/10 bg-[#262421] p-4 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Trophy className="h-5 w-5 text-[#f5b82e]" />
            <h2 className="text-base font-extrabold text-white sm:text-lg">Knockout Bracket</h2>
          </div>
          <div className="flex items-center gap-3 text-xs text-[#b9b5ad]">
            <span>{tournament.players.length} Players</span>
            <span>•</span>
            <span>Default {tournament.defaultTimeControl.label}</span>
            <span>•</span>
            <span className="capitalize">Proctor: {tournament.proctorPolicy.replace('-', ' ')}</span>
          </div>
        </div>

        <div className="overflow-x-auto pb-3">
          <div className="flex min-w-max items-stretch gap-8">
            {rounds.map((r) => (
              <div key={r.round} className="flex flex-col">
                <div className="mb-3 rounded-lg bg-[#312e2b] px-3 py-1.5 text-center text-xs font-extrabold uppercase tracking-wider text-[#d6d2c9]">
                  {r.label}
                </div>
                <div className="flex flex-1 flex-col justify-around gap-5">
                  {r.matches.map((m) => renderMatchCard(m))}
                  {r.round === tournament.totalRounds && thirdPlaceMatch && (
                    <div className="mt-4 border-t border-white/10 pt-4">
                      <div className="mb-2 text-center text-[10px] font-bold uppercase tracking-wider text-[#e58f2a]">
                        🥉 3rd Place Playoff
                      </div>
                      {renderMatchCard(thirdPlaceMatch)}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
