import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ClipboardPaste,
  Clock,
  Copy,
  Cpu,
  Download,
  Eraser,
  FlipVertical,
  GitBranch,
  MousePointer2,
  RotateCcw,
  Sparkles,
  CheckCircle2,
  Undo2,
  X,
} from 'lucide-react';
import {
  CLASSIFICATION_META,
  EngineLine,
  ReviewProgressEta,
  StockfishClient,
  StockfishVariant,
  cpToWinPct,
  estimateGameReviewMs,
  formatEvalScore,
  formatReviewDuration,
  runGameReview,
} from '../analysis/stockfishReview';
import { START_FEN } from '../chess/bracket';
import { playCaptureSound, playCheckSound, playMoveSound } from '../chess/sound';
import { getClassicSamplePgn } from '../net/demoSeed';
import { TournamentAction } from '../chess/actions';
import {
  BoardThemeId,
  Color,
  GameReviewReport,
  MatchGame,
  MoveClassification,
  Tournament,
} from '../types/tournament';
import { BoardArrow, ChessBoard } from './ChessBoard';
import { CapturedPiecesStrip, getSideMaterial, useCaptureSummary } from './CapturedPieces';
import { ClassificationIcon } from './ClassificationIcon';
import { EvalBar } from './EvalBar';
import {
  MainBranchMap,
  MainMoveDisplay,
  VariationCursor,
  VariationMoveList,
  VariationStep,
  addMoveToTree,
  countAllVariations,
  deleteBranchFromTree,
  formatMoveNumber,
  getActiveVariationNode,
  getVariationNodesToCursor,
  stepCursorEnd,
  stepCursorLeft,
  stepCursorRight,
  stepCursorStart,
} from './VariationMoveList';

interface GameReviewViewProps {
  tournament: Tournament | null;
  initialMatchId?: string | null;
  initialPgn?: string | null;
  initialWhiteName?: string;
  initialBlackName?: string;
  themeId: BoardThemeId;
  isHost?: boolean;
  isFreeTournament?: boolean;
  dispatch?: (action: TournamentAction) => Promise<{ ok: boolean; error?: string }>;
  onClose?: () => void;
}

const ORDER_CLASSES: MoveClassification[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'book',
  'tricky',
  'inaccuracy',
  'mistake',
  'blunder',
];

const ARROW_COLORS = [
  { label: 'Orange', value: 'rgba(255, 170, 0, 0.88)', swatch: '#ffaa00' },
  { label: 'Green', value: 'rgba(129, 182, 76, 0.88)', swatch: '#81b64c' },
  { label: 'Blue', value: 'rgba(92, 139, 176, 0.88)', swatch: '#5c8bb0' },
  { label: 'Red', value: 'rgba(235, 97, 80, 0.88)', swatch: '#eb6150' },
];

export const GameReviewView: React.FC<GameReviewViewProps> = ({
  tournament,
  initialMatchId,
  initialPgn,
  initialWhiteName,
  initialBlackName,
  themeId,
  isHost = false,
  isFreeTournament = false,
  dispatch,
}) => {
  const isFree = Boolean(
    isFreeTournament ||
      tournament?.isFreeTournament ||
      (typeof tournament?.entryFeePaid === 'number' && tournament.entryFeePaid <= 0)
  );
  const availableMatches = useMemo(() => {
    if (!tournament) return [];
    return Object.values(tournament.matches || {}).filter((m) => (m.moves || []).length > 0);
  }, [tournament]);

  const [selectedMatchId, setSelectedMatchId] = useState<string>(
    initialPgn
      ? 'custom'
      : initialMatchId && (tournament?.matches?.[initialMatchId]?.moves || []).length
      ? initialMatchId
      : availableMatches[0]?.id || 'custom'
  );
  const [customPgn, setCustomPgn] = useState(initialPgn || getClassicSamplePgn());
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [depth, setDepth] = useState<number>(12);
  const [engineVariant, setEngineVariant] = useState<StockfishVariant>('lite');
  const [orientation, setOrientation] = useState<Color>('w');
  const [showBestArrow, setShowBestArrow] = useState(true);

  // Dedicated arrow drawing tool state (works on trackpads & touch + right-click always works!)
  const [drawMode, setDrawMode] = useState(false);
  const [drawColor, setDrawColor] = useState(ARROW_COLORS[0].value);
  const [clearArrowsSignal, setClearArrowsSignal] = useState(0);

  const [report, setReport] = useState<GameReviewReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<{
    cur: number;
    total: number;
    msg: string;
    speedText?: string;
    etaText?: string;
    loadedMb?: string;
    totalMb?: string;
    isDownload?: boolean;
    eta?: ReviewProgressEta;
    updatedAt?: number;
  }>({ cur: 0, total: 1, msg: '' });
  const [clockTick, setClockTick] = useState(0);
  const [error, setError] = useState('');
  const [plyIndex, setPlyIndex] = useState<number>(-1); // -1 = start, 0..N-1 = move index
  const [copiedPgn, setCopiedPgn] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // Chess.com-style nested variation tree (never deletes or hides the main game!)
  const [branches, setBranches] = useState<MainBranchMap>({});
  const [varCursor, setVarCursor] = useState<VariationCursor | null>(null);

  // Synchronous refs so rapid ArrowLeft/ArrowRight presses never read stale closure state
  const branchesRef = useRef<MainBranchMap>(branches);
  branchesRef.current = branches;
  const varCursorRef = useRef<VariationCursor | null>(varCursor);
  varCursorRef.current = varCursor;
  const plyIndexRef = useRef<number>(plyIndex);
  plyIndexRef.current = plyIndex;

  const commitBranches = (next: MainBranchMap) => {
    branchesRef.current = next;
    setBranches(next);
  };
  const commitVarCursor = (next: VariationCursor | null) => {
    varCursorRef.current = next;
    setVarCursor(next);
  };
  const commitPlyIndex = (next: number) => {
    plyIndexRef.current = next;
    setPlyIndex(next);
  };
  const [liveEval, setLiveEval] = useState<{
    cp: number;
    mate: number | null;
    bestMoveUci: string | null;
    lines: EngineLine[];
    depth: number;
    thinking: boolean;
  } | null>(null);
  const liveEngineRef = useRef<StockfishClient | null>(null);
  const liveEvalSeqRef = useRef(0);

  // Track cycle index when clicking classification rows
  const classCycleRef = useRef<Record<string, number>>({});

  const activeMatch: MatchGame | null =
    selectedMatchId !== 'custom' && tournament ? tournament.matches[selectedMatchId] || null : null;

  const whiteName =
    activeMatch && tournament
      ? tournament.players.find((p) => p.id === activeMatch.whiteId)?.name || 'White'
      : initialWhiteName || 'White';
  const blackName =
    activeMatch && tournament
      ? tournament.players.find((p) => p.id === activeMatch.blackId)?.name || 'Black'
      : initialBlackName || 'Black';

  // Support custom [FEN "..."] PGNs cleanly in the board explorer and review replay
  const initialFen = useMemo(() => {
    if (activeMatch) return START_FEN;
    try {
      const loader = new Chess();
      loader.loadPgn(customPgn);
      const fenHeader = loader.getHeaders().FEN;
      if (fenHeader) {
        new Chess(fenHeader); // validate
        return fenHeader;
      }
    } catch {
      // ignore invalid PGN / FEN header
    }
    return START_FEN;
  }, [activeMatch, customPgn]);

  // Parse raw game moves even BEFORE running full Stockfish Game Review so you can ALWAYS explore!
  const rawGameMoves = useMemo(() => {
    const out: Array<{ ply: number; san: string; from: string; to: string; promotion?: string; color: Color; fen: string }> = [];
    const replay = new Chess(initialFen);
    if (activeMatch) {
      for (const m of activeMatch.moves || []) {
        try {
          const mv = replay.move({
            from: m.from,
            to: m.to,
            promotion: m.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
          });
          if (!mv) continue;
          out.push({ ply: out.length + 1, san: mv.san, from: mv.from, to: mv.to, promotion: mv.promotion, color: mv.color, fen: replay.fen() });
        } catch {
          break;
        }
      }
      return out;
    }
    try {
      const loader = new Chess();
      loader.loadPgn(customPgn);
      for (const m of loader.history({ verbose: true })) {
        const mv = replay.move({ from: m.from, to: m.to, promotion: m.promotion });
        if (!mv) continue;
        out.push({ ply: out.length + 1, san: mv.san, from: mv.from, to: mv.to, promotion: mv.promotion, color: mv.color, fen: replay.fen() });
      }
    } catch {
      // ignore invalid PGN
    }
    return out;
  }, [activeMatch, customPgn, initialFen]);

  const mainMoves: MainMoveDisplay[] = useMemo(() => {
    if (report) {
      return report.moves.map((m) => ({
        ply: m.ply,
        san: m.san,
        uci: m.uci,
        from: m.from,
        to: m.to,
        promotion: m.uci.length > 4 ? m.uci[4] : undefined,
        color: m.color,
        fen: m.fenAfter,
        classification: m.classification,
      }));
    }
    return rawGameMoves;
  }, [report, rawGameMoves]);

  const activeVarNode = useMemo(
    () => getActiveVariationNode(branches, varCursor),
    [branches, varCursor]
  );
  const activeVarNodesToCursor = useMemo(
    () => getVariationNodesToCursor(branches, varCursor),
    [branches, varCursor]
  );
  const totalVariations = useMemo(() => countAllVariations(branches), [branches]);

  const inSandbox = Boolean(varCursor && activeVarNode);
  const maxGamePly = mainMoves.length - 1;

  const getGameFenAt = (idx: number): string => {
    if (idx < 0) return initialFen;
    if (mainMoves[idx]) return mainMoves[idx].fen;
    return initialFen;
  };

  const getGameLastMoveAt = (idx: number): { from: string; to: string } | null => {
    if (idx < 0) return null;
    if (mainMoves[idx]) return { from: mainMoves[idx].from, to: mainMoves[idx].to };
    return null;
  };

  const currentMove = !inSandbox && report && plyIndex >= 0 ? report.moves[plyIndex] : null;
  const displayFen = inSandbox ? activeVarNode!.fen : getGameFenAt(plyIndex);
  const displayedLastMove = inSandbox
    ? { from: activeVarNode!.from, to: activeVarNode!.to }
    : getGameLastMoveAt(plyIndex);

  const captureMoves = useMemo(() => {
    const baseCount = inSandbox ? (varCursor?.basePly ?? -1) + 1 : plyIndex + 1;
    const base =
      baseCount > 0
        ? mainMoves.slice(0, baseCount).map((m) => ({
            from: m.from,
            to: m.to,
            promotion: m.promotion,
          }))
        : [];
    if (inSandbox && activeVarNodesToCursor.length > 0) {
      return [
        ...base,
        ...activeVarNodesToCursor.map((n) => ({
          from: n.from,
          to: n.to,
          promotion: n.promotion,
        })),
      ];
    }
    return base;
  }, [inSandbox, varCursor, activeVarNodesToCursor, plyIndex, mainMoves]);
  const captureSummary = useCaptureSummary(displayFen, captureMoves);
  const topColor: Color = orientation === 'w' ? 'b' : 'w';
  const bottomColor: Color = orientation;
  const topMat = getSideMaterial(captureSummary, topColor);
  const bottomMat = getSideMaterial(captureSummary, bottomColor);

  /** Return to the main game WITHOUT deleting saved variations! */
  const exitSandbox = (targetPly?: number) => {
    const cur = varCursorRef.current;
    const fallback = cur ? Math.min(maxGamePly, Math.max(-1, cur.basePly + 1)) : plyIndexRef.current;
    commitVarCursor(null);
    setLiveEval(null);
    if (targetPly !== undefined) {
      commitPlyIndex(Math.max(-1, Math.min(maxGamePly, targetPly)));
    } else if (cur) {
      commitPlyIndex(fallback);
    }
  };

  const resetAllVariations = () => {
    commitBranches({});
    commitVarCursor(null);
    setLiveEval(null);
  };

  const jumpToGamePly = (idx: number) => {
    commitVarCursor(null);
    setLiveEval(null);
    commitPlyIndex(Math.max(-1, Math.min(maxGamePly, idx)));
  };

  const handleDeleteBranch = (basePly: number, parentPath: VariationStep[], branchIdx: number) => {
    const nextMap = deleteBranchFromTree(branchesRef.current, basePly, parentPath, branchIdx);
    commitBranches(nextMap);
    const cur = varCursorRef.current;
    if (cur && cur.basePly === basePly && cur.path.length > parentPath.length) {
      const samePrefix = parentPath.every(
        (st, i) =>
          cur.path[i].branchIdx === st.branchIdx &&
          cur.path[i].moveIdx === st.moveIdx
      );
      if (samePrefix && cur.path[parentPath.length].branchIdx === branchIdx) {
        commitVarCursor(null);
        setLiveEval(null);
        commitPlyIndex(Math.max(-1, Math.min(maxGamePly, basePly + 1)));
      }
    }
  };

  // Live Stockfish 19 analysis whenever exploring a custom sandbox line OR stepping before full review!
  useEffect(() => {
    const shouldLiveAnalyze = inSandbox || (!report && !loading && plyIndex >= -1);
    if (!shouldLiveAnalyze) {
      return;
    }
    const seq = ++liveEvalSeqRef.current;
    let cancelled = false;
    setLiveEval((prev) => ({
      cp: prev?.cp ?? 0,
      mate: prev?.mate ?? null,
      bestMoveUci: null,
      lines: prev?.lines ?? [],
      depth: prev?.depth ?? 0,
      thinking: true,
    }));

    const timer = window.setTimeout(async () => {
      try {
        if (!liveEngineRef.current || liveEngineRef.current.variant !== engineVariant) {
          liveEngineRef.current?.destroy();
          liveEngineRef.current = new StockfishClient(engineVariant);
        }
        const liveDepth = Math.min(14, Math.max(10, depth));
        const res = await liveEngineRef.current.evaluate(
          displayFen,
          liveDepth,
          liveDepth >= 14 ? 1600 : 900
        );
        if (!cancelled && seq === liveEvalSeqRef.current) {
          setLiveEval({
            cp: res.cp,
            mate: res.mate,
            bestMoveUci: res.bestMoveUci,
            lines: res.lines,
            depth: res.depth,
            thinking: false,
          });
        }
      } catch {
        if (!cancelled && seq === liveEvalSeqRef.current) {
          setLiveEval((prev) => (prev ? { ...prev, thinking: false } : null));
        }
      }
    }, 160);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [displayFen, inSandbox, report, loading, depth, engineVariant, plyIndex]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      liveEngineRef.current?.destroy();
    };
  }, []);

  // Make ANY alternative move on the board (adds to Chess.com-style nested variation tree!)
  const handleExploreMove = (from: string, to: string, promotion?: string): boolean => {
    let chess: Chess;
    let moved;
    try {
      chess = new Chess(displayFen);
      moved = chess.move({
        from,
        to,
        promotion: (promotion as 'q' | 'r' | 'b' | 'n' | undefined) || undefined,
      });
    } catch {
      return false;
    }
    if (!moved) return false;

    if (moved.san.includes('#') || moved.san.includes('+')) playCheckSound();
    else if (moved.san.includes('x')) playCaptureSound();
    else playMoveSound();

    const res = addMoveToTree({
      branches: branchesRef.current,
      mainMoves,
      plyIndex: plyIndexRef.current,
      cursor: varCursorRef.current,
      move: {
        from: moved.from,
        to: moved.to,
        promotion: moved.promotion,
        san: moved.san,
        uci: `${moved.from}${moved.to}${moved.promotion || ''}`,
        fen: chess.fen(),
        color: moved.color,
      },
    });
    commitBranches(res.branches);
    commitPlyIndex(res.plyIndex);
    commitVarCursor(res.cursor);
    return true;
  };

  /** Plays a SAN continuation starting from either current position or a specific main-game ply (e.g. clicking Try Re1!). */
  const playEngineContinuation = (baseIdx: number, sanMoves: string[], startFromReal = false) => {
    let simBranches = branchesRef.current;
    let simPly = startFromReal ? baseIdx : plyIndexRef.current;
    let simCursor: VariationCursor | null = startFromReal ? null : varCursorRef.current;
    const baseFen = startFromReal ? getGameFenAt(baseIdx) : displayFen;
    let chess: Chess;
    try {
      chess = new Chess(baseFen);
    } catch {
      return;
    }
    let playedAny = false;
    for (const san of sanMoves) {
      try {
        const mv = chess.move(san);
        if (!mv) break;
        const step = addMoveToTree({
          branches: simBranches,
          mainMoves,
          plyIndex: simPly,
          cursor: simCursor,
          move: {
            from: mv.from,
            to: mv.to,
            promotion: mv.promotion,
            san: mv.san,
            uci: `${mv.from}${mv.to}${mv.promotion || ''}`,
            fen: chess.fen(),
            color: mv.color,
          },
        });
        simBranches = step.branches;
        simPly = step.plyIndex;
        simCursor = step.cursor;
        playedAny = true;
      } catch {
        break;
      }
    }
    if (!playedAny) return;
    playMoveSound();
    commitBranches(simBranches);
    commitPlyIndex(simPly);
    commitVarCursor(simCursor);
  };

  const jumpToNextClassification = (cls: MoveClassification) => {
    if (!report) return;
    const indices = report.moves
      .map((m, idx) => (m.classification === cls ? idx : -1))
      .filter((i) => i >= 0);
    if (!indices.length) return;
    const curr = classCycleRef.current[cls] ?? -1;
    const nextPtr = (curr + 1) % indices.length;
    classCycleRef.current[cls] = nextPtr;
    jumpToGamePly(indices[nextPtr]);
  };

  const preRunEstimateMs = useMemo(
    () => estimateGameReviewMs(rawGameMoves.length + 1, depth, engineVariant),
    [rawGameMoves.length, depth, engineVariant]
  );

  // Smooth 500ms tick during analysis so Elapsed counts up & Remaining ETA counts down continuously
  useEffect(() => {
    if (!loading || progress.isDownload) return;
    const id = window.setInterval(() => setClockTick((t) => t + 1), 500);
    return () => window.clearInterval(id);
  }, [loading, progress.isDownload]);

  const liveTiming = useMemo(() => {
    void clockTick;
    if (!progress.eta || progress.isDownload) return null;
    const sinceUpdate = progress.updatedAt ? Math.max(0, Date.now() - progress.updatedAt) : 0;
    const elapsedMs = progress.eta.elapsedMs + sinceUpdate;
    const remainingMs = Math.max(0, progress.eta.remainingMs - sinceUpdate);
    const totalMs = Math.max(elapsedMs + remainingMs, progress.eta.estimatedTotalMs, 1);
    const timePct = Math.max(0, Math.min(100, (elapsedMs / totalMs) * 100));
    return {
      elapsedMs,
      remainingMs,
      totalMs,
      timePct,
      avgMsPerPos: progress.eta.avgMsPerPos,
      completed: progress.eta.completed,
      total: progress.eta.total,
    };
  }, [progress.eta, progress.isDownload, progress.updatedAt, clockTick]);

  const startAnalysis = async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    exitSandbox();
    setLoading(true);
    setError('');
    setReport(null);
    setPlyIndex(-1);
    const estTotal = estimateGameReviewMs(rawGameMoves.length + 1, depth, engineVariant);
    setProgress({
      cur: 0,
      total: Math.max(1, rawGameMoves.length + 1),
      msg: 'Starting Stockfish 19...',
      isDownload: false,
      eta: {
        elapsedMs: 0,
        remainingMs: estTotal,
        estimatedTotalMs: estTotal,
        avgMsPerPos: estTotal / Math.max(1, rawGameMoves.length + 1),
        completed: 0,
        total: Math.max(1, rawGameMoves.length + 1),
      },
      updatedAt: Date.now(),
    });

    try {
      const res = await runGameReview({
        pgnOrMoves: activeMatch
          ? (activeMatch.moves || []).map((m) => ({ from: m.from, to: m.to, promotion: m.promotion }))
          : customPgn,
        depth,
        variant: engineVariant,
        signal: ctrl.signal,
        onProgress: (cur, total, msg, eta) =>
          setProgress((prev) =>
            msg.startsWith('Downloading Stockfish 19 Full NNUE')
              ? { ...prev, cur, total, msg, isDownload: true }
              : { cur, total, msg, isDownload: false, eta: eta ?? prev.eta, updatedAt: Date.now() }
          ),
        onDownloadProgress: (dl) =>
          setProgress({
            cur: Math.min(100, Math.round(dl.percent * 100)),
            total: 100,
            msg:
              dl.percent >= 1
                ? 'Compiling Stockfish 19 Full NNUE WebAssembly...'
                : 'Downloading Stockfish 19 Full NNUE (16× parallel)...',
            speedText: dl.speedText,
            etaText: dl.etaText,
            loadedMb: (dl.loaded / 1048576).toFixed(1),
            totalMb: (dl.total / 1048576).toFixed(1),
            isDownload: true,
          }),
      });
      if (!ctrl.signal.aborted) {
        setReport(res);
        setPlyIndex(res.moves.length > 0 ? 0 : -1);
      }
    } catch (err) {
      if (!ctrl.signal.aborted) {
        const msg = err instanceof Error ? err.message : 'Failed to analyze game.';
        if (engineVariant === 'full') {
          setError(
            `${msg} — Full NNUE (94.6 MB) may still be deploying or blocked on slow Wi-Fi. Try again or switch to Lite WASM (1.8 MB).`
          );
        } else {
          setError(msg);
        }
      }
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  };

  // Keyboard navigation using synchronous refs so rapid presses never read stale closure state
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        (e.target instanceof HTMLElement && e.target.isContentEditable)
      ) {
        return;
      }
      const cur = varCursorRef.current;
      const curBranches = branchesRef.current;
      if (cur && getActiveVariationNode(curBranches, cur)) {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          commitVarCursor(stepCursorRight(curBranches, cur));
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          const prev = stepCursorLeft(cur);
          commitVarCursor(prev.cursor);
          if (prev.cursor === null && prev.plyIndex !== undefined) {
            setLiveEval(null);
            commitPlyIndex(prev.plyIndex);
          }
        } else if (e.key === 'ArrowUp' || e.key === 'Home') {
          e.preventDefault();
          commitVarCursor(stepCursorStart(cur));
        } else if (e.key === 'ArrowDown' || e.key === 'End') {
          e.preventDefault();
          commitVarCursor(stepCursorEnd(curBranches, cur));
        } else if (e.key === 'Escape') {
          exitSandbox();
        }
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        commitPlyIndex(Math.min(maxGamePly, plyIndexRef.current + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        commitPlyIndex(Math.max(-1, plyIndexRef.current - 1));
      } else if (e.key === 'ArrowUp' || e.key === 'Home') {
        e.preventDefault();
        commitPlyIndex(-1);
      } else if (e.key === 'ArrowDown' || e.key === 'End') {
        e.preventDefault();
        commitPlyIndex(maxGamePly);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maxGamePly]);

  const evalCp = inSandbox
    ? liveEval?.cp ?? 0
    : currentMove
    ? currentMove.evalAfterCp
    : liveEval?.cp ?? report?.moves[0]?.evalBeforeCp ?? 20;
  const evalMate = inSandbox
    ? liveEval?.mate ?? null
    : currentMove
    ? currentMove.mateAfter
    : liveEval?.mate ?? null;

  const bestArrows: BoardArrow[] = useMemo(() => {
    if (!showBestArrow) return [];
    if (inSandbox || !currentMove) {
      if (!liveEval?.bestMoveUci || liveEval.bestMoveUci.length < 4) return [];
      return [
        {
          from: liveEval.bestMoveUci.slice(0, 2),
          to: liveEval.bestMoveUci.slice(2, 4),
          color: 'rgba(129, 182, 76, 0.88)',
        },
      ];
    }
    if (
      !currentMove.bestMoveUci ||
      currentMove.classification === 'best' ||
      currentMove.classification === 'brilliant' ||
      currentMove.classification === 'book'
    ) {
      return [];
    }
    return [
      {
        from: currentMove.bestMoveUci.slice(0, 2),
        to: currentMove.bestMoveUci.slice(2, 4),
        color: 'rgba(129, 182, 76, 0.88)',
      },
    ];
  }, [showBestArrow, inSandbox, currentMove, liveEval]);

  const chartPoints = useMemo(() => {
    if (!report || report.moves.length === 0) return null;
    const pts = [50, ...report.moves.map((m) => cpToWinPct(m.evalAfterCp, m.mateAfter))];
    const w = 320;
    const h = 76;
    const step = pts.length > 1 ? w / (pts.length - 1) : w;
    const pathLine = pts
      .map((winPct, i) => {
        const x = i * step;
        const y = h - (winPct / 100) * h;
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    const areaWhite = `${pathLine} L${w},${h} L0,${h} Z`;
    const activeX = (inSandbox && varCursor ? varCursor.basePly + 1 : plyIndex + 1) * step;
    return { w, h, pathLine, areaWhite, activeX };
  }, [report, plyIndex, inSandbox, varCursor]);

  const exportPgn = () => (activeMatch ? activeMatch.pgn : customPgn);

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-white/10 bg-[#262421] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-lg bg-[#81b64c]/15 px-2.5 py-1.5 text-xs font-bold text-[#a9da78]">
            <Cpu className="h-4 w-4" />
            Stockfish 19
          </div>

          <select
            value={engineVariant}
            onChange={(e) => setEngineVariant(e.target.value as StockfishVariant)}
            disabled={loading}
            className="rounded-lg border border-white/15 bg-[#1d1b18] px-2 py-1.5 text-xs font-semibold text-[#d6d2c9]"
            title="Switch between fast Lite WASM (1.8 MB) and Full NNUE (94.6 MB, cached after first download)"
          >
            <option value="lite">Lite WASM (1.8 MB)</option>
            <option value="full">Full NNUE (94.6 MB)</option>
          </select>

          <select
            value={selectedMatchId}
            onChange={(e) => {
              abortRef.current?.abort();
              abortRef.current = null;
              setLoading(false);
              setError('');
              setProgress({ cur: 0, total: 1, msg: '' });
              setSelectedMatchId(e.target.value);
              setReport(null);
              resetAllVariations();
              commitPlyIndex(-1);
            }}
            className="rounded-lg border border-white/15 bg-[#1d1b18] px-2.5 py-1.5 text-xs font-semibold text-white focus:border-[#81b64c] focus:outline-none"
          >
            {availableMatches.map((m) => {
              const wn = tournament?.players.find((p) => p.id === m.whiteId)?.name || 'White';
              const bn = tournament?.players.find((p) => p.id === m.blackId)?.name || 'Black';
              return (
                <option key={m.id} value={m.id}>
                  {m.roundName}: {wn} vs {bn} ({m.resultText || 'Live'})
                </option>
              );
            })}
            <option value="custom">Custom / Sample PGN</option>
          </select>

          <button
            type="button"
            onClick={() => setShowPasteModal(true)}
            className="btn-chess-secondary flex items-center gap-1.5 px-3 py-1.5 text-xs"
          >
            <ClipboardPaste className="h-3.5 w-3.5" />
            Paste PGN
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={depth}
            onChange={(e) => setDepth(Number(e.target.value))}
            className="rounded-lg border border-white/15 bg-[#1d1b18] px-2.5 py-1.5 text-xs text-white focus:border-[#81b64c] focus:outline-none"
            disabled={loading}
          >
            <option value={8}>Fast (Depth 8)</option>
            <option value={10}>Balanced (Depth 10)</option>
            <option value={12}>Strong (Depth 12)</option>
            <option value={15}>Deep (Depth 15)</option>
            <option value={18}>Ultra (Depth 18)</option>
            <option value={20}>Grandmaster (Depth 20)</option>
          </select>

          <span
            className="font-mono-tabular inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#1d1b18] px-2.5 py-1.5 text-[11px] font-semibold text-[#d6d2c9]"
            title={`Estimated time to review ${rawGameMoves.length + 1} positions at Depth ${depth} (${engineVariant === 'full' ? 'Full NNUE — excludes first-time download' : 'Lite WASM'})`}
          >
            <Clock className="h-3.5 w-3.5 text-[#a9da78]" />
            Est. ~{formatReviewDuration(preRunEstimateMs)}
          </span>

          <button
            type="button"
            onClick={startAnalysis}
            disabled={loading}
            className="btn-chess-primary flex items-center gap-1.5 px-4 py-1.5 text-xs sm:text-sm"
          >
            <Sparkles className="h-4 w-4" />
            {loading ? 'Analyzing...' : report ? 'Re-Analyze' : 'Run Game Review'}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-[#ca3431]/40 bg-[#ca3431]/15 px-4 py-3 text-xs text-[#ffb0ac]">
          {error}
        </div>
      )}

      {/* Main Split */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_410px]">
        <div className="mx-auto flex w-full max-w-[660px] flex-col gap-2">
          {/* Top player label */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-8 text-xs font-bold text-[#d6d2c9]">
            <div className="flex flex-wrap items-center gap-2">
              <span>{orientation === 'w' ? blackName : whiteName}</span>
              <CapturedPiecesStrip
                captured={topMat.captured}
                advantage={topMat.advantage}
                hasAnyCaptures={topMat.hasAnyCaptures}
                compact
              />
            </div>
            {report && (
              <span className="font-mono-tabular rounded bg-[#21201d] px-2 py-0.5 text-[#a9da78]">
                {(orientation === 'w' ? report.blackAccuracy : report.whiteAccuracy).toFixed(1)}% acc
              </span>
            )}
          </div>

          <div className="flex items-stretch gap-2">
            <EvalBar cp={evalCp} mate={evalMate} orientation={orientation} />
            <ChessBoard
              className="flex-1"
              fen={displayFen}
              orientation={orientation}
              themeId={themeId}
              interactive={true}
              playerColor={null}
              drawMode={drawMode}
              drawColor={drawColor}
              clearArrowsSignal={clearArrowsSignal}
              onMove={handleExploreMove}
              lastMove={displayedLastMove}
              externalArrows={bestArrows}
              badge={
                !inSandbox && currentMove
                  ? { square: currentMove.to, classification: currentMove.classification }
                  : null
              }
            />
          </div>

          {/* Bottom player label */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-8 text-xs font-bold text-[#d6d2c9]">
            <div className="flex flex-wrap items-center gap-2">
              <span>{orientation === 'w' ? whiteName : blackName}</span>
              <CapturedPiecesStrip
                captured={bottomMat.captured}
                advantage={bottomMat.advantage}
                hasAnyCaptures={bottomMat.hasAnyCaptures}
                compact
              />
            </div>
            {report && (
              <span className="font-mono-tabular rounded bg-[#21201d] px-2 py-0.5 text-[#a9da78]">
                {(orientation === 'w' ? report.whiteAccuracy : report.blackAccuracy).toFixed(1)}% acc
              </span>
            )}
          </div>

          {/* Navigation + Dedicated Arrow Drawing Toolbar */}
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#262421] px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}
                className="cursor-pointer rounded-lg p-1.5 text-[#b9b5ad] hover:bg-white/10 hover:text-white"
                title="Flip board"
              >
                <FlipVertical className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setDrawMode((d) => !d)}
                className={`flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-bold transition ${
                  drawMode
                    ? 'bg-[#ffaa00]/25 text-[#ffd089] ring-1 ring-[#ffaa00]'
                    : 'bg-white/5 text-[#d6d2c9] hover:bg-white/10'
                }`}
                title="Draw arrows with left-drag or tap-tap (right-click drag always works too!)"
              >
                <MousePointer2 className="h-3.5 w-3.5" />
                Arrows {drawMode ? 'ON' : ''}
              </button>
              <div className="flex items-center gap-1 px-1">
                {ARROW_COLORS.map((c) => (
                  <button
                    key={c.label}
                    type="button"
                    onClick={() => {
                      setDrawColor(c.value);
                      setDrawMode(true);
                    }}
                    title={`${c.label} arrow`}
                    className={`h-4 w-4 cursor-pointer rounded-full border-2 transition ${
                      drawColor === c.value ? 'scale-115 border-white' : 'border-transparent opacity-75 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: c.swatch }}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() => setClearArrowsSignal((n) => n + 1)}
                className="cursor-pointer rounded-lg p-1.5 text-[#b9b5ad] hover:bg-white/10 hover:text-white"
                title="Clear arrows"
              >
                <Eraser className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowBestArrow((s) => !s)}
                className={`cursor-pointer rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                  showBestArrow ? 'bg-[#81b64c]/20 text-[#a9da78]' : 'text-[#8b877f] hover:bg-white/10'
                }`}
              >
                Best
              </button>
            </div>

            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() =>
                  inSandbox && varCursor
                    ? commitVarCursor(stepCursorStart(varCursor))
                    : jumpToGamePly(-1)
                }
                title={inSandbox ? 'Start of this line (↑)' : 'Starting position (↑)'}
                className="cursor-pointer rounded-lg p-1.5 text-white hover:bg-white/10"
              >
                <ChevronsLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const cur = varCursorRef.current;
                  if (cur && getActiveVariationNode(branchesRef.current, cur)) {
                    const prev = stepCursorLeft(cur);
                    commitVarCursor(prev.cursor);
                    if (prev.cursor === null && prev.plyIndex !== undefined) {
                      setLiveEval(null);
                      commitPlyIndex(prev.plyIndex);
                    }
                  } else {
                    commitPlyIndex(Math.max(-1, plyIndexRef.current - 1));
                  }
                }}
                title="Previous move (←)"
                className="cursor-pointer rounded-lg p-1.5 text-white hover:bg-white/10"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const cur = varCursorRef.current;
                  if (cur && getActiveVariationNode(branchesRef.current, cur)) {
                    commitVarCursor(stepCursorRight(branchesRef.current, cur));
                  } else {
                    commitPlyIndex(Math.min(maxGamePly, plyIndexRef.current + 1));
                  }
                }}
                title="Next move (→)"
                className="cursor-pointer rounded-lg p-1.5 text-white hover:bg-white/10"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const cur = varCursorRef.current;
                  if (cur && getActiveVariationNode(branchesRef.current, cur)) {
                    commitVarCursor(stepCursorEnd(branchesRef.current, cur));
                  } else {
                    commitPlyIndex(maxGamePly);
                  }
                }}
                title={inSandbox ? 'End of this line (↓)' : 'Last move (↓)'}
                className="cursor-pointer rounded-lg p-1.5 text-white hover:bg-white/10"
              >
                <ChevronsRight className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(exportPgn())?.catch(() => {});
                  setCopiedPgn(true);
                  setTimeout(() => setCopiedPgn(false), 1600);
                }}
                className="cursor-pointer rounded-lg p-1.5 text-[#b9b5ad] hover:bg-white/10 hover:text-white"
                title="Copy PGN"
              >
                {copiedPgn ? <CheckCircle2 className="h-4 w-4 text-[#81b64c]" /> : <Copy className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  const blob = new Blob([exportPgn()], { type: 'text/plain;charset=utf-8' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'nyca27-game-review.pgn';
                  a.click();
                  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
                className="cursor-pointer rounded-lg p-1.5 text-[#b9b5ad] hover:bg-white/10 hover:text-white"
                title="Download PGN"
              >
                <Download className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Active Variation Breadcrumb Banner (keeps variation saved nested in the move list!) */}
          {inSandbox && varCursor && activeVarNode && (
            <div className="rounded-xl border border-[#8f5cc9]/60 bg-[#8f5cc9]/15 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-[#e4cdff]">
                  <GitBranch className="h-4 w-4 shrink-0" />
                  <span>
                    Trying line from{' '}
                    {mainMoves[varCursor.basePly + 1]
                      ? `${formatMoveNumber(mainMoves[varCursor.basePly + 1].ply, mainMoves[varCursor.basePly + 1].color, true)} ${mainMoves[varCursor.basePly + 1].san}`
                      : varCursor.basePly >= 0
                      ? `move ${Math.ceil((varCursor.basePly + 1) / 2)}`
                      : 'Start'}
                    {' '}— main game stays visible
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const cur = varCursorRef.current;
                      if (!cur) return;
                      const prev = stepCursorLeft(cur);
                      commitVarCursor(prev.cursor);
                      if (prev.cursor === null && prev.plyIndex !== undefined) {
                        setLiveEval(null);
                        commitPlyIndex(prev.plyIndex);
                      }
                    }}
                    className="btn-chess-secondary flex items-center gap-1 px-2.5 py-1 text-[11px]"
                    title="Step back (←)"
                  >
                    <Undo2 className="h-3 w-3" /> Back
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const parentPath = varCursor.path.slice(0, -1);
                      const branchIdx = varCursor.path[varCursor.path.length - 1].branchIdx;
                      handleDeleteBranch(varCursor.basePly, parentPath, branchIdx);
                    }}
                    className="cursor-pointer rounded-lg border border-red-400/35 bg-red-500/15 px-2.5 py-1 text-[11px] font-bold text-red-200 hover:bg-red-500/25"
                    title="Delete this tried line"
                  >
                    Remove Line
                  </button>
                  <button
                    type="button"
                    onClick={() => exitSandbox()}
                    className="btn-chess-primary flex items-center gap-1 px-2.5 py-1 text-[11px]"
                    title="Return to main game while keeping this line nested (Esc)"
                  >
                    <RotateCcw className="h-3 w-3" />
                    {mainMoves[varCursor.basePly + 1]
                      ? `Back to ${mainMoves[varCursor.basePly + 1].san}`
                      : 'Back to Game'}
                  </button>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1 font-mono-tabular text-[11px]">
                {activeVarNodesToCursor.map((node, i) => (
                  <span
                    key={node.id}
                    className={`rounded px-1.5 py-0.5 font-bold ${
                      i === activeVarNodesToCursor.length - 1
                        ? 'bg-[#8f5cc9] text-white'
                        : 'bg-black/30 text-[#ddd6fe]'
                    }`}
                  >
                    {(i === 0 || node.color === 'w') && (
                      <span className="mr-0.5 opacity-75">
                        {formatMoveNumber(node.ply, node.color, true)}
                      </span>
                    )}
                    {node.san}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right Review & Live Explorer Panel */}
        <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#262421] p-4">
          {loading ? (
            <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
              <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#81b64c]/20 text-2xl">
                🧠
              </div>
              <div className="text-sm font-bold text-white">{progress.msg || 'Starting Stockfish 19...'}</div>
              <div className="mt-3 h-2.5 w-full max-w-xs overflow-hidden rounded-full bg-[#1a1917]">
                <div
                  className="h-full rounded-full bg-[#81b64c] transition-all duration-150"
                  style={{ width: `${Math.round((progress.cur / Math.max(1, progress.total)) * 100)}%` }}
                />
              </div>
              <div className="mt-2 font-mono-tabular text-xs text-[#8b877f]">
                {progress.isDownload && progress.loadedMb && progress.totalMb ? (
                  <div className="space-y-1">
                    <div className="font-bold text-[#a9da78]">
                      {progress.loadedMb} / {progress.totalMb} MB ({Math.round((progress.cur / Math.max(1, progress.total)) * 100)}%)
                    </div>
                    <div>
                      {progress.speedText || 'Starting...'}
                      {progress.etaText ? ` • ETA ${progress.etaText}` : ''}
                    </div>
                  </div>
                ) : (
                  <>{Math.round((progress.cur / Math.max(1, progress.total)) * 100)}% complete</>
                )}
              </div>

              {liveTiming && (
                <div className="mt-4 w-full max-w-xs rounded-xl border border-white/10 bg-[#1d1b18] p-3 text-left">
                  <div className="flex items-center justify-between text-[11px] font-bold">
                    <span className="flex items-center gap-1.5 text-[#d6d2c9]">
                      <Clock className="h-3.5 w-3.5 text-[#a9da78]" />
                      Estimated Time Meter
                    </span>
                    <span className="font-mono-tabular text-[#a9da78]">
                      {liveTiming.remainingMs > 0
                        ? `~${formatReviewDuration(liveTiming.remainingMs)} left`
                        : 'Finishing...'}
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#12110f]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#81b64c] via-[#a9da78] to-emerald-400 transition-all duration-300"
                      style={{ width: `${liveTiming.timePct}%` }}
                    />
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-1 text-center font-mono-tabular text-[10px]">
                    <div className="rounded bg-[#262421] px-1.5 py-1">
                      <div className="text-[#8b877f]">Elapsed</div>
                      <div className="font-bold text-white">{formatReviewDuration(liveTiming.elapsedMs)}</div>
                    </div>
                    <div className="rounded bg-[#262421] px-1.5 py-1">
                      <div className="text-[#8b877f]">Est. Total</div>
                      <div className="font-bold text-white">~{formatReviewDuration(liveTiming.totalMs)}</div>
                    </div>
                    <div className="rounded bg-[#262421] px-1.5 py-1">
                      <div className="text-[#8b877f]">Speed</div>
                      <div className="font-bold text-[#a9da78]">
                        {(liveTiming.avgMsPerPos / 1000).toFixed(1)}s/pos
                      </div>
                    </div>
                  </div>
                  <div className="mt-1.5 text-center text-[10px] text-[#8b877f]">
                    Position {liveTiming.completed} / {liveTiming.total} • Adapts live to your device speed
                  </div>
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  abortRef.current?.abort();
                  setLoading(false);
                  setProgress({ cur: 0, total: 1, msg: '' });
                }}
                className="mt-4 cursor-pointer text-xs text-[#b9b5ad] underline hover:text-white"
              >
                Cancel
              </button>
            </div>
          ) : (
            <>
              {/* Live Sandbox Engine Lines Card (shown at top before full review; swaps into Coach slot after review!) */}
              {!report && (
                <div className="rounded-xl border border-white/10 bg-[#1d1b18] p-3">
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <span className="font-extrabold text-white">
                      {inSandbox ? 'Live Analysis (Custom Line)' : 'Live Explorer (Try Any Move!)'}
                    </span>
                    <span className="font-mono text-[10px] text-[#a9da78]">
                      {liveEval?.thinking ? 'Thinking...' : liveEval ? `d${liveEval.depth} • ${formatEvalScore(liveEval.cp, liveEval.mate)}` : ''}
                    </span>
                  </div>
                  <p className="mb-2 text-[11px] text-[#8b877f]">
                    Drag any piece on the board to test your own idea — your tried lines stay nested inside the move list!
                  </p>
                  {liveEval?.lines && liveEval.lines.length > 0 && (
                    <div className="space-y-1.5">
                      {liveEval.lines.map((ln) => (
                        <div key={ln.multipv} className="flex flex-wrap items-center gap-1 rounded-lg bg-[#262421] px-2 py-1.5 text-[11px]">
                          <span className="mr-1 rounded bg-white/10 px-1.5 py-0.5 font-mono font-bold text-[#c7e09f]">
                            {formatEvalScore(ln.cp, ln.mate)}
                          </span>
                          {ln.pvSan.slice(0, 5).map((san, idx) => (
                            <button
                              key={`${ln.multipv}-${idx}`}
                              type="button"
                              onClick={() => playEngineContinuation(plyIndex, ln.pvSan.slice(0, idx + 1), false)}
                              className="cursor-pointer rounded px-1.5 py-0.5 font-mono font-semibold text-[#e5e2dc] hover:bg-[#81b64c]/30 hover:text-white"
                              title="Play line up to this move"
                            >
                              {san}
                            </button>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {!report ? (
                <>
                  <div className="rounded-xl border border-white/10 bg-[#21201d] p-3 text-center">
                    <button
                      type="button"
                      onClick={startAnalysis}
                      className="btn-chess-primary flex w-full items-center justify-center gap-2 py-2.5 text-sm"
                    >
                      <Sparkles className="h-4 w-4" />
                      Run Full Game Review (Depth {depth})
                    </button>
                    <p className="mt-2 text-[11px] text-[#8b877f]">
                      Or step through the raw game moves below and try any alternative lines live!
                    </p>
                  </div>

                  {/* Chess.com-style Nested Move Tree before full review */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between px-0.5 text-[10px] font-bold uppercase tracking-wider text-[#8b877f]">
                      <span>Game Moves {totalVariations > 0 ? `• ${totalVariations} tried line${totalVariations > 1 ? 's' : ''}` : ''}</span>
                      {inSandbox && (
                        <button
                          type="button"
                          onClick={() => exitSandbox()}
                          className="cursor-pointer text-[#c4b5fd] hover:underline"
                        >
                          Return to Game
                        </button>
                      )}
                    </div>
                    <VariationMoveList
                      mainMoves={mainMoves}
                      branches={branches}
                      plyIndex={plyIndex}
                      cursor={varCursor}
                      onSelectMainPly={jumpToGamePly}
                      onSelectCursor={commitVarCursor}
                      onDeleteBranch={handleDeleteBranch}
                      maxHeightClass="max-h-72"
                    />
                  </div>
                </>
              ) : (
                <>
                  {/* Opening badge */}
                  <div className="flex items-center justify-between text-xs">
                    <span className="truncate font-semibold text-[#c7e09f]">{report.openingName}</span>
                    <span className="font-mono-tabular text-[#8b877f]">Depth {report.depth}</span>
                  </div>

                  {/* Accuracy cards */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl bg-[#f0efe9] p-2.5 text-[#21201d]">
                      <div className="truncate text-[10px] font-bold uppercase opacity-70">{whiteName}</div>
                      <div className="font-mono-tabular text-2xl font-extrabold">
                        {report.whiteAccuracy.toFixed(1)}%
                      </div>
                      <div className="text-[10px] font-semibold opacity-75">
                        Est. ~{report.whiteEstimatedElo}
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-[#1a1917] p-2.5 text-white">
                      <div className="truncate text-[10px] font-bold uppercase text-[#8b877f]">{blackName}</div>
                      <div className="font-mono-tabular text-2xl font-extrabold">
                        {report.blackAccuracy.toFixed(1)}%
                      </div>
                      <div className="text-[10px] font-semibold text-[#b9b5ad]">
                        Est. ~{report.blackEstimatedElo}
                      </div>
                    </div>
                  </div>

                  {/* Interactive Evaluation Graph */}
                  {chartPoints && (
                    <div className="overflow-hidden rounded-xl border border-white/10 bg-[#1d1b18] p-2">
                      <svg
                        viewBox={`0 0 ${chartPoints.w} ${chartPoints.h}`}
                        className="h-16 w-full cursor-pointer"
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          const ratio = (e.clientX - rect.left) / rect.width;
                          const idx = Math.round(ratio * report.moves.length) - 1;
                          jumpToGamePly(idx);
                        }}
                      >
                        <rect x="0" y="0" width={chartPoints.w} height={chartPoints.h} fill="#34322e" />
                        <path d={chartPoints.areaWhite} fill="#f0efe9" opacity="0.92" />
                        <line x1="0" y1={chartPoints.h / 2} x2={chartPoints.w} y2={chartPoints.h / 2} stroke="#8b877f" strokeWidth="0.6" strokeDasharray="3 3" />
                        <line x1={chartPoints.activeX} y1="0" x2={chartPoints.activeX} y2={chartPoints.h} stroke="#81b64c" strokeWidth="2" />
                      </svg>
                    </div>
                  )}

                  {/* Coach Commentary Card (with Clickable Best Move & Transparent Tricky Proof!) */}
                  {!inSandbox && currentMove ? (
                    <div
                      className="rounded-xl border border-white/10 p-3"
                      style={{ backgroundColor: CLASSIFICATION_META[currentMove.classification].bg }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <ClassificationIcon classification={currentMove.classification} size={32} className="shrink-0 rounded-full shadow" />
                          <div>
                            <div className="text-sm font-extrabold text-white">
                              {Math.ceil(currentMove.ply / 2)}.{currentMove.color === 'b' ? '..' : ''}{' '}
                              {currentMove.san} — {CLASSIFICATION_META[currentMove.classification].label}
                            </div>
                            <div className="font-mono-tabular text-[10px] text-[#d6d2c9]">
                              Eval: {formatEvalScore(currentMove.evalAfterCp, currentMove.mateAfter)}
                              {currentMove.winPctLoss > 0 ? ` • Loss: -${currentMove.winPctLoss.toFixed(1)}%` : ''}
                            </div>
                          </div>
                        </div>

                        {currentMove.bestMoveSan && currentMove.bestMoveSan !== currentMove.san && (
                          <button
                            type="button"
                            onClick={() =>
                              playEngineContinuation(plyIndex - 1, [currentMove.bestMoveSan!], true)
                            }
                            className="shrink-0 cursor-pointer rounded-lg bg-[#81b64c] px-2.5 py-1 text-[11px] font-bold text-white shadow hover:bg-[#95c65c]"
                            title="Play Stockfish's best move on the board to see why!"
                          >
                            Try {currentMove.bestMoveSan}
                          </button>
                        )}
                      </div>

                      <p className="mt-1.5 text-xs leading-relaxed text-[#f1f0ee]">
                        {currentMove.commentary}
                      </p>

                      {currentMove.classification === 'tricky' && currentMove.oppGapToSecondWinPct !== undefined && (
                        <div className="mt-1.5 rounded bg-black/25 px-2 py-1 font-mono text-[10px] text-[#e4cdff]">
                          Proof (SF19 MultiPV 2): 2nd-best defense drops{' '}
                          <strong>-{currentMove.oppGapToSecondWinPct.toFixed(1)}%</strong> win chance
                          {currentMove.oppBestMoveSan ? ` (only ${currentMove.oppBestMoveSan} holds)` : ''}.
                        </div>
                      )}

                      {currentMove.bestLineSan.length > 0 && (
                        <div className="mt-2 flex flex-wrap items-center gap-1">
                          <span className="text-[10px] font-semibold text-[#d6d2c9]/80">Line:</span>
                          {currentMove.bestLineSan.map((san, idx) => (
                            <button
                              key={`${san}-${idx}`}
                              type="button"
                              onClick={() =>
                                playEngineContinuation(
                                  plyIndex - 1,
                                  currentMove.bestLineSan.slice(0, idx + 1),
                                  true
                                )
                              }
                              className="cursor-pointer rounded bg-black/25 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white hover:bg-[#81b64c]/40"
                              title="Play this engine line on the board"
                            >
                              {san}
                            </button>
                          ))}
                        </div>
                      )}

                      {isHost && activeMatch && dispatch && (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5">
                          <div className="flex flex-col gap-1">
                            <button
                              type="button"
                              onClick={async () => {
                                const moverId =
                                  currentMove.color === 'w' ? activeMatch.whiteId : activeMatch.blackId;
                                if (!moverId) return;
                                const res = await dispatch({
                                  type: 'AWARD_BRILLIANT_MOVE',
                                  matchId: activeMatch.id,
                                  playerId: moverId,
                                  ply: currentMove.ply,
                                  san: currentMove.san,
                                  note: `${CLASSIFICATION_META[currentMove.classification].label}: ${currentMove.san}`,
                                  nominateForCash: !isFree,
                                });
                                if (!res.ok) setError(res.error || 'Failed to save Brilliant award.');
                              }}
                              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-teal-400/40 bg-teal-500/20 px-2.5 py-1.5 text-[11px] font-bold text-teal-200 hover:bg-teal-500/35"
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                              {isFree
                                ? 'Award Brilliant Move (Separate Honor)'
                                : `Award Brilliant Move & Nominate (${tournament?.currencySymbol || '₹'}${tournament?.brilliancyPrizeAmount ?? 25})`}
                            </button>
                            <span className="text-[10px] text-teal-200/85">
                              Appears in the separate Brilliant ★ column &amp; Brilliant Move Honors table — does NOT add to match points.
                            </span>
                          </div>
                          {activeMatch.brilliantAward && (
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await dispatch({ type: 'REMOVE_BRILLIANT_AWARD', matchId: activeMatch.id });
                                if (!res.ok) setError(res.error || 'Failed to clear award.');
                              }}
                              className="cursor-pointer text-[10px] font-semibold text-red-300 hover:underline"
                            >
                              Clear Award ({activeMatch.brilliantAward.san})
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ) : inSandbox ? (
                    <div className="rounded-xl border border-[#8f5cc9]/50 bg-[#1d1b18] p-3">
                      <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                        <span className="flex items-center gap-1.5 font-extrabold text-[#e4cdff]">
                          <GitBranch className="h-3.5 w-3.5" />
                          Live Analysis (Nested Line)
                        </span>
                        <span className="font-mono text-[10px] text-[#a9da78]">
                          {liveEval?.thinking
                            ? 'Thinking...'
                            : liveEval
                            ? `d${liveEval.depth} • ${formatEvalScore(liveEval.cp, liveEval.mate)}`
                            : ''}
                        </span>
                      </div>
                      <p className="mb-2 text-[11px] text-[#b9b5ad]">
                        Keep testing moves or click a line below — your main game moves stay intact right underneath!
                      </p>
                      {liveEval?.lines && liveEval.lines.length > 0 && (
                        <div className="space-y-1">
                          {liveEval.lines.map((ln) => (
                            <div
                              key={ln.multipv}
                              className="flex flex-wrap items-center gap-1 rounded-lg bg-[#262421] px-2 py-1 text-[11px]"
                            >
                              <span className="mr-1 rounded bg-white/10 px-1.5 py-0.5 font-mono font-bold text-[#c7e09f]">
                                {formatEvalScore(ln.cp, ln.mate)}
                              </span>
                              {ln.pvSan.slice(0, 5).map((san, idx) => (
                                <button
                                  key={`${ln.multipv}-${idx}`}
                                  type="button"
                                  onClick={() => playEngineContinuation(plyIndex, ln.pvSan.slice(0, idx + 1), false)}
                                  className="cursor-pointer rounded px-1.5 py-0.5 font-mono font-semibold text-[#e5e2dc] hover:bg-[#81b64c]/30 hover:text-white"
                                  title="Continue this nested line up to this move"
                                >
                                  {san}
                                </button>
                              ))}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-xl bg-[#21201d] p-3 text-xs text-[#b9b5ad]">
                      Starting position. Click any move below, click a count row to jump to Blunders/Tricky moves, or drag pieces freely to explore!
                    </div>
                  )}

                  {/* Clickable Move Classification Counts (click any row to jump/cycle!) */}
                  <div className="max-h-52 shrink-0 overflow-y-auto rounded-xl bg-[#21201d] p-1.5">
                    {ORDER_CLASSES.filter((c) => report.counts.w[c] > 0 || report.counts.b[c] > 0).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => jumpToNextClassification(c)}
                        className="grid w-full cursor-pointer grid-cols-[1fr_40px_40px] items-center rounded-md px-2 py-1 text-xs transition hover:bg-white/10"
                        title={`Click to jump to next ${CLASSIFICATION_META[c].label} move`}
                      >
                        <span className="flex items-center gap-2 font-semibold" style={{ color: CLASSIFICATION_META[c].color }}>
                          <ClassificationIcon classification={c} size={18} />
                          {CLASSIFICATION_META[c].label}
                        </span>
                        <span className="text-center font-mono-tabular font-bold text-white">
                          {report.counts.w[c]}
                        </span>
                        <span className="text-center font-mono-tabular font-bold text-[#b9b5ad]">
                          {report.counts.b[c]}
                        </span>
                      </button>
                    ))}
                  </div>

                  {/* Chess.com-style Nested Move Tree (keeps ALL main game moves visible alongside tried lines!) */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between px-0.5 text-[10px] font-bold uppercase tracking-wider text-[#8b877f]">
                      <span>
                        Game Moves {totalVariations > 0 ? `• ${totalVariations} nested line${totalVariations > 1 ? 's' : ''}` : ''}
                      </span>
                      {inSandbox && (
                        <button
                          type="button"
                          onClick={() => exitSandbox()}
                          className="cursor-pointer text-[#c4b5fd] hover:underline"
                        >
                          Return to Game (Esc)
                        </button>
                      )}
                    </div>
                    <VariationMoveList
                      mainMoves={mainMoves}
                      branches={branches}
                      plyIndex={plyIndex}
                      cursor={varCursor}
                      onSelectMainPly={jumpToGamePly}
                      onSelectCursor={commitVarCursor}
                      onDeleteBranch={handleDeleteBranch}
                      maxHeightClass="max-h-72"
                    />
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* Paste PGN modal */}
      {showPasteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#262421] p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Paste Any Chess.com / Lichess PGN</h3>
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="cursor-pointer rounded p-1 text-[#b9b5ad] hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              value={customPgn}
              onChange={(e) => setCustomPgn(e.target.value)}
              rows={8}
              className="w-full rounded-xl border border-white/15 bg-[#161513] p-3 font-mono text-xs text-white focus:border-[#81b64c] focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setShowPasteModal(false)} className="btn-chess-secondary px-4 py-2 text-xs">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  abortRef.current?.abort();
                  abortRef.current = null;
                  setLoading(false);
                  setError('');
                  setProgress({ cur: 0, total: 1, msg: '' });
                  setSelectedMatchId('custom');
                  setShowPasteModal(false);
                  resetAllVariations();
                  setReport(null);
                  commitPlyIndex(-1);
                }}
                className="btn-chess-primary px-5 py-2 text-xs"
              >
                Load PGN
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
