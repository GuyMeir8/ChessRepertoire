import { describe, expect, it } from 'vitest'
import { deriveCards, type Card } from './cards'
import { planLines, stillMissed, type CardState } from './lines'
import { nodeAt, treeFrom } from '../test/treeHelpers'
import { chooseNext, createSession, recordAnswer, type TrainingSession } from './training'
import { setQuestions, type MoveTree } from './tree'

// A common start, then two lines: 2...Nc6 3.Bb5 a6 4.Ba4 and 2...d6 3.d4 exd4 4.Nxd4.
const A = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4']
const B = ['e4', 'e5', 'Nf3', 'd6', 'd4', 'exd4', 'Nxd4']
const tree = treeFrom(A, B)
const cards = deriveCards('f', tree, 'white')
/** The position where the last move of `sans` is to be played. */
const at = (sans: string[], t = tree, list = cards) =>
  list.find((c) => c.kind === 'move' && c.nodeIds.includes(nodeAt(t, sans.slice(0, -1))))!.cardId
const line = (sans: string[]) => [1, 3, 5, 7].filter((n) => n <= sans.length).map((n) => at(sans.slice(0, n)))
const plan = (states: Record<string, CardState>, allowance = 0, t: MoveTree = tree, list: Card[] = cards) =>
  planLines(t, list, (id) => states[id] ?? {}, 100, allowance)
/** Every card reviewed and not due, apart from what `change` says. */
const learned = (change: Record<string, CardState> = {}) => ({ ...Object.fromEntries(cards.map((c) => [c.cardId, { dueAt: 500 }])), ...change })

describe('planLines', () => {
  it('asks the whole line when its last position is due', () => {
    expect(plan(learned({ [at(A)]: { dueAt: 50 } })).queue).toEqual(line(A))
  })

  it('asks a common start once when both lines are due', () => {
    const { queue } = plan(learned({ [at(A)]: { dueAt: 50 }, [at(B)]: { dueAt: 50 } }))
    expect(queue).toHaveLength(6)
    expect(new Set(queue)).toEqual(new Set([...line(A), ...line(B)]))
  })

  it('does not bring a line up for a position on the way', () => {
    expect(plan(learned({ [at(A.slice(0, 5))]: { dueAt: 50 } })).queue).toEqual([])
  })

  it('brings one line to its end for a mistake on the way', () => {
    expect(plan(learned({ [at(B.slice(0, 5))]: { dueAt: 50, missed: true } })).queue).toEqual(line(B))
    // In the common start: the line due soonest, not every line.
    const early = { [at(['e4', 'e5', 'Nf3'])]: { dueAt: 50, missed: true }, [at(B)]: { dueAt: 200 } }
    expect(plan(learned(early)).queue).toEqual(line(B))
    // Not due yet.
    expect(plan(learned({ [at(B.slice(0, 5))]: { dueAt: 150, missed: true } })).queue).toEqual([])
  })

  it('adds new lines whole, in repertoire order, until the limit is reached', () => {
    expect(plan({}, 1)).toMatchObject({ queue: line(A), newCount: 4 })
    expect(plan({}, 4).queue).toEqual(line(A))
    expect(plan({}, 5)).toMatchObject({ newCount: 6 })
  })

  it('brings up a line for a question on it, and asks the questions after the last move', () => {
    const q = (id: string) => ({ id, kind: 'squares' as const, prompt: '?', squares: ['e4'] })
    let t = setQuestions(tree, nodeAt(tree, B.slice(0, 4)), [q('mid')])
    t = setQuestions(t, nodeAt(t, A), [q('last')])
    const list = deriveCards('f', t, 'white')
    const known = learned({ 'f|q|last': { dueAt: 500 } })
    expect(new Set(plan(known, 1, t, list).queue)).toEqual(new Set([...line(B), 'f|q|mid']))
    expect(plan({ ...known, 'f|q|mid': { dueAt: 500 }, [at(A)]: { dueAt: 50 } }, 0, t, list).queue).toEqual([...line(A), 'f|q|last'])
    expect(plan({ ...known, 'f|q|mid': { dueAt: 500 }, 'f|q|last': { dueAt: 50 } }, 0, t, list).queue).toEqual([...line(A), 'f|q|last'])
  })

  it('covers every position with its lines', () => {
    expect(new Set(plan({}, 99).queue)).toEqual(new Set(cards.map((c) => c.cardId)))
  })

  it('is asked from the first move to the end, each position once', () => {
    const { queue, pathNodes } = plan({}, 99)
    const map = new Map(cards.map((c) => [c.cardId, c]))
    let s: TrainingSession = { ...createSession('f', 'review', null, queue), pathNodes }
    const asked: string[] = []
    let after: string | undefined
    for (let next = chooseNext(s, { tree, cards: map, order: 'random' }); next; next = chooseNext(s, { tree, cards: map, order: 'random' }, after)) {
      asked.push(next.cardId)
      s = recordAnswer(s, next.cardId, true)
      after = tree.nodes[next.nodeId].children[0]
    }
    const other = (sans: string[]) => line(sans).slice(2)
    expect([[...line(A), ...other(B)], [...line(B), ...other(A)]]).toContainEqual(asked)
  })
})

describe('stillMissed', () => {
  const day = (d: number, h = 10) => new Date(2026, 11, d, h).getTime()
  it('lasts until the position was right on two later days', () => {
    const wrong = { at: day(1), rating: 1 }
    const right = (d: number, h?: number) => ({ at: day(d, h), rating: 3 })
    expect(stillMissed([right(1)])).toBe(false)
    expect(stillMissed([wrong, right(1, 11), right(2), right(2, 12)])).toBe(true)
    expect(stillMissed([wrong, right(2), right(4)])).toBe(false)
    expect(stillMissed([wrong, right(2), right(4), { at: day(5), rating: 1 }])).toBe(true)
  })
})
