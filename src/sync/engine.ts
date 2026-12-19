// Sync with Firebase (SPEC §7.4): Google sign-in, and the cloud side of
// syncOnce (local.ts). Loaded only once sync is used, so the app does not
// carry Firebase until then.
//
// When it syncs: at start, when the app comes back to the screen, when it
// goes off screen, when the connection returns, a few seconds after a change,
// every few minutes while on screen, and from "Sync now".

import { initializeApp } from 'firebase/app'
import {
  GoogleAuthProvider,
  getAuth,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithCredential,
  signInWithPopup,
  signOut as fbSignOut,
  type Auth,
} from 'firebase/auth'
import {
  Timestamp,
  collection,
  doc,
  getDocs,
  initializeFirestore,
  query,
  serverTimestamp,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore'
import { db, getSetting, putSetting, deleteSetting } from '../model/db'
import { isNativeApp } from '../platform/files'
import { firebaseConfig } from './config'
import { emptyState, hasLocalChanges, syncOnce, type Cloud, type RemoteItem, type SyncState } from './local'
import { getSyncStatus, notifySyncedData, rememberSignedIn, setSyncStatus } from './status'

const STATE_KEY = 'syncState'
const CHANGE_DELAY_MS = 4000
const PERIODIC_MS = 5 * 60_000
const BATCH_LIMIT = 400

let auth: Auth
let fs: Firestore
let started = false
let uid: string | null = null
let running: Promise<void> | null = null
let again = false
let timer: ReturnType<typeof setTimeout> | undefined
/** True while sync itself writes to the database (those writes need no new sync). */
let applying = false

function describeError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? ''
  if (code === 'auth/unauthorized-domain') return 'This web address is not allowed to sign in (Firebase → Authentication → Authorized domains).'
  if (code === 'auth/popup-blocked') return 'The sign-in window was blocked. Allow pop-ups and try again.'
  if (code === 'auth/network-request-failed' || code === 'unavailable') return 'No internet connection.'
  if (code === 'permission-denied')
    return "Sync is private to this app's owner. To sync your own devices, see ReadOnlyIfYouArentTheOC.txt in the app's GitHub project."
  return (err as Error)?.message ?? String(err)
}

function cloudFor(userId: string): Cloud {
  const items = collection(fs, 'users', userId, 'items')
  return {
    async pull(since) {
      const snap = await getDocs(query(items, where('updatedAt', '>', Timestamp.fromMillis(since))))
      return snap.docs.map((d): RemoteItem => {
        const v = d.data()
        return {
          id: d.id,
          kind: v.kind,
          data: typeof v.data === 'string' ? v.data : undefined,
          deletedAt: typeof v.deletedAt === 'number' ? v.deletedAt : undefined,
          updatedAt: (v.updatedAt as Timestamp | null)?.toMillis() ?? Date.now(),
        }
      })
    },
    async write(list) {
      for (let i = 0; i < list.length; i += BATCH_LIMIT) {
        const batch = writeBatch(fs)
        for (const item of list.slice(i, i + BATCH_LIMIT)) {
          const value: Record<string, unknown> = { kind: item.kind, updatedAt: serverTimestamp() }
          if (item.data !== undefined) value.data = item.data
          if (item.deletedAt !== undefined) value.deletedAt = item.deletedAt
          batch.set(doc(items, item.id), value)
        }
        await batch.commit()
      }
    },
  }
}

/** Start once per app run: sign-in state, and the moments to sync. */
export function startSync() {
  if (started || !firebaseConfig) return
  started = true
  const app = initializeApp(firebaseConfig)
  // In the Android app the browser-style sign-in window is not available;
  // sign-in goes through Android (see signIn), the session is kept here.
  auth = isNativeApp ? initializeAuth(app, { persistence: indexedDBLocalPersistence }) : getAuth(app)
  fs = initializeFirestore(app, {})

  for (const table of [db.repertoires, db.cards, db.reviews, db.folders]) {
    const changed = () => {
      if (!applying) schedule(CHANGE_DELAY_MS)
    }
    table.hook('creating', changed)
    table.hook('updating', changed)
    table.hook('deleting', changed)
  }
  document.addEventListener('visibilitychange', () => schedule(0))
  window.addEventListener('online', () => schedule(0))
  setInterval(() => {
    if (document.visibilityState === 'visible') schedule(0)
  }, PERIODIC_MS)

  onAuthStateChanged(auth, (user) => {
    if (user) {
      uid = user.uid
      rememberSignedIn(true)
      setSyncStatus({ phase: 'syncing', email: user.email, error: null })
      schedule(0)
    } else {
      uid = null
      setSyncStatus({ phase: 'signed_out', email: null, lastSyncedAt: null })
    }
  })
}

function schedule(delay: number) {
  if (!uid) return
  clearTimeout(timer)
  timer = setTimeout(() => void syncNow(), delay)
}

/** Sync now (one at a time; a request during a sync runs another after it). */
export function syncNow(): Promise<void> {
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    try {
      do {
        again = false
        await runOnce()
      } while (again)
    } finally {
      running = null
    }
  })()
  return running
}

async function runOnce() {
  const me = uid
  if (!me) return
  if (!navigator.onLine) {
    setSyncStatus({ phase: 'offline' })
    return
  }
  setSyncStatus({ phase: 'syncing' })
  let state = await getSetting<SyncState | null>(STATE_KEY, null)
  // Another account than last time: start its record afresh (this device's
  // repertoires are merged into that account).
  if (!state || state.uid !== me) state = emptyState(me)
  try {
    applying = true
    const result = await syncOnce(cloudFor(me), state)
    applying = false
    if (uid !== me) return // signed out meanwhile
    await putSetting(STATE_KEY, state)
    const names = result.tooBig.length ? (await db.repertoires.bulkGet(result.tooBig)).map((f) => f?.name ?? '?') : []
    setSyncStatus({ phase: 'synced', lastSyncedAt: Date.now(), error: null, tooBig: names })
    if (result.changedFiles.size || result.changedFolders) notifySyncedData(result.changedFiles)
    // Changes made while this sync ran.
    if (await hasLocalChanges(state)) schedule(CHANGE_DELAY_MS)
  } catch (err) {
    console.error('Sync failed', err)
    await putSetting(STATE_KEY, state) // keep what was done
    setSyncStatus({ phase: navigator.onLine ? 'error' : 'offline', error: describeError(err) })
  } finally {
    applying = false
  }
}

export async function signIn(): Promise<void> {
  startSync()
  setSyncStatus({ phase: 'signing_in', error: null })
  try {
    if (isNativeApp) {
      const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication')
      const result = await FirebaseAuthentication.signInWithGoogle({ skipNativeAuth: true })
      const idToken = result.credential?.idToken
      if (!idToken) throw new Error('Google sign-in did not complete.')
      await signInWithCredential(auth, GoogleAuthProvider.credential(idToken))
    } else {
      const provider = new GoogleAuthProvider()
      provider.setCustomParameters({ prompt: 'select_account' })
      await signInWithPopup(auth, provider)
    }
  } catch (err) {
    const code = (err as { code?: string })?.code
    const cancelled = code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' || /cancel/i.test(String((err as Error)?.message))
    setSyncStatus({ phase: getSyncStatus().email ? 'synced' : 'signed_out', error: cancelled ? null : describeError(err) })
  }
}

/**
 * Sign out: one last sync, then stop. This device keeps its repertoires (they
 * simply stop syncing).
 */
export async function signOut(): Promise<void> {
  await Promise.race([syncNow(), new Promise((r) => setTimeout(r, 10_000))])
  if (isNativeApp) {
    const { FirebaseAuthentication } = await import('@capacitor-firebase/authentication')
    await FirebaseAuthentication.signOut().catch(() => undefined)
  }
  await fbSignOut(auth)
  rememberSignedIn(false)
  await deleteSetting(STATE_KEY)
}
