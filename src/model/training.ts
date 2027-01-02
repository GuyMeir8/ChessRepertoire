// Training session logic (SPEC §5): what to ask next and how answers change
// the queue. Pure functions, no storage or UI, so it can be tested.

import { newId } from './id'
import { pathTo, positionKey, subtreeIds, type MoveNode, type MoveTree } from './tree'
import { questionCardId, type Card } from './cards'

export type TrainingMode = 'review' | 'drill'
export type TrainingOrder = 'follow' | 'random' | 'mixed'

export interface SessionStats {
  /** Cards answered. */
  asked: number
  /** Cards answered correctly (retries after a wrong answer do not count). */
  firstTryCorrect: number
  /** Cards answered wrong (cardIds): the list of mistakes, and what "Redo mistakes" asks. */
  failed: string[]
}

/** A position the user marked during training, to look at afterwards. */
export interface Mark {
  cardId: string
  /** Where it was marked (a card can be reached by several move orders). */
  nodeId: string
  /** What the user was thinking; may be empty. */
  note: string
}

export interface TrainingSession {
  id: string
  fileId: string
  mode: TrainingMode
  /** Train only below this node; null = whole file. */
  scopeNodeId: string | null
  /** Cards still to ask, next first. */
  queue: string[]
  startedAt: number
  /** Time actually spent training (ms), excluding time away. */
  activeMs: number
  stats: SessionStats
  /**
   * The position being asked (persisted so a session resumes where it was).
   * `answered` once it has its answer: "wrong" while the mistake is still
   * being shown, "right" when the next card is to come.
   */
  current: { cardId: string; nodeId: string; answered?: 'right' | 'wrong' } | null
  /** The position answered before `current`, so it can still be marked for review. */
  previous?: { cardId: string; nodeId: string }
  /** Every card is done: the results are shown until the user leaves them. */
  finished?: boolean
  /** This round asks only mistakes (and marked positions) of the round before it. */
  redo?: boolean
  /** Positions marked for review, in the order they were marked. */
  marks?: Mark[]
  /**
   * Marks from the round before, on positions this round asks again. They no
   * longer count once the position is answered (it is marked anew if it is
   * still unclear); until then they keep the note at hand.
   */
  earlierMarks?: Mark[]
  /** Items of the results list ticked as looked at (cardIds). Not carried into a new round. */
  lookedAt?: string[]
  /**
   * Redo after a Review: cards that were right in that Review and are only
   * asked again because they were marked. Their schedule is left alone.
   */
  ungraded?: string[]
  /**
   * Review: the nodes of the lines it chose. A position that several move
   * orders reach is asked on these lines, not on one that was not chosen.
   */
  pathNodes?: string[]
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
  // Queued cards per node: questions first, then the move card.
  const cardsAt = new Map<string, string[]>()
  const chosen = session.pathNodes && new Set(session.pathNodes)
  for (const id of session.queue) {
    const card = ctx.cards.get(id)
    if (!card) continue
    const onChosen = chosen ? card.nodeIds.filter((n) => chosen.has(n)) : []
    for (const nodeId of onChosen.length ? onChosen : card.nodeIds) {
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

  // Review always plays whole lines; the setting is for Drill.
  if (ctx.order === 'mixed' || session.mode === 'review') {
    // Finish the path on the board, then start another one.
    return (afterNodeId !== undefined ? chooseOnRandomPath(session, ctx, rng, afterNodeId) : null) ?? chooseOnRandomPath(session, ctx, rng)
  }

  if (ctx.order === 'follow' && afterNodeId !== undefined) {
    // Queued cards at a node: its questions first, then its move card.
    const idsAt = (n: MoveNode | undefined): string[] => {
      if (!n || n.explored || (scope && !scope.has(n.id))) return []
      return [...(n.questions ?? []).map((q) => questionCardId(session.fileId, q.id)), `${session.fileId}|${positionKey(n.fen)}`].filter((id) =>
        queued.has(id),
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
  // queued card.
  const cardId = ctx.order === 'follow' ? session.queue[0] : pick(session.queue, rng)
  const card = ctx.cards.get(cardId)
  if (!card) return null
  const nodeChoices = card.nodeIds.filter((id) => !scope || scope.has(id))
  const nodeId = nodeChoices.length ? pick(nodeChoices, rng) : card.nodeIds[0]
  return { cardId, nodeId, followed: false }
}

/** Mark a card as being asked now. */
export function startCard(session: TrainingSession, next: NextCard): TrainingSession {
  return { ...session, previous: lastAnswered(session), current: { cardId: next.cardId, nodeId: next.nodeId } }
}

/** The last position that got an answer (it may be the current one). */
export function lastAnswered(session: TrainingSession): { cardId: string; nodeId: string } | undefined {
  const { current, previous } = session
  return current?.answered ? { cardId: current.cardId, nodeId: current.nodeId } : previous
}

/**
 * Record the first answer to the current card (retries after a wrong answer
 * are not recorded). Right or wrong, the card is done for this round: mistakes
 * are listed at the end and can be asked again in a round of their own.
 */
export function recordAnswer(session: TrainingSession, cardId: string, correct: boolean): TrainingSession {
  const { asked, firstTryCorrect, failed } = session.stats
  return {
    ...session,
    stats: {
      asked: asked + 1,
      firstTryCorrect: firstTryCorrect + (correct ? 1 : 0),
      failed: correct || failed.includes(cardId) ? failed : [...failed, cardId],
    },
    queue: session.queue.filter((id) => id !== cardId),
    current: session.current && { ...session.current, answered: correct ? 'right' : 'wrong' },
  }
}

/** Mark a position for review, or change the note of one already marked. */
export function setMark(session: TrainingSession, mark: Mark): TrainingSession {
  const marks = session.marks ?? []
  const known = marks.some((m) => m.cardId === mark.cardId)
  return { ...session, marks: known ? marks.map((m) => (m.cardId === mark.cardId ? mark : m)) : [...marks, mark] }
}

export function removeMark(session: TrainingSession, cardId: string): TrainingSession {
  return { ...session, marks: (session.marks ?? []).filter((m) => m.cardId !== cardId) }
}

/** Tick or untick an item of the results list as looked at. */
export function setLookedAt(session: TrainingSession, cardId: string, looked: boolean): TrainingSession {
  const others = (session.lookedAt ?? []).filter((id) => id !== cardId)
  return { ...session, lookedAt: looked ? [...others, cardId] : others }
}

/** The marks that count: this round's, and earlier ones on positions it did not get to. */
function currentMarks(session: TrainingSession): Mark[] {
  const marks = session.marks ?? []
  const open = (session.earlierMarks ?? []).filter((e) => session.queue.includes(e.cardId) && !marks.some((m) => m.cardId === e.cardId))
  return [...marks, ...open]
}

/**
 * Take the marks of a finished round into a new one. Positions asked again
 * start unmarked, so the new results show only what was marked again; marks on
 * positions that are not asked stay.
 */
export function carryMarks(finished: TrainingSession, next: TrainingSession): TrainingSession {
  const marks = currentMarks(finished)
  const asked = new Set(next.queue)
  return { ...next, marks: marks.filter((m) => !asked.has(m.cardId)), earlierMarks: marks.filter((m) => asked.has(m.cardId)) }
}

/** What the mark dialog starts from: the mark, or the note of the round before. */
export function markFor(session: TrainingSession, at: { cardId: string; nodeId: string }): Mark {
  const same = (m: Mark) => m.cardId === at.cardId
  const note = session.earlierMarks?.find(same)?.note ?? ''
  return session.marks?.find(same) ?? { cardId: at.cardId, nodeId: at.nodeId, note }
}

export interface RevisitItem {
  cardId: string
  mistake: boolean
  mark?: Mark
}

/** What to look at after a round: the mistakes, then what was only marked. */
export function toRevisit(session: TrainingSession): RevisitItem[] {
  const marks = currentMarks(session)
  const { failed } = session.stats
  return [
    ...failed.map((cardId) => ({ cardId, mistake: true, mark: marks.find((m) => m.cardId === cardId) })),
    ...marks.filter((m) => !failed.includes(m.cardId)).map((mark) => ({ cardId: mark.cardId, mistake: false, mark })),
  ]
}

/** What is lost when a session is deleted. */
export interface SessionLoss {
  unfinished: boolean
  /** Positions not answered yet. */
  left: number
  mistakes: number
  /** All marked positions, also those that are a mistake too. */
  marked: number
  notes: boolean
}

/**
 * What deleting this session would lose, or null when there is nothing worth a
 * warning: results without mistakes or marks, or a session only just started.
 * `items`: the results list as shown, if some positions are no longer in it.
 */
export function sessionLoss(session: TrainingSession, items = toRevisit(session)): SessionLoss | null {
  const unfinished = !session.finished
  // The queue of a redo is itself the list of mistakes to go through.
  if (!items.length && !(unfinished && (session.stats.asked > 0 || session.redo))) return null
  return {
    unfinished,
    left: session.queue.length,
    mistakes: items.filter((i) => i.mistake).length,
    marked: items.filter((i) => i.mark).length,
    notes: items.some((i) => !!i.mark?.note),
  }
}

/** A round ends when every card has been answered once. */
export function isFinished(session: TrainingSession): boolean {
  return session.queue.length === 0
}
