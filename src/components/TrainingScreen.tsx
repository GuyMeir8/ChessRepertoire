import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Board, { type PlayedMove } from './Board'
import Dialog from './Dialog'
import DiscardDialog from './DiscardDialog'
import { getFile, type RepertoireFile } from '../model/db'
import { checkAnswer, checkQuestion, deriveCards, questionAnswerText, sideToMove, type Card, type MoveCard, type QuestionCard } from '../model/cards'
import { loadSettings, type AppSettings } from '../model/settings'
import { clearActiveSession, loadActiveSession, saveActiveSession, startRedo, startReviewChain, startTraining } from '../model/sessionStore'
import { dueSoon, gradeCard } from '../model/srs'
import { chooseNext, lastAnswered, markFor, recordAnswer, removeMark, sessionLoss, setLookedAt, setMark, startCard, toRevisit, type Mark, type NextCard, type TrainingSession } from '../model/training'
import { pathTo, type MoveNode, type MoveTree } from '../model/tree'

interface Props {
  /** Leave training; the session stays saved for later. */
  onExit: () => void
  /**
   * Open the editor at a position. The session stays saved; `backLabel` is for
   * the button that returns to it, `note` what the user wrote when marking it.
   */
  onOpenPosition: (fileId: string, nodeId: string, backLabel: string, note?: string) => void
  /** A new session has been started from the summary: show it. */
  onRestart: () => void
}

/** 'answered': a question was answered wrong; the answer is shown until Continue. */
type Phase = 'loading' | 'replay' | 'await' | 'correct' | 'wrong' | 'answered' | 'summary' | 'error'

interface Feedback {
  kind: 'correct' | 'wrong' | 'retry-ok'
  text: string
  comment?: string
}

const REPLAY_STEP_MS = 450
const AUTO_CONTINUE_MS = 650
/** Longest gap between steps still counted as training time. */
const MAX_IDLE_MS = 5 * 60 * 1000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Does this answer count for the review schedule? */
function isGraded(s: TrainingSession, cardId: string): boolean {
  return s.mode === 'review' && !s.ungraded?.includes(cardId)
}

/** Find the tree node for playing `uci` in this card's position (any transposition). */
function childFor(tree: MoveTree, card: MoveCard, preferNodeId: string, uci: string): MoveNode | undefined {
  const order = [preferNodeId, ...card.nodeIds.filter((id) => id !== preferNodeId)]
  for (const id of order) {
    const node = tree.nodes[id]
    const childId = node?.children.find((c) => tree.nodes[c].uci === uci && !tree.nodes[c].explored)
    if (childId) return tree.nodes[childId]
  }
  return undefined
}

function sanFor(tree: MoveTree, card: MoveCard, uci: string): string {
  return childFor(tree, card, card.nodeIds[0], uci)?.san ?? uci
}

/** The answer drawn on the board: every right move (or square) in green. */
function answerShapes(card: Card): string[] {
  if (card.kind === 'question') return card.question.kind === 'squares' ? card.question.squares.map((sq) => `G${sq}`) : []
  return card.moves.map((u) => `G${u.slice(0, 2)}${u.slice(2, 4)}`)
}

/** "1. e4 e5 2. Nf3" for the moves leading to a node. */
export function lineText(tree: MoveTree, nodeId: string): string {
  const parts: string[] = []
  for (const id of pathTo(tree, nodeId).slice(1)) {
    const n = tree.nodes[id]
    const no = Math.ceil(n.ply / 2)
    if (n.ply % 2 === 1) parts.push(`${no}. ${n.san}`)
    else parts.push(parts.length === 0 ? `${no}... ${n.san}` : n.san)
  }
  return parts.join(' ') || 'Start position'
}

function formatDuration(ms: number): string {
  const total = Math.round(ms / 1000)
  const m = Math.floor(total / 60)
  const s = total % 60
  return m > 0 ? `${m} min ${s} s` : `${s} s`
}

export default function TrainingScreen({ onExit, onOpenPosition, onRestart }: Props) {
  const [phase, setPhase] = useState<Phase>('loading')
  const [error, setError] = useState('')
  const [file, setFile] = useState<RepertoireFile | null>(null)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [session, setSession] = useState<TrainingSession | null>(null)
  const [fen, setFen] = useState('')
  const [lastMove, setLastMove] = useState<string | undefined>()
  const [shapes, setShapes] = useState<string[]>([])
  const [resetKey, setResetKey] = useState(0)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [nextDue, setNextDue] = useState<number | null>(null)
  /** Current answer to a question: option indexes or squares. */
  const [picked, setPicked] = useState<(number | string)[]>([])
  const [restartError, setRestartError] = useState('')
  /** The position being marked for review (its dialog is open). */
  const [marking, setMarking] = useState<Mark | null>(null)
  /** Waiting for a yes: a button on the results that deletes them, or End session. */
  const [confirming, setConfirming] = useState<{ doing: string; label: string; action: () => void } | 'end' | null>(null)
  /** An earlier position of the line being looked at; null = the position being asked. */
  const [viewId, setViewId] = useState<string | null>(null)

  // Values the async flow needs without waiting for a re-render.
  const sessionRef = useRef<TrainingSession | null>(null)
  const failedThisCard = useRef(false)
  /** Node reached by the accepted move, for following the line. */
  const answeredNodeRef = useRef<string | null>(null)
  /** While the mark dialog (or End session's question) is open the session does not move on by itself. */
  const markingRef = useRef(false)
  /** The session was about to move on when the mark dialog was open. */
  const heldRef = useRef(false)
  const lastTick = useRef(Date.now())
  /** Bumped on unmount/restart so stale replays stop. */
  const runId = useRef(0)

  const cards = useMemo(() => {
    if (!file || !session) return [] as Card[]
    const scope = session.scopeNodeId && file.tree.nodes[session.scopeNodeId] ? session.scopeNodeId : null
    return deriveCards(file.fileId, file.tree, file.color, scope)
  }, [file, session?.scopeNodeId])
  const cardMap = useMemo(() => new Map(cards.map((c) => [c.cardId, c])), [cards])

  /** Save the session (and the time spent since the last step). */
  const persist = useCallback(async (s: TrainingSession) => {
    const now = Date.now()
    const spent = Math.min(now - lastTick.current, MAX_IDLE_MS)
    lastTick.current = now
    const updated = { ...s, activeMs: s.activeMs + spent }
    sessionRef.current = updated
    setSession(updated)
    await saveActiveSession(updated)
    return updated
  }, [])

  const finish = useCallback(
    async (s: TrainingSession, f: RepertoireFile) => {
      // Kept until the user leaves the results, so a mistake can be opened in
      // the editor and the list is still there afterwards.
      if (!s.finished) await persist({ ...s, finished: true })
      const all = deriveCards(f.fileId, f.tree, f.color)
      setNextDue(await dueSoon(f.fileId, f.tree, all, 24 * 60 * 60 * 1000))
      setFeedback(null)
      setShapes([])
      setPhase('summary')
    },
    [persist],
  )

  /** Show that the answer was wrong, and what is right. A move is then played by the user. */
  const showMistake = useCallback((card: Card, f: RepertoireFile, node: MoveNode) => {
    if (card.kind === 'question') {
      setShapes(answerShapes(card))
      setFeedback({ kind: 'wrong', text: `Not quite. Answer: ${questionAnswerText(card.question)}` })
      setPhase('answered')
      return
    }
    setShapes(answerShapes(card))
    const right = card.moves.map((u) => sanFor(f.tree, card, u)).join(' or ')
    // With several right moves, the comment comes with the one that is played.
    const comment = card.moves.length === 1 ? childFor(f.tree, card, node.id, card.moves[0])?.comment : undefined
    setFeedback({ kind: 'wrong', text: `Not your repertoire move. Play ${right}.`, comment })
    setPhase('wrong')
  }, [])

  /** Counts cards shown, so each showing of a question gets a fresh answer order. */
  const [shownCount, setShownCount] = useState(0)
  /**
   * Show a card: replay the moves leading to it, then wait for the answer.
   * `missed`: the card was already answered wrong before the session was left;
   * show that mistake again instead of asking anew.
   */
  const present = useCallback(
    async (next: NextCard, f: RepertoireFile, s: TrainingSession, st: AppSettings, fromNodeId?: string, missed?: Card) => {
      const myRun = ++runId.current
      failedThisCard.current = !!missed
      answeredNodeRef.current = missed?.kind === 'question' ? next.nodeId : null
      // Leave the last card's result before switching to the new card: a new
      // question shown in that state would have its answer marked.
      setPhase('replay')
      setFeedback(null)
      setShapes([])
      setPicked([])
      setViewId(null)
      setShownCount((c) => c + 1)
      await persist(missed ? s : startCard(s, next))

      const path = pathTo(f.tree, next.nodeId)
      let replay: string[]
      if (fromNodeId && path.includes(fromNodeId)) {
        // The next position continues the line on the board (chosen to follow
        // it, or it just happens to): no need to replay from earlier, only the
        // moves since.
        replay = path.slice(path.indexOf(fromNodeId) + 1)
      } else {
        const start = st.replayPlies < 0 ? 0 : Math.max(0, path.length - 1 - st.replayPlies)
        const first = f.tree.nodes[path[start]]
        setFen(first.fen)
        setLastMove(first.uci || undefined)
        replay = path.slice(start + 1)
        if (replay.length) await sleep(REPLAY_STEP_MS)
      }
      for (const id of replay) {
        if (runId.current !== myRun) return
        const n = f.tree.nodes[id]
        setFen(n.fen)
        setLastMove(n.uci)
        await sleep(REPLAY_STEP_MS)
      }
      if (runId.current !== myRun) return
      const node = f.tree.nodes[next.nodeId]
      setFen(node.fen)
      setLastMove(node.uci || undefined)
      if (missed) showMistake(missed, f, node)
      else setPhase('await')
    },
    [persist, showMistake],
  )

  // Load the session, file and settings, then show the first (or saved) card.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const s = await loadActiveSession()
      if (!s) {
        setError('There is no training session to continue.')
        setPhase('error')
        return
      }
      const f = await getFile(s.fileId)
      if (!f) {
        await clearActiveSession()
        setError('The repertoire for this session no longer exists.')
        setPhase('error')
        return
      }
      const st = await loadSettings()
      if (cancelled) return
      // The repertoire may have changed since the session was saved.
      const scope = s.scopeNodeId && f.tree.nodes[s.scopeNodeId] ? s.scopeNodeId : null
      const valid = new Set(deriveCards(f.fileId, f.tree, f.color, scope).map((c) => c.cardId))
      let fixed: TrainingSession = { ...s, scopeNodeId: scope, queue: s.queue.filter((id) => valid.has(id)) }
      if (fixed.current && (!valid.has(fixed.current.cardId) || !f.tree.nodes[fixed.current.nodeId])) {
        fixed = { ...fixed, current: null }
      }
      lastTick.current = Date.now()
      sessionRef.current = fixed
      setFile(f)
      setSettings(st)
      setSession(fixed)
      if (fixed.finished) {
        await finish(fixed, f)
        return
      }
      const cardsNow = deriveCards(f.fileId, f.tree, f.color, scope)
      const map = new Map(cardsNow.map((c) => [c.cardId, c]))
      const at = fixed.current
      const card = at ? map.get(at.cardId) : undefined
      if (at && card && at.answered !== 'right') {
        // Back to the position being asked, or to the mistake being shown.
        const next: NextCard = { cardId: at.cardId, nodeId: at.nodeId, followed: false }
        await present(next, f, fixed, st, undefined, at.answered === 'wrong' ? card : undefined)
        return
      }
      // The last card was done: go on from there.
      const after = at && card ? (card.kind === 'move' ? childFor(f.tree, card, at.nodeId, card.moves[0])?.id : at.nodeId) : undefined
      const next = chooseNext(fixed, { tree: f.tree, cards: map, order: st.order }, after)
      if (next) await present(next, f, fixed, st)
      else await finish(fixed, f)
    })()
    return () => {
      cancelled = true
      runId.current++
    }
  }, [finish, present])

  /** Go on to the next card after an accepted move. */
  const continueTraining = useCallback(async () => {
    const s = sessionRef.current
    if (!s || !file || !settings) return
    const from = answeredNodeRef.current ?? undefined
    const next = chooseNext(s, { tree: file.tree, cards: cardMap, order: settings.order }, from)
    if (!next) {
      await finish(s, file)
      return
    }
    await present(next, file, s, settings, from)
  }, [file, settings, cardMap, finish, present])

  /** Move on by itself after a moment, unless something else happened meanwhile. */
  async function autoContinue(ms: number) {
    const myRun = runId.current
    await sleep(ms)
    if (runId.current !== myRun) return
    if (markingRef.current) heldRef.current = true
    else continueTraining()
  }

  /** "Mark for review": open the dialog with the note for this position. */
  function openMark(at: { cardId: string; nodeId: string } | null | undefined) {
    if (!at || !sessionRef.current) return
    markingRef.current = true
    setMarking(markFor(sessionRef.current, at))
  }

  /** Close the dialog, saving what `change` makes of the session. */
  async function closeMark(change?: (s: TrainingSession) => TrainingSession) {
    setMarking(null)
    markingRef.current = false
    if (change && sessionRef.current) {
      // Time on the results screen is not training time.
      if (sessionRef.current.finished) lastTick.current = Date.now()
      await persist(change(sessionRef.current))
    }
    if (heldRef.current) {
      heldRef.current = false
      continueTraining()
    }
  }

  async function handleMove(move: PlayedMove) {
    const s = sessionRef.current
    if (!s?.current || !file) return
    const card = cardMap.get(s.current.cardId)
    if (!card || card.kind !== 'move') return
    const node = file.tree.nodes[s.current.nodeId]

    if (!checkAnswer(card, move.uci)) {
      if (!failedThisCard.current) {
        failedThisCard.current = true
        await persist(recordAnswer(s, card.cardId, false))
        if (isGraded(s, card.cardId)) await gradeCard(file.fileId, card.cardId, false)
      }
      // Put the piece back and show the repertoire move(s).
      setFen(node.fen)
      setLastMove(node.uci || undefined)
      setResetKey((k) => k + 1)
      showMistake(card, file, node)
      return
    }

    // A right move.
    const child = childFor(file.tree, card, node.id, move.uci)
    answeredNodeRef.current = child?.id ?? null
    setFen(move.fen)
    setLastMove(move.uci)
    setShapes([])

    if (failedThisCard.current) {
      // A retry after a wrong answer: no new grade, just continue.
      await persist({ ...s, current: { ...s.current, answered: 'right' } })
      setFeedback({ kind: 'retry-ok', text: 'That’s it.', comment: child?.comment })
    } else {
      await persist(recordAnswer(s, card.cardId, true))
      if (isGraded(s, card.cardId)) await gradeCard(file.fileId, card.cardId, true)
      setFeedback({ kind: 'correct', text: 'Correct', comment: child?.comment })
    }

    // Pause for a comment so it can be read; otherwise move on.
    setPhase('correct')
    if (!child?.comment) await autoContinue(AUTO_CONTINUE_MS)
  }

  /** Grade a question answer and show the result. */
  async function answerQuestion(card: QuestionCard, answer: (number | string)[]) {
    const s = sessionRef.current
    if (!s?.current || !file || phase !== 'await') return
    const q = card.question
    const correct = checkQuestion(q, answer)
    setPicked(answer)
    setViewId(null)
    await persist(recordAnswer(s, card.cardId, correct))
    if (isGraded(s, card.cardId)) await gradeCard(file.fileId, card.cardId, correct)
    // The line goes on from the position the question was about.
    answeredNodeRef.current = s.current.nodeId
    if (!correct) showMistake(card, file, file.tree.nodes[s.current.nodeId])
    if (q.kind === 'squares') {
      // The tapped squares that are wrong are shown too.
      setShapes([...q.squares.map((sq) => `G${sq}`), ...answer.filter((sq) => !q.squares.includes(sq as string)).map((sq) => `R${sq}`)])
    }
    if (correct) {
      setFeedback({ kind: 'correct', text: 'Correct' })
      setPhase('correct')
      await autoContinue(AUTO_CONTINUE_MS * 2)
    }
  }

  /**
   * A tap on an option or square. Options are only selected, also when one
   * answer is right: answering at once would give away how many there are.
   * A question with one correct square is answered at once.
   */
  function pick(card: QuestionCard, value: number | string) {
    if (phase !== 'await') return
    const q = card.question
    if (q.kind === 'squares' && q.squares.length === 1) {
      answerQuestion(card, [value])
      return
    }
    setPicked((p) => (p.includes(value) ? p.filter((x) => x !== value) : [...p, value]))
  }

  /** Tick or untick a position in the results as looked at. */
  async function tickLookedAt(cardId: string, looked: boolean) {
    if (!sessionRef.current) return
    // Time on the results screen is not training time.
    lastTick.current = Date.now()
    await persist(setLookedAt(sessionRef.current, cardId, looked))
  }

  /** Open a position from the results in the editor; that ticks it as looked at. */
  async function openResult(cardId: string, nodeId: string, note?: string) {
    await tickLookedAt(cardId, true)
    if (file) onOpenPosition(file.fileId, nodeId, 'Back to the results', note)
  }

  /** Start the same Drill (same repertoire and positions) again. */
  async function drillAgain() {
    if (!session || !settings) return
    const result = await startTraining(session.fileId, 'drill', session.scopeNodeId, settings.newPerDay, [], session)
    if (result.ok) onRestart()
    else setRestartError(result.reason)
  }

  /** A new round with only this round's mistakes, or with the marked positions too. */
  async function redo(what: 'mistakes' | 'all') {
    if (!session) return
    const result = await startRedo(session, what)
    if (result.ok) onRestart()
    else setRestartError(result.reason)
  }

  /** Leave the results. */
  async function done() {
    await clearActiveSession()
    onExit()
  }

  /** "Review all": go on to the next repertoire with something due. */
  async function reviewNext() {
    if (!session?.nextFiles || !settings) return
    const result = await startReviewChain(session.nextFiles, settings.newPerDay)
    if (result.ok) onRestart()
    else setRestartError('Nothing else is due. All done!')
  }

  /** Open the position in the editor; the session waits, saved as it is. */
  async function pauseAndOpen() {
    const s = sessionRef.current
    if (!s?.current) return
    runId.current++
    await persist(s)
    const note = s.marks?.find((m) => m.cardId === s.current?.cardId)?.note
    onOpenPosition(s.fileId, s.current.nodeId, `Back to ${s.mode === 'review' ? 'Review' : 'Drill'}`, note)
  }

  /** "End session": ask first, as the positions left cannot be returned to. */
  function askEnd() {
    markingRef.current = true
    setConfirming('end')
  }

  /** Not ending after all: go on. */
  function cancelEnd() {
    setConfirming(null)
    closeMark()
  }

  async function endSession() {
    setConfirming(null)
    markingRef.current = false
    heldRef.current = false
    runId.current++
    if (sessionRef.current && file) await finish(sessionRef.current, file)
  }

  function isMarkedCard(cardId: string | undefined): boolean {
    return !!session?.marks?.some((m) => m.cardId === cardId)
  }

  function isLookedAt(cardId: string): boolean {
    return !!session?.lookedAt?.includes(cardId)
  }

  /** The right answer to a card, in words. */
  function answerText(card: Card): string {
    if (card.kind === 'question') return questionAnswerText(card.question)
    return card.moves.map((u) => sanFor(file!.tree, card, u)).join(' / ')
  }

  /** An answered position for the mark dialog: the moves to it, the board and its answer. */
  function describe(at: { cardId: string; nodeId: string }): MarkedPosition | undefined {
    const card = cardMap.get(at.cardId)
    const node = file?.tree.nodes[at.nodeId]
    if (!card || !file || !node) return undefined
    const where = node.ply > 0 ? lineText(file.tree, at.nodeId) : 'Start position'
    return {
      text: `${where} → ${answerText(card)}`,
      question: card.kind === 'question' ? card.question.prompt : undefined,
      fen: node.fen,
      lastMove: node.uci || undefined,
      orientation: file.color === 'both' ? sideToMove(node.fen) : file.color,
      shapes: answerShapes(card),
    }
  }

  /** The session waits for a tap on Continue (a comment or a wrong answer to read). */
  const showContinue = (phase === 'correct' && !!feedback?.comment) || phase === 'answered'
  /**
   * The moves that can be looked through by hand: up to the position on the
   * board, never further, as that would show the answer. Empty while the
   * session moves the pieces itself.
   */
  const line = useMemo(() => {
    const at = session?.current?.nodeId
    if (!file || !at || !(phase === 'await' || phase === 'wrong' || showContinue)) return []
    const end = phase === 'correct' ? (answeredNodeRef.current ?? at) : at
    return file.tree.nodes[end] ? pathTo(file.tree, end) : []
  }, [file, session, phase, showContinue])
  const viewAt = viewId && line.includes(viewId) ? line.indexOf(viewId) : line.length - 1
  const viewing = viewAt < line.length - 1 ? file?.tree.nodes[line[viewAt]] : undefined

  /** Show position `i` of the line; the last one is the position being asked. */
  const goTo = useCallback(
    (i: number) => {
      if (line.length) setViewId(i >= line.length - 1 ? null : line[Math.max(0, i)])
    },
    [line],
  )

  // The arrow keys go through the line too, as in the editor.
  useEffect(() => {
    if (marking || confirming) return
    function onKey(e: KeyboardEvent) {
      const to: Record<string, number> = { ArrowLeft: viewAt - 1, ArrowRight: viewAt + 1, ArrowUp: 0, Home: 0, ArrowDown: Infinity, End: Infinity }
      if (!line.length || !(e.key in to)) return
      e.preventDefault()
      goTo(to[e.key])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [marking, confirming, line, viewAt, goTo])

  // ---- Render ----

  if (phase === 'error') {
    return (
      <main className="file-list-screen">
        <p>{error}</p>
        <button onClick={onExit}>Back</button>
      </main>
    )
  }
  if (!file || !session || !settings) return null

  /** The dialog for the position being marked, if open. */
  const markDialog = marking && (
    <MarkDialog
      mark={marking}
      // Not for the position being asked: that would show its answer.
      position={marking.cardId === session.current?.cardId && !session.finished ? undefined : describe(marking)}
      marked={isMarkedCard(marking.cardId)}
      onSave={(note) => closeMark((s) => setMark(s, { ...marking, note }))}
      onRemove={() => closeMark((s) => removeMark(s, marking.cardId))}
      onClose={() => closeMark()}
    />
  )

  const modeLabel = (session.mode === 'review' ? 'Review' : 'Drill') + (session.redo ? ' redo' : '')

  if (phase === 'summary') {
    const { asked, firstTryCorrect, failed } = session.stats
    /** Mistakes and marked positions still in the repertoire (it may have been edited since). */
    const revisit = toRevisit(session).flatMap((item) => {
      const card = cardMap.get(item.cardId)
      return card ? [{ ...item, card }] : []
    })
    const mistakes = revisit.filter((r) => r.mistake)
    const loss = sessionLoss(session, revisit)
    /** Ask before a button deletes this list; with nothing in it, just go on. */
    const confirmFirst = (doing: string, label: string, action: () => void) => () => (loss ? setConfirming({ doing, label, action }) : action())
    const markedOnly = revisit.length - mistakes.length
    const listTitle = !revisit.some((r) => r.mark) ? 'Mistakes' : mistakes.length ? 'Mistakes and marked positions' : 'Marked positions'
    const last = lastAnswered(session)
    const accuracy = asked ? Math.round((100 * firstTryCorrect) / asked) : 0
    return (
      <main className="file-list-screen summary">
        <header className="screen-header">
          {/* The results are kept: the repertoire list shows a bar to return to them. */}
          <button onClick={onExit} title="Back to repertoires (you can return to these results)">
            ←
          </button>
          <h1>
            {modeLabel} finished · {file.name}
          </h1>
        </header>
        <div className="stat-grid">
          <div>
            <span className="stat-value">{asked}</span>
            <span className="stat-label">asked</span>
          </div>
          <div>
            <span className="stat-value">{accuracy}%</span>
            <span className="stat-label">right first time</span>
          </div>
          <div>
            <span className="stat-value">{formatDuration(session.activeMs)}</span>
            <span className="stat-label">time</span>
          </div>
          {session.mode === 'review' ? (
            <div>
              <span className="stat-value">{nextDue ?? '–'}</span>
              <span className="stat-label">due in next 24 h</span>
            </div>
          ) : (
            <div>
              <span className="stat-value">{failed.length}</span>
              <span className="stat-label">missed</span>
            </div>
          )}
        </div>
        {revisit.length > 0 && (
          <>
            <h2 className="section-title">{listTitle}</h2>
            <p className="hint small">
              Tap a position to open it in the editor; that ticks it as looked at. {revisit.filter((r) => isLookedAt(r.cardId)).length} of{' '}
              {revisit.length} looked at.
            </p>
            <ul className="failure-list">
              {revisit.map(({ card, mistake, mark }) => {
                const nodeId = mark && file.tree.nodes[mark.nodeId] ? mark.nodeId : card.nodeIds[0]
                return (
                  <li key={card.cardId} className={isLookedAt(card.cardId) ? 'looked-at' : ''}>
                    <label className="looked-tick" title="Looked at">
                      <input
                        type="checkbox"
                        aria-label="Looked at"
                        checked={isLookedAt(card.cardId)}
                        onChange={(e) => tickLookedAt(card.cardId, e.target.checked)}
                      />
                    </label>
                    <button onClick={() => openResult(card.cardId, nodeId, mark?.note)}>
                      <span className="failure-main">
                        <span className="failure-badges">
                          {mistake && <span className="badge mistake">✗ Mistake</span>}
                          {mark && <span className="badge marked">⚑ Marked</span>}
                        </span>
                        {lineText(file.tree, nodeId)}
                        {card.kind === 'question' && <span className="failure-question">{card.question.prompt}</span>}
                        {mark?.note && <span className="failure-note">“{mark.note}”</span>}
                      </span>
                      <span className="failure-answer">→ {answerText(card)}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        )}
        {last && cardMap.has(last.cardId) && !isMarkedCard(last.cardId) && (
          <button onClick={() => openMark(last)} title="Add the last position you answered to the list, with an optional note">
            ⚑ Mark last position
          </button>
        )}
        {restartError && <p className="notice">{restartError}</p>}
        <div className="dialog-buttons">
          {mistakes.length > 0 && (
            <button className={markedOnly ? '' : 'primary'} onClick={() => redo('mistakes')} title="Go through only the positions you got wrong">
              Redo mistakes ({mistakes.length})
            </button>
          )}
          {markedOnly > 0 && (
            <button className="primary" onClick={() => redo('all')} title="Go through every position in the list above">
              {mistakes.length ? 'Redo all' : 'Redo marked'} ({revisit.length})
            </button>
          )}
          {session.mode === 'drill' && (
            <button onClick={confirmFirst('Drilling again', 'Delete and drill', drillAgain)} title="Drill all the positions once more">
              Drill again
            </button>
          )}
          {session.nextFiles?.length ? (
            <>
              <button onClick={confirmFirst('Stopping here', 'Yes, delete', done)}>Stop here</button>
              <button className={revisit.length ? '' : 'primary'} onClick={confirmFirst('Going to the next repertoire', 'Delete and go on', reviewNext)} title="Review all: go on to the next repertoire">
                Next repertoire ({session.nextFiles.length} left)
              </button>
            </>
          ) : (
            <button className={revisit.length ? '' : 'primary'} onClick={confirmFirst('Clicking Done', 'Yes, delete', done)}>
              Done
            </button>
          )}
        </div>
        {markDialog}
        {loss && confirming && confirming !== 'end' && (
          <DiscardDialog
            loss={loss}
            doing={confirming.doing}
            confirmLabel={confirming.label}
            onConfirm={() => {
              setConfirming(null)
              confirming.action()
            }}
            onClose={() => setConfirming(null)}
          />
        )}
      </main>
    )
  }

  const node = session.current ? file.tree.nodes[session.current.nodeId] : null
  const currentCard = session.current ? cardMap.get(session.current.cardId) : undefined
  const question = currentCard?.kind === 'question' && phase !== 'replay' && phase !== 'loading' ? currentCard : null
  const squareQuestion = question?.question.kind === 'squares' && phase === 'await' ? question : null
  // While answering a square question, the picked squares are circled.
  const boardShapes = viewing ? [] : squareQuestion ? picked.map((sq) => `B${sq}`) : shapes
  const orientation = file.color === 'both' ? sideToMove(node?.fen ?? fen) : file.color
  const remaining = session.queue.length
  const isMarked = isMarkedCard(session.current?.cardId)
  const previous = session.previous && cardMap.has(session.previous.cardId) ? session.previous : undefined
  const lineMoves = line.length > 1 && <LineMoves tree={file.tree} line={line} at={viewAt} onGoTo={goTo} />

  return (
    <div className="editor training">
      <header className="editor-header">
        <button onClick={onExit} title="Pause (you can resume later)">
          ←
        </button>
        <span className="editor-title">
          {modeLabel} · {file.name}
        </span>
        <span className="training-count">
          {remaining} left
        </span>
      </header>
      <main className="app">
        <section className="board-column">
          {fen && (
            <Board
              fen={viewing ? viewing.fen : fen}
              orientation={orientation}
              lastMove={viewing ? viewing.uci || undefined : lastMove}
              onMove={handleMove}
              shapes={boardShapes}
              resizable
              interactive={!viewing && !question && (phase === 'await' || phase === 'wrong')}
              resetKey={resetKey}
              onSquareClick={squareQuestion && !viewing ? (sq) => pick(squareQuestion, sq) : undefined}
            />
          )}
          <div className="controls">
            <button disabled={viewAt <= 0} onClick={() => goTo(0)} title="Start of the line (Up)">⏮</button>
            <button disabled={viewAt <= 0} onClick={() => goTo(viewAt - 1)} title="Back (Left)">◀</button>
            <button disabled={!viewing} onClick={() => goTo(viewAt + 1)} title="Forward (Right)">▶</button>
            <button disabled={!viewing} onClick={() => goTo(Infinity)} title="Back to the current position (Down)">⏭</button>
          </div>
        </section>
        <section className="side-panel">
          <div className={'training-prompt' + (feedback ? ' ' + feedback.kind : '')}>
            {phase === 'replay' && <span className="hint">Watch the moves…</span>}
            {phase === 'await' && !question && (
              <span>Your move{lineMoves && <> after {lineMoves}</>}</span>
            )}
            {question && (
              <QuestionPrompt
                key={shownCount}
                card={question}
                context={lineMoves || (node && node.ply > 0 ? lineText(file.tree, node.id) : 'Start position')}
                picked={picked}
                answering={phase === 'await'}
                onPick={(v) => pick(question, v)}
                onCheck={() => answerQuestion(question, picked)}
              />
            )}
            {feedback && (
              <>
                <span className="feedback-text">
                  {feedback.kind === 'wrong' ? '✗ ' : '✓ '}
                  {feedback.text}
                </span>
                {feedback.comment && <p className="comment">{feedback.comment}</p>}
              </>
            )}
            {feedback && !question && lineMoves}
            {viewing && (
              <button className="looking-back" onClick={() => goTo(Infinity)}>
                Looking back · return to the current position
              </button>
            )}
            {showContinue && (
              <button className="primary continue" onClick={continueTraining}>
                Continue
              </button>
            )}
          </div>
          <div className="training-actions">
            <button
              className={isMarked ? 'mark-current selected' : 'mark-current'}
              disabled={phase === 'replay'}
              onClick={() => openMark(session.current)}
              title="Look at this position again at the end, whether you get it right or not"
            >
              {isMarked ? '⚑ Marked for review' : '⚑ Mark for review'}
            </button>
            <button
              className={isMarkedCard(previous?.cardId) ? 'mark-previous selected' : 'mark-previous'}
              disabled={!previous}
              onClick={() => openMark(previous)}
              title="Mark the position you answered before this one"
            >
              {isMarkedCard(previous?.cardId) ? '← ⚑ Previous marked' : '← ⚑ Mark previous'}
            </button>
            <button onClick={pauseAndOpen} title="Open this position in the editor; you can come back to where you were">
              Pause & open position
            </button>
            <button onClick={askEnd}>End session</button>
          </div>
          <p className="hint small">
            {session.stats.asked} answered · {session.stats.firstTryCorrect} right first time
            {session.mode === 'drill' ? ' · Drill does not change your review schedule' : ''}
          </p>
        </section>
      </main>
      {markDialog}
      {confirming === 'end' && (
        <Dialog title="End this session?" onClose={cancelEnd}>
          <p>
            {remaining > 0 && `You still have ${remaining} ${remaining === 1 ? 'position' : 'positions'} left, and cannot return to them after ending. `}
            You will go to the results, with your mistakes and marked positions so far. To take a break instead, use ← at the top.
          </p>
          <div className="dialog-buttons">
            <button onClick={cancelEnd}>Cancel</button>
            <button className="danger" onClick={endSession}>
              End session
            </button>
          </div>
        </Dialog>
      )}
    </div>
  )
}

/** The moves of the line, each one a button that shows the position after it. */
function LineMoves({ tree, line, at, onGoTo }: { tree: MoveTree; line: string[]; at: number; onGoTo: (i: number) => void }) {
  return (
    <span className="line-moves">
      {line.map((id, i) => {
        if (i === 0) return null
        const n = tree.nodes[id]
        const no = Math.ceil(n.ply / 2)
        const number = n.ply % 2 === 1 ? `${no}. ` : i === 1 ? `${no}... ` : ''
        return (
          <button key={id} className={i === at ? 'current' : ''} onClick={() => onGoTo(i)}>
            {number}
            {n.san}
          </button>
        )
      })}
    </span>
  )
}

interface MarkedPosition {
  text: string
  /** The question asked there, if it was one. */
  question?: string
  fen: string
  lastMove?: string
  orientation: 'white' | 'black'
  /** Drawings that show the answer. */
  shapes: string[]
}

/** Mark a position for review, with an optional note. */
function MarkDialog({
  mark,
  position,
  marked,
  onSave,
  onRemove,
  onClose,
}: {
  mark: Mark
  /** Which position this is, when it is not the one on the board. */
  position?: MarkedPosition
  /** Already marked: the note can be changed or the mark removed. */
  marked: boolean
  onSave: (note: string) => void
  onRemove: () => void
  onClose: () => void
}) {
  const [note, setNote] = useState(mark.note)
  return (
    // A tap outside the dialog must not throw away what was typed.
    <Dialog title="Mark for review" onClose={() => note === mark.note && onClose()}>
      {position && (
        <>
          <div className="mark-board">
            <Board
              fen={position.fen}
              orientation={position.orientation}
              lastMove={position.lastMove}
              onMove={() => {}}
              shapes={position.shapes}
              interactive={false}
            />
          </div>
          {position.question && <p className="mark-position">{position.question}</p>}
          <p className="hint small mark-position">{position.text}</p>
        </>
      )}
      <label className="field">
        Note (optional)
        <textarea
          className="question-prompt"
          rows={4}
          // With a board to look at, the phone's keyboard must not cover it at once.
          autoFocus={!position}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="What was unclear? What were you thinking?"
        />
      </label>
      <p className="hint small">You will find this position, with your note, in the results at the end.</p>
      <div className="dialog-buttons">
        {marked && (
          <button className="danger push-left" onClick={onRemove}>
            Remove mark
          </button>
        )}
        <button onClick={onClose}>Cancel</button>
        <button className="primary" onClick={() => onSave(note.trim())}>
          {marked ? 'Save' : 'Mark'}
        </button>
      </div>
    </Dialog>
  )
}

/** A question being asked: the prompt plus answer options (choice) or instructions (squares). */
function QuestionPrompt({
  card,
  context,
  picked,
  answering,
  onPick,
  onCheck,
}: {
  card: QuestionCard
  context: ReactNode
  picked: (number | string)[]
  answering: boolean
  onPick: (value: number) => void
  onCheck: () => void
}) {
  const q = card.question
  // Answers in a new random order each time the question is shown, so their
  // position is not memorised instead of the answer. (Indices stay the stored ones.)
  const [order] = useState(() => shuffled(q.kind === 'choice' ? q.options.map((_, i) => i) : []))
  return (
    <div className="question-ask">
      <span className="hint small">Question after {context}</span>
      <strong className="question-text">{q.prompt}</strong>
      {q.kind === 'choice' ? (
        <div className="question-options">
          {order.map((i) => {
            const o = q.options[i]
            const cls = !answering
              ? q.correct.includes(i)
                ? 'right'
                : picked.includes(i)
                  ? 'wrong'
                  : ''
              : picked.includes(i)
                ? 'selected'
                : ''
            return (
              <button key={i} className={cls} disabled={!answering} onClick={() => onPick(i)}>
                {o}
              </button>
            )
          })}
        </div>
      ) : (
        answering && <span className="hint small">Tap {q.squares.length === 1 ? 'the square' : `${q.squares.length} squares`} on the board.</span>
      )}
      {answering && (q.kind === 'choice' || q.squares.length > 1) && (
        <>
          {/* The same words whatever the number of right answers, so it is not given away. */}
          {q.kind === 'choice' && <span className="hint small">Select every correct answer (one or more), then Submit.</span>}
          <button className="primary" disabled={picked.length === 0} onClick={onCheck}>
            Submit
          </button>
        </>
      )}
    </div>
  )
}

/** A copy of `items` in random order (Fisher-Yates). */
function shuffled<T>(items: T[]): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}
