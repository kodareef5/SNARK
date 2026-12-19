import { CUE_DEAD } from "../../../shared/anim/pose.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { handleGen, handleIndex } from "../../../shared/ids.ts";
import { Sentries } from "../hud/sentries.ts";
import type { ClientSession } from "../session.ts";
import type { Characters } from "./characters.ts";
import type { Camera } from "./camera.ts";
import { DETAIL, DETAIL_HEAL, DRAW_BLEND, DRAW_EMISSIVE, MAX_DETAILS } from "./packet.ts";
import type { Frame } from "./pass.ts";
import { LATE } from "./programs.ts";
import { indexOfId } from "./scene.ts";
import { VehicleCards } from "./vehicle-cards.ts";

type Pulse = ClientSession["heals"][number];
interface Roar { x: number; y: number; z: number; radius: number; tint: number; start: number }
interface Mark { start: number; until: number; tint: number }
const COURAGE = 0x11acff, FEAR = 0x4220ff;
interface Field { pulse: Pulse; first: number; last: number }
const TAU = Math.PI * 2, CARDS = 192;
const GREEN = 0xff7aff24, RED = 0xff303aff;
const smooth = (t: number) => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
let asked: Promise<unknown> | null = null;

/** Healing pulses, roars and sentry rings share a draw budget. */
export class Healing extends VehicleCards {
  private readonly fields: Field[] = [];
  private readonly waves: Roar[] = [];
  private readonly marks = new Map<number, Mark>();
  private readonly reg: Registry;
  private readonly sentries: Sentries;
  private budget = 0;
  private x = 0;
  private y = 0;
  private z = 0;
  private kind = 0;

  constructor(reg: Registry, sentries = new Sentries(reg)) {
    super(CARDS);
    this.reg = reg;
    this.sentries = sentries;
  }

  prepare(f: Frame, session: Pick<ClientSession, "heals" | "roars" | "scans"> | null, pack?: Pick<Characters, "brows" | "browCount">): void {
    this.begin();
    const queue = session?.heals, fields = this.fields;
    const calls = session?.roars;
    this.sentries.update(session?.scans, f.now);
    const alarms = this.sentries.active;
    if (!alarms.length && !queue?.length && !fields.length && !calls?.length && !this.waves.length && !this.marks.size && !pack?.browCount) return;
    if (calls?.length) {
      for (const { caller, radius, seconds, targets } of calls) {
        const tint = seconds > 0 ? COURAGE : FEAR, start = f.now;
        if (this.locate(f, caller)) {
          if (this.waves.length >= 8) this.waves.shift();
          this.waves.push({ x: this.x + f.cam.x, y: this.y + f.cam.y, z: this.z + f.cam.z, radius, tint, start });
        }
        for (const handle of targets) {
          this.marks.delete(handle);
          if (this.marks.size >= 64) this.marks.delete(this.marks.keys().next().value!);
          this.marks.set(handle, { start, until: start + Math.abs(seconds) * 1000, tint });
        }
      }
      calls.length = 0;
    }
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
    const total = Math.min(CARDS, f.tier.details.pool >> 3);
    const nearParts = f.tier.lit ? 40 : 16;
    // Leave room for a healer's source and perimeter and one alarm ring.
    const room = total - (fields.length ? nearParts + 1 : 0);
    this.budget = room - (alarms.length ? 12 : 0);
    if (this.marks.size || this.waves.length) this.roars(f);
    this.budget = total;
    if (LATE.wyvern && alarms.length) {
      const share = Math.max(12, Math.floor((room - this.count) / alarms.length));
      for (const alarm of alarms) {
        if (!this.locate(f, alarm.sentry)) continue;
        const r = alarm.radius, x = this.x, y = this.y, z = this.z;
        if (!f.cam.boxVisible(x - r, y - r, z - r, x + r, y + r, z + r)) continue;
        const parts = Math.min(share, Math.hypot(x, y, z) < r + 36 ? nearParts : 16);
        if (this.count + parts > room) break;
        this.ring(f, x, y, z, r, parts, 0, alarm.alpha, RED);
      }
    }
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
      const parts = far < r + 36 ? nearParts : 16;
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
    if (LATE.wyvern && pack?.browCount) this.leaders(f, pack.brows, pack.browCount);
  }

  // The haze sits behind the bony crest. Sparks lift from its sides as the skull moves.
  private leaders(f: Frame, brows: Float32Array, count: number): void {
    for (let j = 0; j < count && this.count < this.budget; j++) {
      const at = j * 5, x = brows[at]!, y = brows[at + 1]!, z = brows[at + 2]!, id = brows[at + 3]!;
      if (f.own?.id === id && f.own.firstPerson) continue;
      const far = Math.hypot(x, y, z);
      if (far < 1 || far > 75 || !f.cam.boxVisible(x - 1, y - 1, z - 1, x + 1, y + 1.5, z + 1)) continue;
      const t = f.now * .001 + id * .618, fade = smooth((75 - far) / 20) * smooth(far - 1);
      const bite = brows[at + 4]!, heat = .72 + .08 * Math.sin(5 * t) + .2 * bite;
      const n = this.card(x, y + .11, z, 7, fade * heat, 0x0625ff);
      this.billboard(f.cam, n, Math.max(.92, far * .023) + .16 * bite);
      if (far > 36 || !f.tier.lit) continue;
      for (let i = 0; i < 5 && this.count < this.budget; i++) {
        const phase = (t * 1.25 + i * .2) % 1, angle = t * 2 + i * 2.4;
        const r = .31 + phase * .14, strength = Math.sin(phase * Math.PI) * fade;
        const c = this.card(x + r * Math.cos(angle), y + phase * (.86 + bite * .23), z + r * Math.sin(angle), 3, strength * heat, 0x1277ff);
        this.billboard(f.cam, c, .12 * (1 - .5 * phase));
      }
    }
  }

  private roars(f: Frame): void {
    const { now, cam } = f;
    let kept = 0;
    for (const call of this.waves) {
      const age = (now - call.start) / 1000;
      if (age >= 1.6 || age < 0) continue;
      this.waves[kept++] = call;
      if (!LATE.wyvern || this.count >= this.budget) continue;
      const x = call.x - cam.x, y = call.y - cam.y, z = call.z - cam.z, r = call.radius;
      const far = Math.hypot(x, y, z), fade = smooth((70 + r - far) / 22);
      if (!fade || !cam.boxVisible(x - r, y - r, z - r, x + r, y + r, z + r)) continue;
      const parts = f.tier.lit && far < r + 36 ? 40 : 16;
      const strength = fade * smooth(age * 5) * smooth((1.6 - age) * 2);
      if (far < 45) this.source(f, x, y, z, Math.min(r, 3.4), age, strength, call.tint);
      for (let i = 0; i < 2; i++) {
        const u = age - .16 - i * .32;
        if (u <= 0 || u >= 1) continue;
        const wave = strength * smooth(u * 8) * smooth((1 - u) * 4);
        this.ring(f, x, y, z, r * (.06 + .94 * u * (1.6 - .6 * u)), parts, 1, wave * (1 - i * .4), call.tint);
      }
    }
    this.waves.length = kept;
    for (const handle of this.marks.keys()) {
      const mark = this.marks.get(handle)!;
      if (now >= mark.until || now < mark.start) { this.marks.delete(handle); continue; }
      if (!LATE.wyvern || this.count >= this.budget || !this.locate(f, handle)) continue;
      const age = (now - mark.start) / 1000, up = mark.tint === COURAGE;
      const x = this.x, y = this.y + this.reg.bodyHeight[this.kind]! + .46, z = this.z;
      const far = Math.hypot(x, y, z);
      if (far < 1 || far > 65 || !cam.boxVisible(x - 1, y - 1, z - 1, x + 1, y + 1, z + 1)) continue;
      const pulse = Math.sin(age * 5), flash = 1 - smooth(age * .85);
      const gain = smooth(age * 4) * smooth((mark.until - now) / 600) * smooth((65 - far) / 20);
      const alpha = gain * (.64 + .26 * flash + .09 * pulse);
      const half = Math.min(Math.max(.36, far * .022), cam.depth(x, y, z) * Math.tan(cam.fovY / 2) * .065);
      if (half < .01 || alpha < .01) continue;
      const lift = (.07 * pulse - .26 * flash) * (up ? 1 : -1);
      const n = this.card(x, y + lift, z, up ? 5 : 6, alpha, mark.tint);
      this.billboard(cam, n, half * (1 + .3 * flash));
    }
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
  private source(f: Frame, x: number, y: number, z: number, radius: number, age: number, fade: number, tint = GREEN): void {
    const { cam, world } = f, hf = world.hf, px = cam.x + x, pz = cam.z + z;
    const g = hf.heightAt(px, pz), size = radius * (.92 + .08 * Math.cos(age * TAU));
    const n = this.card(x, Math.max(y, g - cam.y) + .08, z, 4, fade, tint);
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
  private ring(f: Frame, x: number, y: number, z: number, r: number, parts: number, style: number, alpha: number, tint = GREEN): void {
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
        const n = this.card(x + mx, (ay + by) * .5 + lift, z + mz, style, alpha, tint);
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
    const x = this.x, y = this.y, z = this.z, far = Math.hypot(x, y, z);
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
      this.billboard(cam, n, half);
    }
  }

  private billboard(cam: Camera, n: number, half: number): void {
    const m = cam.viewProj, scale = half * Math.tan(cam.fovY / 2);
    for (let k = 0; k < 3; k++) {
      this.cards[n + DETAIL.across + k] = m[4 * k]! * scale * cam.aspect;
      this.cards[n + DETAIL.along + k] = m[4 * k + 1]! * scale;
    }
  }

  private card(x: number, y: number, z: number, style: number, alpha: number, tint = GREEN): number {
    const n = this.next();
    this.cards[n] = x; this.cards[n + 1] = y; this.cards[n + 2] = z;
    this.words[n + DETAIL.colourA] = tint;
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
