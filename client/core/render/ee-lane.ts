// The owner's waypoints only. A partial walk ends where the route finder stopped.
import type { EeGuide, EePoint } from "../../../shared/net/ee.ts";
import type { Camera } from "./camera.ts";
import { DETAIL, DETAIL_WIRE } from "./packet.ts";
import { VehicleCards } from "./vehicle-cards.ts";

const colours = { walking: 0xffffea54, flying: 0xffffadbc, driving: 0xff55caff, riding: 0xff97ed88,
  teleporting: 0xfff277f1, diving: 0xfffeaa4f };

export class EeLane extends VehicleCards {
  constructor() { super(64); }

  guide?: EeGuide;
  feet?: EePoint;
  time = 0;
  small = false;

  build(cam: Camera): void {
    this.begin();
    const route = this.guide?.route;
    if (!route || this.guide?.view !== "all" || !this.feet) return;
    const rgb = colours[route.mode], max = this.small ? 24 : 64;
    let x = this.feet.x - cam.x, y = this.feet.y - cam.y + .19, z = this.feet.z - cam.z, distance = 0;
    for (const to of route.path) {
      const a = x, b = y, c = z;
      const dx = to.x - cam.x - x, dy = to.y - cam.y + .19 - y, dz = to.z - cam.z - z;
      const d = Math.hypot(dx, dy, dz);
      if (d < .03) continue;
      const rise = route.mode === "flying" ? Math.min(28, .2 * d) : 0;
      const n = Math.max(1, Math.ceil(d / (this.small ? 3 : 1.5)));
      for (let i = 1; i <= n && this.count < max - 3 && distance < 180; i++) {
        const t = i / n, u = a + t * dx, v = b + t * dy + 4 * t * (1 - t) * rise, w = c + t * dz;
        const light = .5 + .5 * Math.cos(distance * 1.1 - this.time * 5);
        this.segment(x, y, z, u, v, w, rgb, 78 + 154 * light, .044 + .023 * light);
        x = u; y = v; z = w;
        distance += d / n;
      }
      if (this.count >= max - 3 || distance >= 180) break;
    }
    const p = route.destination, u = p.x - cam.x, v = p.y - cam.y, w = p.z - cam.z;
    if (Math.hypot(u, v, w) > 220) return;
    const top = v + 2.3 + .35 * Math.sin(this.time * 3);
    for (const size of [.39, .18, .055]) this.segment(u, v, w, u, top, w, rgb, Math.min(210, 13 / size), size);
  }

  private segment(x: number, y: number, z: number, u: number, v: number, w: number,
    colour: number, alpha: number, radius: number): void {
    const a = (x + u) / 2, b = (y + v) / 2, c = (z + w) / 2;
    const h = (u - x) / 2, k = (v - y) / 2, j = (w - z) / 2;
    const ax = k * c - j * b, ay = j * a - h * c, az = h * b - k * a, length = Math.hypot(ax, ay, az);
    if (!(length > 1e-8)) return;
    const width = Math.max(radius, Math.hypot(a, b, c) * .001) / length;
    const i = this.next(), card = this.cards, across = i + DETAIL.across, along = i + DETAIL.along;
    card[i] = a; card[i + 1] = b; card[i + 2] = c;
    card[across] = h; card[across + 1] = k; card[across + 2] = j;
    card[along] = ax * width; card[along + 1] = ay * width; card[along + 2] = az * width;
    this.words[i + DETAIL.colourA] = this.words[i + DETAIL.colourB] = colour;
    this.words[i + DETAIL.misc] = (255 << 24) | (Math.round(alpha) << 16) | (DETAIL_WIRE << 8);
  }
}
