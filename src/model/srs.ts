// Spaced repetition (FSRS via ts-fsrs) on top of the card records in storage.
// Only Review mode grades cards; Drill never changes scheduling (SPEC §5.1).

import { DefaultScheduler, Rating } from 'ts-fsrs'
import { db, type CardRecord } from './db'
import type { Card } from './cards'
import { planLines, stillMissed, type CardState, type LinePlan } from './lines'
import type { MoveTree } from './tree'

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

/** What Review would ask at time `at` if nothing is reviewed until then (see planLines). */
async function planAt(fileId: string, tree: MoveTree, cards: Card[], allowance: number, at: number): Promise<LinePlan> {
  const records = await recordsFor(fileId)
  const answers = new Map<string, { at: number; rating: number }[]>()
  for (const r of await db.reviews.where('fileId').equals(fileId).toArray()) {
    answers.set(r.cardId, [...(answers.get(r.cardId) ?? []), r])
  }
  const state = (cardId: string): CardState => {
    const rec = records.get(cardId)
    return rec ? { dueAt: dueTime(rec), missed: stillMissed(answers.get(cardId) ?? []) } : {}
  }
  return planLines(tree, cards, state, at, allowance)
}

/**
 * What Review would ask now. `cards` are the file's current cards (cards for
 * positions no longer in the repertoire are simply not included).
 */
export async function reviewQueue(fileId: string, tree: MoveTree, cards: Card[], newPerDay: number, now = Date.now()): Promise<LinePlan> {
  const allowance = Math.max(0, newPerDay - (await newCardsReviewedToday(fileId, now)))
  return planAt(fileId, tree, cards, allowance, now)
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

/** How many positions Review will ask within `withinMs` from now, new lines not counted. */
export async function dueSoon(fileId: string, tree: MoveTree, cards: Card[], withinMs: number, now = Date.now()): Promise<number> {
  return (await planAt(fileId, tree, cards, 0, now + withinMs)).queue.length
}

/**
 * What Review would offer at a future time `at`, if nothing is reviewed until
 * then, with the new lines allowed that day. (For reminders.)
 */
export async function reviewCountAt(fileId: string, tree: MoveTree, cards: Card[], newPerDay: number, at: number, now = Date.now()): Promise<number> {
  const sameDay = startOfToday(at) === startOfToday(now)
  const allowance = Math.max(0, newPerDay - (sameDay ? await newCardsReviewedToday(fileId, now) : 0))
  return (await planAt(fileId, tree, cards, allowance, at)).queue.length
}
