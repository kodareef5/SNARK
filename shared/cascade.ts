// A list's cascade: it reads its worlds again itself, those read longest ago first, in batches paced by what a day
// allows its host. Nothing here reads a world or a store: these are the sums every host of a list schedules by.

import { READ_AGAIN } from "./listing.ts";

/** The worlds one batch reads at most, and one page of a list holds: a free Worker has 50 requests of its own a wake-up. */
export const BATCH = 45;
const DAY = 86_400_000;

/** A day's allowance of what a list's host meters, and the reads it makes at once. */
export interface Budget {
  /** Requests to the list's front: announcements and readers. */
  requests: number;
  /** Wake-ups of the list: its batches, and the requests that reach it. */
  wakes: number;
  /** Rows of its store written, and rows read. */
  written: number;
  read: number;
  /** Gigabyte-seconds the list is in memory. */
  duration: number;
  /** Worlds read at once. */
  atOnce: number;
}
/** Cloudflare's free plan, as its documents gave it on 2026-12-05: a Worker's requests, and its Durable Object's. */
export const FREE: Budget = { requests: 100_000, wakes: 100_000, written: 100_000, read: 5_000_000, duration: 13_000, atOnce: 6 };
/** What five dollars a month include there, as a day of a month of 30. */
export const PAID: Budget = { requests: 333_333, wakes: 33_333, written: 1_666_666, read: 833_333_333, duration: 13_333, atOnce: 6 };
/** A machine of one's own, which meters nothing. */
export const OWN: Budget = { requests: Infinity, wakes: Infinity, written: Infinity, read: Infinity, duration: Infinity, atOnce: 16 };
const PLANS: Readonly<Record<string, Budget>> = { free: FREE, paid: PAID, own: OWN };

/** A budget from a setting: a plan's name (free, paid, own), figures (`wakes=250000`), or both. Anything else is the free plan's. */
export function budgetOf(raw: unknown): Budget {
  const budget = { ...FREE };
  const figures = new Map(Object.keys(FREE).map((name) => [name.toLowerCase(), name as keyof Budget]));
  for (const word of typeof raw === "string" ? raw.toLowerCase().split(/[\s,]+/) : []) {
    const [name = "", figure] = word.split("=");
    const key = figures.get(name),
      n = Number(figure);
    if (figure === undefined && Object.hasOwn(PLANS, name)) Object.assign(budget, PLANS[name]);
    else if (key && n > 0) budget[key] = n;
  }
  budget.atOnce = Math.min(64, Math.max(1, Math.round(budget.atOnce)));
  return budget;
}

/** The parts of a day's allowance: the cascade's of wake-ups and rows, and the announcements' of requests and wake-ups. Readers have the rest. */
export const SHARE = { cascade: 0.4, announces: 0.1 } as const;
/** The rows a batch writes: its page, the page's place in an index where the store counts one, and the alarm for the next. */
export const BATCH_ROWS = 3;
/** A read of a world, taken as a quarter of a second, and the seconds a list stays in memory after a wake-up. */
const READ_MS = 250;
const LINGER_S = 10;
/** The memory a list is charged for while it is awake, in gigabytes. */
const GB = 0.128;
/** No list reads all its worlds more often than this. */
const CYCLE_LEAST = 60_000;
/** A world past the size a minute's cycle serves is online for ten minutes at least after its last good read. */
const TOLERANCE_AT_SCALE = 600_000;
/** The seconds a listed world waits before it announces again, least and most. */
export const AGAIN = { least: 900, most: 21_600 } as const;

/** What a list has spent of a day, as far as it sees: `day` is the day since 1970 by UTC, `at` when this was last added to. */
export interface Spent {
  day: number;
  at: number;
  /** Requests at the front, wake-ups, rows written and read, reads of worlds and batches. */
  asked: number;
  wakes: number;
  written: number;
  read: number;
  reads: number;
  batches: number;
}

/** The day of the clock, by UTC, that a moment is in. */
export const dayAt = (now: number) => Math.floor(now / DAY);

/**
 * How much slower a list goes when its day runs ahead of its allowance: the day's part left over the allowance's
 * part left, by the meter shortest of it, and never under 1. A day that keeps to its allowance is 1 throughout.
 */
export function slowOf(budget: Budget, spent: Spent | null, now: number): number {
  if (!spent || spent.day !== dayAt(now)) return 1;
  const left = 1 - (now % DAY) / DAY;
  const meters: [number, number][] = [[spent.asked, budget.requests], [spent.wakes, budget.wakes], [spent.written, budget.written], [spent.read, budget.read]];
  return Math.max(1, ...meters.map(([used, allowed]) => (used >= allowed ? Infinity : left / (1 - used / allowed))));
}

/** A list's pace: the milliseconds and seconds everything about it waits. */
export interface Pace {
  /** Milliseconds between two batches at least, and for every world to be read once. */
  every: number;
  cycle: number;
  /** A world is online while its last good read is younger than this, in milliseconds. */
  tolerance: number;
  /** The seconds a listed world waits before it announces again, and a reader before it asks again. */
  again: number;
  reader: number;
  /** How much the day's spending slowed all of these. */
  slow: number;
  /** No batch is due before this: the next day's start, where this day has nothing left. */
  after: number;
}

/** The longest a batch of `budget` takes, in milliseconds, and the batches a day its allowance gives the cascade of a list of `pages`. */
const batchMs = (budget: Budget) => (BATCH / budget.atOnce) * READ_MS;
function batchesOf(budget: Budget, pages: number): number {
  // A list awake the whole day costs no more than that, so only an allowance under a whole day bounds the batches.
  const awake = budget.duration >= (DAY / 1000) * GB ? Infinity : budget.duration / (GB * (batchMs(budget) / 1000 + LINGER_S));
  // A batch reads each page's turn and its own page, and now and then the ledger.
  return SHARE.cascade * Math.min(budget.wakes, budget.written / BATCH_ROWS, budget.read / (pages + 2), awake);
}

/**
 * The pace of a list of `worlds` on `budget`, slowed by what its day has `spent` at `now`. A small list is read
 * through once a minute. A larger one as often as the cascade's share of the day allows: a batch is a wake-up
 * and BATCH_ROWS rows. `pages` is the pages the list holds, where they are not full.
 */
export function paceOf(worlds: number, budget: Budget, spent: Spent | null = null, now = 0, pages = Math.ceil(worlds / BATCH)): Pace {
  const turns = Math.max(1, pages);
  const slow = slowOf(budget, spent, now);
  const steady = Math.max(DAY / batchesOf(budget, turns), batchMs(budget));
  // A day with nothing left waits for the next, and no wait is longer than that.
  const rest = DAY - (now % DAY);
  const every = Math.min(steady * slow, rest + steady);
  const cycle = Math.max(Math.min(CYCLE_LEAST * slow, rest + CYCLE_LEAST), turns * every);
  const tolerance = turns * steady > CYCLE_LEAST ? Math.max(TOLERANCE_AT_SCALE, 3 * cycle) : 3 * cycle;
  // An announcement is a request at the front and a wake-up of the list, so it has its share of the scarcer.
  const announces = SHARE.announces * Math.min(budget.requests, budget.wakes);
  const again = Math.min(AGAIN.most, Math.max(AGAIN.least, Math.ceil((((DAY / 1000) * worlds) / announces) * Math.min(slow, 1e6))));
  const reader = Math.min(READ_AGAIN.most, Math.max(READ_AGAIN.least, Math.round(cycle / 1000)));
  return { every, cycle, tolerance, again, reader, slow, after: slow === Infinity ? now + rest : 0 };
}

/** A page of a list as the cascade sees it: when its batch last ran, the worlds it holds, and whether one of them just failed a first read. */
export interface Turn {
  page: number;
  read: number;
  held: number;
  doubt: boolean;
}

/**
 * The next batch of a list with these pages, and when it is due: the page read longest ago, with the next oldest
 * while their worlds fit one batch. The batches are a cycle's even part apart, so no page waits longer than a cycle.
 * A page in doubt takes its turn as if read half a cycle earlier. Null for a list with no page.
 */
export function nextBatch(turns: readonly Turn[], pace: Pace): { pages: number[]; at: number } | null {
  if (!turns.length) return null;
  const age = (t: Turn) => t.read - (t.doubt ? pace.cycle / 2 : 0);
  const order = [...turns].sort((a, b) => age(a) - age(b) || a.page - b.page);
  const pages: number[] = [];
  let held = 0;
  for (const t of order) {
    if (pages.length && held + t.held > BATCH) break;
    pages.push(t.page);
    held += t.held;
  }
  const step = pace.cycle / turns.length,
    last = Math.max(...turns.map((t) => t.read));
  // A small list has batches to spare, and reads a page in doubt sooner with one of them.
  return { pages, at: Math.max(pace.after, last + (order[0]!.doubt ? Math.max(pace.every, step / 2) : step)) };
}

/** What a day of a list of `worlds` on `budget` comes to by these sums: the figures a keeper plans by. */
export function dayOf(worlds: number, budget: Budget) {
  const pace = paceOf(worlds, budget);
  const batches = (Math.max(1, Math.ceil(worlds / BATCH)) * DAY) / pace.cycle;
  const announces = (worlds * DAY) / 1000 / pace.again;
  // Awake for each batch and the seconds after it, and never for more than the day.
  const awake = Math.min(DAY / 1000, batches * (batchMs(budget) / 1000 + LINGER_S));
  return {
    /** Seconds for every world to be read once, and a world's tolerance. */
    cycle: pace.cycle / 1000,
    tolerance: pace.tolerance / 1000,
    again: pace.again,
    reader: pace.reader,
    batches,
    announces,
    /** Wake-ups: the batches and the announcements. A reader's request reaches the list once in `reader` seconds. */
    wakes: batches + announces,
    written: batches * BATCH_ROWS,
    /** Gigabyte-seconds. */
    duration: GB * awake,
    /** The requests left for readers. */
    readers: budget.requests - announces,
  };
}
