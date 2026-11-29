// The soul ball's pop as it opens, and again smaller as it snaps shut (planning/workstreams/soul-show.md): a flash card
// gone in a tenth of a second, a ring of light streaks spreading flat round the ball, a spray of streak sparks, and a
// sudden cyan light on what is near. The shut's ring is its own, gone within four ticks. A release's shut is a small
// ring alone, so the eye goes to the tame landing. The cards are detail effects (assets/source/core/details/blasts.json);
// on a tier with no fire lights and no bloom they do the work alone.

import type { Tier } from "../assets/tiers.ts";
import type { Details } from "../details/details.ts";
import type { FireLights } from "./fire-lights.ts";

/** The pop's effects among the details, and the shut's. */
export const POP_EFFECTS = ["core:details/soul_flash", "core:details/soul_ring", "core:details/soul_sparks"] as const;
export const SHUT_EFFECTS = ["core:details/soul_flash", "core:details/soul_shut_ring", "core:details/soul_sparks"] as const;
/** The shut's pop is this much the size of the open's, with this share of its sparks; a release's is smaller still. */
export const SHUT_SCALE = 0.6, SHUT_COUNT = 0.5, RELEASE_SHUT = 0.6;
/** The light as the eye sees it a metre off, and the seconds it is gone in, opening and shutting. */
export const POP_LIGHT = 30, SHUT_LIGHT = 12;
export const POP_SECONDS = 0.3, SHUT_SECONDS = 0.2;
/** The light's colour, and the share of it shown by day: a flash, as a blast's. */
export const POP_COLOUR = [0.45, 0.85, 1] as const;
export const POP_BY_DAY = 0.35;

/**
 * Bursts the pop at (x, y, z) in the world, of `seed`, `size` times a man's: as the ball opens, or smaller as it
 * `shut`s; a shut after a `release` is its ring alone, smaller. Returns the particles made.
 */
export function soulPop(details: Details, x: number, y: number, z: number, seed: number, size = 1, shut = false, release = false): number {
  const effects = shut ? SHUT_EFFECTS : POP_EFFECTS;
  const scale = size * (shut ? SHUT_SCALE : 1) * (shut && release ? RELEASE_SHUT : 1);
  let made = 0;
  for (let k = 0; k < effects.length; k++) {
    if (shut && release && k !== 1) continue;
    const effect = details.effectOf(effects[k]!), e = details.effectAt(effect);
    if (!e) continue;
    const count = shut && k === 2 ? Math.max(1, Math.round(e.count[0] * SHUT_COUNT)) : -1;
    made += details.burst(effect, x, y, z, 0, 1, 0, (seed + Math.imul(k + 1, 0x9e3779b1)) >>> 0, scale, count);
  }
  return made;
}

/**
 * Hands `lights` the pop's light at (x, y, z) from the eye, `age` seconds after it, `size` times a man's: whole at once
 * and gone within its life. A tier with no fire lights is given none. Returns whether it gave one.
 */
export function soulPopLight(lights: FireLights, tier: Tier, x: number, y: number, z: number, age: number, shut = false, size = 1): boolean {
  const life = shut ? SHUT_SECONDS : POP_SECONDS;
  if (!tier.lit || tier.fires.lights <= 0 || !(age >= 0 && age < life)) return false;
  const light = (shut ? SHUT_LIGHT : POP_LIGHT) * size * size * (1 - age / life) ** 2;
  lights.add(x, y, z, light, POP_COLOUR[0], POP_COLOUR[1], POP_COLOUR[2], POP_BY_DAY, 0, 0, true);
  return true;
}
