import { Chess } from 'chess.js';
import { detectOpening, isBookPly } from '../chess/openings';
import {
  AnalyzedMove,
  BotProfile,
  Color,
  GameReviewReport,
  MoveClassification,
} from '../types/tournament';

export interface EngineLine {
  multipv: number;
  cp: number;
  mate: number | null;
  pvUci: string[];
  pvSan: string[];
  depth: number;
}

export type StockfishVariant = 'lite' | 'full';

export interface EngineDownloadProgress {
  percent: number; // 0..1
  loaded: number;
  total: number;
  speedBytesPerSec: number;
  speedText: string;
  eta: number;
  etaText: string;
}

const sharedReviewClients = new Map<StockfishVariant, StockfishClient>();
const FULL_WASM_CACHE_NAME = 'nyca-stockfish-full-v2';
const FULL_WASM_EXPECTED_BYTES = 99_169_054;
const FULL_PARALLEL_STREAMS = 16; // Benchmarked sweet spot on Jio (~994 KB/s vs ~34 KB/s single-stream!)

interface WasmPartsManifest {
  version: string;
  totalBytes: number;
  chunkBytes: number;
  files: Array<{ name: string; size: number }>;
}

function formatByteSpeed(bytesPerSec: number): string {
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
  if (bytesPerSec < 1048576) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  return `${(bytesPerSec / 1048576).toFixed(2)} MB/s`;
}

function formatEta(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  if (sec < 60) return `${Math.ceil(sec)} sec`;
  return `${Math.round(sec / 60)} min`;
}

/**
 * Downloads the 94.6 MB Full NNUE WASM as 48 static 2 MB gzip-friendly files across 16 parallel
 * HTTP/2 connections (bypasses ISP per-connection throttling AND avoids broken gzip HTTP 206
 * Range slicing!) and caches the reassembled WASM permanently in the browser Cache API.
 */
async function loadOrDownloadFullWasmBlobUrl(
  partsBaseUrl: string,
  signal: AbortSignal | undefined,
  onProgress?: (p: EngineDownloadProgress) => void
): Promise<string> {
  const cacheKey = `${partsBaseUrl}stockfish-19.wasm`;

  // 1. Permanent browser Cache API lookup (ignores GitHub Pages' 10-min max-age=600)
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(FULL_WASM_CACHE_NAME);
      const cached = await cache.match(cacheKey);
      if (cached) {
        const blob = await cached.blob();
        if (blob.size >= FULL_WASM_EXPECTED_BYTES * 0.99) {
          onProgress?.({
            percent: 1,
            loaded: blob.size,
            total: blob.size,
            speedBytesPerSec: blob.size,
            speedText: 'Cached locally',
            eta: 0,
            etaText: '',
          });
          return URL.createObjectURL(blob);
        }
      }
    } catch {
      // ignore Cache API errors (private browsing, storage disabled, etc.)
    }
  }

  // 2. Fetch chunk manifest
  const manifestRes = await fetch(`${partsBaseUrl}manifest.json`, { signal });
  if (!manifestRes.ok) {
    throw new Error(`Could not load Stockfish manifest (HTTP ${manifestRes.status}).`);
  }
  const manifest = (await manifestRes.json()) as WasmPartsManifest;
  const totalBytes = manifest.totalBytes || FULL_WASM_EXPECTED_BYTES;
  const files = manifest.files || [];
  if (!files.length) {
    throw new Error('Stockfish manifest is empty.');
  }

  const buffers: Array<Uint8Array | null> = new Array(files.length).fill(null);
  let nextIdx = 0;
  let loadedBytes = 0;
  const startedAt = Date.now();
  let lastEmitAt = 0;

  const emitProgress = (force = false) => {
    const now = Date.now();
    if (!force && now - lastEmitAt < 120) return;
    lastEmitAt = now;
    const elapsedSec = Math.max(0.1, (now - startedAt) / 1000);
    const speed = loadedBytes / elapsedSec;
    const remaining = Math.max(0, totalBytes - loadedBytes);
    const eta = speed > 0 ? remaining / speed : 0;
    onProgress?.({
      percent: Math.min(1, loadedBytes / totalBytes),
      loaded: loadedBytes,
      total: totalBytes,
      speedBytesPerSec: speed,
      speedText: `${formatByteSpeed(speed)} (${FULL_PARALLEL_STREAMS}×)`,
      eta,
      etaText: formatEta(eta),
    });
  };

  emitProgress(true);

  const fetchPartWithRetry = async (idx: number, part: { name: string; size: number }) => {
    const url = `${partsBaseUrl}${part.name}`;
    let lastErr: unknown;
    for (let attempt = 0; attempt < 4; attempt++) {
      if (signal?.aborted) throw new Error('Analysis cancelled');
      let partLoaded = 0;
      const partCtrl = new AbortController();
      const onOuterAbort = () => partCtrl.abort();
      signal?.addEventListener('abort', onOuterAbort, { once: true });
      const stallTimer = setTimeout(() => partCtrl.abort(), 45_000);
      try {
        const res = await fetch(url, { signal: partCtrl.signal });
        if (!res.ok) {
          throw new Error(`Chunk ${part.name} returned HTTP ${res.status}`);
        }
        const reader = res.body?.getReader();
        if (!reader) {
          const ab = await res.arrayBuffer();
          clearTimeout(stallTimer);
          if (ab.byteLength !== part.size) throw new Error(`Incomplete part ${part.name}`);
          buffers[idx] = new Uint8Array(ab);
          loadedBytes += ab.byteLength;
          emitProgress();
          return;
        }
        const piece = new Uint8Array(part.size);
        let offset = 0;
        let lastByteAt = Date.now();
        const idleWatcher = setInterval(() => {
          if (Date.now() - lastByteAt > 25_000) partCtrl.abort();
        }, 2000);
        let completed = false;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) {
              completed = true;
              break;
            }
            if (!value) continue;
            lastByteAt = Date.now();
            if (offset + value.byteLength > part.size) {
              throw new Error(`Part ${part.name} overflow`);
            }
            piece.set(value, offset);
            offset += value.byteLength;
            partLoaded += value.byteLength;
            loadedBytes += value.byteLength;
            emitProgress();
          }
        } finally {
          clearInterval(idleWatcher);
          if (!completed) reader.cancel().catch(() => {});
        }
        clearTimeout(stallTimer);
        if (offset !== part.size) {
          throw new Error(`Incomplete part ${part.name} (${offset}/${part.size})`);
        }
        buffers[idx] = piece;
        return;
      } catch (err) {
        clearTimeout(stallTimer);
        loadedBytes = Math.max(0, loadedBytes - partLoaded);
        if (signal?.aborted) throw new Error('Analysis cancelled');
        lastErr = err;
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      } finally {
        signal?.removeEventListener('abort', onOuterAbort);
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(`Failed to download ${part.name}`);
  };

  const workerCount = Math.min(FULL_PARALLEL_STREAMS, files.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        if (signal?.aborted) throw new Error('Analysis cancelled');
        const idx = nextIdx++;
        if (idx >= files.length) return;
        await fetchPartWithRetry(idx, files[idx]);
      }
    })
  );

  emitProgress(true);
  const blobParts = buffers.map((b) => {
    if (!b) throw new Error('Missing downloaded WASM part.');
    return b as BlobPart;
  });
  const blob = new Blob(blobParts, { type: 'application/wasm' });

  // Persist permanently in Cache API (best-effort)
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(FULL_WASM_CACHE_NAME);
      await cache.put(
        cacheKey,
        new Response(blob, {
          headers: {
            'Content-Type': 'application/wasm',
            'Content-Length': String(blob.size),
          },
        })
      );
    } catch {
      // ignore storage quota errors
    }
  }

  return URL.createObjectURL(blob);
}

export interface EvalResult {
  cp: number; // White POV centipawns
  mate: number | null; // White POV mate in N
  bestMoveUci: string | null;
  pvUci: string[];
  secondBestCp: number | null;
  lines: EngineLine[];
  depth: number;
}

export const CLASSIFICATION_META: Record<
  MoveClassification,
  { label: string; symbol: string; color: string; bg: string }
> = {
  brilliant: { label: 'Brilliant', symbol: '!!', color: '#1baca6', bg: 'rgba(27, 172, 166, 0.18)' },
  great: { label: 'Great', symbol: '!', color: '#5c8bb0', bg: 'rgba(92, 139, 176, 0.18)' },
  best: { label: 'Best', symbol: '★', color: '#81b64c', bg: 'rgba(129, 182, 76, 0.18)' },
  excellent: { label: 'Excellent', symbol: '✓', color: '#96bc4b', bg: 'rgba(150, 188, 75, 0.16)' },
  good: { label: 'Good', symbol: '✓', color: '#96af8b', bg: 'rgba(150, 175, 139, 0.16)' },
  book: { label: 'Book', symbol: 'B', color: '#a88865', bg: 'rgba(168, 136, 101, 0.18)' },
  tricky: { label: 'Tricky', symbol: '!?', color: '#8f5cc9', bg: 'rgba(143, 92, 201, 0.22)' },
  inaccuracy: { label: 'Inaccuracy', symbol: '?!', color: '#f7c631', bg: 'rgba(247, 198, 49, 0.18)' },
  mistake: { label: 'Mistake', symbol: '?', color: '#e58f2a', bg: 'rgba(229, 143, 42, 0.18)' },
  blunder: { label: 'Blunder', symbol: '??', color: '#ca3431', bg: 'rgba(202, 52, 49, 0.22)' },
};

/** Lichess / Chess.com-style logistic win percentage from centipawns (White POV) */
export function cpToWinPct(cp: number, mate: number | null = null): number {
  if (mate === 0) return cp >= 0 ? 100 : 0;
  if (mate !== null) return mate > 0 ? 100 : 0;
  const clamped = Math.max(-1200, Math.min(1200, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

export function formatEvalScore(cp: number, mate: number | null): string {
  if (mate === 0) return cp >= 0 ? '1-0' : '0-1';
  if (mate !== null) return mate > 0 ? `M${mate}` : `-M${Math.abs(mate)}`;
  const pawns = cp / 100;
  if (Math.abs(pawns) < 0.05) return '0.0';
  return pawns > 0 ? `+${pawns.toFixed(1)}` : pawns.toFixed(1);
}

function moveAccuracy(winPctLoss: number): number {
  if (winPctLoss <= 0) return 100;
  const acc = 103.1668 * Math.exp(-0.04354 * winPctLoss) - 3.1669;
  return Math.max(0, Math.min(100, acc));
}

function pieceValue(type: string | undefined): number {
  switch (type?.toLowerCase()) {
    case 'p': return 1;
    case 'n': return 3;
    case 'b': return 3;
    case 'r': return 5;
    case 'q': return 9;
    default: return 0;
  }
}

/**
 * Computes Static Exchange Evaluation (SEE) on `targetSq` starting from `fenAfter` (opponent to move).
 * Returns the mover's expected material delta (<= 0 means the opponent can profitably win material on that square!).
 * Example: Qb8+!! (Q=9 left on b8, captured by N=3 with no recapture) -> returns -9 (true sacrifice!).
 * Example: Bxh7+!! (B=3 takes p=1, captured by K with no recapture) -> returns -2 (true sacrifice!).
 * Example: QxR followed by PxQ (Q=9 for R=5) -> returns -4 (true sacrifice if engine loves it!).
 * Example: Normal trade Nxd4 Nxd4 Qxd4 -> returns 0 (NOT a sacrifice).
 */
function staticExchangeDeltaForMover(fenAfter: string, targetSq: string, moverColor: Color): number {
  const chess = new Chess(fenAfter);
  // Find opponent captures onto targetSq ordered lowest-attacker-first
  const oppCaptures = chess
    .moves({ verbose: true })
    .filter((m) => m.to === targetSq && m.captured);

  if (oppCaptures.length === 0) return 0;

  // Pick opponent's lowest-value capturing piece (standard SEE heuristic, always returned from sideToMove's POV)
  const recurse = (posFen: string, depthLeft: number): number => {
    const c = new Chess(posFen);
    const caps = c
      .moves({ verbose: true })
      .filter((m) => m.to === targetSq && m.captured);
    if (caps.length === 0 || depthLeft <= 0) return 0;

    caps.sort((a, b) => pieceValue(a.piece) - pieceValue(b.piece));
    const pick = caps[0];
    const gained = pieceValue(pick.captured);
    const next = new Chess(posFen);
    try {
      next.move({ from: pick.from, to: pick.to, promotion: pick.promotion });
    } catch {
      return 0;
    }

    // Standard stand-pat minimax: current side only captures if net result >= 0
    const counterGain = recurse(next.fen(), depthLeft - 1);
    return Math.max(0, gained - counterGain);
  };

  // Start with opponent trying to capture on targetSq; negate to return mover's material delta (<= 0)
  return -recurse(fenAfter, 6);
}

/**
 * Real Chess.com-style sacrifice detector!
 * Checks:
 *  1) Direct sacrifice on `mv.to` via Static Exchange Evaluation (covers Qb8+, Greek Gift Bxh7+, Qg8+, Rxd7, etc.)
 *  2) Engine PV sacrifice (covers quiet / deflection sacrifices where another piece is left hanging!)
 */
function detectMaterialSacrifice(opts: {
  fenBefore: string;
  fenAfter: string;
  from: string;
  to: string;
  color: Color;
  oppPvUci: string[];
}): { sacrificed: boolean; netSacrificedValue: number; offeredPieceType?: string } {
  const beforeChess = new Chess(opts.fenBefore);
  const moverPiece = beforeChess.get(opts.from as Parameters<Chess['get']>[0]);
  if (!moverPiece || moverPiece.type === 'k') {
    return { sacrificed: false, netSacrificedValue: 0 };
  }

  const oppColor: Color = opts.color === 'w' ? 'b' : 'w';
  const balBefore =
    pieceMaterialCount(opts.fenBefore, opts.color) -
    pieceMaterialCount(opts.fenBefore, oppColor);

  // 1) SEE on destination square for non-pawn pieces (value >= 3), INCLUDING value of any piece captured by our move!
  let worstDelta = 0;
  if (pieceValue(moverPiece.type) >= 3) {
    const destBefore = beforeChess.get(opts.to as Parameters<Chess['get']>[0]);
    const capturedValue = pieceValue(destBefore?.type);
    const seeLoss = staticExchangeDeltaForMover(opts.fenAfter, opts.to, opts.color);
    // e.g. Nxd4 Nxd4 Qxd4 => capturedValue(+3) + seeLoss(-3) = 0 (equal trade, NOT a sacrifice!)
    // e.g. Bxh7+ Kxh7      => capturedValue(+1) + seeLoss(-3) = -2 (true sacrifice!)
    // e.g. Qb8+  Nxb8      => capturedValue(0)  + seeLoss(-9) = -9 (true Queen sacrifice!)
    // Only count if opponent actually wins material back on that square (seeLoss < 0)
    if (seeLoss < 0) {
      const totalTradeDelta = capturedValue + seeLoss;
      if (totalTradeDelta < worstDelta) worstDelta = totalTradeDelta;
    }
  }

  // 2) Check immediate engine reply (+ our next reply) for quiet / intermediate sacrifices
  if (opts.oppPvUci.length >= 1) {
    const pvSim = new Chess(opts.fenAfter);
    const r1 = opts.oppPvUci[0];
    if (r1 && r1.length >= 4) {
      try {
        const oppMove = pvSim.move({
          from: r1.slice(0, 2),
          to: r1.slice(2, 4),
          promotion: r1[4] as 'q' | 'r' | 'b' | 'n' | undefined,
        });
        if (oppMove?.captured && pieceValue(oppMove.captured) >= 3) {
          // If engine PV shows our recapture on ply 2, evaluate after recapture; otherwise after oppMove
          if (opts.oppPvUci.length >= 2) {
            const r2 = opts.oppPvUci[1];
            try {
              pvSim.move({
                from: r2.slice(0, 2),
                to: r2.slice(2, 4),
                promotion: r2[4] as 'q' | 'r' | 'b' | 'n' | undefined,
              });
            } catch {
              // ignore second ply error
            }
          }
          const balAfterPv =
            pieceMaterialCount(pvSim.fen(), opts.color) -
            pieceMaterialCount(pvSim.fen(), oppColor);
          const pvDelta = balAfterPv - balBefore;
          if (pvDelta < worstDelta) worstDelta = pvDelta;
        }
      } catch {
        // ignore invalid PV
      }
    }
  }

  // True piece sacrifice = offering >= 1 point net with a minor/major piece
  // (e.g. B/N for 2 pawns like 8... Nxg4 or 10. Nxb5, R for minor + pawn, Q for R + minor, or larger sacrifices).
  if (worstDelta <= -1) {
    return {
      sacrificed: true,
      netSacrificedValue: Math.abs(worstDelta),
      offeredPieceType: moverPiece.type.toUpperCase(),
    };
  }
  return { sacrificed: false, netSacrificedValue: 0 };
}

function pieceMaterialCount(fen: string, color: Color): number {
  const vals: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  const board = fen.split(' ')[0] || '';
  let sum = 0;
  for (const ch of board) {
    const low = ch.toLowerCase();
    if (!(low in vals)) continue;
    const isW = ch === ch.toUpperCase();
    if ((color === 'w' && isW) || (color === 'b' && !isW)) sum += vals[low];
  }
  return sum;
}

function uciToSanLine(fen: string, uciMoves: string[], maxLen = 5): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (let i = 0; i < Math.min(maxLen, uciMoves.length); i++) {
    const u = uciMoves[i];
    if (!u || u.length < 4) break;
    try {
      const m = chess.move({
        from: u.slice(0, 2),
        to: u.slice(2, 4),
        promotion: u[4] as 'q' | 'r' | 'b' | 'n' | undefined,
      });
      if (!m) break;
      out.push(m.san);
    } catch {
      break;
    }
  }
  return out;
}

function uciToSan(fen: string, uci: string | null): string | null {
  if (!uci || uci.length < 4) return null;
  return uciToSanLine(fen, [uci], 1)[0] || null;
}

export function getMoveTimeForDepth(depth: number): number {
  if (depth <= 8) return 380;
  if (depth <= 10) return 650;
  if (depth <= 12) return 1200;
  if (depth <= 15) return 2800;
  if (depth <= 18) return 6000;
  return 13_000; // Depth 19–20
}

export function formatReviewDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0s';
  const totalSec = Math.ceil(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) return `${mins}m ${secs.toString().padStart(2, '0')}s`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hrs}h ${remMins}m`;
}

/**
 * Estimates wall-clock review time (ms) before analysis starts, given total positions
 * (ply count + 1), depth, and engine variant.
 */
export function estimateGameReviewMs(
  positionCount: number,
  depth: number,
  variant: StockfishVariant = 'lite'
): number {
  const safeCount = Math.max(0, positionCount);
  if (safeCount === 0) return 0;
  const maxMoveMs = getMoveTimeForDepth(depth);
  // Real browser runs frequently hit target depth before moveTimeMs on lower depths
  const depthFactor =
    depth <= 8 ? 0.55 : depth <= 10 ? 0.65 : depth <= 12 ? 0.78 : depth <= 15 ? 0.9 : 0.98;
  const variantFactor = variant === 'full' ? 1.1 : 1.0;
  const startupMs = variant === 'full' ? 2500 : 800;
  return Math.round(startupMs + safeCount * maxMoveMs * depthFactor * variantFactor);
}

export interface ReviewProgressEta {
  elapsedMs: number;
  remainingMs: number;
  estimatedTotalMs: number;
  avgMsPerPos: number;
  completed: number;
  total: number;
}

/**
 * Lightweight client-side Stockfish 19 Lite WASM Web Worker wrapper.
 * Runs 100% inside the browser — zero backend CPU load!
 * Works on GitHub Pages with no COOP/COEP headers required (~1.76 MB cached!).
 */
export class StockfishClient {
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private abortInit: (() => void) | null = null;
  private wasmBlobUrl: string | null = null;
  private destroyed = false;
  private currentSkill = 20;
  private cancelActiveEval: (() => void) | null = null;
  private waitForStopPromise: Promise<void> | null = null;
  private evalSeq = 0;
  public variant: StockfishVariant;

  constructor(variant: StockfishVariant = 'lite') {
    this.variant = variant;
  }

  get isDestroyed(): boolean {
    return this.destroyed;
  }

  private getWorkerUrl(): string {
    const base =
      typeof document !== 'undefined' && document.baseURI
        ? document.baseURI
        : window.location.href;
    const baseUrl = new URL(base);
    baseUrl.search = '';
    baseUrl.hash = '';
    if (!baseUrl.pathname.endsWith('/')) {
      baseUrl.pathname += '/';
    }
    const rel = this.variant === 'full' ? 'stockfish/full/stockfish.js' : 'stockfish/stockfish.js';
    return new URL(rel, baseUrl).href;
  }

  private getFullPartsBaseUrl(): string {
    const base =
      typeof document !== 'undefined' && document.baseURI
        ? document.baseURI
        : window.location.href;
    const baseUrl = new URL(base);
    baseUrl.search = '';
    baseUrl.hash = '';
    if (!baseUrl.pathname.endsWith('/')) {
      baseUrl.pathname += '/';
    }
    return new URL('stockfish/full/parts/', baseUrl).href;
  }

  async init(
    multiPv = 2,
    onDownload?: (progress: EngineDownloadProgress) => void,
    signal?: AbortSignal
  ): Promise<void> {
    if (this.destroyed) throw new Error('StockfishClient destroyed');
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = (async () => {
      let workerSrc = this.getWorkerUrl();

      // For Full NNUE (94.6 MB), download 48 static 2 MB parts across 16 parallel HTTP/2 streams + Cache API!
      if (this.variant === 'full' && typeof window !== 'undefined') {
        const dlUrl = await loadOrDownloadFullWasmBlobUrl(
          this.getFullPartsBaseUrl(),
          signal,
          onDownload
        );
        if (this.destroyed || signal?.aborted) {
          if (dlUrl.startsWith('blob:')) URL.revokeObjectURL(dlUrl);
          throw new Error('Analysis cancelled');
        }
        if (dlUrl.startsWith('blob:')) {
          this.wasmBlobUrl = dlUrl;
          workerSrc = `${workerSrc}#${encodeURIComponent(dlUrl)}`;
        }
      }

      await new Promise<void>((resolve, reject) => {
        try {
          const w = new Worker(workerSrc);
          this.worker = w;
          let lastActivityAt = Date.now();
          let ch: MessageChannel | null = null;

          const cleanupPort = () => {
            if (ch) {
              try {
                ch.port1.close();
              } catch {
                // ignore
              }
              ch = null;
            }
          };

          const revokeBlob = () => {
            if (this.wasmBlobUrl) {
              URL.revokeObjectURL(this.wasmBlobUrl);
              this.wasmBlobUrl = null;
            }
          };

          const failInit = (err: Error) => {
            clearInterval(watchdog);
            cleanupPort();
            revokeBlob();
            if (this.abortInit) this.abortInit = null;
            try {
              w.terminate();
            } catch {
              // ignore
            }
            if (this.worker === w) this.worker = null;
            this.readyPromise = null;
            reject(err);
          };
          this.abortInit = () => failInit(new Error('Analysis cancelled'));

          // Stall watchdog: stays alive as long as bytes keep streaming (handles WASM compile cleanly!)
          const stallLimitMs = this.variant === 'full' ? 60_000 : 20_000;
          const watchdog = setInterval(() => {
            if (Date.now() - lastActivityAt > stallLimitMs) {
              failInit(
                new Error(
                  this.variant === 'full'
                    ? 'Full NNUE initialization stalled for 60s. Try Lite WASM (1.8 MB) or retry.'
                    : 'Stockfish 19 failed to initialize in time.'
                )
              );
            }
          }, 2000);

          const onMsg = (ev: MessageEvent<string>) => {
            lastActivityAt = Date.now();
            const line = String(ev.data || '');
            if (line.includes('uciok')) {
              w.postMessage(`setoption name MultiPV value ${multiPv}`);
              w.postMessage('setoption name Hash value 48');
              w.postMessage('isready');
            } else if (line.includes('readyok')) {
              clearInterval(watchdog);
              cleanupPort();
              revokeBlob();
              this.abortInit = null;
              w.removeEventListener('message', onMsg);
              resolve();
            }
          };

          w.addEventListener('message', onMsg);
          w.addEventListener('error', (err) => {
            failInit(new Error(err?.message || 'Failed to load Stockfish WASM worker.'));
          });

          // If Range wasn't supported and Worker fetches directly, still show live native progress
          if (typeof MessageChannel !== 'undefined' && this.variant === 'full' && !this.wasmBlobUrl) {
            ch = new MessageChannel();
            ch.port1.onmessage = (ev: MessageEvent<EngineDownloadProgress>) => {
              const d = ev.data;
              if (!d || typeof d.loaded !== 'number') return;
              lastActivityAt = Date.now();
              onDownload?.(d);
            };
            w.postMessage({ progressPort: ch.port2 }, [ch.port2]);
          }

          w.postMessage('uci');
        } catch (err) {
          if (this.wasmBlobUrl) {
            URL.revokeObjectURL(this.wasmBlobUrl);
            this.wasmBlobUrl = null;
          }
          this.readyPromise = null;
          reject(err instanceof Error ? err : new Error('Failed to start Stockfish worker.'));
        }
      });
    })().catch((err) => {
      this.readyPromise = null;
      throw err;
    });

    return this.readyPromise;
  }

  private waitForBestmoveAfterStop(w: Worker): Promise<void> {
    return new Promise<void>((resolve) => {
      let done = false;
      const cleanup = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        w.removeEventListener('message', onDrain);
        resolve();
      };
      const onDrain = (ev: MessageEvent<string>) => {
        const line = String(ev.data || '');
        if (line.startsWith('bestmove ')) cleanup();
      };
      const timer = setTimeout(cleanup, 1200);
      w.addEventListener('message', onDrain);
      try {
        w.postMessage('stop');
      } catch {
        cleanup();
      }
    });
  }

  cancelSearch() {
    if (this.cancelActiveEval) {
      const fn = this.cancelActiveEval;
      this.cancelActiveEval = null;
      fn();
    }
  }

  private opQueue: Promise<unknown> = Promise.resolve();

  private enqueueOp<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.opQueue.then(fn, fn);
    this.opQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  async setSkillLevel(skill: number) {
    await this.init(1);
    return this.enqueueOp(async () => {
      if (this.waitForStopPromise) {
        await this.waitForStopPromise;
        this.waitForStopPromise = null;
      }
      const clamped = Math.max(0, Math.min(20, Math.round(skill)));
      if (this.worker && !this.destroyed && clamped !== this.currentSkill) {
        this.currentSkill = clamped;
        this.worker.postMessage(`setoption name Skill Level value ${clamped}`);
      }
    });
  }

  async evaluate(fen: string, depth = 10, moveTimeMs?: number): Promise<EvalResult> {
    await this.init();
    const w = this.worker;
    if (!w || this.destroyed) throw new Error('Worker unavailable');

    const timeBudget = moveTimeMs ?? getMoveTimeForDepth(depth);
    const chess = new Chess(fen);
    if (chess.isGameOver()) {
      if (chess.isCheckmate()) {
        const mateSign = chess.turn() === 'w' ? -1 : 1;
        return {
          cp: mateSign * 10_000,
          mate: 0,
          bestMoveUci: null,
          pvUci: [],
          secondBestCp: null,
          lines: [],
          depth,
        };
      }
      return { cp: 0, mate: null, bestMoveUci: null, pvUci: [], secondBestCp: null, lines: [], depth };
    }

    // Cancel any currently running search immediately, then serialize via opQueue
    // so concurrent evaluate() calls can never overwrite each other or deadlock!
    this.cancelSearch();

    return this.enqueueOp(async () => {
      if (this.waitForStopPromise) {
        await this.waitForStopPromise;
        this.waitForStopPromise = null;
      }
      if (this.destroyed || this.worker !== w) throw new Error('Worker unavailable');
      const seq = ++this.evalSeq;
      const sideSign = chess.turn() === 'w' ? 1 : -1;

      return new Promise<EvalResult>((resolve) => {
      let bestCp = 0;
      let bestMate: number | null = null;
      let secondCp: number | null = null;
      let bestPv: string[] = [];
      let bestMove: string | null = null;
      let maxDepth = 0;
      let settled = false;
      const lineMap = new Map<number, { cp: number; mate: number | null; pvUci: string[]; depth: number }>();

      const clearCancelRef = () => {
        if (this.cancelActiveEval === cancelFn) this.cancelActiveEval = null;
      };

      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(guard);
        clearCancelRef();
        w.removeEventListener('message', onMsg);
        w.removeEventListener('error', onErr);
        const lines: EngineLine[] = Array.from(lineMap.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([mpv, info]) => ({
            multipv: mpv,
            cp: info.cp,
            mate: info.mate,
            pvUci: info.pvUci,
            pvSan: uciToSanLine(fen, info.pvUci, 6),
            depth: info.depth,
          }));
        resolve({
          cp: bestCp,
          mate: bestMate,
          bestMoveUci: bestMove || bestPv[0] || null,
          pvUci: bestPv,
          secondBestCp: secondCp,
          lines,
          depth: maxDepth || depth,
        });
      };

      const cancelFn = () => {
        if (settled) return;
        settled = true;
        clearTimeout(guard);
        clearCancelRef();
        w.removeEventListener('message', onMsg);
        w.removeEventListener('error', onErr);
        if (!this.destroyed && this.worker === w) {
          this.waitForStopPromise = this.waitForBestmoveAfterStop(w);
        }
        resolve({
          cp: bestCp,
          mate: bestMate,
          bestMoveUci: bestMove || bestPv[0] || null,
          pvUci: bestPv,
          secondBestCp: secondCp,
          lines: [],
          depth: maxDepth,
        });
      };
      this.cancelActiveEval = cancelFn;

      const onErr = () => {
        finish();
      };

      const guard = setTimeout(() => {
        if (!this.destroyed && this.worker === w) {
          this.waitForStopPromise = this.waitForBestmoveAfterStop(w);
        }
        finish();
      }, Math.max(3000, timeBudget + 2200));

      const onMsg = (ev: MessageEvent<string>) => {
        if (seq !== this.evalSeq) return;
        const line = String(ev.data || '');
        if (line.startsWith('info ') && line.includes(' score ')) {
          const depthMatch = line.match(/\bdepth (\d+)/);
          const pvIdxMatch = line.match(/\bmultipv (\d+)/);
          const cpMatch = line.match(/\bscore cp (-?\d+)/);
          const mateMatch = line.match(/\bscore mate (-?\d+)/);
          const pvMatch = line.match(/\bpv (.+)$/);

          const d = depthMatch ? parseInt(depthMatch[1], 10) : 0;
          const pvIdx = pvIdxMatch ? parseInt(pvIdxMatch[1], 10) : 1;

          let whiteCp = 0;
          let whiteMate: number | null = null;
          if (mateMatch) {
            const rawM = parseInt(mateMatch[1], 10);
            whiteMate = rawM * sideSign;
            whiteCp = (rawM > 0 ? 10_000 : -10_000) * sideSign;
          } else if (cpMatch) {
            whiteCp = parseInt(cpMatch[1], 10) * sideSign;
          }
          const pvUci = pvMatch ? pvMatch[1].trim().split(/\s+/) : [];
          const prevLine = lineMap.get(pvIdx);
          if (!prevLine || d >= prevLine.depth) {
            lineMap.set(pvIdx, { cp: whiteCp, mate: whiteMate, pvUci, depth: d });
          }

          if (pvIdx === 1 && d >= maxDepth) {
            maxDepth = d;
            bestCp = whiteCp;
            bestMate = whiteMate;
            if (pvUci.length) bestPv = pvUci;
          } else if (pvIdx === 2 && d >= Math.max(1, maxDepth - 1)) {
            secondCp = whiteCp;
          }
        } else if (line.startsWith('bestmove ')) {
          const bm = line.split(/\s+/)[1];
          if (bm && bm !== '(none)') bestMove = bm;
          finish();
        }
      };

      w.addEventListener('message', onMsg);
      w.addEventListener('error', onErr);
      w.postMessage(`position fen ${fen}`);
      w.postMessage(`go depth ${depth} movetime ${timeBudget}`);
      });
    });
  }

  /**
   * Computes a human-like move for a BotProfile using Stockfish 19 UCI Skill Level + controlled blunder rate.
   * Always validates returned moves against legal chess.js moves so a stale/empty result never freezes play.
   */
  async pickBotMove(
    fen: string,
    bot: BotProfile
  ): Promise<{ from: string; to: string; promotion?: string } | null> {
    const chess = new Chess(fen);
    const legal = chess.moves({ verbose: true });
    if (legal.length === 0) return null;

    if (bot.blunderRate > 0 && Math.random() < bot.blunderRate) {
      // Pick a semi-random legal move (weighted toward captures/checks so bots feel playful, not broken)
      const active = legal.filter((m) => m.captured || m.san.includes('+'));
      const pool = active.length && Math.random() < 0.55 ? active : legal;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      return { from: pick.from, to: pick.to, promotion: pick.promotion };
    }

    await this.setSkillLevel(bot.skillLevel);
    const res = await this.evaluate(fen, bot.depth, bot.moveTimeMs);
    if (res.bestMoveUci && res.bestMoveUci.length >= 4) {
      const from = res.bestMoveUci.slice(0, 2);
      const to = res.bestMoveUci.slice(2, 4);
      const promo = res.bestMoveUci[4] || undefined;
      const match = legal.find(
        (m) => m.from === from && m.to === to && (m.promotion || undefined) === promo
      ) || legal.find((m) => m.from === from && m.to === to);
      if (match) {
        return { from: match.from, to: match.to, promotion: match.promotion };
      }
    }

    // Safe fallback if Stockfish returned none/illegal/stale move
    const fallback = legal.find((m) => m.san.includes('#')) || legal[Math.floor(Math.random() * legal.length)];
    return { from: fallback.from, to: fallback.to, promotion: fallback.promotion };
  }

  destroy() {
    this.destroyed = true;
    if (this.abortInit) {
      const fn = this.abortInit;
      this.abortInit = null;
      fn();
    }
    if (this.wasmBlobUrl) {
      URL.revokeObjectURL(this.wasmBlobUrl);
      this.wasmBlobUrl = null;
    }
    if (this.cancelActiveEval) {
      this.cancelActiveEval();
      this.cancelActiveEval = null;
    }
    if (this.worker) {
      try {
        this.worker.postMessage('quit');
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
    }
    this.readyPromise = null;
  }
}

/**
 * Classifies a chess move including Brilliant (!!) sacrifices and Chess.com's "Tricky (!?)" badge!
 * Tricky = objectively slightly suboptimal/risky (good/inaccuracy range) OR creative sacrifice,
 *          yet creates a sharp practical problem where the opponent has a narrow "only-move" defense.
 */
function classifyMove(opts: {
  isBook: boolean;
  isPlayedBest: boolean;
  winPctBefore: number;
  winPctAfter: number;
  winPctLoss: number;
  gapToSecondWinPct: number;
  oppGapToSecondWinPct: number;
  sacrificedMaterial: boolean;
  isCheckOrCapture: boolean;
  evalAfterMoverCp: number;
  mateForMover: boolean;
  mateAgainstMover: boolean;
}): MoveClassification {
  if (opts.isBook) return 'book';

  // Brilliant (!!): genuine piece sacrifice (net >= 1 pt with a minor/major piece, e.g. piece for 2 pawns,
  // exchange sac, or larger sac) that is #1/near-#1 best (<= 2.5% win loss), avoids becoming worse
  // (eval >= -20cp with big gap, or >= +40cp / forced mate), and isn't a trivial throwaway when already winning.
  const isStrongEnough = opts.mateForMover || opts.evalAfterMoverCp >= 40 || (opts.evalAfterMoverCp >= -20 && opts.gapToSecondWinPct >= 10);
  const notTrivialOverkill = opts.mateForMover || opts.winPctBefore < 96 || opts.gapToSecondWinPct >= 4;
  if (
    opts.sacrificedMaterial &&
    (opts.isPlayedBest || opts.winPctLoss <= 2.5) &&
    isStrongEnough &&
    notTrivialOverkill &&
    !opts.mateAgainstMover
  ) {
    return 'brilliant';
  }
  if (opts.winPctLoss <= 2 && opts.gapToSecondWinPct >= 14 && opts.winPctAfter >= 45) {
    return 'great';
  }
  if (opts.isPlayedBest || opts.winPctLoss <= 0.7) return 'best';

  // Chess.com-style "Tricky" (!? — purple):
  // Not #1 best (drops ~2.5%–17.5%), doesn't hang mate, AND puts the opponent in a sharp trap where
  // their 2nd-best defense collapses heavily (oppGapToSecondWinPct >= 15%, or >= 10% with check/capture/sacrifice).
  const createsNarrowTrap =
    !opts.mateAgainstMover &&
    opts.winPctAfter >= 28 &&
    opts.winPctLoss >= 2.2 &&
    opts.winPctLoss <= 17.5 &&
    (opts.oppGapToSecondWinPct >= 15 ||
      ((opts.isCheckOrCapture || opts.sacrificedMaterial) && opts.oppGapToSecondWinPct >= 10));

  if (createsNarrowTrap) {
    return 'tricky';
  }

  if (opts.winPctLoss <= 2.4) return 'excellent';
  if (opts.winPctLoss <= 5.5) return 'good';
  if (opts.winPctLoss <= 10.5) return 'inaccuracy';
  if (opts.winPctLoss <= 20.5) return 'mistake';
  return 'blunder';
}

function buildCommentary(
  cls: MoveClassification,
  san: string,
  bestSan: string | null,
  oppBestSan: string | null,
  evalAfterWhiteCp: number,
  mateAfter: number | null,
  openingName?: string
): string {
  const score = formatEvalScore(evalAfterWhiteCp, mateAfter);
  switch (cls) {
    case 'book':
      return openingName ? `Theory move in the ${openingName}.` : 'Standard opening theory move.';
    case 'brilliant':
      return `${san} is a brilliant sacrifice! It keeps a decisive edge (${score}).`;
    case 'great':
      return `${san} is the only great move here — alternatives fall sharply! (${score})`;
    case 'best':
      return `${san} is the top Stockfish 19 choice (${score}).`;
    case 'excellent':
      return `${san} is very strong and keeps everything solid (${score}).`;
    case 'good':
      return `${san} is a solid move (${score}).${bestSan && bestSan !== san ? ` Engine slightly preferred ${bestSan}.` : ''}`;
    case 'tricky':
      return `Tricky move! ${san} creates a dangerous practical trap — your opponent had a very narrow defense${
        oppBestSan ? ` (only ${oppBestSan} holds)` : ''
      }.${bestSan && bestSan !== san ? ` Strictly best was ${bestSan}.` : ''}`;
    case 'inaccuracy':
      return `${san} is a slight inaccuracy (${score}).${bestSan ? ` ${bestSan} was sharper.` : ''}`;
    case 'mistake':
      return `${san} is a mistake!${bestSan ? ` Better was ${bestSan}.` : ''} (${score})`;
    case 'blunder':
      return `${san} is a blunder!${bestSan ? ` Playing ${bestSan} saved the position.` : ''} (${score})`;
  }
}

export async function runGameReview(opts: {
  pgnOrMoves: string | Array<{ from: string; to: string; promotion?: string }>;
  depth?: number;
  variant?: StockfishVariant;
  onProgress?: (current: number, total: number, statusText: string, eta?: ReviewProgressEta) => void;
  onDownloadProgress?: (progress: EngineDownloadProgress) => void;
  signal?: AbortSignal;
}): Promise<GameReviewReport> {
  const fens: string[] = [new Chess().fen()];
  const rawMoves: Array<{
    san: string;
    uci: string;
    from: string;
    to: string;
    color: Color;
    fenAfter: string;
    isCheckOrCapture: boolean;
  }> = [];

  if (typeof opts.pgnOrMoves === 'string') {
    const loader = new Chess();
    loader.loadPgn(opts.pgnOrMoves);
    const fenHdr = loader.getHeaders().FEN;
    const startReplay = fenHdr ? new Chess(fenHdr) : new Chess();
    fens[0] = startReplay.fen();
    for (const m of loader.history({ verbose: true })) {
      startReplay.move({ from: m.from, to: m.to, promotion: m.promotion });
      const fenAfter = startReplay.fen();
      fens.push(fenAfter);
      rawMoves.push({
        san: m.san,
        uci: `${m.from}${m.to}${m.promotion || ''}`,
        from: m.from,
        to: m.to,
        color: m.color,
        fenAfter,
        isCheckOrCapture: Boolean(m.captured || m.san.includes('+')),
      });
    }
  } else {
    const replay = new Chess();
    for (const m of opts.pgnOrMoves) {
      const moved = replay.move({
        from: m.from,
        to: m.to,
        promotion: m.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
      });
      if (!moved) continue;
      const fenAfter = replay.fen();
      fens.push(fenAfter);
      rawMoves.push({
        san: moved.san,
        uci: `${moved.from}${moved.to}${moved.promotion || ''}`,
        from: moved.from,
        to: moved.to,
        color: moved.color,
        fenAfter,
        isCheckOrCapture: Boolean(moved.captured || moved.san.includes('+')),
      });
    }
  }

  const sanHistory = rawMoves.map((m) => m.san);
  const opening = detectOpening(sanHistory);
  const depth = Math.max(6, Math.min(20, opts.depth ?? 10));
  const moveTimeMs = getMoveTimeForDepth(depth);

  const variant = opts.variant ?? 'lite';
  const reuseFull = variant === 'full';
  let client = reuseFull ? sharedReviewClients.get(variant) || null : null;
  let createdFresh = false;
  if (!client) {
    client = new StockfishClient(variant);
    createdFresh = true;
    if (reuseFull) sharedReviewClients.set(variant, client);
  }

  const onAbortDuringInit = () => {
    client?.destroy();
    if (reuseFull && sharedReviewClients.get(variant) === client) {
      sharedReviewClients.delete(variant);
    }
  };
  opts.signal?.addEventListener('abort', onAbortDuringInit, { once: true });

  opts.onProgress?.(
    0,
    fens.length,
    !createdFresh
      ? 'Stockfish 19 Full NNUE ready from memory!'
      : variant === 'full'
      ? 'Downloading Stockfish 19 Full NNUE (79.5 MB gzip / 94.6 MB WASM)...'
      : 'Loading Stockfish 19 Lite WASM (1.8 MB)...'
  );

  let abortedOrFailed = false;
  try {
    await client.init(
      2,
      (dl) => {
        opts.onDownloadProgress?.(dl);
        const pct = Math.min(100, Math.round(dl.percent * 100));
        opts.onProgress?.(
          pct,
          100,
          dl.percent >= 1
            ? 'Compiling Stockfish 19 Full NNUE WASM...'
            : 'Downloading Stockfish 19 Full NNUE (16× parallel)...'
        );
      },
      opts.signal
    );
    opts.signal?.removeEventListener('abort', onAbortDuringInit);
    const evals: EvalResult[] = [];
    const analysisStartMs = performance.now();
    const initialAvgMs = Math.max(
      120,
      Math.round(
        getMoveTimeForDepth(depth) *
          (depth <= 8 ? 0.55 : depth <= 10 ? 0.65 : depth <= 12 ? 0.78 : depth <= 15 ? 0.9 : 0.98) *
          (variant === 'full' ? 1.1 : 1.0)
      )
    );
    let totalPosElapsedMs = 0;

    for (let i = 0; i < fens.length; i++) {
      if (opts.signal?.aborted) throw new Error('Analysis cancelled');
      const avgBefore = i > 0 ? totalPosElapsedMs / i : initialAvgMs;
      const elapsedBefore = Math.max(0, performance.now() - analysisStartMs);
      const remainingBefore = Math.max(0, (fens.length - i) * avgBefore);
      opts.onProgress?.(
        i,
        fens.length,
        `Stockfish 19 analyzing position ${i + 1} / ${fens.length} (Depth ${depth})...`,
        {
          elapsedMs: elapsedBefore,
          remainingMs: remainingBefore,
          estimatedTotalMs: elapsedBefore + remainingBefore,
          avgMsPerPos: avgBefore,
          completed: i,
          total: fens.length,
        }
      );
      const posStart = performance.now();
      const res = await client.evaluate(fens[i], depth, moveTimeMs);
      if (opts.signal?.aborted) throw new Error('Analysis cancelled');
      totalPosElapsedMs += Math.max(0, performance.now() - posStart);
      evals.push(res);

      const completed = i + 1;
      const avgAfter = totalPosElapsedMs / completed;
      const elapsedAfter = Math.max(0, performance.now() - analysisStartMs);
      const remainingAfter = Math.max(0, (fens.length - completed) * avgAfter);
      opts.onProgress?.(
        completed,
        fens.length,
        completed < fens.length
          ? `Stockfish 19 analyzed ${completed} / ${fens.length} positions (Depth ${depth})...`
          : 'Building move classifications & accuracy report...',
        {
          elapsedMs: elapsedAfter,
          remainingMs: remainingAfter,
          estimatedTotalMs: elapsedAfter + remainingAfter,
          avgMsPerPos: avgAfter,
          completed,
          total: fens.length,
        }
      );
    }

    const analyzedMoves: AnalyzedMove[] = [];
    const counts: GameReviewReport['counts'] = {
      w: { brilliant: 0, great: 0, best: 0, excellent: 0, good: 0, book: 0, tricky: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
      b: { brilliant: 0, great: 0, best: 0, excellent: 0, good: 0, book: 0, tricky: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
    };
    const wAccList: number[] = [];
    const bAccList: number[] = [];

    for (let i = 0; i < rawMoves.length; i++) {
      const mv = rawMoves[i];
      const before = evals[i];
      const after = evals[i + 1];
      const fenBefore = fens[i];

      const whiteWinBefore = cpToWinPct(before.cp, before.mate);
      const whiteWinAfter = cpToWinPct(after.cp, after.mate);
      const winPctBefore = mv.color === 'w' ? whiteWinBefore : 100 - whiteWinBefore;
      const winPctAfter = mv.color === 'w' ? whiteWinAfter : 100 - whiteWinAfter;
      const winPctLoss = Math.max(0, winPctBefore - winPctAfter);

      const secondWinMover =
        before.secondBestCp !== null
          ? mv.color === 'w'
            ? cpToWinPct(before.secondBestCp)
            : 100 - cpToWinPct(before.secondBestCp)
          : winPctBefore;
      const gapToSecondWinPct = Math.max(0, winPctBefore - secondWinMover);

      // Compute opponent's gap between #1 reply and #2 reply after this move (for Tricky detection!)
      const oppColor: Color = mv.color === 'w' ? 'b' : 'w';
      const oppWinBest = oppColor === 'w' ? whiteWinAfter : 100 - whiteWinAfter;
      const oppWinSecond =
        after.secondBestCp !== null
          ? oppColor === 'w'
            ? cpToWinPct(after.secondBestCp)
            : 100 - cpToWinPct(after.secondBestCp)
          : oppWinBest;
      const oppGapToSecondWinPct = Math.max(0, oppWinBest - oppWinSecond);

      const sacCheck = detectMaterialSacrifice({
        fenBefore,
        fenAfter: mv.fenAfter,
        from: mv.from,
        to: mv.to,
        color: mv.color,
        oppPvUci: after.pvUci,
      });
      const sacrificedMaterial = sacCheck.sacrificed;

      const evalAfterMoverCp = mv.color === 'w' ? after.cp : -after.cp;
      const mateForMover =
        after.mate !== null &&
        ((mv.color === 'w' && after.mate > 0) || (mv.color === 'b' && after.mate < 0) || (after.mate === 0 && mv.san.includes('#')));
      const mateAgainstMover =
        after.mate !== null &&
        ((mv.color === 'w' && after.mate < 0) || (mv.color === 'b' && after.mate > 0));
      const isPlayedBest = before.bestMoveUci === mv.uci;
      const isBook = isBookPly(sanHistory, i);
      const bestSan = uciToSan(fenBefore, before.bestMoveUci);
      const oppBestSan = uciToSan(mv.fenAfter, after.bestMoveUci);
      const bestLineSan = uciToSanLine(fenBefore, before.pvUci, 5);

      const cls = classifyMove({
        isBook,
        isPlayedBest,
        winPctBefore,
        winPctAfter,
        winPctLoss,
        gapToSecondWinPct,
        oppGapToSecondWinPct,
        sacrificedMaterial,
        isCheckOrCapture: mv.isCheckOrCapture,
        evalAfterMoverCp,
        mateForMover,
        mateAgainstMover,
      });

      counts[mv.color][cls] += 1;
      // Exclude opening book theory moves from accuracy scoring so short games aren't padded with fake 99% scores!
      if (!isBook) {
        const acc = moveAccuracy(winPctLoss);
        if (mv.color === 'w') wAccList.push(acc);
        else bAccList.push(acc);
      }

      const opAtPly = detectOpening(sanHistory.slice(0, i + 1));

      analyzedMoves.push({
        ply: i + 1,
        san: mv.san,
        uci: mv.uci,
        from: mv.from,
        to: mv.to,
        color: mv.color,
        fenBefore,
        fenAfter: mv.fenAfter,
        evalBeforeCp: Math.max(-1200, Math.min(1200, before.cp)),
        evalAfterCp: Math.max(-1200, Math.min(1200, after.cp)),
        mateBefore: before.mate,
        mateAfter: after.mate,
        bestMoveUci: before.bestMoveUci,
        bestMoveSan: bestSan,
        bestLineSan,
        oppBestMoveSan: oppBestSan,
        oppGapToSecondWinPct: Number(oppGapToSecondWinPct.toFixed(1)),
        winPctBefore,
        winPctAfter,
        winPctLoss,
        classification: cls,
        commentary: buildCommentary(cls, mv.san, bestSan, oppBestSan, after.cp, after.mate, opAtPly?.name),
        openingName: opAtPly?.name,
      });
    }

    // Lichess-style blended accuracy: 50% arithmetic mean + 50% harmonic mean of non-book moves,
    // so repeated blunders genuinely tank the score instead of being hidden behind book moves or recaptures.
    const computeGameAccuracy = (arr: number[]) => {
      if (!arr.length) return 100;
      const arith = arr.reduce((a, b) => a + b, 0) / arr.length;
      const harm = arr.length / arr.reduce((sum, v) => sum + 1 / Math.max(1, v), 0);
      return Number(Math.max(0, Math.min(100, 0.5 * arith + 0.5 * harm)).toFixed(1));
    };
    const whiteAccuracy = computeGameAccuracy(wAccList);
    const blackAccuracy = computeGameAccuracy(bAccList);
    // Calibrated Elo estimate: 30%->~465, 50%->700, 70%->1223, 80%->1629, 90%->2150, 95%->2458
    const estElo = (acc: number) =>
      Math.round(Math.max(400, Math.min(2800, 400 + Math.pow(acc / 100, 3.0) * 2400)));

    return {
      moves: analyzedMoves,
      whiteAccuracy,
      blackAccuracy,
      whiteEstimatedElo: estElo(whiteAccuracy),
      blackEstimatedElo: estElo(blackAccuracy),
      counts,
      openingName: opening ? `${opening.eco}: ${opening.name}` : 'Unusual Opening',
      depth,
      analyzedAt: Date.now(),
    };
  } catch (err) {
    abortedOrFailed = true;
    throw err;
  } finally {
    opts.signal?.removeEventListener('abort', onAbortDuringInit);
    if (!reuseFull || abortedOrFailed || opts.signal?.aborted) {
      client.destroy();
      if (reuseFull && sharedReviewClients.get(variant) === client) {
        sharedReviewClients.delete(variant);
      }
    }
  }
}
