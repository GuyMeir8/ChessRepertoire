// Lichess opening explorer (SPEC §4): how often each move is played and how
// it scores, from master games or Lichess games. Needs internet. The Lichess
// games database needs the user's personal Lichess token; masters does not.
// The token is sent only to Lichess and is never exported.

export type ExplorerDb = 'masters' | 'lichess'

export const SPEEDS = ['bullet', 'blitz', 'rapid', 'classical', 'correspondence'] as const
export type Speed = (typeof SPEEDS)[number]
/** Lichess rating groups: each runs up to the next one (2500 = 2500 and up). */
export const RATINGS = [1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500] as const

export interface ExplorerFilters {
  speeds: Speed[]
  ratings: number[]
}

export const DEFAULT_FILTERS: ExplorerFilters = { speeds: ['blitz', 'rapid', 'classical'], ratings: [1800, 2000, 2200, 2500] }

export interface ExplorerMove {
  uci: string
  san: string
  white: number
  draws: number
  black: number
  averageRating: number
}

export interface ExplorerResult {
  opening: { eco: string; name: string } | null
  white: number
  draws: number
  black: number
  moves: ExplorerMove[]
}

const BASE = 'https://explorer.lichess.org'
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

/**
 * The request address. The position is given as the moves from the start
 * (`play`), which also lets Lichess name the opening.
 */
export function explorerUrl(db: ExplorerDb, moves: string[], filters: ExplorerFilters): string {
  const p = new URLSearchParams({ fen: START, play: moves.join(','), moves: '15', topGames: '0' })
  if (db === 'lichess') {
    p.set('recentGames', '0')
    p.set('speeds', filters.speeds.join(','))
    p.set('ratings', filters.ratings.join(','))
  }
  return `${BASE}/${db}?${p.toString()}`
}

export class ExplorerError extends Error {
  readonly kind: 'token' | 'rate' | 'offline' | 'other'
  constructor(message: string, kind: ExplorerError['kind']) {
    super(message)
    this.kind = kind
  }
}

function toResult(data: unknown): ExplorerResult {
  const d = data as Partial<ExplorerResult>
  if (!d || !Array.isArray(d.moves)) throw new ExplorerError('Lichess sent an unexpected answer.', 'other')
  return {
    opening: d.opening && typeof d.opening.name === 'string' ? { eco: d.opening.eco, name: d.opening.name } : null,
    white: d.white ?? 0,
    draws: d.draws ?? 0,
    black: d.black ?? 0,
    moves: d.moves.map((m) => ({
      uci: m.uci,
      san: m.san,
      white: m.white,
      draws: m.draws,
      black: m.black,
      averageRating: m.averageRating,
    })),
  }
}

const cache = new Map<string, ExplorerResult>()
const CACHE_LIMIT = 300

/** Ask Lichess about a position. Results are remembered for the session. */
export async function fetchExplorer(
  db: ExplorerDb,
  moves: string[],
  filters: ExplorerFilters,
  token: string,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<ExplorerResult> {
  const url = explorerUrl(db, moves, filters)
  const hit = cache.get(url)
  if (hit) return hit
  if (db === 'lichess' && !token) {
    throw new ExplorerError('The Lichess games database needs your Lichess token. Add it in Settings.', 'token')
  }

  let res: Response
  try {
    res = await fetchFn(url, { signal, headers: token ? { Authorization: `Bearer ${token}` } : {} })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new ExplorerError('No connection to Lichess. The explorer needs internet.', 'offline')
  }
  if (res.status === 401) {
    throw new ExplorerError(
      token ? 'Lichess did not accept your token. Check it in Settings.' : 'This needs your Lichess token. Add it in Settings.',
      'token',
    )
  }
  if (res.status === 429) throw new ExplorerError('Lichess asked to slow down. Wait a minute and try again.', 'rate')
  if (!res.ok) throw new ExplorerError(`Lichess explorer is unavailable right now (error ${res.status}).`, 'other')

  const result = toResult(await res.json())
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!)
  cache.set(url, result)
  return result
}

/** Forget remembered answers (e.g. after changing the token). */
export function clearExplorerCache() {
  cache.clear()
}

/** 950 → "950", 12345 → "12k", 2400000 → "2.4M". */
export function formatCount(n: number): string {
  if (n < 1000) return String(n)
  if (n < 10_000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k'
  if (n < 1_000_000) return Math.round(n / 1000) + 'k'
  return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M'
}

/** Percentages for white wins / draws / black wins, rounded to add up to 100. */
export function resultShares(m: { white: number; draws: number; black: number }): [number, number, number] {
  const total = m.white + m.draws + m.black
  if (total === 0) return [0, 0, 0]
  const w = Math.round((100 * m.white) / total)
  const b = Math.round((100 * m.black) / total)
  return [w, 100 - w - b, b]
}
