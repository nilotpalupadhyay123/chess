import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  Bot,
  Cpu,
  Flag,
  FlipVertical,
  Lightbulb,
  Palette,
  RefreshCw,
  Sparkles,
  Trophy,
  Undo2,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { START_FEN } from '../chess/bracket';
import { detectOpening } from '../chess/openings';
import {
  isSoundMuted,
  playCaptureSound,
  playCastleSound,
  playCheckSound,
  playGameEndSound,
  playGameStartSound,
  playMoveSound,
  playPromoteSound,
  setSoundMuted,
} from '../chess/sound';
import { StockfishClient } from '../analysis/stockfishReview';
import {
  BOARD_THEMES,
  BOT_PROFILES,
  BoardThemeId,
  BotProfile,
  Color,
} from '../types/tournament';
import { BoardArrow, ChessBoard, QueuedPremove } from './ChessBoard';
import { CapturedPiecesStrip, getSideMaterial, useCaptureSummary } from './CapturedPieces';
import { MoveHistoryControls, useMoveHistoryNavigation } from './MoveHistoryControls';

interface BotsArenaProps {
  themeId: BoardThemeId;
  onThemeChange: (id: BoardThemeId) => void;
  onReviewPgn: (pgn: string, whiteName: string, blackName: string) => void;
}

const BOT_STATUS_LINES: Record<string, string[]> = {
  start: [
    'Warm up before your official tournament match.',
    'Ready to play — choose your opening carefully.',
    'Practice sharp tactics with instant feedback.',
  ],
  capture: ['Exchange accepted.', 'Material imbalance created.', 'Tactical capture played.'],
  check: ['Check on the king.', 'Defend carefully.', 'King under pressure.'],
  takeback: ['Move undone — try another candidate.', 'Position restored.'],
};

const FALLBACK_PIECE_VAL: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/**
 * Guaranteed instant legal move picker if Stockfish WASM stalls, fails to load,
 * or is temporarily unavailable — prevents the bot from ever freezing on its turn.
 */
function pickSmartFallbackMove(
  fen: string
): { from: string; to: string; promotion?: string } | null {
  try {
    const c = new Chess(fen);
    const legal = c.moves({ verbose: true });
    if (!legal.length) return null;
    const center = new Set(['e4', 'd4', 'e5', 'd5']);
    let bestScore = -Infinity;
    let bestMoves: typeof legal = [];
    for (const mv of legal) {
      let score = Math.random() * 0.6;
      if (mv.san.includes('#')) score += 10_000;
      else if (mv.san.includes('+')) score += 1.8;
      if (mv.captured) {
        score += (FALLBACK_PIECE_VAL[mv.captured] || 1) * 1.4 - (FALLBACK_PIECE_VAL[mv.piece] || 1) * 0.25;
      }
      if (mv.promotion === 'q') score += 8;
      if (mv.san === 'O-O' || mv.san === 'O-O-O') score += 1.2;
      if (center.has(mv.to)) score += mv.piece === 'p' ? 1.1 : 0.7;
      if (mv.piece === 'n' || mv.piece === 'b') score += 0.35;
      if (score > bestScore + 0.05) {
        bestScore = score;
        bestMoves = [mv];
      } else if (Math.abs(score - bestScore) <= 0.05) {
        bestMoves.push(mv);
      }
    }
    const chosen = bestMoves[Math.floor(Math.random() * bestMoves.length)] || legal[0];
    return { from: chosen.from, to: chosen.to, promotion: chosen.promotion };
  } catch {
    return null;
  }
}

export const BotsArena: React.FC<BotsArenaProps> = ({ themeId, onThemeChange, onReviewPgn }) => {
  const [selectedBot, setSelectedBot] = useState<BotProfile>(BOT_PROFILES[2]);
  const [playAsChoice, setPlayAsChoice] = useState<'w' | 'b' | 'random'>('w');
  const [playerColor, setPlayerColor] = useState<Color>('w');
  const [started, setStarted] = useState(false);

  const [fen, setFen] = useState(START_FEN);
  const [moves, setMoves] = useState<
    Array<{ ply: number; san: string; from: string; to: string; promotion?: string; fen: string; color: Color }>
  >([]);
  const [botThinking, setBotThinking] = useState(false);
  const [gameOverText, setGameOverText] = useState<{ title: string; sub: string } | null>(null);
  const [gameOverDismissed, setGameOverDismissed] = useState(false);
  const [gameSeq, setGameSeq] = useState(0);
  const [orientation, setOrientation] = useState<Color>('w');
  const [hintArrow, setHintArrow] = useState<BoardArrow[]>([]);
  const [premoves, setPremoves] = useState<QueuedPremove[]>([]);
  const [botLine, setBotLine] = useState(BOT_STATUS_LINES.start[0]);
  const [muted, setMuted] = useState(isSoundMuted());
  const [showThemes, setShowThemes] = useState(false);

  const engineRef = useRef<StockfishClient | null>(null);
  const hintEngineRef = useRef<StockfishClient | null>(null);

  useEffect(() => {
    return () => {
      engineRef.current?.destroy();
      engineRef.current = null;
      hintEngineRef.current?.destroy();
      hintEngineRef.current = null;
    };
  }, []);

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
    }
  }, [fen]);

  const premovesRef = useRef<QueuedPremove[]>(premoves);
  premovesRef.current = premoves;

  const history = useMoveHistoryNavigation({
    totalMoves: moves.length,
    enabled: started || moves.length > 0,
    resetKey: gameSeq,
    onBeforeArrowLeft: () => {
      if (premovesRef.current.length > 0) {
        setPremoves([]);
        return true;
      }
      return false;
    },
  });

  const shownFen = history.isViewingHistory
    ? history.viewPly === -1
      ? START_FEN
      : moves[history.viewPly!]?.fen ?? fen
    : fen;

  const visibleMoves = useMemo(
    () => (history.effectivePly >= 0 ? moves.slice(0, history.effectivePly + 1) : []),
    [moves, history.effectivePly]
  );
  const captureSummary = useCaptureSummary(shownFen, visibleMoves);
  const opening = useMemo(() => detectOpening(moves.map((m) => m.san)), [moves]);

  const playMoveAudio = (san: string) => {
    if (san.includes('#') || san.includes('+')) playCheckSound();
    else if (san.includes('=')) playPromoteSound();
    else if (san === 'O-O' || san === 'O-O-O') playCastleSound();
    else if (san.includes('x')) playCaptureSound();
    else playMoveSound();
  };

  const evaluateGameEnd = (c: Chess, pColor: Color) => {
    if (!c.isGameOver()) return false;
    playGameEndSound();
    if (c.isCheckmate()) {
      const winner: Color = c.turn() === 'w' ? 'b' : 'w';
      setGameOverText(
        winner === pColor
          ? { title: `Victory vs ${selectedBot.name}`, sub: 'Checkmate — launch Game Review to inspect accuracy.' }
          : { title: `${selectedBot.name} Wins`, sub: 'Checkmate — run Game Review to spot key moments.' }
      );
    } else {
      setGameOverText({ title: 'Game Drawn', sub: 'Stalemate / Repetition / Insufficient material' });
    }
    return true;
  };

  const startNewGame = (bot = selectedBot) => {
    const color: Color =
      playAsChoice === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : playAsChoice;
    setSelectedBot(bot);
    setPlayerColor(color);
    setOrientation(color);
    setFen(START_FEN);
    setMoves([]);
    setHintArrow([]);
    hintSeqRef.current += 1;
    setPremoves([]);
    setGameOverText(null);
    setGameOverDismissed(false);
    setGameSeq((s) => s + 1);
    setBotThinking(false);
    setStarted(true);
    setBotLine(BOT_STATUS_LINES.start[Math.floor(Math.random() * BOT_STATUS_LINES.start.length)]);
    playGameStartSound();
  };

  const applyMove = (from: string, to: string, promotion?: string): boolean => {
    try {
      const c = new Chess(fen);
      const moved = c.move({ from, to, promotion: (promotion as 'q' | 'r' | 'b' | 'n' | undefined) || undefined });
      if (!moved) return false;
      const nextFen = c.fen();
      setFen(nextFen);
      setHintArrow([]);
      hintSeqRef.current += 1;
      setMoves((prev) => [
        ...prev,
        {
          ply: prev.length + 1,
          san: moved.san,
          from: moved.from,
          to: moved.to,
          promotion: moved.promotion,
          fen: nextFen,
          color: moved.color,
        },
      ]);
      playMoveAudio(moved.san);
      if (moved.san.includes('+')) {
        setBotLine(BOT_STATUS_LINES.check[Math.floor(Math.random() * BOT_STATUS_LINES.check.length)]);
      } else if (moved.captured) {
        setBotLine(BOT_STATUS_LINES.capture[Math.floor(Math.random() * BOT_STATUS_LINES.capture.length)]);
      }
      evaluateGameEnd(c, playerColor);
      return true;
    } catch {
      return false;
    }
  };

  useEffect(() => {
    if (!started || gameOverText) return;
    if (chess.turn() === playerColor || chess.isGameOver()) return;

    let cancelled = false;
    setBotThinking(true);

    const think = async () => {
      await new Promise((r) => setTimeout(r, 240 + Math.random() * 200));
      if (cancelled) return;

      let pick: { from: string; to: string; promotion?: string } | null = null;
      let usedFallback = false;

      let raceTimer: number | undefined;
      try {
        if (!engineRef.current || engineRef.current.isDestroyed) {
          engineRef.current = new StockfishClient();
        }
        // Cap Stockfish wait time so a slow/stalled WASM init never freezes the bot
        const timeoutMs = Math.max(6000, selectedBot.moveTimeMs + 5500);
        pick = await Promise.race([
          engineRef.current.pickBotMove(fen, selectedBot),
          new Promise<null>((_, reject) => {
            raceTimer = window.setTimeout(() => reject(new Error('Bot think timed out')), timeoutMs);
          }),
        ]);
      } catch {
        usedFallback = true;
        // Recreate a fresh worker on the next move instead of reusing a broken/stalled one
        engineRef.current?.destroy();
        engineRef.current = null;
        pick = pickSmartFallbackMove(fen);
      } finally {
        if (raceTimer !== undefined) window.clearTimeout(raceTimer);
      }

      if (cancelled) return;
      if (!pick) {
        pick = pickSmartFallbackMove(fen);
        usedFallback = true;
      }

      setBotThinking(false);
      if (!pick) return;

      const played = applyMove(pick.from, pick.to, pick.promotion);
      if (!played) {
        // Defensive recovery if a stale/unexpected move was ever returned
        const recovery = pickSmartFallbackMove(fen);
        if (recovery) applyMove(recovery.from, recovery.to, recovery.promotion);
      } else if (usedFallback) {
        setBotLine('Backup engine played instantly while WASM recovered.');
      }
    };

    think().catch(() => {
      if (cancelled) return;
      setBotThinking(false);
      const recovery = pickSmartFallbackMove(fen);
      if (recovery) applyMove(recovery.from, recovery.to, recovery.promotion);
    });

    return () => {
      cancelled = true;
      engineRef.current?.cancelSearch();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, started, gameOverText, playerColor, selectedBot]);

  useEffect(() => {
    if (!started || gameOverText || botThinking) return;
    if (chess.turn() !== playerColor || premoves.length === 0) return;
    const [pm, ...rest] = premoves;
    setPremoves(rest);
    const ok = applyMove(pm.from, pm.to, pm.promotion);
    if (!ok) setPremoves([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, botThinking, started, gameOverText, playerColor, premoves]);

  const handleInstantTakeback = () => {
    if (botThinking || moves.length === 0) return;
    const popCount = moves[moves.length - 1].color === playerColor ? 1 : moves.length >= 2 ? 2 : 1;
    const nextMoves = moves.slice(0, Math.max(0, moves.length - popCount));
    const nextFen = nextMoves.length ? nextMoves[nextMoves.length - 1].fen : START_FEN;
    setMoves(nextMoves);
    setFen(nextFen);
    setHintArrow([]);
    hintSeqRef.current += 1;
    setPremoves([]);
    setGameOverText(null);
    setGameOverDismissed(false);
    history.goLive();
    setBotLine(BOT_STATUS_LINES.takeback[Math.floor(Math.random() * BOT_STATUS_LINES.takeback.length)]);
  };

  const hintSeqRef = useRef(0);
  const handleShowHint = async () => {
    if (gameOverText || history.isViewingHistory || chess.turn() !== playerColor) return;
    const seq = ++hintSeqRef.current;
    const targetFen = fen;
    try {
      if (!hintEngineRef.current || hintEngineRef.current.isDestroyed) {
        hintEngineRef.current = new StockfishClient();
      }
      const res = await hintEngineRef.current.evaluate(targetFen, 10, 500);
      if (seq !== hintSeqRef.current) return;
      if (res.bestMoveUci && res.bestMoveUci.length >= 4) {
        setHintArrow([
          {
            from: res.bestMoveUci.slice(0, 2),
            to: res.bestMoveUci.slice(2, 4),
            color: 'rgba(16, 185, 129, 0.92)',
          },
        ]);
      }
    } catch {
      hintEngineRef.current?.destroy();
      hintEngineRef.current = null;
    }
  };

  const buildPgn = () => {
    const c = new Chess();
    for (const m of moves) {
      c.move({ from: m.from, to: m.to, promotion: m.promotion as 'q' | 'r' | 'b' | 'n' | undefined });
    }
    c.setHeader('Event', `Practice vs ${selectedBot.name}`);
    c.setHeader('White', playerColor === 'w' ? 'Player' : `${selectedBot.name} (${selectedBot.rating})`);
    c.setHeader('Black', playerColor === 'b' ? 'Player' : `${selectedBot.name} (${selectedBot.rating})`);
    return c.pgn();
  };

  const lastMove =
    history.effectivePly >= 0 && moves[history.effectivePly]
      ? { from: moves[history.effectivePly].from, to: moves[history.effectivePly].to }
      : null;
  const moveRows: Array<{ num: number; w?: (typeof moves)[0]; b?: (typeof moves)[0] }> = [];
  for (let i = 0; i < moves.length; i += 2) {
    moveRows.push({ num: Math.floor(i / 2) + 1, w: moves[i], b: moves[i + 1] });
  }

  const botColor: Color = playerColor === 'w' ? 'b' : 'w';
  const botMaterial = getSideMaterial(captureSummary, botColor);
  const playerMaterial = getSideMaterial(captureSummary, playerColor);

  const renderBotBar = () => (
    <div className="flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#181d27] px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-2.5">
        <div
          className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl font-mono-tabular text-xs font-black text-white shadow-inner ring-1 ring-white/15"
          style={{ backgroundColor: selectedBot.avatarBg }}
        >
          {selectedBot.shortCode}
          {botThinking && (
            <span className="absolute -bottom-1 -right-1 h-3 w-3 animate-ping rounded-full bg-emerald-400" />
          )}
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-sm font-extrabold text-white">{selectedBot.name}</span>
            <span className="text-xs font-normal text-slate-400">({botColor === 'w' ? 'White' : 'Black'})</span>
            <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold text-[#fcd34d]">
              {selectedBot.rating}
            </span>
            <span
              className="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase text-slate-950"
              style={{ backgroundColor: selectedBot.accent }}
            >
              {selectedBot.badge}
            </span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
            <span>{botThinking ? <span className="text-emerald-400">Calculating...</span> : botLine}</span>
          </div>
          <div className="mt-1">
            <CapturedPiecesStrip
              captured={botMaterial.captured}
              advantage={botMaterial.advantage}
              hasAnyCaptures={botMaterial.hasAnyCaptures}
              compact
            />
          </div>
        </div>
      </div>
    </div>
  );

  const renderPlayerBar = () => (
    <div className="flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#181d27] px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-300">
          <User className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <div className="text-sm font-extrabold text-white">
            You <span className="text-xs font-normal text-slate-400">({playerColor === 'w' ? 'White' : 'Black'})</span>
          </div>
          <div className="text-[11px] text-slate-400">
            {opening ? opening.name : 'Local Stockfish WASM Engine'}
          </div>
          <div className="mt-1">
            <CapturedPiecesStrip
              captured={playerMaterial.captured}
              advantage={playerMaterial.advantage}
              hasAnyCaptures={playerMaterial.hasAnyCaptures}
              compact
            />
          </div>
        </div>
      </div>
    </div>
  );

  const topBar = orientation === playerColor ? renderBotBar() : renderPlayerBar();
  const bottomBar = orientation === playerColor ? renderPlayerBar() : renderBotBar();

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_390px]">
      <div className="mx-auto flex w-full max-w-[650px] flex-col gap-2">
        {topBar}

        <div className="relative">
          <ChessBoard
            fen={shownFen}
            orientation={orientation}
            themeId={themeId}
            interactive={started && !gameOverText && !history.isViewingHistory}
            playerColor={playerColor}
            allowPremoves={true}
            lastMove={lastMove}
            premoves={history.isViewingHistory ? [] : premoves}
            onPremovesChange={history.isViewingHistory ? undefined : setPremoves}
            externalArrows={history.isViewingHistory ? [] : hintArrow}
            onMove={(f, t, p) => applyMove(f, t, p)}
          />

          {!started && (
            <div className="absolute inset-0 z-20 flex items-center justify-center rounded-md bg-black/55 p-4 backdrop-blur-[2px]">
              <div className="surface-card p-6 text-center">
                <div
                  className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl font-mono-tabular text-lg font-black text-white ring-1 ring-white/20"
                  style={{ backgroundColor: selectedBot.avatarBg }}
                >
                  {selectedBot.shortCode}
                </div>
                <div className="text-xl font-extrabold text-white">
                  {selectedBot.name} ({selectedBot.rating})
                </div>
                <div className="mt-1 text-xs text-slate-400">{selectedBot.tagline}</div>
                <button
                  type="button"
                  onClick={() => startNewGame(selectedBot)}
                  className="btn-chess-primary mt-4 w-full px-8 py-2.5 text-sm"
                >
                  Start Practice Game
                </button>
              </div>
            </div>
          )}

          {gameOverText && !history.isViewingHistory && !gameOverDismissed && (
            <div className="absolute inset-0 z-20 flex items-center justify-center rounded-md bg-black/65 p-4 backdrop-blur-[2px]">
              <div className="animate-pop-in surface-card w-full max-w-sm p-5 text-center">
                <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#f5b82e]/15 text-[#fcd34d]">
                  <Trophy className="h-6 w-6" />
                </div>
                <h3 className="text-xl font-extrabold text-white">{gameOverText.title}</h3>
                <p className="mt-1 text-xs text-slate-400">{gameOverText.sub}</p>
                <div className="mt-4 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onReviewPgn(
                        buildPgn(),
                        playerColor === 'w' ? 'Player' : selectedBot.name,
                        playerColor === 'b' ? 'Player' : selectedBot.name
                      )
                    }
                    className="btn-chess-primary flex items-center justify-center gap-2 py-2.5 text-sm"
                  >
                    <Sparkles className="h-4 w-4" />
                    Analyze Game Review
                  </button>
                  <button
                    type="button"
                    onClick={() => setGameOverDismissed(true)}
                    className="btn-chess-secondary py-2 text-xs"
                  >
                    Inspect Board & Moves
                  </button>
                  <button
                    type="button"
                    onClick={() => startNewGame(selectedBot)}
                    className="btn-chess-secondary py-2 text-xs"
                  >
                    Play Again
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {bottomBar}
      </div>

      <div className="surface-card flex flex-col overflow-hidden">
        <div className="border-b border-white/8 bg-[#131720] px-4 py-3">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-white">
              <Bot className="h-4 w-4 text-emerald-400" />
              Practice Engines
            </h2>
            <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
              <Cpu className="h-3 w-3" /> Local WASM
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-400">
            Zero server load. Automatically locked during active official matches.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 p-3">
          {BOT_PROFILES.map((bot) => {
            const active = selectedBot.id === bot.id;
            return (
              <button
                key={bot.id}
                type="button"
                onClick={() => {
                  setSelectedBot(bot);
                  if (started) startNewGame(bot);
                }}
                className={`flex cursor-pointer items-center gap-2 rounded-xl border p-2 text-left transition ${
                  active
                    ? 'border-emerald-500 bg-emerald-500/12'
                    : 'border-white/8 bg-[#131720] hover:border-white/20'
                }`}
              >
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg font-mono-tabular text-[11px] font-black text-white"
                  style={{ backgroundColor: bot.avatarBg }}
                >
                  {bot.shortCode}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-xs font-extrabold text-white">{bot.name}</div>
                  <div className="font-mono-tabular text-[10px] font-bold text-[#fcd34d]">{bot.rating}</div>
                </div>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 px-3 pb-3">
          <span className="text-[11px] font-bold text-slate-400" title="Applies when starting a New Game">Side:</span>
          {(['w', 'random', 'b'] as const).map((side) => (
            <button
              key={side}
              type="button"
              onClick={() => setPlayAsChoice(side)}
              title="Applies when starting a New Game"
              className={`flex-1 cursor-pointer rounded-lg py-1.5 text-xs font-bold transition ${
                playAsChoice === side
                  ? 'bg-[#202634] text-white ring-1 ring-emerald-500'
                  : 'bg-[#131720] text-slate-400'
              }`}
            >
              {side === 'w' ? 'White' : side === 'b' ? 'Black' : 'Random'}
            </button>
          ))}
        </div>

        <div
          ref={history.listContainerRef}
          className="mx-3 min-h-[160px] max-h-[240px] flex-1 overflow-y-auto rounded-xl border border-white/6 bg-[#0e1117] p-2.5"
        >
          {moveRows.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">No moves yet. Start the game to begin.</div>
          ) : (
            <div className="font-mono-tabular space-y-0.5 text-xs">
              {moveRows.map((r) => (
                <div key={r.num} className="grid grid-cols-[28px_1fr_1fr] items-center gap-0.5 rounded px-1 py-0.5 even:bg-white/[0.03]">
                  <span className="text-slate-500">{r.num}.</span>
                  {r.w ? (
                    <button
                      type="button"
                      ref={(el) => history.registerMoveEl(r.w!.ply - 1, el)}
                      onClick={() => history.jumpToPly(r.w!.ply - 1)}
                      className={`cursor-pointer rounded px-1.5 py-0.5 text-left font-bold transition ${
                        history.effectivePly === r.w.ply - 1
                          ? 'bg-emerald-500/25 text-white ring-1 ring-emerald-500/40'
                          : 'text-white hover:bg-white/10'
                      }`}
                    >
                      {r.w.san}
                    </button>
                  ) : (
                    <span />
                  )}
                  {r.b ? (
                    <button
                      type="button"
                      ref={(el) => history.registerMoveEl(r.b!.ply - 1, el)}
                      onClick={() => history.jumpToPly(r.b!.ply - 1)}
                      className={`cursor-pointer rounded px-1.5 py-0.5 text-left font-bold transition ${
                        history.effectivePly === r.b.ply - 1
                          ? 'bg-emerald-500/25 text-white ring-1 ring-emerald-500/40'
                          : 'text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {r.b.san}
                    </button>
                  ) : (
                    <span />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <MoveHistoryControls history={history} totalMoves={moves.length} className="mx-3 mt-2" />

        <div className="mt-3 space-y-2 border-t border-white/8 bg-[#131720] p-3">
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={handleInstantTakeback}
              disabled={!moves.length || botThinking}
              className="btn-chess-secondary flex items-center justify-center gap-1 py-2 text-xs"
            >
              <Undo2 className="h-3.5 w-3.5" /> Undo
            </button>
            <button
              type="button"
              onClick={handleShowHint}
              disabled={!started || Boolean(gameOverText) || botThinking || history.isViewingHistory}
              className="btn-chess-secondary flex items-center justify-center gap-1 py-2 text-xs text-[#fcd34d]"
            >
              <Lightbulb className="h-3.5 w-3.5" /> Hint
            </button>
            <button
              type="button"
              onClick={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}
              className="btn-chess-secondary flex items-center justify-center gap-1 py-2 text-xs"
            >
              <FlipVertical className="h-3.5 w-3.5" /> Flip
            </button>
          </div>
          {gameOverText && (gameOverDismissed || history.isViewingHistory) && (
            <button
              type="button"
              onClick={() =>
                onReviewPgn(
                  buildPgn(),
                  playerColor === 'w' ? 'Player' : selectedBot.name,
                  playerColor === 'b' ? 'Player' : selectedBot.name
                )
              }
              className="btn-chess-secondary flex w-full items-center justify-center gap-1.5 py-2 text-xs text-emerald-300"
            >
              <Sparkles className="h-3.5 w-3.5" /> Analyze Game Review
            </button>
          )}
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => startNewGame(selectedBot)}
              className="btn-chess-primary flex flex-1 items-center justify-center gap-1.5 py-2 text-xs"
            >
              <RefreshCw className="h-3.5 w-3.5" /> {started ? 'New Game' : 'Start Game'}
            </button>
            {started && !gameOverText && (
              <button
                type="button"
                onClick={() => {
                  playGameEndSound();
                  setGameOverText({ title: 'You Resigned', sub: `${selectedBot.name} wins this practice game.` });
                }}
                className="btn-chess-secondary px-3 py-2 text-xs hover:text-red-400"
                title="Resign"
              >
                <Flag className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const next = !muted;
                setMuted(next);
                setSoundMuted(next);
              }}
              className="btn-chess-secondary px-2.5 py-2"
            >
              {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            </button>
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowThemes((s) => !s)}
                className="btn-chess-secondary px-2.5 py-2"
              >
                <Palette className="h-3.5 w-3.5" />
              </button>
              {showThemes && (
                <div className="absolute bottom-11 right-0 z-30 w-44 rounded-xl border border-white/10 bg-[#181d27] p-1.5 shadow-2xl">
                  {(Object.keys(BOARD_THEMES) as BoardThemeId[]).map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        onThemeChange(id);
                        setShowThemes(false);
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-white hover:bg-white/10"
                    >
                      <span className="flex h-3.5 w-3.5 overflow-hidden rounded-sm">
                        <span className="w-1/2" style={{ background: BOARD_THEMES[id].light }} />
                        <span className="w-1/2" style={{ background: BOARD_THEMES[id].dark }} />
                      </span>
                      {BOARD_THEMES[id].name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
