// The device charges above its socket. Only an observed transition to up releases the pulse.
import "./beam-light.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { FIELD_CHARGING, FIELD_MOST, FIELD_UP, type Fields } from "../../../shared/sim/fields.ts";
import type { FieldsSeen } from "../fields-seen.ts";
import type { Camera } from "./camera.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_WYVERN, DRAW_BLEND, DRAW_EMISSIVE, MAX_DETAILS, type FramePacket } from "./packet.ts";
import type { Frame } from "./pass.ts";

const SOCKET = 0.70;
const RELEASE = 0.55 * TICK_RATE;
const REACH = 65;
const DIAL = 11;

export class FieldCharge {
  private readonly deadline = new Int32Array(FIELD_MOST);
  private readonly revision = new Uint32Array(FIELD_MOST);
  private table?: Fields;
  private near = -1;
  private next = -1;
  private first = Infinity;
  private second = Infinity;

  begin(t: Fields): void {
    this.near = this.next = -1;
    this.first = this.second = Infinity;
    if (this.table !== t) {
      this.table = t;
      this.deadline.fill(0);
    }
  }

  select(cam: Camera, t: Fields, i: number, tick: number): void {
    const until = this.deadline[i]!;
    if (t.chargeTicks[i] === 0) {
      if (!until || t.state[i] !== FIELD_UP || t.since[i] !== until || t.rev[i] !== this.revision[i]! + 1 || tick >= until + RELEASE) return;
    } else if (t.stateAt(i, tick) !== FIELD_CHARGING) return;
    const x = t.x[i]! - cam.x, y = t.y[i]! - cam.y + SOCKET, z = t.z[i]! - cam.z;
    const d = x * x + y * y + z * z;
    if (d >= REACH * REACH || d >= this.second || !cam.boxVisible(x - 1, y - 1, z - 1, x + 1, y + 2, z + 1)) return;
    if (d < this.first) {
      this.second = this.first;
      this.next = this.near;
      this.first = d;
      this.near = i;
    } else {
      this.second = d;
      this.next = i;
    }
  }

  draw(f: Frame, seen: FieldsSeen): void {
    const p = f.packet, first = p.detailCount;
    if (this.near < 0 || p.drawCount + f.put.doubled >= f.put.limit || first + 5 > MAX_DETAILS) return;
    if (this.next >= 0 && f.tier.lit && first + 10 <= MAX_DETAILS) this.device(f, seen, this.next, this.second);
    this.device(f, seen, this.near, this.first);
    f.put.drawDetails(first, p.detailCount - first, DRAW_BLEND | DRAW_EMISSIVE, f.cam.passesOf(0, REACH + 2));
  }

  private device(f: Frame, seen: FieldsSeen, i: number, distance2: number): void {
    const p = f.packet, cam = f.cam, t = this.table!, tick = seen.tick;
    const x = t.x[i]! - cam.x, y = t.y[i]! - cam.y + SOCKET, z = t.z[i]! - cam.z;
    // Fade before the lens fills the sight, even under magnification.
    const extent = Math.hypot(x, y + 0.50, z) * Math.tan(cam.fovY / 2);
    const fade = Math.min(1, (REACH - Math.sqrt(distance2)) * 0.1, Math.max(0, (extent - 0.34) * 3));
    if (!fade) return;
    const friend = seen.standing?.passes(i, tick);
    const hot = friend ? 0xffffde28 : 0xffcc52ff, rim = friend ? 0xffff492a : 0xfffa3b7c;
    if (t.state[i] === FIELD_UP) {
      const release = (tick - this.deadline[i]!) / RELEASE;
      if (release >= 0) this.card(p, cam, x, y + 0.58, z, Math.min(0.74, extent * 0.60), 9, release, hot, rim, fade * 0.72);
      return;
    }
    this.deadline[i] = t.chargeUntil[i]!;
    this.revision[i] = t.rev[i]!;
    const left = Math.max(0, t.chargeUntil[i]! - tick);
    const progress = Math.max(0, 1 - left / t.chargeTicks[i]!);
    const ready = Math.max(0, 1 - left / (2 * TICK_RATE));
    const time = (f.now * 0.001 + i * 1.31) % 512;
    const height = 0.42 + 0.26 * progress + 0.028 * Math.sin(time * 3.6) - 0.09 * ready;
    const size = 0.21 + 0.11 * progress + 0.07 * ready;
    const close = f.tier.lit && extent < 16;
    if (close) this.card(p, cam, x, y + 0.035, z, 0.25, 8, time, hot, rim, fade * 0.65);
    const arcs = close ? 1 + Math.floor(2.99 * progress) : 1;
    for (let k = 0; k < arcs; k++) {
      const angle = 2.0944 * k + time * 1.8 + 3 * ready;
      const dx = 0.105 * Math.cos(angle), dz = 0.105 * Math.sin(angle);
      this.card(p, cam, x - dx, y + height / 2, z - dz, 0.14, 3, time + k * 3.1, hot, rim, fade * (0.6 + 0.3 * ready), dx, height / 2, dz);
    }
    this.card(p, cam, x, y + height, z, size, DIAL, time, hot, Math.round(progress * 255), fade);
  }

  private card(p: FramePacket, cam: Camera, x: number, y: number, z: number, width: number, shape: number, clock: number, hot: number, rim: number, opacity: number, dx = 0, dy = 0, dz = 0): void {
    const c = p.details, w = p.detailWords, m = cam.viewProj;
    let ax = dy * z - dz * y, ay = dz * x - dx * z, az = dx * y - dy * x;
    if (dy === 0) {
      const scale = width / Math.hypot(m[1]!, m[5]!, m[9]!);
      dx = m[1]! * scale; dy = m[5]! * scale; dz = m[9]! * scale;
      ax = m[0]!; ay = m[4]!; az = m[8]!;
    }
    const length = Math.hypot(ax, ay, az);
    if (length < 0.0001) return;
    const s = width / length, n = p.detailCount++ * DETAIL_FLOATS;
    c[n] = x; c[n + 1] = y; c[n + 2] = z;
    c[n + DETAIL.along] = dx; c[n + DETAIL.along + 1] = dy; c[n + DETAIL.along + 2] = dz;
    c[n + DETAIL.across] = ax * s; c[n + DETAIL.across + 1] = ay * s; c[n + DETAIL.across + 2] = az * s;
    c[n + DETAIL.floor] = clock;
    w[n + DETAIL.colourA] = hot;
    w[n + DETAIL.colourB] = rim;
    w[n + DETAIL.misc] = (shape << 24) | (Math.round(opacity * 255) << 16) | (DETAIL_WYVERN << 8);
  }
}
