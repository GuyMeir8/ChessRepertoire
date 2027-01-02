// Planning the daily reminder (SPEC §5.4): "23 positions due". A notification
// must be scheduled in advance with its text fixed, so the next week is
// planned from the review schedule, and re-planned whenever the app is used.
// If the app is not opened, nothing gets reviewed, so the planned counts stay
// right.

import { listFiles, getFile } from './db'
import { deriveCards } from './cards'
import { reviewCountAt } from './srs'

export const REMINDER_DAYS = 7

export interface PlannedReminder {
  at: Date
  title: string
  body: string
}

/** The next `days` reminder times at "HH:MM" after `now` (today's, if not yet passed). */
export function reminderTimes(time: string, now: number, days = REMINDER_DAYS): Date[] {
  const [h, m] = time.split(':').map(Number)
  const first = new Date(now)
  first.setHours(h, m, 0, 0)
  if (first.getTime() <= now) first.setDate(first.getDate() + 1)
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(first)
    d.setDate(first.getDate() + i)
    return d
  })
}

/** Reminders for the coming days; days with nothing due get none. */
export async function planReminders(time: string, newPerDay: number, now = Date.now()): Promise<PlannedReminder[]> {
  const files = []
  for (const summary of await listFiles()) {
    const file = await getFile(summary.fileId)
    if (file) files.push({ file, cards: deriveCards(file.fileId, file.tree, file.color) })
  }
  const out: PlannedReminder[] = []
  for (const at of reminderTimes(time, now)) {
    const parts: { name: string; count: number }[] = []
    for (const { file, cards } of files) {
      const count = await reviewCountAt(file.fileId, file.tree, cards, newPerDay, at.getTime(), now)
      if (count > 0) parts.push({ name: file.name, count })
    }
    const total = parts.reduce((n, p) => n + p.count, 0)
    if (total === 0) continue
    parts.sort((a, b) => b.count - a.count)
    out.push({
      at,
      title: `${total} position${total === 1 ? '' : 's'} to review`,
      body: parts.map((p) => `${p.name}: ${p.count}`).join(' · '),
    })
  }
  return out
}

/**
 * Reminders are only planned a week ahead. The day after the last planned
 * one, at the same time, a nudge asks for a quick visit (which plans the next
 * week). Every visit moves it back, so it only appears after a week away.
 */
export function keepAliveReminder(time: string, now = Date.now()): PlannedReminder {
  return {
    at: reminderTimes(time, now, REMINDER_DAYS + 1)[REMINDER_DAYS],
    title: 'Open me briefly so I don’t hibernate',
    body: 'Training reminders are planned a week ahead. Opening the app plans the next week.',
  }
}
