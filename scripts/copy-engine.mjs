// Copies the Stockfish engine (single-threaded "lite" build) from
// node_modules into public/stockfish, where the app loads it as a Web Worker.
// Runs automatically before `npm run dev` and `npm run build`.
import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const from = join(root, 'node_modules', 'stockfish')
const to = join(root, 'public', 'stockfish')
mkdirSync(to, { recursive: true })
for (const [src, dest] of [
  ['bin/stockfish-19-lite-single.js', 'stockfish.js'],
  ['bin/stockfish-19-lite-single.wasm', 'stockfish.wasm'],
  ['Copying.txt', 'COPYING.txt'], // GPL-3.0 license, shipped with the engine
]) {
  copyFileSync(join(from, src), join(to, dest))
}
console.log('Stockfish copied to public/stockfish')
