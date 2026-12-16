// Folders in the repertoire list (SPEC §3). Folders can hold repertoire files
// and other folders. They only organise the list: training, sharing and
// merging still work per file.

import { db, deleteFile, type Folder } from './db'
import { newId } from './id'

// ---------------------------------------------------------------- pure helpers

/** The folder and all folders inside it, at any depth. */
export function folderAndDescendants(folders: Folder[], folderId: string): string[] {
  const out = [folderId]
  const seen = new Set(out)
  for (let i = 0; i < out.length; i++) {
    for (const f of folders) {
      if (f.parentId === out[i] && !seen.has(f.folderId)) {
        seen.add(f.folderId)
        out.push(f.folderId)
      }
    }
  }
  return out
}

/** Folders from the top level down to this one (inclusive). Empty for the top level. */
export function folderPath(folders: Folder[], folderId: string | null): Folder[] {
  const byId = new Map(folders.map((f) => [f.folderId, f]))
  const path: Folder[] = []
  const seen = new Set<string>()
  let id = folderId
  while (id && byId.has(id) && !seen.has(id)) {
    seen.add(id)
    const f = byId.get(id)!
    path.unshift(f)
    id = f.parentId
  }
  return path
}

/** Can `folderId` be moved into `targetId` (not into itself or a folder inside it)? */
export function canMoveFolder(folders: Folder[], folderId: string, targetId: string | null): boolean {
  return targetId === null || !folderAndDescendants(folders, folderId).includes(targetId)
}

/**
 * The folder a folder is shown in: its parent, or the top level when the
 * parent is missing or the folders loop (possible after importing a backup
 * where the folders were nested differently).
 */
export function shownParent(folders: Folder[], folder: Folder): string | null {
  const p = folder.parentId
  if (!p || !folders.some((x) => x.folderId === p)) return null
  return folderAndDescendants(folders, folder.folderId).includes(p) ? null : p
}

/** Every folder in display order (by name, each followed by its subfolders), with its depth. */
export function folderTree(folders: Folder[]): { folder: Folder; depth: number }[] {
  const out: { folder: Folder; depth: number }[] = []
  const walk = (parentId: string | null, depth: number) => {
    for (const f of sortByName(folders.filter((x) => shownParent(folders, x) === parentId))) {
      out.push({ folder: f, depth })
      walk(f.folderId, depth + 1)
    }
  }
  walk(null, 0)
  return out
}

export function sortByName<T extends { name: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
}

// ---------------------------------------------------------------- storage

export function listFolders(): Promise<Folder[]> {
  return db.folders.toArray()
}

export async function createFolder(name: string, parentId: string | null, now = Date.now()): Promise<string> {
  const folder: Folder = { folderId: newId(), name, parentId, createdAt: now, modifiedAt: now }
  await db.folders.add(folder)
  return folder.folderId
}

export async function renameFolder(folderId: string, name: string): Promise<void> {
  await db.folders.update(folderId, { name, modifiedAt: Date.now() })
}

export async function moveFolder(folderId: string, parentId: string | null): Promise<void> {
  if (!canMoveFolder(await listFolders(), folderId, parentId)) throw new Error('A folder cannot go inside itself.')
  await db.folders.update(folderId, { parentId, modifiedAt: Date.now() })
}

/** Move a file into a folder (null = top level). Not an edit of the file itself. */
export async function moveFile(fileId: string, folderId: string | null): Promise<void> {
  await db.repertoires.update(fileId, { folderId, placedAt: Date.now() })
}

/** Files directly in a folder, or (deep) in it or any folder inside it. */
export async function filesInFolder(folderId: string, deep: boolean): Promise<string[]> {
  const ids = deep ? new Set(folderAndDescendants(await listFolders(), folderId)) : new Set([folderId])
  return (await db.repertoires.toArray()).filter((f) => f.folderId && ids.has(f.folderId)).map((f) => f.fileId)
}

/**
 * Delete a folder. `keepContents`: its files and folders move up to where the
 * folder was. Otherwise everything inside is deleted too (with training history).
 */
export async function deleteFolder(folderId: string, keepContents: boolean): Promise<void> {
  const folders = await listFolders()
  const folder = folders.find((f) => f.folderId === folderId)
  if (!folder) return
  const now = Date.now()
  if (keepContents) {
    await db.transaction('rw', db.folders, db.repertoires, async () => {
      for (const f of folders) if (f.parentId === folderId) await db.folders.update(f.folderId, { parentId: folder.parentId, modifiedAt: now })
      await db.repertoires.where('fileId').anyOf(await filesInFolder(folderId, false)).modify({ folderId: folder.parentId, placedAt: now })
      await db.folders.delete(folderId)
    })
    return
  }
  for (const fileId of await filesInFolder(folderId, true)) await deleteFile(fileId)
  await db.folders.bulkDelete(folderAndDescendants(folders, folderId))
}
