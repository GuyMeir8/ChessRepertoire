import { createElement, useEffect, useRef, useState } from 'react'
import { Chessground } from '@lichess-org/chessground'
import type { Api } from '@lichess-org/chessground/api'
import type { Key } from '@lichess-org/chessground/types'
import type { DrawShape } from '@lichess-org/chessground/draw'
import { Chess, type Square } from 'chess.js'
import '@lichess-org/chessground/assets/chessground.base.css'
import '@lichess-org/chessground/assets/chessground.brown.css'
import '@lichess-org/chessground/assets/chessground.cburnett.css'
import BoardResizeHandle from './BoardResizeHandle'
import { parseShape, toggleShape, type Brush } from '../model/shapes'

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
  /** Drawings for this position, e.g. ["Ge2e4", "Rd4"]. */
  shapes?: string[]
  /** Called with the new drawings. Leave out to make drawing impossible. */
  onShapesChange?: (shapes: string[]) => void
  /** Draw mode: taps and drags draw instead of moving pieces (for touch screens). */
  drawMode?: boolean
  /** Color for new drawings (right-click with Shift/Alt still picks red/blue/yellow). */
  brush?: Brush
  /** False = pieces cannot be moved (e.g. while training replays moves). */
  interactive?: boolean
  /** Change this number to put the pieces back to `fen` (undo a rejected move). */
  resetKey?: number
  /** Square taps (e.g. answering a square question). Use with interactive=false. */
  onSquareClick?: (square: string) => void
  /** Hint arrows that are shown but not part of the drawings (e.g. the engine's best move), as UCI. */
  hints?: string[]
  /** Show the corner grip that changes the board size (the main board, not small ones in dialogs). */
  resizable?: boolean
}

const NO_HINTS: string[] = []

function hintShapes(hints: string[]): DrawShape[] {
  return hints.map((u) => ({ orig: u.slice(0, 2) as Key, dest: u.slice(2, 4) as Key, brush: 'paleBlue' }))
}

function toDrawShapes(shapes: string[]): DrawShape[] {
  return shapes.flatMap((s) => {
    const p = parseShape(s)
    return p ? [{ orig: p.orig as Key, dest: p.dest as Key | undefined, brush: p.brush }] : []
  })
}

/** Lichess convention: right-click + Shift/Ctrl = red, + Alt = blue, both = yellow. */
function brushFromModifiers(e: PointerEvent, fallback: Brush): Brush {
  if (e.button !== 2) return fallback
  const a = e.shiftKey || e.ctrlKey
  const b = e.altKey || e.metaKey
  if (a && b) return 'yellow'
  if (a) return 'red'
  if (b) return 'blue'
  return fallback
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

export default function Board({
  fen,
  orientation,
  lastMove,
  onMove,
  shapes = [],
  onShapesChange,
  drawMode = false,
  brush = 'green',
  interactive = true,
  resetKey = 0,
  onSquareClick,
  hints = NO_HINTS,
  resizable = false,
}: Props) {
  const wrap = useRef<HTMLDivElement>(null)
  const el = useRef<HTMLDivElement>(null)
  const api = useRef<Api | null>(null)
  const [pendingPromotion, setPendingPromotion] = useState<{ from: Square; to: Square } | null>(null)

  // Keep the latest callback without re-creating the board.
  const onMoveRef = useRef(onMove)
  onMoveRef.current = onMove
  const fenRef = useRef(fen)
  fenRef.current = fen
  const shapesRef = useRef(shapes)
  shapesRef.current = shapes
  const hintsRef = useRef(hints)
  hintsRef.current = hints
  const onShapesChangeRef = useRef(onShapesChange)
  onShapesChangeRef.current = onShapesChange
  const drawModeRef = useRef(drawMode)
  drawModeRef.current = drawMode
  const brushRef = useRef(brush)
  brushRef.current = brush
  const onSquareClickRef = useRef(onSquareClick)
  onSquareClickRef.current = onSquareClick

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
      // Drawing input is handled below, not by chessground: its own drawing
      // erases everything on a left click, which would lose annotations.
      // Shapes are shown through setAutoShapes.
      drawable: { enabled: false, visible: true },
    })
    return () => api.current?.destroy()
  }, [])

  // Drawing: right-click drag (mouse), or any drag/tap in draw mode (touch).
  // Same square = circle it; different square = arrow. Repeating removes it.
  useEffect(() => {
    const node = wrap.current
    if (!node) return
    let start: { key: string; brush: Brush } | null = null

    const keyAt = (e: PointerEvent) => api.current?.getKeyAtDomPos([e.clientX, e.clientY])

    const showPreview = (dest?: string) => {
      const preview: DrawShape[] =
        start && dest ? [{ orig: start.key as Key, dest: dest === start.key ? undefined : (dest as Key), brush: start.brush }] : []
      api.current?.setAutoShapes([...hintShapes(hintsRef.current), ...toDrawShapes(shapesRef.current), ...preview])
    }

    function onDown(e: PointerEvent) {
      // The resize grip lies over the corner square: not a tap on that square.
      if ((e.target as Element).closest('.board-resize')) return
      if (onSquareClickRef.current && e.button === 0 && !drawModeRef.current) {
        const key = keyAt(e)
        if (key) {
          e.preventDefault()
          onSquareClickRef.current(key)
        }
        return
      }
      const wantsDraw = e.button === 2 || (drawModeRef.current && e.button === 0)
      if (!wantsDraw || !onShapesChangeRef.current) return
      const key = keyAt(e)
      if (!key) return
      start = { key, brush: brushFromModifiers(e, brushRef.current) }
      try {
        // Keep receiving the pointer even if it leaves the board.
        node!.setPointerCapture(e.pointerId)
      } catch {
        // Not possible for some pointers; drawing still works on the board.
      }
      e.preventDefault()
      showPreview(key)
    }
    function onMove(e: PointerEvent) {
      if (start) showPreview(keyAt(e))
    }
    function onUp(e: PointerEvent) {
      if (!start) return
      const dest = keyAt(e)
      const s = start
      start = null
      if (dest && onShapesChangeRef.current) {
        onShapesChangeRef.current(toggleShape(shapesRef.current, s.key, dest === s.key ? undefined : dest, s.brush))
      } else {
        showPreview()
      }
    }
    function onCancel() {
      start = null
      showPreview()
    }
    const noMenu = (e: Event) => e.preventDefault()

    node.addEventListener('pointerdown', onDown, true)
    node.addEventListener('pointermove', onMove)
    node.addEventListener('pointerup', onUp)
    node.addEventListener('pointercancel', onCancel)
    node.addEventListener('contextmenu', noMenu)
    return () => {
      node.removeEventListener('pointerdown', onDown, true)
      node.removeEventListener('pointermove', onMove)
      node.removeEventListener('pointerup', onUp)
      node.removeEventListener('pointercancel', onCancel)
      node.removeEventListener('contextmenu', noMenu)
    }
  }, [])

  // Show the current drawings (and hint arrows underneath).
  useEffect(() => {
    api.current?.setAutoShapes([...hintShapes(hints), ...toDrawShapes(shapes)])
  }, [shapes, hints])

  // In draw mode the pieces cannot be moved.
  useEffect(() => {
    api.current?.set({ viewOnly: drawMode })
  }, [drawMode])

  // Sync the board whenever the position or orientation changes.
  useEffect(() => {
    const chess = new Chess(fen)
    const turn: Color = chess.turn() === 'w' ? 'white' : 'black'
    // A promotion being chosen belongs to the position that was left.
    setPendingPromotion(null)
    api.current?.set({
      fen,
      orientation,
      turnColor: turn,
      check: chess.isCheck(),
      lastMove: lastMove ? [lastMove.slice(0, 2) as Key, lastMove.slice(2, 4) as Key] : undefined,
      movable: interactive ? { color: turn, dests: legalDests(chess) } : { color: undefined, dests: new Map() },
    })
  }, [fen, orientation, lastMove, interactive, resetKey])

  function choosePromotion(piece: PromotionPiece | null) {
    const p = pendingPromotion
    setPendingPromotion(null)
    if (p && piece) play(p.from, p.to, piece)
    // Cancelled: put the pawn back.
    else api.current?.set({ fen: fenRef.current })
  }

  const promoColor = new Chess(fen).turn() === 'w' ? 'white' : 'black'

  return (
    <div ref={wrap} className={'board-wrap' + (drawMode ? ' draw-mode' : '') + (onSquareClick ? ' square-pick' : '')}>
      <div ref={el} className="board" />
      {resizable && <BoardResizeHandle />}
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
