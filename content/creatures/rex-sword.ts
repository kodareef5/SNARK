import type { Flight, Lean, SwordTiming } from "../../shared/anim/wielded.ts";

// The timings of the Rex's sword clips (assets/source/core/creatures/rex/clips.py). Each is keyed twice: `<name>_l`
// with the blade out its left at the start, and `<name>_r`, its mirror. Ticks count from the clip's start.
// The rules and the effects read these. Nothing plays the clips yet.

/** After a cut the sword turns half over just ahead of the snout, and the jaws take it again blade out the other side. */
const regrip = (from: number, to: number): Flight => ({ from, to, turns: 1, lift: 0.9, ahead: 1.2 });

export const REX_SWORD = {
  sword_idle: { frames: 84, loop: true },
  sword_slice_1: { frames: 40, crosses: true, hit: [9, 13], press: [14, 21], join: 22, regrip: regrip(16, 22), glints: [7] },
  sword_slice_2: { frames: 36, crosses: true, hit: [5, 8], press: [9, 17], join: 18, regrip: regrip(11, 17) },
  sword_finish: { frames: 56, crosses: true, hit: [16, 20], regrip: regrip(27, 34), glints: [12] },
  sword_wind: { frames: 18, lean: { in: [4, 14] } },
  sword_wound: { frames: 30, loop: true, lean: {}, glints: [12], glintEvery: 40 },
  sword_sweep: { frames: 54, crosses: true, hit: [4, 27], regrip: regrip(32, 39), lean: { out: [32, 44] } },
  sword_toss: { frames: 30, crosses: true, regrip: { from: 9, to: 22, turns: 3, lift: 2.4, ahead: 3 } },
  sword_guard: { frames: 30, loop: true },
  sword_parry: { frames: 20 },
  sword_recoil: { frames: 20 },
  sword_stagger: { frames: 45 },
} as const satisfies Record<string, SwordTiming>;

export type RexSwordClip = keyof typeof REX_SWORD;

/** A glint lasts this many ticks. */
export const GLINT_TICKS = 6;
/** The tick of the sweep its crescent leaves on. */
export const CRESCENT_TICK = 23;
/** The ticks of the sweep's whole turn about the Rex. After it the blade passes across the front once more. */
export const SWEEP_TURN = [4, 21] as const;

/** The sweep's lean for each height, and the height its grip passes at, in metres. The middle is the clip as keyed. */
export const REX_SWEEP = {
  low: { lean: { pelvis: -24, neck: -18 }, grip: 1.6 },
  middle: { lean: { pelvis: 0, neck: 0 }, grip: 3.5 },
  high: { lean: { pelvis: 22, neck: 36 }, grip: 5.1 },
} as const satisfies Record<string, { lean: Lean; grip: number }>;
