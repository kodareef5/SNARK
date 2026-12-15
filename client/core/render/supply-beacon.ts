// Supply drops and the viewer's death caches share a blended draw. Each reserves its own cards.
import { SHAFT_HEIGHT } from "../../../shared/sim/supply.ts";
import type { Frame } from "./pass.ts";
import { DETAIL, DETAIL_BEACON, DETAIL_GLOW, DETAIL_SWEEP, GLOW_STEPS } from "./packet.ts";
import { SHAFTS_MOST, shaftKeeps, shaftRadius } from "./supply.ts";
import { VehicleCards } from "./vehicle-cards.ts";

type View = Pick<Frame, "cam" | "packet" | "viewHeight">;
const CACHE_MARKS = 16;
const HALOS = 48;
const CACHE_HEIGHT = 80;
const CACHE_TINT = 0x24ff9a;

export class SupplyBeacons extends VehicleCards {
  private ripples = 0;
  private halos = 0;

  constructor() { super(3 * SHAFTS_MOST + 2 * CACHE_MARKS + HALOS); }

  override begin(): void {
    super.begin();
    this.ripples = 0;
    this.halos = 0;
  }

  halo(x: number, y: number, z: number, radius: number, rgb: number, power: number): void {
    if (this.halos >= HALOS || power <= .01) return;
    const reach = Math.hypot(x, z), d = Math.hypot(reach, y);
    if (d < .25 || d > 42) return;
    this.halos++;
    const i = this.next(), f = this.cards;
    const rx = reach ? -z / reach : 1, rz = reach ? x / reach : 0;
    f[i] = x; f[i+1] = y; f[i+2] = z;
    f[i+DETAIL.across] = rx * radius; f[i+DETAIL.across+1] = 0; f[i+DETAIL.across+2] = rz * radius;
    f[i+DETAIL.along] = -rz * y / d * radius;
    f[i+DETAIL.along+1] = reach / d * radius;
    f[i+DETAIL.along+2] = rx * y / d * radius;
    const strength = Math.round(255 * Math.min(1, power) * Math.min(1, d, (42-d)/12));
    this.words[i+DETAIL.colourA] = (rgb >> 16) | (rgb & 0xff00) | ((rgb & 255) << 16) | 0xff000000;
    this.words[i+DETAIL.misc] = (3 * GLOW_STEPS << 24) | (strength << 16) | (DETAIL_GLOW << 8);
  }

  ripple(x: number, y: number, z: number, radius: number, rgb: number, amount: number): void {
    if (this.ripples >= SHAFTS_MOST) return;
    this.ripples++;
    const i = this.next(), f = this.cards;
    f[i] = x; f[i+1] = y; f[i+2] = z;
    f[i+DETAIL.across] = radius; f[i+DETAIL.across+1] = 0; f[i+DETAIL.across+2] = 0;
    f[i+DETAIL.along] = 0; f[i+DETAIL.along+1] = 0; f[i+DETAIL.along+2] = radius;
    this.words[i+DETAIL.colourA] = (rgb >> 16) | (rgb & 0xff00) | ((rgb & 255) << 16) | 0xff000000;
    this.words[i+DETAIL.misc] = (Math.round(255*amount) << 16) | (DETAIL_SWEEP << 8);
  }

  add(f: View, x: number, y: number, z: number, fraction: number, power: number, rgb: number, ringed: boolean): boolean {
    if (this.count - this.ripples - this.halos + 2 > 2 * SHAFTS_MOST) return false;
    return this.light(f, x, y, z, SHAFT_HEIGHT * fraction, power, rgb, ringed ? 5 : 3, 1);
  }

  /** After the drops. A short, narrow green shaft dims at arm's length so the kit stays readable. */
  caches(f: View, marks: readonly number[]): void {
    const { cam, packet } = f;
    const count = Math.floor(marks.length / 3);
    const take = Math.min(CACHE_MARKS, count);
    packet.dropped += count - take;
    for (let i = 0; i < take * 3; i += 3) {
      const x = marks[i]! - cam.x, y = marks[i + 1]! - cam.y, z = marks[i + 2]! - cam.z;
      const power = Math.max(0.2, Math.min(1, Math.hypot(x, y, z) / 4));
      this.light(f, x, y, z, CACHE_HEIGHT, power, CACHE_TINT, 3, 0.55);
    }
  }

  private light(f: View, x: number, y: number, z: number, height: number, power: number, rgb: number, spread: number, width: number): boolean {
    const cam = f.cam, p = f.packet;
    const reach = Math.hypot(x, z);
    const fog = Math.max(0, Math.min(1, (reach - p.fogStart) / Math.max(1, p.fogEnd - p.fogStart)));
    const shows = Math.round(255 * power * shaftKeeps(reach, fog));
    if (shows < 1) return false;
    const scale = reach > 0.9 * cam.far ? 0.9 * cam.far / reach : 1;
    const tall = height * scale;
    const radius = shaftRadius(reach, cam.fovY, f.viewHeight) * scale * width;
    const wide = radius * spread;
    const glow = 1.25 * scale * width;
    x *= scale;
    y *= scale;
    z *= scale;
    const bounds = Math.max(wide, glow);
    if (!cam.boxVisible(x - bounds, y - glow, z - bounds, x + bounds, y + Math.max(tall, glow), z + bounds)) return false;
    const tint = (rgb >> 16) | (rgb & 0xff00) | ((rgb & 255) << 16) | 0xff000000;
    const rx = reach ? -z / (reach * scale) : -Math.cos(cam.yaw);
    const rz = reach ? x / (reach * scale) : Math.sin(cam.yaw);
    if (reach < 400) {
      const i = this.next(), card = this.cards;
      const distance = Math.hypot(x, y, z) || 1;
      card[i] = x; card[i + 1] = y; card[i + 2] = z;
      card[i + DETAIL.across] = rx * glow; card[i + DETAIL.across + 1] = 0; card[i + DETAIL.across + 2] = rz * glow;
      card[i + DETAIL.along] = -rz * y / distance * glow;
      card[i + DETAIL.along + 1] = reach * scale / distance * glow;
      card[i + DETAIL.along + 2] = rx * y / distance * glow;
      this.words[i + DETAIL.colourA] = tint;
      this.words[i + DETAIL.misc] = (3 * GLOW_STEPS << 24) | (shows << 16) | (DETAIL_GLOW << 8);
    }
    if (tall <= 0) return false;
    const i = this.next(), card = this.cards;
    card[i] = x; card[i + 1] = y + tall / 2; card[i + 2] = z;
    card[i + DETAIL.across] = rx * wide; card[i + DETAIL.across + 1] = 0; card[i + DETAIL.across + 2] = rz * wide;
    card[i + DETAIL.along] = 0; card[i + DETAIL.along + 1] = tall / 2; card[i + DETAIL.along + 2] = 0;
    this.words[i + DETAIL.colourA] = tint;
    this.words[i + DETAIL.misc] = (Math.round(255 * 3 / spread) << 24) | (shows << 16) | (DETAIL_BEACON << 8);
    return true;
  }
}
