import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, deleteFile, getFile, saveTree } from '../model/db'
import { createFromTree } from '../model/backup'
import { createFolder, deleteFolder, moveFile, renameFolder } from '../model/folders'
import { gradeCard } from '../model/srs'
import { setComment } from '../model/tree'
import { addLine, nodeAt, treeFrom } from '../test/treeHelpers'
import { emptyState, fingerprint, stableJson, syncOnce, type Cloud, type OutItem, type RemoteItem, type SyncState } from './local'

/** A pretend cloud: a map of records with write times. */
class FakeCloud implements Cloud {
  items = new Map<string, RemoteItem>()
  clock = 1_000_000
  writes = 0
  async pull(since: number) {
    return [...this.items.values()].filter((i) => i.updatedAt > since).map((i) => ({ ...i }))
  }
  async write(items: OutItem[]) {
    for (const i of items) {
      this.writes++
      this.items.set(i.id, { ...i, updatedAt: ++this.clock })
    }
  }
}

/** A device: its own copy of the database tables plus its sync state. */
interface Device {
  tables: Record<string, unknown[]>
  state: SyncState
}
const TABLES = ['repertoires', 'cards', 'reviews', 'folders'] as const

async function save(): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {}
  for (const t of TABLES) out[t] = await db.table(t).toArray()
  return out
}
async function load(tables: Record<string, unknown[]>) {
  for (const t of TABLES) {
    await db.table(t).clear()
    await db.table(t).bulkPut(tables[t] ?? [])
  }
}
function newDevice(): Device {
  return { tables: {}, state: emptyState('me') }
}
/** Run `fn` "on" a device: its data is in the database meanwhile. */
async function on<T>(device: Device, fn: () => Promise<T>): Promise<T> {
  await load(device.tables)
  const result = await fn()
  device.tables = await save()
  return result
}
const sync = (device: Device, cloud: Cloud) => on(device, () => syncOnce(cloud, device.state, Date.now()))

let now = 1_700_000_000_000
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  for (const t of TABLES) await db.table(t).clear()
})
afterEach(() => vi.useRealTimers())
const later = () => vi.setSystemTime((now += 60_000))

async function linesOf(fileId: string): Promise<string[]> {
  const f = await getFile(fileId)
  if (!f) return []
  const out: string[] = []
  const walk = (id: string, path: string[]) => {
    const n = f.tree.nodes[id]
    const p = n.san ? [...path, n.san] : path
    if (!n.children.length) out.push(p.join(' '))
    n.children.forEach((c) => walk(c, p))
  }
  walk(f.tree.rootId, [])
  return out.sort()
}

describe('sync', () => {
  it('copies a repertoire, its folder and training to another device', async () => {
    const cloud = new FakeCloud()
    const a = newDevice()
    const b = newDevice()
    const fileId = await on(a, async () => {
      const folder = await createFolder('Caro-Kann', null)
      const id = await createFromTree('Advance', 'black', treeFrom(['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5']), Date.now(), folder)
      await gradeCard(id, `${id}|q|none`, true)
      return id
    })
    await sync(a, cloud)
    await sync(b, cloud)
    await on(b, async () => {
      const f = await getFile(fileId)
      expect(f?.name).toBe('Advance')
      expect((await db.folders.get(f!.folderId!))?.name).toBe('Caro-Kann')
      expect(await db.cards.count()).toBe(1)
      expect(await db.reviews.count()).toBe(1)
      const card = await db.cards.toArray()
      expect(card[0].fsrs.dueAt).toBeInstanceOf(Date)
    })
  })

  it('keeps lines added on both devices before they synced', async () => {
    const cloud = new FakeCloud()
    const a = newDevice()
    const b = newDevice()
    const fileId = await on(a, () => createFromTree('Caro', 'black', treeFrom(['e4', 'c6']), Date.now()))
    await sync(a, cloud)
    await sync(b, cloud)

    later()
    await on(a, async () => {
      const f = (await getFile(fileId))!
      await saveTree(fileId, addLine(f.tree, ['e4', 'c6', 'd4', 'd5']).tree, f.tombstones)
    })
    later()
    await on(b, async () => {
      const f = (await getFile(fileId))!
      await saveTree(fileId, addLine(f.tree, ['e4', 'c6', 'Nc3', 'd5']).tree, f.tombstones)
    })
    await sync(a, cloud)
    await sync(b, cloud)
    await sync(a, cloud)
    const expected = ['e4 c6 Nc3 d5', 'e4 c6 d4 d5']
    expect(await on(a, () => linesOf(fileId))).toEqual(expected)
    expect(await on(b, () => linesOf(fileId))).toEqual(expected)
  })

  it('settles: once in step, syncing again uploads nothing', async () => {
    const cloud = new FakeCloud()
    const a = newDevice()
    const b = newDevice()
    const fileId = await on(a, () => createFromTree('Caro', 'black', treeFrom(['e4', 'c6']), Date.now()))
    await sync(a, cloud)
    await sync(b, cloud)
    later()
    await on(a, async () => {
      const f = (await getFile(fileId))!
      await saveTree(fileId, setComment(addLine(f.tree, ['e4', 'c6', 'd4']).tree, nodeAt(f.tree, ['e4']), 'Main'), f.tombstones)
    })
    later()
    await on(b, async () => {
      const f = (await getFile(fileId))!
      await saveTree(fileId, addLine(f.tree, ['e4', 'c6', 'c4']).tree, f.tombstones)
    })
    for (let i = 0; i < 3; i++) {
      await sync(a, cloud)
      await sync(b, cloud)
    }
    const before = cloud.writes
    await sync(a, cloud)
    await sync(b, cloud)
    expect(cloud.writes).toBe(before)
    const fa = await on(a, () => getFile(fileId))
    const fb = await on(b, () => getFile(fileId))
    expect(stableJson(fa)).toBe(stableJson(fb))
  })

  it('settles when the same move was added separately on both devices', async () => {
    const cloud = new FakeCloud()
    const a = newDevice()
    const b = newDevice()
    const fileId = await on(a, () => createFromTree('Caro', 'black', treeFrom(['e4', 'c6']), Date.now()))
    await sync(a, cloud)
    await sync(b, cloud)
    for (const d of [a, b]) {
      later()
      await on(d, async () => {
        const f = (await getFile(fileId))!
        await saveTree(fileId, addLine(f.tree, ['e4', 'c6', 'd4', 'd5']).tree, f.tombstones)
      })
    }
    for (let i = 0; i < 2; i++) {
      await sync(a, cloud)
      await sync(b, cloud)
    }
    const before = cloud.writes
    await sync(a, cloud)
    await sync(b, cloud)
    expect(cloud.writes).toBe(before)
    expect(await on(a, () => linesOf(fileId))).toEqual(['e4 c6 d4 d5'])
    expect(stableJson(await on(a, () => getFile(fileId)))).toBe(stableJson(await on(b, () => getFile(fileId))))
  })

  it('a deletion reaches the other device', async () => {
    const cloud = new FakeCloud()
    const a = newDevice()
    const b = newDevice()
    const [fileId, folderId] = await on(a, async () => {
      const folder = await createFolder('Old', null)
      return [await createFromTree('Gone', 'white', treeFrom(['e4']), Date.now()), folder]
    })
    await sync(a, cloud)
    await sync(b, cloud)
    later()
    await on(a, async () => {
      await deleteFile(fileId)
      await deleteFolder(folderId, true)
    })
    await sync(a, cloud)
    await sync(b, cloud)
    await on(b, async () => {
      expect(await db.repertoires.count()).toBe(0)
      expect(await db.folders.count()).toBe(0)
    })
    // And it does not come back on the first device.
    await sync(a, cloud)
    expect(await on(a, () => db.repertoires.count())).toBe(0)
  })

  it('keeps a repertoire edited on one device after it was deleted on another', async () => {
    const cloud = new FakeCloud()
    const a = newDevice()
    const b = newDevice()
    const fileId = await on(a, () => createFromTree('Both', 'white', treeFrom(['e4']), Date.now()))
    await sync(a, cloud)
    await sync(b, cloud)
    later()
    await on(a, () => deleteFile(fileId))
    await sync(a, cloud)
    later()
    await on(b, async () => {
      const f = (await getFile(fileId))!
      await saveTree(fileId, addLine(f.tree, ['e4', 'e5']).tree, f.tombstones)
    })
    await sync(b, cloud)
    await sync(a, cloud)
    expect(await on(a, () => linesOf(fileId))).toEqual(['e4 e5'])
  })

  it('folder renames and moves: the later one wins', async () => {
    const cloud = new FakeCloud()
    const a = newDevice()
    const b = newDevice()
    const [folderId, fileId] = await on(a, async () => {
      const folder = await createFolder('Openings', null)
      return [folder, await createFromTree('Caro', 'black', treeFrom(['e4', 'c6']), Date.now())]
    })
    await sync(a, cloud)
    await sync(b, cloud)
    later()
    await on(a, () => renameFolder(folderId, 'Defences'))
    later()
    await on(b, () => moveFile(fileId, folderId))
    await sync(a, cloud)
    await sync(b, cloud)
    await sync(a, cloud)
    for (const d of [a, b]) {
      await on(d, async () => {
        expect((await db.folders.get(folderId))?.name).toBe('Defences')
        expect((await getFile(fileId))?.folderId).toBe(folderId)
      })
    }
  })

  it('training: the more recent review wins; history is combined', async () => {
    const cloud = new FakeCloud()
    const a = newDevice()
    const b = newDevice()
    const fileId = await on(a, () => createFromTree('Caro', 'black', treeFrom(['e4', 'c6']), Date.now()))
    const cardId = `${fileId}|x`
    await sync(a, cloud)
    await sync(b, cloud)
    later()
    await on(a, () => gradeCard(fileId, cardId, false))
    later()
    await on(b, () => gradeCard(fileId, cardId, true))
    await sync(a, cloud)
    await sync(b, cloud)
    await sync(a, cloud)
    for (const d of [a, b]) {
      await on(d, async () => {
        expect(await db.reviews.count()).toBe(2)
        const card = (await db.cards.get(cardId))!
        expect((card.fsrs.lastReviewAt as Date).getTime()).toBe(now)
      })
    }
  })

  it('fingerprints differ when content differs', () => {
    expect(fingerprint('abc')).not.toBe(fingerprint('abd'))
    expect(stableJson({ b: 1, a: 2 })).toBe(stableJson({ a: 2, b: 1 }))
  })
})
