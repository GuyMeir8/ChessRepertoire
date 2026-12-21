import { Fragment, useMemo, useRef, type PointerEvent, type ReactNode } from 'react'
import { retiredIds, type MoveNode, type MoveTree } from '../model/tree'

interface Props {
  tree: MoveTree
  currentId: string
  onSelect: (nodeId: string) => void
  /** Tap-and-hold or right-click on a move: open its options. */
  onMenu?: (nodeId: string) => void
}

/** How long a press must last to count as tap-and-hold. */
const HOLD_MS = 500

/** Put a space between items so long lines can wrap between moves. */
function spaced(items: ReactNode[]): ReactNode[] {
  return items.map((item, i) => (
    <Fragment key={i}>
      {i > 0 && ' '}
      {item}
    </Fragment>
  ))
}

/**
 * Shows the tree as text: main line inline, sidelines in parentheses.
 *   1. e4 e5 (1... c5 2. Nf3) 2. Nf3 Nc6
 * Explored (unsaved) moves are shown in grey italics; also-acceptable
 * alternatives get a ✓.
 */
export default function MoveTreeView({ tree, currentId, onSelect, onMenu }: Props) {
  const retired = useMemo(() => retiredIds(tree), [tree])
  // Tap-and-hold: a timer started on press, cancelled by release or by
  // moving the finger (scrolling).
  const hold = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null)

  function cancelHold() {
    if (hold.current) clearTimeout(hold.current.timer)
  }

  function pressProps(nodeId: string) {
    if (!onMenu) return { onClick: () => onSelect(nodeId) }
    return {
      onPointerDown: (e: PointerEvent) => {
        if (e.button !== 0) return
        cancelHold()
        const state = { x: e.clientX, y: e.clientY, fired: false, timer: 0 }
        state.timer = window.setTimeout(() => {
          state.fired = true
          onMenu(nodeId)
        }, HOLD_MS)
        hold.current = state
      },
      onPointerMove: (e: PointerEvent) => {
        const h = hold.current
        if (h && Math.hypot(e.clientX - h.x, e.clientY - h.y) > 10) cancelHold()
      },
      onPointerUp: cancelHold,
      onPointerCancel: cancelHold,
      onClick: () => {
        // The release after a hold is not also a tap.
        if (hold.current?.fired) return
        onSelect(nodeId)
      },
      onContextMenu: (e: { preventDefault: () => void }) => {
        e.preventDefault()
        cancelHold()
        onMenu(nodeId)
      },
    }
  }

  function moveLabel(node: MoveNode, forceNumber: boolean): string {
    const moveNo = Math.ceil(node.ply / 2)
    const isWhite = node.ply % 2 === 1
    if (isWhite) return `${moveNo}. ${node.san}`
    return forceNumber ? `${moveNo}... ${node.san}` : node.san
  }

  function renderMove(node: MoveNode, forceNumber: boolean, isMain: boolean): ReactNode {
    const classes = ['move']
    if (node.id === currentId) classes.push('current')
    if (node.explored) classes.push('explored')
    if (retired.has(node.id)) classes.push('retired')
    if (!isMain && node.alsoAcceptable) classes.push('alt')
    return (
      <span key={node.id} className={classes.join(' ')} {...pressProps(node.id)}>
        {moveLabel(node, forceNumber)}
        {!isMain && node.alsoAcceptable && <span className="alt-mark" title="Also acceptable">✓</span>}
        {node.questions?.length ? (
          <span className="question-mark" title={`${node.questions.length} question${node.questions.length === 1 ? '' : 's'}`}>
            Q
          </span>
        ) : null}
      </span>
    )
  }

  /** A move followed by its comment, if any. */
  function renderMoveWithComment(node: MoveNode, forceNumber: boolean, isMain: boolean): ReactNode[] {
    const out = [renderMove(node, forceNumber, isMain)]
    if (node.comment) {
      out.push(
        <span key={'c' + node.id} className="comment" {...pressProps(node.id)}>
          {node.comment}
        </span>,
      )
    }
    return out
  }

  /**
   * The continuation below `parent`: its main child, then each sideline
   * in parentheses, then the rest of the main line.
   */
  function renderLine(parent: MoveNode, forceNumber: boolean): ReactNode[] {
    const out: ReactNode[] = []
    let node = parent
    let needNumber = forceNumber
    while (node.children.length > 0) {
      const [mainId, ...sideIds] = node.children
      const main = tree.nodes[mainId]
      out.push(...renderMoveWithComment(main, needNumber, true))
      for (const sideId of sideIds) {
        const side = tree.nodes[sideId]
        out.push(
          <span key={'v' + sideId} className="variation">
            ({spaced([...renderMoveWithComment(side, true, false), ...renderLine(side, false)])})
          </span>,
        )
      }
      // After a sideline or comment, Black's next move needs its number again ("2... Nc6").
      needNumber = sideIds.length > 0 || !!main.comment
      node = main
    }
    return out
  }

  const root = tree.nodes[tree.rootId]
  return (
    <div className="move-tree">
      {root.comment && <div className="comment root-comment">{root.comment}</div>}
      {root.children.length === 0 ? (
        <span className="hint">Make a move on the board to start.</span>
      ) : (
        spaced(renderLine(root, true))
      )}
    </div>
  )
}
