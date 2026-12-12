// Each drone follows its survivor's cue. Its pose, lights and speech live in the late client.

import { CUE_DEAD, CUE_EE_LEADS, CUE_EE_OUT } from "../../shared/anim/pose.ts";
import { rayCapsule } from "../../shared/anim/skeleton.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { handleGen, handleIndex } from "../../shared/ids.ts";
import { HIT_NONE, castWorld } from "../../shared/world/ray.ts";
import { flatBodies } from "./assets/tiers.ts";
import type { AppFrame } from "./frame.ts";
import { MAX_BUBBLES, SPEECH_RANGE, type OverheadModel } from "./hud.ts";
import type { Camera } from "./render/camera.ts";
import { BONE_FLOATS, DETAIL, DETAIL_FLOATS, DETAIL_GLOW, DRAW_BLEND, DRAW_PLAIN, DRAW_SKINNED, GLOW_STEPS, MAX_BONES, MAX_DETAILS, TRANSIENT_BUFFER, type FramePacket } from "./render/packet.ts";
import type { Frame } from "./render/pass.ts";
import { indexOfId } from "./render/scene.ts";
import type { ClientSession } from "./session.ts";
import { COMPANION, SPEECH_FADE } from "./speech.ts";

/** Drones a page draws at the most, the nearest, and the metres from the camera within which a survivor's is drawn. */
export const DRONES_MOST = 8;
export const DRONE_RANGE = 60;
/** Ones still drifting out may be drawn beside the eight. */
const POOL = DRONES_MOST + 4;
// The only cards are light from the eye and two short exhaust plumes.
export const DRONE_CARDS = 3;
const BONES = 5, RADIUS = 0.4, FLAGS = DRAW_SKINNED | DRAW_PLAIN;
const WALK_SPEED = 1.8;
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
const SPEECH_OVER = 0.25;
/** Seconds between his looks back while he leads, and how long one lasts. */
const LOOK_EVERY = 6.5, LOOK_FOR = 1.6;
const ICE = 0xffffe36e, GOLD = 0xff47baff;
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
  /** The last position of the survivor he follows. */
  bx = 0;
  by = 0;
  bz = 0;
  /** How much of him is here, 0 to 1, and whether he is wanted this frame. */
  shown = 0;
  out = false;
  row = -1;
  /** How far he has gone from the shoulder to his place ahead, 0 to 1. */
  ahead = 0;
  /** The way his lens looks, radians, and how his fins lean, as a slope each way. */
  yaw = 0;
  pitch = 0;
  leanX = 0;
  leanZ = 0;
  /** How much he speaks, 0 to 1. */
  speaks = 0;
  /** The previous level sets the switching distance. A negative batch skips this frame. */
  lod = -1;
  batch = -1;
  size = 0;
  light = 0;
  /** Beside the left shoulder: where his own player's camera looks over the right one, he would be in the middle of the view. */
  left = false;
}

// The rigid pieces use bind-space vertices. Keep the joint fixed in its parent as the piece turns.
function turn(b: Float32Array, at: number, parent: number, x: number, y: number, z: number, yaw: number, pitch: number, roll: number, size = 1): void {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
  for (let k = 0; k < BONE_FLOATS; k += 4) {
    const row = at + k, base = parent + k;
    const u = parent < 0 ? (k === 0 ? size : 0) : b[base]!;
    const v = parent < 0 ? (k === 4 ? size : 0) : b[base + 1]!;
    const w = parent < 0 ? (k === 8 ? size : 0) : b[base + 2]!;
    const right = u * cy - w * sy, forward = u * sy + w * cy, up = v * cp - forward * sp;
    b[row] = right * cr + up * sr;
    b[row + 1] = up * cr - right * sr;
    b[row + 2] = forward * cp + v * sp;
    b[row + 3] = parent < 0 ? (k === 0 ? x : k === 4 ? y : z)
      : b[base + 3]! + (u - b[row]!) * x + (v - b[row + 1]!) * y + (w - b[row + 2]!) * z;
  }
}

// A short additive wisp along a moving part's local up axis, with its width facing the viewer.
function glow(p: FramePacket, at: number, x: number, y: number, z: number, width: number, height: number, tint: number, light: number): void {
  if (light < 0.01) return;
  const b = p.bones;
  const cx = b[at]! * x + b[at + 1]! * y + b[at + 2]! * z + b[at + 3]!;
  const cy = b[at + 4]! * x + b[at + 5]! * y + b[at + 6]! * z + b[at + 7]!;
  const cz = b[at + 8]! * x + b[at + 9]! * y + b[at + 10]! * z + b[at + 11]!;
  const ax = b[at + 1]!, ay = b[at + 5]!, az = b[at + 9]!;
  const bx = ay * cz - az * cy, by = az * cx - ax * cz, bz = ax * cy - ay * cx;
  const wide = width / Math.max(0.001, Math.hypot(bx, by, bz));
  const cards = p.details, words = p.detailWords, o = p.detailCount++ * DETAIL_FLOATS;
  cards[o] = cx; cards[o + 1] = cy; cards[o + 2] = cz;
  cards[o + DETAIL.along] = ax * height; cards[o + DETAIL.along + 1] = ay * height; cards[o + DETAIL.along + 2] = az * height;
  cards[o + DETAIL.across] = bx * wide; cards[o + DETAIL.across + 1] = by * wide; cards[o + DETAIL.across + 2] = bz * wide;
  cards[o + DETAIL.floor] = 0;
  words[o + DETAIL.colourA] = words[o + DETAIL.colourB] = tint;
  words[o + DETAIL.misc] = (GLOW_STEPS << 24) | (Math.min(255, Math.round(light * 255)) << 16) | (DETAIL_GLOW << 8);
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
  private camera: Camera | null = null;
  private drawn = 0;
  private readonly at = [0, 0, 0];

  /** The drone of the survivor of index `owner`, or null. */
  of(owner: number): Drone | null {
    for (let k = 0; k < POOL; k++) if (this.list[k]!.owner === owner) return this.list[k]!;
    return null;
  }

  /** Once a frame, after the own body is posed: who has a drone, and where each is now. `orbiting` says the orbit camera has the view, which is then not from the eye whatever the player chose. */
  step(f: AppFrame, orbiting = false): void {
    const s = f.session, r = f.remote, cam = f.cam, list = this.list, rows = this.rows, fars = this.fars;
    const person = s.ownKind, dt = Math.max(0, Math.min(0.05, f.dt / 1000));
    this.drawn = 0;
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
        d.lod = -1;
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
      const shoulder = eye ? Math.min(EYE_SIDE, Math.max(0.42, EYE_BEFORE * cam.aspect * Math.tan(cam.fovY / 2) - 0.36)) : d.left ? -SIDE : SIDE;
      const side = shoulder * (1 - a) + AHEAD_SIDE * a + 0.5 * come;
      const over = tall + (eye ? EYE_OVER : OVER) * (1 - a) + AHEAD_OVER * a + 1.5 * come + 0.045 * Math.sin(this.seconds * 1.9 + d.owner);
      const tx = bx + fx * before - fz * side, ty = by + over, tz = bz + fz * before + fx * side;
      // Carry him with the survivor above walking pace so the spring cannot leave him behind the camera.
      const mx = bx - d.bx, my = by - d.by, mz = bz - d.bz;
      const move2 = mx * mx + my * my + mz * mz, walk = WALK_SPEED * dt;
      if (move2 > walk * walk && move2 < SNAP * SNAP) {
        const carry = 1 - walk / Math.sqrt(move2);
        d.x += mx * carry;
        d.y += my * carry;
        d.z += mz * carry;
      }
      d.bx = bx;
      d.by = by;
      d.bz = bz;
      const dx = tx - d.x, dy = ty - d.y, dz = tz - d.z;
      if (!(dx * dx + dy * dy + dz * dz < SNAP * SNAP)) {
        d.x = tx;
        d.y = ty;
        d.z = tz;
        d.vx = d.vy = d.vz = 0;
        d.yaw = facing;
        d.pitch = 0;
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
      // At rest he watches his owner. While leading he looks back every few seconds and when he speaks.
      const cycle = (this.seconds + d.owner * 1.7) % LOOK_EVERY;
      const looking = !leads || speaking || (d.ahead >= 1 && cycle < LOOK_FOR);
      const lx = (mine ? cam.x : bx) - d.x, ly = (mine ? cam.y : by + tall * 0.9) - d.y, lz = (mine ? cam.z : bz) - d.z;
      const want = looking ? Math.atan2(lx, lz) : facing;
      const pitch = looking ? Math.max(-0.35, Math.min(0.35, Math.atan2(ly, Math.sqrt(lx * lx + lz * lz)))) : 0;
      d.pitch += (pitch - d.pitch) * Math.min(1, dt * 7);
      const delta = want - d.yaw;
      d.yaw += (delta - Math.round(delta / TAU) * TAU) * Math.min(1, dt * 8);
      // The fins bank into motion.
      const ease = Math.min(1, dt * 5);
      d.leanX += (Math.max(-0.6, Math.min(0.6, d.vx * 0.16)) - d.leanX) * ease;
      d.leanZ += (Math.max(-0.6, Math.min(0.6, d.vz * 0.16)) - d.leanZ) * ease;
      d.speaks += ((speaking ? 1 : 0) - d.speaks) * Math.min(1, dt * 8);
    }
    this.here = here;
    this.count = here * DRONE_CARDS;
    if (f.scene.drones !== this) f.scene.drones = this;
  }

  private pose(p: FramePacket, d: Drone, x: number, y: number, z: number): void {
    const root = p.boneCount * BONE_FLOATS, b = p.bones;
    p.boneCount += BONES;
    const c = Math.cos(d.yaw), s = Math.sin(d.yaw), phase = this.seconds + d.owner * 1.7;
    const bank = 0.5 * (s * d.leanZ - c * d.leanX), pitch = d.pitch - 0.34 * (s * d.leanX + c * d.leanZ);
    turn(b, root, -1, x, y, z, d.yaw, pitch, bank, d.size);
    // Below 15 pixels the iris and wing motion each span less than a pixel.
    if (d.light === 0) {
      for (let j = 1; j < BONES; j++) b.copyWithin(root + j * BONE_FLOATS, root, root + BONE_FLOATS);
      return;
    }
    const light = p.detailCount + DRONE_CARDS <= MAX_DETAILS ? d.light : 0;
    const sweep = 0.26 * smooth(d.ahead), flare = 0.045 * Math.sin(phase * 2.6) + sweep * 0.4;
    for (let side = -1; side <= 1; side += 2) {
      const wing = root + (side < 0 ? 1 : 2) * BONE_FLOATS;
      turn(b, wing, root, 0.138 * side, 0.005, -0.03, sweep * side, 0, flare * side - 0.35 * bank);
      if (light) {
        const flicker = Math.sin(phase * 31 + side), jet = 0.078 + 0.04 * d.ahead + 0.008 * flicker;
        glow(p, wing, 0.203 * side, -0.113 - jet * 0.36, -0.046, 0.046 * d.size, jet, ICE, light * (0.56 + 0.08 * flicker));
      }
    }
    const lens = root + 3 * BONE_FLOATS, iris = lens + BONE_FLOATS;
    const talk = d.speaks * (0.6 + 0.4 * Math.sin(phase * 14));
    turn(b, lens, root, 0, 0.002, 0.117, 0.052 * Math.sin(phase * 1.7), 0.03 * Math.sin(phase * 2.3) + 0.034 * talk, 0);
    const blink = smooth(Math.abs(phase % 4.7 - 2.4) * 9);
    const radius = 0.94 + 0.035 * Math.sin(phase * 2.1) + 0.12 * talk, open = radius * (0.08 + 0.92 * blink);
    for (let i = 0; i < BONE_FLOATS; i += 4) {
      b[iris + i] = b[lens + i]! * radius;
      b[iris + i + 1] = b[lens + i + 1]! * open;
      b[iris + i + 2] = b[lens + i + 2]!;
      b[iris + i + 3] = b[lens + i + 3]! + (b[lens + i + 1]! - b[iris + i + 1]!) * 0.002;
    }
    if (light) {
      const facing = -(b[lens + 2]! * x + b[lens + 6]! * y + b[lens + 10]! * z) / Math.hypot(x, y, z);
      glow(p, iris, 0, 0.002, 0.183, 0.105 * d.size, 0.105, GOLD, light * facing * blink * (0.19 + 0.26 * talk));
    }
  }

  draw(f: Frame): void {
    this.drawn = 0;
    if (this.here === 0) return;
    this.camera = f.cam;
    const { packet: p, cam, assets, put, tier, casting } = f;
    const mesh = assets.table.find("core:sir_ee");
    if (mesh < 0 || !assets.known(mesh)) return;
    const draws = Math.min(tier.budget.draws, put.limit), bones = Math.min(tier.bones, MAX_BONES);
    const errors = assets.table.error[mesh]!, r = RADIUS;
    const finest = flatBodies(tier) ? assets.table.flat[mesh]! : 0;
    let batches = 0;
    for (let k = 0; k < POOL; k++) {
      const d = this.list[k]!;
      d.batch = -1;
      if (d.owner < 0 || d.shown <= 0) continue;
      const x = d.x - cam.x, y = d.y - cam.y, z = d.z - cam.z;
      if (!cam.boxVisible(x - r, y - r, z - r, x + r, y + r, z + r)) continue;
      const far = Math.sqrt(x * x + y * y + z * z);
      d.size = smooth(d.shown) * smooth((far - NEAR_FROM) / (NEAR_TO - NEAR_FROM));
      if (d.size < 0.01) continue;
      // The extra margin before dropping a level keeps the hover from switching it on every bob.
      const pixels = 0.59 * assets.scale / far;
      const fine = far <= (d.lod === 0 ? 5.4 : 5) || pixels >= (d.lod === 0 ? 60 : 65);
      const medium = pixels >= (d.lod === 1 ? 20 : 22), coarse = pixels >= (d.lod === 2 ? 8 : 9);
      const least = fine ? 0 : medium ? 1 : coarse ? 2 : 3;
      d.lod = assets.choose(errors, far, d.lod, Math.max(least, finest));
      assets.wantTextured(mesh, d.lod, far);
      const held = assets.heldLevel(mesh, d.lod);
      if (held < 0) continue;
      // Several levels may share one fallback while the finer meshes are in flight.
      const textured = held === d.lod ? -1 : assets.texturedLevel(mesh, d.lod, held);
      d.batch = textured < 0 ? held : textured;
      d.light = d.size * smooth((pixels - 15) / 16);
      batches |= 1 << d.batch;
    }
    const cards = p.detailCount;
    let lights = 0;
    for (let level = 0; batches; level++, batches >>>= 1) {
      if (!(batches & 1)) continue;
      const first = p.transientCount, before = p.detailCount;
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      let shadows = 0, batch = 0;
      for (let k = 0; k < POOL; k++) {
        const d = this.list[k]!;
        if (d.batch !== level) continue;
        if (p.boneCount + BONES > bones || p.transientCount >= p.transientIds.length || p.drawCount + put.doubled >= draws) break;
        const x = d.x - cam.x, y = d.y - cam.y, z = d.z - cam.z;
        const i = p.transientCount++;
        f.transient.setSkinned(i, p.boneCount, 0);
        p.transientIds[i] = 0;
        this.pose(p, d, x, y, z);
        batch |= 1 << k;
        x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); z0 = Math.min(z0, z - r);
        x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r); z1 = Math.max(z1, z + r);
        if (casting.on) shadows |= casting.castBox(x - r, y - r, z - r, x + r, y + r, z + r) & casting.cascades.fits(r);
      }
      const count = p.transientCount - first;
      if (!count) break;
      const start = p.drawCount, passes = cam.passes(x0, y0, z0, x1, y1, z1);
      const sections = Math.max(1, assets.table.sections[mesh]![level]!.length / 3);
      if (start + put.doubled + sections * (passes === 3 ? 2 : 1) <= draws)
        put.draw(mesh, level, TRANSIENT_BUFFER, first, count, 0, 0, 0, FLAGS, passes);
      if (p.drawCount === start) {
        p.boneCount -= BONES * count;
        p.transientCount = first;
        p.detailCount = before;
        continue;
      }
      this.drawn |= batch;
      put.boxRows(start, p.drawCount, x0, y0, z0, x1, y1, z1);
      if (shadows) casting.castBody(mesh, level, first, count, FLAGS, shadows, 0);
      if (p.detailCount > before) lights |= passes;
    }
    if (lights && p.drawCount + put.doubled + (lights === 3 ? 2 : 1) <= draws) put.drawDetails(cards, p.detailCount - cards, DRAW_BLEND, lights);
    else p.detailCount = cards;
  }

  /** Only the closest drone drawn under the pointer can take the press. */
  picked(s: ClientSession, u: number, v: number, touchHeight = 0): boolean {
    const cam = this.camera, world = s.world;
    if (!cam || !world || !this.drawn || s.driving >= 0 || !s.ee || !(s.ee.bits & 1)) return false;
    const win = cam.window;
    if (2 * u - 1 < win[0]! || 2 * u - 1 > win[2]! || 1 - 2 * v < win[1]! || 1 - 2 * v > win[3]!) return false;
    cam.ray(u, v, this.at);
    const dx = this.at[0]!, dy = this.at[1]!, dz = this.at[2]!;
    let front: Drone | null = null, far = Infinity;
    for (let k = 0; k < POOL; k++) {
      if (!(this.drawn & (1 << k))) continue;
      const d = this.list[k]!;
      // The capsule spans both wings. A thumb gets a target at least 44 CSS pixels tall.
      const span = 0.14 * d.size, x = Math.cos(d.yaw) * span, z = -Math.sin(d.yaw) * span;
      const depth = cam.depth(d.x - cam.x, d.y - cam.y, d.z - cam.z);
      if (depth <= cam.near) continue;
      const r = 0.16 * d.size;
      const pad = touchHeight ? Math.max(0, 44 * Math.tan(cam.fovY / 2) * depth / touchHeight - r) : 0;
      const t = rayCapsule(cam.x, cam.y, cam.z, dx, dy, dz, d.x - x, d.y, d.z - z, d.x + x, d.y, d.z + z, r + pad);
      // A larger tap target cannot pull a drone through the wall in front of it.
      if (t >= 0 && t + pad < far) { front = d; far = t + pad; }
    }
    return !!front && front.out && front.owner === handleIndex(s.ownHandle) && front.gen === handleGen(s.ownHandle)
      && castWorld(world, cam.x, cam.y, cam.z, dx, dy, dz, far) === HIT_NONE;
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
    for (let n = 0; n < POOL; n++) {
      const d = this.list[n]!;
      if (d.owner < 0 || d.shown <= 0) continue;
      const s = speech.get(d.owner + COMPANION);
      if (!s || s.gen !== d.gen) continue;
      const y = d.y + SPEECH_OVER, dx = d.x - cam.x, dy = y - cam.y, dz = d.z - cam.z, far = Math.hypot(dx, dy, dz);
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
