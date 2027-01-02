import { describe, expect, it } from 'vitest'
import { deriveCards, type Card } from './cards'
import { chooseNext, createSession, isFinished, lastAnswered, recordAnswer, removeMark, sessionLoss, setLookedAt, setMark, startCard, toRevisit } from './training'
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

  it('in random order jumps to any queued card, not just the first', () => {
    const s = { ...createSession('f', 'drill', null, ids), queue: ids }
    expect(chooseNext(s, { tree, cards: cardMap, order: 'random', rng: seq(0.99) })!.cardId).toBe(ids[ids.length - 1])
    expect(chooseNext(s, { tree, cards: cardMap, order: 'random', rng: seq(0) })!.cardId).toBe(ids[0])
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
    const s = createSession('f', 'drill', null, [cardAt(['e4', 'c5']), cardAt(['e4', 'e5', 'Nf3', 'Nc6'])])
    const after = nodeAt(tree, ['e4', 'e5', 'Nf3'])
    const next = chooseNext(s, { tree, cards: cardMap, order: 'random' }, after)!
    expect(next.followed).toBe(false)
  })

  it('plays whole lines in Review whatever the order setting', () => {
    const s = createSession('f', 'review', null, ids)
    for (const r of [0, 0.5, 0.99]) {
      expect(chooseNext(s, { tree, cards: cardMap, order: 'random', rng: seq(r) })!.cardId).toBe(cardAt([]))
    }
    const after = nodeAt(tree, ['e4'])
    expect(chooseNext({ ...s, queue: ids.slice(1) }, { tree, cards: cardMap, order: 'random' }, after)!.followed).toBe(true)
  })

  it('returns null when nothing is left', () => {
    const s = createSession('f', 'review', null, [])
    expect(chooseNext(s, { tree, cards: cardMap, order: 'random' })).toBeNull()
  })
})

describe('chooseNext in mixed order', () => {
  // Two branches, each splitting in two again: four paths, A to D.
  const start = ['e4', 'e5', 'Nf3']
  const paths: Record<string, string[]> = {
    A: [...start, 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O'],
    B: [...start, 'Nc6', 'Bb5', 'Nf6', 'O-O', 'Nxe4', 'd4'],
    C: [...start, 'd6', 'd4', 'exd4', 'Nxd4', 'Nf6', 'Nc3'],
    D: [...start, 'd6', 'd4', 'Nd7', 'Bc4', 'c6', 'O-O'],
  }
  const t = treeFrom(...Object.values(paths))
  const all = deriveCards('f', t, 'white')
  const map = new Map<string, Card>(all.map((c) => [c.cardId, c]))
  /** Which path each last question belongs to. */
  const endOf = new Map(Object.entries(paths).map(([name, sans]) => [nodeAt(t, sans.slice(0, -1)), name]))

  /** Play a whole session, answering with the main move (`misses`: answered wrong first). */
  function play(mode: 'review' | 'drill', queue: string[], rng: () => number, misses: string[] = []) {
    let s = createSession('f', mode, null, queue, rng)
    const asked: { cardId: string; nodeId: string; followed: boolean }[] = []
    let after: string | undefined
    while (!isFinished(s)) {
      const next = chooseNext(s, { tree: t, cards: map, order: 'mixed', rng }, after)!
      asked.push(next)
      s = recordAnswer(startCard(s, next), next.cardId, !misses.includes(next.cardId))
      after = t.nodes[next.nodeId].children[0]
      if (asked.length > 100) throw new Error('session does not end')
    }
    return asked
  }

  /** Repeatable random numbers. */
  function seeded(seed: number) {
    let x = seed
    return () => (x = (x * 16807) % 2147483647) / 2147483647
  }

  it('plays whole paths, asks shared moves once, and varies the order', () => {
    const orders = new Set<string>()
    for (let seed = 1; seed <= 300; seed++) {
      const asked = play(seed % 2 ? 'review' : 'drill', all.map((c) => c.cardId), seeded(seed * 7919))
      expect(asked.map((a) => a.cardId).sort()).toEqual(all.map((c) => c.cardId).sort())
      expect(asked[0].nodeId).toBe(t.rootId)
      // A new path starts only after the previous one was played to its end.
      asked.forEach((a, i) => {
        if (i > 0) expect(a.followed).toBe(!endOf.has(asked[i - 1].nodeId))
      })
      orders.add(asked.flatMap((a) => endOf.get(a.nodeId) ?? []).join(''))
    }
    expect(orders.size).toBe(24) // every order of A, B, C and D
  })

  it('goes on to a due position further down the path, past ones not due', () => {
    const last = all.find((c) => c.nodeIds.includes(nodeAt(t, paths.A.slice(0, -1))))!.cardId
    const other = all.find((c) => c.nodeIds.includes(nodeAt(t, paths.C.slice(0, -1))))!.cardId
    const s = createSession('f', 'review', null, [other, last])
    const next = chooseNext(s, { tree: t, cards: map, order: 'mixed' }, nodeAt(t, [...start, 'Nc6', 'Bb5']))
    expect(next).toEqual({ cardId: last, nodeId: nodeAt(t, paths.A.slice(0, -1)), followed: true })
  })

  it('asks every card once, also when some are missed', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const misses = all.filter((_, i) => i % 3 === seed % 3).map((c) => c.cardId)
      const asked = play('drill', all.map((c) => c.cardId), seeded(seed * 7919), misses).map((a) => a.cardId)
      expect([...asked].sort()).toEqual(all.map((c) => c.cardId).sort())
    }
  })
})

describe('recordAnswer', () => {
  for (const mode of ['review', 'drill'] as const) {
    it(`asks each card once in ${mode}, and lists the mistakes`, () => {
      let s = createSession('f', mode, null, [ids[0], ids[1]], seq(0))
      const [first, second] = s.queue
      s = recordAnswer(s, first, false)
      expect(s.queue).toEqual([second])
      expect(isFinished(s)).toBe(false)
      s = recordAnswer(s, second, true)
      expect(isFinished(s)).toBe(true)
      expect(s.stats).toEqual({ asked: 2, firstTryCorrect: 1, failed: [first] })
    })
  }

  it('remembers that the current card was answered, until the next one is asked', () => {
    let s = startCard(createSession('f', 'review', null, ids), { cardId: ids[0], nodeId: 'n0', followed: false })
    expect(s.current).toEqual({ cardId: ids[0], nodeId: 'n0' })
    expect(recordAnswer(s, ids[0], true).current).toEqual({ cardId: ids[0], nodeId: 'n0', answered: 'right' })
    s = recordAnswer(s, ids[0], false)
    expect(s.current).toEqual({ cardId: ids[0], nodeId: 'n0', answered: 'wrong' })
    s = startCard(s, { cardId: ids[1], nodeId: 'n1', followed: true })
    expect(s.current).toEqual({ cardId: ids[1], nodeId: 'n1' })
  })
})

describe('marking positions for review', () => {
  it('lists mistakes and marked positions together, saying which is which', () => {
    let s = createSession('f', 'review', null, ids)
    s = setMark(s, { cardId: ids[1], nodeId: 'n1', note: '' })
    s = setMark(s, { cardId: ids[2], nodeId: 'n2', note: 'why not d4?' })
    s = recordAnswer(s, ids[0], false)
    s = recordAnswer(s, ids[1], false)
    s = recordAnswer(s, ids[2], true)
    expect(toRevisit(s)).toEqual([
      { cardId: ids[0], mistake: true, mark: undefined },
      { cardId: ids[1], mistake: true, mark: { cardId: ids[1], nodeId: 'n1', note: '' } },
      { cardId: ids[2], mistake: false, mark: { cardId: ids[2], nodeId: 'n2', note: 'why not d4?' } },
    ])
  })

  it('changes the note of a marked position, and removes the mark', () => {
    let s = setMark(createSession('f', 'drill', null, ids), { cardId: ids[0], nodeId: 'n', note: 'a' })
    s = setMark(s, { cardId: ids[0], nodeId: 'n', note: 'b' })
    expect(s.marks).toEqual([{ cardId: ids[0], nodeId: 'n', note: 'b' }])
    expect(toRevisit(removeMark(s, ids[0]))).toEqual([])
  })

  it('ticks and unticks positions as looked at', () => {
    let s = setLookedAt(createSession('f', 'drill', null, ids), ids[0], true)
    s = setLookedAt(setLookedAt(s, ids[1], true), ids[0], true)
    expect(s.lookedAt).toEqual([ids[1], ids[0]])
    expect(setLookedAt(s, ids[1], false).lookedAt).toEqual([ids[0]])
  })
})

describe('startCard', () => {
  it('stores the current position', () => {
    const s = createSession('f', 'review', null, ids)
    const next = chooseNext(s, { tree, cards: cardMap, order: 'random' })!
    expect(startCard(s, next).current).toEqual({ cardId: next.cardId, nodeId: next.nodeId })
  })

  it('remembers the position answered before, so it can still be marked', () => {
    let s = startCard(createSession('f', 'review', null, ids), { cardId: ids[0], nodeId: 'n0', followed: false })
    expect(lastAnswered(s)).toBeUndefined()
    s = recordAnswer(s, ids[0], true)
    expect(lastAnswered(s)).toEqual({ cardId: ids[0], nodeId: 'n0' })
    s = startCard(s, { cardId: ids[1], nodeId: 'n1', followed: true })
    expect(s.previous).toEqual({ cardId: ids[0], nodeId: 'n0' })
    // Shown again without an answer (after a pause): still the same one.
    s = startCard(s, { cardId: ids[1], nodeId: 'n1', followed: false })
    expect(s.previous).toEqual({ cardId: ids[0], nodeId: 'n0' })
    expect(lastAnswered(s)).toEqual({ cardId: ids[0], nodeId: 'n0' })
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

  it('goes on after a question answered wrong', () => {
    const nf3 = nodeAt(qtree, ['e4', 'e5', 'Nf3'])
    let s = createSession('f', 'review', null, all)
    s = startCard(s, { cardId: 'f|q|a', nodeId: nf3, followed: true })
    s = recordAnswer(s, 'f|q|a', false)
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

describe('sessionLoss (the warning before a session is deleted)', () => {
  const fresh = () => createSession('f', 'drill', null, ids)

  it('counts the mistakes and marked positions of finished results', () => {
    let s = recordAnswer(recordAnswer(fresh(), ids[0], false), ids[1], true)
    s = setMark(s, { cardId: ids[1], nodeId: 'n', note: 'why?' })
    expect(sessionLoss({ ...s, finished: true })).toMatchObject({ unfinished: false, mistakes: 1, marked: 1, notes: true })
  })

  it('is nothing for clean results or a session only just started', () => {
    expect(sessionLoss({ ...recordAnswer(fresh(), ids[0], true), finished: true })).toBeNull()
    expect(sessionLoss(fresh())).toBeNull()
  })

  it('warns for an unfinished session with answers, and for any unfinished redo', () => {
    expect(sessionLoss(recordAnswer(fresh(), ids[0], true))).toMatchObject({ unfinished: true, left: ids.length - 1, mistakes: 0 })
    expect(sessionLoss({ ...fresh(), redo: true })).not.toBeNull()
  })
})
