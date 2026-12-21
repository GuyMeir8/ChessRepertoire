// Merging two versions of the same repertoire (SPEC §7.2).
//
// Rules:
// - A move in either version is kept...
// - ...unless the other version deleted it (a tombstone) after it was last
//   changed. A deleted line that the other device extended later is kept, so
//   nothing added after the deletion is lost.
// - The same move added on both devices separately (different ids) counts as
//   one move.
// - Where both versions have a move with different comments / drawings /
//   "also acceptable" marks / questions, or a different main line, the more recently
//   changed version wins.

import type { MoveNode, MoveTree, Tombstone } from './tree'

export interface TreeState {
  tree: MoveTree
  tombstones: Tombstone[]
}

export interface MergePreview {
  /** Moves the incoming version adds. */
  added: number
  /** Moves of this device's version that the incoming version deleted. */
  removed: number
  /** Moves whose comment, drawings, marks or questions change to the incoming version. */
  changed: number
  /** Moves that differ but where this device's (newer) version is kept. */
  keptLocal: number
}

export interface MergeResult extends TreeState {
  preview: MergePreview
}

interface Pair {
  id: string
  local?: MoveNode
  incoming?: MoveNode
  children: Pair[]
}

function sameContent(a: MoveNode, b: MoveNode): boolean {
  return (
    (a.comment ?? '') === (b.comment ?? '') &&
    (a.shapes ?? []).join() === (b.shapes ?? []).join() &&
    !!a.alsoAcceptable === !!b.alsoAcceptable &&
    !!a.retired === !!b.retired &&
    JSON.stringify(a.questions ?? []) === JSON.stringify(b.questions ?? [])
  )
}

/** Content that `sameContent` compares, as text (for tie-breaking). */
function contentKey(n: MoveNode): string {
  return JSON.stringify([n.comment ?? '', n.shapes ?? [], !!n.alsoAcceptable, n.questions ?? [], !!n.retired])
}

/**
 * Of two versions of something, the more recently changed one. On a tie,
 * every device must pick the same one (or two syncing devices would keep
 * swapping versions), so the tie is settled by comparing their content.
 */
function newer<T>(l: T, i: T, lAt: number, iAt: number, key: (x: T) => string): T {
  if (iAt !== lAt) return iAt > lAt ? i : l
  return key(i) < key(l) ? i : l
}

/** Combine this device's version (`local`) with an imported one. Pure: changes neither input. */
/**
 * `sync`: merging for sync between devices. The same move added separately on
 * two devices then gets the same id on both (the smaller one), so the devices
 * end up with identical copies. Imports keep this device's ids instead.
 */
export function mergeTrees(local: TreeState, incoming: TreeState, sync = false): MergeResult {
  const L = local.tree.nodes
  const I = incoming.tree.nodes

  const deletedAt = new Map<string, number>()
  for (const t of [...local.tombstones, ...incoming.tombstones]) {
    deletedAt.set(t.nodeId, Math.max(deletedAt.get(t.nodeId) ?? 0, t.deletedAt))
  }

  // Pair up the two versions' moves, from the start position down.
  function build(l: MoveNode | undefined, i: MoveNode | undefined): Pair {
    const id = sync && l && i && i.id < l.id ? i.id : (l?.id ?? i!.id)
    const lc = (l?.children ?? []).map((c) => L[c]).filter(Boolean)
    const ic = (i?.children ?? []).map((c) => I[c]).filter(Boolean)
    const used = new Set<MoveNode>()
    const matches: [MoveNode | undefined, MoveNode | undefined][] = []
    for (const a of lc) {
      const b =
        ic.find((x) => !used.has(x) && x.id === a.id) ?? ic.find((x) => !used.has(x) && x.uci === a.uci)
      if (b) used.add(b)
      matches.push([a, b])
    }
    for (const b of ic) if (!used.has(b)) matches.push([undefined, b])

    // Move order (main line first) comes from the more recently changed version.
    const orderKey = (list: MoveNode[]) => list.map((x) => x.uci).join()
    const incomingOrder = !!i && (!l || newer(lc, ic, l.modifiedAt, i.modifiedAt, orderKey) === ic)
    const rank = ([a, b]: [MoveNode | undefined, MoveNode | undefined]) =>
      incomingOrder
        ? b ? ic.indexOf(b) : ic.length + lc.indexOf(a!)
        : a ? lc.indexOf(a) : lc.length + ic.indexOf(b!)
    matches.sort((x, y) => rank(x) - rank(y))

    return { id, local: l, incoming: i, children: matches.map(([a, b]) => build(a, b)) }
  }

  const root = build(L[local.tree.rootId], I[incoming.tree.rootId])

  // Which moves survive.
  const keep = new Map<Pair, boolean>()
  function survives(p: Pair, isRoot: boolean): boolean {
    let own = true
    if (!isRoot && !(p.local && p.incoming)) {
      const n = (p.local ?? p.incoming)!
      const t = deletedAt.get(n.id)
      own = t === undefined || n.modifiedAt > t
    }
    let anyChild = false
    for (const c of p.children) if (survives(c, false)) anyChild = true
    const result = own || anyChild
    keep.set(p, result)
    return result
  }
  survives(root, true)

  const nodes: Record<string, MoveNode> = {}
  const preview: MergePreview = { added: 0, removed: 0, changed: 0, keptLocal: 0 }

  function emit(p: Pair, parentId: string | null) {
    const { local: l, incoming: i } = p
    const winner = l && i ? newer(l, i, l.modifiedAt, i.modifiedAt, contentKey) : (l ?? i)!
    const children = p.children.filter((c) => keep.get(c))
    nodes[p.id] = {
      ...winner,
      id: p.id,
      parentId,
      children: children.map((c) => c.id),
      modifiedAt: Math.max(l?.modifiedAt ?? 0, i?.modifiedAt ?? 0),
    }
    if (!l) preview.added++
    if (l && i && !sameContent(l, i)) {
      if (winner === i) preview.changed++
      else preview.keptLocal++
    }
    for (const c of children) emit(c, p.id)
  }
  emit(root, null)

  function countRemoved(p: Pair) {
    if (p.local && !keep.get(p)) {
      // The whole local subtree goes.
      const stack = [p]
      while (stack.length) {
        const q = stack.pop()!
        if (q.local) preview.removed++
        stack.push(...q.children)
      }
      return
    }
    p.children.forEach(countRemoved)
  }
  countRemoved(root)

  const tombstones: Tombstone[] = [...deletedAt]
    .filter(([id]) => !nodes[id])
    .map(([nodeId, at]) => ({ nodeId, deletedAt: at }))
    .sort((a, b) => (a.nodeId < b.nodeId ? -1 : 1))

  return { tree: { rootId: root.id, nodes }, tombstones, preview }
}
