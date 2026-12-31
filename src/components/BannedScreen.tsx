import React from 'react';
import { Ban, LogOut, ShieldAlert } from 'lucide-react';
import { BanRecord } from '../types/tournament';

interface BannedScreenProps {
  banRecord: BanRecord;
  email: string;
  tournamentName: string;
  isFreeTournament?: boolean;
  onSignOut: () => void;
}

export const BannedScreen: React.FC<BannedScreenProps> = ({
  banRecord,
  email,
  tournamentName,
  isFreeTournament = false,
  onSignOut,
}) => {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#0e1117] p-6">
      <div className="w-full max-w-lg rounded-2xl border border-red-500/45 bg-[#181214] p-8 text-center shadow-[0_0_60px_rgba(239,68,68,0.18)]">
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border border-red-500/40 bg-red-500/15 text-red-400">
          <Ban className="h-9 w-9" />
        </div>
        <div className="inline-flex items-center gap-1.5 rounded-full border border-red-500/40 bg-red-500/15 px-3 py-1 text-[11px] font-extrabold uppercase tracking-widest text-red-300">
          <ShieldAlert className="h-3.5 w-3.5" />
          Fair Play Enforcement
        </div>
        <h1 className="mt-4 text-2xl font-black tracking-tight text-white sm:text-3xl">
          Account Banned — Fair Play Violation
        </h1>
        <p className="mt-2 text-sm text-slate-300">
          Your access to <strong className="text-white">{tournamentName}</strong> has been permanently revoked.{' '}
          {isFreeTournament
            ? 'All active and remaining matches have been forfeited, and all standings points and Brilliant Move awards have been stripped.'
            : 'All active and remaining matches have been forfeited, and all cash payouts, refunds, and Brilliant Move awards have been stripped.'}
        </p>

        <div className="mt-6 space-y-2.5 rounded-xl border border-red-500/25 bg-black/35 p-4 text-left text-xs">
          <div className="flex justify-between gap-2 border-b border-white/5 pb-2">
            <span className="text-slate-400">Account Email</span>
            <span className="font-mono-tabular font-semibold text-white">{email}</span>
          </div>
          <div className="flex justify-between gap-2 border-b border-white/5 pb-2">
            <span className="text-slate-400">Status</span>
            <span className="font-bold uppercase text-red-400">DISQUALIFIED / BANNED</span>
          </div>
          <div className="flex justify-between gap-2 border-b border-white/5 pb-2">
            <span className="text-slate-400">Recorded At</span>
            <span className="font-mono-tabular text-slate-200">
              {new Date(banRecord.issuedAt || Date.now()).toLocaleString()}
            </span>
          </div>
          <div>
            <span className="text-slate-400">Reason</span>
            <p className="mt-1 rounded-lg bg-red-500/10 p-2.5 font-medium text-red-200">
              {banRecord.reason || 'Confirmed Fair Play violation.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onSignOut}
          className="btn-chess-secondary mt-6 inline-flex w-full items-center justify-center gap-2 py-2.5 text-sm"
        >
          <LogOut className="h-4 w-4" />
          Sign Out
        </button>
      </div>
    </div>
  );
};
