import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, deleteFile, listFiles, type Folder } from './db'
import { applyImport, createBackup, createFromTree, parseBackup, planImport, serializeBackup } from './backup'
import {
  canMoveFolder,
  createFolder,
  deleteFolder,
  filesInFolder,
  folderAndDescendants,
  folderPath,
  folderTree,
  listFolders,
  moveFile,
  renameFolder,
} from './folders'
import { treeFrom } from '../test/treeHelpers'

const f = (folderId: string, name: string, parentId: string | null): Folder => ({ folderId, name, parentId, createdAt: 0, modifiedAt: 0 })
// Caro-Kann > (Advance, Exchange > Panov), Sicilian
const sample = [f('ck', 'Caro-Kann', null), f('adv', 'Advance', 'ck'), f('exc', 'Exchange', 'ck'), f('pan', 'Panov', 'exc'), f('sic', 'Sicilian', null)]

describe('folder helpers', () => {
  it('finds folders inside folders, and the path down to one', () => {
    expect(folderAndDescendants(sample, 'ck').sort()).toEqual(['adv', 'ck', 'exc', 'pan'])
    expect(folderPath(sample, 'pan').map((x) => x.name)).toEqual(['Caro-Kann', 'Exchange', 'Panov'])
    expect(folderPath(sample, null)).toEqual([])
  })

  it('does not let a folder go inside itself', () => {
    expect(canMoveFolder(sample, 'ck', 'pan')).toBe(false)
    expect(canMoveFolder(sample, 'ck', 'ck')).toBe(false)
    expect(canMoveFolder(sample, 'exc', 'sic')).toBe(true)
    expect(canMoveFolder(sample, 'exc', null)).toBe(true)
  })

  it('shows looping folders at the top level instead of losing them', () => {
    const loop = [f('a', 'A', 'b'), f('b', 'B', 'a')]
    expect(folderTree(loop).map((x) => x.folder.name)).toEqual(['A', 'B'])
  })

  it('lists folders as an indented tree, by name', () => {
    expect(folderTree(sample).map((x) => `${x.depth}${x.folder.name}`)).toEqual(['0Caro-Kann', '1Advance', '1Exchange', '2Panov', '0Sicilian'])
  })
})

beforeEach(async () => {
  await Promise.all([db.repertoires.clear(), db.cards.clear(), db.reviews.clear(), db.folders.clear()])
})

async function file(name: string, folderId: string | null) {
  return createFromTree(name, 'black', treeFrom(['e4', 'c6', 'd4', 'd5']), Date.now(), folderId)
}

describe('folders in storage', () => {
  it('deletes a folder keeping its contents (moved up), or with everything inside', async () => {
    const ck = await createFolder('Caro-Kann', null)
    const exc = await createFolder('Exchange', ck)
    const adv = await file('Advance', ck)
    const panov = await file('Panov', exc)

    await deleteFolder(ck, true)
    expect((await listFolders()).map((x) => [x.name, x.parentId])).toEqual([['Exchange', null]])
    expect((await listFiles()).find((x) => x.fileId === adv)!.folderId).toBeNull()

    await deleteFolder(exc, false)
    expect(await listFolders()).toEqual([])
    expect((await listFiles()).map((x) => x.fileId)).toEqual([adv])
    expect(panov).toBeTruthy()
  })

  it('a backup brings its folders along, and the newer placement wins', async () => {
    const ck = await createFolder('Caro-Kann', null)
    const adv = await createFolder('Advance', ck)
    const id = await file('Advance main line', adv)
    expect(await filesInFolder(ck, true)).toEqual([id])

    // Share just this file with a device that has nothing.
    const backup = parseBackup(serializeBackup(await createBackup([id], false)))
    expect(backup.folders!.map((x) => x.name).sort()).toEqual(['Advance', 'Caro-Kann'])
    await deleteFile(id)
    await db.folders.clear()
    await applyImport(await planImport(backup.entries[0], backup.folders), 'merge')
    expect(folderPath(await listFolders(), (await listFiles())[0].folderId).map((x) => x.name)).toEqual(['Caro-Kann', 'Advance'])

    // Moved here after the backup was made: stays where it is now.
    await moveFile(id, null)
    await applyImport(await planImport(backup.entries[0], backup.folders), 'merge')
    expect((await listFiles())[0].folderId).toBeNull()
  })

  it('a backup of a folder includes its empty subfolders; renames follow the newer version', async () => {
    const ck = await createFolder('Caro-Kann', null, 1000)
    await createFolder('Empty for now', ck, 1000)
    const backup = parseBackup(serializeBackup(await createBackup([], false, Date.now(), [ck])))
    expect(backup.folders!.map((x) => x.name).sort()).toEqual(['Caro-Kann', 'Empty for now'])
    await renameFolder(ck, 'Caro-Kann (mine)')
    const id = await file('Two Knights', ck)
    const withFile = parseBackup(serializeBackup(await createBackup([id], false)))
    await db.folders.update(ck, { name: 'Old name', modifiedAt: 1 })
    await applyImport(await planImport(withFile.entries[0], withFile.folders), 'merge')
    expect((await db.folders.get(ck))!.name).toBe('Caro-Kann (mine)')
  })
})
