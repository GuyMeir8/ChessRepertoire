// Backup files (.chessrep.json, SPEC §7.1): full copies of repertoires for
// moving between the user's own devices or for safekeeping. Optionally
// includes training progress.

import { db, getDeviceName, type CardRecord, type RepertoireFile, type ReviewRecord } from './db'
import { newId } from './id'
import { mergeTrees, type MergeResult } from './merge'

export const BACKUP_EXTENSION = '.chessrep.json'

export interface BackupEntry {
  file: RepertoireFile
  /** Training progress on the exporting device (when included). */
  cards?: CardRecord[]
  reviews?: Omit<ReviewRecord, 'id'>[]
}

export interface Backup {
  app: 'chess-repertoire'
  kind: 'backup'
  version: 1
  exportedAt: number
  device: string
  entries: BackupEntry[]
}

// ---------------------------------------------------------------- export

export async function createBackup(fileIds: string[], includeTraining: boolean, now = Date.now()): Promise<Backup> {
  const entries: BackupEntry[] = []
  for (const fileId of fileIds) {
    const file = await db.repertoires.get(fileId)
    if (!file) continue
    const entry: BackupEntry = { file }
    if (includeTraining) {
      entry.cards = await db.cards.where('fileId').equals(fileId).toArray()
      entry.reviews = (await db.reviews.where('fileId').equals(fileId).toArray()).map(({ id: _, ...r }) => r)
    }
    entries.push(entry)
  }
  return { app: 'chess-repertoire', kind: 'backup', version: 1, exportedAt: now, device: await getDeviceName(), entries }
}

export function serializeBackup(backup: Backup): string {
  return JSON.stringify(backup)
}

/** A file name without characters that phones or Windows reject. */
export function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'repertoire'
}

export function backupFileName(backup: Backup): string {
  if (backup.entries.length === 1) return safeFileName(backup.entries[0].file.name) + BACKUP_EXTENSION
  const d = new Date(backup.exportedAt)
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return `Chess Repertoire backup ${day}${BACKUP_EXTENSION}`
}

// ---------------------------------------------------------------- import

const ISO_DATE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/

/** JSON turns Dates into text; the scheduler needs them back as Dates. */
function reviveDates<T>(value: T): T {
  if (typeof value === 'string' && ISO_DATE.test(value)) return new Date(value) as unknown as T
  if (Array.isArray(value)) return value.map(reviveDates) as unknown as T
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, reviveDates(v)])) as T
  }
  return value
}

/** Does this text look like one of our backup files (rather than a PGN)? */
export function looksLikeBackup(text: string): boolean {
  return text.trimStart().startsWith('{')
}

/** Read a backup file. Throws an Error with a plain-language message if it is not one. */
export function parseBackup(text: string): Backup {
  let data: Partial<Backup>
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('This file is damaged or is not a Chess Repertoire backup.')
  }
  if (data?.app !== 'chess-repertoire' || data.kind !== 'backup' || !Array.isArray(data.entries)) {
    throw new Error('This file is not a Chess Repertoire backup.')
  }
  if (typeof data.version !== 'number' || data.version > 1) {
    throw new Error('This backup was made by a newer version of the app. Update the app first.')
  }
  for (const e of data.entries) {
    const f = e?.file
    if (!f?.fileId || !f.tree?.rootId || !f.tree.nodes?.[f.tree.rootId]) {
      throw new Error('This backup is damaged (a repertoire in it is incomplete).')
    }
    f.tombstones ??= []
  }
  return {
    ...(data as Backup),
    entries: data.entries.map((e) => ({ ...e, cards: e.cards?.map(reviveDates), reviews: e.reviews })),
  }
}

export interface ImportPlan {
  entry: BackupEntry
  /** This device's copy of the same repertoire, if there is one. */
  existing?: RepertoireFile
  /** What merging would do (only when `existing`). */
  merge?: MergeResult
}

export async function planImport(entry: BackupEntry): Promise<ImportPlan> {
  const existing = await db.repertoires.get(entry.file.fileId)
  if (!existing) return { entry }
  return {
    entry,
    existing,
    merge: mergeTrees(
      { tree: existing.tree, tombstones: existing.tombstones },
      { tree: entry.file.tree, tombstones: entry.file.tombstones },
    ),
  }
}

/** Merge into this device's copy / replace it / keep both. Ignored for a new repertoire. */
export type ImportMode = 'merge' | 'replace' | 'copy'

/** Carry out an import. Returns the fileId the repertoire now has on this device. */
export async function applyImport(plan: ImportPlan, mode: ImportMode, now = Date.now()): Promise<string> {
  const incoming = plan.entry.file
  const device = await getDeviceName()
  let file: RepertoireFile
  let rekey = false

  if (!plan.existing) {
    file = incoming
  } else if (mode === 'replace') {
    file = { ...incoming, modifiedAt: now, lastEditedOn: device }
  } else if (mode === 'copy') {
    file = { ...incoming, fileId: newId(), name: `${incoming.name} (imported)`, createdAt: now, modifiedAt: now, lastEditedOn: device }
    rekey = true
  } else {
    const local = plan.existing
    const merged = plan.merge ?? mergeTrees(local, incoming)
    // Name, color and description from whichever version was edited last.
    const meta = incoming.modifiedAt > local.modifiedAt ? incoming : local
    file = {
      ...local,
      name: meta.name,
      color: meta.color,
      description: meta.description,
      tree: merged.tree,
      tombstones: merged.tombstones,
      modifiedAt: now,
      lastEditedOn: device,
    }
  }

  await db.transaction('rw', db.repertoires, db.cards, db.reviews, async () => {
    await db.repertoires.put(file)
    await importTraining(file.fileId, plan.entry, rekey)
  })
  return file.fileId
}

/**
 * Combine imported training progress with this device's. For each position
 * the more recently reviewed record wins; review history is combined.
 */
async function importTraining(fileId: string, entry: BackupEntry, rekey: boolean): Promise<void> {
  if (!entry.cards?.length && !entry.reviews?.length) return
  const key = (cardId: string) => (rekey ? `${fileId}|${cardId.slice(cardId.indexOf('|') + 1)}` : cardId)

  const localReviews = await db.reviews.where('fileId').equals(fileId).toArray()
  const lastLocal = new Map<string, number>()
  const seen = new Set<string>()
  for (const r of localReviews) {
    lastLocal.set(r.cardId, Math.max(lastLocal.get(r.cardId) ?? 0, r.at))
    seen.add(`${r.cardId}@${r.at}`)
  }
  const lastIncoming = new Map<string, number>()
  for (const r of entry.reviews ?? []) {
    const id = key(r.cardId)
    lastIncoming.set(id, Math.max(lastIncoming.get(id) ?? 0, r.at))
  }

  for (const card of entry.cards ?? []) {
    const id = key(card.cardId)
    const local = await db.cards.get(id)
    if (!local || (lastIncoming.get(id) ?? 0) > (lastLocal.get(id) ?? 0)) {
      await db.cards.put({ ...card, cardId: id, fileId })
    }
  }
  const newReviews = (entry.reviews ?? [])
    .map((r) => ({ ...r, cardId: key(r.cardId), fileId }))
    .filter((r) => !seen.has(`${r.cardId}@${r.at}`))
  if (newReviews.length) await db.reviews.bulkAdd(newReviews)
}

/** Create a new repertoire from an imported tree (e.g. a PGN). */
export async function createFromTree(
  name: string,
  color: RepertoireFile['color'],
  tree: RepertoireFile['tree'],
  now = Date.now(),
): Promise<string> {
  const file: RepertoireFile = {
    fileId: newId(),
    name,
    color,
    description: '',
    createdAt: now,
    modifiedAt: now,
    lastEditedOn: await getDeviceName(),
    tree,
    tombstones: [],
  }
  await db.repertoires.add(file)
  return file.fileId
}

/** What adding a tree (e.g. a PGN) to an existing repertoire would do. */
export async function planAddTree(fileId: string, tree: RepertoireFile['tree']): Promise<ImportPlan | null> {
  const existing = await db.repertoires.get(fileId)
  if (!existing) return null
  // Mark the added moves as old, so that where both have the same move the
  // repertoire's own comments and main line are kept.
  const aged = { ...tree, nodes: Object.fromEntries(Object.entries(tree.nodes).map(([id, n]) => [id, { ...n, modifiedAt: 0 }])) }
  const merge = mergeTrees({ tree: existing.tree, tombstones: existing.tombstones }, { tree: aged, tombstones: [] })
  const now = Date.now()
  for (const n of Object.values(merge.tree.nodes)) if (n.modifiedAt === 0) n.modifiedAt = now
  const file: RepertoireFile = { ...existing, tree: aged, tombstones: [], modifiedAt: 0 }
  return { entry: { file }, existing, merge }
}
