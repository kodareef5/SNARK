// Each drone follows its survivor's cue. Its pose, lights and speech live in the late client.

import { CUE_DEAD, CUE_EE_LEADS, CUE_EE_OUT } from "../../shared/anim/pose.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { handleGen, handleIndex } from "../../shared/ids.ts";
import { HIT_NONE, castWorld } from "../../shared/world/ray.ts";
import type { AppFrame } from "./frame.ts";
import { MAX_BUBBLES, SPEECH_RANGE, type OverheadModel } from "./hud.ts";
import type { Camera } from "./render/camera.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_GLOW, DETAIL_LAMP, DETAIL_ROTOR, DETAIL_TIRE, DRAW_BLEND, GLOW_STEPS, MAX_DETAILS, type FramePacket } from "./render/packet.ts";
import type { Frame } from "./render/pass.ts";
import { indexOfId } from "./render/scene.ts";
import type { ClientSession } from "./session.ts";
import { COMPANION, SPEECH_FADE } from "./speech.ts";

/** Drones a page draws at the most, the nearest, and the metres from the camera within which a survivor's is drawn. */
export const DRONES_MOST = 8;
export const DRONE_RANGE = 60;
/** Ones still drifting out may be drawn beside the eight. */
const POOL = DRONES_MOST + 4;
// Six fin cards, five shell layers, up to five lens cards and two glows.
export const DRONE_CARDS = 18;
/** Seconds he takes to drift in or out, and to go between the shoulder and his place ahead. */
const DRIFT = 1, AHEAD_SECONDS = 0.7;
/** Beside the shoulder: metres to the body's right, over its head and before it. Ahead: metres before it, to its right and over its head. */
const SIDE = 0.5, OVER = 0.14, BEFORE = 0.06;
export const DRONE_AHEAD = 2.5;
const AHEAD_SIDE = 0.45, AHEAD_OVER = 0.22;
/** Seen from the eye he keeps before it, or he would be behind the view: metres before the eye, to its right and over it. A little under it, his line is clear of the minimap. */
const EYE_BEFORE = 2, EYE_SIDE = 1, EYE_OVER = -0.12;
/** How hard his spring pulls, in a second squared; it is damped so that he settles and does not swing. */
const SPRING = 38;
/** Metres from his place past which he is set there at once: the body was moved, not walked. */
const SNAP = 12;
const POD = 0.11, LENS = 0.052;
/** Seconds between his looks back while he leads, and how long one lasts. */
const LOOK_EVERY = 6.5, LOOK_FOR = 1.6;
const CYAN = 0xffffd635, VIOLET = 0xffff6b9a, GOLD = 0xff37bbff, SHELL = 0xff733d20, DARK = 0xff231009, ICE = 0xffffece1, WHITE = 0xffffffff;
/** Metres from the eye within which he fades, so a camera that passes through him is not blinded. */
const NEAR_FROM = 0.35, NEAR_TO = 1.05;
const PROP = 8;
const TAU = 2 * Math.PI;

const smooth = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v * v * (3 - 2 * v));

/** One drone. */
class Drone {
  /** Its survivor's entity index and generation; -1 for none. */
  owner = -1;
  gen = 0;
  /** Where he is and how fast he goes, in the world. */
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  /** How much of him is here, 0 to 1, and whether he is wanted this frame. */
  shown = 0;
  out = false;
  row = -1;
  /** How far he has gone from the shoulder to his place ahead, 0 to 1. */
  ahead = 0;
  /** The way his lens looks, radians, and how his fins lean, as a slope each way. */
  yaw = 0;
  leanX = 0;
  leanZ = 0;
  /** How much he speaks, 0 to 1. */
  speaks = 0;
  /** Where the feet of his body are, for the light under him. */
  floor = 0;
  /** Beside the left shoulder: where his own player's camera looks over the right one, he would be in the middle of the view. */
  left = false;
}

/** The drones one page draws. */
export class Drones {
  /** Cards the scene keeps room for: every drone that is here, at its most. */
  count = 0;
  /** How many drones are here: for a test or a tool. */
  here = 0;
  readonly list: Drone[] = Array.from({ length: POOL }, () => new Drone());
  /** The nearest bodies whose companion is out: their rows among the frame's bodies (-1 for the own body), and how far each is. */
  private readonly rows = new Int32Array(DRONES_MOST);
  private readonly fars = new Float32Array(DRONES_MOST);
  private seconds = 0;
  /** How dark the hour is, 0 by day to 1 by night: his light on the ground shows by night alone. */
  private night = 0;
  private readonly at = [0, 0, 0];

  /** The drone of the survivor of index `owner`, or null. */
  of(owner: number): Drone | null {
    for (const d of this.list) if (d.owner === owner) return d;
    return null;
  }

  /** Once a frame, after the own body is posed: who has a drone, and where each is now. `orbiting` says the orbit camera has the view, which is then not from the eye whatever the player chose. */
  step(f: AppFrame, orbiting = false): void {
    const s = f.session, r = f.remote, cam = f.cam, list = this.list, rows = this.rows, fars = this.fars;
    const person = s.ownKind, dt = Math.max(0, Math.min(0.05, f.dt / 1000));
    this.seconds += dt;
    // The nearest eight whose cue says he is out. The own body is not among the frame's bodies on foot: its word is OWN_EE.
    let n = 0;
    const own = f.alive && s.driving < 0 && s.ee !== null && (s.ee.bits & 1) !== 0;
    if (own) {
      rows[0] = -1;
      fars[0] = 0;
      n = 1;
    }
    for (let i = 0; i < r.count; i++) {
      const cue = r.cue[i]!;
      if ((cue & CUE_EE_OUT) === 0 || r.kind[i] !== person || (cue & CUE_DEAD) !== 0 || (r.flags[i]! & PROP) !== 0) continue;
      const x = r.x[i]! - cam.x, y = r.y[i]! - cam.y, z = r.z[i]! - cam.z, far = x * x + y * y + z * z;
      if (far > DRONE_RANGE * DRONE_RANGE || (n === DRONES_MOST && far >= fars[n - 1]!)) continue;
      let k = n < DRONES_MOST ? n++ : n - 1;
      for (; k > 0 && fars[k - 1]! > far; k--) {
        rows[k] = rows[k - 1]!;
        fars[k] = fars[k - 1]!;
      }
      rows[k] = i;
      fars[k] = far;
    }
    if (n === 0 && this.here === 0) return;
    for (let k = 0; k < POOL; k++) list[k]!.out = false;
    const ownId = handleIndex(s.ownHandle), ownGen = handleGen(s.ownHandle);
    for (let k = 0; k < n; k++) {
      const i = rows[k]!, id = i < 0 ? ownId : r.id[i]!, gen = i < 0 ? ownGen : r.gen[i]!;
      let d = this.of(id);
      if (!d || d.gen !== gen) {
        d ??= this.of(-1);
        if (!d) continue;
        d.owner = id;
        d.gen = gen;
        d.shown = d.ahead = d.speaks = 0;
        d.left = false;
        d.vx = d.vy = d.vz = d.leanX = d.leanZ = 0;
        d.x = NaN;
      }
      d.out = true;
      d.row = i;
    }
    let here = 0;
    const tick = s.tickClock, speech = s.speech;
    for (let k = 0; k < POOL; k++) {
      const d = list[k]!;
      if (d.owner < 0) continue;
      // The body he is beside: the own one as it is drawn, or another's among the frame's bodies. With none he goes at once.
      const mine = d.owner === ownId && d.gen === ownGen && s.driving < 0;
      const i = d.out ? d.row : mine ? -1 : indexOfId(r, d.owner);
      const said = speech.get(d.owner + COMPANION), speaking = said !== undefined && said.gen === d.gen && (tick - said.at) / TICK_RATE < said.seconds - SPEECH_FADE;
      const gone = mine ? !f.alive : i < 0 || r.gen[i] !== d.gen;
      // Sent away, he stays to finish what he is saying.
      d.shown = d.out || (speaking && !gone) ? Math.min(1, d.shown + dt / DRIFT) : gone ? 0 : Math.max(0, d.shown - dt / DRIFT);
      if (d.shown <= 0 && !d.out) {
        d.owner = -1;
        continue;
      }
      here++;
      const bx = mine ? f.bx : r.x[i]!, by = mine ? f.by : r.y[i]!, bz = mine ? f.bz : r.z[i]!;
      const eye = mine && f.body.firstPerson && !orbiting, tall = eye ? f.eye : f.reg.bodyHeight[mine ? f.body.kind : r.kind[i]!]!;
      const facing = eye ? f.lookYaw : mine ? f.body.yaw : r.yaw[i]!, fx = Math.sin(facing), fz = Math.cos(facing);
      const leads = mine ? s.ee !== null && (s.ee.bits & 2) !== 0 : (r.cue[i]! & CUE_EE_LEADS) !== 0;
      d.ahead = leads ? Math.min(1, d.ahead + dt / AHEAD_SECONDS) : Math.max(0, d.ahead - dt / AHEAD_SECONDS);
      const a = smooth(d.ahead), come = 1 - smooth(d.shown);
      if (mine && !eye) {
        // How far the camera stands to the body's right: past a step of it he keeps to the other shoulder.
        const off = (cam.z - bz) * fx - (cam.x - bx) * fz;
        d.left = off > 0.3 || (d.left && off > 0.12);
      } else d.left = false;
      // His place: beside the shoulder, or ahead of the body the way it faces; coming and going, higher and further back.
      const before = (eye ? EYE_BEFORE : BEFORE) * (1 - a) + DRONE_AHEAD * a - 1.1 * come;
      const side = (eye ? EYE_SIDE : d.left ? -SIDE : SIDE) * (1 - a) + AHEAD_SIDE * a + 0.5 * come;
      const over = tall + (eye ? EYE_OVER : OVER) * (1 - a) + AHEAD_OVER * a + 1.5 * come + 0.045 * Math.sin(this.seconds * 1.9 + d.owner);
      const tx = bx + fx * before - fz * side, ty = by + over, tz = bz + fz * before + fx * side;
      const dx = tx - d.x, dy = ty - d.y, dz = tz - d.z;
      if (!(dx * dx + dy * dy + dz * dz < SNAP * SNAP)) {
        d.x = tx;
        d.y = ty;
        d.z = tz;
        d.vx = d.vy = d.vz = 0;
        d.yaw = facing;
      } else {
        // A damped spring: he lags the body and settles where it stops.
        const damp = 2 * Math.sqrt(SPRING);
        d.vx += (SPRING * dx - damp * d.vx) * dt;
        d.vy += (SPRING * dy - damp * d.vy) * dt;
        d.vz += (SPRING * dz - damp * d.vz) * dt;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.z += d.vz * dt;
      }
      d.floor = by;
      // At rest he watches his owner. While leading he looks back every few seconds and when he speaks.
      const cycle = (this.seconds + d.owner * 1.7) % LOOK_EVERY;
      const looking = !leads || speaking || (d.ahead >= 1 && cycle < LOOK_FOR);
      const want = looking ? Math.atan2((mine ? cam.x : bx) - d.x, (mine ? cam.z : bz) - d.z) : facing;
      const turn = want - d.yaw;
      d.yaw += (turn - Math.round(turn / TAU) * TAU) * Math.min(1, dt * 8);
      // The fins bank into motion.
      const ease = Math.min(1, dt * 5);
      d.leanX += (Math.max(-0.6, Math.min(0.6, d.vx * 0.16)) - d.leanX) * ease;
      d.leanZ += (Math.max(-0.6, Math.min(0.6, d.vz * 0.16)) - d.leanZ) * ease;
      d.speaks += ((speaking ? 1 : 0) - d.speaks) * Math.min(1, dt * 8);
    }
    this.here = here;
    this.count = here * DRONE_CARDS;
    this.night = Math.max(0, Math.min(1, (Math.abs(f.scene.hour - 12.5) - 5.5) / 1.5));
    if (f.scene.drones !== this) f.scene.drones = this;
  }

  // Write into the frame's reserved space without a scratch buffer or a per-frame view.
  private packet: FramePacket | null = null;
  private rx = 0;
  private rz = 0;
  private ux = 0;
  private uy = 0;
  private uz = 0;

  private card(x: number, y: number, z: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, colour: number, other: number, kind: number, grey: number, shows: number): void {
    if (shows < 0.002) return;
    const p = this.packet!, cards = p.details, words = p.detailWords, o = p.detailCount++ * DETAIL_FLOATS;
    cards[o] = x; cards[o + 1] = y; cards[o + 2] = z;
    cards[o + DETAIL.along] = ax; cards[o + DETAIL.along + 1] = ay; cards[o + DETAIL.along + 2] = az;
    cards[o + DETAIL.across] = bx; cards[o + DETAIL.across + 1] = by; cards[o + DETAIL.across + 2] = bz;
    cards[o + DETAIL.floor] = 0;
    words[o + DETAIL.colourA] = colour;
    words[o + DETAIL.colourB] = other;
    words[o + DETAIL.misc] = (Math.round(grey) << 24) | (Math.min(255, Math.round(shows * 255)) << 16) | (kind << 8);
  }

  private oval(x: number, y: number, z: number, wide: number, tall: number, colour: number, other: number, shows: number, kind = DETAIL_ROTOR, grey = 255): void {
    this.card(x, y, z, this.ux * tall, this.uy * tall, this.uz * tall, this.rx * wide, 0, this.rz * wide, colour, other, kind, grey, shows);
  }

  // The two thrusters bank with the turn. Each has a dark housing, a bright inset and a jet underneath.
  private fin(x: number, y: number, z: number, lean: number, shows: number, close: number, jet: number): void {
    const dx = this.ux + this.rx * lean, dy = this.uy, dz = this.uz + this.rz * lean;
    const hx = this.rx - this.ux * lean, hy = -this.uy * lean, hz = this.rz - this.uz * lean;
    this.card(x, y, z, dx * 0.096, dy * 0.096, dz * 0.096, hx * 0.037, hy * 0.037, hz * 0.037, DARK, VIOLET, DETAIL_ROTOR, 255, shows);
    this.card(x, y, z, hx * 0.065, hy * 0.065, hz * 0.065, dx * 0.15, dy * 0.15, dz * 0.15, VIOLET, ICE, DETAIL_LAMP, 255, shows);
    this.oval(x - dx * 0.09, y - dy * 0.09, z - dz * 0.09, 0.045, jet, CYAN, CYAN, close, DETAIL_GLOW, 2 * GLOW_STEPS);
  }

  // A gold iris closes briefly over its pupil. The blue running lights show on the back.
  private face(d: Drone, x: number, y: number, z: number, lx: number, lz: number, facing: number, shows: number, close: number, pulse: number): void {
    const side = facing < 0 ? -1 : 1;
    const cx = x + lx * POD * 0.77 * side, cz = z + lz * POD * 0.77 * side;
    const seen = smooth(Math.abs(facing) * 3);
    if (facing < 0) {
      for (let i = -1; i <= 1; i++) {
        const size = i === 0 ? 0.1 : 0.065;
        this.card(cx + i * 0.036 * lz, y, cz - i * 0.036 * lx, lz * 0.032, 0, -lx * 0.032, 0, size, 0, CYAN, ICE, DETAIL_LAMP, 255, seen * (i === 0 ? shows : close));
      }
      return;
    }
    const blink = smooth(Math.abs((this.seconds + d.owner * 1.7) % 4.7 - 2.4) * 9);
    const open = LENS * (0.08 + 0.92 * blink);
    this.card(cx, y, cz, 0, open, 0, lz * LENS, 0, -lx * LENS, GOLD, WHITE, DETAIL_ROTOR, 255, shows * seen);
    this.card(cx, y, cz, 0, open * 0.8, 0, lz * LENS * 0.8, 0, -lx * LENS * 0.8, GOLD, GOLD, DETAIL_ROTOR, 255, close * seen);
    this.card(cx, y, cz, 0, open * 0.68, 0, lz * LENS * 0.68, 0, -lx * LENS * 0.68, DARK, DARK, DETAIL_TIRE, 255, close * seen);
    this.oval(cx - lz * 0.017, y + open * 0.36, cz + lx * 0.017, 0.022, 0.035, WHITE, WHITE, close * seen * blink, DETAIL_LAMP);
    this.oval(cx, y, cz, LENS * 1.8, open * 1.8, GOLD, GOLD, close * facing * pulse * 0.3, DETAIL_GLOW, 1.3 * GLOW_STEPS);
  }

  draw(f: Frame): void {
    if (this.here === 0) return;
    const p = f.packet, cam = f.cam, first = p.detailCount, t = this.seconds;
    if (first + this.count > MAX_DETAILS) return;
    this.packet = p;
    const sy = Math.sin(cam.yaw), cy = Math.cos(cam.yaw), sp = Math.sin(cam.pitch), cp = Math.cos(cam.pitch);
    this.rx = -cy; this.rz = sy; this.ux = -sy * sp; this.uy = cp; this.uz = -cy * sp;
    const scale = f.viewHeight * POD * 0.5 / Math.tan(cam.fovY * 0.5);
    let from = Infinity, to = -Infinity;
    for (let k = 0; k < POOL; k++) {
      const d = this.list[k]!;
      if (d.owner < 0 || d.shown <= 0) continue;
      const x = d.x - cam.x, y = d.y - cam.y, z = d.z - cam.z;
      if (!cam.boxVisible(x - 0.4, y - 0.4, z - 0.4, x + 0.4, y + 0.4, z + 0.4)) continue;
      const far = Math.sqrt(x * x + y * y + z * z);
      const here = smooth(d.shown) * smooth((far - NEAR_FROM) / (NEAR_TO - NEAR_FROM));
      if (here <= 0) continue;
      const depth = cam.depth(x, y, z);
      if (depth - 2 < from) from = depth - 2;
      if (depth + 2 > to) to = depth + 2;
      // The fine lights fade as the pod shrinks from twelve pixels across to six.
      const close = here * smooth((scale / depth - 3) / 3);
      if (close > 0 && this.night > 0) this.card(x, d.floor + 0.04 - cam.y, z, 0, 0, 0.9, 0.9, 0, 0, CYAN, CYAN, DETAIL_GLOW, 0.3 * GLOW_STEPS, 0.5 * close * this.night * Math.max(0, 1 - (d.y - d.floor) / 4));
      const pulse = d.speaks > 0.001 ? 1 + d.speaks * (0.25 + 0.25 * Math.sin(t * 11)) : 1;
      this.oval(x, y, z, 0.36, 0.26, VIOLET, VIOLET, close * pulse * (0.25 + 0.5 * this.night), DETAIL_GLOW, GLOW_STEPS);
      const lx = Math.sin(d.yaw), lz = Math.cos(d.yaw), facing = -(lx * x + lz * z) / far;
      const bank = 0.45 * (this.rx * d.leanX + this.rz * d.leanZ);
      // Draw the farther fin behind the shell and the nearer one in front.
      const sign = lz * x - lx * z < 0 ? 1 : -1;
      const dx = 0.16 * sign * lz, dz = -0.16 * sign * lx, dy = -bank * (this.rx * dx + this.rz * dz);
      const lean = (facing * sign) * (0.23 + 0.13 * d.ahead + 0.06 * Math.sin(t * 2.4 + d.owner));
      const jet = 0.08 * pulse + d.ahead * 0.04;
      this.fin(x - dx, y - dy, z - dz, bank - lean, here, close, jet);
      this.oval(x, y, z, 0.15, 0.14, DARK, DARK, here, DETAIL_TIRE);
      this.oval(x, y, z, 0.126, POD, SHELL, CYAN, here);
      this.oval(x, y + 0.016, z, 0.118, 0.094, ICE, WHITE, close);
      this.oval(x, y - 0.007, z, 0.115, 0.078, DARK, VIOLET, here);
      this.oval(x, y - 0.008, z, 0.12, 0.084, DARK, DARK, close, DETAIL_TIRE);
      this.face(d, x, y, z, lx, lz, facing, here, close, pulse);
      this.fin(x + dx, y + dy, z + dz, bank + lean, here, close, jet);
    }
    this.packet = null;
    if (p.detailCount > first) f.put.drawDetails(first, p.detailCount - first, DRAW_BLEND, cam.passesOf(from, to));
  }

  /** Where the drone of survivor `owner` is, into `out`: for a test or a tool. False where it has none. */
  place(owner: number, out: number[]): boolean {
    const d = this.of(owner);
    if (!d || d.shown <= 0) return false;
    out[0] = d.x;
    out[1] = d.y;
    out[2] = d.z;
    return true;
  }

  /**
   * The lines the drones are saying, each over its drone, among the frame's other lines: within SPEECH_RANGE of the camera,
   * on screen and not behind the world, the nearest MAX_BUBBLES kept. The own drone's shows from the eye too.
   */
  speech(m: OverheadModel, session: ClientSession, cam: Camera): void {
    const world = session.world, speech = session.speech, tick = session.tickClock, screen = this.at;
    if (!world || this.here === 0) return;
    for (const d of this.list) {
      if (d.owner < 0 || d.shown <= 0) continue;
      const s = speech.get(d.owner + COMPANION);
      if (!s || s.gen !== d.gen) continue;
      const y = d.y + POD * 2.2, dx = d.x - cam.x, dy = y - cam.y, dz = d.z - cam.z, far = Math.hypot(dx, dy, dz);
      if (far > SPEECH_RANGE || !cam.project(d.x, y, d.z, screen) || screen[0]! < 0 || screen[0]! > 1 || screen[1]! < 0 || screen[1]! > 1) continue;
      if (far > 0.05 && castWorld(world, cam.x, cam.y, cam.z, dx / far, dy / far, dz / far, far - 0.05) !== HIT_NONE) continue;
      // Among the others by how far it is: past the most, the farthest is left out.
      let k = m.bubbleCount;
      if (k === MAX_BUBBLES) {
        if (far >= m.bubbles[k - 1]!.far) continue;
        k--;
      } else m.bubbleCount++;
      const b = (m.bubbles[k] ??= { u: 0, v: 0, far: 0, text: "", alpha: 1, looked: false });
      for (; k > 0 && m.bubbles[k - 1]!.far > far; k--) m.bubbles[k] = m.bubbles[k - 1]!;
      m.bubbles[k] = b;
      b.u = screen[0]!;
      b.v = screen[1]!;
      b.far = far;
      b.text = s.text;
      b.alpha = Math.max(0, Math.min(1, (s.seconds - (tick - s.at) / TICK_RATE) / SPEECH_FADE));
      b.looked = false;
    }
  }
}

/** Each page has one session, and so one set of drones; a test may run several pages. */
const all = new WeakMap<ClientSession, Drones>();

/** The drones drawn for the session `s`. */
export function dronesOf(s: ClientSession): Drones {
  let d = all.get(s);
  if (!d) all.set(s, (d = new Drones()));
  return d;
}
