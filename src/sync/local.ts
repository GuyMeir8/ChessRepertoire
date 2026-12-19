// The device side of sync (SPEC §7.4): turns this device's data into cloud
// records, merges records from the cloud into it, and decides what to upload.
// No Firebase here: the cloud is passed in (see `Cloud`), so this is tested
// with a pretend cloud.
//
// Cloud records (users/<uid>/items/<id>), each holding its data as JSON text:
//   file_<fileId>              one repertoire (tree, comments, questions, ...)
//   cards_<fileId>             its training state, one entry per position/question
//   rev_<fileId>_<yyyymm>      its review history, one record per month
//   folder_<folderId>          one folder
// A deleted item keeps its record, marked deleted with the time, so other
// devices delete it too.
//
// Merging, so nothing is lost when two devices change the same thing:
//   repertoires   move by move, as when importing a backup (merge.ts)
//   training      per position, the more recently reviewed one wins
//   history       combined
//   folders       the more recently renamed/moved one wins

import { db, type CardRecord, type Folder, type RepertoireFile, type ReviewRecord } from '../model/db'
import { mergeTrees } from '../model/merge'

export type ItemKind = 'file' | 'cards' | 'reviews' | 'folder'

/** A record as read from the cloud. */
export interface RemoteItem {
  id: string
  kind: ItemKind | 'deleted'
  /** JSON text (missing when deleted). */
  data?: string
  deletedAt?: number
  /** Cloud's time of the last write (ms). */
  updatedAt: number
}

/** A record to write to the cloud. */
export interface OutItem {
  id: string
  kind: ItemKind | 'deleted'
  data?: string
  deletedAt?: number
}

/** The cloud as sync needs it. */
export interface Cloud {
  /** Records written after `since` (ms, cloud time); everything when 0. */
  pull(since: number): Promise<RemoteItem[]>
  write(items: OutItem[]): Promise<void>
}

/** What this device remembers about the account it syncs with. */
export interface SyncState {
  uid: string
  /** Latest cloud write time seen. */
  lastPull: number
  /** For each record in step with the cloud: a fingerprint of its content. */
  synced: Record<string, string>
}

export const emptyState = (uid: string): SyncState => ({ uid, lastPull: 0, synced: {} })

/** Records written shortly before the last pull are read again, in case a slow write landed with an earlier time. */
const PULL_OVERLAP_MS = 2 * 60_000
/** Firestore's limit is 1 MiB per record; keep clear of it. */
export const MAX_ITEM_CHARS = 900_000

// ---------------------------------------------------------------- content

/** JSON with keys in a fixed order, so equal content gives equal text. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, (v as Record<string, unknown>)[k]]))
      : v,
  )
}

/** Short fingerprint of a text (cyrb53). */
export function fingerprint(text: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36) + ':' + text.length
}

const ISO_DATE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/

/** Read JSON text back, turning date texts into Dates (the scheduler needs them). */
function parse<T>(text: string): T {
  return JSON.parse(text, (_k, v) => (typeof v === 'string' && ISO_DATE.test(v) ? new Date(v) : v)) as T
}

const month = (at: number) => new Date(at).toISOString().slice(0, 7).replace('-', '')

/** This device's data as cloud records: id → JSON text. */
export async function localItems(): Promise<Map<string, { kind: ItemKind; data: string }>> {
  const out = new Map<string, { kind: ItemKind; data: string }>()
  for (const f of await db.repertoires.toArray()) out.set(`file_${f.fileId}`, { kind: 'file', data: stableJson(f) })
  for (const f of await db.folders.toArray()) out.set(`folder_${f.folderId}`, { kind: 'folder', data: stableJson(f) })

  const cardsByFile = new Map<string, CardRecord[]>()
  for (const c of await db.cards.toArray()) {
    const list = cardsByFile.get(c.fileId) ?? []
    list.push(c)
    cardsByFile.set(c.fileId, list)
  }
  for (const [fileId, list] of cardsByFile) {
    list.sort((a, b) => (a.cardId < b.cardId ? -1 : 1))
    out.set(`cards_${fileId}`, { kind: 'cards', data: stableJson(list) })
  }

  const reviewsByMonth = new Map<string, Omit<ReviewRecord, 'id'>[]>()
  for (const { id: _id, ...r } of await db.reviews.toArray()) {
    const key = `rev_${r.fileId}_${month(r.at)}`
    const list = reviewsByMonth.get(key) ?? []
    list.push(r)
    reviewsByMonth.set(key, list)
  }
  for (const [key, list] of reviewsByMonth) {
    list.sort((a, b) => a.at - b.at || (a.cardId < b.cardId ? -1 : 1))
    out.set(key, { kind: 'reviews', data: stableJson(list) })
  }
  return out
}

// ---------------------------------------------------------------- merging

const lastReview = (c: CardRecord | undefined) => {
  const at = c?.fsrs.lastReviewAt ?? c?.fsrs.last_review
  return at instanceof Date ? at.getTime() : typeof at === 'string' ? Date.parse(at) : 0
}

async function mergeFile(incoming: RepertoireFile): Promise<void> {
  incoming.tombstones ??= []
  const local = await db.repertoires.get(incoming.fileId)
  if (!local) {
    await db.repertoires.put(incoming)
    return
  }
  const merged = mergeTrees(local, incoming, true)
  // The more recent version; on a tie, every device picks the same one.
  const pick = (aAt: number, bAt: number, key: (f: RepertoireFile) => string) =>
    bAt !== aAt ? (bAt > aAt ? incoming : local) : key(incoming) < key(local) ? incoming : local
  const meta = pick(local.modifiedAt, incoming.modifiedAt, (f) => stableJson([f.name, f.color, f.description, f.lastEditedOn]))
  const place = pick(local.placedAt ?? 0, incoming.placedAt ?? 0, (f) => f.folderId ?? '')
  const file: RepertoireFile = {
    ...local,
    name: meta.name,
    color: meta.color,
    description: meta.description,
    lastEditedOn: meta.lastEditedOn,
    modifiedAt: Math.max(local.modifiedAt, incoming.modifiedAt),
    tree: merged.tree,
    tombstones: merged.tombstones,
    // A folder that has not arrived yet: the list shows the file at the top
    // level meanwhile, and inside the folder once it arrives.
    folderId: place.folderId ?? null,
    placedAt: place.placedAt,
  }
  if (stableJson(file) !== stableJson(local)) await db.repertoires.put(file)
}

async function mergeCards(incoming: CardRecord[]): Promise<void> {
  for (const card of incoming) {
    const local = await db.cards.get(card.cardId)
    if (!local || lastReview(card) > lastReview(local)) await db.cards.put(card)
  }
}

async function mergeReviews(incoming: Omit<ReviewRecord, 'id'>[]): Promise<void> {
  if (!incoming.length) return
  const fileIds = [...new Set(incoming.map((r) => r.fileId))]
  const seen = new Set<string>()
  for (const r of await db.reviews.where('fileId').anyOf(fileIds).toArray()) seen.add(`${r.cardId}@${r.at}`)
  const add = incoming.filter((r) => !seen.has(`${r.cardId}@${r.at}`))
  if (add.length) await db.reviews.bulkAdd(add)
}

async function mergeFolder(incoming: Folder): Promise<void> {
  const local = await db.folders.get(incoming.folderId)
  if (
    !local ||
    incoming.modifiedAt > local.modifiedAt ||
    (incoming.modifiedAt === local.modifiedAt && stableJson(incoming) < stableJson(local))
  )
    await db.folders.put(incoming)
}

/**
 * Something was deleted on another device. A repertoire or folder changed
 * here after that deletion is kept (and will be uploaded again).
 */
async function applyDeletion(id: string, deletedAt: number, state: SyncState): Promise<void> {
  if (id.startsWith('file_')) {
    const fileId = id.slice(5)
    const local = await db.repertoires.get(fileId)
    if (local && local.modifiedAt > deletedAt) return
    await db.transaction('rw', db.repertoires, db.cards, db.reviews, async () => {
      await db.repertoires.delete(fileId)
      await db.cards.where('fileId').equals(fileId).delete()
      await db.reviews.where('fileId').equals(fileId).delete()
    })
    // Its training records are gone with it: nothing to upload for them.
    for (const key of Object.keys(state.synced)) {
      if (key === `cards_${fileId}` || key.startsWith(`rev_${fileId}_`)) delete state.synced[key]
    }
  } else if (id.startsWith('folder_')) {
    const local = await db.folders.get(id.slice(7))
    if (local && local.modifiedAt > deletedAt) return
    // Its repertoires and subfolders were moved or deleted on the other
    // device too, and those changes arrive as records of their own.
    await db.folders.delete(id.slice(7))
  }
}

/** Merge one cloud record into this device's data. */
async function applyRemote(item: RemoteItem, state: SyncState): Promise<void> {
  if (item.kind === 'deleted') {
    await applyDeletion(item.id, item.deletedAt ?? item.updatedAt, state)
    delete state.synced[item.id]
    return
  }
  if (item.data === undefined) return
  const print = fingerprint(item.data)
  if (state.synced[item.id] === print) return // already in step (often our own upload)
  if (item.kind === 'file') await mergeFile(parse<RepertoireFile>(item.data))
  else if (item.kind === 'cards') await mergeCards(parse<CardRecord[]>(item.data))
  else if (item.kind === 'reviews') await mergeReviews(parse<Omit<ReviewRecord, 'id'>[]>(item.data))
  else if (item.kind === 'folder') await mergeFolder(parse<Folder>(item.data))
  // In step with the cloud's version; if the merge changed anything here,
  // the upload step sees the difference and sends the merged version.
  state.synced[item.id] = print
}

// ---------------------------------------------------------------- one sync

export interface SyncResult {
  downloaded: number
  uploaded: number
  /** Repertoires too big for one cloud record (not synced): their ids. */
  tooBig: string[]
  /** Repertoires that the download changed (or deleted) here. */
  changedFiles: Set<string>
  /** Folders changed here. */
  changedFolders: boolean
}

/** The repertoire a record belongs to (none for folders). */
function fileIdOf(id: string): string | null {
  if (id.startsWith('file_')) return id.slice(5)
  if (id.startsWith('cards_')) return id.slice(6)
  if (id.startsWith('rev_')) return id.slice(4, id.lastIndexOf('_'))
  return null
}

/** Has this device changed anything not yet uploaded? */
export async function hasLocalChanges(state: SyncState): Promise<boolean> {
  const items = await localItems()
  if (Object.keys(state.synced).some((id) => !items.has(id))) return true
  for (const [id, { data }] of items) if (state.synced[id] !== fingerprint(data)) return true
  return false
}

/**
 * One full sync: send deletions, bring in the cloud's changes, send this
 * device's changes. `state` is updated in place; save it afterwards.
 */
export async function syncOnce(cloud: Cloud, state: SyncState, now = Date.now()): Promise<SyncResult> {
  // 1. Deletions first, so the download does not bring deleted things back.
  let items = await localItems()
  const deletions: OutItem[] = []
  for (const id of Object.keys(state.synced)) {
    if (!items.has(id)) deletions.push({ id, kind: 'deleted', deletedAt: now })
  }
  if (deletions.length) {
    await cloud.write(deletions)
    for (const d of deletions) delete state.synced[d.id]
  }

  // 2. Download and merge.
  const remote = await cloud.pull(state.lastPull ? state.lastPull - PULL_OVERLAP_MS : 0)
  remote.sort((a, b) => a.updatedAt - b.updatedAt)
  // Folders before the repertoires in them.
  const order = (i: RemoteItem) => (i.kind === 'folder' ? 0 : i.kind === 'file' ? 1 : 2)
  let downloaded = 0
  const changedFiles = new Set<string>()
  let changedFolders = false
  for (const item of [...remote].sort((a, b) => order(a) - order(b))) {
    const before = state.synced[item.id]
    await applyRemote(item, state)
    if (state.synced[item.id] !== before) {
      downloaded++
      const fileId = fileIdOf(item.id)
      if (fileId) changedFiles.add(fileId)
      else changedFolders = true
    }
    state.lastPull = Math.max(state.lastPull, item.updatedAt)
  }

  // 3. Upload what differs from the cloud.
  items = await localItems()
  const uploads: OutItem[] = []
  const tooBig: string[] = []
  for (const [id, { kind, data }] of items) {
    if (state.synced[id] === fingerprint(data)) continue
    if (data.length > MAX_ITEM_CHARS) {
      tooBig.push(fileIdOf(id) ?? id)
      continue
    }
    uploads.push({ id, kind, data })
  }
  if (uploads.length) {
    await cloud.write(uploads)
    for (const u of uploads) state.synced[u.id] = fingerprint(u.data!)
  }
  return { downloaded, uploaded: uploads.length + deletions.length, tooBig, changedFiles, changedFolders }
}
