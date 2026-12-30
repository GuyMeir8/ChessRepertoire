import { describe, expect, it } from 'vitest'
import { addMove, branchPoints, createTree, deleteSubtree, lineThrough, nextOnLine, rememberPath, type MoveTree } from './tree'

/** A -> B, C; B -> D, E; C -> F, G. The names are used as the moves. */
function sample(): { tree: MoveTree; id: Record<string, string> } {
  let tree = createTree()
  const id: Record<string, string> = { A: tree.rootId }
  for (const [parent, child] of ['AB', 'AC', 'BD', 'BE', 'CF', 'CG'].map((s) => s.split(''))) {
    const r = addMove(tree, id[parent], { san: child, uci: child, fen: child })
    tree = r.tree
    id[child] = r.nodeId
  }
  return { tree, id }
}
const names = (tree: MoveTree, ids: string[]) => ids.map((i) => tree.nodes[i].san || 'A').join('')

describe('the line on screen', () => {
  it('follows the main moves when no branch was taken', () => {
    const { tree, id } = sample()
    expect(names(tree, lineThrough(tree, {}, id.A))).toBe('ABD')
    expect(names(tree, lineThrough(tree, {}, id.C))).toBe('ACF')
  })

  it('stays on the branch last taken after stepping back', () => {
    const { tree, id } = sample()
    let taken = rememberPath(tree, {}, id.G)
    taken = rememberPath(tree, taken, id.A)
    expect(names(tree, lineThrough(tree, taken, id.A))).toBe('ACG')
    expect(nextOnLine(tree, taken, id.C)).toBe(id.G)
    // The other side still follows its own main move.
    expect(names(tree, lineThrough(tree, taken, id.B))).toBe('ABD')
  })

  it('keeps the same object when nothing changed', () => {
    const { tree, id } = sample()
    const taken = rememberPath(tree, {}, id.G)
    expect(rememberPath(tree, taken, id.C)).toBe(taken)
  })

  it('knows where a line goes into a sideline', () => {
    const { tree, id } = sample()
    expect(branchPoints(tree, [id.A, id.B, id.D])).toEqual([])
    expect(branchPoints(tree, [id.A, id.B, id.E])).toEqual([id.E])
    expect(branchPoints(tree, [id.A, id.C, id.G])).toEqual([id.C, id.G])
  })

  it('falls back to the main move when the branch was deleted', () => {
    const { tree, id } = sample()
    const taken = rememberPath(tree, {}, id.G)
    const after = deleteSubtree(tree, id.G).tree
    expect(names(after, lineThrough(after, taken, id.A))).toBe('ACF')
  })
})
