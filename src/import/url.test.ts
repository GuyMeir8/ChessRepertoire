import { describe, expect, it } from 'vitest'
import { fetchImportText, resolveImportUrl } from './url'

describe('resolveImportUrl', () => {
  it('finds the PGN of a Lichess study, from a study or chapter link', () => {
    expect(resolveImportUrl('https://lichess.org/study/AbCd1234').fetchUrl).toBe('https://lichess.org/api/study/AbCd1234.pgn')
    expect(resolveImportUrl('https://lichess.org/study/AbCd1234/XyZ98765#3').fetchUrl).toBe('https://lichess.org/api/study/AbCd1234.pgn')
  })

  it('finds a Lichess game', () => {
    expect(resolveImportUrl('https://lichess.org/q7ZvsdUF').fetchUrl).toBe('https://lichess.org/game/export/q7ZvsdUF')
    expect(resolveImportUrl('https://lichess.org/q7ZvsdUFab12/black').fetchUrl).toBe('https://lichess.org/game/export/q7ZvsdUF')
  })

  it('turns a GitHub page into the raw file', () => {
    expect(resolveImportUrl('https://github.com/someone/openings/blob/main/pgn/italian.pgn').fetchUrl).toBe(
      'https://raw.githubusercontent.com/someone/openings/main/pgn/italian.pgn',
    )
  })

  it('uses other addresses as they are, and rejects non-links', () => {
    expect(resolveImportUrl(' https://example.com/a.pgn ').fetchUrl).toBe('https://example.com/a.pgn')
    expect(() => resolveImportUrl('1. e4 e5')).toThrow(/web address/)
    expect(() => resolveImportUrl('https://lichess.org/@/someone')).toThrow(/study or game/)
  })
})

describe('fetchImportText', () => {
  const respond = (status: number, body = '1. e4 *') => {
    const calls: RequestInit[] = []
    const fn = (async (_url: string, init: RequestInit) => {
      calls.push(init)
      return new Response(body, { status })
    }) as unknown as typeof fetch
    return { fn, calls }
  }

  it('sends the token to Lichess only', async () => {
    const lichess = respond(200)
    await fetchImportText('https://lichess.org/study/AbCd1234', 'tok', lichess.fn)
    expect((lichess.calls[0].headers as Record<string, string>).Authorization).toBe('Bearer tok')
    const other = respond(200)
    await fetchImportText('https://example.com/a.pgn', 'tok', other.fn)
    expect(other.calls[0].headers).toEqual({})
  })

  it('explains private studies', async () => {
    await expect(fetchImportText('https://lichess.org/study/AbCd1234', '', respond(404).fn)).rejects.toThrow(/private studies/)
  })
})

describe('fetchImportText with a token lacking permission', () => {
  it('tries a public study again without the token', async () => {
    const auths: (string | undefined)[] = []
    const fn = (async (_url: string, init: RequestInit) => {
      const auth = (init.headers as Record<string, string>).Authorization
      auths.push(auth)
      return new Response('1. e4 *', { status: auth ? 403 : 200 })
    }) as unknown as typeof fetch
    expect(await fetchImportText('https://lichess.org/study/AbCd1234', 'tok', fn)).toBe('1. e4 *')
    expect(auths).toEqual(['Bearer tok', undefined])
  })
})
