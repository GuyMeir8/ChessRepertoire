// User settings (SPEC §8), stored on this device.

import { deleteSetting, getDeviceName, getSetting, putSetting } from './db'
import type { TrainingOrder } from './training'
import { DEFAULT_FILTERS, type ExplorerFilters } from '../explorer/lichess'

export interface AppSettings {
  /** Half-moves replayed before each card; -1 = the whole line from the start. */
  replayPlies: number
  /** What comes after an answer: continue the line, jump, or a mix. */
  order: TrainingOrder
  /** Most new (never reviewed) cards introduced per file per day in Review. */
  newPerDay: number
  /** Shown as "last edited on". */
  deviceName: string
  /** Engine: number of best lines shown. */
  engineLines: number
  /** Engine: depth to search to; 0 = until switched off. */
  engineDepth: number
  /** Explorer: which Lichess games to count (speeds, rating groups). */
  explorer: ExplorerFilters
  /** Daily reminder notification (Android app only). */
  reminderOn: boolean
  /** Reminder time, "HH:MM" (24-hour). */
  reminderTime: string
}

export const DEFAULT_SETTINGS: Omit<AppSettings, 'deviceName'> = {
  replayPlies: 4,
  order: 'follow',
  newPerDay: 20,
  engineLines: 3,
  engineDepth: 22,
  explorer: DEFAULT_FILTERS,
  reminderOn: false,
  reminderTime: '08:00',
}

export async function loadSettings(): Promise<AppSettings> {
  const stored = await getSetting<Partial<AppSettings>>('appSettings', {})
  const settings = { ...DEFAULT_SETTINGS, deviceName: await getDeviceName(), ...stored }
  // Depth 30 was an option until 2026-12-06; it is now the highest offered (26).
  if (settings.engineDepth > 26) settings.engineDepth = 26
  return settings
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const { deviceName, ...rest } = settings
  await putSetting('appSettings', rest)
  await putSetting('deviceName', deviceName)
}

// The Lichess token is kept apart from the other settings. It stays on this
// device: it is never exported or included in backups.
const TOKEN_KEY = 'lichessToken'

export function loadLichessToken(): Promise<string> {
  return getSetting<string>(TOKEN_KEY, '')
}

export async function saveLichessToken(token: string): Promise<void> {
  if (token.trim()) await putSetting(TOKEN_KEY, token.trim())
  else await deleteSetting(TOKEN_KEY)
}
