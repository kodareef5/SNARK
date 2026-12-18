// One tick of a heavy flyer with moves (CreatureGroundActions.soar, planning/workstreams/griffin.md), on the server and
// in a rider's prediction alike. soar.ts says what each act and each number of its body means.
//
// On the ground it walks by the walking step. Jump held takes it off: it runs by its take-off clip's travel, its feet on
// the ground, and leaves it on that clip's tick. In the air its facing follows the look and its path follows its facing,
// no faster than `steer`, so it banks wide. With no way given it coasts. Jump let go, it sinks and alights by its
// landing clip's travel. Sprinting with the look steep it stoops.

import type { CreatureAttackDef, CreatureGroundActions, SoarDef, TravelDef } from "../content/defs.ts";
import { TICK_RATE, WORLD_MAX_Y } from "../coords.ts";
import { TAU, detAtan2, detCos, detSin } from "../math/scalar.ts";
import { groundUnder, type CollisionWorld } from "../world/collide.ts";
import { BTN_BRAKE, BTN_JUMP, BTN_PRIMARY, BTN_SECONDARY, BTN_SPRINT, MF_NO_JUMP, MF_NO_SPRINT, MF_OUT, MF_ROOTED, MF_WINDED, MODE_FLYER, MODE_SWIM, MODE_WALK, STAMINA_UNITS, SWIM_ENTER, clearStepOut, flyThrough, flyerSetDown, stepBody, stepOut, swimDepth, type Body, type MoveParams } from "./character.ts";
import { begin, spend } from "./creature-actions.ts";
import { BEAK_HIGH, BEAK_LOW, BEAK_MID, BTN_POUNCE, SOAR, SOAR_FLAP, SOAR_GLIDE, SOAR_SINK } from "./soar.ts";
import { STANCE_STAND } from "./stance.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_NONE, ACT_RELOAD, ACT_SWING } from "./weapon.ts";

const RAD = TAU / 65536;
const DEG = TAU / 360;
/** Below this share of its flying speed it hovers: its velocity goes straight to the one wished. */
const HOVERS = 0.5;
/** Metres a second over the ground at most as it begins to alight. Faster, it comes down as a drop. */
const ALIGHT_SPEED = 4;
/** Sinking, it slows from this many times its height over the ground, and no slower than SINK_LEAST metres a second. */
const SINK_EASE = 1.5;
const SINK_LEAST = 1.5;
/** Below the line it hovers at over water, it rises at this many times its depth under it a second. */
const RISE_EASE = 3;
/** Within this many metres of that line it is hovering, not sinking. */
const HOVER_NEAR = 0.15;
/** Alighting, it sets down once it is this near the ground, metres. */
const SET_DOWN = 0.02;
/** A stoop meets the ground as a slam only when it comes down steeper than this share of its speed. */
const SLAM_STEEP = 0.5;
/** Wait for actual terrain contact. The walking probe can accept a mount still several cm aloft. */
const SLAM_CONTACT = 0.005;
// A spread wing converts altitude back to speed more efficiently than it spends speed climbing.
// The fast pitch response is confined to tucks and pull-outs, leaving the mount's wide horizontal turn intact.
const CLIMB_COST = 0.39;
const TUCK_TURN = 2.35;
const PULL_OUT = 2.4;
const SKIM_HEIGHT = 0.24;
const FLARE_TIME = 0.32;
/** Metres a second squared a take-off begun at a run loses its speed by, down to its clip's own. */
const TAKE_OFF_SLOW = 10;
/** A pounce that has fallen this fast found no ground where it meant to land: it is over. */
const POUNCE_LOST = 6;

type Paced = { -readonly [K in keyof MoveParams]: MoveParams[K] };
/** How it moves on the ground by `p`: walking, in a beak strike, planted, at a clip's pace, and in a pounce's leap. */
interface Moves { ground: MoveParams; action: MoveParams; planted: MoveParams; paced: Paced; leap: MoveParams }
const made = new WeakMap<MoveParams, Moves>();

function movesOf(p: MoveParams, c: CreatureGroundActions): Moves {
  let m = made.get(p);
  if (!m) {
    const ground = { ...p, flies: false };
    const action = { ...ground, staminaRegen: 0, staminaSprint: 0, staminaWalk: 0, sprintMul: 1, jumpSpeed: 0 };
    const q = c.pounce, air = q ? (q.touch - q.leaves) / TICK_RATE : 1;
    // A leap that rises `up` and comes down in its clip's ticks, its wings spread, falls slower than a body does.
    m = { ground, action, planted: { ...action, walkSpeed: 0, accelGround: 30 }, paced: { ...action, accelGround: 1000 }, leap: { ...action, walkSpeed: 0, accelAir: 0, gravity: q ? (8 * q.up) / (air * air) : p.gravity } };
    made.set(p, m);
  }
  return m;
}

/** A travel list's metres at `tick`. */
function at(list: readonly number[], every: number, tick: number): number {
  const f = tick / every, i = Math.floor(f), last = list.length - 1;
  return i >= last ? list[last]! : list[i]! + (list[i + 1]! - list[i]!) * (f - i);
}

/** Metres a second forward a clip's travel gives at `tick`. */
function forwardAt(t: TravelDef, tick: number, dt: number): number {
  return (at(t.forward, t.every, tick) - at(t.forward, t.every, tick - 1)) / dt;
}

function finish(b: Body): void {
  b.act = ACT_NONE;
  b.actTicks = 0;
  b.creaturePower = 0;
}

/**
 * On the ground from flight: the end of its landing clip plays from the touchdown. `drop` says it did not alight,
 * which its pose comes into from what it did (creatureMode 1). `power` is a slam's.
 */
function landed(b: Body, s: SoarDef, drop: boolean, power = 0): void {
  b.act = ACT_COOL;
  b.actTicks = s.alight.touch;
  b.creatureMode = drop ? 1 : 0;
  b.creaturePower = power;
  b.vx = b.vz = 0;
}

/** Walks it along its facing at `speed` metres a second, whatever its speed stat. */
function pace(w: CollisionWorld, b: Body, pitch: number, speed: number, m: Moves, dt: number): void {
  const q = b.speedQ;
  m.paced.walkSpeed = speed > 0 ? speed : 0;
  b.speedQ = 1000;
  stepBody(w, b, 0, speed > 0 ? 127 : 0, b.yaw, pitch, 0, m.paced, dt);
  b.speedQ = q;
}

/** The share of the way from `low` to `high` that `v` is, 1 to 255: a blow's power. */
function powerOf(v: number, low: number, high: number): number {
  const k = high > low ? (v - low) / (high - low) : 1;
  return Math.max(1, Math.round(255 * (k < 0 ? 0 : k > 1 ? 1 : k)));
}

export function stepSoar(w: CollisionWorld, b: Body, mx: number, mz: number, yaw: number, pitch: number, buttons: number, pressed: number, p: MoveParams, c: CreatureGroundActions, dt: number, paid: boolean, quiet: boolean): void {
  const s = c.soar!, m = movesOf(p, c), flags = b.mflags;
  if (b.creatureCooldown > 0) b.creatureCooldown--;
  if (quiet) mx = mz = buttons = pressed = 0;
  // One that hovers over water takes wing from it as soon as it can.
  if (s.hovers !== undefined && b.mode === MODE_SWIM && (flags & (MF_OUT | MF_ROOTED | MF_NO_JUMP | MF_WINDED)) === 0) buttons |= BTN_JUMP;
  if (b.mode === MODE_FLYER) return aloft(w, b, mx, mz, yaw, pitch, buttons, pressed, p, c, s, m, dt, paid);
  // Out cold, caught or in water it has no moves: it lies, falls or floats as any flyer does.
  if (b.mode !== MODE_WALK || (flags & (MF_OUT | MF_ROOTED)) !== 0 || b.stance !== STANCE_STAND) return plain(w, b, mx, mz, yaw, pitch, buttons, p, dt);
  const act = b.act;
  if (act !== ACT_NONE) b.actTicks++;
  const t = b.actTicks;
  if (act === ACT_DRAW && c.pounce) return pounce(w, b, pitch, c, m, dt);
  // Off a ledge, it falls until its jump is held.
  if (!b.grounded) return plain(w, b, mx, mz, yaw, pitch, buttons, p, dt);
  const walk = buttons & ~(BTN_JUMP | BTN_POUNCE | BTN_BRAKE);
  if (act === ACT_DRAW && s.breath) {
    if (s.breath.element === "fire" && t === s.breath.release - 1) b.creatureSide = (buttons & BTN_SECONDARY) ? 1 : 0;
    if (t >= s.breath.ticks) finish(b);
    stepBody(w, b, mx, mz, yaw, pitch, walk & ~BTN_SPRINT, m.action, dt);
    return;
  }
  if (act === ACT_SWING) {
    if (t >= c.primary!.ticks) finish(b);
    stepBody(w, b, mx, mz, yaw, pitch, walk & ~BTN_SPRINT, m.action, dt);
    return;
  }
  if (act === ACT_RELOAD) {
    if (t >= c.secondary!.ticks) finish(b);
    stepBody(w, b, 0, 0, b.yaw, pitch, 0, m.planted, dt);
    return;
  }
  if (act === ACT_COOL) {
    if (t >= s.alight.ticks) finish(b);
    pace(w, b, pitch, forwardAt(s.alight.travel, t, dt), m, dt);
    return;
  }
  if (act !== ACT_NONE) finish(b);
  if ((buttons & BTN_JUMP) !== 0 && (flags & (MF_NO_JUMP | MF_WINDED)) === 0) {
    stepBody(w, b, mx, mz, yaw, pitch, walk & ~BTN_SPRINT, m.action, dt);
    if (b.grounded && b.mode === MODE_WALK) {
      b.mode = MODE_FLYER;
      b.grounded = false;
      b.creatureMode = SOAR_FLAP;
      begin(b, ACT_EQUIP);
      stepOut.tookOff = true;
    }
    return;
  }
  const q = c.pounce;
  if (s.breath && (pressed & BTN_SECONDARY) && !b.creatureCooldown && spend(b, s.breath.stamina, paid)) {
    begin(b, ACT_DRAW);
    b.creatureSide = 0;
    b.creatureCooldown = s.breath.cooldown;
  } else if (q && (pressed & BTN_POUNCE) !== 0 && b.creatureCooldown === 0 && spend(b, q.stamina, paid)) {
    begin(b, ACT_DRAW);
    b.creatureCooldown = q.cooldown;
  } else if (c.secondary && (pressed & (s.breath ? BTN_POUNCE : BTN_SECONDARY)) !== 0 && spend(b, c.secondary.stamina, paid)) {
    begin(b, ACT_RELOAD);
    b.creatureSide ^= 1;
  } else if (c.primary && (buttons & BTN_PRIMARY) !== 0 && spend(b, c.primary.stamina, paid)) {
    const h = c.primary.heights, look = pitch / DEG * RAD;
    begin(b, ACT_SWING);
    b.creatureMode = h && look > h.above ? BEAK_HIGH : h && look < h.below ? BEAK_LOW : BEAK_MID;
  }
  stepBody(w, b, mx, mz, yaw, pitch, walk, m.ground, dt);
}

/** With no act: the walking, falling or swimming step of any flyer, which takes wing from the air or the water by its jump. */
function plain(w: CollisionWorld, b: Body, mx: number, mz: number, yaw: number, pitch: number, buttons: number, p: MoveParams, dt: number): void {
  finish(b);
  stepBody(w, b, mx, mz, yaw, pitch, buttons & ~(BTN_POUNCE | BTN_BRAKE), p, dt);
  if (b.mode === MODE_FLYER) b.creatureMode = SOAR_FLAP;
}

/** The pounce: it crouches, leaps along its facing on an arc the step makes, and recovers where it lands. */
function pounce(w: CollisionWorld, b: Body, pitch: number, c: CreatureGroundActions, m: Moves, dt: number): void {
  // Over a fall it waits on the tick before its blow, so the blow comes once, as it lands.
  const q = c.pounce!, t = b.actTicks, wait = Math.min(q.touch, q.attack.lands) - 1;
  if (t < q.leaves || (t >= q.touch && b.grounded)) {
    if (t >= q.ticks) finish(b);
    stepBody(w, b, 0, 0, b.yaw, pitch, 0, m.planted, dt);
    return;
  }
  if (t === q.leaves) {
    const a = b.yaw * RAD, v = (q.forward * TICK_RATE) / (q.touch - q.leaves);
    b.vx = Math.fround(detSin(a) * v);
    b.vz = Math.fround(detCos(a) * v);
    b.vy = Math.fround(Math.sqrt(2 * m.leap.gravity * q.up));
    b.grounded = false;
  }
  stepBody(w, b, 0, 0, b.yaw, pitch, 0, m.leap, dt);
  if (b.mode !== MODE_WALK) finish(b);
  // Its clip comes down where the ground is: sooner on a rise, and it waits in the air over a fall.
  else if (b.grounded) b.actTicks = Math.max(b.actTicks, q.touch);
  else if (b.actTicks >= wait) {
    b.actTicks = wait;
    if (b.vy < -POUNCE_LOST) finish(b);
  }
}

/** Flying or hovering costs stamina, and none comes back. */
function spendFlight(b: Body, p: MoveParams, sprint: boolean): void {
  const cap = b.staminaMax * STAMINA_UNITS;
  let stamina = (b.stamina > cap ? cap : b.stamina) - (sprint ? p.staminaFlySprint : p.staminaFly);
  if (stamina <= 0) {
    stamina = 0;
    b.mflags |= MF_WINDED;
  }
  b.stamina = stamina;
  b.regenWait = p.regenWaitTicks;
}

function aloft(w: CollisionWorld, b: Body, mx: number, mz: number, yaw: number, pitch: number, buttons: number, pressed: number, p: MoveParams, c: CreatureGroundActions, s: SoarDef, m: Moves, dt: number, paid: boolean): void {
  const flags = b.mflags, hf = w.hf;
  // Knocked out or caught by a bola, it stops flying and falls as a walker does.
  if ((flags & MF_OUT) !== 0 || (flags & (MF_ROOTED | MF_NO_JUMP)) === MF_ROOTED) {
    finish(b);
    b.mode = MODE_WALK;
    b.creatureMode = 0;
    stepBody(w, b, 0, 0, b.yaw, pitch, 0, m.ground, dt);
    return;
  }
  clearStepOut();
  const turn = ((yaw - b.yaw + 32768) & 0xffff) - 32768, rate = p.flyTurnRate;
  b.yaw = (b.yaw + (turn > rate ? rate : turn < -rate ? -rate : turn)) & 0xffff;
  b.grounded = false;
  b.stance = STANCE_STAND;
  let act = b.act;
  if (act !== ACT_NONE) b.actTicks++;
  const t = b.actTicks, a = b.yaw * RAD, sy = detSin(a), cy = detCos(a);
  if (act === ACT_DRAW && s.breath?.element === "fire" && t === s.breath.release - 1) b.creatureSide = (buttons & BTN_SECONDARY) ? 1 : 0;
  if (act === ACT_EQUIP) {
    // The take-off: along its facing by its clip's travel, on the ground until its feet leave it.
    // What speed it came in with it loses by TAKE_OFF_SLOW, and no sooner.
    const k = s.takeOff, tr = k.travel, f = Math.max(forwardAt(tr, t, dt), b.vx * sy + b.vz * cy - TAKE_OFF_SLOW * dt);
    spendFlight(b, p, false);
    flyThrough(w, b, sy * f, (at(tr.up, tr.every, t) - at(tr.up, tr.every, t - 1)) / dt, cy * f, p, dt, 0);
    if (t <= k.lifts) {
      const g = groundUnder(hf, b.x, b.z, p.radius);
      if (b.y > g && b.y - g <= p.stepDown + 0.2) b.y = Math.fround(g);
    }
    if (t >= k.ticks) finish(b);
    return;
  }
  if (act === ACT_COOL && b.creatureMode === SOAR_SINK) {
    // Alighting: down the height that is left by its clip's travel, so it meets the ground on the touchdown's tick, or
    // on the tick that travel would leave it within SET_DOWN of the ground: it sets down on the ground, not over it.
    const k = s.alight, tr = k.travel, before = at(tr.up, tr.every, t - 1), now = at(tr.up, tr.every, t);
    const h = b.y - groundUnder(hf, b.x, b.z, p.radius), f = forwardAt(tr, t, dt);
    spendFlight(b, p, false);
    flyThrough(w, b, sy * f, -(t < k.touch && before > 0 && (h * now) / before > SET_DOWN ? (h * (before - now)) / before : h) / dt, cy * f, p, dt, swimDepth(p));
    if (now <= 0 || t >= k.touch || b.y - groundUnder(hf, b.x, b.z, p.radius) <= SET_DOWN) {
      if (!flyerSetDown(w, b, p)) {
        if (t >= k.touch) finish(b);
      } else if (b.mode === MODE_WALK) landed(b, s, false);
      else finish(b);
    }
    return;
  }
  const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
  const base = p.flySpeed * (b.speedQ / 1000), top = base * p.flySprintMul, st = s.stoop;
  const e = pitch * RAD, sp = detSin(e), cp = detCos(e);
  const down = (buttons & BTN_JUMP) === 0 || (flags & (MF_WINDED | MF_NO_JUMP)) !== 0;
  // The stoop: begun sprinting with the look steep, and over when the look comes up, the sprint is let go or it strikes.
  const may = !down && mz > 0 && (buttons & (BTN_SPRINT | BTN_BRAKE)) === BTN_SPRINT && (flags & MF_NO_SPRINT) === 0;
  if (act === ACT_HOLD && !(may && -sp >= detSin(st.exit * DEG))) {
    begin(b, (act = ACT_COOL));
    b.creatureMode = SOAR_GLIDE;
  } else if (act === ACT_NONE && may && -sp >= detSin(st.enter * DEG) && speed >= base * HOVERS) begin(b, (act = ACT_HOLD));
  else if ((act === ACT_COOL && (down || t >= st.ticks - st.open)) || (act === ACT_SWING && t >= s.rake.ticks - (b.creatureSide ? s.swoop.from : 0)) ||
    (act === ACT_DRAW && (down || !s.breath || t >= s.breath.ticks)) ||
    (act === ACT_RELOAD && (down || !s.whip || t >= s.whip.ticks))) {
    finish(b);
    act = ACT_NONE;
  }
  // A long stoop's ticks go round the part of its clip that holds the wings folded, to and fro: a body's act ticks are a byte.
  else if (act === ACT_HOLD && t >= st.fold + 2 * (st.open - st.fold)) b.actTicks = t - 2 * (st.open - st.fold);
  // Its rake, and from a stoop or its pull-out the same blow with the speed it carried.
  const free = !down && act !== ACT_SWING && act !== ACT_DRAW && act !== ACT_RELOAD;
  if (free && s.breath && (pressed & BTN_SECONDARY) && !b.creatureCooldown && spend(b, s.breath.stamina, paid)) {
    begin(b, (act = ACT_DRAW));
    b.creatureSide = 0;
    b.creatureCooldown = s.breath.cooldown;
  } else if (free && s.whip && (pressed & BTN_POUNCE) && spend(b, s.whip.stamina, paid)) {
    begin(b, (act = ACT_RELOAD));
    b.creatureSide = 0;
  } else if (free && (buttons & BTN_PRIMARY) !== 0) {
    const swoop = act !== ACT_NONE || speed > top * 1.1;
    if (spend(b, swoop ? s.swoop.stamina : s.rake.stamina, paid)) {
      begin(b, (act = ACT_SWING));
      b.creatureSide = swoop ? 1 : 0;
      b.creaturePower = swoop ? powerOf(speed, top, st.top) : 0;
    }
  }
  const stooping = act === ACT_HOLD;
  const slicing = act === ACT_SWING && b.creatureSide !== 0;
  const braking = (buttons & BTN_BRAKE) !== 0;
  const carried = speed > top || act === ACT_COOL || slicing;
  // A dive with the wings out needs no sprint key. It earns speed only as the body descends.
  const falling = Math.max(0, -b.vy / Math.max(speed, 0.5));
  const surf = !down && !braking && (flags & (MF_ROOTED | MF_NO_SPRINT)) === 0 &&
    (mz > 0 || (mz === 0 && mx === 0)) && speed >= base * HOVERS &&
    -sp >= detSin(st.enter * DEG) && (slicing || falling > 0.05);
  const climbLoss = st.pull * CLIMB_COST * Math.max(0, sp);
  const sprint = !down && !stooping && mz > 0 && (buttons & BTN_SPRINT) !== 0 && (flags & (MF_NO_SPRINT | MF_ROOTED | MF_WINDED)) === 0 && b.stamina > 0;
  spendFlight(b, p, sprint);
  // The velocity it wishes. Hovering, its own goes straight to it. Flying, its path comes round to that way by `steer`
  // at most, and its speed goes to `target` by what it gains and loses.
  const line = s.hovers === undefined ? -Infinity : hoverLine(w, b, p, s.hovers);
  let wx = 0, wy = 0, wz = 0, hover = p.accelFly, gain = p.accelFly, lose = p.accelFly, target = -1, phase = SOAR_FLAP, straight = true;
  if (down) {
    phase = SOAR_SINK;
    const h = b.y - Math.max(groundUnder(hf, b.x, b.z, p.radius), line);
    wy = h < 0 ? Math.min(s.alight.sink, -h * RISE_EASE) : -Math.max(SINK_LEAST, Math.min(s.alight.sink, h * SINK_EASE));
    // At its line over water it hovers there, its wings beating.
    if (line > -Infinity && h < HOVER_NEAR) phase = SOAR_FLAP;
  } else if (stooping || surf) {
    // A committed sprint can tuck. A spread wing or a rake continues to dive without a second take-off.
    if (!stooping) phase = SOAR_GLIDE;
    straight = false;
    wx = sy * cp;
    wy = sp;
    wz = cy * cp;
    target = st.top;
    gain = st.pull * Math.min(-sp, falling) + (stooping && speed < top ? p.accelFly : 0);
  } else if ((buttons & BTN_BRAKE) !== 0) hover = s.brake;
  else if (mz > 0 && (flags & MF_ROOTED) === 0) {
    const v = base * (sprint ? p.flySprintMul : 1) * (mz >= 127 ? 1 : mz / 127), side = (s.strafe * mx) / 127;
    wx = sy * cp * v - cy * side;
    wy = sp * v;
    wz = cy * cp * v + sy * side;
    straight = speed < base * HOVERS;
    // What a stoop gave it past its flying sprint it keeps for some seconds.
    if (speed > top) {
      phase = SOAR_GLIDE;
      lose = st.keep + climbLoss;
    }
  } else if (mx === 0 && mz === 0 && speed > base * HOVERS) {
    // Coasting on spread wings along its look, sinking: a look down gains up to its sprint, level or up it slows.
    phase = SOAR_GLIDE;
    straight = false;
    const pull = st.pull * Math.min(Math.max(0, -sp), falling) - s.glide.slow - climbLoss;
    wx = sy * cp * speed;
    wy = sp * speed - s.glide.sink;
    wz = cy * cp * speed;
    target = pull > 0 ? top : 0;
    gain = pull;
    lose = pull > 0 ? st.keep : -pull;
  } else if ((flags & MF_ROOTED) === 0) {
    const back = mz < 0 ? (s.strafe * mz) / 127 : 0, side = (s.strafe * mx) / 127;
    wx = sy * back - cy * side;
    wz = cy * back + sy * side;
  }
  let vx = b.vx, vy = b.vy, vz = b.vz;
  const wish = Math.sqrt(wx * wx + wy * wy + wz * wz);
  if (straight || speed < 0.5 || wish < 1e-6) {
    let dx = wx - vx, dy = wy - vy, dz = wz - vz;
    const d2 = dx * dx + dy * dy + dz * dz, most = hover * dt;
    if (d2 > most * most) {
      const k = most / Math.sqrt(d2);
      dx *= k;
      dy *= k;
      dz *= k;
    }
    vx += dx;
    vy += dy;
    vz += dz;
  } else {
    let dx = vx / speed, dy = vy / speed, dz = vz / speed;
    const ux = wx / wish, uy = wy / wish, uz = wz / wish, dot = dx * ux + dy * uy + dz * uz;
    let px = ux - dot * dx, py = uy - dot * dy, pz = uz - dot * dz;
    let across = Math.sqrt(px * px + py * py + pz * pz);
    // Only the vertical component of the desired turn gets extra authority.
    const pitchRate = stooping && uy < dy ? TUCK_TURN : !down && carried && uy > dy ? PULL_OUT : 1;
    const vertical = Math.min(1, Math.abs(uy - dy) / (across || 1));
    const most = s.steer * DEG * dt * (1 + (pitchRate - 1) * vertical);
    if (detAtan2(across, dot) <= most) {
      dx = ux;
      dy = uy;
      dz = uz;
    } else {
      // Wished dead astern, it comes round level.
      if (across < 1e-6) {
        px = -dz;
        py = 0;
        pz = dx;
        across = Math.sqrt(px * px + pz * pz) || 1;
      }
      const cs = detCos(most), sn = detSin(most) / across;
      dx = dx * cs + px * sn;
      dy = dy * cs + py * sn;
      dz = dz * cs + pz * sn;
    }
    const to = target < 0 ? wish : target;
    const v = speed < to ? Math.min(to, speed + gain * dt) : Math.max(to, speed - lose * dt);
    vx = dx * v;
    vy = dy * v;
    vz = dz * v;
  }
  // An intentional steep stoop can still slam. Once the rider opens the wings or commits to the
  // talon sweep, bend the descent toward level before ground contact would erase vertical speed.
  if (!down && !braking && !stooping && vy < 0 && (carried || surf || act === ACT_SWING)) {
    const ground = groundUnder(hf, b.x, b.z, p.radius);
    const clearance = b.y - Math.max(ground, hf.waterTop(b.x, b.y, b.z)) - SKIM_HEIGHT;
    const sink = Math.max(0, clearance / FLARE_TIME);
    if (-vy > sink) {
      const flat = Math.sqrt(vx * vx + vz * vz);
      const forward = Math.sqrt(Math.max(0, vx * vx + vz * vz + vy * vy - sink * sink));
      vx = (flat > 0.01 ? vx / flat : sy) * forward;
      vz = (flat > 0.01 ? vz / flat : cy) * forward;
      vy = -sink;
    }
  }
  flyThrough(w, b, vx, vy, vz, p, dt, !down ? 0 : line > -Infinity ? -s.hovers! : swimDepth(p));
  // Include acceleration during the wind-up. All targets in the hit window share the same power.
  if (slicing && b.actTicks < s.swoop.lands) {
    const now = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
    b.creaturePower = Math.max(b.creaturePower, powerOf(now, top, st.top));
  }
  if (b.y >= WORLD_MAX_Y && b.vy > 0) b.vy = 0;
  if (act !== ACT_COOL) b.creatureMode = phase;
  if (stooping) {
    // It met the ground, or something built: steep and fast it slams down there, else its stoop is over.
    const left = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
    if (b.y - groundUnder(hf, b.x, b.z, p.radius) <= SLAM_CONTACT || left < speed * 0.5) {
      if (speed >= s.slam.speed && vy <= -speed * SLAM_STEEP && flyerSetDown(w, b, p) && b.mode === MODE_WALK) landed(b, s, true, powerOf(speed, s.slam.speed, st.top));
      else {
        begin(b, ACT_COOL);
        b.creatureMode = SOAR_GLIDE;
      }
    }
    return;
  }
  if (!down || b.vy > 0) return;
  // Going down it sets down on what it meets, or begins to alight once the ground is as near as its clip comes down.
  if (flyerSetDown(w, b, p)) {
    if (b.mode === MODE_WALK) landed(b, s, true);
    else finish(b);
  } else if (act === ACT_NONE) {
    const g = groundUnder(hf, b.x, b.z, p.radius), tr = s.alight.travel;
    if (b.y - g <= tr.up[0]! && hf.waterTop(b.x, b.y, b.z) <= g && Math.sqrt(b.vx * b.vx + b.vz * b.vz) <= ALIGHT_SPEED) begin(b, ACT_COOL);
  }
}

/** The height `hovers` metres over the water under `b` where that water is deep enough to swim in, else -Infinity. */
function hoverLine(w: CollisionWorld, b: Body, p: MoveParams, hovers: number): number {
  const sea = w.hf.waterTop(b.x, b.y, b.z);
  return sea - groundUnder(w.hf, b.x, b.z, p.radius) > swimDepth(p, SWIM_ENTER) ? sea + hovers : -Infinity;
}

const swoops = new WeakMap<SoarDef, CreatureAttackDef>();
const slams = new WeakMap<SoarDef, CreatureAttackDef>();

/** A blow of such a flyer: the attack, whether both its sockets strike, and what its damage is multiplied by. */
export interface SoarBlow { attack: CreatureAttackDef; both: boolean; power: number }
const blow: SoarBlow = { attack: null as unknown as CreatureAttackDef, both: false, power: 1 };

/**
 * The blow act `act` lands for a body flying or not, with `side` and `power` its creatureSide and creaturePower: the
 * same object each call. Null for an act that lands none. A slam is not one: it strikes all round (soarSlam).
 */
export function soarBlow(c: CreatureGroundActions, act: number, flying: boolean, side: number, power: number): SoarBlow | null {
  const s = c.soar!;
  blow.both = flying;
  blow.power = 1;
  if (flying) {
    if (act === ACT_RELOAD && s.whip) {
      blow.attack = s.whip;
      blow.both = false;
      return blow;
    }
    if (act !== ACT_SWING) return null;
    if (!side) blow.attack = s.rake;
    else {
      let made = swoops.get(s);
      if (!made) swoops.set(s, (made = { ...s.rake, name: "Swoop", stamina: s.swoop.stamina, ticks: s.rake.ticks - s.swoop.from, lands: s.swoop.lands, through: s.swoop.through }));
      blow.attack = made;
      blow.power = 1 + ((power - 1) / 254) * (s.swoop.damage / s.rake.damage - 1);
    }
    return blow;
  }
  const attack = act === ACT_SWING ? c.primary : act === ACT_RELOAD ? c.secondary : act === ACT_DRAW ? c.pounce?.attack : undefined;
  if (!attack) return null;
  blow.attack = attack;
  blow.both = act === ACT_DRAW;
  return blow;
}

/**
 * A slam, where a stoop met the ground: the blow that strikes all within its radius, for a body on the ground in act
 * `act` at tick `ticks` with creaturePower `power`. Null when it is no slam's first tick.
 */
export function soarSlam(c: CreatureGroundActions, act: number, flying: boolean, ticks: number, power: number): SoarBlow | null {
  const s = c.soar!;
  if (flying || act !== ACT_COOL || power === 0 || ticks !== s.alight.touch) return null;
  let made = slams.get(s);
  if (!made) slams.set(s, (made = { ...s.rake, name: "Slam", radius: s.slam.radius, reach: s.slam.radius, damage: s.slam.damage, stamina: 0, ticks: s.alight.ticks, lands: s.alight.touch, through: s.alight.touch }));
  blow.attack = made;
  blow.both = false;
  blow.power = power / 255;
  return blow;
}

SOAR.step = stepSoar;
