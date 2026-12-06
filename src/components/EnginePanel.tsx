import { useEffect, useMemo, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import { getEngine, type Analysis } from '../engine/engine'
import { formatScore, pvToSan, whiteShare } from '../engine/uci'
import { loadSettings, type AppSettings } from '../model/settings'

interface Props {
  fen: string
  /** Play a move from an engine line (UCI). */
  onPlay: (uci: string) => void
  /** The engine's current best move (for an arrow on the board), or null. */
  onBestMove: (uci: string | null) => void
}

/** Stockfish evaluation and best lines for the position on the board (SPEC §4). Analyses while shown. */
export default function EnginePanel({ fen, onPlay, onBestMove }: Props) {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [analysis, setAnalysis] = useState<Analysis | null>(null)
  const [error, setError] = useState('')
  const fenRef = useRef(fen)
  fenRef.current = fen

  useEffect(() => {
    loadSettings().then(setSettings)
  }, [])

  const gameOver = useMemo(() => {
    const chess = new Chess(fen)
    if (chess.isCheckmate()) return 'Checkmate.'
    if (chess.isStalemate()) return 'Stalemate.'
    if (chess.isDraw()) return 'Draw.'
    return ''
  }, [fen])

  // Analyse whenever the position changes.
  useEffect(() => {
    setAnalysis(null)
    if (!settings || gameOver) return
    const engine = getEngine()
    engine
      .analyze({
        fen,
        multiPv: settings.engineLines,
        depth: settings.engineDepth,
        onUpdate: (a) => {
          if (a.fen === fenRef.current) setAnalysis(a)
        },
      })
      .catch(() => setError(engine.failed ?? 'The engine could not be started.'))
  }, [fen, settings, gameOver])

  // Stop thinking when switched off or when leaving the editor.
  useEffect(() => () => getEngine().stop(), [])

  const best = analysis?.lines[0]?.pv[0]
  useEffect(() => {
    onBestMove(best || null)
  }, [best, onBestMove])

  const top = analysis?.lines[0]

  return (
    <div className="engine-panel">
      <div className="engine-header">
        <span className="panel-label">Stockfish</span>
        {top && <span className="engine-eval">{formatScore(top.score)}</span>}
        {analysis && (
          <span className="hint small">
            depth {analysis.depth}
            {analysis.done ? '' : '…'}
          </span>
        )}
      </div>
      <div className="eval-bar" title="White’s share">
        <div className="eval-white" style={{ width: `${(top ? whiteShare(top.score) : 0.5) * 100}%` }} />
      </div>
      {error ? (
        <p className="notice">{error}</p>
      ) : gameOver ? (
        <p className="hint small">{gameOver}</p>
      ) : !analysis || analysis.lines.length === 0 ? (
        <p className="hint small">Thinking…</p>
      ) : (
        <div className="engine-lines">
          {analysis.lines.map((l) => (
            <button key={l.rank} className="engine-line" onClick={() => onPlay(l.pv[0])} title="Play the first move of this line">
              <span className="engine-score">{formatScore(l.score)}</span>
              <span className="engine-moves">{pvToSan(fen, l.pv).text}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
