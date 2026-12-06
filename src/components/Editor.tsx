import { useCallback, useEffect, useRef, useState } from 'react'
import Board, { type PlayedMove } from './Board'
import MoveTreeView from './MoveTreeView'
import { getFile, saveTree, type RepertoireFile } from '../model/db'
import { addMove, savedPart, type MoveTree } from '../model/tree'

interface Props {
  fileId: string
  onBack: () => void
}

/** Loads the file, then shows the editor. */
export default function Editor({ fileId, onBack }: Props) {
  const [file, setFile] = useState<RepertoireFile | null | undefined>(undefined)

  useEffect(() => {
    getFile(fileId).then((f) => setFile(f ?? null))
  }, [fileId])

  if (file === undefined) return null // loading (takes milliseconds)
  if (file === null) {
    return (
      <main className="app">
        <p>
          This repertoire no longer exists. <button onClick={onBack}>Back to files</button>
        </p>
      </main>
    )
  }
  return <EditorLoaded file={file} onBack={onBack} />
}

function EditorLoaded({ file, onBack }: { file: RepertoireFile; onBack: () => void }) {
  const [tree, setTree] = useState<MoveTree>(file.tree)
  const [currentId, setCurrentId] = useState(file.tree.rootId)
  const [orientation, setOrientation] = useState<'white' | 'black'>(file.color === 'black' ? 'black' : 'white')
  const [tracking, setTracking] = useState(true)

  // Autosave: write to storage whenever the saved part of the tree changes.
  // Untracked (explored) moves never trigger a save.
  const lastSaved = useRef(JSON.stringify(savedPart(file.tree)))
  useEffect(() => {
    const json = JSON.stringify(savedPart(tree))
    if (json === lastSaved.current) return
    lastSaved.current = json
    saveTree(file.fileId, tree)
  }, [tree, file.fileId])

  const current = tree.nodes[currentId]

  function handleMove(move: PlayedMove) {
    const result = addMove(tree, currentId, move, !tracking)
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
    <div className="editor">
      <header className="editor-header">
        <button onClick={onBack} title="Back to repertoires">
          ←
        </button>
        <span className="editor-title">{file.name}</span>
        <label className={'track-toggle' + (tracking ? ' on' : '')}>
          <input type="checkbox" checked={tracking} onChange={(e) => setTracking(e.target.checked)} />
          Track moves {tracking ? 'ON' : 'OFF'}
        </label>
      </header>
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
          <MoveTreeView tree={tree} currentId={currentId} onSelect={setCurrentId} />
          {!tracking && (
            <p className="hint">Exploring: moves in grey italics are not saved.</p>
          )}
        </section>
      </main>
    </div>
  )
}
