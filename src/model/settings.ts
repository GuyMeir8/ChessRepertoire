// User settings (SPEC §8), stored on this device.

import { getDeviceName, getSetting, putSetting } from './db'
import type { TrainingOrder } from './training'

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
}

export const DEFAULT_SETTINGS: Omit<AppSettings, 'deviceName'> = {
  replayPlies: 4,
  order: 'follow',
  newPerDay: 20,
  engineLines: 3,
  engineDepth: 22,
}

export async function loadSettings(): Promise<AppSettings> {
  const stored = await getSetting<Partial<AppSettings>>('appSettings', {})
  return { ...DEFAULT_SETTINGS, deviceName: await getDeviceName(), ...stored }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const { deviceName, ...rest } = settings
  await putSetting('appSettings', rest)
  await putSetting('deviceName', deviceName)
}
