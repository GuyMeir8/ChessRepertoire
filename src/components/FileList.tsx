import { useEffect, useState, type FormEvent } from 'react'
import Dialog from './Dialog'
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
}

type DialogState =
  | { kind: 'new' }
  | { kind: 'rename'; file: FileSummary }
  | { kind: 'delete'; file: FileSummary }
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

export default function FileList({ onOpen }: Props) {
  const [files, setFiles] = useState<FileSummary[] | null>(null)
  const [dialog, setDialog] = useState<DialogState>(null)

  async function reload() {
    setFiles(await listFiles())
  }

  useEffect(() => {
    reload()
  }, [])

  return (
    <main className="file-list-screen">
      <header className="screen-header">
        <h1>Repertoires</h1>
        <button className="primary" onClick={() => setDialog({ kind: 'new' })}>
          + New
        </button>
      </header>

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
                <button onClick={() => setDialog({ kind: 'rename', file: f })}>Rename</button>
                <button
                  onClick={async () => {
                    await duplicateFile(f.fileId)
                    reload()
                  }}
                >
                  Duplicate
                </button>
                <button className="danger" onClick={() => setDialog({ kind: 'delete', file: f })}>
                  Delete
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
