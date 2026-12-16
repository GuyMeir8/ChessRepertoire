// On-device storage (IndexedDB via Dexie). Nothing here leaves the device.

import Dexie, { type EntityTable } from 'dexie'
import { newId } from './id'
import { countPositions, createTree, savedPart, type MoveTree, type Tombstone } from './tree'
import type { FsrsCard } from './srs'

export type { Tombstone }

export type RepColor = 'white' | 'black' | 'both'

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
  /** The folder it is in; missing or null = top level. */
  folderId?: string | null
  /** When it was last moved to a folder (the newer placement wins when importing a backup). */
  placedAt?: number
}

/** A folder in the repertoire list. Folders can hold files and other folders. */
export interface Folder {
  folderId: string
  name: string
  /** null = top level. */
  parentId: string | null
  createdAt: number
  /** Last rename or move (the newer version wins when importing a backup). */
  modifiedAt: number
}

interface Setting {
  key: string
  value: unknown
}

/** Training state of one card on this device (SPEC §2). Kept apart from the tree. */
export interface CardRecord {
  cardId: string
  fileId: string
  /** ts-fsrs card: stability, difficulty, dueAt, reps, lapses, ... */
  fsrs: FsrsCard
}

/** One graded answer (Review mode only; Drill does not affect scheduling). */
export interface ReviewRecord {
  id?: number
  cardId: string
  fileId: string
  at: number
  /** 1 = Again (wrong), 3 = Good (right). */
  rating: number
  /** Card was new before this review (for the new-cards-per-day limit). */
  wasNew: boolean
  /** ts-fsrs review log entry. */
  log: unknown
}

class RepertoireDB extends Dexie {
  repertoires!: EntityTable<RepertoireFile, 'fileId'>
  settings!: EntityTable<Setting, 'key'>
  cards!: EntityTable<CardRecord, 'cardId'>
  reviews!: EntityTable<ReviewRecord, 'id'>
  folders!: EntityTable<Folder, 'folderId'>

  constructor() {
    super('chess-repertoire')
    this.version(1).stores({
      repertoires: 'fileId, modifiedAt',
      settings: 'key',
    })
    // Version 2: training state (Phase 2).
    this.version(2).stores({
      repertoires: 'fileId, modifiedAt',
      settings: 'key',
      cards: 'cardId, fileId',
      reviews: '++id, cardId, fileId, at',
    })
    // Version 3: folders.
    this.version(3).stores({
      repertoires: 'fileId, modifiedAt',
      settings: 'key',
      cards: 'cardId, fileId',
      reviews: '++id, cardId, fileId, at',
      folders: 'folderId, parentId',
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

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await db.settings.get(key)
  return row ? (row.value as T) : fallback
}

export async function putSetting(key: string, value: unknown): Promise<void> {
  await db.settings.put({ key, value })
}

export async function deleteSetting(key: string): Promise<void> {
  await db.settings.delete(key)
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
  folderId: string | null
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
    folderId: f.folderId ?? null,
  }))
}

export function getFile(fileId: string): Promise<RepertoireFile | undefined> {
  return db.repertoires.get(fileId)
}

export async function createFile(name: string, color: RepColor, folderId: string | null = null): Promise<string> {
  const now = Date.now()
  const file: RepertoireFile = {
    folderId,
    placedAt: now,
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

/** Deletes the file and its training history on this device. */
export async function deleteFile(fileId: string): Promise<void> {
  await db.transaction('rw', db.repertoires, db.cards, db.reviews, async () => {
    await db.repertoires.delete(fileId)
    await db.cards.where('fileId').equals(fileId).delete()
    await db.reviews.where('fileId').equals(fileId).delete()
  })
}

/**
 * Save the tree and deletion markers. Explored (untracked) moves are dropped
 * before saving.
 */
export async function saveTree(fileId: string, tree: MoveTree, tombstones: Tombstone[]): Promise<void> {
  await db.repertoires.update(fileId, await touch({ tree: savedPart(tree), tombstones }))
}
