import { useCallback, useEffect, useRef, useState } from 'react'
import Board, { type PlayedMove } from './Board'
import AnnotationPanel from './AnnotationPanel'
import QuestionDialog from './QuestionDialog'
import EnginePanel from './EnginePanel'
import ExplorerPanel from './ExplorerPanel'
import { Chess } from 'chess.js'
import Dialog from './Dialog'
import StartTrainingDialog from './StartTrainingDialog'
import MoveTreeView from './MoveTreeView'
import { exportBackup, exportPgnFile } from '../platform/exportActions'
import { exportVerb } from '../platform/files'
import { getFile, saveTree, type RepertoireFile } from '../model/db'
import type { Brush } from '../model/shapes'
import {
  addMove,
  deleteSubtree,
  isMainChild,
  makeMainLine,
  markPathSaved,
  moveColor,
  pathTo,
  savedPart,
  setAlsoAcceptable,
  setComment,
  setQuestions,
  setShapes,
  subtreeIds,
  unsavedOnPath,
  type MoveNode,
  type MoveTree,
  type Question,
  type Tombstone,
} from '../model/tree'

const NO_SHAPES: string[] = []

interface Props {
  fileId: string
  /** Open at this move instead of the start position (if it still exists). */
  initialNodeId?: string
  onBack: () => void
  /** A training session was started: go to the training screen. */
  onTrain: () => void
}

/** Loads the file, then shows the editor. */
export default function Editor({ fileId, initialNodeId, onBack, onTrain }: Props) {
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
  return <EditorLoaded file={file} initialNodeId={initialNodeId} onBack={onBack} onTrain={onTrain} />
}

function EditorLoaded({
  file,
  initialNodeId,
  onBack,
  onTrain,
}: {
  file: RepertoireFile
  initialNodeId?: string
  onBack: () => void
  onTrain: () => void
}) {
  const [tree, setTree] = useState<MoveTree>(file.tree)
  const [currentId, setCurrentId] = useState(
    initialNodeId && file.tree.nodes[initialNodeId] ? initialNodeId : file.tree.rootId,
  )
  const [showTrain, setShowTrain] = useState(false)
  const [showMenu, setShowMenu] = useState(false)
  const [menuError, setMenuError] = useState('')
  const [orientation, setOrientation] = useState<'white' | 'black'>(file.color === 'black' ? 'black' : 'white')
  const [tracking, setTracking] = useState(true)
  const [tombstones, setTombstones] = useState<Tombstone[]>(file.tombstones)
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null)
  /** Number of unsaved moves to offer saving when tracking is switched on. */
  const [offerSave, setOfferSave] = useState<number | null>(null)
  const [drawMode, setDrawMode] = useState(false)
  const [brush, setBrush] = useState<Brush>('green')
  /** Question being written or edited (`question` empty = a new one). */
  const [questionEdit, setQuestionEdit] = useState<{ question?: Question } | null>(null)
  // The engine stays on or off between visits (it uses battery while on).
  const [engineOn, setEngineOn] = useState(() => localStorage.getItem('engineOn') === '1')
  const [bestMove, setBestMove] = useState<string | null>(null)
  const [explorerOn, setExplorerOn] = useState(() => localStorage.getItem('explorerOn') === '1')

  // Autosave: write to storage whenever the saved part of the tree changes.
  // Untracked (explored) moves never trigger a save.
  const lastSaved = useRef(JSON.stringify([savedPart(file.tree), file.tombstones]))
  useEffect(() => {
    const json = JSON.stringify([savedPart(tree), tombstones])
    if (json === lastSaved.current) return
    lastSaved.current = json
    saveTree(file.fileId, tree, tombstones)
  }, [tree, tombstones, file.fileId])

  const current = tree.nodes[currentId]

  /** Is this a move by the side the repertoire is for? */
  const isRepertoireMove = useCallback(
    (node: MoveNode) => file.color === 'both' || moveColor(node) === file.color,
    [file.color],
  )

  // ---- Editing the current move ----

  const canEdit = current.parentId !== null
  const isMain = isMainChild(tree, currentId)
  const canMarkAlt = canEdit && !isMain && !current.explored && isRepertoireMove(current)

  function doDelete() {
    const result = deleteSubtree(tree, currentId)
    setCurrentId(current.parentId!)
    setTree(result.tree)
    setTombstones((t) => [...t, ...result.tombstones])
    setConfirmDelete(null)
  }

  /** Delete one move straight away; ask first when it removes more. */
  const requestDelete = useCallback(() => {
    if (!tree.nodes[currentId].parentId) return
    const count = subtreeIds(tree, currentId).length
    if (count > 1) setConfirmDelete(count)
    else doDelete()
  }, [tree, currentId])

  function doMakeMain() {
    setTree(makeMainLine(tree, currentId, isRepertoireMove))
  }

  /** Save the line leading to the current move (all its unsaved moves). */
  function doSaveLine() {
    setTree(markPathSaved(tree, currentId))
    setOfferSave(null)
  }

  /** Switching tracking on while on unsaved moves offers to save them. */
  function changeTracking(on: boolean) {
    setTracking(on)
    if (on) {
      const unsaved = unsavedOnPath(tree, currentId)
      if (unsaved > 0) setOfferSave(unsaved)
    }
  }

  // ---- Annotations (not on unsaved moves: they would be lost) ----

  const canAnnotate = !current.explored

  function changeShapes(shapes: string[]) {
    setTree((t) => setShapes(t, currentId, shapes))
  }

  function changeComment(comment: string) {
    setTree((t) => setComment(t, currentId, comment))
  }

  function saveQuestion(q: Question) {
    const existing = current.questions ?? []
    const next = existing.some((x) => x.id === q.id) ? existing.map((x) => (x.id === q.id ? q : x)) : [...existing, q]
    setTree((t) => setQuestions(t, currentId, next))
    setQuestionEdit(null)
  }

  function deleteQuestion(id: string) {
    setTree((t) => setQuestions(t, currentId, (current.questions ?? []).filter((x) => x.id !== id)))
    setQuestionEdit(null)
  }

  function doToggleAlt() {
    setTree(setAlsoAcceptable(tree, currentId, !current.alsoAcceptable))
  }

  function toggleExplorer(on: boolean) {
    setExplorerOn(on)
    localStorage.setItem('explorerOn', on ? '1' : '0')
  }

  function toggleEngine(on: boolean) {
    setEngineOn(on)
    localStorage.setItem('engineOn', on ? '1' : '0')
  }

  /** Play a move from an engine line, as if it had been played on the board. */
  function playUci(uci: string) {
    const chess = new Chess(current.fen)
    try {
      const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
      handleMove({ san: m.san, uci, fen: chess.fen() })
    } catch {
      // The position changed meanwhile; ignore.
    }
  }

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
        Delete: requestDelete,
      }
      const action = actions[e.key]
      if (action) {
        e.preventDefault()
        action()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [goBack, goForward, goStart, goEnd, requestDelete])

  return (
    <div className="editor">
      <header className="editor-header">
        <button onClick={onBack} title="Back to repertoires">
          ←
        </button>
        <span className="editor-title">{file.name}</span>
        <button onClick={() => setShowTrain(true)} title="Review or drill this repertoire">
          Train
        </button>
        <label className={'track-toggle' + (tracking ? ' on' : '')}>
          <input type="checkbox" checked={tracking} onChange={(e) => changeTracking(e.target.checked)} />
          Track<span className="wide-only"> moves</span> {tracking ? 'ON' : 'OFF'}
        </label>
        <button onClick={() => setShowMenu(true)} aria-label="More actions" title="Flip board, export">
          ⋯
        </button>
      </header>
      <main className="app">
        <section className="board-column">
          <Board
            fen={current.fen}
            orientation={orientation}
            lastMove={current.uci || undefined}
            onMove={handleMove}
            shapes={current.shapes ?? NO_SHAPES}
            onShapesChange={canAnnotate ? changeShapes : undefined}
            drawMode={drawMode && canAnnotate}
            brush={brush}
            hints={engineOn && bestMove ? [bestMove] : undefined}
          />
          <div className="controls">
            <button onClick={goStart} title="Start (Up)">⏮</button>
            <button onClick={goBack} title="Back (Left)">◀</button>
            <button onClick={goForward} title="Forward (Right)">▶</button>
            <button onClick={goEnd} title="End (Down)">⏭</button>
          </div>
        </section>
        <section className="side-panel">
          <EnginePanel fen={current.fen} on={engineOn} onToggle={toggleEngine} onPlay={playUci} onBestMove={setBestMove} />
          <MoveTreeView tree={tree} currentId={currentId} onSelect={setCurrentId} />
          {canEdit && (
            <div className="move-actions">
              <span className="move-actions-label">{current.san}:</span>
              {current.explored && (
                <button className="primary" onClick={doSaveLine} title="Save this move and the unsaved moves leading to it">
                  Save line
                </button>
              )}
              {!isMain && <button onClick={doMakeMain}>Make main line</button>}
              {canMarkAlt && (
                <button className={current.alsoAcceptable ? 'selected' : ''} onClick={doToggleAlt}>
                  {current.alsoAcceptable ? '✓ Also acceptable' : 'Mark also acceptable'}
                </button>
              )}
              <button className="danger" onClick={requestDelete} title="Delete this move and everything after it (Del)">
                Delete from here
              </button>
            </div>
          )}
          {!tracking && (
            <p className="hint">Exploring: moves in grey italics are not saved.</p>
          )}
          <ExplorerPanel
            moves={pathTo(tree, currentId)
              .slice(1)
              .map((id) => tree.nodes[id].uci)}
            on={explorerOn}
            onToggle={toggleExplorer}
            onPlay={playUci}
            repertoireMoves={current.children.filter((id) => !tree.nodes[id].explored).map((id) => tree.nodes[id].uci)}
          />
          <AnnotationPanel
            node={current}
            drawMode={drawMode}
            onDrawModeChange={setDrawMode}
            brush={brush}
            onBrushChange={setBrush}
            onCommentChange={changeComment}
            onClearShapes={() => changeShapes([])}
            onAddQuestion={() => setQuestionEdit({})}
            onEditQuestion={(question) => setQuestionEdit({ question })}
          />
        </section>
      </main>
      {showMenu && (
        <Dialog title={file.name} onClose={() => setShowMenu(false)}>
          <div className="menu-list">
            <button
              onClick={() => {
                setOrientation((o) => (o === 'white' ? 'black' : 'white'))
                setShowMenu(false)
              }}
            >
              Flip board <span className="menu-help">See it from {orientation === 'white' ? 'Black' : 'White'}’s side (until you leave)</span>
            </button>
            {[
              { label: `${exportVerb} as PGN`, help: 'For other chess apps, Lichess, or friends', run: () => exportPgnFile(file.fileId) },
              { label: `${exportVerb} backup`, help: 'For your other devices; includes training progress', run: () => exportBackup([file.fileId]) },
            ].map((item) => (
              <button
                key={item.label}
                onClick={async () => {
                  setShowMenu(false)
                  setMenuError('')
                  try {
                    await item.run()
                  } catch (e) {
                    setMenuError(`Export failed: ${(e as Error).message || e}`)
                  }
                }}
              >
                {item.label} <span className="menu-help">{item.help}</span>
              </button>
            ))}
          </div>
        </Dialog>
      )}
      {menuError && (
        <Dialog title="Export" onClose={() => setMenuError('')}>
          <p className="notice">{menuError}</p>
          <div className="dialog-buttons">
            <button onClick={() => setMenuError('')}>Close</button>
          </div>
        </Dialog>
      )}
      {questionEdit && (
        <QuestionDialog
          fen={current.fen}
          orientation={orientation}
          initial={questionEdit.question}
          onSave={saveQuestion}
          onDelete={questionEdit.question ? () => deleteQuestion(questionEdit.question!.id) : undefined}
          onClose={() => setQuestionEdit(null)}
        />
      )}
      {showTrain && (
        <StartTrainingDialog
          fileId={file.fileId}
          scopeNodeId={current.parentId ? (current.explored ? null : currentId) : null}
          scopeLabel={current.san}
          onClose={() => setShowTrain(false)}
          onStarted={onTrain}
        />
      )}
      {offerSave !== null && (
        <Dialog title="Save this line?" onClose={() => setOfferSave(null)}>
          <p>
            You are on an unsaved line ({offerSave} {offerSave === 1 ? 'move' : 'moves'} up to {current.san}). Save it
            to the repertoire?
          </p>
          <div className="dialog-buttons">
            <button onClick={() => setOfferSave(null)}>Not now</button>
            <button className="primary" onClick={doSaveLine}>
              Save line
            </button>
          </div>
        </Dialog>
      )}
      {confirmDelete !== null && (
        <Dialog title="Delete moves?" onClose={() => setConfirmDelete(null)}>
          <p>
            This deletes {current.san} and everything after it ({confirmDelete} moves).
          </p>
          <div className="dialog-buttons">
            <button onClick={() => setConfirmDelete(null)}>Cancel</button>
            <button className="danger" onClick={doDelete}>
              Delete
            </button>
          </div>
        </Dialog>
      )}
    </div>
  )
}
