import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, deleteFile, saveTree, type RepertoireFile } from './db'
import { applyImport, createBackup, createFromTree, parseBackup, planAddTree, planImport, serializeBackup } from './backup'
import { deriveCards } from './cards'
import { gradeCard } from './srs'
import { setComment } from './tree'
import { addLine, nodeAt, treeFrom } from '../test/treeHelpers'

async function makeFile(): Promise<RepertoireFile> {
  const fileId = await createFromTree('Ruy', 'white', treeFrom(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']))
  return (await db.repertoires.get(fileId))!
}

async function roundTrip(fileId: string, training = true) {
  return parseBackup(serializeBackup(await createBackup([fileId], training)))
}

beforeEach(async () => {
  await Promise.all([db.repertoires.clear(), db.cards.clear(), db.reviews.clear()])
})

describe('backup', () => {
  it('restores a deleted repertoire with its training progress', async () => {
    const file = await makeFile()
    const cards = deriveCards(file.fileId, file.tree, 'white')
    await gradeCard(file.fileId, cards[0].cardId, true)
    const backup = await roundTrip(file.fileId)
    await deleteFile(file.fileId)

    const plan = await planImport(backup.entries[0])
    expect(plan.existing).toBeUndefined()
    await applyImport(plan, 'merge')

    expect((await db.repertoires.get(file.fileId))?.tree).toEqual(file.tree)
    const card = await db.cards.get(cards[0].cardId)
    expect(card?.fsrs.dueAt).toBeInstanceOf(Date)
    expect(await db.reviews.count()).toBe(1)
  })

  it('merges into the existing copy', async () => {
    const file = await makeFile()
    const backup = await roundTrip(file.fileId)
    // Meanwhile this device adds a line.
    await saveTree(file.fileId, addLine(file.tree, ['d4', 'd5']).tree, [])
    // ...and the backup has a comment the device lacks.
    const entry = backup.entries[0]
    const e4 = nodeAt(entry.file.tree, ['e4'])
    entry.file.tree = setComment(entry.file.tree, e4, 'Best by test')

    const plan = await planImport(entry)
    expect(plan.merge?.preview).toMatchObject({ added: 0, removed: 0, changed: 1 })
    await applyImport(plan, 'merge')
    const merged = (await db.repertoires.get(file.fileId))!
    expect(merged.tree.nodes[e4].comment).toBe('Best by test')
    expect(nodeAt(merged.tree, ['d4', 'd5'])).toBeTruthy()
  })

  it('imports as a separate copy with its own training records', async () => {
    const file = await makeFile()
    const cards = deriveCards(file.fileId, file.tree, 'white')
    await gradeCard(file.fileId, cards[0].cardId, true)
    const backup = await roundTrip(file.fileId)
    const newId = await applyImport(await planImport(backup.entries[0]), 'copy')
    expect(newId).not.toBe(file.fileId)
    expect((await db.repertoires.get(newId))?.name).toBe('Ruy (imported)')
    expect(await db.cards.where('fileId').equals(newId).count()).toBe(1)
    expect(await db.cards.where('fileId').equals(file.fileId).count()).toBe(1)
  })

  it('keeps the newer training record for a position', async () => {
    const file = await makeFile()
    const cardId = deriveCards(file.fileId, file.tree, 'white')[0].cardId
    await gradeCard(file.fileId, cardId, true, 1_000_000)
    const backup = await roundTrip(file.fileId)
    // Reviewed again here afterwards (wrong this time).
    await gradeCard(file.fileId, cardId, false, 2_000_000)
    const before = (await db.cards.get(cardId))!.fsrs
    await applyImport(await planImport(backup.entries[0]), 'merge')
    expect((await db.cards.get(cardId))!.fsrs).toEqual(before)
    expect(await db.reviews.count()).toBe(2)
  })

  it('rejects files that are not backups', () => {
    expect(() => parseBackup('not json')).toThrow(/not a Chess Repertoire backup/)
    expect(() => parseBackup('{"a":1}')).toThrow(/not a Chess Repertoire backup/)
  })
})

describe('adding a PGN to a repertoire', () => {
  it('adds new moves but keeps the repertoire’s own comments', async () => {
    const file = await makeFile()
    const e4 = nodeAt(file.tree, ['e4'])
    await saveTree(file.fileId, setComment(file.tree, e4, 'mine'), [])
    let pgnTree = treeFrom(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'])
    pgnTree = setComment(pgnTree, nodeAt(pgnTree, ['e4']), 'theirs')
    const plan = (await planAddTree(file.fileId, pgnTree))!
    expect(plan.merge?.preview).toMatchObject({ added: 1, removed: 0, changed: 0 })
    await applyImport(plan, 'merge')
    const after = (await db.repertoires.get(file.fileId))!
    expect(after.tree.nodes[e4].comment).toBe('mine')
    expect(after.tree.nodes[nodeAt(after.tree, ['e4', 'e5', 'Nf3', 'Nc6'])].children).toHaveLength(2)
  })
})
