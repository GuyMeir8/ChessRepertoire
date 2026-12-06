import { describe, expect, it } from 'vitest'
import { deriveCards, type MoveCard } from './cards'
import { chooseNext, createSession, isFinished, recordAnswer, startCard } from './training'
import { nodeAt, treeFrom } from '../test/treeHelpers'

// Deterministic "random" numbers for tests.
function seq(...values: number[]) {
  let i = 0
  return () => values[i++ % values.length]
}

// White repertoire: 1.e4 e5 2.Nf3 Nc6 3.Bb5, with 1...c5 2.Nf3 d6 3.d4
const tree = treeFrom(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], ['e4', 'c5', 'Nf3', 'd6', 'd4'])
const cards = deriveCards('f', tree, 'white')
const cardMap = new Map<string, MoveCard>(cards.map((c) => [c.cardId, c]))
const ids = cards.map((c) => c.cardId)
const cardAt = (sans: string[]) => cards.find((c) => c.nodeIds.includes(nodeAt(tree, sans)))!.cardId

describe('chooseNext', () => {
  it('starts with the first queued card', () => {
    const s = createSession('f', 'review', null, ids)
    const next = chooseNext(s, { tree, cards: cardMap, order: 'random' })!
    expect(next.cardId).toBe(ids[0])
    expect(next.followed).toBe(false)
  })

  it('follows the line after a correct answer when ordered to', () => {
    const s = createSession('f', 'review', null, [cardAt(['e4', 'e5']), cardAt(['e4', 'e5', 'Nf3', 'Nc6'])])
    // The user just played 2.Nf3; the opponent reply 2...Nc6 leads to a queued card.
    const after = nodeAt(tree, ['e4', 'e5', 'Nf3'])
    const next = chooseNext(s, { tree, cards: cardMap, order: 'follow' }, after)!
    expect(next).toEqual({ cardId: cardAt(['e4', 'e5', 'Nf3', 'Nc6']), nodeId: nodeAt(tree, ['e4', 'e5', 'Nf3', 'Nc6']), followed: true })
  })

  it('jumps when the line has no queued card', () => {
    const s = createSession('f', 'review', null, [cardAt(['e4', 'c5'])])
    const after = nodeAt(tree, ['e4', 'e5', 'Nf3'])
    const next = chooseNext(s, { tree, cards: cardMap, order: 'follow' }, after)!
    expect(next.followed).toBe(false)
    expect(next.cardId).toBe(cardAt(['e4', 'c5']))
  })

  it('in random order never follows', () => {
    const s = createSession('f', 'review', null, [cardAt(['e4', 'c5']), cardAt(['e4', 'e5', 'Nf3', 'Nc6'])])
    const after = nodeAt(tree, ['e4', 'e5', 'Nf3'])
    const next = chooseNext(s, { tree, cards: cardMap, order: 'random' }, after)!
    expect(next.followed).toBe(false)
  })

  it('in mixed order follows only some of the time', () => {
    const s = createSession('f', 'review', null, [cardAt(['e4', 'c5']), cardAt(['e4', 'e5', 'Nf3', 'Nc6'])])
    const after = nodeAt(tree, ['e4', 'e5', 'Nf3'])
    expect(chooseNext(s, { tree, cards: cardMap, order: 'mixed', rng: seq(0.1) }, after)!.followed).toBe(true)
    expect(chooseNext(s, { tree, cards: cardMap, order: 'mixed', rng: seq(0.9) }, after)!.followed).toBe(false)
  })

  it('returns null when nothing is left', () => {
    const s = createSession('f', 'review', null, [])
    expect(chooseNext(s, { tree, cards: cardMap, order: 'random' })).toBeNull()
  })
})

describe('recordAnswer: review', () => {
  it('removes answered cards and finishes when empty', () => {
    let s = createSession('f', 'review', null, [ids[0], ids[1]])
    s = recordAnswer(s, ids[0], true, ids)
    s = recordAnswer(s, ids[1], true, ids)
    expect(isFinished(s)).toBe(true)
    expect(s.stats).toEqual({ asked: 2, firstTryCorrect: 2, failed: [] })
  })

  it('asks a failed card once more at the end', () => {
    let s = createSession('f', 'review', null, [ids[0], ids[1]])
    s = recordAnswer(s, ids[0], false, ids)
    expect(s.queue).toEqual([ids[1], ids[0]])
    s = recordAnswer(s, ids[1], true, ids)
    s = recordAnswer(s, ids[0], false, ids) // failed again: not requeued a second time
    expect(isFinished(s)).toBe(true)
    expect(s.stats.failed).toEqual([ids[0]])
    expect(s.stats.asked).toBe(3)
  })
})

describe('recordAnswer: drill', () => {
  it('keeps wrong cards in the queue and refills when the round is done', () => {
    let s = createSession('f', 'drill', null, [ids[0], ids[1]], seq(0))
    const first = s.queue[0]
    const second = s.queue[1]
    s = recordAnswer(s, first, false, [ids[0], ids[1]])
    expect(s.queue).toEqual([second, first])
    s = recordAnswer(s, second, true, [ids[0], ids[1]])
    s = recordAnswer(s, first, true, [ids[0], ids[1]], seq(0))
    expect(s.round).toBe(2)
    expect(s.queue).toHaveLength(2)
    // The card just answered is not first in the new round.
    expect(s.queue[0]).not.toBe(first)
    expect(isFinished(s)).toBe(false)
  })
})

describe('startCard', () => {
  it('stores the current position', () => {
    const s = createSession('f', 'review', null, ids)
    const next = chooseNext(s, { tree, cards: cardMap, order: 'random' })!
    expect(startCard(s, next).current).toEqual({ cardId: next.cardId, nodeId: next.nodeId })
  })
})
