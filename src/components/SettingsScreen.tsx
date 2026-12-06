import { useEffect, useState } from 'react'
import { loadSettings, saveSettings, type AppSettings } from '../model/settings'
import type { TrainingOrder } from '../model/training'
import { exportBackup } from '../platform/exportActions'
import { exportVerb } from '../platform/files'

interface Props {
  onBack: () => void
}

const REPLAY_OPTIONS: { value: number; label: string }[] = [
  { value: 0, label: 'None' },
  { value: 1, label: '1' },
  { value: 2, label: '2' },
  { value: 4, label: '4' },
  { value: 6, label: '6' },
  { value: 10, label: '10' },
  { value: -1, label: 'All' },
]

const ORDER_OPTIONS: { value: TrainingOrder; label: string; help: string }[] = [
  { value: 'follow', label: 'Follow line', help: 'Continue down the same line after each answer.' },
  { value: 'random', label: 'Random', help: 'Jump to another position after each answer.' },
  { value: 'mixed', label: 'Mixed', help: 'Usually continue the line, sometimes jump.' },
]

/** Settings are saved as soon as they change. */
export default function SettingsScreen({ onBack }: Props) {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [backupMessage, setBackupMessage] = useState('')

  useEffect(() => {
    loadSettings().then(setSettings)
  }, [])

  function update(changes: Partial<AppSettings>) {
    if (!settings) return
    const next = { ...settings, ...changes }
    setSettings(next)
    saveSettings(next)
  }

  if (!settings) return null

  return (
    <main className="file-list-screen settings">
      <header className="screen-header">
        <button onClick={onBack} title="Back">
          ←
        </button>
        <h1>Settings</h1>
        <span />
      </header>

      <section className="setting">
        <h2>Moves replayed before each position</h2>
        <p className="hint small">Half-moves shown leading up to each position (each side’s move counts as one).</p>
        <div className="segmented">
          {REPLAY_OPTIONS.map((o) => (
            <button
              key={o.value}
              className={settings.replayPlies === o.value ? 'selected' : ''}
              onClick={() => update({ replayPlies: o.value })}
            >
              {o.label}
            </button>
          ))}
        </div>
      </section>

      <section className="setting">
        <h2>After each answer</h2>
        <div className="segmented">
          {ORDER_OPTIONS.map((o) => (
            <button key={o.value} className={settings.order === o.value ? 'selected' : ''} onClick={() => update({ order: o.value })}>
              {o.label}
            </button>
          ))}
        </div>
        <p className="hint small">{ORDER_OPTIONS.find((o) => o.value === settings.order)?.help}</p>
      </section>

      <section className="setting">
        <h2>New positions per day</h2>
        <p className="hint small">
          How many never-reviewed positions Review introduces per repertoire each day. Drill is not limited.
        </p>
        <input
          type="number"
          min={0}
          max={999}
          value={settings.newPerDay}
          onChange={(e) => update({ newPerDay: Math.max(0, Math.min(999, Number(e.target.value) || 0)) })}
        />
      </section>

      <section className="setting">
        <h2>Device name</h2>
        <p className="hint small">Shown as “edited on …” in the repertoire list.</p>
        <input value={settings.deviceName} onChange={(e) => update({ deviceName: e.target.value })} maxLength={40} />
      </section>

      <section className="setting">
        <h2>Engine</h2>
        <p className="hint small">Lines shown by Stockfish in the editor.</p>
        <div className="segmented">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} className={settings.engineLines === n ? 'selected' : ''} onClick={() => update({ engineLines: n })}>
              {n}
            </button>
          ))}
        </div>
        <p className="hint small">
          How deep it searches. Deeper is stronger but slower and uses more battery; “No limit” thinks until you move on.
        </p>
        <div className="segmented">
          {[
            { v: 16, l: '16' },
            { v: 20, l: '20' },
            { v: 22, l: '22' },
            { v: 26, l: '26' },
            { v: 30, l: '30' },
            { v: 0, l: 'No limit' },
          ].map((o) => (
            <button key={o.v} className={settings.engineDepth === o.v ? 'selected' : ''} onClick={() => update({ engineDepth: o.v })}>
              {o.l}
            </button>
          ))}
        </div>
      </section>

      <section className="setting">
        <h2>Backup</h2>
        <p className="hint small">
          One file with every repertoire and your training progress. Keep a copy somewhere safe (email it to yourself
          or save it to Google Drive). To restore or copy to another device, use Import on the main screen.
        </p>
        <button
          onClick={async () => {
            setBackupMessage('')
            try {
              await exportBackup()
            } catch (e) {
              setBackupMessage(`Backup failed: ${(e as Error).message || e}`)
            }
          }}
        >
          {exportVerb} backup of all repertoires
        </button>
        {backupMessage && <p className="notice">{backupMessage}</p>}
      </section>
    </main>
  )
}
