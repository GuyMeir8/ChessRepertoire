import { describe, expect, it } from 'vitest'
import { checkAnswer, deriveCards } from './cards'
import { setAlsoAcceptable } from './tree'
import { addLine, nodeAt, treeFrom } from '../test/treeHelpers'

describe('deriveCards', () => {
  it('makes a card for each position where it is the repertoire side to move', () => {
    // White repertoire: 1.e4 e5 2.Nf3 Nc6 3.Bb5, and 1...c5 2.Nf3
    const tree = treeFrom(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], ['e4', 'c5', 'Nf3'])
    const cards = deriveCards('f1', tree, 'white')
    // Positions with White to move and a repertoire move: start, after 1...e5,
    // after 2...Nc6, after 1...c5.
    expect(cards).toHaveLength(4)
    expect(cards[0].mainMoves).toEqual(['e2e4'])
    expect(cards[0].ply).toBe(0)
  })

  it('makes cards for Black positions in a Black repertoire', () => {
    const tree = treeFrom(['e4', 'c6', 'd4', 'd5'], ['d4', 'd5'])
    const cards = deriveCards('f1', tree, 'black')
    // After 1.e4 (c6), after 1.e4 c6 2.d4 (d5), after 1.d4 (d5).
    expect(cards.map((c) => c.mainMoves[0]).sort()).toEqual(['c7c6', 'd7d5', 'd7d5'])
  })

  it('merges transpositions into one card', () => {
    // 1.Nf3 d5 2.d4 and 1.d4 d5 2.Nf3 reach the same position (Black to move).
    const tree = treeFrom(['Nf3', 'd5', 'd4', 'Nf6'], ['d4', 'd5', 'Nf3', 'Nf6'])
    const cards = deriveCards('f1', tree, 'black')
    const merged = cards.find((c) => c.nodeIds.length === 2)
    expect(merged).toBeDefined()
    expect(merged!.mainMoves).toEqual(['g8f6'])
  })

  it('accepts also-acceptable moves but not plain sidelines', () => {
    let tree = treeFrom(['e4', 'e5', 'Nf3'], ['e4', 'e5', 'Nc3'], ['e4', 'e5', 'Bc4'])
    tree = setAlsoAcceptable(tree, nodeAt(tree, ['e4', 'e5', 'Nc3']), true)
    const card = deriveCards('f1', tree, 'white').find((c) => c.ply === 2)!
    expect(card.mainMoves).toEqual(['g1f3'])
    expect(card.acceptedMoves.sort()).toEqual(['b1c3', 'g1f3'])
    expect(checkAnswer(card, 'g1f3')).toBe('correct')
    expect(checkAnswer(card, 'b1c3')).toBe('alternative')
    expect(checkAnswer(card, 'f1c4')).toBe('wrong')
  })

  it('ignores explored (unsaved) moves', () => {
    const tree = addLine(treeFrom(['e4', 'e5']), ['e4', 'e5', 'Nf3'], true).tree
    // After 1...e5 the only move is explored, so no card there.
    expect(deriveCards('f1', tree, 'white')).toHaveLength(1)
  })

  it('limits cards to a scope', () => {
    const tree = treeFrom(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], ['d4', 'd5', 'c4'])
    const scope = nodeAt(tree, ['e4'])
    const cards = deriveCards('f1', tree, 'white', scope)
    expect(cards.map((c) => c.mainMoves[0]).sort()).toEqual(['f1b5', 'g1f3'])
  })

  it('treats every position as a card in a Both repertoire', () => {
    const tree = treeFrom(['e4', 'e5', 'Nf3'])
    expect(deriveCards('f1', tree, 'both')).toHaveLength(3)
  })
})
