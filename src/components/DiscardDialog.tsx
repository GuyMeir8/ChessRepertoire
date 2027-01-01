import Dialog from './Dialog'
import type { SessionLoss } from '../model/training'

interface Props {
  loss: SessionLoss
  /** What the user is doing, e.g. "Starting a new session"; the sentence goes on with "will delete …". */
  doing: string
  confirmLabel: string
  onConfirm: () => void
  onClose: () => void
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Asked before a session or its results are deleted. Only the red button deletes. */
export default function DiscardDialog({ loss, doing, confirmLabel, onConfirm, onClose }: Props) {
  const parts = [
    loss.mistakes ? count(loss.mistakes, 'mistake', 'mistakes') : '',
    loss.marked ? count(loss.marked, 'marked position', 'marked positions') + (loss.notes ? ' (with notes)' : '') : '',
  ].filter(Boolean)
  const list = parts.length ? parts.join(' and ') : ''
  return (
    <Dialog title={loss.unfinished ? 'Delete your unfinished session?' : 'Delete these results?'} onClose={onClose}>
      <p>
        {doing} will delete {loss.unfinished ? `your unfinished session, with ${count(loss.left, 'position', 'positions')} left` : `your ${list}`}
        {loss.unfinished && list ? `, and its ${list}` : ''}. This cannot be undone. Are you sure you want to continue?
      </p>
      <p className="hint small">Your repertoire and its moves are not affected.</p>
      <div className="dialog-buttons">
        <button onClick={onClose}>Cancel</button>
        <button className="danger" onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </Dialog>
  )
}
