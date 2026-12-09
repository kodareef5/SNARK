// A wielder's drawn pose through a change the shared pose does not blend (planning/workstreams/greatsword.md, "Second
// pass: slices in play"): a cut that gives way to the spin, a spin begun from the right, a recoil from the middle of a
// cut, a sword let go from the right. The server's pose jumps there, and so do its hits. A client draws the body, and
// the sword in its jaws, going from what it was doing to what it does now over a few ticks. Only the drawing blends.
//
// A pose is all in its act, the tick the act began and its wield word. So what a body was doing is three numbers, and
// it can be posed on from there beside what it does now. Characters asks `pose` as it poses a creature that may wield;
// the pass that draws the swords asks `sword`.

import { Pose, blendPose } from "../../../shared/anim/clip.ts";
import { creaturePose, since, type CreatureAnim } from "../../../shared/anim/creature.ts";
import type { Gait } from "../../../shared/anim/gait.ts";
import { AnimState } from "../../../shared/anim/pose.ts";
import type { Rig } from "../../../shared/anim/rigs.ts";
import type { Solved } from "../../../shared/anim/skeleton.ts";
import { wieldIn, wieldNow, type Flight } from "../../../shared/anim/wielded.ts";
import { quatRotate } from "../../../shared/math/quat.ts";
import { PI, TAU, detAtan2, detCos, detSin } from "../../../shared/math/scalar.ts";
import { HOLD_WIELD } from "../../../shared/sim/creature-actions.ts";
import type { HeldLocal } from "../../../shared/sim/heavy.ts";

/** Ticks a jump is drawn over. */
export const FADE_TICKS = 5;
/** What counts as a jump: a bone turned this far, as 1 less the cosine of half its angle (6 degrees), or the hips moved this many metres. */
const TURNED = 0.0014, MOVED = 0.08;
/** Ticks since a body was last posed past which a change of its state is not a jump seen. */
const SEEN = 3;
/** Frames a body is kept with none of it posed. */
const KEPT = 600;

/** What a body's pose is made from besides the tick and how it moves. */
interface Key {
  action: number;
  start: number;
  word: number;
}

interface Body {
  /** What it was last posed as, and the tick. */
  readonly last: Key;
  tick: number;
  /** What it fades from, since tick `since`: none while that is negative. */
  readonly from: Key;
  since: number;
  frame: number;
}

const smooth = (u: number): number => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

/** Two poses for one rig, kept: what a body was doing, and what it does now on another tick. */
const scratch = new WeakMap<Rig, [Pose, Pose]>();
const old = new AnimState();
const base = new Float64Array(12), was = new Float64Array(12), axis = new Float64Array(6);

/** `st` as it would be had it kept doing `key`. */
function kept(st: AnimState, key: Key): AnimState {
  Object.assign(old, st);
  old.action = key.action;
  old.actionStart = key.start;
  old.pitch = key.word;
  return old;
}

/** The angle about its edge's axis and the place of the sword `m` against the sword on its left socket, `base`: four numbers into `out`. */
function against(m: Float64Array, out: Float64Array, at: number): void {
  // Its length lies in the plane of the socket's length and flat, turned by the angle (wieldIn).
  let angle = detAtan2(m[9]! * base[3]! + m[10]! * base[4]! + m[11]! * base[5]!, m[9]! * base[9]! + m[10]! * base[10]! + m[11]! * base[11]!);
  // Counted so that no way from one angle to another passes down through the lower jaw.
  if (angle > PI / 2) angle -= TAU;
  out[at] = angle;
  const dx = m[0]! - base[0]!, dy = m[1]! - base[1]!, dz = m[2]! - base[2]!;
  for (let k = 0; k < 3; k++) out[at + 1 + k] = dx * base[3 + k * 3]! + dy * base[4 + k * 3]! + dz * base[5 + k * 3]!;
}

const a = new Float64Array(4), b = new Float64Array(4);

export class WieldFade {
  /** For a test: fades begun since it was made. */
  begun = 0;
  private readonly bodies = new Map<number, Body>();
  private frame = 0;

  /** A new frame. */
  start(): void {
    const frame = ++this.frame;
    if ((frame & 255) === 0) for (const id of this.bodies.keys()) if (frame - this.bodies.get(id)!.frame > KEPT) this.bodies.delete(id);
  }

  /** Whether body `id` is in a fade: Characters then poses it every frame. */
  active(id: number): boolean {
    return (this.bodies.get(id)?.since ?? -1) >= 0;
  }

  /** How much of what body `id` does now is drawn at `tick`: 1 where it fades from nothing. */
  private share(body: Body | undefined, tick: number): number {
    if (!body || body.since < 0) return 1;
    const u = (tick - body.since) / FADE_TICKS;
    // A clock that went back, or a fade that is over.
    if (u < 0 || u >= 1) {
      body.since = -1;
      return 1;
    }
    return smooth(u);
  }

  /**
   * Creature `id` of a kind that wields is posed with `st` at `tick` into `pose`, with its legs by `gait`, facing `yaw`.
   * Where its state changed since it was last posed and its pose jumped for it, `pose` is blended from what it was
   * doing, posed on to this tick, over FADE_TICKS.
   */
  pose(id: number, anim: CreatureAnim, st: AnimState, tick: number, pose: Pose, gait: Gait | null, yaw: number, dragging: boolean): void {
    // At rest the start says nothing, and without its item the look bits are its look: neither changes its pose.
    const action = st.action, start = (action & 7) !== 0 ? st.actionStart : 0, word = action >>> 3 === HOLD_WIELD ? st.pitch & 63 : 0;
    let body = this.bodies.get(id);
    if (!body) {
      // Only a body that has held its item is kept.
      if (action >>> 3 !== HOLD_WIELD) return;
      this.bodies.set(id, (body = { last: { action, start, word }, tick, from: { action: 0, start: 0, word: 0 }, since: -1, frame: this.frame }));
    }
    body.frame = this.frame;
    const last = body.last, changed = last.action !== action || last.start !== start || last.word !== word;
    const rig = anim.rig;
    let poses = scratch.get(rig);
    if (!poses) scratch.set(rig, (poses = [new Pose(rig.bones), new Pose(rig.bones)]));
    const other = poses[0];
    if (changed && Math.abs(tick - body.tick) <= SEEN) {
      // The two are compared on the tick the change came on: an act's own first tick, or for a body come to rest the
      // tick it was last posed on. A frame late, an act that began where the last left off has moved on from it.
      const at = (action & 7) !== 0 ? tick - since(tick, start) : body.tick;
      creaturePose(anim, kept(st, last), at, other, gait, 1, yaw, dragging);
      creaturePose(anim, st, at, poses[1], gait, 1, yaw, dragging);
      if (jumped(poses[1], other)) {
        Object.assign(body.from, last);
        body.since = tick;
        this.begun++;
      }
    }
    last.action = action;
    last.start = start;
    last.word = word;
    body.tick = tick;
    const share = this.share(body, tick);
    if (share >= 1) return;
    creaturePose(anim, kept(st, body.from), tick, other, gait, 1, yaw, dragging);
    blendPose(pose, other, pose, share);
  }

  /**
   * The sword of creature `id`, posed with `st` at `tick` and drawn in `solved`, in its model space into `out`
   * (wieldNow). Through a fade it goes from where what the body was doing had it to where it is now: turned about its
   * edge's axis over the snout, and for a half turn carried as far clear of the snout as `over`, a re-grip, carries it.
   */
  sword(id: number, anim: CreatureAnim, st: AnimState, tick: number, solved: Solved, h: HeldLocal, over: Flight | null, out: Float64Array): void {
    wieldNow(anim, st, tick, solved, h, out);
    const body = this.bodies.get(id), share = this.share(body, tick);
    if (share >= 1 || body!.from.action >>> 3 !== HOLD_WIELD) return;
    const lift = over?.lift ?? 0, ahead = over?.ahead ?? 0;
    wieldNow(anim, kept(st, body!.from), tick, solved, h, was);
    wieldIn(solved, h, 0, null, 0, base);
    against(was, a, 0);
    against(out, b, 0);
    const turn = b[0]! - a[0]!, angle = a[0]! + turn * share, c = detCos(angle), s = detSin(angle);
    // A sword that turns over is carried up and ahead of the snout as a re-grip carries it.
    const clear = 4 * share * (1 - share) * Math.min(1, Math.abs(turn) / PI), bone = h.socket.bone * 4;
    quatRotate(solved.rot, bone, 0, 1, 0, axis, 0);
    quatRotate(solved.rot, bone, 0, 0, 1, axis, 3);
    for (let k = 0; k < 3; k++) {
      const x = base[3 + k]!, y = base[6 + k]!, z = base[9 + k]!;
      out[k] = base[k]! + x * (a[1]! + (b[1]! - a[1]!) * share) + y * (a[2]! + (b[2]! - a[2]!) * share) + z * (a[3]! + (b[3]! - a[3]!) * share) + clear * (axis[k]! * lift + axis[3 + k]! * ahead);
      out[3 + k] = x * c - z * s;
      out[6 + k] = y;
      out[9 + k] = z * c + x * s;
    }
  }
}

/** Whether pose `p` is far enough from `q` to be seen to jump. */
function jumped(p: Pose, q: Pose): boolean {
  if (Math.hypot(p.root[0]! - q.root[0]!, p.root[1]! - q.root[1]!, p.root[2]! - q.root[2]!) > MOVED) return true;
  const u = p.rot, v = q.rot;
  for (let i = 0; i < u.length; i += 4) {
    if (1 - Math.abs(u[i]! * v[i]! + u[i + 1]! * v[i + 1]! + u[i + 2]! * v[i + 2]! + u[i + 3]! * v[i + 3]!) > TURNED) return true;
  }
  return false;
}
