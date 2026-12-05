// The water a hit throws into the air (client/core/water-hits.ts): a plunge's entry sheet, crown, column, curtain, drops
// and mist, a step's few drops, a round's thin jet, a hull's slap, a skim's fan. Each hit is a recipe of parts, each a
// burst of the small details (Details.burst), some at once and some after a delay held in a small ring here. They are
// pictures and decide nothing; every client that saw the hit makes the same ones, as every number is from its seed.
//
// A recipe is written for a hit SPLASH_SIZE across (details/water.ts) and scaled to each: lengths with its size L, speeds
// and times with the root of it, so a splash four times as large lasts twice as long and rises four times as high. No
// part rises higher than v² / 2g of the speed it went in at. Drops keep their size: a large hit makes more of them.
// Each part has its share of the tier's particles for a burst and of what bursts may fill of the screen, as a blast's
// parts have (render/blasts.ts), so one part thinned leaves room for the next. Low poly draws drops and rings alone.

import type { DetailEffect } from "../../../shared/pack/details.ts";
import type { Tier } from "../assets/tiers.ts";
import { BURST_SHARE, type Details } from "../details/details.ts";
import { SPLASH_SIZE, type SplashPart } from "../details/water.ts";
import type { WaterHit, WaterHitReader, WaterHitRing } from "../water-hits.ts";
import { contactTime, wetFraction } from "./splash-contact.ts";

const G = 9.81;
/** Bursts waiting for their moment at once; past this a delayed part is left out. */
export const MAX_DUE = 128;
/**
 * When a plunge's later parts come, in T = sqrt(L / g): its crown's rim breaking into drops and the mist, then the
 * column as the hole the body made closes, and the curtain the column falls back as.
 */
export const RIM_AFTER = 0.52, MIST_AFTER = 0.8, COLUMN_AFTER = 2.2, CURTAIN_AFTER = 2.5;
/** A plunge's share of the tier's particles for a burst, by part, and of its skirt. They sum under 1, with room for a ring. */
const PLUNGE: Partial<Record<SplashPart, number>> = { entry: 0.08, crown: 0.13, rim: 0.16, column: 0.10, curtain: 0.10, drops: 0.27, mist: 0.045 };
const SKIRT = 0.075;
/** The skirt: white spray churned up low round the hole at once, as slow as this share of the rim's and lasting this much longer. */
const SKIRT_SPEED = 0.56, SKIRT_LIFE = 1.25;
/** The share of v² / 2g a part's middle may rise to, leaving room for the card round it. */
const TOP = 0.82;
/** Each part's share of what bursts may fill of the screen: the crown and the column most, so they are kept when it is full. */
const FILL: Partial<Record<SplashPart, number>> = { entry: 0.05, crown: 0.18, rim: 0.07, column: 0.22, curtain: 0.14, drops: 0.05, mist: 0.06, ring: 0.05, fan: 0.15, jet: 0.05 };
const SKIRT_FILL = 0.05;
/** The least size and speed in for a plunge to leave mist, and the longest its mist may last over its own life. */
const MIST_SIZE = 0.35, MIST_SPEED = 3, MIST_STRETCH = 1.33;
/** Metres a second in at which a plunge throws up all its share; slower, less of it. */
const FULL_SPEED = 5;
/** Metres a second across at which a skim throws up all its share. */
const SKIM_FULL = 8;

/** The parts as numbers, in the order of details/water.ts SPLASH_PARTS. */
const PARTS: readonly SplashPart[] = ["entry", "crown", "rim", "column", "curtain", "drops", "mist", "ring", "fan", "jet"];

/** Whether a tier draws a hit's rings on the water itself (stage 2's `waterHits` slots), so a ring card would double them. */
const ringsOnWater = (tier: Tier): boolean => tier.waterHits > 0;

/** Metres a particle thrown up at `u` m/s rises, held back by `drag` a second and pulled down by `g`. */
export function apex(u: number, drag: number, g: number): number {
  if (g <= 0) return Infinity;
  if (drag < 1e-4) return (u * u) / (2 * g);
  return u / drag - (g / (drag * drag)) * Math.log(1 + (drag * u) / g);
}

export class Splashes {
  /** Off, no hit throws anything up: a page's before and after (client/core/passes.ts "splash"). */
  on = true;
  /** The server's SplashStrength: higher throws up a hit's whole share at a slower entry. */
  strength = 1;
  /** Particles made in the last frame, and bursts left out because the ring of waiting ones was full. */
  made = 0;
  lost = 0;
  private readonly details: Details;
  private readonly effect = new Int32Array(PARTS.length).fill(-1);
  private readonly fx: (DetailEffect | null)[] = [];
  private ring: WaterHitRing | null = null;
  private tier: Tier | null = null;
  private reader: WaterHitReader | null = null;
  /** The share of this hit reserved by the mesh pass before particles draw. */
  meshShare: ((h: WaterHit) => number) | null = null;
  // The bursts waiting for their moment: when, what, where, which way, and their numbers.
  private readonly dLive = new Uint8Array(MAX_DUE);
  private readonly dAt = new Float64Array(MAX_DUE);
  private readonly dEffect = new Int32Array(MAX_DUE);
  private readonly dPlace = new Float64Array(MAX_DUE * 3);
  private readonly dWay = new Float32Array(MAX_DUE * 3);
  private readonly dSeed = new Uint32Array(MAX_DUE);
  /** Scale, count, most, speed, life and size, as Details.burst takes them. */
  private readonly dNumbers = new Float32Array(MAX_DUE * 6);

  constructor(details: Details) {
    this.details = details;
    PARTS.forEach((part, k) => {
      this.effect[k] = details.effectOf(`splash/${part}`);
      this.fx[k] = details.effectAt(this.effect[k]!);
    });
    // The water of every hit is thrown up here, where the pack has what to throw it up with.
    details.waterFromHits = this.effect[0]! >= 0;
  }

  /** The water hits to read: a reader is made once, and reads what comes after it. */
  get hits(): WaterHitRing | null { return this.ring; }
  set hits(ring: WaterHitRing | null) {
    if (ring === this.ring) return;
    this.ring = ring;
    this.reader = ring ? ring.reader() : null;
  }

  /** Bursts waiting for their moment. */
  get waiting(): number {
    let n = 0;
    for (let k = 0; k < MAX_DUE; k++) n += this.dLive[k]!;
    return n;
  }

  /** Once a frame, before the details' own: each new hit's recipe, and the parts whose moment has come. */
  frame(nowMs: number, tier: Tier): void {
    this.made = 0;
    this.tier = tier;
    const reader = this.reader;
    // Read every frame, drawn or not, so a hit is never thrown up late.
    if (reader) for (let h = reader.next(); h; h = reader.next()) if (this.on) this.hit(h, tier, nowMs);
    for (let k = 0; k < MAX_DUE; k++) {
      if (this.dLive[k] === 0 || this.dAt[k]! > nowMs) continue;
      this.dLive[k] = 0;
      if (this.on) this.fire(k);
    }
  }

  /** The recipe of hit `h` on `tier`, its parts made or set waiting from its moment. */
  hit(h: WaterHit, tier: Tier, nowMs: number): void {
    const L = Math.max(0.02, h.size), v = h.speed;
    // Lengths, and speeds and times, as a hit SPLASH_SIZE across has them.
    const k = L / SPLASH_SIZE, s = Math.sqrt(k), T = 1000 * Math.sqrt(L / G);
    // Sheets and sprays of a small hit are a little larger than its size, so it shows; past the written size they grow with it.
    const big = k < 1 ? k ** 0.75 : k;
    const cap = tier.bursts.particles, x = h.x, y = h.level + 0.02, z = h.z, at = h.at;
    const rings = !ringsOnWater(tier);
    if (h.kind === "breach") {
      const full = Math.min(1, v * this.strength / FULL_SPEED), n = Math.floor(Math.min(18, cap) * full);
      const rise = this.rise("drops", s, v);
      if (tier.lit) this.part("crown", at, h, x, y, z, 0, 1, 0, k, Math.ceil(n * .18), rise, s);
      this.part("drops", at, h, x, y, z, 0, 1, 0, k, Math.ceil(n * .32), rise, s);
      // The second spray falls off the moving back after it clears the surface.
      const lag = .16;
      this.part("drops", at + lag * 1000, h, x + lag * h.across * h.dx, y + Math.max(0, lag * (v - lag * G / 2)), z + lag * h.across * h.dz,
        0, 1, 0, k, Math.ceil(n * .2), .5 * rise, s, 1);
      this.part("ring", at, h, x, y, z, 0, 1, 0, k, 1, 1, k);
    } else if (h.breachEntry) {
      const rise = this.rise("drops", s, v);
      const n = Math.ceil(Math.min(cap, 12) * Math.min(1, v * this.strength / FULL_SPEED));
      if (h.kind === "plunge") {
        if (tier.lit) this.part("crown", at, h, x, y, z, 0, 1, 0, k, Math.ceil(n / 5), rise, s);
        this.part("drops", at, h, x, y, z, h.dx * .2, 1, h.dz * .2, k, Math.ceil(n / 2), rise, s);
      } else {
        const half = h.size * h.contactAspect, dx = half * Math.sin(h.contactYaw), dz = half * Math.cos(h.contactYaw);
        for (const end of [-1, 1]) {
          this.part(tier.lit ? "fan" : "drops", at, h, x + end * dx, y, z + end * dz, 0, 1, 0, k, Math.ceil(n / 3), .65 * rise, s, end);
        }
      }
      this.part("ring", at, h, x, y, z, 0, 1, 0, k, 1, 1, k);
    } else if (h.kind === "plunge") {
      const full = Math.min(1, Math.max(0.25, s * Math.min(1, (v * this.strength) / FULL_SPEED)));
      const n = (part: SplashPart): number => Math.max(1, Math.floor(PLUNGE[part]! * cap * full));
      // It leans the way the body went in.
      const lean = Math.min(0.35, h.across / Math.max(v, 0.1)) * 0.5;
      const nx = h.dx * lean, nz = h.dz * lean, nl = Math.hypot(nx, 1, nz);
      const ux = nx / nl, uy = 1 / nl, uz = nz / nl;
      if (!tier.lit) {
        this.part("drops", at, h, x, y, z, ux, uy, uz, k, Math.floor(0.6 * cap * full) || 1, this.rise("drops", s, v), 1);
        if (rings) this.part("ring", at, h, x, h.level + 0.01, z, 0, 1, 0, k, 2, 1, k);
        return;
      }
      // The crown first, so a screen near full keeps it before the low sheet. As far as meshes draw them, the crown and column step back.
      const mesh = this.meshShare?.(h) ?? 0;
      const sheets = 1 - mesh;
      const spraySize = Math.min(1.7, s);
      this.part("crown", at, h, x, y, z, ux, uy, uz, k, Math.round(n("crown") * sheets), this.rise("crown", s, v), Math.min(big, 1.8));
      this.part("entry", at, h, x, y, z, ux, uy, uz, k, Math.round(n("entry") * sheets), this.rise("entry", s, v), Math.min(big, 1.8));
      const lip = Math.min(0.52 * L, 0.12 * v * v / G);
      const rimAt = at + RIM_AFTER * T, reach = 0.9 * L + 0.85 * lip;
      const offset = L * h.contactAspect * h.contactLead;
      const backX = offset * Math.sin(h.contactYaw), backZ = offset * Math.cos(h.contactYaw);
      const wetTime = contactTime(L, h.contactAspect, h.contactLead, v);
      const rimWet = wetFraction(RIM_AFTER * T / 1000, wetTime);
      const rimX = x - backX * rimWet, rimZ = z - backZ * rimWet;
      const bodyX = x - backX, bodyZ = z - backZ;
      const rimCount = n("rim") + Math.round(mesh * n("crown"));
      this.part("rim", rimAt, h, rimX, y + lip, rimZ, ux, uy, uz, reach / 0.6, rimCount, this.rise("rim", s, v, lip), spraySize);
      // A low skirt moves out before the upper rim sheds spray.
      const skirt = SKIRT_SPEED * this.rise("rim", s, v);
      this.part("rim", at, h, x, y, z, 0, 1, 0, 0.9 * k, Math.max(1, Math.floor(SKIRT * cap * full)), skirt, spraySize, 0x51, SKIRT_LIFE * this.rise("rim", s, v), SKIRT_FILL);
      this.part("column", at + COLUMN_AFTER * T, h, bodyX, y, bodyZ, 0, 1, 0, k, Math.round(n("column") * sheets), this.rise("column", s, v), Math.min(big, 1.8));
      // The returning spray detaches while the rebound is still rising.
      const elapsed = (CURTAIN_AFTER - COLUMN_AFTER) * T / 1000;
      const rebound = Math.min(1.65 * Math.sqrt(G * L), 0.7 * v);
      const lift = Math.max(0, elapsed * (rebound - 0.5 * G * elapsed));
      this.part("curtain", at + CURTAIN_AFTER * T, h, bodyX, y + lift, bodyZ, 0, 1, 0, 0.45 * k, n("curtain"), this.rise("curtain", s, v, lift), spraySize);
      const drops = n("drops") + Math.round(mesh * n("column"));
      const kick = Math.ceil(drops * 0.3), lipDrops = Math.ceil((drops - kick) * 0.7);
      const streak = Math.min(1.5, Math.max(1, s));
      this.part("drops", at, h, x, y, z, ux, uy, uz, k, kick, this.rise("drops", s, v), streak);
      this.part("drops", rimAt, h, rimX, y + lip, rimZ, ux, uy, uz, reach / 0.3, lipDrops, this.rise("drops", s, v, lip), streak, 0x6a);
      this.part("drops", at + CURTAIN_AFTER * T, h, bodyX, y + lift, bodyZ, 0, 1, 0, 0.4 * k, drops - kick - lipDrops, this.rise("drops", s, v, lift), streak, 0x2f);
      if (L >= MIST_SIZE && v >= MIST_SPEED) this.part("mist", at + MIST_AFTER * T, h, rimX, y, rimZ, 0, 1, 0, Math.min(k, 2.2), n("mist"), Math.min(s, 1.6), Math.min(k, 2.2), 0, Math.min(s, MIST_STRETCH));
      if (rings) this.part("ring", at, h, x, h.level + 0.01, z, 0, 1, 0, k, 2, 1, k);
    } else if (h.kind === "step") {
      // A foot in water to the knee: a few clear drops kicked forward, and a small sheet off the shin.
      const fx = h.dx * 0.5, fz = h.dz * 0.5, fl = Math.hypot(fx, 1, fz);
      const kicks = Math.min(6, Math.max(2, Math.round(2 + 1.5 * v)));
      const fast = Math.min(0.8, Math.max(0.35, 0.3 + 0.2 * v));
      this.part("drops", at, h, x, y, z, fx / fl, 1 / fl, fz / fl, k, kicks, fast, 1);
      if (tier.lit) this.part("entry", at, h, x, y, z, fx / fl, 1 / fl, fz / fl, k, v > 1.2 ? 2 : 1, 0.5, 0.7 * k);
    } else if (h.kind === "shot") {
      // A round: a thin jet and a ring of drops, small whatever the round, as players aim through it.
      if (tier.lit) this.part("jet", at, h, x, y, z, 0, 1, 0, 1, cap >= 60 ? 2 : 1, 1, 1);
      this.part("drops", at, h, x, y, z, 0, 1, 0, 0.4, tier.lit ? 6 : 4, 0.6, 1);
      if (rings) this.part("ring", at, h, x, h.level + 0.01, z, 0, 1, 0, 0.4, 1, 1, 0.4);
    } else if (h.kind === "slap") {
      // Flat on the water: a wide low sheet all round, a low spray and drops, and on a large hull a little mist.
      const full = Math.min(1, Math.max(0.3, (v * this.strength) / 4));
      const n = (share: number): number => Math.max(1, Math.floor(share * cap * full));
      if (tier.lit) {
        const sheets = 1 - (this.meshShare?.(h) ?? 0);
        this.part("entry", at, h, x, y, z, 0, 1, 0, 1.2 * k, Math.round(sheets * n(0.3)), this.rise("entry", s, v), Math.min(1.4, 0.8 * big));
        this.part("rim", at, h, x, y, z, 0, 1, 0, k, n(0.15), 0.6 * s, Math.min(1.4, 0.6 * big));
        if (L >= 0.8) this.part("mist", at + MIST_AFTER * T, h, x, y, z, 0, 1, 0, Math.min(k, 2.2), n(0.06), Math.min(s, 1.6), Math.min(k, 2.2), 0, Math.min(s, MIST_STRETCH));
      }
      this.part("drops", at, h, x, y, z, 0, 1, 0, k, n(0.2), 0.8 * s, 1);
      if (rings) this.part("ring", at, h, x, h.level + 0.01, z, 0, 1, 0, k, 2, 1, k);
    } else {
      // A skim: a fan of spray thrown on along its way, and a few drops.
      const across = h.across * this.strength;
      const full = Math.min(1, Math.max(0.3, across / SKIM_FULL)), fast = Math.min(1.6, Math.max(0.5, across / SKIM_FULL));
      const moving = h.dx !== 0 || h.dz !== 0, wl = Math.hypot(h.dx, 0.45, h.dz);
      const wx = moving ? h.dx / wl : 0, wy = moving ? 0.45 / wl : 1, wz = moving ? h.dz / wl : 0;
      if (tier.lit) this.part("fan", at, h, x, y, z, wx, wy, wz, Math.min(k, 1.5), Math.max(1, Math.floor(0.25 * cap * full)), fast, Math.min(k, 1.5));
      this.part("drops", at, h, x, y, z, wx, wy, wz, Math.min(k, 1.5), Math.max(1, Math.floor(0.12 * cap * full)), fast, 1);
      if (rings) this.part("ring", at, h, x, h.level + 0.01, z, 0, 1, 0, Math.min(k, 1.5), 1, 1, Math.min(k, 1.5));
    }
  }

  /**
   * How fast a part goes, as a share of its own: the root of the hit's size `s`, and never so fast that its fastest, with
   * the air holding it back, would rise past TOP of v² / 2g, starting `from` metres up.
   */
  private rise(part: SplashPart, s: number, v: number, from = 0): number {
    const e = this.fx[PARTS.indexOf(part)];
    if (!e) return s;
    const up = e.speed[1] * e.up, g = G * e.gravity, top = Math.max(0, (TOP * v * v) / (2 * G) - from);
    if (apex(up * s, e.drag, g) <= top) return s;
    let lo = 0, hi = s;
    for (let k = 0; k < 20; k++) {
      const mid = 0.5 * (lo + hi);
      if (apex(up * mid, e.drag, g) <= top) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  /**
   * One part of hit `h`'s recipe at `due` milliseconds: `count` of its particles at (x, y, z) along unit way (nx, ny, nz),
   * placed `scale` times as far out, going `speed` times as fast, `size` times as large, and lasting `life` times as long
   * (`speed`'s where it is 0). `salt` tells apart two bursts of one part, and `fill` is its share of the screen's fill.
   */
  private part(part: SplashPart, due: number, h: WaterHit, x: number, y: number, z: number, nx: number, ny: number, nz: number, scale: number, count: number, speed: number, size: number, salt = 0, life = 0, fill = FILL[part] ?? 0.1): void {
    const p = PARTS.indexOf(part), effect = this.effect[p]!;
    if (effect < 0 || count <= 0) return;
    const most = fill * BURST_SHARE * (this.tier?.details.fill ?? 1);
    const seed = (h.seed + Math.imul(p + 1, 0x9e3779b1) + salt) >>> 0;
    if (due <= h.at) {
      this.made += this.details.burst(effect, x, y, z, nx, ny, nz, seed, scale, count, -1, Number.NaN, most, speed, life || speed, size);
      return;
    }
    let slot = -1;
    for (let k = 0; k < MAX_DUE && slot < 0; k++) if (this.dLive[k] === 0) slot = k;
    if (slot < 0) {
      this.lost++;
      return;
    }
    this.dLive[slot] = 1;
    this.dAt[slot] = due;
    this.dEffect[slot] = effect;
    const o = slot * 3, q = slot * 6, place = this.dPlace, way = this.dWay, n = this.dNumbers;
    place[o] = x; place[o + 1] = y; place[o + 2] = z;
    way[o] = nx; way[o + 1] = ny; way[o + 2] = nz;
    this.dSeed[slot] = seed;
    n[q] = scale; n[q + 1] = count; n[q + 2] = most; n[q + 3] = speed; n[q + 4] = life || speed; n[q + 5] = size;
  }

  /** Makes waiting burst `k`. */
  private fire(k: number): void {
    const p = this.dPlace, w = this.dWay, n = this.dNumbers, o = k * 3, q = k * 6;
    this.made += this.details.burst(this.dEffect[k]!, p[o]!, p[o + 1]!, p[o + 2]!, w[o]!, w[o + 1]!, w[o + 2]!, this.dSeed[k]!, n[q]!, n[q + 1]!, -1, Number.NaN, n[q + 2]!, n[q + 3]!, n[q + 4]!, n[q + 5]!);
  }
}
