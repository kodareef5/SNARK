// Things meeting water (../water-hits.ts) as the lit sea draws them: a packet of rings, a foam patch at the centre and,
// after a plunge, the drops of the falling curtain landing round it. Each hit has slots of its own in the frame block, so
// a boat's wake never takes one, and a hit never takes a mark. The maths is here twice, as GLSL and as functions on
// numbers from the same constants; the lit probe holds a GPU's pictures to the twins.
//
// The ring is Cauchy and Poisson's: after a disturbance of size L, at radius r and age t, deep water carries the waves
// whose group velocity is r / t, of wavenumber k = g t² / (4 r²), and phase k r - ω t. Their share is the disturbance's
// spectrum, rising as (kL)³ to kL about 2 and falling slowly past it (RING_TAIL), as a splash's collapse and curtain
// add short waves; it is cut where a pixel is too coarse to show them. In shallow water no wave outruns
// sqrt(g × depth): k comes from the finite-depth group velocity, by a fit (FIT), so rings in a pool or on a beach slow
// and crowd behind their front.

import { contactTime, wetFraction } from "./splash-contact.ts";
import type { WaterHit, WaterHitKind, WaterHitReader, WaterHitRing } from "../water-hits.ts";
import { MAX_WATER_HITS, WATER_HIT_COUNT, WATER_HIT_LANES, WATER_HITS_AT } from "./packet.ts";

export const GRAVITY = 9.81;
/** A pixel `wide` metres across shows waves of wavenumber up to about KMAX / wide. */
export const KMAX = 1.6;
/** The finite-depth wavenumber over the deep one, by the share u of sqrt(g × depth) the group travels at: sqrt(1 - u)(1 + a u² + b u³), within 6.3%. */
export const FIT = [3.25, 1.8] as const;
/** Past kd = DEEP, tanh(kd) is 1 within 1e-4: the water is deep. */
const DEEP = 5;
/** The most the fit makes of the deep wavenumber, at u = 0.75. */
const FIT_MOST = 1.87;
/** A boot's size, which the others are scaled from. */
export const BOOT = 0.12;
/** A ring's slope: RING_SLOPE, times the root of the Froude number (to FROUDE_MOST), times the fourth root of size over BOOT. */
export const RING_SLOPE = 0.55;
const FROUDE_MOST = 3;
/** A ring lasts RING_LIFE seconds for a boot, as the root of size; its slope falls by e over RING_DECAY of that. */
export const RING_LIFE = 2.6;
const RING_DECAY = 0.4;
/** Rings reach out at REACH_SPEED times sqrt(g L): past it kL is under KL[0] in deep water. */
const REACH_SPEED = 1.3;
/** Past kL of about 2 the packet's slope falls by e every RING_TAIL of kL; RING_NORM makes its most 1. */
const RING_TAIL = 6;
const RING_NORM = 1.56;
/** A foam patch lasts FOAM_LIFE[0] + FOAM_LIFE[1] sqrt(L) seconds: 4 for a boot, 9 for a rex. */
export const FOAM_LIFE = [2.2, 5.2] as const;
/** Its radius, in sizes: FOAM_WIDE at first, FOAM_SPREAD more by the root of its age over its life, drifting out with the rings. */
export const FOAM_WIDE = 0.75;
const FOAM_SPREAD = 1.6;
/** Its outline: two and three lobes, each of up to LOBES of the radius, and ragged by waves about FOAM_RAG sizes long. */
const LOBES = [0.22, 0.14] as const;
const FOAM_RAG = 0.35;
/** The edge and the core reach no further than FOAM_EDGE radii out. */
export const FOAM_EDGE = 1.55;
/** Drops land for RAIN_SPAN sqrt(L) seconds, each a ring for RAIN_DROP seconds, from RAIN_IN to RAIN_OUT sizes out. */
export const RAIN_SPAN = 0.8;
export const RAIN_DROP = 0.45;
const RAIN_IN = 0.6;
export const RAIN_OUT = 3;
/** A drop's cell: RAIN_CELL[0] of the size, held between the other two, metres; RAIN_DENSITY of cells have a drop. */
const RAIN_CELL = [0.5, 0.3, 0.8] as const;
const RAIN_DENSITY = 0.55;
/** Hits further from the eye than REACH are left out, fading over the last FADE metres; LIVE are kept at once. */
const REACH = 80;
const FADE = 12;
const LIVE = 32;
/** Hits whose drops are drawn at once, and whose foam is, the nearest. */
export const RAIN_HITS = 2;
export const FOAM_HITS = 4;
/** Waves of kL outside KL carry under a hundredth of the packet's most: they are not worked out. */
export const KL = [0.15, 18] as const;
/** Water shallower than SHOAL metres shows no ring, as the trails' marks: they fade in over 1.5 cm to 24 cm. */
const SHOAL = [0.015, 0.24] as const;

/** What each kind of hit makes: its ring's share, its foam (over 1 is whole, under is lace), the foam's size where it is not the hit's, and its drops' slope. */
const KINDS: Record<WaterHitKind, { ring: number; foam: number; foamSize: number; rain: number }> = {
  breach: { ring: 1, foam: 1, foamSize: 1, rain: .7 },
  plunge: { ring: 1, foam: 1.6, foamSize: 0, rain: 2.5 },
  slap: { ring: 0.8, foam: 1.3, foamSize: 0, rain: 1.2 },
  skim: { ring: 0.45, foam: 0.7, foamSize: 0, rain: 0 },
  step: { ring: 0.6, foam: 0.12, foamSize: 0, rain: 0 },
  shot: { ring: 0.8, foam: 1.1, foamSize: 0.1, rain: 0 },
};

const unit = (x: number): number => Math.max(0, Math.min(1, x));
const smooth = (a: number, b: number, x: number): number => {
  const t = unit((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** The seconds a hit of size L shows its rings and its foam. */
export const ringLife = (size: number): number => RING_LIFE * Math.sqrt(size / BOOT);
export const foamLife = (size: number): number => FOAM_LIFE[0] + FOAM_LIFE[1] * Math.sqrt(size);
/** The seconds its drops land over, and over which the last of them is a ring. */
export const rainSpan = (size: number): number => RAIN_SPAN * Math.sqrt(size);
export const rainLife = (size: number): number => rainSpan(size) + RAIN_DROP;

/** A ring's slope at its age 0, from the hit's size and how fast it went in. */
export function ringSlope(kind: WaterHitKind, size: number, speed: number): number {
  const froude = Math.min(FROUDE_MOST, speed / Math.sqrt(GRAVITY * size));
  return RING_SLOPE * KINDS[kind].ring * Math.sqrt(froude) * Math.sqrt(Math.sqrt(size / BOOT));
}

/** The packet at radius `r` and age `t` from a hit of size `size` over water `depth` deep, where waves of wavenumber over `kMax` do not show. */
export interface RingWave {
  /** Its wavenumber, phase and share of the hit's slope: slope = S × weight × sin(phase), outward. 0 for none. */
  k: number;
  phase: number;
  weight: number;
}

/** The twin of the ring in waterHits. */
export function ringWave(r: number, t: number, size: number, depth: number, kMax: number, out: RingWave = { k: 0, phase: 0, weight: 0 }): RingWave {
  out.k = out.phase = out.weight = 0;
  r = Math.max(r, 0.001);
  t = Math.max(t, 0.001);
  const d = Math.max(depth, 0.01), deep = ((GRAVITY / 4) * t * t) / (r * r), u2 = (r * r) / (t * t * GRAVITY * d);
  if (u2 >= 1 || deep * size * FIT_MOST <= KL[0]) return out;
  const u = Math.sqrt(u2);
  const k = deep * Math.sqrt(1 - u) * (1 + FIT[0] * u2 + FIT[1] * u2 * u);
  const kl = k * size;
  if (kl < KL[0] || kl > KL[1]) return out;
  out.k = k;
  out.phase = k * r - t * Math.sqrt(GRAVITY * k * (k * d < DEEP ? Math.tanh(k * d) : 1));
  out.weight = ((RING_NORM * kl * kl * kl) / (1 + kl * kl * kl)) * Math.exp(-kl / RING_TAIL - (k * k) / (kMax * kMax)) * (size / (size + r)) * smooth(SHOAL[0], SHOAL[1], depth);
  return out;
}

/** A foam patch's radius and its share left at age `t`, of a patch of `size` that lasts `life`: the lanes the GPU reads. */
export const foamRadius = (t: number, size: number, life: number): number => (t >= life || t < 0 ? 0 : size * (FOAM_WIDE + FOAM_SPREAD * Math.sqrt(t / life)));
export const foamLeft = (t: number, life: number): number => (t >= life || t < 0 ? 0 : (1 - t / life) * Math.sqrt(1 - t / life));

/** A hit's outline from its seed: the two lobes' and the three lobes' cosine and sine parts. */
export function foamLobes(seed: number, out: number[] = [0, 0, 0, 0]): number[] {
  const h = rainHash(seed & 0xffff, seed >>> 16, 0x5bd1e995);
  const a2 = LOBES[0] * (0.5 + 0.5 * ((h >>> 24) / 255)), b2 = (((h >>> 16) & 255) / 256) * 2 * Math.PI;
  const a3 = LOBES[1] * (0.4 + 0.6 * (((h >>> 8) & 255) / 255)), b3 = ((h & 255) / 256) * 2 * Math.PI;
  out[0] = a2 * Math.cos(b2);
  out[1] = a2 * Math.sin(b2);
  out[2] = a3 * Math.cos(b3);
  out[3] = a3 * Math.sin(b3);
  return out;
}

/**
 * The twin of the foam patch: its share at `dx`, `dz` from the hit, of a patch `radius` wide (foamRadius) a share `s`
 * through its life, its outline `lobes` (foamLobes), before its strength. Its outline wanders, its edge breaks into
 * streaks, its solid core is smaller and off the middle, and as it ages a hole opens in it, leaving a ring of lace.
 */
export function foamPatch(dx: number, dz: number, radius: number, s: number, lobes: ArrayLike<number>): number {
  const r = Math.sqrt(Math.max(dx * dx + dz * dz, 1e-6));
  if (s >= 1 || r >= FOAM_EDGE * radius) return 0;
  const ux = dx / r, uz = dz / r, size = radius / (FOAM_WIDE + FOAM_SPREAD * Math.sqrt(s));
  const wander = lobes[0]! * (ux * ux - uz * uz) + lobes[1]! * 2 * ux * uz + lobes[2]! * ux * (4 * ux * ux - 3) + lobes[3]! * uz * (3 - 4 * uz * uz);
  // Crossed waves for its ragged outline and streaks out along it: a noise's look for a few sines, not its hashes.
  const qx = dx / (FOAM_RAG * size) + 50 * lobes[2]!, qz = dz / (FOAM_RAG * size) + 50 * lobes[3]!;
  const rag = 0.5 + 0.25 * (Math.sin(1.9 * qx + 1.1 * qz) + Math.sin(2.1 * qz - 1.3 * qx));
  const streak = 0.5 + 0.25 * (Math.sin(ux * (11 + 40 * lobes[0]!) + uz * (5 + 40 * lobes[1]!)) + Math.sin(ux * (-4 + 40 * lobes[1]!) + uz * (13 + 40 * lobes[0]!)));
  const e = r / (radius * (1 + wander + 0.3 * (rag - 0.5)));
  const hole = 1.05 * Math.sqrt(s) * Math.sqrt(Math.sqrt(s));
  const edge = smooth(0.45, 1, e);
  const body = (1 - smooth(0.35, 1, e)) * smooth(hole - 0.3, hole, e) * (1 + (0.3 + 1.4 * streak - 1) * edge);
  const cx = dx - 2 * radius * lobes[2]!, cz = dz - 2 * radius * lobes[3]!;
  const core = (1 - smooth(0, 0.5, Math.sqrt(cx * cx + cz * cz) / radius)) * (1 - s) * (1 - s);
  return Math.max(0.62 * body, core);
}

/** The rising side of the depression under the sheet, then the slope of its rebound. */
export function cavitySlope(r: number, age: number, size: number, strength: number): number {
  const phase = age * Math.sqrt(GRAVITY / Math.max(0.02, size));
  const u = r / (size * (0.65 + 0.38 * Math.min(phase, 1.5)));
  if (u >= 1 || phase >= 3) return 0;
  const bowl = smooth(0, 0.45, phase) * (1 - smooth(0.7, 2, phase));
  const rebound = smooth(1.2, 2.1, phase) * (1 - smooth(2.1, 3, phase));
  const edge = 1 - u * u;
  return strength * u * edge * edge * (1.7 * bowl - 0.9 * rebound);
}

/** The twin of rainHash: a hash of a drop's cell and the hit's seed. */
function rainHash(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 1597334677) ^ Math.imul(y, 3812015801) ^ seed) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  return (h ^ (h >>> 13)) >>> 0;
}

/** The twin of wakeRidge in water-trails.ts. */
const ridge = (u: number): number => {
  const bell = Math.max(0, 1 - u * u);
  return u * bell * bell;
};

/**
 * The twin of the rain: the slope, x and z, before its strength, of the drop rings at `dx`, `dz` from the centre of a
 * hit of size `size` and seed `seed` at its age `t`, its drops landing over `span` seconds (rainSpan), where a pixel
 * spans `wide` metres. Into `out`.
 */
export function rainSlope(dx: number, dz: number, t: number, size: number, seed: number, span: number, wide: number, out: number[]): number[] {
  out[0] = out[1] = 0;
  const r = Math.hypot(dx, dz);
  const region = smooth(RAIN_IN * size, 1.1 * size, r) * (1 - smooth(0.75 * RAIN_OUT * size, RAIN_OUT * size, r));
  if (region <= 0) return out;
  const cell = Math.max(RAIN_CELL[1], Math.min(RAIN_CELL[2], RAIN_CELL[0] * size));
  const gx = dx / cell + 256, gz = dz / cell + 256;
  const ix = Math.floor(gx), iz = Math.floor(gz);
  // Its bits: whether the cell has a drop, when it lands, and where in the cell, x and z.
  const h = rainHash(ix, iz, seed);
  if (h >>> 24 >= RAIN_DENSITY * 256) return out;
  const s = (t - ((h >>> 12) & 4095) * (1 / 4096) * span) / RAIN_DROP;
  if (s <= 0 || s >= 1) return out;
  const jx = (((h >>> 6) & 63) / 64 - 0.5) * 0.08, jz = ((h & 63) / 64 - 0.5) * 0.08;
  const ax = gx - ix - 0.5 - jx, az = gz - iz - 0.5 - jz;
  const dist = Math.max(Math.hypot(ax, az), 1e-4);
  const band = 0.08 + 0.06 * s, u = (dist - (0.05 + 0.28 * s)) / band;
  if (u >= 1 || u <= -1) return out;
  const gain = region * (1 - s) * (1 - s) * (1 - smooth(0.45 * band * cell, 1.8 * band * cell, wide)) * ridge(u);
  out[0] = (ax / dist) * gain;
  out[1] = (az / dist) * gain;
  return out;
}

/** What waterHitsAt adds to a pixel: its slope, x and z, the foam the wake's lace takes, and the churn under it. */
export interface HitShare {
  slopeX: number;
  slopeZ: number;
  foam: number;
  churn: number;
}

const wave: RingWave = { k: 0, phase: 0, weight: 0 };
const rain = [0, 0];

/**
 * The twin of waterHits: what the hits a frame block holds do to the point of the water `rx`, `ry`, `rz` from the eye,
 * over water `depth` deep, where a pixel spans `wide` metres. `foam` and `churn` start at what the wake gave.
 */
export function waterHitsAt(frame: Float32Array, rx: number, ry: number, rz: number, depth: number, wide: number, out: HitShare): HitShare {
  const n = frame[WATER_HIT_COUNT]!;
  const kMax = KMAX / Math.max(wide, 1e-4);
  for (let i = 0; i < MAX_WATER_HITS && i < n; i++) {
    const at = WATER_HITS_AT + i * WATER_HIT_LANES * 4;
    const dx = rx - frame[at]!, dz = rz - frame[at + 1]!, r2 = dx * dx + dz * dz;
    const reach = frame[at + 11]!;
    if (Math.abs(ry - frame[at + 2]!) > 0.12 || r2 > reach * reach) continue;
    const r = Math.sqrt(Math.max(r2, 1e-6)), t = frame[at + 3]!, size = frame[at + 4]!;
    const ux = dx / r, uz = dz / r;
    if (frame[at + 5]! > 0) {
      ringWave(r, t, size, depth, kMax, wave);
      const ring = frame[at + 5]! * wave.weight * Math.sin(wave.phase);
      out.slopeX -= ux * ring;
      out.slopeZ -= uz * ring;
    }
    const radius = frame[at + 7]!;
    if (i < FOAM_HITS && r < FOAM_EDGE * radius) {
      const cavity = cavitySlope(r, t, size, frame[at + 6]!);
      out.slopeX += ux * cavity;
      out.slopeZ += uz * cavity;
      const froth = frame[at + 6]! * foamPatch(dx, dz, radius, frame[at + 10]!, frame.subarray(at + 12, at + 16));
      out.foam = Math.max(out.foam, froth);
      out.churn = Math.max(out.churn, Math.min(1, froth));
    }
    if (frame[at + 8]! > 0) {
      rainSlope(dx, dz, t, size, frame[at + 9]!, rainSpan(size), wide, rain);
      out.slopeX += frame[at + 8]! * rain[0]!;
      out.slopeZ += frame[at + 8]! * rain[1]!;
    }
  }
  return out;
}

const g = (n: number): string => (Number.isInteger(n) ? n.toFixed(1) : String(n));

/** The rings, foam and rain of the hits in the frame block, as waterHitsAt has them. Needs wakeRidge (water-trails.ts). */
export const WATER_HITS_GLSL = `
uint rainHash(uvec2 p, uint seed) {
  uint h = p.x * 1597334677u ^ p.y * 3812015801u ^ seed;
  h = (h ^ (h >> 15u)) * 2246822519u;
  return h ^ (h >> 13u);
}
void waterHits(vec3 rel, float depth, float wide, inout vec2 slope, inout float foam, inout float churn) {
  int n = int(fHits.x);
  if (n == 0 || any(greaterThan(abs(rel.xz - fWaterHits[0].xy), fHits.zw))) return;
  float cut = max(wide, 1e-4) * ${g(1 / KMAX)}, d = max(depth, 0.01), shoal = smoothstep(${g(SHOAL[0])}, ${g(SHOAL[1])}, depth);
  for (int i = 0; i < ${MAX_WATER_HITS}; i++) {
    if (i >= n) break;
    vec4 a = fWaterHits[${WATER_HIT_LANES}*i], b = fWaterHits[${WATER_HIT_LANES}*i+1], c = fWaterHits[${WATER_HIT_LANES}*i+2];
    vec2 p = rel.xz - a.xy;
    float r2 = dot(p, p);
    if (!(abs(rel.y - a.z) > 0.12 || r2 > c.w * c.w)) {
      float ir = inversesqrt(max(r2, 1e-6)), r = r2 * ir, t = max(a.w, 0.001), size = b.x;
      vec2 dir = p * ir;
      // The deep-water wavenumber; shallow water makes it at most FIT_MOST times as large.
      float k = ${g(GRAVITY / 4)} * t * t / (r * r), u2 = r * r / (t * t * ${g(GRAVITY)} * d);
      if (b.y > 0.0 && u2 < 1.0 && k * size * ${g(FIT_MOST)} > ${g(KL[0])}) {
        float u = sqrt(u2);
        k *= sqrt(1.0 - u) * (1.0 + ${g(FIT[0])} * u2 + ${g(FIT[1])} * u2 * u);
        float kl = k * size;
        if (kl > ${g(KL[0])} && kl < ${g(KL[1])}) {
        float phase = k * r - t * sqrt(${g(GRAVITY)} * k * (k * d < ${g(DEEP)} ? tanh(k * d) : 1.0));
        slope -= dir * (b.y * ${g(RING_NORM)} * kl * kl * kl / (1.0 + kl * kl * kl) * exp(-kl * ${g(1 / RING_TAIL)} - k * k * cut * cut) * (size / (size + r)) * shoal * sin(phase));
        }
      }
    }
  }
  // The foam, in a loop of its own over the first FOAM_HITS: in the rings' loop it costs the rings' pixels too.
  for (int i = 0; i < ${FOAM_HITS}; i++) {
    if (i >= n) break;
    vec4 a = fWaterHits[${WATER_HIT_LANES}*i], b = fWaterHits[${WATER_HIT_LANES}*i+1];
    float s = fWaterHits[${WATER_HIT_LANES}*i+2].z;
    vec2 p = rel.xz - a.xy;
    float r2 = dot(p, p), edge = ${g(FOAM_EDGE)} * b.w;
    if (!(abs(rel.y - a.z) > 0.12 || r2 >= edge * edge || s >= 1.0)) {
      float ir = inversesqrt(max(r2, 1e-6)), r = r2 * ir;
      vec2 dir = p * ir;
      float phase = a.w * inversesqrt(max(0.02,b.x) / ${g(GRAVITY)});
      float u = r / (b.x*(0.65+0.38*min(phase,1.5)));
      if (u < 1.0 && phase < 3.0) {
        float bowl = smoothstep(0.0,0.45,phase)*(1.0-smoothstep(0.7,2.0,phase));
        float rebound = smoothstep(1.2,2.1,phase)*(1.0-smoothstep(2.1,3.0,phase));
        float edge = 1.0-u*u;
        slope += dir*(b.z*u*edge*edge*(1.7*bowl-0.9*rebound));
      }
      {
        vec4 lobes = fWaterHits[${WATER_HIT_LANES}*i+3];
        float grown = b.w / (${g(FOAM_WIDE)} + ${g(FOAM_SPREAD)} * sqrt(s)) * ${g(FOAM_RAG)};
        float wander = lobes.x * (dir.x * dir.x - dir.y * dir.y) + lobes.y * 2.0 * dir.x * dir.y + lobes.z * dir.x * (4.0 * dir.x * dir.x - 3.0) + lobes.w * dir.y * (3.0 - 4.0 * dir.y * dir.y);
        vec2 q = p / grown + 50.0 * lobes.zw;
        float rag = 0.5 + 0.25 * (sin(1.9 * q.x + 1.1 * q.y) + sin(2.1 * q.y - 1.3 * q.x));
        float streak = 0.5 + 0.25 * (sin(dot(dir, vec2(11.0, 5.0) + 40.0 * lobes.xy)) + sin(dot(dir, vec2(-4.0, 13.0) + 40.0 * lobes.yx)));
        float e = r / (b.w * (1.0 + wander + 0.3 * (rag - 0.5))), hole = 1.05 * sqrt(s) * sqrt(sqrt(s));
        float body = (1.0 - smoothstep(0.35, 1.0, e)) * smoothstep(hole - 0.3, hole, e) * (1.0 + (0.3 + 1.4 * streak - 1.0) * smoothstep(0.45, 1.0, e));
        float core = (1.0 - smoothstep(0.0, 0.5, length(p - 2.0 * b.w * lobes.zw) / b.w)) * (1.0 - s) * (1.0 - s);
        float froth = b.z * max(0.62 * body, core);
        foam = max(foam, froth);
        churn = max(churn, min(1.0, froth));
      }
    }
  }
  // The drops: the raining hits come first, RAIN_HITS of them at most.
  for (int i = 0; i < ${RAIN_HITS}; i++) {
    if (float(i) >= fHits.y) break;
    vec4 a = fWaterHits[${WATER_HIT_LANES}*i], c = fWaterHits[${WATER_HIT_LANES}*i+2];
    float size = fWaterHits[${WATER_HIT_LANES}*i+1].x;
    vec2 p = rel.xz - a.xy;
    float r = length(p);
    if (abs(rel.y - a.z) <= 0.12 && r > ${g(RAIN_IN)} * size && r < ${g(RAIN_OUT)} * size) {
      float cell = clamp(${g(RAIN_CELL[0])} * size, ${g(RAIN_CELL[1])}, ${g(RAIN_CELL[2])});
      vec2 q = p / cell + 256.0, id = floor(q);
      uint h = rainHash(uvec2(id), uint(c.y));
      if (!(float(h >> 24u) >= ${g(RAIN_DENSITY * 256)})) {
        float age = (a.w - float((h >> 12u) & 4095u) * ${g(1 / 4096)} * ${g(RAIN_SPAN)} * sqrt(size)) / ${g(RAIN_DROP)};
        if (!(age <= 0.0 || age >= 1.0)) {
          vec2 at = q - id - 0.5 - (vec2(float((h >> 6u) & 63u), float(h & 63u)) * ${g(1 / 64)} - 0.5) * 0.08;
          float dist = max(length(at), 1e-4), band = 0.08 + 0.06 * age, w = (dist - (0.05 + 0.28 * age)) / band;
          if (!(abs(w) >= 1.0)) {
            float region = smoothstep(${g(RAIN_IN)} * size, 1.1 * size, r) * (1.0 - smoothstep(${g(0.75 * RAIN_OUT)} * size, ${g(RAIN_OUT)} * size, r));
            slope += at / dist * (c.x * region * (1.0 - age) * (1.0 - age) * (1.0 - smoothstep(0.45 * band * cell, 1.8 * band * cell, wide)) * wakeRidge(w));
          }
        }
      }
    }
  }
}`;

/** A hit kept while it shows, in the world. */
class Live {
  backX = 0;
  backZ = 0;
  wetTime = 0;
  x = 0;
  z = 0;
  level = 0;
  /** Its scene milliseconds, as WaterHit.at. */
  at = 0;
  size = 0;
  seed = 0;
  readonly lobes = [0, 0, 0, 0];
  ring = 0;
  ringLife = 0;
  foam = 0;
  foamSize = 0;
  foamLife = 0;
  rain = 0;
  rainLife = 0;
  life = 0;
}

/**
 * The hits the water draws. `take` runs each frame whether or not water draws, so none is missed; `write` puts the
 * nearest that matter into the frame block's slots, up to the tier's `waterHits`.
 */
export class WaterRings {
  private ring: WaterHitRing | null = null;
  private reader: WaterHitReader | null = null;
  private readonly live = Array.from({ length: LIVE }, () => new Live());
  private count = 0;
  private readonly chosen = new Int32Array(MAX_WATER_HITS);
  private readonly score = new Float64Array(MAX_WATER_HITS);

  /** How many are kept now. */
  get kept(): number {
    return this.count;
  }

  /** Reads what came into `ring` since the last frame, at `now` scene milliseconds; with no `capacity` it keeps none. */
  take(ring: WaterHitRing | null, now: number, capacity: number): void {
    if (ring !== this.ring) {
      this.ring = ring;
      this.reader = ring?.reader() ?? null;
      this.count = 0;
    }
    const reader = this.reader;
    if (reader) for (let h = reader.next(); h; h = reader.next()) if (capacity > 0) this.keep(h.kind, h.x, h.z, h.level, h.at, h.size, h.speed, h.seed, h);
    if (capacity <= 0) this.count = 0;
    for (let i = this.count - 1; i >= 0; i--) {
      const l = this.live[i]!, age = (now - l.at) / 1000;
      if (age < 0 || age >= l.life) this.drop(i);
    }
  }

  /** Keeps a hit: when all are kept, in place of the one with the least time left. */
  keep(kind: WaterHitKind, x: number, z: number, level: number, at: number, size: number, speed: number, seed: number, contact?: WaterHit): void {
    // A shark's ripple is drawn at its burst, with the local spray.
    if (kind === "breach" || contact?.breachEntry) return;
    let i = this.count;
    if (i === LIVE) {
      i = 0;
      for (let k = 1; k < LIVE; k++) if (this.live[k]!.at + this.live[k]!.life * 1000 < this.live[i]!.at + this.live[i]!.life * 1000) i = k;
    } else this.count++;
    const l = this.live[i]!, how = KINDS[kind];
    l.wetTime = l.backX = l.backZ = 0;
    if (contact && contact.contactLead > 0) {
      const offset = size * contact.contactAspect * contact.contactLead;
      l.backX = offset * Math.sin(contact.contactYaw);
      l.backZ = offset * Math.cos(contact.contactYaw);
      l.wetTime = contactTime(size, contact.contactAspect, contact.contactLead, speed);
    }
    l.x = x;
    l.z = z;
    l.level = level;
    l.at = at;
    l.size = size;
    l.seed = seed & 0xffffff;
    foamLobes(l.seed, l.lobes);
    l.ring = ringSlope(kind, size, speed);
    l.ringLife = ringLife(size);
    l.foam = how.foam;
    l.foamSize = how.foamSize || size;
    l.foamLife = foamLife(l.foamSize);
    l.rain = how.rain;
    l.rainLife = how.rain > 0 ? rainLife(size) : 0;
    l.life = Math.max(l.ringLife, l.foamLife, l.rainLife);
  }

  private drop(i: number): void {
    const last = --this.count;
    if (i === last) return;
    const a = this.live[i]!;
    this.live[i] = this.live[last]!;
    this.live[last] = a;
  }

  /** The nearest that matter, by distance over size, into `f`'s slots, seen from `eye` at `now`. How many. */
  write(f: Float32Array, eye: { x: number; y: number; z: number }, now: number, capacity: number): number {
    const most = Math.min(capacity, MAX_WATER_HITS);
    let n = 0;
    for (let i = 0; i < this.count && most > 0; i++) {
      const l = this.live[i]!, age = (now - l.at) / 1000;
      if (age < 0 || age >= l.life) continue;
      const d = Math.hypot(l.x - eye.x, l.z - eye.z);
      if (d >= REACH) continue;
      // How small it looks: a rex 60 m off is as near as a boot 4 m off.
      const score = d / Math.max(l.size, 0.05);
      let k = n;
      while (k > 0 && this.score[k - 1]! > score) k--;
      if (k >= most) continue;
      const end = Math.min(n, most - 1);
      this.chosen.copyWithin(k + 1, k, end);
      this.score.copyWithin(k + 1, k, end);
      this.chosen[k] = i;
      this.score[k] = score;
      n = Math.min(n + 1, most);
    }
    // Those raining go first, as the drops' loop reads only the first RAIN_HITS.
    let raining = 0;
    for (let s = 0; s < n; s++) {
      const l = this.live[this.chosen[s]!]!;
      if (raining < RAIN_HITS && l.rain > 0 && (now - l.at) / 1000 < l.rainLife) {
        const c = this.chosen[s]!;
        this.chosen.copyWithin(raining + 1, raining, s);
        this.chosen[raining++] = c;
      }
    }
    let reachX = 0, reachZ = 0;
    for (let s = 0; s < n; s++) {
      const l = this.live[this.chosen[s]!]!, age = (now - l.at) / 1000;
      const fade = unit((REACH - Math.hypot(l.x - eye.x, l.z - eye.z)) / FADE);
      const ringOn = age < l.ringLife, rainOn = age < l.rainLife;
      const a = WATER_HITS_AT + s * WATER_HIT_LANES * 4;
      const wet = wetFraction(age, l.wetTime);
      f[a] = l.x - eye.x - l.backX * wet;
      f[a + 1] = l.z - eye.z - l.backZ * wet;
      f[a + 2] = l.level - eye.y;
      f[a + 3] = age;
      f[a + 4] = l.size;
      f[a + 5] = ringOn ? l.ring * Math.exp(-age / (RING_DECAY * l.ringLife)) * (1 - (age / l.ringLife) ** 2) * fade : 0;
      f[a + 6] = s < FOAM_HITS ? l.foam * foamLeft(age, l.foamLife) * fade : 0;
      f[a + 7] = foamRadius(age, l.foamSize, l.foamLife);
      f[a + 8] = rainOn && s < raining ? l.rain * fade : 0;
      f[a + 9] = l.seed;
      f[a + 10] = Math.min(1, age / l.foamLife);
      f[a + 11] = Math.max(ringOn ? REACH_SPEED * Math.sqrt(GRAVITY * l.size) * age + 2 * l.size : 0, FOAM_EDGE * f[a + 7]!, rainOn ? RAIN_OUT * l.size : 0);
      // Bound every ring, patch and drop from the first hit, allowing a centimetre for rounding.
      const reach = f[a + 11]! + 0.01;
      reachX = Math.max(reachX, Math.abs(f[a]! - f[WATER_HITS_AT]!) + reach);
      reachZ = Math.max(reachZ, Math.abs(f[a + 1]! - f[WATER_HITS_AT + 1]!) + reach);
      f.set(l.lobes, a + 12);
    }
    f[WATER_HIT_COUNT] = n;
    f[WATER_HIT_COUNT + 1] = raining;
    f[WATER_HIT_COUNT + 2] = reachX;
    f[WATER_HIT_COUNT + 3] = reachZ;
    return n;
  }
}
