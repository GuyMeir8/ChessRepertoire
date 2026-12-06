import { useState } from 'react'
import Board from './Board'
import Dialog from './Dialog'
import { newId } from '../model/id'
import type { Question } from '../model/tree'

interface Props {
  /** Position the question is about (after the move). */
  fen: string
  orientation: 'white' | 'black'
  /** Question to edit; leave out to write a new one. */
  initial?: Question
  onSave: (q: Question) => void
  onDelete?: () => void
  onClose: () => void
}

const noop = () => {}

/** Write or edit a custom question (SPEC §6). */
export default function QuestionDialog({ fen, orientation, initial, onSave, onDelete, onClose }: Props) {
  const [kind, setKind] = useState<Question['kind']>(initial?.kind ?? 'choice')
  const [prompt, setPrompt] = useState(initial?.prompt ?? '')
  const [options, setOptions] = useState<string[]>(initial?.kind === 'choice' ? initial.options : ['', ''])
  const [correct, setCorrect] = useState<number[]>(initial?.kind === 'choice' ? initial.correct : [])
  const [squares, setSquares] = useState<string[]>(initial?.kind === 'squares' ? initial.squares : [])

  const filled = options.map((o, i) => ({ text: o.trim(), i })).filter((o) => o.text)
  const choiceOk = filled.length >= 2 && correct.some((i) => options[i]?.trim())
  const valid = prompt.trim() !== '' && (kind === 'choice' ? choiceOk : squares.length > 0)

  function save() {
    const id = initial?.id ?? newId()
    if (kind === 'choice') {
      // Drop empty options and renumber the correct ones.
      const kept = filled.map((o) => o.i)
      onSave({
        id,
        kind: 'choice',
        prompt: prompt.trim(),
        options: filled.map((o) => o.text),
        correct: correct.filter((i) => kept.includes(i)).map((i) => kept.indexOf(i)).sort((a, b) => a - b),
      })
    } else {
      onSave({ id, kind: 'squares', prompt: prompt.trim(), squares: [...squares].sort() })
    }
  }

  function setOption(i: number, text: string) {
    setOptions((o) => o.map((x, j) => (j === i ? text : x)))
  }

  function removeOption(i: number) {
    setOptions((o) => o.filter((_, j) => j !== i))
    setCorrect((c) => c.filter((j) => j !== i).map((j) => (j > i ? j - 1 : j)))
  }

  function toggleCorrect(i: number) {
    setCorrect((c) => (c.includes(i) ? c.filter((j) => j !== i) : [...c, i]))
  }

  function toggleSquare(sq: string) {
    setSquares((s) => (s.includes(sq) ? s.filter((x) => x !== sq) : [...s, sq]))
  }

  return (
    <Dialog title={initial ? 'Edit question' : 'New question'} onClose={onClose}>
      <div className="segmented question-kind">
        <button className={kind === 'choice' ? 'selected' : ''} onClick={() => setKind('choice')}>
          Multiple choice
        </button>
        <button className={kind === 'squares' ? 'selected' : ''} onClick={() => setKind('squares')}>
          Tap squares
        </button>
      </div>
      <label className="field">
        Question
        <textarea
          className="question-prompt"
          rows={2}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={kind === 'choice' ? 'e.g. What is White’s main plan here?' : 'e.g. Where does the dark-squared bishop belong?'}
        />
      </label>

      {kind === 'choice' ? (
        <div className="field">
          Answers (tick the correct ones)
          {options.map((o, i) => (
            <div key={i} className="option-row">
              <input
                type="checkbox"
                checked={correct.includes(i)}
                onChange={() => toggleCorrect(i)}
                aria-label={`Answer ${i + 1} is correct`}
              />
              <input value={o} onChange={(e) => setOption(i, e.target.value)} placeholder={`Answer ${i + 1}`} />
              {options.length > 2 && (
                <button onClick={() => removeOption(i)} aria-label={`Remove answer ${i + 1}`}>
                  ✕
                </button>
              )}
            </div>
          ))}
          {options.length < 8 && (
            <button className="add-option" onClick={() => setOptions((o) => [...o, ''])}>
              + Add answer
            </button>
          )}
        </div>
      ) : (
        <div className="field">
          Tap the correct square(s): {squares.length ? [...squares].sort().join(', ') : 'none yet'}
          <div className="question-board">
            <Board
              fen={fen}
              orientation={orientation}
              onMove={noop}
              interactive={false}
              shapes={squares.map((s) => `G${s}`)}
              onSquareClick={toggleSquare}
            />
          </div>
        </div>
      )}

      <div className="dialog-buttons">
        {onDelete && (
          <button className="danger push-left" onClick={onDelete}>
            Delete
          </button>
        )}
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!valid} onClick={save}>
          Save
        </button>
      </div>
    </Dialog>
  )
}
