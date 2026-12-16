// Export actions used by several screens.

import { BACKUP_EXTENSION, backupFileName, createBackup, safeFileName, serializeBackup } from '../model/backup'
import { filesInFolder, listFolders } from '../model/folders'
import { getFile, listFiles } from '../model/db'
import { exportPgn } from '../model/pgn'
import { exportTextFile, type ExportOutcome } from './files'

/** Backup of the given repertoires (all, with every folder, when omitted), including training progress. */
export async function exportBackup(fileIds?: string[]): Promise<ExportOutcome> {
  const ids = fileIds ?? (await listFiles()).map((f) => f.fileId)
  const allFolders = fileIds ? [] : (await listFolders()).map((f) => f.folderId)
  const backup = await createBackup(ids, true, Date.now(), allFolders)
  return exportTextFile(backupFileName(backup), serializeBackup(backup), 'application/json')
}

/** Backup of a folder: everything in it, folders inside it included. */
export async function exportFolderBackup(folderId: string): Promise<ExportOutcome> {
  const folder = (await listFolders()).find((f) => f.folderId === folderId)
  if (!folder) throw new Error('Folder not found')
  const backup = await createBackup(await filesInFolder(folderId, true), true, Date.now(), [folderId])
  return exportTextFile(safeFileName(folder.name) + BACKUP_EXTENSION, serializeBackup(backup), 'application/json')
}

/** One PGN with every repertoire in a folder (one game per repertoire). */
export async function exportFolderPgn(folderId: string): Promise<ExportOutcome> {
  const folder = (await listFolders()).find((f) => f.folderId === folderId)
  if (!folder) throw new Error('Folder not found')
  const texts: string[] = []
  for (const id of await filesInFolder(folderId, true)) {
    const file = await getFile(id)
    if (file) texts.push(exportPgn(file).trim())
  }
  if (!texts.length) throw new Error('This folder has no repertoires in it.')
  return exportTextFile(`${safeFileName(folder.name)}.pgn`, texts.join('\n\n') + '\n', 'application/x-chess-pgn')
}

export async function exportPgnFile(fileId: string): Promise<ExportOutcome> {
  const file = await getFile(fileId)
  if (!file) throw new Error('Repertoire not found')
  return exportTextFile(`${safeFileName(file.name)}.pgn`, exportPgn(file), 'application/x-chess-pgn')
}
