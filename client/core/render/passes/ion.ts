// Ion strikes (S_ION, client/core/ion.ts) as the client draws them, at the render clock (ion-part.ts). While one is warned
// of: a thin column of light from where the beam will meet the world up into the sky, thickening as the warning runs, a
// faint disc over the ground it will strike, and a ring that tightens from wide onto that disc's edge, pulsing faster
// toward the end. At the strike:
// a beam from the sky, a sheath and a hot core, for about half a second, and a shock ring thrown out from the radius;
// the blast the server sends with it (EVENT_BLAST) does the rest. A strike a shield took ends at the shell, where the
// server says it met. Called off, a warning fades in a moment.
//
// All of it is light with no surface (DRAW_EMISSIVE, DRAW_BLEND), lit as a supply drop's shaft is, so it glows by night,
// and drawn by the map events' stand-ins (tools/pack/mapevent.ts): the cone, its tip in the sky or pressed flat for the
// disc, and the ring. A warning is three draws and a strike three. A full frame still draws them, as a warning left out is a death unwarned: the pass
// holds room for its draws in its update (Draws.hold) and gives it back as it draws. This file comes after the first
// frame (ion-late.ts).

import { TICK_RATE } from "../../../../shared/coords.ts";
import { nearestColour } from "../../../../shared/pack/palette.ts";
import type { Assets } from "../../assets/assets.ts";
import type { IonKept } from "../../ion.ts";
import type { IonShown } from "../../ion-part.ts";
import { BONE_FLOATS, DRAW_BLEND, DRAW_EMISSIVE, DRAW_PLAIN, DRAW_SKINNED, MAX_BONES, PASS_FAR, PASS_NEAR, TRANSIENT_BUFFER } from "../packet.ts";
import type { Frame, Pass } from "../pass.ts";
import { packEffect } from "../supply-light.ts";

export const ION_CONE = "core:event_cone";
export const ION_RING = "core:event_ring";
/** Strikes a frame draws at the most, nearest the eye first. */
export const ION_DRAWN = 6;
/** Draws a warning and a strike take, each of which may be drawn in both depth ranges. */
export const WARN_DRAWS = 3;
export const STRIKE_DRAWS = 3;
/** What a strike shows at a tick. */
export const ION_NONE = 0;
export const ION_WARNING = 1;
export const ION_STRIKING = 2;
/** Metres the column and the beam reach up from where they meet the world; from the uplink's eye, at most this share of its height over that point. */
export const SKY_HIGH = 1500;
const EYE_SHARE = 0.15;
/** Seconds the beam stands and the shock ring runs, how long it takes to rise, and when it starts to fade. */
export const BEAM_SECONDS = 0.6;
const BEAM_RISE = 0.05;
const BEAM_HOLD = 0.3;
/** Seconds a warning past its time with no strike told is held, then takes to fade; and a called-off warning's fade. */
export const LATE_HOLD = 1.5;
const LATE_FADE = 0.5;
export const OFF_FADE = 0.4;
/** The ring starts this many times the strike's radius and tightens to it. */
export const RING_WIDE = 2.5;
/** Metres the ring stands, and is sunk below the point so it meets ground that is not level. */
const RING_HIGH = 2.5;
const RING_SINK = 0.6;
/** The column's radius at the ground as the warning starts and as it ends, in metres. */
const COLUMN_THIN = 0.3;
const COLUMN_THICK = 2.5;
/** Inside the ring the column is at least this share of its strength, and at most this share of the eye's distance from it wide. */
const INSIDE_LEAST = 0.2;
const INSIDE_WIDE = 0.25;
/** Metres the disc's rim stands over the point, and its middle is sunk under it. */
const DISC_RISE = 0.4;
/** Pixels of radius under which the column, the beam and the ring's wall are never drawn. */
export const PIXELS_LEAST = 1.5;
/** The beam's sheath and core as shares of the strike's radius at the ground. */
const SHEATH = 0.55;
const CORE = 0.18;
/** The warning's red and the beam's cold blue (the plasma's, render/blasts.ts COLD), its core near white. */
const WARN_RGB = 0xff3828;
const RING_RGB = 0xff5a3c;
const DISC_RGB = 0xff2a1a;
const SHEATH_RGB = 0x5fd0ff;
const CORE_RGB = 0xe6f6ff;
const SHOCK_RGB = 0x8fdcff;
const FLAGS = DRAW_PLAIN | DRAW_SKINNED | DRAW_BLEND | DRAW_EMISSIVE;
const BOTH = (1 << PASS_NEAR) | (1 << PASS_FAR);

/** A strike's look at a tick: its stage, the share of its warning run, how much of the warning is left to fade, and seconds since it struck. */
export interface IonLook {
  stage: number;
  u: number;
  left: number;
  since: number;
}

export const newIonLook = (): IonLook => ({ stage: ION_NONE, u: 0, left: 0, since: 0 });

/** What `k` shows at `tick`, into `out`; returns its stage. */
export function ionLook(k: IonKept, tick: number, out: IonLook): number {
  out.u = out.left = out.since = 0;
  out.stage = ION_NONE;
  if (k.struck >= 0 && tick >= k.struck) {
    const since = (tick - k.struck) / TICK_RATE;
    if (since >= BEAM_SECONDS) return ION_NONE;
    out.since = since;
    return (out.stage = ION_STRIKING);
  }
  // Told of only as it fell: nothing shows before.
  if (k.warning <= 0) return ION_NONE;
  const end = k.from + k.warning;
  let left = 1;
  if (k.off) left = 1 - (tick - Math.max(k.offAt, k.from)) / (OFF_FADE * TICK_RATE);
  else if (k.struck < 0 && tick > end + LATE_HOLD * TICK_RATE) left = 1 - (tick - end - LATE_HOLD * TICK_RATE) / (LATE_FADE * TICK_RATE);
  if (left <= 0) return ION_NONE;
  out.u = Math.max(0, Math.min(1, (tick - k.from) / k.warning));
  out.left = Math.min(1, left);
  return (out.stage = ION_WARNING);
}

/** The share of the column's strength shown to an eye `h` metres across the ground from it inside a ring of radius `r`. */
export const insideShare = (h: number, r: number): number => (h >= r ? 1 : INSIDE_LEAST + (1 - INSIDE_LEAST) * (h / r));

/** How strongly the ring pulses at share `u` of a warning `seconds` long, 0 to 1: once a second at its start, five at its end. */
export function ringPulse(u: number, seconds: number): number {
  return 0.5 + 0.5 * Math.cos(2 * Math.PI * seconds * (u + 2 * u * u));
}

export class IonPass implements Pass {
  /** The strikes told and the tick to draw them at. The strikes' part sets it (ion-part.ts showIon). */
  shown: IonShown | null = null;
  /** What the last frame drew: warnings, strikes, and draws of the packet in all. */
  warnings = 0;
  strikes = 0;
  draws = 0;
  private readonly cone: number;
  private readonly ring: number;
  private readonly dyes: Uint8Array;
  /** The frame's strikes, nearest the eye first: their places in the list, their distances and their stages. */
  private n = 0;
  private readonly chosen = new Int32Array(ION_DRAWN);
  private readonly gap = new Float64Array(ION_DRAWN);
  private readonly stages = new Int8Array(ION_DRAWN);
  private readonly look = newIonLook();
  /** Draws kept for this frame's strikes (Draws.hold). */
  private held = 0;

  constructor(assets: Assets, palette: Uint8Array) {
    this.cone = assets.table.find(ION_CONE);
    this.ring = assets.table.find(ION_RING);
    const dye = (rgb: number): number => nearestColour(palette, (rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);
    this.dyes = Uint8Array.from([WARN_RGB, RING_RGB, SHEATH_RGB, CORE_RGB, SHOCK_RGB, DISC_RGB], dye);
  }

  update(f: Frame): void {
    this.n = 0;
    this.held = 0;
    const shown = this.shown;
    if (!shown || shown.strikes.length === 0) return;
    const list = shown.strikes, tick = shown.tick, cam = f.cam;
    let nearest = Infinity;
    for (let i = 0; i < list.length; i++) {
      const k = list[i]!;
      const d = Math.hypot(k.x - cam.x, k.y - cam.y, k.z - cam.z);
      nearest = Math.min(nearest, d);
      const stage = ionLook(k, tick, this.look);
      if (stage === ION_NONE) continue;
      let at = this.n;
      if (at === ION_DRAWN) {
        if (d >= this.gap[ION_DRAWN - 1]!) continue;
        at--;
      } else this.n++;
      for (; at > 0 && this.gap[at - 1]! > d; at--) {
        this.chosen[at] = this.chosen[at - 1]!;
        this.gap[at] = this.gap[at - 1]!;
        this.stages[at] = this.stages[at - 1]!;
      }
      this.chosen[at] = i;
      this.gap[at] = d;
      this.stages[at] = stage;
    }
    // From the word of a strike on, its meshes are wanted, so the warning is drawn the moment it shows.
    this.want(f, this.cone, nearest);
    this.want(f, this.ring, nearest);
    for (let c = 0; c < this.n; c++) this.held += 2 * (this.stages[c] === ION_STRIKING ? STRIKE_DRAWS : WARN_DRAWS);
    f.put.hold(this.held);
  }

  draw(f: Frame): void {
    this.warnings = this.strikes = this.draws = 0;
    f.put.release(this.held);
    this.held = 0;
    const shown = this.shown;
    if (!shown || this.n === 0) return;
    const cam = f.cam, tick = shown.tick, look = this.look, dyes = this.dyes;
    // Metres a pixel spans at a metre off.
    const pixel = (2 * Math.tan(cam.fovY / 2)) / Math.max(1, f.viewHeight);
    for (let c = 0; c < this.n; c++) {
      const k = shown.strikes[this.chosen[c]!]!;
      if (ionLook(k, tick, look) === ION_NONE) continue;
      const x = k.x - cam.x, y = k.y - cam.y, z = k.z - cam.z;
      const least = PIXELS_LEAST * pixel * this.gap[c]!;
      // From the eye straight down the column stops well short of it, and is seen end on: a dot the ring is round.
      const high = f.eye ? Math.min(SKY_HIGH, Math.max(20, EYE_SHARE * -y)) : SKY_HIGH;
      const radius = Math.max(1, k.radius), seconds = tick / TICK_RATE;
      const before = this.draws;
      // Raised over the ground round the point where it is not level (ion-part.ts reliefOf), so none of it is buried.
      const ground = shown.relief?.get(k.id);
      const low = ground?.low ?? 0, rise = ground?.high ?? 0;
      if (look.stage === ION_WARNING) {
        const u = look.u, left = look.left;
        const r = radius * (1 + (RING_WIDE - 1) * (1 - u));
        // An eye inside the ring sees the column thinner and fainter the nearer it stands, and never from inside it.
        const h = Math.hypot(x, z), inside = insideShare(h, r);
        const wide = Math.max(Math.min(COLUMN_THIN + (COLUMN_THICK - COLUMN_THIN) * u * u, Math.max(COLUMN_THIN, INSIDE_WIDE * h)), least);
        this.glow(f, seconds, WARN_RGB, (0.45 + 0.55 * u) * left);
        this.column(f, x, y, z, wide, high, dyes[0]!, 1 - (0.5 + 0.35 * u) * left * inside);
        const pulse = ringPulse(u, k.warning / TICK_RATE);
        // Lit low, the red stays deep rather than going pale on bright ground.
        this.glow(f, seconds, DISC_RGB, (0.1 + 0.15 * pulse) * left);
        this.disc(f, x, y + (ground?.disc ?? 0), z, radius, dyes[5]!, 1 - (0.5 + 0.25 * u + 0.15 * pulse) * left);
        this.glow(f, seconds, RING_RGB, (0.25 + 0.6 * pulse) * left);
        this.band(f, x, y + low, z, r, Math.max(RING_HIGH + rise - low, 2 * least), dyes[1]!, 1 - (0.7 + 0.3 * pulse) * left);
        if (this.draws > before) this.warnings++;
      } else {
        const s = look.since;
        const a = s < BEAM_RISE ? s / BEAM_RISE : s < BEAM_HOLD ? 1 : Math.max(0, 1 - (s - BEAM_HOLD) / (BEAM_SECONDS - BEAM_HOLD));
        this.glow(f, seconds, SHEATH_RGB, a);
        this.column(f, x, y, z, Math.max(SHEATH * radius, 2 * least), high, dyes[2]!, 1 - 0.75 * a);
        this.glow(f, seconds, CORE_RGB, 1);
        this.column(f, x, y, z, Math.max(CORE * radius, least), high, dyes[3]!, 1 - 0.95 * a);
        const q = s / BEAM_SECONDS, out = 1 - (1 - q) * (1 - q);
        this.glow(f, seconds, SHOCK_RGB, 1 - q);
        this.band(f, x, y + low, z, radius * (1 + 2 * out), Math.max(RING_HIGH + rise - low + 4 * (1 - q), 2 * least), dyes[4]!, 0.15 + 0.85 * q);
        if (this.draws > before) this.strikes++;
      }
    }
    f.put.effect.fill(0);
  }

  private want(f: Frame, mesh: number, distance: number): void {
    if (mesh >= 0) f.assets.want(mesh, f.assets.table.error[mesh]!.length - 1, distance);
  }

  /** Sets the light the next draws show: their colour, and how strongly they stand, 0 to 1, lit evenly across. */
  private glow(f: Frame, seconds: number, rgb: number, power: number): void {
    const e = f.put.effect;
    e[0] = seconds;
    e[1] = rgb;
    e[2] = Math.max(0, Math.min(1, power));
    e[3] = packEffect(1, false, 0);
  }

  /** The cone with its tip `high` metres over camera-relative (x, y, z), down to a radius of `wide` there. */
  private column(f: Frame, x: number, y: number, z: number, wide: number, high: number, dye: number, fade: number): void {
    this.put(f, this.cone, x, y + high, z, -wide, -high, wide, x - wide, y, z - wide, x + wide, y + high, z + wide, dye, fade);
  }

  /** The cone pressed flat into a shallow bowl of radius `r` round camera-relative (x, y, z), its rim just over the point. */
  private disc(f: Frame, x: number, y: number, z: number, r: number, dye: number, fade: number): void {
    this.put(f, this.cone, x, y - DISC_RISE, z, r, 2 * DISC_RISE, r, x - r, y - DISC_RISE, z - r, x + r, y + DISC_RISE, z + r, dye, fade);
  }

  /** The ring of radius `r` round camera-relative (x, y, z), standing `high` metres. */
  private band(f: Frame, x: number, y: number, z: number, r: number, high: number, dye: number, fade: number): void {
    const foot = y - RING_SINK;
    this.put(f, this.ring, x, foot, z, r, high + RING_SINK, r, x - r, foot, z - r, x + r, foot + high + RING_SINK, z + r, dye, fade);
  }

  /**
   * Draws `mesh` with its origin at camera-relative (x, y, z), `sx` and `sz` times its size across and `sy` along +Y,
   * a sign turning it over, inside the box given, in colour region 0's `dye`, `fade` thinning it.
   */
  private put(f: Frame, mesh: number, x: number, y: number, z: number, sx: number, sy: number, sz: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, dye: number, fade: number): void {
    const p = f.packet, cam = f.cam, put = f.put;
    if (mesh < 0 || fade >= 1 || p.transientCount >= p.transientIds.length || p.boneCount >= Math.min(f.tier.bones, MAX_BONES)) return;
    if (!cam.boxVisible(x0, y0, z0, x1, y1, z1)) return;
    const passes = cam.passes(x0, y0, z0, x1, y1, z1);
    if (p.drawCount + put.doubled + (passes === BOTH ? 2 : 1) > put.limit) {
      p.dropped++;
      return;
    }
    const scale = Math.max(Math.abs(sx), Math.abs(sy));
    const near = Math.max(1, Math.hypot(Math.max(x0, Math.min(0, x1)), Math.max(y0, Math.min(0, y1)), Math.max(z0, Math.min(0, z1))));
    const level = f.assets.choose(f.assets.table.error[mesh]!, near / scale, -1);
    f.assets.want(mesh, level, near);
    const bone = p.boneCount++, b = bone * BONE_FLOATS, bones = p.bones;
    bones.fill(0, b, b + 12);
    bones[b] = sx;
    bones[b + 3] = x;
    bones[b + 5] = sy;
    bones[b + 7] = y;
    bones[b + 10] = sz;
    bones[b + 11] = z;
    const first = p.transientCount++;
    f.transient.setSkinned(first, bone, dye);
    p.transientIds[first] = 0;
    const before = p.drawCount;
    put.fade = Math.max(0, fade);
    put.draw(mesh, level, TRANSIENT_BUFFER, first, 1, 0, 0, 0, FLAGS, passes);
    put.fade = 0;
    this.draws += p.drawCount - before;
  }
}
