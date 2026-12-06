import { useEffect, useState } from 'react'
import { ExplorerError, fetchExplorer, formatCount, resultShares, type ExplorerDb, type ExplorerResult } from '../explorer/lichess'
import { loadLichessToken, loadSettings, type AppSettings } from '../model/settings'

interface Props {
  /** Moves from the start to the position on the board, in UCI. */
  moves: string[]
  on: boolean
  onToggle: (on: boolean) => void
  /** Play a move from the list (UCI). */
  onPlay: (uci: string) => void
  /** Moves already in the repertoire here (UCI), to mark them. */
  repertoireMoves: string[]
}

/** Wait this long after the last move before asking Lichess (stepping through moves quickly). */
const DEBOUNCE_MS = 300

const DB_KEY = 'explorerDb'
/** Moves listed before "Show all". */
const SHORT_LIST = 8

/** Lichess opening explorer for the position on the board (SPEC §4). */
export default function ExplorerPanel({ moves, on, onToggle, onPlay, repertoireMoves }: Props) {
  const [db, setDb] = useState<ExplorerDb>(() => (localStorage.getItem(DB_KEY) === 'lichess' ? 'lichess' : 'masters'))
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [result, setResult] = useState<ExplorerResult | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const key = moves.join(',')

  useEffect(() => {
    loadSettings().then(setSettings)
    loadLichessToken().then(setToken)
  }, [])

  function chooseDb(next: ExplorerDb) {
    setDb(next)
    localStorage.setItem(DB_KEY, next)
  }

  useEffect(() => {
    if (!on || !settings || token === null) return
    const controller = new AbortController()
    setLoading(true)
    setError('')
    const timer = setTimeout(() => {
      fetchExplorer(db, key ? key.split(',') : [], settings.explorer, token, controller.signal)
        .then((r) => {
          setResult(r)
          setLoading(false)
        })
        .catch((e) => {
          if ((e as Error).name === 'AbortError') return
          setResult(null)
          setError(e instanceof ExplorerError ? e.message : 'The explorer could not be loaded.')
          setLoading(false)
        })
    }, DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [on, db, key, settings, token])

  const total = result ? result.white + result.draws + result.black : 0

  return (
    <div className="explorer-panel">
      <div className="engine-header">
        <button className={on ? 'selected' : ''} onClick={() => onToggle(!on)} title="Lichess opening explorer (needs internet)">
          Explorer {on ? 'ON' : 'OFF'}
        </button>
        {on && (
          <div className="segmented explorer-db">
            <button className={db === 'masters' ? 'selected' : ''} onClick={() => chooseDb('masters')}>
              Masters
            </button>
            <button className={db === 'lichess' ? 'selected' : ''} onClick={() => chooseDb('lichess')}>
              Lichess
            </button>
          </div>
        )}
      </div>
      {on && (
        <>
          {result?.opening && (
            <div className="explorer-opening">
              <span className="explorer-eco">{result.opening.eco}</span> {result.opening.name}
            </div>
          )}
          {error ? (
            <p className="notice">{error}</p>
          ) : !result ? (
            <p className="hint small">Loading…</p>
          ) : result.moves.length === 0 ? (
            <p className="hint small">No games in this database reach this position.</p>
          ) : (
            <table className={'explorer-table' + (loading ? ' stale' : '')}>
              <thead>
                <tr>
                  <th>Move</th>
                  <th className="num">Games</th>
                  <th>White / Draw / Black</th>
                </tr>
              </thead>
              <tbody>
                {(showAll ? result.moves : result.moves.slice(0, SHORT_LIST)).map((m) => {
                  const games = m.white + m.draws + m.black
                  const [w, d, b] = resultShares(m)
                  const inRep = repertoireMoves.includes(m.uci)
                  return (
                    <tr key={m.uci} onClick={() => onPlay(m.uci)} title={`Play ${m.san} · average rating ${m.averageRating}`}>
                      <td className="explorer-move">
                        {m.san}
                        {inRep && (
                          <span className="explorer-in-rep" title="In your repertoire">
                            ✓
                          </span>
                        )}
                      </td>
                      <td className="num">
                        {formatCount(games)}
                        <span className="explorer-pct"> {total ? Math.round((100 * games) / total) : 0}%</span>
                      </td>
                      <td>
                        <div className="result-bar">
                          <span className="rb-white" style={{ width: `${w}%` }}>
                            {w >= 12 ? `${w}%` : ''}
                          </span>
                          <span className="rb-draw" style={{ width: `${d}%` }}>
                            {d >= 12 ? `${d}%` : ''}
                          </span>
                          <span className="rb-black" style={{ width: `${b}%` }}>
                            {b >= 12 ? `${b}%` : ''}
                          </span>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
          {result && !error && result.moves.length > SHORT_LIST && (
            <button className="link-button" onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Show fewer' : `Show all ${result.moves.length} moves`}
            </button>
          )}
        </>
      )}
    </div>
  )
}
