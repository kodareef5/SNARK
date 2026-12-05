// The ion strike draws with the same display-space glow as the soul stream and supply shafts.
import { clamp } from "../../../shared/math/scalar.ts";
import type { Tier } from "../assets/tiers.ts";
import { DETAIL, DETAIL_BEACON, DETAIL_FLOATS, DETAIL_GLOW, DETAIL_POOL, GLOW_STEPS, type FramePacket } from "./packet.ts";
import type { Mirage } from "./mirage.ts";
import type { Frame } from "./pass.ts";
import { VehicleCards } from "./vehicle-cards.ts";

const TAU = 2 * Math.PI;
export const SKY_HIGH = 1500;
export const RIPPLE_HIGH = 280, RIPPLE_SECONDS = 2.5, SKY_WAVES = 3;
const COIL_HIGH = 144;
export const ION_DRAWN = 6;
export const BEAM_SECONDS = 0.6;
export const RING_WIDE = 1.8;
export const PIXELS_LEAST = 1.5;
const CORAL = 0xff5786ff, APRICOT = 0xff80b4ff;
const BLUE = 0xffff9444, ICE = 0xffffe7ad, WHITE = 0xffffffec;
const VIOLET = 0xffff9baf;

interface Detail {
  sides: number;
  lanes: number;
  steps: number;
  wisps: number;
}

const levels = {
  lowpoly: { sides: 12, lanes: 2, steps: 12, wisps: 3 },
  medium: { sides: 18, lanes: 2, steps: 16, wisps: 5 },
  high: { sides: 24, lanes: 3, steps: 20, wisps: 7 },
  ultra: { sides: 28, lanes: 3, steps: 24, wisps: 8 },
} satisfies Record<Tier["name"], Detail>;

export const ionDetail = (tier: Tier): Detail => levels[tier.name];

/** The return and the second, smaller beat both lie inside the lifetime of the beam. */
export function bulgeShare(seconds: number): number {
  const t = clamp(seconds / BEAM_SECONDS, 0, 1);
  return 0.24 + (1.02 - 0.30 * t) * Math.sin(TAU * t) ** 2;
}

/** The front slows as it spreads. The next two crests follow a quarter second and a half second later. */
export function skyRadius(seconds: number, wave: number): number {
  const age = seconds - wave * 0.26;
  return age < 0 ? 0 : 2 + age * (260 - 17 * age);
}

export function skyStrength(seconds: number, wave: number): number {
  const age = seconds - wave * 0.26;
  const left = clamp((RIPPLE_SECONDS - seconds) / 0.9, 0, 1);
  if (age < 0) return 0;
  const spread = 1 / (1 + 0.22 * age);
  return (0.92 - 0.10 * wave) * spread * clamp(age / 0.12, 0.12, 1) * left * left * (3 - 2 * left);
}

/** The outer half-width in metres of the light and the trough following it. */
export const skyWidth = (radius: number): number => Math.min(radius * 0.5, 8 + 0.057 * radius);

/** The core keeps burning between the two flickers. */
export function coreShare(seconds: number, phase: number): number {
  return 0.83 + 0.12 * Math.sin(TAU * 11 * seconds + phase) + 0.05 * Math.sin(TAU * 19 * seconds - phase);
}

/** The angle increases upward, so a crest of fixed angle moves down as the clock advances. */
export function strandAngle(heightShare: number, seconds: number, phase: number): number {
  return phase + TAU * (1.8 * (0.52 * heightShare + 0.48 * Math.sqrt(heightShare)) + 1.9 * seconds);
}

export const insideShare = (h: number, r: number): number => 0.2 + 0.8 * Math.min(1, h / r);
export const ringPulse = (u: number, seconds: number): number => 0.5 + 0.5 * Math.cos(TAU * seconds * (0.5 * u + 0.85 * u * u));
export const warnRadius = (r: number, u: number): number => r * (1 + (RING_WIDE - 1) * (1 - u));
const fract = (v: number): number => v - Math.floor(v);

/** Each frustum plane sees the actual slanted patch, including from directly above. */
function seesPatch(f: Frame, x: number, y: number, z: number, dx: number, dz: number, wide: number, along: number): boolean {
  const planes = f.cam.planes;
  for (let i = 0; i < planes.length; i += 4) {
    const nx = planes[i]!, nz = planes[i + 2]!;
    const reach = wide * Math.abs(nx * dx + nz * dz) + along * Math.abs(nz * dx - nx * dz);
    if (nx * x + planes[i + 1]! * y + nz * z + planes[i + 3]! + reach < 0) return false;
  }
  return true;
}

function crestRadius(r: number, wide: number, a: number, seconds: number, phase: number): number {
  return r + 0.22 * wide * (Math.sin(3 * a + phase) + 0.45 * Math.cos(5 * a - phase + seconds * 0.5));
}

/** Large crests carry slim lenses round their moving front. A shock's shift needs no local wave clock. */
export function skyLenses(f: Frame, air: Mirage, x: number, y: number, z: number, r: number, seconds: number, wave: number, phase: number, room: number): number {
  const start = air.count, wide = skyWidth(r), strength = 0.85 * skyStrength(seconds, wave);
  const small = r < 0.28 * Math.tan(f.cam.fovY / 2) * Math.hypot(x, y, z);
  const sides = small ? 1 : 8;
  for (let i = 0; i < sides && air.count - start < room; i++) {
    const a = small ? -f.cam.yaw : TAU * (i + 0.5) / sides;
    const dx = Math.cos(a), dz = Math.sin(a), crest = small ? 0 : crestRadius(r, wide, a, seconds, phase);
    const mx = x + dx * crest, mz = z + dz * crest;
    const half = small ? r / 0.8 : 1.15 * wide, along = small ? half : 1.22 * r * Math.sin(Math.PI / sides);
    if (!seesPatch(f, mx, y, mz, dx, dz, half, along)) continue;
    const before = air.count;
    air.ring(mx, y, mz, r, strength);
    if (air.count === before) break;
    const j = before * DETAIL_FLOATS, card = air.cards, side = y >= 0 ? 1 : -1;
    card[j + DETAIL.across] = -dx * half;
    card[j + DETAIL.across + 1] = 0;
    card[j + DETAIL.across + 2] = -dz * half;
    card[j + DETAIL.along] = side * dz * along;
    card[j + DETAIL.along + 1] = 0;
    card[j + DETAIL.along + 2] = -side * dx * along;
  }
  return air.count - start;
}

/** All cards of one frame fit even with six ultra strikes and all three sky waves at once. */
export class IonCards extends VehicleCards {
  constructor() { super(ION_DRAWN * (11 + levels.ultra.lanes * levels.ultra.steps + SKY_WAVES * levels.ultra.sides)); }

  /** These glows add, and the shaft belongs behind them. */
  override write(p: FramePacket): void {
    const first = p.detailCount * DETAIL_FLOATS, words = this.count * DETAIL_FLOATS;
    for (let i = 0; i < words; i++) p.detailWords[first + i] = this.words[i]!;
    p.detailCount += this.count;
  }

  private card(x: number, y: number, z: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, tint: number, alpha: number, kind = DETAIL_GLOW, grey = 3 * GLOW_STEPS): void {
    const i = this.next(), a = this.cards;
    a[i] = x; a[i + 1] = y; a[i + 2] = z;
    a[i + DETAIL.along] = ax; a[i + DETAIL.along + 1] = ay; a[i + DETAIL.along + 2] = az;
    a[i + DETAIL.across] = bx; a[i + DETAIL.across + 1] = by; a[i + DETAIL.across + 2] = bz;
    this.words[i + DETAIL.colourA] = tint;
    this.words[i + DETAIL.misc] = (grey << 24) | (Math.round(255 * clamp(alpha, 0, 1)) << 16) | (kind << 8);
  }

  private shaft(x: number, y: number, z: number, wide: number, high: number, tint: number, alpha: number): void {
    const d = Math.hypot(x, z);
    this.card(x, y + high / 2, z, 0, high / 2, 0, d ? -z / d * wide : wide, 0, d ? x / d * wide : 0, tint, alpha, DETAIL_BEACON, 120);
  }

  /** The three soft tips thin the shaft from the lower air into haze at its full height. */
  private column(x: number, y: number, z: number, wide: number, high: number, tint: number, alpha: number): void {
    this.shaft(x, y, z, wide, high, tint, alpha * 0.42);
    this.shaft(x, y, z, 0.90 * wide, high * 0.43, tint, alpha * 0.37);
    this.shaft(x, y, z, 0.85 * wide, high * 0.10, tint, alpha * 0.43);
  }

  private dot(x: number, y: number, z: number, radius: number, tint: number, alpha: number, kind = DETAIL_GLOW): void {
    const flat = Math.hypot(x, z), d = Math.hypot(flat, y) || 1;
    const rx = flat ? -z / flat : 1, rz = flat ? x / flat : 0;
    this.card(x, y, z, -rz * y / d * radius, flat / d * radius, rx * y / d * radius, rx * radius, 0, rz * radius, tint, alpha, kind, kind === DETAIL_POOL ? 255 : 3 * GLOW_STEPS);
  }

  /** A soft stroke along (hx, hy, hz), with a width facing the eye even on the back of a spiral. */
  private stroke(x: number, y: number, z: number, hx: number, hy: number, hz: number, wide: number, tint: number, alpha: number, kind = DETAIL_GLOW): void {
    const bx = hy * z - hz * y, by = hz * x - hx * z, bz = hx * y - hy * x;
    const length = Math.hypot(bx, by, bz);
    if (length < 1e-6) { this.dot(x, y, z, wide, tint, alpha, kind); return; }
    const w = wide / length;
    this.card(x, y, z, hx, hy, hz, bx * w, by * w, bz * w, tint, alpha, kind, kind === DETAIL_POOL ? 255 : 3 * GLOW_STEPS);
  }

  /** The closing rim follows the ground and stays above the roof of an elevated target. */
  private rim(f: Frame, x: number, y: number, z: number, radius: number, wide: number, sides: number, alpha: number): void {
    const step = TAU / sides, length = 2.95 * radius * Math.sin(step / 2);
    const floor = y + f.cam.y - f.world.hf.heightAt(x + f.cam.x, z + f.cam.z) > 0.75 ? 0 : -8;
    for (let i = 0; i < sides; i++) {
      const a = (i + 0.5) * step, dx = Math.cos(a), dz = Math.sin(a);
      const mx = x + radius * dx, mz = z + radius * dz;
      const rise = clamp(f.world.hf.heightAt(mx + f.cam.x, mz + f.cam.z) - (y + f.cam.y), floor, 8);
      this.stroke(mx, y + rise + 0.35, mz, -dz * length, 0, dx * length, wide, CORAL, alpha, DETAIL_POOL);
    }
  }

  /** The darker middle crest carries the trough between the pale fronts across bright sky. */
  sky(f: Frame, x: number, y: number, z: number, r: number, seconds: number, wave: number, phase: number): boolean {
    const sides = Math.max(16, ionDetail(f.tier).sides);
    const step = TAU / sides, length = 2.45 * r * Math.sin(step / 2);
    const wide = skyWidth(r), power = skyStrength(seconds, wave), before = this.count;
    for (let i = 0; i < sides; i++) {
      const a = (i + 0.5) * step, dx = Math.cos(a), dz = Math.sin(a);
      const crest = crestRadius(r, wide, a, seconds, phase);
      const mx = x + crest * dx, mz = z + crest * dz;
      if (!seesPatch(f, mx, y, mz, dx, dz, wide, length)) continue;
      const light = power * (0.82 + 0.18 * Math.cos(2 * a - phase + wave));
      this.card(mx, y, mz, dx * wide, 0, dz * wide, -dz * length, 0, dx * length,
        wave === 1 ? 0xffdcab91 : ICE, light, wave === 1 ? DETAIL_POOL : DETAIL_GLOW, wave === 1 ? 255 : 3 * GLOW_STEPS);
    }
    return this.count > before;
  }

  warning(f: Frame, x: number, y: number, z: number, r: number, high: number, pixel: number, disc: number, u: number, left: number, seconds: number, duration: number, phase: number): void {
    const detail = ionDetail(f.tier), distance = Math.hypot(x, z), circle = warnRadius(r, u);
    const inside = f.eye ? 1 : insideShare(distance, circle), pulse = ringPulse(u, duration);
    const wide = Math.max(pixel * 3, Math.min(1.1 + 2.0 * u + 0.015 * distance, 0.20 * distance));
    this.column(x, y, z, wide, high, CORAL, (0.49 + 0.20 * u) * inside * left);
    this.card(x, y + disc + 0.25, z, 0, 0, r, r, 0, 0, CORAL, (0.36 + 0.16 * u) * left, DETAIL_POOL, 255);
    this.dot(x, y + 0.45, z, Math.max(Math.min(0.30 * r, 0.35 * Math.hypot(x, y, z)), pixel * 2), APRICOT, 0.60 * left);
    this.rim(f, x, y, z, circle, Math.max(0.1 * r, pixel, 0.6), detail.sides, (0.48 + 0.10 * u + 0.15 * pulse) * left);
    for (let i = 0; i < detail.wisps; i++) {
      const t = fract(i / detail.wisps + seconds * (0.27 + 0.10 * u) + phase / TAU);
      const a = i * 2.4 + phase + 1.7 * t;
      const spread = Math.min(0.42 * r, 6) * (1 - t);
      this.stroke(x + spread * Math.cos(a), y + 1 + 0.76 * Math.min(high, COIL_HIGH) * t, z + spread * Math.sin(a),
        -0.09 * spread * Math.cos(a), 3 + 5 * t, -0.09 * spread * Math.sin(a), Math.max(0.45, 0.72 * pixel), APRICOT,
        (0.45 + 0.25 * u) * Math.sin(Math.PI * t) * left * inside);
    }
  }

  strike(f: Frame, x: number, y: number, z: number, radius: number, high: number, pixel: number, seconds: number, phase: number): void {
    const detail = ionDetail(f.tier), t = seconds / BEAM_SECONDS;
    const power = (0.55 + 0.45 * Math.min(1, seconds / 0.035)) * Math.min(1, (1 - t) / 0.30);
    const wide = Math.max(0.42 * Math.min(radius, 22), pixel * 2), hot = coreShare(seconds, phase);
    this.column(x, y, z, wide, high, BLUE, power * 0.63);
    this.column(x, y, z, 0.40 * wide, high, WHITE, power * hot);
    const coil = Math.min(high, COIL_HIGH);
    for (let i = 0; i < 3; i++) {
      const h = 1 - fract(seconds * 2.4 + i / 3 + phase / TAU);
      this.stroke(x, y + coil * h, z, 0, 0.10 * coil, 0, 0.52 * wide, ICE, power * Math.sin(Math.PI * h));
    }
    for (let j = 0; j < detail.lanes; j++) {
      let px = x, py = y, pz = z;
      for (let i = 1; i <= detail.steps; i++) {
        const h = i / detail.steps, angle = strandAngle(h, seconds, phase + TAU * j / detail.lanes);
        const spread = (0.13 + 0.55 * Math.sin(Math.PI * h) ** 0.65) * Math.min(radius, 22);
        const qx = x + spread * Math.cos(angle), qy = y + coil * h * (0.52 + 0.48 * h), qz = z + spread * Math.sin(angle);
        this.stroke((qx + px) / 2, (qy + py) / 2, (qz + pz) / 2, (qx - px) * 0.93, (qy - py) * 0.93, (qz - pz) * 0.93,
          Math.max(0.13 * wide, 0.70 * pixel), j === 1 ? VIOLET : ICE, power * (0.70 + 0.23 * Math.sin(angle - seconds * 10)));
        px = qx; py = qy; pz = qz;
      }
    }
    const bulge = Math.max(radius * bulgeShare(seconds), pixel * 2);
    this.dot(x, y + bulge * 0.65, z, bulge * 1.28, BLUE, power * 0.77, DETAIL_POOL);
    this.dot(x, y + bulge * 0.65, z, bulge * 0.70, ICE, power * hot);
  }
}
