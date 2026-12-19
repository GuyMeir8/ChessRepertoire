import { useEffect, useState } from 'react'
import { getSyncStatus, loadEngine, onSyncStatus, syncAvailable, type SyncStatus } from '../sync/status'

function ago(at: number, now: number): string {
  const min = Math.round((now - at) / 60_000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  return new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

/** Settings → Sync between devices. */
export default function SyncSection() {
  const [status, setStatus] = useState<SyncStatus>(getSyncStatus)
  const [busy, setBusy] = useState(false)
  useEffect(() => onSyncStatus(setStatus), [])
  if (!syncAvailable) return null

  const run = async (fn: (e: Awaited<ReturnType<typeof loadEngine>>) => Promise<void>) => {
    setBusy(true)
    try {
      await fn(await loadEngine())
    } finally {
      setBusy(false)
    }
  }
  const signedIn = !!status.email
  const line =
    status.phase === 'syncing' || status.phase === 'signing_in'
      ? 'Syncing…'
      : status.phase === 'offline'
        ? 'Offline: changes are kept and sent when the connection is back.'
        : status.lastSyncedAt
          ? `Up to date (${ago(status.lastSyncedAt, Date.now())}).`
          : ''

  return (
    <section className="setting">
      <h2>Sync between devices</h2>
      {signedIn ? (
        <>
          <p className="hint small">
            Signed in as <strong>{status.email}</strong>. Repertoires, folders and training progress stay the same on every
            device signed in with this account. Changes made on two devices are combined move by move.
          </p>
          {line && <p className="hint small">{line}</p>}
          <div className="button-row">
            <button disabled={busy} onClick={() => run((e) => e.syncNow())}>
              Sync now
            </button>
            <button disabled={busy} onClick={() => run((e) => e.signOut())}>
              Sign out
            </button>
          </div>
          <p className="hint small">Signing out keeps the repertoires on this device; they just stop syncing.</p>
        </>
      ) : (
        <>
          <p className="hint small">
            Sign in on each device (phone, computer) with the same Google account to keep repertoires, folders and
            training progress the same everywhere. Only you can see your data.
          </p>
          <button className="primary" disabled={busy || status.phase === 'signing_in'} onClick={() => run((e) => e.signIn())}>
            Sign in with Google
          </button>
        </>
      )}
      {status.tooBig.length > 0 && (
        <p className="notice">Too big to sync: {status.tooBig.join(', ')}. Split it into smaller repertoires.</p>
      )}
      {status.error && <p className="notice">{status.error}</p>}
    </section>
  )
}
