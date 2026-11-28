// How many of Cast's people a place should hold. Each 256 m region has a level, none, rare, slow, medium or busy: an
// admin's, or one read from what its spots hold (beach, square, shops, street, park, road) and the hour, each kind of
// place with its own day (beaches busy by day, shops' streets at night, everything quiet before dawn). A level is heads
// in a survivor's view (CastLevelHeads), not a cap on bodies. A governor scales every target down while Cast's tick or a
// survivor's late updates are over budget, and back up slowly once they are well under.

import type { Spots } from "./spots.ts";

export const LEVELS = ["none", "rare", "slow", "medium", "busy"] as const;
export type LevelName = (typeof LEVELS)[number];
/** Metres about a survivor that count as its view: Cast's people within it are what a level counts. */
export const VIEW_M = 150;
/** Spots of a kind in a region at which the region counts as all of that kind. */
const FULL = 12;

/** A kind of place: the spot tag that tells of it, its word, the level it reaches at its busiest, and its day as
 * [hour, share of that level] points, joined by straight lines. */
interface Kind {
  tag: string;
  word: string;
  peak: number;
  day: [number, number][];
}

const KINDS: readonly Kind[] = [
  { tag: "beach", word: "beach", peak: 4, day: [[0, 0.2], [4, 0.05], [7, 0.4], [10, 1], [17, 1], [20, 0.5], [22, 0.35], [24, 0.2]] },
  { tag: "storefront", word: "shopping street", peak: 3, day: [[0, 0.85], [3, 0.4], [5, 0.15], [8, 0.55], [12, 0.8], [18, 0.85], [21, 1], [24, 0.85]] },
  { tag: "plaza", word: "square", peak: 3, day: [[0, 0.45], [3, 0.15], [6, 0.15], [9, 0.7], [12, 1], [18, 0.9], [21, 0.7], [24, 0.45]] },
  { tag: "sidewalk", word: "street", peak: 2, day: [[0, 0.4], [4, 0.15], [7, 0.7], [9, 1], [18, 1], [22, 0.6], [24, 0.4]] },
  { tag: "park", word: "park", peak: 2, day: [[0, 0.1], [5, 0.05], [7, 0.6], [10, 1], [18, 0.8], [21, 0.25], [24, 0.1]] },
  { tag: "road", word: "road", peak: 1, day: [[0, 0.35], [4, 0.15], [7, 1], [19, 1], [23, 0.5], [24, 0.35]] },
];

/** A day's share at an hour, between the points either side of it. */
export function dayShare(day: readonly [number, number][], hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  for (let i = 1; i < day.length; i++) {
    const [h1, v1] = day[i]!, [h0, v0] = day[i - 1]!;
    if (h <= h1) return h1 === h0 ? v1 : v0 + ((v1 - v0) * (h - h0)) / (h1 - h0);
  }
  return day.at(-1)![1];
}

/** A level's number from its name or its digit; null for neither. */
export function levelOf(word: string): number | null {
  const w = word.toLowerCase();
  const i = (LEVELS as readonly string[]).indexOf(w);
  if (i >= 0) return i;
  return /^[0-4]$/.test(w) ? Number(w) : null;
}

/** CastLevelHeads read: five whole numbers of at least 0, rising; null for anything else. */
export function parseHeads(text: string): number[] | null {
  const v = text.split(",").map((s) => Number(s.trim()));
  if (v.length !== LEVELS.length || v.some((n) => !Number.isInteger(n) || n < 0)) return null;
  for (let i = 1; i < v.length; i++) if (v[i]! < v[i - 1]!) return null;
  return v;
}

export interface RegionLevel {
  level: number;
  /** Read from its spots and the hour, rather than an admin's. */
  auto: boolean;
  /** The kind of place it is most, as a word ("beach", "shopping street"), or "" for none. */
  kind: string;
}

export class Density {
  /** An admin's level for a region, by index, over the one read from its spots. Kept in Cast's save. */
  readonly set = new Map<number, number>();
  /** Each region's share of each kind, in KINDS order, read once. */
  private readonly shares = new Map<number, number[]>();
  private readonly spots: Spots;

  constructor(spots: Spots) {
    this.spots = spots;
  }

  private sharesOf(region: number): number[] {
    let got = this.shares.get(region);
    if (got) return got;
    const counts = KINDS.map(() => 0);
    for (const i of this.spots.in(region)) {
      const tags = this.spots.all[i]!.tags;
      KINDS.forEach((k, j) => void (tags.includes(k.tag) && counts[j]!++));
    }
    got = counts.map((n) => Math.min(1, n / FULL));
    this.shares.set(region, got);
    return got;
  }

  /** The level a region's spots ask at an hour: its busiest kind's, at least rare where anything is at all. */
  auto(region: number, hour: number): { level: number; kind: string } {
    const shares = this.sharesOf(region);
    let best = 0, kind = "";
    KINDS.forEach((k, j) => {
      const score = shares[j]! * k.peak * dayShare(k.day, hour);
      if (score > best) (best = score), (kind = k.word);
    });
    return { level: best < 0.25 ? 0 : Math.min(LEVELS.length - 1, Math.max(1, Math.round(best))), kind };
  }

  level(region: number, hour: number): RegionLevel {
    const a = this.auto(region, hour), own = this.set.get(region);
    return own === undefined ? { level: a.level, auto: true, kind: a.kind } : { level: own, auto: false, kind: a.kind };
  }
}

/** Seconds between the governor's looks, seconds well under budget before it grows again, and how far it moves. */
export const GOVERN_S = 10;
const GROW_AFTER_S = 30, DOWN = 0.9, UP = 1.05, LEAST = 0.2, WELL_UNDER = 0.7;

/** Scales every head target by a factor: down while over budget, back up once well under for a while. Slow on purpose. */
export class Governor {
  factor = 1;
  why = "nothing is over budget";
  /** What it read last: Cast's milliseconds a tick, and the worst survivor's late share. */
  ms = 0;
  late = 0;
  /** Cast's worst single tick in the period it last read, in milliseconds. It is shown, and does not change the factor. */
  worst = 0;
  private under = 0;

  step(ms: number, late: number, seconds: number, budgetMs: number, lateBudget: number, worst = 0): void {
    this.ms = ms;
    this.late = late;
    this.worst = worst;
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    if (ms > budgetMs || late > lateBudget) {
      this.under = 0;
      this.factor = Math.max(LEAST, this.factor * DOWN);
      this.why = ms > budgetMs ? `Cast's tick ${ms.toFixed(2)} ms is over its ${budgetMs} ms` : `${pct(late)} of a survivor's updates are late, over ${pct(lateBudget)}`;
      return;
    }
    if (ms >= budgetMs * WELL_UNDER || late >= lateBudget * WELL_UNDER) {
      this.under = 0;
      this.why = this.factor < 1 ? "near its budgets: holding" : "nothing is over budget";
      return;
    }
    this.under += seconds;
    if (this.factor >= 1) return void (this.why = "nothing is over budget");
    if (this.under < GROW_AFTER_S) return void (this.why = "well under its budgets: growing back soon");
    this.factor = Math.min(1, this.factor * UP);
    this.why = "well under its budgets: growing back";
  }
}
