import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { deriveCards } from './cards'
import { dueSoon, gradeCard, reviewQueue } from './srs'
import { treeFrom } from '../test/treeHelpers'

const DAY = 24 * 60 * 60 * 1000
const t0 = new Date('2026-12-06T10:00:00').getTime()

// White repertoire with 3 cards: start, after 1...e5, after 2...Nc6.
const tree = treeFrom(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'])
const cards = deriveCards('f', tree, 'white')

beforeEach(async () => {
  await db.cards.clear()
  await db.reviews.clear()
})

describe('reviewQueue', () => {
  it('offers new cards, earliest moves first, up to the daily limit', async () => {
    const info = await reviewQueue('f', cards, 2, t0)
    expect(info.newCount).toBe(2)
    expect(info.queue).toEqual([cards[0].cardId, cards[1].cardId])
  })

  it('counts new cards already learned today against the limit', async () => {
    await gradeCard('f', cards[0].cardId, true, t0)
    const info = await reviewQueue('f', cards, 2, t0 + 1000)
    // One new card used today; the reviewed card is not due yet.
    expect(info.queue).toEqual([cards[1].cardId])
  })

  it('brings a card back when due, and soon after a failure', async () => {
    await gradeCard('f', cards[0].cardId, true, t0)
    await gradeCard('f', cards[1].cardId, false, t0)
    // Shortly after: only the failed card is due (no new cards allowed: limit 0).
    const soon = await reviewQueue('f', cards, 0, t0 + 15 * 60 * 1000)
    expect(soon.queue).toEqual([cards[1].cardId])
    // Weeks later both are due, oldest due first.
    const later = await reviewQueue('f', cards, 0, t0 + 60 * DAY)
    expect(later.due).toBe(2)
  })

  it('ignores cards whose position left the repertoire', async () => {
    await gradeCard('f', 'f|gone', true, t0)
    const info = await reviewQueue('f', cards, 0, t0 + 60 * DAY)
    expect(info.queue).toEqual([])
  })
})

describe('gradeCard', () => {
  it('stores the card and a review log entry', async () => {
    await gradeCard('f', cards[0].cardId, true, t0)
    expect(await db.cards.count()).toBe(1)
    const [log] = await db.reviews.toArray()
    expect(log).toMatchObject({ cardId: cards[0].cardId, rating: 3, wasNew: true })
  })

  it('schedules a correct answer days ahead', async () => {
    await gradeCard('f', cards[0].cardId, true, t0)
    expect(await dueSoon('f', cards, 1 * DAY, t0)).toBe(0)
    expect(await dueSoon('f', cards, 30 * DAY, t0)).toBe(1)
  })
})
