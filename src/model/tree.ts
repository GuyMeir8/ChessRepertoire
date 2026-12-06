// In-memory move tree. Nodes are stored flat in a record keyed by nodeId.
// children[0] is the main line; other children are sidelines.

import { newId } from './id'

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

export interface MoveNode {
  id: string
  parentId: string | null
  /** Move in SAN, e.g. "Nf3". Empty for the root node. */
  san: string
  /** Move in UCI, e.g. "g1f3" or "e7e8q". Empty for the root node. */
  uci: string
  /** Position after this move. */
  fen: string
  /** Half-move count from the start: root = 0, 1.e4 = 1, 1...e5 = 2. */
  ply: number
  children: string[]
  modifiedAt: number
  /**
   * True for moves played with Track Moves OFF: shown on screen but never
   * saved. Saved files contain no explored nodes.
   */
  explored?: boolean
}

export interface MoveTree {
  rootId: string
  nodes: Record<string, MoveNode>
}

export function createTree(startFen: string = START_FEN): MoveTree {
  const root: MoveNode = {
    id: newId(),
    parentId: null,
    san: '',
    uci: '',
    fen: startFen,
    ply: 0,
    children: [],
    modifiedAt: Date.now(),
  }
  return { rootId: root.id, nodes: { [root.id]: root } }
}

/**
 * Add a move below `parentId`. If that move already exists there, it is reused.
 * `explored` = Track Moves is OFF: the move is shown but not saved.
 * Adding a tracked move makes the whole path to it saved (you cannot save a
 * move without the moves leading to it). Returns a new tree (never mutates).
 */
export function addMove(
  tree: MoveTree,
  parentId: string,
  move: { san: string; uci: string; fen: string },
  explored = false,
): { tree: MoveTree; nodeId: string } {
  const parent = tree.nodes[parentId]
  const existing = parent.children.find((id) => tree.nodes[id].uci === move.uci)
  if (existing) {
    return { tree: explored ? tree : markPathSaved(tree, existing), nodeId: existing }
  }

  const node: MoveNode = {
    id: newId(),
    parentId,
    san: move.san,
    uci: move.uci,
    fen: move.fen,
    ply: parent.ply + 1,
    children: [],
    modifiedAt: Date.now(),
    ...(explored ? { explored: true } : {}),
  }
  const next: MoveTree = {
    ...tree,
    nodes: {
      ...tree.nodes,
      [parentId]: { ...parent, children: [...parent.children, node.id] },
      [node.id]: node,
    },
  }
  return { tree: explored ? next : markPathSaved(next, node.id), nodeId: node.id }
}

/** Turn every explored node from the root down to `nodeId` into a saved one. */
function markPathSaved(tree: MoveTree, nodeId: string): MoveTree {
  const toSave = pathTo(tree, nodeId).filter((id) => tree.nodes[id].explored)
  if (toSave.length === 0) return tree
  const nodes = { ...tree.nodes }
  const now = Date.now()
  for (const id of toSave) {
    const { explored: _, ...rest } = nodes[id]
    nodes[id] = { ...rest, modifiedAt: now }
  }
  return { ...tree, nodes }
}

/** The tree without explored nodes: what gets written to storage. */
export function savedPart(tree: MoveTree): MoveTree {
  const nodes: Record<string, MoveNode> = {}
  for (const node of Object.values(tree.nodes)) {
    if (node.explored) continue
    nodes[node.id] = {
      ...node,
      children: node.children.filter((id) => !tree.nodes[id].explored),
    }
  }
  return { ...tree, nodes }
}

/** Number of distinct positions in the tree (transpositions counted once). */
export function countPositions(tree: MoveTree): number {
  return new Set(Object.values(tree.nodes).map((n) => positionKey(n.fen))).size
}

/** Node ids from the root down to `nodeId`, inclusive. */
export function pathTo(tree: MoveTree, nodeId: string): string[] {
  const path: string[] = []
  let id: string | null = nodeId
  while (id) {
    path.unshift(id)
    id = tree.nodes[id].parentId
  }
  return path
}

/**
 * Position key: FEN without the move counters, so transpositions that reach
 * the same position share one key.
 */
export function positionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ')
}
