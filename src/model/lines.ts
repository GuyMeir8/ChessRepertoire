// Which positions Review asks: whole lines, chosen by their last position
// (SPEC §5.1). Pure functions, no storage or UI.

import { pathTo, subtreeIds, type MoveTree } from './tree'
import type { Card } from './cards'

/** What is known about one card. */
export interface CardState {
  /** When it is due; undefined = never reviewed. */
  dueAt?: number
  /** Answered wrong, and not yet remembered well enough since (see stillMissed). */
  missed?: boolean
}

export interface LinePlan {
  /** Everything to ask: the chosen positions and those on the way to them. */
  queue: string[]
  /** The tree nodes on the chosen lines. */
  pathNodes: string[]
  /** How many of the queue were never reviewed. */
  newCount: number
}

/**
 * The lines to review at time `at`, each from the first move to its end:
 * - lines whose last position is due;
 * - for a position on the way that was answered wrong and is due, and for a
 *   question that is due: one line through it, unless a chosen line already
 *   passes it (one, as an early position is part of very many lines);
 * - new lines, in the order of the repertoire, while `allowance` (positions
 *   never reviewed) is not used up. A line is never cut off, so the last one
 *   may go over it.
 * Other positions on the way never bring up a line themselves.
 */
export function planLines(tree: MoveTree, cards: Card[], state: (cardId: string) => CardState, at: number, allowance: number): LinePlan {
  const cardsAt = new Map<string, Card[]>()
  for (const card of cards) for (const id of card.nodeIds) cardsAt.set(id, [...(cardsAt.get(id) ?? []), card])

  // Nodes with a move to play somewhere further on. Where that is not so, the
  // position is the last one of a line.
  const before = new Set<string>()
  for (const card of cards) {
    if (card.kind !== 'move') continue
    for (const id of card.nodeIds) {
      for (let up = tree.nodes[id].parentId; up && !before.has(up); up = tree.nodes[up].parentId) before.add(up)
    }
  }
  const moveAt = (id: string) => cardsAt.get(id)?.find((c) => c.kind === 'move')
  /** Where lines end, in the order of the repertoire (a position can end several move orders). */
  const ends = subtreeIds(tree, tree.rootId).filter((id) => moveAt(id) && !before.has(id))
  const place = new Map<string, number>()
  const stack = [tree.rootId]
  while (stack.length) {
    const id = stack.pop()!
    place.set(id, place.size)
    stack.push(...[...tree.nodes[id].children].reverse())
  }
  ends.sort((a, b) => place.get(a)! - place.get(b)!)
  const dueAt = (card: Card) => state(card.cardId).dueAt
  const isDue = (card: Card) => (dueAt(card) ?? Infinity) <= at

  const queue = new Set<string>()
  const pathNodes = new Set<string>()
  let newCount = 0
  const addLine = (endId: string) => {
    // Questions after the last move belong to the line too.
    for (const id of [...pathTo(tree, endId), ...subtreeIds(tree, endId).filter((n) => cardsAt.has(n))]) {
      pathNodes.add(id)
      for (const card of cardsAt.get(id) ?? []) {
        if (queue.has(card.cardId)) continue
        queue.add(card.cardId)
        if (dueAt(card) === undefined) newCount++
      }
    }
  }
  /** Add one line through a card: the one due soonest, if any was reviewed before. */
  const addLineThrough = (card: Card) => {
    if (queue.has(card.cardId)) return
    const below = new Set(card.nodeIds.flatMap((id) => subtreeIds(tree, id)))
    const due = (id: string) => dueAt(moveAt(id)!) ?? Infinity
    const on = ends.filter((id) => below.has(id))
    // No move to play after it: the question itself ends the line.
    addLine(on.length ? on.reduce((best, id) => (due(id) < due(best) ? id : best)) : card.nodeIds[0])
  }

  for (const id of ends) if (isDue(moveAt(id)!)) addLine(id)
  // Deepest first: the line through it may cover the ones before it too.
  const onTheWay = cards.filter((c) => c.kind === 'question' || state(c.cardId).missed).sort((a, b) => b.ply - a.ply)
  for (const card of onTheWay) if (isDue(card)) addLineThrough(card)

  for (const id of ends) {
    if (newCount >= allowance) break
    if (dueAt(moveAt(id)!) === undefined) addLine(id)
  }
  // New questions on lines that are not new.
  for (const card of cards) {
    if (newCount >= allowance) break
    if (card.kind === 'question' && dueAt(card) === undefined) addLineThrough(card)
  }
  return { queue: [...queue], pathNodes: [...pathNodes], newCount }
}

/** Right on this many later days, and a mistake no longer brings its line up. */
const DAYS_TO_FORGIVE = 2

/** Was this card answered wrong, without being right on enough days after that? */
export function stillMissed(answers: { at: number; rating: number }[]): boolean {
  const day = (at: number) => new Date(at).toDateString()
  const wrong = answers.filter((a) => a.rating === 1).map((a) => a.at)
  if (!wrong.length) return false
  const last = Math.max(...wrong)
  const days = new Set(answers.filter((a) => a.at > last && a.rating > 1 && day(a.at) !== day(last)).map((a) => day(a.at)))
  return days.size < DAYS_TO_FORGIVE
}
