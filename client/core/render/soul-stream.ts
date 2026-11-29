// The soul ball's light stream (planning/workstreams/soul-show.md): thin tapering streaks of cyan and white on curved
// paths from the front of a body into the ball's open lens while the body digitizes away, or out of the lens into a body
// that forms, bright fragments flying from where its cells are going or coming, a thin core line with pulses running
// along it, and a small halo at the lens. Also a short trail and a glint at the lens of the flying ball, and a grey
// blink round one refused. Glow cards with no physics: every card is worked out from the ends, a seed and the act's
// tick, so every client draws the same. Glow is written as a display shows it, so it is the same by night as by day.

import { TICK_RATE } from "../../../shared/coords.ts";
import { BALL_OPENED, BALL_SHUT } from "../../../shared/sim/balls.ts";
import { TIERS } from "../assets/tiers.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_GLOW, GLOW_STEPS, type FramePacket } from "./packet.ts";
import { VehicleCards } from "./vehicle-cards.ts";

/** Shows drawn at once. Each takes at most a sixteenth of the tier's detail pool, so four take a quarter. */
export const SHOWS_MOST = 4;
export const POOL_SHARE = 16;
/** Cards a flying ball's trail takes. */
export const TRAIL_CARDS = 4;
/** Metres within which a show has all its cards, past which it has fewer, and past which it has none. */
export const STREAM_NEAR = 10, STREAM_REACH = 160;
/** The fewest cards a show in reach is drawn with: the halo, a core and a few streaks. */
const FEWEST = 8;
/** Ticks the stream takes to come up after the ball has opened, and to die away before it shuts. */
export const STREAM_RISE = 3, STREAM_FALL = 4;
/** The paths' turn round the axis from body to lens, in radians, and how far they bow out on the way. */
const SWIRL = 1.1, BULGE = 0.3;
/** The share of a body's radius and height its paths start over, on its side toward the lens. */
const SPREAD_ACROSS = 0.8, SPREAD_UP = 0.42, FRONT = 0.85, WRAP = 0.35;
/** Path lengths a second a streak travels, a fragment from the body's edge, and a pulse along the core. */
const STREAK_SPEED = 1.1, STREAK_SPEED_MORE = 0.8, EDGE_SPEED = 1.6, PULSE_SPEED = 1.6;
/** Fragments flying from each point on the body's edge, and how far their paths bow out, as a share of their length. */
export const EDGE_FRAGMENTS = 3;
const EDGE_BOW = 0.18;
/** The share of a streak that is its bright head; the rest is its thinner, fainter tail. */
const HEAD = 0.35;
/** The half width at a metre no streak is drawn thinner than: some 1.5 pixels at 1080 lines, as a glow's soft edge shows little. */
const PIXEL = 0.002;
/** Metres nearer the eye than the lens its glows are drawn, the same size to the eye: the ball hid them on the far side. */
export const LENS_NEAR = 0.3;
/** Colours as RGBA bytes least significant first: white, the stream's cyan, its pale core. */
const WHITE = 0xfffff8f0, CYAN = 0xffffdc5a, PALE = 0xfffff4b4, GREY = 0xff8c8c8c;

const MOST_POOL = Math.max(...TIERS.map((t) => t.details.pool));

/** Cards a show at `distance` metres takes on a tier whose detail pool is `pool`. */
export function streamCards(pool: number, distance: number): number {
  if (!(distance < STREAM_REACH)) return 0;
  const share = Math.floor(pool / POOL_SHARE);
  return Math.min(share, Math.max(FEWEST, Math.floor(share * Math.min(1, STREAM_NEAR / Math.max(distance, 1e-3)))));
}

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** How strong the stream is at the act's `tick`, 0 to 1: nothing before BALL_OPENED or after BALL_SHUT. */
export function streamStrength(tick: number): number {
  if (!(tick > BALL_OPENED && tick < BALL_SHUT)) return 0;
  return smooth((tick - BALL_OPENED) / STREAM_RISE) * smooth((BALL_SHUT - tick) / STREAM_FALL);
}

/** A number from 0 to 1 for path `k`'s `j`th choice of a show of `seed`. */
function rand(seed: number, k: number, j: number): number {
  let t = (seed ^ Math.imul(k + 1, 0x9e3779b1) ^ Math.imul(j + 1, 0x85ebca6b)) >>> 0;
  t = Math.imul(t ^ (t >>> 16), 0x7feb352d);
  t = Math.imul(t ^ (t >>> 15), 0x846ca68b);
  return ((t ^ (t >>> 16)) >>> 0) / 4294967296;
}

/**
 * A show's frame (`frameOf`): the front middle of the body A, the lens E, the way across the body's front, the way
 * toward the lens along the ground, the unit axis from A to E, the body's radius and height, and its seed.
 */
const F = new Float64Array(18);
const A = 0, E = 3, SIDE = 6, FACE = 9, AXIS = 12, R = 15, H = 16, SEED = 17;

/** Fills `f` for a body standing at (fx, fy, fz) of `radius` and `height`, and the lens at (tx, ty, tz). */
function frameOf(f: Float64Array, fx: number, fy: number, fz: number, radius: number, height: number, tx: number, ty: number, tz: number, seed: number): void {
  const cy = fy + 0.5 * height;
  let hx = tx - fx, hz = tz - fz;
  const hl = Math.hypot(hx, hz);
  if (hl > 1e-6) { hx /= hl; hz /= hl; } else { hx = 1; hz = 0; }
  f[FACE] = hx; f[FACE + 1] = 0; f[FACE + 2] = hz;
  f[SIDE] = -hz; f[SIDE + 1] = 0; f[SIDE + 2] = hx;
  f[A] = fx + hx * FRONT * radius; f[A + 1] = cy; f[A + 2] = fz + hz * FRONT * radius;
  f[E] = tx; f[E + 1] = ty; f[E + 2] = tz;
  const ax = tx - f[A]!, ay = ty - cy, az = tz - f[A + 2]!, al = Math.hypot(ax, ay, az) || 1;
  f[AXIS] = ax / al; f[AXIS + 1] = ay / al; f[AXIS + 2] = az / al;
  f[R] = radius; f[H] = height; f[SEED] = seed;
}

/**
 * Where path `k` is `t` of its way along, into `out`: path -1 is the core line on the axis. A path runs from its start
 * on the body's front to the lens, swirling round the axis as it narrows into it; forming, it runs the other way.
 */
function pointOn(out: Float64Array | number[], f: Float64Array, k: number, t: number, forming: boolean): void {
  const u = forming ? 1 - t : t;
  const ex = f[E]! - f[A]!, ey = f[E + 1]! - f[A + 1]!, ez = f[E + 2]! - f[A + 2]!;
  let px = f[A]! + ex * u, py = f[A + 1]! + ey * u, pz = f[A + 2]! + ez * u;
  if (k >= 0) {
    const seed = f[SEED]!, radius = f[R]!;
    const spread = Math.sqrt(rand(seed, k, 0)), turn = 6.2831853 * rand(seed, k, 1);
    const a = spread * Math.cos(turn), b = spread * Math.sin(turn);
    // The start's offset from the front's middle, set back round the body's sides.
    const across = SPREAD_ACROSS * radius * a, up = SPREAD_UP * f[H]! * b, back = -WRAP * radius * a * a;
    const ox = f[SIDE]! * across + f[FACE]! * back, oy = up, oz = f[SIDE + 2]! * across + f[FACE + 2]! * back;
    // Turned round the axis (Rodrigues), and narrowed to nothing at the lens.
    const wx = f[AXIS]!, wy = f[AXIS + 1]!, wz = f[AXIS + 2]!;
    const th = SWIRL * u, c = Math.cos(th), s = Math.sin(th), wo = (wx * ox + wy * oy + wz * oz) * (1 - c);
    const m = (1 - u) * (1 + BULGE * Math.sin(3.14159265 * u));
    px += m * (ox * c + (wy * oz - wz * oy) * s + wx * wo);
    py += m * (oy * c + (wz * ox - wx * oz) * s + wy * wo);
    pz += m * (oz * c + (wx * oy - wy * ox) * s + wz * wo);
  }
  out[0] = px; out[1] = py; out[2] = pz;
}

/**
 * Where path `k` (-1 for the core) of the show from a body at (fx, fy, fz) to the lens at (tx, ty, tz) is, `t` of its
 * way along, into `out`. What the stream draws its cards along.
 */
export function streamPoint(out: Float64Array | number[], fx: number, fy: number, fz: number, radius: number, height: number, tx: number, ty: number, tz: number, seed: number, k: number, t: number, forming: boolean): void {
  frameOf(F, fx, fy, fz, radius, height, tx, ty, tz, seed);
  pointOn(out, F, k, t, forming);
}

/** The point `u` of the way from (px, py, pz) along (ex, ey, ez), bowed out by (ox, oy, oz) at its middle, into `out`. */
function bowed(out: Float64Array, px: number, py: number, pz: number, ex: number, ey: number, ez: number, ox: number, oy: number, oz: number, u: number): void {
  const m = Math.sin(3.14159265 * u);
  out[0] = px + ex * u + ox * m;
  out[1] = py + ey * u + oy * m;
  out[2] = pz + ez * u + oz * m;
}

export class SoulStream extends VehicleCards {
  /** Whether the frame draws it (passes.ts). */
  on = true;
  private pool = MOST_POOL;
  private readonly frame = new Float64Array(18);
  private readonly a = new Float64Array(3);
  private readonly b = new Float64Array(3);

  constructor() {
    super(SHOWS_MOST * (Math.floor(MOST_POOL / POOL_SHARE) + TRAIL_CARDS));
  }

  /** A new frame's cards, on a tier whose detail pool is `pool`. */
  override begin(pool = MOST_POOL): void {
    super.begin();
    this.pool = pool;
  }

  /** Cards there is room for: the tier's quarter of its pool, across every show. */
  private room(): number {
    return Math.min(this.cards.length / DETAIL_FLOATS, Math.floor((SHOWS_MOST * this.pool) / POOL_SHARE)) - this.count;
  }

  /**
   * One show's stream, from the camera: a body standing at (fx, fy, fz) of `radius` and `height`, the ball's lens at
   * (tx, ty, tz), at the act's `tick` (fractional), of `seed`. Keeping, the light runs from the body into the lens;
   * `forming`, out of the lens into the body. Where `edges` points on the body's digitizing front are given in `edge`
   * (from the camera), some of it flies from them, or to them as it forms. Returns the cards it made.
   */
  add(fx: number, fy: number, fz: number, radius: number, height: number, tx: number, ty: number, tz: number, tick: number, seed: number, forming: boolean, edge: Float64Array | null = null, edges = 0): number {
    const strength = streamStrength(tick);
    if (!this.on || strength <= 0) return 0;
    const f = this.frame;
    frameOf(f, fx, fy, fz, radius, height, tx, ty, tz, seed >>> 0);
    const far = Math.hypot((f[A]! + tx) / 2, (f[A + 1]! + ty) / 2, (f[A + 2]! + tz) / 2);
    const n = Math.min(streamCards(this.pool, far), this.room());
    if (n < 3) return 0;
    const before = this.count, seconds = (tick - BALL_OPENED) / TICK_RATE;
    const a = this.a, b = this.b;
    // A small halo where it enters the lens, and its white heart.
    this.lensDot(tx, ty, tz, 0.18, CYAN, 2.4, 0.8 * strength);
    this.lensDot(tx, ty, tz, 0.07, WHITE, 8, strength);
    let left = n - 2;
    // The core: a thin line on the axis, with short pulses running along it.
    const core = Math.min(left, Math.max(2, Math.min(24, Math.round(n * 0.08))));
    for (let i = 0; i < core; i++) {
      pointOn(a, f, -1, i / core, forming);
      pointOn(b, f, -1, (i + 1) / core, forming);
      this.streak(a, b, 0.004, PALE, 4, 0.75 * strength);
    }
    left -= core;
    const pulses = Math.min(left, Math.max(1, Math.min(6, Math.round(n * 0.03))));
    for (let j = 0; j < pulses; j++) {
      const s = (seconds * PULSE_SPEED + j / pulses) % 1;
      pointOn(a, f, -1, Math.max(0, s - 0.04), forming);
      pointOn(b, f, -1, Math.min(1, s + 0.04), forming);
      this.streak(a, b, 0.012, WHITE, 8, strength * Math.sin(3.14159265 * s));
    }
    left -= pulses;
    // Fragments from the edge where the body is going, in half the room at the most, two cards each.
    const fragments = edge && edges > 0 ? Math.min(Math.floor(left / 4), edges * EDGE_FRAGMENTS) : 0;
    for (let k = 0; k < fragments; k++) this.fragment(edge!, k % edges, tx, ty, tz, seed, k, seconds, strength, forming);
    left -= 2 * fragments;
    // The streaks, a thin faint tail and a brighter head each, so each tapers and bends with its path.
    const streaks = Math.floor(left / 2);
    for (let k = 0; k < streaks; k++) {
      const speed = STREAK_SPEED + STREAK_SPEED_MORE * rand(seed, k, 3);
      const head = (rand(seed, k, 2) + speed * seconds) % 1, tail = Math.max(0, head - (0.12 + 0.12 * rand(seed, k, 4)));
      const shows = strength * Math.min(1, head / 0.15) * Math.min(1, (1 - head) / 0.1);
      const colour = rand(seed, k, 5) < 0.3 ? WHITE : CYAN, half = 0.004 + 0.004 * rand(seed, k, 6);
      pointOn(a, f, k, tail, forming);
      pointOn(b, f, k, head - HEAD * (head - tail), forming);
      this.streak(a, b, 0.5 * half, colour, 3, 0.5 * shows);
      pointOn(a, f, k, head, forming);
      this.streak(b, a, half, colour, 7, shows);
    }
    return this.count - before;
  }

  /**
   * Fragment `k` of a show of `seed`, `seconds` into its stream: a short bright streak flying from point `j` of `edge`
   * (from the camera) on the body's front, bowed a little, into the lens at (tx, ty, tz); or out of the lens to it.
   */
  private fragment(edge: Float64Array, j: number, tx: number, ty: number, tz: number, seed: number, k: number, seconds: number, strength: number, forming: boolean): void {
    const px = edge[j * 3]!, py = edge[j * 3 + 1]!, pz = edge[j * 3 + 2]!;
    const ex = tx - px, ey = ty - py, ez = tz - pz, length = Math.hypot(ex, ey, ez);
    if (length < 1e-3) return;
    // Level across the path, then across both, for its bow.
    let sx = -ez, sz = ex;
    const sl = Math.hypot(sx, sz) || 1;
    sx /= sl;
    sz /= sl;
    const ux = (ey * sz) / length, uy = (ez * sx - ex * sz) / length, uz = (-ey * sx) / length;
    const turn = 6.2831853 * rand(seed, k, 9), bow = EDGE_BOW * length * (0.4 + 0.6 * rand(seed, k, 10));
    const c = Math.cos(turn) * bow, s = Math.sin(turn) * bow, ox = sx * c + ux * s, oy = uy * s, oz = sz * c + uz * s;
    const speed = EDGE_SPEED * (1 + 0.5 * rand(seed, k, 11));
    const head = (rand(seed, k, 12) + speed * seconds) % 1, tail = Math.max(0, head - 0.18);
    const shows = strength * Math.min(1, head / 0.08) * Math.min(1, (1 - head) / 0.06);
    const colour = rand(seed, k, 13) < 0.5 ? WHITE : CYAN, a = this.a, b = this.b;
    bowed(a, px, py, pz, ex, ey, ez, ox, oy, oz, forming ? 1 - tail : tail);
    const neck = head - HEAD * (head - tail);
    bowed(b, px, py, pz, ex, ey, ez, ox, oy, oz, forming ? 1 - neck : neck);
    this.streak(a, b, 0.006, colour, 5, 0.7 * shows);
    bowed(a, px, py, pz, ex, ey, ez, ox, oy, oz, forming ? 1 - head : head);
    this.streak(b, a, 0.014, colour, 10, shows);
  }

  /** A small glow at a flying ball's lens at (x, y, z) from the camera: lit for a `full` ball, dimmer for an empty one. */
  glint(x: number, y: number, z: number, full: boolean, shows = 1): number {
    if (!this.on || this.room() < 2) return 0;
    const before = this.count;
    this.lensDot(x, y, z, full ? 0.11 : 0.08, CYAN, full ? 2.4 : 1, (full ? 0.9 : 0.55) * shows);
    this.lensDot(x, y, z, 0.03, WHITE, full ? 6 : 3, (full ? 1 : 0.6) * shows);
    return this.count - before;
  }

  /**
   * A short trail behind a flying ball at (x, y, z) from the camera, flying along (dx, dy, dz) at `speed` metres a second,
   * of `seed`. Returns the cards it made.
   */
  trail(x: number, y: number, z: number, dx: number, dy: number, dz: number, speed: number, seed: number): number {
    const dl = Math.hypot(dx, dy, dz);
    if (!this.on || dl < 1e-9 || speed <= 0 || this.room() < TRAIL_CARDS) return 0;
    dx /= dl; dy /= dl; dz /= dl;
    const before = this.count, len = Math.min(0.9, Math.max(0.15, 0.06 * speed));
    const a = this.a, b = this.b;
    a[0] = x - dx * 0.04; a[1] = y - dy * 0.04; a[2] = z - dz * 0.04;
    b[0] = x - dx * len; b[1] = y - dy * len; b[2] = z - dz * len;
    this.streak(a, b, 0.018, WHITE, 5, 0.85);
    b[0] = x - dx * 0.6 * len; b[1] = y - dy * 0.6 * len; b[2] = z - dz * 0.6 * len;
    a[0] = x - dx * 0.05; a[1] = y - dy * 0.05; a[2] = z - dz * 0.05;
    this.streak(a, b, 0.05, CYAN, 2, 0.6);
    // Two sparks along it, set off across the way it flies and the eye's ray.
    let sx = dy * z - dz * y, sy = dz * x - dx * z, sz = dx * y - dy * x;
    const sl = Math.hypot(sx, sy, sz) || 1;
    sx /= sl; sy /= sl; sz /= sl;
    for (let j = 0; j < 2; j++) {
      const back = len * (0.3 + 0.4 * rand(seed, j, 7)), off = 0.06 * (rand(seed, j, 8) - 0.5);
      this.dot(x - dx * back + sx * off, y - dy * back + sy * off, z - dz * back + sz * off, 0.025, WHITE, 6, 0.7);
    }
    return this.count - before;
  }

  /** A dull grey blink round a refused ball at (x, y, z) from the camera, `shows` of it. Returns the cards it made. */
  blink(x: number, y: number, z: number, shows: number): number {
    if (!this.on || this.room() < 1) return 0;
    const before = this.count;
    this.dot(x, y, z, 0.16, GREY, 1, shows);
    return this.count - before;
  }

  /** A glow at a lens at (x, y, z) from the camera, `radius` metres: drawn LENS_NEAR nearer the eye, and as large to it. */
  private lensDot(x: number, y: number, z: number, radius: number, colour: number, glow: number, shows: number): void {
    const d = Math.hypot(x, y, z), k = d > 2 * LENS_NEAR ? (d - LENS_NEAR) / d : 0.5;
    this.dot(x * k, y * k, z * k, radius * k, colour, glow, shows);
  }

  /** A soft round glow at (x, y, z) from the camera, `radius` metres, facing the eye. */
  private dot(x: number, y: number, z: number, radius: number, colour: number, glow: number, shows: number): void {
    const shown = Math.round(255 * Math.min(1, shows));
    if (shown < 1 || this.room() < 1) return;
    // Across the eye's ray and level, then up across both.
    let rx = -z, rz = x;
    const rl = Math.hypot(rx, rz);
    if (rl > 1e-9) { rx /= rl; rz /= rl; } else { rx = 1; rz = 0; }
    const d = Math.hypot(x, y, z) || 1;
    const ux = (-rz * y) / d, uy = (rz * x - rx * z) / d, uz = (rx * y) / d;
    const n = this.next(), card = this.cards;
    card[n] = x; card[n + 1] = y; card[n + 2] = z;
    card[n + DETAIL.across] = rx * radius; card[n + DETAIL.across + 1] = 0; card[n + DETAIL.across + 2] = rz * radius;
    card[n + DETAIL.along] = ux * radius; card[n + DETAIL.along + 1] = uy * radius; card[n + DETAIL.along + 2] = uz * radius;
    card[n + DETAIL.floor] = 0;
    this.words[n + DETAIL.colourA] = colour;
    this.words[n + DETAIL.colourB] = colour;
    this.words[n + DETAIL.misc] = ((Math.max(1, Math.min(255, Math.round(glow * GLOW_STEPS))) << 24) | (shown << 16) | (DETAIL_GLOW << 8)) >>> 0;
  }

  /** A thin glow from `p` to `q` (from the camera), `half` metres wide each side and never under a pixel. */
  private streak(p: Float64Array, q: Float64Array, half: number, colour: number, glow: number, shows: number): void {
    const shown = Math.round(255 * Math.min(1, shows));
    if (shown < 1 || this.room() < 1) return;
    const mx = (p[0]! + q[0]!) / 2, my = (p[1]! + q[1]!) / 2, mz = (p[2]! + q[2]!) / 2;
    const hx = (q[0]! - p[0]!) / 2, hy = (q[1]! - p[1]!) / 2, hz = (q[2]! - p[2]!) / 2;
    // Its width across both its length and the eye's ray to it; a glow is round, so its ends are soft past each point.
    let wx = hy * mz - hz * my, wy = hz * mx - hx * mz, wz = hx * my - hy * mx;
    const wl = Math.hypot(wx, wy, wz);
    if (wl < 1e-12) return;
    const wide = Math.max(half, Math.hypot(mx, my, mz) * PIXEL);
    wx *= wide / wl; wy *= wide / wl; wz *= wide / wl;
    const reach = 1 + wide / (Math.hypot(hx, hy, hz) || 1);
    const n = this.next(), card = this.cards;
    card[n] = mx; card[n + 1] = my; card[n + 2] = mz;
    card[n + DETAIL.across] = hx * reach; card[n + DETAIL.across + 1] = hy * reach; card[n + DETAIL.across + 2] = hz * reach;
    card[n + DETAIL.along] = wx; card[n + DETAIL.along + 1] = wy; card[n + DETAIL.along + 2] = wz;
    card[n + DETAIL.floor] = 0;
    this.words[n + DETAIL.colourA] = colour;
    this.words[n + DETAIL.colourB] = colour;
    this.words[n + DETAIL.misc] = ((Math.max(1, Math.min(255, Math.round(glow * GLOW_STEPS))) << 24) | (shown << 16) | (DETAIL_GLOW << 8)) >>> 0;
  }

  /** Light is added whatever is behind it, so the cards go in the order made, with no sort. */
  override write(p: FramePacket): void {
    const words = this.words;
    for (let n = 0; n < this.count; n++) {
      const from = n * DETAIL_FLOATS, to = p.detailCount++ * DETAIL_FLOATS;
      for (let f = 0; f < DETAIL_FLOATS; f++) p.detailWords[to + f] = words[from + f]!;
    }
  }
}
