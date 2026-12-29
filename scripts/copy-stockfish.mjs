import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const binDir = path.join(root, 'node_modules', 'stockfish', 'bin');
const outDir = path.join(root, 'public', 'stockfish');

if (!fs.existsSync(binDir)) {
  console.warn('[copy-stockfish] node_modules/stockfish/bin not found; skipping.');
  process.exit(0);
}

fs.mkdirSync(outDir, { recursive: true });
const files = fs.readdirSync(binDir);
console.log('[copy-stockfish] Available files:', files);

// Prefer lite single-threaded WASM (works on GitHub Pages without COOP/COEP headers)
const jsFile =
  files.find((f) => /lite-single\.js$/i.test(f)) ||
  files.find((f) => /single\.js$/i.test(f)) ||
  files.find((f) => /stockfish.*\.js$/i.test(f));

if (!jsFile) {
  console.warn('[copy-stockfish] Could not find a suitable Stockfish JS file.');
  process.exit(0);
}

const baseName = jsFile.replace(/\.js$/i, '');
const wasmFile = files.find((f) => f === `${baseName}.wasm`);

fs.copyFileSync(path.join(binDir, jsFile), path.join(outDir, 'stockfish.js'));
console.log(`[copy-stockfish] Copied ${jsFile} -> public/stockfish/stockfish.js`);

if (wasmFile) {
  // stockfish-18-lite-single.js references `stockfish.wasm` when renamed to `stockfish.js`
  fs.copyFileSync(path.join(binDir, wasmFile), path.join(outDir, 'stockfish.wasm'));
  const sizeMb = (fs.statSync(path.join(outDir, 'stockfish.wasm')).size / 1024 / 1024).toFixed(2);
  console.log(`[copy-stockfish] Copied ${wasmFile} -> public/stockfish/stockfish.wasm (${sizeMb} MB)`);
}
