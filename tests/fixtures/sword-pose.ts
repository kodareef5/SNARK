// A Rex whose wield has moves (tests/fixtures/sword-moves.ts), posed as the game poses it, for the tests of that pose:
// its state from an act, a side and a power as a server sends them, the game's pose on a tick, and the same tick as
// wieldPose has it from the clip alone.

import { readFileSync } from "node:fs";
import { REX_SWORD, type RexSwordClip } from "../../content/creatures/rex-sword.ts";
import { Pose, blendPose, sampleClip, type Clip } from "../../shared/anim/clip.ts";
import { creaturePose, speciesAnim } from "../../shared/anim/creature.ts";
import type { Gait } from "../../shared/anim/gait.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { buildRigs } from "../../shared/anim/rigs.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { leanWeight, wieldIn, wieldNow, wieldPose, type Lean, type SwordTiming } from "../../shared/anim/wielded.ts";
import type { WieldMovesDef } from "../../shared/content/defs.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { heldOf } from "../../shared/sim/heavy.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { CUT_JOINED, HEIGHT_HIGH, HEIGHT_LOW, HEIGHT_MIDDLE, POWER_HEIGHT_SHIFT, RECOVER_RECOIL, RECOVER_REEL, RECOVER_THROWN, wieldBits } from "../../shared/sim/wield.ts";
import { REX_MOVES, movesRegistry } from "./sword-moves.ts";

export const LEFT = 0, RIGHT = 1;
export const SIDES = [LEFT, RIGHT] as const;
/** A cut's power bit that says it began on the join tick of the cut before. */
export const JOINED = CUT_JOINED << POWER_HEIGHT_SHIFT;
/** The tick an act begins on in these poses, and the body's seed. */
export const START = 1000;
export const SEED = 7;
export const HEIGHTS = [HEIGHT_MIDDLE, HEIGHT_HIGH, HEIGHT_LOW] as const;

/** An act as a body has it and the clip that plays it: its power, the clip's name, and the tick of the act the clip's first frame is. */
export interface Played {
  readonly act: number;
  readonly power: number;
  readonly clip: RexSwordClip;
  readonly from: number;
  /** The tick the act is over by, or is looked at until, where that is not the clip's length past `from`. */
  readonly ticks?: number;
  /** Whether it comes in from the rest. */
  readonly fades: boolean;
}

/** Every act of the Rex's moves that a clip plays. The wound loop begins as the wind-up ends. */
export const PLAYED: readonly Played[] = [
  { act: ACT_SWING, power: 1, clip: "sword_slice_1", from: 0, fades: true },
  { act: ACT_SWING, power: 2, clip: "sword_slice_2", from: 0, fades: true },
  { act: ACT_SWING, power: 3, clip: "sword_finish", from: 0, fades: true },
  { act: ACT_SWING, power: 2 | JOINED, clip: "sword_slice_2", from: 0, fades: false },
  { act: ACT_SWING, power: 3 | JOINED, clip: "sword_finish", from: 0, fades: false },
  { act: ACT_DRAW, power: 0, clip: "sword_wind", from: 0, ticks: REX_SWORD.sword_wind.frames, fades: true },
  { act: ACT_DRAW, power: 0, clip: "sword_wound", from: REX_SWORD.sword_wind.frames, ticks: REX_SWORD.sword_wind.frames + 2 * REX_SWORD.sword_wound.frames, fades: false },
  { act: ACT_RELOAD, power: 0, clip: "sword_sweep", from: 0, fades: false },
  { act: ACT_EQUIP, power: 0, clip: "sword_toss", from: 0, fades: true },
  { act: ACT_HOLD, power: 0, clip: "sword_guard", from: 0, ticks: 2 * REX_SWORD.sword_guard.frames, fades: true },
  { act: ACT_COOL, power: RECOVER_RECOIL, clip: "sword_recoil", from: 0, fades: false },
  { act: ACT_COOL, power: RECOVER_REEL, clip: "sword_stagger", from: 0, fades: false },
  { act: ACT_COOL, power: RECOVER_THROWN, clip: "sword_stagger", from: 0, ticks: REX_MOVES.recover[RECOVER_THROWN].ticks, fades: false },
];

/** Whether an act ends with its blade out the other side. */
export const crosses = (p: Played): boolean => !!(REX_SWORD[p.clip] as SwordTiming).crosses;

export type SwordPose = ReturnType<typeof swordPose>;

export function swordPose(given: WieldMovesDef = REX_MOVES) {
  const reg = movesRegistry(given), kind = reg.index.get("core:rex")!, wield = reg.wield[kind]!, moves = wield.actions.wield!;
  const pack = parsePack(new Uint8Array(readFileSync("assets/source/core/creatures/rex/rex.snpk")));
  const rig = buildRigs(pack.header.rigs, pack.clips).get("core:rex")!, anim = speciesAnim(reg, kind, rig), held = heldOf(anim, wield.def)!;
  const made = new AnimState(), st = new AnimState(), pose = new Pose(rig.bones), want = new Pose(rig.bones), solved = new Solved(rig.bones);
  const jaw = rig.names.indexOf("jaw");
  const clipOf = (name: RexSwordClip, side: number): Clip => rig.clips.get(`${name}_${side ? "r" : "l"}`)!;
  const leanOf = (height: number): Lean | null => (height === HEIGHT_HIGH ? moves.sweep!.lean.high : height === HEIGHT_LOW ? moves.sweep!.lean.low : null);

  /**
   * The pose state of a wielder as it is sent: `act` begun on START (at rest it began nothing), with its blade's
   * `side` and its `power` in its look bits. The same object each call.
   */
  const wielder = (act: number, side: number, power = 0): AnimState => {
    made.grounded = true;
    made.setAction(act, HOLD_WIELD, START);
    made.pitch = wieldBits(side, power);
    st.unpack(made.pack(), 0);
    st.seed = SEED;
    return st;
  };

  /** The game's pose of `state` on `tick`: every bone's turn, then the root's place. */
  const drawn = (state: AnimState, tick: number, gait: Gait | null = null): number[] => {
    creaturePose(anim, state, tick, pose, gait);
    return [...pose.rot, ...pose.root];
  };

  /** The sword of `state` on `tick` in the Rex's own space, from the game's pose: its grip, then its axes. */
  const sword = (state: AnimState, tick: number): number[] => {
    const m = new Float64Array(12);
    creaturePose(anim, state, tick, pose);
    solve(rig, pose, solved);
    wieldNow(anim, state, tick, solved, held, m);
    return [...m];
  };

  /** Frame `frame` of a move's clip for `side` as wieldPose has it, leaned for `height`: the clip, the jaw's clamp and the lean. */
  const clipped = (name: RexSwordClip, side: number, frame: number, height: number = HEIGHT_MIDDLE): number[] => {
    wieldPose(anim, clipOf(name, side), frame, leanOf(height), leanWeight(REX_SWORD[name], frame), want, solved);
    return [...want.rot, ...want.root];
  };

  /** The sword on `frame` of a move's clip for `side`, from wieldPose and wieldIn with the clip's own flight. */
  const flown = (name: RexSwordClip, side: number, frame: number, height: number = HEIGHT_MIDDLE): number[] => {
    const m = new Float64Array(12);
    wieldPose(anim, clipOf(name, side), frame, leanOf(height), leanWeight(REX_SWORD[name], frame), want, solved);
    wieldIn(solved, held, side, (REX_SWORD[name] as SwordTiming).regrip ?? null, frame, m);
    return [...m];
  };

  /** Frame `frame` of `clip` alone: no clamp of the jaw and no lean. */
  const sampled = (clip: Clip, frame: number): number[] => {
    sampleClip(clip, frame, want);
    return [...want.rot, ...want.root];
  };

  /** Pose `p` gone the share `t` of the way to pose `q`, as a fade blends them. */
  const mixed = (p: readonly number[], q: readonly number[], t: number): number[] => {
    const a = new Pose(rig.bones), b = new Pose(rig.bones), n = rig.bones * 4;
    a.rot.set(p.slice(0, n));
    a.root.set(p.slice(n));
    b.rot.set(q.slice(0, n));
    b.root.set(q.slice(n));
    blendPose(a, a, b, t);
    return [...a.rot, ...a.root];
  };

  /** The jaw's turn in a pose from `drawn` or `clipped`. */
  const jawOf = (p: readonly number[]): number[] => p.slice(jaw * 4, jaw * 4 + 4);

  return { reg, rig, anim, wield, moves, held, jaw, clipOf, wielder, drawn, sword, clipped, flown, sampled, mixed, jawOf };
}

/** The share a fade has come by `u` of its way, as the pose eases it. */
export const eased = (u: number): number => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

/** The most any number of two poses differs, leaving out the bones in `but`. */
export function apart(p: readonly number[], q: readonly number[], but: ReadonlySet<number> = new Set()): number {
  let most = 0;
  for (let k = 0; k < p.length; k++) if (!but.has(k >> 2)) most = Math.max(most, Math.abs(p[k]! - q[k]!));
  return most;
}
