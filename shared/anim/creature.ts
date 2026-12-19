// A creature's pose from the same packed state a survivor has and from its cues (shared/anim/pose.ts), on the clips its
// asset names for what it does (RIG_CLIPS). The arithmetic is exactly rounded, so the server's hit capsules and every
// client's drawing use the same pose. Nothing accumulates: a cue carries the tick it began, and an idle's variant is
// chosen by the tick and the body's seed.
//
// What it does throughout (lies knocked out, floats, falls, or stands and moves on its gaits) is played by the tick. A
// one-shot that begins at a cue's tick (going down, getting up, a startle, a landing) plays over that, and its strike over
// all of it but lying. Each one-shot fades in from what played before it and out into what plays after, over FADE ticks.
// Last, a layer clip (a flinch, a gulp) turns its bones further, each in its own frame.
//
// A creature in its own flight (MODE_FLYER) with clips to fly by hovers, flaps, glides and dives by its speed, its climb
// and its look, all played by the tick, its body pitched with its look and rolled into its turns about its middle, so
// its hit zones follow its wings. A take-off and a landing hand it between the ground and the air, a barrel roll turns it
// over, it bites with its neck and head, and its feet take hold of what it carries.

import { LAYER_SHELL, SHELL_ACTION, SHELL_SPECIES, SHELL_TICKS, shellFrame } from "./shell.ts";
import type { CreatureGroundActions, SpeciesDef } from "../content/defs.ts";
import type { Registry } from "../content/registry.ts";
import { DOG_TRICK_ACT, DOG_TRICK_CLIPS, DOG_TRICK_MIRROR, PITBULL_BODY, PITBULL_PUP, pitbullForm } from "../pitbull.ts";
import { grayzerLock, lockGrayzer } from "./grayzer.ts";
import { TICK_RATE } from "../coords.ts";
import { PI, TAU, detAtan2, detCos, detSin } from "../math/scalar.ts";
import { quatAxis, quatMul, quatMulConj, quatNlerp, quatRotate, quatUnrotate } from "../math/quat.ts";
import { MODE_FLYER, MODE_SWIM, MODE_WALK } from "../sim/character.ts";
import { DIG_TICKS } from "../sim/burrow.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_RELOAD, ACT_SWING, HOLD_CARRY } from "../sim/weapon.ts";
import { HOLD_WIELD } from "../sim/creature-actions.ts";
import { blendPose, sampleClip, type Clip, type Pose } from "./clip.ts";
import { footStart, gaitClip, gaitShares, playGaits, tickPhase, type Gait, type GaitClip } from "./gait.ts";
import { HUMAN, type Socket } from "./human.ts";
import { Carriage } from "./carriage.ts";
import { AnimState, BANK_STEPS, CLIMB_DIVE, CLIMB_DOWN, CUE_LAND, CUE_ROLL, CUE_ROAR, CUE_STARTLE, CUE_TAKEOFF, CUE_TORPOR, FLY_SPEED_STEP, LAYER_COLLECT, LAYER_EAT, LAYER_FLINCH, PITCH_STEPS, SPEED_STEP, TURN_STEPS, backward, turnOf } from "./pose.ts";
import { GROUND_GAITS, type Rig, type RigClip } from "./rigs.ts";
import { boneToModel, rayZones, solve, zoneHit, type Solved } from "./skeleton.ts";
import { conformCreature, groundSpeedScale } from "./ground-conform.ts";
import { nothingBuilt, wallDepth, wallOut, type CollisionWorld } from "../world/collide.ts";

/** Below this speed, in metres per second, a walk with no stride is blended with the idle so that starting off is not a jump. */
const EASE_IN = 1.2;
/** Ticks over which a one-shot comes in from what played before it, and goes out into what plays after. */
export const FADE = 6;
/** Ticks a species with no clip to get up by takes to rise from lying. */
const GET_UP = 30;
/** A turn on the spot is a quarter turn to its left, its body turning as a smooth step over the clip. */
const QUARTER = PI / 2;
/** Metres a second at which its fly and its fly_fast play alone, where its asset gives neither a stride. */
const FLY_AT = 6;
const FAST_AT = 16;
const DEGREE = PI / 180;
/** Its look below level, over which it comes from flapping into the glide, and from the glide into the dive. */
const GLIDE_FROM = 3 * DEGREE;
const GLIDE_TO = 20 * DEGREE;
const DIVE_FROM = 30 * DEGREE;
const DIVE_TO = 60 * DEGREE;
/** Going down without looking down it sinks on its wings as it hovers, up to SINK_MOST metres a second, and none from SINK_NONE. */
const SINK_MOST = 12;
const SINK_NONE = 16;
/** The most its body pitches up and down with its look. */
const PITCH_UP = 60 * DEGREE;
const PITCH_DOWN = 80 * DEGREE;
/** The most its body rolls into a turn, at its greatest bank, and the share of that its head rolls back, as a bird's keeps level. */
const BANK_MOST = 60 * DEGREE;
const HEAD_LEVEL = 0.6;
/** A barrel roll without a clip of its own: one turn over this many ticks. */
const ROLL_TICKS = 30;
/** Ticks over which a flyer's landing comes in from its flight, its legs swinging forward to the ground. */
const LAND_FADE = 2 * FADE;
/** Seconds over which a client's drawing of a flyer comes most of the way to the shares and roll its state says. */
const SHARE_EASE = 0.15;
/** Which contact map actually drives the submitted feet. Zero also suppresses legacy cadence. */
export const FOOTFALL_NONE = 0;
export const FOOTFALL_FORWARD = 1, FOOTFALL_REVERSE = 2, FOOTFALL_CHARGE = 3;
export interface FootfallGait { readonly phase: number; readonly speed: number; readonly domain: number; }
const single: GaitClip[] = [];
const q = new Float64Array(4);
const r = new Float64Array(4);
const v = new Float64Array(3);

/** What one species plays on its rig: the clip of each name in RIG_CLIPS, its idles, and its gaits at its speeds. */
export class CreatureAnim<C extends CreatureGroundActions = CreatureGroundActions> {
  readonly rig: Rig;
  puppy: CreatureAnim | null = null;

  atSize(size: number): CreatureAnim {
    return pitbullForm<CreatureAnim>(this, this.puppy, size);
  }

  trickClip(hold: number): Clip | null {
    const clip = this.tricks[hold & ~DOG_TRICK_MIRROR];
    return clip && (hold & DOG_TRICK_MIRROR) ? mirrored(clip, this.rig) : clip ?? null;
  }

  /** Metres a second from which it runs. */
  readonly runAt: number;
  readonly idle: Clip | null;
  readonly sit: Clip | null;
  readonly tricks: readonly (Clip | null)[];
  readonly walk: Clip | null;
  readonly run: Clip | null;
  readonly attack: Clip | null;
  readonly swim: Clip | null;
  readonly swimIdle: Clip | null;
  /** Awake water reactions preserve the breathing pose; ground reactions never replace the swimming neck. */
  readonly startledSwim: Clip | null;
  readonly landSwim: Clip | null;
  readonly torporOutSwim: Clip | null;
  readonly jump: Clip | null;
  readonly fall: Clip | null;
  readonly land: Clip | null;
  readonly turn: Clip | null;
  /** The turn mirrored, to turn to its right. */
  readonly turnRight: Clip | null;
  /** Left and right whole-body quarter turns, sampled by the heading of the feet. */
  readonly heavyTurns: readonly [Clip, Clip] | null;
  /** Left and right cornering cycles in the same order and contact phase as the straight gaits. */
  readonly cornerGaits: readonly [readonly GaitClip[], readonly GaitClip[]] | null;
  readonly startled: Clip | null;
  readonly call: Clip | null;
  readonly flinch: Clip | null;
  readonly retract: Clip | null;
  readonly torporIn: Clip | null;
  readonly torporIdle: Clip | null;
  readonly torporEat: Clip | null;
  readonly torporOut: Clip | null;
  readonly death: Clip | null;
  /** In a survivor's arms, and hanging from a creature that carries it. */
  readonly held: Clip | null;
  readonly carried: Clip | null;
  /** Its hold_point socket as it is held, in its model space: where a survivor's palms take it. Null without the socket. */
  readonly holdAt: Float64Array | null;
  /**
   * Its idle's variants, the clips named "idle_" and a word, and its call. In each `slot` ticks of standing, from a whole
   * turn of its idle, one of them may play.
   */
  readonly idles: readonly Clip[];
  readonly slot: number;
  /** By idle: 1 for one it does not play with a rider on it (SoarDef.bare). */
  readonly bare: Uint8Array;
  /** Its walk, run and swim as gaits, where its asset gives each a stride; a swim without one plays at its own rate at the swim speed. */
  readonly walkGait: GaitClip | null;
  readonly backupGaits: readonly GaitClip[] | null;
  readonly runGait: GaitClip | null;
  readonly swimGait: GaitClip | null;
  readonly swimGaits: readonly GaitClip[];
  readonly swimTurn: Clip | null;
  readonly swimTurnRight: Clip | null;
  readonly swimAscend: Clip | null;
  readonly swimDescend: Clip | null;
  /** Its strided ground loops, slowest first. A walk or run played by time keeps the legacy gait switch. */
  readonly gaits: readonly GaitClip[];
  readonly quadruped: readonly GaitClip[] | null;
  /** The bones a flinch, a gulp and a bite turn: of those each clip turns, the ones above its legs. */
  readonly flinchBones: Uint8Array;
  readonly beam: Clip | null;
  readonly beamBones: Uint8Array;
  readonly eatBones: Uint8Array;
  readonly biteBones: Uint8Array;
  /** Radians a second at which its turn plays at its own rate. */
  readonly spinAt: number;
  /** Its planted legs' bones and those that carry them from its root: a turn clip leaves them to the planter. */
  readonly plantBones: Uint8Array;
  /** Its flight's: taking off, hovering, flying, flying fast, gliding, diving, the barrel roll, limp in the air when knocked out, and dying in the air. */
  readonly takeOff: Clip | null;
  readonly hover: Clip | null;
  readonly fly: Clip | null;
  readonly flyFast: Clip | null;
  readonly glide: Clip | null;
  readonly dive: Clip | null;
  readonly roll: Clip | null;
  readonly torporFall: Clip | null;
  readonly deathAir: Clip | null;
  /** Layers: the bite in the air on its neck and head; its feet taking hold, holding and letting go. */
  readonly attackAir: Clip | null;
  readonly grab: Clip | null;
  readonly carry: Clip | null;
  readonly release: Clip | null;
  readonly airBiteBones: Uint8Array;
  readonly grabBones: Uint8Array;
  readonly carryBones: Uint8Array;
  readonly releaseBones: Uint8Array;
  /** Whether it flies on clips of its own, a hover or a fly. Without them it falls on its fall clip while it flies. */
  readonly flies: boolean;
  /** Ticks of one wing beat. Its hover and fly share it, each a beat a turn, so they blend with the wings together. */
  readonly beat: number;
  /** Metres a second at which its fly and fly_fast play alone: each one's stride over its length, as a gait's. */
  readonly flyAt: number;
  readonly fastAt: number;
  /** Where its body turns about in flight, in its model space: the middle of its joints at rest. */
  readonly pivot: Float64Array;
  /** The bone of its `head` socket, which it keeps nearer level in a bank, or -1. */
  readonly head: number;
  /** Its neck and head: that bone, those below it, and those above it up to where the body branches. */
  readonly neck: Uint8Array;

  readonly combat: C | null;
  readonly stones: number;
  /** Its attacks while it holds an item in its jaws (SpeciesDef.wields), and the layer that closes its jaw on the grip. */
  wield: CreatureGroundActions | null = null;
  wieldHold: Clip | null = null;
  wieldBones: Uint8Array = new Uint8Array(0);
  /** Whether it goes only forward or backward, its direction bits carrying its turn (TURN_STEPS); then its carriage in a turn. */
  readonly turns: boolean;
  readonly aquatic: boolean;
  /** How far its root drops when beached: the shark's clips float it, the anglerfish's idle lies on the ground. */
  readonly beachedDrop: number;
  readonly carriage: Carriage | null;
  readonly modeBones: Uint8Array;
  readonly primaryBones: Uint8Array | null;
  readonly secondaryBones: Uint8Array | null;
  readonly chargeGait: GaitClip | null;
  /** Nonidentity layer rotations on a foot or its ancestors/descendants, compiled once. */
  readonly footLayers: ReadonlyMap<Clip, Uint8Array>;

  constructor(rig: Rig, runAt: number, swimSpeed: number, combat: C | null = null, turns = false, aquatic = false) {
    this.combat = combat;
    this.stones = combat?.burrow ? rig.names.indexOf("stones") * 4 : -1;
    this.turns = turns;
    this.aquatic = aquatic;
    this.beachedDrop = rig.id === "core:great_white_shark" ? .86 : 0;
    this.modeBones = Uint8Array.from({ length: rig.bones }, (_, i) => i);
    const mask = (names: readonly string[] | undefined): Uint8Array | null => names ? Uint8Array.from(names.map(n => rig.names.indexOf(n)).filter(n => n >= 0)) : null;
    this.primaryBones = mask(combat?.primary?.bones);
    this.secondaryBones = mask(combat?.secondary?.bones);
    this.rig = rig;
    this.runAt = runAt;
    const named = (name: RigClip): Clip | null => rig.clips.get(name) ?? null;
    this.idle = named("idle");
    const canine = rig.id === PITBULL_BODY || rig.id === PITBULL_PUP;
    this.sit = canine ? rig.clips.get("sit") ?? null : null;
    this.tricks = canine ? DOG_TRICK_CLIPS.map(name => {
      const clip = named(name);
      // The last five ages of the tick byte represent samples just before the act.
      return clip && !clip.loop && clip.frames - 1 + FADE <= 251 ? clip : null;
    }) : [];
    this.walk = named("walk");
    this.run = named("run");
    this.attack = named("attack");
    this.swim = named("swim");
    this.swimIdle = named("swim_idle");
    this.startledSwim = named("startled_swim");
    this.landSwim = named("land_swim");
    this.torporOutSwim = named("torpor_out_swim");
    this.jump = named("jump");
    this.fall = named("fall");
    this.land = named("land");
    this.turn = named("turn");
    this.turnRight = this.turn ? mirrored(this.turn, rig) : null;
    const heavy = turns && this.turn ? named("turn_heavy") : null;
    this.heavyTurns = heavy ? [heavy, mirrored(heavy, rig)] : null;
    this.startled = named("startled");
    this.flinch = named("flinch");
    this.retract = rig.id === SHELL_SPECIES ? rig.clips.get("retract") ?? null : null;
    this.torporIn = named("torpor_in");
    this.torporIdle = named("torpor_idle");
    this.torporEat = canine ? rig.clips.get("fetch") ?? null : named("torpor_eat");
    this.torporOut = named("torpor_out");
    this.death = named("death");
    this.held = named("held");
    this.carried = named("carried");
    const idles = [...rig.clips.keys()].filter((n) => /^idle_\w+$/.test(n)).sort().map((n) => rig.clips.get(n)!);
    this.call = named("call");
    const idleAction = canine ? rig.clips.get("sniff") : this.call;
    if (idleAction) idles.push(idleAction);
    this.idles = this.idle ? idles : [];
    this.bare = Uint8Array.from(this.idles, (c) => (combat?.soar?.bare?.some((n) => rig.clips.get(n) === c) ? 1 : 0));
    const longest = Math.max(0, ...this.idles.map((c) => c.frames - 1 + FADE));
    this.slot = this.idle ? this.idle.frames * Math.max(1, Math.ceil(longest / this.idle.frames)) : 1;
    const gait = (clip: Clip | null, name: RigClip): GaitClip | null => {
      const stride = rig.strides.get(name);
      return clip && clip.loop && stride !== undefined ? gaitClip(clip, stride, rig.feet.length > 0 ? footStart(rig, clip, rig.feet[0]!, rig.a, rig.solved) : 0, rig.footfalls.get(name) ?? null, rig.gaitSpeeds?.[name]) : null;
    };
    this.walkGait = gait(this.walk, "walk");
    const backup = gait(named("backup"), "backup");
    this.backupGaits = backup ? [backup] : null;
    this.runGait = gait(this.run, "run");
    this.chargeGait = gait(named("charge"), "charge");
    const moving = [this.walkGait, this.runGait, gait(named("walk_fast"), "walk_fast"),
      gait(named("trot"), "trot"), gait(named("canter"), "canter")];
    this.gaits = this.walk && !this.walkGait || this.run && !this.runGait
      ? [] : moving.filter(g => g !== null).sort((p, r) => p.speed - r.speed);
    const quad = named("quad_idle") && this.gaits.map(g => g === this.walkGait ? named("quad_walk") : g === this.runGait ? named("quad_run") : null);
    this.quadruped = quad && quad.length && quad.every((clip, i) => clip?.loop && clip.frames === this.gaits[i]!.clip.frames)
      ? this.gaits.map((g, i) => ({ ...g, clip: quad[i]! })) : null;
    const corners = this.gaits.map(g => g === this.walkGait ? named("walk_turn") : g === this.runGait ? named("run_turn") : null);
    this.cornerGaits = turns && corners.length > 0 && corners.every((c, i) => c?.loop && c.frames === this.gaits[i]!.clip.frames)
      ? [this.gaits.map((g, i) => ({ ...g, clip: corners[i]! })),
         this.gaits.map((g, i) => ({ ...g, start: g.start + .5, clip: mirrored(corners[i]!, rig) }))]
      : null;
    // Walk speed is two thirds of the threshold in Registry.runAt.
    // A body that only swims never walks, so it has no carriage.
    this.carriage = turns && !aquatic && !this.cornerGaits && rig.sections.head >= 0 ? new Carriage(rig, (runAt * 2) / 3) : null;
    const swum = this.swim && this.swim.loop ? (rig.strides.get("swim") ?? (swimSpeed * this.swim.frames) / TICK_RATE) : 0;
    this.swimGait = swum > 0 ? gaitClip(this.swim!, swum, 0) : null;
    const sprint = gait(named("swim_sprint"), "swim_sprint");
    const surge = gait(named("swim_surge"), "swim_surge");
    this.swimGaits = this.swimGait ? [this.swimGait, ...(sprint ? [sprint] : []), ...(surge ? [surge] : [])] : [];
    this.swimTurn = swimControl(this.swim, named("swim_turn"), rig.b);
    this.swimTurnRight = this.swimTurn ? mirrored(this.swimTurn, rig) : null;
    this.swimAscend = swimControl(this.swim, named("swim_ascend"), rig.b);
    this.swimDescend = swimControl(this.swim, named("swim_descend"), rig.b);
    const legs = legBones(rig);
    const chains = new Uint8Array(rig.bones);
    for (const foot of rig.feet) for (let b = foot; b >= 0; b = rig.parent[b]!) chains[b] = 1;
    for (let b = 1; b < rig.bones; b++) if (legs[b]) chains[b] = 1;
    const excluded = Uint8Array.from(chains, on => 1 - on);
    const layers = new Map<Clip, Uint8Array>();
    const inspectLayer = (name: string | undefined) => {
      const clip = name ? rig.clips.get(name) : null;
      if (clip && !layers.has(clip)) layers.set(clip, turnedBones(clip, excluded));
    };
    inspectLayer("flinch"); inspectLayer("torpor_eat");
    if (this.primaryBones) { inspectLayer(combat?.primary?.clip); inspectLayer(combat?.primary?.alternateClip); }
    if (this.secondaryBones) { inspectLayer(combat?.secondary?.clip); inspectLayer("impale_hold"); inspectLayer("impale_out"); }
    for (const mode of combat?.modes ?? []) inspectLayer(mode.clip);
    this.footLayers = layers;
    this.flinchBones = this.flinch ? turnedBones(this.flinch, legs) : new Uint8Array(0);
    this.beam = rig.clips.get("beam") ?? null;
    this.beamBones = this.beam ? turnedBones(this.beam, legs) : new Uint8Array(0);
    this.eatBones = this.torporEat ? turnedBones(this.torporEat, legs) : new Uint8Array(0);
    this.biteBones = this.attack ? turnedBones(this.attack, legs) : new Uint8Array(0);
    const socket = rig.sockets.get("hold_point");
    const held = this.held ?? this.idle;
    if (socket) {
      if (held) sampleClip(held, 0, rig.a);
      else rig.a.rest();
      solve(rig, rig.a, rig.solved);
      this.holdAt = new Float64Array(3);
      boneToModel(rig.solved, socket.bone, socket.x, socket.y, socket.z, this.holdAt);
    } else this.holdAt = null;
    this.spinAt = this.turn ? QUARTER / (Math.max(1, this.turn.frames - 1) / TICK_RATE) : 1;
    // The bones from its root down to the top of each planted leg, and all of each leg.
    const under = new Uint8Array(rig.bones);
    for (const l of rig.planted) under[l.root] = 1;
    for (let b = 1; b < rig.bones; b++) if (rig.parent[b]! >= 0 && under[rig.parent[b]!]) under[b] = 1;
    for (const l of rig.planted) for (let b = rig.parent[l.root]!; b >= 0; b = rig.parent[b]!) under[b] = 1;
    this.plantBones = Uint8Array.from(Array.from(under).flatMap((u, b) => (u ? [b] : [])));
    this.takeOff = named("take_off");
    this.hover = loop(named("hover"));
    this.fly = loop(named("fly"));
    this.flyFast = loop(named("fly_fast"));
    this.glide = loop(named("glide"));
    this.dive = loop(named("dive"));
    this.roll = named("barrel_roll");
    this.torporFall = named("torpor_fall");
    this.deathAir = named("death_air");
    this.attackAir = named("attack_air");
    this.grab = named("grab");
    this.carry = loop(named("carry"));
    this.release = named("release");
    const none = new Uint8Array(rig.bones);
    this.airBiteBones = this.attackAir ? turnedBones(this.attackAir, legs) : new Uint8Array(0);
    this.grabBones = this.grab ? turnedBones(this.grab, none) : new Uint8Array(0);
    this.carryBones = this.carry ? turnedBones(this.carry, none) : new Uint8Array(0);
    this.releaseBones = this.release ? turnedBones(this.release, none) : new Uint8Array(0);
    this.flies = this.hover !== null || this.fly !== null;
    this.beat = (this.fly ?? this.hover)?.frames ?? 1;
    const speedOf = (clip: Clip | null, name: RigClip, otherwise: number): number => {
      const stride = rig.strides.get(name);
      return clip && stride !== undefined ? (stride * TICK_RATE) / clip.frames : otherwise;
    };
    this.flyAt = speedOf(this.fly, "fly", FLY_AT);
    this.fastAt = Math.max(this.flyAt + 1, speedOf(this.flyFast, "fly_fast", FAST_AT));
    this.head = rig.sockets.get("head")?.bone ?? -1;
    const neck = branchOf(rig, this.head > 0 ? [this.head] : []);
    this.neck = Uint8Array.from(Array.from(neck).flatMap((on, b) => (on === 1 ? [b] : [])));
    this.pivot = new Float64Array(3);
    for (let b = 0; b < rig.bones; b++) {
      this.pivot[1]! += rig.rest[b * 3 + 1]! / rig.bones;
      this.pivot[2]! += rig.rest[b * 3 + 2]! / rig.bones;
    }
  }

  /** Gives it a wield's attacks, and its `hold` clip over `bones` while it holds the item. */
  arm(actions: CreatureGroundActions, hold: string | undefined, bones: readonly string[]): void {
    this.wield = actions;
    this.wieldHold = hold ? this.rig.clips.get(hold) ?? null : null;
    this.wieldBones = Uint8Array.from(bones.map((n) => this.rig.names.indexOf(n)).filter((n) => n >= 0));
  }
}

/** A clip that loops, or null. */
function loop(clip: Clip | null): Clip | null {
  return clip && clip.loop ? clip : null;
}

/**
 * 1 for the root, and for each foot its leg: the foot, the bones below it, and those above it up to where the body
 * branches, so a hand a flyer stands on takes its fingers and not its wing, chest and neck.
 */
function legBones(rig: Rig): Uint8Array {
  const legs = branchOf(rig, rig.feet);
  legs[0] = 1;
  return legs;
}

/** 1 for each of `tips`, the bones below it, and those above it up to where the body branches; never the root. */
function branchOf(rig: Rig, tips: readonly number[]): Uint8Array {
  const on = new Uint8Array(rig.bones);
  const children = new Uint8Array(rig.bones);
  for (let b = 1; b < rig.bones; b++) children[rig.parent[b]!]!++;
  for (const tip of tips) {
    for (let b = tip; b > 0; b = rig.parent[b]!) {
      on[b] = 1;
      if (children[rig.parent[b]!]! > 1) break;
    }
  }
  const below = new Uint8Array(rig.bones);
  for (const tip of tips) below[tip] = 1;
  // Parents come before their children, so one pass carries a tip down to its ends.
  for (let b = 1; b < rig.bones; b++) if (below[rig.parent[b]!] === 1) below[b] = on[b] = 1;
  return on;
}

/** The bones `clip` turns away from rest in any frame, leaving out those marked in `legs`. */
function turnedBones(clip: Clip, legs: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let b = 0; b < clip.bones; b++) {
    if (legs[b] === 1) continue;
    if (clip.joints?.some(j => j.bone === b)) {
      out.push(b);
      continue;
    }
    for (let f = 0; f < clip.frames; f++) {
      const i = (f * clip.bones + b) * 4;
      if (Math.abs(clip.rot[i]!) > 1e-6 || Math.abs(clip.rot[i + 1]!) > 1e-6 || Math.abs(clip.rot[i + 2]!) > 1e-6) {
        out.push(b);
        break;
      }
    }
  }
  return Uint8Array.from(out);
}

const mirrors = new WeakMap<Rig, WeakMap<Clip, Clip>>();

/** `clip` with left and right swapped: bones named "_l" and "_r", or ".L" and ".R", trade places across the body's middle. */
function mirrored(clip: Clip, rig: Rig): Clip {
  let bank = mirrors.get(rig);
  if (!bank) mirrors.set(rig, bank = new WeakMap());
  const cached = bank.get(clip);
  if (cached) return cached;
  const names = rig.names;
  const other = names.map((n, b) => {
    const m = n.replace(/([._])([lLrR])$/, (_, mark: string, side: string) => mark + ({ l: "r", r: "l", L: "R", R: "L" } as Record<string, string>)[side]);
    const i = names.indexOf(m);
    return i >= 0 ? i : b;
  });
  const rot = new Float32Array(clip.rot.length);
  const root = new Float32Array(clip.root.length);
  for (let f = 0; f < clip.frames; f++) {
    for (let b = 0; b < clip.bones; b++) {
      // Seen in a mirror across the x = 0 plane, a turn keeps its x and reverses its y and z.
      const from = (f * clip.bones + other[b]!) * 4;
      const to = (f * clip.bones + b) * 4;
      rot[to] = clip.rot[from]!;
      rot[to + 1] = -clip.rot[from + 1]!;
      rot[to + 2] = -clip.rot[from + 2]!;
      rot[to + 3] = clip.rot[from + 3]!;
    }
    root[f * 3] = -clip.root[f * 3]!;
    root[f * 3 + 1] = clip.root[f * 3 + 1]!;
    root[f * 3 + 2] = clip.root[f * 3 + 2]!;
  }
  const joints = clip.joints?.map(j => ({ ...j, bone: other[j.bone]!,
    offsets: j.offsets?.map((value, i) => i % 3 === 0 ? -value : value) }));
  const result = { ...clip, id: `${clip.id}/mirrored`, rot, root, joints };
  bank.set(clip, result);
  return result;
}

/** A steering take includes the cruise stroke. Removing it leaves the bank and fin trim for any swim speed. */
function swimControl(cruise: Clip | null, take: Clip | null, base: Pose): Clip | null {
  if (!cruise?.loop || !take?.loop) return null;
  const rot = new Float32Array(take.rot.length);
  for (let f = 0; f < take.frames; f++) {
    sampleClip(cruise, f * cruise.frames / take.frames, base);
    for (let b = 0; b < take.bones; b++) {
      const at = (f * take.bones + b) * 4;
      quatMulConj(rot, at, base.rot, b * 4, take.rot, at);
    }
  }
  return { ...take, rot };
}

export function smooth(x: number): number {
  return x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
}

/** The x in 0 to 1 at which smooth(x) is y. */
function unsmooth(y: number): number {
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 20; k++) {
    const m = (lo + hi) / 2;
    if (smooth(m) < y) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

/** Ticks since `start`, the low byte of a tick. A moment drawn just before it counts as its first. */
export function since(tick: number, start: number): number {
  const whole = Math.floor(tick);
  const s = ((whole & 255) - start) & 255;
  return s > 250 ? 0 : s + (tick - whole);
}

/**
 * Which of its idles plays at `t` ticks (its seed added) for a body with `seed`, or -1 for its idle itself. Each of its
 * `slot` ticks of standing is a turn, and half the turns, by a hash of the turn and the seed, play one of its idles.
 */
export function idleOf(a: CreatureAnim, seed: number, t: number): number {
  const n = a.idles.length;
  if (n === 0) return -1;
  let h = Math.imul(Math.floor(t / a.slot) | 0, 0x9e3779b1) ^ Math.imul(seed | 0, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = (h ^ (h >>> 15)) >>> 0;
  return (h & 1) === 0 ? -1 : (h >>> 1) % n;
}

/**
 * Plays `clip` `s` ticks in over what `out` holds, which is what plays after it. It comes in over `fade` ticks from
 * `from`, what played before it (`out` itself where null), and after its last frame goes out into `out` over FADE ticks.
 */
export function oneShot(rig: Rig, clip: Clip, s: number, out: Pose, from: Pose | null, fade = FADE, inPlace = false): void {
  const end = clip.frames - 1;
  if (s >= end + FADE) return;
  const full = s >= fade && s <= end;
  const pose = full ? out : rig.f;
  sampleClip(clip, Math.min(s, end), pose);
  if (inPlace) {
    pose.root[0] = clip.root[0]!;
    pose.root[2] = clip.root[2]!;
  }
  if (full) return;
  if (s <= end) blendPose(out, from ?? out, rig.f, smooth(s / fade));
  else blendPose(out, rig.f, out, smooth((s - end) / FADE));
}

/**
 * Turns each of `bones` further by `clip` at `frame`, in the bone's own frame: the turn it has first, then the layer's,
 * by the share `w` of it. A looping clip wraps.
 */
export function layer(out: Pose, clip: Clip, frame: number, bones: Uint8Array, w = 1): void {
  const n = clip.frames;
  const f = clip.loop ? frame - Math.floor(frame / n) * n : frame < 0 ? 0 : frame > n - 1 ? n - 1 : frame;
  const f0 = Math.floor(f);
  const t = f - f0;
  const f1 = f0 + 1 < n ? f0 + 1 : clip.loop ? 0 : f0;
  const rot = clip.rot;
  if (clip.joints) {
    const joint = out.joint ??= new Float32Array(out.rot.length);
    for (const { bone, offsets, scales } of clip.joints) {
      if (!bones.includes(bone)) continue;
      const at = bone * 4;
      if (offsets) for (let k = 0; k < 3; k++) joint[at + k]! += w * (offsets[f0 * 3 + k]! * (1 - t) + offsets[f1 * 3 + k]! * t);
      if (scales) joint[at + 3] = (1 + joint[at + 3]!) * (1 + w * (scales[f0]! * (1 - t) + scales[f1]! * t - 1)) - 1;
    }
  }
  r[0] = r[1] = r[2] = 0;
  r[3] = 1;
  for (let k = 0; k < bones.length; k++) {
    const b = bones[k]!;
    const a = (f0 * clip.bones + b) * 4;
    if (t === 0) for (let c = 0; c < 4; c++) q[c] = rot[a + c]!;
    else quatNlerp(q, 0, rot, a, rot, (f1 * clip.bones + b) * 4, t);
    if (w < 1) quatNlerp(q, 0, r, 0, q, 0, w);
    quatMul(out.rot, b * 4, out.rot, b * 4, q, 0);
  }
}

/** The gaits that carry it on foot at `speed`. Where every moving clip has a stride they all blend. Otherwise it walks below `runAt` and runs from it, and a clip with no stride is played by time: null then. */
function movesAt(a: CreatureAnim, speed: number, back: boolean): readonly GaitClip[] | null {
  if (back && a.backupGaits) return a.backupGaits;
  if (a.gaits.length > 0) return a.gaits;
  const g = a.run && (speed >= a.runAt || !a.walk) ? a.runGait : a.walkGait;
  if (!g) return null;
  single[0] = g;
  return single;
}

/** A measured gait's nominal speed can fall on the boundary between two network speed steps. */
function motionPace(a: CreatureAnim, st: AnimState): number {
  const speed = st.speed * (st.mode === MODE_FLYER ? FLY_SPEED_STEP : SPEED_STEP);
  const nominal = a.rig.gaitSpeeds;
  if (nominal && speed && st.mode === MODE_WALK) {
    const half = SPEED_STEP * .5 + 1e-6;
    for (const name of GROUND_GAITS) {
      const pace = nominal[name];
      if (pace !== undefined && Math.abs(speed - pace) <= half) return pace;
    }
  }
  return speed;
}

/** Whether it floats on its swim clips. Without them a swimmer moves as it does on foot. */
function afloat(a: CreatureAnim, st: AnimState): boolean {
  return st.mode === MODE_SWIM && a.swimGait !== null;
}

/** Whether it flies on its own flight clips, which are played by the tick and never by distance. */
function aloft(a: CreatureAnim, st: AnimState): boolean {
  return st.mode === MODE_FLYER && a.flies;
}

/** The stride of its legs at `speed`, 0 where they are not played by distance. Fills rig.w with the gaits' shares. */
export function creatureStride(a: CreatureAnim, st: AnimState, speed: number): number {
  if (a.combat?.charge && (st.action & 7) === ACT_HOLD && a.chargeGait) return a.chargeGait.stride;
  if (aloft(a, st)) {
    a.rig.w.fill(0);
    return 0;
  }
  if (afloat(a, st)) return gaitShares(a.swimGaits, speed, true, a.rig.w);
  const moves = movesAt(a, speed, backward(st.dir));
  // The idle takes what the slowest leaves, but not under a run that only a walk played by time comes before.
  return moves ? gaitShares(moves, speed, moves !== single || moves[0] === a.walkGait, a.rig.w, !!a.rig.gaitSpeeds) : 0;
}

/** Whether a layer changes a leg chain, including a body ancestor above its branch. */
function movesFeet(a: CreatureAnim, clip: Clip | null | undefined, bones: Uint8Array): boolean {
  if (!clip) return false;
  const turns = a.footLayers.get(clip);
  if (turns) for (const b of turns) if (bones.includes(b)) return true;
  return false;
}

/** Local metres the entity travels from frame zero, held through the exit fade. */
export function trickTravel(clip: Clip, age: number, axis: 0 | 2): number {
  const end = clip.frames - 1;
  const frame = Math.max(0, Math.min(age, end)), first = Math.floor(frame);
  const start = clip.root[first * 3 + axis]!, next = clip.root[Math.min(first + 1, end) * 3 + axis]!;
  return start + (next - start) * (frame - first) - clip.root[axis]!;
}

export function dogTrick(a: CreatureAnim | null, st: AnimState, tick: number): Clip | null {
  if ((st.action & 7) !== DOG_TRICK_ACT || !st.grounded || st.mode !== MODE_WALK || st.held || st.out || st.dead) return null;
  const clip = a?.trickClip(st.action >>> 3);
  return clip && since(tick, st.actionStart) < clip.frames - 1 + FADE ? clip : null;
}

/** Contact domain of this exact pose, captured only when its skeleton is sampled. */
export function creatureFootfallDomain(a: CreatureAnim, st: AnimState, tick: number): number {
  if (!st.grounded || st.mode === MODE_SWIM || st.mode === MODE_FLYER || st.out || st.dead || st.held) return FOOTFALL_NONE;
  if (a.retract && ((st.action & SHELL_ACTION) || st.layer === LAYER_SHELL)) return FOOTFALL_NONE;
  if (dogTrick(a, st, tick)) return FOOTFALL_NONE;
  if (a.sit && st.rivalry && st.speed === 0) return FOOTFALL_NONE;
  if (a.heavyTurns && st.speed === 0 && turnOf(st.dir) !== 0) return FOOTFALL_NONE;
  const act = st.action & 7, s = since(tick, st.actionStart), c = combatOf(a, st);
  // Legacy strike intentionally uses its original unsigned elapsed tick, including just-before-start snapshots.
  const strikeAge = (((Math.floor(tick) & 255) - st.actionStart) & 255) + (tick - Math.floor(tick));
  const clip = c && (c.primary || act !== ACT_SWING) ? groundClip(a, st) : act === ACT_SWING && a.attack && strikeAge < a.attack.frames - 1 ? a.attack : null;
  let charge = false;
  if (clip) {
    const bones = c ? groundMask(a, c, act) : null;
    charge = !!(c?.charge && act === ACT_HOLD && a.chargeGait);
    if (!charge && (bones ? movesFeet(a, clip, bones) : !c || act === ACT_HOLD || s < clip.frames - 1 + FADE)) return FOOTFALL_NONE;
  } else {
    const elapsed = since(tick, st.cueStart);
    if (st.cue === CUE_TORPOR) {
      if (a.torporOut ? elapsed < a.torporOut.frames - 1 + FADE : elapsed < GET_UP && (a.torporIdle || a.death)) return FOOTFALL_NONE;
    } else {
      const reaction = st.cue === CUE_STARTLE ? a.startled : st.cue === CUE_LAND ? a.land : null;
      if (reaction && elapsed < reaction.frames - 1 + FADE) return FOOTFALL_NONE;
    }
  }
  const modes = c?.modes;
  if (modes?.length) {
    const mode = ((st.action >> 4) & 3) % modes.length;
    const old = act === ACT_EQUIP && s >= Math.floor((c!.switchTicks ?? 30) / 2) ? (mode + modes.length - 1) % modes.length : mode;
    if (movesFeet(a, a.rig.clips.get(modes[old]!.clip), a.modeBones) || act === ACT_EQUIP && movesFeet(a, a.rig.clips.get(modes[(old + 1) % modes.length]!.clip), a.modeBones)) return FOOTFALL_NONE;
  }
  const layerClip = st.layer === LAYER_FLINCH ? a.flinch : st.layer === LAYER_EAT ? a.torporEat : null;
  if (layerClip && since(tick, st.layerStart) < layerClip.frames - 1 && movesFeet(a, layerClip, st.layer === LAYER_FLINCH ? a.flinchBones : a.eatBones)) return FOOTFALL_NONE;
  // A carried load replaces the legs' gait; release may retain that replacement while it fades.
  if ((st.action >>> 3) === HOLD_CARRY && a.carry || act === ACT_EQUIP && s < (a.release ? a.release.frames - 1 : FADE) && (a.carry || a.release)) return FOOTFALL_NONE;
  if (charge) return FOOTFALL_CHARGE;
  return backward(st.dir) ? FOOTFALL_REVERSE : FOOTFALL_FORWARD;
}

/** Actual authored contact moments in the captured domain, as bone/phase pairs. No metadata retains legacy cadence. */
export function creatureFootfalls(a: CreatureAnim, domain: number, speed: number, out: Float64Array): number {
  if (domain === FOOTFALL_NONE) return 0;
  const charge = domain === FOOTFALL_CHARGE && a.chargeGait;
  if (charge) single[0] = charge;
  const moves = charge ? single : movesAt(a, speed, domain === FOOTFALL_REVERSE), feet = a.rig.feet;
  if (!moves || feet.length * 2 > out.length || !(speed > 0)) return 0;
  const w = a.rig.w;
  if (charge) w[0] = 1;
  else gaitShares(moves, speed, moves !== single || moves[0] === a.walkGait, w, !!a.rig.gaitSpeeds);
  const backward = domain === FOOTFALL_REVERSE && !a.backupGaits;
  for (let f = 0; f < feet.length; f++) {
    const bone = feet[f]!;
    let first = -1, sum = 0, total = 0;
    for (let i = 0; i < moves.length; i++) {
      const weight = w[i]!;
      if (!(weight > 0)) continue;
      const g = moves[i]!, rows = g.footfalls;
      if (!rows) return 0;
      let at = -1;
      for (let j = 0; j < rows.length; j++) if (rows[j]!.bone === bone) { at = j; break; }
      if (at < 0) return 0;
      const row = rows[at]!;
      let phase = backward ? g.start - row.lift : row.plant - g.start;
      phase -= Math.floor(phase);
      if (first < 0) first = phase;
      // Blend contact phase across the shorter part of the circle, just as aligned clips blend their poses.
      const delta = phase - first;
      sum += (first + delta - Math.floor(delta + .5)) * weight;
      total += weight;
    }
    if (!(total > 0)) return 0;
    const phase = sum / total;
    out[f * 2] = bone; out[f * 2 + 1] = phase - Math.floor(phase);
  }
  return feet.length;
}

/**
 * Moves a body's gait on to where it is drawn at `tick`, (x, z) facing `yaw` radians, `size` times as large as it was
 * made. A body seen for the first time starts at the phase the server poses it at. One with a clip to turn on the spot,
 * or with feet it plants, does not step round with its walk.
 */
export function advanceCreature(a: CreatureAnim, g: Gait, st: AnimState, tick: number, x: number, z: number, yaw: number, size: number, distanceScale = 1, y = Number.NaN): void {
  const before = g.tick;
  const submerged = a.aquatic && afloat(a, st);
  // Amphibious sprint strokes can outrun the speed word, which also omits vertical travel.
  const swim = !a.aquatic && st.mode === MODE_SWIM && a.swimGaits.length > 1 && Number.isFinite(y);
  const rise = swim && Number.isFinite(g.swimHeight) ? y - g.swimHeight : 0;
  g.swimHeight = swim ? y : Number.NaN;
  const metres = g.track(x, z, yaw, tick, motionPace(a, st), a.turn || a.rig.planted.length > 0 ? 0 : a.rig.turn, size, distanceScale, !submerged && !aloft(a, st), swim || (!!a.rig.gaitSpeeds && st.mode === MODE_WALK), rise);
  const stride = creatureStride(a, st, g.speed);
  if (metres < 0) g.phase = tickPhase(tick + st.seed, g.speed, stride);
  // Its speed through water includes vertical travel, even when it stays over one point on the bed.
  else g.step(submerged || swim ? g.speed * (tick - before) / TICK_RATE : metres, stride);
  if (afloat(a, st) && (a.swimTurn || a.swimAscend || a.swimDescend)) {
    const seconds = (tick - before) / TICK_RATE;
    const k = metres < 0 || !Number.isFinite(g.swimBank) ? 1 : seconds / (SHARE_EASE + seconds);
    g.swimBank = eased(g.swimBank, turnOf(st.dir) / TURN_STEPS, k);
    g.swimTrim = eased(g.swimTrim, swimTrim(a, st), k);
  } else {
    g.swimBank = g.swimTrim = Number.NaN;
  }
  // Out of the air they are kept as it last flew, for a landing to come in from.
  if (!aloft(a, st)) return;
  // A flyer's shares and roll come to what its state says over SHARE_EASE, so a step of what it is sent is no jump.
  const soar = a.combat?.soar ? SOARED.pose : null;
  if (!soar) airShares(a, st, st.speed * FLY_SPEED_STEP);
  const roll = soar ? soar.shares(a, st, shares) : bankRoll(st);
  const seconds = (tick - before) / TICK_RATE;
  const k = metres < 0 || !(g.hover >= 0) || !(seconds > 0) ? 1 : seconds / (SHARE_EASE + seconds);
  g.hover = eased(g.hover, shares.hover, k);
  g.fast = eased(g.fast, shares.fast, k);
  g.glide = eased(g.glide, shares.gliding, k);
  g.dive = eased(g.dive, shares.diving, k);
  g.roll = eased(g.roll, roll, k);
}

/**
 * Radians it rolls to its right for its bank, the angle its facing leads the way it travels: most at the first steps,
 * since at its flying speed its velocity keeps within a step of its facing however hard it turns, up to BANK_MOST.
 */
function bankRoll(st: AnimState): number {
  const k = 1 - Math.abs(st.bank) / BANK_STEPS;
  return (st.bank > 0 ? -BANK_MOST : BANK_MOST) * (1 - k * k);
}

/** `from` moved by `k` of the way to `to`, and at it once within a hundredth, so a client settles on what the server poses. */
function eased(from: number, to: number, k: number): number {
  const d = to - from;
  return k >= 1 || (d < 0.01 && d > -0.01) ? to : from + d * k;
}

/** The part of a turn on the spot after which a body with its mouth full comes round to the start of its turn clip. */
const SEAM = 0.9;
/** Whether the body creaturePose is posing has a heavy thing in its mouth. It keeps its head still and makes no call. */
let mouthFull = false;

/** Whether a body with `st` that drags a heavy thing by its mouth, or does not (`dragging`), has its mouth full. */
export function mouthFullOf(a: CreatureAnim, st: AnimState, dragging: boolean): boolean {
  return dragging || (a.wield !== null && (st.action >>> 3) === HOLD_WIELD);
}

/** How a creature whose wield has moves is posed: the clip it rests on, its act over `out`, and last its jaw and its lean. */
export interface SwordPose {
  rest(a: CreatureAnim, st: AnimState, tick: number): Clip | null;
  act(a: CreatureAnim, st: AnimState, tick: number, out: Pose): boolean;
  last(a: CreatureAnim, st: AnimState, tick: number, out: Pose): void;
}
/** Filled as shared/anim/wielded.ts loads: on a server at its start, on a client with its sword code. Until then such a creature is posed as one without moves. */
export const SWORD: { pose: SwordPose | null } = { pose: null };
/** The clip the body creaturePose is posing rests on in place of its idle, or null. */
let rest: Clip | null = null;
/** Whether the body creaturePose is posing has a rider, and so plays none of its `bare` idles. */
let ridden = false;

/** How a flyer with moves (CreatureGroundActions.soar) is posed, and the shares of its flight a client's gait eases. */
export interface SoarPose {
  /** Poses its flight and its acts over `out`, which holds what it does besides. False where it leaves `out` as it is. */
  act(a: CreatureAnim, st: AnimState, tick: number, out: Pose, gait: Gait | null): boolean;
  /** Fills a flyer's shares of each way it flies from its state, and returns the roll they go with. */
  shares(a: CreatureAnim, st: AnimState, into: typeof shares): number;
}
/** Filled as shared/anim/soared.ts loads: on a server at its start, on a client with such a flyer's code. Until then it is posed as any flyer. */
export const SOARED: { pose: SoarPose | null } = { pose: null };

/** Shuts its jaw on what it holds: its idle's jaw with its hold clip's turn added, whatever turn the jaw had. */
function biteDown(a: CreatureAnim, pose: Pose): void {
  const rot = (a.idle ?? a.wieldHold!).rot;
  for (const b of a.wieldBones) for (let k = b * 4; k < b * 4 + 4; k++) pose.rot[k] = rot[k]!;
  if (a.idle) layer(pose, a.wieldHold!, 0, a.wieldBones);
}

/** Its idle, and now and then one of its idles in place of it, chosen by the tick `t` (seed added) and its seed. */
function idleAt(a: CreatureAnim, seed: number, t: number, out: Pose): void {
  const idle = rest ?? a.idle;
  if (!idle) {
    out.rest();
    return;
  }
  let which = mouthFull ? -1 : idleOf(a, seed, t);
  if (ridden && a.bare[which]) which = -1;
  if (which < 0) {
    sampleClip(idle, t, out);
    return;
  }
  const clip = a.idles[which]!;
  const s = t - Math.floor(t / a.slot) * a.slot;
  if (s >= FADE && s <= clip.frames - 1) {
    sampleClip(clip, s, out);
    return;
  }
  sampleClip(idle, t, out);
  oneShot(a.rig, clip, s, out, null);
}

/** Standing and moving on its gaits, by the tick `t` (seed added) or by `gait`, which also turns it on the spot. */
function onFoot(a: CreatureAnim, st: AnimState, t: number, out: Pose, gait: Gait | null, distanceScale: number, yaw: number): void {
  const rig = a.rig;
  const steering = a.turns ? turnOf(st.dir) / TURN_STEPS : 0;
  if (a.heavyTurns && a.idle && st.speed === 0 && steering && st.grounded && st.mode === MODE_WALK) {
    const left = steering > 0;
    const heavy = a.heavyTurns[left ? 0 : 1], gentle = left ? a.turn! : a.turnRight!;
    const quarters = (left ? yaw : -yaw) / QUARTER;
    const phase = unsmooth(quarters - Math.floor(quarters));
    const weight = Math.abs(steering);
    sampleClip(gentle, (gentle.frames - 1) * phase, rig.b);
    sampleClip(heavy, (heavy.frames - 1) * phase, rig.c);
    blendPose(rig.b, rig.b, rig.c, smooth((weight - 1 / TURN_STEPS) / (1 - 1 / TURN_STEPS)));
    idleAt(a, st.seed, t, out);
    blendPose(out, out, rig.b, weight);
    return;
  }
  const speed = gait ? gait.speed : motionPace(a, st) * distanceScale;
  const moves = speed > 0 ? movesAt(a, speed, backward(st.dir)) : null;
  const clip = speed > 0 && !moves ? (speed >= a.runAt && a.run ? a.run : (a.walk ?? a.run)) : null;
  const stride = moves ? creatureStride(a, st, speed) : 0;
  // Only below the slowest gait can idle have a share.
  if (moves ? speed < moves[0]!.speed && rig.w[0]! < 1 : !clip || (speed < EASE_IN && clip === a.walk)) {
    idleAt(a, st.seed, t, out);
    const share = gait && a.turn && !a.heavyTurns && st.speed === 0 ? Math.abs(gait.spin) / a.spinAt : 0;
    if (share > 0.01) {
      // Turning where it stands, by the angle turned: one turn of the clip a quarter turn.
      const turns = Math.abs(gait!.turned) / QUARTER, part = turns - Math.floor(turns);
      const turn = gait!.turned >= 0 ? a.turn! : a.turnRight!;
      sampleClip(turn, (turn.frames - 1) * unsmooth(part), rig.d);
      // With its mouth full a clip that ends off its start comes round to it, so what it holds does not jump there.
      if (mouthFull && part > SEAM) {
        sampleClip(turn, 0, rig.b);
        blendPose(rig.d, rig.d, rig.b, smooth((part - SEAM) / (1 - SEAM)));
      }
      // Its planted feet hold where they stand (client/core/render/planted.ts), so the clip turns only what does not carry them.
      if (a.plantBones.length > 0) for (let k = 0; k < 3; k++) rig.d.root[k] = out.root[k]!;
      for (const b of a.plantBones) for (let k = 0; k < 4; k++) rig.d.rot[b * 4 + k] = out.rot[b * 4 + k]!;
      // And its neck and head hold as its feet do, so what it holds does not swing with the clip.
      if (mouthFull) for (const b of a.neck) for (let k = 0; k < 4; k++) rig.d.rot[b * 4 + k] = out.rot[b * 4 + k]!;
      blendPose(out, out, rig.d, share < 1 ? share : 1);
    }
  }
  // Moving away from where it faces, it plays its gait in reverse.
  const back = backward(st.dir) && !a.backupGaits;
  if (moves) {
    const phase = gait ? gait.phase : tickPhase(t, speed, stride);
    if (a.cornerGaits && moves !== a.backupGaits && steering && st.grounded && st.mode === MODE_WALK) {
      // A left arc played backwards turns to the right. The mirrored cycle exchanges its feet half a stride apart.
      const corners = a.cornerGaits[(steering > 0) !== back ? 0 : 1];
      const share = Math.abs(steering);
      if (share === 1) playGaits(corners, rig.w, phase, back, out, rig.b, rig.c);
      else {
        blendPose(rig.d, out, out, 0);
        playGaits(corners, rig.w, phase, back, rig.d, rig.b, rig.c);
        playGaits(moves, rig.w, phase, back, out, rig.b, rig.c);
        blendPose(out, out, rig.d, share);
      }
    } else playGaits(moves, rig.w, phase, back, out, rig.b, rig.c);
  } else if (clip && speed < EASE_IN && a.idle && clip === a.walk) {
    sampleClip(clip, back ? -t : t, rig.b);
    blendPose(out, out, rig.b, speed / EASE_IN);
  } else if (clip) sampleClip(clip, back ? -t : t, out);
}

function clamp01(x: number): number {
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

/**
 * Where its wing beat is at `tick`, in turns from the top of a stroke. A take-off ends at the top of a stroke; for a beat
 * after it the beat comes from there into the one its clock gives, a little quicker or slower, so the wings never jump.
 */
export function beatAt(a: CreatureAnim, st: AnimState, tick: number): number {
  const clock = (tick + st.seed) / a.beat;
  if (st.cue === CUE_TAKEOFF && a.takeOff) {
    const s = since(tick, st.cueStart);
    const end = a.takeOff.frames - 1;
    if (s < end + a.beat) {
      const own = (s - end) / a.beat;
      let d = clock - own;
      d -= Math.round(d);
      const turns = s <= end ? own : own + d * smooth((s - end) / a.beat);
      return turns - Math.floor(turns);
    }
  }
  return clock - Math.floor(clock);
}

/** Plays `clip` at `frame` over `out` by the share `w`, or whole where `out` holds nothing yet (`held`). Returns whether it holds a pose now. */
function mix(a: CreatureAnim, clip: Clip | null, frame: number, w: number, out: Pose, held: boolean): boolean {
  if (!clip || !(w > 0)) return held;
  if (!held || w >= 1) sampleClip(clip, frame, out);
  else {
    sampleClip(clip, frame, a.rig.b);
    blendPose(out, out, a.rig.b, w);
  }
  return true;
}

/** A flyer's shares of each way it flies, as `airShares` finds them from its state. */
const shares = { hover: 0, fast: 0, gliding: 0, diving: 0 };

/**
 * Below its flying speed it hovers, toward its sprint it flaps fast, looking down it glides and then dives, and going down
 * without looking down it sinks on its wings as it hovers.
 */
function airShares(a: CreatureAnim, st: AnimState, speed: number): void {
  const down = (-st.pitch / PITCH_STEPS) * (PI / 2);
  shares.gliding = smooth((down - GLIDE_FROM) / (GLIDE_TO - GLIDE_FROM));
  shares.diving = smooth((down - DIVE_FROM) / (DIVE_TO - DIVE_FROM));
  const sinking = (st.climb === CLIMB_DIVE ? 1 : st.climb === CLIMB_DOWN ? 0.5 : 0) * (1 - shares.gliding) * (1 - clamp01((speed - SINK_MOST) / (SINK_NONE - SINK_MOST)));
  shares.hover = Math.max(1 - clamp01(speed / a.flyAt), sinking);
  shares.fast = clamp01((speed - a.flyAt) / (a.fastAt - a.flyAt));
}

/**
 * Its flight at `speed` metres a second, by the shares that gives or, drawn by a client, those its gait eased: its beat
 * flapped at its flying speed, fast toward its sprint, hovering, gliding and diving. Its body is pitched with its look and
 * rolled into its turn, and turned over by a barrel roll.
 */
function flight(a: CreatureAnim, st: AnimState, tick: number, out: Pose, gait: Gait | null, speed: number): void {
  const t = tick + st.seed;
  airShares(a, st, speed);
  const drawn = gait !== null && gait.hover >= 0;
  const hover = drawn ? gait.hover : shares.hover;
  const spread = 1 - hover;
  const look = (st.pitch / PITCH_STEPS) * (PI / 2);
  const u = beatAt(a, st, tick);
  let held = mix(a, a.fly, u * (a.fly?.frames ?? 0), 1, out, false);
  held = mix(a, a.flyFast, t, drawn ? gait.fast : shares.fast, out, held);
  held = mix(a, a.hover, u * (a.hover?.frames ?? 0), hover, out, held);
  held = mix(a, a.glide, t, (drawn ? gait.glide : shares.gliding) * spread, out, held);
  held = mix(a, a.dive, t, (drawn ? gait.dive : shares.diving) * spread, out, held);
  if (!held) mix(a, a.fly ?? a.hover, u * (a.fly ?? a.hover)!.frames, 1, out, false);
  const bank = (drawn ? gait.roll : bankRoll(st)) * spread;
  let roll = bank;
  if (st.cue === CUE_ROLL) {
    const s = since(tick, st.cueStart);
    if (a.roll) oneShot(a.rig, a.roll, s, out, null);
    // One whole turn, to the side its seed gives it.
    else if (s < ROLL_TICKS) roll += ((st.seed & 1) === 0 ? TAU : -TAU) * smooth(s / ROLL_TICKS);
  }
  const pitch = look > PITCH_UP ? PITCH_UP : look < -PITCH_DOWN ? -PITCH_DOWN : look;
  turnBody(a, out, pitch * spread, roll);
  // It holds its head nearer level than its body in a bank, rolled back about its own length.
  if (a.head >= 0 && bank !== 0) {
    quatAxis(q, 0, 0, 0, 1, -HEAD_LEVEL * bank);
    quatMul(out.rot, a.head * 4, out.rot, a.head * 4, q, 0);
  }
}

/** Turns its whole body about its pivot, pitched up by `pitch` and rolled to its right about its own length by `roll`, in radians. */
export function turnBody(a: CreatureAnim, pose: Pose, pitch: number, roll: number): void {
  if (pitch === 0 && roll === 0) return;
  bodyRotation(pitch, roll, q);
  rotateBody(a, pose);
}

function bodyRotation(pitch: number, roll: number, out: Float64Array): void {
  quatAxis(out, 0, 1, 0, 0, -pitch);
  quatAxis(r, 0, 0, 0, 1, roll);
  quatMul(out, 0, out, 0, r, 0);
}

function rotateBody(a: CreatureAnim, pose: Pose): void {
  quatMul(pose.rot, 0, q, 0, pose.rot, 0);
  const rest = a.rig.rest;
  const c = a.pivot;
  quatRotate(q, 0, rest[0]! + pose.root[0]! - c[0]!, rest[1]! + pose.root[1]! - c[1]!, rest[2]! + pose.root[2]! - c[2]!, v, 0);
  for (let k = 0; k < 3; k++) pose.root[k] = v[k]! + c[k]! - rest[k]!;
}

const was = new AnimState();

/**
 * A flyer's flight just before it came down or was knocked out, from what it does now: flying level at the speed it
 * still goes over the ground, so one that skimmed in still flaps and one that sank in hovers. Drawn by a client, it is
 * flown as its gait last had it.
 */
function airborne(a: CreatureAnim, st: AnimState, tick: number, out: Pose, gait: Gait | null): void {
  was.mode = MODE_FLYER;
  was.grounded = false;
  was.pitch = st.pitch;
  was.seed = st.seed;
  flight(a, was, tick, out, gait, st.speed * (st.mode === MODE_FLYER ? FLY_SPEED_STEP : SPEED_STEP));
}

/** What it does throughout, by the tick: lies knocked out when `lying` (limp while it falls), else flies, floats, falls, or stands and moves. */
function steady(a: CreatureAnim, st: AnimState, tick: number, out: Pose, gait: Gait | null, lying: boolean, distanceScale = 1, yaw = 0): void {
  const t = tick + st.seed;
  if (lying && a.torporFall && !st.grounded && st.mode !== MODE_SWIM) sampleClip(a.torporFall, t, out);
  else if (lying && a.torporIdle) sampleClip(a.torporIdle, t, out);
  else if (lying && a.death) sampleClip(a.death, a.death.frames - 1, out);
  else if (aloft(a, st)) flight(a, st, tick, out, gait, st.speed * FLY_SPEED_STEP);
  else if (afloat(a, st)) {
    const speed = gait ? gait.speed : st.speed * SPEED_STEP;
    const stride = creatureStride(a, st, speed);
    if (speed < a.swimGait!.speed) {
      const still = a.swimIdle ?? a.idle;
      if (still) sampleClip(still, t, out);
      else out.rest();
    }
    const phase = gait ? gait.phase : tickPhase(t, speed, stride);
    playGaits(a.swimGaits, a.rig.w, phase, false, out, a.rig.b, a.rig.c);
  } else if (!st.grounded && a.fall) {
    sampleClip(a.fall, t, out);
    if (a.aquatic) {
      const turn = turnOf(st.dir) / TURN_STEPS;
      const stroke = turn < 0 ? a.swimTurnRight : a.swimTurn;
      if (turn && stroke) layer(out, stroke, t, a.modeBones, Math.abs(turn) * .065);
    }
  }
  else if (a.sit && st.rivalry && !lying && st.grounded && st.speed === 0) sampleClip(a.sit, t, out);
  else if (a.quadruped && !lying) {
    const mode = (st.action >>> 4) & 1;
    let weight = mode;
    if ((st.action & 7) === ACT_EQUIP) {
      const total = a.combat?.switchTicks ?? 30;
      const s = since(tick, st.actionStart);
      const from = s < Math.floor(total / 2) ? mode : 1 - mode;
      const f = smooth(Math.min(1, s / total));
      weight = from ? 1 - f : f;
    }
    if (weight < 1) onFoot(a, st, t, out, gait, distanceScale, yaw);
    if (weight > 0) {
      const rig = a.rig, quad = weight === 1 ? out : rig.d;
      const speed = gait ? gait.speed : motionPace(a, st) * distanceScale;
      if (speed < a.quadruped[0]!.speed) sampleClip(rig.clips.get("quad_idle")!, t, quad);
      if (speed > 0) {
        const stride = gaitShares(a.quadruped, speed, true, rig.w, !!rig.gaitSpeeds);
        playGaits(a.quadruped, rig.w, gait ? gait.phase : tickPhase(t, speed, stride), backward(st.dir), quad, rig.b, rig.c);
      }
      if (weight < 1) blendPose(out, out, quad, weight);
    }
  } else onFoot(a, st, t, out, gait, distanceScale, yaw);
  if (!lying && !st.grounded && st.mode === MODE_WALK && st.cue === CUE_TAKEOFF && a.jump) {
    oneShot(a.rig, a.jump, since(tick, st.cueStart), out, null, 0);
  }
}

/** Bank and pitch act on the completed stroke or bite, keeping the teeth on a climbing or turning path. */
function steerSwim(a: CreatureAnim, st: AnimState, tick: number, out: Pose, gait: Gait | null): void {
  const turn = gait && Number.isFinite(gait.swimBank) ? gait.swimBank : turnOf(st.dir) / TURN_STEPS;
  const followPath = st.swimTrim >= 0 || st.cue === CUE_LAND && since(tick, st.cueStart) < (a.landSwim?.frames ?? FADE);
  const tilt = !followPath && gait && Number.isFinite(gait.swimTrim) ? gait.swimTrim : swimTrim(a, st);
  if (!turn && !tilt) return;
  const speed = st.speed * SPEED_STEP;
  const phase = gait ? gait.phase : tickPhase(tick + st.seed, speed, creatureStride(a, st, speed));
  const awake = st.cue === CUE_TORPOR && a.torporOutSwim ? smooth(since(tick, st.cueStart) / (a.torporOutSwim.frames - 1)) : 1;
  const steer = turn < 0 ? a.swimTurnRight : a.swimTurn;
  // Mirroring a stroke exchanges its working and returning sides.
  if (a.turns && turn && steer) layer(out, steer, (phase + (turn < 0 ? .5 : 0)) * steer.frames, a.modeBones, Math.abs(turn) * awake);
  const trim = tilt > 0 ? a.swimAscend : a.swimDescend;
  if (tilt && trim) layer(out, trim, phase * trim.frames, a.modeBones, Math.abs(tilt) * awake);
}

/** Its bite, from the tick it began, for the length of its clip. False when none is under way. */
function strike(a: CreatureAnim, st: AnimState, tick: number, out: Pose): boolean {
  if ((st.action & 7) !== ACT_SWING || !a.attack) return false;
  const s = (((Math.floor(tick) & 255) - st.actionStart) & 255) + (tick - Math.floor(tick));
  if (s >= a.attack.frames - 1) return false;
  sampleClip(a.attack, s, out);
  return true;
}

/** The attacks it poses: its wield's while it holds its item (HOLD_WIELD), else its own. */
function combatOf(a: CreatureAnim, st: AnimState): CreatureGroundActions | null {
  return a.wield && (st.action >>> 3) === HOLD_WIELD ? a.wield : a.combat;
}

/** Ground action selection shared by posing and contact eligibility. */
function groundClip(a: CreatureAnim, st: AnimState): Clip | null {
  const c = combatOf(a, st)!, act = st.action & 7, side = (st.action >> 3) & 1;
  const name = act === ACT_SWING ? (side && c.primary?.alternateClip ? c.primary.alternateClip : c.primary?.clip)
    : act === ACT_RELOAD ? c.secondary?.clip : act === ACT_DRAW ? "charge_windup"
    : act === ACT_HOLD ? (c.charge ? "charge" : "impale_hold")
    : act === ACT_COOL ? (c.charge ? "charge_stop" : "impale_out") : act === ACT_EQUIP ? "plate_switch" : undefined;
  return name ? a.rig.clips.get(name) ?? null : null;
}
function groundMask(a: CreatureAnim, c: CreatureGroundActions, act: number): Uint8Array | null {
  if (c !== a.combat) return null;
  return act === ACT_SWING ? a.primaryBones : !a.combat!.charge && (act === ACT_RELOAD || act === ACT_HOLD || act === ACT_COOL) ? a.secondaryBones : null;
}

/** Ground action names are content; action/hold/start are the same words on authority and observers. */
function groundAction(a: CreatureAnim, st: AnimState, tick: number, out: Pose, gait: Gait | null, distanceScale = 1): boolean {
  const c = combatOf(a, st)!, act = st.action & 7, s = since(tick, st.actionStart), clip = groundClip(a, st);
  if (c.primary?.impale && c.secondary?.impale && a.primaryBones && a.secondaryBones) {
    const hold = st.action >>> 3;
    const l = act === ACT_DRAW ? "grab_l" : act === ACT_HOLD ? "throw_l" : hold & 1 ? "hold_l" : "";
    const r = act === ACT_EQUIP ? "grab_r" : act === ACT_COOL ? "throw_r" : hold & 2 ? "hold_r" : "";
    const left = l && a.rig.clips.get(l), right = r && a.rig.clips.get(r);
    if (left) layer(out, left, l === "hold_l" ? tick : s, a.primaryBones);
    if (right) layer(out, right, r === "hold_r" ? tick : s, a.secondaryBones);
    if (act !== ACT_SWING && act !== ACT_RELOAD) return !!(left || right);
  }
  if (act === ACT_SWING && !c.primary) return strike(a, st, tick, out);
  if (!clip) return false;
  const bones = groundMask(a, c, act);
  if (act === ACT_HOLD && c.charge && a.chargeGait) {
    const phase = gait ? gait.phase : tickPhase(tick + st.seed, st.speed * SPEED_STEP * distanceScale, a.chargeGait.stride);
    single[0] = a.chargeGait;
    a.rig.w.fill(0); a.rig.w[0] = 1;
    playGaits(single, a.rig.w, phase, false, out, a.rig.b, a.rig.c);
  } else if (bones) layer(out, clip, s, bones);
  else if (act === ACT_HOLD) sampleClip(clip, s, out);
  else {
    // A wielded attack is over at its ticks, before its clip's own way out, so its last ticks go out into what plays after.
    const left = c === a.wield ? ((act === ACT_SWING ? c.primary : c.secondary)?.ticks ?? s + FADE) - s : FADE;
    if (left < FADE) blendPose(a.rig.e, out, out, 0);
    oneShot(a.rig, clip, s, out, null);
    if (left < FADE) blendPose(out, a.rig.e, out, smooth(left / FADE));
  }
  return true;
}

function plateMode(a: CreatureAnim, st: AnimState, tick: number, out: Pose): void {
  const c = a.combat!, modes = c.modes;
  if (!modes?.length || a.quadruped) return;
  const mode = ((st.action >> 4) & 3) % modes.length;
  const act = st.action & 7;
  if (act === ACT_EQUIP) {
    const s = since(tick, st.actionStart), total = c.switchTicks ?? 30;
    const old = s < Math.floor(total / 2) ? mode : (mode + modes.length - 1) % modes.length;
    const next = (old + 1) % modes.length, k = smooth(Math.min(1, s / total));
    const before = a.rig.clips.get(modes[old]!.clip), after = a.rig.clips.get(modes[next]!.clip);
    if (before) layer(out, before, 0, a.modeBones, 1 - k);
    if (after) layer(out, after, 0, a.modeBones, k);
  } else {
    const clip = a.rig.clips.get(modes[mode]!.clip);
    if (clip) layer(out, clip, 0, a.modeBones);
  }
}

/**
 * Fills `out` with its pose at `tick`, which may fall between ticks. With `gait` its legs are where that says, and without
 * it where the tick puts them.
 */
export function creaturePose(a: CreatureAnim, st: AnimState, tick: number, out: Pose, gait: Gait | null = null, distanceScale = 1, yaw = gait?.yaw ?? 0, dragging = false): void {
  const rig = a.rig;
  mouthFull = mouthFullOf(a, st, dragging);
  const sword = a.wield?.wield && (st.action >>> 3) === HOLD_WIELD ? SWORD.pose : null;
  rest = sword ? sword.rest(a, st, tick) : null;
  ridden = st.ridden;
  if (a.retract && !st.out && !st.dead && !st.held && ((st.action & SHELL_ACTION) || st.layer === LAYER_SHELL)) {
    const frame = shellFrame(!!(st.action & SHELL_ACTION), st.layer === LAYER_SHELL, st.layerStart, tick);
    sampleClip(a.retract, frame * (a.retract.frames - 1) / SHELL_TICKS, out);
    return;
  }
  if (a.combat?.burrow && !st.out && !st.dead && !st.held) {
    const act = st.action & 7, down = (st.action >>> 4) === 1;
    if (down || act === ACT_EQUIP || act === ACT_COOL) {
      const surface = act === ACT_COOL && !(st.action & 8);
      const clip = rig.clips.get(surface ? "emerge" : "burrow");
      if (clip) {
        const elapsed = Math.min(DIG_TICKS, since(tick, st.actionStart));
        const frame = down ? DIG_TICKS : act === ACT_EQUIP || surface ? elapsed : DIG_TICKS - elapsed;
        sampleClip(clip, frame * (clip.frames - 1) / DIG_TICKS, out);
        if (down && st.speed && a.stones >= 0 && out.joint) {
          const t = (tick + st.seed) * .42;
          out.joint[a.stones + 1]! += .065 * Math.abs(detSin(t));
          out.joint[a.stones + 2]! += .07 * detCos(t);
        }
        return;
      }
    }
  }
  const trick = dogTrick(a, st, tick);
  if (trick) {
    steady(a, st, tick, out, null, false, distanceScale, yaw);
    oneShot(rig, trick, since(tick, st.actionStart), out, null, FADE, true);
    return;
  }
  // Held, nothing that plays on its feet plays, unless it is knocked out.
  if (st.held && !st.out) inArms(a, st, tick, out);
  else steady(a, st, tick, out, gait, st.out, distanceScale, yaw);
  if (st.out) {
    const s = since(tick, st.cueStart);
    if (st.cue === CUE_LAND) {
      // Come down from its limp fall, it lies down from that.
      if (s < FADE && a.torporFall && st.grounded) {
        sampleClip(a.torporFall, tick + st.seed, rig.e);
        blendPose(out, rig.e, out, smooth(s / FADE));
      }
    } else if (st.cue !== CUE_TORPOR) {
      // Out cold.
    } else if (a.torporFall && !st.grounded && st.mode !== MODE_SWIM) {
      // Knocked out off the ground it goes limp from what it was doing there.
      if (s < FADE) {
        if (a.flies) airborne(a, st, tick, rig.e, gait);
        else steady(a, st, tick, rig.e, gait, false, distanceScale, yaw);
        blendPose(out, rig.e, out, smooth(s / FADE));
      }
    } else {
      // Going down, from what it was doing into lying. Without its own clip it falls as it dies.
      const clip = a.torporIn ?? a.death;
      if (clip) {
        if (s < FADE) steady(a, st, tick, rig.e, gait, false, distanceScale, yaw);
        oneShot(rig, clip, s, out, rig.e);
      }
    }
  } else if (!st.held) {
    if (a.combat?.soar && SOARED.pose?.act(a, st, tick, out, gait)) {
      // Its flight and its acts are its own.
    } else if (aloft(a, st)) {
      if (st.cue === CUE_TAKEOFF && a.takeOff) {
        // From the crouch it stands in, up into its flight. It begins where it stood and holds the ground as the step lifts
        // it, so it comes in at once, as a fade would float its planted hands and feet up with the body; only its neck and
        // head come round from where its idle had them.
        const s = since(tick, st.cueStart);
        oneShot(rig, a.takeOff, s, out, null, 0);
        if (s < FADE) {
          idleAt(a, st.seed, tick + st.seed, rig.e);
          const k = smooth(s / FADE);
          for (let i = 0; i < a.neck.length; i++) quatNlerp(out.rot, a.neck[i]! * 4, rig.e.rot, a.neck[i]! * 4, out.rot, a.neck[i]! * 4, k);
        }
      }
      biteAloft(a, st, tick, out);
    } else if (!(sword?.act(a, st, tick, out) || (combatOf(a, st) ? groundAction(a, st, tick, out, gait, distanceScale) : strike(a, st, tick, out)))) {
      if (st.cue === CUE_TORPOR) gettingUp(a, st, tick, out);
      else if (st.cue === CUE_ROAR && a.call && !mouthFull) {
        const elapsed = since(tick, st.cueStart);
        const call = st.rivalry ? rig.clips.get("rage") ?? a.call : a.call;
        if (elapsed < call.frames - 1 + FADE) {
          // The moving body keeps its planted feet. As it stops, its torso joins the neck and jaw in the call.
          const body = 1 - Math.min(1, (gait?.speed ?? st.speed * SPEED_STEP) / EASE_IN);
          blendPose(rig.e, out, out, 0);
          oneShot(rig, call, elapsed, rig.e, null);
          blendPose(out, out, rig.e, body);
          for (const bone of a.neck) blendPose(out, out, rig.e, 1, bone, bone + 1);
        }
      }
      else if (st.cue === CUE_LAND && a.flies && st.mode === MODE_SWIM) {
        // Set down on the water, from the air into floating.
        const s = since(tick, st.cueStart);
        if (s < FADE) {
          airborne(a, st, tick, rig.e, gait);
          blendPose(out, rig.e, out, smooth(s / FADE));
        }
      } else if (st.cue === CUE_STARTLE || st.cue === CUE_LAND) {
        const water = st.mode === MODE_SWIM;
        const clip = st.cue === CUE_STARTLE ? water ? a.startledSwim : a.startled : water ? a.landSwim : a.land;
        const s = since(tick, st.cueStart);
        // A landing comes in from the air, or from the fall.
        const fade = st.cue === CUE_LAND && a.flies ? LAND_FADE : FADE;
        let from: Pose | null = null;
        if (!water && st.cue === CUE_LAND && s < fade) {
          if (a.flies) airborne(a, st, tick, (from = rig.e), gait);
          else if (a.fall) sampleClip(a.fall, tick + st.seed, (from = rig.e));
        }
        if (clip) oneShot(rig, clip, s, out, from, fade);
      }
    }
    if (!st.dead && afloat(a, st) && (a.swimTurn || a.swimAscend || a.swimDescend)) steerSwim(a, st, tick, out, gait);
    talons(a, st, tick, out);
  }
  if (a.combat && !st.out && !st.held) plateMode(a, st, tick, out);
  // Turning on its feet, it bends, leads and leans into the turn.
  if (a.carriage && !st.out && !st.held && !st.dead && st.grounded && st.mode === MODE_WALK) a.carriage.apply(st, out);
  if (a.aquatic && !st.dead && !st.held && !st.out) {
    if (st.mode === MODE_WALK && st.grounded) out.root[1]! -= a.beachedDrop;
    else if (aquaticRotation(a, st, q)) rotateBody(a, out);
  }
  // A flinch or a gulp, over whatever the rest of it does.
  const clip = st.layer === LAYER_FLINCH ? a.flinch : st.layer === LAYER_EAT ? a.torporEat : null;
  const s = clip ? since(tick, st.layerStart) : 0;
  if (clip && s < clip.frames - 1) layer(out, clip, s, st.layer === LAYER_FLINCH ? a.flinchBones : a.eatBones);
  if (a.beam && st.layer === LAYER_COLLECT && !st.dead && !st.out && !st.action) {
    const t = since(tick, st.layerStart);
    if (t < a.beam.frames - 1) layer(out, a.beam, t, a.beamBones);
  }
  // Last, so that no clip or layer opens the jaw it holds its item in. Sword play's own clips open it as the sword leaves it.
  if (a.wieldHold && (st.action >>> 3) === HOLD_WIELD && !st.out && !st.held && !st.dead) sword ? sword.last(a, st, tick, out) : biteDown(a, out);
}

/** In a survivor's arms: its clip for that, and its bite over the bones above its legs, so it pecks from the arms. */
function inArms(a: CreatureAnim, st: AnimState, tick: number, out: Pose): void {
  const clip = a.held ?? a.idle;
  if (clip) sampleClip(clip, tick + st.seed, out);
  else out.rest();
  if ((st.action & 7) === ACT_SWING) peck(a, since(tick, st.actionStart), out);
}

/** The moving body's rotation about its pivot, shared with the one-bone crowd pose. */
export function aquaticRotation(a: CreatureAnim, st: AnimState, out: Float64Array): boolean {
  if (!a.aquatic || st.dead || st.held || st.out || (st.grounded && st.mode === MODE_WALK)) return false;
  const share = st.mode === MODE_SWIM ? surgeAttitude(a, st) : 1;
  const pitch = Math.max(-80, Math.min(80, st.pitch * 90 / PITCH_STEPS));
  const bank = turnOf(st.dir) * 30 / TURN_STEPS;
  if (!share || (!pitch && !bank)) return false;
  bodyRotation(pitch * share * PI / 180, bank * share * PI / 180, out);
  return true;
}

/** The ascend and descend strokes give way as the whole body turns onto its path. */
function swimTrim(a: CreatureAnim, st: AnimState): number {
  if (st.swimTrim < 0) return st.pitch / PITCH_STEPS * (1 - surgeAttitude(a, st));
  return Math.sign(st.pitch) * st.swimTrim / 3 * Math.max(0, 1 - Math.abs(st.pitch) * 3 / PITCH_STEPS);
}

function surgeAttitude(a: CreatureAnim, st: AnimState): number {
  if (st.swimTrim >= 0) return 1;
  if (a.swimGaits.length < 3) return 0;
  const sprint = a.swimGaits[1]!.speed, surge = a.swimGaits[2]!.speed;
  return surge > sprint ? clamp01((st.speed * SPEED_STEP - sprint) / (surge - sprint)) : 0;
}

/** Its bite `s` ticks in over the bones above its legs, in over two ticks and out over three, as a survivor's swing. */
function peck(a: CreatureAnim, s: number, out: Pose): void {
  if (!a.attack) return;
  const end = a.attack.frames - 1;
  const k = Math.min(1, s / 2, (end - s) / 3);
  if (k <= 0) return;
  const f = a.rig.f;
  sampleClip(a.attack, s, f);
  const bones = a.biteBones;
  for (const b of bones) blendPose(out, out, f, k, b, b + 1);
}

/** Its bite in the air, on its neck and head: its own clip turned further onto its flight, or else its bite on the ground. */
function biteAloft(a: CreatureAnim, st: AnimState, tick: number, out: Pose): void {
  if ((st.action & 7) !== ACT_SWING) return;
  const s = since(tick, st.actionStart);
  if (!a.attackAir) peck(a, s, out);
  else if (s < a.attackAir.frames - 1) layer(out, a.attackAir, s, a.airBiteBones);
}

/**
 * Its feet round what it carries in them, its hold HOLD_CARRY: taking hold as an equip begins with that hold, then holding,
 * and letting go as an equip begins with any other, each turned further onto its legs.
 */
function talons(a: CreatureAnim, st: AnimState, tick: number, out: Pose): void {
  if (!a.carry && !a.grab && !a.release) return;
  // A flyer with moves takes off in that act: its feet take hold of nothing.
  const equip = (st.action & 7) === ACT_EQUIP && !a.combat?.soar;
  const s = equip ? since(tick, st.actionStart) : Infinity;
  if (st.action >>> 3 === HOLD_CARRY) {
    const taking = a.grab !== null && s < a.grab.frames - 1;
    if (a.carry) holding(a, tick + st.seed, out, taking ? s / (a.grab!.frames - 1) : 1);
    if (taking) layer(out, a.grab!, s, a.grabBones);
  } else if (equip) {
    const end = a.release ? a.release.frames - 1 : FADE;
    if (s >= end) return;
    if (a.carry) holding(a, tick + st.seed, out, 1 - s / end);
    if (a.release) layer(out, a.release, s, a.releaseBones);
  }
}

/** The carry laid in place of the legs' own turns by the share `w`, so the stroke's leg swing does not carry the grip off the load. */
function holding(a: CreatureAnim, t: number, out: Pose, w: number): void {
  const f = a.rig.f;
  sampleClip(a.carry!, t, f);
  const bones = a.carryBones;
  for (const b of bones) blendPose(out, out, f, w, b, b + 1);
}

/** Getting up, from lying into what it does now. Without its own clip it rises over GET_UP ticks. */
function gettingUp(a: CreatureAnim, st: AnimState, tick: number, out: Pose): void {
  const rig = a.rig;
  const s = since(tick, st.cueStart);
  if (st.mode === MODE_SWIM) {
    if (a.torporOutSwim) {
      // An aquatic animal was already floating unconscious. Its first awake frame inherits that pose.
      const sleeping = a.aquatic && a.torporIdle && s < FADE;
      if (sleeping) sampleClip(a.torporIdle!, tick + st.seed, rig.e);
      oneShot(rig, a.torporOutSwim, s, out, sleeping ? rig.e : null);
    }
    return;
  }
  if (a.torporOut) {
    if (s < FADE) steady(a, st, tick, rig.e, null, true);
    oneShot(rig, a.torporOut, s, out, rig.e);
  } else if (s < GET_UP && (a.torporIdle || a.death)) {
    steady(a, st, tick, rig.e, null, true);
    blendPose(out, rig.e, out, smooth(s / GET_UP));
  }
}

/**
 * Returns the zone a ray hits, or 0. The creature stands at (bx, by, bz) facing `yaw` (1/65536 turns). The ray starts at
 * (ox, oy, oz) and runs along the unit direction (dx, dy, dz) no farther than `maxT`. `zoneHit` holds the bone and the distance.
 */
export function rayCreature(a: CreatureAnim, st: AnimState, tick: number, bx: number, by: number, bz: number, yaw: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number, padding = 0, world?: CollisionWorld, size = 1, fallen: Solved | null = null, normal?: Float64Array): number {
  const rig = a.rig;
  // Most rays miss the bounding sphere, so test that first.
  const cx = bx - ox;
  const cy = by + rig.mid - oy;
  const cz = bz - oz;
  const along = cx * dx + cy * dy + cz * dz;
  const off2 = cx * cx + cy * cy + cz * cz - along * along;
  if (!fallen && (off2 > (rig.reach + padding) * (rig.reach + padding) || along < -rig.reach - padding || along > maxT + rig.reach + padding)) {
    zoneHit.zone = 0;
    zoneHit.bone = -1;
    zoneHit.t = maxT;
    return 0;
  }
  // Move the ray into the body's space by undoing its position, then its yaw. Yaw is x' = c x + s z, z' = c z - s x.
  const r = (yaw * TAU) / 65536;
  if (!fallen) poseCreatureOn(a, st, tick, world, bx, by, bz, r, size);
  const s = detSin(r);
  const c = detCos(r);
  const rx = ox - bx;
  const rz = oz - bz;
  const zone = rayZones(rig, fallen ?? rig.solved, c * rx - s * rz, oy - by, s * rx + c * rz, c * dx - s * dz, dy, s * dx + c * dz,
    maxT, padding, normal ? "capsules" : "skin", normal);
  if (normal && zone) {
    const nx = normal[0]!, nz = normal[2]!;
    normal[0] = c * nx + s * nz;
    normal[2] = -s * nx + c * nz;
  }
  return zone;
}

/**
 * Authored pose, slope-aware stride rate and spatial support shared by drawing, seats and authoritative contacts. `drag`
 * is the side it drags a heavy thing on (dragAside), 0 for none.
 */
export function poseCreatureOn(a: CreatureAnim, st: AnimState, tick: number, world: CollisionWorld | null | undefined, x: number, y: number, z: number, yaw: number, size = 1, gait: Gait | null = null, solved: Solved = a.rig.solved, adjust: ((pose: Pose) => void) | null = null, drag = 0): void {
  const rig = a.rig;
  creaturePose(a, st, tick, rig.a, gait, groundSpeedScale(rig, st, world, x, y, z, yaw, size, a.turns) / size, yaw, drag !== 0);
  // A drawing's own turns before the pose is solved (client/core/render/impact-springs.ts); the server passes none.
  adjust?.(rig.a);
  if (world && rig.sockets.has("deck") && rig.sockets.has("collector")) {
    const lock = grayzerLock(world.structs, x, z);
    if (lock) lockGrayzer(rig, rig.a, lock & 1, !!(lock & 2));
  }
  solve(rig, rig.a, solved);
  conformCreature(rig, st, rig.a, solved, world, x, y, z, yaw, size);
  if (drag !== 0 && !st.dead && !st.out && !st.held) dragAside(a, rig.a, solved, drag);
  if (world && !st.dead && !st.out) turnAside(rig, rig.a, solved, world, x, y, z, yaw, size);
}

/**
 * Its snout, where it takes a thing in its mouth: its `mouth` socket, else its `bite`, else the far end of its head's
 * capsule from the head's joint. Null for a rig with no head.
 */
export function snoutOf(rig: Rig): Socket | null {
  const socket = rig.sockets.get("mouth") ?? rig.sockets.get("bite");
  if (socket) return socket;
  const head = rig.sections.head;
  if (head < 0 || !(rig.capR[head]! > 0)) return null;
  const h = head * 3, a = rig.capA, b = rig.capB;
  const far = a[h]! * a[h]! + a[h + 1]! * a[h + 1]! + a[h + 2]! * a[h + 2]! > b[h]! * b[h]! + b[h + 1]! * b[h + 1]! + b[h + 2]! * b[h + 2]! ? a : b;
  return { bone: head, x: far[h]!, y: far[h + 1]!, z: far[h + 2]! };
}

/** Radians a dragger's snout points aside, toward the side it drags on, from straight ahead. */
export const DRAG_TURN = 50 * DEGREE;
/** Radians its jaw opens on what it drags, where it has no hold clip of its own. */
const DRAG_BITE = 12 * DEGREE;
const dragSnout = new Float64Array(3);
const dragTurn = new Float64Array(4);
const dragAxis = new Float64Array(3);

/**
 * A creature that drags a heavy thing by its mouth, on its left for `side` 1 and its right for -1: its snout points
 * DRAG_TURN that way across the ground, the turn shared along its neck and head and most near the head, and its jaw bites
 * on the thing (its wield's hold clip, else a little open). `solved` is `pose` solved, and is solved again.
 */
export function dragAside(a: CreatureAnim, pose: Pose, solved: Solved, side: number): void {
  const rig = a.rig, { neck, head, jaw } = rig.sections, snout = snoutOf(rig);
  if (head < 0 || !snout) return;
  boneToModel(solved, snout.bone, snout.x, snout.y, snout.z, dragSnout);
  const h = head * 3;
  const fx = dragSnout[0]! - solved.pos[h]!, fy = dragSnout[1]! - solved.pos[h + 1]!, fz = dragSnout[2]! - solved.pos[h + 2]!;
  // The turn from where the clip points it, so it holds the same way whatever the clip does with its head.
  let turn = (side > 0 ? DRAG_TURN : -DRAG_TURN) - detAtan2(fx, fz);
  turn -= Math.floor((turn + PI) / TAU) * TAU;
  // The jaw's hinge, across the head, found before the head turns: the head's own frame turns with it.
  const flat = Math.sqrt(fx * fx + fz * fz);
  if (jaw >= 0 && !a.wieldHold && flat > 1e-6) quatUnrotate(solved.rot, head * 4, fz / flat, 0, -fx / flat, dragAxis, 0);
  const n = neck.length + 1, total = (n * (n + 1)) / 2;
  for (let k = 0; k < n; k++) {
    const b = k < neck.length ? neck[k]! : head, p = rig.parent[b]!;
    // Up, in the bone's parent's frame, so it turns about the upright line whatever its parent's turn.
    if (p >= 0) quatUnrotate(solved.rot, p * 4, 0, 1, 0, dragTurn, 0);
    else { dragTurn[0] = 0; dragTurn[1] = 1; dragTurn[2] = 0; }
    quatAxis(dragTurn, 0, dragTurn[0]!, dragTurn[1]!, dragTurn[2]!, (turn * (k + 1)) / total);
    quatMul(pose.rot, b * 4, dragTurn, 0, pose.rot, b * 4);
  }
  if (a.wieldHold) biteDown(a, pose);
  else if (jaw >= 0 && flat > 1e-6 && fy * fy < 16 * flat * flat) {
    quatAxis(dragTurn, 0, dragAxis[0]!, dragAxis[1]!, dragAxis[2]!, DRAG_BITE);
    quatMul(pose.rot, jaw * 4, dragTurn, 0, pose.rot, jaw * 4);
  }
  solve(rig, pose, solved);
}

/** Metres short of a wall at which a head begins to turn from it, and the most its neck turns, in radians. */
const ASIDE_SLACK = 0.3;
const ASIDE_MOST = 0.6;
const asidePoint = new Float64Array(3);
const asideTurn = new Float64Array(4);
const asideAxis = new Float64Array(3);

/**
 * A head come up to a wall turns aside from it, the turn shared along the neck and most near the head: from the pose
 * and the walls alone, so the server's bites and hits find the head where every client draws it.
 */
function turnAside(rig: Rig, pose: Pose, solved: Solved, world: CollisionWorld, x: number, y: number, z: number, yaw: number, size: number): void {
  const { neck, head } = rig.sections;
  if (head < 0 || neck.length === 0 || !(rig.capR[head]! > 0)) return;
  const h = head * 3;
  boneToModel(solved, head, (rig.capA[h]! + rig.capB[h]!) / 2, (rig.capA[h + 1]! + rig.capB[h + 1]!) / 2, (rig.capA[h + 2]! + rig.capB[h + 2]!) / 2, asidePoint);
  const co = detCos(yaw), sn = detSin(yaw), r = rig.capR[head]! * size, reach = r + ASIDE_SLACK;
  const hx = x + size * (co * asidePoint[0]! + sn * asidePoint[2]!), hy = y + size * asidePoint[1]!, hz = z + size * (co * asidePoint[2]! - sn * asidePoint[0]!);
  if (nothingBuilt(world, hx, hz, reach, hy - reach, hy + reach)) return;
  const depth = wallDepth(world, hx, hy - reach, hz, reach);
  if (!(depth > 0)) return;
  // The way out of the wall in its own frame: toward its left is +X. Straight on, it turns the way its head already leans.
  const out = co * wallOut.x - sn * wallOut.z;
  const side = out > 0.05 ? 1 : out < -0.05 ? -1 : asidePoint[0]! >= 0 ? 1 : -1;
  const amount = (depth < reach ? depth / reach : 1) * ASIDE_MOST * side;
  let total = 0;
  for (let k = 0; k < neck.length; k++) total += k + 1;
  for (let k = 0; k < neck.length; k++) {
    const b = neck[k]!, p = rig.parent[b]!;
    // Up, in the bone's parent's frame, so it turns about the upright line whatever its parent's turn.
    if (p >= 0) quatUnrotate(solved.rot, p * 4, 0, 1, 0, asideAxis, 0);
    else { asideAxis[0] = 0; asideAxis[1] = 1; asideAxis[2] = 0; }
    quatAxis(asideTurn, 0, asideAxis[0]!, asideAxis[1]!, asideAxis[2]!, (amount * (k + 1)) / total);
    quatMul(pose.rot, b * 4, asideTurn, 0, pose.rot, b * 4);
  }
  solve(rig, pose, solved);
}

/** What species `i` of `reg` plays on `rig`: one way for the server and every client. */
export function speciesAnim(reg: Registry, i: number, rig: Rig): CreatureAnim {
  const a = new CreatureAnim(rig, reg.runAt[i]!, reg.move[i]?.swimSpeed ?? 0, reg.groundActions[i], reg.move[i]?.strafe === false, reg.move[i]?.aquatic === true);
  const w = reg.wield[i];
  if (w) a.arm(w.actions, w.def.hold?.clip, w.def.hold?.bones ?? []);
  return a;
}

/** What each species of `reg` drawn on a rig of its own plays, by content index. `rigOf` finds a species' rig. */
export function creatureAnims(reg: Registry, rigOf: (d: SpeciesDef) => Rig | null | undefined, puppy?: Rig): (CreatureAnim | null)[] {
  return reg.defs.map((d, i) => {
    if (d?.type !== "species" || d.skeleton === undefined || d.skeleton === HUMAN.id) return null;
    const rig = rigOf(d) ?? (d.family ? rigOf(reg.defs[reg.family[i]!] as SpeciesDef) : null);
    const adult = rig ? speciesAnim(reg, i, rig) : null;
    if (adult && d.id === PITBULL_BODY && puppy) adult.puppy = speciesAnim(reg, i, puppy);
    return adult;
  });
}
