// Sync status for the screens, without loading Firebase (it is loaded only
// once sync is used, see engine.ts).

import { firebaseConfig } from './config'

export type SyncPhase = 'off' | 'signed_out' | 'signing_in' | 'syncing' | 'synced' | 'offline' | 'error'

export interface SyncStatus {
  phase: SyncPhase
  email: string | null
  lastSyncedAt: number | null
  error: string | null
  /** Names of repertoires too big to sync. */
  tooBig: string[]
}

/** Is sync set up in this build (a Firebase project is configured)? */
export const syncAvailable = firebaseConfig !== null

const SIGNED_IN_KEY = 'sync.signedIn'

let status: SyncStatus = { phase: syncAvailable ? 'signed_out' : 'off', email: null, lastSyncedAt: null, error: null, tooBig: [] }
const listeners = new Set<(s: SyncStatus) => void>()
const dataListeners = new Set<(fileIds: Set<string>) => void>()

export function getSyncStatus(): SyncStatus {
  return status
}

export function setSyncStatus(change: Partial<SyncStatus>) {
  status = { ...status, ...change }
  for (const l of listeners) l(status)
}

export function onSyncStatus(fn: (s: SyncStatus) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Sync brought in changes: `fileIds` are the repertoires that changed. Screens reload. */
export function onSyncedData(fn: (fileIds: Set<string>) => void): () => void {
  dataListeners.add(fn)
  return () => dataListeners.delete(fn)
}

export function notifySyncedData(fileIds: Set<string>) {
  for (const l of dataListeners) l(fileIds)
}

export function rememberSignedIn(on: boolean) {
  if (on) localStorage.setItem(SIGNED_IN_KEY, '1')
  else localStorage.removeItem(SIGNED_IN_KEY)
}

export const loadEngine = () => import('./engine')

/** At app start: resume syncing if this device was signed in. */
export function startSyncIfSignedIn() {
  if (syncAvailable && localStorage.getItem(SIGNED_IN_KEY)) void loadEngine().then((e) => e.startSync())
}
