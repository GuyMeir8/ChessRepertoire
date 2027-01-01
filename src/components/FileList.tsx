import { useEffect, useState, type FormEvent } from 'react'
import { onSyncedData } from '../sync/status'
import Dialog from './Dialog'
import DiscardDialog from './DiscardDialog'
import StartTrainingDialog from './StartTrainingDialog'
import ImportFlow from './ImportFlow'
import FolderPicker from './FolderPicker'
import {
  createFolder,
  deleteFolder,
  folderAndDescendants,
  folderPath,
  listFolders,
  moveFile,
  moveFolder,
  renameFolder,
  shownParent,
  sortByName,
} from '../model/folders'
import type { Folder } from '../model/db'
import type { Incoming } from '../platform/incoming'
import { exportBackup, exportFolderBackup, exportFolderPgn, exportPgnFile } from '../platform/exportActions'
import { exportVerb } from '../platform/files'
import { loadSettings } from '../model/settings'
import { loadActiveSession, reviewCount, clearActiveSession, startReviewChain } from '../model/sessionStore'
import { sessionLoss, toRevisit, type TrainingMode, type TrainingSession } from '../model/training'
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
  | { kind: 'newMenu' }
  | { kind: 'new' }
  | { kind: 'newFolder' }
  | { kind: 'folderMenu'; folder: Folder }
  | { kind: 'renameFolder'; folder: Folder }
  | { kind: 'moveFolder'; folder: Folder }
  | { kind: 'deleteFolder'; folder: Folder; files: number; folders: number }
  | { kind: 'moveFile'; file: FileSummary }
  | { kind: 'menu'; file: FileSummary }
  | { kind: 'train'; file: FileSummary; mode: TrainingMode }
  | { kind: 'rename'; file: FileSummary }
  | { kind: 'delete'; file: FileSummary }
  | { kind: 'import'; start?: Incoming }
  | null

const FOLDER_KEY = 'openFolder'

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
  const [folders, setFolders] = useState<Folder[]>([])
  /** The folder being shown (null = top level); remembered between visits. */
  const [folderId, setFolderId] = useState<string | null>(() => localStorage.getItem(FOLDER_KEY) || null)

  function openFolder(id: string | null) {
    setFolderId(id)
    if (id) localStorage.setItem(FOLDER_KEY, id)
    else localStorage.removeItem(FOLDER_KEY)
  }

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
    const allFolders = await listFolders()
    setFolders(allFolders)
    // The folder that was open may have been deleted (e.g. on import).
    if (folderId && !allFolders.some((f) => f.folderId === folderId)) openFolder(null)
    setFiles(list)
    setPaused(await loadActiveSession())
    const { newPerDay } = await loadSettings()
    const counts: Record<string, number> = {}
    for (const f of list) counts[f.fileId] = await reviewCount(f.fileId, newPerDay)
    setDue(counts)
  }

  useEffect(() => {
    reload()
    // Changes arriving from another device.
    return onSyncedData(() => void reload())
  }, [])

  const known = new Set(folders.map((f) => f.folderId))
  /** A file's folder as shown (a file whose folder is gone shows at the top level). */
  const fileFolder = (f: FileSummary) => (f.folderId && known.has(f.folderId) ? f.folderId : null)
  const here = folderId && known.has(folderId) ? folderId : null
  const subfolders = sortByName(folders.filter((f) => shownParent(folders, f) === here))
  const filesHere = (files ?? []).filter((f) => fileFolder(f) === here)
  const path = folderPath(folders, here)
  /** Repertoires and due positions in a folder, folders inside it included. */
  function folderSummary(id: string) {
    const ids = new Set(folderAndDescendants(folders, id))
    const inside = (files ?? []).filter((f) => {
      const ff = fileFolder(f)
      return ff !== null && ids.has(ff)
    })
    return { count: inside.length, due: inside.reduce((n, f) => n + (due[f.fileId] ?? 0), 0) }
  }

  /** "Review all": every repertoire here (folders inside included) with something due. */
  const reviewIds = (files ?? [])
    .filter((f) => {
      if (!due[f.fileId]) return false
      if (!here) return true
      const ff = fileFolder(f)
      return ff !== null && folderAndDescendants(folders, here).includes(ff)
    })
    .map((f) => f.fileId)
  const reviewTotal = reviewIds.reduce((n, id) => n + due[id], 0)

  /** Waiting for a yes before the saved session is deleted. */
  const [discarding, setDiscarding] = useState<'discard' | 'reviewAll' | null>(null)
  const loss = paused && sessionLoss(paused)

  async function discard() {
    await clearActiveSession()
    setPaused(null)
  }

  async function reviewAll() {
    setMessage('')
    const { newPerDay } = await loadSettings()
    const result = await startReviewChain(reviewIds, newPerDay)
    if (result.ok) onTrain()
    else {
      setMessage(result.reason)
      reload()
    }
  }

  return (
    <main className="file-list-screen">
      <header className="screen-header">
        {here ? (
          <span className="folder-title">
            <button onClick={() => openFolder(path.length > 1 ? path[path.length - 2].folderId : null)} title="Up one folder" aria-label="Up one folder">
              ←
            </button>
            <span className="folder-title-text">
              <span className="folder-crumbs">
                <button className="link-button" onClick={() => openFolder(null)}>
                  Repertoires
                </button>
                {path.slice(0, -1).map((f) => (
                  <span key={f.folderId}>
                    {' › '}
                    <button className="link-button" onClick={() => openFolder(f.folderId)}>
                      {f.name}
                    </button>
                  </span>
                ))}
              </span>
              <h1>{path[path.length - 1].name}</h1>
            </span>
          </span>
        ) : (
          <h1>Repertoires</h1>
        )}
        <span className="header-buttons">
          <button onClick={onSettings} title="Settings" aria-label="Settings">
            ⚙
          </button>
          <button onClick={() => setDialog({ kind: 'import' })}>Import</button>
          <button className="primary" onClick={() => setDialog({ kind: 'newMenu' })}>
            + New
          </button>
        </span>
      </header>

      {message && <p className="notice">{message}</p>}

      {paused && files && (
        <div className="resume-banner">
          <span>
            {paused.finished ? 'Finished' : 'Unfinished'} {paused.mode === 'review' ? 'Review' : 'Drill'}:{' '}
            {files.find((f) => f.fileId === paused.fileId)?.name ?? 'repertoire'} ·{' '}
            {paused.finished
              ? toRevisit(paused).length
                ? `${toRevisit(paused).length} to look at`
                : 'no mistakes'
              : `${paused.queue.length} left`}
          </span>
          <span className="header-buttons">
            <button onClick={() => (loss ? setDiscarding('discard') : discard())}>Discard</button>
            <button className="primary" onClick={onTrain}>
              {paused.finished ? 'See results' : 'Resume'}
            </button>
          </span>
        </div>
      )}

      {reviewTotal > 0 && (
        <div className="resume-banner">
          <span>
            {reviewTotal} to review in {reviewIds.length} {reviewIds.length === 1 ? 'repertoire' : 'repertoires'}
            {here ? ' in this folder' : ''}
          </span>
          <button className="primary" onClick={() => (loss ? setDiscarding('reviewAll') : reviewAll())} title="Review every repertoire with positions due, one after another">
            Review all
          </button>
        </div>
      )}

      {files === null ? null : files.length === 0 && folders.length === 0 ? (
        <p className="hint">No repertoires yet. Tap “+ New” to create one.</p>
      ) : subfolders.length === 0 && filesHere.length === 0 ? (
        <p className="hint">This folder is empty. Tap “+ New” to add a repertoire or a folder here, or move one in with ⋯ → Move to folder.</p>
      ) : (
        <ul className="file-list">
          {subfolders.map((folder) => {
            const { count, due: dueHere } = folderSummary(folder.folderId)
            return (
              <li key={folder.folderId} className="file-row folder-row">
                <button className="file-open" onClick={() => openFolder(folder.folderId)}>
                  <span className="folder-icon" aria-hidden>
                    📁
                  </span>
                  <span className="file-main">
                    <span className="file-name">{folder.name}</span>
                    <span className="file-meta">
                      {count} repertoire{count === 1 ? '' : 's'}
                      {dueHere ? ` · ${dueHere} to review` : ''}
                    </span>
                  </span>
                </button>
                <span className="file-actions">
                  <button onClick={() => setDialog({ kind: 'folderMenu', folder })} aria-label="More actions" title="Rename, move, share, delete">
                    ⋯
                  </button>
                </span>
              </li>
            )
          })}
          {filesHere.map((f) => (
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

      {dialog?.kind === 'newMenu' && (
        <Dialog title={here ? `New in “${path[path.length - 1].name}”` : 'New'} onClose={() => setDialog(null)}>
          <div className="menu-list">
            <button className="primary" onClick={() => setDialog({ kind: 'new' })}>
              Repertoire <span className="menu-help">A tree of moves to build and train</span>
            </button>
            <button onClick={() => setDialog({ kind: 'newFolder' })}>
              Folder <span className="menu-help">To group repertoires (folders can hold folders too)</span>
            </button>
          </div>
        </Dialog>
      )}

      {dialog?.kind === 'newFolder' && (
        <RenameDialog
          title="New folder"
          initial=""
          placeholder="e.g. Caro-Kann"
          action="Create"
          onClose={() => setDialog(null)}
          onRename={async (name) => {
            await createFolder(name, here)
            setDialog(null)
            reload()
          }}
        />
      )}

      {dialog?.kind === 'folderMenu' && (
        <Dialog title={`📁 ${dialog.folder.name}`} onClose={() => setDialog(null)}>
          <div className="menu-list">
            <button onClick={() => setDialog({ kind: 'renameFolder', folder: dialog.folder })}>Rename</button>
            <button onClick={() => setDialog({ kind: 'moveFolder', folder: dialog.folder })}>Move to folder…</button>
            <button onClick={() => runExport(() => exportFolderBackup(dialog.folder.folderId))}>
              {exportVerb} backup <span className="menu-help">Everything in this folder, for your devices or a friend using this app</span>
            </button>
            <button onClick={() => runExport(() => exportFolderPgn(dialog.folder.folderId))}>
              {exportVerb} as PGN <span className="menu-help">Everything in this folder, one game per repertoire</span>
            </button>
            <button
              className="danger"
              onClick={() => {
                const { count } = folderSummary(dialog.folder.folderId)
                setDialog({
                  kind: 'deleteFolder',
                  folder: dialog.folder,
                  files: count,
                  folders: folderAndDescendants(folders, dialog.folder.folderId).length - 1,
                })
              }}
            >
              Delete
            </button>
          </div>
        </Dialog>
      )}

      {dialog?.kind === 'renameFolder' && (
        <RenameDialog
          title="Rename folder"
          initial={dialog.folder.name}
          onClose={() => setDialog(null)}
          onRename={async (name) => {
            await renameFolder(dialog.folder.folderId, name)
            setDialog(null)
            reload()
          }}
        />
      )}

      {dialog?.kind === 'moveFolder' && (
        <FolderPicker
          title={`Move “${dialog.folder.name}” to…`}
          folders={folders}
          current={shownParent(folders, dialog.folder)}
          movingFolderId={dialog.folder.folderId}
          onClose={() => setDialog(null)}
          onPick={async (target) => {
            await moveFolder(dialog.folder.folderId, target)
            setDialog(null)
            reload()
          }}
        />
      )}

      {dialog?.kind === 'moveFile' && (
        <FolderPicker
          title={`Move “${dialog.file.name}” to…`}
          folders={folders}
          current={fileFolder(dialog.file)}
          onClose={() => setDialog(null)}
          onPick={async (target) => {
            await moveFile(dialog.file.fileId, target)
            setDialog(null)
            reload()
          }}
        />
      )}

      {dialog?.kind === 'deleteFolder' && (
        <Dialog title={`Delete “${dialog.folder.name}”?`} onClose={() => setDialog(null)}>
          {dialog.files === 0 && dialog.folders === 0 ? (
            <>
              <p>The folder is empty.</p>
              <div className="dialog-buttons">
                <button onClick={() => setDialog(null)}>Cancel</button>
                <button
                  className="danger"
                  onClick={async () => {
                    await deleteFolder(dialog.folder.folderId, true)
                    setDialog(null)
                    reload()
                  }}
                >
                  Delete folder
                </button>
              </div>
            </>
          ) : (
            <>
              <p>
                It holds {dialog.files} repertoire{dialog.files === 1 ? '' : 's'}
                {dialog.folders ? ` and ${dialog.folders} folder${dialog.folders === 1 ? '' : 's'}` : ''}.
              </p>
              <div className="menu-list">
                <button
                  className="primary"
                  onClick={async () => {
                    await deleteFolder(dialog.folder.folderId, true)
                    setDialog(null)
                    reload()
                  }}
                >
                  Delete only the folder <span className="menu-help">Its contents move up to where the folder was</span>
                </button>
                <button
                  className="danger"
                  onClick={async () => {
                    await deleteFolder(dialog.folder.folderId, false)
                    setDialog(null)
                    reload()
                  }}
                >
                  Delete the folder and everything in it{' '}
                  <span className="menu-help">All its repertoires and their training history. Cannot be undone.</span>
                </button>
              </div>
              <div className="dialog-buttons">
                <button onClick={() => setDialog(null)}>Cancel</button>
              </div>
            </>
          )}
        </Dialog>
      )}

      {dialog?.kind === 'new' && (
        <NewFileDialog
          onClose={() => setDialog(null)}
          onCreate={async (name, color) => {
            const id = await createFile(name, color, here)
            setDialog(null)
            onOpen(id)
          }}
        />
      )}

      {dialog?.kind === 'menu' && (
        <Dialog title={dialog.file.name} onClose={() => setDialog(null)}>
          <div className="menu-list">
            <button onClick={() => setDialog({ kind: 'rename', file: dialog.file })}>Rename</button>
            <button onClick={() => setDialog({ kind: 'moveFile', file: dialog.file })}>Move to folder…</button>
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
          folderId={here}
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

      {discarding && loss && (
        <DiscardDialog
          loss={loss}
          doing={discarding === 'discard' ? 'Clicking here' : 'Starting a new review'}
          confirmLabel={discarding === 'discard' ? 'Yes, delete' : 'Delete and start'}
          onConfirm={() => {
            setDiscarding(null)
            if (discarding === 'discard') discard()
            else reviewAll()
          }}
          onClose={() => setDiscarding(null)}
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
  title = 'Rename repertoire',
  initial,
  placeholder,
  action = 'Save',
  onClose,
  onRename,
}: {
  title?: string
  initial: string
  placeholder?: string
  action?: string
  onClose: () => void
  onRename: (name: string) => void
}) {
  const [name, setName] = useState(initial)

  function submit(e: FormEvent) {
    e.preventDefault()
    if (name.trim()) onRename(name.trim())
  }

  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={submit}>
        <label className="field">
          Name
          <input autoFocus value={name} placeholder={placeholder} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="dialog-buttons">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!name.trim()}>
            {action}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
