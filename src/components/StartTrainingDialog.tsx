import { useState } from 'react'
import Dialog from './Dialog'
import { loadSettings } from '../model/settings'
import { startTraining } from '../model/sessionStore'
import type { TrainingMode } from '../model/training'

interface Props {
  fileId: string
  /** Offer "from this position" when set (the editor's current move). */
  scopeNodeId?: string | null
  scopeLabel?: string
  initialMode?: TrainingMode
  onClose: () => void
  onStarted: () => void
}

/** Choose Review or Drill and whole file vs. from the current position. */
export default function StartTrainingDialog({ fileId, scopeNodeId, scopeLabel, initialMode = 'review', onClose, onStarted }: Props) {
  const [mode, setMode] = useState<TrainingMode>(initialMode)
  const [useScope, setUseScope] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  async function start() {
    setBusy(true)
    const settings = await loadSettings()
    const result = await startTraining(fileId, mode, useScope && scopeNodeId ? scopeNodeId : null, settings.newPerDay)
    setBusy(false)
    if (result.ok) onStarted()
    else setMessage(result.reason)
  }

  return (
    <Dialog title="Train" onClose={onClose}>
      <div className="field">
        Mode
        <div className="segmented">
          <button type="button" className={mode === 'review' ? 'selected' : ''} onClick={() => setMode('review')}>
            Review
          </button>
          <button type="button" className={mode === 'drill' ? 'selected' : ''} onClick={() => setMode('drill')}>
            Drill
          </button>
        </div>
        <span className="hint small">
          {mode === 'review'
            ? 'Positions that are due, scheduled by spaced repetition.'
            : 'Every position once, in random order; missed ones come back until you get them right. Does not change your review schedule.'}
        </span>
      </div>
      {scopeNodeId && (
        <div className="field">
          Positions
          <div className="segmented">
            <button type="button" className={!useScope ? 'selected' : ''} onClick={() => setUseScope(false)}>
              Whole repertoire
            </button>
            <button type="button" className={useScope ? 'selected' : ''} onClick={() => setUseScope(true)}>
              From {scopeLabel ?? 'here'}
            </button>
          </div>
        </div>
      )}
      {message && <p className="notice">{message}</p>}
      <div className="dialog-buttons">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" onClick={start} disabled={busy}>
          Start
        </button>
      </div>
    </Dialog>
  )
}
