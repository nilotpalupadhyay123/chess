import React from 'react';
import { Ban, ShieldAlert, ShieldCheck, ShieldQuestion, PauseCircle } from 'lucide-react';
import { TrustAssessment } from '../chess/scoring';
import { EntryTier, Player } from '../types/tournament';

export const EntryTierBadge: React.FC<{ tier: EntryTier; compact?: boolean }> = ({ tier, compact = false }) => {
  if (tier === 'PAID') {
    return (
      <span
        className={`inline-flex shrink-0 items-center gap-1 rounded-md border border-[#f5b82e]/50 bg-[#f5b82e]/15 font-mono-tabular font-bold uppercase tracking-wider text-[#fcd34d] ${
          compact ? 'px-1.5 py-0.5 text-[9px]' : 'px-2 py-0.5 text-[10px]'
        }`}
      >
        PAID
      </span>
    );
  }
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 font-mono-tabular font-bold uppercase tracking-wider text-emerald-300 ${
        compact ? 'px-1.5 py-0.5 text-[9px]' : 'px-2 py-0.5 text-[10px]'
      }`}
    >
      FREE
    </span>
  );
};

export const TrustBadge: React.FC<{ trust: TrustAssessment; showScore?: boolean }> = ({
  trust,
  showScore = false,
}) => {
  const title = trust.issues.length ? trust.issues.join(' • ') : 'Clean proctor telemetry';
  if (trust.level === 'green') {
    return (
      <span
        title={title}
        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300"
      >
        <ShieldCheck className="h-3 w-3" />
        {showScore ? `${trust.label} (${trust.score})` : trust.label}
      </span>
    );
  }
  if (trust.level === 'yellow') {
    return (
      <span
        title={title}
        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300"
      >
        <ShieldQuestion className="h-3 w-3" />
        {showScore ? `${trust.label} (${trust.score})` : trust.label}
      </span>
    );
  }
  return (
    <span
      title={title}
      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-red-500/45 bg-red-500/15 px-1.5 py-0.5 text-[10px] font-bold text-red-300"
    >
      <ShieldAlert className="h-3 w-3" />
      {showScore ? `${trust.label} (${trust.score})` : trust.label}
    </span>
  );
};

export const DisciplineBadge: React.FC<{ status?: Player['disciplineStatus'] }> = ({ status }) => {
  if (status === 'banned') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-red-500/50 bg-red-600/25 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-red-200">
        <Ban className="h-2.5 w-2.5" />
        DISQUALIFIED
      </span>
    );
  }
  if (status === 'withdrawn') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-400/45 bg-slate-500/20 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-slate-200">
        WITHDRAWN
      </span>
    );
  }
  if (status === 'suspended') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-500/50 bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-amber-200">
        <PauseCircle className="h-2.5 w-2.5" />
        SUSPENDED
      </span>
    );
  }
  return null;
};

export const PlayerAvatar: React.FC<{
  player?: Pick<Player, 'name' | 'initials' | 'avatarColor'> | null;
  size?: 'sm' | 'md' | 'lg';
}> = ({ player, size = 'md' }) => {
  const cls =
    size === 'sm'
      ? 'h-7 w-7 text-[10px]'
      : size === 'lg'
      ? 'h-11 w-11 text-sm'
      : 'h-9 w-9 text-xs';
  const initials = player?.initials || (player?.name ? player.name.slice(0, 2).toUpperCase() : '--');
  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-lg font-extrabold tracking-tight text-white shadow-inner ring-1 ring-white/15 ${cls}`}
      style={{ backgroundColor: player?.avatarColor || '#334155' }}
    >
      {initials}
    </div>
  );
};
