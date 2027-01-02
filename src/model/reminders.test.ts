import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { createFromTree } from './backup'
import { deriveCards } from './cards'
import { gradeCard } from './srs'
import { planReminders, reminderTimes, keepAliveReminder } from './reminders'
import { treeFrom } from '../test/treeHelpers'

const DAY = 24 * 60 * 60 * 1000

beforeEach(async () => {
  await Promise.all([db.repertoires.clear(), db.cards.clear(), db.reviews.clear()])
})

describe('reminderTimes', () => {
  it('starts today if the time is still ahead, otherwise tomorrow', () => {
    const morning = new Date('2026-12-07T07:00').getTime()
    expect(reminderTimes('08:30', morning, 2).map((d) => d.toString())).toEqual([
      new Date('2026-12-07T08:30').toString(),
      new Date('2026-12-08T08:30').toString(),
    ])
    const evening = new Date('2026-12-07T21:00').getTime()
    expect(reminderTimes('08:30', evening, 1)[0].toString()).toBe(new Date('2026-12-08T08:30').toString())
  })
})

describe('planReminders', () => {
  it('counts new and due positions per repertoire, and skips empty days', async () => {
    const now = new Date('2026-12-07T21:00').getTime()
    const id = await createFromTree('Ruy', 'white', treeFrom(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']))
    const plan = await planReminders('08:00', 2, now)
    // One new line of 3 positions; the limit of 2 a day does not cut it off.
    expect(plan).toHaveLength(7)
    expect(plan[0]).toMatchObject({ title: '3 positions to review', body: 'Ruy: 3' })

    // Learn all three today; nothing is new any more and nothing is due tomorrow.
    const file = (await db.repertoires.get(id))!
    for (const c of deriveCards(id, file.tree, 'white')) await gradeCard(id, c.cardId, true, now - 1000)
    const later = await planReminders('08:00', 2, now)
    expect(later[0].at.getTime()).toBeGreaterThan(now + DAY) // the first reminder is when cards come due
    // Cards learned together are spread over a few days, so the counts vary.
    expect(later.reduce((n, r) => n + Number(r.title.split(' ')[0]), 0)).toBeGreaterThanOrEqual(3)
  })
})

describe('keepAliveReminder', () => {
  it('comes the day after the last planned reminder, at the same time', () => {
    const now = new Date(2026, 11, 6, 9, 0).getTime() // 6 Dec, 09:00 (08:00 has passed)
    const k = keepAliveReminder('08:00', now)
    expect(k.at).toEqual(new Date(2026, 11, 14, 8, 0)) // reminders 7–13 Dec, then this
    expect(k.title).toMatch(/hibernate/)
  })
})
