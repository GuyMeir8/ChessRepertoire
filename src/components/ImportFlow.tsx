import { useEffect, useState } from 'react'
import Dialog from './Dialog'
import { applyImport, createFromTree, looksLikeBackup, parseBackup, planAddTree, planImport, type Backup, type ImportMode, type ImportPlan } from '../model/backup'
import { listFiles, type FileSummary, type RepColor } from '../model/db'
import type { MergePreview } from '../model/merge'
import { importPgn, type PgnImport } from '../model/pgn'
import { countPositions } from '../model/tree'
import { pickTextFile } from '../platform/files'
import { fetchImportText } from '../import/url'
import { loadLichessToken } from '../model/settings'
import type { Incoming } from '../platform/incoming'

interface Props {
  /** `changed`: something was imported, so the list should reload. */
  onClose: (changed: boolean) => void
  onOpen: (fileId: string) => void
  /** Text or a link handed to the app (Android "Open with" / "Share to"). */
  start?: Incoming
  /** Folder a new repertoire from a PGN goes into (the one being shown). */
  folderId?: string | null
}

type Step =
  | { k: 'choose' }
  | { k: 'paste'; text: string }
  | { k: 'link'; url: string; busy: boolean }
  | { k: 'error'; message: string }
  | { k: 'pgn'; result: PgnImport }
  | { k: 'pgnAdd'; plan: ImportPlan }
  | { k: 'backup'; backup: Backup; plans: ImportPlan[]; index: number; done: string[] }
  | { k: 'summary'; lines: string[]; openId?: string }

const COLOR_LABEL: Record<RepColor, string> = { white: 'White', black: 'Black', both: 'Both' }

export function previewLines(p: MergePreview): string[] {
  const out: string[] = []
  if (p.added) out.push(`${p.added} move${p.added === 1 ? '' : 's'} added`)
  if (p.removed) out.push(`${p.removed} move${p.removed === 1 ? '' : 's'} removed (deleted on the other device)`)
  if (p.changed) out.push(`${p.changed} move${p.changed === 1 ? '' : 's'} with updated comments, drawings or marks`)
  if (p.keptLocal) out.push(`${p.keptLocal} move${p.keptLocal === 1 ? '' : 's'} where this device’s newer version is kept`)
  return out
}

export default function ImportFlow({ onClose, onOpen, start, folderId = null }: Props) {
  const [step, setStep] = useState<Step>(start?.kind === 'link' ? { k: 'link', url: start.url, busy: true } : { k: 'choose' })
  const [changed, setChanged] = useState(false)
  const close = () => onClose(changed)

  useEffect(() => {
    if (start?.kind === 'text') handleText(start.text)
    else if (start?.kind === 'link') importLink(start.url)
    // Once, for what the dialog was opened with.
  }, [])

  async function importLink(url: string) {
    setStep({ k: 'link', url, busy: true })
    try {
      const text = await fetchImportText(url, await loadLichessToken())
      await handleText(text)
    } catch (err) {
      setStep({ k: 'error', message: (err as Error).message })
    }
  }

  async function handleText(text: string) {
    try {
      if (looksLikeBackup(text)) {
        const backup = parseBackup(text)
        const plans = await Promise.all(backup.entries.map((e) => planImport(e, backup.folders)))
        await runBackup(backup, plans, 0, [])
      } else {
        const result = importPgn(text)
        if (Object.keys(result.tree.nodes).length <= 1) {
          setStep({ k: 'error', message: result.warnings[0] ?? 'No chess moves were found in this text.' })
        } else {
          setStep({ k: 'pgn', result })
        }
      }
    } catch (e) {
      setStep({ k: 'error', message: (e as Error).message || 'This file could not be read.' })
    }
  }

  /** Import backup entries in turn; stop at each one that needs a decision. */
  async function runBackup(backup: Backup, plans: ImportPlan[], index: number, done: string[]) {
    for (let i = index; i < plans.length; i++) {
      const plan = plans[i]
      const name = plan.entry.file.name
      if (!plan.existing) {
        await applyImport(plan, 'merge')
        setChanged(true)
        done = [...done, `“${name}” added.`]
        continue
      }
      if (plan.merge && previewLines(plan.merge.preview).length === 0) {
        // Same moves: merge silently (brings in training progress, if any).
        await applyImport(plan, 'merge')
        setChanged(true)
        done = [...done, `“${name}” was already up to date.`]
        continue
      }
      setStep({ k: 'backup', backup, plans, index: i, done })
      return
    }
    setStep({ k: 'summary', lines: done, openId: plans.length === 1 ? plans[0].entry.file.fileId : undefined })
  }

  async function decide(s: Extract<Step, { k: 'backup' }>, mode: ImportMode | 'skip') {
    const plan = s.plans[s.index]
    const name = plan.entry.file.name
    let line = `“${name}” skipped.`
    if (mode !== 'skip') {
      const id = await applyImport(plan, mode)
      setChanged(true)
      line =
        mode === 'merge' ? `“${name}” merged.` : mode === 'replace' ? `“${name}” replaced with the imported version.` : `“${name}” imported as a separate copy.`
      if (s.plans.length === 1) {
        setStep({ k: 'summary', lines: [...s.done, line], openId: id })
        return
      }
    }
    await runBackup(s.backup, s.plans, s.index + 1, [...s.done, line])
  }

  switch (step.k) {
    case 'choose':
      return (
        <Dialog title="Import" onClose={close}>
          <p className="hint small">A backup file from this app, or a PGN (for example a Lichess study).</p>
          <div className="menu-list">
            <button
              className="primary"
              onClick={async () => {
                try {
                  const picked = await pickTextFile()
                  if (picked) await handleText(picked.text)
                } catch {
                  setStep({ k: 'error', message: 'The file could not be read.' })
                }
              }}
            >
              Choose a file…
            </button>
            <button onClick={() => setStep({ k: 'link', url: '', busy: false })}>
              From a link…
              <span className="menu-help">A Lichess study or game, or a file on the web</span>
            </button>
            <button onClick={() => setStep({ k: 'paste', text: '' })}>Paste PGN text</button>
          </div>
          <div className="dialog-buttons">
            <button onClick={close}>Cancel</button>
          </div>
        </Dialog>
      )

    case 'paste':
      return (
        <Dialog title="Paste PGN" onClose={close}>
          <textarea
            className="pgn-paste"
            autoFocus
            value={step.text}
            placeholder="1. e4 e5 2. Nf3 ..."
            onChange={(e) => setStep({ k: 'paste', text: e.target.value })}
          />
          <div className="dialog-buttons">
            <button onClick={() => setStep({ k: 'choose' })}>Back</button>
            <button className="primary" disabled={!step.text.trim()} onClick={() => handleText(step.text)}>
              Next
            </button>
          </div>
        </Dialog>
      )

    case 'link':
      return (
        <Dialog title="Import from a link" onClose={close}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              importLink(step.url)
            }}
          >
            <input
              className="link-input"
              type="url"
              autoFocus
              value={step.url}
              disabled={step.busy}
              placeholder="https://lichess.org/study/…"
              onChange={(e) => setStep({ k: 'link', url: e.target.value, busy: false })}
            />
            <p className="hint small">Private Lichess studies need your Lichess token (Settings) with the “Read private studies” permission.</p>
            <div className="dialog-buttons">
              <button type="button" onClick={() => setStep({ k: 'choose' })}>
                Back
              </button>
              <button type="submit" className="primary" disabled={!step.url.trim() || step.busy}>
                {step.busy ? 'Downloading…' : 'Next'}
              </button>
            </div>
          </form>
        </Dialog>
      )

    case 'error':
      return (
        <Dialog title="Import" onClose={close}>
          <p className="notice">{step.message}</p>
          <div className="dialog-buttons">
            <button onClick={() => setStep({ k: 'choose' })}>Try again</button>
            <button onClick={close}>Close</button>
          </div>
        </Dialog>
      )

    case 'pgn':
      return (
        <PgnDialog
          result={step.result}
          folderId={folderId}
          onCancel={close}
          onCreated={(id) => {
            setChanged(true)
            onOpen(id)
          }}
          onAddTo={async (fileId) => {
            const plan = await planAddTree(fileId, step.result.tree)
            if (plan) setStep({ k: 'pgnAdd', plan })
          }}
        />
      )

    case 'pgnAdd': {
      // Only additions matter here; the repertoire's own version always wins.
      const lines = previewLines({ ...step.plan.merge!.preview, changed: 0, keptLocal: 0, removed: 0 })
      return (
        <Dialog title={`Add to “${step.plan.existing!.name}”`} onClose={close}>
          {lines.length ? (
            <ul className="preview-list">
              {lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          ) : (
            <p>Every move is already in this repertoire. Nothing to add.</p>
          )}
          <p className="hint small">Where both have the same move, the repertoire’s own comments and main line are kept.</p>
          <div className="dialog-buttons">
            <button onClick={close}>Cancel</button>
            <button
              className="primary"
              disabled={!step.plan.merge!.preview.added}
              onClick={async () => {
                const id = await applyImport(step.plan, 'merge')
                setChanged(true)
                onOpen(id)
              }}
            >
              Add moves
            </button>
          </div>
        </Dialog>
      )
    }

    case 'backup': {
      const plan = step.plans[step.index]
      const lines = previewLines(plan.merge!.preview)
      const when = new Date(step.backup.exportedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
      return (
        <Dialog title={`“${plan.existing!.name}” is already here`} onClose={close}>
          <p className="hint small">
            Backup from {step.backup.device}, {when}. Compared with this device’s version:
          </p>
          <ul className="preview-list">
            {lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          <div className="menu-list">
            <button className="primary" onClick={() => decide(step, 'merge')}>
              Merge <span className="menu-help">Combine both versions (recommended)</span>
            </button>
            <button onClick={() => decide(step, 'replace')}>
              Replace <span className="menu-help">Use the imported version; drop changes made only here</span>
            </button>
            <button onClick={() => decide(step, 'copy')}>
              Keep both <span className="menu-help">Import as a separate repertoire</span>
            </button>
            <button onClick={() => decide(step, 'skip')}>Skip</button>
          </div>
        </Dialog>
      )
    }

    case 'summary':
      return (
        <Dialog title="Import finished" onClose={close}>
          <ul className="preview-list">
            {step.lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
          <div className="dialog-buttons">
            <button onClick={close}>Close</button>
            {step.openId && (
              <button className="primary" onClick={() => onOpen(step.openId!)}>
                Open
              </button>
            )}
          </div>
        </Dialog>
      )
  }
}

function PgnDialog({
  result,
  folderId,
  onCancel,
  onCreated,
  onAddTo,
}: {
  result: PgnImport
  folderId: string | null
  onCancel: () => void
  onCreated: (fileId: string) => void
  onAddTo: (fileId: string) => void
}) {
  const [files, setFiles] = useState<FileSummary[]>([])
  const [target, setTarget] = useState<'new' | 'add'>('new')
  const [name, setName] = useState(result.name)
  const [color, setColor] = useState<RepColor>(result.color)
  const [addTo, setAddTo] = useState('')

  useEffect(() => {
    listFiles().then((list) => {
      setFiles(list)
      if (list.length) setAddTo(list[0].fileId)
    })
  }, [])

  const positions = countPositions(result.tree) - 1
  const shownWarnings = result.warnings.slice(0, 4)

  return (
    <Dialog title="Import PGN" onClose={onCancel}>
      <p className="hint small">
        {result.games > 1 ? `${result.games} games (chapters), ` : ''}
        {positions} positions.
      </p>
      {shownWarnings.length > 0 && (
        <div className="notice">
          {shownWarnings.map((w) => (
            <div key={w}>{w}</div>
          ))}
          {result.warnings.length > shownWarnings.length && <div>…and {result.warnings.length - shownWarnings.length} more.</div>}
        </div>
      )}
      {files.length > 0 && (
        <div className="segmented import-target">
          <button className={target === 'new' ? 'selected' : ''} onClick={() => setTarget('new')}>
            New repertoire
          </button>
          <button className={target === 'add' ? 'selected' : ''} onClick={() => setTarget('add')}>
            Add to existing
          </button>
        </div>
      )}
      {target === 'new' ? (
        <>
          <label className="field">
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Caro-Kann" />
          </label>
          <div className="field">
            Color
            <div className="segmented">
              {(['white', 'black', 'both'] as const).map((c) => (
                <button type="button" key={c} className={color === c ? 'selected' : ''} onClick={() => setColor(c)}>
                  {COLOR_LABEL[c]}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : (
        <label className="field">
          Repertoire
          <select value={addTo} onChange={(e) => setAddTo(e.target.value)}>
            {files.map((f) => (
              <option key={f.fileId} value={f.fileId}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="dialog-buttons">
        <button onClick={onCancel}>Cancel</button>
        {target === 'new' ? (
          <button
            className="primary"
            disabled={!name.trim()}
            onClick={async () => onCreated(await createFromTree(name.trim(), color, result.tree, Date.now(), folderId))}
          >
            Create
          </button>
        ) : (
          <button className="primary" disabled={!addTo} onClick={() => onAddTo(addTo)}>
            Next
          </button>
        )}
      </div>
    </Dialog>
  )
}
