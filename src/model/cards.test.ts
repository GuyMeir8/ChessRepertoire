import { describe, expect, it } from 'vitest'
import { checkAnswer, checkQuestion, deriveCards as deriveAll, moveCards, type QuestionCard } from './cards'
import { retiredFrom, setAlsoAcceptable, setQuestions, setRetired, type Question } from './tree'
import { addLine, nodeAt, treeFrom } from '../test/treeHelpers'

const deriveCards = (...args: Parameters<typeof deriveAll>) => moveCards(deriveAll(...args))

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

describe('question cards', () => {
  const choice: Question = { id: 'q1', kind: 'choice', prompt: 'Plan?', options: ['Kingside attack', 'Minority attack', 'd5 break'], correct: [1, 2] }
  const squares: Question = { id: 'q2', kind: 'squares', prompt: 'Best squares for the bishop?', squares: ['e3', 'g5'] }

  it('makes one card per question, attached to its move', () => {
    let tree = treeFrom(['d4', 'd5', 'c4'])
    const d5 = nodeAt(tree, ['d4', 'd5'])
    tree = setQuestions(tree, d5, [choice, squares])
    const qs = deriveAll('f1', tree, 'white').filter((c): c is QuestionCard => c.kind === 'question')
    expect(qs.map((c) => c.cardId)).toEqual(['f1|q|q1', 'f1|q|q2'])
    expect(qs[0].nodeIds).toEqual([d5])
    expect(qs[0].ply).toBe(2)
  })

  it('needs exactly the correct answers', () => {
    expect(checkQuestion(choice, [2, 1])).toBe(true)
    expect(checkQuestion(choice, [1])).toBe(false)
    expect(checkQuestion(choice, [0, 1, 2])).toBe(false)
    expect(checkQuestion(squares, ['g5', 'e3'])).toBe(true)
    expect(checkQuestion(squares, ['e3'])).toBe(false)
  })
})

describe('retired lines', () => {
  it('are not trained, and the next move still trained becomes the main one', () => {
    // White: 1.e4 e5 2.Nf3 Nc6 3.Bb5 (retired from 2.Nf3), new choice 2.Nc3.
    let tree = treeFrom(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], ['e4', 'e5', 'Nc3', 'Nf6', 'f4'])
    tree = setRetired(tree, nodeAt(tree, ['e4', 'e5', 'Nf3']), true)
    const cards = deriveCards('f1', tree, 'white')
    // Start, after 1...e5 (now Nc3), after 2...Nf6. Not after 2...Nc6.
    expect(cards).toHaveLength(3)
    expect(cards.find((c) => c.ply === 2)!.mainMoves).toEqual(['b1c3'])
    expect(cards.find((c) => c.ply === 2)!.acceptedMoves).toEqual(['b1c3'])
    expect(retiredFrom(tree, nodeAt(tree, ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']))).toBe(nodeAt(tree, ['e4', 'e5', 'Nf3']))
  })

  it('come back when brought back', () => {
    let tree = treeFrom(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], ['e4', 'e5', 'Nc3'])
    const nf3 = nodeAt(tree, ['e4', 'e5', 'Nf3'])
    tree = setRetired(setRetired(tree, nf3, true), nf3, false)
    expect(deriveCards('f1', tree, 'white')).toHaveLength(3)
    expect(tree.nodes[nf3].retired).toBeUndefined()
  })

  it('keep questions in them from being asked', () => {
    let tree = treeFrom(['e4', 'e5', 'Nf3'])
    const q: Question = { id: 'q1', kind: 'squares', prompt: 'Weak square?', squares: ['d5'] }
    tree = setQuestions(tree, nodeAt(tree, ['e4', 'e5', 'Nf3']), [q])
    tree = setRetired(tree, nodeAt(tree, ['e4', 'e5']), true)
    expect(deriveAll('f1', tree, 'white').filter((c) => c.kind === 'question')).toHaveLength(0)
  })
})
