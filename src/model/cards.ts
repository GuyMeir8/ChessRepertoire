// Training cards derived from a repertoire tree (SPEC §2, §5).
//
// A move card is one position (by position key) where it is the repertoire
// side's turn and the repertoire has a move there. Transpositions (several
// nodes reaching the same position) share one card.

import type { RepColor } from './db'
import { positionKey, subtreeIds, type MoveNode, type MoveTree } from './tree'

export interface MoveCard {
  /** `${fileId}|${positionKey}` — stable as long as the position exists. */
  cardId: string
  posKey: string
  fen: string
  /** Tree nodes that reach this position (transpositions). Shallowest first. */
  nodeIds: string[]
  /** Repertoire choice(s) here, as UCI. Usually one. */
  mainMoves: string[]
  /** Every move accepted as correct: main moves + also-acceptable ones. */
  acceptedMoves: string[]
  /** Shortest ply at which this position appears (for ordering new cards). */
  ply: number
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
 * All move cards in a (saved) tree. Explored nodes are ignored.
 * With `scopeNodeId`, only positions at or below that node.
 */
export function deriveCards(fileId: string, tree: MoveTree, color: RepColor, scopeNodeId?: string | null): MoveCard[] {
  const inScope = scopeNodeId ? new Set(subtreeIds(tree, scopeNodeId)) : null
  const byKey = new Map<string, MoveCard>()

  const nodes = Object.values(tree.nodes).sort((a, b) => a.ply - b.ply)
  for (const node of nodes) {
    if (node.explored) continue
    if (inScope && !inScope.has(node.id)) continue
    if (!isRepertoireTurn(node.fen, color)) continue
    const children = node.children.map((id) => tree.nodes[id]).filter((c): c is MoveNode => !!c && !c.explored)
    if (children.length === 0) continue

    const key = positionKey(node.fen)
    let card = byKey.get(key)
    if (!card) {
      card = {
        cardId: `${fileId}|${key}`,
        posKey: key,
        fen: node.fen,
        nodeIds: [],
        mainMoves: [],
        acceptedMoves: [],
        ply: node.ply,
      }
      byKey.set(key, card)
    }
    card.nodeIds.push(node.id)
    const main = children[0].uci
    if (!card.mainMoves.includes(main)) card.mainMoves.push(main)
    for (const c of children) {
      if ((c === children[0] || c.alsoAcceptable) && !card.acceptedMoves.includes(c.uci)) {
        card.acceptedMoves.push(c.uci)
      }
    }
  }
  return [...byKey.values()]
}

/** How a played move compares with the card. */
export type AnswerResult = 'correct' | 'alternative' | 'wrong'

export function checkAnswer(card: MoveCard, uci: string): AnswerResult {
  if (card.mainMoves.includes(uci)) return 'correct'
  if (card.acceptedMoves.includes(uci)) return 'alternative'
  return 'wrong'
}
