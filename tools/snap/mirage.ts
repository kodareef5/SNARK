// The software picture's RG8 shift target and finish, matching render/mirage.ts.
import { MIRAGE_NONE, MIRAGE_SPAN } from "../../client/core/render/mirage.ts";
import { clamp } from "../../shared/math/scalar.ts";

const CLEAR = Math.round(255 * MIRAGE_NONE);

function smooth(t: number): number {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
}

export class MiragePicture {
  private readonly width: number;
  private readonly height: number;
  private readonly shifts: Uint8ClampedArray;
  private readonly source: Uint8ClampedArray;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.shifts = new Uint8ClampedArray(width * height * 2);
    this.source = new Uint8ClampedArray(width * height * 4);
  }

  clear(): void { this.shifts.fill(CLEAR); }

  /** Blends one visible fragment into the shift target. The packet supplies the pixel scale and wave phase. */
  fragment(at: number, x: number, y: number, ring: boolean, seed: number, strength: number, pixels: number, phase: number): void {
    let dx: number, dy: number, alpha: number;
    if (ring) {
      const r = Math.hypot(x, y), scale = 5.5 / Math.max(r, 0.001);
      dx = x * scale;
      dy = y * scale;
      alpha = Math.exp(-(((r - 0.8) * 8) ** 2));
    } else {
      const s = 2 * Math.PI * seed;
      const y1 = 5 * y - 3 * phase + s, y2 = 11 * y - 5 * phase + 2.3 * s;
      dx = Math.sin(y1 + 3 * x) + 0.6 * Math.sin(y2 - 5 * x);
      dy = 0.45 * Math.cos(0.8 * y1 - 4 * x) + 0.3 * Math.sin(1.3 * y2 + x);
      alpha = (1 - smooth((Math.abs(x) - 0.3) / 0.7)) * smooth((y + 1) / 0.5) * (1 - smooth(y));
    }
    const i = at * 2, weight = alpha * strength, unit = (pixels / MIRAGE_SPAN) * 255;
    this.shifts[i]! += weight * (clamp(CLEAR + dx * unit, 0, 255) - this.shifts[i]!);
    this.shifts[i + 1]! += weight * (clamp(CLEAR + dy * unit, 0, 255) - this.shifts[i + 1]!);
  }

  /** Samples a clamped linear texture at pixel centres, like the finish. */
  private sample(bytes: Uint8ClampedArray, stride: number, channel: number, x: number, y: number): number {
    x = clamp(x, 0, this.width - 1);
    y = clamp(y, 0, this.height - 1);
    const x0 = Math.floor(x), y0 = Math.floor(y), tx = x - x0, ty = y - y0;
    const a = (y0 * this.width + x0) * stride + channel;
    const b = a + (x0 + 1 < this.width ? stride : 0), row = y0 + 1 < this.height ? this.width * stride : 0;
    return (1 - ty) * (bytes[a]! * (1 - tx) + bytes[b]! * tx) + ty * (bytes[a + row]! * (1 - tx) + bytes[b + row]! * tx);
  }

  finish(colour: Uint8ClampedArray, body: Float32Array | null): void {
    const shifts = this.shifts;
    if (body) for (let at = 0; at < body.length; at++) {
      if (body[at] !== Infinity) shifts[2 * at] = shifts[2 * at + 1] = CLEAR;
    }
    this.source.set(colour);
    for (let i = 0; i < shifts.length; i += 2) {
      const dx = (shifts[i]! - CLEAR) * (MIRAGE_SPAN / 255);
      const dy = (CLEAR - shifts[i + 1]!) * (MIRAGE_SPAN / 255);
      if (dx === 0 && dy === 0) continue;
      const at = i / 2, x = at % this.width, y = Math.floor(at / this.width);
      const sx = (this.sample(shifts, 2, 0, x + dx, y + dy) - CLEAR) / 255;
      const sy = (this.sample(shifts, 2, 1, x + dx, y + dy) - CLEAR) / 255;
      const share = smooth((sx * sx + sy * sy) / 1e-4);
      for (let c = 0; c < 3; c++) colour[4 * at + c] = this.sample(this.source, 4, c, x + dx * share, y + dy * share);
    }
  }
}
