// Reading Stockfish's text output (the UCI protocol). Pure functions, tested.

import { Chess } from 'chess.js'

/** Evaluation from White's point of view. */
export type Score = { cp: number } | { mate: number }

export interface EngineLine {
  /** 1 = best line. */
  rank: number
  depth: number
  score: Score
  /** Moves in UCI, e.g. ["e2e4", "e7e5"]. */
  pv: string[]
}

/**
 * Read an "info ... multipv ... score ... pv ..." line. The engine reports
 * the score for the side to move; it is turned to White's point of view here.
 * Returns null for info lines without a principal variation.
 */
export function parseInfo(line: string, whiteToMove: boolean): EngineLine | null {
  if (!line.startsWith('info ')) return null
  const words = line.split(' ')
  const at = (key: string) => words.indexOf(key)
  const pvAt = at('pv')
  const scoreAt = at('score')
  const depthAt = at('depth')
  if (pvAt < 0 || scoreAt < 0 || depthAt < 0) return null
  // "lowerbound"/"upperbound" scores are provisional; skip them.
  if (words[scoreAt + 3] === 'lowerbound' || words[scoreAt + 3] === 'upperbound') return null
  const kind = words[scoreAt + 1]
  const value = Number(words[scoreAt + 2])
  if (Number.isNaN(value)) return null
  const sign = whiteToMove ? 1 : -1
  const score: Score = kind === 'mate' ? { mate: value * sign } : { cp: value * sign }
  const multipvAt = at('multipv')
  return {
    rank: multipvAt >= 0 ? Number(words[multipvAt + 1]) : 1,
    depth: Number(words[depthAt + 1]),
    score,
    pv: words.slice(pvAt + 1).filter((w) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(w)),
  }
}

/** "+0.35", "-1.20", "#3", "#-2" (White's point of view). */
export function formatScore(score: Score): string {
  if ('mate' in score) return score.mate === 0 ? '#0' : `#${score.mate}`
  const pawns = score.cp / 100
  return (pawns > 0 ? '+' : pawns < 0 ? '−' : '') + Math.abs(pawns).toFixed(2)
}

/** Share of the eval bar for White, 0–1 (0.5 = equal). */
export function whiteShare(score: Score): number {
  if ('mate' in score) return score.mate > 0 ? 1 : score.mate < 0 ? 0 : 0.5
  // Same curve as Lichess: +1 pawn fills about 59% of the bar, +2 about 68%.
  const winChance = 2 / (1 + Math.exp(-0.00368208 * score.cp)) - 1
  return Math.min(1, Math.max(0, 0.5 + winChance / 2))
}

/**
 * The moves of a line in chess notation, with move numbers:
 * "12. Nf3 Nc6 13. Bb5" or "12... Nc6 13. Bb5". Stops at an illegal move.
 */
export function pvToSan(fen: string, pv: string[], maxMoves = 12): { text: string; sans: string[] } {
  const chess = new Chess(fen)
  const parts: string[] = []
  const sans: string[] = []
  for (const uci of pv.slice(0, maxMoves)) {
    const white = chess.turn() === 'w'
    const no = chess.moveNumber()
    let m
    try {
      m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
    } catch {
      break
    }
    sans.push(m.san)
    if (white) parts.push(`${no}. ${m.san}`)
    else parts.push(parts.length === 0 ? `${no}... ${m.san}` : m.san)
  }
  return { text: parts.join(' '), sans }
}
