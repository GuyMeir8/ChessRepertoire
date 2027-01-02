// The active training session, saved after every step so it can be resumed
// after the app is closed (SPEC §5.3 "session persistence").

import { deleteSetting, getFile, getSetting, putSetting } from './db'
import { deriveCards } from './cards'
import { reviewQueue } from './srs'
import { carryMarks, createSession, toRevisit, type TrainingMode, type TrainingSession } from './training'

const KEY = 'activeSession'

export function loadActiveSession(): Promise<TrainingSession | null> {
  return getSetting<TrainingSession | null>(KEY, null)
}

export function saveActiveSession(session: TrainingSession): Promise<void> {
  return putSetting(KEY, session)
}

export function clearActiveSession(): Promise<void> {
  return deleteSetting(KEY)
}

export type StartResult = { ok: true; session: TrainingSession } | { ok: false; reason: string }

/**
 * Start Review or Drill on a file (optionally only below `scopeNodeId`).
 * Replaces any unfinished session. `finished`: the round this one repeats
 * ("Drill again"), whose marks it takes over (carryMarks).
 */
export async function startTraining(
  fileId: string,
  mode: TrainingMode,
  scopeNodeId: string | null,
  newPerDay: number,
  nextFiles: string[] = [],
  finished?: TrainingSession,
): Promise<StartResult> {
  const file = await getFile(fileId)
  if (!file) return { ok: false, reason: 'This repertoire no longer exists.' }
  const cards = deriveCards(fileId, file.tree, file.color, scopeNodeId)
  if (cards.length === 0) {
    return { ok: false, reason: 'There are no positions to train here yet. Add some moves for your side first.' }
  }
  let queue: string[]
  let pathNodes: string[] | undefined
  if (mode === 'review') {
    ;({ queue, pathNodes } = await reviewQueue(fileId, file.tree, cards, newPerDay))
    if (queue.length === 0) return { ok: false, reason: 'Nothing is due for review right now. Try Drill instead.' }
  } else {
    queue = cards.map((c) => c.cardId)
  }
  let session = createSession(fileId, mode, scopeNodeId, queue)
  if (pathNodes) session.pathNodes = pathNodes
  if (nextFiles.length) session.nextFiles = nextFiles
  if (finished) session = carryMarks(finished, session)
  await saveActiveSession(session)
  return { ok: true, session }
}

/**
 * "Review all": Review the first of these repertoires that has something due;
 * the rest follow one after another (TrainingSession.nextFiles).
 */
export async function startReviewChain(fileIds: string[], newPerDay: number): Promise<StartResult> {
  for (let i = 0; i < fileIds.length; i++) {
    const result = await startTraining(fileIds[i], 'review', null, newPerDay, fileIds.slice(i + 1))
    if (result.ok) return result
  }
  return { ok: false, reason: 'Nothing is due for review right now.' }
}

/**
 * A new round with only the cards answered wrong in the finished one
 * ('mistakes'), or those and the marked ones ('all'). After a Review the
 * mistakes are graded again, so a position now answered right is not due again
 * straight away. Positions asked again start unmarked (carryMarks).
 */
export async function startRedo(finished: TrainingSession, what: 'mistakes' | 'all' = 'mistakes'): Promise<StartResult> {
  const file = await getFile(finished.fileId)
  if (!file) return { ok: false, reason: 'This repertoire no longer exists.' }
  const scope = finished.scopeNodeId && file.tree.nodes[finished.scopeNodeId] ? finished.scopeNodeId : null
  const known = new Set(deriveCards(file.fileId, file.tree, file.color, scope).map((c) => c.cardId))
  // Positions may have been removed from the repertoire since.
  const items = toRevisit(finished).filter((i) => known.has(i.cardId) && (what === 'all' || i.mistake))
  const queue = items.map((i) => i.cardId)
  if (queue.length === 0) return { ok: false, reason: 'These positions are no longer in the repertoire.' }
  const session: TrainingSession = { ...carryMarks(finished, createSession(file.fileId, finished.mode, scope, queue)), redo: true }
  if (finished.nextFiles?.length) session.nextFiles = finished.nextFiles
  const ungraded = items.filter((i) => !i.mistake || finished.ungraded?.includes(i.cardId)).map((i) => i.cardId)
  if (ungraded.length) session.ungraded = ungraded
  await saveActiveSession(session)
  return { ok: true, session }
}

/** How many positions Review would ask now in a file (the lines due, and new ones within today's limit). */
export async function reviewCount(fileId: string, newPerDay: number): Promise<number> {
  const file = await getFile(fileId)
  if (!file) return 0
  return (await reviewQueue(fileId, file.tree, deriveCards(fileId, file.tree, file.color), newPerDay)).queue.length
}
