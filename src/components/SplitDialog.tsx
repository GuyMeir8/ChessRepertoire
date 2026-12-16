import { useEffect, useState, type FormEvent } from 'react'
import Dialog from './Dialog'
import type { Folder, RepColor, RepertoireFile } from '../model/db'
import { folderTree, listFolders } from '../model/folders'
import { createFromLine, type SplitContent } from '../model/split'

interface Props {
  file: RepertoireFile
  nodeId: string
  /** "4. O-O", for the title and the suggested name. */
  moveLabel: string
  onClose: () => void
  onCreated: (fileId: string) => void
}

const COLORS: { value: RepColor; label: string }[] = [
  { value: 'white', label: 'White' },
  { value: 'black', label: 'Black' },
  { value: 'both', label: 'Both' },
]

/** "New repertoire from this line": split part of a file into its own file. */
export default function SplitDialog({ file, nodeId, moveLabel, onClose, onCreated }: Props) {
  const [name, setName] = useState(`${file.name} – ${moveLabel}`)
  const [color, setColor] = useState<RepColor>(file.color)
  const [folderId, setFolderId] = useState<string | null>(file.folderId ?? null)
  const [content, setContent] = useState<SplitContent>('line')
  const [folders, setFolders] = useState<Folder[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    listFolders().then(setFolders)
  }, [])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return
    try {
      onCreated(await createFromLine(file.fileId, nodeId, { name: name.trim(), color, folderId, content }))
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <Dialog title={`New repertoire from ${moveLabel}`} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="menu-list split-content">
          <button type="button" className={content === 'line' ? 'primary' : ''} onClick={() => setContent('line')}>
            Only this line <span className="menu-help">The moves leading here, then everything after this move</span>
          </button>
          <button type="button" className={content === 'all' ? 'primary' : ''} onClick={() => setContent('all')}>
            The whole repertoire <span className="menu-help">A full copy, with this line made the main line</span>
          </button>
        </div>
        <label className="field">
          Name
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="field">
          Color
          <div className="segmented">
            {COLORS.map((c) => (
              <button type="button" key={c.value} className={color === c.value ? 'selected' : ''} onClick={() => setColor(c.value)}>
                {c.label}
              </button>
            ))}
          </div>
        </div>
        <label className="field">
          Folder
          <select value={folderId ?? ''} onChange={(e) => setFolderId(e.target.value || null)}>
            <option value="">Top level (no folder)</option>
            {(folders ? folderTree(folders) : []).map(({ folder, depth }) => (
              <option key={folder.folderId} value={folder.folderId}>
                {'  '.repeat(depth)}📁 {folder.name}
              </option>
            ))}
          </select>
        </label>
        <p className="hint small">
          “{file.name}” stays as it is. Training progress for these positions is copied to the new repertoire.
        </p>
        {error && <p className="notice">{error}</p>}
        <div className="dialog-buttons">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!name.trim()}>
            Create and open
          </button>
        </div>
      </form>
    </Dialog>
  )
}
