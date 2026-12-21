import { describe, expect, it } from 'vitest'
import { exportPgn, importPgn } from './pgn'
import { setAlsoAcceptable, setComment, setRetired, setQuestions, setShapes, type MoveTree, type Question } from './tree'
import { nodeAt, treeFrom } from '../test/treeHelpers'

/** All lines of a tree as SAN strings, main line first. */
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

function sample(): MoveTree {
  let tree = treeFrom(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], ['e4', 'e5', 'Nc3', 'Nf6'], ['e4', 'c5', 'Nf3'])
  tree = setComment(tree, tree.rootId, 'White repertoire.')
  tree = setComment(tree, nodeAt(tree, ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']), 'The Ruy Lopez.')
  tree = setShapes(tree, nodeAt(tree, ['e4', 'e5', 'Nf3']), ['Gf3e5', 'Rd4'])
  tree = setAlsoAcceptable(tree, nodeAt(tree, ['e4', 'e5', 'Nc3']), true)
  return tree
}

describe('exportPgn', () => {
  it('writes headers, variations and annotations', () => {
    const pgn = exportPgn({ name: 'Test "rep"', color: 'white', tree: sample() }, new Date('2026-12-06T12:00').getTime())
    expect(pgn).toContain('[Event "Test \\"rep\\""]')
    expect(pgn).toContain('[Date "2026.12.06"]')
    expect(pgn).toContain('[RepertoireColor "white"]')
    const moves = pgn.split('\n\n')[1].trim().replace(/\n/g, ' ')
    expect(moves).toBe(
      '{White repertoire.} 1. e4 e5 (1... c5 2. Nf3) 2. Nf3 {[%cal Gf3e5] [%csl Rd4]} (2. Nc3 {[%alt]} 2... Nf6) 2... Nc6 3. Bb5 {The Ruy Lopez.} *',
    )
  })

  it('keeps a "}" in a comment from ending it early', () => {
    let tree = treeFrom(['d4'])
    tree = setComment(tree, nodeAt(tree, ['d4']), 'odd } text')
    expect(exportPgn({ name: 'x', color: 'white', tree })).toContain('{odd ) text}')
  })
})

describe('importPgn', () => {
  it('reads back what it exports', () => {
    const original = sample()
    const back = importPgn(exportPgn({ name: 'Rep', color: 'black', tree: original }))
    expect(back.warnings).toEqual([])
    expect(back.name).toBe('Rep')
    expect(back.color).toBe('black')
    expect(lines(back.tree)).toEqual(lines(original))
    const t = back.tree
    expect(t.nodes[t.rootId].comment).toBe('White repertoire.')
    expect(t.nodes[nodeAt(t, ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'])].comment).toBe('The Ruy Lopez.')
    expect(t.nodes[nodeAt(t, ['e4', 'e5', 'Nf3'])].shapes).toEqual(['Gf3e5', 'Rd4'])
    expect(t.nodes[nodeAt(t, ['e4', 'e5', 'Nc3'])].alsoAcceptable).toBe(true)
  })

  it('reads a Lichess study with several chapters into one tree', () => {
    const pgn = `[Event "My Sicilian: Chapter 1"]
[Site "https://lichess.org/study/abc"]
[Orientation "black"]

1. e4 c5 2. Nf3 { [%clk 0:05:00] Main move } d6!? 3. d4 $1 (3. Bb5+ { Rossolimo-ish } 3...Bd7) 3... cxd4 *

[Event "My Sicilian: Chapter 2"]
[Orientation "black"]

1. e4 c5 2. c3 Nf6 3. e5 Nd5 { [%cal Gd5b6,Rc3c4] } *
`
    const r = importPgn(pgn)
    expect(r.warnings).toEqual([])
    expect(r.games).toBe(2)
    expect(r.name).toBe('My Sicilian')
    expect(r.color).toBe('black')
    expect(lines(r.tree)).toEqual([
      'e4 c5 Nf3 d6 d4 cxd4',
      'e4 c5 Nf3 d6 Bb5+ Bd7',
      'e4 c5 c3 Nf6 e5 Nd5',
    ])
    expect(r.tree.nodes[nodeAt(r.tree, ['e4', 'c5', 'Nf3'])].comment).toBe('Main move')
    expect(r.tree.nodes[nodeAt(r.tree, ['e4', 'c5', 'Nf3', 'd6', 'Bb5+'])].comment).toBe('Rossolimo-ish')
    expect(r.tree.nodes[nodeAt(r.tree, ['e4', 'c5', 'c3', 'Nf6', 'e5', 'Nd5'])].shapes).toEqual(['Gd5b6', 'Rc3c4'])
  })

  it('skips the rest of a line after an illegal move, and set-up positions', () => {
    const pgn = `[Event "A"]

1. e4 e5 2. Nf3 Nf3 3. Bc4 (2... Nc6) *

[Event "B"]
[SetUp "1"]
[FEN "8/8/8/8/8/8/4K3/4k3 w - - 0 1"]

1. Kd3 *`
    const r = importPgn(pgn)
    expect(lines(r.tree)).toEqual(['e4 e5 Nf3'])
    expect(r.warnings).toHaveLength(2)
    expect(r.warnings[0]).toContain('Nf3')
    expect(r.warnings[1]).toContain('set-up position')
  })

  it('skips games of other variants', () => {
    const r = importPgn('[Event "Z"]\n[Variant "Crazyhouse"]\n\n1. e4 d5 *\n\n[Event "S"]\n[Variant "Standard"]\n\n1. d4 *')
    expect(lines(r.tree)).toEqual(['d4'])
    expect(r.warnings[0]).toContain('Crazyhouse')
  })

  it('accepts castling written with zeros and move numbers glued to moves', () => {
    const r = importPgn('1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.0-0 *')
    expect(lines(r.tree)).toEqual(['e4 e5 Nf3 Nc6 Bc4 Bc5 O-O'])
  })
})

describe('retired lines in PGN', () => {
  it('survive export and import', () => {
    let tree = treeFrom(['e4', 'e5', 'Nf3', 'Nc6'], ['e4', 'e5', 'Nc3'])
    tree = setRetired(tree, nodeAt(tree, ['e4', 'e5', 'Nf3']), true)
    const pgn = exportPgn({ name: 'Rep', color: 'white', tree })
    expect(pgn).toContain('[%retired]')
    const t = importPgn(pgn).tree
    expect(t.nodes[nodeAt(t, ['e4', 'e5', 'Nf3'])].retired).toBe(true)
    expect(t.nodes[nodeAt(t, ['e4', 'e5', 'Nf3', 'Nc6'])].retired).toBeUndefined()
    expect(t.nodes[nodeAt(t, ['e4', 'e5', 'Nc3'])].retired).toBeUndefined()
  })
})

describe('questions in PGN', () => {
  it('survive export and import, and never break the comment', () => {
    const q: Question = { id: 'q1', kind: 'choice', prompt: 'Why {not} [d5]?', options: ['Because } of e5', 'Tempo'], correct: [0] }
    const sq: Question = { id: 'q2', kind: 'squares', prompt: 'Outpost?', squares: ['d5'] }
    let tree = treeFrom(['e4', 'c5'])
    tree = setQuestions(tree, nodeAt(tree, ['e4', 'c5']), [q, sq])
    const pgn = exportPgn({ name: 'x', color: 'white', tree })
    // Exactly one comment: the "{" and "}" in the question text are encoded.
    expect(pgn.split('\n\n')[1].match(/[{}]/g)).toEqual(['{', '}'])
    const back = importPgn(pgn)
    expect(back.warnings).toEqual([])
    expect(back.tree.nodes[nodeAt(back.tree, ['e4', 'c5'])].questions).toEqual([q, sq])
  })
})
