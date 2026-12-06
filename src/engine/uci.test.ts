import { describe, expect, it } from 'vitest'
import { formatScore, parseInfo, pvToSan, whiteShare } from './uci'

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'

describe('parseInfo', () => {
  it('reads depth, line number, score and moves', () => {
    const line = 'info depth 18 seldepth 24 multipv 2 score cp 31 nodes 123456 nps 500000 hashfull 50 time 250 pv e2e4 e7e5 g1f3'
    expect(parseInfo(line, true)).toEqual({ rank: 2, depth: 18, score: { cp: 31 }, pv: ['e2e4', 'e7e5', 'g1f3'] })
  })

  it('turns the score to White’s point of view', () => {
    expect(parseInfo('info depth 10 multipv 1 score cp 40 pv e7e5', false)?.score).toEqual({ cp: -40 })
    expect(parseInfo('info depth 10 multipv 1 score mate 3 pv e7e5', false)?.score).toEqual({ mate: -3 })
  })

  it('ignores lines without moves and provisional scores', () => {
    expect(parseInfo('info string NNUE evaluation enabled', true)).toBeNull()
    expect(parseInfo('info depth 5 currmove e2e4 currmovenumber 1', true)).toBeNull()
    expect(parseInfo('info depth 12 multipv 1 score cp 20 lowerbound pv e2e4', true)).toBeNull()
    expect(parseInfo('bestmove e2e4 ponder e7e5', true)).toBeNull()
  })
})

describe('display', () => {
  it('formats scores', () => {
    expect(formatScore({ cp: 35 })).toBe('+0.35')
    expect(formatScore({ cp: -120 })).toBe('−1.20')
    expect(formatScore({ cp: 0 })).toBe('0.00')
    expect(formatScore({ mate: 3 })).toBe('#3')
    expect(formatScore({ mate: -2 })).toBe('#-2')
  })

  it('fills the eval bar', () => {
    expect(whiteShare({ cp: 0 })).toBe(0.5)
    expect(whiteShare({ cp: 200 })).toBeCloseTo(0.68, 2)
    expect(whiteShare({ cp: -200 })).toBeCloseTo(0.32, 2)
    expect(whiteShare({ mate: 1 })).toBe(1)
    expect(whiteShare({ mate: -4 })).toBe(0)
  })

  it('writes lines in chess notation', () => {
    expect(pvToSan(START, ['e2e4', 'e7e5', 'g1f3']).text).toBe('1. e4 e5 2. Nf3')
    expect(pvToSan(AFTER_E4, ['c7c5', 'g1f3']).text).toBe('1... c5 2. Nf3')
    expect(pvToSan(START, ['e2e4', 'e2e4']).sans).toEqual(['e4'])
  })
})
