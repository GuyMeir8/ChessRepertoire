// On-device storage (IndexedDB via Dexie). Nothing here leaves the device.

import Dexie, { type EntityTable } from 'dexie'
import { newId } from './id'
import { countPositions, createTree, savedPart, type MoveTree } from './tree'

export type RepColor = 'white' | 'black' | 'both'

/** Records that a node was deleted, so deletions survive merges (SPEC §2, §7.2). */
export interface Tombstone {
  nodeId: string
  deletedAt: number
}

export interface RepertoireFile {
  fileId: string
  name: string
  color: RepColor
  description: string
  createdAt: number
  modifiedAt: number
  /** Device name where this file was last changed. */
  lastEditedOn: string
  tree: MoveTree
  tombstones: Tombstone[]
}

interface Setting {
  key: string
  value: unknown
}

class RepertoireDB extends Dexie {
  repertoires!: EntityTable<RepertoireFile, 'fileId'>
  settings!: EntityTable<Setting, 'key'>

  constructor() {
    super('chess-repertoire')
    this.version(1).stores({
      repertoires: 'fileId, modifiedAt',
      settings: 'key',
    })
  }
}

export const db = new RepertoireDB()

/**
 * Ask the browser not to delete our data when the device is low on space.
 * Not available on plain-http dev addresses; harmless to skip there.
 */
export async function requestPersistentStorage(): Promise<void> {
  try {
    await navigator.storage?.persist?.()
  } catch {
    // Ignore: best effort only.
  }
}

// ---- Settings ----

async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await db.settings.get(key)
  return row ? (row.value as T) : fallback
}

/** Device name for "last edited on". Editable in Settings later (SPEC §8). */
export function getDeviceName(): Promise<string> {
  const guess = /Android/i.test(navigator.userAgent) ? 'Android' : 'Desktop'
  return getSetting('deviceName', guess)
}

// ---- Repertoire files ----

export interface FileSummary {
  fileId: string
  name: string
  color: RepColor
  modifiedAt: number
  lastEditedOn: string
  positions: number
}

export async function listFiles(): Promise<FileSummary[]> {
  const files = await db.repertoires.orderBy('modifiedAt').reverse().toArray()
  return files.map((f) => ({
    fileId: f.fileId,
    name: f.name,
    color: f.color,
    modifiedAt: f.modifiedAt,
    lastEditedOn: f.lastEditedOn,
    // The start position is not a repertoire position, so it is not counted.
    positions: countPositions(f.tree) - 1,
  }))
}

export function getFile(fileId: string): Promise<RepertoireFile | undefined> {
  return db.repertoires.get(fileId)
}

export async function createFile(name: string, color: RepColor): Promise<string> {
  const now = Date.now()
  const file: RepertoireFile = {
    fileId: newId(),
    name,
    color,
    description: '',
    createdAt: now,
    modifiedAt: now,
    lastEditedOn: await getDeviceName(),
    tree: createTree(),
    tombstones: [],
  }
  await db.repertoires.add(file)
  return file.fileId
}

async function touch(changes: Partial<RepertoireFile>): Promise<Partial<RepertoireFile>> {
  return { ...changes, modifiedAt: Date.now(), lastEditedOn: await getDeviceName() }
}

export async function renameFile(fileId: string, name: string): Promise<void> {
  await db.repertoires.update(fileId, await touch({ name }))
}

/** Copy of a file under a new fileId, so it is treated as a separate file. */
export async function duplicateFile(fileId: string): Promise<string> {
  const original = await db.repertoires.get(fileId)
  if (!original) throw new Error('File not found')
  const now = Date.now()
  const copy: RepertoireFile = {
    ...structuredClone(original),
    fileId: newId(),
    name: `${original.name} (copy)`,
    createdAt: now,
    modifiedAt: now,
    lastEditedOn: await getDeviceName(),
  }
  await db.repertoires.add(copy)
  return copy.fileId
}

export async function deleteFile(fileId: string): Promise<void> {
  await db.repertoires.delete(fileId)
}

/** Save the tree; explored (untracked) moves are dropped before saving. */
export async function saveTree(fileId: string, tree: MoveTree): Promise<void> {
  await db.repertoires.update(fileId, await touch({ tree: savedPart(tree) }))
}
