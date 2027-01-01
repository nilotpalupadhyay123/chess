import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Pause,
  Play,
} from 'lucide-react';

interface UseMoveHistoryNavigationOptions {
  totalMoves: number;
  enabled: boolean;
  resetKey?: string | number | null;
  autoPlayIntervalMs?: number;
  /** Return true to intercept ArrowLeft (e.g. to cancel queued premoves before stepping back). */
  onBeforeArrowLeft?: () => boolean;
}

export interface MoveHistoryController {
  /** null = live/current position, -1 = starting position, 0..totalMoves-1 = ply index */
  viewPly: number | null;
  /** Resolved ply index: -1 = start, 0..totalMoves-1 = move index */
  effectivePly: number;
  /** True when actively viewing a historical position instead of live */
  isViewingHistory: boolean;
  /** True when a new move arrived while the user was stepped back in history */
  hasNewMove: boolean;
  /** True while auto-playing through the moves automatically */
  isAutoPlaying: boolean;
  /** Attach to the scrollable move list container to auto-scroll active moves into view */
  listContainerRef: React.RefObject<HTMLDivElement | null>;
  /** Attach to each move button via ref={(el) => registerMoveEl(idx, el)} */
  registerMoveEl: (plyIndex: number, el: HTMLButtonElement | null) => void;
  goStart: () => void;
  goPrev: () => void;
  goNext: () => void;
  goLive: () => void;
  jumpToPly: (plyIndex: number) => void;
  toggleAutoPlay: () => void;
  stopAutoPlay: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) {
    return true;
  }
  return target.isContentEditable || Boolean(target.closest('[contenteditable="true"]'));
}

export function useMoveHistoryNavigation({
  totalMoves,
  enabled,
  resetKey = null,
  autoPlayIntervalMs = 800,
  onBeforeArrowLeft,
}: UseMoveHistoryNavigationOptions): MoveHistoryController {
  const [viewPly, setViewPly] = useState<number | null>(null);
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
  const [hasNewMove, setHasNewMove] = useState(false);

  const prevTotalRef = useRef(totalMoves);
  const viewPlyRef = useRef<number | null>(viewPly);
  viewPlyRef.current = viewPly;
  const onBeforeArrowLeftRef = useRef(onBeforeArrowLeft);
  onBeforeArrowLeftRef.current = onBeforeArrowLeft;
  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const moveElsRef = useRef<Map<number, HTMLButtonElement>>(new Map());

  const registerMoveEl = useCallback((plyIndex: number, el: HTMLButtonElement | null) => {
    if (el) moveElsRef.current.set(plyIndex, el);
    else moveElsRef.current.delete(plyIndex);
  }, []);

  const commitViewPly = useCallback((next: number | null) => {
    viewPlyRef.current = next;
    setViewPly(next);
  }, []);

  // Reset history view when switching games/matches or starting a new game
  useEffect(() => {
    commitViewPly(null);
    setIsAutoPlaying(false);
    setHasNewMove(false);
    prevTotalRef.current = totalMoves;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  // React to move list length changes (new live moves, undo, takeback, reset)
  useEffect(() => {
    const prev = prevTotalRef.current;
    prevTotalRef.current = totalMoves;

    if (totalMoves === 0) {
      commitViewPly(null);
      setIsAutoPlaying(false);
      setHasNewMove(false);
      return;
    }

    if (totalMoves < prev) {
      // Undo / takeback / truncated history
      setIsAutoPlaying(false);
      setHasNewMove(false);
      const cur = viewPlyRef.current;
      if (cur !== null && cur >= totalMoves - 1) commitViewPly(null);
      return;
    }

    if (totalMoves > prev && viewPlyRef.current !== null) {
      setHasNewMove(true);
    }
  }, [totalMoves, commitViewPly]);

  // Clear "new move" notice whenever the user returns to live position
  useEffect(() => {
    if (viewPly === null) setHasNewMove(false);
  }, [viewPly]);

  const stopAutoPlay = useCallback(() => {
    setIsAutoPlaying(false);
  }, []);

  const goStart = useCallback(() => {
    setIsAutoPlaying(false);
    commitViewPly(totalMoves > 0 ? -1 : null);
  }, [totalMoves, commitViewPly]);

  const goPrev = useCallback(() => {
    setIsAutoPlaying(false);
    if (totalMoves === 0) {
      commitViewPly(null);
      return;
    }
    const cur = viewPlyRef.current;
    if (cur === null) commitViewPly(totalMoves >= 2 ? totalMoves - 2 : -1);
    else commitViewPly(Math.max(-1, cur - 1));
  }, [totalMoves, commitViewPly]);

  const goNext = useCallback(() => {
    setIsAutoPlaying(false);
    if (totalMoves === 0) {
      commitViewPly(null);
      return;
    }
    const cur = viewPlyRef.current;
    if (cur === null) return;
    const next = cur + 1;
    if (next >= totalMoves - 1) {
      setHasNewMove(false);
      commitViewPly(null);
    } else {
      commitViewPly(next);
    }
  }, [totalMoves, commitViewPly]);

  const goLive = useCallback(() => {
    setIsAutoPlaying(false);
    setHasNewMove(false);
    commitViewPly(null);
  }, [commitViewPly]);

  const jumpToPly = useCallback(
    (plyIndex: number) => {
      setIsAutoPlaying(false);
      if (totalMoves === 0) {
        commitViewPly(null);
        return;
      }
      if (plyIndex < 0) {
        commitViewPly(-1);
        return;
      }
      if (plyIndex >= totalMoves - 1) {
        setHasNewMove(false);
        commitViewPly(null);
        return;
      }
      commitViewPly(plyIndex);
    },
    [totalMoves, commitViewPly]
  );

  const toggleAutoPlay = useCallback(() => {
    if (totalMoves === 0) return;
    if (isAutoPlaying) {
      setIsAutoPlaying(false);
      return;
    }
    if (viewPlyRef.current === null) {
      commitViewPly(-1);
    }
    setIsAutoPlaying(true);
  }, [totalMoves, isAutoPlaying, commitViewPly]);

  // Step forward automatically while auto-play is active
  useEffect(() => {
    if (!isAutoPlaying || !enabled || totalMoves === 0) return;
    const timer = window.setInterval(() => {
      const cur = viewPlyRef.current;
      if (cur === null) {
        setIsAutoPlaying(false);
        return;
      }
      const next = cur + 1;
      if (next >= totalMoves - 1) {
        setIsAutoPlaying(false);
        setHasNewMove(false);
        commitViewPly(null);
      } else {
        commitViewPly(next);
      }
    }, autoPlayIntervalMs);
    return () => window.clearInterval(timer);
  }, [isAutoPlaying, enabled, totalMoves, autoPlayIntervalMs, commitViewPly]);

  // Keyboard arrow navigation:
  // Up / Home -> Starting position
  // Down / End -> Current/live position
  // Left -> Previous move
  // Right -> Next move
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (isEditableTarget(e.target)) return;

      if (
        e.key === 'ArrowLeft' &&
        viewPlyRef.current === null &&
        onBeforeArrowLeftRef.current?.()
      ) {
        e.preventDefault();
        return;
      }
      if (totalMoves === 0) return;

      if (e.key === 'ArrowUp' || e.key === 'Home') {
        e.preventDefault();
        goStart();
      } else if (e.key === 'ArrowDown' || e.key === 'End') {
        e.preventDefault();
        goLive();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled, totalMoves, goStart, goLive, goPrev, goNext]);

  const effectivePly =
    totalMoves === 0
      ? -1
      : viewPly === null
      ? totalMoves - 1
      : Math.max(-1, Math.min(viewPly, totalMoves - 1));
  const isViewingHistory = viewPly !== null && totalMoves > 0;

  // Automatically scroll the move list container to keep the active move visible
  useEffect(() => {
    const container = listContainerRef.current;
    if (!container || totalMoves === 0) return;
    if (effectivePly < 0) {
      container.scrollTop = 0;
      return;
    }
    const activeEl = moveElsRef.current.get(effectivePly);
    if (!activeEl) return;
    const cRect = container.getBoundingClientRect();
    const aRect = activeEl.getBoundingClientRect();
    const deltaTop = aRect.top - cRect.top;
    const deltaBottom = aRect.bottom - cRect.bottom;
    if (deltaTop < 0) {
      container.scrollTop += deltaTop - 6;
    } else if (deltaBottom > 0) {
      container.scrollTop += deltaBottom + 6;
    }
  }, [effectivePly, totalMoves]);

  return {
    viewPly,
    effectivePly,
    isViewingHistory,
    hasNewMove,
    isAutoPlaying,
    listContainerRef,
    registerMoveEl,
    goStart,
    goPrev,
    goNext,
    goLive,
    jumpToPly,
    toggleAutoPlay,
    stopAutoPlay,
  };
}

interface MoveHistoryControlsProps {
  history: MoveHistoryController;
  totalMoves: number;
  className?: string;
}

export const MoveHistoryControls: React.FC<MoveHistoryControlsProps> = ({
  history,
  totalMoves,
  className = '',
}) => {
  const {
    effectivePly,
    isViewingHistory,
    hasNewMove,
    isAutoPlaying,
    goStart,
    goPrev,
    goNext,
    goLive,
    toggleAutoPlay,
  } = history;

  const canGoBack = totalMoves > 0 && effectivePly > -1;
  const canGoForward = totalMoves > 0 && isViewingHistory;

  const posLabel =
    totalMoves === 0
      ? 'Start'
      : effectivePly < 0
      ? 'Start Position'
      : `Move ${Math.floor(effectivePly / 2) + 1}${effectivePly % 2 === 0 ? '.' : '...'} (${effectivePly + 1}/${totalMoves})`;

  return (
    <div className={`space-y-1.5 ${className}`}>
      <div className="flex items-center justify-between gap-1 rounded-xl border border-white/8 bg-[#131720] px-1.5 py-1">
        <button
          type="button"
          onClick={goStart}
          disabled={!canGoBack}
          title="Starting position (↑ Up Arrow / Home)"
          aria-label="Go to starting position"
          className="flex h-7 flex-1 cursor-pointer items-center justify-center rounded-lg text-slate-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-30"
        >
          <ChevronsLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={goPrev}
          disabled={!canGoBack}
          title="Previous move (← Left Arrow)"
          aria-label="Go to previous move"
          className="flex h-7 flex-1 cursor-pointer items-center justify-center rounded-lg text-slate-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-30"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={toggleAutoPlay}
          disabled={totalMoves === 0}
          title={isAutoPlaying ? 'Pause auto-replay' : 'Auto-play moves'}
          aria-label={isAutoPlaying ? 'Pause auto-replay' : 'Auto-play moves'}
          className={`flex h-7 flex-1 cursor-pointer items-center justify-center rounded-lg transition disabled:cursor-not-allowed disabled:opacity-30 ${
            isAutoPlaying
              ? 'bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-500/50'
              : 'text-slate-200 hover:bg-white/10'
          }`}
        >
          {isAutoPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
        </button>
        <button
          type="button"
          onClick={goNext}
          disabled={!canGoForward}
          title="Next move (→ Right Arrow)"
          aria-label="Go to next move"
          className="flex h-7 flex-1 cursor-pointer items-center justify-center rounded-lg text-slate-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-30"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={goLive}
          disabled={!canGoForward}
          title="Current position (↓ Down Arrow / End)"
          aria-label="Go to current position"
          className="flex h-7 flex-1 cursor-pointer items-center justify-center rounded-lg text-slate-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-30"
        >
          <ChevronsRight className="h-4 w-4" />
        </button>
      </div>

      {isViewingHistory ? (
        <button
          type="button"
          onClick={goLive}
          className={`flex w-full cursor-pointer items-center justify-between rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
            hasNewMove
              ? 'animate-pulse-soft border-emerald-400/60 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
              : 'border-amber-400/40 bg-amber-500/12 text-amber-200 hover:bg-amber-500/20'
          }`}
        >
          <span>{posLabel}</span>
          <span>{hasNewMove ? 'New move • Live (↓)' : 'Jump to Current (↓)'}</span>
        </button>
      ) : (
        totalMoves > 0 && (
          <div className="text-center text-[10px] font-medium text-slate-500">
            ↑ Start • ← Prev • → Next • ↓ Current
          </div>
        )
      )}
    </div>
  );
};
