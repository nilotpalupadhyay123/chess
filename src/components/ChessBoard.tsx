import React, { useMemo, useRef, useState } from 'react';
import { Chess, Square } from 'chess.js';
import { ChessPiece } from '../chess/pieces';
import { ClassificationIcon } from './ClassificationIcon';
import { BOARD_THEMES, BoardThemeId, Color, MoveClassification } from '../types/tournament';

export interface BoardArrow {
  from: string;
  to: string;
  color: string;
}

export interface QueuedPremove {
  from: string;
  to: string;
  promotion?: string;
}

interface ChessBoardProps {
  fen: string;
  orientation: Color;
  themeId?: BoardThemeId;
  interactive?: boolean;
  playerColor?: Color | null; // null/undefined = free board (e.g. review)
  allowPremoves?: boolean;
  lastMove?: { from: string; to: string } | null;
  premoves?: QueuedPremove[];
  onPremovesChange?: (next: QueuedPremove[]) => void;
  onMove?: (from: string, to: string, promotion?: string) => boolean | void | Promise<boolean | void>;
  externalArrows?: BoardArrow[];
  drawMode?: boolean; // when true, left-click drag (or click-click) draws arrows / highlights!
  drawColor?: string;
  clearArrowsSignal?: number;
  badge?: { square: string; classification: MoveClassification } | null;
  showCoordinates?: boolean;
  className?: string;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'];

function sqToCoords(sq: string, orientation: Color): { x: number; y: number } {
  const f = sq.charCodeAt(0) - 97;
  const r = parseInt(sq[1], 10) - 1;
  if (orientation === 'w') {
    return { x: f + 0.5, y: 7 - r + 0.5 };
  }
  return { x: 7 - f + 0.5, y: r + 0.5 };
}

function parseFenBoard(fen: string): Map<string, string> {
  const map = new Map<string, string>();
  const placement = fen.split(' ')[0] || '';
  const rows = placement.split('/');
  for (let r = 0; r < 8; r++) {
    let f = 0;
    const row = rows[r] || '';
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') {
        f += parseInt(ch, 10);
      } else {
        const sq = `${FILES[f]}${8 - r}`;
        const color = ch === ch.toUpperCase() ? 'w' : 'b';
        map.set(sq, `${color}${ch.toUpperCase()}`);
        f++;
      }
    }
  }
  return map;
}

/**
 * Applies queued premoves visually (optimistically) on top of the real board map.
 */
function applyPremovesToMap(base: Map<string, string>, premoves: QueuedPremove[]): Map<string, string> {
  if (!premoves.length) return base;
  const next = new Map(base);
  for (const pm of premoves) {
    const p = next.get(pm.from);
    if (!p) continue;
    next.delete(pm.from);
    next.set(pm.to, pm.promotion ? `${p[0]}${pm.promotion.toUpperCase()}` : p);
  }
  return next;
}

function getPseudoLegalTargetsForPremove(from: string, piece: string): string[] {
  const color = piece[0];
  const type = piece[1];
  const ff = from.charCodeAt(0) - 97;
  const rr = parseInt(from[1], 10) - 1;
  const targets: string[] = [];
  const add = (f: number, r: number) => {
    if (f >= 0 && f < 8 && r >= 0 && r < 8) targets.push(`${FILES[f]}${r + 1}`);
  };

  if (type === 'P') {
    const dir = color === 'w' ? 1 : -1;
    const startRank = color === 'w' ? 1 : 6;
    add(ff, rr + dir);
    if (rr === startRank) add(ff, rr + dir * 2);
    add(ff - 1, rr + dir);
    add(ff + 1, rr + dir);
  } else if (type === 'N') {
    for (const [df, dr] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
      add(ff + df, rr + dr);
    }
  } else if (type === 'K') {
    for (let df = -1; df <= 1; df++) {
      for (let dr = -1; dr <= 1; dr++) {
        if (df || dr) add(ff + df, rr + dr);
      }
    }
    // Castling premove convenience
    if ((color === 'w' && from === 'e1') || (color === 'b' && from === 'e8')) {
      add(ff + 2, rr);
      add(ff - 2, rr);
    }
  } else {
    const dirs: Array<[number, number]> = [];
    if (type === 'B' || type === 'Q') dirs.push([1, 1], [1, -1], [-1, 1], [-1, -1]);
    if (type === 'R' || type === 'Q') dirs.push([1, 0], [-1, 0], [0, 1], [0, -1]);
    for (const [df, dr] of dirs) {
      for (let step = 1; step < 8; step++) add(ff + df * step, rr + dr * step);
    }
  }
  return targets;
}

export const ChessBoard: React.FC<ChessBoardProps> = ({
  fen,
  orientation,
  themeId = 'green',
  interactive = true,
  playerColor = null,
  allowPremoves = true,
  lastMove = null,
  premoves = [],
  onPremovesChange,
  onMove,
  externalArrows = [],
  drawMode = false,
  drawColor = 'rgba(255, 170, 0, 0.88)',
  clearArrowsSignal = 0,
  badge = null,
  showCoordinates = true,
  className = '',
}) => {
  const boardRef = useRef<HTMLDivElement>(null);
  const theme = BOARD_THEMES[themeId] || BOARD_THEMES.green;

  const [selected, setSelected] = useState<string | null>(null);
  const [dragState, setDragState] = useState<{
    from: string;
    piece: string;
    x: number;
    y: number;
  } | null>(null);
  const [promotionPending, setPromotionPending] = useState<{
    from: string;
    to: string;
    isPremove: boolean;
    color: Color;
  } | null>(null);

  // Right-click & Draw Mode arrows/highlights (Chess.com style)
  const [userArrows, setUserArrows] = useState<BoardArrow[]>([]);
  const [userHighlights, setUserHighlights] = useState<Record<string, string>>({});
  const [previewArrow, setPreviewArrow] = useState<BoardArrow | null>(null);
  const arrowDragRef = useRef<{ from: string; color: string; isRight: boolean } | null>(null);
  const drawTapOriginRef = useRef<string | null>(null);

  React.useEffect(() => {
    if (!interactive) {
      setPromotionPending(null);
      setDragState(null);
      setSelected(null);
      return;
    }
    const board = parseFenBoard(fen);
    const activePieces = playerColor ? applyPremovesToMap(board, premoves) : board;
    setSelected((prev) => {
      if (!prev) return null;
      const p = activePieces.get(prev);
      if (!p) return null;
      if (playerColor && p[0] !== playerColor) return null;
      return prev;
    });
    setDragState((prev) => {
      if (!prev) return null;
      const p = activePieces.get(prev.from);
      if (!p || p !== prev.piece) return null;
      return prev;
    });
    setPromotionPending((prev) => {
      if (!prev) return null;
      if (prev.isPremove) {
        const p = activePieces.get(prev.from);
        return p && p[0] === prev.color ? prev : null;
      }
      return null;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, interactive, playerColor]);

  React.useEffect(() => {
    if (clearArrowsSignal > 0) {
      setUserArrows([]);
      setUserHighlights({});
      setPreviewArrow(null);
      drawTapOriginRef.current = null;
    }
  }, [clearArrowsSignal]);

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
    }
  }, [fen]);

  const realPieces = useMemo(() => parseFenBoard(fen), [fen]);
  const displayPieces = useMemo(() => applyPremovesToMap(realPieces, premoves), [realPieces, premoves]);

  const isMyTurn = playerColor ? chess.turn() === playerColor : true;

  const checkedKingSquare = useMemo(() => {
    if (!chess.inCheck()) return null;
    const turn = chess.turn();
    for (const [sq, p] of realPieces.entries()) {
      if (p === `${turn}K`) return sq;
    }
    return null;
  }, [chess, realPieces]);

  const legalTargets = useMemo(() => {
    if (!selected) return new Set<string>();
    if (!interactive) return new Set<string>();
    if (playerColor && !isMyTurn) {
      if (!allowPremoves) return new Set<string>();
      const piece = displayPieces.get(selected);
      if (!piece || piece[0] !== playerColor) return new Set<string>();
      return new Set(getPseudoLegalTargetsForPremove(selected, piece));
    }
    try {
      const moves = chess.moves({ square: selected as Square, verbose: true });
      return new Set(moves.map((m) => m.to));
    } catch {
      return new Set<string>();
    }
  }, [selected, interactive, playerColor, isMyTurn, allowPremoves, displayPieces, chess]);

  const premoveSquares = useMemo(() => {
    const s = new Set<string>();
    for (const pm of premoves) {
      s.add(pm.from);
      s.add(pm.to);
    }
    return s;
  }, [premoves]);

  const getSquareFromPoint = (clientX: number, clientY: number): string | null => {
    const el = boardRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const relX = (clientX - rect.left) / rect.width;
    const relY = (clientY - rect.top) / rect.height;
    if (relX < 0 || relX >= 1 || relY < 0 || relY >= 1) return null;
    const col = Math.floor(relX * 8);
    const row = Math.floor(relY * 8);
    const file = orientation === 'w' ? FILES[col] : FILES[7 - col];
    const rank = orientation === 'w' ? RANKS[row] : RANKS[7 - row];
    return `${file}${rank}`;
  };

  const isPromotionMove = (from: string, to: string, piece: string | undefined): boolean => {
    if (!piece || piece[1] !== 'P') return false;
    return (piece[0] === 'w' && to[1] === '8') || (piece[0] === 'b' && to[1] === '1');
  };

  const attemptMoveOrPremove = (from: string, to: string, explicitPromo?: string) => {
    if (!interactive || from === to) {
      setSelected(null);
      return;
    }

    // If waiting for opponent's turn -> queue premove!
    if (playerColor && !isMyTurn) {
      if (!allowPremoves || !onPremovesChange) return;
      const piece = displayPieces.get(from);
      if (!piece || piece[0] !== playerColor) return;
      const targets = getPseudoLegalTargetsForPremove(from, piece);
      if (!targets.includes(to)) {
        setSelected(null);
        return;
      }
      if (!explicitPromo && isPromotionMove(from, to, piece)) {
        setPromotionPending({ from, to, isPremove: true, color: playerColor });
        setSelected(null);
        return;
      }
      onPremovesChange([...premoves, { from, to, promotion: explicitPromo }]);
      setSelected(null);
      return;
    }

    // Normal legal move
    const piece = realPieces.get(from);
    if (!piece) {
      setSelected(null);
      return;
    }
    if (playerColor && piece[0] !== playerColor) {
      setSelected(null);
      return;
    }

    const moves = chess.moves({ square: from as Square, verbose: true });
    const match = moves.find((m) => m.to === to);
    if (!match) {
      // Allow switching selection to another own piece
      const targetPiece = realPieces.get(to);
      if (targetPiece && (!playerColor || targetPiece[0] === playerColor) && targetPiece[0] === chess.turn()) {
        setSelected(to);
      } else {
        setSelected(null);
      }
      return;
    }

    if (!explicitPromo && match.promotion) {
      setPromotionPending({ from, to, isPremove: false, color: piece[0] as Color });
      setSelected(null);
      return;
    }

    onMove?.(from, to, explicitPromo || (match.promotion ? 'q' : undefined));
    setSelected(null);
    setUserArrows([]);
    setUserHighlights({});
  };

  const toggleArrow = (fromSq: string, toSq: string, color: string) => {
    setUserArrows((prev) => {
      const idx = prev.findIndex((a) => a.from === fromSq && a.to === toSq);
      if (idx >= 0) {
        if (prev[idx].color === color) return prev.filter((_, i) => i !== idx);
        return prev.map((a, i) => (i === idx ? { from: fromSq, to: toSq, color } : a));
      }
      return [...prev, { from: fromSq, to: toSq, color }];
    });
  };

  const toggleHighlight = (sq: string, color: string) => {
    setUserHighlights((prev) => {
      const next = { ...prev };
      if (next[sq] === color) delete next[sq];
      else next[sq] = color;
      return next;
    });
  };

  const handlePointerDown = (e: React.PointerEvent, sq: string) => {
    // Right-click ALWAYS draws arrows/highlights (even during review/live/spectator!)
    if (e.button === 2) {
      e.preventDefault();
      e.stopPropagation();
      const color = e.shiftKey
        ? 'rgba(129, 182, 76, 0.88)'
        : e.altKey
        ? 'rgba(92, 139, 176, 0.88)'
        : e.ctrlKey
        ? 'rgba(235, 97, 80, 0.88)'
        : drawColor;
      arrowDragRef.current = { from: sq, color, isRight: true };
      setPreviewArrow(null);
      boardRef.current?.setPointerCapture?.(e.pointerId);
      return;
    }
    if (e.button !== 0) return;

    // Dedicated Draw Arrow mode (works seamlessly on trackpads & touch!)
    if (drawMode) {
      e.preventDefault();
      e.stopPropagation();
      arrowDragRef.current = { from: sq, color: drawColor, isRight: false };
      setPreviewArrow(null);
      boardRef.current?.setPointerCapture?.(e.pointerId);
      return;
    }

    // Left click outside drawMode clears user drawings
    if (userArrows.length || Object.keys(userHighlights).length) {
      setUserArrows([]);
      setUserHighlights({});
    }

    if (!interactive) return;

    const pieces = playerColor && !isMyTurn ? displayPieces : realPieces;
    const piece = pieces.get(sq);

    // If a piece is already selected and clicking a target square -> move!
    if (selected && selected !== sq && legalTargets.has(sq)) {
      attemptMoveOrPremove(selected, sq);
      return;
    }

    const canPickPiece =
      piece &&
      (playerColor
        ? piece[0] === playerColor && (isMyTurn ? chess.turn() === playerColor : allowPremoves)
        : piece[0] === chess.turn());

    if (canPickPiece && piece) {
      e.preventDefault();
      setSelected(sq);
      const rect = boardRef.current?.getBoundingClientRect();
      if (rect) {
        setDragState({
          from: sq,
          piece,
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
        });
        boardRef.current?.setPointerCapture?.(e.pointerId);
      }
    } else {
      setSelected(null);
    }
  };

  const handleBoardPointerMove = (e: React.PointerEvent) => {
    if (arrowDragRef.current) {
      const hoverSq = getSquareFromPoint(e.clientX, e.clientY);
      if (hoverSq && hoverSq !== arrowDragRef.current.from) {
        setPreviewArrow({
          from: arrowDragRef.current.from,
          to: hoverSq,
          color: arrowDragRef.current.color,
        });
      } else {
        setPreviewArrow(null);
      }
      return;
    }
    if (!dragState || !boardRef.current) return;
    const rect = boardRef.current.getBoundingClientRect();
    setDragState((prev) =>
      prev ? { ...prev, x: e.clientX - rect.left, y: e.clientY - rect.top } : null
    );
  };

  const handleBoardPointerUp = (e: React.PointerEvent) => {
    if (arrowDragRef.current) {
      const { from: fromSq, color, isRight } = arrowDragRef.current;
      arrowDragRef.current = null;
      setPreviewArrow(null);
      try {
        boardRef.current?.releasePointerCapture?.(e.pointerId);
      } catch {
        // ignore
      }
      const toSq = getSquareFromPoint(e.clientX, e.clientY);

      if (!toSq || toSq === fromSq) {
        // Right-click tap cancels queued premoves if any exist
        if (isRight && premoves.length > 0 && onPremovesChange) {
          onPremovesChange([]);
          setSelected(null);
          return;
        }
        // In drawMode allow tap-tap arrow drawing (tap origin -> tap target), or highlight same square
        if (!isRight && drawTapOriginRef.current && drawTapOriginRef.current !== fromSq) {
          const origin = drawTapOriginRef.current;
          toggleArrow(origin, fromSq, color);
          setUserHighlights((prev) => {
            if (!prev[origin]) return prev;
            const next = { ...prev };
            delete next[origin];
            return next;
          });
          drawTapOriginRef.current = null;
          return;
        }
        if (!isRight) {
          drawTapOriginRef.current = drawTapOriginRef.current === fromSq ? null : fromSq;
        }
        toggleHighlight(fromSq, color.replace(/0\.88\)$/, '0.52)').replace(/0\.85\)$/, '0.52)'));
      } else {
        drawTapOriginRef.current = null;
        toggleArrow(fromSq, toSq, color);
      }
      return;
    }

    if (!dragState) return;
    try {
      boardRef.current?.releasePointerCapture?.(e.pointerId);
    } catch {
      // ignore
    }
    const targetSq = getSquareFromPoint(e.clientX, e.clientY);
    const fromSq = dragState.from;
    setDragState(null);
    if (targetSq && targetSq !== fromSq) {
      attemptMoveOrPremove(fromSq, targetSq);
    }
  };

  const handleBoardPointerCancel = (e: React.PointerEvent) => {
    try {
      boardRef.current?.releasePointerCapture?.(e.pointerId);
    } catch {
      // ignore
    }
    arrowDragRef.current = null;
    setPreviewArrow(null);
    setDragState(null);
  };

  const renderedRanks = orientation === 'w' ? RANKS : [...RANKS].reverse();
  const renderedFiles = orientation === 'w' ? FILES : [...FILES].reverse();
  const allArrows = [
    ...externalArrows,
    ...userArrows,
    ...(previewArrow ? [previewArrow] : []),
  ];
  const squareCountPx = boardRef.current ? boardRef.current.clientWidth / 8 : 64;

  return (
    <div className={`relative select-none ${className}`}>
      <div
        ref={boardRef}
        className="chess-board-no-select relative grid aspect-square w-full grid-cols-8 grid-rows-8 overflow-hidden rounded-[6px] shadow-[0_12px_36px_rgba(0,0,0,0.45)]"
        onPointerMove={handleBoardPointerMove}
        onPointerUp={handleBoardPointerUp}
        onPointerCancel={handleBoardPointerCancel}
        onContextMenu={(e) => e.preventDefault()}
      >
        {renderedRanks.map((rank, rIdx) =>
          renderedFiles.map((file, fIdx) => {
            const sq = `${file}${rank}`;
            const fileCode = file.charCodeAt(0) - 97;
            const rankNum = parseInt(rank, 10) - 1;
            const isLight = (fileCode + rankNum) % 2 === 1;

            const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq);
            const isLastDest = lastMove && lastMove.to === sq;
            const isSelected = selected === sq;
            const isDrawOrigin = drawMode && drawTapOriginRef.current === sq;
            const isPremove = premoveSquares.has(sq);
            const isChecked = checkedKingSquare === sq;
            const piece = displayPieces.get(sq);
            const isDraggedOrigin = dragState?.from === sq;
            const isTarget = legalTargets.has(sq);
            const customHighlight = userHighlights[sq];

            let bg = isLight ? theme.light : theme.dark;
            if (isLast || isSelected || isDrawOrigin) {
              bg = isLight ? theme.highlightLight : theme.highlightDark;
            }
            if (isPremove) {
              bg = isLight ? theme.premoveLight : theme.premoveDark;
            }

            const coordColor = isLight ? theme.dark : theme.light;
            const isEdgeBottom = rIdx === 7;
            const isEdgeLeft = fIdx === 0;

            return (
              <div
                key={sq}
                data-square={sq}
                className={`relative flex items-center justify-center ${
                  isChecked ? 'chess-square-check' : ''
                } ${isLastDest && piece ? 'animate-capture-flash' : ''}`}
                style={{ backgroundColor: bg }}
                onPointerDown={(e) => handlePointerDown(e, sq)}
              >
                {customHighlight && (
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{ backgroundColor: customHighlight }}
                  />
                )}

                {showCoordinates && isEdgeLeft && (
                  <span
                    className="pointer-events-none absolute left-[3px] top-[2px] text-[9px] font-bold leading-none sm:text-[10px]"
                    style={{ color: coordColor }}
                  >
                    {rank}
                  </span>
                )}
                {showCoordinates && isEdgeBottom && (
                  <span
                    className="pointer-events-none absolute bottom-[2px] right-[3px] text-[9px] font-bold leading-none sm:text-[10px]"
                    style={{ color: coordColor }}
                  >
                    {file}
                  </span>
                )}

                {/* Legal move / capture dot */}
                {isTarget && !piece && (
                  <div
                    className="pointer-events-none h-[28%] w-[28%] rounded-full"
                    style={{ backgroundColor: 'rgba(0,0,0,0.18)' }}
                  />
                )}
                {isTarget && piece && (
                  <div
                    className="pointer-events-none absolute inset-[5%] rounded-full border-[5px] sm:border-[6px]"
                    style={{ borderColor: 'rgba(0,0,0,0.18)' }}
                  />
                )}

                {/* Piece */}
                {piece && !isDraggedOrigin && (
                  <div
                    className={`pointer-events-none h-[84%] w-[84%] transition-transform duration-75 ${
                      isLastDest ? 'animate-piece-settle' : ''
                    }`}
                  >
                    <ChessPiece piece={piece} className="h-full w-full" />
                  </div>
                )}

                {/* Game Review move classification badge (custom SVG!) */}
                {badge && badge.square === sq && (
                  <div className="animate-pop-in pointer-events-none absolute right-[2px] top-[2px] z-20 drop-shadow-[0_2px_4px_rgba(0,0,0,0.55)]">
                    <ClassificationIcon classification={badge.classification} size={23} />
                  </div>
                )}
              </div>
            );
          })
        )}

        {/* Vector Arrow Overlay (Best-move arrows & right-click arrows) */}
        {allArrows.length > 0 && (
          <svg
            viewBox="0 0 8 8"
            className="pointer-events-none absolute inset-0 z-10 h-full w-full"
          >
            <defs>
              {allArrows.map((a, i) => (
                <marker
                  key={`mk-${i}`}
                  id={`arrow-${i}`}
                  markerWidth="2.8"
                  markerHeight="2.8"
                  refX="1.8"
                  refY="1.4"
                  orient="auto"
                >
                  <polygon points="0 0, 2.8 1.4, 0 2.8" fill={a.color} />
                </marker>
              ))}
            </defs>
            {allArrows.map((a, i) => {
              const s = sqToCoords(a.from, orientation);
              const e = sqToCoords(a.to, orientation);
              const dx = e.x - s.x;
              const dy = e.y - s.y;
              const len = Math.hypot(dx, dy) || 1;
              const ux = dx / len;
              const uy = dy / len;
              const x1 = s.x + ux * 0.25;
              const y1 = s.y + uy * 0.25;
              const x2 = e.x - ux * 0.24;
              const y2 = e.y - uy * 0.24;
              return (
                <line
                  key={`ln-${i}-${a.from}-${a.to}`}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={a.color}
                  strokeWidth="0.19"
                  strokeLinecap="round"
                  markerEnd={`url(#arrow-${i})`}
                />
              );
            })}
          </svg>
        )}

        {/* Dragged Piece floating under pointer */}
        {dragState && (
          <div
            className="pointer-events-none absolute z-30"
            style={{
              width: squareCountPx * 1.12,
              height: squareCountPx * 1.12,
              left: dragState.x - squareCountPx * 0.56,
              top: dragState.y - squareCountPx * 0.62,
            }}
          >
            <ChessPiece piece={dragState.piece} className="h-full w-full" />
          </div>
        )}

        {/* Promotion Chooser Popover */}
        {promotionPending && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/55 backdrop-blur-[1px]">
            <div className="animate-pop-in rounded-xl border border-white/15 bg-[#262421] p-3 shadow-2xl">
              <div className="mb-2 text-center text-xs font-semibold uppercase tracking-wider text-[#b9b5ad]">
                Promote Pawn
              </div>
              <div className="flex gap-2">
                {(['q', 'r', 'b', 'n'] as const).map((promo) => (
                  <button
                    key={promo}
                    type="button"
                    onClick={() => {
                      const pending = promotionPending;
                      setPromotionPending(null);
                      attemptMoveOrPremove(pending.from, pending.to, promo);
                    }}
                    className="flex h-14 w-14 cursor-pointer items-center justify-center rounded-lg bg-[#383531] transition hover:scale-105 hover:bg-[#81b64c]/30"
                  >
                    <ChessPiece piece={`${promotionPending.color}${promo.toUpperCase()}`} className="h-11 w-11" />
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setPromotionPending(null)}
                className="mt-2 w-full cursor-pointer text-xs text-[#8b877f] hover:text-white"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Subtle premove indicator badge */}
      {premoves.length > 0 && (
        <div className="mt-1.5 flex items-center justify-between rounded-md bg-[#ca3431]/20 px-2.5 py-1 text-[11px] font-medium text-[#ff9f9b]">
          <span>
            {premoves.length} premove{premoves.length > 1 ? 's' : ''} queued (right-click board or press ← to cancel)
          </span>
          {onPremovesChange && (
            <button
              type="button"
              onClick={() => onPremovesChange([])}
              className="cursor-pointer underline hover:text-white"
            >
              Clear
            </button>
          )}
        </div>
      )}
    </div>
  );
};
