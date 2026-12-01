import { DETAIL, DETAIL_TIRE } from "./packet.ts";
import type { Camera } from "./camera.ts";
import { VehicleCards } from "./vehicle-cards.ts";

const LIMIT = 128, LIFE = 6000;
interface WheelTrace { x: number; y: number; z: number; at: number; frame: number }
interface Mark {
  x: number; y: number; z: number; dx: number; dy: number; dz: number;
  tx: number; ty: number; tz: number; at: number; dark: number;
}

/** Loaded tyres leave short strips when their contact point slides across the axle. */
export class SkidMarks extends VehicleCards {
  private readonly wheels = new Map<number, WheelTrace>();
  private readonly strips: Mark[] = [];
  private nextStrip = 0;
  private frame = 0;

  constructor() { super(LIMIT); }

  override begin(): void { super.begin(); this.frame++; }

  touch(key: number, now: number, x: number, y: number, z: number, ax: number, ay: number, az: number, nx: number, ny: number, nz: number, width: number): void {
    const wheel = this.wheels.get(key);
    if (!wheel || wheel.frame < this.frame - 1) {
      this.wheels.set(key, { x, y, z, at: now, frame: this.frame });
      return;
    }
    wheel.frame = this.frame;
    const dt = now - wheel.at;
    if (dt < 40 && dt >= 0) return;
    const dx = x - wheel.x, dy = y - wheel.y, dz = z - wheel.z, travel = Math.hypot(dx, dy, dz);
    const slip = Math.abs(dx * ax + dy * ay + dz * az) * 1000 / dt;
    if (dt > 0 && dt < 180 && travel > .1 && travel < .14 * dt && slip > 1.4) {
      const scale = width / travel;
      const m = this.strips[this.nextStrip] ??= {} as Mark;
      m.x = (x + wheel.x) / 2; m.y = (y + wheel.y) / 2; m.z = (z + wheel.z) / 2;
      m.dx = dx * .58; m.dy = dy * .58; m.dz = dz * .58;
      m.tx = (dy * nz - dz * ny) * scale; m.ty = (dz * nx - dx * nz) * scale; m.tz = (dx * ny - dy * nx) * scale;
      m.at = now; m.dark = Math.min(.75, (slip - .8) * .13);
      this.nextStrip = (this.nextStrip + 1) % LIMIT;
    }
    wheel.x = x; wheel.y = y; wheel.z = z; wheel.at = now;
  }

  build(cam: Camera, now: number): void {
    for (const key of this.wheels.keys()) if (this.wheels.get(key)!.frame !== this.frame) this.wheels.delete(key);
    for (const m of this.strips) {
      const age = now - m.at, x = m.x - cam.x, y = m.y - cam.y, z = m.z - cam.z;
      if (age >= LIFE || age < 0 || Math.hypot(x, y, z) > 45) continue;
      const o = this.next(), a = this.cards;
      a[o] = x; a[o + 1] = y; a[o + 2] = z;
      a[o + DETAIL.along] = m.dx; a[o + DETAIL.along + 1] = m.dy; a[o + DETAIL.along + 2] = m.dz;
      a[o + DETAIL.across] = m.tx; a[o + DETAIL.across + 1] = m.ty; a[o + DETAIL.across + 2] = m.tz;
      this.words[o + DETAIL.misc] = (Math.round(255 * m.dark * Math.min(1, (LIFE - age) / 1500)) << 16) | (DETAIL_TIRE << 8);
    }
  }
}
