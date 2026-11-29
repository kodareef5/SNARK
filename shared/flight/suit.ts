// The tek suit as a craft for the pilot (shared/flight/craft.ts), flown with a player's keys through the game's own step
// (shared/sim/character.ts stepBody). Its numbers are measured from that step when the craft is made (suit-envelope.ts),
// so a server's tuning of the kind, or a change to the suit's step, is flown as it is; none is copied here.
//
// The reflex picks one of three jet modes a tick (none, lift, hover) for the vertical speed wanted, and steers the level
// velocity with the move keys in the frame of the view it turns to. It presses keys only in the rhythm the suit's edge
// detector reads: two presses of jump, or of sprint, fewer than JET_TAP ticks apart are a burst, so it never presses
// twice so close unless it asks for one, and never asks for one the reserve or the recovery would refuse.
//
// A body that carries a kite (Body.glideGear) may glide between thrusts: a press of crouch in the air opens it and the jet
// goes quiet; a press of jump folds it and the jet answers that same press. Open, the view steers it, and the reflex
// presses neither key until it folds. A kite's sink is priced as the reserve it will take to climb back, and its
// stamina by what is left; with the reserve short it comes down along the way, as far as the glide carries it.

import { TICK_DT, TICK_RATE } from "../coords.ts";
import {
  BTN_CROUCH, BTN_JUMP, BTN_MELEE, BTN_SPRINT, type Body, GLIDE_KEY_CROUCH, GLIDE_KEY_JUMP, JET_CAPACITY, JET_CUIRASS, JET_GLOVES, JET_GREAVES, JET_STRIDE, JET_UP,
  MF_NO_JUMP, MF_NO_SPRINT, MF_OUT, MF_ROOTED, MF_WINDED, STAMINA_UNITS, STANCE_STAND, stepBody, stepOut, type MoveParams,
} from "../sim/character.ts";
import { capsuleFree, groundUnder, type CollisionWorld } from "../world/collide.ts";
import { castWorld } from "../world/ray.ts";
import { BodyKeys, BodyState, type BodyCraft } from "./body.ts";
import type { Fair, Manoeuvre, Ref } from "./craft.ts";
import { GATE_CATCH, GATE_FLEE, GATE_LAND, GATE_PASS, GATE_STOP, type Aim } from "./course.ts";
import { suitEnvelope, type KiteEnvelope, type SuitEnvelope } from "./suit-envelope.ts";
import { scaled, type Traits } from "./traits.ts";

/** The bursts a reference may ask for. */
export const BURST_UP = 1, BURST_FIST = 2, BURST_DASH = 3;
/** What a reference may ask of a kite in Ref.burst's place: open at trim, or open in a dive. */
export const KITE_TRIM = 4, KITE_DIVING = 5;

/** Jet modes the reflex chooses among. */
const FALL = 0, LIFT = 1, HOVER = 2;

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
const SOFT_LANDING = 4;

/** Manoeuvre ids, in the order of SUIT_MANOEUVRES. */
export const SEEK = 0, CENTRE = 1, WIDE_L = 2, WIDE_R = 3, CLIMB_UP = 4, DROP = 5, BRAKE = 6, SLOW = 7, DASH = 8, DASH_L = 9,
  DASH_R = 10, UP = 11, FIST = 12, HOLD = 13, LEVEL = 14, KITE = 15, KITE_DIVE = 16;

export const SUIT_MANOEUVRES: readonly Manoeuvre[] = [
  { id: SEEK, name: "seek", horizon: 30 },
  { id: CENTRE, name: "centre", horizon: 30 },
  { id: WIDE_L, name: "wide left", horizon: 30 },
  { id: WIDE_R, name: "wide right", horizon: 30 },
  { id: CLIMB_UP, name: "climb", horizon: 30 },
  { id: DROP, name: "drop", horizon: 30 },
  { id: BRAKE, name: "brake", horizon: 30 },
  { id: SLOW, name: "slow", horizon: 30 },
  { id: DASH, name: "dash", horizon: 40 },
  { id: DASH_L, name: "dash left", horizon: 40 },
  { id: DASH_R, name: "dash right", horizon: 40 },
  { id: UP, name: "burst up", horizon: 40 },
  { id: FIST, name: "fist", horizon: 40 },
  { id: HOLD, name: "hold", horizon: 30 },
  { id: LEVEL, name: "level", horizon: 30 },
  { id: KITE, name: "kite", horizon: 30 },
  { id: KITE_DIVE, name: "kite dive", horizon: 30 },
];

/** Ticks a manoeuvre's own part lasts before it seeks the gate as the plain seek does. */
const WIDE_TICKS = 12, CLIMB_TICKS = 15, DROP_TICKS = 9, BRAKE_TICKS = 10, SLOW_TICKS = 20, LEVEL_TICKS = 18, KITE_DIVE_TICKS = 15;
/** Radians a wide line swings off the way, and a sideways dash. */
const WIDE_ANGLE = 0.5, DASH_SIDE = 1.1;
/** The most a seek asks to fall, metres a second. */
const SINK = 8;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const wrap = (u: number): number => ((u + 32768) & 0xffff) - 32768;

/** A suit's state: the body, and the kind and height of the aim it last steered by, which a kite's sink is owed against. */
export class SuitState extends BodyState {
  kind = GATE_PASS;
  ty = NaN;
}

export class SuitCraft implements BodyCraft {
  readonly name = "suit";
  /** A look due by the clock ends at the one in hand while it goes as the last full look foresaw; a gate that stands still asks more of a change. */
  readonly looks = { probe: 3, probeSlack: 0.4, marginStill: 0.2 };
  readonly manoeuvres = SUIT_MANOEUVRES;
  /** A kite coming open as there is room under it waits for the next look. */
  readonly calm = (1 << KITE) | (1 << KITE_DIVE);
  readonly cruise: number;
  readonly accel: number;
  readonly climb: number;
  readonly p: MoveParams;
  /** What the suit's step gives a body of these moves, measured (suit-envelope.ts). */
  readonly env: SuitEnvelope;

  constructor(p: MoveParams) {
    this.p = p;
    this.env = suitEnvelope(p);
    this.cruise = this.env.hover;
    this.accel = this.env.accel;
    this.climb = this.env.climb;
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
  }

  open(m: Manoeuvre, s: BodyState, w?: CollisionWorld): boolean {
    const b = s.body;
    const id = m.id;
    // A closed kite is opened only with a body's height of air under it.
    if (id === KITE || id === KITE_DIVE) return kiteOpen(b, this.env) && (b.glide !== 0 || !w || castWorld(w, b.x, b.y, b.z, 0, -1, 0, this.p.height, true) === 0);
    // Standing on the ground with its reserve full, holding is waiting for nothing: off it goes, for a place that stands still.
    if (id === HOLD) {
      const kind = (s as SuitState).kind;
      return !(b.grounded && b.jetSpent === 0 && kind !== GATE_CATCH && kind !== GATE_FLEE);
    }
    if (id < DASH || id >= HOLD) return true;
    if (b.grounded || (b.jetGear & JET_CUIRASS) === 0 || !jetReady(b)) return false;
    // Ready within the ticks it takes to press twice.
    if (b.jetRecovery > 4) return false;
    const env = this.env;
    if (id === UP) return b.jetSpent + env.costUp + 6 <= JET_CAPACITY;
    if (id === FIST) return (b.jetGear & JET_GLOVES) !== 0 && b.held === 0 && b.act === 0 && b.jetSpent + env.costFist + 6 <= JET_CAPACITY;
    return (b.jetGear & JET_GREAVES) !== 0 && (b.mflags & MF_NO_SPRINT) === 0 && b.jetSpent + env.costDash + 6 <= JET_CAPACITY;
  }

  alike(m: Manoeuvre, t: number, s: BodyState, passing: boolean): number {
    const id = m.id;
    // Past its own part, or its burst gone off, a manoeuvre seeks as the plain seek does; with no pass gate ahead the
    // line through a gate is its middle.
    if (id === CENTRE) return passing ? -1 : SEEK;
    if (id === HOLD || id === SEEK || id === KITE) return -1;
    if (id === KITE_DIVE) return t >= KITE_DIVE_TICKS ? KITE : -1;
    if (id >= DASH && id <= FIST) return t > 0 && s.fired ? SEEK : -1;
    const part = id === WIDE_L || id === WIDE_R ? WIDE_TICKS : id === CLIMB_UP ? CLIMB_TICKS : id === DROP ? DROP_TICKS : id === BRAKE ? BRAKE_TICKS : id === SLOW ? SLOW_TICKS : LEVEL_TICKS;
    return t >= part ? SEEK : -1;
  }

  begin(_m: Manoeuvre, s: BodyState): void {
    s.fired = false;
  }

  program(m: Manoeuvre, t: number, s: BodyState, aim: Aim, ref: Ref): void {
    ref.clear();
    const id = m.id;
    const st = s as SuitState;
    st.kind = aim.kind;
    st.ty = aim.ty;
    if (id === KITE || id === KITE_DIVE) {
      kite(s, aim, this.p, this.env.kite!, id === KITE_DIVE && t < KITE_DIVE_TICKS, ref);
      return;
    }
    if (id === HOLD) {
      hold(s.body, aim, this.p, this.env, ref);
      s.landing = false;
      return;
    }
    const env = this.env, tr = s.traits;
    // The pace it wishes, never past what the suit holds; not much under it either, as the jet burns by the second.
    const cruise = Math.min(env.hover, scaled(env.hover, tr.pace, 0.85, 1.2));
    const cap = id === SLOW && t < SLOW_TICKS ? env.lift : id === CLIMB_UP && t < CLIMB_TICKS ? env.lift : cruise;
    seek(s.body, aim, this.p, env, tr, cap, id !== CENTRE, ref);
    s.chasing = aim.kind === GATE_CATCH || aim.kind === GATE_FLEE;
    if (VIEW.ahead > 0 && aim.dist > VIEW.ahead) ref.look = Math.atan2(aim.tx - s.body.x, aim.tz - s.body.z);
    s.landing = ref.land;
    const b = s.body;
    if ((id === WIDE_L || id === WIDE_R) && t < WIDE_TICKS) turnRef(ref, id === WIDE_L ? WIDE_ANGLE : -WIDE_ANGLE);
    else if (id === CLIMB_UP && t < CLIMB_TICKS) ref.vy = env.climb;
    else if (id === DROP && t < DROP_TICKS) ref.vy = -SINK * 2;
    else if (id === LEVEL && t < LEVEL_TICKS) ref.vy = 0;
    else if (id === BRAKE && t < BRAKE_TICKS) {
      ref.vx = ref.vz = 0;
      ref.vy = 0;
    } else if (!s.fired && id >= DASH && id <= FIST) {
      if (id === UP) ref.burst = BURST_UP;
      else if (id === FIST) {
        ref.burst = BURST_FIST;
        const dx = aim.tx - b.x, dz = aim.tz - b.z, dy = aim.ty - (b.y + this.p.height * 0.5);
        ref.face = Math.atan2(dx, dz);
        ref.pitch = clamp(Math.atan2(dy, Math.sqrt(dx * dx + dz * dz)), -0.8, 0.8);
      } else {
        ref.burst = BURST_DASH;
        const l = Math.sqrt(ref.vx * ref.vx + ref.vz * ref.vz);
        let ux = l > 0.1 ? ref.vx / l : Math.sin(b.yaw * TO_RAD), uz = l > 0.1 ? ref.vz / l : Math.cos(b.yaw * TO_RAD);
        if (id !== DASH) {
          const a = id === DASH_L ? DASH_SIDE : -DASH_SIDE, c = Math.cos(a), sn = Math.sin(a);
          const rx = ux * c + uz * sn, rz = -ux * sn + uz * c;
          ux = rx;
          uz = rz;
        }
        ref.bx = ux;
        ref.bz = uz;
      }
    }
  }

  walk(w: CollisionWorld, s: BodyState, aim: Aim, ref: Ref): void {
    ref.clear();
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
    const left = JET_CAPACITY - b.jetSpent;
    if (left >= need * TICK_RATE) return false;
    return left <= descent(b.y - groundUnder(w.hf, b.x, b.z, this.p.radius), this.env) + DESCENT_SPARE;
  }

  needs(w: CollisionWorld, s: BodyState, need: number): number {
    const b = s.body;
    if (b.grounded) return need;
    return Math.max(need, (descent(b.y - groundUnder(w.hf, b.x, b.z, this.p.radius), this.env) + DESCENT_SPARE) / TICK_RATE);
  }

  rested(s: BodyState, need: number): boolean {
    const b = s.body;
    return b.grounded && (b.jetSpent === 0 || JET_CAPACITY - b.jetSpent >= REST.share * need * TICK_RATE + DESCENT_SPARE * 2);
  }

  price(from: BodyState, to: BodyState, need: number): number {
    const spent = to.body.jetSpent - from.body.jetSpent, price = reservePrice(from.body, need);
    // A burst gone off is dearer to a pilot slow to use one and cheaper to an eager one, by what a burst costs.
    const burst = to.fired && !from.fired ? this.env.costUp * price * (scaled(1, from.traits.eagerness, 2.2, 0.35) - 1) + (to.chasing ? 0 : BURST.price) : 0;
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

/** Reserve ticks a lift takes to climb `s` back to the lower of its aim's height and `o`'s: what sinking under it has cost. */
function owed(s: BodyState, o: BodyState, p: MoveParams, env: SuitEnvelope): number {
  const a = s as SuitState, b = o as SuitState;
  if (!(a.ty === a.ty) || !(b.ty === b.ty) || a.kind === GATE_LAND || b.kind === GATE_LAND) return 0;
  const under = Math.min(a.ty, b.ty) - (s.body.y + p.height * 0.5);
  return under > 0 ? (under / env.climb) * TICK_RATE : 0;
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
/** Reserve ticks kept beyond what a descent takes before it comes down to fill up. */
const DESCENT_SPARE = 20;

/** Reserve ticks a descent from `h` metres takes: a free fall, then the jet braking it to a stop above the ground. */
export function descent(h: number, env: SuitEnvelope): number {
  if (!(h > 0.5)) return 0;
  // Falling at gravity and braking at the jet's vertical rate meet at a speed of sqrt(h / (1/2g + 1/2a)).
  const v = Math.sqrt(h / (1 / (2 * env.gravity) + 1 / (2 * env.vertical)));
  return Math.ceil(v / (env.vertical * TICK_DT));
}

/** Seconds one tick of the reserve is worth with `need` seconds of the course left: little while it is plenty, a tick's flight once it is short. */
export function reservePrice(b: Body, need: number): number {
  const left = Math.max(1, JET_CAPACITY - b.jetSpent);
  const share = (need * TICK_RATE) / left;
  // Cheap while the reserve is twice what is left to fly; a tick's flight as the two meet; more again past it.
  const tight = clamp((share - 0.4) / 0.6, 0, 1);
  return 0.002 + (TICK_DT - 0.002) * tight * tight + 0.03 * clamp(share - 1, 0, 3);
}

/** After a step with `buttons`: what is held, whether the burst asked for went off, and the speed of anything struck. */
export function suitAfter(s: BodyState, env: SuitEnvelope, buttons: number, vy0: number, grounded0: boolean): number {
  const b = s.body;
  s.buttons = buttons;
  if (b.jetRecovery === env.recovery && b.jetThrust >= JET_UP) s.fired = true;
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
    const tight = JET_CAPACITY - b.jetSpent < descent(over, env) + 2 * DESCENT_SPARE;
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

/** Vertical speed after a tick in jet mode `m` from `vy`. */
function nextVy(m: number, vy: number, env: SuitEnvelope): number {
  if (m === FALL) return vy - env.gravity * TICK_DT;
  const target = m === HOVER ? 0 : env.climb, most = env.vertical * TICK_DT;
  return vy + clamp(target - vy, -most, most);
}

/** The keys toward `ref` this tick. */
export function suitReflex(s: BodyState, ref: Ref, fair: Fair, p: MoveParams, env: SuitEnvelope, keys: BodyKeys): void {
  const b = s.body;
  const asked = ref.burst === KITE_TRIM || ref.burst === KITE_DIVING;
  // A kite asked for is flown open, or opened now where a press of crouch will open it; else the jet flies on.
  if (asked && env.kite && (b.glide !== 0 || (kiteOpen(b, env) && (b.glideKeys & GLIDE_KEY_CROUCH) === 0))) {
    kiteReflex(s, ref, fair, env.kite, keys);
    return;
  }
  const burst = asked ? 0 : ref.burst;
  // The view: toward where it is asked to face, or the way it is asked to go, no faster than fairness allows.
  const level = Math.sqrt(ref.vx * ref.vx + ref.vz * ref.vz), moving = Math.sqrt(b.vx * b.vx + b.vz * b.vz);
  // The view looks the way the body goes, as a player watching ahead does: the stick steers the velocity, not the view.
  const face = ref.face === ref.face ? ref.face : ref.look === ref.look ? ref.look : VIEW.along > 0 && moving > VIEW.along ? Math.atan2(b.vx, b.vz) : level > 0.5 ? Math.atan2(ref.vx, ref.vz) : b.yaw * TO_RAD;
  let turn = wrap(Math.round(face * YAW) - b.yaw);
  const aiming = ref.face === ref.face;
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
  let pitch = Math.round(clamp(ref.pitch, -1.5, 1.5) * YAW) - s.pitch;
  if (fair.turn > 0) pitch = clamp(pitch, -fair.turn, fair.turn);
  keys.pitch = s.pitch = s.pitch + pitch;
  const a = yaw * TO_RAD, sn = Math.sin(a), cs = Math.cos(a);

  const held = s.buttons;
  const jumpHeld = (held & BTN_JUMP) !== 0, sprintHeld = (held & BTN_SPRINT) !== 0;
  const ready = jetReady(b);
  const jet = ready && b.jetSpent < JET_CAPACITY;
  const greaves = (b.jetGear & JET_GREAVES) !== 0 && (b.mflags & MF_NO_SPRINT) === 0;
  const recovered = b.jetRecovery <= 1;
  // A second press now would be a burst the suit would give.
  const upLive = ready && !b.grounded && b.jetJumpTap > 0 && recovered && b.jetSpent + env.costUp <= JET_CAPACITY;
  const dashLive = ready && !b.grounded && greaves && b.jetSprintTap > 0 && recovered && b.jetSpent + env.costDash <= JET_CAPACITY;
  const canRun = (b.mflags & MF_WINDED) === 0 && b.stamina > 0;

  let buttons = 0;
  let dashing = false;
  let wantMove = true;
  let mode = -1;

  if (b.grounded) {
    // On the ground: up into the air for anything but staying down; on foot, at a run.
    const stay = ref.land || ref.ground || (ref.vy <= 0.2 && level < 0.5);
    if (!stay && ready) buttons = BTN_JUMP;
    else if (ref.ground && level > 0.5 && canRun) buttons = BTN_SPRINT;
    mode = FALL;
  } else if (burst !== 0 && jet && recovered) {
    const r = burstKeys(s, ref, env, greaves, yaw);
    if (r >= 0) {
      buttons = r;
      dashing = ref.burst === BURST_DASH && (r & BTN_SPRINT) !== 0 && !sprintHeld;
      mode = -2;
    }
  }

  if (mode === -1) {
    // Which jet mode brings the vertical speed nearest the one wanted, with the level speed it allows.
    const now = jumpHeld ? (sprintHeld ? HOVER : LIFT) : FALL;
    const fallCap = canRun ? p.walkSpeed * (b.speedQ / 1000) * p.sprintMul * (greaves ? JET_STRIDE : 1) : p.walkSpeed * (b.speedQ / 1000);
    let best = -1, bestJ = Infinity;
    for (let m = FALL; m <= HOVER; m++) {
      if (m !== FALL && !jet) continue;
      // Engaging the jet from a fall is a press of jump: not where it would be a burst, unless the fall is a danger.
      if (m !== FALL && !jumpHeld && upLive && b.vy > -6) continue;
      const cap = m === HOVER ? (greaves ? env.hover : env.hoverBare) : m === LIFT ? env.lift : fallCap;
      const acc = (m === FALL ? p.accelAir : env.accel) * TICK_DT;
      const vy = nextVy(m, b.vy, env);
      // Level velocity after the tick toward the reference clipped to the mode's pace.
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
      const j = (vy - ref.vy) * (vy - ref.vy) + 0.5 * (ex * ex + ez * ez) + (m !== now ? SWITCH : 0);
      if (j < bestJ) {
        bestJ = j;
        best = m;
      }
    }
    mode = best;
    // A kite carried brakes a fall the jet cannot take up without a burst: opened for a tick, then folded into the jet.
    if (mode !== FALL && !jumpHeld && upLive && env.kite && kiteOpen(b, env) && (b.glideKeys & GLIDE_KEY_CROUCH) === 0) {
      buttons = BTN_CROUCH;
      mode = -3;
    } else if (mode === HOVER) buttons = BTN_JUMP | BTN_SPRINT;
    else if (mode === LIFT) buttons = BTN_JUMP;
    else buttons = level > 0.5 && canRun ? BTN_SPRINT : 0;
    // A press of sprint so soon after the last would be a dash: pressed with the stick let go it is not, as the suit
    // dashes only while moving. In a fall it simply stays let go.
    if ((buttons & BTN_SPRINT) !== 0 && !sprintHeld && dashLive) {
      if (mode === HOVER) wantMove = false;
      else buttons &= ~BTN_SPRINT;
    }
  }
  // A melee press is let go the tick after.
  if ((held & BTN_MELEE) !== 0) buttons &= ~BTN_MELEE;
  // An open kite not asked for is folded: by the press of jump the jet answers, or of crouch where jump is held or not wanted.
  if (b.glide !== 0) {
    const jumpWas = (b.glideKeys & GLIDE_KEY_JUMP) !== 0, crouchWas = (b.glideKeys & GLIDE_KEY_CROUCH) !== 0;
    if ((buttons & BTN_JUMP) === 0 || jumpWas) {
      if (!crouchWas) buttons |= BTN_CROUCH;
      else buttons &= ~BTN_JUMP;
    }
  }

  // The level velocity wanted, as stick in the frame of the view: the step wishes speed times the stick.
  const speedOf = (buttons & BTN_JUMP) !== 0 && jet && !b.grounded
    ? ((buttons & BTN_SPRINT) !== 0 ? (greaves ? env.hover : env.hoverBare) : env.lift)
    : (buttons & BTN_SPRINT) !== 0 && canRun ? p.walkSpeed * (b.speedQ / 1000) * p.sprintMul * (greaves ? JET_STRIDE : 1) : p.walkSpeed * (b.speedQ / 1000);
  if (!wantMove) {
    keys.moveX = keys.moveZ = 0;
  } else {
    // A dash goes the way of the stick at full: the stick is the burst's way, pushed all the way.
    const mx = dashing ? ref.bx : ref.vx, mz = dashing ? ref.bz : ref.vz;
    const scale = dashing ? 1 / Math.max(1e-6, Math.sqrt(mx * mx + mz * mz)) : 1 / Math.max(speedOf, 1e-6);
    const fz = (sn * mx + cs * mz) * scale, fx = (-cs * mx + sn * mz) * scale;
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

/**
 * The buttons that work toward the burst `ref` asks for this tick, or -1 where none is to be pressed now. The second press
 * of a pair goes in only where the suit will answer it.
 */
function burstKeys(s: BodyState, ref: Ref, env: SuitEnvelope, greaves: boolean, yaw: number): number {
  const b = s.body, held = s.buttons;
  const jumpHeld = (held & BTN_JUMP) !== 0, sprintHeld = (held & BTN_SPRINT) !== 0;
  if (ref.burst === BURST_UP) {
    if (b.jetSpent + env.costUp > JET_CAPACITY) return -1;
    // Let go, press, let go, press: the second press within the tap window is the burst.
    if (jumpHeld) return held & BTN_SPRINT;
    return BTN_JUMP | (held & BTN_SPRINT);
  }
  if (ref.burst === BURST_FIST) {
    if ((b.jetGear & JET_GLOVES) === 0 || b.held !== 0 || b.act !== 0 || b.jetSpent + env.costFist > JET_CAPACITY) return -1;
    // Jump stays as it is held: pressing it again so soon after the last would be a burst up, not this one.
    const jump = held & BTN_JUMP;
    if ((held & BTN_MELEE) !== 0) return jump | BTN_SPRINT;
    const face = Math.round(ref.face * YAW);
    if (Math.abs(wrap(face - yaw)) > 400) return -1;
    return jump | BTN_SPRINT | BTN_MELEE;
  }
  if (!greaves || b.jetSpent + env.costDash > JET_CAPACITY) return -1;
  if (sprintHeld) return held & BTN_JUMP;
  return (held & BTN_JUMP) | BTN_SPRINT;
}
