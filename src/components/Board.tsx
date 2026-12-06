import { createElement, useEffect, useRef, useState } from 'react'
import { Chessground } from '@lichess-org/chessground'
import type { Api } from '@lichess-org/chessground/api'
import type { Key } from '@lichess-org/chessground/types'
import { Chess, type Square } from 'chess.js'
import '@lichess-org/chessground/assets/chessground.base.css'
import '@lichess-org/chessground/assets/chessground.brown.css'
import '@lichess-org/chessground/assets/chessground.cburnett.css'

type Color = 'white' | 'black'
type PromotionPiece = 'q' | 'r' | 'b' | 'n'

export interface PlayedMove {
  san: string
  uci: string
  fen: string
}

interface Props {
  fen: string
  orientation: Color
  /** UCI of the move that led to this position, to highlight it. */
  lastMove?: string
  onMove: (move: PlayedMove) => void
}

/** Legal destinations for every piece of the side to move, in chessground's format. */
function legalDests(chess: Chess): Map<Key, Key[]> {
  const dests = new Map<Key, Key[]>()
  for (const m of chess.moves({ verbose: true })) {
    const list = dests.get(m.from as Key) ?? []
    if (!list.includes(m.to as Key)) list.push(m.to as Key)
    dests.set(m.from as Key, list)
  }
  return dests
}

export default function Board({ fen, orientation, lastMove, onMove }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const api = useRef<Api | null>(null)
  const [pendingPromotion, setPendingPromotion] = useState<{ from: Square; to: Square } | null>(null)

  // Keep the latest callback without re-creating the board.
  const onMoveRef = useRef(onMove)
  onMoveRef.current = onMove
  const fenRef = useRef(fen)
  fenRef.current = fen

  function play(from: Square, to: Square, promotion?: PromotionPiece) {
    const chess = new Chess(fenRef.current)
    const result = chess.move({ from, to, promotion })
    onMoveRef.current({
      san: result.san,
      uci: from + to + (result.promotion ?? ''),
      fen: chess.fen(),
    })
  }

  // Create the board once.
  useEffect(() => {
    if (!el.current) return
    api.current = Chessground(el.current, {
      movable: {
        free: false,
        showDests: true,
        events: {
          after: (orig, dest) => {
            const chess = new Chess(fenRef.current)
            const piece = chess.get(orig as Square)
            const lastRank = dest[1] === '8' || dest[1] === '1'
            if (piece?.type === 'p' && lastRank) {
              setPendingPromotion({ from: orig as Square, to: dest as Square })
            } else {
              play(orig as Square, dest as Square)
            }
          },
        },
      },
      draggable: { showGhost: true },
    })
    return () => api.current?.destroy()
  }, [])

  // Sync the board whenever the position or orientation changes.
  useEffect(() => {
    const chess = new Chess(fen)
    const turn: Color = chess.turn() === 'w' ? 'white' : 'black'
    api.current?.set({
      fen,
      orientation,
      turnColor: turn,
      check: chess.isCheck(),
      lastMove: lastMove ? [lastMove.slice(0, 2) as Key, lastMove.slice(2, 4) as Key] : undefined,
      movable: { color: turn, dests: legalDests(chess) },
    })
  }, [fen, orientation, lastMove])

  function choosePromotion(piece: PromotionPiece | null) {
    const p = pendingPromotion
    setPendingPromotion(null)
    if (p && piece) play(p.from, p.to, piece)
    // Cancelled: put the pawn back.
    else api.current?.set({ fen: fenRef.current })
  }

  const promoColor = new Chess(fen).turn() === 'w' ? 'white' : 'black'

  return (
    <div className="board-wrap">
      <div ref={el} className="board" />
      {pendingPromotion && (
        <div className="promotion" onClick={() => choosePromotion(null)}>
          {/* "cg-wrap" so chessground's piece images apply to the <piece> elements. */}
          <div className="promotion-choices cg-wrap" onClick={(e) => e.stopPropagation()}>
            {(['q', 'r', 'b', 'n'] as const).map((p) => {
              const role = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' }[p]
              return (
                <button key={p} onClick={() => choosePromotion(p)} aria-label={`Promote to ${role}`}>
                  {createElement('piece', { className: `${promoColor} ${role}` })}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
