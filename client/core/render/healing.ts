import { CUE_DEAD } from "../../../shared/anim/pose.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { handleGen, handleIndex } from "../../../shared/ids.ts";
import type { ClientSession } from "../session.ts";
import type { Camera } from "./camera.ts";
import { DETAIL, DETAIL_HEAL, DRAW_BLEND, DRAW_EMISSIVE, MAX_DETAILS } from "./packet.ts";
import type { Frame } from "./pass.ts";
import { LATE } from "./programs.ts";
import { indexOfId } from "./scene.ts";
import { VehicleCards } from "./vehicle-cards.ts";

type Pulse = ClientSession["heals"][number];
interface Field { pulse: Pulse; first: number; last: number }
const TAU = Math.PI * 2, CARDS = 192;
const smooth = (t: number) => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
let asked: Promise<unknown> | null = null;

/** Only the server's paid pulses light a field. Between them it follows the mount. */
export class Healing extends VehicleCards {
  private readonly fields: Field[] = [];
  private readonly reg: Registry;
  private budget = 0;
  private x = 0;
  private y = 0;
  private z = 0;
  private kind = 0;

  constructor(reg: Registry) {
    super(CARDS);
    this.reg = reg;
  }

  prepare(f: Frame, session: Pick<ClientSession, "heals"> | null): void {
    this.begin();
    const queue = session?.heals, fields = this.fields;
    if (!queue?.length && !fields.length) return;
    if (queue?.length) {
      for (const pulse of queue) {
        const live = fields.find(a => a.pulse.healer === pulse.healer);
        if (live) {
          live.pulse = pulse;
          live.last = f.now;
        } else {
          if (fields.length >= 8) fields.shift();
          fields.push({ pulse, first: f.now, last: f.now });
        }
      }
      queue.length = 0;
    }
    if (!LATE.wyvern) asked ??= import("./beam-light.ts").catch(() => { asked = null; });
    this.budget = Math.min(CARDS, f.tier.details.pool >> 3);
    let kept = 0;
    for (const field of fields) {
      const age = (f.now - field.last) / 1000;
      if (age >= 1.55 || age < 0) continue;
      fields[kept++] = field;
      const pulse = field.pulse, cam = f.cam;
      if (!LATE.wyvern || this.count >= this.budget || !this.locate(f, pulse.healer)) continue;
      const r = pulse.radius, x = this.x, y = this.y, z = this.z, far = Math.hypot(x, y, z);
      if (far >= 85 + r || !cam.boxVisible(x - r, y - r, z - r, x + r, y + r, z + r)) continue;
      const fade = smooth((85 + r - far) / 22) * smooth((f.now - field.first) / 135) * smooth((1.55 - age) / .5);
      const parts = f.tier.lit && far < r + 36 ? 40 : 16;
      if (far < 45) this.source(f, x, y, z, Math.min(r, 2.6), age, fade);
      this.ring(f, x, y, z, r, parts, 0, fade * (.74 + .22 * Math.cos(TAU * age)));
      if (age < 1 && far < r + 40) {
        const wave = smooth(age * 5) * smooth((1 - age) * 4);
        this.ring(f, x, y, z, r * (.08 + .92 * age), parts, 1, fade * wave * .73);
      }
      if (age >= 1) continue;
      for (const target of pulse.targets) {
        if (this.count >= this.budget) break;
        if (this.locate(f, target)) this.rise(cam, target, age, fade, f.tier.lit);
      }
    }
    fields.length = kept;
  }

  private locate(f: Frame, handle: number): boolean {
    const id = handleIndex(handle), gen = handleGen(handle), { own, remote, cam } = f;
    if (own?.id === id && own.generation === gen) {
      this.kind = own.kind;
      this.x = own.x - cam.x;
      this.y = own.y - cam.y;
      this.z = own.z - cam.z;
      return true;
    }
    if (!remote) return false;
    const i = indexOfId(remote, id);
    if (i < 0 || remote.gen[i] !== gen || (remote.cue[i]! & CUE_DEAD)) return false;
    this.kind = remote.kind[i]!;
    this.x = remote.x[i]! - cam.x;
    this.y = remote.y[i]! - cam.y;
    this.z = remote.z[i]! - cam.z;
    return true;
  }

  // The rider can see where the pulse starts even when its outer edge is beyond the camera.
  private source(f: Frame, x: number, y: number, z: number, radius: number, age: number, fade: number): void {
    const { cam, world } = f, hf = world.hf, px = cam.x + x, pz = cam.z + z;
    const g = hf.heightAt(px, pz), size = radius * (.92 + .08 * Math.cos(age * TAU));
    const n = this.card(x, Math.max(y, g - cam.y) + .08, z, 4, fade);
    const a = n + DETAIL.along, w = n + DETAIL.across, c = this.cards;
    c[a] = 0; c[a + 1] = 0; c[a + 2] = size;
    c[w] = size; c[w + 1] = 0; c[w + 2] = 0;
    if (cam.y + y < g + .5) {
      c[a + 1] = (hf.heightAt(px, pz + size) - hf.heightAt(px, pz - size)) * .5;
      c[w + 1] = (hf.heightAt(px + size, pz) - hf.heightAt(px - size, pz)) * .5;
    }
    c[n + DETAIL.floor] = (f.now / 2200) % 1;
  }

  // The beam vertex shader tapers each strip so neighbouring ends meet at both radii.
  private ring(f: Frame, x: number, y: number, z: number, r: number, parts: number, style: number, alpha: number): void {
    if (alpha < .01 || this.count + parts > this.budget) return;
    const { cam, world } = f, hf = world.hf, step = TAU / parts;
    const width = Math.min(.42 * r, style ? .64 : .38), centre = r * Math.cos(step / 2);
    const shape = Math.round(255 * width / centre) | (Math.round(255 * 4 / parts) << 8);
    const ground = hf.heightAt(x + cam.x, z + cam.z) - cam.y;
    const floor = y - ground > .5 ? y : -Infinity;
    const lift = .07 + .001 * Math.hypot(x, y, z);
    let ax = r, az = 0, ay = Math.max(floor, hf.heightAt(cam.x + x + r, cam.z + z) - cam.y);
    for (let j = 1; j <= parts; j++) {
      const bx = r * Math.cos(j * step), bz = r * Math.sin(j * step);
      const by = Math.max(floor, hf.heightAt(cam.x + x + bx, cam.z + z + bz) - cam.y);
      const mx = (ax + bx) * .5, mz = (az + bz) * .5;
      if (Math.abs(by - ay) <= r * step) {
        const n = this.card(x + mx, (ay + by) * .5 + lift, z + mz, style, alpha);
        const a = n + DETAIL.along, w = n + DETAIL.across, c = this.cards;
        c[a] = (bx - ax) * .5; c[a + 1] = (by - ay) * .5; c[a + 2] = (bz - az) * .5;
        c[w] = mx * width / centre; c[w + 1] = 0; c[w + 2] = mz * width / centre;
        c[n + DETAIL.floor] = 4 * (j - .5) * step - (f.now * .003) % TAU;
        this.words[n + DETAIL.colourB] = shape;
      }
      ax = bx; ay = by; az = bz;
    }
  }

  private rise(cam: Camera, id: number, age: number, alpha: number, lit: boolean): void {
    const x = this.x, y = this.y, z = this.z, far = Math.hypot(x, y, z), m = cam.viewProj;
    const height = Math.min(4, this.reg.bodyHeight[this.kind]!), spread = this.reg.bodyRadius[this.kind]! + .22;
    if (far < .8 || far > 65 || !cam.boxVisible(x - spread, y, z - spread, x + spread, y + height + 1, z + spread)) return;
    const strength = alpha * smooth((65 - far) / 18) * smooth((far - .8) / 1.7);
    const t = Math.tan(cam.fovY / 2), count = lit && far < 30 ? 7 : 2;
    for (let i = 0; i < count && this.count < this.budget; i++) {
      const start = i === 1 ? .24 : .043 * i;
      const u = (age - start) / .76;
      if (u <= 0 || u >= 1) continue;
      const a = (id % 31) + i * 2.4 + .85 * u, size = Math.max(.17, Math.min(.32, height * .17), far * .014);
      const px = x + spread * Math.cos(a), pz = z + spread * Math.sin(a);
      const py = y + height * (.34 + .79 * u) + .56 * u;
      const gain = strength * smooth(u * 4) * smooth((1 - u) * 2.6);
      const half = Math.min(size * (i < 2 ? 1 : .58), cam.depth(px, py, pz) * t * .08);
      if (half < .01 || gain < .01) continue;
      const n = this.card(px, py, pz, i < 2 ? 2 : 3, gain);
      for (let k = 0; k < 3; k++) {
        this.cards[n + DETAIL.across + k] = m[4 * k]! * half * t * cam.aspect;
        this.cards[n + DETAIL.along + k] = m[4 * k + 1]! * half * t;
      }
    }
  }

  private card(x: number, y: number, z: number, style: number, alpha: number): number {
    const n = this.next();
    this.cards[n] = x; this.cards[n + 1] = y; this.cards[n + 2] = z;
    this.words[n + DETAIL.misc] = (style << 24) | (Math.round(255 * alpha) << 16) | (DETAIL_HEAL << 8);
    return n;
  }

  draw(f: Frame): void {
    if (!this.count || f.packet.detailCount + this.count > MAX_DETAILS) return;
    const first = f.packet.detailCount;
    this.write(f.packet);
    f.put.drawDetails(first, this.count, DRAW_BLEND | DRAW_EMISSIVE, this.passes(f.cam));
  }
}
