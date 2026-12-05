// What is heard of things meeting water, from the client's water hits (client/core/water-hits.ts): a body falling in, a
// small one or a large one by its size; a vehicle falling in; a hull slapping down off a wave; a body skimming or landing
// flat; a round going in; a creature's foot in the shallows. A survivor's own wading steps are bodies.ts's, on water.

import type { Registry } from "../../../shared/content/registry.ts";
import { cueKey } from "../../../shared/sound/cues.ts";
import type { WaterHit, WaterHitReader, WaterHitRing } from "../water-hits.ts";
import type { Hear } from "./bodies.ts";

/** A body this many metres across or more goes in with the large splash. */
export const SPLASH_LARGE = 0.55;
/** Metres past which a hit is not heard at all, whatever its sound's own range. */
const REACH = 80;

const SPLASH_OUT = cueKey("splash/out");
const SPLASH_SMALL = cueKey("splash/in/small");
const SPLASH_BIG = cueKey("splash/in/large");
const LAND_WATER = cueKey("land/water");
const IMPACT_WATER = cueKey("impact/water");
const VEHICLE_SPLASH = cueKey("vehicle/splash");
const VEHICLE_SLAM = cueKey("vehicle/slam");
const WADE = cueKey("wade");

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

export class SplashSounds {
  private ring: WaterHitRing | null = null;
  private reader: WaterHitReader | null = null;
  /** By kind: its owner's number, -2 before it is first asked for. */
  private owners = new Int32Array(0);
  private readonly reg: Registry;
  private readonly owner: (id: string) => number;

  constructor(reg: Registry, owner: (id: string) => number) {
    this.reg = reg;
    this.owner = owner;
    this.owners = new Int32Array(reg.defs.length).fill(-2);
  }

  /** The water hits to hear: a reader is made once, and hears what comes after it. */
  get hits(): WaterHitRing | null { return this.ring; }
  set hits(ring: WaterHitRing | null) {
    if (ring === this.ring) return;
    this.ring = ring;
    this.reader = ring ? ring.reader() : null;
  }

  /** Hears every hit made since the last frame, from the ear at (ex, ey, ez). */
  update(ex: number, ey: number, ez: number, hear: Hear): void {
    const reader = this.reader;
    if (!reader) return;
    for (let h = reader.next(); h; h = reader.next()) {
      if ((h.x - ex) ** 2 + (h.y - ey) ** 2 + (h.z - ez) ** 2 > REACH * REACH) continue;
      this.heard(h, hear);
    }
  }

  private heard(h: WaterHit, hear: Hear): void {
    const kind = h.body, def = this.reg.defs[kind];
    if (!def) return;
    let owner = this.owners[kind]!;
    if (owner === -2) owner = this.owners[kind] = this.owner(def.id);
    const vehicle = this.reg.vehicle[kind];
    // Heard where it met the water, not following the body on.
    const entity = -1;
    if (h.kind === "breach") hear(owner, SPLASH_OUT, entity, h.x, h.y, h.z, 0, clamp(h.speed / 10, .5, 1), false, 0, .75);
    else if (h.kind === "shot") hear(owner, IMPACT_WATER, -1, h.x, h.y, h.z, 0, 0.7, false);
    else if (h.kind === "step") {
      // A survivor's steps on water are heard as its steps already.
      if ((def as { class?: string }).class !== "survivor" && !vehicle) hear(owner, WADE, entity, h.x, h.y, h.z, 0, clamp(0.3 + 0.2 * h.speed, 0.3, 0.8), false);
    } else if (vehicle) {
      if (h.kind === "plunge") hear(owner, VEHICLE_SPLASH, entity, h.x, h.y, h.z, 0, clamp(0.4 + 0.08 * h.speed, 0.5, 1), false);
      else if (vehicle.movement === "boat") hear(owner, VEHICLE_SLAM, entity, h.x, h.y, h.z, 0, clamp(h.speed / 6, 0.4, 1), false);
    } else if (h.kind === "plunge") hear(owner, (this.reg.tamedMove[kind]?.breach ? this.reg.mass[kind]! >= 500 : h.size >= SPLASH_LARGE) ? SPLASH_BIG : SPLASH_SMALL, entity, h.x, h.y, h.z, 0, clamp(0.4 + 0.12 * h.speed, 0.5, 1), false);
    // A body flat on the water, or skimming across it.
    else hear(owner, LAND_WATER, entity, h.x, h.y, h.z, 0, h.kind === "skim" ? 0.5 : clamp(h.speed / 6, 0.4, 1), false);
  }
}
