// The ragdolls' code (ragdoll-late.ts: client/core/ragdoll.ts and the view of the own body down, view/fallen.ts) comes
// after the first frame. It is asked for on the scene's second frame, or at once when a body lies dead or knocked down in
// view or the own body is down. Until it comes a creature's body lies still in the pose its death ends in, a survivor down
// is drawn toppled and held lying as one whose fall's checkpoint has not come, and the eye of the own body down sits low
// over its place. Once it comes it meets every body as one come upon later: it lays each from the server's checkpoint and
// steps it to the present in bounded slices, so the bodies lie as the server has them.

import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { bodyFalls, corpseSize, deathOf, diedAloft, limpPose, wireX, wireY, wireYaw } from "../../shared/anim/corpse-pose.ts";
import type { Fall } from "../../shared/anim/corpse.ts";
import type { CreatureAnim } from "../../shared/anim/creature.ts";
import type { Gait } from "../../shared/anim/gait.ts";
import { CUE_DEAD, CUE_DECAY_SHIFT, CUE_DOWN, CUE_OUT } from "../../shared/anim/pose.ts";
import { packLie, REACT_FALL } from "../../shared/anim/reactions.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { handleIndex, makeHandle } from "../../shared/ids.ts";
import type { CorpseMotion } from "../../shared/net/corpse.ts";
import { MF_DOWN } from "../../shared/sim/character.ts";
import type { Solid } from "../../shared/sim/vehicle-movers.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import type { AppFrame, FramePart } from "./frame.ts";
import type { RemoteSample } from "./session.ts";

export interface CarriedBody {
  x: number; y: number; z: number;
  clock: number;
  fall: Fall | null;
  /**
   * Where its root is drawn between physics ticks: the place it was sent for this frame, which is what the server
   * judges a shot against, or without one its whole-tick place carried with what it lies on.
   */
  drawn?: Float64Array;
}

export interface Corpse extends CarriedBody {
  readonly kind: number;
  readonly id: number;
  /** Slot and generation, for sparse physical checkpoints and reuse invalidation. */
  readonly handle: number;
  /**
   * Where it went limp, as the wire has it, or while it falls where it was last sampled; its yaw in radians and its size,
   * and the six colours of its regions.
   */
  x: number;
  y: number;
  z: number;
  readonly yaw: number;
  /** Vehicle salvage with full attitude is rigid and retains its replicated full attitude, including inversion. */
  readonly rigid: boolean;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  readonly size: number;
  readonly colors: Uint8Array;
  /** The whole tick its death clip starts at. */
  readonly born: number;
  /** This client saw it die, and plays its death clip. */
  readonly watched: boolean;
  /** It died knocked out, and goes limp as it lay. */
  readonly lying: boolean;
  /** It died in its own flight, and plays its death in the air. */
  readonly air: boolean;
  /** Ordinary descent or sinking, as replicated. Landed is the first observed support tick, including a launched ragdoll. */
  falling: boolean;
  landed: number;
  /** The supporting face of a watched, launched ragdoll. Its first coordinate is NaN until contact. */
  impact?: Float64Array;
  /** Its decay stage as sent, 0 fresh to STAGE_WORST. */
  decay: number;
  /** Its last pose alive, for a death this client saw. */
  readonly alive: Pose | null;
  /** It has gone limp. Its fall, null for a rig without a ragdoll, and the whole tick the fall has been stepped to. */
  limp: boolean;
  fall: Fall | null;
  clock: number;
  /** Come upon and still being laid to rest. */
  settling: boolean;
  /** Total fast-forward work for an ordinary first-seen body; any remainder advances at the render clock. */
  settledTicks: number;
  /** The pose to draw, solved, about (x, y, z). */
  readonly solved: Solved;
  /** The update that last saw its entity, and its row in that update's sample. */
  seen: number;
  row: number;
  motionRevision: number;
  motionTick: number;
}

/** The render tick for an authored death impact. A launched ragdoll bypasses the collapse clip. */
export function corpseDownAt(c: Corpse, clipSeconds: number): number {
  if (c.falling) return Infinity;
  if (c.motionRevision) return c.landed || Infinity;
  return Math.max(c.landed, c.born + clipSeconds * TICK_RATE);
}

/** A survivor knocked down (CUE_DOWN), lying as its ragdoll, and for RISE_BLEND ticks after it gets up; or a survivor's body (CUE_DEAD). */
export interface HumanFall extends CarriedBody {
  readonly creature?: CreatureAnim | null;
  readonly dead?: boolean;
  size?: number;
  handle: number;
  /** Null until its checkpoint comes, and once it has risen. */
  fall: Fall | null;
  /** The whole tick the fall has been stepped to. */
  clock: number;
  motionRevision: number;
  motionTick: number;
  /** Checkpoints up to this tick are of an earlier fall. */
  spent: number;
  /** Where its pose is about, as the wire has it, and its facing in radians. */
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Its pose, solved on HUMAN's rest, about (x, y, z) facing `yaw`. */
  readonly solved: Solved;
  /** Lying. Once up, the render tick it got up at, and how far it has risen, 0 to 1. */
  down: boolean;
  /** The render tick it was first seen down this fall. */
  downAt: number;
  upAt: number;
  risen: number;
  seen: number;
}

/** A body first seen, as the wire has it at row `i`: at (x, y, z), falling or lying, with its last pose `alive` for one seen dying. */
export function corpseOf(r: RemoteSample, i: number, tick: number, x: number, y: number, z: number, falling: boolean, alive: Pose | null, bones: number): Corpse {
  return {
    kind: r.kind[i]!,
    id: r.id[i]!,
    handle: makeHandle(r.id[i]!, r.gen[i]!),
    x, y, z,
    yaw: wireYaw(r.yaw[i]!),
    rigid: r.vehicleRotorcraft[i] !== 0 || r.vehicleBoat[i] !== 0,
    qx: r.vehicleQx[i]!, qy: r.vehicleQy[i]!, qz: r.vehicleQz[i]!, qw: r.vehicleQw[i]!,
    size: corpseSize(r.span[i]!),
    colors: r.colors.slice(i * 6, i * 6 + 6),
    born: Math.floor(tick),
    watched: alive !== null,
    lying: (r.cue[i]! & CUE_OUT) !== 0,
    air: diedAloft(r.cue[i]!),
    falling,
    landed: 0,
    decay: 0,
    alive,
    limp: false,
    fall: null,
    clock: 0,
    settling: false,
    settledTicks: 0,
    solved: new Solved(bones),
    seen: 0,
    row: -1,
    motionRevision: 0,
    motionTick: -1,
  };
}

const scratchPose: Pose[] = [];
const scratchSolved: Solved[] = [];

/** Poses a body still as it lies: rigid at rest, else as its death clip ends, or without one or knocked out as it lay. */
export function lieStill(m: CreatureAnim, c: Corpse): void {
  const rig = m.rig, pose = (scratchPose[rig.bones] ??= new Pose(rig.bones));
  if (c.rigid) { pose.rest(); solve(rig, pose, c.solved); return; }
  const clip = deathOf(m, c.air);
  if (clip && !c.lying) {
    sampleClip(clip, clip.frames - 1, pose);
    solve(rig, pose, c.solved);
  } else limpPose(m, c.lying, c.air, c.solved, (scratchSolved[rig.bones] ??= new Solved(rig.bones)));
}

/** Ticks into a stand-in topple at which it is held lying until the fall it stands in for comes. */
export const WAIT_LYING = 40;

/** The topple begun at render tick `downAt` and held lying, drawn at `tick` against `facing` (LIE_FACINGS to a turn). */
export function heldTopple(downAt: number, tick: number, facing: number): number {
  const age = Math.min(Math.max(0, tick - downAt), WAIT_LYING);
  return packLie(REACT_FALL, Math.floor(tick - age), false, 0, facing);
}

/** What the scene asks of the dead and the knocked down, with their code or before it. */
export interface Bodies {
  readonly list: readonly Corpse[];
  readonly needsCheckpoint: ReadonlySet<number>;
  readonly humans: {
    /** The fall to draw entity `id` by, lying or getting up, or undefined to draw it as it moves. */
    of(id: number): HumanFall | undefined;
    /** For a body down whose fall has not come, the reaction it is drawn with meanwhile; 0 for any other. */
    waiting(id: number, tick: number, facing?: number): number;
  };
  update(remote: RemoteSample, world: CollisionWorld, cx: number, cz: number, gaits: ReadonlyMap<number, Gait>, motions?: ReadonlyMap<number, CorpseMotion>, own?: number, ownDown?: boolean): void;
}

type Mortal = readonly (CreatureAnim | null)[];
type MakeBodies = (mortal: Mortal, survivor: (kind: number) => boolean, solid: (kind: number) => Solid | null) => Bodies;

/** The ragdolls' code, once it has come: the bodies, and the view of the own body down. */
export const RAGDOLL_CODE: { make: MakeBodies | null; view: (() => FramePart) | null } = { make: null, view: null };

let asked: Promise<unknown> | null = null;

/** The ragdolls' code, fetched once. A fetch that fails may be asked again. */
export function askRagdoll(): Promise<unknown> {
  return (asked ??= import("./ragdoll-late.ts").catch((e: unknown) => {
    asked = null;
    throw e;
  }));
}

const quiet = (): void => {};

/** The scene's bodies: the real ones if their code has come, else stand-ins until it does. */
export function bodiesFor(mortal: Mortal, survivor: (kind: number) => boolean, solid: (kind: number) => Solid | null): Bodies {
  return RAGDOLL_CODE.make?.(mortal, survivor, solid) ?? new StandInBodies(mortal, survivor, solid);
}

/** Bodies drawn still until the ragdolls' code comes. */
export class StandInBodies implements Bodies {
  readonly list: Corpse[] = [];
  readonly needsCheckpoint: ReadonlySet<number> = new Set();
  readonly humans = this;
  private readonly byId = new Map<number, Corpse>();
  /** Survivors down by id: the render tick each was first seen down, and the update that last saw it. */
  private readonly down = new Map<number, { at: number; seen: number }>();
  private updates = 0;

  private readonly mortal: Mortal;
  private readonly survivor: (kind: number) => boolean;
  private readonly solid: (kind: number) => Solid | null;

  constructor(mortal: Mortal, survivor: (kind: number) => boolean, solid: (kind: number) => Solid | null) {
    this.mortal = mortal;
    this.survivor = survivor;
    this.solid = solid;
  }

  /** The real bodies, once their code has come; null before. */
  come(): Bodies | null {
    return RAGDOLL_CODE.make?.(this.mortal, this.survivor, this.solid) ?? null;
  }

  of(): HumanFall | undefined {
    return undefined;
  }

  waiting(id: number, tick: number, facing = 0): number {
    const d = this.down.get(id);
    return d ? heldTopple(d.at, tick, facing) : 0;
  }

  update(remote: RemoteSample, _world: CollisionWorld, _cx: number, _cz: number, _gaits: ReadonlyMap<number, Gait>, _motions?: ReadonlyMap<number, CorpseMotion>, own = 0, ownDown = false): void {
    const tick = remote.tick, seen = ++this.updates;
    // The first frame is drawn before this one: past it, the code is asked for whether or not anything lies in view.
    let wanted = seen > 1;
    for (let i = 0; i < remote.count; i++) {
      const kind = remote.kind[i]!, cue = remote.cue[i]!, id = remote.id[i]!;
      if (this.survivor(kind)) {
        if ((cue & (CUE_DOWN | CUE_DEAD)) !== 0) { this.lies(id, tick, seen); wanted = true; }
        continue;
      }
      const m = this.mortal[kind];
      if (!m || (cue & CUE_DEAD) === 0) continue;
      wanted = true;
      let c = this.byId.get(id);
      if (c && (c.handle !== makeHandle(id, remote.gen[i]!) || c.kind !== kind)) { this.forget(c); c = undefined; }
      // As Corpses has it: one falling where the sample has it, one lying as the wire carries it.
      const falling = bodyFalls(remote.anim[i]!), x = remote.x[i]!, y = remote.y[i]!, z = remote.z[i]!;
      if (!c) {
        const body = m.atSize(corpseSize(remote.span[i]!));
        c = corpseOf(remote, i, tick, x, y, z, falling, null, body.rig.bones);
        lieStill(body, c);
        this.byId.set(id, c);
        this.list.push(c);
      }
      c.falling = falling;
      c.x = falling ? x : wireX(x); c.y = falling ? y : wireY(y); c.z = falling ? z : wireX(z);
      if (c.rigid) { c.qx = remote.vehicleQx[i]!; c.qy = remote.vehicleQy[i]!; c.qz = remote.vehicleQz[i]!; c.qw = remote.vehicleQw[i]!; }
      c.row = i;
      c.seen = seen;
      c.decay = (cue >>> CUE_DECAY_SHIFT) & 3;
    }
    if (own !== 0 && ownDown) { this.lies(handleIndex(own), tick, seen); wanted = true; }
    for (let k = this.list.length - 1; k >= 0; k--) if (this.list[k]!.seen !== seen) this.forget(this.list[k]!);
    for (const [id, d] of this.down) if (d.seen !== seen) this.down.delete(id);
    if (wanted) askRagdoll().catch(quiet);
  }

  private lies(id: number, tick: number, seen: number): void {
    const d = this.down.get(id);
    if (d) d.seen = seen;
    else this.down.set(id, { at: tick, seen });
  }

  private forget(c: Corpse): void {
    this.byId.delete(c.id);
    this.list.splice(this.list.indexOf(c), 1);
  }
}

/** What the view hands the camera and the HUD each frame. */
export interface FallenShown {
  /** The camera's pivot is (x, y, z): the ragdoll's eye from the eye, its hips from behind. */
  on: boolean;
  x: number;
  y: number;
  z: number;
  roll: number;
  /** The red edge's strength and how far in it reaches, as shares of half the screen, and the black over all; each 0 to 1. */
  red: number;
  reach: number;
  black: number;
}

export function fallenShown(): FallenShown {
  return { on: false, x: 0, y: 0, z: 0, roll: 0, red: 0, reach: 0, black: 0 };
}

/** The red edge of a body lying knocked down. */
export const DOWN_RED = 0.45;
export const DOWN_REACH = 0.22;
/** Metres above the own body's place the eye sits while it lies down before its view's code has come. */
const LYING_EYE = 0.3;

/** The view of the own body down (view/fallen.ts) once its code has come; before it, a low eye over the body lying down. */
export class FallenPart implements FramePart {
  private late: FramePart | null = null;

  step(f: AppFrame): void {
    if (this.late) return this.late.step(f);
    const make = RAGDOLL_CODE.view;
    if (make) return (this.late = make()).step(f);
    const out = f.fallen;
    out.on = false; out.red = out.reach = out.black = out.roll = 0;
    f.scene.headless = -1;
    if (!f.alive || f.riding || (f.session.own.mflags & MF_DOWN) === 0) return;
    askRagdoll().catch(quiet);
    out.on = true;
    out.x = f.bx; out.y = f.by + LYING_EYE; out.z = f.bz;
    out.red = DOWN_RED; out.reach = DOWN_REACH;
  }
}
