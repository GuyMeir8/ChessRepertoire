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
  const all = cards.map((c) => c.cardId)

  it('offers a new line whole, even over the daily limit', async () => {
    expect(await reviewQueue('f', tree, cards, 1, t0)).toMatchObject({ queue: all, newCount: 3 })
    expect((await reviewQueue('f', tree, cards, 0, t0)).queue).toEqual([])
  })

  it('counts new cards already learned today against the limit', async () => {
    await gradeCard('f', cards[0].cardId, true, t0)
    expect((await reviewQueue('f', tree, cards, 1, t0 + 1000)).queue).toEqual([])
    expect((await reviewQueue('f', tree, cards, 2, t0 + 1000)).queue).toEqual(all)
  })

  it('brings a line up for its last position, or for a mistake on the way, not for the rest', async () => {
    await gradeCard('f', all[0], true, t0)
    expect((await reviewQueue('f', tree, cards, 0, t0 + 60 * DAY)).queue).toEqual([])
    await gradeCard('f', all[1], false, t0)
    expect((await reviewQueue('f', tree, cards, 0, t0 + 15 * 60 * 1000)).queue).toEqual(all)
  })

  it('ignores cards whose position left the repertoire', async () => {
    await gradeCard('f', 'f|gone', true, t0)
    expect((await reviewQueue('f', tree, cards, 0, t0 + 60 * DAY)).queue).toEqual([])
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
    for (const c of cards) await gradeCard('f', c.cardId, true, t0)
    expect(await dueSoon('f', tree, cards, 1 * DAY, t0)).toBe(0)
    expect(await dueSoon('f', tree, cards, 30 * DAY, t0)).toBe(3)
  })
})
