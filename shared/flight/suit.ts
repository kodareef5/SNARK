// The tek suit as a craft for the pilot (shared/flight/craft.ts), flown with a player's keys through the game's own step
// (shared/sim/character.ts stepBody). Its numbers are measured from that step when the craft is made (suit-envelope.ts),
// so a server's tuning of the kind, or a change to the suit's step, is flown as it is; none is copied here.
//
// The reflex picks one of three jet modes a tick (none, lift, hover) for the vertical speed wanted, and steers the level
// velocity with the move keys in the frame of the view it turns to; fast enough, none and lift coast on the line it has,
// and the stick bends or brakes it. A boost asked for is held: sprint pressed in the air with jump up, the view turned
// ahead of the way wanted and pitched for its climb, as a player's. It presses keys only in the rhythm the suit's edge
// detector reads: two presses of jump with sprint up fewer than the tap window apart are a burst, so it never presses
// twice so close unless it asks for one, and never asks for one the reserve or the recovery would refuse. A punch is
// wound by melee held and leaves when it is let go, near its mark.
//
// A body that carries a kite (Body.glideGear) may glide between thrusts: a press of crouch in the air opens it and the jet
// goes quiet; a press of jump folds it and the jet answers that same press. Open, the view steers it, and the reflex
// presses neither key until it folds. A kite's sink is priced as the reserve it will take to climb back, and its
// stamina by what is left; with the reserve short it comes down along the way, as far as the glide carries it.

import { TICK_DT, TICK_RATE } from "../coords.ts";
import {
  BTN_CROUCH, BTN_JUMP, BTN_MELEE, BTN_SPRINT, type Body, GLIDE_KEY_CROUCH, GLIDE_KEY_JUMP, JET_AIM_MOST, JET_BOOST, JET_CAPACITY, JET_CUIRASS, JET_GLOVES,
  JET_GREAVES, JET_STRIDE, JET_UP, MF_NO_JUMP, MF_NO_SPRINT, MF_OUT, MF_ROOTED, MF_WINDED, STAMINA_UNITS, STANCE_STAND, stepBody, stepOut, type MoveParams,
} from "../sim/character.ts";
import { capsuleFree, groundUnder, type CollisionWorld } from "../world/collide.ts";
import { castWorld } from "../world/ray.ts";
import { BodyKeys, BodyState, type BodyCraft } from "./body.ts";
import type { Fair, Manoeuvre, Ref } from "./craft.ts";
import { GATE_CATCH, GATE_FLEE, GATE_LAND, GATE_PASS, GATE_STOP, type Aim } from "./course.ts";
import { BOOST_PITCHES, STICK_ACROSS, STICK_AHEAD, STICK_BACK, STICK_NONE, suitEnvelope, type KiteEnvelope, type SuitEnvelope } from "./suit-envelope.ts";
import { scaled, type Traits } from "./traits.ts";

/** The bursts a reference may ask for, and the held modes: a boost, and a coast with the jet quiet. */
export const BURST_UP = 1, BURST_FIST = 2, BURST_BOOST = 3, BURST_COAST = 6;
/** What a reference may ask of a kite in Ref.burst's place: open at trim, or open in a dive. */
export const KITE_TRIM = 4, KITE_DIVING = 5;

/** Jet modes the reflex chooses among; a boost is the one held when asked for. */
const FALL = 0, LIFT = 1, HOVER = 2, BOOST_HELD = 3;

const YAW = 65536 / (2 * Math.PI);
const TO_RAD = (2 * Math.PI) / 65536;
/** The price of changing jet mode in the reflex's sum, in (m/s)^2: it keeps a mode a few ticks rather than chatter. */
const SWITCH = 0.6;
/** Metres a second into a wall below which a touch is a graze, not a contact. */
const GRAZE = 0.25;
/**
 * The view, free of an aim: metres to the aim's point beyond which it looks there, metres a second beyond which it looks
 * along the body's way, and in 65536ths of a turn the most its swing changes in a tick and the fastest it swings (0: no limit).
 */
export const VIEW = { along: 1.5, swing: 100, ahead: 2, rate: 350 };
/** Metres a second down at which a landing asked for is still a soft one. */
export const SOFT_LANDING = 4;

/** Manoeuvre ids, in the order of SUIT_MANOEUVRES: held boosts and the coast, then the bursts (UP to FIST), then the rest. */
export const SEEK = 0, CENTRE = 1, WIDE_L = 2, WIDE_R = 3, CLIMB_UP = 4, DROP = 5, BRAKE = 6, SLOW = 7, BOOST = 8, BOOST_L = 9,
  BOOST_R = 10, COAST = 11, UP = 12, FIST = 13, HOLD = 14, LEVEL = 15, KITE = 16, KITE_DIVE = 17, RUN = 18;

export const SUIT_MANOEUVRES: readonly Manoeuvre[] = [
  { id: SEEK, name: "seek", horizon: 30 },
  { id: CENTRE, name: "centre", horizon: 30 },
  { id: WIDE_L, name: "wide left", horizon: 30 },
  { id: WIDE_R, name: "wide right", horizon: 30 },
  { id: CLIMB_UP, name: "climb", horizon: 30 },
  { id: DROP, name: "drop", horizon: 30 },
  { id: BRAKE, name: "brake", horizon: 30 },
  { id: SLOW, name: "slow", horizon: 30 },
  { id: BOOST, name: "boost", horizon: 30 },
  { id: BOOST_L, name: "boost left", horizon: 30 },
  { id: BOOST_R, name: "boost right", horizon: 30 },
  { id: COAST, name: "coast", horizon: 30 },
  { id: UP, name: "burst up", horizon: 40 },
  { id: FIST, name: "fist", horizon: 40 },
  { id: HOLD, name: "hold", horizon: 30 },
  { id: LEVEL, name: "level", horizon: 30 },
  { id: KITE, name: "kite", horizon: 30 },
  { id: KITE_DIVE, name: "kite dive", horizon: 30 },
  { id: RUN, name: "run", horizon: 30 },
];

/** Ticks a manoeuvre's own part lasts before it seeks the gate as the plain seek does. */
const WIDE_TICKS = 12, CLIMB_TICKS = 15, DROP_TICKS = 9, BRAKE_TICKS = 10, SLOW_TICKS = 20, LEVEL_TICKS = 18, KITE_DIVE_TICKS = 15,
  BOOST_SIDE_TICKS = 15, COAST_TICKS = 15;
/** Radians a wide line swings off the way, and a boost's line to the side. */
const WIDE_ANGLE = 0.5, BOOST_SIDE = 1.1;
/** Ticks of boost a reserve must hold for one to begin. */
const BOOST_LEAST = 10;
/** Ticks of hovering kept beyond a burst's own cost for the presses that make it. */
const PRESS_SPARE = 6;
/** Ticks the presses of an up-burst take at most: it may begin with no more recovery left than that. */
const UP_PRESSES = 3;
/**
 * A boost's view: how far past the way wanted it looks, as a share of how far the path is off it, and at most (radians):
 * the path follows the view at its grip, so the view leads it round.
 */
const BOOST_LEAD = 1, BOOST_LEAD_MOST = 0.6;
/** The most a seek asks to fall, metres a second. */
const SINK = 8;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const wrap = (u: number): number => ((u + 32768) & 0xffff) - 32768;
const wrapRad = (a: number): number => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
/** In 65536ths of a turn, how near its mark the view must be for a wound punch to be let go. */
const FIST_AIMED = 400;

/**
 * A suit's state: the body; the kind and height of the aim it last steered by, which a kite's sink is owed against; what
 * the burst gone off took of the reserve; and, for a punch being wound, whether its program says to let it go now.
 */
export class SuitState extends BodyState {
  kind = GATE_PASS;
  ty = NaN;
  burstCost = 0;
  loose = false;
  /** A boost that has come within its braking of a stop: it brakes from then on, as a seek does. */
  braked = false;
  /** Reserve units coming down from here takes, with the spare: the last a look's prices keep dear (SuitCraft.needs). */
  keep = 0;
  /** Level metres to the aim's point it last steered by, and whether that aim was a stop or a landing. */
  dist = Infinity;
  stop = false;
  /** A pursuer within the gap a flight from it wants: no time to glide. */
  pressed = false;
}

export class SuitCraft implements BodyCraft {
  readonly name = "suit";
  /** A look due by the clock ends at the one in hand while it goes as the last full look foresaw; a gate that stands still asks more of a change. */
  readonly looks = { probe: 3, probeSlack: 0.4, marginStill: 0.2 };
  readonly manoeuvres = SUIT_MANOEUVRES;
  /** A kite coming open as there is room under it, a coast or a boost as speed and the way allow, a punch ready, waits for the next look. */
  readonly calm = (1 << KITE) | (1 << KITE_DIVE) | (1 << COAST) | (1 << BOOST) | (1 << BOOST_L) | (1 << BOOST_R) | (1 << FIST);
  readonly cruise: number;
  readonly accel: number;
  readonly climb: number;
  /** A boost: its level speed and pickup, and the fastest its way swings, as fast as the free view turns. */
  readonly fast: number;
  readonly fastAccel: number;
  readonly p: MoveParams;
  /** What the suit's step gives a body of these moves, measured (suit-envelope.ts). */
  readonly env: SuitEnvelope;
  /** Told to fly: a run goes on foot only until it can take off (afoot). Off, it runs wherever a run is as good. */
  readonly fly: boolean;

  constructor(p: MoveParams, fly = false) {
    this.p = p;
    this.fly = fly;
    this.env = suitEnvelope(p);
    this.cruise = this.env.hover;
    this.accel = this.env.accel;
    this.climb = this.env.climb;
    this.fast = this.env.boost;
    this.fastAccel = this.env.boostAccel;
  }

  get fastTurn(): number {
    return VIEW.rate > 0 ? VIEW.rate * TICK_RATE * TO_RAD : Infinity;
  }

  /** Hopping and bumping short of a stop it cannot reach straight is held still, for the way round or over. */
  stallsUnmoving(): boolean {
    return true;
  }

  state(): BodyState {
    return new SuitState();
  }

  keys(): BodyKeys {
    return new BodyKeys();
  }

  copy(into: BodyState, from: BodyState): void {
    into.body.copy(from.body);
    into.buttons = from.buttons;
    into.fired = from.fired;
    into.landing = from.landing;
    into.pitch = from.pitch;
    into.turn = from.turn;
    into.chasing = from.chasing;
    const a = into as SuitState, f = from as SuitState;
    a.kind = f.kind;
    a.ty = f.ty;
    a.burstCost = f.burstCost;
    a.loose = f.loose;
    a.braked = f.braked;
    a.keep = f.keep;
    a.dist = f.dist;
    a.stop = f.stop;
    a.pressed = f.pressed;
  }

  open(m: Manoeuvre, s: BodyState, w?: CollisionWorld): boolean {
    const b = s.body;
    const id = m.id;
    // A closed kite is opened only with a body's height of air under it.
    if (id === KITE || id === KITE_DIVE) return !(s as SuitState).pressed && kiteOpen(b, this.env) && (b.glide !== 0 || !w || castWorld(w, b.x, b.y, b.z, 0, -1, 0, this.p.height, true) === 0);
    // Standing on the ground with its reserve full, holding is waiting for nothing: off it goes, for a place that stands still.
    if (id === HOLD) return !waiting(s);
    // On foot, it runs: off a ledge, or out from under something too low to take off under.
    if (id === RUN) return this.afoot(s);
    if (id < BOOST || id >= HOLD) return true;
    if ((b.jetGear & JET_CUIRASS) === 0 || !jetReady(b)) return false;
    const env = this.env;
    if (id <= BOOST_R) {
      if (!boostable(b) || b.jetSpent + env.boostCost * BOOST_LEAST > JET_CAPACITY) return false;
      // Not within a boost's braking of a stop; a line to the side only once fast.
      const st = s as SuitState;
      if (st.stop && st.dist < (env.boost * env.boost) / (2 * env.accel)) return false;
      return id === BOOST || Math.sqrt(b.vx * b.vx + b.vz * b.vz) > env.hover;
    }
    if (b.grounded) return false;
    if (id === COAST) return Math.sqrt(b.vx * b.vx + b.vz * b.vz) >= env.coastAt[0]! * (b.speedQ / 1000);
    const spare = PRESS_SPARE * env.hoverCost;
    if (id === UP) return b.jetRecovery <= UP_PRESSES && b.jetSpent + env.costUp + spare <= JET_CAPACITY;
    // A punch being wound may always go on; a new one is wound only where it will lunge once let go.
    if (b.jetCharge > 0) return true;
    return (b.jetGear & JET_GLOVES) !== 0 && b.held === 0 && b.act === 0 && b.jetRecovery <= env.charge && b.jetSpent + env.costFist + spare <= JET_CAPACITY;
  }

  /** Whether a run goes on foot from `s`: on the ground and, told to fly, only until it has a rest's fill for the way left. */
  private afoot(s: BodyState): boolean {
    return s.body.grounded && !(this.fly && jetReady(s.body) && this.rested(s, (s as SuitState).dist / this.cruise));
  }

  alike(m: Manoeuvre, t: number, s: BodyState, passing: boolean): number {
    const id = m.id;
    // Past its own part, or its burst gone off, a manoeuvre seeks as the plain seek does, or boosts as the plain boost
    // does; with no pass gate ahead the line through a gate is its middle.
    if (id === CENTRE) return passing ? -1 : SEEK;
    if (id === BOOST) return (s as SuitState).braked && t > 0 ? SEEK : -1;
    if (id === HOLD) return waiting(s) ? SEEK : -1;
    if (id === SEEK || id === KITE || id === RUN) return -1;
    if (id === KITE_DIVE) return t >= KITE_DIVE_TICKS ? KITE : -1;
    if (id === BOOST_L || id === BOOST_R) return (s as SuitState).braked && t > 0 ? SEEK : t >= BOOST_SIDE_TICKS ? BOOST : -1;
    if (id === UP || id === FIST) return t > 0 && s.fired ? SEEK : -1;
    const part = id === WIDE_L || id === WIDE_R ? WIDE_TICKS : id === CLIMB_UP ? CLIMB_TICKS : id === DROP ? DROP_TICKS : id === BRAKE ? BRAKE_TICKS : id === SLOW ? SLOW_TICKS : id === COAST ? COAST_TICKS : LEVEL_TICKS;
    return t >= part ? SEEK : -1;
  }

  begin(_m: Manoeuvre, s: BodyState): void {
    s.fired = false;
    (s as SuitState).braked = false;
  }

  program(m: Manoeuvre, t: number, s: BodyState, aim: Aim, ref: Ref): void {
    ref.clear();
    const id = m.id;
    const st = s as SuitState;
    st.kind = aim.kind;
    st.ty = aim.ty;
    st.dist = aim.dist;
    st.stop = aim.kind === GATE_STOP || aim.kind === GATE_LAND;
    st.pressed = aim.flee && (s.body.x - aim.fx) ** 2 + (s.body.z - aim.fz) ** 2 < aim.dist * aim.dist;
    st.loose = false;
    if (id === KITE || id === KITE_DIVE) {
      kite(s, aim, this.p, this.env.kite!, id === KITE_DIVE && t < KITE_DIVE_TICKS, ref);
      return;
    }
    if (id === HOLD && !waiting(s)) {
      hold(s.body, aim, this.p, this.env, ref);
      s.landing = false;
      return;
    }
    const env = this.env, tr = s.traits, b = s.body;
    if (id === RUN && this.afoot(s)) {
      run(b, aim, this.p, ref);
      s.landing = true;
      s.chasing = aim.kind === GATE_CATCH || aim.kind === GATE_FLEE;
      return;
    }
    if (id >= BOOST && id <= BOOST_R && !st.braked) {
      st.braked = !boostSeek(b, aim, this.p, env, tr, ref);
      if (id !== BOOST && t < BOOST_SIDE_TICKS) turnRef(ref, id === BOOST_L ? BOOST_SIDE : -BOOST_SIDE);
      s.chasing = aim.kind === GATE_CATCH || aim.kind === GATE_FLEE;
      s.landing = ref.land;
      return;
    }
    // The pace it wishes, never past what the suit holds; not much under it either, as the jet burns by the second.
    // A boost braked for its stop seeks as the plain seek does.
    const cruise = Math.min(env.hover, scaled(env.hover, tr.pace, 0.85, 1.2));
    const coasting = id === COAST && t < COAST_TICKS;
    // A coast keeps the speed it has along the way, braking only for a stop.
    const cap = id === SLOW && t < SLOW_TICKS ? env.lift : id === CLIMB_UP && t < CLIMB_TICKS ? env.lift : coasting ? Math.max(cruise, Math.sqrt(b.vx * b.vx + b.vz * b.vz)) : cruise;
    seek(b, aim, this.p, env, tr, cap, id !== CENTRE, ref);
    s.chasing = aim.kind === GATE_CATCH || aim.kind === GATE_FLEE;
    if (VIEW.ahead > 0 && aim.dist > VIEW.ahead) ref.look = Math.atan2(aim.tx - b.x, aim.tz - b.z);
    s.landing = ref.land;
    if ((id === WIDE_L || id === WIDE_R) && t < WIDE_TICKS) turnRef(ref, id === WIDE_L ? WIDE_ANGLE : -WIDE_ANGLE);
    else if (id === CLIMB_UP && t < CLIMB_TICKS) ref.vy = env.climb;
    else if (id === DROP && t < DROP_TICKS) ref.vy = -SINK * 2;
    else if (id === LEVEL && t < LEVEL_TICKS) ref.vy = 0;
    else if (id === BRAKE && t < BRAKE_TICKS) {
      ref.vx = ref.vz = 0;
      ref.vy = 0;
    } else if (coasting) ref.burst = BURST_COAST;
    else if (id === UP && !s.fired) ref.burst = BURST_UP;
    else if (id === FIST && !s.fired) {
      ref.burst = BURST_FIST;
      const mid = b.y + this.p.height * 0.5, dx = aim.tx - b.x, dz = aim.tz - b.z, dy = aim.ty - mid, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      ref.face = Math.atan2(dx, dz);
      ref.pitch = clamp(Math.atan2(dy, Math.sqrt(dx * dx + dz * dz)), -JET_AIM_MOST, JET_AIM_MOST);
      // Let go once wound enough that the lunge it would give reaches the mark while it holds, or wound full.
      const held = Math.min(b.jetCharge, env.charge);
      st.loose = held >= env.charge || (held > 0 && d <= env.punch[held]! * env.burstTicks * TICK_DT);
    }
  }

  walk(w: CollisionWorld, s: BodyState, aim: Aim, ref: Ref): void {
    ref.clear();
    (s as SuitState).kind = aim.kind;
    const b = s.body, p = this.p;
    // At a run with the greaves' stride, easing off for a stop; the line through a pass gate, on the ground under it.
    const run = p.walkSpeed * (b.speedQ / 1000) * p.sprintMul * ((b.jetGear & JET_GREAVES) !== 0 ? JET_STRIDE : 1);
    // Under a pass gate in the air it cannot pass on foot, it runs on toward the next rather than stand there.
    const on = aim.kind === GATE_PASS && (aim.tx - b.x) * (aim.tx - b.x) + (aim.tz - b.z) * (aim.tz - b.z) < UNDER * UNDER;
    const dx = (on ? aim.ax : aim.tx) - b.x, dz = (on ? aim.az : aim.tz) - b.z, d = Math.sqrt(dx * dx + dz * dz);
    const stop = aim.kind === GATE_STOP || aim.kind === GATE_LAND;
    let pace = d < 0.5 ? 0 : stop ? Math.min(run, Math.sqrt(2 * p.accelGround * 0.5 * d)) : run;
    // Something built across the way at waist height within its stopping: it goes round it, the nearest way off the
    // line that is clear, or stops short rather than run into it.
    let ux = d > 1e-6 ? dx / d : 0, uz = d > 1e-6 ? dz / d : 0;
    if (pace > 0) {
      const reach = (pace * pace) / (2 * p.accelGround) + p.radius + 0.5, y = b.y + p.height * 0.5;
      let found = false;
      for (let k = 0; k < SIDESTEPS.length && !found; k++) {
        const a = SIDESTEPS[k]!, c = Math.cos(a), sn = Math.sin(a), rx = ux * c + uz * sn, rz = -ux * sn + uz * c;
        // The whole body fits all along that way, a little wider than it is.
        let clear = castWorld(w, b.x, y, b.z, rx, 0, rz, reach, true) === 0;
        for (let at = WALK_CHECK; clear && at <= reach; at += WALK_CHECK) clear = capsuleFree(w, b.x + rx * at, b.y + 0.05, b.z + rz * at, p.radius + 0.05, p.height - 0.1);
        if (!clear) continue;
        ux = rx;
        uz = rz;
        found = true;
      }
      if (!found) pace = 0;
    }
    ref.vx = ux * pace;
    ref.vz = uz * pace;
    ref.ground = true;
    if (d > VIEW.ahead) ref.look = Math.atan2(dx, dz);
    s.landing = true;
  }

  reflex(s: BodyState, ref: Ref, fair: Fair, keys: BodyKeys): void {
    suitReflex(s, ref, fair, this.p, this.env, keys);
  }

  step(w: CollisionWorld, s: BodyState, keys: BodyKeys): number {
    const b = s.body;
    const vy0 = b.vy, grounded0 = b.grounded;
    stepBody(w, b, keys.moveX, keys.moveZ, keys.yaw, keys.pitch, keys.buttons, this.p, TICK_DT);
    return suitAfter(s, this.env, keys.buttons, vy0, grounded0);
  }

  after(s: BodyState, buttons: number, vy0: number, grounded0: boolean): number {
    return suitAfter(s, this.env, buttons, vy0, grounded0);
  }

  short(w: CollisionWorld, s: BodyState, need: number): boolean {
    const b = s.body;
    if (b.grounded || (b.jetGear & JET_CUIRASS) === 0) return false;
    const env = this.env, left = JET_CAPACITY - b.jetSpent;
    // With nothing to fly (a flight already out of reach) it still keeps what coming down takes.
    if (need > 0 && left >= need * TICK_RATE * env.hoverCost) return false;
    return left <= descent(b.y - groundUnder(w.hf, b.x, b.z, this.p.radius), env) + DESCENT_SPARE * env.hoverCost;
  }

  needs(w: CollisionWorld, s: BodyState, need: number): number {
    const b = s.body, env = this.env, st = s as SuitState;
    st.keep = b.grounded ? 0 : descent(b.y - groundUnder(w.hf, b.x, b.z, this.p.radius), env) + DESCENT_SPARE * env.hoverCost;
    if (b.grounded) return need;
    return Math.max(need, st.keep / env.hoverCost / TICK_RATE);
  }

  rested(s: BodyState, need: number): boolean {
    const b = s.body, want = (s as SuitState).kind === GATE_FLEE ? FLEE_FILL * TICK_RATE : REST.share * need * TICK_RATE;
    return b.grounded && (b.jetSpent === 0 || JET_CAPACITY - b.jetSpent >= (want + DESCENT_SPARE * 2) * this.env.hoverCost);
  }

  price(from: BodyState, to: BodyState, need: number): number {
    const spent = to.body.jetSpent - from.body.jetSpent, price = reservePrice(from.body, need, this.env, (from as SuitState).keep);
    // A burst gone off is dearer to a pilot slow to use one and cheaper to an eager one, by what that burst costs.
    const burst = to.fired && !from.fired ? (to as SuitState).burstCost * price * (scaled(1, from.traits.eagerness, 2.2, 0.35) - 1) + (to.chasing ? 0 : BURST.price) : 0;
    const kite = this.env.kite;
    if (from.body.glideGear === 0 || !kite) return spent * price + burst;
    // With a kite: height lost under the aim is the reserve a lift will take to climb it back, and stamina is dear as it runs short.
    const tired = Math.max(0, (from.body.stamina - to.body.stamina) / STAMINA_UNITS);
    return (spent + owed(to, from, this.p, this.env) - owed(from, to, this.p, this.env)) * price + burst + tired * staminaPrice(from.body, need, kite);
  }

  /** Down to fill up: with a kite that carries it there, the metres along toward `aim` it comes down at, as far as the glide reaches; else NaN. */
  restAt(w: CollisionWorld, s: BodyState, aim: Aim): number {
    const b = s.body, k = this.env.kite;
    if (!k || b.grounded || !kiteOpen(b, this.env)) return NaN;
    const h = b.y - groundUnder(w.hf, b.x, b.z, this.p.radius);
    if (!kiteDown(b, h, k)) return NaN;
    // Short of a pass gate's face, so that it walks on to it and takes off through it, not under it.
    const reach = Math.min(aim.kind === GATE_PASS ? aim.dist - KITE_SHORT : aim.dist, Math.max(0, h - k.stillDrop) / k.sink * k.speed * KITE_REACH);
    if (reach < 1 || aim.dist < 1e-6) return NaN;
    // A glide along a way with something built across it comes down short of it, under the jet.
    const ux = (aim.tx - b.x) / aim.dist, uz = (aim.tz - b.z) / aim.dist, mid = b.y + this.p.height * 0.5, drop = h * 0.5;
    const len = Math.sqrt(reach * reach + drop * drop);
    if (castWorld(w, b.x, mid, b.z, (ux * reach) / len, -drop / len, (uz * reach) / len, len, true) !== 0) return NaN;
    return reach;
  }
}

/** Of a kite's still-air reach, the share a landing along the way is put at; and metres short of a pass gate it comes down at most. */
const KITE_REACH = 0.8, KITE_SHORT = 6;
/** Stamina points kept beyond a glide down before a kite is opened, and below which an open one is folded. */
const KITE_SPARE = 6, KITE_LOW = 2;
/** Of trim's speed, how far over a speed wanted under trim the reflex flares, and over how much it flares fully. */
const FLARE_GAP = 0.1, FLARE_SPAN = 0.2;
/** Of a full flare's deceleration, the share a kite's braking for a stop counts on; and in flares' stopping distances, within which a landing is asked for. */
const KITE_BRAKE = 0.8, KITE_LAND_NEAR = 1.5;
/** Metres over the height a flare to a stop loses, below which a landing's flare begins. */
const KITE_FLARE_SPARE = 0.5;

/** Whether a kite may be flown now: carried, aloft, and open already or able to open with stamina to spare. */
function kiteOpen(b: Body, env: SuitEnvelope): boolean {
  if (!env.kite || b.glideGear === 0 || b.grounded || b.seat !== 0) return false;
  if (b.glide !== 0) return b.stamina > KITE_LOW * STAMINA_UNITS;
  return b.stance === STANCE_STAND && (b.mflags & (MF_OUT | MF_ROOTED | MF_WINDED)) === 0 && b.stamina > KITE_SPARE * STAMINA_UNITS;
}

/** Whether its stamina carries a kite down from `h` metres, with some to spare. */
function kiteDown(b: Body, h: number, k: KiteEnvelope): boolean {
  return b.stamina / STAMINA_UNITS >= (Math.max(0, h) / k.sink) * k.stamina + KITE_SPARE;
}

/** Reserve units a lift takes to climb `s` back to the lower of its aim's height and `o`'s: what sinking under it has cost. */
function owed(s: BodyState, o: BodyState, p: MoveParams, env: SuitEnvelope): number {
  const a = s as SuitState, b = o as SuitState;
  if (!(a.ty === a.ty) || !(b.ty === b.ty) || a.kind === GATE_LAND || b.kind === GATE_LAND) return 0;
  const under = Math.min(a.ty, b.ty) - (s.body.y + p.height * 0.5);
  return under > 0 ? (under / env.climb) * TICK_RATE * env.hoverCost : 0;
}

/** Seconds a stamina point is worth with `need` seconds of the course left: little while it is plenty, more as it runs short. */
function staminaPrice(b: Body, need: number, k: KiteEnvelope): number {
  const left = Math.max(1, b.stamina / STAMINA_UNITS);
  const tight = clamp(((need * k.stamina) / left - 0.4) / 0.6, 0, 1);
  return 0.01 + 0.6 * tight * tight;
}

/** Glides for the aim's point at trim, or in a dive, braking in time to stop over a landing; the view steers it. */
function kite(s: BodyState, aim: Aim, p: MoveParams, k: KiteEnvelope, dive: boolean, ref: Ref): void {
  const b = s.body;
  const dx = aim.tx - b.x, dz = aim.tz - b.z, dist = Math.sqrt(dx * dx + dz * dz);
  // Coming down to land it glides on at trim, circling where it is too high, and flares only for the last of its height.
  const land = aim.kind === GATE_LAND, over = b.y - aim.gy, low = k.sink * (k.speed / k.flare) + KITE_FLARE_SPARE;
  let pace = dive ? k.dive : k.speed;
  if (aim.kind === GATE_STOP || (land && over < low)) pace = Math.min(pace, Math.sqrt(2 * k.flare * KITE_BRAKE * Math.max(0, dist - 0.3)));
  if (dist > 1e-6) {
    ref.vx = (dx / dist) * pace;
    ref.vz = (dz / dist) * pace;
  }
  ref.burst = dive ? KITE_DIVING : KITE_TRIM;
  // Touching down within what the glide carries it from here, on the way to a landing, is coming down, not a contact.
  ref.land = land && dist < KITE_LAND_NEAR * k.flareStop + (Math.max(0, over) / k.sink) * k.speed;
  ref.pitch = clamp(Math.atan2(aim.ty - b.y - p.height * 0.5, Math.max(dist, 0.5)), -0.8, 0.8);
  s.landing = ref.land;
  s.chasing = aim.kind === GATE_CATCH || aim.kind === GATE_FLEE;
}

/** Radians off the way to a place that a run on foot tries, nearest first, when something stands across it. */
const SIDESTEPS = [0, 0.5, -0.5, 1, -1, 1.5, -1.5];
/** Metres from under a pass gate within which a run on foot makes for the gate after it. */
const UNDER = 3;
/** Metres between the checks along a run's way. */
const WALK_CHECK = 0.5;
/** Seconds a burst's jolt is priced at beside its reserve, where it chases or flees nothing: it must win more to be worth watching. */
export const BURST = { price: 0.15 };

/** Of what is left to fly, the share it fills up for before it takes off again, so that the reserve is not tight at once. */
export const REST = { share: 1.5 };
/** Seconds of hovering beyond the spare a flight from a pursuer fills up to before it is off again: it cannot wait for its fill. */
const FLEE_FILL = 2;
/** Ticks of hovering kept in the reserve beyond what a descent takes before it comes down to fill up. */
const DESCENT_SPARE = 20;

/** Reserve units a descent from `h` metres takes: a free fall, then the jet braking it to a stop above the ground. */
export function descent(h: number, env: SuitEnvelope): number {
  if (!(h > 0.5)) return 0;
  // Falling at gravity and braking at the jet's vertical rate meet at a speed of sqrt(h / (1/2g + 1/2a)).
  const v = Math.sqrt(h / (1 / (2 * env.gravity) + 1 / (2 * env.vertical)));
  return Math.ceil(v / (env.vertical * TICK_DT)) * env.hoverCost;
}

/**
 * Seconds a unit of the reserve is worth with `need` seconds of the course left: little while it is plenty, a tick's
 * flight for a tick's hovering once it is short. Counted in ticks of hovering, so a tuned reserve is priced alike.
 */
export function reservePrice(b: Body, need: number, env: SuitEnvelope, keep = 0): number {
  const left = Math.max(1, JET_CAPACITY - b.jetSpent) / env.hoverCost;
  const share = (need * TICK_RATE) / left;
  // Cheap while the reserve is twice what is left to fly; a tick's flight as the two meet; more again past it.
  const tight = clamp((share - 0.4) / 0.6, 0, 1);
  const price = (0.002 + (TICK_DT - 0.002) * tight * tight + 0.03 * clamp(share - 1, 0, 3)) / env.hoverCost;
  // Beyond what coming down takes, never dearer than standing to fill it again: short of all it needs, it rests anyway.
  return JET_CAPACITY - b.jetSpent > 2 * keep ? Math.min(price, (REFILL_WORTH * TICK_DT) / env.refill) : price;
}

/** Of the seconds standing fills a unit of the reserve in, the share a unit is worth at most. */
const REFILL_WORTH = 0.5;

/** After a step with `buttons`: what is held, whether the burst asked for went off, and the speed of anything struck. */
export function suitAfter(s: BodyState, env: SuitEnvelope, buttons: number, vy0: number, grounded0: boolean): number {
  const b = s.body;
  s.buttons = buttons;
  if (b.jetRecovery === env.recovery && b.jetThrust >= JET_UP) {
    s.fired = true;
    if (s instanceof SuitState) s.burstCost = b.jetThrust === JET_UP ? env.costUp : env.costFist;
  }
  let hit = stepOut.wallInto > GRAZE ? stepOut.wallInto : 0;
  // A ceiling stops a rise dead; the jet never takes a full metre a second off in one tick.
  if (vy0 > 1 && b.vy === 0 && !b.grounded && vy0 > hit) hit = vy0;
  // Touching down is a contact where it is not asked for, and where it is, one harder than a step down.
  if (b.grounded && !grounded0 && (!s.landing || stepOut.landSpeed > SOFT_LANDING)) {
    const land = stepOut.landSpeed > 0.5 ? stepOut.landSpeed : 0.5;
    if (land > hit) hit = land;
  }
  return hit;
}

/** Whether the suit's jet answers: the cuirass on, standing, not out cold, tangled or held from jumping. */
function jetReady(b: Body): boolean {
  return (b.jetGear & JET_CUIRASS) !== 0 && b.seat === 0 && b.stance === STANCE_STAND && (b.mflags & (MF_OUT | MF_ROOTED | MF_NO_JUMP)) === 0;
}

/** Standing on the ground with its reserve full, holding is waiting for nothing: off it goes, for a place that stands still. */
function waiting(s: BodyState): boolean {
  const b = s.body, kind = (s as SuitState).kind;
  return b.grounded && b.jetSpent === 0 && kind !== GATE_CATCH && kind !== GATE_FLEE;
}

/** On foot toward the aim's point at a run with the greaves' stride, easing off for a stop. */
function run(b: Body, aim: Aim, p: MoveParams, ref: Ref): void {
  const pace = p.walkSpeed * (b.speedQ / 1000) * p.sprintMul * ((b.jetGear & JET_GREAVES) !== 0 ? JET_STRIDE : 1);
  const dx = aim.tx - b.x, dz = aim.tz - b.z, d = Math.sqrt(dx * dx + dz * dz);
  const stop = aim.kind === GATE_STOP || aim.kind === GATE_LAND;
  const v = d < 0.5 ? 0 : stop ? Math.min(pace, Math.sqrt(2 * p.accelGround * 0.5 * d)) : pace;
  if (d > 1e-6) {
    ref.vx = (dx / d) * v;
    ref.vz = (dz / d) * v;
  }
  ref.ground = true;
  if (d > VIEW.ahead) ref.look = Math.atan2(dx, dz);
}

/** Whether the suit boosts for this body: the greaves on and sprinting allowed. */
function boostable(b: Body): boolean {
  return (b.jetGear & JET_GREAVES) !== 0 && (b.mflags & MF_NO_SPRINT) === 0;
}

/**
 * Boosts for the aim's point at the boost's speed, held under what stops in time for a stop or a landing, the climb or
 * dive wanted its share of the way. False where that pace is under the hover's, or under the speed it has: it asks no
 * boost, and the reference is a seek's.
 */
function boostSeek(b: Body, aim: Aim, p: MoveParams, env: SuitEnvelope, tr: Traits, ref: Ref): boolean {
  const mid = b.y + p.height * 0.5;
  const dx = aim.tx - b.x, dz = aim.tz - b.z, dist = Math.sqrt(dx * dx + dz * dz), rise = aim.ty - mid;
  const kind = aim.kind, stop = kind === GATE_STOP || kind === GATE_LAND;
  let pace = env.boost;
  if (stop) pace = Math.min(pace, Math.sqrt(2 * env.accel * Math.min(0.9, scaled(0.6, tr.boldness, 0.7, 1.45)) * Math.max(0, dist - 0.2)));
  const level = Math.sqrt(b.vx * b.vx + b.vz * b.vz);
  if (pace < env.hover || pace < level - env.accel * TICK_DT) {
    seek(b, aim, p, env, tr, Math.min(env.hover, pace), true, ref);
    return false;
  }
  const ux = dist > 1e-6 ? dx / dist : Math.sin(b.yaw * TO_RAD), uz = dist > 1e-6 ? dz / dist : Math.cos(b.yaw * TO_RAD);
  ref.vx = ux * pace;
  ref.vz = uz * pace;
  // Up or down its share of the way at this pace, no steeper than the boost aims.
  const most = env.boostVy[BOOST_PITCHES.length - 1]!, least = env.boostVy[0]!;
  ref.vy = clamp(rise / Math.max(dist / pace, 0.35), least, most);
  ref.burst = BURST_BOOST;
  return true;
}

/** Turns the level velocity wanted by `a` radians toward +x of the way (left as the yaw circle runs). */
function turnRef(ref: Ref, a: number): void {
  const c = Math.cos(a), s = Math.sin(a);
  const x = ref.vx * c + ref.vz * s, z = -ref.vx * s + ref.vz * c;
  ref.vx = x;
  ref.vz = z;
}

/** Steers for the aim's point (`line`) or its gate's middle at up to `cap`, braking in time for a stop or a landing. */
function seek(b: Body, aim: Aim, p: MoveParams, env: SuitEnvelope, tr: Traits, cap: number, line: boolean, ref: Ref): void {
  const mid = b.y + p.height * 0.5;
  // A flight's gate is the pursuer: its point is away from it, whatever the line.
  if (aim.kind === GATE_FLEE) line = true;
  let tx = line ? aim.tx : aim.gx, ty = line ? aim.ty : aim.gy, tz = line ? aim.tz : aim.gz;
  // A pass gate's middle is no use once the line has been sent round to its front.
  if (!line && aim.back) {
    tx = aim.tx;
    ty = aim.ty;
    tz = aim.tz;
  }
  const dx = tx - b.x, dz = tz - b.z, dist = Math.sqrt(dx * dx + dz * dz);
  const kind = aim.kind;
  let pace = cap;
  const stop = kind === GATE_STOP || kind === GATE_LAND;
  // A bold pilot brakes later for a stop.
  if (stop) pace = Math.min(cap, Math.sqrt(2 * env.accel * Math.min(0.9, scaled(0.6, tr.boldness, 0.7, 1.45)) * Math.max(0, dist - 0.2)));
  // Slow enough to make the height on the way: a lift climbs at its climb, and through a gate it must be up when it gets there.
  const rise = ty - mid;
  if (!stop && rise > 0.5 && dist > 0.5) {
    const climbing = rise / env.climb;
    if (climbing * pace > dist) pace = Math.max(1, dist / climbing);
  }
  const ux = dist > 1e-6 ? dx / dist : 0, uz = dist > 1e-6 ? dz / dist : 0;
  ref.vx = ux * pace;
  ref.vz = uz * pace;
  if (kind === GATE_LAND) {
    // High enough to clear what is on the way in, then down once over the spot.
    // Down no faster than the jet can stop in what height is left, with room to spare: a fall, then a brake.
    // With little reserve beyond what the descent takes it falls longer and brakes harder, as late as it dares.
    const over = b.y - aim.gy;
    const tight = JET_CAPACITY - b.jetSpent < descent(over, env) + 2 * DESCENT_SPARE * env.hoverCost;
    const fall = Math.sqrt(2 * env.vertical * (tight ? 0.85 : Math.min(0.85, scaled(0.55, tr.boldness, 0.75, 1.45))) * Math.max(0, over - 0.4));
    if (dist > 1.5) ref.vy = Math.max(-fall, clamp((aim.gy + 2 + dist * 0.15 - b.y) * 1.2, -SINK * 3, env.climb));
    else ref.vy = -clamp(fall, 0.8, SINK * 3);
    ref.land = dist < 3;
  } else if (stop) ref.vy = clamp((ty - mid) * 1.5, -SINK, env.climb);
  else {
    const t = dist / Math.max(pace, 2);
    ref.vy = clamp((ty - mid) / Math.max(t, 0.35), -SINK, env.climb);
  }
  if (kind === GATE_CATCH) ref.face = Math.atan2(dx, dz);
  ref.pitch = clamp(Math.atan2(ty - mid, Math.max(dist, 0.5)), -0.8, 0.8);
}

/** Hovers where it is, level velocity to nothing, at the aim's height where the aim is a stop, else where it is. */
function hold(b: Body, aim: Aim, p: MoveParams, env: SuitEnvelope, ref: Ref): void {
  ref.vx = ref.vz = 0;
  ref.vy = aim.kind === GATE_STOP ? clamp((aim.ty - b.y - p.height * 0.5) * 1.5, -SINK, env.climb) : 0;
  ref.face = Math.atan2(aim.tx - b.x, aim.tz - b.z);
}

/** Vertical speed after a tick of lift (m 1) or hover (m 2) from `vy`, or of a fall that does not coast. */
function nextVy(m: number, vy: number, env: SuitEnvelope): number {
  if (m === FALL) return vy - env.gravity * TICK_DT;
  const target = m === HOVER ? 0 : env.climb, most = env.vertical * TICK_DT;
  return vy + clamp(target - vy, -most, most);
}

/**
 * A coast's next tick, as measured (SuitEnvelope.coastAt): the stick of STICK_ order (and for across, `side` 1 to the
 * left of its way, -1 to the right) that brings its velocity nearest (rx, ry, rz), and that velocity and its cost.
 */
const coastPick = { stick: STICK_NONE, side: 0, vx: 0, vy: 0, vz: 0, j: Infinity };
function coastBest(vx: number, vy: number, vz: number, rx: number, ry: number, rz: number, env: SuitEnvelope): void {
  const v = Math.sqrt(vx * vx + vz * vz), at = env.coastAt, n = at.length;
  let i = 0;
  while (i < n - 2 && at[i + 1]! < v) i++;
  const k = clamp((v - at[i]!) / (at[i + 1]! - at[i]!), 0, 1);
  const ux = v > 1e-6 ? vx / v : 0, uz = v > 1e-6 ? vz / v : 1;
  coastPick.j = Infinity;
  for (let stick = STICK_NONE; stick <= STICK_ACROSS; stick++) {
    const c0 = i * 4 + stick, c1 = c0 + 4;
    const dv = env.coastDv[c0]! + (env.coastDv[c1]! - env.coastDv[c0]!) * k;
    const turn = env.coastTurn[c0]! + (env.coastTurn[c1]! - env.coastTurn[c0]!) * k;
    const sink = env.coastVy[c0]! + (env.coastVy[c1]! - env.coastVy[c0]!) * k;
    const ny = vy + clamp(sink - vy, -env.gravity * TICK_DT, env.gravity * TICK_DT), speed = Math.max(0, v + dv);
    for (let side = stick === STICK_ACROSS ? -1 : 0; side <= (stick === STICK_ACROSS ? 1 : 0); side += 2) {
      // Turned toward the left of its way (-uz, ux) by `turn`, to the right by its mirror.
      const a = turn * (side === 0 ? 0 : side), c = Math.cos(a), sn = Math.sin(a);
      const nx = (ux * c - uz * sn) * speed, nz = (uz * c + ux * sn) * speed;
      const j = (ny - ry) * (ny - ry) + 0.5 * ((nx - rx) * (nx - rx) + (nz - rz) * (nz - rz));
      if (j < coastPick.j) {
        coastPick.j = j;
        coastPick.stick = stick;
        coastPick.side = side;
        coastPick.vx = nx;
        coastPick.vy = ny;
        coastPick.vz = nz;
      }
      if (side === 0) break;
    }
  }
}

/** The keys toward `ref` this tick. */
export function suitReflex(s: BodyState, ref: Ref, fair: Fair, p: MoveParams, env: SuitEnvelope, keys: BodyKeys): void {
  const b = s.body, st = s as SuitState;
  const asked = ref.burst === KITE_TRIM || ref.burst === KITE_DIVING;
  // A kite asked for is flown open, or opened now where a press of crouch will open it; else the jet flies on.
  if (asked && env.kite && (b.glide !== 0 || (kiteOpen(b, env) && (b.glideKeys & GLIDE_KEY_CROUCH) === 0))) {
    kiteReflex(s, ref, fair, env.kite, keys);
    return;
  }
  const burst = asked ? 0 : ref.burst;
  const held = s.buttons;
  const jumpHeld = (held & BTN_JUMP) !== 0, sprintHeld = (held & BTN_SPRINT) !== 0;
  const ready = jetReady(b);
  const jet = ready && b.jetSpent < JET_CAPACITY;
  const level = Math.sqrt(ref.vx * ref.vx + ref.vz * ref.vz), moving = Math.sqrt(b.vx * b.vx + b.vz * b.vz);
  // A boost asked for, where the suit will give one: held along the view, which leads the path round to the way wanted.
  const boosting = burst === BURST_BOOST && ready && !b.grounded && boostable(b) && b.jetSpent + env.boostCost <= JET_CAPACITY;
  let face: number, aimPitch = ref.pitch;
  if (boosting) {
    const want = Math.atan2(ref.vx, ref.vz), path = moving > 1 ? Math.atan2(b.vx, b.vz) : b.yaw * TO_RAD;
    const off = wrapRad(want - path);
    face = want + clamp(off * BOOST_LEAD, -BOOST_LEAD_MOST, BOOST_LEAD_MOST);
    const up = Math.atan2(ref.vy, Math.max(level, 1)), climbs = Math.atan2(b.vy, Math.max(moving, 1));
    aimPitch = clamp(up + clamp((up - climbs) * BOOST_LEAD, -BOOST_LEAD_MOST, BOOST_LEAD_MOST), -JET_AIM_MOST, JET_AIM_MOST);
  } else {
    // The view: toward where it is asked to face, or the way it is asked to go, no faster than fairness allows; it looks the
    // way the body goes, as a player watching ahead does: the stick steers the velocity, not the view.
    face = ref.face === ref.face ? ref.face : ref.look === ref.look ? ref.look : VIEW.along > 0 && moving > VIEW.along ? Math.atan2(b.vx, b.vz) : level > 0.5 ? Math.atan2(ref.vx, ref.vz) : b.yaw * TO_RAD;
  }
  let turn = wrap(Math.round(face * YAW) - b.yaw);
  const aiming = ref.face === ref.face && !boosting;
  if (VIEW.swing > 0 && !aiming) {
    // Free of an aim, it swings no faster than it can stop in, its swing changing by at most `swing` a tick and never
    // past `rate`, as one looking about does; an aim turns as fast as fairness allows.
    const most = VIEW.swing, cap = VIEW.rate > 0 ? VIEW.rate : Infinity;
    const stop = Math.min(cap, Math.sqrt(2 * most * Math.abs(turn))), want = turn > 0 ? Math.min(turn, stop) : Math.max(turn, -stop);
    turn = Math.round(clamp(want, s.turn - most, s.turn + most));
  }
  if (fair.turn > 0) turn = clamp(turn, -fair.turn, fair.turn);
  s.turn = aiming && VIEW.rate > 0 ? clamp(turn, -VIEW.rate, VIEW.rate) : turn;
  const yaw = (b.yaw + turn) & 0xffff;
  keys.yaw = yaw;
  let pitch = Math.round(clamp(aimPitch, -1.5, 1.5) * YAW) - s.pitch;
  if (fair.turn > 0) pitch = clamp(pitch, -fair.turn, fair.turn);
  keys.pitch = s.pitch = s.pitch + pitch;
  const a = yaw * TO_RAD, sn = Math.sin(a), cs = Math.cos(a);

  const recovered = b.jetRecovery <= 1;
  // A second press now would be a burst the suit would give.
  const upLive = ready && !b.grounded && b.jetJumpTap > 0 && recovered && b.jetSpent + env.costUp <= JET_CAPACITY;
  const canRun = (b.mflags & MF_WINDED) === 0 && b.stamina > 0;
  const q = b.speedQ / 1000;
  // Let go this fast, the body coasts on its line: its answer to the stick is the envelope's.
  const coasting = ready && !b.grounded && moving >= env.coastFrom * q;

  let buttons = 0;
  let mode = -1;
  /** The stick: the level velocity wanted (0), full ahead in a boost, or steering a coast by its wish. */
  let stick = 0;
  const STICK_FULL = 1, STICK_COAST = 2;

  if (b.grounded) {
    // On the ground: up into the air for anything but staying down; on foot, at a run.
    const stay = ref.land || ref.ground || (ref.vy <= 0.2 && level < 0.5);
    if (!stay && ready) buttons = BTN_JUMP;
    else if (ref.ground && level > 0.5 && canRun) buttons = BTN_SPRINT;
    mode = FALL;
  } else if (boosting) {
    // Shift pressed in the air and held, jump up. Held since before it was armed, it is let go a tick to press again.
    buttons = sprintHeld && b.jetArmed === 0 ? held & BTN_JUMP : BTN_SPRINT;
    mode = BOOST_HELD;
    stick = STICK_FULL;
  } else if (burst === BURST_UP && jet && recovered && b.jetSpent + env.costUp <= JET_CAPACITY) {
    // Let go, press, let go, press, with Shift up: the second press within the tap window is the burst.
    buttons = jumpHeld ? 0 : BTN_JUMP;
    mode = -2;
  } else if (burst === BURST_COAST && coasting) {
    mode = FALL;
    stick = STICK_COAST;
  }

  if (mode === -1) {
    // Which jet mode brings the vertical speed nearest the one wanted, with the level speed it allows. Out of a boost
    // every mode is a change.
    const now = jumpHeld ? (sprintHeld ? HOVER : LIFT) : sprintHeld && b.jetThrust === JET_BOOST ? BOOST_HELD : FALL;
    const fallCap = p.walkSpeed * q;
    let best = -1, bestJ = Infinity;
    for (let m = FALL; m <= HOVER; m++) {
      if (m !== FALL && !jet) continue;
      // A lift from a fall is a press of jump: not where it would be a burst. A hover's press, Shift with it, never is.
      if (m === LIFT && !jumpHeld && upLive) continue;
      let j: number;
      if (m === FALL && coasting) {
        coastBest(b.vx, b.vy, b.vz, ref.vx, ref.vy, ref.vz, env);
        j = coastPick.j + (m !== now ? SWITCH : 0);
        if (j < bestJ) {
          bestJ = j;
          best = m;
        }
        continue;
      }
      const cap = m === HOVER ? (boostable(b) ? env.hover : env.hoverBare) : m === LIFT ? env.lift : fallCap;
      const acc = (m === FALL ? p.accelAir : env.accel) * TICK_DT;
      const vy = nextVy(m, b.vy, env);
      // Level velocity after the tick toward the reference clipped to the mode's pace, or as a coast steers it.
      let wx = ref.vx, wz = ref.vz;
      if (level > cap) {
        wx *= cap / level;
        wz *= cap / level;
      }
      let dvx = wx - b.vx, dvz = wz - b.vz;
      const dv = Math.sqrt(dvx * dvx + dvz * dvz);
      if (dv > acc) {
        dvx *= acc / dv;
        dvz *= acc / dv;
      }
      const ex = b.vx + dvx - ref.vx, ez = b.vz + dvz - ref.vz;
      j = (vy - ref.vy) * (vy - ref.vy) + 0.5 * (ex * ex + ez * ez) + (m !== now ? SWITCH : 0);
      if (j < bestJ) {
        bestJ = j;
        best = m;
      }
    }
    mode = best;
    if (mode === HOVER) buttons = BTN_JUMP | BTN_SPRINT;
    else if (mode === LIFT) buttons = BTN_JUMP;
    if (mode === FALL && coasting) stick = STICK_COAST;
  }
  // A punch: melee pressed and held to wind it, let go once the program says, the view on its mark and the jet ready.
  if (b.jetCharge > 0) {
    const face = Math.round(ref.face * YAW);
    const on = burst === BURST_FIST && ref.face === ref.face && Math.abs(wrap(face - yaw)) <= FIST_AIMED;
    // Wound and not asked to go, it is held: a let go is a lunge.
    if (!(on && st.loose && recovered)) buttons |= BTN_MELEE;
  } else if (burst === BURST_FIST && (held & BTN_MELEE) === 0 && (b.jetGear & JET_GLOVES) !== 0 && b.held === 0 && b.act === 0) buttons |= BTN_MELEE;
  // An open kite not asked for is folded: by the press of jump the jet answers, or of crouch where jump is held or not wanted.
  if (b.glide !== 0) {
    const jumpWas = (b.glideKeys & GLIDE_KEY_JUMP) !== 0, crouchWas = (b.glideKeys & GLIDE_KEY_CROUCH) !== 0;
    if ((buttons & BTN_JUMP) === 0 || jumpWas) {
      if (!crouchWas) buttons |= BTN_CROUCH;
      else buttons &= ~BTN_JUMP;
    }
  }

  if (stick === STICK_FULL) {
    keys.moveX = 0;
    keys.moveZ = 127;
  } else {
    let mx: number, mz: number;
    if (stick === STICK_COAST) {
      // The stick the envelope says brings the coast nearest, in the frame of its way.
      coastBest(b.vx, b.vy, b.vz, ref.vx, ref.vy, ref.vz, env);
      const ux = b.vx / moving, uz = b.vz / moving, ahead = coastPick.stick === STICK_AHEAD ? 1 : coastPick.stick === STICK_BACK ? -1 : 0;
      mx = ux * ahead - uz * coastPick.side;
      mz = uz * ahead + ux * coastPick.side;
    } else {
      // The level velocity wanted, as stick in the frame of the view: the step wishes speed times the stick.
      const speedOf = (buttons & BTN_JUMP) !== 0 && jet && !b.grounded
        ? ((buttons & BTN_SPRINT) !== 0 ? (boostable(b) ? env.hover : env.hoverBare) : env.lift)
        : (buttons & BTN_SPRINT) !== 0 && canRun ? p.walkSpeed * q * p.sprintMul * ((b.jetGear & JET_GREAVES) !== 0 ? JET_STRIDE : 1) : p.walkSpeed * q;
      mx = ref.vx / Math.max(speedOf, 1e-6);
      mz = ref.vz / Math.max(speedOf, 1e-6);
    }
    const fz = sn * mx + cs * mz, fx = -cs * mx + sn * mz;
    const l = Math.sqrt(fx * fx + fz * fz);
    const k = l > 1 ? 1 / l : 1;
    keys.moveX = clamp(Math.round(fx * k * 127), -127, 127);
    keys.moveZ = clamp(Math.round(fz * k * 127), -127, 127);
  }
  keys.buttons = buttons;
}

/** The keys toward `ref` with a kite: crouch pressed to open it, then neither crouch nor jump; sprint held for a dive. */
function kiteReflex(s: BodyState, ref: Ref, fair: Fair, k: KiteEnvelope, keys: BodyKeys): void {
  const b = s.body;
  const want = Math.sqrt(ref.vx * ref.vx + ref.vz * ref.vz), have = Math.sqrt(b.vx * b.vx + b.vz * b.vz);
  const heading = have > 0.5 ? Math.atan2(b.vx, b.vz) : b.yaw * TO_RAD;
  const dive = ref.burst === KITE_DIVING;
  // Asked to slow by more than a glide sheds, it flares, the view held along the way it goes.
  const flare = b.glide !== 0 && want < k.speed * (1 - FLARE_GAP) && have - want > k.speed * FLARE_GAP;
  const face = flare || want < 0.5 ? heading : Math.atan2(ref.vx, ref.vz);
  // The view steers the glide: it swings no faster than it can stop in, up to the rate the kite's velocity follows a view.
  let turn = wrap(Math.round(face * YAW) - b.yaw);
  const most = VIEW.swing > 0 ? VIEW.swing : Infinity, cap = Math.max(VIEW.rate, k.turn * TICK_DT * YAW);
  const stop = Math.min(cap, Math.sqrt(2 * most * Math.abs(turn))), wish = turn > 0 ? Math.min(turn, stop) : Math.max(turn, -stop);
  turn = Math.round(clamp(wish, s.turn - most, s.turn + most));
  if (fair.turn > 0) turn = clamp(turn, -fair.turn, fair.turn);
  s.turn = turn;
  const yaw = (b.yaw + turn) & 0xffff;
  keys.yaw = yaw;
  let pitch = Math.round(clamp(ref.pitch, -1.5, 1.5) * YAW) - s.pitch;
  if (fair.turn > 0) pitch = clamp(pitch, -fair.turn, fair.turn);
  keys.pitch = s.pitch = s.pitch + pitch;
  if (flare) {
    keys.moveX = 0;
    keys.moveZ = -Math.round(clamp((have - want) / (k.speed * FLARE_SPAN), 0.25, 1) * 127);
  } else {
    // The way wished in the frame of the view: forward wishes trim (or a dive) at a full stick, sideways a slip.
    const d = Math.atan2(ref.vx, ref.vz) - yaw * TO_RAD, full = dive ? k.dive : k.speed;
    let mz = want > 0.5 ? (Math.cos(d) * want) / full : 0, mx = want > 0.5 ? (-Math.sin(d) * want) / k.side : 0;
    // Never back, which would be a flare.
    if (mz < 0) mz = 0;
    const l = Math.sqrt(mx * mx + mz * mz);
    if (l > 1) {
      mx /= l;
      mz /= l;
    }
    keys.moveX = clamp(Math.round(mx * 127), -127, 127);
    keys.moveZ = clamp(Math.round(mz * 127), -127, 127);
  }
  keys.buttons = (b.glide === 0 ? BTN_CROUCH : 0) | (dive ? BTN_SPRINT : 0);
}
