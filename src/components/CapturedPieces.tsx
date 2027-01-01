import React, { useMemo } from 'react';
import { Chess } from 'chess.js';
import { getMaterialDiff } from '../chess/bracket';
import { ChessPiece } from '../chess/pieces';
import { Color } from '../types/tournament';

export interface MinimalMoveForCaptures {
  from: string;
  to: string;
  promotion?: string;
}

export interface CaptureSummary {
  whiteCaptured: string[];
  blackCaptured: string[];
  whiteAdvantage: number;
  whiteCapturedPoints: number;
  blackCapturedPoints: number;
}

const PIECE_ORDER = ['q', 'r', 'b', 'n', 'p'] as const;
const PIECE_VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const PIECE_NAMES: Record<string, string> = {
  q: 'queen',
  r: 'rook',
  b: 'bishop',
  n: 'knight',
  p: 'pawn',
};

function computeMaterialBalance(fen: string): number {
  const placement = (fen || '').split(' ')[0] || '';
  let wMat = 0;
  let bMat = 0;
  for (const ch of placement) {
    const lower = ch.toLowerCase();
    const val = PIECE_VALUES[lower];
    if (!val) continue;
    if (ch === ch.toUpperCase()) wMat += val;
    else bMat += val;
  }
  return wMat - bMat;
}

function sumCapturedPoints(pieces: string[]): number {
  let total = 0;
  for (const p of pieces) {
    total += PIECE_VALUES[(p[1] || '').toLowerCase()] || 0;
  }
  return total;
}

function sortCaptured(pieces: string[]): string[] {
  const rank = (p: string) => {
    const idx = PIECE_ORDER.indexOf((p[1] || '').toLowerCase() as (typeof PIECE_ORDER)[number]);
    return idx === -1 ? 99 : idx;
  };
  return [...pieces].sort((a, b) => rank(a) - rank(b));
}

function describeCaptured(pieces: string[]): string {
  if (pieces.length === 0) return 'No pieces captured yet';
  const counts: Record<string, number> = {};
  for (const p of pieces) {
    const key = (p[1] || '').toLowerCase();
    counts[key] = (counts[key] || 0) + 1;
  }
  const parts: string[] = [];
  for (const k of PIECE_ORDER) {
    const n = counts[k];
    if (!n) continue;
    parts.push(`${n} ${PIECE_NAMES[k]}${n > 1 ? 's' : ''}`);
  }
  return `Captured: ${parts.join(', ')}`;
}

/**
 * Computes exact captured pieces by replaying move history (so pawn promotions
 * never falsely appear as captured pawns), while computing material advantage
 * from the actual board FEN (so promoted queens/pieces count accurately).
 * Falls back cleanly to FEN-based diff if move history is missing or cannot replay.
 */
export function computeCaptureSummary(
  fen: string,
  moves?: MinimalMoveForCaptures[]
): CaptureSummary {
  if (moves && moves.length > 0) {
    try {
      const replay = new Chess();
      const whiteCaptured: string[] = [];
      const blackCaptured: string[] = [];
      for (const mv of moves) {
        const res = replay.move({
          from: mv.from,
          to: mv.to,
          promotion: (mv.promotion as 'q' | 'r' | 'b' | 'n' | undefined) || undefined,
        });
        if (!res) throw new Error('Invalid move during capture replay');
        if (res.captured) {
          const capType = res.captured.toUpperCase();
          if (res.color === 'w') whiteCaptured.push(`b${capType}`);
          else blackCaptured.push(`w${capType}`);
        }
      }
      const sortedW = sortCaptured(whiteCaptured);
      const sortedB = sortCaptured(blackCaptured);
      return {
        whiteCaptured: sortedW,
        blackCaptured: sortedB,
        whiteAdvantage: computeMaterialBalance(fen),
        whiteCapturedPoints: sumCapturedPoints(sortedW),
        blackCapturedPoints: sumCapturedPoints(sortedB),
      };
    } catch {
      // Fall back to FEN diff cleanly below
    }
  }

  const diff = getMaterialDiff(fen);
  return {
    whiteCaptured: diff.whiteCaptured,
    blackCaptured: diff.blackCaptured,
    whiteAdvantage: diff.whiteAdvantage,
    whiteCapturedPoints: sumCapturedPoints(diff.whiteCaptured),
    blackCapturedPoints: sumCapturedPoints(diff.blackCaptured),
  };
}

export function useCaptureSummary(
  fen: string,
  moves?: MinimalMoveForCaptures[]
): CaptureSummary {
  return useMemo(() => computeCaptureSummary(fen, moves), [fen, moves]);
}

interface CapturedPiecesStripProps {
  captured: string[];
  advantage: number; // positive if this side is ahead, negative if behind, 0 if even
  hasAnyCaptures?: boolean;
  labelPrefix?: string;
  compact?: boolean;
}

export const CapturedPiecesStrip: React.FC<CapturedPiecesStripProps> = ({
  captured,
  advantage,
  hasAnyCaptures = false,
  labelPrefix,
  compact = false,
}) => {
  const showEven = advantage === 0 && (hasAnyCaptures || captured.length > 0);
  const titleText = [
    describeCaptured(captured),
    advantage > 0
      ? `Material advantage: +${advantage}`
      : advantage < 0
      ? `Material deficit: ${advantage}`
      : 'Material equal',
  ].join(' • ');

  // Group identical piece types tightly so up to 15 captured pieces stay readable & unwrapped when possible
  const grouped = useMemo(() => {
    const out: Array<{ piece: string; count: number }> = [];
    for (const p of captured) {
      const last = out[out.length - 1];
      if (last && last.piece === p) last.count += 1;
      else out.push({ piece: p, count: 1 });
    }
    return out;
  }, [captured]);

  const iconSize = compact ? 'h-3.5 w-3.5' : 'h-4 w-4';

  return (
    <div
      className="flex min-h-[18px] flex-wrap items-center gap-x-1 gap-y-0.5"
      title={titleText}
    >
      {labelPrefix && (
        <span className="font-mono-tabular mr-0.5 text-[10px] font-semibold text-slate-500">
          {labelPrefix}
        </span>
      )}
      {grouped.map((g, gi) => (
        <span key={`${g.piece}-${gi}`} className="inline-flex items-center">
          {Array.from({ length: g.count }).map((_, i) => (
            <ChessPiece
              key={`${g.piece}-${gi}-${i}`}
              piece={g.piece}
              className={`${iconSize} opacity-95 ${i > 0 ? '-ml-1.5' : ''}`}
            />
          ))}
        </span>
      ))}
      {advantage > 0 && (
        <span className="font-mono-tabular inline-flex items-center rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-extrabold leading-none text-emerald-300 ring-1 ring-emerald-500/40">
          +{advantage}
        </span>
      )}
      {showEven && (
        <span className="font-mono-tabular inline-flex items-center rounded bg-white/8 px-1 py-0.5 text-[9px] font-bold leading-none text-slate-400">
          Even
        </span>
      )}
    </div>
  );
};

export function getSideMaterial(summary: CaptureSummary, side: Color): {
  captured: string[];
  advantage: number;
  hasAnyCaptures: boolean;
} {
  return {
    captured: side === 'w' ? summary.whiteCaptured : summary.blackCaptured,
    advantage: side === 'w' ? summary.whiteAdvantage : -summary.whiteAdvantage,
    hasAnyCaptures: summary.whiteCaptured.length > 0 || summary.blackCaptured.length > 0,
  };
}
