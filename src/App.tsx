import { useCallback, useEffect, useState } from 'react'
import Editor from './components/Editor'
import FileList from './components/FileList'
import SettingsScreen from './components/SettingsScreen'
import TrainingScreen from './components/TrainingScreen'
import { requestPersistentStorage } from './model/db'
import { startSyncIfSignedIn } from './sync/status'
import { startLiveUpdate } from './platform/liveUpdate'
import { startReminderUpkeep } from './platform/notifications'
import { listenForIncoming, type Incoming } from './platform/incoming'
import Dialog from './components/Dialog'

type Screen =
  | { kind: 'list' }
  /** `backLabel`: opened from training, with a button to go back to it; `note`: written when marking the position. */
  | { kind: 'editor'; fileId: string; nodeId?: string; backLabel?: string; note?: string }
  | { kind: 'training' }
  | { kind: 'settings' }

// Remember the screen so reopening the app returns to it (an open file, or
// an unfinished training session).
const SCREEN_KEY = 'screen'

function loadScreen(): Screen {
  try {
    const saved = JSON.parse(localStorage.getItem(SCREEN_KEY) ?? 'null') as Screen | null
    if (saved?.kind === 'editor' || saved?.kind === 'training') return saved
  } catch {
    // Ignore a damaged value.
  }
  // Older versions stored only the open file.
  const legacy = localStorage.getItem('openFileId')
  return legacy ? { kind: 'editor', fileId: legacy } : { kind: 'list' }
}

function App() {
  const [screen, setScreen] = useState<Screen>(loadScreen)
  /** Bumped to start the training screen afresh (e.g. "Drill again"). */
  const [trainingRun, setTrainingRun] = useState(0)
  /** A file or text handed to the app by Android, waiting for the Import dialog. */
  const [incoming, setIncoming] = useState<Incoming | null>(null)
  const [incomingError, setIncomingError] = useState('')

  useEffect(() => {
    requestPersistentStorage()
    startSyncIfSignedIn()
    startReminderUpkeep()
    startLiveUpdate()
    listenForIncoming(
      (item) => {
        setIncoming(item)
        // Importing happens on the repertoire list (training progress is kept).
        setScreen({ kind: 'list' })
      },
      (message) => {
        setIncomingError(message)
        setScreen({ kind: 'list' })
      },
    )
  }, [])

  const takeIncoming = useCallback(() => setIncoming(null), [])

  useEffect(() => {
    localStorage.setItem(SCREEN_KEY, JSON.stringify(screen))
    localStorage.removeItem('openFileId')
  }, [screen])

  const toList = () => setScreen({ kind: 'list' })
  const toTraining = () => setScreen({ kind: 'training' })

  switch (screen.kind) {
    case 'editor':
      return (
        <Editor
          key={screen.fileId + (screen.nodeId ?? '')}
          fileId={screen.fileId}
          initialNodeId={screen.nodeId}
          backLabel={screen.backLabel}
          note={screen.note}
          onBack={toList}
          onTrain={toTraining}
          onOpenFile={(fileId) => setScreen({ kind: 'editor', fileId, backLabel: screen.backLabel })}
        />
      )
    case 'training':
      return (
        <TrainingScreen
          key={trainingRun}
          onExit={toList}
          onRestart={() => setTrainingRun((n) => n + 1)}
          onOpenPosition={(fileId, nodeId, backLabel, note) => setScreen({ kind: 'editor', fileId, nodeId, backLabel, note })}
        />
      )
    case 'settings':
      return <SettingsScreen onBack={toList} />
    default:
      return (
        <>
          <FileList
            onOpen={(fileId) => setScreen({ kind: 'editor', fileId })}
            onTrain={toTraining}
            onSettings={() => setScreen({ kind: 'settings' })}
            incoming={incoming}
            onIncomingTaken={takeIncoming}
          />
          {incomingError && (
            <Dialog title="Import" onClose={() => setIncomingError('')}>
              <p className="notice">{incomingError}</p>
              <div className="dialog-buttons">
                <button onClick={() => setIncomingError('')}>Close</button>
              </div>
            </Dialog>
          )}
        </>
      )
  }
}

export default App
