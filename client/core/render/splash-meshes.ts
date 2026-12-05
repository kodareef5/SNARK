// Water thrown up as small meshes on the tiers that draw them (Tier.splashMeshes): a plunge's crown, a sheet that rises
// round the hole a body makes, flares, fingers out at its rim and falls back; its column, the jet that rises from the
// middle once the hole closes, its tapered tip fraying as it folds back; and a planing hull's bow sheet, thrown low, outward and
// back along the hull from each spray socket. Each is a mesh made at pack time (tools/pack/splash.ts) shaped in the
// vertex text from its age alone, as the fire's are (fire-light.ts), so nothing but its twenty bytes is written a frame.
//
// Lengths scale with the hit's size L and times with the root of it, and nothing rises higher than v² / 2g of the speed
// it went in at. The fragment text erodes the sheet by a noise seeded per instance, holes opening into threads, mirrors
// the sky where it is thin, whitens where it is thick with air, and lights it by the sun and sky as the details' water
// is lit (detailtext.ts), in the sun's shadow. The particles of the same hit step back where these draw (splashes.ts).
//
// The functions are written twice: GLSL for the card, and the same arithmetic in TypeScript for the software renderer
// (tools/snap/splash.ts) and the tests, which run the GLSL's own text against it.

import type { CreatureAnim } from "../../../shared/anim/creature.ts";
import { boneToModel, solve } from "../../../shared/anim/skeleton.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { contactTime, wetFraction } from "./splash-contact.ts";
import { INSTANCE_BYTES } from "../../../shared/pack/pack.ts";
import { vehiclePoint, vehicleRotation } from "../../../shared/sim/vehicle-frame.ts";
import { quatRotate } from "../../../shared/math/quat.ts";
import { CUE_DEAD } from "../../../shared/anim/pose.ts";
import type { Assets } from "../assets/assets.ts";
import { TILED_GLSL, tiled } from "../tiled-noise.ts";
import type { WaterHit, WaterHitReader, WaterHitRing } from "../water-hits.ts";
import { AIR } from "./atmosphere.ts";
import type { Camera } from "./camera.ts";
import type { Draws } from "./draws.ts";
import { DRAW_BLEND, DRAW_PLAIN, DRAW_SPLASH, PASS_FAR, PASS_NEAR, TRANSIENT_BUFFER, type FramePacket } from "./packet.ts";
import type { Frame, Pass } from "./pass.ts";
import { SHADOW_GLSL } from "./shadowtext.ts";
import { LIGHT } from "./surface.ts";
import { MESH_LEAST, meshWeight, meshesDraw } from "./splash-weight.ts";

// How a plunge is shared with its particles is in a file of its own, which the first frame's script holds.
export { MESH_LEAST, meshWeight, meshesDraw } from "./splash-weight.ts";

/** What a draw of splash meshes is, in its effect's x. */
export const SPLASH_CROWN = 0;
export const SPLASH_COLUMN = 1;
export const SPLASH_RIBBON = 2;
/** The mesh ids, by kind (tools/pack/splash.ts makes them). */
export const SPLASH_MESHES = ["core:splash_crown", "core:splash_column", "core:splash_ribbon"] as const;

/** A tube vertex's colour byte at the seam's far side, a whole turn: under the palette's regions, and a multiple of every level's columns. */
export const SPLASH_TURN = 192;
/** An instance's age is told in these to a second, its size in these to a metre, and its speed in these to a metre a second. */
export const AGE_STEPS = 4096;
export const SIZE_STEPS = 64;
export const SPEED_STEPS = 8;
/** The most a plunge's sheet leans along the way the body went in, as metres across for each metre up. */
export const LEAN_MOST = 0.35;
// Road impacts last under four seconds. Their clock leaves six bits for travel tilt.
const ROAD_CLOCK = 32768, ROAD_AGE = 128;
/** A hull's speed is told in these to a metre a second. */
export const HULL_STEPS = 4;
/** A bow sheet's noise flows with the water on a clock that comes round in this many seconds, at this many cells a second. */
export const RIBBON_TURN = 4;
export const RIBBON_RATE = 6;

/** A hull throws a bow sheet past this share of its planing speed, whole past the second. */
export const BOW_FROM = 0.5;
export const BOW_WHOLE = 1;

const G = 9.81;
const TAU = 6.2831853;
/** A crown's rim rises to CROWN_HIGH × L × its speed's share of CROWN_FULL (0.4 to 1.6), but never past CROWN_CAP of v² / 2g. */
export const CROWN_HIGH = 1.05, CROWN_FULL = 6, CROWN_CAP = 0.8;
/** A flat slap's crown: lower, wider and leaning out more. */
export const SQUAT_HIGH = 0.45, SQUAT_WIDE = 1.5, SQUAT_LEAN = 1.6;
/** The column rises JET_AFTER × sqrt(L / g) after the hit, as splashes.ts COLUMN_AFTER does, to JET_HIGH × L by the same share, but never past JET_CAP of v² / 2g. */
export const JET_AFTER = 2.2, JET_HIGH = 1.05, JET_CAP = 0.6;
/** A bow sheet's water as shares of the hull's speed: back along it, out and fanned across, up and risen across, and a little up whatever it goes. */
const RIB_BACK = 0.6, RIB_OUT = 0.24, RIB_FAN = 0.14, RIB_UP = 0.06, RIB_RISE = 0.18, RIB_LIFT = 0.7;
/** Past this many metres a second a bow sheet rises no higher. */
const RIB_MOST = 12;
/** How much of what is behind it a sheet hides where it is a clear film, and where it is white or mirrors whole. */
export const SHEET_HIDES = 0.5;
/** Water in the air scatters the sun's light most on the way it goes (detailtext.ts waterScatter's numbers). */
const SCATTER_BASE = 0.5, SCATTER_FORWARD = 1.6, SCATTER_POWER = 6;
/** How a sheet takes the sun by the way it faces: a share whatever, more on the lit side, and some through it. */
const SIDE_BASE = 0.35, SIDE_LIT = 0.75, SIDE_THROUGH = 0.3;
/** The sun's glint off a clear sheet. */
const GLINT = 3, GLINT_POWER = 80;
/** The colour thin water takes before the light (detailtext.ts WATER_THIN). */
const THIN = [0.55, 0.68, 0.78] as const;

const clamp = (v: number, a = 0, b = 1): number => (v < a ? a : v > b ? b : v);
const fract = (v: number): number => v - Math.floor(v);
const smoothstep = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : String(v));


/** How high a crown's rim rises for a hit `size` across going in at `speed`, in metres; a slap's is squat. */
export function crownHigh(size: number, speed: number, squat = false): number {
  const h = Math.min(CROWN_HIGH * size * clamp(speed / CROWN_FULL, 0.4, 1.6), (CROWN_CAP * speed * speed) / (2 * G));
  return squat ? h * SQUAT_HIGH : h;
}

/** How high a column rises, in metres. */
export function jetHigh(size: number, speed: number): number {
  return Math.min(JET_HIGH * size * clamp(speed / CROWN_FULL, 0.4, 1.6), (JET_CAP * speed * speed) / (2 * G));
}

/** Seconds a crown's rim takes to rise to its height, and a column's head. */
export const risesIn = (high: number): number => Math.max(0.05, Math.sqrt((2 * high) / G));
/** How far from its middle a crown's rim is `age` seconds after the hit, as the vertex text places it, but for its wave and lean. */
export function crownReach(size: number, speed: number, squat: boolean, age: number): number {
  const high = crownHigh(size, speed, squat), tau = Math.min(age / risesIn(high), 2);
  const foot = size * (0.46 + 0.52 * Math.sqrt(tau)) * (squat ? SQUAT_WIDE : 1);
  const spread = high * (0.82 + 0.64 * tau) * Math.min(1, tau * 2.8);
  return foot + spread * (squat ? SQUAT_LEAN : 1);
}

/** Seconds after the hit its column starts. */
export const jetFrom = (size: number): number => JET_AFTER * Math.sqrt(size / G);
/** Seconds a hit's crown and column last. */
export function splashLife(size: number, speed: number, squat = false): number {
  const crown = 2 * risesIn(crownHigh(size, speed, squat));
  return squat ? crown : Math.max(crown, jetFrom(size) + 2 * risesIn(jetHigh(size, speed)));
}

/**
 * Writes a hit's crown or column as instance `i` of `bytes`: its place on the water at (x, y, z) from the eye, `age`
 * seconds since the hit, its size and speed in, its seed from 0 to 1, the way (leanX, leanZ) it leans, -1 to 1 of
 * LEAN_MOST, how much of it shows, and whether it is a slap's, low and wide.
 */
export function putSplash(bytes: Uint8Array, i: number, x: number, y: number, z: number, age: number, size: number, speed: number, seed: number, leanX: number, leanZ: number, shows: number, squat: boolean, yaw = 0, aspect = 1, lead = 0): void {
  const at = i * INSTANCE_BYTES;
  const view = new DataView(bytes.buffer, bytes.byteOffset + at, INSTANCE_BYTES);
  view.setFloat32(0, x, true);
  view.setFloat32(4, y, true);
  view.setFloat32(8, z, true);
  view.setUint16(12, Math.min(ROAD_CLOCK - 1, Math.max(0, Math.round(age * AGE_STEPS))), true);
  bytes[at + 14] = Math.max(1, Math.min(255, Math.round(size * SIZE_STEPS)));
  bytes[at + 15] = Math.max(1, Math.min(255, Math.round(speed * SPEED_STEPS)));
  bytes[at + 16] = Math.round(clamp(seed) * 255);
  bytes[at + 17] = Math.round(clamp(leanX, -1, 1) * 127) + 128;
  bytes[at + 18] = Math.round(clamp(leanZ, -1, 1) * 127) + 128;
  bytes[at + 19] = Math.round(clamp(shows) * 127) | (squat ? 128 : 0);
  if (aspect > 1 || lead > 0) {
    const tiltX = Math.round(3 * clamp(leanX, -1, 1)) + 3, tiltZ = Math.round(3 * clamp(leanZ, -1, 1)) + 3;
    view.setUint16(12, ROAD_CLOCK | (tiltX << 12) | (tiltZ << 9) | clamp(Math.round(age * ROAD_AGE), 0, 511), true);
    bytes[at + 17] = Math.round(256 * fract(yaw / TAU)) & 255;
    bytes[at + 18] = (Math.round(7.5 * clamp(aspect - 1, 0, 2)) << 4) | Math.round(15 * clamp(lead));
  }
}

/**
 * Writes a bow sheet as instance `i` of `bytes`: its spray socket at (x, y, z) from the eye, on the water, the clock's
 * phase from 0 to 1 of RIBBON_TURN, the hull's speed, how much of it shows, its seed, the hull's unit way ahead (fx, fz),
 * its `side` (1 to its right, -1 to its left) and how far it is on the outside of a turn, -1 to 1.
 */
export function putRibbon(bytes: Uint8Array, i: number, x: number, y: number, z: number, phase: number, speed: number, shows: number, seed: number, fx: number, fz: number, side: number, outside: number): void {
  const at = i * INSTANCE_BYTES;
  const view = new DataView(bytes.buffer, bytes.byteOffset + at, INSTANCE_BYTES);
  view.setFloat32(0, x, true);
  view.setFloat32(4, y, true);
  view.setFloat32(8, z, true);
  view.setUint16(12, Math.round(fract(phase) * 65535), true);
  bytes[at + 14] = Math.max(1, Math.min(255, Math.round(speed * HULL_STEPS)));
  bytes[at + 15] = Math.round(clamp(shows) * 255);
  bytes[at + 16] = Math.round(clamp(seed) * 255);
  bytes[at + 17] = Math.round(clamp(fx, -1, 1) * 127) + 128;
  bytes[at + 18] = Math.round(clamp(fz, -1, 1) * 127) + 128;
  bytes[at + 19] = Math.round((clamp(outside, -1, 1) + 1) * 63.5) | (side > 0 ? 128 : 0);
}

/** A vertex as the vertex text leaves it: where it is from the eye, its normal, round and along the sheet, and seconds along a bow sheet. */
export const SPLASH_VERTEX_FLOATS = 9;
/** What is the same over an instance, as the vertex text hands it on: how far through its life (a crown's in its rim's rise, a column's in its head's, a bow sheet's clock in seconds), its seed, how much shows, and its size. */
export const splashFlat = new Float64Array(4);

const ribbonPoint = new Float64Array(3);
/**
 * Where a bow sheet's water is, from its socket, `s` along its flight (0 to 1) and `q` across it (0 low and in to 1 high
 * and out), for a hull at `speed` ahead along (fx, fz) and out along (ox, oz), into `ribbonPoint`; seconds along in the fourth.
 */
function ribbonAt(s: number, q: number, speed: number, outside: number, fx: number, fz: number, ox: number, oz: number): number {
  const back = RIB_BACK * speed, out = speed * (RIB_OUT + RIB_FAN * q) * (1 + 0.4 * outside), up = RIB_LIFT + Math.min(speed, RIB_MOST) * (RIB_UP + RIB_RISE * q);
  const t = s * 1.9 * up / G;
  ribbonPoint[0] = (-back * fx + out * ox) * t;
  ribbonPoint[1] = up * t - 0.5 * G * t * t;
  ribbonPoint[2] = (-back * fz + out * oz) * t;
  return t;
}

/** A column's radius at `v` up it, `sigma` through its head's rise, for a hit `size` across. */
function jetRadius(v: number, sigma: number, size: number): number {
  const taper = 1 - v;
  const skirt = 0.21 * taper * taper * taper * taper;
  const stem = 0.085 * taper * (1.22 - 0.24 * smoothstep(0.5, 1.55, sigma));
  return size * (skirt + stem);
}

/**
 * A vertex of a draw of `kind` (SPLASH_), into `out` (SPLASH_VERTEX_FLOATS) and `splashFlat`. A tube's vertex is at
 * (ca, sa) round it, `v` up it and `turn` round it (its colour byte over SPLASH_TURN); a bow sheet's at `ca` along it and
 * `sa` across. The instance is at `at` of `bytes`, as `putSplash` or `putRibbon` wrote it.
 */
export function splashVertex(out: Float64Array, kind: number, ca: number, sa: number, v: number, turn: number, bytes: Uint8Array, at: number): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset + at, INSTANCE_BYTES);
  const px = view.getFloat32(0, true), py = view.getFloat32(4, true), pz = view.getFloat32(8, true);
  const clock = view.getUint16(12, true);
  const seed = bytes[at + 16]! / 255;
  if (kind === SPLASH_RIBBON) {
    const speed = bytes[at + 14]! / HULL_STEPS, shows = bytes[at + 15]! / 255;
    let fx = (bytes[at + 17]! - 128) / 127, fz = (bytes[at + 18]! - 128) / 127;
    const fl = Math.hypot(fx, fz) || 1;
    fx /= fl;
    fz /= fl;
    const side = bytes[at + 19]! >= 128 ? 1 : -1, outside = (bytes[at + 19]! & 127) / 63.5 - 1;
    const ox = side * fz, oz = -side * fx;
    const s = ca, q = sa;
    const t = ribbonAt(s, q, speed, outside, fx, fz, ox, oz);
    const x = ribbonPoint[0]!, y = ribbonPoint[1]!, z = ribbonPoint[2]!;
    ribbonAt(s + 0.01, q, speed, outside, fx, fz, ox, oz);
    const ax = ribbonPoint[0]! - x, ay = ribbonPoint[1]! - y, az = ribbonPoint[2]! - z;
    ribbonAt(s, q + 0.01, speed, outside, fx, fz, ox, oz);
    const bx = ribbonPoint[0]! - x, by = ribbonPoint[1]! - y, bz = ribbonPoint[2]! - z;
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    out[0] = px + x;
    out[1] = py + y;
    out[2] = pz + z;
    out[3] = nx;
    out[4] = ny;
    out[5] = nz;
    out[6] = q;
    out[7] = s;
    out[8] = t;
    splashFlat[0] = (clock / 65535) * RIBBON_TURN;
    splashFlat[1] = seed;
    splashFlat[2] = shows;
    splashFlat[3] = 0.5;
    return;
  }
  const road = clock >= ROAD_CLOCK;
  const age = road ? (clock & 511) / ROAD_AGE : clock / AGE_STEPS;
  const size = bytes[at + 14]! / SIZE_STEPS, speed = bytes[at + 15]! / SPEED_STEPS;
  const leanX = LEAN_MOST * (road ? (((clock >> 12) & 7) - 3) / 3 : (bytes[at + 17]! - 128) / 127);
  const leanZ = LEAN_MOST * (road ? (((clock >> 9) & 7) - 3) / 3 : (bytes[at + 18]! - 128) / 127);
  const aspect = road ? 1 + (bytes[at + 18]! >> 4) / 7.5 : 1;
  const lead = road ? (bytes[at + 18]! & 15) / 15 : 0;
  const yaw = road ? bytes[at + 17]! * (TAU / 256) : 0;
  const axisX = Math.sin(yaw), axisZ = Math.cos(yaw);
  const duration = contactTime(size, aspect, lead, speed), wet = wetFraction(age, duration);
  const center = size * aspect * lead * wet;
  const shows = (bytes[at + 19]! & 127) / 127, squat = bytes[at + 19]! >= 128;
  const s = TAU * seed;
  let x = 0, y = 0, z = 0, nx = 0, ny = 1, nz = 0, life = 0, crest = 0;
  if (kind === SPLASH_CROWN) {
    const high = crownHigh(size, speed, squat);
    const tau = clamp((age - 0.5 * duration * (1 - sa)) / risesIn(high), 0, 2);
    const a = TAU * turn;
    const phase = a + 0.21 * Math.sin(2 * a + s) + 0.13 * Math.sin(3 * a - s);
    const lobe = 0.54 + 0.21 * Math.sin(3 * phase + s) + 0.15 * Math.sin(5 * phase - 2 * s) + 0.1 * Math.sin(8 * phase + s);
    // Neighbouring arcs leave the surface at different speeds and fall back at different times.
    const ridge = 0.5 + 0.5 * Math.sin(15 * phase + s + 1.2 * Math.sin(4 * a - s));
    const lift = 0.45 + 0.38 * lobe + 0.17 * ridge * ridge * ridge;
    let h = high * Math.max(0, tau * (2 * lift - tau));
    let foot = size * (0.46 + 0.52 * Math.sqrt(tau)) * (squat ? SQUAT_WIDE : 1);
    if (road) {
      h *= 1 + smoothstep(4, 10, speed) * (0.16 + 1.85 * ridge ** 12);
      h = Math.min(h, CROWN_CAP * speed * speed / (2 * G));
      foot = size * (0.93 + 0.36 * Math.sqrt(tau));
    }
    const spread = high * (0.82 + 0.64 * tau) * Math.min(1, tau * 2.8) * (squat ? SQUAT_LEAN : 1);
    const footprint = 1 + 0.13 * Math.sin(2 * a + s) + 0.08 * Math.sin(3 * a - s);
    const flare = spread * (0.36 + 0.52 * lobe);
    const r = foot * footprint + flare * v * (0.2 + 0.8 * v);
    y = h * v;
    const twist = v * v * (0.06 + 0.09 * Math.sin(2 * a + s)) * Math.min(1, tau);
    const wetLength = aspect - (aspect - 0.3) * lead * (1 - wet);
    const length = r + foot * footprint * (wetLength - 1);
    const side = r * (ca - twist * sa), along = length * (sa + twist * ca) - center;
    x = axisZ * side + axisX * along + leanX * y;
    z = axisZ * along - axisX * side + leanZ * y;
    const fold = v * (0.21 * Math.cos(3 * phase + s) + 0.18 * Math.cos(5 * phase - 2 * s));
    const sideNormal = h * (ca + sa * fold), alongNormal = h * (sa - ca * fold) * (r / length);
    nx = axisZ * sideNormal + axisX * alongNormal;
    ny = 1e-6 - flare * (0.2 + 1.6 * v);
    nz = axisZ * alongNormal - axisX * sideNormal;
    crest = h / high;
    life = tau;
    if (road) turn += 2;
  } else {
    const high = jetHigh(size, speed);
    const sigma = (age - jetFrom(size)) / risesIn(high);
    const branch = Math.floor((v + 0.35) / 2);
    v = clamp(v - 2 * branch);
    const flow = Math.max(0, sigma - 0.11 * branch);
    const direction = s + 2.4 * branch + 0.42 * Math.sin(s + 2.1 * branch);
    const lift = 0.82 - 0.085 * branch + 0.06 * Math.sin(s + 3.1 * branch);
    life = sigma;
    if (flow > 0 && flow < 2 * lift) {
      const h = high * flow * (2 * lift - flow);
      const cx = Math.cos(direction), cz = Math.sin(direction);
      const root = size * (0.24 + 0.66 * smoothstep(0.35, 0.9, size));
      const bend = size * (0.38 + 0.17 * branch + 0.6 * flow);
      const offset = root + bend * v * v;
      const r = jetRadius(v, flow, size);
      const up = Math.min(1, v + 0.02), down = Math.max(0, v - 0.02);
      const dr = (jetRadius(up, flow, size) - jetRadius(down, flow, size)) / (up - down);
      y = h * v;
      x = r * ca + 0.65 * leanX * y + offset * cx - center * axisX;
      z = r * sa + 0.65 * leanZ * y + offset * cz - center * axisZ;
      nx = h * ca;
      ny = 1e-6 - dr - 2 * bend * v * (cx * ca + cz * sa);
      nz = h * sa;
      crest = h / high;
    }
    turn += 0.27 * branch;
  }
  const nl = Math.hypot(nx, ny, nz) || 1;
  out[0] = px + x;
  out[1] = py + y;
  out[2] = pz + z;
  out[3] = nx / nl;
  out[4] = ny / nl;
  out[5] = nz / nl;
  out[6] = turn;
  out[7] = v;
  out[8] = crest;
  splashFlat[0] = life;
  splashFlat[1] = seed;
  splashFlat[2] = shows;
  splashFlat[3] = size;
}

/** The sheet's noise at (x, y), two octaves, 0 to 1, the first repeating every (px, py) cells and the second every twice that. */
function grain(x: number, y: number, px: number, py: number, seed: number): number {
  const k = Math.floor(seed * 255) + 13;
  return 0.65 * tiled(x, y, px, py, k) + 0.35 * tiled(2 * x + 0.5, 2 * y + 0.5, 2 * px, 2 * py, k + 31);
}

/**
 * How much of a crown shows at `turn` round it and `v` up it, `tau` through its rim's rise (0 to 2), and how white it is,
 * into out[0] and out[1]. `size` is the hit's, `facing` how squarely the sheet faces the eye, and `pixel` a pixel's width
 * over the size: a crown a few pixels across is white water. Its rim fingers out as it rises, holes open from the rim
 * down, the threads between them go as it falls back, and its outline is torn where it is seen edge on. The torn edges
 * catch the light.
 */
export function crownCover(turn: number, v: number, tau: number, seed: number, size: number, facing: number, pixel: number, out: Float64Array | number[]): void {
  const road = turn > 1.5;
  if (road) turn -= 2;
  const drift = 0.65 * tau;
  const lobe = grain(turn * 9, 1.6 * v - drift, 9, 16, seed);
  const curve = turn * 43 + 2.4 * v * v + 1.7 * lobe;
  const vein = grain(curve, 1.9 * v - drift, 43, 16, seed + 0.25);
  const upper = smoothstep(0.1, 0.78, v);
  const open = -0.14 + upper * (0.19 + 0.5 * smoothstep(0.025, 0.48, tau)) + 0.71 * smoothstep(0.5, 1.72, tau);
  const tear = 0.26 * lobe + 0.74 * vein;
  const keep = smoothstep(open - 0.035, open + 0.1, tear);
  const end = 0.57 + 0.43 * smoothstep(0.22, 0.8, vein) + 0.07 * (lobe - 0.5);
  const rim = 1 - smoothstep(end - 0.07, end + 0.01, v);
  const glint = (1 - smoothstep(0.025, 0.125, tear - open)) * smoothstep(0.08, 0.42, tau);
  const foot = 1 - smoothstep(0.025, 0.17, v);
  const white = Math.max(foot * (0.73 + 0.27 * vein), 0.83 * glint);
  const life = 1 - smoothstep(1.48, 1.99, tau);
  const body = 0.12 + 0.23 * vein + 0.08 * smoothstep(0.3, 1.8, size);
  const reflection = 0.14 * (1 - facing);
  out[0] = life * rim * keep * Math.min(1, body + reflection + 0.68 * white);
  if (road) {
    // Above its foamy root, a hard-driven sheet separates into thin curling strands.
    const strand = turn * 27 + 0.41 * Math.sin(4 * TAU * turn + 3.5 * v + 6 * seed) + 0.52 * lobe + 0.37 * v * v;
    const gap = smoothstep(0.035, 0.19, Math.abs(fract(strand) - 0.5));
    out[0] *= 1 - (0.24 + 0.76 * smoothstep(0.025, 0.32, v)) * gap;
  }
  out[1] = Math.max(white, smoothstep(0.02, 0.08, pixel));
}

/**
 * How much of a column shows at `turn` round it and `v` up it, `sigma` through its head's rise (0 to 2), and how white
 * it is. It is white with air at its foot and its head, which breaks into drops past the top of its rise.
 */
export function columnCover(turn: number, v: number, sigma: number, seed: number, facing: number, pixel: number, out: Float64Array | number[]): void {
  const vein = grain(turn * 11 + 1.9 * v, 2.3 * v - 0.65 * sigma + 3 * seed, 11, 16, seed + 0.5);
  const tip = smoothstep(0.18, 0.84, v);
  const beads = 0.5 + 0.5 * Math.sin(38 * v - 4 * sigma + 4 * vein + 9 * seed);
  const open = -0.34 + 0.85 * smoothstep(0.82, 1.72, sigma) + tip * (0.47 + 0.34 * smoothstep(0.21, 0.86, sigma) + 0.32 * beads);
  const keep = smoothstep(open - 0.09, open + 0.09, vein);
  const life = smoothstep(0, 0.1, sigma) * (1 - smoothstep(1.52, 2, sigma));
  const lip = 1 - smoothstep(0.025, 0.18, vein - open);
  const foot = 1 - smoothstep(0, 0.29, v);
  const white = Math.max(0.14 + 0.35 * vein + 0.2 * foot, 0.75 * lip);
  const breaks = 1 - tip * smoothstep(0.2, 0.72, sigma) * smoothstep(0.46, 0.8, beads);
  out[0] = breaks * keep * life * (0.22 + 0.29 * white + 0.14 * (1 - facing));
  out[1] = Math.max(white, smoothstep(0.02, 0.08, pixel));
}

/**
 * How much of a bow sheet shows at `q` across it and `s` along it, `t` seconds after its water left the socket, on the
 * clock's `phase` in seconds, and how white it is. Its holes go with the water, so they flow out along it, open as it
 * flies, and leave nothing by its end.
 */
export function ribbonCover(q: number, s: number, t: number, phase: number, seed: number, facing: number, pixel: number, out: Float64Array | number[]): void {
  const n = grain(q * 5 + 7 * fract(seed * 3.7), (phase - t) * RIBBON_RATE, 16, RIBBON_TURN * RIBBON_RATE, seed);
  const edge = Math.abs(2 * q - 1);
  const open = -0.15 + 1.1 * smoothstep(0.05, 0.9, s) + 0.35 * smoothstep(0.4, 1, edge);
  const keep = smoothstep(open - 0.07, open + 0.07, n);
  const torn = smoothstep(0, 0.25, facing + 0.5 * (n - 0.5));
  const lip = 1 - smoothstep(0, 0.15, n - open);
  out[0] = keep * smoothstep(0, 0.05, s) * torn;
  out[1] = Math.max(Math.max(lip, 1 - smoothstep(0, 0.2, s)), Math.max(0.6 + 0.4 * smoothstep(0.4, 1, s), smoothstep(0.02, 0.08, pixel)));
}

/** The cover of a draw's kind at a point, into `out`, as the fragment text picks it. */
export function splashCover(kind: number, u: number, v: number, t: number, life: number, seed: number, size: number, facing: number, pixel: number, out: Float64Array | number[]): void {
  if (kind === SPLASH_RIBBON) ribbonCover(u, v, t, life, seed, facing, pixel, out);
  else {
    if (kind === SPLASH_COLUMN) columnCover(u, v, life, seed, facing, pixel, out);
    else crownCover(u, v, life, seed, size, facing, pixel, out);
    out[0] = out[0]! * smoothstep(0, 0.065, t);
  }
}

/** How much of the sun's light the sheet sends to an eye looking along unit (dx, dy, dz): most on the way the light goes. */
export function splashScatter(dx: number, dy: number, dz: number, lx: number, ly: number, lz: number): number {
  return SCATTER_BASE + SCATTER_FORWARD * Math.max(0, dx * lx + dy * ly + dz * lz) ** SCATTER_POWER;
}

/**
 * The light of a sheet's pixel before the air and the display, into `out`, and how much of what is behind it it hides,
 * returned: `cover` and `white` as the covers give them, the unit way (dx, dy, dz) from the eye, its unit normal turned
 * to the eye, what the sky gives along the mirrored way (`mirror`), the sun's and the moon's light on it as keyed by its
 * shade, and the sky's light from the way the normal turned to the eye faces. Twin of the fragment text's `splashLight`.
 */
export function splashLight(out: Float64Array | number[], cover: number, white: number, dx: number, dy: number, dz: number, nx: number, ny: number, nz: number, mirror: ArrayLike<number>, frame: ArrayLike<number>, sunAt: number, sunColorAt: number, moonAt: number, moonColorAt: number, sky: ArrayLike<number>, keySun: number, keyMoon: number): number {
  const nv = Math.min(1, Math.abs(nx * dx + ny * dy + nz * dz));
  const fres = 0.02 + 0.98 * (1 - nv) ** 5;
  const sun = splashScatter(dx, dy, dz, frame[sunAt]!, frame[sunAt + 1]!, frame[sunAt + 2]!);
  const moon = splashScatter(dx, dy, dz, frame[moonAt]!, frame[moonAt + 1]!, frame[moonAt + 2]!);
  // The mirrored way, from the normal turned to the eye.
  const sn = nx * dx + ny * dy + nz * dz > 0 ? -1 : 1, ex = sn * nx, ey = sn * ny, ez = sn * nz, dn = dx * ex + dy * ey + dz * ez;
  const rx = dx - 2 * dn * ex, ry = dy - 2 * dn * ey, rz = dz - 2 * dn * ez;
  const glint = GLINT * keySun * Math.max(0, rx * frame[sunAt]! + ry * frame[sunAt + 1]! + rz * frame[sunAt + 2]!) ** GLINT_POWER;
  const m = fres * (1 - white);
  // Lit on the side the sun is, and through on the other a little: a sheet of water lets light by.
  const ns = ex * frame[sunAt]! + ey * frame[sunAt + 1]! + ez * frame[sunAt + 2]!, nm = ex * frame[moonAt]! + ey * frame[moonAt + 1]! + ez * frame[moonAt + 2]!;
  const facesSun = SIDE_BASE + SIDE_LIT * Math.max(0, ns) + SIDE_THROUGH * Math.max(0, -ns), facesMoon = SIDE_BASE + SIDE_LIT * Math.max(0, nm) + SIDE_THROUGH * Math.max(0, -nm);
  for (let c = 0; c < 3; c++) {
    const body = (THIN[c]! + (1 - THIN[c]!) * white) * (frame[sunColorAt + c]! * sun * keySun * facesSun + frame[moonColorAt + c]! * moon * keyMoon * facesMoon + sky[c]!);
    out[c] = body + (mirror[c]! + glint * frame[sunColorAt + c]! - body) * m;
  }
  return cover * (SHEET_HIDES + (1 - SHEET_HIDES) * Math.max(white, fres));
}

/** The covers in GLSL, after TILED_GLSL: written with numbers alone and one vector at the end, so each line is the same arithmetic in either language. */
export const SPLASH_GLSL = `
float splashGrain(float x, float y, int px, int py, float seed) {
  int k = int(floor(seed * 255.0)) + 13;
  return 0.65 * tiled(x, y, px, py, k) + 0.35 * tiled(2.0 * x + 0.5, 2.0 * y + 0.5, 2 * px, 2 * py, k + 31);
}
vec2 crownCover(float turn, float v, float tau, float seed, float size, float facing, float pixel) {
  float road = turn > 1.5 ? 1.0 : 0.0;
  if (road > 0.5) turn -= 2.0;
  float drift = 0.65 * tau;
  float lobe = splashGrain(turn * 9.0, 1.6 * v - drift, 9, 16, seed);
  float curve = turn * 43.0 + 2.4 * v * v + 1.7 * lobe;
  float vein = splashGrain(curve, 1.9 * v - drift, 43, 16, seed + 0.25);
  float upper = smoothstep(0.1, 0.78, v);
  float open = -0.14 + upper * (0.19 + 0.5 * smoothstep(0.025, 0.48, tau)) + 0.71 * smoothstep(0.5, 1.72, tau);
  float tear = 0.26 * lobe + 0.74 * vein;
  float keep = smoothstep(open - 0.035, open + 0.1, tear);
  float end = 0.57 + 0.43 * smoothstep(0.22, 0.8, vein) + 0.07 * (lobe - 0.5);
  float rim = 1.0 - smoothstep(end - 0.07, end + 0.01, v);
  float glint = (1.0 - smoothstep(0.025, 0.125, tear - open)) * smoothstep(0.08, 0.42, tau);
  float foot = 1.0 - smoothstep(0.025, 0.17, v);
  float white = max(foot * (0.73 + 0.27 * vein), 0.83 * glint);
  float life = 1.0 - smoothstep(1.48, 1.99, tau);
  float body = 0.12 + 0.23 * vein + 0.08 * smoothstep(0.3, 1.8, size);
  float reflection = 0.14 * (1.0 - facing);
  float cover = life * rim * keep * min(1.0, body + reflection + 0.68 * white);
  if (road > 0.5) {
    float strand = turn * 27.0 + 0.41 * sin(${f(4 * TAU)} * turn + 3.5 * v + 6.0 * seed) + 0.52 * lobe + 0.37 * v * v;
    float gap = smoothstep(0.035, 0.19, abs(fract(strand) - 0.5));
    cover *= 1.0 - (0.24 + 0.76 * smoothstep(0.025, 0.32, v)) * gap;
  }
  return vec2(cover, max(white, smoothstep(0.02, 0.08, pixel)));
}
vec2 columnCover(float turn, float v, float sigma, float seed, float facing, float pixel) {
  float vein = splashGrain(turn * 11.0 + 1.9 * v, 2.3 * v - 0.65 * sigma + 3.0 * seed, 11, 16, seed + 0.5);
  float tip = smoothstep(0.18, 0.84, v);
  float beads = 0.5 + 0.5 * sin(38.0 * v - 4.0 * sigma + 4.0 * vein + 9.0 * seed);
  float open = -0.34 + 0.85 * smoothstep(0.82, 1.72, sigma) + tip * (0.47 + 0.34 * smoothstep(0.21, 0.86, sigma) + 0.32 * beads);
  float keep = smoothstep(open - 0.09, open + 0.09, vein);
  float life = smoothstep(0.0, 0.1, sigma) * (1.0 - smoothstep(1.52, 2.0, sigma));
  float lip = 1.0 - smoothstep(0.025, 0.18, vein - open);
  float foot = 1.0 - smoothstep(0.0, 0.29, v);
  float white = max(0.14 + 0.35 * vein + 0.2 * foot, 0.75 * lip);
  float breaks = 1.0 - tip * smoothstep(0.2, 0.72, sigma) * smoothstep(0.46, 0.8, beads);
  return vec2(breaks * keep * life * (0.22 + 0.29 * white + 0.14 * (1.0 - facing)), max(white, smoothstep(0.02, 0.08, pixel)));
}
vec2 ribbonCover(float q, float s, float t, float phase, float seed, float facing, float pixel) {
  float n = splashGrain(q * 5.0 + 7.0 * fract(seed * 3.7), (phase - t) * ${f(RIBBON_RATE)}, 16, ${RIBBON_TURN * RIBBON_RATE}, seed);
  float edge = abs(2.0 * q - 1.0);
  float open = -0.15 + 1.1 * smoothstep(0.05, 0.9, s) + 0.35 * smoothstep(0.4, 1.0, edge);
  float keep = smoothstep(open - 0.07, open + 0.07, n);
  float torn = smoothstep(0.0, 0.25, facing + 0.5 * (n - 0.5));
  float lip = 1.0 - smoothstep(0.0, 0.15, n - open);
  return vec2(keep * smoothstep(0.0, 0.05, s) * torn, max(max(lip, 1.0 - smoothstep(0.0, 0.2, s)), max(0.6 + 0.4 * smoothstep(0.4, 1.0, s), smoothstep(0.02, 0.08, pixel))));
}
`;

/** The light of a sheet's pixel, after LIGHT, SHADOW_GLSL and AIR: as `splashLight`, in its sun's shadow, then the air and the display, weighed by what it hides. */
export const LIGHT_GLSL = `vec4 splashLight(float cover, float white, vec3 n) {
  vec3 d = normalize(vRel);
  if (dot(n, d) > 0.0) n = -n;
  float fres = 0.02 + 0.98 * pow(1.0 - min(1.0, -dot(n, d)), 5.0);
  vec3 ray = reflect(d, n);
  vec2 key = keyShade(sunShadow(vRel, dot(n, fCast.xyz) < 0.0 ? -n : n));
  float sun = ${f(SCATTER_BASE)} + ${f(SCATTER_FORWARD)} * pow(max(0.0, dot(d, fSun.xyz)), ${f(SCATTER_POWER)});
  float moon = ${f(SCATTER_BASE)} + ${f(SCATTER_FORWARD)} * pow(max(0.0, dot(d, fMoon.xyz)), ${f(SCATTER_POWER)});
  float ns = dot(n, fSun.xyz), nm = dot(n, fMoon.xyz);
  float facesSun = ${f(SIDE_BASE)} + ${f(SIDE_LIT)} * max(0.0, ns) + ${f(SIDE_THROUGH)} * max(0.0, -ns), facesMoon = ${f(SIDE_BASE)} + ${f(SIDE_LIT)} * max(0.0, nm) + ${f(SIDE_THROUGH)} * max(0.0, -nm);
  vec3 body = mix(vec3(${THIN.map(f).join(", ")}), vec3(1.0), white) * (fSunColor.rgb * (sun * key.x * facesSun) + fMoonColor.rgb * (moon * key.y * facesMoon) + skyOn(n.y));
  vec3 glint = fSunColor.rgb * (${f(GLINT)} * key.x * pow(max(0.0, dot(ray, fSun.xyz)), ${f(GLINT_POWER)}));
  vec3 c = mix(body, skyFrom(ray) + glint, fres * (1.0 - white));
  float a = cover * (${f(SHEET_HIDES)} + ${f(1 - SHEET_HIDES)} * max(white, fres));
  return vec4(shown(c, vRel) * a, a);
}
`;

/**
 * The vertex text of the splash program. It reads a flat mesh's vertices and the instance's twenty bytes as any flat
 * draw's are bound, and takes them as `putSplash` and `putRibbon` wrote them.
 */
export const SPLASH_VERTEX = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in uint aColor;
layout(location=2) in vec3 iPos;
layout(location=3) in float iYaw;
layout(location=4) in uvec4 iRegA;
layout(location=5) in uvec2 iRegB;
uniform mat4 uViewProj;
uniform vec3 uCenter, uHalf;
uniform vec4 uEffect;
out vec3 vRel, vN, vUv;
flat out vec4 vA;
const float G = ${f(G)};
vec3 ribbonAt(float s, float q, float speed, float outside, vec2 ahead, vec2 side) {
  float back = ${f(RIB_BACK)} * speed, wide = speed * (${f(RIB_OUT)} + ${f(RIB_FAN)} * q) * (1.0 + 0.4 * outside), up = ${f(RIB_LIFT)} + min(speed, ${f(RIB_MOST)}) * (${f(RIB_UP)} + ${f(RIB_RISE)} * q);
  float t = s * 1.9 * up / G;
  vec2 flat2 = (-back * ahead + wide * side) * t;
  return vec3(flat2.x, up * t - 0.5 * G * t * t, flat2.y);
}
float ribbonTime(float s, float q, float speed) {
  return s * 1.9 * (${f(RIB_LIFT)} + min(speed, ${f(RIB_MOST)}) * (${f(RIB_UP)} + ${f(RIB_RISE)} * q)) / G;
}
float jetRadius(float v, float sigma, float size) {
  float taper = 1.0 - v;
  float skirt = 0.21 * taper * taper * taper * taper;
  float stem = 0.085 * taper * (1.22 - 0.24 * smoothstep(0.5, 1.55, sigma));
  return size * (skirt + stem);
}
float crownHigh(float size, float speed, bool squat) {
  float h = min(${f(CROWN_HIGH)} * size * clamp(speed / ${f(CROWN_FULL)}, 0.4, 1.6), ${f(CROWN_CAP)} * speed * speed / (2.0 * G));
  return squat ? h * ${f(SQUAT_HIGH)} : h;
}
float risesIn(float high) {
  return max(0.05, sqrt(2.0 * high / G));
}
void main() {
  vec3 l = uCenter + aPos * uHalf;
  float seed = float(iRegA.z) / 255.0;
  vec3 p = vec3(0.0), n = vec3(0.0, 1.0, 0.0);
  if (uEffect.x > 1.5) {
    float speed = float(iRegA.x) / ${f(HULL_STEPS)};
    vec2 ahead = normalize((vec2(iRegA.w, iRegB.x) - 128.0) / 127.0);
    float side = iRegB.y >= 128u ? 1.0 : -1.0, outside = float(iRegB.y & 127u) / 63.5 - 1.0;
    vec2 out2 = side * vec2(ahead.y, -ahead.x);
    p = ribbonAt(l.x, l.y, speed, outside, ahead, out2);
    n = normalize(cross(ribbonAt(l.x + 0.01, l.y, speed, outside, ahead, out2) - p, ribbonAt(l.x, l.y + 0.01, speed, outside, ahead, out2) - p));
    vUv = vec3(l.y, l.x, ribbonTime(l.x, l.y, speed));
    vA = vec4(iYaw * ${f(RIBBON_TURN)}, seed, float(iRegA.y) / 255.0, 0.5);
  } else {
    uint clock = uint(iYaw * 65535.0 + 0.5);
    bool road = clock >= 32768u;
    float age = road ? float(clock & 511u) / ${f(ROAD_AGE)} : float(clock) / ${f(AGE_STEPS)};
    float size = float(iRegA.x) / ${f(SIZE_STEPS)}, speed = float(iRegA.y) / ${f(SPEED_STEPS)};
    vec2 lean = (vec2(iRegA.w, iRegB.x) - 128.0) / 127.0 * ${f(LEAN_MOST)};
    float aspect = 1.0, lead = 0.0, duration = 0.0, wet = 1.0;
    vec2 axis = vec2(0.0, 1.0);
    if (road) {
      lean = (vec2((clock >> 12u) & 7u, (clock >> 9u) & 7u) - 3.0) * ${f(LEAN_MOST / 3)};
      aspect = 1.0 + float(iRegB.x >> 4u) / 7.5;
      lead = float(iRegB.x & 15u) / 15.0;
      float yaw = float(iRegA.w) * ${f(TAU / 256)};
      axis = vec2(sin(yaw), cos(yaw));
      duration = min(0.36, 2.0 * size * aspect * lead / max(speed, 1.0));
      wet = duration > 0.0 ? smoothstep(0.0, duration, age) : 1.0;
    }
    vec2 contactOffset = size * aspect * lead * wet * axis;
    bool squat = iRegB.y >= 128u;
    float turn = float(aColor) / ${f(SPLASH_TURN)}, v = l.z, s = ${f(TAU)} * seed, life, crest = 0.0;
    if (uEffect.x < 0.5) {
      float high = crownHigh(size, speed, squat);
      float tau = clamp((age - 0.5 * duration * (1.0 - l.y)) / risesIn(high), 0.0, 2.0);
      float a = ${f(TAU)} * turn;
      float phase = a + 0.21 * sin(2.0 * a + s) + 0.13 * sin(3.0 * a - s);
      float lobe = 0.54 + 0.21 * sin(3.0 * phase + s) + 0.15 * sin(5.0 * phase - 2.0 * s) + 0.1 * sin(8.0 * phase + s);
      float ridge = 0.5 + 0.5 * sin(15.0 * phase + s + 1.2 * sin(4.0 * a - s));
      float lift = 0.45 + 0.38 * lobe + 0.17 * ridge * ridge * ridge;
      float h = high * max(0.0, tau * (2.0 * lift - tau));
      float foot = size * (0.46 + 0.52 * sqrt(tau)) * (squat ? ${f(SQUAT_WIDE)} : 1.0);
      if (road) {
        h *= 1.0 + smoothstep(4.0, 10.0, speed) * (0.16 + 1.85 * pow(ridge, 12.0));
        h = min(h, ${f(CROWN_CAP)} * speed * speed / (2.0 * G));
        foot = size * (0.93 + 0.36 * sqrt(tau));
      }
      float spread = high * (0.82 + 0.64 * tau) * min(1.0, tau * 2.8) * (squat ? ${f(SQUAT_LEAN)} : 1.0);
      float footprint = 1.0 + 0.13 * sin(2.0 * a + s) + 0.08 * sin(3.0 * a - s);
      float flare = spread * (0.36 + 0.52 * lobe);
      float r = foot * footprint + flare * v * (0.2 + 0.8 * v);
      float y = h * v;
      float twist = v * v * (0.06 + 0.09 * sin(2.0 * a + s)) * min(1.0, tau);
      float wetLength = aspect - (aspect - 0.3) * lead * (1.0 - wet);
      float along = r + foot * footprint * (wetLength - 1.0);
      vec2 side = vec2(axis.y, -axis.x);
      p.y = y;
      p.xz = r * (l.x - twist * l.y) * side + along * (l.y + twist * l.x) * axis - contactOffset + lean * y;
      float fold = v * (0.21 * cos(3.0 * phase + s) + 0.18 * cos(5.0 * phase - 2.0 * s));
      n.xz = h * ((l.x + l.y * fold) * side + (l.y - l.x * fold) * (r / along) * axis);
      n.y = 1.0e-6 - flare * (0.2 + 1.6 * v);
      n = normalize(n);
      crest = h / high;
      life = tau;
      if (road) turn += 2.0;
    } else {
      float high = min(${f(JET_HIGH)} * size * clamp(speed / ${f(CROWN_FULL)}, 0.4, 1.6), ${f(JET_CAP)} * speed * speed / (2.0 * G));
      float sigma = (age - ${f(JET_AFTER)} * sqrt(size / G)) / risesIn(high);
      float branch = floor((v + 0.35) / 2.0);
      v = clamp(v - 2.0 * branch, 0.0, 1.0);
      float flow = max(0.0, sigma - 0.11 * branch);
      float direction = s + 2.4 * branch + 0.42 * sin(s + 2.1 * branch);
      float lift = 0.82 - 0.085 * branch + 0.06 * sin(s + 3.1 * branch);
      life = sigma;
      if (flow > 0.0 && flow < 2.0 * lift) {
        float h = high * flow * (2.0 * lift - flow);
        vec2 outward = vec2(cos(direction), sin(direction));
        float root = size * (0.24 + 0.66 * smoothstep(0.35, 0.9, size));
        float bend = size * (0.38 + 0.17 * branch + 0.6 * flow);
        float offset = root + bend * v * v;
        float r = jetRadius(v, flow, size);
        float up = min(1.0, v + 0.02), down = max(0.0, v - 0.02);
        float dr = (jetRadius(up, flow, size) - jetRadius(down, flow, size)) / (up - down);
        float y = h * v;
        p = vec3(r * l.x + 0.65 * lean.x * y + offset * outward.x, y, r * l.y + 0.65 * lean.y * y + offset * outward.y);
        p.xz -= contactOffset;
        n = normalize(vec3(h * l.x, 1.0e-6 - dr - 2.0 * bend * v * dot(outward, l.xy), h * l.y));
        crest = h / high;
      }
      turn += 0.27 * branch;
    }
    vUv = vec3(turn, v, crest);
    vA = vec4(life, seed, float(iRegB.y & 127u) / 127.0, size);
  }
  vRel = iPos + p;
  vN = n;
  gl_Position = uViewProj * vec4(vRel, 1.0);
}`;

/** The fragment text of the splash program. In the far depth range what the near one drew adds nothing (glsl.ts SEE_THROUGH_SPLIT). */
export const SPLASH_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
in vec3 vRel, vN, vUv;
flat in vec4 vA;
uniform vec4 uEffect;
uniform float uFrom;
out vec4 o;
${LIGHT}${SHADOW_GLSL}${AIR}${TILED_GLSL}${SPLASH_GLSL}${LIGHT_GLSL}void main() {
  float z = 1.0 / gl_FragCoord.w;
  if (z + 0.5 * fwidth(z) < uFrom) discard;
  float pixel = length(fwidth(vRel)) * 0.7071 / vA.w;
  float facing = abs(dot(normalize(vN), normalize(vRel)));
  vec2 s = uEffect.x > 1.5 ? ribbonCover(vUv.x, vUv.y, vUv.z, vA.x, vA.y, facing, pixel) : uEffect.x > 0.5 ? columnCover(vUv.x, vUv.y, vA.x, vA.y, facing, pixel) : crownCover(vUv.x, vUv.y, vA.x, vA.y, vA.w, facing, pixel);
  float cover = s.x * vA.z;
  if (uEffect.x < 1.5) cover *= smoothstep(0.0, 0.065, vUv.z);
  if (cover < 0.004) discard;
  o = splashLight(cover, s.y, normalize(vN));
}`;

/** Hits followed at once; past this the oldest is let go. */
export const MAX_LIVE = 32;
/** Bow sheets drawn at most in a frame. */
export const MAX_RIBBONS = 8;
/** Metres from the eye past which nothing is drawn, a hull is looked at, and the pixels a hit's size must cover to be drawn. */
const REACH = 220;
const HULL_REACH = 90;
const LEAST_PIXELS = 3;
/** Seconds of a hull's past a speed is taken across, at the most. */
const HULL_GAP = 0.5;
const SOCKETS = ["spray_left", "spray_right"] as const;

/** A hull's speed as the frames have it: where and when it was last seen. */
interface Hull {
  tick: number;
  x: number;
  z: number;
  yaw: number;
  speed: number;
  /** Radians a second it turns, smoothed, positive to its left as yaw goes. */
  turn: number;
  seen: number;
}

/** The pass: one reader of the hits, its own list of live crowns, and the hulls it throws bow sheets from. */
export class SplashMeshes implements Pass {
  /** Off, nothing is drawn: a page's before and after (passes.ts "splash"). */
  on = true;
  /** The impact radius where geometry first appears: the server's SplashMeshSize. */
  least = MESH_LEAST;
  /** Instances drawn in the last frame, its draws, and the share of the screen its crowns and columns may cover. */
  drawn = 0;
  draws = 0;
  fill = 0;
  private readonly reg: Registry;
  private readonly assets: Assets | null;
  private readonly put: Draws | null;
  private readonly animOf: (kind: number) => CreatureAnim | null;
  private readonly mesh = new Int32Array(3).fill(-1);
  private ring: WaterHitRing | null = null;
  private reader: WaterHitReader | null = null;
  // The live hits: when, where, how large and fast, their seed, lean and kind, and when each ends.
  private readonly born = new Float64Array(MAX_LIVE);
  private readonly ends = new Float64Array(MAX_LIVE);
  private readonly at = new Float64Array(MAX_LIVE * 3);
  private readonly size = new Float32Array(MAX_LIVE);
  private readonly speed = new Float32Array(MAX_LIVE);
  private readonly seed = new Float32Array(MAX_LIVE);
  private readonly lean = new Float32Array(MAX_LIVE * 2);
  private readonly contactYaw = new Float32Array(MAX_LIVE);
  private readonly contactAspect = new Float32Array(MAX_LIVE);
  private readonly contactLead = new Float32Array(MAX_LIVE);
  private readonly crownEnds = new Float64Array(MAX_LIVE);
  private readonly height = new Float32Array(MAX_LIVE);
  private readonly reach = new Float32Array(MAX_LIVE);
  private readonly squat = new Uint8Array(MAX_LIVE);
  private readonly live = new Uint8Array(MAX_LIVE);
  private readonly serial = new Float64Array(MAX_LIVE);
  private readonly pending: WaterHit[] = [];
  // Visible claims in draw order and their distance from the camera.
  private readonly order = new Uint8Array(MAX_LIVE);
  private readonly away = new Float32Array(MAX_LIVE);
  private readonly weight = new Float32Array(MAX_LIVE);
  private readonly hulls = new Map<number, Hull>();
  private frameNo = 0;
  /** Each kind's spray sockets in its model, as its rig rests: six numbers, NaN for none, by kind. */
  private readonly sockets = new Map<number, Float64Array | null>();
  private readonly machine = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
  private readonly point = new Float64Array(3);
  private readonly rotation = new Float64Array(4);
  private readonly up = new Float64Array(3);

  /** `assets` holds the meshes and `put` writes the draws; without them it keeps its hits and draws nothing. `animOf` gives a hull's rig. */
  constructor(reg: Registry, assets: Assets | null, put: Draws | null, animOf: (kind: number) => CreatureAnim | null) {
    this.reg = reg;
    this.assets = assets;
    this.put = put;
    this.animOf = animOf;
    SPLASH_MESHES.forEach((id, k) => (this.mesh[k] = assets ? assets.table.find(id) : -1));
  }

  /** The water hits to read: a reader is made once, and reads what comes after it. */
  get hits(): WaterHitRing | null { return this.ring; }
  set hits(ring: WaterHitRing | null) {
    if (ring === this.ring) return;
    this.ring = ring;
    this.live.fill(0);
    this.reader = ring ? ring.reader() : null;
  }

  /** Hits being drawn or waiting to be. */
  get count(): number {
    let n = 0;
    for (let k = 0; k < MAX_LIVE; k++) n += this.live[k]!;
    return n;
  }

  /** Particle sheets yield only to a mesh reserved for this exact hit. */
  claimed(h: WaterHit): number {
    for (let k = 0; k < MAX_LIVE; k++) if (this.live[k] && this.serial[k] === h.serial) return this.weight[k]!;
    return 0;
  }

  private place(h: WaterHit, slot: number): void {
    const squat = h.kind === "slap";
    const size = Math.min(3.9, h.size), speed = Math.min(31, h.speed);
    this.born[slot] = h.at;
    const aspect = h.contactAspect, lead = h.contactLead;
    this.contactYaw[slot] = h.contactYaw;
    this.contactAspect[slot] = aspect;
    this.contactLead[slot] = lead;
    const high = crownHigh(size, speed, squat);
    this.crownEnds[slot] = h.at + 1000 * (2 * risesIn(high) + contactTime(size, aspect, lead, speed));
    this.ends[slot] = Math.max(this.crownEnds[slot]!, h.at + 1000 * splashLife(size, speed, squat));
    const top = aspect > 1 ? Math.min(high * (1 + 2.17 * smoothstep(4, 10, speed)), CROWN_CAP * speed * speed / (2 * G)) : high;
    this.height[slot] = Math.max(top, jetHigh(size, speed));
    this.reach[slot] = (squat ? 3.5 : 2.5) * size + 2.1 * high + size * (2 * (aspect - 1) + aspect * lead);
    this.at[slot * 3] = h.x;
    this.at[slot * 3 + 1] = h.level;
    this.at[slot * 3 + 2] = h.z;
    this.size[slot] = size;
    this.speed[slot] = speed;
    this.seed[slot] = (h.seed >>> 8) / 16777216;
    // It leans the way the body went in, as the particles' crown does (splashes.ts).
    const lean = squat ? 0 : Math.min(1, (0.5 * h.across) / Math.max(h.speed, 0.1));
    this.lean[slot * 2] = h.dx * lean;
    this.lean[slot * 2 + 1] = h.dz * lean;
    this.squat[slot] = squat ? 1 : 0;
  }

  /** Reserve once at entry. A rejected hit keeps its particles for its lifetime. */
  private read(f: Frame): void {
    for (let k = 0; k < MAX_LIVE; k++) if (this.live[k] && this.ends[k]! <= f.now) this.live[k] = 0;
    const reader = this.reader;
    if (!reader) return;
    const pending = this.pending, cam = f.cam;
    for (let h = reader.next(); h; h = reader.next()) {
      if (this.on && !h.breachEntry && meshesDraw(f.tier) && h.size > this.least && (h.kind === "plunge" || h.kind === "slap")) pending.push(h);
    }
    if (pending.length === 0) return;
    const distance = (h: WaterHit): number => (h.x - cam.x) ** 2 + (h.level - cam.y) ** 2 + (h.z - cam.z) ** 2;
    if (pending.length > 1) pending.sort((a, b) => distance(a) - distance(b));
    let free = Math.min(MAX_LIVE, f.tier.splashMeshes) - this.count;
    for (const h of pending) {
      if (free <= 0) break;
      const slot = this.live.indexOf(0);
      this.place(h, slot);
      if (this.ends[slot]! <= f.now) continue;
      const x = h.x - cam.x, y = h.level - cam.y, z = h.z - cam.z, d = Math.sqrt(distance(h));
      const high = this.height[slot]!, reach = this.reach[slot]!;
      if (d > REACH || h.size * f.viewHeight < LEAST_PIXELS * d * 2 * Math.tan(cam.fovY / 2) ||
          !cam.boxVisible(x - reach, y, z - reach, x + reach, y + high * 1.2, z + reach)) continue;
      // An eye within reach of the rising rim sees the individual drops and sheets around it.
      const clear = Math.hypot(x, z) - h.size * 1.2 - crownHigh(h.size, h.speed, h.kind === "slap") * 0.8 - h.size * (h.contactAspect - 1) * 0.5;
      const weight = meshWeight(f.tier, h.size, this.least) * (y + high * 1.2 < 0 ? 1 : clamp((clear - 0.65) / 0.8));
      if (weight <= 0.02) continue;
      const crown = this.ready(SPLASH_CROWN, d);
      const column = h.kind !== "plunge" || this.ready(SPLASH_COLUMN, d);
      if (!crown || !column) continue;
      this.serial[slot] = h.serial;
      this.weight[slot] = weight;
      this.live[slot] = 1;
      free--;
    }
    pending.length = 0;
  }

  private ready(kind: number, distance: number): boolean {
    const mesh = this.mesh[kind]!;
    if (mesh < 0 || !this.assets || !this.put) return false;
    if (this.assets.level(mesh, 0) >= 0) return true;
    this.assets.want(mesh, 0, distance);
    return false;
  }

  draw(f: Frame): void {
    this.read(f);
    this.drawn = this.draws = this.fill = 0;
    this.frameNo++;
    if (!this.on || !meshesDraw(f.tier) || !this.assets || !this.put) return;
    this.crowns(f.packet, f.cam, f.now, f.viewHeight);
    if (f.remote) this.ribbons(f, f.cam, f.now);
  }

  /** Draw visible claims from back to front. */
  private crowns(p: FramePacket, cam: Camera, nowMs: number, viewHeight: number): void {
    const order = this.order, away = this.away;
    const pixels = viewHeight / (2 * Math.tan(cam.fovY / 2));
    const screen = 4 * Math.tan(cam.fovY / 2) ** 2 * cam.aspect;
    let chosen = 0;
    for (let k = 0; k < MAX_LIVE; k++) {
      if (this.live[k] === 0 || this.born[k]! > nowMs) continue;
      const size = this.size[k]!, high = this.height[k]!, reach = this.reach[k]!;
      const x = this.at[k * 3]! - cam.x, y = this.at[k * 3 + 1]! - cam.y, z = this.at[k * 3 + 2]! - cam.z;
      const d = Math.hypot(x, y + 0.5 * high, z);
      if (d > REACH || (size / Math.max(d, 0.1)) * pixels < LEAST_PIXELS || !cam.boxVisible(x - reach, y, z - reach, x + reach, y + high * 1.2, z + reach)) continue;
      let at = chosen++;
      for (; at > 0 && away[order[at - 1]!]! > d; at--) order[at] = order[at - 1]!;
      order[at] = k;
      away[k] = d;
    }
    if (chosen === 0) return;
    for (const kind of [SPLASH_CROWN, SPLASH_COLUMN]) {
      const mesh = this.mesh[kind]!;
      if (mesh < 0) continue;
      const bytes = p.transient, ids = p.transientIds, first = p.transientCount;
      let n = 0, nearest = Infinity, widest = 0, passes = 0;
      // The farthest first, so a nearer sheet goes over it.
      for (let i = chosen - 1; i >= 0; i--) {
        const k = order[i]!, size = this.size[k]!, speed = this.speed[k]!, squat = this.squat[k] === 1;
        const age = (nowMs - this.born[k]!) / 1000;
        if (kind === SPLASH_COLUMN && (squat || age <= jetFrom(size) || age >= jetFrom(size) + 2 * risesIn(jetHigh(size, speed)))) continue;
        if (kind === SPLASH_CROWN && nowMs >= this.crownEnds[k]!) continue;
        if (first + n >= ids.length) break;
        const x = this.at[k * 3]! - cam.x, y = this.at[k * 3 + 1]! - cam.y, z = this.at[k * 3 + 2]! - cam.z;
        const high = this.height[k]!, reach = this.reach[k]!;
        const d = away[k]!, shows = this.weight[k]!;
        putSplash(bytes, first + n, x, y, z, age, size, speed, this.seed[k]!, this.lean[k * 2]!, this.lean[k * 2 + 1]!, shows, squat, this.contactYaw[k]!, this.contactAspect[k]!, this.contactLead[k]!);
        ids[first + n] = 0;
        n++;
        nearest = Math.min(nearest, Math.max(1, d - reach));
        widest = Math.max(widest, reach);
        passes |= cam.passes(x - reach, y, z - reach, x + reach, y + 1.2 * high, z + reach);
        this.fill += Math.min(1, (reach * high * 1.6) / (Math.max(d, 0.5) ** 2 * screen));
      }
      if (n === 0) continue;
      this.draw1(p, mesh, kind, first, n, nearest / Math.max(widest, 0.1), passes);
    }
  }

  /** Puts a draw of `n` instances from `first` of the transient buffer, of mesh `mesh` drawn as `kind`. */
  private draw1(p: FramePacket, mesh: number, kind: number, first: number, n: number, near: number, passes: number): void {
    const assets = this.assets!, put = this.put!;
    p.transientCount = first + n;
    const level = assets.choose(assets.table.error[mesh]!, near, -1);
    assets.want(mesh, level, near);
    put.effect[0] = kind;
    put.effect[1] = put.effect[2] = put.effect[3] = 0;
    const before = p.drawCount;
    put.draw(mesh, level, TRANSIENT_BUFFER, first, n, 0, 0, 0, DRAW_BLEND | DRAW_PLAIN | DRAW_SPLASH, passes === 0 ? 1 << PASS_NEAR : passes & ((1 << PASS_NEAR) | (1 << PASS_FAR)));
    put.effect[0] = 0;
    if (p.drawCount > before) {
      this.drawn += n;
      this.draws++;
    }
  }

  /** A bow sheet at each spray socket of every hull past BOW_FROM of its planing speed, near enough, in one draw. */
  private ribbons(f: Frame, cam: Camera, nowMs: number): void {
    const mesh = this.mesh[SPLASH_RIBBON]!, r = f.remote!, hf = f.world.hf, p = f.packet;
    if (mesh < 0) return;
    const bytes = p.transient, ids = p.transientIds, first = p.transientCount;
    const most = Math.min(MAX_RIBBONS, f.tier.splashMeshes);
    let n = 0, nearest = Infinity, passes = 0;
    const phase = fract(nowMs / 1000 / RIBBON_TURN);
    for (let i = 0; i < r.count && n < most; i++) {
      const kind = r.kind[i]!, vehicle = this.reg.vehicle[kind];
      if (vehicle?.movement !== "boat" || (r.cue[i]! & CUE_DEAD) !== 0) continue;
      const id = r.id[i]! + r.gen[i]! * 1048576;
      const speed = this.hullSpeed(id, r.tick, r.x[i]!, r.z[i]!, r.yaw[i]!), turn = this.hulls.get(id)!.turn;
      const past = speed / vehicle.spec.planingSpeed;
      if (past < BOW_FROM || Math.hypot(r.x[i]! - cam.x, r.y[i]! - cam.y, r.z[i]! - cam.z) > HULL_REACH) continue;
      const sockets = this.socketsOf(kind);
      if (!sockets) continue;
      const m = this.machine;
      m.x = r.x[i]!; m.y = r.y[i]!; m.z = r.z[i]!; m.yaw = r.yaw[i]!; m.pitch = r.vehiclePitch[i]!; m.roll = r.vehicleRoll[i]!;
      m.qx = r.vehicleQx[i]!; m.qy = r.vehicleQy[i]!; m.qz = r.vehicleQz[i]!; m.qw = r.vehicleQw[i]!;
      vehicleRotation(m, this.rotation);
      quatRotate(this.rotation, 0, 0, 1, 0, this.up, 0);
      if (this.up[1]! < 0.5) continue;
      const fx = Math.sin(m.yaw), fz = Math.cos(m.yaw);
      for (let s = 0; s < 2 && n < most && first + n < ids.length; s++) {
        if (Number.isNaN(sockets[s * 3]!)) continue;
        vehiclePoint(m, sockets.subarray(s * 3, s * 3 + 3), this.point);
        const x = this.point[0]!, z = this.point[2]!, surface = hf.waterTop(x, this.point[1]!, z);
        if (!Number.isFinite(surface) || surface <= hf.heightAt(x, z) + 0.1 || Math.abs(this.point[1]! - surface) > 0.9) continue;
        const side = Math.sign((x - m.x) * Math.cos(m.yaw) - (z - m.z) * Math.sin(m.yaw)) || 1;
        const cx = x - cam.x, cy = surface - cam.y, cz = z - cam.z, reach = 0.6 * speed;
        if (!cam.boxVisible(cx - reach, cy, cz - reach, cx + reach, cy + 1.5, cz + reach)) continue;
        const shows = smoothstep(BOW_FROM, BOW_WHOLE, past) * clamp((Math.hypot(cx, cy, cz) - 1) / 2);
        if (shows <= 0.02) continue;
        // Harder on the outside of a turn, as the particles' bow sheet is (details.ts bow).
        putRibbon(bytes, first + n, cx, cy, cz, phase, speed, shows, fract(((r.id[i]! * 2654435761) >>> 8) / 16777216 + 0.37 * s), fx, fz, side, -side * speed * turn / 5);
        ids[first + n] = 0;
        n++;
        nearest = Math.min(nearest, Math.max(1, Math.hypot(cx, cy, cz) - reach));
        passes |= cam.passes(cx - reach, cy, cz - reach, cx + reach, cy + 1.5, cz + reach);
      }
    }
    for (const id of this.hulls.keys()) if (this.hulls.get(id)!.seen !== this.frameNo) this.hulls.delete(id);
    if (n > 0) this.draw1(p, mesh, SPLASH_RIBBON, first, n, nearest / 3, passes);
  }

  /** A hull's speed across the water from the ticks it was sampled at, as the details find a boat's (details.ts machinery). */
  private hullSpeed(id: number, tick: number, x: number, z: number, yaw: number): number {
    let hull = this.hulls.get(id);
    // A clock that runs backwards (a tool replaying a scene) starts the hull afresh.
    if (!hull || tick < hull.tick) this.hulls.set(id, (hull = { tick, x, z, yaw, speed: 0, turn: 0, seen: this.frameNo }));
    hull.seen = this.frameNo;
    if (tick > hull.tick) {
      const elapsed = (tick - hull.tick) / TICK_RATE, moved = Math.hypot(x - hull.x, z - hull.z), angle = yaw - hull.yaw;
      const steady = elapsed < HULL_GAP && moved / elapsed < 60;
      hull.speed = steady ? moved / elapsed : 0;
      hull.turn = steady ? hull.turn + (Math.atan2(Math.sin(angle), Math.cos(angle)) / elapsed - hull.turn) * Math.min(1, elapsed * 6) : 0;
      hull.tick = tick;
      hull.x = x;
      hull.z = z;
      hull.yaw = yaw;
    }
    return hull.speed;
  }

  /** Where kind `kind`'s spray sockets are in its model as its rig rests, or null where its rig is not here yet or has none. */
  private socketsOf(kind: number): Float64Array | null {
    if (this.sockets.has(kind)) return this.sockets.get(kind)!;
    const rig = this.animOf(kind)?.rig;
    if (!rig) return null;
    const out = new Float64Array(6).fill(Number.NaN);
    let any = false;
    rig.a.rest();
    solve(rig, rig.a, rig.solved);
    SOCKETS.forEach((name, s) => {
      const socket = rig.sockets.get(name);
      if (!socket) return;
      boneToModel(rig.solved, socket.bone, socket.x, socket.y, socket.z, this.point);
      out.set(this.point, s * 3);
      any = true;
    });
    const sockets = any ? out : null;
    this.sockets.set(kind, sockets);
    return sockets;
  }
}
