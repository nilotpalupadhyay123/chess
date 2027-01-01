import React, { useEffect, useRef } from 'react';
import { GitBranch, X } from 'lucide-react';
import { Color, MoveClassification } from '../types/tournament';
import { ClassificationIcon } from './ClassificationIcon';

export interface MainMoveDisplay {
  ply: number;
  san: string;
  uci?: string;
  from: string;
  to: string;
  promotion?: string;
  color: Color;
  fen: string;
  classification?: MoveClassification;
}

export interface VariationMoveNode {
  id: string;
  ply: number;
  san: string;
  uci: string;
  from: string;
  to: string;
  promotion?: string;
  fen: string;
  color: Color;
  /** Alternative sub-variations replacing THIS move */
  alternatives?: VariationMoveNode[][];
}

/** Key = main-game ply index AFTER which the branch diverges (-1 = from starting position). */
export type MainBranchMap = Record<number, VariationMoveNode[][]>;

export interface VariationStep {
  branchIdx: number;
  moveIdx: number;
}

export interface VariationCursor {
  basePly: number;
  path: VariationStep[];
}

export function cursorKey(cursor: VariationCursor): string {
  return `${cursor.basePly}:${cursor.path.map((s) => `${s.branchIdx}.${s.moveIdx}`).join('/')}`;
}

export function sameCursor(a: VariationCursor | null, b: VariationCursor | null): boolean {
  if (!a || !b) return a === b;
  return cursorKey(a) === cursorKey(b);
}

function makeNodeId(): string {
  return `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function cloneBranchMap(map: MainBranchMap): MainBranchMap {
  const out: MainBranchMap = {};
  for (const [k, list] of Object.entries(map)) {
    out[Number(k)] = list.map(cloneLine);
  }
  return out;
}

function cloneLine(line: VariationMoveNode[]): VariationMoveNode[] {
  return line.map((n) => ({
    ...n,
    ...(n.alternatives ? { alternatives: n.alternatives.map(cloneLine) } : {}),
  }));
}

function sameMove(
  a: { from: string; to: string; promotion?: string },
  b: { from: string; to: string; promotion?: string }
): boolean {
  return a.from === b.from && a.to === b.to && (a.promotion || '') === (b.promotion || '');
}

/** Resolves the array of moves leading up to (and including) `cursor`, plus the target node itself. */
export function resolveCursorLine(
  branches: MainBranchMap,
  cursor: VariationCursor
): {
  line: VariationMoveNode[];
  node: VariationMoveNode;
  prefixNodes: VariationMoveNode[];
} | null {
  let currentList: VariationMoveNode[][] | undefined = branches[cursor.basePly];
  const prefixNodes: VariationMoveNode[] = [];
  for (let i = 0; i < cursor.path.length; i++) {
    const step = cursor.path[i];
    const line: VariationMoveNode[] | undefined = currentList?.[step.branchIdx];
    const node: VariationMoveNode | undefined = line?.[step.moveIdx];
    if (!line || !node) return null;
    if (i === cursor.path.length - 1) {
      for (let m = 0; m <= step.moveIdx; m++) prefixNodes.push(line[m]);
      return { line, node, prefixNodes };
    }
    // Include moves strictly before the diverged move
    for (let m = 0; m < step.moveIdx; m++) prefixNodes.push(line[m]);
    currentList = node.alternatives;
  }
  return null;
}

export function getActiveVariationNode(
  branches: MainBranchMap,
  cursor: VariationCursor | null
): VariationMoveNode | null {
  if (!cursor) return null;
  return resolveCursorLine(branches, cursor)?.node ?? null;
}

export function getVariationNodesToCursor(
  branches: MainBranchMap,
  cursor: VariationCursor | null
): VariationMoveNode[] {
  if (!cursor) return [];
  return resolveCursorLine(branches, cursor)?.prefixNodes ?? [];
}

/**
 * Adds a single move from either the main game (plyIndex) or inside a variation (cursor),
 * reusing existing branches if the move already exists, or creating a nested sub-variation.
 */
export function addMoveToTree(opts: {
  branches: MainBranchMap;
  mainMoves: MainMoveDisplay[];
  plyIndex: number;
  cursor: VariationCursor | null;
  move: { from: string; to: string; promotion?: string; san: string; uci: string; fen: string; color: Color };
}): { branches: MainBranchMap; plyIndex: number; cursor: VariationCursor | null } {
  const { mainMoves, move } = opts;

  // Case 1: Currently on the main game line
  if (!opts.cursor) {
    const nextIdx = opts.plyIndex + 1;
    if (nextIdx >= 0 && nextIdx < mainMoves.length) {
      const realNext = mainMoves[nextIdx];
      const realPromo = realNext.promotion || (realNext.uci && realNext.uci.length > 4 ? realNext.uci[4] : undefined);
      if (sameMove(move, { from: realNext.from, to: realNext.to, promotion: realPromo })) {
        return { branches: opts.branches, plyIndex: nextIdx, cursor: null };
      }
    }

    const nextMap = cloneBranchMap(opts.branches);
    const list = nextMap[opts.plyIndex] || [];
    const existingIdx = list.findIndex((br) => br[0] && sameMove(br[0], move));
    if (existingIdx >= 0) {
      return {
        branches: nextMap,
        plyIndex: opts.plyIndex,
        cursor: { basePly: opts.plyIndex, path: [{ branchIdx: existingIdx, moveIdx: 0 }] },
      };
    }

    const node: VariationMoveNode = {
      id: makeNodeId(),
      ply: opts.plyIndex + 2, // basePly=-1 => ply 1 (1. White)
      san: move.san,
      uci: move.uci,
      from: move.from,
      to: move.to,
      ...(move.promotion ? { promotion: move.promotion } : {}),
      fen: move.fen,
      color: move.color,
    };
    list.push([node]);
    nextMap[opts.plyIndex] = list;
    return {
      branches: nextMap,
      plyIndex: opts.plyIndex,
      cursor: { basePly: opts.plyIndex, path: [{ branchIdx: list.length - 1, moveIdx: 0 }] },
    };
  }

  // Case 2: Currently inside a variation
  const nextMap = cloneBranchMap(opts.branches);
  const resolved = resolveCursorLine(nextMap, opts.cursor);
  if (!resolved) {
    return { branches: opts.branches, plyIndex: opts.plyIndex, cursor: null };
  }

  const lastStep = opts.cursor.path[opts.cursor.path.length - 1];
  const nextMoveIdx = lastStep.moveIdx + 1;

  // If next move already exists in this line
  if (nextMoveIdx < resolved.line.length) {
    const nextNode = resolved.line[nextMoveIdx];
    if (sameMove(nextNode, move)) {
      return {
        branches: nextMap,
        plyIndex: opts.plyIndex,
        cursor: {
          basePly: opts.cursor.basePly,
          path: [...opts.cursor.path.slice(0, -1), { branchIdx: lastStep.branchIdx, moveIdx: nextMoveIdx }],
        },
      };
    }
    // Diverges from nextNode: add/reuse nested alternative on nextNode
    const alts = nextNode.alternatives || [];
    const existingAltIdx = alts.findIndex((br) => br[0] && sameMove(br[0], move));
    if (existingAltIdx >= 0) {
      return {
        branches: nextMap,
        plyIndex: opts.plyIndex,
        cursor: {
          basePly: opts.cursor.basePly,
          path: [
            ...opts.cursor.path.slice(0, -1),
            { branchIdx: lastStep.branchIdx, moveIdx: nextMoveIdx },
            { branchIdx: existingAltIdx, moveIdx: 0 },
          ],
        },
      };
    }
    const subNode: VariationMoveNode = {
      id: makeNodeId(),
      ply: nextNode.ply,
      san: move.san,
      uci: move.uci,
      from: move.from,
      to: move.to,
      ...(move.promotion ? { promotion: move.promotion } : {}),
      fen: move.fen,
      color: move.color,
    };
    alts.push([subNode]);
    nextNode.alternatives = alts;
    return {
      branches: nextMap,
      plyIndex: opts.plyIndex,
      cursor: {
        basePly: opts.cursor.basePly,
        path: [
          ...opts.cursor.path.slice(0, -1),
          { branchIdx: lastStep.branchIdx, moveIdx: nextMoveIdx },
          { branchIdx: alts.length - 1, moveIdx: 0 },
        ],
      },
    };
  }

  // At the end of the current variation line: append directly!
  const appended: VariationMoveNode = {
    id: makeNodeId(),
    ply: resolved.node.ply + 1,
    san: move.san,
    uci: move.uci,
    from: move.from,
    to: move.to,
    ...(move.promotion ? { promotion: move.promotion } : {}),
    fen: move.fen,
    color: move.color,
  };
  resolved.line.push(appended);
  return {
    branches: nextMap,
    plyIndex: opts.plyIndex,
    cursor: {
      basePly: opts.cursor.basePly,
      path: [...opts.cursor.path.slice(0, -1), { branchIdx: lastStep.branchIdx, moveIdx: nextMoveIdx }],
    },
  };
}

/** Step one move backward from `cursor` (returns `cursor: null` & `plyIndex: basePly` when leaving root branch). */
export function stepCursorLeft(
  cursor: VariationCursor
): { cursor: VariationCursor | null; plyIndex?: number } {
  const last = cursor.path[cursor.path.length - 1];
  if (last.moveIdx > 0) {
    return {
      cursor: {
        basePly: cursor.basePly,
        path: [...cursor.path.slice(0, -1), { branchIdx: last.branchIdx, moveIdx: last.moveIdx - 1 }],
      },
    };
  }
  if (cursor.path.length > 1) {
    // Go back to the move strictly BEFORE the diverged node in the parent line
    const parentStep = cursor.path[cursor.path.length - 2];
    if (parentStep.moveIdx > 0) {
      return {
        cursor: {
          basePly: cursor.basePly,
          path: [...cursor.path.slice(0, -2), { branchIdx: parentStep.branchIdx, moveIdx: parentStep.moveIdx - 1 }],
        },
      };
    }
    return stepCursorLeft({ basePly: cursor.basePly, path: cursor.path.slice(0, -1) });
  }
  return { cursor: null, plyIndex: cursor.basePly };
}

export function stepCursorRight(
  branches: MainBranchMap,
  cursor: VariationCursor
): VariationCursor {
  const resolved = resolveCursorLine(branches, cursor);
  if (!resolved) return cursor;
  const last = cursor.path[cursor.path.length - 1];
  if (last.moveIdx + 1 >= resolved.line.length) return cursor;
  return {
    basePly: cursor.basePly,
    path: [...cursor.path.slice(0, -1), { branchIdx: last.branchIdx, moveIdx: last.moveIdx + 1 }],
  };
}

export function stepCursorStart(cursor: VariationCursor): VariationCursor {
  const last = cursor.path[cursor.path.length - 1];
  return {
    basePly: cursor.basePly,
    path: [...cursor.path.slice(0, -1), { branchIdx: last.branchIdx, moveIdx: 0 }],
  };
}

export function stepCursorEnd(
  branches: MainBranchMap,
  cursor: VariationCursor
): VariationCursor {
  const resolved = resolveCursorLine(branches, cursor);
  if (!resolved) return cursor;
  const last = cursor.path[cursor.path.length - 1];
  return {
    basePly: cursor.basePly,
    path: [...cursor.path.slice(0, -1), { branchIdx: last.branchIdx, moveIdx: resolved.line.length - 1 }],
  };
}

/**
 * Deletes an entire variation branch identified by `(basePly, branchPath)`
 * where `branchPath` is `[branchIdx]` for root branch or `[b0, m0, b1, m1, ..., bLast]`.
 */
export function deleteBranchFromTree(
  branches: MainBranchMap,
  basePly: number,
  parentPath: VariationStep[],
  branchIdx: number
): MainBranchMap {
  const nextMap = cloneBranchMap(branches);
  if (parentPath.length === 0) {
    const list = nextMap[basePly];
    if (!list) return nextMap;
    const filtered = list.filter((_, i) => i !== branchIdx);
    if (filtered.length > 0) nextMap[basePly] = filtered;
    else delete nextMap[basePly];
    return nextMap;
  }

  let currentList: VariationMoveNode[][] | undefined = nextMap[basePly];
  for (let i = 0; i < parentPath.length; i++) {
    const st = parentPath[i];
    const node: VariationMoveNode | undefined = currentList?.[st.branchIdx]?.[st.moveIdx];
    if (!node) return nextMap;
    if (i === parentPath.length - 1) {
      if (!node.alternatives) return nextMap;
      const filtered = node.alternatives.filter((_, idx: number) => idx !== branchIdx);
      if (filtered.length > 0) node.alternatives = filtered;
      else delete node.alternatives;
      return nextMap;
    }
    currentList = node.alternatives;
  }
  return nextMap;
}

export function countAllVariations(branches: MainBranchMap): number {
  const countLines = (lines: VariationMoveNode[][] | undefined): number => {
    if (!lines) return 0;
    let total = lines.length;
    for (const line of lines) {
      for (const node of line) {
        total += countLines(node.alternatives);
      }
    }
    return total;
  };
  let sum = 0;
  for (const list of Object.values(branches)) sum += countLines(list);
  return sum;
}

export function formatMoveNumber(ply: number, color: Color, forceBlack = false): string {
  const num = Math.ceil(ply / 2);
  if (color === 'w') return `${num}.`;
  return forceBlack ? `${num}...` : '';
}

function isCursorInsideBranch(
  activeCursor: VariationCursor | null,
  basePly: number,
  parentPath: VariationStep[],
  branchIdx: number
): boolean {
  if (!activeCursor || activeCursor.basePly !== basePly) return false;
  if (activeCursor.path.length <= parentPath.length) return false;
  for (let i = 0; i < parentPath.length; i++) {
    if (
      activeCursor.path[i].branchIdx !== parentPath[i].branchIdx ||
      activeCursor.path[i].moveIdx !== parentPath[i].moveIdx
    ) {
      return false;
    }
  }
  return activeCursor.path[parentPath.length].branchIdx === branchIdx;
}

interface VariationMoveListProps {
  mainMoves: MainMoveDisplay[];
  branches: MainBranchMap;
  plyIndex: number;
  cursor: VariationCursor | null;
  onSelectMainPly: (idx: number) => void;
  onSelectCursor: (cursor: VariationCursor) => void;
  onDeleteBranch: (basePly: number, parentPath: VariationStep[], branchIdx: number) => void;
  maxHeightClass?: string;
}

export const VariationMoveList: React.FC<VariationMoveListProps> = ({
  mainMoves,
  branches,
  plyIndex,
  cursor,
  onSelectMainPly,
  onSelectCursor,
  onDeleteBranch,
  maxHeightClass = 'max-h-64',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeElRef = useRef<HTMLButtonElement | null>(null);

  const activeKey = cursor ? cursorKey(cursor) : `main:${plyIndex}`;

  // Auto-scroll active main move or nested variation move smoothly inside the box (never scrolls page)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (!cursor && plyIndex < 0) {
      container.scrollTop = 0;
      return;
    }
    const el = activeElRef.current;
    if (!el) return;
    const cRect = container.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    const deltaTop = eRect.top - cRect.top;
    const deltaBottom = eRect.bottom - cRect.bottom;
    if (deltaTop < 0) container.scrollTop += deltaTop - 6;
    else if (deltaBottom > 0) container.scrollTop += deltaBottom + 6;
  }, [activeKey, cursor, plyIndex, mainMoves.length]);

  const renderBranchLines = (
    basePly: number,
    parentPath: VariationStep[],
    lines: VariationMoveNode[][] | undefined,
    depth: number
  ): React.ReactNode => {
    if (!lines || lines.length === 0) return null;
    return (
      <div className={`space-y-1 ${depth === 0 ? 'mb-1 ml-6 mt-0.5' : 'ml-3 mt-1'}`}>
        {lines.map((line, branchIdx) => {
          const isCurrentLine = isCursorInsideBranch(cursor, basePly, parentPath, branchIdx);
          return (
            <div
              key={`${basePly}-${branchIdx}-${line[0]?.id || branchIdx}`}
              className={`group/br rounded-lg border-l-2 px-2 py-1 text-[11px] transition ${
                isCurrentLine
                  ? 'border-[#a78bfa] bg-[#8f5cc9]/15'
                  : 'border-[#8f5cc9]/45 bg-black/25 hover:bg-black/35'
              }`}
            >
              <div className="flex items-start justify-between gap-1">
                <div className="flex flex-wrap items-center gap-x-0.5 gap-y-0.5 font-mono-tabular leading-snug">
                  <GitBranch className="mr-1 h-3 w-3 shrink-0 text-[#b794f4]/80" />
                  {line.map((node, moveIdx) => {
                    const nodeCursor: VariationCursor = {
                      basePly,
                      path: [...parentPath, { branchIdx, moveIdx }],
                    };
                    const isActive = sameCursor(cursor, nodeCursor);
                    const showNum = moveIdx === 0 || node.color === 'w';
                    const numLabel = showNum ? formatMoveNumber(node.ply, node.color, true) : '';
                    return (
                      <button
                        key={node.id}
                        type="button"
                        ref={isActive ? activeElRef : undefined}
                        onClick={() => onSelectCursor(nodeCursor)}
                        className={`cursor-pointer rounded px-1 py-0.5 font-semibold transition ${
                          isActive
                            ? 'bg-[#8f5cc9] text-white shadow-sm'
                            : 'text-[#ddd6fe] hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        {numLabel && <span className="mr-0.5 text-[#9d8cc2]">{numLabel}</span>}
                        {node.san}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteBranch(basePly, parentPath, branchIdx)}
                  title="Remove this tried line"
                  aria-label="Remove variation"
                  className="mt-0.5 shrink-0 cursor-pointer rounded p-0.5 text-[#8b877f] opacity-70 transition hover:bg-red-500/20 hover:text-red-300 hover:opacity-100"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
              {/* Render any nested sub-variations branching off moves in this line */}
              {line.map((node, moveIdx) =>
                node.alternatives && node.alternatives.length > 0 ? (
                  <React.Fragment key={`alt-${node.id}`}>
                    {renderBranchLines(
                      basePly,
                      [...parentPath, { branchIdx, moveIdx }],
                      node.alternatives,
                      depth + 1
                    )}
                  </React.Fragment>
                ) : null
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const rows: Array<{ num: number; wIdx: number; bIdx: number; w?: MainMoveDisplay; b?: MainMoveDisplay }> = [];
  for (let i = 0; i < mainMoves.length; i += 2) {
    rows.push({
      num: Math.floor(i / 2) + 1,
      wIdx: i,
      bIdx: i + 1,
      w: mainMoves[i],
      b: mainMoves[i + 1],
    });
  }

  return (
    <div
      ref={containerRef}
      className={`${maxHeightClass} min-h-[140px] overflow-y-auto rounded-xl border border-white/8 bg-[#1d1b18] p-2`}
    >
      {mainMoves.length === 0 ? (
        branches[-1] && branches[-1].length > 0 ? (
          <div className="space-y-1">
            <div className="px-1 text-[10px] font-semibold text-[#8b877f]">
              Exploring from starting position
            </div>
            {renderBranchLines(-1, [], branches[-1], 0)}
          </div>
        ) : (
          <div className="py-6 text-center text-xs text-[#8b877f]">
            No moves loaded yet. Drag pieces freely or paste a PGN.
          </div>
        )
      ) : (
        <div className="space-y-0.5 font-mono-tabular text-xs">
          {rows.map((r) => {
            const wActive = !cursor && plyIndex === r.wIdx;
            const bActive = !cursor && plyIndex === r.bIdx;
            const wAlts = branches[r.wIdx - 1];
            const bAlts = r.b ? branches[r.bIdx - 1] : undefined;
            const isBranchSourceW = cursor && !wActive && cursor.basePly === r.wIdx - 1;
            const isBranchSourceB = cursor && !bActive && cursor.basePly === r.bIdx - 1;

            return (
              <React.Fragment key={r.num}>
                <div className="grid grid-cols-[28px_1fr_1fr] items-center gap-1 rounded px-1 py-0.5 even:bg-white/[0.02]">
                  <span className="text-[11px] text-[#8b877f]">{r.num}.</span>
                  {r.w ? (
                    <button
                      type="button"
                      ref={wActive ? activeElRef : undefined}
                      onClick={() => onSelectMainPly(r.wIdx)}
                      className={`flex cursor-pointer items-center justify-between gap-1 rounded px-1.5 py-0.5 text-left font-bold transition ${
                        wActive
                          ? 'bg-[#81b64c]/30 text-white ring-1 ring-[#81b64c]'
                          : isBranchSourceW
                          ? 'bg-[#8f5cc9]/15 text-[#e4cdff] ring-1 ring-[#8f5cc9]/40'
                          : 'text-[#e5e2dc] hover:bg-white/10'
                      }`}
                    >
                      <span className="truncate">{r.w.san}</span>
                      {r.w.classification && (
                        <ClassificationIcon classification={r.w.classification} size={15} className="shrink-0" />
                      )}
                    </button>
                  ) : (
                    <span />
                  )}
                  {r.b ? (
                    <button
                      type="button"
                      ref={bActive ? activeElRef : undefined}
                      onClick={() => onSelectMainPly(r.bIdx)}
                      className={`flex cursor-pointer items-center justify-between gap-1 rounded px-1.5 py-0.5 text-left font-bold transition ${
                        bActive
                          ? 'bg-[#81b64c]/30 text-white ring-1 ring-[#81b64c]'
                          : isBranchSourceB
                          ? 'bg-[#8f5cc9]/15 text-[#e4cdff] ring-1 ring-[#8f5cc9]/40'
                          : 'text-[#cfcbc2] hover:bg-white/10'
                      }`}
                    >
                      <span className="truncate">{r.b.san}</span>
                      {r.b.classification && (
                        <ClassificationIcon classification={r.b.classification} size={15} className="shrink-0" />
                      )}
                    </button>
                  ) : (
                    <span />
                  )}
                </div>

                {/* Inline nested Chess.com-style alternative lines for White and/or Black */}
                {wAlts && wAlts.length > 0 && renderBranchLines(r.wIdx - 1, [], wAlts, 0)}
                {bAlts && bAlts.length > 0 && renderBranchLines(r.bIdx - 1, [], bAlts, 0)}
              </React.Fragment>
            );
          })}

          {/* Any line tried AFTER the very last move of the game */}
          {branches[mainMoves.length - 1] && branches[mainMoves.length - 1].length > 0 && (
            <div className="pt-1">
              {renderBranchLines(mainMoves.length - 1, [], branches[mainMoves.length - 1], 0)}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
