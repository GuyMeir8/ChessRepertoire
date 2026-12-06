// Import from a link (SPEC §7): a Lichess study, chapter or game, a GitHub
// file, or any address that serves a PGN or a backup file directly.

export interface ResolvedUrl {
  /** The address the text is downloaded from. */
  fetchUrl: string
  /** What the link points at, in words. */
  label: string
  /** Lichess: send the user's token, so private studies can be read. */
  lichess: boolean
}

/** Turn a pasted link into the address of its PGN. Throws with a plain message if it is not a link. */
export function resolveImportUrl(input: string): ResolvedUrl {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    throw new Error('That is not a web address. It should start with https://')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('That is not a web address. It should start with https://')
  const host = url.hostname.replace(/^www\./, '')
  const parts = url.pathname.split('/').filter(Boolean)

  if (host === 'lichess.org') {
    // lichess.org/study/{study}[/{chapter}] — the whole study, every chapter.
    if (parts[0] === 'study' && /^[A-Za-z0-9]{8}$/.test(parts[1] ?? '')) {
      return { fetchUrl: `https://lichess.org/api/study/${parts[1]}.pgn`, label: 'Lichess study', lichess: true }
    }
    // lichess.org/{game}[/black] — a single game (8-character id; 12 with the player suffix).
    if (parts.length >= 1 && /^[A-Za-z0-9]{8}([A-Za-z0-9]{4})?$/.test(parts[0])) {
      return { fetchUrl: `https://lichess.org/game/export/${parts[0].slice(0, 8)}`, label: 'Lichess game', lichess: true }
    }
    throw new Error('Paste the link of a Lichess study or game.')
  }

  // github.com/{user}/{repo}/blob/{branch}/{path} → the raw file.
  if (host === 'github.com' && parts[2] === 'blob' && parts.length >= 5) {
    const [user, repo, , ...rest] = parts
    return { fetchUrl: `https://raw.githubusercontent.com/${user}/${repo}/${rest.join('/')}`, label: 'GitHub file', lichess: false }
  }

  return { fetchUrl: url.toString(), label: 'file', lichess: false }
}

/** Download the text behind a link. Error messages are meant for the user. */
export async function fetchImportText(input: string, token: string, fetchFn: typeof fetch = fetch): Promise<string> {
  const r = resolveImportUrl(input)
  const get = async (withToken: boolean): Promise<Response> => {
    try {
      return await fetchFn(r.fetchUrl, { headers: withToken ? { Authorization: `Bearer ${token}` } : {} })
    } catch {
      throw new Error(
        r.lichess || r.label === 'GitHub file'
          ? 'No connection. Importing from a link needs internet.'
          : 'The file could not be downloaded. Either there is no connection, or that site does not let apps download from it — save the file and use “Choose a file” instead.',
      )
    }
  }
  const withToken = r.lichess && !!token
  let res = await get(withToken)
  // Lichess refuses a token without the "Read private studies" permission
  // even for a public study, so try again without it.
  if (withToken && (res.status === 401 || res.status === 403)) res = await get(false)
  if (r.lichess && (res.status === 401 || res.status === 403 || res.status === 404)) {
    throw new Error(
      r.label === 'Lichess study'
        ? token
          ? 'Lichess did not give access to this study. If it is private, your Lichess token needs the “Read private studies” permission (create a new token with it in Lichess, and save it in Settings).'
          : 'Lichess did not find this study. If it is private, add a Lichess token with the “Read private studies” permission in Settings.'
        : 'Lichess did not find this game.',
    )
  }
  if (res.status === 429) throw new Error('Lichess asked to slow down. Wait a minute and try again.')
  if (!res.ok) throw new Error(`The ${r.label} could not be downloaded (error ${res.status}).`)
  const text = await res.text()
  if (!text.trim()) throw new Error(`The ${r.label} is empty.`)
  return text
}
