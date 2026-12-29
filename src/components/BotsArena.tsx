import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  Flag,
  FlipVertical,
  Lightbulb,
  Palette,
  RefreshCw,
  Sparkles,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { START_FEN, getMaterialDiff } from '../chess/bracket';
import { detectOpening } from '../chess/openings';
import { ChessPiece } from '../chess/pieces';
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

interface BotsArenaProps {
  themeId: BoardThemeId;
  onThemeChange: (id: BoardThemeId) => void;
  onReviewPgn: (pgn: string, whiteName: string, blackName: string) => void;
}

const BOT_QUIPS: Record<string, string[]> = {
  start: [
    'Good luck! Warm up before the chips cup!',
    'Don’t hang your queen… or maybe do?',
    'Let’s see your favorite opening!',
  ],
  capture: ['Ooh, nice trade!', 'Yoink! I’ll take that.', 'Spicy exchange!'],
  check: ['Watch your king!', 'Check! Hope you saw that.', 'Knock knock!'],
  takeback: ['Sure, pretend I didn’t see that slip!', 'Misclick forgiven 😄', 'Takeback granted!'],
};

export const BotsArena: React.FC<BotsArenaProps> = ({ themeId, onThemeChange, onReviewPgn }) => {
  const [selectedBot, setSelectedBot] = useState<BotProfile>(BOT_PROFILES[2]); // Tactics Tara default
  const [playAsChoice, setPlayAsChoice] = useState<'w' | 'b' | 'random'>('w');
  const [playerColor, setPlayerColor] = useState<Color>('w');
  const [started, setStarted] = useState(false);

  const [fen, setFen] = useState(START_FEN);
  const [moves, setMoves] = useState<Array<{ ply: number; san: string; from: string; to: string; promotion?: string; fen: string; color: Color }>>([]);
  const [botThinking, setBotThinking] = useState(false);
  const [gameOverText, setGameOverText] = useState<{ title: string; sub: string } | null>(null);
  const [orientation, setOrientation] = useState<Color>('w');
  const [hintArrow, setHintArrow] = useState<BoardArrow[]>([]);
  const [premoves, setPremoves] = useState<QueuedPremove[]>([]);
  const [botQuip, setBotQuip] = useState(BOT_QUIPS.start[0]);
  const [muted, setMuted] = useState(isSoundMuted());
  const [showThemes, setShowThemes] = useState(false);

  const engineRef = useRef<StockfishClient | null>(null);
  const hintEngineRef = useRef<StockfishClient | null>(null);

  useEffect(() => {
    return () => {
      engineRef.current?.destroy();
      hintEngineRef.current?.destroy();
    };
  }, []);

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
    }
  }, [fen]);

  const mat = useMemo(() => getMaterialDiff(fen), [fen]);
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
          ? { title: `You Beat ${selectedBot.name}!`, sub: 'Checkmate — ready for the tournament!' }
          : { title: `${selectedBot.name} Won`, sub: 'Checkmate — hit Review Game to spot the tactics.' }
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
    setPremoves([]);
    setGameOverText(null);
    setBotThinking(false);
    setStarted(true);
    setBotQuip(BOT_QUIPS.start[Math.floor(Math.random() * BOT_QUIPS.start.length)]);
    playGameStartSound();
  };

  const applyMove = (from: string, to: string, promotion?: string): boolean => {
    const c = new Chess(fen);
    try {
      const moved = c.move({ from, to, promotion: (promotion as 'q' | 'r' | 'b' | 'n' | undefined) || undefined });
      if (!moved) return false;
      const nextFen = c.fen();
      setFen(nextFen);
      setHintArrow([]);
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
        setBotQuip(BOT_QUIPS.check[Math.floor(Math.random() * BOT_QUIPS.check.length)]);
      } else if (moved.captured) {
        setBotQuip(BOT_QUIPS.capture[Math.floor(Math.random() * BOT_QUIPS.capture.length)]);
      }
      evaluateGameEnd(c, playerColor);
      return true;
    } catch {
      return false;
    }
  };

  // Bot turn runner (local Stockfish 19 WASM!)
  useEffect(() => {
    if (!started || gameOverText) return;
    if (chess.turn() === playerColor || chess.isGameOver()) return;

    let cancelled = false;
    setBotThinking(true);

    const think = async () => {
      if (!engineRef.current) engineRef.current = new StockfishClient();
      // Natural short pause so the bot feels alive
      await new Promise((r) => setTimeout(r, 320 + Math.random() * 300));
      if (cancelled) return;
      const pick = await engineRef.current.pickBotMove(fen, selectedBot);
      if (cancelled || !pick) return;
      setBotThinking(false);
      applyMove(pick.from, pick.to, pick.promotion);
    };

    think().catch(() => {
      if (!cancelled) setBotThinking(false);
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, started, gameOverText, playerColor, selectedBot]);

  // Execute queued premove immediately after bot moves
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
    setPremoves([]);
    setGameOverText(null);
    setBotQuip(BOT_QUIPS.takeback[Math.floor(Math.random() * BOT_QUIPS.takeback.length)]);
  };

  const handleShowHint = async () => {
    if (gameOverText || chess.turn() !== playerColor) return;
    if (!hintEngineRef.current) hintEngineRef.current = new StockfishClient();
    const res = await hintEngineRef.current.evaluate(fen, 10, 500);
    if (res.bestMoveUci && res.bestMoveUci.length >= 4) {
      setHintArrow([
        {
          from: res.bestMoveUci.slice(0, 2),
          to: res.bestMoveUci.slice(2, 4),
          color: 'rgba(129, 182, 76, 0.9)',
        },
      ]);
    }
  };

  const buildPgn = () => {
    const c = new Chess();
    for (const m of moves) c.move({ from: m.from, to: m.to, promotion: m.promotion as 'q' | 'r' | 'b' | 'n' | undefined });
    c.setHeader('Event', `Warmup vs ${selectedBot.name}`);
    c.setHeader('White', playerColor === 'w' ? 'You' : `${selectedBot.name} (${selectedBot.rating})`);
    c.setHeader('Black', playerColor === 'b' ? 'You' : `${selectedBot.name} (${selectedBot.rating})`);
    return c.pgn();
  };

  const lastMove = moves.length ? { from: moves[moves.length - 1].from, to: moves[moves.length - 1].to } : null;

  const moveRows: Array<{ num: number; w?: typeof moves[0]; b?: typeof moves[0] }> = [];
  for (let i = 0; i < moves.length; i += 2) {
    moveRows.push({ num: Math.floor(i / 2) + 1, w: moves[i], b: moves[i + 1] });
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_390px]">
      {/* Left: Interactive Board */}
      <div className="mx-auto flex w-full max-w-[650px] flex-col gap-2">
        {/* Top strip: Bot */}
        <div className="flex items-center justify-between rounded-lg bg-[#262421] px-3 py-2">
          <div className="flex items-center gap-2.5">
            <div
              className="relative flex h-10 w-10 items-center justify-center rounded-lg text-xl shadow-inner"
              style={{ backgroundColor: selectedBot.avatarBg }}
            >
              {selectedBot.emoji}
              {botThinking && (
                <span className="absolute -bottom-1 -right-1 h-3 w-3 animate-ping rounded-full bg-[#81b64c]" />
              )}
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-extrabold text-white">{selectedBot.name}</span>
                <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#f5b82e]">
                  {selectedBot.rating}
                </span>
                <span
                  className="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase text-[#1f1e1c]"
                  style={{ backgroundColor: selectedBot.accent }}
                >
                  {selectedBot.badge}
                </span>
              </div>
              <div className="flex items-center gap-1 text-[11px] text-[#b9b5ad]">
                {botThinking ? (
                  <span className="text-[#a9da78]">Thinking...</span>
                ) : (
                  <span>“{botQuip}”</span>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-0.5">
            {(playerColor === 'w' ? mat.blackCaptured : mat.whiteCaptured).slice(0, 8).map((p, i) => (
              <ChessPiece key={`${p}-${i}`} piece={p} className="h-4 w-4" />
            ))}
          </div>
        </div>

        <div className="relative">
          <ChessBoard
            fen={fen}
            orientation={orientation}
            themeId={themeId}
            interactive={started && !gameOverText}
            playerColor={playerColor}
            allowPremoves={true}
            lastMove={lastMove}
            premoves={premoves}
            onPremovesChange={setPremoves}
            externalArrows={hintArrow}
            onMove={(f, t, p) => applyMove(f, t, p)}
          />

          {!started && (
            <div className="absolute inset-0 z-20 flex items-center justify-center rounded-md bg-black/50 p-4 backdrop-blur-[2px]">
              <div className="rounded-2xl border border-white/15 bg-[#262421] p-6 text-center shadow-2xl">
                <div className="mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-2xl text-3xl" style={{ backgroundColor: selectedBot.avatarBg }}>
                  {selectedBot.emoji}
                </div>
                <div className="text-xl font-extrabold text-white">
                  {selectedBot.name} ({selectedBot.rating})
                </div>
                <div className="mt-1 text-xs text-[#b9b5ad]">{selectedBot.tagline}</div>
                <button
                  type="button"
                  onClick={() => startNewGame(selectedBot)}
                  className="btn-chess-primary mt-4 w-full px-8 py-2.5 text-sm"
                >
                  Play {selectedBot.name}
                </button>
              </div>
            </div>
          )}

          {gameOverText && (
            <div className="absolute inset-0 z-20 flex items-center justify-center rounded-md bg-black/60 p-4 backdrop-blur-[2px]">
              <div className="animate-pop-in w-full max-w-sm rounded-2xl border border-white/15 bg-[#262421] p-5 text-center shadow-2xl">
                <div className="text-3xl">🏆</div>
                <h3 className="mt-1 text-xl font-extrabold text-white">{gameOverText.title}</h3>
                <p className="mt-1 text-xs text-[#b9b5ad]">{gameOverText.sub}</p>
                <div className="mt-4 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onReviewPgn(
                        buildPgn(),
                        playerColor === 'w' ? 'You' : selectedBot.name,
                        playerColor === 'b' ? 'You' : selectedBot.name
                      )
                    }
                    className="btn-chess-primary flex items-center justify-center gap-2 py-2.5 text-sm"
                  >
                    <Sparkles className="h-4 w-4" />
                    Game Review (Stockfish 19)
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

        {/* Bottom strip: You */}
        <div className="flex items-center justify-between rounded-lg bg-[#262421] px-3 py-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#81b64c]/25 text-lg">
              😎
            </div>
            <div>
              <div className="text-sm font-extrabold text-white">
                You <span className="text-xs font-normal text-[#8b877f]">({playerColor === 'w' ? 'White' : 'Black'})</span>
              </div>
              <div className="text-[11px] text-[#8b877f]">
                {opening ? opening.name : 'Powered locally by Stockfish 19 WASM'}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-0.5">
            {(playerColor === 'w' ? mat.whiteCaptured : mat.blackCaptured).slice(0, 8).map((p, i) => (
              <ChessPiece key={`${p}-${i}`} piece={p} className="h-4 w-4" />
            ))}
          </div>
        </div>
      </div>

      {/* Right: Bot Selector & Controls */}
      <div className="flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#262421]">
        <div className="border-b border-white/10 bg-[#21201d] px-4 py-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold text-white">Play Bots</h2>
            <span className="rounded bg-[#81b64c]/20 px-2 py-0.5 text-[10px] font-bold text-[#a9da78]">
              Stockfish 19 Local
            </span>
          </div>
          <p className="text-[11px] text-[#8b877f]">Warm up between tournament rounds — zero server load!</p>
        </div>

        {/* Bot roster */}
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
                    ? 'border-[#81b64c] bg-[#81b64c]/15'
                    : 'border-white/10 bg-[#21201d] hover:border-white/20'
                }`}
              >
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-lg"
                  style={{ backgroundColor: bot.avatarBg }}
                >
                  {bot.emoji}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-xs font-extrabold text-white">{bot.name}</div>
                  <div className="font-mono text-[10px] font-bold text-[#f5b82e]">{bot.rating}</div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Side selector */}
        <div className="flex items-center gap-2 px-3 pb-3">
          <span className="text-[11px] font-bold text-[#b9b5ad]">I play as:</span>
          {(['w', 'random', 'b'] as const).map((side) => (
            <button
              key={side}
              type="button"
              onClick={() => setPlayAsChoice(side)}
              className={`flex-1 cursor-pointer rounded-lg py-1.5 text-xs font-bold transition ${
                playAsChoice === side ? 'bg-[#3d3a36] text-white ring-1 ring-[#81b64c]' : 'bg-[#21201d] text-[#8b877f]'
              }`}
            >
              {side === 'w' ? 'White' : side === 'b' ? 'Black' : 'Random'}
            </button>
          ))}
        </div>

        {/* Move list */}
        <div className="mx-3 flex-1 overflow-y-auto rounded-xl bg-[#1d1b18] p-2.5 min-h-[160px] max-h-[240px]">
          {moveRows.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#6f6b64]">No moves yet. Make your opening!</div>
          ) : (
            <div className="space-y-0.5 font-mono text-xs">
              {moveRows.map((r) => (
                <div key={r.num} className="grid grid-cols-[28px_1fr_1fr] rounded px-1 py-0.5 even:bg-white/[0.03]">
                  <span className="text-[#8b877f]">{r.num}.</span>
                  <span className="font-bold text-white">{r.w?.san || ''}</span>
                  <span className="font-bold text-[#d6d2c9]">{r.b?.san || ''}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Action controls */}
        <div className="mt-3 space-y-2 border-t border-white/10 bg-[#21201d] p-3">
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={handleInstantTakeback}
              disabled={!moves.length || botThinking}
              className="btn-chess-secondary flex items-center justify-center gap-1 py-2 text-xs"
              title="Instant Takeback"
            >
              <Undo2 className="h-3.5 w-3.5" /> Undo
            </button>
            <button
              type="button"
              onClick={handleShowHint}
              disabled={!started || Boolean(gameOverText) || botThinking}
              className="btn-chess-secondary flex items-center justify-center gap-1 py-2 text-xs text-[#f5b82e]"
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
                  setGameOverText({ title: 'You Resigned', sub: `${selectedBot.name} wins this round.` });
                }}
                className="btn-chess-secondary px-3 py-2 text-xs hover:text-[#ff8581]"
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
                <div className="absolute bottom-11 right-0 z-30 w-36 rounded-xl border border-white/10 bg-[#262421] p-1 shadow-2xl">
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
