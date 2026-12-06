import { beforeEach, describe, expect, it } from 'vitest'
import { clearExplorerCache, DEFAULT_FILTERS, explorerUrl, fetchExplorer, formatCount, resultShares } from './lichess'

const answer = {
  opening: { eco: 'C50', name: 'Italian Game' },
  white: 10,
  draws: 5,
  black: 5,
  moves: [{ uci: 'f8c5', san: 'Bc5', white: 6, draws: 3, black: 1, averageRating: 2400, game: null, opening: null }],
  topGames: [],
}

function fakeFetch(status: number, body: unknown = answer) {
  const calls: { url: string; init?: RequestInit }[] = []
  const fn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    return new Response(JSON.stringify(body), { status })
  }) as unknown as typeof fetch
  return { fn, calls }
}

beforeEach(() => clearExplorerCache())

describe('explorerUrl', () => {
  it('asks by moves from the start, with filters for Lichess games', () => {
    const url = new URL(explorerUrl('lichess', ['e2e4', 'e7e5'], DEFAULT_FILTERS))
    expect(url.host).toBe('explorer.lichess.org')
    expect(url.pathname).toBe('/lichess')
    expect(url.searchParams.get('play')).toBe('e2e4,e7e5')
    expect(url.searchParams.get('speeds')).toBe('blitz,rapid,classical')
    expect(url.searchParams.get('ratings')).toBe('1800,2000,2200,2500')
    expect(new URL(explorerUrl('masters', [], DEFAULT_FILTERS)).searchParams.has('speeds')).toBe(false)
  })
})

describe('fetchExplorer', () => {
  it('reads the answer and sends the token', async () => {
    const f = fakeFetch(200)
    const r = await fetchExplorer('lichess', ['e2e4'], DEFAULT_FILTERS, 'tok', undefined, f.fn)
    expect(r.opening?.name).toBe('Italian Game')
    expect(r.moves[0]).toEqual({ uci: 'f8c5', san: 'Bc5', white: 6, draws: 3, black: 1, averageRating: 2400 })
    expect((f.calls[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer tok')
  })

  it('remembers answers', async () => {
    const f = fakeFetch(200)
    await fetchExplorer('masters', ['d2d4'], DEFAULT_FILTERS, '', undefined, f.fn)
    await fetchExplorer('masters', ['d2d4'], DEFAULT_FILTERS, '', undefined, f.fn)
    expect(f.calls).toHaveLength(1)
  })

  it('explains token problems and rate limits in plain words', async () => {
    await expect(fetchExplorer('lichess', [], DEFAULT_FILTERS, '', undefined, fakeFetch(200).fn)).rejects.toMatchObject({ kind: 'token' })
    await expect(fetchExplorer('lichess', [], DEFAULT_FILTERS, 'bad', undefined, fakeFetch(401).fn)).rejects.toThrow(/did not accept your token/)
    await expect(fetchExplorer('masters', [], DEFAULT_FILTERS, '', undefined, fakeFetch(429).fn)).rejects.toMatchObject({ kind: 'rate' })
    const offline = (async () => {
      throw new TypeError('Failed to fetch')
    }) as unknown as typeof fetch
    await expect(fetchExplorer('masters', [], DEFAULT_FILTERS, '', undefined, offline)).rejects.toMatchObject({ kind: 'offline' })
  })
})

describe('display', () => {
  it('shortens counts', () => {
    expect(formatCount(950)).toBe('950')
    expect(formatCount(1500)).toBe('1.5k')
    expect(formatCount(12345)).toBe('12k')
    expect(formatCount(2_400_000)).toBe('2.4M')
  })

  it('splits results into percentages adding to 100', () => {
    expect(resultShares({ white: 1, draws: 1, black: 1 })).toEqual([33, 34, 33])
    expect(resultShares({ white: 0, draws: 0, black: 0 })).toEqual([0, 0, 0])
  })
})
