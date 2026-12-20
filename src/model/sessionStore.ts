// The active training session, saved after every step so it can be resumed
// after the app is closed (SPEC §5.3 "session persistence").

import { deleteSetting, getFile, getSetting, putSetting } from './db'
import { deriveCards } from './cards'
import { reviewQueue } from './srs'
import { createSession, type TrainingMode, type TrainingSession } from './training'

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
 * Replaces any unfinished session.
 */
export async function startTraining(
  fileId: string,
  mode: TrainingMode,
  scopeNodeId: string | null,
  newPerDay: number,
  nextFiles: string[] = [],
): Promise<StartResult> {
  const file = await getFile(fileId)
  if (!file) return { ok: false, reason: 'This repertoire no longer exists.' }
  const cards = deriveCards(fileId, file.tree, file.color, scopeNodeId)
  if (cards.length === 0) {
    return { ok: false, reason: 'There are no positions to train here yet. Add some moves for your side first.' }
  }
  let queue: string[]
  if (mode === 'review') {
    queue = (await reviewQueue(fileId, cards, newPerDay)).queue
    if (queue.length === 0) return { ok: false, reason: 'Nothing is due for review right now. Try Drill instead.' }
  } else {
    queue = cards.map((c) => c.cardId)
  }
  const session = createSession(fileId, mode, scopeNodeId, queue)
  if (nextFiles.length) session.nextFiles = nextFiles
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

/** How many positions Review would ask now in a file (due + new within today's limit). */
export async function reviewCount(fileId: string, newPerDay: number): Promise<number> {
  const file = await getFile(fileId)
  if (!file) return 0
  return (await reviewQueue(fileId, deriveCards(fileId, file.tree, file.color), newPerDay)).queue.length
}
