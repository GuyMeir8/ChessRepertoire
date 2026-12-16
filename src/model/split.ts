// "New repertoire from this line" (SPEC §3): split part of a repertoire into
// a file of its own, or copy the file with this line as the main line.

import { db, getDeviceName, type RepertoireFile } from './db'
import { deriveCards } from './cards'
import { newId } from './id'
import { extractLine, makeMainLine, moveColor, savedPart, type MoveTree } from './tree'

export type SplitContent = 'line' | 'all'

export interface SplitOptions {
  name: string
  color: RepertoireFile['color']
  folderId: string | null
  /** 'line': only this line and what follows. 'all': the whole file, this line made the main line. */
  content: SplitContent
}

export function splitTree(tree: MoveTree, nodeId: string, color: RepertoireFile['color'], content: SplitContent): MoveTree {
  const saved = savedPart(tree)
  if (content === 'line') return extractLine(saved, nodeId)
  return makeMainLine(saved, nodeId, (n) => color === 'both' || moveColor(n) === color)
}

/**
 * Create the new repertoire. Training progress for the positions it contains
 * is copied, so nothing has to be learnt again. The original is unchanged.
 */
export async function createFromLine(sourceFileId: string, nodeId: string, options: SplitOptions, now = Date.now()): Promise<string> {
  const source = await db.repertoires.get(sourceFileId)
  if (!source || !source.tree.nodes[nodeId]) throw new Error('This move is no longer in the repertoire.')
  const tree = splitTree(source.tree, nodeId, options.color, options.content)
  const file: RepertoireFile = {
    fileId: newId(),
    name: options.name,
    color: options.color,
    description: source.description,
    createdAt: now,
    modifiedAt: now,
    lastEditedOn: await getDeviceName(),
    tree,
    tombstones: [],
    folderId: options.folderId,
    placedAt: now,
  }
  // Card ids are "<fileId>|<position or question>": the same part after the
  // file id means the same card in the new file.
  const rest = (cardId: string) => cardId.slice(cardId.indexOf('|') + 1)
  const wanted = new Set(deriveCards(file.fileId, tree, file.color).map((c) => rest(c.cardId)))
  await db.transaction('rw', db.repertoires, db.cards, db.reviews, async () => {
    await db.repertoires.add(file)
    const cards = await db.cards.where('fileId').equals(sourceFileId).toArray()
    await db.cards.bulkAdd(
      cards.filter((c) => wanted.has(rest(c.cardId))).map((c) => ({ ...c, cardId: `${file.fileId}|${rest(c.cardId)}`, fileId: file.fileId })),
    )
    const reviews = await db.reviews.where('fileId').equals(sourceFileId).toArray()
    await db.reviews.bulkAdd(
      reviews
        .filter((r) => wanted.has(rest(r.cardId)))
        .map(({ id: _, ...r }) => ({ ...r, cardId: `${file.fileId}|${rest(r.cardId)}`, fileId: file.fileId })),
    )
  })
  return file.fileId
}
