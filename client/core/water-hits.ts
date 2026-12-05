// Things meeting water, found on this client from what it already has: the bodies it samples, its own predicted body,
// the corpses it draws, its shots (water-bodies.ts) and the steps its creatures take (footInWater). Nothing is sent for
// it. Each hit goes into one ring with a serial; what draws or plays it (rings on the water, spray, sound) keeps its own
// reader, so a frame that draws no water loses none. Speeds come from the difference of sampled positions: remote bodies
// carry no velocity.

import type { Registry } from "../../shared/content/registry.ts";
import type { Heightfield } from "../../shared/world/heightfield.ts";
import { washDepth } from "./render/swash.ts";

/**
 * plunge: a body falls in. slap: a hull lands flat or fast across the water. step: a foot in shallow water. skim: a low,
 * fast touch, a flyer or a body skipping. shot: a round crossing the surface.
 */
export type WaterHitKind = "plunge" | "slap" | "step" | "skim" | "shot" | "breach";
const KIND_CODE: Record<WaterHitKind, number> = { plunge: 1, slap: 2, step: 3, skim: 4, shot: 5, breach: 6 };

/** One thing meeting water. Lengths in metres, speeds in metres a second, all in the world. */
export class WaterHit {
  /** Its place in the ring, counted from 1. */
  serial = 0;
  kind: WaterHitKind = "plunge";
  /** Where it met the surface; `y` is the surface, `level`. */
  x = 0;
  y = 0;
  z = 0;
  level = 0;
  /** When, in the frame's scene milliseconds (AppFrame.sceneMs), and the tick of the clock its body was seen by. */
  at = 0;
  tick = 0;
  /** Its size L: a body's radius, a hull's half width, or a foot's or a round's own. */
  size = 0;
  /** How fast it went down into the water, and across it, and the unit way across (0, 0 when it hardly moved). */
  speed = 0;
  across = 0;
  dx = 0;
  dz = 0;
  /** A car's long axis toward the lower end, half-length in half-widths, and share reaching that end. */
  contactYaw = 0;
  contactAspect = 1;
  contactLead = 0;
  breachEntry = false;
  /** The body's entity id and its registry kind; -1 and the ammo's kind for a shot. */
  id = -1;
  body = -1;
  /** From the id, the kind of hit and the whole tick, as every reader of it takes its random numbers. */
  seed = 0;
}

/** Hits kept: a reader that falls further behind than this loses the oldest. */
export const WATER_HITS = 128;

/** A hit's seed, FNV-1a over its kind and whole tick from its body's id, as details.ts seeds an occasion. */
export function waterHitSeed(id: number, kind: WaterHitKind, tick: number): number {
  const t = Math.floor(tick) >>> 0;
  let h = Math.imul(id, 2654435761) >>> 0;
  h = Math.imul(h ^ KIND_CODE[kind], 0x01000193);
  h = Math.imul(h ^ (t & 0xffff), 0x01000193);
  h = Math.imul(h ^ (t >>> 16), 0x01000193);
  return h >>> 0;
}

/** The hits of the last WATER_HITS, each written over in turn. AppFrame.waterHits; the scene and the render Frame hold it too. */
export class WaterHitRing {
  readonly slots: readonly WaterHit[] = Array.from({ length: WATER_HITS }, () => new WaterHit());
  /** The serial of the newest hit, 0 before the first. */
  newest = 0;

  /** The serial of the oldest hit still kept. */
  get oldest(): number {
    return Math.max(1, this.newest - WATER_HITS + 1);
  }

  /** The hit of `serial`, or null where it is not made yet or was written over. */
  get(serial: number): WaterHit | null {
    return serial >= this.oldest && serial <= this.newest ? this.slots[serial % WATER_HITS]! : null;
  }

  /** A reader that reads what is made from now on. */
  reader(): WaterHitReader {
    return new WaterHitReader(this);
  }

  push(kind: WaterHitKind, x: number, z: number, level: number, at: number, tick: number, size: number, speed: number, vx: number, vz: number, id: number, body: number): WaterHit {
    const h = this.slots[++this.newest % WATER_HITS]!, across = Math.hypot(vx, vz);
    h.serial = this.newest;
    h.kind = kind;
    h.x = x;
    h.y = h.level = level;
    h.z = z;
    h.at = at;
    h.tick = tick;
    h.size = size;
    h.speed = speed;
    h.across = across;
    h.dx = across > 0.1 ? vx / across : 0;
    h.dz = across > 0.1 ? vz / across : 0;
    h.contactYaw = 0;
    h.contactAspect = 1;
    h.contactLead = 0;
    h.breachEntry = false;
    h.id = id;
    h.body = body;
    h.seed = waterHitSeed(id, kind, tick);
    return h;
  }
}

/** One consumer's place in the ring. A hit it is handed is good until WATER_HITS more are made; copy what is kept longer. */
export class WaterHitReader {
  readonly ring: WaterHitRing;
  /** The serial last read, and how many were written over before they were read. */
  read: number;
  lost = 0;

  constructor(ring: WaterHitRing) {
    this.ring = ring;
    this.read = ring.newest;
  }

  /** The next hit not yet read, oldest first, or null when none is new. */
  next(): WaterHit | null {
    const ring = this.ring;
    if (this.read >= ring.newest) return null;
    const oldest = ring.oldest;
    if (this.read < oldest - 1) {
      this.lost += oldest - 1 - this.read;
      this.read = oldest - 1;
    }
    return ring.slots[++this.read % WATER_HITS]!;
  }
}

/** Metres of water under a hit at the least. */
export const MIN_DEPTH = 0.05;
/** A survivor wades with its feet between these many metres under the surface: deeper, its steps make no spray. */
export const WADE_LEAST = 0.02;
/** The size of a foot, and a creature's foot as a share of its radius. */
export const FOOT = 0.12;
const CREATURE_FOOT = 0.3;

/** Whether feet at height `feet` are under water at (x, z) as the beach's wash leaves it (render/swash.ts). */
export function washed(hf: Heightfield, x: number, z: number, level: number, feet: number, sceneMs: number, dist: number): boolean {
  return hf.heightAt(x, z) + washDepth(hf, x, z, level, sceneMs / 1000, dist) - feet >= WADE_LEAST;
}

/**
 * A creature's foot came down at (x, z), its body's feet at height `feet` (details.ts, from the occasion `step`): a step
 * hit if the foot is in water no deeper than half its legs, and on a beach only while the wash covers it. `size` is the
 * body's scale, `across` its speed and `yaw` its way; `dist` is metres from the eye, which the wash fades with.
 */
export function footInWater(ring: WaterHitRing, hf: Heightfield, reg: Registry, id: number, kind: number, x: number, z: number, feet: number, size: number, across: number, yaw: number, tick: number, sceneMs: number, dist = 0): void {
  const level = hf.waterTop(x, feet, z), under = level - feet;
  if (!Number.isFinite(level) || under < WADE_LEAST || under > reg.bodyHeight[kind]! * size * 0.5 || level - hf.heightAt(x, z) <= MIN_DEPTH) return;
  if (!washed(hf, x, z, level, feet, sceneMs, dist)) return;
  ring.push("step", x, z, level, sceneMs, tick, Math.max(FOOT, reg.bodyRadius[kind]! * size * CREATURE_FOOT), across * 0.5, across * Math.sin(yaw), across * Math.cos(yaw), id, kind);
}
