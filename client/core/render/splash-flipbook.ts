// The largest splashes seen near, as baked flipbooks: a plunge or a slap simulated in Blender (assets/source/core/splash)
// and drawn from the side, 64 frames in an atlas 8 by 8. A hit this takes is drawn as one card that stands up from the
// water and turns about the vertical to the eye, its frame chosen by its age and blended toward the next along the
// water's motion, its pixels lit by the sun and sky from the baked normal, white where the water is thick with air.
// The particles' crown, entry sheet, column and curtain of the hit step aside (splashes.ts); its drops, mist and rings on
// the water stay. The card is the near band of the splash meshes (splash-meshes.ts meshWeight): it goes as they come in.
// A side view is wrong from above, so the card goes as the eye rises over it and the meshes and particles carry that
// view; it goes too as the eye comes into it, and past FAR.
//
// Each book is a material of the pack (core:splash/<name>): its base colour holds how white and in alpha how much
// covers, its first mask the camera-space normal and the metres of water, its second the motion to the next frame.
// A draw binds them as the sea's waves are bound (DRAW_WATER). Lengths scale with the hit's size L and times with the
// root of the height, and nothing rises past v² / 2g; a slower hit is drawn lower, not narrower.
//
// The functions are written twice: GLSL for the card, and the same arithmetic in TypeScript for the software renderer
// (tools/snap/flipbook.ts) and the tests.

import { INSTANCE_BYTES } from "../../../shared/pack/pack.ts";
import type { Assets } from "../assets/assets.ts";
import type { Tier } from "../assets/tiers.ts";
import { WATER_HITS, type WaterHit, type WaterHitReader, type WaterHitRing } from "../water-hits.ts";
import { AIR } from "./atmosphere.ts";
import type { Camera } from "./camera.ts";
import type { Draws } from "./draws.ts";
import { DRAW_BLEND, DRAW_FLIPBOOK, DRAW_PLAIN, PASS_FAR, PASS_NEAR, TRANSIENT_BUFFER, type FramePacket } from "./packet.ts";
import type { Frame, Pass } from "./pass.ts";
import { SHADOW_GLSL } from "./shadowtext.ts";
import { LIGHT_GLSL, meshWeight } from "./splash-meshes.ts";
import { LIGHT } from "./surface.ts";

/** A baked book: what was dropped, how, and how its square is laid over the water. */
export interface Book {
  /** Its material is `core:splash/<name>`. */
  readonly name: string;
  readonly kind: "plunge" | "slap";
  /** The class of hit it is drawn for. */
  readonly band: "big" | "medium" | "slap";
  /** L of the body baked, metres, and the speed it went in at. */
  readonly size: number;
  readonly speed: number;
  /** Metres the square of a cell spans, and of it how many are under the water. */
  readonly view: number;
  readonly under: number;
  /** Frames a second it was baked at, and the highest its water rises over the surface, metres. */
  readonly fps: number;
  readonly top: number;
}

/** The atlas: frames, and frames across a side. */
export const FRAMES = 64;
export const ACROSS = 8;
/** Metres of water a first mask's blue holds at 1, and cells of motion a second mask's ±0.5 holds (assemble.py). */
export const THICK = 2;
export const MOTION = 4;

/** The books of the set, as bake.py and assemble.py made them (assets/source/core/splash/asset.ts). */
export const BOOKS: readonly Book[] = [
  { name: "plunge-big-1", kind: "plunge", band: "big", size: 1, speed: 10.8, view: 8, under: 0.15, fps: 20, top: 5.2 },
  { name: "plunge-big-2", kind: "plunge", band: "big", size: 1, speed: 11.05, view: 8, under: 0.15, fps: 20, top: 6.2 },
  { name: "plunge-medium-1", kind: "plunge", band: "medium", size: 0.4, speed: 7.7, view: 3.2, under: 0.06, fps: 20, top: 2.6 },
  { name: "plunge-medium-2", kind: "plunge", band: "medium", size: 0.4, speed: 7.4, view: 3.2, under: 0.06, fps: 20, top: 2.6 },
];

/** Least L a plunge is drawn from a book of each band, and a slap. */
export const BIG_LEAST = 0.75, MEDIUM_LEAST = 0.3, SLAP_LEAST = 0.5;
/** Metres from the eye inside which a hit is taken, and over which a card fades out past it. */
export const TAKE_REACH = 60, FAR = 90;
/** The eye's height over the hit for each metre across, past which a hit is not taken, and the card fades between. */
export const STEEP_TAKE = 0.75, STEEP_FROM = 0.65, STEEP_GONE = 1.1;
/** The share of v² / 2g the water may rise to. */
export const CAP = 0.9;
/** A card squashed lower than this share of its width's scale is left to the particles. */
export const SQUASH_LEAST = 0.45;
/** Variety at play: a book's rate and size move by up to these shares, by the hit's seed. */
export const RATE_JITTER = 0.06, SIZE_JITTER = 0.05;
/** The card stands this share of its width nearer the eye than the hit, so the near half of the crown is over the body. */
export const PULL = 0.12;
/** A card goes as the eye comes within this share of its width of the hit, the crown's rim, whole this share further out. */
export const NEAR_FROM = 0.3, NEAR_OVER = 0.08;
/** Over this share of a cell's height its water fades, so a jet that rose out of the square has no edge. */
export const TOP_FADE = 0.9;
/** Over this share of its frames to the last a card fades out. */
export const END_FADE = 0.85;
/** The least white the water is lit as. */
export const WHITE_LEAST = 0.4;
/** A hit is taken only where its card would show at least this much from the eye at the time. */
export const TAKE_SHOWS = 0.5;
/** Hits followed at once. */
export const MAX_CARDS = 16;

const G = 9.81;
const clamp = (v: number, a = 0, b = 1): number => (v < a ? a : v > b ? b : v);
const smoothstep = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : String(v));
/** A share from 0 to 1 out of a hit's seed, taken at `salt`. */
const share = (seed: number, salt: number): number => ((Math.imul(seed ^ salt, 0x9e3779b1) >>> 8) & 0xffff) / 65536;

/** The cards a tier draws at once: none on low poly and phones. */
export const cardsOf = (tier: Tier): number => (tier.lit ? tier.splashCards : 0);

/** The band of books a hit is drawn from, or null where none is for it. */
export function bandOf(kind: WaterHit["kind"], size: number): Book["band"] | null {
  if (kind === "slap") return size >= SLAP_LEAST ? "slap" : null;
  if (kind !== "plunge") return null;
  return size >= BIG_LEAST ? "big" : size >= MEDIUM_LEAST ? "medium" : null;
}

/** The book a hit is drawn from, by its band and seed, among `books`; -1 for none. */
export function bookOf(kind: WaterHit["kind"], size: number, seed: number, books: readonly Book[] = BOOKS): number {
  const band = bandOf(kind, size);
  if (band === null) return -1;
  let n = 0;
  for (const b of books) if (b.band === band) n++;
  if (n === 0) return -1;
  let pick = Math.floor(share(seed, 0x5eed) * n);
  for (let k = 0; k < books.length; k++) if (books[k]!.band === band && pick-- === 0) return k;
  return -1;
}

/** How a hit's card is laid: metres wide and high, seconds it plays, whether mirrored. */
export interface Played {
  wide: number;
  high: number;
  seconds: number;
  mirror: boolean;
}

/**
 * How book `b` is played for a hit of size L going in at `v`, with its seed's variety: as wide as L over the book's,
 * no higher than CAP × v² / 2g allows, and as long as the root of its height says. Null where it would be squashed past
 * SQUASH_LEAST, so the particles draw it.
 */
export function played(b: Book, L: number, v: number, seed: number, out: Played = { wide: 0, high: 0, seconds: 0, mirror: false }): Played | null {
  const grow = 1 + SIZE_JITTER * (2 * share(seed, 0x51e) - 1);
  const across = (L / b.size) * grow;
  const up = Math.min(across, (CAP * v * v) / (2 * G) / b.top);
  if (up < SQUASH_LEAST * across) return null;
  const rate = 1 + RATE_JITTER * (2 * share(seed, 0x7a7e) - 1);
  out.wide = b.view * across;
  out.high = b.view * up;
  out.seconds = ((FRAMES - 1) / b.fps) * Math.sqrt(up) / rate;
  out.mirror = (seed & 1) === 1;
  return out;
}

/** The frame (0 to FRAMES - 1, with its share of the next) a card plays at `age` seconds of `seconds`; NaN once it is over. */
export function frameAt(age: number, seconds: number): number {
  if (age < 0 || age >= seconds) return Number.NaN;
  return (age / seconds) * (FRAMES - 1);
}

/**
 * How much of a card shows for an eye (x, y, z) from the hit on the water, as wide as `wide`: it goes as the eye rises
 * over it, as the eye comes within its half width, and past FAR.
 */
export function cardShows(x: number, y: number, z: number, wide: number): number {
  const across = Math.hypot(x, z), up = -y;
  const steep = up / Math.max(across, 0.01);
  const near = clamp((across - NEAR_FROM * wide) / (NEAR_OVER * wide + 0.5));
  return (1 - smoothstep(STEEP_FROM, STEEP_GONE, steep)) * near * (1 - smoothstep(TAKE_REACH, FAR, Math.hypot(x, y, z)));
}

/**
 * Whether the flipbooks draw hit `h` for an eye at (ex, ey, ez) on `tier`, where book `ready` says its book is on the
 * card: a plunge or slap of a band with a book, near, not seen from too far over it, and not squashed past use. The
 * particles ask the same (splashes.ts), so the two agree.
 */
export function takes(h: WaterHit, ex: number, ey: number, ez: number, tier: Tier, ready: (book: number) => boolean = () => true): boolean {
  if (cardsOf(tier) === 0 || ey < h.level) return false;
  const book = bookOf(h.kind, h.size, h.seed);
  if (book < 0 || !ready(book)) return false;
  const across = Math.hypot(h.x - ex, h.z - ez), up = ey - h.level;
  if (Math.hypot(across, up) > TAKE_REACH || up > STEEP_TAKE * across) return false;
  const how = played(BOOKS[book]!, h.size, h.speed, h.seed);
  // An eye inside the splash, or over it, is left to the particles, and one far enough for the meshes to them.
  const x = h.x - ex, y = h.level - ey, z = h.z - ez;
  return how !== null && cardShows(x, y, z, how.wide) * (1 - meshWeight(tier, h.size, x, y, z)) >= TAKE_SHOWS;
}

/** An instance's frame is told in these to a frame, its sizes in these to a metre. */
export const FRAME_STEPS = 1024;
export const METRE_STEPS = 8;

/**
 * Writes card `i` of `bytes`: its foot on the water at (x, y, z) from the eye, at frame `frame` of the book, `wide` by
 * `high` metres, mirrored or not, showing `shows`, the book's share of its square under the water `low`.
 */
export function putCard(bytes: Uint8Array, i: number, x: number, y: number, z: number, frame: number, wide: number, high: number, mirror: boolean, shows: number, low: number): void {
  const at = i * INSTANCE_BYTES;
  const view = new DataView(bytes.buffer, bytes.byteOffset + at, INSTANCE_BYTES);
  view.setFloat32(0, x, true);
  view.setFloat32(4, y, true);
  view.setFloat32(8, z, true);
  view.setUint16(12, Math.min(65535, Math.max(0, Math.round(frame * FRAME_STEPS))), true);
  bytes[at + 14] = Math.min(255, Math.max(1, Math.round(wide * METRE_STEPS)));
  bytes[at + 15] = Math.min(255, Math.max(1, Math.round(high * METRE_STEPS)));
  bytes[at + 16] = mirror ? 1 : 0;
  bytes[at + 17] = Math.round(clamp(shows) * 255);
  bytes[at + 18] = Math.round(clamp(low) * 255);
  bytes[at + 19] = 0;
}

/** Where a frame's cell is in the atlas, and a point (s right, t up, 0 to 1) of it as texture coordinates, row 0 the top. */
export function cellPoint(frame: number, s: number, t: number, out: Float64Array | number[]): void {
  const c = frame % ACROSS, r = Math.floor(frame / ACROSS);
  out[0] = (c + clamp(s, 0.002, 0.998)) / ACROSS;
  out[1] = (r + 1 - clamp(t, 0.002, 0.998)) / ACROSS;
}

/**
 * A card's pixel at (s, t) of its square at frame `frame` (with its share of the next), as the fragment text reads it:
 * `read(role, u, v, out)` reads the base colour (0), the first mask (1) or the second (2) at texture coordinates. It
 * writes into `out` the cover, how white, the normal's x and y (camera's right and up) and the metres of water. Frame A
 * is drawn along its motion toward the next and B back from it, then the two are blended (frame blending with motion).
 */
export function cardPixel(frame: number, s: number, t: number, mirror: boolean, read: (role: number, u: number, v: number, out: Float64Array) => void, out: Float64Array): void {
  const k0 = Math.floor(frame), k1 = Math.min(FRAMES - 1, k0 + 1), w = frame - k0;
  const q = mirror ? 1 - s : s;
  const m = new Float64Array(4), uv = [0, 0], a = new Float64Array(4), b = new Float64Array(4), c = new Float64Array(4), d = new Float64Array(4);
  cellPoint(k0, q, t, uv);
  read(2, uv[0]!, uv[1]!, m);
  const ax = (m[0]! - 0.5) / MOTION, ay = (m[1]! - 0.5) / MOTION;
  cellPoint(k1, q, t, uv);
  read(2, uv[0]!, uv[1]!, m);
  const bx = (m[0]! - 0.5) / MOTION, by = (m[1]! - 0.5) / MOTION;
  cellPoint(k0, q - ax * w, t - ay * w, uv);
  read(0, uv[0]!, uv[1]!, a);
  read(1, uv[0]!, uv[1]!, c);
  cellPoint(k1, q + bx * (1 - w), t + by * (1 - w), uv);
  read(0, uv[0]!, uv[1]!, b);
  read(1, uv[0]!, uv[1]!, d);
  const mix = (x: number, y: number): number => x + (y - x) * w;
  // Water that rose out of the top of the square goes softly there.
  out[0] = mix(a[3]!, b[3]!) * (1 - smoothstep(TOP_FADE, 1, t));
  out[1] = mix(a[0]!, b[0]!);
  out[2] = (mix(c[0]!, d[0]!) * 2 - 1) * (mirror ? -1 : 1);
  out[3] = mix(c[1]!, d[1]!) * 2 - 1;
  out[4] = mix(c[2]!, d[2]!) * THICK;
}

/** How white a pixel is lit as: a body of water thrown up is full of air, more where it is white in the book and where it is thick. */
export function cardWhite(white: number, thick: number): number {
  return Math.min(1, WHITE_LEAST + (1 - WHITE_LEAST) * white + 0.3 * smoothstep(0.4, 1.6, thick));
}

/**
 * The world normal of a pixel whose baked normal is (nx, ny) in the camera's right and up, on a card at (x, z) from the
 * eye: right is the card's own, up is up, and the rest points back to the eye.
 */
export function cardNormal(nx: number, ny: number, x: number, z: number, out: Float64Array | number[]): void {
  const l = Math.hypot(x, z) || 1, fx = l > 1e-3 ? x / l : 0, fz = l > 1e-3 ? z / l : 1;
  const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
  // Right is (-fz, 0, fx); toward the eye is (-fx, 0, -fz).
  out[0] = -fz * nx - fx * nz;
  out[1] = ny;
  out[2] = fx * nx - fz * nz;
  const n = Math.hypot(out[0], out[1], out[2]) || 1;
  out[0] /= n;
  out[1] /= n;
  out[2] /= n;
}

/** The vertex text: a quad (x and y from 0 to 1) stood on the water at each instance and turned about the vertical to the eye. */
export const FLIPBOOK_VERTEX = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in uint aColor;
layout(location=2) in vec3 iPos;
layout(location=3) in float iYaw;
layout(location=4) in uvec4 iRegA;
layout(location=5) in uvec2 iRegB;
uniform mat4 uViewProj;
uniform vec3 uCenter, uHalf;
out vec3 vRel;
out vec2 vUv;
flat out vec4 vA;
flat out vec2 vFace;
void main() {
  vec3 l = uCenter + aPos * uHalf;
  float wide = float(iRegA.x) / ${f(METRE_STEPS)}, high = float(iRegA.y) / ${f(METRE_STEPS)}, low = float(iRegB.x) / 255.0;
  float lf = length(iPos.xz);
  vec2 fw = lf > 0.001 ? iPos.xz / lf : vec2(0.0, 1.0);
  vec3 right = vec3(-fw.y, 0.0, fw.x);
  vec3 p = iPos + right * ((l.x - 0.5) * wide) + vec3(0.0, (l.y - low) * high, 0.0) - vec3(fw.x, 0.0, fw.y) * (${f(PULL)} * wide);
  vRel = p;
  vUv = l.xy;
  vA = vec4(iYaw * ${f(65535 / FRAME_STEPS)}, float(iRegA.z & 1u), float(iRegA.w) / 255.0, wide);
  vFace = fw;
  gl_Position = uViewProj * vec4(p, 1.0);
}`;

/** The fragment text, after LIGHT, SHADOW_GLSL and AIR and the splash meshes' light. In the far depth range what the near one drew adds nothing. */
export const FLIPBOOK_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
in vec3 vRel;
in vec2 vUv;
flat in vec4 vA;
flat in vec2 vFace;
uniform float uFrom;
uniform sampler2D uBase, uMask, uMotion;
out vec4 o;
${LIGHT}${SHADOW_GLSL}${AIR}${LIGHT_GLSL}vec2 cellPoint(float k, vec2 q) {
  float c = mod(k, ${f(ACROSS)}), r = floor(k / ${f(ACROSS)});
  q = clamp(q, 0.002, 0.998);
  return vec2((c + q.x) / ${f(ACROSS)}, (r + 1.0 - q.y) / ${f(ACROSS)});
}
void main() {
  float z = 1.0 / gl_FragCoord.w;
  if (z + 0.5 * fwidth(z) < uFrom) discard;
  float k = min(vA.x, ${f(FRAMES - 1)}), k0 = floor(k), k1 = min(${f(FRAMES - 1)}, k0 + 1.0), w = k - k0;
  bool mirror = vA.y > 0.5;
  vec2 q = vec2(mirror ? 1.0 - vUv.x : vUv.x, vUv.y);
  // The level a pixel reads, no coarser than its cell's eighth, so a cell never takes its neighbours'.
  vec2 g = vec2(length(dFdx(vUv)), length(dFdy(vUv))) * float(textureSize(uBase, 0).x) / ${f(ACROSS)};
  float lod = clamp(log2(max(max(g.x, g.y), 1e-6)), 0.0, 3.0);
  vec2 ma = (textureLod(uMotion, cellPoint(k0, q), max(0.0, lod - 1.0)).rg - 0.5) / ${f(MOTION)};
  vec2 mb = (textureLod(uMotion, cellPoint(k1, q), max(0.0, lod - 1.0)).rg - 0.5) / ${f(MOTION)};
  vec2 qa = cellPoint(k0, q - ma * w), qb = cellPoint(k1, q + mb * (1.0 - w));
  vec4 a = mix(textureLod(uBase, qa, lod), textureLod(uBase, qb, lod), w);
  // The masks are stored at half the base colour's side.
  vec3 m = mix(textureLod(uMask, qa, max(0.0, lod - 1.0)).rgb, textureLod(uMask, qb, max(0.0, lod - 1.0)).rgb, w);
  float cover = a.a * vA.z * (1.0 - smoothstep(${f(TOP_FADE)}, 1.0, vUv.y));
  if (cover < 0.004) discard;
  vec2 nb = (m.rg * 2.0 - 1.0) * vec2(mirror ? -1.0 : 1.0, 1.0);
  float nz = sqrt(max(0.0, 1.0 - dot(nb, nb)));
  vec3 n = normalize(vec3(-vFace.y, 0.0, vFace.x) * nb.x + vec3(0.0, nb.y, 0.0) - vec3(vFace.x, 0.0, vFace.y) * nz);
  float thick = m.b * ${f(THICK)};
  float white = min(1.0, ${f(WHITE_LEAST)} + ${f(1 - WHITE_LEAST)} * a.r + 0.3 * smoothstep(0.4, 1.6, thick));
  o = splashLight(cover, white, n);
}`;

/** The pass: its own reader of the hits, the cards it follows, and the books' materials. */
export class SplashFlipbook implements Pass {
  /** Off, nothing is drawn and no hit is taken: a page's before and after (passes.ts "flipbook"). */
  on = true;
  /** Where a tool sent the books' pictures itself (tools/probe-lit, tools/snap): they are taken to be on the card. */
  static sent = false;
  /** Cards drawn in the last frame, and the pixels a frame's cards may cover as a share of the screen. */
  drawn = 0;
  fill = 0;
  private readonly assets: Assets | null;
  private readonly put: Draws | null;
  private readonly mesh: number;
  /** Each book's material, -1 where the pack has none. */
  readonly material: Int32Array;
  private ring: WaterHitRing | null = null;
  private reader: WaterHitReader | null = null;
  // The cards followed: their book, when and where, how they are played, and whether they live.
  private readonly book = new Int8Array(MAX_CARDS);
  private readonly born = new Float64Array(MAX_CARDS);
  private readonly at = new Float64Array(MAX_CARDS * 3);
  private readonly how: Played[] = Array.from({ length: MAX_CARDS }, () => ({ wide: 0, high: 0, seconds: 0, mirror: false }));
  private readonly live = new Uint8Array(MAX_CARDS);
  private readonly size = new Float32Array(MAX_CARDS);
  private readonly order = new Uint8Array(MAX_CARDS);
  private readonly away = new Float32Array(MAX_CARDS);
  private eye = { x: 0, y: -1e9, z: 0 };
  private tier: Tier | null = null;
  /** Frames since a hit or water was last near, so the books are asked for only where water is: none until it first is. */
  private wanted = ASK_LINGER + 1;
  // What was answered for each hit, by its serial, so the particles and the cards agree whichever reads it first.
  private readonly asked = new Float64Array(WATER_HITS).fill(-1);
  private readonly answer = new Uint8Array(WATER_HITS);

  constructor(assets: Assets | null, put: Draws | null) {
    this.assets = assets;
    this.put = put;
    this.mesh = assets ? assets.table.find(CARD_MESH) : -1;
    this.material = Int32Array.from(BOOKS, (b) => (assets ? assets.table.materials.findIndex((m) => m.id === `${FLIPBOOK_PREFIX}${b.name}`) : -1));
  }

  /** The water hits to read: a reader is made once, and reads what comes after it. */
  get hits(): WaterHitRing | null { return this.ring; }
  set hits(ring: WaterHitRing | null) {
    if (ring === this.ring) return;
    this.ring = ring;
    this.reader = ring ? ring.reader() : null;
  }

  /** Whether book `k` can be drawn: its material is in the pack and its maps on the card, at a useful size. */
  ready(k: number): boolean {
    const m = this.material[k]!;
    if (m < 0 || !this.assets || this.mesh < 0) return false;
    return SplashFlipbook.sent || this.assets.residency.mapsSide(m) >= LEAST_SIDE;
  }

  /**
   * Whether hit `h` is drawn here, for the eye of the last frame, which the particles ask before they throw it up. It is
   * answered once a hit: a hit drawn here is given its card then, so no more are taken than the tier draws at once.
   */
  claim(h: WaterHit): boolean {
    const i = h.serial % WATER_HITS;
    if (this.asked[i] === h.serial) return this.answer[i] === 1;
    const yes = this.on && this.tier !== null && this.playing(h.at) < cardsOf(this.tier) && takes(h, this.eye.x, this.eye.y, this.eye.z, this.tier, (k) => this.ready(k)) && this.take(h);
    this.asked[i] = h.serial;
    this.answer[i] = yes ? 1 : 0;
    return yes;
  }

  /** Cards still playing at `ms`. */
  private playing(ms: number): number {
    let n = 0;
    for (let k = 0; k < MAX_CARDS; k++) if (this.live[k] === 1 && ms - this.born[k]! < 1000 * this.how[k]!.seconds) n++;
    return n;
  }

  /** Cards followed now. */
  get count(): number {
    let n = 0;
    for (let k = 0; k < MAX_CARDS; k++) n += this.live[k]!;
    return n;
  }

  /** Gives hit `h` a card, the slot of one played out or else the oldest. Whether it could be played. */
  private take(h: WaterHit): boolean {
    const book = bookOf(h.kind, h.size, h.seed);
    let slot = -1, oldest = Infinity;
    for (let k = 0; k < MAX_CARDS; k++) {
      if (this.live[k] === 0 || h.at - this.born[k]! >= 1000 * this.how[k]!.seconds) {
        slot = k;
        break;
      }
      if (this.born[k]! < oldest) {
        oldest = this.born[k]!;
        slot = k;
      }
    }
    if (!played(BOOKS[book]!, h.size, h.speed, h.seed, this.how[slot]!)) return false;
    this.live[slot] = 1;
    this.book[slot] = book;
    this.born[slot] = h.at;
    this.size[slot] = h.size;
    this.at[slot * 3] = h.x;
    this.at[slot * 3 + 1] = h.level;
    this.at[slot * 3 + 2] = h.z;
    return true;
  }

  /** Reads the hits for the eye of frame `f`, every frame whether it draws or not, and lets go of the cards played out. */
  read(f: Frame): void {
    this.eye = f.cam;
    this.tier = f.tier;
    const reader = this.reader;
    if (reader) for (let h = reader.next(); h; h = reader.next()) this.claim(h);
    for (let k = 0; k < MAX_CARDS; k++) if (this.live[k] === 1 && f.now - this.born[k]! >= 1000 * this.how[k]!.seconds) this.live[k] = 0;
  }

  draw(f: Frame): void {
    this.read(f);
    this.drawn = this.fill = 0;
    if (!this.on || cardsOf(f.tier) === 0 || !this.assets || !this.put || this.mesh < 0) return;
    this.ask(f);
    this.cards(f.packet, f.cam, f.tier, f.now);
  }

  /** Asks for the books while water is near the eye or a card is live, so they come the first time water is near, not at boot. */
  private ask(f: Frame): void {
    const hf = f.world.hf, cam = f.cam;
    let near = this.count > 0;
    for (let k = 0; k < 5 && !near; k++) {
      const x = cam.x + (k === 1 ? 60 : k === 2 ? -60 : 0), z = cam.z + (k === 3 ? 60 : k === 4 ? -60 : 0);
      const w = hf.waterAt(x, z);
      near = Number.isFinite(w) && w > hf.heightAt(x, z) && Math.abs(cam.y - w) < ASK_HEIGHT;
    }
    if (near) this.wanted = 0;
    else this.wanted++;
    if (this.wanted > ASK_LINGER) return;
    for (let k = 0; k < BOOKS.length; k++) if (this.material[k]! >= 0) this.assets!.residency.material(this.material[k]!, ASK_PIXELS, ASK_DISTANCE);
  }

  /** The nearest live cards in view, as many as the tier draws, the farthest first, one draw a book. */
  private cards(p: FramePacket, cam: Camera, tier: Tier, nowMs: number): void {
    const order = this.order, away = this.away, most = cardsOf(tier);
    const screen = 4 * Math.tan(cam.fovY / 2) ** 2 * cam.aspect;
    let chosen = 0;
    for (let k = 0; k < MAX_CARDS; k++) {
      if (this.live[k] === 0 || this.born[k]! > nowMs || !this.ready(this.book[k]!)) continue;
      const how = this.how[k]!, half = 0.5 * how.wide;
      const x = this.at[k * 3]! - cam.x, y = this.at[k * 3 + 1]! - cam.y, z = this.at[k * 3 + 2]! - cam.z;
      if (!cam.boxVisible(x - half, y, z - half, x + half, y + how.high, z + half)) continue;
      const d = Math.hypot(x, y + 0.3 * how.high, z);
      let at = chosen;
      if (chosen === most) {
        if (d >= away[order[chosen - 1]!]!) continue;
        at = chosen - 1;
      } else chosen++;
      for (; at > 0 && away[order[at - 1]!]! > d; at--) order[at] = order[at - 1]!;
      order[at] = k;
      away[k] = d;
    }
    for (let b = 0; b < BOOKS.length && chosen > 0; b++) {
      const bytes = p.transient, ids = p.transientIds, first = p.transientCount;
      let n = 0, nearest = Infinity, widest = 0, passes = 0;
      for (let i = chosen - 1; i >= 0; i--) {
        const k = order[i]!;
        if (this.book[k] !== b || first + n >= ids.length) continue;
        const how = this.how[k]!, frame = frameAt((nowMs - this.born[k]!) / 1000, how.seconds);
        if (Number.isNaN(frame)) continue;
        const x = this.at[k * 3]! - cam.x, y = this.at[k * 3 + 1]! - cam.y, z = this.at[k * 3 + 2]! - cam.z;
        // It goes over the last of its frames, where the bake's water has not all fallen back.
        const shows = cardShows(x, y, z, how.wide) * (1 - meshWeight(tier, this.size[k]!, x, y, z)) * (1 - smoothstep(END_FADE, 1, frame / (FRAMES - 1)));
        if (shows <= 0.02) continue;
        putCard(bytes, first + n, x, y, z, frame, how.wide, how.high, how.mirror, shows, BOOKS[b]!.under / BOOKS[b]!.view);
        ids[first + n] = 0;
        n++;
        const half = 0.5 * how.wide;
        nearest = Math.min(nearest, Math.max(1, away[k]! - half));
        widest = Math.max(widest, how.wide);
        passes |= cam.passes(x - half, y, z - half, x + half, y + how.high, z + half);
        this.fill += Math.min(1, (how.wide * how.high * 0.5) / (Math.max(away[k]!, 0.5) ** 2 * screen));
      }
      if (n === 0) continue;
      p.transientCount = first + n;
      const put = this.put!, before = p.drawCount;
      put.draw(this.mesh, 0, TRANSIENT_BUFFER, first, n, 0, 0, 0, DRAW_BLEND | DRAW_PLAIN | DRAW_FLIPBOOK, passes === 0 ? 1 << PASS_NEAR : passes & ((1 << PASS_NEAR) | (1 << PASS_FAR)));
      for (let d = before; d < p.drawCount; d++) p.drawMaterial[d] = this.material[b]!;
      if (p.drawCount > before) this.drawn += n;
    }
  }
}

/** The quad cards are drawn on (tools/pack/splash.ts), and the prefix of the books' materials. */
export const CARD_MESH = "core:splash_card";
export const FLIPBOOK_PREFIX = "core:splash/";
/** The least side of a book's maps on the card for it to be drawn: a cell of 64 pixels. */
export const LEAST_SIDE = 512;
/** The books are asked for while water is this many metres above or below the eye, and for this many frames after. */
const ASK_HEIGHT = 120;
const ASK_LINGER = 600;
/** As the sea's pictures are asked for (water.ts WATER_ASKED): whole, and as if this far off. */
const ASK_PIXELS = 4096, ASK_DISTANCE = 20;
