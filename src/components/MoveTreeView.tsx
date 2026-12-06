import type { ReactNode } from 'react'
import type { MoveNode, MoveTree } from '../model/tree'

interface Props {
  tree: MoveTree
  currentId: string
  onSelect: (nodeId: string) => void
}

/**
 * Shows the tree as text: main line inline, sidelines in parentheses.
 *   1. e4 e5 (1... c5 2. Nf3) 2. Nf3 Nc6
 */
export default function MoveTreeView({ tree, currentId, onSelect }: Props) {
  function moveLabel(node: MoveNode, forceNumber: boolean): string {
    const moveNo = Math.ceil(node.ply / 2)
    const isWhite = node.ply % 2 === 1
    if (isWhite) return `${moveNo}. ${node.san}`
    return forceNumber ? `${moveNo}... ${node.san}` : node.san
  }

  function renderMove(node: MoveNode, forceNumber: boolean): ReactNode {
    // The trailing space lets long lines wrap between moves.
    return (
      <span key={node.id}>
        <span
          className={'move' + (node.id === currentId ? ' current' : '')}
          onClick={() => onSelect(node.id)}
        >
          {moveLabel(node, forceNumber)}
        </span>{' '}
      </span>
    )
  }

  /**
   * Render the continuation below `parent`: its main child, then each sideline
   * in parentheses, then the rest of the main line.
   */
  function renderLine(parent: MoveNode, forceNumber: boolean): ReactNode[] {
    const out: ReactNode[] = []
    let node = parent
    let needNumber = forceNumber
    while (node.children.length > 0) {
      const [mainId, ...sideIds] = node.children
      const main = tree.nodes[mainId]
      out.push(renderMove(main, needNumber))
      for (const sideId of sideIds) {
        const side = tree.nodes[sideId]
        out.push(
          <span key={'v' + sideId}>
            <span className="variation">
              ({renderMove(side, true)}
              {renderLine(side, false)})
            </span>{' '}
          </span>,
        )
      }
      // After a sideline, Black's next move needs its number again ("2... Nc6").
      needNumber = sideIds.length > 0
      node = main
    }
    return out
  }

  const root = tree.nodes[tree.rootId]
  return (
    <div className="move-tree">
      {root.children.length === 0 ? (
        <span className="hint">Make a move on the board to start.</span>
      ) : (
        renderLine(root, true)
      )}
    </div>
  )
}
