import { useCallback, useEffect, useState } from 'react'
import Board, { type PlayedMove } from './components/Board'
import MoveTreeView from './components/MoveTreeView'
import { addMove, createTree, type MoveTree } from './model/tree'

function App() {
  const [tree, setTree] = useState<MoveTree>(() => createTree())
  const [currentId, setCurrentId] = useState(tree.rootId)
  const [orientation, setOrientation] = useState<'white' | 'black'>('white')

  const current = tree.nodes[currentId]

  function handleMove(move: PlayedMove) {
    const result = addMove(tree, currentId, move)
    setTree(result.tree)
    setCurrentId(result.nodeId)
  }

  const goBack = useCallback(() => {
    setCurrentId((id) => tree.nodes[id].parentId ?? id)
  }, [tree])

  const goForward = useCallback(() => {
    setCurrentId((id) => tree.nodes[id].children[0] ?? id)
  }, [tree])

  const goStart = useCallback(() => setCurrentId(tree.rootId), [tree])

  const goEnd = useCallback(() => {
    setCurrentId((id) => {
      let n = tree.nodes[id]
      while (n.children.length > 0) n = tree.nodes[n.children[0]]
      return n.id
    })
  }, [tree])

  // Keyboard: left/right step through moves, up/down jump to start/end.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      const actions: Record<string, () => void> = {
        ArrowLeft: goBack,
        ArrowRight: goForward,
        ArrowUp: goStart,
        Home: goStart,
        ArrowDown: goEnd,
        End: goEnd,
      }
      const action = actions[e.key]
      if (action) {
        e.preventDefault()
        action()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [goBack, goForward, goStart, goEnd])

  return (
    <main className="app">
      <section className="board-column">
        <Board
          fen={current.fen}
          orientation={orientation}
          lastMove={current.uci || undefined}
          onMove={handleMove}
        />
        <div className="controls">
          <button onClick={goStart} title="Start (Up)">⏮</button>
          <button onClick={goBack} title="Back (Left)">◀</button>
          <button onClick={goForward} title="Forward (Right)">▶</button>
          <button onClick={goEnd} title="End (Down)">⏭</button>
          <button onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))} title="Flip board">
            ⇅
          </button>
        </div>
      </section>
      <section className="side-panel">
        <h1>Chess Repertoire</h1>
        <MoveTreeView tree={tree} currentId={currentId} onSelect={setCurrentId} />
      </section>
    </main>
  )
}

export default App
