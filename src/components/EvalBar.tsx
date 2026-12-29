import React from 'react';
import { cpToWinPct, formatEvalScore } from '../analysis/stockfishReview';
import { Color } from '../types/tournament';

interface EvalBarProps {
  cp: number;
  mate: number | null;
  orientation: Color;
  className?: string;
}

export const EvalBar: React.FC<EvalBarProps> = ({ cp, mate, orientation, className = '' }) => {
  const whitePct = cpToWinPct(cp, mate);
  const label = formatEvalScore(cp, mate);
  const whiteWinning = mate !== null ? mate > 0 : cp >= 0;

  // Height of white section (bottom when orientation === 'w', top when flipped)
  const clampedPct = Math.max(4, Math.min(96, whitePct));

  return (
    <div
      className={`relative flex w-6 shrink-0 flex-col overflow-hidden rounded-[4px] border border-white/10 bg-[#403d39] sm:w-7 ${className}`}
      title={`Engine Evaluation: ${label}`}
    >
      {orientation === 'w' ? (
        <>
          <div className="w-full bg-[#403d39] transition-all duration-300" style={{ height: `${100 - clampedPct}%` }} />
          <div className="w-full bg-[#f0efe9] transition-all duration-300" style={{ height: `${clampedPct}%` }} />
        </>
      ) : (
        <>
          <div className="w-full bg-[#f0efe9] transition-all duration-300" style={{ height: `${clampedPct}%` }} />
          <div className="w-full bg-[#403d39] transition-all duration-300" style={{ height: `${100 - clampedPct}%` }} />
        </>
      )}

      <span
        className={`font-mono-tabular pointer-events-none absolute inset-x-0 text-center text-[9px] font-bold leading-none sm:text-[10px] ${
          whiteWinning
            ? orientation === 'w'
              ? 'bottom-1.5 text-[#262421]'
              : 'top-1.5 text-[#262421]'
            : orientation === 'w'
            ? 'top-1.5 text-white'
            : 'bottom-1.5 text-white'
        }`}
      >
        {label.replace('+', '')}
      </span>
    </div>
  );
};
