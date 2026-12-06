// Files and text handed to the app by Android: "Open with" and "Share to"
// (see MainActivity.java). They are opened in the Import dialog.

import { isNativeApp } from './files'

export type Incoming = { kind: 'text'; text: string } | { kind: 'link'; url: string }

type Parsed = { kind: 'file'; uri: string } | Incoming

/** Shared text: a link (to a Lichess study, say) or the text of a PGN. */
export function classifySharedText(text: string): Incoming {
  const url = text.match(/https?:\/\/\S+/)?.[0]
  // A PGN has move numbers ("1." or "1..."); a shared link may come with a page title.
  const looksLikePgn = /(^|\s)1\.\s*\S/.test(text) || /^\s*\[/.test(text) || /^\s*\{/.test(text)
  return url && !looksLikePgn ? { kind: 'link', url } : { kind: 'text', text }
}

/** What an address the app was opened with points at, or null if it is not for importing. */
export function parseIncomingUrl(url: string): Parsed | null {
  if (url.startsWith('content://') || url.startsWith('file://')) return { kind: 'file', uri: url }
  if (url.startsWith('chessrepertoire://import')) {
    const text = new URL(url).searchParams.get('text')
    return text ? classifySharedText(text) : null
  }
  return null
}

/** Call `onIncoming` for each file or text given to the app, including the one it was started with. */
export function listenForIncoming(onIncoming: (item: Incoming) => void, onError: (message: string) => void): void {
  if (!isNativeApp) return
  Promise.all([import('@capacitor/app'), import('@capacitor/core')]).then(([{ App }, { Capacitor }]) => {
    App.addListener('appUrlOpen', async ({ url }) => {
      const parsed = parseIncomingUrl(url)
      if (!parsed) return
      if (parsed.kind !== 'file') {
        onIncoming(parsed)
        return
      }
      try {
        // Capacitor serves the file Android handed over at a local address.
        const res = await fetch(Capacitor.convertFileSrc(parsed.uri))
        if (!res.ok) throw new Error(String(res.status))
        onIncoming({ kind: 'text', text: await res.text() })
      } catch {
        onError('The file could not be read. Try Import → Choose a file instead.')
      }
    })
  })
}
