import { useEffect, useState } from 'react'
import Editor from './components/Editor'
import FileList from './components/FileList'
import SettingsScreen from './components/SettingsScreen'
import TrainingScreen from './components/TrainingScreen'
import { requestPersistentStorage } from './model/db'

type Screen =
  | { kind: 'list' }
  | { kind: 'editor'; fileId: string; nodeId?: string }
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

  useEffect(() => {
    requestPersistentStorage()
  }, [])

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
          onBack={toList}
          onTrain={toTraining}
        />
      )
    case 'training':
      return (
        <TrainingScreen
          key={trainingRun}
          onExit={toList}
          onRestart={() => setTrainingRun((n) => n + 1)}
          onOpenPosition={(fileId, nodeId) => setScreen({ kind: 'editor', fileId, nodeId })}
        />
      )
    case 'settings':
      return <SettingsScreen onBack={toList} />
    default:
      return <FileList onOpen={(fileId) => setScreen({ kind: 'editor', fileId })} onTrain={toTraining} onSettings={() => setScreen({ kind: 'settings' })} />
  }
}

export default App
