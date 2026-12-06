// Export actions used by several screens.

import { backupFileName, createBackup, safeFileName, serializeBackup } from '../model/backup'
import { getFile, listFiles } from '../model/db'
import { exportPgn } from '../model/pgn'
import { exportTextFile, type ExportOutcome } from './files'

/** Backup of the given repertoires (all when omitted), including training progress. */
export async function exportBackup(fileIds?: string[]): Promise<ExportOutcome> {
  const ids = fileIds ?? (await listFiles()).map((f) => f.fileId)
  const backup = await createBackup(ids, true)
  return exportTextFile(backupFileName(backup), serializeBackup(backup), 'application/json')
}

export async function exportPgnFile(fileId: string): Promise<ExportOutcome> {
  const file = await getFile(fileId)
  if (!file) throw new Error('Repertoire not found')
  return exportTextFile(`${safeFileName(file.name)}.pgn`, exportPgn(file), 'application/x-chess-pgn')
}
