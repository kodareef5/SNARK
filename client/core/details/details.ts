// Small details: feathers knocked loose, dust thrown up, a splash. A species answers what its body does (occasions.ts)
// as its cue sheet says (shared/pack/details.ts), each answer a burst of particles from a place on its body, seeded by
// the body, the occasion and its tick, so every client that saw the occasion makes the same ones. They are pictures:
// nothing here is read by the simulation. planning/reference/round9-details-design.md is the design.
//
// The first frame holds this file of them: the effects' table, which a caller names an effect by, and a Details that
// makes and draws nothing. The particles, the occasions and the bursts are details-late.ts, which comes with the
// effects' code (effects-load.ts). Its class extends this one and defines no field, so a Details made before it came
// takes its prototype on its next frame, and every holder keeps the object it has.

import type { CreatureAnim } from "../../../shared/anim/creature.ts";
import type { Solved } from "../../../shared/anim/skeleton.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import type { RoadImpact } from "../../../shared/net/car-crash.ts";
import type { DetailEffect, DetailPicture, DetailSheet, PackDetails } from "../../../shared/pack/details.ts";
import type { CollisionWorld } from "../../../shared/world/collide.ts";
import type { Heightfield } from "../../../shared/world/heightfield.ts";
import type { Tier } from "../assets/tiers.ts";
import type { DrawnGait, Occasions, ShotEnd, Viewer } from "../occasions.ts";
import type { Corpse } from "../ragdoll-load.ts";
import type { Camera } from "../render/camera.ts";
import type { FramePacket } from "../render/packet.ts";
import type { RemoteSample } from "../session.ts";
import type { WaterHitReader, WaterHitRing } from "../water-hits.ts";
import { breakEffects } from "./breaks.ts";
import type { Pool } from "./pool.ts";
import { splashEffects } from "./water.ts";

/**
 * The share of the tier's fill of the screen that bursts with no body may take in all: the rockets' smoke and the
 * fire's lobes have the rest (render/blasts.ts TRAIL_SHARE, LOBE_SHARE).
 */
export const BURST_SHARE = 0.5;

/** The class details-late.ts gives, once that file has been read. */
export const DETAILS_CODE: { late: typeof Details | null } = { late: null };

export class Details {
  /** The particles, and what bodies were seen to do: both made when the code comes, and not there before. */
  pool!: Pool;
  occasions!: Occasions;
  /** Particles left out this frame because the packet was full, and bursts thinned for the screen's fill. */
  dropped = 0;
  thinned = 0;
  /** The blended fill of the last frame written, in screens. */
  fill = 0;
  protected readonly effects: readonly DetailEffect[];
  protected readonly pictures: readonly DetailPicture[];
  protected readonly palette: Uint8Array;
  protected readonly treeDust: number;
  /** The first of the break effects (breaks.ts), which follow the pack's, and how many of their particles are alive. */
  protected readonly breakFirst: number;
  breaking = 0;
  /**
   * By effect, the feature a page's before and after leaves it undrawn with (passes.ts): 1 for what burns, while
   * `muting`, and 2 for the water a hit throws up (render/splashes.ts).
   */
  readonly muted: Uint8Array;
  /**
   * Whether render/splashes.ts throws up the water of every hit: then a sheet's answer to `splash` that is the shared
   * library's water is left to it, and only what is a body's own is made here.
   */
  waterFromHits = false;
  muting = false;
  /** What it was made with, kept for the code that comes. */
  protected readonly reg: Registry;
  protected readonly cues: readonly DetailSheet[];
  protected readonly animOf: (kind: number) => CreatureAnim | null;
  protected readonly drawnGait: DrawnGait | null;
  protected readonly drawnPose: ((id: number, kind: number, tick: number) => Solved | null) | null;
  /** Things meeting water (water-hits.ts): a plunge is the occasion `splash`, and a creature's step in water is one more hit. */
  protected hitRing: WaterHitRing | null = null;
  protected hitReader: WaterHitReader | null = null;
  get hits(): WaterHitRing | null { return this.hitRing; }
  set hits(ring: WaterHitRing | null) {
    this.hitRing = ring;
    this.hitReader = ring ? ring.reader() : null;
  }

  /** `animOf` gives what a species of a kind plays, or null for one not drawn on a rig of its own. */
  constructor(reg: Registry, details: PackDetails | undefined, palette: Uint8Array, animOf: (kind: number) => CreatureAnim | null, drawnGait: DrawnGait | null = null, drawnPose: ((id: number, kind: number, tick: number) => Solved | null) | null = null) {
    this.palette = palette;
    // A pack made before an effect could glow says nothing of it.
    const effects = (details?.effects ?? []).map((e) => (e.appear === undefined ? { ...e, glow: e.glow ?? 0, opacity: e.opacity ?? 1, thick: e.thick ?? false, stain: e.stain ?? false, appear: 0.08 } : e));
    this.pictures = details?.pictures ?? [];
    const groundDust = effects.findIndex(e => e.id === "core:details/dust_ring");
    this.treeDust = groundDust >= 0 ? groundDust : effects.findIndex(e => e.id.includes("dust") && e.colour !== "body" && e.pass === "blend");
    this.breakFirst = effects.length;
    const withBreaks = this.treeDust < 0 ? effects : effects.concat(breakEffects(this.pictures, effects[this.treeDust]!.pictures));
    this.effects = withBreaks.concat(splashEffects(this.pictures));
    this.muted = Uint8Array.from(this.effects, (e) => (e.id.startsWith("splash/") && !e.id.startsWith("splash/blast_") ? 2 : 0));
    this.reg = reg;
    this.cues = details?.sheets ?? [];
    this.animOf = animOf;
    this.drawnGait = drawnGait;
    this.drawnPose = drawnPose;
    this.grown();
  }

  /** Takes the late class's methods once its file has come, and has it make what they keep. True from then. */
  private grown(): boolean {
    const late = DETAILS_CODE.late;
    if (!late) return false;
    Object.setPrototypeOf(this, late.prototype);
    this.arrive();
    return true;
  }

  /** Makes what the late class's methods keep (details-late.ts). */
  protected arrive(): void {}

  tint(slot: number): number {
    const at = slot * 4;
    return this.palette[at]! | (this.palette[at + 1]! << 8) | (this.palette[at + 2]! << 16);
  }

  /** Effect `i` (`effectOf`), or null for none. */
  effectAt(i: number): DetailEffect | null {
    return this.effects[i] ?? null;
  }

  /** The effect "<owner>/<name>" as `burst` takes it, or -1 where the pack has none. */
  effectOf(id: string): number {
    return this.effects.findIndex((e) => e.id === id);
  }

  // What follows is each call as it is until the code comes: nothing is made, and a frame holds no particle of these.

  /** A witnessed tree fracture reuses authored dust and the ordinary global particle/fill/distance budgets. */
  nodeBreak(kind: number, id: number, x: number, y: number, z: number, tick: number, size: number): void {}

  /**
   * Dust thrown up from the ground at a place: a supply capsule's jets as it comes down on them, its touchdown, and
   * its going (render/passes/supply-drops.ts). The trees' authored dust, on the ordinary budgets; `size` scales the puffs
   * and `least` to `most` is how many.
   */
  groundDust(id: number, x: number, y: number, z: number, tick: number, size: number, least: number, most: number): void {}

  /**
   * One part of a break's burst (breaks.ts BREAK_) at a place: `count` particles as its tier has them, so the tier's share
   * is not taken again, in the colour word `rgb` or, for -1, the effect's own. `tick` seeds it and `due` is when it is made.
   * They land on `floor`, or on the ground for NaN.
   */
  breakBurst(part: number, id: number, x: number, y: number, z: number, floor: number, tick: number, due: number, size: number, count: number, rgb: number): void {}

  carCrash(hit: RoadImpact): void {}

  /** Two blades struck each other at (x, y, z): a spray of sparks, `seed` choosing its way. */
  clash(x: number, y: number, z: number, seed: number): void {}

  /**
   * A burst of `effect` (`effectOf`) at a place, with no body and no occasion: a blast's smoke and dust, a launcher's
   * backblast (render/blasts.ts). (nx, ny, nz) is the unit way out of what it is on: its particles' up, and the axis of a
   * ring or a disc. `scale` sizes it: its particles, how far from the place they start, and how fast they go. `count` is
   * how many are asked for, -1 for the effect's own; the tier's share, the distance and the screen's fill thin them as
   * any burst's. `tint` is a colour word in place of the effect's own or the ground's, or -1, and `floor` the height
   * they land on, NaN for the ground. `most` is the most of the screen's fill it may take, in screens, so that one part
   * of a blast leaves room for the next. Every random number is from `seed`. Returns how many it made, and makes no object.
   * `speed`, `life` and `size` scale how fast its particles go, how long they last and how large they are, apart from
   * `scale`: water thrown up goes as fast as the root of its size, so it rises as high as its size.
   */
  burst(effect: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, seed: number, scale: number, count?: number, tint?: number, floor?: number, most?: number, speed?: number, life?: number, size?: number): number {
    return 0;
  }

  /**
   * Reads what bodies did, makes the bursts whose moment has come, moves every particle on to the tick of `remote`, and
   * writes those in view into `p`. Returns the first particle of the blended ones; those before it are cut out.
   */
  frame(p: FramePacket, cam: Camera, remote: RemoteSample | null, corpses: readonly Corpse[], shots: readonly ShotEnd[], viewer: Viewer | null, hf: Heightfield, tier: Tier, nowMs: number, world?: CollisionWorld, reserve = 0): number {
    if (this.grown()) return this.frame(p, cam, remote, corpses, shots, viewer, hf, tier, nowMs, world, reserve);
    p.detailCount = p.detailOwn = 0;
    p.detailFill = this.fill = 0;
    return 0;
  }

  /** How many of the last frame's see-through particles are nearer the eye than `far` metres: the last of them, as they lie far to near. */
  nearer(far: number): number {
    return 0;
  }
}
