// The lab's honest count of what a suited flyer met, the same for every pilot: walls struck apart from touchdowns, each
// touchdown banded by its speed whoever made it and whether or not it was asked for, and time on foot split into
// refuelling and standing idle. The pilot's own `contacts` stay as they were, so earlier audits still compare.

/** Touchdown bands, metres a second: soft up to SOFT_DOWN, hard up to SAFE_DOWN (the game's safe landing), unsafe beyond. */
export const SOFT_DOWN = 4, SAFE_DOWN = 12;
/** Metres a second into a wall under which it is a graze, as the suit's own count has it (shared/flight/suit.ts GRAZE). */
export const WALL_GRAZE = 0.25;

/** One step of the flyer's body, read right after it. */
export interface StepFacts {
  grounded: boolean;
  /** Grounded and vertical speed before the step. */
  grounded0: boolean;
  vy0: number;
  vy: number;
  /** Metres a second down at a touchdown (stepOut.landSpeed), and into a wall this step (stepOut.wallInto). */
  land: number;
  wall: number;
  /** Level speed before the step. */
  level0: number;
  /** Reserve units spent after the step, and whether the flyer has somewhere still to go. */
  spent: number;
  togo: boolean;
  /** The pilot counted a new contact on this step (Pilot.struck). */
  counted: boolean;
}

/** What the split counts in one play. */
export interface Split {
  /** Wall contacts: a run of steps pressing into something sideways or above counts once. */
  walls: number;
  /** Touchdowns soft, hard and unsafe by vertical speed, and by total speed. */
  down: [number, number, number];
  downTotal: [number, number, number];
  /** Touchdowns made with the reserve short of full, and the fastest touchdown down, m/s. */
  downShort: number;
  worstDown: number;
  /** Touchdowns followed by REST_SECONDS or more of refuelling on foot before the next takeoff. */
  rests: number;
  /** Seconds on foot with somewhere to go after first leaving the ground: the reserve rising, and the rest. */
  refuel: number;
  idle: number;
  /** The pilot's own contacts sorted: walls, touchdowns, and touchdowns that were rests. */
  counted: [number, number, number];
}

/** Seconds of refuelling on foot after a touchdown that make it a rest. */
export const REST_SECONDS = 1;

export const band = (v: number): 0 | 1 | 2 => (v <= SOFT_DOWN ? 0 : v <= SAFE_DOWN ? 1 : 2);

export class ContactSplit {
  private readonly s: Split = { walls: 0, down: [0, 0, 0], downTotal: [0, 0, 0], downShort: 0, worstDown: 0, rests: 0, refuel: 0, idle: 0, counted: [0, 0, 0] };
  private walling = false;
  /** The ground stay under way: ticks refuelling, and whether the pilot counted its touchdown; null in the air. */
  private stay: { fill: number; counted: boolean } | null = null;
  private aloft = false;
  private refuelT = 0;
  private idleT = 0;
  private lastSpent: number;
  private readonly rate: number;

  constructor(spent: number, tickRate: number) {
    this.lastSpent = spent;
    this.rate = tickRate;
  }

  step(f: StepFacts): void {
    const s = this.s;
    // A ceiling stops a rise dead, as the suit counts it.
    const ceiling = f.vy0 > 1 && f.vy === 0 && !f.grounded;
    const wall = f.wall > WALL_GRAZE || ceiling;
    if (wall && !this.walling) s.walls++;
    this.walling = wall;
    const touchdown = f.grounded && !f.grounded0;
    if (f.counted) s.counted[touchdown ? 1 : 0]++;
    if (!f.grounded) this.close();
    else if (touchdown) {
      this.close();
      this.stay = { fill: 0, counted: f.counted };
    }
    if (touchdown) {
      const down = Math.max(0, f.land), total = Math.hypot(down, f.level0);
      s.down[band(down)]++;
      s.downTotal[band(total)]++;
      if (this.lastSpent > 0) s.downShort++;
      if (down > s.worstDown) s.worstDown = Math.round(down * 100) / 100;
    }
    if (!f.grounded) this.aloft = true;
    else if (f.togo && this.aloft) {
      if (f.spent < this.lastSpent) {
        this.refuelT++;
        if (this.stay) this.stay.fill++;
      } else this.idleT++;
    }
    this.lastSpent = f.spent;
  }

  /** Ends the ground stay under way, a rest where it refuelled long enough. */
  private close(): void {
    if (this.stay && this.stay.fill >= REST_SECONDS * this.rate) {
      this.s.rests++;
      if (this.stay.counted) this.s.counted[2]++;
    }
    this.stay = null;
  }

  result(): Split {
    this.close();
    return { ...this.s, down: [...this.s.down], downTotal: [...this.s.downTotal], counted: [...this.s.counted], refuel: Math.round((this.refuelT / this.rate) * 10) / 10, idle: Math.round((this.idleT / this.rate) * 10) / 10 };
  }
}

/** The sum of the splits of `list`, those that have one. */
export function sumSplits(list: readonly { split?: Split }[]): Split & { n: number } {
  const t: Split & { n: number } = { n: 0, walls: 0, down: [0, 0, 0], downTotal: [0, 0, 0], downShort: 0, worstDown: 0, rests: 0, refuel: 0, idle: 0, counted: [0, 0, 0] };
  for (const p of list) {
    const s = p.split;
    if (!s) continue;
    t.n++;
    t.walls += s.walls;
    for (let k = 0; k < 3; k++) {
      t.down[k]! += s.down[k]!;
      t.downTotal[k]! += s.downTotal[k]!;
    }
    t.downShort += s.downShort;
    t.rests += s.rests;
    for (let k = 0; k < 3; k++) t.counted[k]! += s.counted[k]!;
    t.worstDown = Math.max(t.worstDown, s.worstDown);
    t.refuel += s.refuel;
    t.idle += s.idle;
  }
  return t;
}

/** A family's split line for the audit, or nothing where no play counted one. */
export function splitLine(list: readonly { split?: Split }[]): string {
  const t = sumSplits(list);
  if (t.n === 0) return "";
  const downs = t.down[0] + t.down[1] + t.down[2];
  return `walls ${t.walls}, touchdowns ${downs} (soft ${t.down[0]}, hard ${t.down[1]}, unsafe ${t.down[2]}; by total speed ${t.downTotal.join("/")}; ${t.downShort} short of full, ${t.rests} rests, worst ${t.worstDown.toFixed(1)} m/s), on foot refuelling ${t.refuel.toFixed(1)} s, idle ${t.idle.toFixed(1)} s; the pilot's contacts ${t.counted[0] + t.counted[1]}: walls ${t.counted[0]}, touchdowns ${t.counted[1]} (rests ${t.counted[2]})`;
}
