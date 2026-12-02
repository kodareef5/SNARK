// A dinosaur that comes into a suited flyer's sight in mid-flight, and the flyer's course swapped a reaction later as the
// game swaps one: the flight lab's spot family (tools/flight/spot.ts) and the admin's `flyer spot` (server/commands/
// flight.ts) both draw it, set it down and fly it here.

import { GATE_NEAR } from "../shared/flight/course.ts";
import { CENTRE } from "../shared/flight/creature.ts";
import { creatureEnvelope } from "../shared/flight/creature-measure.ts";
import { EVEN } from "../shared/flight/traits.ts";
import type { Rng } from "../shared/rng.ts";
import { MODE_FLYER } from "../shared/sim/character.ts";
import { F_GROUNDED } from "../shared/sim/entities.ts";
import { capsuleFree, groundUnder } from "../shared/world/collide.ts";
import type { Flight, Flown } from "./flight.ts";
import type { Host } from "./host.ts";
import type { ServerWorld } from "./world.ts";

/**
 * A spot's dinosaur: a threat to get away from or a quarry to catch, in the air or on the ground, of `species`, set down
 * `dist` metres off at `bearing` (radians from the flyer's heading, left positive) and `up` metres over or under it.
 */
export interface SpotDinosaur {
  kind: "threat" | "quarry";
  species: string;
  air: boolean;
  dist: number;
  bearing: number;
  up: number;
  /** The flight's or the catch's radius, as the game's `flyer flee` and `flyer chase` set them. */
  radius: number;
}

/** Metres from the map's edge a dinosaur is set down within. */
const EDGE = 30;

/** The dinosaur of a spot of `kind`, in the air or not, its distance, bearing and height drawn from `rng` in that order. */
export function drawSpot(rng: Rng, kind: "threat" | "quarry", air: boolean): SpotDinosaur {
  const threat = kind === "threat";
  return {
    kind,
    species: threat ? (air ? "core:pteranodon" : "core:rex") : air ? "core:pteranodon" : "core:dodo",
    air,
    // A threat in the air closes from any side; one on the ground stands under the way ahead; a quarry is off to any side.
    dist: threat ? (air ? rng.range(25, 38) : rng.range(20, 40)) : rng.range(60, 150),
    bearing: threat && !air ? rng.range(-0.25, 0.25) : rng.range(-Math.PI, Math.PI),
    up: air ? (threat ? rng.range(-5, 10) : rng.range(-10, 15)) : 0,
    radius: threat ? 40 : 2,
  };
}

/** The nearest point to (x, y, z) at that height, out to 30 m, where a body of `r` and `h` hangs free with a metre to spare. */
export function freeNear(w: ServerWorld, x: number, y: number, z: number, r: number, h: number): { x: number; z: number } | null {
  for (let d = 0; d <= 30; d += 1) {
    const steps = d === 0 ? 1 : Math.ceil((2 * Math.PI * d) / 1);
    for (let i = 0; i < steps; i++) {
      const px = x + d * Math.sin((i / steps) * 2 * Math.PI), pz = z + d * Math.cos((i / steps) * 2 * Math.PI);
      const ground = w.hf.heightAt(px, pz);
      if (capsuleFree(w, px, Math.max(y, ground + 0.05), pz, r + 1, h)) return { x: px, z: pz };
    }
  }
  return null;
}

/**
 * Sets spot `s`'s dinosaur down by suited flyer `e`, from the way it heads now (toward (gx, gz) where it hardly moves), and
 * flies it as the spot says: a threat in the air comes at the flyer at its own pace, a quarry in the air wheels round where
 * it was seen, one on the ground stands facing the flyer. Its body, or in words why there is none.
 */
export function spotComes(host: Host, e: number, s: SpotDinosaur, gx: number, gz: number): number | string {
  const w = host.world, ents = w.ents, reg = w.reg;
  const kind = reg.index.get(s.species);
  if (kind === undefined) return `no ${s.species} here`;
  const p = reg.move[kind]!, level = Math.hypot(ents.vx[e]!, ents.vz[e]!);
  const head = level > 2 ? Math.atan2(ents.vx[e]!, ents.vz[e]!) : Math.atan2(gx - ents.x[e]!, gz - ents.z[e]!);
  // A bearing to the left turns the heading toward -x of the way's right hand: yaw counts from +z toward +x.
  const a = head + s.bearing, clampX = (v: number) => Math.max(EDGE, Math.min(w.hf.sizeX - EDGE, v)), clampZ = (v: number) => Math.max(EDGE, Math.min(w.hf.sizeZ - EDGE, v));
  let x = clampX(ents.x[e]! + Math.sin(a) * s.dist), z = clampZ(ents.z[e]! + Math.cos(a) * s.dist);
  const ground = w.hf.heightAt(x, z);
  const y = s.air ? Math.max(ground + 4, ents.y[e]! + s.up) : ground + 0.05;
  if (!capsuleFree(w, x, y, z, p.radius, p.height)) {
    const free = freeNear(w, x, y, z, p.radius, p.height);
    if (!free) return "no room for the dinosaur";
    x = free.x;
    z = free.z;
  }
  const face = Math.atan2(ents.x[e]! - x, ents.z[e]! - z), yaw = Math.round((face / (2 * Math.PI)) * 65536) & 0xffff;
  let o: number;
  if (s.air) {
    o = host.creatures.spawn(kind, x, z, 1, "admin", groundUnder(w.hf, x, z, p.radius) + y - w.hf.heightAt(x, z));
    if (o >= 0) {
      ents.yaw[o] = yaw;
      ents.mode[o] = MODE_FLYER;
      ents.flags[o] = ents.flags[o]! & ~F_GROUNDED;
    }
    const f = o >= 0 ? host.flight.fly(o, "creature") : null;
    if (!f) return "the dinosaur would not fly";
    f.pilot.traits = EVEN;
    if (s.kind === "threat") {
      const v = creatureEnvelope(p).speed, dx = ents.x[e]! - x, dy = ents.y[e]! - y, dz = ents.z[e]! - z, d = Math.hypot(dx, dy, dz) || 1;
      ents.vx[o] = (dx / d) * v;
      ents.vy[o] = (dy / d) * v;
      ents.vz[o] = (dz / d) * v;
      host.flight.follow(f, e, false, 2);
    } else {
      f.pilot.only = CENTRE;
      f.loop = true;
      for (let i = 0; i < 6; i++) {
        const b = face + Math.PI + (i / 6) * 2 * Math.PI;
        f.course.add(GATE_NEAR, clampX(x + 18 * Math.sin(b) - 18 * Math.sin(face + Math.PI)), y, clampZ(z + 18 * Math.cos(b) - 18 * Math.cos(face + Math.PI)), 0, 1, 4, 4, 4);
      }
    }
  } else {
    o = host.creatures.spawn(kind, x, z, 1, "admin");
    if (o >= 0) ents.yaw[o] = yaw;
  }
  return o < 0 ? "no room for the dinosaur" : o;
}

/** The flyer's course swapped as the game swaps one: away from a threat, or after a quarry. */
export function spotSwap(flight: Flight, f: Flown, o: number, s: SpotDinosaur): void {
  f.loop = false;
  flight.follow(f, o, s.kind === "threat", s.radius);
}
