import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const binDir = path.join(root, 'node_modules', 'stockfish', 'bin');
const outDir = path.join(root, 'public', 'stockfish', 'full');
const partsDir = path.join(outDir, 'parts');
const CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB raw (~1.6 MB gzipped per file)

const jsSrc = path.join(binDir, 'stockfish-19-single.js');
const wasmSrc = path.join(binDir, 'stockfish-19-single.wasm');

if (!fs.existsSync(jsSrc) || !fs.existsSync(wasmSrc)) {
  console.error('[copy-full-stockfish] Could not find stockfish-19-single.{js,wasm} in node_modules/stockfish/bin');
  process.exit(1);
}

// Clean output dir so stale monoliths don't bloat GitHub Pages artifact size
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(partsDir, { recursive: true });
fs.copyFileSync(jsSrc, path.join(outDir, 'stockfish.js'));

// Split into 2 MB static .bin parts so browsers can download 16 chunks in parallel
// with full HTTP/2 gzip compression and zero Range/Content-Encoding slicing bugs!
const wasmBuf = fs.readFileSync(wasmSrc);
const files = [];
let idx = 0;
for (let offset = 0; offset < wasmBuf.length; offset += CHUNK_BYTES, idx++) {
  const end = Math.min(wasmBuf.length, offset + CHUNK_BYTES);
  const name = `part-${String(idx).padStart(3, '0')}.bin`;
  fs.writeFileSync(path.join(partsDir, name), wasmBuf.subarray(offset, end));
  files.push({ name, size: end - offset });
}

fs.writeFileSync(
  path.join(partsDir, 'manifest.json'),
  JSON.stringify(
    {
      version: '19.0.2',
      totalBytes: wasmBuf.length,
      chunkBytes: CHUNK_BYTES,
      files,
    },
    null,
    2
  )
);

const mb = (wasmBuf.length / 1024 / 1024).toFixed(2);
console.log(
  `[copy-full-stockfish] Ready! Stockfish 19 Full NNUE (${mb} MB) split into ${files.length} x 2 MB parts -> public/stockfish/full/parts/`
);
console.log('[copy-full-stockfish] Note: Kept out of git so the repository stays tiny.');
