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
 * Add a move below `parentId`. If that move already exists there, nothing is
 * added and the existing node is returned. Returns a new tree (never mutates).
 */
export function addMove(
  tree: MoveTree,
  parentId: string,
  move: { san: string; uci: string; fen: string },
): { tree: MoveTree; nodeId: string } {
  const parent = tree.nodes[parentId]
  const existing = parent.children.find((id) => tree.nodes[id].uci === move.uci)
  if (existing) return { tree, nodeId: existing }

  const node: MoveNode = {
    id: newId(),
    parentId,
    san: move.san,
    uci: move.uci,
    fen: move.fen,
    ply: parent.ply + 1,
    children: [],
    modifiedAt: Date.now(),
  }
  return {
    tree: {
      ...tree,
      nodes: {
        ...tree.nodes,
        [parentId]: { ...parent, children: [...parent.children, node.id] },
        [node.id]: node,
      },
    },
    nodeId: node.id,
  }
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
