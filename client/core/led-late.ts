// The led body as its own player sees it (planning/workstreams/sir-ee.md). While the server presses its keys the page
// predicts nothing, and a body copied from each snapshot moves at the snapshots' pace, which is not smooth to watch.
// This part draws it as every other body is drawn: between the server's last bodies, at the tick the jitter buffer
// shows. It runs after the own body is posed and before the camera is placed on it.

import { predictedStride } from "../../shared/anim/pose.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { handleIndex } from "../../shared/ids.ts";
import { TAU } from "../../shared/math/scalar.ts";
import { JET_BOOST, MF_LED, glidePhase, suitCoasting } from "../../shared/sim/character.ts";
import { LED_REST_PITCH } from "../../shared/sim/led.ts";
import { SUIT_STEP_DEFAULT, type SuitStep } from "../../shared/sim/suit-params.ts";
import { FISTS, HOLD_CARRY, poseHold } from "../../shared/sim/weapon.ts";
import type { AppFrame } from "./frame.ts";
import { dronesOf } from "./ee-drones.ts";
import { routeDots } from "./hud/ee-route.ts";
import { EeLane } from "./render/ee-lane.ts";
import { EE_CHIP, eeNews } from "./hud/ee-late.ts";
import { LED } from "./led-load.ts";
import type { ClientSession } from "./session.ts";
import type { Director } from "./view/director.ts";

/** Server bodies kept. */
const KEPT = 8;
/** Milliseconds the drawn body takes from where it was predicted to where the server leads it, and back again after. */
export const TAKE_MS = 150;
export const BACK_MS = 300;
/** Metres between the two places past which the body is shown at once where it is: it was set there, not walked. A body at speed has FAR_SECONDS of its travel more. */
const FAR = 6;
const FAR_SECONDS = 0.6;
/** Ticks the body goes on as it was going when the next snapshot is late. Every other body stands then; the camera rides this one. */
const AHEAD = 2;
/** The led body's clock never runs back, and goes at these shares of the frame's pace at the least and the most, as the camera rides it. */
const PACE_LEAST = 0.5;
const PACE_MOST = 1.4;
/** Ticks its clock may be from the tick other bodies are drawn at before it is set there at once. */
const OFF = 8;
/** Metres behind the eye the camera starts at the take: clear of the head, which it would else be seen going out through. */
export const TAKE_CLEAR = 1.2;
/** Milliseconds the mouse is still before the camera goes behind the body's heading, and over which it then gathers pace. */
export const STILL_MS = 2000;
const GATHER_MS = 400;
/** Milliseconds in which the camera closes about two thirds of its way there: behind the heading in about a second. */
const BEHIND_MS = 280;
/** Radians the camera then looks down on the body from, so the way ahead and his drone are seen over its head. */
export const BEHIND_PITCH = LED_REST_PITCH;

const turn = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * The pitch a boost was aimed at, in radians, which the own block does not carry: from its velocity `ticks` ticks before
 * (x0, y0, z0) and after (x1, y1, z1). Each tick the step turns the path toward the aim by the boost's grip and its
 * thrust (shared/sim/character.ts), so how far the path turned says where the aim was.
 */
function boostAim(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, ticks: number, sp: SuitStep): number {
  const s0 = Math.hypot(x0, y0, z0), s1 = Math.hypot(x1, y1, z1);
  if (s1 < 1) return 0;
  // From a standstill, or across a gap in the snapshots, the path's own pitch is the nearest thing known.
  if (s0 < 1 || ticks < 1 || ticks > 3) return Math.asin(y1 / s1);
  const grip = Math.min(1, sp.boostGrip / TICK_RATE), share = 1 - (1 - grip - ((1 - grip) * sp.boostAccel) / TICK_RATE / s0) ** ticks;
  const ux = x0 / s0, uy = y0 / s0, uz = z0 / s0;
  let dx = (x1 / s1 - ux) / share, dy = (y1 / s1 - uy) / share, dz = (z1 / s1 - uz) / share;
  // The aim is the old path turned by the part of that across it.
  const along = dx * ux + dy * uy + dz * uz;
  dx -= along * ux;
  dy -= along * uy;
  dz -= along * uz;
  const across = Math.hypot(dx, dy, dz), y = across < 1 ? Math.sqrt(1 - across * across) * uy + dy : dy / across;
  return Math.asin(y > 1 ? 1 : y < -1 ? -1 : y);
}

/** One page's led body. */
export class LedBody {
  // The server's bodies, oldest first from `first`: the tick, the place and the speed, the facing, and how it is posed.
  private readonly at = new Float64Array(KEPT);
  private readonly x = new Float64Array(KEPT);
  private readonly y = new Float64Array(KEPT);
  private readonly z = new Float64Array(KEPT);
  private readonly vx = new Float32Array(KEPT);
  private readonly vy = new Float32Array(KEPT);
  private readonly vz = new Float32Array(KEPT);
  private readonly yaw = new Uint16Array(KEPT);
  private readonly act = new Uint8Array(KEPT);
  private readonly acted = new Uint8Array(KEPT);
  private readonly mode = new Uint8Array(KEPT);
  private readonly stance = new Uint8Array(KEPT);
  private readonly grounded = new Uint8Array(KEPT);
  private readonly jet = new Uint8Array(KEPT);
  private readonly glide = new Uint8Array(KEPT);
  private readonly coast = new Uint8Array(KEPT);
  private readonly aim = new Float32Array(KEPT);
  private first = 0;
  private count = 0;
  /** The snapshot last kept, the tick the body is drawn at, and whether it was led at the last frame. */
  private kept = 0;
  private t = 0;
  led = false;
  private driven = -1;
  /** The place and facing drawn at the last frame, and how far the place moved in that frame. */
  private px = 0;
  private py = 0;
  private pz = 0;
  private pyaw = 0;
  private qx = 0;
  private qy = 0;
  private qz = 0;
  /** Left of the last change between predicted and led: the place and facing drawn then less the new ones, fading. `offset` is its metres now. */
  private ox = 0;
  private oy = 0;
  private oz = 0;
  private oyaw = 0;
  private left = 0;
  private span = 1;
  offset = 0;
  /** This part turned the orbit camera on, and turns it off at the hand-back. */
  private orbited = false;
  /** Where the camera was left at the last frame (NaN before one), and the milliseconds since the mouse moved it. */
  private camYaw = NaN;
  private camPitch = NaN;
  private still = 0;
  /** The body sampled: its place, its facing in radians, its speed, and the kept body at or before the moment. */
  private sx = 0;
  private sy = 0;
  private sz = 0;
  private syaw = 0;
  private svx = 0;
  private svy = 0;
  private svz = 0;
  private si = 0;

  private keep(s: ClientSession): void {
    const b = s.own;
    if (this.count === KEPT) {
      this.first = (this.first + 1) % KEPT;
      this.count--;
    }
    const i = (this.first + this.count++) % KEPT;
    this.at[i] = s.latestSnapshot;
    this.x[i] = b.x;
    this.y[i] = b.y;
    this.z[i] = b.z;
    this.vx[i] = b.vx;
    this.vy[i] = b.vy;
    this.vz[i] = b.vz;
    this.yaw[i] = s.registry.vehicle[b.kind] ? Math.round(b.vehicleYaw * 65536 / TAU) : b.yaw;
    this.act[i] = b.act;
    this.acted[i] = b.actTicks;
    this.mode[i] = b.mode;
    this.stance[i] = b.stance;
    this.grounded[i] = b.grounded ? 1 : 0;
    this.jet[i] = b.jetThrust;
    this.glide[i] = b.glide;
    this.coast[i] = suitCoasting(b) ? 1 : 0;
    const j = (i + KEPT - 1) % KEPT, since = this.count > 1 ? this.at[i]! - this.at[j]! : 0;
    this.aim[i] = b.jetThrust === JET_BOOST ? boostAim(this.vx[j]!, this.vy[j]!, this.vz[j]!, b.vx, b.vy, b.vz, since, s.registry.tamedMove[b.kind]?.suit ?? SUIT_STEP_DEFAULT) : 0;
  }

  /** The body at tick `t`, between the two kept bodies round it. Before the oldest it stands as that has it; past the newest it keeps that one's speed. */
  private sample(t: number): void {
    const { at, x, y, z, vx, vy, vz, yaw } = this;
    let a = this.first, b = a;
    for (let k = 0; k < this.count; k++) {
      const i = (this.first + k) % KEPT;
      b = i;
      if (at[i]! > t) break;
      a = i;
    }
    const k = a !== b ? (t - at[a]!) / (at[b]! - at[a]!) : 0;
    this.sx = x[a]! + (x[b]! - x[a]!) * k;
    this.sy = y[a]! + (y[b]! - y[a]!) * k;
    this.sz = z[a]! + (z[b]! - z[a]!) * k;
    this.svx = vx[a]! + (vx[b]! - vx[a]!) * k;
    this.svy = vy[a]! + (vy[b]! - vy[a]!) * k;
    this.svz = vz[a]! + (vz[b]! - vz[a]!) * k;
    this.syaw = ((yaw[a]! + (((yaw[b]! - yaw[a]! + 32768) & 65535) - 32768) * k) * TAU) / 65536;
    this.si = a;
    const late = a === b ? (t - at[a]!) / TICK_RATE : 0;
    if (late > 0) {
      this.sx += this.svx * late;
      this.sy += this.svy * late;
      this.sz += this.svz * late;
    }
  }

  step(f: AppFrame, d: Director): void {
    const s = f.session, c = f.controls, body = f.body;
    const led = f.alive && (s.own.mflags & MF_LED) !== 0;
    const switched = this.driven !== s.driving;
    this.driven = s.driving;
    if (switched) this.left = 0;
    if (led) {
      if (!this.led || switched) this.count = this.kept = 0;
      if (s.latestSnapshot !== this.kept) {
        const cut = s.cuts.get(handleIndex(s.ownHandle));
        if (cut && cut > this.kept && cut <= s.latestSnapshot) this.count = this.left = 0;
        this.kept = s.latestSnapshot;
        this.keep(s);
      }
      // Its clock makes for the tick other bodies are drawn at, at an even pace: a burst of late snapshots sets that tick back and on.
      const most = s.latestSnapshot + AHEAD, want = Math.min(most, s.renderClock - s.remoteDelay), pace = (f.dt * TICK_RATE) / 1000;
      this.t = !this.led || switched || Math.abs(want - this.t) > OFF ? want : Math.min(most, Math.max(this.t + pace * PACE_LEAST, Math.min(this.t + pace * PACE_MOST, want)));
      this.sample(this.t);
    }
    if (led !== this.led) {
      // A take or a hand-back: the body goes on from where it was drawn, a frame further as it was moving, and what is between fades.
      this.ox = this.px + this.qx - (led ? this.sx : f.bx);
      this.oy = this.py + this.qy - (led ? this.sy : f.by);
      this.oz = this.pz + this.qz - (led ? this.sz : f.bz);
      this.oyaw = turn(this.pyaw - (led ? this.syaw : body.yaw));
      const far = FAR + Math.hypot(this.svx, this.svy, this.svz) * FAR_SECONDS;
      this.left = this.span = Math.hypot(this.ox, this.oy, this.oz) > far ? 0 : led ? TAKE_MS : BACK_MS;
      // Led, the camera goes round the body where the view lets it, starting behind it and clear of its head. Handed
      // back, the view is the player's own: one from the eye at once, as the way there goes through the head.
      if (led && !d.orbit.on && d.orbitFree) {
        this.orbited = true;
        d.orbit.set(true, 0, TAKE_CLEAR);
      } else if (!led && this.orbited) {
        this.orbited = false;
        if (d.view.thirdPerson && !d.view.atEye) d.orbit.set(false);
        else d.orbit.cut();
      }
      // It goes behind the heading from the take, unless the mouse says otherwise.
      this.camYaw = NaN;
      this.still = STILL_MS;
    } else if (led) {
      const o = d.orbit;
      if (o.on) {
        // A mouse that moved has the camera, and keeps it where it left it until it has been still a while. Then the
        // camera eases round behind the way the body is heading, and a little above it.
        if (this.camYaw === this.camYaw && (o.yaw !== this.camYaw || o.pitch !== this.camPitch)) this.still = 0;
        else this.still += f.dt;
        if (this.still > STILL_MS) {
          const k = Math.min(1, (this.still - STILL_MS) / GATHER_MS) * (1 - Math.exp(-f.dt / BEHIND_MS));
          o.yaw += turn(this.syaw - o.yaw) * k;
          o.pitch += (BEHIND_PITCH - o.pitch) * k;
        }
        this.camYaw = o.yaw;
        this.camPitch = o.pitch;
        // The input carries the camera's look, so a key that takes the body back goes into the screen.
        c.yaw = o.yaw;
        c.pitch = o.pitch;
      } else c.yaw = this.syaw;
    }
    this.led = led;
    const u = this.left > 0 ? this.left / this.span : 0, k = u * u * (3 - 2 * u);
    this.left = Math.max(0, this.left - f.dt);
    this.offset = k * Math.hypot(this.ox, this.oy, this.oz);
    if (led) {
      const st = body.state, i = this.si;
      f.bx = this.sx;
      f.by = this.sy;
      f.bz = this.sz;
      body.yaw = this.syaw;
      // Posed at the moment drawn, as the server had it then: a swing begins where the server began it.
      body.tick = this.t;
      st.mode = this.mode[i]!;
      st.stance = this.stance[i]!;
      st.grounded = this.grounded[i] !== 0;
      // A boost leans along its aim (boostAim). Out of one the look is not known, and the head is level.
      st.setMotion(this.svx, this.svz, this.syaw, this.aim[i]!, this.svy);
      if (s.driving < 0) {
        // The suit as it flew at the moment drawn, not at the newest snapshot: its thrust, a glider open, a coast.
        st.setJet(this.jet[i]!, s.own.jetGear);
        st.setGlide(this.glide[i] !== 0, glidePhase(this.svx, this.svy, this.svz));
        st.setCoast(this.coast[i] !== 0);
        st.setAction(this.act[i]!, f.holding >= 0 ? HOLD_CARRY : poseHold(f.reg.weapon[s.own.held] ?? FISTS), this.at[i]! - this.acted[i]!, s.own.sportGrip, s.own.sportPower);
        st.stride = predictedStride(s.ownStride, st);
      }
    }
    if (k > 0) {
      f.bx += this.ox * k;
      f.by += this.oy * k;
      f.bz += this.oz * k;
      body.yaw += this.oyaw * k;
    }
    if (led || k > 0) {
      body.x = f.bx;
      body.y = f.by;
      body.z = f.bz;
    }
    this.qx = f.bx - this.px;
    this.qy = f.by - this.py;
    this.qz = f.bz - this.pz;
    this.px = f.bx;
    this.py = f.by;
    this.pz = f.bz;
    this.pyaw = body.yaw;
  }
}

/** Each page has one director, and so one led body; a test may run several pages. */
const bodies = new WeakMap<Director, LedBody>();

/** The led body drawn for the director `d`. */
export function ledBody(d: Director): LedBody {
  let b = bodies.get(d);
  if (!b) bodies.set(d, (b = new LedBody()));
  return b;
}

const feet = { x: 0, y: 0, z: 0 };
LED.chip = EE_CHIP;
LED.dots = routeDots;
// The body first: the own drone keeps beside it as it is drawn.
LED.step = (f, d) => {
  ledBody(d).step(f, d);
  const lane = f.scene.eeLane ??= new EeLane();
  lane.guide = eeNews(f.session.ee).pilot?.guide;
  // The body as drawn this frame, not the newest snapshot's, which is ahead of it and moves in steps.
  feet.x = f.bx; feet.y = f.by; feet.z = f.bz;
  lane.feet = feet;
  lane.ground = f.session.world?.hf ?? null;
  lane.time = f.nowMs / 1000;
  lane.small = f.width < 920 || f.height < 510;
  dronesOf(f.session).step(f, d.orbit.inUse);
};
LED.pick = (s, u, v, touchHeight) => dronesOf(s).picked(s, u, v, touchHeight);
LED.speech = (m, session, cam) => dronesOf(session).speech(m, session, cam);
