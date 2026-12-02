// What a watcher would see of a flown body, counted tick by tick from the frames the sheet draws (sheet.ts reads them;
// this counts them), so the audit's counts and the sheet cannot disagree: how much it glides, rests, holds still,
// shuffles, lands hard, swings its view and saws its pace, and in a two-body scene how each side punches.

import { TICK_RATE } from "../../shared/coords.ts";
import type { Played } from "./played.ts";

/** One body as a tick left it: what the sheet samples and the counts read. */
export interface Frame {
  t: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** The view's yaw, radians. */
  yaw: number;
  speed: number;
  level: number;
  grounded: boolean;
  /** The course is flown to its end, and the pilot is down to fill up again. */
  done: boolean;
  resting: boolean;
  /** Jet mode (Sheet.modes), coasting, the kite or glider open. */
  mode: number;
  coast: boolean;
  glide: boolean;
  /** Reserve left 0 to 1 (-1 for none), stamina points, a punch's wind 0 to 1. */
  energy: number;
  stamina: number;
  charge: number;
  /** The view's turn over the last tenth of a second, degrees a second, signed. */
  rate: number;
  gate: number;
  /** The manoeuvre the pilot flies now (Sheet.bodies[].hands), -1 none. */
  hand: number;
  /** Level metres to the gate made for (0 with the course flown). */
  far: number;
  /** Keys 0 to 1 in Sheet.keys' order, and the move keys as axes: ahead and right, -1 to 1. */
  keys: number[];
  ahead: number;
  right: number;
}

/** The counts of one play, for the audit (Played.watch); a count with no meaning for the craft is left out. */
export interface Watched {
  /** Seconds in the air with somewhere to go, and of them in each jet mode by Sheet.modes' names. */
  air: number;
  modes?: Record<string, number>;
  /** Seconds coasting, the longest coast, seconds with a kite or glider open. */
  coast?: number;
  coastMost?: number;
  kite?: number;
  /** Level metres made good along the course, and the reserve spent for them in whole reserves. */
  made?: number;
  spent?: number;
  /** Seconds on the ground with somewhere to go after first leaving it, the times it came down so, and seconds in the air with an empty reserve (under 2%) ending in a touchdown. */
  ground?: number;
  rests?: number;
  empty?: number;
  /** Seconds held still in the air (under 0.5 m/s) with somewhere to go, the longest hold, seconds shuffling on foot (move keys turning about twice a second or more). */
  still: number;
  stillMost: number;
  shuffle?: number;
  /** Each touchdown: seconds, metres a second down and level, and what it came from (coast, kite, jet, fall). */
  lands: [number, number, number, string][];
  fell: number;
  /** The view's fastest turn, degrees a second, and seconds turning faster than 180, after the first half second; and the
   * same outside a punch (wound, or its lunge). */
  turnMost: number;
  turnFast: number;
  turnFree?: number;
  turnFreeFast?: number;
  /** Falls of pace by over a third of the craft's best and back within 3 s, on legs whose gate asks for no turn; and on
   * any leg to a pass gate, its turn there or none (a saw-tooth through a slalom). */
  swings?: number;
  saws?: number;
  /** Times its level pace fell under NEAR_STOP in the air between two pass gates (a near stop on the way through). */
  stops?: number;
  /** A two-body scene: each side's punches let go, those let go within the lunge's reach, those that landed, seconds wound; the least gap between them; each side's reserve at the end. */
  sides?: { punches: number; near: number; landed: number; wound: number; reserve: number }[];
  gap?: number;
  /**
   * Flow: metres flown and seconds in the air with somewhere to go (their mean the speed kept), the mean change of the
   * way's turn rate in the air (deg/s², a curve's jerk), sharp reversals (the way turned over a right angle within a
   * second while slower than a hover), and seconds in the air under a walking pace with the goal more than 15 m off.
   */
  flown?: number;
  curve?: number;
  reversals?: number;
  slow?: number;
  /** A change of course in mid-flight (SwitchWatcher). */
  swap?: Switched;
}

/** What a watcher sees of a change of course in mid-flight: from the swap on, and the second either side of it. */
export interface Switched {
  kind: string;
  /** Seconds into the scene of the swap; degrees between the velocity and the new course then; ticks until it had turned. */
  at: number;
  off: number;
  delay: number;
  /** Seconds from the swap to away or the catch (NaN for never), and as the plan made at the swap would take. */
  seconds: number;
  plan: number;
  /** The view's mean change of turn (deg/s²) and the pace's (m/s³), the second before the swap and the second after. */
  viewBefore: number;
  viewAfter: number;
  paceBefore: number;
  paceAfter: number;
  /** Of the second after: speed lost (m/s) and height lost (m); ticks in hover and held still. Height lost by the end too. */
  speedLost: number;
  heightLost: number;
  heightLater: number;
  hovered: number;
  still: number;
  /** Reserve left at the swap and at the end, 0 to 1. */
  reserve0: number;
  reserve1: number;
  /** Seconds out of the threat's sight after the swap; touchdowns over FELL m/s after it. */
  hidden: number;
  fell: number;
  /** away, caught, hurt (by a threat); catch (of a quarry, `landed` if its blow did); landed (where a landing moved to), or none. */
  end: string;
  landed: boolean;
}

/** A turn of the velocity toward the new course this many degrees counts as its turn, or to within TURN_NEAR of it. */
const TURN_BY = 30, TURN_NEAR = 10, TURN_SPEED = 2;

/** Counts a change of course from the flyer's frames, the point its new course makes for and whether it is hidden. */
export class SwitchWatcher {
  private readonly before: Frame[] = [];
  private readonly after: Frame[] = [];
  private readonly hover: number;
  private swapT = -1;
  private off = 0;
  private delay = -1;
  private y0 = 0;
  private lowest = Infinity;
  private hiddenT = 0;
  private fellN = 0;
  private last: Frame | null = null;
  private endT = -1;
  private end = "none";
  private landed = false;
  private planned = NaN;
  private readonly kind: string;

  constructor(kind: string, modes: readonly string[]) {
    this.kind = kind;
    this.hover = modes.indexOf("hover");
  }

  /** The angle in degrees between the velocity of `f` and the way from it to (ax, ay, az); 180 where it barely moves. */
  private angle(f: Frame, ax: number, ay: number, az: number): number {
    const dx = ax - f.x, dy = ay - f.y, dz = az - f.z, d = Math.hypot(dx, dy, dz) || 1;
    if (f.speed < TURN_SPEED) return 180;
    const c = (f.vx * dx + f.vy * dy + f.vz * dz) / (d * f.speed);
    return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
  }

  /** Each tick: the frame, whether the swap is this tick, and after it the point made for and whether the threat cannot see it. */
  tick(f: Frame, swap: boolean, aim: { x: number; y: number; z: number } | null, hidden: boolean): void {
    if (swap) {
      this.swapT = f.t;
      this.y0 = f.y;
    }
    if (this.swapT < 0) {
      this.before.push(f);
      if (this.before.length > TICK_RATE + 1) this.before.shift();
    } else {
      if (f.t - this.swapT <= TICK_RATE) this.after.push(f);
      if (f.y < this.lowest) this.lowest = f.y;
      if (hidden && this.endT < 0) this.hiddenT++;
      if (this.last && f.grounded && !this.last.grounded && -this.last.vy > FELL) this.fellN++;
      if (aim && this.delay < 0) {
        const a = this.angle(f, aim.x, aim.y, aim.z);
        if (swap) this.off = a;
        else if (a <= Math.max(TURN_NEAR, this.off - TURN_BY)) this.delay = f.t - this.swapT;
      }
    }
    this.last = f;
  }

  /** The play's end as the lab judged it, at frame tick `t`; a quarry's blow landed or not; the plan's seconds. */
  ended(t: number, end: string, landed = false): void {
    if (this.endT >= 0) return;
    this.endT = t;
    this.end = end;
    this.landed = landed;
  }

  set plan(seconds: number) {
    this.planned = seconds;
  }

  finish(): Switched {
    const r = (v: number, k = 10): number => (v === v ? Math.round(v * k) / k : NaN);
    const at = this.after[0], prior = this.before.length ? this.before[this.before.length - 1]! : at;
    const one = (list: readonly Frame[]): { view: number; pace: number } => {
      let view = 0, pace = 0, n = 0;
      for (let i = 2; i < list.length; i++) {
        const a = list[i - 2]!, b = list[i - 1]!, c = list[i]!;
        const r1 = wrapDeg(b.yaw - a.yaw) * TICK_RATE, r2 = wrapDeg(c.yaw - b.yaw) * TICK_RATE;
        const a1 = (b.level - a.level) * TICK_RATE, a2 = (c.level - b.level) * TICK_RATE;
        view += Math.abs(r2 - r1) * TICK_RATE;
        pace += Math.abs(a2 - a1) * TICK_RATE;
        n++;
      }
      return { view: n ? view / n : 0, pace: n ? pace / n : 0 };
    };
    const b = one(this.before), a = one(this.after);
    const end = this.last;
    return {
      kind: this.kind, at: r((this.swapT < 0 ? NaN : this.swapT) / TICK_RATE, 100), off: Math.round(this.off),
      delay: this.delay, seconds: r(this.endT >= 0 && (this.end === "away" || this.end === "catch" || this.end === "landed") ? (this.endT - this.swapT) / TICK_RATE : NaN, 100), plan: r(this.planned, 100),
      viewBefore: Math.round(b.view), viewAfter: Math.round(a.view), paceBefore: r(b.pace), paceAfter: r(a.pace),
      speedLost: r(at ? Math.max(0, at.speed - Math.min(...this.after.map((f) => f.speed))) : 0, 100),
      heightLost: r(at ? Math.max(0, this.y0 - Math.min(...this.after.map((f) => f.y))) : 0, 100),
      heightLater: r(this.lowest === Infinity ? 0 : Math.max(0, this.y0 - this.lowest), 100),
      hovered: this.after.filter((f) => !f.grounded && f.mode === this.hover).length,
      still: this.after.filter((f) => !f.grounded && f.speed < STILL).length,
      reserve0: r(prior?.energy ?? -1, 100), reserve1: r(end?.energy ?? -1, 100),
      hidden: r(this.hiddenT / TICK_RATE), fell: this.fellN, end: this.end, landed: this.landed,
    };
  }
}

const wrapDeg = (a: number): number => (Math.atan2(Math.sin(a), Math.cos(a)) * 180) / Math.PI;

/** Metres a second down a touchdown counts as a fall at; speeds under it a still body has; a turn this fast is a swing of the view. */
export const FELL = 5, STILL = 0.5, FAST_TURN = 180;
/** Ticks at the start of a scene left out of the view's turn counts. */
const TURN_FROM = TICK_RATE / 2;
/** A hold goes on through slow ticks (under SLOW m/s) for up to HOLD_GAP ticks; a reserve under EMPTY is empty. */
const SLOW = 3, HOLD_GAP = 15, EMPTY = 0.02;
/** Metres a second under which a body in the air is slow (a walking pace), and the metres from its goal beyond which slow is hanging about. */
const WALK = 2.5, SLOW_FAR = 15;
const wrapRad = (a: number): number => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
/** Ticks a key turn is remembered for shuffling, and turns within them that make a shuffle. */
const SHUFFLE_TICKS = TICK_RATE, SHUFFLE_TURNS = 2;
/** Ticks before a touchdown its coast or kite, and its jet, count as what it came from. */
const FROM_TICKS = 6, FROM_JET = 15;
/** Level metres a second under which a flyer between two gates has nearly stopped. */
const NEAR_STOP = 2;
/** A swing's fall and its return, as shares of the craft's best pace, and the seconds it may take. */
const SWING_FALL = 1 / 3, SWING_BACK = 1 / 6, SWING_SECONDS = 3;

/** What a body's counts are kept for, from what its craft has. */
export interface WatchKind {
  /** Jet mode names (the suit's), else none. */
  modes?: readonly string[];
  /** The craft has a reserve, can coast, has a kite, goes on foot between flights. */
  energy: boolean;
  coast: boolean;
  kite: boolean;
  afoot: boolean;
  /** Its best level pace, m/s, for swings; 0 counts none. */
  top: number;
}

/** A course's legs: the start, then each gate's middle, whether it is a pass gate, and whether its leg may be judged for swings (no turn there, not a stop). */
export interface Legs {
  x0: number;
  z0: number;
  gates: { x: number; z: number; pass: boolean; still: boolean }[];
}

/** Whether a leg ending at gate `i` turns less than this at it, radians. */
const LEG_TURN = 0.52;

/** The legs of gates `g` (kind, middle) flown from (x0, z0): a pass gate whose next leg bends under LEG_TURN keeps its leg. */
export function legsOf(x0: number, z0: number, g: readonly { kind: number; x: number; z: number }[], pass: number): Legs {
  const gates = g.map((q, i) => {
    const px = i === 0 ? x0 : g[i - 1]!.x, pz = i === 0 ? z0 : g[i - 1]!.z, n = g[i + 1];
    if (q.kind !== pass) return { x: q.x, z: q.z, pass: false, still: false };
    if (!n) return { x: q.x, z: q.z, pass: true, still: true };
    const a = Math.atan2(q.x - px, q.z - pz), b = Math.atan2(n.x - q.x, n.z - q.z);
    return { x: q.x, z: q.z, pass: true, still: Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a))) < LEG_TURN };
  });
  return { x0, z0, gates };
}

/** Counts one body tick by tick. */
export class Watcher {
  readonly w: Watched = { air: 0, still: 0, stillMost: 0, lands: [], fell: 0, turnMost: 0, turnFast: 0 };
  private readonly kind: WatchKind;
  private readonly legs: Legs | null;
  private airT = 0;
  private modeT: number[];
  private coastT = 0;
  private coastRun = 0;
  private coastMost = 0;
  private kiteT = 0;
  private groundT = 0;
  private rests = 0;
  private emptyRun = 0;
  private emptyT = 0;
  private stillT = 0;
  private holdFrom = -1;
  private holdLast = -1;
  private holdMost = 0;
  private shuffleT = 0;
  private turns: number[] = [];
  private lastAhead = 0;
  private lastRight = 0;
  private fastT = 0;
  private freeMost = 0;
  private freeFastT = 0;
  private aloftOnce = false;
  private was: Frame | null = null;
  private sinceCoast = Infinity;
  private sinceKite = Infinity;
  private sinceJet = Infinity;
  private swings = 0;
  private saws = 0;
  private stops = 0;
  private stopped = false;
  private peak = 0;
  private peakT = 0;
  private fallen = false;
  private leg = -1;
  private spent = 0;
  private flown = 0;
  private lastWay = NaN;
  private lastTurn = NaN;
  private curveSum = 0;
  private curveN = 0;
  private reversals = 0;
  private lastReversal = -1e9;
  private slowT = 0;
  private readonly ways: number[] = [];

  constructor(kind: WatchKind, legs: Legs | null) {
    this.kind = kind;
    this.legs = legs;
    this.modeT = (kind.modes ?? []).map(() => 0);
  }

  tick(f: Frame): void {
    const k = this.kind, togo = !f.done, air = !f.grounded, was = this.was;
    if (was && togo && f.energy >= 0 && was.energy > f.energy) this.spent += was.energy - f.energy;
    if (air) this.aloftOnce = true;
    this.sinceCoast = f.coast ? 0 : this.sinceCoast + 1;
    this.sinceKite = f.glide ? 0 : this.sinceKite + 1;
    this.sinceJet = f.mode !== 0 && f.mode < (k.modes?.length ?? 0) ? 0 : this.sinceJet + 1;
    if (togo && air) {
      this.airT++;
      if (f.mode < this.modeT.length) this.modeT[f.mode]!++;
      if (f.glide) this.kiteT++;
      if (f.speed < STILL) {
        this.stillT++;
        if (this.holdFrom < 0 || f.t - this.holdLast > HOLD_GAP) this.holdFrom = f.t;
        this.holdLast = f.t;
        this.holdMost = Math.max(this.holdMost, this.holdLast - this.holdFrom + 1);
      } else if (f.speed >= SLOW) this.holdFrom = -1;
    }
    if (f.coast && togo) {
      this.coastT++;
      this.coastMost = Math.max(this.coastMost, ++this.coastRun);
    } else this.coastRun = 0;
    // An empty reserve counts only where it ends in a touchdown.
    if (air && f.energy >= 0 && f.energy < EMPTY && togo) this.emptyRun++;
    else if (air) this.emptyRun = 0;
    if (was && f.grounded && !was.grounded) {
      const down = -was.vy, from = this.sinceCoast <= FROM_TICKS ? "coast" : this.sinceKite <= FROM_TICKS ? "kite" : this.sinceJet <= FROM_JET ? "jet" : "fall";
      this.w.lands.push([Math.round((f.t / TICK_RATE) * 10) / 10, Math.round(down * 100) / 100, Math.round(was.level * 100) / 100, from]);
      if (down > FELL) this.w.fell++;
      if (togo && this.aloftOnce) this.rests++;
      this.emptyT += this.emptyRun;
      this.emptyRun = 0;
    }
    // On foot with somewhere to go: seconds there, and the move keys turning back and forth.
    if (f.grounded && togo && this.aloftOnce) this.groundT++;
    const turned = (f.ahead !== 0 && this.lastAhead !== 0 && Math.sign(f.ahead) !== Math.sign(this.lastAhead)) || (f.right !== 0 && this.lastRight !== 0 && Math.sign(f.right) !== Math.sign(this.lastRight));
    if (f.ahead !== 0) this.lastAhead = f.ahead;
    if (f.right !== 0) this.lastRight = f.right;
    if (turned) this.turns.push(f.t);
    while (this.turns.length && f.t - this.turns[0]! >= SHUFFLE_TICKS) this.turns.shift();
    if (f.grounded && togo && this.turns.length >= SHUFFLE_TURNS) this.shuffleT++;
    // The first half second turns from the spawn's facing to the pilot's first look: the lab's, not the flying.
    if (togo && f.t > TURN_FROM) {
      const r = Math.abs(f.rate);
      this.w.turnMost = Math.max(this.w.turnMost, Math.round(r));
      if (r > FAST_TURN) this.fastT++;
      if (f.charge <= 0 && k.modes?.[f.mode] !== "fist") {
        this.freeMost = Math.max(this.freeMost, Math.round(r));
        if (r > FAST_TURN) this.freeFastT++;
      }
    }
    this.swing(f);
    this.flow(f, togo, air);
    // Between two pass gates in the air, its pace near nothing: a stop on the way through.
    const between = this.legs !== null && f.gate > 0 && this.legs.gates[f.gate]?.pass === true && this.legs.gates[f.gate - 1]?.pass === true;
    const slow = between && togo && air && f.level < NEAR_STOP;
    if (slow && !this.stopped) this.stops++;
    this.stopped = slow;
    this.was = f;
  }

  /** The flow of a frame: metres flown, the change of the way's turn rate, a sharp reversal, a slow second far from the goal. */
  private flow(f: Frame, togo: boolean, air: boolean): void {
    const way = f.level > 1 ? Math.atan2(f.vx, f.vz) : NaN, ring = this.ways, back = ring.length >= TICK_RATE ? ring[ring.length - TICK_RATE]! : NaN;
    if (togo && air) {
      this.flown += f.speed / TICK_RATE;
      if (way === way && this.lastWay === this.lastWay) {
        const turn = wrapRad(way - this.lastWay) * TICK_RATE;
        if (this.lastTurn === this.lastTurn) {
          this.curveSum += Math.abs(turn - this.lastTurn) * TICK_RATE;
          this.curveN++;
        }
        this.lastTurn = turn;
      } else this.lastTurn = NaN;
      if (way === way && back === back && f.level < this.kind.top / 2 && Math.abs(wrapRad(way - back)) > Math.PI / 2 && f.t - this.lastReversal >= TICK_RATE) {
        this.reversals++;
        this.lastReversal = f.t;
      }
      if (f.speed < WALK && f.far > SLOW_FAR) this.slowT++;
    } else this.lastTurn = NaN;
    ring.push(way);
    if (ring.length > TICK_RATE) ring.shift();
    this.lastWay = way;
  }

  /** A fall of level pace by over a third of the best and back within 3 s, inside one leg that asks for no turn. */
  private swing(f: Frame): void {
    if (!this.legs || this.kind.top <= 0) return;
    const v = f.level, top = this.kind.top;
    if (f.gate !== this.leg || f.done) {
      this.leg = f.gate;
      this.peak = v;
      this.peakT = f.t;
      this.fallen = false;
      return;
    }
    if (!this.fallen) {
      if (v >= this.peak || f.t - this.peakT > SWING_SECONDS * TICK_RATE) {
        this.peak = v;
        this.peakT = f.t;
      } else if (v < this.peak - top * SWING_FALL) this.fallen = true;
    } else if (v >= this.peak - top * SWING_BACK || f.t - this.peakT > SWING_SECONDS * TICK_RATE) {
      if (v >= this.peak - top * SWING_BACK && f.t - this.peakT <= SWING_SECONDS * TICK_RATE) {
        if (this.legs.gates[f.gate]?.still) this.swings++;
        if (this.legs.gates[f.gate]?.pass) this.saws++;
      }
      this.peak = v;
      this.peakT = f.t;
      this.fallen = false;
    }
  }

  /** The counts, the course made good to (x, z) while making for gate `gate`. */
  finish(x: number, z: number, gate: number): Watched {
    const k = this.kind, w = this.w, s = (ticks: number): number => Math.round((ticks / TICK_RATE) * 10) / 10;
    w.air = s(this.airT);
    if (k.modes) w.modes = Object.fromEntries(k.modes.map((m, i) => [m, s(this.modeT[i]!)]));
    if (k.coast) {
      w.coast = s(this.coastT);
      w.coastMost = s(this.coastMost);
    }
    if (k.kite) w.kite = s(this.kiteT);
    if (k.energy && this.legs) {
      w.made = Math.round(madeGood(this.legs, x, z, gate));
      w.spent = Math.round(this.spent * 1000) / 1000;
    }
    if (k.afoot) {
      w.ground = s(this.groundT);
      w.rests = this.rests;
      w.shuffle = s(this.shuffleT);
      if (k.energy) w.empty = s(this.emptyT);
    }
    w.still = s(this.stillT);
    w.stillMost = s(this.holdMost);
    w.turnFast = s(this.fastT);
    w.turnFree = this.freeMost;
    w.turnFreeFast = s(this.freeFastT);
    if (k.top > 0) {
      w.flown = Math.round(this.flown);
      w.curve = this.curveN ? Math.round(((this.curveSum / this.curveN) * 180) / Math.PI) : 0;
      w.reversals = this.reversals;
      w.slow = s(this.slowT);
    }
    if (this.legs && k.top > 0) {
      w.swings = this.swings;
      w.saws = this.saws;
      w.stops = this.stops;
    }
    return w;
  }
}

/** Level metres along `legs` made good to (x, z) while making for gate `gate`. */
function madeGood(legs: Legs, x: number, z: number, gate: number): number {
  let made = 0, px = legs.x0, pz = legs.z0;
  for (let i = 0; i < legs.gates.length; i++) {
    const g = legs.gates[i]!, leg = Math.hypot(g.x - px, g.z - pz);
    if (i < gate) made += leg;
    else {
      made += Math.max(0, leg - Math.hypot(g.x - x, g.z - z));
      break;
    }
    px = g.x;
    pz = g.z;
  }
  return made;
}

/** One side of a two-body scene, for its punches: the ticks after a lunge leaves in which a blow may land. */
export interface Fighter {
  /** Metres the punch wound now would reach if let go (its lunge and the fist's reach), and this body's health. */
  reach: () => number;
  health: () => number;
  /** The jet mode of a lunge. */
  fist: number;
}

/** Counts each side's punches in a two-body scene from both bodies' frames. */
export class FightWatcher {
  readonly sides = [0, 1].map(() => ({ punches: 0, near: 0, landed: 0, wound: 0, reserve: -1 }));
  gap = Infinity;
  private readonly f: Fighter[];
  private readonly lastMode = [0, 0];
  private readonly reachWas = [0, 0];
  /** For each side, the tick a lunge left and the other's health then, while it may still land. */
  private readonly out: { t: number; health: number }[][] = [[], []];

  constructor(f: Fighter[]) {
    this.f = f;
  }

  /** `land` ticks after a lunge leaves, a blow that took health has landed. */
  tick(a: Frame, b: Frame, land: number): void {
    const gap = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    this.gap = Math.min(this.gap, gap);
    [a, b].forEach((me, i) => {
      const s = this.sides[i]!, f = this.f[i]!, other = this.f[1 - i]!;
      if (me.charge > 0) s.wound++;
      if (me.mode === f.fist && this.lastMode[i] !== f.fist) {
        s.punches++;
        if (gap <= this.reachWas[i]!) s.near++;
        this.out[i]!.push({ t: me.t, health: other.health() });
      }
      for (const o of this.out[i]!) if (o.t >= 0 && other.health() < o.health) {
        s.landed++;
        o.t = -1;
      }
      this.out[i] = this.out[i]!.filter((o) => o.t >= 0 && me.t - o.t <= land);
      this.lastMode[i] = me.mode;
      this.reachWas[i] = f.reach();
      s.reserve = me.energy;
    });
  }

  finish(): Pick<Watched, "sides" | "gap"> {
    return { sides: this.sides.map((s) => ({ ...s, wound: Math.round((s.wound / TICK_RATE) * 10) / 10, reserve: Math.round(s.reserve * 100) / 100 })), gap: Math.round(this.gap * 10) / 10 };
  }
}

// The audit's lines of these counts.

const sum = (list: readonly Played[], f: (w: Watched) => number | undefined): number => list.reduce((a, p) => a + (p.watch ? (f(p.watch) ?? 0) : 0), 0);
const most = (list: readonly Played[], f: (w: Watched) => number | undefined): number => Math.max(0, ...list.map((p) => (p.watch ? (f(p.watch) ?? 0) : 0)));
const has = (list: readonly Played[], f: (w: Watched) => unknown): boolean => list.some((p) => p.watch && f(p.watch) !== undefined);
const s1 = (v: number): string => v.toFixed(1);

/** A family's watch line: glide, rests, holds, landings, the view and the pace, summed over its scenes. */
export function watchLine(list: readonly Played[]): string {
  const counted = list.filter((p) => p.watch);
  if (counted.length === 0) return "";
  const air = sum(counted, (w) => w.air), parts: string[] = [`air ${s1(air)} s`];
  if (has(counted, (w) => w.modes)) {
    const names = Object.keys(counted.find((p) => p.watch!.modes)!.watch!.modes!);
    parts.push(names.map((m) => `${m} ${air > 0 ? Math.round((100 * sum(counted, (w) => w.modes?.[m])) / air) : 0}%`).join(" "));
  }
  if (has(counted, (w) => w.coast)) parts.push(`coast ${s1(sum(counted, (w) => w.coast))} s (longest ${s1(most(counted, (w) => w.coastMost))})`);
  if (has(counted, (w) => w.kite)) parts.push(`kite ${s1(sum(counted, (w) => w.kite))} s`);
  if (has(counted, (w) => w.made)) {
    const spent = sum(counted, (w) => w.spent);
    parts.push(`${spent > 0 ? Math.round(sum(counted, (w) => w.made) / spent) : "-"} m a reserve`);
  }
  if (has(counted, (w) => w.ground)) parts.push(`ground ${s1(sum(counted, (w) => w.ground))} s, rests ${sum(counted, (w) => w.rests)}${has(counted, (w) => w.empty) ? `, empty ${s1(sum(counted, (w) => w.empty))} s` : ""}`);
  parts.push(`still ${s1(sum(counted, (w) => w.still))} s (longest ${s1(most(counted, (w) => w.stillMost))}, in ${counted.filter((p) => p.watch!.stillMost >= 1).length} scenes)`);
  if (has(counted, (w) => w.shuffle)) parts.push(`shuffle ${s1(sum(counted, (w) => w.shuffle))} s`);
  const lands = counted.flatMap((p) => p.watch!.lands), from = (k: string) => lands.filter((l) => l[3] === k).length;
  parts.push(`lands ${lands.length} (fell ${sum(counted, (w) => w.fell)}; coast ${from("coast")} kite ${from("kite")} jet ${from("jet")} fall ${from("fall")})`);
  parts.push(`turn most ${most(counted, (w) => w.turnMost)} (outside a punch ${most(counted, (w) => w.turnFree)}), over ${FAST_TURN} ${s1(sum(counted, (w) => w.turnFast))} s (${s1(sum(counted, (w) => w.turnFreeFast))} s)`);
  if (has(counted, (w) => w.flown)) parts.push(`flow ${air > 0 ? s1(sum(counted, (w) => w.flown) / air) : "-"} m/s kept, curve jerk ${Math.round(sum(counted, (w) => (w.curve ?? 0) * w.air) / Math.max(1e-9, air))} deg/s², reversals ${sum(counted, (w) => w.reversals)}, slow far ${s1(sum(counted, (w) => w.slow))} s`);
  if (has(counted, (w) => w.swings)) parts.push(`swings ${sum(counted, (w) => w.swings)}, saws ${sum(counted, (w) => w.saws)}, stops between gates ${sum(counted, (w) => w.stops)}`);
  return parts.join(", ");
}

/** A family's fight line, where its scenes have two sides: each side's punches, those near and landed, seconds wound; the least gap; reserve at a catch. */
export function fightLine(list: readonly Played[]): string {
  const two = list.filter((p) => p.watch?.sides);
  if (two.length === 0) return "";
  const side = (i: number) => {
    const s = (f: (x: NonNullable<Watched["sides"]>[number]) => number) => two.reduce((a, p) => a + f(p.watch!.sides![i]!), 0);
    return `punches ${s((x) => x.punches)} (near ${s((x) => x.near)}, landed ${s((x) => x.landed)}), wound ${s1(s((x) => x.wound))} s`;
  };
  const caught = two.filter((p) => p.caught);
  const at = (i: number) => (caught.length ? (caught.reduce((a, p) => a + p.watch!.sides![i]!.reserve, 0) / caught.length).toFixed(2) : "-");
  return `flyer ${side(0)}; other ${side(1)}; gap least ${s1(two.reduce((a, p) => a + p.watch!.gap!, 0) / two.length)} m; reserve at a catch ${at(0)} / ${at(1)} (${caught.length} caught)`;
}

/** A family's switch line: of its changes of course, the turn's delay, seconds against the plan, the jerk either side, what the second after lost, and how they ended. */
export function switchLine(list: readonly Played[]): string {
  // A count that was NaN comes back from an audit's file as null.
  const real = (v: number | null | undefined): v is number => typeof v === "number" && v === v;
  const sw = list.map((p) => p.watch?.swap).filter((w): w is Switched => w !== undefined && real(w.at));
  if (sw.length === 0) return "";
  const m = (f: (w: Switched) => number, of = sw): string => {
    const v = of.map(f).filter(real);
    return v.length ? s1(v.reduce((a, b) => a + b, 0) / v.length) : "-";
  };
  const turned = sw.filter((w) => w.delay >= 0), done = sw.filter((w) => real(w.seconds)), n = (k: string) => sw.filter((w) => w.end === k).length;
  return [
    `${sw.length} swaps (${sw.filter((w) => w.kind === "threat").length} threats)`,
    `off ${m((w) => w.off)} deg, turned in ${m((w) => w.delay, turned)} ticks (most ${Math.max(0, ...turned.map((w) => w.delay))}, never ${sw.length - turned.length})`,
    `seconds ${m((w) => w.seconds, done)} against plan ${m((w) => w.plan, done)} (${done.length} ended; plan ${m((w) => w.plan)} over all)`,
    `view jerk ${m((w) => w.viewBefore)} -> ${m((w) => w.viewAfter)} deg/s², pace jerk ${m((w) => w.paceBefore)} -> ${m((w) => w.paceAfter)} m/s³`,
    `speed lost ${m((w) => w.speedLost)} m/s, height lost ${m((w) => w.heightLost)} m (by the end ${m((w) => w.heightLater)})`,
    `hovered in ${sw.filter((w) => w.hovered > 0).length}, still in ${sw.filter((w) => w.still > 0).length}, fell ${sw.reduce((a, w) => a + w.fell, 0)}`,
    `reserve ${m((w) => w.reserve0)} -> ${m((w) => w.reserve1)}, hidden ${m((w) => w.hidden)} s`,
    `away ${n("away")}, caught ${n("caught")}, hurt ${n("hurt")}, catch ${n("catch")} (blow landed ${sw.filter((w) => w.landed).length}),${n("landed") ? ` landed ${n("landed")},` : ""} none ${n("none")}`,
  ].join(", ");
}

/** What a scene's watch counts that a watcher minds more of: each a name, the count, and how much more is worse. */
const WORSE: [string, (w: Watched) => number, number][] = [
  ["still", (w) => w.still, 1], ["hold", (w) => w.stillMost, 1], ["fell", (w) => w.fell, 1], ["ground", (w) => w.ground ?? 0, 2],
  ["empty", (w) => w.empty ?? 0, 1], ["shuffle", (w) => w.shuffle ?? 0, 1], ["turn", (w) => w.turnFast, 0.5], ["swings", (w) => w.swings ?? 0, 1], ["saws", (w) => w.saws ?? 0, 1], ["stops", (w) => w.stops ?? 0, 1],
];

/** By family, the watch counts now against then, and the scenes made worse by any of them. */
export function watchVersus(now: readonly Played[], then: readonly Played[]): string[] {
  const was = new Map(then.map((p) => [`${p.family}/${p.seed}`, p]));
  const by = new Map<string, { now: Played[]; then: Played[]; worse: string[] }>();
  for (const p of now) {
    const q = was.get(`${p.family}/${p.seed}`);
    if (!q?.watch || !p.watch) continue;
    const f = by.get(p.family) ?? { now: [], then: [], worse: [] };
    by.set(p.family, f);
    f.now.push(p);
    f.then.push(q);
    const why = WORSE.filter(([, get, by]) => get(p.watch!) - get(q.watch!) >= by).map(([name]) => name);
    if (why.length) f.worse.push(`${p.seed} (${why.join(" ")})`);
  }
  const d = (a: number, b: number, fix = 1): string => `${a - b >= 0 ? "+" : ""}${(a - b).toFixed(fix)}`;
  const delta = (n: readonly Played[], t: readonly Played[]): string => {
    const g = (list: readonly Played[], f: (w: Watched) => number | undefined) => sum(list, f);
    const mr = (list: readonly Played[]) => {
      const spent = g(list, (w) => w.spent);
      return spent > 0 ? g(list, (w) => w.made) / spent : 0;
    };
    const parts = [`coast ${d(g(n, (w) => w.coast), g(t, (w) => w.coast))} s`, `longest ${d(most(n, (w) => w.coastMost), most(t, (w) => w.coastMost))}`, `kite ${d(g(n, (w) => w.kite), g(t, (w) => w.kite))} s`];
    if (has(n, (w) => w.modes)) {
      const hn = g(n, (w) => w.modes?.hover) / Math.max(1e-9, g(n, (w) => w.air)), ht = g(t, (w) => w.modes?.hover) / Math.max(1e-9, g(t, (w) => w.air));
      parts.push(`hover ${d(100 * hn, 100 * ht, 0)}%`);
    }
    if (has(n, (w) => w.made)) parts.push(`m a reserve ${d(mr(n), mr(t), 0)}`);
    parts.push(`ground ${d(g(n, (w) => w.ground), g(t, (w) => w.ground))} s`, `rests ${d(g(n, (w) => w.rests), g(t, (w) => w.rests), 0)}`, `empty ${d(g(n, (w) => w.empty), g(t, (w) => w.empty))} s`);
    parts.push(`still ${d(g(n, (w) => w.still), g(t, (w) => w.still))} s`, `shuffle ${d(g(n, (w) => w.shuffle), g(t, (w) => w.shuffle))} s`, `fell ${d(g(n, (w) => w.fell), g(t, (w) => w.fell), 0)}`);
    parts.push(`turn over ${FAST_TURN} ${d(g(n, (w) => w.turnFast), g(t, (w) => w.turnFast))} s`, `swings ${d(g(n, (w) => w.swings), g(t, (w) => w.swings), 0)}`, `saws ${d(g(n, (w) => w.saws), g(t, (w) => w.saws), 0)}`, `stops ${d(g(n, (w) => w.stops), g(t, (w) => w.stops), 0)}`);
    if (has(n, (w) => w.sides)) {
      const p = (list: readonly Played[], k: "near" | "landed") => g(list, (w) => w.sides?.[0]?.[k]);
      parts.push(`punches near ${d(p(n, "near"), p(t, "near"), 0)}, landed ${d(p(n, "landed"), p(t, "landed"), 0)}`);
    }
    return parts.join(", ");
  };
  const out: string[] = [];
  const allNow: Played[] = [], allThen: Played[] = [];
  let worse = 0;
  for (const [fam, f] of by) {
    allNow.push(...f.now);
    allThen.push(...f.then);
    worse += f.worse.length;
    out.push(`  ${fam}: ${delta(f.now, f.then)}; worse ${f.worse.length}${f.worse.length ? `: ${f.worse.join(", ")}` : ""}`);
  }
  out.unshift(`watch: ${delta(allNow, allThen)}; worse ${worse} scenes`);
  return out;
}
