// Training session logic (SPEC §5): what to ask next and how answers change
// the queue. Pure functions, no storage or UI, so it can be tested.

import { newId } from './id'
import { pathTo, positionKey, subtreeIds, type MoveNode, type MoveTree } from './tree'
import { questionCardId, type Card } from './cards'

export type TrainingMode = 'review' | 'drill'
export type TrainingOrder = 'follow' | 'random' | 'mixed'

export interface SessionStats {
  /** Different cards asked (a missed card coming back again is not counted twice). */
  asked: number
  /** Cards answered correctly the first time they came up this session. */
  firstTryCorrect: number
  /** Cards failed at least once (cardIds, no duplicates). */
  failed: string[]
}

export interface TrainingSession {
  id: string
  fileId: string
  mode: TrainingMode
  /** Train only below this node; null = whole file. */
  scopeNodeId: string | null
  /** Cards still to ask, next first. */
  queue: string[]
  /** Review: cards already put back once after a failure. */
  requeued: string[]
  startedAt: number
  /** Time actually spent training (ms), excluding time away. */
  activeMs: number
  stats: SessionStats
  /** The position being asked (persisted so a session resumes where it was). */
  current: { cardId: string; nodeId: string } | null
  /** "Review all": repertoires still to review after this one, in order. */
  nextFiles?: string[]
}

export type Rng = () => number

function shuffle<T>(items: T[], rng: Rng): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

function pick<T>(items: T[], rng: Rng): T {
  return items[Math.floor(rng() * items.length)]
}

/**
 * Start a session.
 * Review: `queueCardIds` is the due list in order (from the scheduler).
 * Drill: all cards in scope, shuffled.
 */
export function createSession(
  fileId: string,
  mode: TrainingMode,
  scopeNodeId: string | null,
  queueCardIds: string[],
  rng: Rng = Math.random,
  now = Date.now(),
): TrainingSession {
  return {
    id: newId(),
    fileId,
    mode,
    scopeNodeId,
    queue: mode === 'drill' ? shuffle(queueCardIds, rng) : [...queueCardIds],
    requeued: [],
    startedAt: now,
    activeMs: 0,
    stats: { asked: 0, firstTryCorrect: 0, failed: [] },
    current: null,
  }
}

export interface NextCard {
  cardId: string
  nodeId: string
  /**
   * True when continuing the line just played: the board is already in
   * place and only the opponent's reply (if any) needs to be shown.
   */
  followed: boolean
}

interface NextContext {
  tree: MoveTree
  cards: Map<string, Card>
  order: TrainingOrder
  rng?: Rng
}

/**
 * "Mixed" order: whole paths, in a random order. Picks a random path end among
 * the queued cards and returns the first queued card on the way to it. With
 * `fromNodeId` only paths going on from that node count, so a path is played
 * to its end before another one starts. Answered cards have left the queue, so
 * moves shared by several paths are not asked again.
 */
function chooseOnRandomPath(session: TrainingSession, ctx: NextContext, rng: Rng, fromNodeId?: string): NextCard | null {
  // Queued cards per node: questions first, then the move card. The card just
  // answered (back in the queue after a mistake) waits its turn.
  const cardsAt = new Map<string, string[]>()
  for (const id of session.queue) {
    const card = ctx.cards.get(id)
    if (!card || id === session.current?.cardId) continue
    for (const nodeId of card.nodeIds) {
      const here = cardsAt.get(nodeId) ?? []
      cardsAt.set(nodeId, card.kind === 'question' ? [id, ...here] : [...here, id])
    }
  }

  let paths = [...cardsAt.keys()].map((id) => pathTo(ctx.tree, id))
  if (fromNodeId !== undefined) {
    paths = paths.filter((p) => p.includes(fromNodeId)).map((p) => p.slice(p.indexOf(fromNodeId)))
  }
  // A path ends where no queued card lies further on.
  const passedThrough = new Set(paths.flatMap((p) => p.slice(0, -1)))
  const ends = paths.filter((p) => !passedThrough.has(p[p.length - 1]))
  if (ends.length === 0) return null

  const nodeId = pick(ends, rng).find((id) => cardsAt.has(id))!
  return { cardId: cardsAt.get(nodeId)![0], nodeId, followed: fromNodeId !== undefined }
}

/**
 * Choose the next card. `afterNodeId` is the node the board is on after the
 * last answer (for following the line); leave it out at the start.
 */
export function chooseNext(session: TrainingSession, ctx: NextContext, afterNodeId?: string): NextCard | null {
  const rng = ctx.rng ?? Math.random
  if (session.queue.length === 0) return null
  const queued = new Set(session.queue)
  const scope = session.scopeNodeId ? new Set(subtreeIds(ctx.tree, session.scopeNodeId)) : null

  if (ctx.order === 'mixed') {
    // Finish the path on the board, then start another one.
    const next =
      (afterNodeId !== undefined ? chooseOnRandomPath(session, ctx, rng, afterNodeId) : null) ?? chooseOnRandomPath(session, ctx, rng)
    if (next) return next
    // Only the card just answered is left: ask it again (below).
  }

  if (ctx.order === 'follow' && afterNodeId !== undefined) {
    // Queued cards at a node: its questions first, then its move card. The
    // card just answered (back in the queue after a mistake) waits its turn.
    const justAsked = session.current?.cardId
    const idsAt = (n: MoveNode | undefined): string[] => {
      if (!n || n.explored || (scope && !scope.has(n.id))) return []
      return [...(n.questions ?? []).map((q) => questionCardId(session.fileId, q.id)), `${session.fileId}|${positionKey(n.fen)}`].filter(
        (id) => queued.has(id) && id !== justAsked,
      )
    }
    const after = ctx.tree.nodes[afterNodeId]
    // The next thing to answer is right here (a question on the move just
    // played, or a Both repertoire), or after one reply.
    const here = idsAt(after)
    if (here.length) return { cardId: here[0], nodeId: after.id, followed: true }
    const replies = after.children.map((id) => ctx.tree.nodes[id]).filter((n) => idsAt(n).length > 0)
    if (replies.length) {
      const next = pick(replies, rng)
      return { cardId: idsAt(next)[0], nodeId: next.id, followed: true }
    }
  }

  // Jump. "Follow line" takes the next card in queue order (Review: the
  // scheduler's order, earliest in the line first). Random picks any
  // queued card, except the one just answered when there is another.
  let cardId = session.queue[0]
  if (ctx.order !== 'follow') {
    const others = session.queue.filter((id) => id !== session.current?.cardId)
    cardId = pick(others.length ? others : session.queue, rng)
  }
  const card = ctx.cards.get(cardId)
  if (!card) return null
  const nodeChoices = card.nodeIds.filter((id) => !scope || scope.has(id))
  const nodeId = nodeChoices.length ? pick(nodeChoices, rng) : card.nodeIds[0]
  return { cardId, nodeId, followed: false }
}

/** Mark a card as being asked now. */
export function startCard(session: TrainingSession, next: NextCard): TrainingSession {
  return { ...session, current: { cardId: next.cardId, nodeId: next.nodeId } }
}

/**
 * Record the first answer to the current card (retries after a wrong answer
 * are not recorded).
 */
export function recordAnswer(session: TrainingSession, cardId: string, correct: boolean): TrainingSession {
  // A missed card that comes back is a second attempt: it changes neither
  // the count nor the "right first time" score.
  const repeat = session.stats.failed.includes(cardId)
  const stats: SessionStats = repeat
    ? session.stats
    : {
        asked: session.stats.asked + 1,
        firstTryCorrect: session.stats.firstTryCorrect + (correct ? 1 : 0),
        failed: correct ? session.stats.failed : [...session.stats.failed, cardId],
      }
  const queue = session.queue.filter((id) => id !== cardId)
  let requeued = session.requeued
  if (session.mode === 'drill') {
    // Wrong: stays in the queue and comes back later in the session.
    if (!correct) queue.push(cardId)
  } else if (!correct && !requeued.includes(cardId)) {
    // Review: a failed card comes back once at the end of the session.
    queue.push(cardId)
    requeued = [...requeued, cardId]
  }

  return { ...session, stats, queue, requeued }
}

/** A session ends when every card has been answered (Drill: answered correctly). */
export function isFinished(session: TrainingSession): boolean {
  return session.queue.length === 0
}
