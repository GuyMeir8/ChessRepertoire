// Training cards derived from a repertoire tree (SPEC §2, §5).
//
// A move card is one position (by position key) where it is the repertoire
// side's turn and the repertoire has a move there. Transpositions (several
// nodes reaching the same position) share one card.
//
// A question card is one custom question attached to a move (SPEC §6).

import type { RepColor } from './db'
import { positionKey, retiredIds, subtreeIds, type MoveNode, type MoveTree, type Question } from './tree'

export interface MoveCard {
  kind: 'move'
  /** `${fileId}|${positionKey}` — stable as long as the position exists. */
  cardId: string
  posKey: string
  fen: string
  /** Tree nodes that reach this position (transpositions). Shallowest first. */
  nodeIds: string[]
  /** The repertoire's moves here, as UCI. Usually one; if more, all are equally right. */
  moves: string[]
  /** Shortest ply at which this position appears (for ordering new cards). */
  ply: number
}

export interface QuestionCard {
  kind: 'question'
  /** `${fileId}|q|${questionId}` */
  cardId: string
  question: Question
  /** The node the question is attached to (one node; a list to match move cards). */
  nodeIds: [string]
  ply: number
}

export type Card = MoveCard | QuestionCard

export function questionCardId(fileId: string, questionId: string): string {
  return `${fileId}|q|${questionId}`
}

/** Side to move in a FEN. */
export function sideToMove(fen: string): 'white' | 'black' {
  return fen.split(' ')[1] === 'b' ? 'black' : 'white'
}

/** Is it the repertoire side's turn in this position? */
export function isRepertoireTurn(fen: string, color: RepColor): boolean {
  return color === 'both' || sideToMove(fen) === color
}

export function cardIdFor(fileId: string, fen: string): string {
  return `${fileId}|${positionKey(fen)}`
}

/**
 * All cards in a (saved) tree: move cards, then question cards. Explored
 * moves and retired lines are ignored. With `scopeNodeId`, only positions at or below that node.
 */
export function deriveCards(fileId: string, tree: MoveTree, color: RepColor, scopeNodeId?: string | null): Card[] {
  const inScope = scopeNodeId ? new Set(subtreeIds(tree, scopeNodeId)) : null
  const byKey = new Map<string, MoveCard>()
  const retired = retiredIds(tree)

  const questions: QuestionCard[] = []

  const nodes = Object.values(tree.nodes).sort((a, b) => a.ply - b.ply)
  for (const node of nodes) {
    if (node.explored || retired.has(node.id)) continue
    if (inScope && !inScope.has(node.id)) continue
    for (const q of node.questions ?? []) {
      questions.push({ kind: 'question', cardId: questionCardId(fileId, q.id), question: q, nodeIds: [node.id], ply: node.ply })
    }
    if (!isRepertoireTurn(node.fen, color)) continue
    const children = node.children.map((id) => tree.nodes[id]).filter((c): c is MoveNode => !!c && !c.explored && !retired.has(c.id))
    if (children.length === 0) continue

    const key = positionKey(node.fen)
    let card = byKey.get(key)
    if (!card) {
      card = {
        kind: 'move',
        cardId: `${fileId}|${key}`,
        posKey: key,
        fen: node.fen,
        nodeIds: [],
        moves: [],
        ply: node.ply,
      }
      byKey.set(key, card)
    }
    card.nodeIds.push(node.id)
    for (const c of children) {
      if (!card.moves.includes(c.uci)) card.moves.push(c.uci)
    }
  }
  return [...byKey.values(), ...questions]
}

/** Only the move cards. */
export function moveCards(cards: Card[]): MoveCard[] {
  return cards.filter((c): c is MoveCard => c.kind === 'move')
}

/** Is this one of the repertoire's moves? */
export function checkAnswer(card: MoveCard, uci: string): boolean {
  return card.moves.includes(uci)
}

/** Answer to a question: option indexes (choice) or squares (squares). */
export function checkQuestion(q: Question, answer: (number | string)[]): boolean {
  const expected: (number | string)[] = q.kind === 'choice' ? q.correct : q.squares
  const given = new Set(answer)
  return given.size === expected.length && expected.every((x) => given.has(x))
}

/** The correct answer in words, e.g. "e3, g5" or "Nf3 controls d4". */
export function questionAnswerText(q: Question): string {
  return q.kind === 'choice' ? q.correct.map((i) => q.options[i]).join(' / ') : q.squares.join(', ')
}
