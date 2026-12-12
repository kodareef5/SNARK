// Sir. EE as each page draws him (planning/workstreams/sir-ee.md). He is no entity: a survivor's cue says he is out and
// whether he leads (shared/anim/pose.ts CUE_EE_OUT), and his place comes from that body as it is drawn. Beside the right
// shoulder he lags and settles on a spring; leading, he goes ahead and looks back now and then; called or sent away he
// drifts in or out. He is drawn with the details' cards and no model: a dark pod with a lit rim, one round lens, a ring
// that tilts as he moves, his glow, and by night a little light on the ground under him. The pod, the lens and the ring
// are cards that hide what is behind them, so he is seen against a bright day; the glows are added light, for the night.
// It comes with the led body's code (led-late.ts).

import { CUE_DEAD, CUE_EE_LEADS, CUE_EE_OUT } from "../../shared/anim/pose.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { handleGen, handleIndex } from "../../shared/ids.ts";
import { HIT_NONE, castWorld } from "../../shared/world/ray.ts";
import type { AppFrame } from "./frame.ts";
import { MAX_BUBBLES, SPEECH_RANGE, type OverheadModel } from "./hud.ts";
import type { Camera } from "./render/camera.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_GLOW, DETAIL_LAMP, DETAIL_ROTOR, DETAIL_TIRE, DRAW_BLEND, GLOW_STEPS, MAX_DETAILS } from "./render/packet.ts";
import type { Frame } from "./render/pass.ts";
import { indexOfId } from "./render/scene.ts";
import type { ClientSession } from "./session.ts";
import { COMPANION, SPEECH_FADE } from "./speech.ts";

/** Drones a page draws at the most, the nearest, and the metres from the camera within which a survivor's is drawn. */
export const DRONES_MOST = 8;
export const DRONE_RANGE = 60;
/** Ones still drifting out may be drawn beside the eight. */
const POOL = DRONES_MOST + 4;
/** Lengths his ring is drawn in, and cards a drone is drawn with at the most: the ground's light, the pod's shade, its shell, its core, its glint and his glow, the lens, its pupil and its light, the ring. */
const LENGTHS = 12;
export const DRONE_CARDS = 9 + LENGTHS;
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
/** The radius of the pod, of its lens and of its ring, in metres. A football is 0.22 across. */
const POD = 0.11, LENS = 0.055, RING = 0.21;
/** A length of the ring is a strip of light (packet.ts DETAIL_LAMP): its card's half length, so that eight meet, and half width. */
const RING_LONG = (RING * Math.tan(Math.PI / LENGTHS)) / 0.39, RING_WIDE = 0.05;
/** Seconds between his looks back while he leads, and how long one lasts. */
const LOOK_EVERY = 6.5, LOOK_FOR = 1.6;
/** His colours as the cards' words: cyan, violet, gold, the pod's shell and its shade, and the white of what is hottest. */
const CYAN = 0xffffd635, VIOLET = 0xffff6b9a, GOLD = 0xff4dc2ff, SHELL = 0xff40301f, DARK = 0xff1c1410, WHITE = 0xffffffff;
/** The ring's two colours where a length is hottest: paler violet and paler gold. */
const PALE_VIOLET = 0xffffc4d2, PALE_GOLD = 0xffa8e6ff;
/** Metres from the eye within which he fades, so a camera that passes through him is not blinded. */
const NEAR_FROM = 0.35, NEAR_TO = 1.05;
const PROP = 8;
const TAU = Math.PI * 2;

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
  /** How far he has gone from the shoulder to his place ahead, 0 to 1, and how far his lens has turned to look back. */
  ahead = 0;
  back = 0;
  /** The way his lens looks, radians, and how his ring leans, as a slope each way. */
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
  private readonly cards = new Float32Array(POOL * DRONE_CARDS * DETAIL_FLOATS);
  private readonly words = new Uint32Array(this.cards.buffer);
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
      const far = Math.hypot(r.x[i]! - cam.x, r.y[i]! - cam.y, r.z[i]! - cam.z);
      if (far > DRONE_RANGE || (n === DRONES_MOST && far >= fars[n - 1]!)) continue;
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
      if (d && d.gen !== gen) d = null;
      if (!d) {
        d = this.of(-1);
        if (!d) continue;
        d.owner = id;
        d.gen = gen;
        d.shown = d.ahead = d.back = d.speaks = 0;
        d.left = false;
        d.vx = d.vy = d.vz = d.leanX = d.leanZ = 0;
        d.x = NaN;
      }
      d.out = true;
    }
    let here = 0;
    const tick = s.tickClock, speech = s.speech;
    for (let k = 0; k < POOL; k++) {
      const d = list[k]!;
      if (d.owner < 0) continue;
      // The body he is beside: the own one as it is drawn, or another's among the frame's bodies. With none he goes at once.
      const mine = d.owner === ownId && s.driving < 0, i = mine ? -1 : indexOfId(r, d.owner);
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
      if (!(Math.hypot(tx - d.x, ty - d.y, tz - d.z) < SNAP)) {
        d.x = tx;
        d.y = ty;
        d.z = tz;
        d.vx = d.vy = d.vz = 0;
        d.yaw = facing;
      } else {
        // A damped spring: he lags the body and settles where it stops.
        const damp = 2 * Math.sqrt(SPRING);
        d.vx += (SPRING * (tx - d.x) - damp * d.vx) * dt;
        d.vy += (SPRING * (ty - d.y) - damp * d.vy) * dt;
        d.vz += (SPRING * (tz - d.z) - damp * d.vz) * dt;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.z += d.vz * dt;
      }
      d.floor = by;
      // His lens looks the way the body faces, and back at it for a moment now and then while he leads. Speaking, he
      // looks at whom he speaks to: his own player's eye, or another's survivor.
      const cycle = (this.seconds + d.owner * 1.7) % LOOK_EVERY, looking = leads && d.ahead >= 1 && cycle < LOOK_FOR;
      d.back = looking ? Math.min(1, d.back + dt * 3) : Math.max(0, d.back - dt * 3);
      const want = speaking ? Math.atan2((mine ? cam.x : bx) - d.x, (mine ? cam.z : bz) - d.z) : facing + Math.PI * smooth(d.back);
      d.yaw += Math.atan2(Math.sin(want - d.yaw), Math.cos(want - d.yaw)) * Math.min(1, dt * 9);
      // The ring leans into the way he goes.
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

  /** Cards written this frame, and the camera's right and up, which a card that faces the eye lies along. */
  private n = 0;
  private rx = 0;
  private rz = 0;
  private ux = 0;
  private uy = 0;
  private uz = 0;

  /** A card about (x, y, z) from the camera, its half axes along (ax, ay, az) and across (bx, by, bz), in `colour` and, where its kind has two, `other`. */
  private card(x: number, y: number, z: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, colour: number, other: number, kind: number, grey: number, shows: number): void {
    const cards = this.cards, words = this.words, o = this.n++ * DETAIL_FLOATS;
    cards[o] = x; cards[o + 1] = y; cards[o + 2] = z;
    cards[o + DETAIL.along] = ax; cards[o + DETAIL.along + 1] = ay; cards[o + DETAIL.along + 2] = az;
    cards[o + DETAIL.across] = bx; cards[o + DETAIL.across + 1] = by; cards[o + DETAIL.across + 2] = bz;
    cards[o + DETAIL.floor] = 0;
    words[o + DETAIL.colourA] = colour;
    words[o + DETAIL.colourB] = other;
    words[o + DETAIL.misc] = ((Math.max(1, Math.min(255, Math.round(grey))) << 24) | (Math.max(0, Math.min(255, Math.round(shows * 255))) << 16) | (kind << 8)) >>> 0;
  }

  /** A card of `radius` that faces the eye. */
  private dot(x: number, y: number, z: number, radius: number, colour: number, other: number, kind: number, grey: number, shows: number): void {
    this.card(x, y, z, this.ux * radius, this.uy * radius, this.uz * radius, this.rx * radius, 0, this.rz * radius, colour, other, kind, grey, shows);
  }

  /** The lengths of the ring of drone `d` at (x, y, z) from the camera that are on the far side of his pod, or on the near one. */
  private ring(d: Drone, x: number, y: number, z: number, far: number, near: boolean, shows: number): void {
    // The ring's plane leans as he moves and rocks slowly; its normal is (nx, 1, nz), and (ax, ay, 0) and (bx, by, bz) lie across it.
    const t = this.seconds, nx = d.leanX + 0.28 * Math.sin(t * 0.8 + d.owner), nz = d.leanZ + 0.28 * Math.cos(t * 0.8 + d.owner);
    const ex = 1 / Math.hypot(1, nx), inv = ex / Math.hypot(nx, 1, nz), ax = ex, ay = -nx * ex, bx = inv * nx * nz, by = inv * nz, bz = -inv * (1 + nx * nx);
    for (let k = 0; k < LENGTHS; k++) {
      const w = t * 0.9 + (k * TAU) / LENGTHS, c = Math.cos(w), sn = Math.sin(w);
      // Out from his middle to the length's own, and along it.
      const ox = ax * c + bx * sn, oy = ay * c + by * sn, oz = bz * sn, tx = bx * c - ax * sn, ty = by * c - ay * sn, tz = bz * c;
      const behind = (ox * x + oy * y + oz * z) / far;
      if (behind > 0 === near) continue;
      this.card(x + ox * RING, y + oy * RING, z + oz * RING, ox * RING_WIDE, oy * RING_WIDE, oz * RING_WIDE, tx * RING_LONG, ty * RING_LONG, tz * RING_LONG, k & 1 ? GOLD : VIOLET, k & 1 ? PALE_GOLD : PALE_VIOLET, DETAIL_LAMP, 255, shows * (0.8 - 0.25 * behind));
    }
  }

  /** Writes the cards of every drone that is here into the room the frame kept, and draws them. */
  draw(f: Frame): void {
    if (this.here === 0) return;
    const p = f.packet, cam = f.cam, first = p.detailCount, t = this.seconds;
    if (first + this.count > MAX_DETAILS) return;
    const sy = Math.sin(cam.yaw), cy = Math.cos(cam.yaw), sp = Math.sin(cam.pitch), cp = Math.cos(cam.pitch);
    this.rx = -cy; this.rz = sy; this.ux = -sy * sp; this.uy = cp; this.uz = -cy * sp;
    this.n = 0;
    let from = Infinity, to = -Infinity;
    for (let k = 0; k < POOL; k++) {
      const d = this.list[k]!;
      if (d.owner < 0 || d.shown <= 0) continue;
      const x = d.x - cam.x, y = d.y - cam.y, z = d.z - cam.z, far = Math.hypot(x, y, z) || 1;
      const here = smooth(d.shown) * smooth((far - NEAR_FROM) / (NEAR_TO - NEAR_FROM));
      if (here <= 0) continue;
      const depth = cam.depth(x, y, z);
      if (depth - 2 < from) from = depth - 2;
      if (depth + 2 > to) to = depth + 2;
      // His glows are added light: whole by night, and a third by day, when a tier with no finishing pass shows them too bright.
      const pulse = 1 + 0.5 * d.speaks * (0.5 + 0.5 * Math.sin(t * 11)), glow = here * (0.3 + 0.7 * this.night);
      // A little of his light on what is under him, by night.
      this.card(x, d.floor + 0.04 - cam.y, z, 0, 0, 0.9, 0.9, 0, 0, CYAN, CYAN, DETAIL_GLOW, 0.3 * GLOW_STEPS, 0.5 * here * this.night * Math.max(0, 1 - (d.y - d.floor) / 4));
      this.ring(d, x, y, z, far, false, here);
      // The pod: its dark, its shell with a lit rim, the glow of what is in it and about it, and a glint high on one side.
      this.dot(x, y, z, POD * 1.15, DARK, DARK, DETAIL_TIRE, 255, here);
      this.dot(x, y, z, POD, SHELL, CYAN, DETAIL_ROTOR, 255, here);
      this.dot(x, y, z, POD * 0.9, CYAN, CYAN, DETAIL_GLOW, 2.2 * GLOW_STEPS * pulse, 0.9 * glow);
      this.dot(x, y, z, POD * 3 * pulse, VIOLET, VIOLET, DETAIL_GLOW, 0.6 * GLOW_STEPS, 0.7 * glow * pulse);
      this.dot(x + (this.ux - this.rx) * POD * 0.42, y + this.uy * POD * 0.42, z + (this.uz - this.rz) * POD * 0.42, POD * 0.3, WHITE, WHITE, DETAIL_LAMP, 255, 0.7 * here);
      // The lens, on the side he looks from: a disc on the pod's skin, so it narrows as he turns and is gone from behind.
      const lx = Math.sin(d.yaw), lz = Math.cos(d.yaw), facing = -(lx * x + lz * z) / far;
      if (facing > 0.04) {
        const cx = x + lx * POD * 0.86, cz = z + lz * POD * 0.86, seen = Math.min(1, facing * 4);
        this.card(cx, y, cz, 0, LENS, 0, lz * LENS, 0, -lx * LENS, GOLD, WHITE, DETAIL_ROTOR, 255, here * seen);
        this.card(cx, y, cz, 0, LENS * 0.5, 0, lz * LENS * 0.5, 0, -lx * LENS * 0.5, DARK, DARK, DETAIL_TIRE, 255, here * seen);
        this.dot(cx, y, cz, LENS * 1.5, GOLD, GOLD, DETAIL_GLOW, 1.4 * GLOW_STEPS * pulse, 0.8 * glow * seen * facing);
      }
      this.ring(d, x, y, z, far, true, here);
    }
    const n = this.n;
    if (n === 0) return;
    p.detailWords.set(this.words.subarray(0, n * DETAIL_FLOATS), first * DETAIL_FLOATS);
    p.detailCount = first + n;
    f.put.drawDetails(first, n, DRAW_BLEND, cam.passesOf(from, to));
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
