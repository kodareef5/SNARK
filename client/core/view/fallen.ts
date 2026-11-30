// The view of the own survivor knocked down or dying. Knocked down, the eye rides the ragdoll's head, the look held within
// LOOK_REACH of where the head faces. Getting up, or toppled, the eye goes with the head as the body's reaction poses it,
// as every machine poses it (shared/anim/reactions.ts), from the ragdoll's as the body is handed over to the standing
// eye as it stands; the look stays the player's. Behind, the camera follows the hips. Dying, the eye stays with the head
// of the body it leaves as that falls, or where it last was if that body is not in view, while the edges go red and
// close in and then all goes black (DYING_MS). A part of the app's frame between the own body and the camera's place
// (place.ts); the HUD draws its red and black (hud/fallen.ts).

import { Pose } from "../../../shared/anim/clip.ts";
import { B_HEAD, B_HIPS, HUMAN, SOCKET_EYE } from "../../../shared/anim/human.ts";
import { CUE_DEAD, humanPose } from "../../../shared/anim/pose.ts";
import { JACKED_OUT, JACK_HAUL, JACK_HELD, JACK_WIND, jackSettleFrom, jackSettleShare, lyingShare, reactAge, reactFrames, seatMoveOf } from "../../../shared/anim/reactions.ts";
import { boneToModel, Solved, solve } from "../../../shared/anim/skeleton.ts";
import { vehiclePoint } from "../../../shared/sim/vehicle-frame.ts";
import { SESSION_ALIVE, SESSION_DEAD } from "../../../shared/net/protocol.ts";
import { survivorKind } from "../../../shared/sim/blockers.ts";
import { MF_DOWN } from "../../../shared/sim/character.ts";
import { DOOR_SLOT, seatIndexOf } from "../../../shared/sim/seats.ts";
import { quatRotate } from "../../../shared/math/quat.ts";
import { TAU } from "../../../shared/math/scalar.ts";
import type { AppFrame, FramePart } from "../frame.ts";
import { WHEEL_DIP, wheelEye } from "../seated-aim.ts";
import type { HumanFall } from "../ragdoll.ts";

/** What the view hands the camera and the HUD each frame. */
export interface FallenShown {
  /** The camera's pivot is (x, y, z): the ragdoll's eye from the eye, its hips from behind. */
  on: boolean;
  x: number;
  y: number;
  z: number;
  roll: number;
  /** The red edge's strength and how far in it reaches, as shares of half the screen, and the black over all; each 0 to 1. */
  red: number;
  reach: number;
  black: number;
}

export function fallenShown(): FallenShown {
  return { on: false, x: 0, y: 0, z: 0, roll: 0, red: 0, reach: 0, black: 0 };
}

/** Milliseconds from death to black. */
export const DYING_MS = 1500;
/** Milliseconds the eye takes to follow the head, critically damped, so the solver's shiver does not show. */
const FOLLOW_MS = 80;
/** Radians the look may turn from where the head faces. */
const LOOK_REACH = Math.PI / 3;
/** The red edge of a body lying knocked down. */
const DOWN_RED = 0.45;
const DOWN_REACH = 0.22;
/** Metres above the hips the camera looks at from behind. */
const HIPS_UP = 0.3;
/** Metres from where the body died its own body may come in the view. */
const CORPSE_NEAR = 3;

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const angle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** The red and black `ms` after death: the edges redden and close in, and black comes over them by DYING_MS. */
export function dying(ms: number, out: FallenShown): void {
  const t = Math.max(0, ms) / DYING_MS;
  out.red = smooth(t / 0.4);
  out.reach = 0.2 + 0.8 * smooth(t / 0.8);
  out.black = smooth((t - 0.4) / 0.6);
}

/** Writes to `out` the world point of the eye of fall `h`, and returns the head's facing as [yaw, pitch] in `look`. */
export function headEye(h: HumanFall, out: Float64Array, look: Float64Array): void {
  const p = h.solved, s = Math.sin(h.yaw), c = Math.cos(h.yaw);
  boneToModel(p, B_HEAD, SOCKET_EYE.x, SOCKET_EYE.y, SOCKET_EYE.z, out);
  const mx = out[0]!, mz = out[2]!;
  out[0] = (h.drawn?.[0] ?? h.x) + c * mx + s * mz;
  out[1] = (h.drawn?.[1] ?? h.y) + out[1]!;
  out[2] = (h.drawn?.[2] ?? h.z) - s * mx + c * mz;
  // Where the face points, and the top of the head, which says the way ahead for a face turned up or down.
  quatRotate(p.rot, B_HEAD * 4, 0, 0, 1, look, 0);
  const fx = look[0]!, fy = look[1]!, fz = look[2]!;
  quatRotate(p.rot, B_HEAD * 4, 0, 1, 0, look, 0);
  const w = Math.abs(fy), hx = fx + look[0]! * w, hz = fz + look[2]! * w;
  const ux = c * look[0]! + s * look[2]!, uy = look[1]!, uz = -s * look[0]! + c * look[2]!;
  look[0] = Math.atan2(c * hx + s * hz, -s * hx + c * hz);
  look[1] = Math.asin(Math.max(-1, Math.min(1, fy)));
  const sy = Math.sin(look[0]), cy = Math.cos(look[0]), cp = Math.cos(look[1]);
  look[2] = Math.atan2(-cy * ux + sy * uz, -sy * fy * ux + cp * uy - cy * fy * uz);
}

export class FallenView implements FramePart {
  /** The followed pivot and its speed, and the head's facing as followed. */
  private readonly at = new Float64Array(3);
  private readonly speed = new Float64Array(3);
  private readonly head = new Float64Array(3);
  private readonly headSpeed = new Float64Array(3);
  private placed = false;
  /** The own body was alive since the last welcome, the time it died (-1 alive), where, and the entity its body is (-1 not found). */
  private lived = false;
  private diedAt = -1;
  private readonly diedPlace = new Float64Array(3);
  private corpse = -1;
  private corpseGen = 0;
  private readonly eye = new Float64Array(3);
  private readonly look = new Float64Array(3);
  private readonly handleLook = new Float64Array(2);
  private readonly gripLook = new Float64Array(2);
  private readonly other = new Float64Array(2);
  /** Last frame held the look to the head. */
  private wasHeld = false;
  private atDoor = false;
  private thrownFromDoor = false;
  private readonly doorAt = new Float64Array(3);
  private landingMs = 0;
  /** Where the own body was last frame, while it lived, which the eye goes along with on its feet. */
  private readonly was = new Float64Array(3);
  private wasKnown = false;
  /** The own body as its reaction poses it, and where that puts the eye. */
  private readonly pose = new Pose(HUMAN.bones);
  private readonly solved = new Solved(HUMAN.bones);
  private readonly posed = new Float64Array(3);

  step(f: AppFrame): void {
    const out = f.fallen, s = f.session, ch = f.scene.characters, c = f.controls;
    out.on = false; out.red = out.reach = out.black = out.roll = 0;
    f.scene.headless = -1;
    const alive = f.alive && !f.riding;
    if (s.sessionState === SESSION_ALIVE) {
      this.lived = true; this.diedAt = -1; this.corpse = -1;
    } else if (s.sessionState === SESSION_DEAD && this.lived && this.diedAt < 0) {
      this.diedAt = f.nowMs;
      this.diedPlace[0] = this.at[0]!; this.diedPlace[1] = this.at[1]!; this.diedPlace[2] = this.at[2]!;
    } else if (s.sessionState !== SESSION_DEAD) this.lived = false;
    const dead = this.diedAt >= 0, down = alive && (s.own.mflags & MF_DOWN) !== 0;
    let h: HumanFall | undefined;
    if (alive) h = ch.humanFall(f.body.id);
    else if (dead) {
      if (this.corpse < 0) this.findCorpse(f);
      if (this.corpse >= 0) h = this.corpseFall(f);
    }
    const third = !dead && (f.third || f.orbiting);
    const move = alive && f.passenger && !third && !f.chase ? seatMoveOf(s.own.react) : 0;
    const tick = f.body.tick;
    const door = (move === JACK_WIND || move === JACK_HAUL || move === JACKED_OUT) &&
      f.seatEye(f.world, f.remote, tick, c.yaw, c.pitch, this.eye, false);
    if (door) this.thrownFromDoor = move === JACKED_OUT;
    else if (!h && !down) this.thrownFromDoor = false;
    const heldWord = s.survivorReact, length = reactFrames(heldWord);
    const caught = seatMoveOf(heldWord) === JACK_HELD && (!length || reactAge(heldWord, s.renderClock) > .44 * (length - 1));
    ch.doorFallActor = !third && this.thrownFromDoor ? f.body.id : !third && caught ? f.body.cockpitActor ?? -1 : -1;
    // Where the camera would be standing, which a knock starts from and getting up goes back to; toppled or getting up,
    // where the body's reaction has its eye, toward the standing eye as it stands.
    let nx = f.bx, ny = f.by + f.eye, nz = f.bz;
    const lies = alive ? this.reacted(f, third) : 0;
    if (lies > 0) {
      nx += (this.posed[0]! - nx) * lies;
      ny += (this.posed[1]! - ny) * lies;
      nz += (this.posed[2]! - nz) * lies;
    }
    let tx = nx, ty = ny, tz = nz, held = false, latch = 0, seated = 0;
    const from = door ? jackSettleFrom(s.own.react) : -1;
    if (door) {
      f.seatedAim.facing(this.look);
      const returning = from >= 0 ? jackSettleShare(s.own.react, tick) : 0;
      const age = from >= 0 ? from : reactAge(s.own.react, tick), index = seatIndexOf(s.own.seatSlot);
      if (move === JACKED_OUT && f.cockpitFrame) {
        const frame = f.cockpitFrame, point = this.doorAt;
        vehiclePoint(frame, [0, .06, -.48 * smooth(age / 2)], point);
        this.eye[0]! += point[0]! - frame.x; this.eye[1]! += point[1]! - frame.y; this.eye[2]! += point[2]! - frame.z;
        vehiclePoint(frame, [0, .92, 0], point);
        this.landingMs = 0;
      }
      if (move === JACK_HAUL && f.cockpitFrame) {
        seated = smooth((age - 15) / 6);
        seated += (1 - seated) * returning;
        if (seated) wheelEye(f.cockpitFrame, this.eye, seated);
      }
      latch = move === JACK_WIND && f.cockpitFrame ? f.seatedAim.latchLook(s.own.react, tick, this.eye, this.handleLook) : 0;
      if (latch) {
        this.look[0]! += Math.max(-.9, Math.min(.9, angle(this.handleLook[0]! - this.look[0]!))) * latch;
        this.look[1]! += Math.max(-.88, Math.min(.5, this.handleLook[1]! - this.look[1]!)) * latch;
      }
      const grip = f.cockpitFrame && move !== JACKED_OUT ? f.seatedAim.pullLook(s.own.react, tick, this.eye, this.gripLook, f.cam.fovY) : 0;
      const reach = move === JACK_HAUL ? smooth((12 - age) / 5) * (1 - returning) : move === JACKED_OUT ? smooth((9 - age) / 5) : reactFrames(s.own.react) ? (1 - latch) * smooth((age - 5) / 8) : 1;
      const slot = move === JACK_HAUL ? DOOR_SLOT + index : index + 1;
      if (f.cockpitFrame && grip < 1 && reach && f.seatedAim.partnerLook(f.remote, s.own.seat - 1, s.own.seatGen, slot, this.eye, this.other)) {
        const limit = move === JACKED_OUT ? 1.35 : .75;
        this.look[0]! += Math.max(-limit, Math.min(limit, angle(this.other[0]! - this.look[0]!))) * reach;
        this.look[1]! += Math.max(-.6, Math.min(.6, this.other[1]! - this.look[1]!)) * reach;
      }
      if (grip) {
        this.look[0]! += angle(this.gripLook[0]! - this.look[0]!) * grip;
        this.look[1]! += (this.gripLook[1]! - this.look[1]!) * grip;
      }
      tx = this.eye[0]!; ty = this.eye[1]!; tz = this.eye[2]!;
      held = true;
      if (!this.atDoor) {
        this.at.set([f.cam.x, f.cam.y, f.cam.z]); this.speed.fill(0); this.placed = true;
        this.head[0] = f.cam.yaw; this.head[1] = f.cam.pitch; this.headSpeed.fill(0);
        if (move === JACKED_OUT) { c.yaw = f.cam.yaw; c.pitch = f.cam.pitch; }
      }
    } else if (h) {
      headEye(h, this.eye, this.look);
      if (this.thrownFromDoor && h.down && !third) {
        this.landingMs += f.dt;
        const rest = smooth((this.landingMs - 75) / 420), door = this.doorAt;
        const dx = door[0]! - this.eye[0]!, dz = door[2]! - this.eye[2]!;
        this.look[0]! += angle(Math.atan2(dx, dz) - this.look[0]!) * rest;
        const lift = Math.atan2(door[1]! - this.eye[1]!, Math.hypot(dx, dz));
        this.look[1]! += (Math.max(-.12, Math.min(.24, lift)) - this.look[1]!) * rest;
        this.look[2]! *= 1 - rest * .8;
      }
      if (third) {
        this.eye[0] = h.drawn?.[0] ?? h.x; this.eye[1] = (h.drawn?.[1] ?? h.y) + HIPS_UP; this.eye[2] = h.drawn?.[2] ?? h.z;
      }
      const k = h.down || dead ? 0 : smooth(h.risen);
      tx = this.eye[0]! + (nx - this.eye[0]!) * k;
      ty = this.eye[1]! + (ny - this.eye[1]!) * k;
      tz = this.eye[2]! + (nz - this.eye[2]!) * k;
      held = (h.down || dead) && !third;
    } else if (dead || down) {
      // Its fall not come yet, or its body not in view: the eye stays where it was.
      tx = this.at[0]!; ty = this.at[1]!; tz = this.at[2]!;
    }
    const following = door || h !== undefined || dead || down || lies > 0;
    if (!this.placed || !following) {
      // Standing, it keeps to the standing eye, so a fall eases from there.
      this.at[0] = tx; this.at[1] = ty; this.at[2] = tz;
      this.speed.fill(0);
      this.placed = true;
    } else {
      // On its feet again, the eye goes along with the body as it moves and follows only what its pose does, so walking
      // off as it gets up leaves the eye no way behind.
      if (alive && !door && !this.atDoor && !down && !h?.down && this.wasKnown) {
        this.at[0] = this.at[0]! + f.bx - this.was[0]!;
        this.at[1] = this.at[1]! + f.by - this.was[1]!;
        this.at[2] = this.at[2]! + f.bz - this.was[2]!;
      }
      follow(this.at, this.speed, 0, tx, f.dt);
      follow(this.at, this.speed, 1, ty, f.dt);
      follow(this.at, this.speed, 2, tz, f.dt);
      if (door) {
        // The shoulder crosses the opening in two ticks. The following eye must stay clear of it.
        const dx = this.at[0]! - tx, dy = this.at[1]! - ty, dz = this.at[2]! - tz;
        const limit = .045 + 1 - smooth((reactAge(s.own.react, tick) + Math.max(0, from)) / 2);
        const share = Math.min(1, limit / (Math.hypot(dx, dy, dz) || 1));
        this.at[0] = tx + dx * share; this.at[1] = ty + dy * share; this.at[2] = tz + dz * share;
      }
      if (move === JACK_HAUL && door) {
        const left = reactFrames(s.own.react) - 1 - reactAge(s.own.react, tick), seated = smooth(1 - left / 4);
        for (let i = 0; i < 3; i++) this.at[i]! += (this.eye[i]! - this.at[i]!) * seated;
      }
    }
    this.was[0] = f.bx; this.was[1] = f.by; this.was[2] = f.bz;
    this.wasKnown = alive;
    if (held) {
      // The head's facing is followed as the eye is; the look is kept within reach of it.
      if (!this.wasHeld && !door) { this.head[0] = this.look[0]!; this.head[1] = this.look[1]!; this.headSpeed.fill(0); }
      else {
        const yaw = this.head[0]!, pitch = this.head[1]!;
        follow(this.head, this.headSpeed, 0, this.head[0]! + angle(this.look[0]! - this.head[0]!), f.dt);
        follow(this.head, this.headSpeed, 1, this.look[1]!, f.dt);
        if (door || this.thrownFromDoor) { c.yaw += this.head[0]! - yaw; c.pitch += this.head[1]! - pitch; }
      }
      const reach = door ? Math.PI / 5 : LOOK_REACH;
      const turn = angle(c.yaw - this.head[0]!);
      if (turn > reach) c.yaw += reach - turn;
      else if (turn < -reach) c.yaw += -reach - turn;
      c.pitch = Math.max(Math.max(-1.5, this.head[1]! - reach), Math.min(Math.min(1.5, this.head[1]! + reach), c.pitch));
      if (seated && f.cockpitFrame) c.yaw += angle(f.cockpitFrame.yaw - c.yaw) * seated * (1 - Math.exp(-f.dt / 45));
      f.lookYaw = c.yaw + latch * angle(this.handleLook[0]! - c.yaw);
      f.lookPitch = c.pitch + latch * (this.handleLook[1]! - c.pitch) - seated * WHEEL_DIP;
    }
    this.wasHeld = held;
    this.atDoor = door;
    if (this.thrownFromDoor && h && !third) {
      const roll = Math.max(-.7, Math.min(.7, this.look[2]!)) * (h.down ? 1 : 1 - smooth(h.risen));
      follow(this.head, this.headSpeed, 2, roll, f.dt);
      out.roll = this.head[2]!;
    } else this.head[2] = this.headSpeed[2] = 0;
    if (following) {
      out.on = true;
      out.x = this.at[0]!; out.y = this.at[1]!; out.z = this.at[2]!;
    }
    if (dead) {
      dying(f.nowMs - this.diedAt, out);
      if (this.corpse >= 0 && h) f.scene.headless = this.corpse;
    } else if (alive) {
      out.red = DOWN_RED * (down ? 1 : h && !h.down ? 1 - smooth(h.risen) : 0);
      out.reach = DOWN_REACH;
    }
  }

  /**
   * How far down the own body's reaction lays it now, 0 standing; and into `posed` where that puts its eye, or its hips
   * from behind, as every machine poses it.
   */
  private reacted(f: AppFrame, third: boolean): number {
    const body = f.body, st = body.state, lies = lyingShare(st.react, body.tick);
    if (lies <= 0) return 0;
    st.facing = body.yaw / TAU;
    humanPose(f.scene.characters.anim, st, body.tick, this.pose);
    solve(HUMAN, this.pose, this.solved);
    if (third) {
      boneToModel(this.solved, B_HIPS, 0, 0, 0, this.posed);
      this.posed[1] = this.posed[1]! + HIPS_UP;
    } else boneToModel(this.solved, B_HEAD, SOCKET_EYE.x, SOCKET_EYE.y, SOCKET_EYE.z, this.posed);
    const s = Math.sin(body.yaw), c = Math.cos(body.yaw), mx = this.posed[0]!, mz = this.posed[2]!;
    this.posed[0] = body.x + c * mx + s * mz;
    this.posed[1] = body.y + this.posed[1]!;
    this.posed[2] = body.z - s * mx + c * mz;
    return lies;
  }

  /** The own body's body: a survivor's, dead, come in the view near where it died, its own name's first. */
  private findCorpse(f: AppFrame): void {
    const r = f.remote, reg = f.reg, name = f.session.name, p = this.diedPlace;
    let best = CORPSE_NEAR * CORPSE_NEAR, named = false;
    for (let i = 0; i < r.count; i++) {
      if ((r.cue[i]! & CUE_DEAD) === 0 || !survivorKind(reg, r.kind[i]!)) continue;
      const far = (r.x[i]! - p[0]!) ** 2 + (r.z[i]! - p[2]!) ** 2, mine = r.name[i] === name;
      if (far >= CORPSE_NEAR * CORPSE_NEAR || (named && !mine) || (far >= best && mine === named)) continue;
      best = far; named = mine;
      this.corpse = r.id[i]!; this.corpseGen = r.gen[i]!;
    }
  }

  /** The fall the own body's body lies as, while it is in view as the same entity. */
  private corpseFall(f: AppFrame): HumanFall | undefined {
    const r = f.remote;
    for (let i = 0; i < r.count; i++) if (r.id[i] === this.corpse) return r.gen[i] === this.corpseGen ? f.scene.characters.humanFall(this.corpse) : undefined;
    return undefined;
  }
}

/** One frame of `dt` ms of a critically damped follow of channel `i` of `x`, at speed `v`, toward `to`. */
function follow(x: Float64Array, v: Float64Array, i: number, to: number, dt: number): void {
  const w = 2000 / FOLLOW_MS, sec = Math.min(dt, 100) / 1000, t = w * sec;
  const e = 1 / (1 + t + 0.48 * t * t + 0.235 * t * t * t);
  const change = x[i]! - to, step = (v[i]! + w * change) * sec;
  v[i] = (v[i]! - w * step) * e;
  x[i] = to + (change + step) * e;
}
