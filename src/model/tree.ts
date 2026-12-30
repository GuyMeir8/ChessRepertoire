// In-memory move tree. Nodes are stored flat in a record keyed by nodeId.
// children[0] is the main line; other children are sidelines.

import { newId } from './id'

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

/**
 * A custom question attached to a move (SPEC §6), about the position after
 * that move. Asked in training when the line reaches it.
 */
export type Question =
  | {
      id: string
      kind: 'choice'
      prompt: string
      options: string[]
      /** Indexes of the correct options (one or more). */
      correct: number[]
    }
  | {
      id: string
      kind: 'squares'
      prompt: string
      /** Correct squares, e.g. ["e3", "g5"]. All must be picked. */
      squares: string[]
    }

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
  /**
   * A non-main move at the repertoire side's turn that training should also
   * accept (SPEC §2 "expected moves"). The main move is still shown as the
   * repertoire choice.
   */
  alsoAcceptable?: boolean
  /**
   * A retired line: this move and everything after it stay in the repertoire
   * (and on screen, dimmed) but are not trained (SPEC §4).
   */
  retired?: boolean
  /** Text comment on this move (or on the start position, for the root). */
  comment?: string
  /** Arrows and circled squares, e.g. "Ge2e4", "Rd4" (see shapes.ts). */
  shapes?: string[]
  /** Custom questions about the position after this move. */
  questions?: Question[]
}

/** Records that a node was deleted, so deletions survive merges (SPEC §2, §7.2). */
export interface Tombstone {
  nodeId: string
  deletedAt: number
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
export function markPathSaved(tree: MoveTree, nodeId: string): MoveTree {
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

/** For each position left behind, the move last taken from it. */
export type Taken = Record<string, string>

/** Remember the way to `nodeId`. Returns the same object if nothing changed. */
export function rememberPath(tree: MoveTree, taken: Taken, nodeId: string): Taken {
  const path = pathTo(tree, nodeId)
  const isNew = path.some((id, i) => i > 0 && taken[path[i - 1]] !== id)
  if (!isNew) return taken
  const next = { ...taken }
  for (let i = 1; i < path.length; i++) next[path[i - 1]] = path[i]
  return next
}

/** The move that continues the line from here: the one last taken, else the main move. */
export function nextOnLine(tree: MoveTree, taken: Taken, nodeId: string): string | undefined {
  const { children } = tree.nodes[nodeId]
  return children.includes(taken[nodeId]) ? taken[nodeId] : children[0]
}

/** The one line through `nodeId`, from the start position to its end. */
export function lineThrough(tree: MoveTree, taken: Taken, nodeId: string): string[] {
  const line = pathTo(tree, nodeId)
  for (let id = nextOnLine(tree, taken, nodeId); id; id = nextOnLine(tree, taken, id)) line.push(id)
  return line
}

/**
 * Position key: FEN without the move counters, so transpositions that reach
 * the same position share one key.
 */
export function positionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ')
}

/** The color that plays the move leading to this node (root: none). */
export function moveColor(node: MoveNode): 'white' | 'black' | null {
  if (node.ply === 0) return null
  return node.ply % 2 === 1 ? 'white' : 'black'
}

/** All node ids in the subtree starting at `nodeId`, including it. */
export function subtreeIds(tree: MoveTree, nodeId: string): string[] {
  const out: string[] = []
  const stack = [nodeId]
  while (stack.length) {
    const id = stack.pop()!
    out.push(id)
    stack.push(...tree.nodes[id].children)
  }
  return out
}

/**
 * Delete a move and everything after it. Returns the new tree and tombstones
 * for the deleted saved nodes (explored nodes were never saved, so they need
 * none). The root cannot be deleted.
 */
export function deleteSubtree(tree: MoveTree, nodeId: string): { tree: MoveTree; tombstones: Tombstone[] } {
  const node = tree.nodes[nodeId]
  if (!node.parentId) return { tree, tombstones: [] }
  const ids = subtreeIds(tree, nodeId)
  const now = Date.now()
  const nodes = { ...tree.nodes }
  const tombstones: Tombstone[] = []
  for (const id of ids) {
    if (!nodes[id].explored) tombstones.push({ nodeId: id, deletedAt: now })
    delete nodes[id]
  }
  const parent = nodes[node.parentId]
  nodes[parent.id] = { ...parent, children: parent.children.filter((c) => c !== nodeId), modifiedAt: now }
  return { tree: { ...tree, nodes }, tombstones }
}

/**
 * Make the line through `nodeId` the main line: at every move on the path,
 * that move becomes its parent's first child. A former main move that is a
 * repertoire move becomes "also acceptable", so it is not silently dropped
 * from training.
 */
export function makeMainLine(
  tree: MoveTree,
  nodeId: string,
  isRepertoireMove: (node: MoveNode) => boolean,
): MoveTree {
  const nodes = { ...tree.nodes }
  const now = Date.now()
  let changed = false
  for (const id of pathTo(tree, nodeId)) {
    const node = nodes[id]
    if (!node.parentId) continue
    const parent = nodes[node.parentId]
    if (parent.children[0] === id) continue
    changed = true
    const oldMain = nodes[parent.children[0]]
    nodes[parent.id] = { ...parent, children: [id, ...parent.children.filter((c) => c !== id)], modifiedAt: now }
    const { alsoAcceptable: _, ...promoted } = node
    nodes[id] = { ...promoted, modifiedAt: now }
    if (isRepertoireMove(oldMain) && !oldMain.explored) {
      nodes[oldMain.id] = { ...oldMain, alsoAcceptable: true, modifiedAt: now }
    }
  }
  return changed ? { ...tree, nodes } : tree
}

/** Is this node the main continuation of its parent? */
export function isMainChild(tree: MoveTree, nodeId: string): boolean {
  const parentId = tree.nodes[nodeId].parentId
  return !parentId || tree.nodes[parentId].children[0] === nodeId
}

/** The moves on a line that leave the main continuation: where it goes into a sideline. */
export function branchPoints(tree: MoveTree, line: string[]): string[] {
  return line.filter((id) => !isMainChild(tree, id))
}

export function setAlsoAcceptable(tree: MoveTree, nodeId: string, value: boolean): MoveTree {
  const { alsoAcceptable: _, ...rest } = tree.nodes[nodeId]
  const node: MoveNode = value ? { ...rest, alsoAcceptable: true } : rest
  return { ...tree, nodes: { ...tree.nodes, [nodeId]: { ...node, modifiedAt: Date.now() } } }
}

/** Retire (or bring back) the line starting at this move. */
export function setRetired(tree: MoveTree, nodeId: string, value: boolean): MoveTree {
  const { retired: _, ...rest } = tree.nodes[nodeId]
  const node: MoveNode = value ? { ...rest, retired: true } : rest
  return { ...tree, nodes: { ...tree.nodes, [nodeId]: { ...node, modifiedAt: Date.now() } } }
}

/** The move that retired the line `nodeId` is in (itself or an earlier move), or null. */
export function retiredFrom(tree: MoveTree, nodeId: string): string | null {
  for (let id: string | null = nodeId; id; id = tree.nodes[id]?.parentId ?? null) {
    if (tree.nodes[id]?.retired) return id
  }
  return null
}

/** Every move in a retired line. */
export function retiredIds(tree: MoveTree): Set<string> {
  const out = new Set<string>()
  for (const node of Object.values(tree.nodes)) {
    if (node.retired) for (const id of subtreeIds(tree, node.id)) out.add(id)
  }
  return out
}

/** How many moves on the path from the root to `nodeId` are not saved yet. */
export function unsavedOnPath(tree: MoveTree, nodeId: string): number {
  return pathTo(tree, nodeId).filter((id) => tree.nodes[id].explored).length
}

/** Set the comment on a node; an empty comment is removed. */
export function setComment(tree: MoveTree, nodeId: string, comment: string): MoveTree {
  const { comment: _, ...rest } = tree.nodes[nodeId]
  const node: MoveNode = comment.trim() ? { ...rest, comment } : rest
  return { ...tree, nodes: { ...tree.nodes, [nodeId]: { ...node, modifiedAt: Date.now() } } }
}

/** Set the drawings on a node; an empty list is removed. */
export function setShapes(tree: MoveTree, nodeId: string, shapes: string[]): MoveTree {
  const { shapes: _, ...rest } = tree.nodes[nodeId]
  const node: MoveNode = shapes.length ? { ...rest, shapes } : rest
  return { ...tree, nodes: { ...tree.nodes, [nodeId]: { ...node, modifiedAt: Date.now() } } }
}

/** Set the questions on a node; an empty list is removed. */
export function setQuestions(tree: MoveTree, nodeId: string, questions: Question[]): MoveTree {
  const { questions: _, ...rest } = tree.nodes[nodeId]
  const node: MoveNode = questions.length ? { ...rest, questions } : rest
  return { ...tree, nodes: { ...tree.nodes, [nodeId]: { ...node, modifiedAt: Date.now() } } }
}

/**
 * Just one line: the moves from the start down to `nodeId` (no sidelines on
 * the way), then everything after it. Used to split a repertoire.
 */
export function extractLine(tree: MoveTree, nodeId: string): MoveTree {
  const path = pathTo(tree, nodeId)
  const nodes: Record<string, MoveNode> = {}
  path.forEach((id, i) => {
    if (i === path.length - 1) return
    // Now the only move here, so no longer an "also acceptable" alternative.
    const { alsoAcceptable: _, ...node } = tree.nodes[id]
    nodes[id] = { ...node, children: [path[i + 1]] }
  })
  for (const id of subtreeIds(tree, nodeId)) nodes[id] = tree.nodes[id]
  const { alsoAcceptable: _, ...last } = nodes[nodeId]
  nodes[nodeId] = last
  return { rootId: tree.rootId, nodes }
}
