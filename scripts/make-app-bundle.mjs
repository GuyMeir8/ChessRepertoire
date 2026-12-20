// Packs the Android app's web code (dist/, built without WEB_BUILD) for the
// app's self-update (src/platform/liveUpdate.ts):
//   node scripts/make-app-bundle.mjs <bundleId> <out folder>
// writes <out>/app-update/<bundleId>.zip and <out>/app-update/latest.json.
// Run by the website workflow (.github/workflows/pages.yml).
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [bundleId, outDir] = process.argv.slice(2)
if (!bundleId || !outDir) throw new Error('usage: make-app-bundle.mjs <bundleId> <out folder>')

const nativeVersion = Number(
  /export const NATIVE_VERSION = (\d+)/.exec(readFileSync('src/platform/liveUpdate.ts', 'utf8'))?.[1],
)
if (!nativeVersion) throw new Error('NATIVE_VERSION not found')

const dir = resolve(outDir, 'app-update')
mkdirSync(dir, { recursive: true })
const zip = join(dir, `${bundleId}.zip`)
execFileSync('zip', ['-qr', zip, '.'], { cwd: 'dist' })

const checksum = createHash('sha256').update(readFileSync(zip)).digest('hex')
const url = `https://guymeir8.github.io/ChessRepertoire/app-update/${bundleId}.zip`
writeFileSync(join(dir, 'latest.json'), JSON.stringify({ bundleId, nativeVersion, url, checksum }, null, 2))
console.log(`App bundle ${bundleId}: ${url}`)
