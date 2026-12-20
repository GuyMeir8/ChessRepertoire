// Android app self-update (SPEC §1): the app's screens are web code, and the
// website publishes the same code packed for the app (app-update/latest.json
// + a zip, made by scripts/make-app-bundle.mjs). The app checks it at start
// and when it comes back on screen, downloads a newer version in the
// background, and switches to it at the next start (or on coming back after
// 5 minutes away). If a new version fails to start, the add-on goes back to
// the previous one by itself (readyTimeout in capacitor.config.ts).
//
// NATIVE_VERSION guards the Android shell: a web version that needs a newer
// shell (new plugins, permissions) is not taken; that needs a new APK.
import { App } from '@capacitor/app'
import { LiveUpdate } from '@capawesome/capacitor-live-update'
import { isNativeApp } from './files'

/** Bump when the Android shell changes (plugins, permissions, native settings). */
export const NATIVE_VERSION = 1

/** Identifies this build of the web code ("local-..." for builds made on the computer). */
export const BUILD_ID: string = __BUILD_ID__

const LATEST_URL = 'https://guymeir8.github.io/ChessRepertoire/app-update/latest.json'
const CHECK_EVERY_MS = 5 * 60_000
const APPLY_AFTER_AWAY_MS = 5 * 60_000

interface Latest {
  bundleId: string
  nativeVersion: number
  url: string
  checksum: string
}

let lastCheck = 0
let checking = false
let readyBundle: string | null = null
let hiddenSince = 0

async function check(): Promise<void> {
  if (checking || Date.now() - lastCheck < CHECK_EVERY_MS) return
  checking = true
  lastCheck = Date.now()
  try {
    const res = await fetch(`${LATEST_URL}?t=${Date.now()}`, { cache: 'no-store' })
    if (!res.ok) return
    const latest = (await res.json()) as Latest
    if (latest.nativeVersion !== NATIVE_VERSION) return
    if (latest.bundleId === BUILD_ID || latest.bundleId === readyBundle) return
    const { bundleIds } = await LiveUpdate.getBundles()
    if (!bundleIds.includes(latest.bundleId)) {
      await LiveUpdate.downloadBundle({
        bundleId: latest.bundleId,
        url: latest.url,
        checksum: latest.checksum,
      })
    }
    await LiveUpdate.setNextBundle({ bundleId: latest.bundleId })
    readyBundle = latest.bundleId
  } catch {
    // Offline or the website unreachable: try again later.
  } finally {
    checking = false
  }
}

/** Call once at start-up. Does nothing on the website. */
export function startLiveUpdate(): void {
  if (!isNativeApp) return
  // Tell the add-on this version started fine (otherwise it rolls back).
  // Old downloaded versions are removed (autoDeleteBundles).
  void LiveUpdate.ready().catch(() => {})
  void check()
  void App.addListener('appStateChange', ({ isActive }) => {
    if (!isActive) {
      hiddenSince = Date.now()
      return
    }
    if (readyBundle && hiddenSince && Date.now() - hiddenSince >= APPLY_AFTER_AWAY_MS) {
      // The screen in use and the training session are saved, so the reload
      // comes back to where it was.
      void LiveUpdate.reload()
      return
    }
    void check()
  })
}
