import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { createFromTree } from './backup'
import { deriveCards } from './cards'
import { gradeCard } from './srs'
import { createFromLine, splitTree } from './split'
import { nodeAt, treeFrom } from '../test/treeHelpers'

// Black: Caro-Kann with Advance (3.e5), Exchange (3.exd5) and 2.Nc3 lines.
const tree = treeFrom(
  ['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5'],
  ['e4', 'c6', 'd4', 'd5', 'exd5', 'cxd5'],
  ['e4', 'c6', 'Nc3', 'd5'],
)
const lines = (t: typeof tree): string[] => {
  const out: string[] = []
  const walk = (id: string, sans: string[]) => {
    const n = t.nodes[id]
    const here = n.san ? [...sans, n.san] : sans
    if (!n.children.length) out.push(here.join(' '))
    n.children.forEach((c) => walk(c, here))
  }
  walk(t.rootId, [])
  return out
}

describe('splitTree', () => {
  it('"line" keeps only the way to the move and everything after it', () => {
    const t = splitTree(tree, nodeAt(tree, ['e4', 'c6', 'd4', 'd5', 'exd5']), 'black', 'line')
    expect(lines(t)).toEqual(['e4 c6 d4 d5 exd5 cxd5'])
  })

  it('"all" keeps the whole file with this line first', () => {
    const t = splitTree(tree, nodeAt(tree, ['e4', 'c6', 'd4', 'd5', 'exd5']), 'black', 'all')
    expect(lines(t)[0]).toBe('e4 c6 d4 d5 exd5 cxd5')
    expect(lines(t)).toHaveLength(3)
  })
})

beforeEach(async () => {
  await Promise.all([db.repertoires.clear(), db.cards.clear(), db.reviews.clear()])
})

describe('createFromLine', () => {
  it('makes a new file in the chosen folder and brings the training progress along', async () => {
    const src = await createFromTree('Caro-Kann', 'black', tree)
    const cards = deriveCards(src, tree, 'black')
    for (const c of cards) await gradeCard(src, c.cardId, true)

    const id = await createFromLine(src, nodeAt(tree, ['e4', 'c6', 'd4', 'd5', 'e5']), {
      name: 'Advance',
      color: 'black',
      folderId: null,
      content: 'line',
    })
    const made = (await db.repertoires.get(id))!
    expect(made.name).toBe('Advance')
    expect(lines(made.tree)).toEqual(['e4 c6 d4 d5 e5 Bf5'])
    // Its positions: 1...c6, 2...d5, 3...Bf5 — all already reviewed once.
    const newCards = deriveCards(id, made.tree, 'black')
    expect(newCards).toHaveLength(3)
    for (const c of newCards) expect(await db.cards.get(c.cardId)).toBeTruthy()
    expect(await db.reviews.where('fileId').equals(id).count()).toBe(3)
    // The original is untouched.
    expect(lines((await db.repertoires.get(src))!.tree)).toHaveLength(3)
  })
})
