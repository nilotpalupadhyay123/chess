import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const binDir = path.join(root, 'node_modules', 'stockfish', 'bin');
const outDir = path.join(root, 'public', 'stockfish', 'full');

const jsSrc = path.join(binDir, 'stockfish-19-single.js');
const wasmSrc = path.join(binDir, 'stockfish-19-single.wasm');

if (!fs.existsSync(jsSrc) || !fs.existsSync(wasmSrc)) {
  console.error('[copy-full-stockfish] Could not find stockfish-19-single.{js,wasm} in node_modules/stockfish/bin');
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
fs.copyFileSync(jsSrc, path.join(outDir, 'stockfish.js'));
fs.copyFileSync(wasmSrc, path.join(outDir, 'stockfish.wasm'));

const mb = (fs.statSync(wasmSrc).size / 1024 / 1024).toFixed(2);
console.log(`[copy-full-stockfish] Ready! Copied Stockfish 19 Full NNUE (${mb} MB) -> public/stockfish/full/`);
console.log('[copy-full-stockfish] Note: Kept out of git/default GitHub Pages build so friends on slow Wi-Fi still load the 1.76 MB Lite version.');
