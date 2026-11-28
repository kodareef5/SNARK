// A teleport as it is seen at both pads (client/core/teleport/show.ts holds what was told). Everything is worked out each
// frame from the tick: the rim lights chase and the ring shrinks to the middle as the clock, motes rise from each body
// wholly on the pad, the far pad's shaft stands as a tell and thickens at the lock, the column whitens, each body goes
// in a squash and a streak of light and comes down the same at the far end, and those left behind flicker violet. The
// flash is light alone: a streak where the body stretches, a halo, a white core for bloom and sparks, fading where it
// would fill the eye's view. The bodies' squash and stretch scales the rows each body writes (Characters.stretch). Cards are
// one range of the scene's details (Scene.showDetails), which hold room for them in a full frame (Draws.hold).

import type { Registry } from "../../../../shared/content/registry.ts";
import { TP_LOCK_TICKS, TP_LOOK_PLAIN, TP_MOST } from "../../../../shared/net/teleport.ts";
import type { Assets } from "../../assets/assets.ts";
import type { Tier } from "../../assets/tiers.ts";
import type { Camera } from "../camera.ts";
import { BONE_FLOATS, DETAIL, DETAIL_BEACON, DETAIL_FLOATS, DETAIL_GLOW, DETAIL_SMOKE, MAX_DETAILS, SMOKE_STEPS, type FramePacket } from "../packet.ts";
import type { Frame, Pass } from "../pass.ts";
import { shaftKeeps, shaftRadius } from "../supply.ts";
import { OPEN_SPREAD, SETTLED, SHOWS_KEPT, Shows, bodyJitter, ease, easeOut, stretchAt, type Show } from "../../teleport/show.ts";

/** Teleports drawn at once, the nearest first. */
export const SHOWS_DRAWN = 4;
/** Draws a full frame keeps room for while cards show (Scene.showDetails takes it back). */
export const HELD_DRAWS = 2;
/** Particles an end may take, by graphics tier; low poly takes none, and draws only the rings and the flashes' light. */
export const PARTICLES: Readonly<Record<Tier["name"], number>> = { lowpoly: 0, medium: 96, high: 384, ultra: 768 };
/** The cards of an end that are not particles: rim lights, the clock's ring, the ring that runs out, the column, and those left behind. */
const RIM = 16;
const CLOCK = 48;
const RING = 40;
const STAYERS = 24;
const FIXED = RIM + CLOCK + RING + 3 + STAYERS;
/** Motes a body takes at most, and dust puffs an end. */
const MOTES_BODY = 40;
const DUST_MOST = 40;
/** Bodies an end's motes rise from, and bodies a frame's flashes are drawn on, each of FLASH_CARDS cards. */
const ON_MOST = 64;
const FLASHES_MOST = 64;
const FLASH_CARDS = 3;
/** Sparks a body's flash throws at most; an end's sparks take a quarter of its particles at most. */
const SPARKS_BODY = 24;
/** Ticks a departing flash builds for, its beam goes up for after the move, and an arriving one lasts. */
const LEAVE_TICKS = 6;
const GONE_TICKS = 5;
const LAND_TICKS = 6;
/** Metres a beam reaches up from a body as it goes or comes. */
const BEAM_TALL = 36;
/** A small light's most half size over its distance from the eye: about four degrees across. */
const GLOW_MOST = 0.035;
const SMALL_GLOW = 0.5;
/** The fewest pixels a flash's core is across, so it reads far off. */
const CORE_PIXELS = 5;
/** Metres from the middle the clock's ring ends at: the pad's lens (tools/pack/teleporter.ts), as it starts on the ring. */
const CLOCK_END = 0.65;
/** Metres the far pad's shaft stands, and the near column over the pad's radius. */
const SHAFT_TALL = 48;

const CYAN = 0x62e6ff;
const WHITE = 0xf2fbff;
const COOL = 0x2a5cff;
const VIOLET = 0xa86bff;
const DUST = 0xcfc5b0;
const TAU = Math.PI * 2;

/** An sRGB colour as a card's word: red in the low byte. */
const word = (rgb: number): number => (((rgb >> 16) & 255) | (rgb & 0xff00) | ((rgb & 255) << 16) | 0xff000000) >>> 0;
/** Two colours mixed, `t` of the second. */
function mixRgb(a: number, b: number, t: number): number {
  const k = t <= 0 ? 0 : t >= 1 ? 1 : t;
  const r = ((a >> 16) & 255) + (((b >> 16) & 255) - ((a >> 16) & 255)) * k;
  const g = ((a >> 8) & 255) + (((b >> 8) & 255) - ((a >> 8) & 255)) * k;
  const bl = (a & 255) + ((b & 255) - (a & 255)) * k;
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
}
/** How much of a card `size` metres across at (x, y, z) from the eye shows: none where it would fill the view. */
function nearKeeps(x: number, y: number, z: number, size: number): number {
  return ease((Math.hypot(x, y, z) / size - 1) / 2);
}
const byte = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255));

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
  /** What was told, and the ticks to show it at: the remote bodies' and the viewer's own, and the viewer's own body. */
  readonly shows: Shows;
  tick = 0;
  ownTick = 0;
  ownId = -1;
  readonly cards = new TeleportCards(SHOWS_DRAWN * 2 * (FIXED + PARTICLES.ultra) + FLASHES_MOST * FLASH_CARDS);
  /** Bodies a flash is drawn on this frame, and the draws kept for the cards (Draws.hold). */
  flashing = 0;
  held = 0;
  /** The teleports drawn this frame, by their place in `shows`. */
  readonly drawn = new Int8Array(SHOWS_DRAWN);
  drawnCount = 0;
  private drawing = 0;
  /** Particles written this frame, and the most an end may take on this tier. */
  particles = 0;
  private budget = 0;
  private low = false;
  private readonly reg: Registry;
  private readonly on = new Int16Array(ON_MOST);
  private readonly near = new Float32Array(SHOWS_DRAWN);
  private cam!: Camera;
  private viewHeight = 1;
  /** Where each listed body last stood on the pad it left, by show and place in its list: x, y, z, height; and its move's tick. */
  private readonly left = new Float32Array(SHOWS_KEPT * TP_MOST * 4);
  private readonly leftAt = new Float64Array(SHOWS_KEPT * TP_MOST).fill(NaN);
  private floor = 0;

  /** The root scale of body `id` this frame, for Characters.stretch: its height's and its width's. */
  readonly stretchOf = (id: number, out: Float32Array): boolean => {
    for (let d = 0; d < this.drawnCount; d++) {
      const s = this.shows.list[this.drawn[d]!]!;
      if (s.cancelAt >= 0 || s.look === TP_LOOK_PLAIN) continue;
      const k = s.find(id);
      if (k < 0) continue;
      const u = (id === this.ownId ? this.ownTick : this.tick) - s.at;
      return stretchAt(u, bodyJitter(id), s.leaves, s.arrives && s.goes(k), out);
    }
    return false;
  };

  private readonly stretched = new Float32Array(2);

  /** For Characters.stretch: scales the rows from `from` that body `id` wrote about its feet at (x, y, z). */
  readonly stretchRows = (p: FramePacket, id: number, from: number, x: number, y: number, z: number): void => {
    const s = this.stretched;
    if (from < 0 || !this.stretchOf(id, s)) return;
    const up = s[0]!, wide = s[1]!, b = p.bones;
    for (let r = from; r < p.boneCount; r++) {
      const o = r * BONE_FLOATS;
      for (let c = 0; c < 4; c++) {
        b[o + c]! *= wide;
        b[o + 4 + c]! *= up;
        b[o + 8 + c]! *= wide;
      }
      b[o + 3]! += x * (1 - wide);
      b[o + 7]! += y * (1 - up);
      b[o + 11]! += z * (1 - wide);
    }
  };

  constructor(_assets: Assets, reg: Registry, shows: Shows) {
    this.reg = reg;
    this.shows = shows;
  }

  update(f: Frame): void {
    this.cards.count = 0;
    this.flashing = 0;
    this.particles = 0;
    this.cam = f.cam;
    this.viewHeight = f.viewHeight;
    this.budget = PARTICLES[f.tier.name] ?? 0;
    this.low = f.tier.name === "lowpoly";
    this.pick(f.cam);
    for (let d = 0; d < this.drawnCount; d++) this.show(f, this.shows.list[this.drawn[(this.drawing = d)]!]!);
    // The draw that holds these cards is kept room for in a full frame: near and far.
    this.held = this.cards.count > 0 ? HELD_DRAWS : 0;
    f.put.hold(this.held);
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

  private show(f: Frame, s: Show): void {
    const u = this.tick - s.at, fade = s.shows(this.tick);
    const q = s.charge > 0 ? Math.max(0, Math.min(1, (u + s.charge) / s.charge)) : 1;
    if (s.look !== TP_LOOK_PLAIN) {
      if (s.leaves) this.end(f, s, true, u, q, fade);
      if (s.arrives) this.end(f, s, false, u, q, fade);
    }
    this.flashesOf(f, s, this.drawn[this.drawing]!, fade);
  }

  /** One pad's cards: `near` is the pad left, else the pad come to. */
  private end(f: Frame, s: Show, near: boolean, u: number, q: number, fade: number): void {
    const e = near ? s.from : s.to, cam = f.cam, R = s.radius, c = s.charge;
    const x = e.x - cam.x, y = e.y - cam.y, z = e.z - cam.z;
    this.floor = y;
    const from = -Math.max(c, TP_LOCK_TICKS / 3);
    if (!this.low && u >= from && u <= 18) this.rim(x, y, z, R, e.yaw, near, u, q, fade);
    if (c > 0 && u >= -c && u < 0) {
      const r = CLOCK_END + (R - CLOCK_END) * (1 - q), alpha = (0.55 + 0.45 * q) * fade * ease((u + c) / 6), tint = word(mixRgb(CYAN, WHITE, q));
      for (let i = 0; i < CLOCK; i++) {
        const a = (TAU * i) / CLOCK;
        this.glow(x + Math.sin(a) * r, y + 0.06, z + Math.cos(a) * r, 0.18, tint, alpha, 8 + 6 * q);
      }
    }
    if (u >= 0 && u <= 12) {
      const k = u / 12, r = R * (0.9 + 0.9 * easeOut(k)), alpha = (1 - k) * (1 - k) * fade, tint = word(near ? CYAN : WHITE);
      for (let i = 0; i < RING; i++) {
        const a = (TAU * i) / RING;
        this.glow(x + Math.sin(a) * r, y + 0.1 + 0.25 * k, z + Math.cos(a) * r, 0.4, tint, alpha, 12);
      }
    }
    if (this.low) return;
    if (near) this.column(x, y, z, R, u, fade);
    else this.shaft(f, x, y, z, R, u, q, from, fade);
    if (near) this.bodiesOn(f, s, e.x, e.y, e.z, R, u, q, fade);
    else if (u >= 0 && u <= 20) this.dust(x, y, z, R, u, fade, s.id);
  }

  private rim(x: number, y: number, z: number, R: number, yaw: number, near: boolean, u: number, q: number, fade: number): void {
    const cool = u > 0 ? Math.exp(-u / 5) : 1, lead = near || u >= -TP_LOCK_TICKS ? 1 : 0.6;
    const head = TAU * (1.5 * q + 2.5 * q * q) + (near ? 0 : Math.PI), r = R;
    for (let i = 0; i < RIM; i++) {
      const a = (TAU * i) / RIM + yaw, d = Math.cos(a - head), d2 = d * d, back = -d;
      let peak = d > 0 ? d2 * d2 * d2 : 0;
      if (q > 0.5 && back > 0) peak += (q - 0.5) * 2 * back * back * back * back * back * back;
      const light = (0.45 + 0.3 * q + (0.8 + 0.4 * q) * peak) * cool * lead * fade;
      const tint = word(u > 0 ? mixRgb(CYAN, COOL, 1 - cool) : mixRgb(CYAN, WHITE, 0.5 * peak * q));
      this.glow(x + Math.sin(a) * r, y + 0.15, z + Math.cos(a) * r, 0.32 + 0.12 * peak, tint, Math.min(1, light), 6 + 10 * Math.min(1, light));
    }
  }

  /** The near pad's column: up at the lock, white by T−6, down into the rim at the move. */
  private column(x: number, y: number, z: number, R: number, u: number, fade: number): void {
    if (u < -TP_LOCK_TICKS || u > 4) return;
    const rise = ease((u + TP_LOCK_TICKS) / 6), white = ease((u + 6) / 6), drop = u > 0 ? ease(u / 4) : 0;
    const tall = (3.6 + 0.3 * R) * rise * (1 - drop), wide = R * 0.55 * (1 - 0.6 * drop);
    const tint = word(mixRgb(CYAN, WHITE, white)), glow = R * 0.3;
    this.beacon(x, y, z, tall, wide, tint, (0.3 + 0.5 * white) * (1 - drop) * fade, 153);
    // Raised by most of its size, so the ground does not cut it in half.
    this.glow(x, y + glow * 0.8, z, glow, tint, 0.6 * rise * (1 - drop) * fade, 2 + 4 * white);
  }

  /** The far pad's shaft: thin and tall from the begin, seen from afar; thick from the lock; down at the move. */
  private shaft(f: Frame, x: number, y: number, z: number, R: number, u: number, q: number, from: number, fade: number): void {
    const cam = f.cam, p = f.packet;
    if (u >= 0 && u <= 6) this.glow(x, y + R * 0.4, z, R * 0.5, word(WHITE), (1 - u / 6) * fade, 10);
    if (u < from || u > 2) return;
    let reach = Math.hypot(x, z);
    const fog = Math.max(0, Math.min(1, (reach - p.fogStart) / Math.max(1, p.fogEnd - p.fogStart)));
    const keeps = shaftKeeps(reach, fog);
    // Past the far plane it is drawn nearer, as large as it would be seen.
    const scale = reach > 0.9 * cam.far ? (0.9 * cam.far) / reach : 1;
    reach *= scale;
    const thin = shaftRadius(reach, cam.fovY, f.viewHeight) * 1.5, thick = Math.max(thin, R * 0.45);
    const k = ease((u + TP_LOCK_TICKS) / 6), white = ease((u + 6) / 6), slam = u > 0 ? ease(u / 2) : 0;
    const wide = thin + (thick - thin) * k, tall = SHAFT_TALL * (1 - slam) * scale;
    this.beacon(x * scale, y * scale, z * scale, tall, wide, word(mixRgb(CYAN, WHITE, white)), (0.45 + 0.25 * q + 0.3 * white) * (1 - 0.6 * slam) * keeps * fade);
  }

  /** Motes from each body wholly on the near pad while it charges; a violet flicker on those left on it after the move. */
  private bodiesOn(f: Frame, s: Show, ex: number, ey: number, ez: number, R: number, u: number, q: number, fade: number): void {
    const motes = u < 0 && this.budget > 0, stayers = u >= 0 && u <= SETTLED;
    if (!motes && !stayers) return;
    const r = f.remote, cam = f.cam, reg = this.reg;
    let n = 0;
    for (let i = 0, count = r ? r.count : 0; i < count; i++) {
      const id = r!.id[i]!, kind = r!.kind[i]!;
      if (id === f.skip || r!.seat[i] !== 0 || !reg.move[kind] || reg.vehicle[kind]) continue;
      const bx = r!.x[i]!, by = r!.y[i]!, bz = r!.z[i]!;
      if (Math.abs(bx - ex) > R + 3 || Math.abs(bz - ez) > R + 3 || Math.abs(by - ey) > 3) continue;
      if (motes) {
        if (n < ON_MOST && this.wholly(kind, bx, bz, r!.yaw[i]!, ex, ez, R)) this.on[n++] = i;
      } else if (Math.hypot(bx - ex, bz - ez) <= R + 0.5) {
        const k = s.find(id);
        if (k < 0 || !s.goes(k)) this.stayer(bx - cam.x, by - cam.y, bz - cam.z, reg.bodyHeight[kind]!, id, u, fade);
      }
    }
    const own = f.own;
    let ownOn = false;
    if (own && Math.abs(own.y - ey) < 3 && Math.hypot(own.x - ex, own.z - ez) <= R + 0.5) {
      if (motes) ownOn = this.wholly(own.kind, own.x, own.z, own.yaw, ex, ez, R);
      else {
        const k = s.find(own.id);
        if (k < 0 || !s.goes(k)) this.stayer(own.x - cam.x, own.y - cam.y, own.z - cam.z, reg.bodyHeight[own.kind]!, own.id, this.ownTick - s.at, fade);
      }
    }
    if (!motes) return;
    const bodies = n + (ownOn ? 1 : 0);
    if (bodies === 0) return;
    const each = Math.min(MOTES_BODY, Math.floor(this.budget / bodies));
    const alpha = (0.35 + 0.65 * q) * fade * ease((u + s.charge) / 10), tint = word(mixRgb(CYAN, WHITE, 0.6 * q));
    for (let b = 0; b < n; b++) {
      const i = this.on[b]!, kind = r!.kind[i]!;
      this.motes(r!.x[i]! - cam.x, r!.y[i]! - cam.y, r!.z[i]! - cam.z, reg.bodyHeight[kind]!, reg.bodyRadius[kind]!, r!.id[i]!, each, alpha, tint, q);
    }
    if (ownOn) this.motes(own!.x - cam.x, own!.y - cam.y, own!.z - cam.z, reg.bodyHeight[own!.kind]!, reg.bodyRadius[own!.kind]!, own!.id, each, alpha, tint, q);
  }

  /** Whether both ends of a body's footprint and its head are inside the pad. */
  private wholly(kind: number, x: number, z: number, yaw: number, ex: number, ez: number, R: number): boolean {
    const reg = this.reg, fx = Math.sin(yaw), fz = Math.cos(yaw), r = reg.footRadius[kind]!;
    const back = reg.footBack[kind]!, front = reg.footFront[kind]!;
    if (Math.hypot(x + fx * back - ex, z + fz * back - ez) + r > R) return false;
    if (Math.hypot(x + fx * front - ex, z + fz * front - ez) + r > R) return false;
    const m = reg.move[kind];
    if (m?.headRadius && m.headAhead !== undefined && Math.hypot(x + fx * m.headAhead - ex, z + fz * m.headAhead - ez) + m.headRadius > R) return false;
    return true;
  }

  private motes(x: number, y: number, z: number, H: number, radius: number, id: number, each: number, alpha: number, tint: number, q: number): void {
    const t = this.tick, size = Math.max(0.7, Math.min(2, H / 1.8));
    for (let k = 0; k < each && this.particles < this.budget * 2 * SHOWS_DRAWN; k++) {
      const j1 = bodyJitter(id * 131 + k * 7 + 1), j2 = bodyJitter(id * 131 + k * 7 + 2), j3 = bodyJitter(id * 131 + k * 7 + 3);
      const life = 22 + 16 * j1, at = (t + j2 * life) / life, phase = at - Math.floor(at);
      const a = TAU * j3 + phase * 1.6, r = radius * (0.55 + 0.6 * j1) * (1 - 0.35 * phase);
      if (this.glow(x + Math.sin(a) * r, y + 0.05 + phase * H * 1.2, z + Math.cos(a) * r, (0.07 + 0.05 * j2) * size, tint, Math.sin(Math.PI * phase) * alpha, 8 + 8 * q)) this.particles++;
    }
  }

  private stayer(x: number, y: number, z: number, H: number, id: number, u: number, fade: number): void {
    if (u < 0 || u > SETTLED) return;
    const flick = bodyJitter(id + Math.floor(u * 3) * 977) > 0.4 ? 1 : 0.35;
    this.glow(x, y + H * 0.55, z, H * 0.5, word(VIOLET), flick * (1 - u / SETTLED) * fade, 8);
  }

  /** The far pad's dust, a ring of puffs thrown out from under the column as it slams down. */
  private dust(x: number, y: number, z: number, R: number, u: number, fade: number, seed: number): void {
    const n = Math.min(DUST_MOST, Math.floor(this.budget / 4));
    const k = easeOut(u / 14), rise = easeOut(u / 20), scale = Math.max(0.4, Math.min(1.2, R / 10));
    const alpha = 0.5 * Math.pow(1 - u / 20, 1.5) * fade;
    for (let i = 0; i < n; i++) {
      const j = bodyJitter(seed * 61 + i), a = (TAU * (i + j)) / n, r = R * (0.55 + 0.6 * k) * (0.9 + 0.2 * j);
      if (this.smoke(x + Math.sin(a) * r, y + 0.3 + rise * (0.6 + 0.8 * j), z + Math.cos(a) * r, (0.6 + 0.9 * rise) * scale, alpha, Math.floor(j * 255))) this.particles++;
    }
  }

  /** The flash on each body going, as it streaks away and where it stood after, and on each come, from the middle of the pad out. */
  private flashesOf(f: Frame, s: Show, i: number, fade: number): void {
    if (s.listed === 0 || fade <= 0) return;
    const r = f.remote, cam = f.cam, reg = this.reg;
    const sparks = this.low ? 0 : Math.min(SPARKS_BODY, Math.floor(this.budget / 4 / s.listed));
    for (let n = 0, count = r ? r.count : 0; n < count; n++) {
      const id = r!.id[n]!;
      if (id === f.skip) continue;
      const k = s.find(id), kind = r!.kind[n]!;
      if (k >= 0) this.flashOf(s, i, k, id, r!.x[n]!, r!.y[n]!, r!.z[n]!, reg.bodyHeight[kind]!, reg.bodyRadius[kind]!, this.tick - s.at, cam, fade, sparks);
    }
    const own = f.own;
    if (own) {
      const k = s.find(own.id);
      if (k >= 0) this.flashOf(s, i, k, own.id, own.x, own.y, own.z, reg.bodyHeight[own.kind]!, reg.bodyRadius[own.kind]!, this.ownTick - s.at, cam, fade, sparks);
    }
    // Where each that went stood: its light goes up as a beam once the body is gone.
    const u = this.tick - s.at;
    if (!s.leaves || u < 0 || u > GONE_TICKS) return;
    for (let k = 0; k < s.listed; k++) {
      const o = i * TP_MOST + k;
      if (this.leftAt[o] !== s.at || !s.goes(k)) continue;
      const l = this.left, at = o * 4;
      this.gone(s.ids[k]!, l[at]! - cam.x, l[at + 1]! - cam.y, l[at + 2]! - cam.z, l[at + 3]!, u, fade, sparks);
    }
  }

  /**
   * One body's flash, `u` ticks from the move. Leaving, light gathers into a streak as tall as the body stretches, its
   * core whitening to a point at the move; arriving, a beam falls into the body as it lands, the core bursts and sparks
   * fly out low. A wide halo carries it far off.
   */
  private flashOf(s: Show, i: number, k: number, id: number, x: number, y: number, z: number, H: number, radius: number, u: number, cam: Camera, fade: number, sparks: number): void {
    if (this.flashing >= FLASHES_MOST) return;
    let rise: number, burst: number, land: number;
    const there = Math.hypot(x - s.to.x, z - s.to.z) <= s.radius + 2;
    // A body not yet moved where it is drawn, as one's own is until the cut comes, holds the flash at its peak.
    if (u >= 0 && u < GONE_TICKS && !there && s.goes(k) && s.leaves && Math.hypot(x - s.from.x, z - s.from.z) <= s.radius + 2) u = -0.01;
    if (u < 0 && s.leaves && u >= -LEAVE_TICKS && Math.hypot(x - s.from.x, z - s.from.z) <= s.radius + 2) {
      rise = ease((u + LEAVE_TICKS) / LEAVE_TICKS);
      burst = ease((u + 2.5) / 2.5);
      land = -1;
      const o = i * TP_MOST + k, at = o * 4;
      const l = this.left;
      l[at] = x;
      l[at + 1] = y;
      l[at + 2] = z;
      l[at + 3] = H;
      this.leftAt[o] = s.at;
    } else if (u >= 0 && s.arrives && s.goes(k) && there) {
      land = (u - OPEN_SPREAD * Math.min(1, Math.hypot(x - s.to.x, z - s.to.z) / s.radius)) / LAND_TICKS;
      if (land < 0 || land > 1) return;
      rise = 1 - easeOut(land);
      burst = land < 0.15 ? easeOut(land / 0.15) : Math.exp(-(land - 0.15) * 4);
    } else return;
    this.flashing++;
    const ex = x - cam.x, ey = y - cam.y, ez = z - cam.z;
    const out = this.stretched, h = stretchAt(u, bodyJitter(id), s.leaves, s.arrives && s.goes(k), out) ? out[0]! : 1;
    const tall = H * Math.max(1, h), pixel = this.pixel(ex, ey + tall * 0.5, ez);
    // The streak: a narrow upright light over the body's stretched height; arriving, a beam falling into it from above.
    const top = land >= 0 ? tall + BEAM_TALL * (1 - easeOut(land / 0.25)) : tall;
    const wide = Math.max(radius * (0.7 - 0.35 * burst), 1.5 * pixel);
    this.flare(ex, ey + top * 0.5, ez, wide, Math.max(top * 0.55, 6 * pixel), word(mixRgb(CYAN, WHITE, 0.3 + 0.7 * burst)), (0.45 + 0.55 * rise) * fade, 10 + 30 * burst);
    this.lights(ex, ey + H * 0.55 * h, ez, H, burst, rise, pixel, fade);
    if (sparks > 0) this.sparks(ex, ey, ez, H * h, radius, id, u, land, sparks, fade);
  }

  /** Where a body stood, `u` ticks after it went: its core flares and fades and its light goes up as a thinning beam. */
  private gone(id: number, x: number, y: number, z: number, H: number, u: number, fade: number, sparks: number): void {
    if (this.flashing >= FLASHES_MOST) return;
    this.flashing++;
    const t = u / GONE_TICKS, burst = Math.exp(-u / 1.4), pixel = this.pixel(x, y + H, z);
    const bottom = H * 1.6 * easeOut(t), top = H * 2 + BEAM_TALL * easeOut(u / 2.5);
    const wide = Math.max(0.16 * (1 - t) * H, 1.5 * pixel);
    this.flare(x, y + (top + bottom) * 0.5, z, wide, Math.max((top - bottom) * 0.5, 6 * pixel), word(mixRgb(CYAN, WHITE, 0.5 + 0.5 * burst)), (1 - t) * (1 - t) * fade, 12 + 40 * burst);
    this.lights(x, y + H * 1.1, z, H, burst, 1 - t, pixel, fade);
    if (sparks > 0) this.sparks(x, y, z, H, 0.3, id, u, -2, sparks, fade);
  }

  /** A flash's halo, wide and faint, which reads from afar, and its core: small, white and many times bright for the bloom. */
  private lights(x: number, y: number, z: number, H: number, burst: number, rise: number, pixel: number, fade: number): void {
    const halo = H * (0.5 + 0.6 * burst);
    this.flare(x, y, z, halo, halo, word(CYAN), (0.2 + 0.4 * burst) * rise * fade, 8 + 8 * burst);
    const core = Math.max(H * (0.1 + 0.22 * burst), CORE_PIXELS * pixel * (0.4 + 0.6 * burst));
    this.flare(x, y, z, core, core, word(WHITE), Math.min(1, 0.3 + 1.2 * burst) * fade, 24 + 231 * burst);
  }

  /** Metres a pixel spans at (x, y, z) from the eye. */
  private pixel(x: number, y: number, z: number): number {
    return (Math.hypot(x, y, z) * this.cam.fovY) / this.viewHeight;
  }

  /** A body's sparks: drawn up its streak as it goes, thrown out low round its feet as it lands. */
  private sparks(x: number, y: number, z: number, H: number, radius: number, id: number, u: number, land: number, n: number, fade: number): void {
    const leaving = land === -1, after = land === -2;
    const t = leaving ? (u + 2) / 2 : after ? u / GONE_TICKS : land;
    if (t < 0 || t > 1) return;
    for (let k = 0; k < n; k++) {
      const j1 = bodyJitter(id * 977 + k * 3 + 1), j2 = bodyJitter(id * 977 + k * 3 + 2), j3 = bodyJitter(id * 977 + k * 3 + 3);
      const a = TAU * j1 + (leaving ? 3 * t : 0);
      let r: number, up: number, alpha: number;
      if (leaving) {
        // Each spark's own start along the way, spiralling in and up the streak.
        const p = Math.min(1, Math.max(0, (t - 0.5 * j2) / 0.5));
        r = radius * (1.4 - 1.2 * p);
        up = H * (0.1 + 1.1 * p * (0.6 + 0.4 * j3));
        alpha = Math.sin(Math.PI * p);
      } else if (after) {
        // Thrown up the beam, slowing.
        r = radius + 0.6 * j2 * t;
        up = H * (0.8 + 0.6 * j3) + (6 + 10 * j2) * easeOut(t);
        alpha = (1 - t) * (1 - t);
      } else {
        const go = easeOut(t), far = radius + (1.5 + 2.5 * j2) * go;
        r = far;
        up = 0.2 + (0.5 + 1.2 * j3) * go - 1.6 * t * t;
        alpha = (1 - t) * (1 - t);
      }
      if (up < 0.03) continue;
      if (this.glow(x + Math.sin(a) * r, y + up, z + Math.cos(a) * r, 0.05 + 0.04 * j3, word(mixRgb(CYAN, WHITE, j2)), alpha * fade, 24)) this.particles++;
    }
  }

  /** A card of light `wide` by `tall`, dimmed where it would fill the eye's view: no flash is ever a shape over the camera. */
  private flare(x: number, y: number, z: number, wide: number, tall: number, tint: number, alpha: number, bright: number): void {
    const keep = nearKeeps(x, y, z, Math.max(wide, tall));
    if (alpha * keep < 0.004) return;
    const o = this.card(x, y, z, wide, tall);
    if (o < 0) return;
    const w = this.cards.w;
    w[o + DETAIL.colourA] = tint;
    w[o + DETAIL.colourB] = 0;
    w[o + DETAIL.misc] = ((Math.min(255, Math.round(bright)) << 24) | (byte(alpha * keep) << 16) | (DETAIL_GLOW << 8)) >>> 0;
  }

  /** A soft disc of light facing the eye, camera-relative, `bright` times as bright in sixteenths. False once the cards are full or it shows nothing. */
  private glow(x: number, y: number, z: number, size: number, tint: number, alpha: number, bright: number): boolean {
    // A small light close by would be a blot, so it is never more than a few degrees across; a large one fades instead.
    const far = Math.hypot(x, y, z);
    if (size < SMALL_GLOW) size = Math.min(size, GLOW_MOST * far);
    else alpha *= nearKeeps(x, y, z, size);
    if (alpha < 0.004) return false;
    const o = this.card(x, y, z, size, size);
    if (o < 0) return false;
    const w = this.cards.w;
    w[o + DETAIL.colourA] = tint;
    w[o + DETAIL.colourB] = 0;
    w[o + DETAIL.misc] = ((Math.min(255, Math.round(bright)) << 24) | (byte(alpha) << 16) | (DETAIL_GLOW << 8)) >>> 0;
    return true;
  }

  private smoke(x: number, y: number, z: number, size: number, alpha: number, seed: number): boolean {
    if (alpha < 0.004) return false;
    const o = this.card(x, y, z, size, size);
    if (o < 0) return false;
    const w = this.cards.w;
    w[o + DETAIL.colourA] = word(DUST);
    w[o + DETAIL.colourB] = seed & 255;
    w[o + DETAIL.misc] = ((SMOKE_STEPS << 24) | (byte(alpha) << 16) | (DETAIL_SMOKE << 8)) >>> 0;
    return true;
  }

  /** A soft column of light standing `tall` metres from (x, y, z), camera-relative, `wide` across, its core `core` of 255 of that. */
  private beacon(x: number, y: number, z: number, tall: number, wide: number, tint: number, alpha: number, core = 255): void {
    // An eye within or beside a column sees it fade, not stand as a wall of light.
    alpha *= nearKeeps(x, 0, z, 1.5 * wide);
    if (tall <= 0.01 || alpha < 0.004) return;
    const o = this.cards.next();
    if (o < 0) return;
    const c = this.cards.f, w = this.cards.w, reach = Math.hypot(x, z);
    const rx = reach > 1e-3 ? -z / reach : -Math.cos(this.cam.yaw), rz = reach > 1e-3 ? x / reach : Math.sin(this.cam.yaw);
    c[o] = x; c[o + 1] = y + tall / 2; c[o + 2] = z;
    c[o + DETAIL.along] = 0; c[o + DETAIL.along + 1] = tall / 2; c[o + DETAIL.along + 2] = 0;
    c[o + DETAIL.across] = rx * wide; c[o + DETAIL.across + 1] = 0; c[o + DETAIL.across + 2] = rz * wide;
    c[o + DETAIL.floor] = this.floor;
    w[o + DETAIL.colourA] = tint;
    w[o + DETAIL.colourB] = 0;
    w[o + DETAIL.misc] = ((core << 24) | (byte(alpha) << 16) | (DETAIL_BEACON << 8)) >>> 0;
  }

  /** A card facing the eye; its offset, or -1 once full. */
  private card(x: number, y: number, z: number, wide: number, tall: number): number {
    const o = this.cards.next();
    if (o < 0) return -1;
    const c = this.cards.f, reach = Math.hypot(x, z), d = Math.hypot(reach, y) || 1;
    const rx = reach > 1e-3 ? -z / reach : -Math.cos(this.cam.yaw), rz = reach > 1e-3 ? x / reach : Math.sin(this.cam.yaw);
    c[o] = x; c[o + 1] = y; c[o + 2] = z;
    c[o + DETAIL.along] = (-rz * y / d) * tall; c[o + DETAIL.along + 1] = (reach / d) * tall; c[o + DETAIL.along + 2] = (rx * y / d) * tall;
    c[o + DETAIL.across] = rx * wide; c[o + DETAIL.across + 1] = 0; c[o + DETAIL.across + 2] = rz * wide;
    c[o + DETAIL.floor] = this.floor;
    return o;
  }
}
