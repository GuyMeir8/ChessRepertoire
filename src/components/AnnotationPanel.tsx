import { BRUSHES, type Brush } from '../model/shapes'
import type { MoveNode, Question } from '../model/tree'

interface Props {
  node: MoveNode
  drawMode: boolean
  onDrawModeChange: (on: boolean) => void
  brush: Brush
  onBrushChange: (brush: Brush) => void
  onCommentChange: (comment: string) => void
  onClearShapes: () => void
  onAddQuestion: () => void
  onEditQuestion: (q: Question) => void
}

const hasMouse = typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches

/** Comment box and drawing tools for the selected move. */
export default function AnnotationPanel({
  node,
  drawMode,
  onDrawModeChange,
  brush,
  onBrushChange,
  onCommentChange,
  onClearShapes,
  onAddQuestion,
  onEditQuestion,
}: Props) {
  if (node.explored) {
    return <p className="hint">Save this line to add comments, drawings and questions.</p>
  }

  const label = node.parentId ? node.san : 'Start position'

  return (
    <div className="annotations">
      <textarea
        className="comment-box"
        placeholder={`Comment on ${label}…`}
        value={node.comment ?? ''}
        onChange={(e) => onCommentChange(e.target.value)}
        rows={3}
      />
      <div className="draw-tools">
        <button
          className={drawMode ? 'selected' : ''}
          onClick={() => onDrawModeChange(!drawMode)}
          title="While on, dragging on the board draws arrows and tapping circles a square"
        >
          ✏ Draw {drawMode ? 'ON' : 'OFF'}
        </button>
        {BRUSHES.map((b) => (
          <button
            key={b}
            className={'brush-swatch ' + b + (brush === b ? ' selected' : '')}
            onClick={() => onBrushChange(b)}
            aria-label={`${b} drawings`}
            title={b}
          />
        ))}
        {(node.shapes?.length ?? 0) > 0 && <button onClick={onClearShapes}>Clear drawings</button>}
      </div>
      <p className="hint small">
        {drawMode
          ? 'Drag between squares for an arrow, tap a square to circle it. Repeat to remove.'
          : hasMouse
            ? 'Right-click and drag to draw arrows, right-click a square to circle it (Shift/Alt for other colors). Or turn Draw on.'
            : 'Turn Draw on to draw arrows and circles on the board.'}
      </p>
      <div className="questions">
        <div className="questions-header">
          <span>Questions{node.questions?.length ? ` (${node.questions.length})` : ''}</span>
          <button onClick={onAddQuestion} title={`Add a question about the position after ${label}`}>
            + Question
          </button>
        </div>
        {node.questions?.map((q) => (
          <button key={q.id} className="question-item" onClick={() => onEditQuestion(q)} title="Edit question">
            <span className="question-kind-tag">{q.kind === 'choice' ? 'Choice' : 'Squares'}</span> {q.prompt}
          </button>
        ))}
      </div>
    </div>
  )
}
