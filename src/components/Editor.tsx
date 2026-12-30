import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Board, { type PlayedMove } from './Board'
import AnnotationPanel from './AnnotationPanel'
import QuestionDialog from './QuestionDialog'
import EnginePanel from './EnginePanel'
import ExplorerPanel from './ExplorerPanel'
import { Chess } from 'chess.js'
import Dialog from './Dialog'
import StartTrainingDialog from './StartTrainingDialog'
import MoveTreeView from './MoveTreeView'
import SplitDialog from './SplitDialog'
import { mergeTrees } from '../model/merge'
import { onSyncedData } from '../sync/status'
import { exportBackup, exportPgnFile } from '../platform/exportActions'
import { exportVerb } from '../platform/files'
import { getFile, saveTree, type RepertoireFile } from '../model/db'
import type { Brush } from '../model/shapes'
import {
  addMove,
  branchPoints,
  deleteSubtree,
  isMainChild,
  lineThrough,
  makeMainLine,
  markPathSaved,
  moveColor,
  nextOnLine,
  pathTo,
  rememberPath,
  savedPart,
  setAlsoAcceptable,
  setRetired,
  retiredFrom,
  setComment,
  setQuestions,
  setShapes,
  subtreeIds,
  unsavedOnPath,
  type MoveNode,
  type MoveTree,
  type Question,
  type Taken,
  type Tombstone,
} from '../model/tree'

const NO_SHAPES: string[] = []

interface Props {
  fileId: string
  /** Open at this move instead of the start position (if it still exists). */
  initialNodeId?: string
  /** Opened from a training session: the text of the button that returns to it. */
  backLabel?: string
  /** The note written when this position was marked for review. */
  note?: string
  onBack: () => void
  /** Go to the training screen (a session was started, or is waiting). */
  onTrain: () => void
  /** Open another repertoire (e.g. one just split off). */
  onOpenFile: (fileId: string) => void
}

/** Loads the file, then shows the editor. */
type AnalysisTool = 'engine' | 'explorer'
const ANALYSIS_KEY = 'analysisOn'

function loadAnalysis(): AnalysisTool[] {
  try {
    const saved = JSON.parse(localStorage.getItem(ANALYSIS_KEY) ?? 'null')
    if (Array.isArray(saved)) return saved.filter((t): t is AnalysisTool => t === 'engine' || t === 'explorer')
  } catch {
    // Ignore a damaged value.
  }
  // Older versions kept two separate switches.
  const old: AnalysisTool[] = []
  if (localStorage.getItem('engineOn') === '1') old.push('engine')
  if (localStorage.getItem('explorerOn') === '1') old.push('explorer')
  return old
}

function saveAnalysis(tools: AnalysisTool[]) {
  localStorage.setItem(ANALYSIS_KEY, JSON.stringify(tools))
  localStorage.removeItem('engineOn')
  localStorage.removeItem('explorerOn')
}

/** "4. O-O" or "4... Nf6". */
function moveTitle(node: MoveNode): string {
  const n = Math.ceil(node.ply / 2)
  return node.ply % 2 === 1 ? `${n}. ${node.san}` : `${n}... ${node.san}`
}

export default function Editor({ fileId, initialNodeId, backLabel, note, onBack, onTrain, onOpenFile }: Props) {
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
  return <EditorLoaded file={file} initialNodeId={initialNodeId} backLabel={backLabel} note={note} onBack={onBack} onTrain={onTrain} onOpenFile={onOpenFile} />
}

function EditorLoaded({
  file,
  initialNodeId,
  backLabel,
  note,
  onBack,
  onTrain,
  onOpenFile,
}: {
  file: RepertoireFile
  initialNodeId?: string
  backLabel?: string
  note?: string
  onBack: () => void
  onTrain: () => void
  onOpenFile: (fileId: string) => void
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
  // Engine and explorer: which are on, in the order they were switched on
  // (shown in that order). Kept between visits (the engine uses battery).
  const [analysis, setAnalysis] = useState<AnalysisTool[]>(loadAnalysis)
  const engineOn = analysis.includes('engine')
  const explorerOn = analysis.includes('explorer')
  const [bestMove, setBestMove] = useState<string | null>(null)
  /** Options for the current move (opened by holding or right-clicking it). */
  const [moveMenu, setMoveMenu] = useState(false)
  /** "New repertoire from this line" dialog open. */
  const [splitting, setSplitting] = useState(false)

  // Autosave: write to storage whenever the saved part of the tree changes.
  // Untracked (explored) moves never trigger a save.
  const lastSaved = useRef(JSON.stringify([savedPart(file.tree), file.tombstones]))
  useEffect(() => {
    const json = JSON.stringify([savedPart(tree), tombstones])
    if (json === lastSaved.current) return
    lastSaved.current = json
    saveTree(file.fileId, tree, tombstones)
  }, [tree, tombstones, file.fileId])

  // Changes to this repertoire arriving from another device: combine them
  // with what is on screen (moves being explored here are kept).
  const latest = useRef({ tree, tombstones })
  latest.current = { tree, tombstones }
  useEffect(
    () =>
      onSyncedData(async (fileIds) => {
        if (!fileIds.has(file.fileId)) return
        const fresh = await getFile(file.fileId)
        if (!fresh) return
        const merged = mergeTrees(latest.current, fresh, true)
        // Storage already has the other device's version: autosave writes
        // only if what is on screen now differs from it.
        lastSaved.current = JSON.stringify([savedPart(fresh.tree), fresh.tombstones])
        setTree(merged.tree)
        setTombstones(merged.tombstones)
        setCurrentId((id) => (merged.tree.nodes[id] ? id : merged.tree.rootId))
      }),
    [file.fileId],
  )

  const current = tree.nodes[currentId]

  // The line on screen: the moves to here, then on along the way last taken
  // (so stepping back and forward again stays on the same branch).
  const [taken, setTaken] = useState<Taken>({})
  useEffect(() => setTaken((t) => rememberPath(tree, t, currentId)), [tree, currentId])
  const line = useMemo(() => lineThrough(tree, taken, currentId), [tree, taken, currentId])
  /** The last move, up to here, that went into a sideline. */
  const branchedAt = branchPoints(tree, pathTo(tree, currentId)).at(-1)
  /** Every line as an outline, instead of only the current one. */
  const [showAll, setShowAll] = useState(false)

  function toggleShowAll() {
    // Back to one line: the page gets short again, so return to the board.
    if (showAll) window.scrollTo(0, 0)
    setShowAll(!showAll)
  }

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

  /** Retire the line from this move, or bring back the retired line it is in. */
  function doToggleRetired() {
    const from = retiredFrom(tree, currentId)
    setTree(from ? setRetired(tree, from, false) : setRetired(tree, currentId, true))
  }

  function doToggleAlt() {
    setTree(setAlsoAcceptable(tree, currentId, !current.alsoAcceptable))
  }

  function toggleAnalysis(tool: AnalysisTool) {
    const next = analysis.includes(tool) ? analysis.filter((t) => t !== tool) : [...analysis, tool]
    setAnalysis(next)
    saveAnalysis(next)
    if (!next.includes('engine')) setBestMove(null)
  }

  function openMoveMenu(nodeId: string) {
    setCurrentId(nodeId)
    setMoveMenu(true)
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
    setCurrentId((id) => nextOnLine(tree, taken, id) ?? id)
  }, [tree, taken])

  const goStart = useCallback(() => setCurrentId(tree.rootId), [tree])

  const goEnd = useCallback(() => {
    setCurrentId((id) => lineThrough(tree, taken, id).at(-1)!)
  }, [tree, taken])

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
          Track<span className="wide-only"> moves</span>
        </label>
        <button onClick={() => setShowMenu(true)} aria-label="More actions" title="Flip board, export">
          ⋯
        </button>
      </header>
      {backLabel && (
        <div className="back-to-training">
          <span className="back-note">{note ? `Your note: ${note}` : 'Your place is kept while you edit.'}</span>
          <button className="primary" onClick={onTrain}>
            {backLabel}
          </button>
        </div>
      )}
      <main className={showAll ? 'app show-all' : 'app'}>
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
            resizable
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
          {tree.nodes[tree.rootId].children.length > 0 && (
            <div className="moves-header">
              {branchedAt ? (
                <button
                  className="branched-at"
                  onClick={() => setCurrentId(tree.nodes[branchedAt].parentId!)}
                  title="Go back to the position where you left the main line"
                >
                  ↩ Branched at {moveTitle(tree.nodes[branchedAt])}
                </button>
              ) : (
                <span className="hint small">Hold a move<span className="wide-only"> (or right-click it)</span> for options.</span>
              )}
              <button onClick={toggleShowAll} aria-pressed={showAll}>
                {showAll ? 'Hide all lines' : 'Show all lines'}
              </button>
            </div>
          )}
          <MoveTreeView
            tree={tree}
            currentId={currentId}
            line={line}
            showAll={showAll}
            originId={backLabel ? initialNodeId : undefined}
            onSelect={setCurrentId}
            onMenu={openMoveMenu}
          />
          {current.explored && (
            <div className="move-actions">
              <span className="hint small">Grey italic moves are not saved.</span>
              <button className="primary" onClick={doSaveLine} title="Save this move and the unsaved moves leading to it">
                Save line
              </button>
            </div>
          )}
          <div className="analysis-block">
            <div className="analysis-toggles">
              <button className={engineOn ? 'selected' : ''} onClick={() => toggleAnalysis('engine')} title="Stockfish analysis of this position">
                Engine {engineOn ? 'ON' : 'OFF'}
              </button>
              <button className={explorerOn ? 'selected' : ''} onClick={() => toggleAnalysis('explorer')} title="Lichess opening explorer (needs internet)">
                Explorer {explorerOn ? 'ON' : 'OFF'}
              </button>
            </div>
            {analysis.map((tool) =>
              tool === 'engine' ? (
                <EnginePanel key="engine" fen={current.fen} onPlay={playUci} onBestMove={setBestMove} />
              ) : (
                <ExplorerPanel
                  key="explorer"
                  moves={pathTo(tree, currentId)
                    .slice(1)
                    .map((id) => tree.nodes[id].uci)}
                  onPlay={playUci}
                  repertoireMoves={current.children.filter((id) => !tree.nodes[id].explored).map((id) => tree.nodes[id].uci)}
                />
              ),
            )}
          </div>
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
      {moveMenu && canEdit && (
        <Dialog title={moveTitle(current)} onClose={() => setMoveMenu(false)}>
          <div className="menu-list">
            {current.explored && (
              <button className="primary" onClick={() => (doSaveLine(), setMoveMenu(false))}>
                Save line <span className="menu-help">Save this move and the unsaved moves leading to it</span>
              </button>
            )}
            {!isMain && (
              <button onClick={() => (doMakeMain(), setMoveMenu(false))}>
                Make main line <span className="menu-help">Put this move first among the alternatives</span>
              </button>
            )}
            {canMarkAlt && (
              <button onClick={() => (doToggleAlt(), setMoveMenu(false))}>
                {current.alsoAcceptable ? 'Unmark also acceptable' : 'Mark also acceptable'}
                <span className="menu-help">An alternative that also counts as right in training</span>
              </button>
            )}
            {canAnnotate && (
              <button onClick={() => (setQuestionEdit({}), setMoveMenu(false))}>
                Add question <span className="menu-help">Asked in training when this position comes up</span>
              </button>
            )}
            {!current.explored && current.parentId && (
              <button onClick={() => (doToggleRetired(), setMoveMenu(false))}>
                {retiredFrom(tree, currentId) ? 'Train this line again' : 'Retire this line'}
                <span className="menu-help">
                  {retiredFrom(tree, currentId)
                    ? retiredFrom(tree, currentId) === currentId
                      ? 'Bring this line back into training'
                      : `Bring back the whole retired line, from ${moveTitle(tree.nodes[retiredFrom(tree, currentId)!])}`
                    : 'Keep it in the repertoire, shown crossed out, but stop training it'}
                </span>
              </button>
            )}
            {!current.explored && (
              <button onClick={() => (setSplitting(true), setMoveMenu(false))}>
                New repertoire from this line…{' '}
                <span className="menu-help">Split this line into a file of its own, or copy the file with it as the main line</span>
              </button>
            )}
            <button className="danger" onClick={() => (requestDelete(), setMoveMenu(false))}>
              Delete from here <span className="menu-help">This move and everything after it</span>
            </button>
          </div>
        </Dialog>
      )}
      {splitting && canEdit && !current.explored && (
        <SplitDialog
          file={{ ...file, tree: savedPart(tree), tombstones }}
          nodeId={currentId}
          moveLabel={moveTitle(current)}
          onClose={() => setSplitting(false)}
          onCreated={(id) => {
            setSplitting(false)
            onOpenFile(id)
          }}
        />
      )}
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
