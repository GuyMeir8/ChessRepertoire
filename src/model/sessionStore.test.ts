import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { createFile, db, getFile, saveTree } from './db'
import { loadActiveSession, startRedo, startTraining } from './sessionStore'
import { markFor, recordAnswer, setMark, toRevisit, type TrainingSession } from './training'
import { deriveCards } from './cards'
import { nodeAt, treeFrom } from '../test/treeHelpers'
import { deleteSubtree } from './tree'

// White repertoire with 3 cards: start, after 1...e5, after 2...Nc6.
const tree = treeFrom(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'])
let fileId = ''
let ids: string[] = []

beforeEach(async () => {
  await db.repertoires.clear()
  await db.settings.clear()
  fileId = await createFile('Test', 'white')
  await saveTree(fileId, tree, [])
  ids = deriveCards(fileId, tree, 'white').map((c) => c.cardId)
})

/** A finished round in which the cards at `missed` (places in the queue) were answered wrong. */
async function round(mode: 'review' | 'drill', missed: number[]): Promise<TrainingSession> {
  const result = await startTraining(fileId, mode, null, 20, ['other'])
  if (!result.ok) throw new Error(result.reason)
  let s = result.session
  result.session.queue.forEach((id, i) => (s = recordAnswer(s, id, !missed.includes(i))))
  return { ...s, finished: true }
}

/** The missed card of a round, and another one. */
function missedAndOther(s: TrainingSession): [string, string] {
  const other = ids.find((id) => !s.stats.failed.includes(id))!
  return [s.stats.failed[0], other]
}

describe('startRedo', () => {
  it('starts a round with only the mistakes, and goes on with "Review all" after it', async () => {
    const done = await round('review', [0, 2])
    const result = await startRedo(done)
    expect(result.ok).toBe(true)
    const saved = (await loadActiveSession())!
    expect(saved.queue).toEqual(done.stats.failed)
    expect(saved).toMatchObject({ mode: 'review', redo: true, nextFiles: ['other'], stats: { asked: 0, failed: [] } })
    expect(saved.finished).toBeUndefined()
  })

  it('asks marked positions too when asked to, without grading those that were right', async () => {
    let done = await round('review', [0])
    const [missed, marked] = missedAndOther(done)
    done = setMark(done, { cardId: marked, nodeId: 'n', note: 'unsure' })
    const mistakes = await startRedo(done)
    expect(mistakes.ok && mistakes.session).toMatchObject({ queue: [missed], marks: done.marks })
    const all = await startRedo(done, 'all')
    if (!all.ok) throw new Error(all.reason)
    expect(all.session).toMatchObject({ queue: [missed, marked], marks: [], earlierMarks: done.marks, ungraded: [marked] })
    // Missed in the redo: still not graded in the redo after that.
    const again = await startRedo(recordAnswer(all.session, marked, false))
    expect(again.ok && again.session).toMatchObject({ queue: [marked], ungraded: [marked] })
  })

  it('shows only what was marked again after redoing marked positions', async () => {
    let done = await round('drill', [])
    done = setMark(done, { cardId: ids[0], nodeId: 'a', note: 'why?' })
    done = setMark(done, { cardId: ids[1], nodeId: 'b', note: '' })
    done = setMark(done, { cardId: ids[2], nodeId: 'c', note: '' })
    const redo = await startRedo(done, 'all')
    if (!redo.ok) throw new Error(redo.reason)
    // The old note is offered when marking again.
    const again = markFor(redo.session, { cardId: ids[0], nodeId: 'a' })
    expect(again.note).toBe('why?')
    let s = setMark(recordAnswer(redo.session, ids[0], true), again)
    s = recordAnswer(s, ids[1], true)
    // Ended before the third was asked: it is still to be looked at.
    expect(toRevisit(s).map((r) => r.cardId)).toEqual([ids[0], ids[2]])
    expect(toRevisit(recordAnswer(s, ids[2], true)).map((r) => r.cardId)).toEqual([ids[0]])
  })

  it('starts Drill again unmarked too', async () => {
    const done = setMark(await round('drill', []), { cardId: ids[0], nodeId: 'a', note: '' })
    const next = await startTraining(fileId, 'drill', null, 20, [], done)
    if (!next.ok) throw new Error(next.reason)
    expect(next.session.marks).toEqual([])
    expect(toRevisit(ids.reduce((s, id) => recordAnswer(s, id, true), next.session))).toEqual([])
  })

  it('leaves out positions deleted since', async () => {
    const done = await round('drill', [0, 1, 2])
    const file = (await getFile(fileId))!
    const cut = deleteSubtree(file.tree, nodeAt(file.tree, ['e4', 'e5', 'Nf3', 'Nc6']))
    await saveTree(fileId, cut.tree, cut.tombstones)
    const result = await startRedo(done)
    expect(result.ok && result.session.queue.length).toBe(2)
  })

  it('says so when there is nothing to redo', async () => {
    expect((await startRedo(await round('drill', []))).ok).toBe(false)
  })
})
