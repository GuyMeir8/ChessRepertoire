// Spaced repetition (FSRS via ts-fsrs) on top of the card records in storage.
// Only Review mode grades cards; Drill never changes scheduling (SPEC §5.1).

import { DefaultScheduler, Rating } from 'ts-fsrs'
import { db, type CardRecord } from './db'
import type { Card } from './cards'

type Scheduler = Awaited<ReturnType<typeof DefaultScheduler>>
/**
 * A scheduler card as stored per card (stability, difficulty, dueAt, reps,
 * lapses, ...). Kept loosely typed: ts-fsrs' own types for it are not
 * consistent between its functions, so we convert only at the library calls.
 */
export type FsrsCard = { dueAt: Date } & Record<string, unknown>

/** scheduler.review with a plain signature (its declared types conflict internally). */
type ReviewFn = (input: { card: unknown; grade: number; now: Date }) => { card: unknown; revlog: unknown }

let schedulerPromise: Promise<Scheduler> | null = null

function scheduler(): Promise<Scheduler> {
  // Fuzz spreads reviews out so cards learned together do not stay bunched.
  schedulerPromise ??= DefaultScheduler({ enableFuzz: true })
  return schedulerPromise
}

function startOfToday(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function dueTime(record: CardRecord): number {
  return new Date(record.fsrs.dueAt).getTime()
}

async function recordsFor(fileId: string): Promise<Map<string, CardRecord>> {
  const rows = await db.cards.where('fileId').equals(fileId).toArray()
  return new Map(rows.map((r) => [r.cardId, r]))
}

async function newCardsReviewedToday(fileId: string, now: number): Promise<number> {
  const since = startOfToday(now)
  return db.reviews
    .where('fileId')
    .equals(fileId)
    .filter((r) => r.wasNew && r.at >= since)
    .count()
}

export interface DueInfo {
  /** Cards to review now, in order: due cards (oldest first), then new cards (earliest moves first). */
  queue: string[]
  due: number
  newCount: number
}

/**
 * What Review would ask now. `cards` are the file's current cards (cards for
 * positions no longer in the repertoire are simply not included).
 */
export async function reviewQueue(fileId: string, cards: Card[], newPerDay: number, now = Date.now()): Promise<DueInfo> {
  const records = await recordsFor(fileId)
  const due: { id: string; at: number }[] = []
  const fresh: Card[] = []
  for (const card of cards) {
    const rec = records.get(card.cardId)
    if (!rec) fresh.push(card)
    else if (dueTime(rec) <= now) due.push({ id: card.cardId, at: dueTime(rec) })
  }
  due.sort((a, b) => a.at - b.at)
  // Earliest moves first; at the same depth, questions before moves.
  fresh.sort((a, b) => a.ply - b.ply || (a.kind === b.kind ? 0 : a.kind === 'question' ? -1 : 1))
  const allowance = Math.max(0, newPerDay - (await newCardsReviewedToday(fileId, now)))
  const newIds = fresh.slice(0, allowance).map((c) => c.cardId)
  return { queue: [...due.map((d) => d.id), ...newIds], due: due.length, newCount: newIds.length }
}

/** Grade a Review answer: right = Good, wrong = Again. */
export async function gradeCard(fileId: string, cardId: string, correct: boolean, now = Date.now()): Promise<void> {
  const s = await scheduler()
  const existing = await db.cards.get(cardId)
  const card = existing?.fsrs ?? s.newCard({ now: new Date(now) })
  const review = s.review.bind(s) as unknown as ReviewFn
  const result = review({ card, grade: correct ? Rating.Good : Rating.Again, now: new Date(now) })
  await db.transaction('rw', db.cards, db.reviews, async () => {
    await db.cards.put({ cardId, fileId, fsrs: result.card as unknown as FsrsCard })
    await db.reviews.add({
      cardId,
      fileId,
      at: now,
      rating: correct ? Rating.Good : Rating.Again,
      wasNew: !existing,
      log: result.revlog,
    })
  })
}

/** Number of cards (already learned) that become due within `withinMs` from now. */
export async function dueSoon(fileId: string, cards: Card[], withinMs: number, now = Date.now()): Promise<number> {
  const records = await recordsFor(fileId)
  const until = now + withinMs
  return cards.filter((c) => {
    const rec = records.get(c.cardId)
    return rec !== undefined && dueTime(rec) <= until
  }).length
}

/**
 * What Review would offer at a future time `at`, if nothing is reviewed until
 * then: cards due by then plus the new cards allowed that day. (For reminders.)
 */
export async function reviewCountAt(fileId: string, cards: Card[], newPerDay: number, at: number, now = Date.now()): Promise<number> {
  const records = await recordsFor(fileId)
  let due = 0
  let fresh = 0
  for (const card of cards) {
    const rec = records.get(card.cardId)
    if (!rec) fresh++
    else if (dueTime(rec) <= at) due++
  }
  const sameDay = startOfToday(at) === startOfToday(now)
  const allowance = Math.max(0, newPerDay - (sameDay ? await newCardsReviewedToday(fileId, now) : 0))
  return due + Math.min(allowance, fresh)
}
