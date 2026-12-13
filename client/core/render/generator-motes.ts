import type { ClientSession } from "../session.ts";
import { generatorNear } from "../tek-near.ts";
import type { Camera } from "./camera.ts";
import { DETAIL, DETAIL_GLOW, GLOW_STEPS } from "./packet.ts";
import { VehicleCards } from "./vehicle-cards.ts";

const CYAN = 0xffffe362;
const SPARKS = 14;

/** The running generator's pulse and rising sparks, in the existing glass draw. */
export class GeneratorMotes extends VehicleCards {
  private readonly ray = new Float64Array(3);

  constructor() { super(SPARKS + 2); }

  build(s: ClientSession | null, cam: Camera, now: number, lit: boolean): void {
    this.begin();
    const spot = s && generatorNear(s);
    if (!spot) return;
    const t = now * 0.001, pulse = spot.beat, gain = spot.strength;
    if (!spot.placed) {
      // One unlocated drift at the edges of the view, however many rooms or generators.
      for (let i = 0; i < (lit ? 8 : 4); i++) {
        const u = (t * 0.37 + i * 0.618) % 1;
        cam.ray((i & 1 ? 0.88 : 0.12) + 0.06 * Math.sin(2 * t + i), 0.78 - u * 0.54, this.ray);
        const size = Math.tan(cam.fovY * 0.5) * (0.005 + 0.004 * pulse);
        this.glow(cam, this.ray[0]!, this.ray[1]!, this.ray[2]!, size, 2 * size, gain * (0.55 + pulse) * Math.sin(Math.PI * u));
      }
      return;
    }
    const x = spot.x - cam.x, y = spot.y - cam.y, z = spot.z - cam.z;
    this.glow(cam, x, y, z, 0.72, 0.72, gain * (0.14 + 0.17 * pulse));
    this.glow(cam, x, y, z, 0.42 + pulse * 0.5, 0.036, gain * (0.22 + 0.52 * pulse));
    for (let i = 0; i < (lit ? SPARKS : 6); i++) {
      const u = (0.59 * t + i * 0.618) % 1;
      const angle = i * 2.4 + 1.5 * t;
      const radius = 0.52 + 0.24 * u + 0.17 * pulse;
      this.glow(cam, x + radius * Math.cos(angle), y - 0.38 + u * 1.53, z + radius * Math.sin(angle),
        0.025, 0.051 + 0.04 * pulse, gain * (0.63 + 0.37 * pulse) * Math.sin(Math.PI * u));
    }
  }

  /** Project onto a plane just inside the near clip so a wall cannot hide the pulse. */
  private glow(cam: Camera, x: number, y: number, z: number, w: number, h: number, alpha: number): void {
    const d = cam.depth(x, y, z);
    if (d <= cam.near || alpha < 0.004) return;
    const k = (cam.near * 1.03) / d, m = cam.viewProj, f = this.cards, o = this.next();
    const t = Math.tan(cam.fovY / 2), cap = 0.28 * d * t;
    const sx = Math.min(w, cap) * k * t * cam.aspect, sy = Math.min(h, cap) * k * t;
    f[o] = x * k; f[o + 1] = y * k; f[o + 2] = z * k;
    for (let i = 0; i < 3; i++) {
      f[o + DETAIL.across + i] = m[4 * i]! * sx;
      f[o + DETAIL.along + i] = m[4 * i + 1]! * sy;
    }
    this.words[o + DETAIL.colourA] = CYAN;
    this.words[o + DETAIL.misc] = (3 * GLOW_STEPS << 24) | (Math.round(alpha * 255) << 16) | (DETAIL_GLOW << 8);
  }
}
