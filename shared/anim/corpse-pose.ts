// A dead body as the wire carries it and the pose it goes limp in, apart from its ragdoll (corpse.ts), which comes after
// the first frame on a client.

import { WORLD_MIN_Y } from "../coords.ts";
import { TAU } from "../math/scalar.ts";
import { POS_UNITS } from "../net/view.ts";
import { sampleClip, type Clip } from "./clip.ts";
import { creaturePose, type CreatureAnim } from "./creature.ts";
import { AnimState, CUE_FELL } from "./pose.ts";
import { solve, type Solved } from "./skeleton.ts";

/** A corpse's size is sent as its entity's span, in these parts of a grown one's. 0 is grown. */
export const SIZE_UNITS = 65536;
/** Steps of a turn in the yaw a view sends. */
const YAW_STEPS = 1024;

const st = new AnimState();

/** The pose word of a body's entity while it falls or sinks: off the ground and nothing else. One that lies has 0. */
export const FALLING = (() => {
  const s = new AnimState();
  s.grounded = false;
  return s.pack();
})();

/** Whether a body's pose word says it still falls. */
export function bodyFalls(anim: number): boolean {
  st.unpack(anim, 0);
  return !st.grounded;
}

export function corpseSize(span: number): number {
  return span === 0 ? 1 : span / SIZE_UNITS;
}

/** The span that says `size`. */
export function sizeSpan(size: number): number {
  return size >= 1 ? 0 : Math.max(1, Math.min(SIZE_UNITS - 1, Math.round(size * SIZE_UNITS)));
}

/** A coordinate as a view carries it: x and z on POS_UNITS, y the same above WORLD_MIN_Y. */
export function wireX(x: number): number {
  return Math.round(x * POS_UNITS) / POS_UNITS;
}

export function wireY(y: number): number {
  return Math.round((y - WORLD_MIN_Y) * POS_UNITS) / POS_UNITS + WORLD_MIN_Y;
}

/** A yaw in radians as a view carries it, and in the 65536ths of a turn an entity keeps. */
export function wireYaw(radians: number): number {
  const steps = Math.round((radians / TAU) * YAW_STEPS) & (YAW_STEPS - 1);
  return (steps * TAU) / YAW_STEPS;
}

export function yawOf16(yaw: number): number {
  return ((yaw >>> 6) * TAU) / YAW_STEPS;
}

/** The bits of a body's cue word that say it died in its own flight (CUE_FELL). */
export const FELL = CUE_FELL << 1;

/** Whether the body whose cue word is `cue` died in its own flight. */
export function diedAloft(cue: number): boolean {
  return (cue & (7 << 1)) === FELL;
}

/** The clip a body dies by: its death in the air where it died in its own flight and its kind has one, else its death. */
export function deathOf(anim: CreatureAnim, air: boolean): Clip | null {
  return (air ? anim.deathAir : null) ?? anim.death;
}

/**
 * The pose a body goes limp in, solved as the model's, and the pose a tick before it, which says how it moves: its death
 * clip (`air`, its death in the air) at its asset's frame, or, for one that died knocked out or has no clip, how it lay,
 * still.
 */
export function limpPose(anim: CreatureAnim, out: boolean, air: boolean, now: Solved, was: Solved): void {
  const rig = anim.rig;
  const clip = deathOf(anim, air);
  if (out || !clip) {
    st.unpack(0, 0);
    st.out = out;
    creaturePose(anim, st, 0, rig.a, null);
    solve(rig, rig.a, now);
    was.rot.set(now.rot);
    was.pos.set(now.pos);
    was.copyStretch(now.stretch);
    return;
  }
  const limp = rig.ragdoll?.limp ?? 0;
  sampleClip(clip, limp > 0 ? limp - 1 : 0, rig.a);
  solve(rig, rig.a, was);
  sampleClip(clip, limp, rig.a);
  solve(rig, rig.a, now);
}
