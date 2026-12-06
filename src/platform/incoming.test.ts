import { describe, expect, it } from 'vitest'
import { classifySharedText, parseIncomingUrl } from './incoming'

describe('incoming', () => {
  it('recognises files handed over by Android', () => {
    expect(parseIncomingUrl('content://downloads/1')).toEqual({ kind: 'file', uri: 'content://downloads/1' })
    expect(parseIncomingUrl('https://example.com')).toBeNull()
  })

  it('reads shared text from the import address', () => {
    const url = 'chessrepertoire://import?text=' + encodeURIComponent('Italian study https://lichess.org/study/AbCd1234')
    expect(parseIncomingUrl(url)).toEqual({ kind: 'link', url: 'https://lichess.org/study/AbCd1234' })
  })

  it('tells PGN text from links', () => {
    expect(classifySharedText('1. e4 e5 2. Nf3 *')).toEqual({ kind: 'text', text: '1. e4 e5 2. Nf3 *' })
    const pgn = '[Site "https://lichess.org/abc"]\n\n1. d4 *'
    expect(classifySharedText(pgn).kind).toBe('text')
    expect(classifySharedText('https://lichess.org/study/AbCd1234').kind).toBe('link')
  })
})
