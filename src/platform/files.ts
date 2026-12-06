// Getting files out of and into the app.
// Android app: the system Share sheet (WhatsApp, email, Drive, ...).
// Browser: a normal download.

import { Capacitor } from '@capacitor/core'

export const isNativeApp = Capacitor.isNativePlatform()

/** "Share" in the Android app, "Download" in a browser. */
export const exportVerb = isNativeApp ? 'Share' : 'Download'

export type ExportOutcome = 'done' | 'cancelled'

export async function exportTextFile(fileName: string, text: string, mime: string): Promise<ExportOutcome> {
  if (isNativeApp) {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem')
    const { Share } = await import('@capacitor/share')
    // Written to the app's cache folder, which Android may clear later.
    const { uri } = await Filesystem.writeFile({ path: fileName, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 })
    try {
      await Share.share({ title: fileName, files: [uri] })
      return 'done'
    } catch (e) {
      if (/cancel/i.test(String((e as Error)?.message ?? e))) return 'cancelled'
      throw e
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return 'done'
}

/** Let the user pick a file and read it as text. Resolves null if nothing was picked. */
export function pickTextFile(): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    // No type filter: Android greys out files whose type it does not recognise
    // (such as .pgn), so every file is offered and the content decides.
    input.onchange = async () => {
      const file = input.files?.[0]
      if (!file) return resolve(null)
      try {
        resolve({ name: file.name, text: await file.text() })
      } catch (e) {
        reject(e)
      }
    }
    input.oncancel = () => resolve(null)
    input.click()
  })
}
