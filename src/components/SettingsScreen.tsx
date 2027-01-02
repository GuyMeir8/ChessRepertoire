import { useEffect, useState } from 'react'
import { loadLichessToken, loadSettings, saveLichessToken, saveSettings, type AppSettings } from '../model/settings'
import { clearExplorerCache, RATINGS, SPEEDS, type Speed } from '../explorer/lichess'
import type { TrainingOrder } from '../model/training'
import { exportBackup } from '../platform/exportActions'
import { exportVerb, isNativeApp } from '../platform/files'
import SyncSection from './SyncSection'
import { BUILD_ID } from '../platform/liveUpdate'
import { askNotificationPermission, rescheduleReminders } from '../platform/notifications'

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
  { value: 'mixed', label: 'Mixed', help: 'Play whole lines from start to end, in a random order. Shared moves are asked once.' },
]

/** Settings are saved as soon as they change. */
export default function SettingsScreen({ onBack }: Props) {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [backupMessage, setBackupMessage] = useState('')
  const [token, setToken] = useState('')
  const [savedToken, setSavedToken] = useState('')
  const [showToken, setShowToken] = useState(false)
  const [reminderMessage, setReminderMessage] = useState('')

  useEffect(() => {
    loadSettings().then(setSettings)
    loadLichessToken().then((t) => {
      setToken(t)
      setSavedToken(t)
    })
  }, [])

  async function storeToken() {
    await saveLichessToken(token)
    clearExplorerCache()
    setSavedToken(token.trim())
  }

  function toggleIn<T>(list: T[], value: T): T[] {
    return list.includes(value) ? list.filter((x) => x !== value) : [...list, value]
  }

  function update(changes: Partial<AppSettings>) {
    if (!settings) return
    const next = { ...settings, ...changes }
    setSettings(next)
    const replan = 'reminderOn' in changes || 'reminderTime' in changes || 'newPerDay' in changes
    saveSettings(next).then(() => {
      if (replan) rescheduleReminders()
    })
  }

  async function toggleReminder(on: boolean) {
    setReminderMessage('')
    if (on) {
      const result = await askNotificationPermission()
      if (result !== 'granted') {
        setReminderMessage('Notifications are blocked for this app. Allow them in Android Settings → Apps → Chess Repertoire → Notifications, then try again.')
        return
      }
    }
    update({ reminderOn: on })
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
        <h2>Order in Drill</h2>
        <div className="segmented">
          {ORDER_OPTIONS.map((o) => (
            <button key={o.value} className={settings.order === o.value ? 'selected' : ''} onClick={() => update({ order: o.value })}>
              {o.label}
            </button>
          ))}
        </div>
        <p className="hint small">{ORDER_OPTIONS.find((o) => o.value === settings.order)?.help} Review always plays whole lines.</p>
      </section>

      <section className="setting">
        <h2>New positions per day</h2>
        <p className="hint small">
          How many never-reviewed positions Review introduces per repertoire each day. They come as whole lines, and a line is never cut off, so it can be a few more. Drill is not limited.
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
        <h2>Daily reminder</h2>
        {isNativeApp ? (
          <>
            <p className="hint small">A notification at this time on days when positions are due, saying how many.</p>
            <div className="segmented">
              <button className={!settings.reminderOn ? 'selected' : ''} onClick={() => toggleReminder(false)}>
                Off
              </button>
              <button className={settings.reminderOn ? 'selected' : ''} onClick={() => toggleReminder(true)}>
                On
              </button>
            </div>
            {settings.reminderOn && (
              <input type="time" value={settings.reminderTime} onChange={(e) => e.target.value && update({ reminderTime: e.target.value })} />
            )}
            {reminderMessage && <p className="notice">{reminderMessage}</p>}
          </>
        ) : (
          <p className="hint small">Reminders work in the Android app.</p>
        )}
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
            { v: 18, l: '18' },
            { v: 20, l: '20' },
            { v: 22, l: '22' },
            { v: 26, l: '26' },
            { v: 0, l: 'No limit' },
          ].map((o) => (
            <button key={o.v} className={settings.engineDepth === o.v ? 'selected' : ''} onClick={() => update({ engineDepth: o.v })}>
              {o.l}
            </button>
          ))}
        </div>
      </section>

      <section className="setting">
        <h2>Lichess</h2>
        <p className="hint small">
          The Masters explorer works without this. The Lichess games explorer needs your personal Lichess token: on
          lichess.org go to lichess.org/account/oauth/token, create a token and paste it here. Tick “Read private
          studies” if you want to import your private studies from a link; nothing else needs ticking. It stays on this
          device and is only ever sent to Lichess; it is not included in backups.
        </p>
        <div className="token-row">
          <input
            type={showToken ? 'text' : 'password'}
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="lip_…"
            autoComplete="off"
            spellCheck={false}
          />
          <button onClick={() => setShowToken((v) => !v)}>{showToken ? 'Hide' : 'Show'}</button>
          <button className="primary" disabled={token.trim() === savedToken} onClick={storeToken}>
            Save
          </button>
        </div>
        <p className="hint small">{savedToken ? 'Token saved.' : 'No token saved.'}</p>
        <p className="hint small">Lichess games counted (speeds):</p>
        <div className="segmented">
          {SPEEDS.map((sp: Speed) => (
            <button
              key={sp}
              className={settings.explorer.speeds.includes(sp) ? 'selected' : ''}
              onClick={() => {
                const speeds = toggleIn(settings.explorer.speeds, sp)
                if (speeds.length) update({ explorer: { ...settings.explorer, speeds } })
              }}
            >
              {sp[0].toUpperCase() + sp.slice(1)}
            </button>
          ))}
        </div>
        <p className="hint small">Player ratings (each group runs up to the next; 2500 = 2500 and up):</p>
        <div className="segmented">
          {RATINGS.map((r) => (
            <button
              key={r}
              className={settings.explorer.ratings.includes(r) ? 'selected' : ''}
              onClick={() => {
                const ratings = toggleIn(settings.explorer.ratings, r as number).sort((a, b) => a - b)
                if (ratings.length) update({ explorer: { ...settings.explorer, ratings } })
              }}
            >
              {r}
            </button>
          ))}
        </div>
      </section>

      <SyncSection />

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

      <p className="hint small">
        Version {BUILD_ID}
        {isNativeApp && ' · updates itself from the website'}
      </p>
    </main>
  )
}
