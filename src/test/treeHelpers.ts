// Test helpers: build move trees from SAN lines.
import { Chess } from 'chess.js'
import { addMove, createTree, type MoveTree } from '../model/tree'

/** Add a line of SAN moves from the root, reusing existing moves. Returns the last node id. */
export function addLine(tree: MoveTree, sans: string[], explored = false): { tree: MoveTree; nodeId: string } {
  let nodeId = tree.rootId
  for (const san of sans) {
    const chess = new Chess(tree.nodes[nodeId].fen)
    const m = chess.move(san)
    const result = addMove(tree, nodeId, { san: m.san, uci: m.from + m.to + (m.promotion ?? ''), fen: chess.fen() }, explored)
    tree = result.tree
    nodeId = result.nodeId
  }
  return { tree, nodeId }
}

/** A tree from several SAN lines; the first line becomes the main line. */
export function treeFrom(...lines: string[][]): MoveTree {
  let tree = createTree()
  for (const line of lines) tree = addLine(tree, line).tree
  return tree
}

/** Node id reached by a SAN line (which must exist). */
export function nodeAt(tree: MoveTree, sans: string[]): string {
  let id = tree.rootId
  for (const san of sans) {
    const next = tree.nodes[id].children.find((c) => tree.nodes[c].san === san)
    if (!next) throw new Error(`No move ${san} after ${id}`)
    id = next
  }
  return id
}
