import { useEffect, useState, type FormEvent } from 'react'
import Dialog from './Dialog'
import StartTrainingDialog from './StartTrainingDialog'
import ImportFlow from './ImportFlow'
import type { Incoming } from '../platform/incoming'
import { exportBackup, exportPgnFile } from '../platform/exportActions'
import { exportVerb } from '../platform/files'
import { loadSettings } from '../model/settings'
import { loadActiveSession, reviewCount, clearActiveSession } from '../model/sessionStore'
import type { TrainingMode, TrainingSession } from '../model/training'
import {
  createFile,
  deleteFile,
  duplicateFile,
  listFiles,
  renameFile,
  type FileSummary,
  type RepColor,
} from '../model/db'

interface Props {
  onOpen: (fileId: string) => void
  /** Go to the training screen (a session has been started or is being resumed). */
  onTrain: () => void
  onSettings: () => void
  /** Something handed to the app to import; opens the Import dialog. */
  incoming?: Incoming | null
  onIncomingTaken?: () => void
}

type DialogState =
  | { kind: 'new' }
  | { kind: 'menu'; file: FileSummary }
  | { kind: 'train'; file: FileSummary; mode: TrainingMode }
  | { kind: 'rename'; file: FileSummary }
  | { kind: 'delete'; file: FileSummary }
  | { kind: 'import'; start?: Incoming }
  | null

const COLOR_LABEL: Record<RepColor, string> = { white: 'White', black: 'Black', both: 'Both' }

function formatDate(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export default function FileList({ onOpen, onTrain, onSettings, incoming, onIncomingTaken }: Props) {
  const [files, setFiles] = useState<FileSummary[] | null>(null)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [due, setDue] = useState<Record<string, number>>({})
  const [paused, setPaused] = useState<TrainingSession | null>(null)
  const [message, setMessage] = useState('')

  /** Restarts the Import dialog when something new arrives while it is open. */
  const [importRun, setImportRun] = useState(0)

  useEffect(() => {
    if (!incoming) return
    setImportRun((n) => n + 1)
    setDialog({ kind: 'import', start: incoming })
    onIncomingTaken?.()
  }, [incoming, onIncomingTaken])

  async function runExport(action: () => Promise<unknown>) {
    setDialog(null)
    setMessage('')
    try {
      await action()
    } catch (e) {
      setMessage(`Export failed: ${(e as Error).message || e}`)
    }
  }

  async function reload() {
    const list = await listFiles()
    setFiles(list)
    setPaused(await loadActiveSession())
    const { newPerDay } = await loadSettings()
    const counts: Record<string, number> = {}
    for (const f of list) counts[f.fileId] = await reviewCount(f.fileId, newPerDay)
    setDue(counts)
  }

  useEffect(() => {
    reload()
  }, [])

  return (
    <main className="file-list-screen">
      <header className="screen-header">
        <h1>Repertoires</h1>
        <span className="header-buttons">
          <button onClick={onSettings} title="Settings" aria-label="Settings">
            ⚙
          </button>
          <button onClick={() => setDialog({ kind: 'import' })}>Import</button>
          <button className="primary" onClick={() => setDialog({ kind: 'new' })}>
            + New
          </button>
        </span>
      </header>

      {message && <p className="notice">{message}</p>}

      {paused && files && (
        <div className="resume-banner">
          <span>
            Unfinished {paused.mode === 'review' ? 'Review' : 'Drill'}:{' '}
            {files.find((f) => f.fileId === paused.fileId)?.name ?? 'repertoire'} · {paused.queue.length} left
          </span>
          <span className="header-buttons">
            <button
              onClick={async () => {
                await clearActiveSession()
                setPaused(null)
              }}
            >
              Discard
            </button>
            <button className="primary" onClick={onTrain}>
              Resume
            </button>
          </span>
        </div>
      )}

      {files === null ? null : files.length === 0 ? (
        <p className="hint">No repertoires yet. Tap “+ New” to create one.</p>
      ) : (
        <ul className="file-list">
          {files.map((f) => (
            <li key={f.fileId} className="file-row">
              <button className="file-open" onClick={() => onOpen(f.fileId)}>
                <span className={`color-dot ${f.color}`} title={COLOR_LABEL[f.color]} />
                <span className="file-main">
                  <span className="file-name">{f.name}</span>
                  <span className="file-meta">
                    {COLOR_LABEL[f.color]} · {f.positions} positions · edited {formatDate(f.modifiedAt)} on{' '}
                    {f.lastEditedOn}
                  </span>
                </span>
              </button>
              <span className="file-actions">
                <button
                  className={due[f.fileId] ? 'primary' : ''}
                  disabled={!due[f.fileId]}
                  onClick={() => setDialog({ kind: 'train', file: f, mode: 'review' })}
                  title="Review the positions that are due"
                >
                  Review{due[f.fileId] ? ` · ${due[f.fileId]}` : ''}
                </button>
                <button onClick={() => setDialog({ kind: 'train', file: f, mode: 'drill' })} title="Practise all positions">
                  Drill
                </button>
                <button onClick={() => setDialog({ kind: 'menu', file: f })} aria-label="More actions" title="Rename, export, delete">
                  ⋯
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {dialog?.kind === 'new' && (
        <NewFileDialog
          onClose={() => setDialog(null)}
          onCreate={async (name, color) => {
            const id = await createFile(name, color)
            setDialog(null)
            onOpen(id)
          }}
        />
      )}

      {dialog?.kind === 'menu' && (
        <Dialog title={dialog.file.name} onClose={() => setDialog(null)}>
          <div className="menu-list">
            <button onClick={() => setDialog({ kind: 'rename', file: dialog.file })}>Rename</button>
            <button
              onClick={async () => {
                await duplicateFile(dialog.file.fileId)
                setDialog(null)
                reload()
              }}
            >
              Duplicate
            </button>
            <button onClick={() => runExport(() => exportBackup([dialog.file.fileId]))}>
              {exportVerb} backup <span className="menu-help">For your other devices; includes training progress</span>
            </button>
            <button onClick={() => runExport(() => exportPgnFile(dialog.file.fileId))}>
              {exportVerb} as PGN <span className="menu-help">For other chess apps, Lichess, or friends</span>
            </button>
            <button className="danger" onClick={() => setDialog({ kind: 'delete', file: dialog.file })}>
              Delete
            </button>
          </div>
        </Dialog>
      )}

      {dialog?.kind === 'import' && (
        <ImportFlow
          key={importRun}
          start={dialog.start}
          onClose={(changed) => {
            setDialog(null)
            if (changed) reload()
          }}
          onOpen={(fileId) => {
            setDialog(null)
            onOpen(fileId)
          }}
        />
      )}

      {dialog?.kind === 'train' && (
        <StartTrainingDialog
          fileId={dialog.file.fileId}
          initialMode={dialog.mode}
          onClose={() => setDialog(null)}
          onStarted={onTrain}
        />
      )}

      {dialog?.kind === 'rename' && (
        <RenameDialog
          initial={dialog.file.name}
          onClose={() => setDialog(null)}
          onRename={async (name) => {
            await renameFile(dialog.file.fileId, name)
            setDialog(null)
            reload()
          }}
        />
      )}

      {dialog?.kind === 'delete' && (
        <Dialog title="Delete repertoire?" onClose={() => setDialog(null)}>
          <p>
            “{dialog.file.name}” and all its moves will be deleted from this device. This cannot be undone.
          </p>
          <div className="dialog-buttons">
            <button onClick={() => setDialog(null)}>Cancel</button>
            <button
              className="danger"
              onClick={async () => {
                await deleteFile(dialog.file.fileId)
                setDialog(null)
                reload()
              }}
            >
              Delete
            </button>
          </div>
        </Dialog>
      )}
    </main>
  )
}

function NewFileDialog({
  onClose,
  onCreate,
}: {
  onClose: () => void
  onCreate: (name: string, color: RepColor) => void
}) {
  const [name, setName] = useState('')
  const [color, setColor] = useState<RepColor>('white')

  function submit(e: FormEvent) {
    e.preventDefault()
    if (name.trim()) onCreate(name.trim(), color)
  }

  return (
    <Dialog title="New repertoire" onClose={onClose}>
      <form onSubmit={submit}>
        <label className="field">
          Name
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Caro-Kann" />
        </label>
        <div className="field">
          Color
          <div className="segmented">
            {(['white', 'black', 'both'] as const).map((c) => (
              <button
                type="button"
                key={c}
                className={color === c ? 'selected' : ''}
                onClick={() => setColor(c)}
              >
                {COLOR_LABEL[c]}
              </button>
            ))}
          </div>
        </div>
        <div className="dialog-buttons">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!name.trim()}>
            Create
          </button>
        </div>
      </form>
    </Dialog>
  )
}

function RenameDialog({
  initial,
  onClose,
  onRename,
}: {
  initial: string
  onClose: () => void
  onRename: (name: string) => void
}) {
  const [name, setName] = useState(initial)

  function submit(e: FormEvent) {
    e.preventDefault()
    if (name.trim()) onRename(name.trim())
  }

  return (
    <Dialog title="Rename repertoire" onClose={onClose}>
      <form onSubmit={submit}>
        <label className="field">
          Name
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="dialog-buttons">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!name.trim()}>
            Save
          </button>
        </div>
      </form>
    </Dialog>
  )
}
