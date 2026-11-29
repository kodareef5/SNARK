// Where a turret aims at a body, alike on the server, which fires there, and the client, which draws its tracer there.
// A survivor by the eye of its stance (prone is low), a swimmer above the water line; a creature at the middle of its
// trunk as posed now, which is where the hit test (rayCreature) finds its body, a tall neck or a flyer's height and all.

import type { Registry } from "../content/registry.ts";
import { TAU, detCos, detSin } from "../math/scalar.ts";
import { MODE_SWIM, stanceEye, stanceHeight } from "../sim/character.ts";
import type { CollisionWorld } from "../world/collide.ts";
import { poseCreatureOn, type CreatureAnim } from "./creature.ts";
import { HUMAN } from "./human.ts";
import type { AnimState } from "./pose.ts";

/** A body is aimed this share of the way up its eye as posed. */
export const AIM_SHARE = 0.6;
/** A swimmer is aimed at least this far above the water line, and this far below its top. */
export const ABOVE_WATER = 0.15;

/**
 * The point a turret aims at on a body of `kind` standing at (x, y, z) facing `yaw` (wire units), its animation `st`
 * unpacked, `size` its young scale, `water` the water's height there; into `out`. A creature is posed for it.
 */
export function aimPoint(reg: Registry, anim: CreatureAnim | null, kind: number, st: AnimState, tick: number, world: CollisionWorld | null, x: number, y: number, z: number, yaw: number, size: number, water: number, out: Float64Array | number[]): void {
  out[0] = x;
  out[2] = z;
  const def = reg.defs[kind];
  const move = reg.move[kind];
  if (def?.type === "species" && def.skeleton === HUMAN.id && move) {
    const tall = stanceHeight(move, st.stance);
    const at = y + stanceEye(move, st.stance) * AIM_SHARE;
    out[1] = st.mode === MODE_SWIM ? Math.max(at, Math.min(y + tall - ABOVE_WATER, water + ABOVE_WATER)) : at;
    return;
  }
  const spine = anim ? anim.rig.sections.spine : null;
  if (!anim || !spine || spine.length === 0 || reg.vehicle[kind]) {
    out[1] = y + reg.bodyHeight[kind]! * AIM_SHARE;
    return;
  }
  const r = (yaw * TAU) / 65536;
  poseCreatureOn(anim, st, tick, world, x, y, z, r, size);
  const pos = anim.rig.solved.pos;
  let px = 0, py = 0, pz = 0;
  for (const b of spine) {
    px += pos[b * 3]!;
    py += pos[b * 3 + 1]!;
    pz += pos[b * 3 + 2]!;
  }
  px /= spine.length;
  py /= spine.length;
  pz /= spine.length;
  // Back out of the body's space: undo its turn (rayCreature's x' = c x - s z, z' = s x + c z), then its size.
  const s = detSin(r), c = detCos(r);
  out[0] = x + (c * px + s * pz) * size;
  out[1] = y + py * size;
  out[2] = z + (-s * px + c * pz) * size;
}
