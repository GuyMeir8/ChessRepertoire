import { describe, expect, it } from 'vitest'
import { deriveCards, type Card } from './cards'
import { chooseNext, createSession, isFinished, recordAnswer, startCard } from './training'
import { nodeAt, treeFrom } from '../test/treeHelpers'
import { setQuestions } from './tree'

// Deterministic "random" numbers for tests.
function seq(...values: number[]) {
  let i = 0
  return () => values[i++ % values.length]
}

// White repertoire: 1.e4 e5 2.Nf3 Nc6 3.Bb5, with 1...c5 2.Nf3 d6 3.d4
const tree = treeFrom(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], ['e4', 'c5', 'Nf3', 'd6', 'd4'])
const cards = deriveCards('f', tree, 'white')
const cardMap = new Map<string, Card>(cards.map((c) => [c.cardId, c]))
const ids = cards.map((c) => c.cardId)
const cardAt = (sans: string[]) => cards.find((c) => c.nodeIds.includes(nodeAt(tree, sans)))!.cardId

describe('chooseNext', () => {
  it('in follow order starts with the first queued card', () => {
    const s = createSession('f', 'review', null, ids)
    const next = chooseNext(s, { tree, cards: cardMap, order: 'follow' })!
    expect(next.cardId).toBe(ids[0])
    expect(next.followed).toBe(false)
  })

  it('in random and mixed order jumps to any queued card, not just the first (Review too)', () => {
    const s = createSession('f', 'review', null, ids)
    for (const order of ['random', 'mixed'] as const) {
      expect(chooseNext(s, { tree, cards: cardMap, order, rng: seq(0.99) })!.cardId).toBe(ids[ids.length - 1])
      expect(chooseNext(s, { tree, cards: cardMap, order, rng: seq(0) })!.cardId).toBe(ids[0])
    }
  })

  it('in random order does not jump straight back to the card just answered', () => {
    const s = startCard(createSession('f', 'review', null, ids.slice(0, 2)), { cardId: ids[0], nodeId: '', followed: false })
    expect(chooseNext(s, { tree, cards: cardMap, order: 'random', rng: seq(0) })!.cardId).toBe(ids[1])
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
    s = recordAnswer(s, ids[0], true)
    s = recordAnswer(s, ids[1], true)
    expect(isFinished(s)).toBe(true)
    expect(s.stats).toEqual({ asked: 2, firstTryCorrect: 2, failed: [] })
  })

  it('asks a failed card once more at the end', () => {
    let s = createSession('f', 'review', null, [ids[0], ids[1]])
    s = recordAnswer(s, ids[0], false)
    expect(s.queue).toEqual([ids[1], ids[0]])
    s = recordAnswer(s, ids[1], true)
    s = recordAnswer(s, ids[0], false) // failed again: not requeued a second time
    expect(isFinished(s)).toBe(true)
    expect(s.stats.failed).toEqual([ids[0]])
    // The repeat is not counted again.
    expect(s.stats).toEqual({ asked: 2, firstTryCorrect: 1, failed: [ids[0]] })
  })
})

describe('recordAnswer: drill', () => {
  it('brings wrong cards back later and ends when all are answered correctly', () => {
    let s = createSession('f', 'drill', null, [ids[0], ids[1]], seq(0))
    const first = s.queue[0]
    const second = s.queue[1]
    s = recordAnswer(s, first, false)
    expect(s.queue).toEqual([second, first])
    s = recordAnswer(s, second, true)
    expect(isFinished(s)).toBe(false)
    s = recordAnswer(s, first, true)
    expect(isFinished(s)).toBe(true)
    // Right on the comeback does not count as right first time.
    expect(s.stats).toEqual({ asked: 2, firstTryCorrect: 1, failed: [first] })
  })
})

describe('startCard', () => {
  it('stores the current position', () => {
    const s = createSession('f', 'review', null, ids)
    const next = chooseNext(s, { tree, cards: cardMap, order: 'random' })!
    expect(startCard(s, next).current).toEqual({ cardId: next.cardId, nodeId: next.nodeId })
  })
})

describe('chooseNext with questions', () => {
  // A question on 2.Nf3 (asked right after playing it), and on 2...Nc6.
  let qtree = setQuestions(tree, nodeAt(tree, ['e4', 'e5', 'Nf3']), [{ id: 'a', kind: 'squares', prompt: 'Which pawn does Nf3 attack?', squares: ['e5'] }])
  qtree = setQuestions(qtree, nodeAt(qtree, ['e4', 'e5', 'Nf3', 'Nc6']), [{ id: 'b', kind: 'squares', prompt: 'Where now?', squares: ['b5'] }])
  const qcards = deriveCards('f', qtree, 'white')
  const qmap = new Map<string, Card>(qcards.map((c) => [c.cardId, c]))
  const all = qcards.map((c) => c.cardId)

  it('asks a question on the move just played before going on', () => {
    const s = createSession('f', 'review', null, all)
    const next = chooseNext(s, { tree: qtree, cards: qmap, order: 'follow' }, nodeAt(qtree, ['e4', 'e5', 'Nf3']))!
    expect(next).toMatchObject({ cardId: 'f|q|a', followed: true })
  })

  it('does not repeat a question at once after a mistake', () => {
    const nf3 = nodeAt(qtree, ['e4', 'e5', 'Nf3'])
    let s = createSession('f', 'review', null, all)
    s = startCard(s, { cardId: 'f|q|a', nodeId: nf3, followed: true })
    s = recordAnswer(s, 'f|q|a', false) // back in the queue
    const next = chooseNext(s, { tree: qtree, cards: qmap, order: 'follow' }, nf3)!
    expect(next.cardId).not.toBe('f|q|a')
    expect(next.followed).toBe(true)
  })

  it('asks the question on the reply before the move there', () => {
    const s = createSession('f', 'review', null, all.filter((id) => id !== 'f|q|a'))
    const next = chooseNext(s, { tree: qtree, cards: qmap, order: 'follow' }, nodeAt(qtree, ['e4', 'e5', 'Nf3']))!
    expect(next).toEqual({ cardId: 'f|q|b', nodeId: nodeAt(qtree, ['e4', 'e5', 'Nf3', 'Nc6']), followed: true })
    // After answering it, the move card at the same position comes next.
    const s2 = { ...s, queue: s.queue.filter((id) => id !== 'f|q|b') }
    const after = chooseNext(s2, { tree: qtree, cards: qmap, order: 'follow' }, next.nodeId)!
    expect(after).toMatchObject({ nodeId: next.nodeId, followed: true })
    expect(qmap.get(after.cardId)?.kind).toBe('move')
  })
})
