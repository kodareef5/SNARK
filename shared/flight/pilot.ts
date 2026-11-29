// The pilot: a craft (shared/flight/craft.ts) flown along a course (shared/flight/course.ts) by three layers. Every tick the
// manoeuvre in hand gives a reference and the craft's reflex turns it into keys. A few times a second, and at once when
// something changes (a gate passed, a new course, a burst come ready, something struck), each manoeuvre open is flown
// ahead on a scratch copy of the craft through the game's own step against the real world, other bodies carried on at
// the velocity they had, and scored: seconds to the end of the look-ahead and on to the gate after the next, a hard price
// for anything struck (more with speed), one for passing close, and what the reserve spent is worth. The best is taken,
// and the one in hand is kept unless another beats it by a margin. A look-ahead that the cap or the lane cuts keeps the
// manoeuvre in hand. Nothing here allocates once a pilot is made.

import { TICK_DT } from "../coords.ts";
import { capsuleFree, groundUnder, type CollisionWorld } from "../world/collide.ts";
import { castWorld, HIT_TERRAIN, rayHit } from "../world/ray.ts";
import { Aim, Course, GATE_CATCH, GATE_FLEE, GATE_LAND, GATE_NEAR, GATE_PASS, GATE_STOP } from "./course.ts";
import { Ref, type Craft, type CraftState, type Fair, type Manoeuvre, type Moving } from "./craft.ts";
import { EVEN, scaled, type Traits } from "./traits.ts";

/** The least upward part of a face's normal that makes it a floor (Craft.floorsAhead). */
const FLOOR = 0.7;

/** Other bodies a look-ahead carries on at their velocity: their feet, velocity, radius and height. */
export class Crowd {
  static readonly MOST = 32;
  n = 0;
  readonly x = new Float64Array(Crowd.MOST);
  readonly y = new Float64Array(Crowd.MOST);
  readonly z = new Float64Array(Crowd.MOST);
  readonly vx = new Float64Array(Crowd.MOST);
  readonly vy = new Float64Array(Crowd.MOST);
  readonly vz = new Float64Array(Crowd.MOST);
  readonly r = new Float64Array(Crowd.MOST);
  readonly h = new Float64Array(Crowd.MOST);
  /** Each one's squared distance from the one who sees them, where added by `near`. */
  readonly d2 = new Float64Array(Crowd.MOST);

  clear(): void {
    this.n = 0;
  }

  /** Adds a body `d2` square metres away, keeping the nearest MOST: once full, it takes the farthest one's place if nearer. */
  near(d2: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, r: number, h: number): void {
    let i = this.n;
    if (i >= Crowd.MOST) {
      i = 0;
      for (let k = 1; k < Crowd.MOST; k++) if (this.d2[k]! > this.d2[i]!) i = k;
      if (this.d2[i]! <= d2) return;
    } else this.n = i + 1;
    this.d2[i] = d2;
    this.x[i] = x;
    this.y[i] = y;
    this.z[i] = z;
    this.vx[i] = vx;
    this.vy[i] = vy;
    this.vz[i] = vz;
    this.r[i] = r;
    this.h[i] = h;
  }

  add(x: number, y: number, z: number, vx: number, vy: number, vz: number, r: number, h: number): void {
    const i = this.n;
    if (i >= Crowd.MOST) return;
    this.x[i] = x;
    this.y[i] = y;
    this.z[i] = z;
    this.vx[i] = vx;
    this.vy[i] = vy;
    this.vz[i] = vz;
    this.r[i] = r;
    this.h[i] = h;
    this.n = i + 1;
  }
}

/** How many bits of `v` are set. */
function bits(v: number): number {
  let n = 0;
  for (; v !== 0; v &= v - 1) n++;
  return n;
}

/** Ticks still before a place out of sight is gone up and over to. */
const STALL = 45;
/** Metres to the side a detour may go at most, and up. */
const DETOUR_SIDE = 24;
const DETOUR_TOP = 80;
/** Seconds to go a craft that stalls unmoving must gain in a stall's ticks to count as getting on. */
const PROGRESS = 0.5;
/** Metres before a pass gate's face a stall goes back to. */
const FRONT = 4;

/** Whether a body's width of ray from (x0, y0, z0) to (x1, y1, z1) meets nothing built. */
function clearLine(w: CollisionWorld, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  return d < 0.1 || castWorld(w, x0, y0, z0, dx / d, dy / d, dz / d, d, true) === 0;
}

/** Look-ahead steps a tick may spend, shared by every pilot that tick, and what was spent and cut. */
export class Budget {
  /** Steps left this tick, and the steps it began with. */
  left = Infinity;
  full = Infinity;
  /** Whether work that can wait may still go on (the lane's say); the host sets it. */
  may: () => boolean = () => true;
  steps = 0;
  decisions = 0;
  /** Looks a probe ended, and runs given up. */
  probes = 0;
  pruned = 0;
  /** Decisions due and not made: over the cap, or the lane had no room. */
  cutCap = 0;
  cutLane = 0;
}

/** The prices a look-ahead scores by, in seconds, and how often it runs. Guesses the lab turns (tools/flight). */
export const PRICES = {
  /** Ticks between looks when nothing has changed. */
  every: 12,
  /** The most manoeuvres besides the one in hand a look flies; the tick's budget may allow fewer. */
  wide: Infinity,
  /** Ticks every manoeuvre of a look is flown ahead, or 0 for the longest of their own. */
  horizon: 24,
  /** Manoeuvres never flown, as bits by id: the lab leaves some out to see what each is worth. */
  off: 0,
  /** Seconds another manoeuvre must beat the one in hand by, chasing or fleeing a body, and at a gate that stands still. */
  margin: 0.12,
  marginStill: 0.12,
  /** Something struck: a price, and more for each metre a second. */
  hit: 3,
  hitSpeed: 0.5,
  /** Something built across the way on from the end of a look. */
  ahead: 1,
  /** Metres of room wanted round the body, checked every `clearEvery` ticks, and the price of a check that finds less. */
  room: 0.35,
  roomEvery: 6,
  roomPrice: 0.06,
  /** Ticks between the checks of a run against the bodies round it. */
  crowdEvery: 3,
  /** Seconds a metre a second squared of change in level acceleration is worth over a look, and in vertical: 0 prices none. */
  jerk: 0,
  jerkUp: 0,
  /**
   * Looks due by the clock alone that may end once the one in hand is flown, where it goes as the last full look foresaw
   * within `probeSlack` seconds, in a row before a full look again; 0 for none.
   */
  probe: 0,
  probeSlack: 0.1,
  /** Seconds the last full look's pick, and the craft's first manoeuvre, may cost beyond the way left at its start (a strike, a fall foreseen) for a probe to stand on it; Infinity for any. */
  probeTrouble: Infinity,
  /** Seconds a manoeuvre's run may stand worse than the best finished before it is given up, checked every `pruneEvery` ticks; Infinity for never. */
  prune: Infinity,
  pruneEvery: 6,
  /** The lab's: probes and cuts are judged and counted but not acted on, so their mistakes can be counted. */
  shadow: 0,
};

export type Prices = typeof PRICES;

/** What a pilot did, for counts. */
export class PilotCounts {
  decisions = 0;
  switches = 0;
  /** Times it came down to fill up again and went up and over, and ticks each manoeuvre was in hand. */
  rests = 0;
  detours = 0;
  held = new Uint32Array(0);
  steps = 0;
  cut = 0;
  /** Looks a probe ended, runs given up, runs not flown for flying as one already flown does. */
  probes = 0;
  pruned = 0;
  twins = 0;
  /** In the lab's shadow: probes that would have ended a look, and of them the looks that then switched, with the seconds those switches won; probes that would not, and of them the looks that kept the one in hand; runs that would have been given up, and of them those that were the pick. */
  probeHeld = 0;
  probeHeldSwitched = 0;
  probeHeldGain = 0;
  probeFailed = 0;
  probeFailedKept = 0;
  wouldCut = 0;
  wrongCuts = 0;
  /** Gates passed; contacts the real flight met (a run of ticks touching is one), the ticks touching, and the worst speed. */
  gates = 0;
  hits = 0;
  touching = 0;
  worst = 0;
}

export class Pilot<S extends CraftState, K> {
  /** The craft flown; `recraft` puts one made anew in its place. */
  craft: Craft<S, K>;
  readonly course: Course;
  /** The craft's state now, which the host loads each tick before `tick`. */
  readonly now: S;
  readonly keys: K;
  readonly fair: Fair = { turn: 0 };
  readonly counts = new PilotCounts();
  /** Prices, shared unless a pilot is given its own. */
  prices = PRICES;
  /** Seconds old the crowd it is given is: a look-ahead carries it on that much further. */
  crowdAge = 0;
  /** Its character (traits.ts): EVEN flies as a pilot with none. */
  get traits(): Traits {
    return this.character;
  }

  set traits(t: Traits) {
    this.character = t;
    for (const s of [this.now, this.scratch, this.origin]) (s as CraftState).traits = t;
  }

  /** A manoeuvre flown always, with no look ahead (the lab's baseline), or -1. */
  only = -1;
  /** Told each step of a look, for the lab's traces; null in the game. */
  watch: ((m: Manoeuvre, k: number, s: S, hit: number) => void) | null = null;
  /** The gate being made for, the manoeuvre in hand and its tick, and the tick of the next look. */
  gate = 0;
  hand = -1;
  handT = 0;
  next = 0;
  /** The look-ahead's last pick and scores, by manoeuvre, NaN where one was not flown. */
  readonly scores: Float64Array;
  /** A change asks for a look now. */
  private urgent = true;
  /** Ticks the flight has been still. */
  private still = 0;
  /** For a craft that stalls unmoving (Craft.stallsUnmoving): its least time to go at this gate, and ticks since it fell. */
  private stallGate = -1;
  private stallNeed = Infinity;
  private stalled = 0;
  private touched = false;
  private seen = -1;
  private wasOpen = 0;
  private lastX = NaN;
  private lastY = 0;
  private lastZ = 0;
  /** The velocity a tick before now, and the acceleration the look began with. */
  private lastVx = 0;
  private lastVy = 0;
  private lastVz = 0;
  private lookAx = 0;
  private lookAy = 0;
  private lookAz = 0;
  private readonly scratch: S;
  private character: Traits = EVEN;
  /** A look under way: the state it began at, its horizon, gate, course, the manoeuvre then in hand and its tick, the
   * manoeuvres still to fly as bits, and the best so far. */
  private readonly origin: S;
  private lookHorizon = 0;
  private lookGate = 0;
  private lookCourse: Course | null = null;
  private lookHand = -1;
  private lookHandT = 0;
  private lookTick = 0;
  private lag = 0;
  private restart = false;
  private confirming = false;
  private pending = 0;
  private best = -1;
  private bestCost = Infinity;
  /** The order a look flies its manoeuvres in, the last look's scores, the one that flies as the one in hand does, and
   * whether a pass gate is ahead. */
  private readonly order: Uint8Array;
  private readonly lastScores: Float64Array;
  private twinHand = -1;
  private lookPassing = false;
  /** Whether the look's gate stands still: one that moves is looked at in full, every run to its end. */
  private lookStill = true;
  /** Manoeuvres this pass of the look has scored, as bits. */
  private flown = 0;
  /** A probe under way, its verdict (0 none, 1 held, 2 failed), and the last full look's pick: its score, tick, gate and course. */
  private probing = false;
  private verdict = 0;
  private probesLeft = 0;
  private refCost = NaN;
  private refTrouble = 0;
  private refTick = -1;
  private refCourse: Course | null = null;
  /** Runs that would have been given up, as bits, in the lab's shadow. */
  private shadowCut = 0;
  private readonly scratchKeys: K;
  private readonly ref = new Ref();
  private readonly aim = new Aim();
  private readonly aim2 = new Aim();
  /** The flyer's radius and height, for room and for bodies met. */
  private r: number;
  private h: number;

  constructor(craft: Craft<S, K>, course: Course, r: number, h: number) {
    this.craft = craft;
    this.course = course;
    if (craft.looks) this.prices = { ...PRICES, ...craft.looks };
    this.now = craft.state();
    this.keys = craft.keys();
    this.scratch = craft.state();
    this.origin = craft.state();
    this.scratchKeys = craft.keys();
    this.scores = new Float64Array(craft.manoeuvres.length).fill(NaN);
    this.lastScores = new Float64Array(craft.manoeuvres.length).fill(NaN);
    this.order = new Uint8Array(craft.manoeuvres.length);
    this.counts.held = new Uint32Array(craft.manoeuvres.length);
    this.r = r;
    this.h = h;
    this.down = new Course().fit(r, h, course.cruise, course.climb, course.accel, Infinity, course.fast, course.fastAccel, course.fastTurn);
  }

  /**
   * Flies `craft` from now on in place of the one it had: one of the same kind made anew for moves that changed (a
   * server's setting), on the same course, gate and counts. The next tick looks afresh.
   */
  recraft(craft: Craft<S, K>, r: number, h: number): void {
    this.craft = craft;
    this.r = r;
    this.h = h;
    const c = this.course;
    this.down.fit(r, h, c.cruise, c.climb, c.accel, Infinity, c.fast, c.fastAccel, c.fastTurn);
    this.pending = 0;
    this.urgent = this.restart = true;
  }

  /** What the real flight struck this tick, 0 for nothing: a new contact is counted, and the plan looked at again. */
  struck(speed: number): void {
    const c = this.counts;
    if (speed <= 0) {
      this.touched = false;
      return;
    }
    if (!this.touched) {
      c.hits++;
      this.urgent = this.restart = true;
      this.contact?.(speed);
    }
    this.touched = true;
    c.touching++;
    if (speed > c.worst) c.worst = speed;
  }

  /** Told of each new contact the real flight meets, with its speed: the lab's count of what was touched; null in the game. */
  contact: ((speed: number) => void) | null = null;

  /** Whether the course is flown to its end. */
  get done(): boolean {
    return this.course.done(this.gate);
  }

  /** Down to fill up again (Craft.short), on a landing course of its own, and the gate of it made for. */
  resting = false;
  /** Whether, down to fill up, it goes on toward its place on foot (Craft.walk); off, it stands where it came down. */
  walks = true;
  /** Gone up and over what stands between it and a place it makes for (a detour), and its own course for that. */
  detour = false;
  private readonly down: Course;
  private downGate = 0;

  /**
   * This tick's keys (`this.keys`) for the state loaded into `now`, at tick `tick`: gates passed since the last tick are
   * counted, a look is taken if one is due and `budget` has room for it, and the manoeuvre in hand is flown.
   */
  tick(w: CollisionWorld, tick: number, crowd: Crowd, budget: Budget): K {
    const b = this.now.body;
    if (this.course.version !== this.seen) {
      this.seen = this.course.version;
      this.gate = 0;
      this.restart = true;
      this.resting = this.detour = false;
      this.urgent = true;
    }
    if (this.lastX === this.lastX) {
      while (this.course.passed(this.gate, this.lastX, this.lastY, this.lastZ, b, 0)) {
        this.gate++;
        this.counts.gates++;
        this.urgent = true;
      }
      if (this.resting || this.detour) while (this.down.passed(this.downGate, this.lastX, this.lastY, this.lastZ, b, 0)) this.downGate++;
      if (this.detour && this.down.done(this.downGate)) {
        this.detour = false;
        this.urgent = true;
      }
    }
    // Short of what is left to fly, with no more than it takes to come down: down, and up again once the craft has its fill.
    const need = this.course.done(this.gate) ? 0 : this.course.toGo(w, this.gate, b, 0, this.aim2);
    if (!this.resting && !this.course.done(this.gate) && this.craft.short?.(w, this.now, need)) {
      this.resting = true;
      this.detour = false;
      this.counts.rests++;
      this.down.clear();
      let x = b.x + b.vx * 0.6, z = b.z + b.vz * 0.6;
      // A craft that says where along the way to come down (a kite's glide) comes down there; the lab's baseline, under it.
      const along = this.craft.restAt && this.only < 0 ? this.craft.restAt(w, this.now, this.course.aim(this.gate, b, 0, this.aim)) : NaN;
      if (along === along) {
        x = b.x + ((this.aim.tx - b.x) / this.aim.dist) * along;
        z = b.z + ((this.aim.tz - b.z) / this.aim.dist) * along;
      }
      this.down.add(GATE_LAND, x, groundUnder(w.hf, x, z, this.r), z, 0, 1, 2, 2, 4);
      this.downGate = 0;
      this.urgent = true;
    } else if (this.resting && this.craft.rested?.(this.now, need)) {
      this.resting = false;
      this.urgent = true;
    }
    // Held still a while short of a place out of sight behind something built: up over it, as a player would.
    this.still = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz) < 0.5 ? this.still + 1 : 0;
    const unmoving = this.craft.stallsUnmoving?.(this.now) === true && (this.detour || this.course.kind[this.gate] !== GATE_PASS);
    if (unmoving) {
      // Its time to go, on the detour where it is on one, not down by a share since its best: held, whatever it moves.
      // On a detour, the metres to its point: nearer by a metre a stall's ticks is getting on.
      const d = this.down, k = this.downGate, at = this.detour ? -2 - k : this.gate;
      const left = !this.detour ? need : k < d.n ? Math.sqrt((d.gx[k]! - b.x) ** 2 + (d.gy[k]! - b.y - this.h * 0.5) ** 2 + (d.gz[k]! - b.z) ** 2) / PROGRESS : 0;
      if (at !== this.stallGate || this.resting || left < this.stallNeed - PROGRESS) {
        this.stallGate = at;
        this.stallNeed = left;
        this.stalled = 0;
      } else this.stalled++;
      if (this.stalled > this.still) this.still = this.stalled;
    } else this.stalled = 0;
    // A detour held as well is planned again from where it is: higher, or round another way.
    const again = this.detour && unmoving && this.stalled >= STALL;
    if (!this.resting && (!this.detour || again) && this.only < 0 && this.still >= STALL && !this.course.done(this.gate) && this.over(w, b)) {
      this.detour = true;
      this.counts.detours++;
      this.urgent = true;
      this.stalled = 0;
      this.stallGate = -1;
    }
    const side = this.resting || this.detour;
    const course = side ? this.down : this.course, gate = side ? this.downGate : this.gate;
    this.lastX = b.x;
    this.lastY = b.y;
    this.lastZ = b.z;
    // A manoeuvre come open (a burst ready) is a change worth a look.
    let open = 0;
    const list = this.craft.manoeuvres;
    for (let i = 0; i < list.length && i < 31; i++) if ((this.prices.off & (1 << i)) === 0 && this.craft.open(list[i]!, this.now, w)) open |= 1 << i;
    if ((open & ~this.wasOpen & ~(this.craft.calm ?? 0)) !== 0) this.urgent = true;
    this.wasOpen = open;
    if (this.only >= 0) {
      if (this.hand !== this.only) {
        this.hand = this.only;
        this.handT = 0;
        this.craft.begin(list[this.only]!, this.now);
      }
    } else if ((this.pending !== 0 || this.urgent || tick >= this.next || this.hand < 0) && !course.done(gate)) this.look(w, tick, crowd, budget, open, course, gate);
    const m = this.hand >= 0 ? list[this.hand]! : list[0]!;
    this.counts.held[m.id]!++;
    // Down to fill up and there: on toward the place made for on foot, where the craft goes on foot, while it fills.
    if (this.resting && this.walks && this.craft.walk && course.done(gate) && !this.course.done(this.gate)) {
      this.course.aim(this.gate, b, 0, this.aim);
      this.craft.walk(w, this.now, this.aim, this.ref);
    } else {
      course.aim(gate, b, 0, this.aim);
      this.craft.program(m, this.handT, this.now, this.aim, this.ref);
    }
    this.craft.reflex(this.now, this.ref, this.fair, this.keys);
    this.handT++;
    this.lastVx = b.vx;
    this.lastVy = b.vy;
    this.lastVz = b.vz;
    return this.keys;
  }

  /**
   * Starts a look from the state now, or goes on with the one begun: each open manoeuvre is flown ahead from the state
   * the look began at, as many a tick as the tick's budget holds, the one in hand first. Once all are flown the best is
   * taken, the one in hand kept unless another beats it by the margin. A change starts the look again from where it is.
   */
  private look(w: CollisionWorld, tick: number, crowd: Crowd, budget: Budget, open: number, course: Course, gate: number): void {
    const list = this.craft.manoeuvres, hand = this.hand, prices = this.prices;
    // A look under way is begun again only for a new gate or course, or something struck: a burst come ready waits for the next.
    if (this.pending === 0 || this.restart || this.lookCourse !== course || this.lookGate !== gate) {
      // Due by the clock alone, nothing changed since the last full look: the one in hand may be all it needs to fly.
      const routine = !this.urgent && !this.restart && this.pending === 0;
      this.restart = this.confirming = false;
      if (hand >= 0 && !budget.may()) {
        budget.cutLane++;
        this.counts.cut++;
        return;
      }
      let horizon = prices.horizon;
      if (!(horizon > 0)) for (let i = 0; i < list.length; i++) if (((open & (1 << i)) !== 0 || i === hand) && list[i]!.horizon > horizon) horizon = list[i]!.horizon;
      this.craft.copy(this.origin, this.now);
      this.began();
      this.lookHorizon = horizon;
      this.lookGate = gate;
      this.lookCourse = course;
      this.lookHandT = this.handT;
      this.lookHand = hand;
      this.lookTick = tick;
      this.pending = open | (hand >= 0 ? 1 << hand : 0);
      this.best = -1;
      this.bestCost = Infinity;
      this.lastScores.set(this.scores);
      this.scores.fill(NaN);
      this.urgent = false;
      // A gate that moves (a body chased or fled) is looked at in full each time.
      const still = gate >= course.n || (course.vx[gate] === 0 && course.vy[gate] === 0 && course.vz[gate] === 0 && course.kind[gate] !== GATE_CATCH && course.kind[gate] !== GATE_FLEE);
      this.lookStill = still;
      this.probing = routine && still && hand >= 0 && prices.probe > 0 && this.probesLeft > 0 && this.refTick >= 0 && this.refCourse === course && this.refTrouble <= prices.probeTrouble;
      this.verdict = 0;
      this.shadowCut = 0;
      this.flown = 0;
      this.arrange(course, gate);
    }
    const horizon = this.lookHorizon, from = this.lookHand;
    // A look carried over from a tick before gives way to the lane as one begun does.
    if (from >= 0 && this.lookTick !== tick && !budget.may()) {
      budget.cutLane++;
      this.counts.cut++;
      return;
    }
    // The crowd given is this tick's; the look's states are from the tick it began.
    this.lag = (tick - this.lookTick) * TICK_DT;
    // Flown from the state the look began at, so a score is worth the same whichever tick it was flown in.
    const margin = scaled(this.lookStill ? prices.marginStill : prices.margin, this.character.smoothness, 0.4, 2);
    const order = this.order;
    let flew = 0;
    for (let j = 0; j < order.length; j++) {
      const i = order[j]!;
      if ((this.pending & (1 << i)) === 0) continue;
      const twin = this.twinOf(i, from);
      if (twin < 0) {
        // With nothing in hand a whole first look goes in a tick of its own: where another has spent some of this one, it
        // seeks (the first manoeuvre) and looks again next tick.
        if (from < 0 && flew === 0 && budget.left < budget.full && budget.left < horizon * bits(this.pending)) {
          budget.cutCap++;
          this.counts.cut++;
          this.pending = 0;
          this.hand = 0;
          this.handT = 0;
          this.craft.begin(list[0]!, this.now);
          this.urgent = true;
          return;
        }
        if ((from >= 0 || flew > 0) && budget.left < horizon) {
          if (flew === 0) {
            budget.cutCap++;
            this.counts.cut++;
          }
          return;
        }
      }
      // A run that stands worse than the best finished by the slack is given up; one in hand never is.
      const bound = i === from || this.bestCost === Infinity || !this.lookStill ? Infinity : this.bestCost + prices.prune - margin;
      let cost: number;
      if (twin >= 0) {
        cost = this.scores[twin]!;
        this.counts.twins++;
      } else {
        cost = this.rollout(w, list[i]!, horizon, crowd, budget, this.lookCourse!, this.lookGate, bound, i);
        flew++;
      }
      this.pending &= ~(1 << i);
      this.flown |= 1 << i;
      this.scores[i] = cost;
      if (i === from && this.probing) {
        // The one in hand still goes as the last full look foresaw: that look stands.
        this.probing = false;
        const held = cost <= this.refCost - (this.lookTick - this.refTick) * TICK_DT + prices.probeSlack;
        this.verdict = held ? 1 : 2;
        if (held && prices.shadow === 0) {
          this.pending = 0;
          this.probesLeft--;
          this.counts.probes++;
          budget.probes++;
          this.next = tick + prices.every;
          return;
        }
      }
      // A smooth pilot keeps to what it does: another manoeuvre must win by more.
      const priced = i === from ? cost : cost + margin;
      if (priced < this.bestCost) {
        this.bestCost = priced;
        this.best = i;
      }
    }
    this.pending = 0;
    // A look that took more than its tick picked from a state now behind: the pick is flown again from now beside the
    // one in hand before it is taken.
    if (this.lag > 0 && !this.confirming && this.best !== this.lookHand && this.hand >= 0) {
      const pick = this.best;
      this.confirming = true;
      this.craft.copy(this.origin, this.now);
      this.began();
      this.lookGate = gate;
      this.lookHandT = this.handT;
      this.lookHand = this.hand;
      this.lookTick = tick;
      this.pending = (1 << pick) | (1 << this.hand);
      this.best = -1;
      this.bestCost = Infinity;
      this.probing = false;
      this.flown = 0;
      this.arrange(course, gate);
      return this.look(w, tick, crowd, budget, open, course, gate);
    }
    this.confirming = false;
    budget.decisions++;
    const c = this.counts;
    c.decisions++;
    const best = this.best;
    if (this.verdict === 1) {
      c.probeHeld++;
      if (best !== this.hand) {
        c.probeHeldSwitched++;
        c.probeHeldGain += this.scores[this.hand]! - this.bestCost;
      }
    } else if (this.verdict === 2) {
      c.probeFailed++;
      if (best === this.hand) c.probeFailedKept++;
    }
    if (this.shadowCut !== 0) {
      c.wouldCut += bits(this.shadowCut);
      if ((this.shadowCut & (1 << best)) !== 0) c.wrongCuts++;
    }
    if (best !== this.hand) {
      if (this.hand >= 0) c.switches++;
      this.hand = best;
      this.handT = 0;
      this.craft.begin(list[best]!, this.now);
    }
    this.refCost = this.scores[best]!;
    // Trouble foreseen for the pick, or for the craft's plain line (its first manoeuvre): the way ahead is not clear.
    if (prices.probeTrouble < Infinity) {
      const way = this.lookCourse!.done(this.lookGate) ? 0 : this.lookCourse!.toGo(w, this.lookGate, this.origin.body, 0, this.aim2), plain = this.scores[0]!;
      this.refTrouble = Math.max(this.refCost, plain === plain ? plain : -Infinity) - way;
    }
    this.refTick = this.lookTick;
    this.refCourse = this.lookCourse;
    this.probesLeft = prices.probe;
    this.next = tick + prices.every;
  }

  /**
   * The order this look flies its manoeuvres in, the one in hand first; with runs given up, the rest by the last look's
   * scores, best first, so that the best finished is low early. Also what flies as the one in hand does.
   */
  private arrange(course: Course, gate: number): void {
    const list = this.craft.manoeuvres, order = this.order, from = this.lookHand, last = this.lastScores;
    let n = 0;
    if (from >= 0) order[n++] = from;
    const ranked = this.prices.prune < Infinity;
    for (let i = 0; i < list.length; i++) {
      if (i === from) continue;
      let at = n++;
      if (ranked) {
        const v = last[i]! === last[i]! ? last[i]! : Infinity;
        for (; at > (from >= 0 ? 1 : 0); at--) {
          const o = order[at - 1]!, ov = last[o]! === last[o]! ? last[o]! : Infinity;
          if (ov <= v) break;
          order[at] = o;
        }
      }
      order[at] = i;
    }
    let passing = false;
    for (let g = gate; g < course.n && !passing; g++) passing = course.kind[g] === GATE_PASS;
    this.lookPassing = passing;
    this.twinHand = from >= 0 && this.craft.alike ? this.craft.alike(list[from]!, this.lookHandT, this.origin, passing) : -1;
  }

  /** A manoeuvre this look has flown that `i`, begun now, flies exactly as, so its score serves for both; or -1. */
  private twinOf(i: number, from: number): number {
    const craft = this.craft;
    if (!craft.alike || i === from) return -1;
    const scores = this.scores, flown = this.flown;
    if (i === this.twinHand && (flown & (1 << from)) !== 0) return from;
    const list = craft.manoeuvres, origin = this.origin, passing = this.lookPassing;
    const a = craft.alike(list[i]!, 0, origin, passing);
    if (a >= 0 && a !== i && (flown & (1 << a)) !== 0 && scores[a]! < Infinity) return a;
    for (let k = 0; k < list.length; k++) {
      if (k === i || k === from || (flown & (1 << k)) === 0 || scores[k] === Infinity) continue;
      if (craft.alike(list[k]!, 0, origin, passing) === i) return k;
    }
    return -1;
  }

  /** Notes the acceleration the state a look begins at has, from the tick before. */
  private began(): void {
    const b = this.now.body, k = 1 / TICK_DT;
    this.lookAx = (b.vx - this.lastVx) * k;
    this.lookAy = (b.vy - this.lastVy) * k;
    this.lookAz = (b.vz - this.lastVz) * k;
  }

  /** Seconds manoeuvre `m` is worth over `horizon` ticks and on to the gate after the next. */
  private rollout(w: CollisionWorld, m: Manoeuvre, horizon: number, crowd: Crowd, budget: Budget, course: Course, start: number, bound: number, id: number): number {
    const craft = this.craft, s = this.scratch, keys = this.scratchKeys, ref = this.ref, aim = this.aim;
    const prices = this.prices;
    // A bold pilot minds less what it passes close to.
    const roomPrice = scaled(prices.roomPrice, this.character.boldness, 1.3, 0.4);
    craft.copy(s, this.origin);
    const inHand = m.id === this.lookHand;
    if (!inHand) craft.begin(m, s);
    const t0 = inHand ? this.lookHandT : 0;
    const b = s.body;
    let gate = start;
    let need = course.toGo(w, gate, b, 0, this.aim2);
    if (craft.needs) need = craft.needs(w, this.origin, need);
    let cost = 0;
    let k = 0;
    // What a change of acceleration costs: the look's sum of it, level and vertical, from the acceleration it began with.
    const jerky = prices.jerk > 0 || prices.jerkUp > 0;
    let ax = this.lookAx, ay = this.lookAy, az = this.lookAz, jerk = 0, jerkUp = 0;
    for (; k < horizon; k++) {
      const t = k * TICK_DT;
      course.aim(gate, b, t, aim);
      craft.program(m, t0 + k, s, aim, ref);
      craft.reflex(s, ref, this.fair, keys);
      const x0 = b.x, y0 = b.y, z0 = b.z, vx0 = b.vx, vy0 = b.vy, vz0 = b.vz;
      const hit = craft.step(w, s, keys);
      if (jerky) {
        const nx = (b.vx - vx0) / TICK_DT, ny = (b.vy - vy0) / TICK_DT, nz = (b.vz - vz0) / TICK_DT;
        jerk += Math.sqrt((nx - ax) * (nx - ax) + (nz - az) * (nz - az));
        jerkUp += Math.abs(ny - ay);
        ax = nx;
        ay = ny;
        az = nz;
      }
      if (this.watch) this.watch(m, k, s, hit);
      budget.steps++;
      budget.left--;
      this.counts.steps++;
      if (hit > 0) {
        cost += prices.hit + prices.hitSpeed * hit;
        k++;
        break;
      }
      while (course.passed(gate, x0, y0, z0, b, t + TICK_DT)) gate++;
      if (course.done(gate)) {
        k++;
        break;
      }
      if ((k + 1) % prices.crowdEvery === 0 && crowd.n > 0 && this.meets(crowd, b.x, b.y, b.z, t + TICK_DT)) {
        cost += prices.hit + prices.hitSpeed * Math.sqrt(b.vx * b.vx + b.vz * b.vz);
        k++;
        break;
      }
      if ((k + 1) % prices.roomEvery === 0 && !capsuleFree(w, b.x, b.y + 0.05, b.z, this.r + prices.room, this.h)) cost += roomPrice;
      // Worse already, by what is spent and what is left, than the best finished by the slack: given up.
      if (bound < Infinity && (k + 1) % prices.pruneEvery === 0 && k + 1 < horizon) {
        const at = (k + 1) * TICK_DT;
        if (cost + at + course.toGo(w, gate, b, at, this.aim2) + prices.jerk * jerk + prices.jerkUp * jerkUp > bound) {
          if (prices.shadow === 0) {
            this.counts.pruned++;
            budget.pruned++;
            return Infinity;
          }
          this.shadowCut |= 1 << id;
        }
      }
    }
    cost += k * TICK_DT + course.toGo(w, gate, b, k * TICK_DT, this.aim2) + prices.jerk * jerk + prices.jerkUp * jerkUp;
    // A wall closer along the way it is going than it can stop in is a hit put off, not one missed.
    if (!course.done(gate)) cost += this.blocked(w, s, course.kind[gate] === GATE_LAND);
    return cost + craft.price(this.origin, s, need);
  }

  /**
   * The price of what `s` would strike going on as it goes, by the craft's own look where it has one (Craft.ahead), else
   * along its velocity, from its feet and its head, as far as it takes to stop at the craft's acceleration and a body's
   * width more, priced at the speed it would still have.
   */
  private blocked(w: CollisionWorld, s: S, landing: boolean): number {
    if (this.craft.ahead) {
      const left = this.craft.ahead(w, s);
      return left < 0 ? 0 : this.prices.ahead + this.prices.hitSpeed * left;
    }
    const b = s.body, speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
    if (speed < 1) return 0;
    const a = this.craft.accel, stop = (speed * speed) / (2 * a), reach = stop + this.r + 0.3;
    const dx = b.vx / speed, dy = b.vy / speed, dz = b.vz / speed;
    let near = Infinity;
    // Coming down to land, the ground ahead is where it means to go, and its program brakes for it; a craft that sinks
    // onto floors (Craft.floorsAhead) takes any face turned up so.
    const floors = this.craft.floorsAhead === true;
    for (let k = 0; k < 2; k++) {
      const hit = castWorld(w, b.x, b.y + (k === 0 ? 0.15 : this.h - 0.15), b.z, dx, dy, dz, reach, true);
      if (hit !== 0 && !(landing && hit === HIT_TERRAIN) && !(floors && rayHit.ny > FLOOR) && rayHit.t < near) near = rayHit.t;
    }
    if (near === Infinity) return 0;
    const left = speed * speed - 2 * a * Math.max(0, near - this.r);
    return this.prices.ahead + this.prices.hitSpeed * (left > 0 ? Math.sqrt(left) : 0);
  }

  /**
   * Where the stop or the landing made for is out of the straight line's reach behind something built, the way up and
   * over it as the side course: up to the lowest height from which the way across and the way down are clear. False
   * where the way is clear, or no height under DETOUR_TOP is.
   */
  private over(w: CollisionWorld, b: Moving): boolean {
    const c = this.course, i = this.gate, kind = c.kind[i]!;
    if (kind !== GATE_STOP && kind !== GATE_LAND && kind !== GATE_PASS) return false;
    const mid = b.y + this.h * 0.5, gx = c.gx[i]!, gz = c.gz[i]!, gy = kind === GATE_LAND ? c.gy[i]! + this.h * 0.5 : c.gy[i]!;
    if (this.bodyLine(w, b.x, mid, b.z, gx, gy, gz)) {
      // Held still with a pass gate in sight: back to before its face at its height, to come at it square.
      if (kind !== GATE_PASS) return false;
      const fx = gx - c.nx[i]! * FRONT, fz = gz - c.nz[i]! * FRONT;
      if ((fx - b.x) * (fx - b.x) + (fz - b.z) * (fz - b.z) + (gy - mid) * (gy - mid) < 4 || !this.bodyLine(w, b.x, mid, b.z, fx, gy, fz)) return false;
      const d = this.down;
      d.clear();
      d.add(GATE_NEAR, fx, gy, fz, 0, 1, 2, 2, 1.5);
      this.downGate = 0;
      return true;
    }
    // Round the side first, at a point off the straight line from which the place is in sight; the shorter way wins.
    const dx = gx - b.x, dz = gz - b.z, l = Math.sqrt(dx * dx + dz * dz) || 1, ux = -dz / l, uz = dx / l;
    let best = Infinity, px = 0, py = 0, pz = 0;
    for (let off = 4; off <= DETOUR_SIDE; off += 4) {
      for (let side = -1; side <= 1; side += 2) {
        for (let k = 0; k <= 1; k++) {
          const x = b.x + ux * off * side + (dx / l) * off * k, z = b.z + uz * off * side + (dz / l) * off * k, y = Math.max(mid, gy);
          const way = Math.sqrt((x - b.x) * (x - b.x) + (z - b.z) * (z - b.z)) + Math.sqrt((gx - x) * (gx - x) + (gz - z) * (gz - z));
          if (way >= best || !this.bodyLine(w, b.x, mid, b.z, x, y, z) || !this.bodyLine(w, x, y, z, gx, gy, gz)) continue;
          best = way;
          px = x;
          py = y;
          pz = z;
        }
      }
    }
    if (best < Infinity) {
      const d = this.down;
      d.clear();
      d.add(GATE_NEAR, px, py, pz, 0, 1, 2, 2, 1.5);
      this.downGate = 0;
      return true;
    }
    for (let h = Math.max(mid, gy) + 2; h <= DETOUR_TOP; h += 2) {
      if (!clearLine(w, b.x, mid, b.z, b.x, h, b.z) || !clearLine(w, b.x, h, b.z, gx, h, gz) || !clearLine(w, gx, h, gz, gx, gy, gz)) continue;
      // A craft that keeps clear by more (Craft.overClearance): its feet that much under the way across clear as well.
      const low = h - this.h * 0.5 - (this.craft.overClearance ?? 0);
      if (this.craft.overClearance !== undefined && !clearLine(w, b.x, low, b.z, gx, low, gz)) continue;
      const d = this.down;
      d.clear();
      d.add(GATE_NEAR, b.x, h, b.z, 0, 1, 2, 2, 1.5);
      d.add(GATE_NEAR, gx, h, gz, 0, 1, 2, 2, 2);
      this.downGate = 0;
      return true;
    }
    return false;
  }

  /** Whether a body with its middle on the line from (x0, y0, z0) to (x1, y1, z1) clears what is built, at its feet and its head. */
  private bodyLine(w: CollisionWorld, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
    const up = this.h * 0.5 - 0.15;
    return clearLine(w, x0, y0 - up, z0, x1, y1 - up, z1) && clearLine(w, x0, y0 + up, z0, x1, y1 + up, z1);
  }

  /** Whether a body at (x, y, z) meets one of the crowd carried `t` seconds on. */
  private meets(crowd: Crowd, x: number, y: number, z: number, t: number): boolean {
    t += this.crowdAge - this.lag;
    for (let i = 0; i < crowd.n; i++) {
      const ox = crowd.x[i]! + crowd.vx[i]! * t, oz = crowd.z[i]! + crowd.vz[i]! * t, oy = crowd.y[i]! + crowd.vy[i]! * t;
      const reach = this.r + crowd.r[i]!;
      if ((x - ox) * (x - ox) + (z - oz) * (z - oz) < reach * reach && y < oy + crowd.h[i]! && oy < y + this.h) return true;
    }
    return false;
  }
}
