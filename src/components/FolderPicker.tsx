import Dialog from './Dialog'
import type { Folder } from '../model/db'
import { canMoveFolder, folderTree } from '../model/folders'

interface Props {
  title: string
  folders: Folder[]
  /** Where the item is now (shown as "current", not selectable). */
  current: string | null
  /** When moving a folder: it cannot go inside itself. */
  movingFolderId?: string
  onPick: (folderId: string | null) => void
  onClose: () => void
}

/** "Move to…": the top level and every folder, indented. */
export default function FolderPicker({ title, folders, current, movingFolderId, onPick, onClose }: Props) {
  const allowed = (id: string | null) => !movingFolderId || canMoveFolder(folders, movingFolderId, id)
  const rows = [{ id: null as string | null, name: 'Top level (no folder)', depth: 0 }].concat(
    folderTree(folders).map(({ folder, depth }) => ({ id: folder.folderId as string | null, name: folder.name, depth: depth + 1 })),
  )
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="menu-list folder-picker">
        {rows.map((r) => (
          <button
            key={r.id ?? 'top'}
            disabled={r.id === current || !allowed(r.id)}
            style={{ paddingLeft: `${0.8 + r.depth * 1.1}rem` }}
            onClick={() => onPick(r.id)}
          >
            {r.id ? '📁 ' : ''}
            {r.name}
            {r.id === current && <span className="menu-help">It is here now</span>}
          </button>
        ))}
      </div>
      <div className="dialog-buttons">
        <button onClick={onClose}>Cancel</button>
      </div>
    </Dialog>
  )
}
