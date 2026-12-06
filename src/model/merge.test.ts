import { describe, expect, it } from 'vitest'
import { mergeTrees } from './merge'
import { deleteSubtree, setComment, type MoveTree, type Tombstone } from './tree'
import { addLine, nodeAt, treeFrom } from '../test/treeHelpers'

function lines(tree: MoveTree): string[] {
  const out: string[] = []
  const walk = (id: string, path: string[]) => {
    const node = tree.nodes[id]
    const p = node.san ? [...path, node.san] : path
    if (node.children.length === 0) out.push(p.join(' '))
    node.children.forEach((c) => walk(c, p))
  }
  walk(tree.rootId, [])
  return out
}

/** Give every node the same timestamp, so tests control which side is newer. */
function stampAll(tree: MoveTree, at: number): MoveTree {
  const nodes = Object.fromEntries(Object.entries(tree.nodes).map(([id, n]) => [id, { ...n, modifiedAt: at }]))
  return { ...tree, nodes }
}

function stamp(tree: MoveTree, id: string, at: number): MoveTree {
  return { ...tree, nodes: { ...tree.nodes, [id]: { ...tree.nodes[id], modifiedAt: at } } }
}

const base = stampAll(treeFrom(['e4', 'e5', 'Nf3', 'Nc6'], ['e4', 'c5', 'Nf3']), 1000)
const none: Tombstone[] = []

describe('mergeTrees', () => {
  it('adds moves from either version', () => {
    const local = addLine(structuredClone(base), ['d4', 'd5']).tree
    const incoming = addLine(structuredClone(base), ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']).tree
    const r = mergeTrees({ tree: local, tombstones: none }, { tree: incoming, tombstones: none })
    expect(lines(r.tree).sort()).toEqual(['d4 d5', 'e4 c5 Nf3', 'e4 e5 Nf3 Nc6 Bb5'])
    expect(r.preview).toMatchObject({ added: 1, removed: 0 })
  })

  it('applies a deletion made on the other device', () => {
    const del = deleteSubtree(structuredClone(base), nodeAt(base, ['e4', 'c5']))
    const r = mergeTrees({ tree: base, tombstones: none }, { tree: del.tree, tombstones: del.tombstones })
    expect(lines(r.tree)).toEqual(['e4 e5 Nf3 Nc6'])
    expect(r.preview.removed).toBe(2)
    expect(r.tombstones).toHaveLength(2)
  })

  it('keeps a local deletion when the other version is older', () => {
    const del = deleteSubtree(structuredClone(base), nodeAt(base, ['e4', 'c5']))
    const r = mergeTrees({ tree: del.tree, tombstones: del.tombstones }, { tree: base, tombstones: none })
    expect(lines(r.tree)).toEqual(['e4 e5 Nf3 Nc6'])
    expect(r.preview).toMatchObject({ added: 0, removed: 0 })
  })

  it('keeps a deleted line that the other device extended afterwards', () => {
    const c5 = nodeAt(base, ['e4', 'c5'])
    const tombstones = [c5, nodeAt(base, ['e4', 'c5', 'Nf3'])].map((nodeId) => ({ nodeId, deletedAt: 2000 }))
    const local = deleteSubtree(structuredClone(base), c5).tree
    let incoming = addLine(structuredClone(base), ['e4', 'c5', 'Nf3', 'd6']).tree
    incoming = stamp(incoming, nodeAt(incoming, ['e4', 'c5', 'Nf3', 'd6']), 3000)
    const r = mergeTrees({ tree: local, tombstones }, { tree: incoming, tombstones: none })
    expect(lines(r.tree)).toContain('e4 c5 Nf3 d6')
    expect(r.tombstones).toEqual([])
  })

  it('treats the same move added on both devices as one', () => {
    const local = addLine(structuredClone(base), ['d4', 'd5']).tree
    const incoming = addLine(structuredClone(base), ['d4', 'Nf6']).tree
    const r = mergeTrees({ tree: local, tombstones: none }, { tree: incoming, tombstones: none })
    expect(lines(r.tree).filter((l) => l.startsWith('d4')).sort()).toEqual(['d4 Nf6', 'd4 d5'])
    expect(r.preview.added).toBe(1)
  })

  it('takes the newer comment and the newer main line', () => {
    const e5 = nodeAt(base, ['e4', 'e5'])
    const e4 = nodeAt(base, ['e4'])
    let local = stamp(setComment(structuredClone(base), e5, 'local'), e5, 5000)
    let incoming = stamp(setComment(structuredClone(base), e5, 'incoming'), e5, 4000)
    // Incoming made 1...c5 the main line, more recently.
    incoming = { ...incoming, nodes: { ...incoming.nodes, [e4]: { ...incoming.nodes[e4], children: [...incoming.nodes[e4].children].reverse(), modifiedAt: 6000 } } }
    local = stamp(local, e4, 1000)
    const r = mergeTrees({ tree: local, tombstones: none }, { tree: incoming, tombstones: none })
    expect(r.tree.nodes[e5].comment).toBe('local')
    expect(lines(r.tree)[0]).toBe('e4 c5 Nf3')
    expect(r.preview).toMatchObject({ changed: 0, keptLocal: 1 })
  })

  it('merges a tree with different ids (e.g. from PGN) by moves', () => {
    const other = treeFrom(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'])
    const r = mergeTrees({ tree: base, tombstones: none }, { tree: other, tombstones: none })
    expect(lines(r.tree).sort()).toEqual(['e4 c5 Nf3', 'e4 e5 Nf3 Nc6 Bc4'])
    expect(r.tree.rootId).toBe(base.rootId)
    expect(r.preview.added).toBe(1)
  })
})
