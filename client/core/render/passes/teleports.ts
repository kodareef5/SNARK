// Four lenses charge at the rim. Each traveller meets one plane in world space.

import { TP_LOCK_TICKS, TP_LOOK_PAD, TP_LOOK_PLAIN } from "../../../../shared/net/teleport.ts";
import { ARRIVAL_TICKS, DEPARTURE_TICKS, Shows, ease, sweepHeight, type Show } from "../../teleport/show.ts";
import type { Camera } from "../camera.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_GLOW, DETAIL_SWEEP, MAX_DETAILS, type FramePacket } from "../packet.ts";
import type { Frame, Pass } from "../pass.ts";

export const SHOWS_DRAWN = 4;
export const HELD_DRAWS = 2;
const LENSES = 4;
const CYAN = 0xffeae197;

/** The teleports' cards, camera-relative, written as one range of the frame's details. */
export class TeleportCards {
  count = 0;
  readonly capacity: number;
  readonly f: Float32Array;
  readonly w: Uint32Array;

  constructor(capacity: number) {
    this.capacity = capacity;
    this.f = new Float32Array(capacity * DETAIL_FLOATS);
    this.w = new Uint32Array(this.f.buffer);
  }

  /** The offset of a new card, or -1 once full. */
  next(): number {
    return this.count < this.capacity ? this.count++ * DETAIL_FLOATS : -1;
  }

  write(p: FramePacket): void {
    const n = Math.min(this.count, MAX_DETAILS - p.detailCount);
    if (n <= 0) return;
    p.detailWords.set(this.w.subarray(0, n * DETAIL_FLOATS), p.detailCount * DETAIL_FLOATS);
    p.detailCount += n;
  }

  passes(cam: Camera): number {
    let from = Infinity, to = -Infinity;
    const f = this.f;
    for (let n = 0; n < this.count; n++) {
      const o = n * DETAIL_FLOATS;
      const d = cam.depth(f[o]!, f[o + 1]!, f[o + 2]!);
      const reach = Math.abs(cam.depth(f[o + DETAIL.along]!, f[o + DETAIL.along + 1]!, f[o + DETAIL.along + 2]!)) + Math.abs(cam.depth(f[o + DETAIL.across]!, f[o + DETAIL.across + 1]!, f[o + DETAIL.across + 2]!));
      if (d - reach < from) from = d - reach;
      if (d + reach > to) to = d + reach;
    }
    return cam.passesOf(from, to);
  }
}

export class TeleportPass implements Pass {
  readonly shows: Shows;
  tick = 0;
  held = 0;
  readonly cards = new TeleportCards(SHOWS_DRAWN * 2 * (LENSES + 1));
  readonly drawn = new Int8Array(SHOWS_DRAWN);
  drawnCount = 0;
  /** Camera-relative clip heights. Each shown trip has one slot per end, counted from one. */
  readonly heights = new Float32Array(1 + SHOWS_DRAWN * 2);
  private readonly near = new Float32Array(SHOWS_DRAWN);
  private cam!: Camera;
  sweeping = false;

  constructor(shows: Shows) {
    this.shows = shows;
  }

  update(f: Frame): void {
    this.cam = f.cam;
    this.cards.count = 0;
    this.sweeping = false;
    this.heights.fill(NaN);
    this.pick(f.cam);
    for (let d = 0; d < this.drawnCount; d++) {
      const show = this.shows.list[this.drawn[d]!]!;
      if (show.look === TP_LOOK_PLAIN) continue;
      if (show.leaves) this.end(show, true, 1 + 2 * d);
      if (show.arrives) this.end(show, false, 2 + 2 * d);
    }
    this.held = this.cards.count > 0 ? HELD_DRAWS : 0;
    f.put.hold(this.held);
  }

  /** The plane at this camera-relative body, including the last frame before its pad changes. */
  group(id: number, x: number, z: number): number {
    x += this.cam.x;
    z += this.cam.z;
    for (let d = 0; d < this.drawnCount; d++) {
      const show = this.shows.list[this.drawn[d]!]!;
      const k = show.find(id);
      if (k < 0 || !show.goes(k)) continue;
      const g = 1 + 2 * d;
      if (Number.isFinite(this.heights[g]!) && Math.hypot(x - show.from.x, z - show.from.z) <= show.radius + 2) return g;
      if (Number.isFinite(this.heights[g + 1]!) && Math.hypot(x - show.to.x, z - show.to.z) <= show.radius + 2) return g + 1;
    }
    return 0;
  }

  /** The nearest SHOWS_DRAWN teleports by their nearer end. */
  private pick(cam: Camera): void {
    this.drawnCount = 0;
    const list = this.shows.list;
    for (let i = 0; i < list.length; i++) {
      const s = list[i]!;
      if (!s.live || s.shows(this.tick) <= 0) continue;
      const a = s.leaves ? Math.hypot(s.from.x - cam.x, s.from.z - cam.z) : Infinity;
      const b = s.arrives ? Math.hypot(s.to.x - cam.x, s.to.z - cam.z) : Infinity;
      const d = Math.min(a, b);
      if (d > cam.far) continue;
      let at = this.drawnCount;
      if (at === SHOWS_DRAWN) {
        if (d >= this.near[SHOWS_DRAWN - 1]!) continue;
        at = SHOWS_DRAWN - 1;
      } else this.drawnCount++;
      while (at > 0 && this.near[at - 1]! > d) {
        this.near[at] = this.near[at - 1]!;
        this.drawn[at] = this.drawn[at - 1]!;
        at--;
      }
      this.near[at] = d;
      this.drawn[at] = i;
    }
  }

  private end(s: Show, source: boolean, group: number): void {
    const u = this.tick - s.at;
    if (u < -s.charge || u > ARRIVAL_TICKS) return;
    const end = source ? s.from : s.to;
    const x = end.x - this.cam.x, floor = end.y - this.cam.y, z = end.z - this.cam.z;
    const charge = s.charge > 0 ? ease((u + s.charge) / s.charge) : 1;
    const fade = s.shows(this.tick);
    if (s.look === TP_LOOK_PAD) {
      const light = charge * fade * (1 - ease(Math.max(0, u) / ARRIVAL_TICKS));
      const r = s.radius * 1.04;
      for (let k = 0; k < LENSES; k++) {
        const a = end.yaw + k * Math.PI / 2;
        this.lens(x + r * Math.sin(a), floor + 0.035, z + r * Math.cos(a), a, light);
      }
    }
    if (s.cancelAt >= 0 || u < -TP_LOCK_TICKS) return;
    const fraction = source ? 1 + u / DEPARTURE_TICKS : 1 - u / ARRIVAL_TICKS;
    const y = floor + sweepHeight(fraction);
    if (s.listed && (source || s.gone)) {
      this.heights[group] = y;
      this.sweeping = true;
    }
    if (source ? u >= 0 : u < 0) return;
    const air = 1 - 0.94 * ease((y - floor - 1.8) / 2.5);
    const beat = source ? ease((u + TP_LOCK_TICKS) / 3) * ease(-u / 2) : ease((ARRIVAL_TICKS - u) / 2);
    const alpha = air * beat;
    if (alpha <= 0) return;
    const o = this.cards.next();
    if (o < 0) return;
    const f = this.cards.f, w = this.cards.w;
    f[o] = x;
    f[o + 1] = y;
    f[o + 2] = z;
    const sin = Math.sin(end.yaw), cos = Math.cos(end.yaw);
    f[o + DETAIL.along] = sin * s.radius;
    f[o + DETAIL.along + 1] = 0;
    f[o + DETAIL.along + 2] = cos * s.radius;
    f[o + DETAIL.across] = cos * s.radius;
    f[o + DETAIL.across + 1] = 0;
    f[o + DETAIL.across + 2] = -sin * s.radius;
    f[o + DETAIL.floor] = floor;
    w[o + DETAIL.colourA] = CYAN;
    w[o + DETAIL.colourB] = 0;
    w[o + DETAIL.misc] = (Math.round(alpha * 255) << 16) | (DETAIL_SWEEP << 8);
  }

  private lens(x: number, y: number, z: number, angle: number, light: number): void {
    if (light < 0.004) return;
    const o = this.cards.next();
    if (o < 0) return;
    const f = this.cards.f, w = this.cards.w;
    f[o] = x;
    f[o + 1] = y;
    f[o + 2] = z;
    const sin = Math.sin(angle), cos = Math.cos(angle);
    f[o + DETAIL.across] = cos * 0.46;
    f[o + DETAIL.across + 1] = 0;
    f[o + DETAIL.across + 2] = -sin * 0.46;
    f[o + DETAIL.along] = sin * 0.13;
    f[o + DETAIL.along + 1] = 0.08;
    f[o + DETAIL.along + 2] = cos * 0.13;
    f[o + DETAIL.floor] = y - 0.2;
    w[o + DETAIL.colourA] = CYAN;
    w[o + DETAIL.colourB] = 0;
    w[o + DETAIL.misc] = (75 << 24) | (Math.round(light * 255) << 16) | (DETAIL_GLOW << 8);
  }
}
