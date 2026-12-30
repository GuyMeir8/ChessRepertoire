import { Fragment, useLayoutEffect, useMemo, useRef, type PointerEvent, type ReactNode } from 'react'
import { branchPoints, isMainChild, pathTo, retiredIds, type MoveNode, type MoveTree } from '../model/tree'

interface Props {
  tree: MoveTree
  currentId: string
  /** The line being looked at: node ids from the start position to its end. */
  line: string[]
  /** Show every line, as an indented outline, instead of only `line`. */
  showAll: boolean
  /** The position that was opened from training: its move stands out, to find the way back to it. */
  originId?: string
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
 * Shows the moves in one of two ways:
 * - only the current line, with "+1" where other moves branch off and buttons
 *   for the next move. It scrolls inside its own box, so what is below it
 *   (engine, explorer) stays in place however long the line is;
 * - every line, as an outline: each sideline on its own indented row under the
 *   move it is an alternative to.
 * Only the current move's comment is written out; other moves with a comment
 * get a "C" mark. Explored (unsaved) moves are shown in grey italics; also-acceptable
 * alternatives get a ✓.
 */
export default function MoveTreeView({ tree, currentId, line, showAll, originId, onSelect, onMenu }: Props) {
  const retired = useMemo(() => retiredIds(tree), [tree])
  /** Where the current line goes into a sideline: outlined. */
  const branched = useMemo(() => new Set(branchPoints(tree, line)), [tree, line])
  /** The moves leading to the position opened from training. */
  const toOrigin = useMemo(() => new Set(originId && tree.nodes[originId] ? pathTo(tree, originId) : []), [tree, originId])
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
    if (branched.has(node.id)) classes.push('branched')
    if (node.id === originId) classes.push('origin')
    const title = [node.id === originId && 'The position you opened', branched.has(node.id) && 'Here you left the main line'].filter(Boolean).join(' · ')
    return (
      <span
        key={node.id}
        className={classes.join(' ')}
        title={title || undefined}
        {...pressProps(node.id)}
      >
        {moveLabel(node, forceNumber)}
        {!isMain && node.alsoAcceptable && <span className="alt-mark" title="Also acceptable">✓</span>}
        {node.questions?.length ? (
          <span className="question-mark" title={`${node.questions.length} question${node.questions.length === 1 ? '' : 's'}`}>
            Q
          </span>
        ) : null}
        {node.comment && node.id !== currentId && (
          <span className="question-mark comment-mark" title={node.comment}>
            C
          </span>
        )}
      </span>
    )
  }

  /** A move, followed by its comment if it is the current move. */
  function renderMoveWithComment(node: MoveNode, forceNumber: boolean, isMain: boolean): ReactNode[] {
    const out = [renderMove(node, forceNumber, isMain)]
    if (node.comment && node.id === currentId) {
      out.push(
        <span key={'c' + node.id} className="comment" {...pressProps(node.id)}>
          {node.comment}
        </span>,
      )
    }
    return out
  }

  /**
   * "+1" after the position `line[i]`: other moves are possible there besides
   * the next one on the line. On that position the buttons below offer them.
   */
  function renderBranchMark(i: number): ReactNode[] {
    const id = line[i]
    const others = tree.nodes[id].children.filter((c) => c !== line[i + 1]).map((c) => moveLabel(tree.nodes[c], true))
    if (!others.length) return []
    return [
      <button
        key={'b' + id}
        className="branch-mark"
        title={`Other moves here: ${others.join(', ')}`}
        aria-label={`Go to the branch: ${others.join(', ')}`}
        onClick={() => onSelect(id)}
      >
        +{others.length}
      </button>,
    ]
  }

  /** Only the current line, marking where other moves branch off. */
  function renderLine(): ReactNode[] {
    const out: ReactNode[] = renderBranchMark(0)
    let needNumber = true
    line.forEach((id, i) => {
      if (i === 0) return
      const [move, ...comment] = renderMoveWithComment(tree.nodes[id], needNumber, isMainChild(tree, id))
      const mark = renderBranchMark(i)
      out.push(move, ...mark, ...comment)
      needNumber = mark.length > 0 || comment.length > 0
    })
    return out
  }

  /** Everything after `parent`: its main line, with each sideline on an indented row of its own. */
  function renderOutline(parent: MoveNode, forceNumber: boolean): ReactNode[] {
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
          <div key={'v' + sideId} className="outline-branch">
            {spaced([...renderMoveWithComment(side, true, false), ...renderOutline(side, !!side.comment && sideId === currentId)])}
          </div>,
        )
      }
      // After a sideline or comment, Black's next move needs its number again ("2... Nc6").
      needNumber = sideIds.length > 0 || (!!main.comment && mainId === currentId)
      node = main
    }
    return out
  }

  // Keep the current move in view.
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const move = el.querySelector<HTMLElement>('.move.current')
    if (showAll) {
      // The page scrolls. Not on a phone, where that would move the board away.
      if (window.matchMedia('(min-width: 801px)').matches) move?.scrollIntoView({ block: 'nearest' })
      return
    }
    if (!move) {
      el.scrollTop = 0
      return
    }
    // Only the box scrolls: leave one row above the move, for context.
    const top = move.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop
    const row = move.offsetHeight
    if (top - row < el.scrollTop || top + 2 * row > el.scrollTop + el.clientHeight) el.scrollTop = top - 1.5 * row
  }, [currentId, line, showAll])

  const root = tree.nodes[tree.rootId]
  if (root.children.length === 0) {
    return (
      <div className="move-tree">
        {root.comment && <div className="comment root-comment">{root.comment}</div>}
        <span className="hint">Make a move on the board to start.</span>
      </div>
    )
  }
  const nextIds = tree.nodes[currentId].children
  const nextOnThisLine = line[line.indexOf(currentId) + 1]
  return (
    <div className={showAll ? 'move-tree' : 'move-tree one-line'}>
      <div className="moves" ref={box}>
        {root.comment &&
          (currentId === root.id ? (
            <div className="comment root-comment">{root.comment}</div>
          ) : (
            <span className="move" onClick={() => onSelect(root.id)}>
              Start
              <span className="question-mark comment-mark" title={root.comment}>
                C
              </span>
            </span>
          ))}
        {spaced(showAll ? renderOutline(root, true) : renderLine())}
      </div>
      {!showAll && (
        <div className="next-moves">
          <span className="hint small">{nextIds.length === 0 ? 'End of this line' : nextIds.length > 1 ? 'Choose:' : 'Next:'}</span>
          {nextIds.map((id) => {
            const classes = ['next-move']
            if (nextIds.length > 1 && id === nextOnThisLine) classes.push('on-line')
            // At a choice, the move that leads back to the position opened from training.
            if (id === originId || (nextIds.length > 1 && toOrigin.has(id))) classes.push('origin')
            if (retired.has(id)) classes.push('retired')
            if (tree.nodes[id].explored) classes.push('explored')
            return (
              <button key={id} className={classes.join(' ')} {...pressProps(id)}>
                {moveLabel(tree.nodes[id], true)}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
