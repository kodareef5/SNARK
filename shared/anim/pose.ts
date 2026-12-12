// humanPose is a pure function of the replicated AnimState and the tick, so the server's hit test and every client's
// drawing get the same pose. The lower body follows the direction of travel and the upper body follows the look. A client
// may also give it a Gait, which puts the legs where the ground the body covered says (shared/anim/gait.ts).

import { PI, TAU, clamp, detAtan2, detCos, detSin } from "../math/scalar.ts";
import { quatAxis, quatIdentity, quatMul, quatMulConj, quatNlerp, quatNormalize, quatRotate, quatUnrotate } from "../math/quat.ts";
import { Pose, blendPose, sampleClip, type Clip, type ClipSet } from "./clip.ts";
import { poseSportArms } from "./sport-throw.ts";
import { FlightJoints, footStart, gaitClip, gaitShares, playGaits, tickPhase, type Gait, type GaitClip } from "./gait.ts";
import { B_FINGERS_R, B_FINGERTIPS_L, B_FINGERTIPS_R, B_PROP_L, B_PROP_R, B_FOOT_R, B_UPPER_ARM_L, B_UPPER_ARM_R, B_LOWER_ARM_L, B_LOWER_ARM_R, B_CHEST, B_HAND_L, B_HAND_R, B_FINGERS_L, B_FOOT_L, B_HEAD, B_HIPS, B_LOWER_LEG_L, B_LOWER_LEG_R, B_NECK, B_SHOULDER_L, B_SHOULDER_R, B_SPINE, B_UPPER_CHEST, B_UPPER_LEG_L, B_UPPER_LEG_R, HUMAN, HUMAN_BONES } from "./human.ts";
import { solve, Solved } from "./skeleton.ts";

import { TICK_RATE } from "../coords.ts";
import { bootThrust, GLIDE_DIVING, GLIDE_FLARED, GLIDE_TRIM, JET_AIM_MOST, JET_BOOST, JET_FIST, JET_UP, JET_HOVER, JET_LIFT, MODE_FLYER, MODE_SWIM, MODE_WALK, STANCE_CROUCH, STANCE_PRONE, STANCE_STAND } from "../sim/character.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_NONE, ACT_RELOAD, ACT_SWING, EQUIP_TICKS, HOLD_BOW, HOLD_CARRY, HOLD_HANDS, HOLD_PICK, HOLD_PISTOL, HOLD_RIFLE, HOLD_SPEAR, HOLD_THROW, HOLD_TOOL, POSE_BALL, POSE_LAUNCHER, POSE_PLAIN, POSE_SIGHTED, SWING_TICKS } from "../sim/weapon.ts";
import { BALL_TICKS } from "../sim/balls.ts";
import { toward } from "./ik.ts";
import { cradle } from "./hold.ts";
import { emotePose } from "./emote.ts";
import { EMOTES, emoteClipId, emoteOf } from "./emotes.ts";
import { lieStep, lyingShare, react as reactPose, REACT_CREATURE_DOWN, stepShare } from "./reactions.ts";

/** The three parts of a packed AnimState. Replication sends each part only when it changes. */
export const ANIM_MOTION_BITS = 12;
export const ANIM_LOOK_BITS = 6;
export const ANIM_ACTION_BITS = 14;
export const ANIM_MOTION_MASK = 0xfff;
/** The speed, stance and domain bits that determine the stride rate. */
export const ANIM_STRIDE_MASK = 0xf0f;
export const OWN_STRIDE_BITS = 14;

/** Zero marks a body without a grounded walking sample. */
export function ownStrideWord(speed: number, stance: number, offset: number): number {
  return 1 + (((stance * 16 + speed) << 8) | offset);
}

/** Prediction follows this sample only while it uses the same grounded stride rate. */
export function predictedStride(word: number, state: AnimState): number {
  const offset = (word - 1) & 255;
  return state.mode === MODE_WALK && state.grounded && ownStrideWord(state.speed, state.stance, offset) === word ? offset : -1;
}
export const ANIM_LOOK_SHIFT = 12;
export const ANIM_ACTION_SHIFT = 18;

export function animPitch(word: number): number {
  const look = (word >>> ANIM_LOOK_SHIFT) & 63;
  return look >= 32 ? look - 64 : look;
}

/** Fractional look steps between the same two pose words on a watcher and in rewind. */
export function blendPitch(first: number, second: number, share: number, selected = share < .5 ? first : second): number {
  let from = animPitch(first), to = animPitch(second);
  const a = (first >>> 8) & 7, b = (second >>> 8) & 7;
  // Ordinary swim looks carry depth trim. A surging swimmer's look carries the whole body's pitch.
  if ((a === 4 && (b === 5 || b === 6)) || (b === 4 && (a === 5 || a === 6))) {
    if (((selected >>> 8) & 7) === 4) return a === 4 ? from : to;
    if (a === 4) from = 0; else to = 0;
  }
  return from + (to - from) * share;
}

/** Metres per second per unit of `AnimState.speed`. */
export const SPEED_STEP = 0.6;
export const SPEED_MAX = 15;
/** Steps in a full turn of `AnimState.dir`. */
export const DIR_STEPS = 16;
/**
 * A body that does not strafe goes only forward or backward, so its direction bits carry that and how fast it turns:
 * DIR_STEPS / 2 or none, plus its turn in steps toward its left, -TURN_STEPS to TURN_STEPS. Read as a direction, its bits
 * still say forward or backward.
 */
export const TURN_STEPS = 3;
/** Steps of `AnimState.pitch` from level to straight up. */
export const PITCH_STEPS = 31;

/**
 * A creature in its own flight (MODE_FLYER), with the flyers' contracts (planning/reference/flyers-plan.md, FL0), has
 * its motion bits laid out anew, since in flight it neither crouches, strafes, swims nor stands: its speed through the air
 * in FLY_SPEED_STEP units in the speed bits (30 m/s at most), its bank in the direction bits, ANIM_FLYING in the stance
 * bits, and its climb in the two bits a swimmer and a faller use. Any other body packs as it did. FL4 poses it.
 */
export const FLY_SPEED_STEP = 2;
/** The stance bits' value for a body in flight. No stance is 3. */
export const ANIM_FLYING = 3;
/**
 * `AnimState.bank`, from -BANK_STEPS to BANK_STEPS: how far, in BANK_STEP radians, it faces to the left of the way it
 * travels, as when it turns left and its velocity lags its facing. FL4 rolls it toward that side. 0 at no speed.
 */
export const BANK_STEPS = 7;
export const BANK_STEP = PI / 32;
/** `AnimState.climb`: the way it travels, level, rising above 15 degrees, falling below 15, and falling below 45. */
export const CLIMB_LEVEL = 0;
export const CLIMB_UP = 1;
export const CLIMB_DOWN = 2;
export const CLIMB_DIVE = 3;
/** The sines of 15 and 45 degrees, written out so both engines compare the same numbers. */
const SIN_15 = 0.25881904510252074;
const SIN_45 = 0.7071067811865476;

/**
 * A creature's cues (shared/anim/creature.ts), sent beside the pose state as one word: knocked out in bit 0, then a CUE_
 * for what its whole body goes through and the low byte of its first tick, then a LAYER_ for what plays over that and
 * the low byte of its first tick. The server clears a cue before its start can be counted twice. Then states that last
 * (protocol 11): held in bit 22 (CUE_HELD), a corpse in bit 23 (CUE_DEAD), its hurt stage in two bits from bit 24, a
 * corpse's decay stage in bits 26–27 (a living creature uses bit 26 for rivalry), and its pair's mating in three from bit 28.
 */
export const CUE_BITS = 32;
const CUE_SPORT = 0x80000000;

/** During a sports throw the hold bits select its grip and the inactive creature cue clock carries its release charge. */
export function sportCue(cue: number, grip: number, power: number): number {
  if (!grip && !(cue & CUE_SPORT)) return cue;
  const clock = (cue & 14) === 0 ? (cue & ~0xff0) | ((grip ? power : 0) << 4) : cue;
  return ((clock & ~CUE_SPORT) | (grip ? CUE_SPORT : 0)) >>> 0;
}
export const CUE_NONE = 0;
export const CUE_STARTLE = 1;
/** Landing from a fall or setting down from flight; knocked out, coming to the ground from its limp fall. */
export const CUE_LAND = 2;
/** Going down when knocked out, getting up when not. */
export const CUE_TORPOR = 3;
/**
 * The flyers' contracts (planning/reference/flyers-plan.md): a flyer taking off, and its barrel roll.
 * A creature that carries in its feet has HOLD_CARRY as its hold, as a survivor carrying in her arms does, so its grab
 * and its letting go can begin at its action's start and need no cue.
 */
export const CUE_TAKEOFF = 4; // A walker jumps and a flyer takes off.
export const CUE_ROLL = 5;
/** On a body (CUE_DEAD), for as long as it lies: it died in its own flight, and goes limp from its death in the air. */
export const CUE_FELL = 6;
/** A rider activated the species’ roar. Its native call and voice share this timestamp. */
export const CUE_ROAR = 7;
export const LAYER_NONE = 0;
export const LAYER_FLINCH = 1;
export const LAYER_EAT = 2;
export const LAYER_SHELL = 3;
// A collector and a retracting shell are mutually exclusive. Both occupy the two-bit species layer.
export const LAYER_COLLECT = 3;
export const CUE_OUT = 1;
/** In a survivor's arms or carried by a creature. */
export const CUE_HELD = 1 << 22;
/** A body that lies where it fell, to be harvested. */
export const CUE_DEAD = 1 << 23;
export const CUE_HURT_SHIFT = 24;
export const CUE_DECAY_SHIFT = 26;
/** On a living creature only. A corpse uses these bits for its decay stage. */
export const CUE_RIVALRY = 1 << CUE_DECAY_SHIFT;
/** On a living survivor, the same bit: it looks through a sight (server/gaze.ts), and its glass glints to those it faces (D1083). */
export const CUE_SCOPED = 1 << CUE_DECAY_SHIFT;
/**
 * The second decay bit on living survivors marks a body whose motion bits are laid out for the air: active chest thrust,
 * with its mode less one in three bits from bit 8, or an open glider, with ANIM_GLIDE and its phase there.
 */
export const CUE_JET = 1 << (CUE_DECAY_SHIFT + 1);
/** The mode field's value for a glider at trim; the two above it are its dive and its flare. The jet's modes end at 4. */
export const ANIM_GLIDE = 5;
/** Bit 11 of the glider's layout, which a glider leaves clear: a suit coasting on its line, with no thrust and no wings. */
export const ANIM_COAST = 1 << 11;
export const CUE_MATING_SHIFT = 28;
/** On a living survivor, the first mating bit: knocked off its feet, it lies as its ragdoll does (shared/anim/human-fall.ts). */
export const CUE_DOWN = 1 << CUE_MATING_SHIFT;
/** On a living survivor, the other two mating bits: Sir. EE is out beside it, and he leads it (server/ee/ee.ts). */
export const CUE_EE_OUT = 1 << (CUE_MATING_SHIFT + 1);
export const CUE_EE_LEADS = 1 << (CUE_MATING_SHIFT + 2);

/** A living body switches its entity origin from feet to hips for a physical fall. Creatures reuse the survivor cue bit for mating. */
export function fallFrameChanged(survivor: boolean, cueA: number, reactA: number, cueB: number, reactB: number): boolean {
  return survivor ? ((cueA ^ cueB) & CUE_DOWN) !== 0 : (reactA === REACT_CREATURE_DOWN) !== (reactB === REACT_CREATURE_DOWN);
}

/**
 * A survivor's emote (protocol 37), its own word beside the pose and the cues: the emote's number in shared/anim/emotes.ts
 * (0 for none) in the low EMOTE_ID_BITS, the low 16 bits of its first tick, its role (EMOTE_SOLO, EMOTE_SYNCED: in step
 * with every body playing it so, EMOTE_LEAD and EMOTE_PARTNER: the two sides of a pair), and whether it plays mirrored.
 */
export const EMOTE_BITS = 29;
/** A survivor's reaction to a blow, its own word beside the emote: shared/anim/reactions.ts lays it out. */
export const REACT_BITS = 32;
export const EMOTE_ID_BITS = 10;
export const EMOTE_START_SHIFT = 10;
export const EMOTE_ROLE_SHIFT = 26;
export const EMOTE_MIRROR = 1 << 28;
export const EMOTE_SOLO = 0;
export const EMOTE_SYNCED = 1;
export const EMOTE_LEAD = 2;
export const EMOTE_PARTNER = 3;

/** Whether direction bits say backward: more than a quarter turn from the facing. */
export function backward(dir: number): boolean {
  const off = dir <= DIR_STEPS / 2 ? dir : DIR_STEPS - dir;
  return off > DIR_STEPS / 4;
}

/** The turn in the direction bits of a body that does not strafe, -TURN_STEPS to TURN_STEPS, toward its left. */
export function turnOf(dir: number): number {
  const s = backward(dir) ? dir - DIR_STEPS / 2 : dir >= DIR_STEPS / 2 ? dir - DIR_STEPS : dir;
  return s > TURN_STEPS ? TURN_STEPS : s < -TURN_STEPS ? -TURN_STEPS : s;
}

/**
 * The turn a body shows, in steps, from its yaw's change over a tick (1/65536 turns) against the most it turns a tick:
 * at most `most` steps from `was`, the turn it showed a tick before, so each tick moves it a step. A change past twice
 * its rate was no turn but a jump.
 */
export function turnSteps(change: number, rate: number, was: number, most = 1): number {
  const d = ((change + 32768) & 0xffff) - 32768;
  let s = rate > 0 && d <= 2 * rate && d >= -2 * rate ? Math.floor((d * TURN_STEPS) / rate + 0.5) : 0;
  if (s > TURN_STEPS) s = TURN_STEPS;
  else if (s < -TURN_STEPS) s = -TURN_STEPS;
  return s > was + most ? was + most : s < was - most ? was - most : s;
}

/** The worst hurt and decay stage. 0 is unhurt, or fresh. */
export const STAGE_WORST = 3;
/** The last step of a pair's mating: 1 as it begins, rising to this as it ends, 0 when not mating. */
export const MATING_STEPS = 7;

/**
 * A living body's hurt stage, as every client sees it: 0 above three quarters of its health, then one more for each
 * quarter lost. Its health itself is never sent, so the stage tells no more than a glance at it would.
 */
export function hurtStage(health: number, max: number): number {
  if (!(max > 0) || health >= max * 0.75) return 0;
  return health >= max * 0.5 ? 1 : health >= max * 0.25 ? 2 : 3;
}

/**
 * In the word alone: a swing that is a pick's blow, with a tool in hand; with empty hands, a flying punch winding. No body's
 * act is ever this (shared/sim/weapon.ts stops at ACT_COOL).
 */
export const ACT_PICK = 7;

/** Everything a pose depends on besides the tick, as whole numbers. */
export class AnimState {
  mode = MODE_WALK;
  grounded = true;
  /** Horizontal speed in SPEED_STEP units, 0..SPEED_MAX. */
  speed = 0;
  /** Direction of travel relative to facing, in sixteenths of a turn toward the body's left; with a turn, as TURN_STEPS says. */
  dir = 0;
  /** -PITCH_STEPS (down) to PITCH_STEPS (up). */
  pitch = 0;
  /** A surging swimmer's depth-trim strength in thirds, or -1 for ordinary swimming. */
  swimTrim = -1;
  stance = STANCE_STAND;
  /** In flight only (MODE_FLYER), else 0: -BANK_STEPS to BANK_STEPS, and a CLIMB_. `speed` then counts FLY_SPEED_STEP, and `dir` is 0. */
  bank = 0;
  climb = CLIMB_LEVEL;
  /** The act (shared/sim/weapon.ts) in the low three bits, then the hold (HOLD_*) in three. actionStart is the low byte of the act's first tick. */
  action = 0;
  actionStart = 0;
  sportGrip = 0;
  sportPower = 0;
  sportRadius = 0.12;
  /** A swing that is a pick's blow. The word says so with the act no body has, ACT_PICK, in place of the swing's. */
  pick = false;
  /** A flying punch winding in empty hands, since actionStart (setWind). The word says so with ACT_PICK and HOLD_HANDS. */
  wind = false;
  /** Ticks added to the clock so that bodies are out of step. Not replicated. It comes from the entity's index (bodySeed). */
  seed = 0;
  /** A creature's cues, as the word CUE_BITS describes. */
  out = false;
  cue = CUE_NONE;
  cueStart = 0;
  layer = LAYER_NONE;
  layerStart = 0;
  held = false;
  dead = false;
  /** 0 to STAGE_WORST. */
  hurt = 0;
  decay = 0;
  jet = false;
  jetMode = JET_LIFT;
  bootJets = false;
  /** Under an open glider (planning/workstreams/glider.md), and how it flies: GLIDE_TRIM, GLIDE_DIVING or GLIDE_FLARED. */
  glide = false;
  glidePhase = GLIDE_TRIM;
  /** The flight suit coasting on its line (shared/sim/character.ts suitCoasting): in the air, no thrust, no plume. */
  coast = false;

  setJet(mode: number, gear: number): void {
    this.jet = mode !== 0;
    this.jetMode = mode || JET_LIFT;
    this.bootJets = bootThrust(mode, gear, this.speed * SPEED_STEP);
  }

  /** Call it after setJet: an open glider keeps the jet quiet, and takes its place in the word. */
  setGlide(open: boolean, phase: number): void {
    this.glide = open;
    this.glidePhase = open ? phase : GLIDE_TRIM;
    if (open) this.jet = false;
  }

  /** Call it after setGlide: a coast is shown only in the air on foot, with no thrust and no glider. */
  setCoast(on: boolean): void {
    this.coast = on && !this.jet && !this.glide && !this.grounded && this.mode === MODE_WALK;
  }

  /** Call it after setAction: a punch's charge as Body.jetCharge counts it, shown only with empty hands and nothing begun. */
  setWind(charge: number, tick: number): void {
    this.wind = charge > 0 && this.action === HOLD_HANDS << 3;
    if (this.wind) this.actionStart = (tick - (charge - 1)) & 255;
  }
  rivalry = false;
  /** 0, or 1 to MATING_STEPS. */
  mating = 0;
  /** A survivor's emote: its number (0 for none), the low 16 bits of its first tick, its role and whether mirrored. */
  emote = 0;
  emoteStart = 0;
  emoteRole = EMOTE_SOLO;
  emoteMirror = false;
  /** A survivor's reaction to a blow, as shared/anim/reactions.ts packs it; 0 for none. Sent beside the pose and the cues. */
  react = 0;
  /** Offset of the grounded stride clock in 256ths of a turn, or -1 for a locally tracked gait. */
  stride = -1;
  /** A creature with a rider on it, which then plays only the idles that suit one. Not replicated: whoever poses it says. */
  ridden = false;
  /**
   * The share of a turn the body faces, as its yaw does. A body a topple or a rise lays down lies against the facing it
   * had then (shared/anim/reactions.ts). Not replicated: whoever poses a body sets it; NaN lays it against its own.
   */
  facing = Number.NaN;
  /**
   * How its hold is posed (a POSE_ of shared/sim/weapon.ts), its gun's own kick in radians and the ticks that lasts (0 for
   * every gun's), and the ticks of its gun's pause after a shot and of its reload. Not replicated: they are the held
   * item's, which whoever poses a body sets after unpacking it (shared/anim/wield.ts).
   */
  wields = POSE_PLAIN;
  kick = 0;
  kickTicks = 0;
  coolTicks = 0;
  reloadTicks = 0;

  /** Everything but the seed and the cues as one 32-bit number: motion in the low 12 bits, then the look, then the action. */
  pack(): number {
    const motion =
      this.glide && !this.grounded && this.mode === MODE_WALK
        ? this.speed | (this.dir << 4) | ((ANIM_GLIDE + this.glidePhase) << 8)
        : this.coast
        ? this.speed | (this.dir << 4) | (ANIM_GLIDE << 8) | ANIM_COAST
        : this.jet && !this.grounded && this.mode === MODE_WALK
        ? this.speed | (this.dir << 4) | ((this.jetMode-1) << 8) | (this.bootJets ? 1 << 11 : 0)
        : this.mode === MODE_FLYER
        ? this.speed | ((this.bank & 15) << 4) | (ANIM_FLYING << 8) | ((this.climb & 3) << 10)
        : this.mode === MODE_SWIM && this.swimTrim >= 0
        ? this.speed | (this.dir << 4) | ((1 + (this.swimTrim & 1)) << 8) | (1 << 10) | (this.swimTrim < 2 ? 1 << 11 : 0)
        : this.speed | (this.dir << 4) | (this.stance << 8) | (this.mode === MODE_SWIM ? 1 << 10 : 0) | (this.grounded ? 0 : 1 << 11);
    const action = this.sportGrip ? ((this.sportGrip - 1) << 3) | (this.action & 7) : this.pick || this.wind ? (this.action & ~7) | ACT_PICK : this.action;
    return (motion | ((this.pitch & 63) << ANIM_LOOK_SHIFT) | (action << ANIM_ACTION_SHIFT) | ((this.actionStart & 255) << (ANIM_ACTION_SHIFT + 6))) >>> 0;
  }

  /** The cues as one word. A cue that is none stores a start of 0. */
  packCue(): number {
    const cue = this.cue === CUE_NONE ? 0 : (this.cue << 1) | ((this.cueStart & 255) << 4);
    const layer = this.layer === LAYER_NONE ? 0 : (this.layer << 12) | ((this.layerStart & 255) << 14);
    const condition = this.dead ? (this.decay & 3) << CUE_DECAY_SHIFT : (this.rivalry ? CUE_RIVALRY : 0) | (this.jet || this.glide || this.coast ? CUE_JET : 0);
    const lasting = (this.held ? CUE_HELD : 0) | (this.dead ? CUE_DEAD : 0) | ((this.hurt & 3) << CUE_HURT_SHIFT) | condition | ((this.mating & 7) << CUE_MATING_SHIFT);
    return sportCue(((this.out ? CUE_OUT : 0) | cue | layer | lasting) >>> 0, this.sportGrip, this.sportPower);
  }

  /** ACT_NONE stores a start of 0. `hold` may carry HOLD_PICK (poseHold in shared/sim/weapon.ts). */
  setAction(act: number, hold: number, start: number, sportGrip = 0, sportPower = 0): void {
    this.sportGrip = sportGrip; this.sportPower = sportPower;
    if (sportGrip) hold = HOLD_THROW;
    this.action = (act & 7) | ((hold & 7) << 3);
    this.pick = act === ACT_SWING && (hold & HOLD_PICK) !== 0;
    this.wind = false;
    this.actionStart = act === ACT_NONE ? 0 : start & 255;
  }

  /** The emote as one word: EMOTE_BITS describes it. 0 when there is none. */
  packEmote(): number {
    if (this.emote === 0) return 0;
    return ((this.emote & ((1 << EMOTE_ID_BITS) - 1)) | ((this.emoteStart & 0xffff) << EMOTE_START_SHIFT) | ((this.emoteRole & 3) << EMOTE_ROLE_SHIFT) | (this.emoteMirror ? EMOTE_MIRROR : 0)) >>> 0;
  }

  unpackEmote(word: number): void {
    this.emote = word & ((1 << EMOTE_ID_BITS) - 1);
    this.emoteStart = (word >>> EMOTE_START_SHIFT) & 0xffff;
    this.emoteRole = (word >>> EMOTE_ROLE_SHIFT) & 3;
    this.emoteMirror = (word & EMOTE_MIRROR) !== 0;
  }

  unpackCue(cue: number): void {
    this.out = (cue & CUE_OUT) !== 0;
    this.cue = (cue >>> 1) & 7;
    this.cueStart = (cue >>> 4) & 255;
    this.layer = (cue >>> 12) & 3;
    this.layerStart = (cue >>> 14) & 255;
    this.held = (cue & CUE_HELD) !== 0;
    this.dead = (cue & CUE_DEAD) !== 0;
    this.hurt = (cue >>> CUE_HURT_SHIFT) & 3;
    this.decay = this.dead ? (cue >>> CUE_DECAY_SHIFT) & 3 : 0;
    this.jet = !this.dead && (cue & CUE_JET) !== 0;
    this.glide = this.coast = false;
    this.rivalry = !this.dead && (cue & CUE_RIVALRY) !== 0;
    this.mating = (cue >>> CUE_MATING_SHIFT) & 7;
  }

  unpack(word: number, cue = 0, emote = 0, react = 0, stride = -1): void {
    this.stride = stride;
    // What is held is not in the word: it poses as a plain hold until its item is given again.
    this.wields = POSE_PLAIN;
    this.kick = this.kickTicks = this.coolTicks = this.reloadTicks = 0;
    this.ridden = false;
    this.unpackCue(cue);
    this.unpackEmote(emote);
    this.react = react;
    this.speed = word & 15;
    this.swimTrim = -1;
    this.jetMode = JET_LIFT;
    this.bootJets = false;
    this.glidePhase = GLIDE_TRIM;
    if (this.jet) {
      this.dir = (word >>> 4) & 15;
      const air = (word >>> 8) & 7;
      if (air >= ANIM_GLIDE) {
        // The same bit, and the modes the jet leaves free: under a glider, or coasting in the suit, with no thrust.
        this.jet = false;
        this.coast = (word & ANIM_COAST) !== 0;
        this.glide = !this.coast;
        this.glidePhase = this.coast ? GLIDE_TRIM : air - ANIM_GLIDE;
      } else {
        this.jetMode = air + 1;
        this.bootJets = (word & (1 << 11)) !== 0;
      }
      this.mode = MODE_WALK;
      this.grounded = false;
      this.stance = STANCE_STAND;
      this.bank = 0;
      this.climb = CLIMB_LEVEL;
    } else if (((word >>> 8) & 3) === ANIM_FLYING) {
      this.mode = MODE_FLYER;
      this.grounded = false;
      this.stance = STANCE_STAND;
      this.dir = 0;
      this.bank = ((word >>> 4) & 15) >= 8 ? ((word >>> 4) & 15) - 16 : (word >>> 4) & 15;
      this.climb = (word >>> 10) & 3;
    } else {
      this.dir = (word >>> 4) & 15;
      this.stance = (word >>> 8) & 3;
      this.mode = (word & (1 << 10)) !== 0 ? MODE_SWIM : MODE_WALK;
      this.grounded = (word & (1 << 11)) === 0;
      // A swimming body stands and floats, leaving its other stance combinations for depth trim.
      if (this.mode === MODE_SWIM && this.stance !== STANCE_STAND) {
        this.swimTrim = this.stance - 1 + (this.grounded ? 2 : 0);
        this.stance = STANCE_STAND;
        this.grounded = false;
      }
      this.bank = 0;
      this.climb = CLIMB_LEVEL;
    }
    this.pitch = animPitch(word);
    this.action = (word >>> ANIM_ACTION_SHIFT) & 63;
    this.sportGrip = cue & CUE_SPORT ? (this.action >>> 3) + 1 : 0;
    this.sportPower = this.sportGrip && this.cue === CUE_NONE ? (cue >>> 4) & 255 : 0;
    if (this.sportGrip) this.action = (this.action & 7) | (HOLD_THROW << 3);
    const marked = (this.action & 7) === ACT_PICK;
    this.wind = marked && this.action >>> 3 === HOLD_HANDS;
    this.pick = marked && !this.wind;
    if (marked) this.action = (this.action & ~7) | (this.wind ? ACT_NONE : ACT_SWING);
    this.actionStart = (word >>> (ANIM_ACTION_SHIFT + 6)) & 255;
  }

  /** `yaw` and `pitch` are in radians. Set `mode` first: a flyer's speed counts `vy` too, which no other body's does. */
  setMotion(vx: number, vz: number, yaw: number, pitch: number, vy = 0, aquatic = false, bodyTilt = 0): void {
    const s = detSin(yaw);
    const c = detCos(yaw);
    const forward = vx * s + vz * c;
    const left = vx * c - vz * s;
    const swimming = aquatic && this.mode === MODE_SWIM;
    this.swimTrim = -1;
    if (swimming) {
      pitch = detAtan2(vy, Math.sqrt(vx * vx + vz * vz));
      if (bodyTilt !== 0) {
        this.swimTrim = Math.round(Math.abs(pitch) * 6 / PI);
        pitch = bodyTilt * TAU / 65536;
      }
    }
    this.pitch = clamp(Math.floor((pitch / (PI / 2)) * PITCH_STEPS + 0.5), -PITCH_STEPS, PITCH_STEPS);
    if (this.mode === MODE_FLYER) {
      const through = Math.sqrt(vx * vx + vy * vy + vz * vz);
      const speed = Math.floor(through / FLY_SPEED_STEP + 0.5);
      this.speed = speed > SPEED_MAX ? SPEED_MAX : speed;
      this.dir = 0;
      if (this.speed === 0) {
        this.bank = 0;
        this.climb = CLIMB_LEVEL;
        return;
      }
      // Travelling to the right of its facing is facing to the left of its travel.
      this.bank = clamp(Math.floor(-detAtan2(left, forward) / BANK_STEP + 0.5), -BANK_STEPS, BANK_STEPS);
      const rise = vy / through;
      this.climb = rise >= SIN_15 ? CLIMB_UP : rise <= -SIN_45 ? CLIMB_DIVE : rise <= -SIN_15 ? CLIMB_DOWN : CLIMB_LEVEL;
      return;
    }
    const speed = Math.floor(Math.sqrt(vx * vx + vz * vz + (swimming ? vy * vy : 0)) / SPEED_STEP + 0.5);
    this.speed = speed > SPEED_MAX ? SPEED_MAX : speed;
    const turn = detAtan2(left, forward) / TAU;
    this.dir = this.speed === 0 ? 0 : (Math.floor(turn * DIR_STEPS + 0.5) + DIR_STEPS) % DIR_STEPS;
    this.bank = 0;
    this.climb = CLIMB_LEVEL;
  }

  /** For a body that does not strafe, after setMotion: its direction bits keep forward or backward and take `steps` of turn. */
  setTurn(steps: number): void {
    if (this.mode === MODE_FLYER) return;
    const s = steps > TURN_STEPS ? TURN_STEPS : steps < -TURN_STEPS ? -TURN_STEPS : steps;
    this.dir = ((backward(this.dir) ? DIR_STEPS / 2 : 0) + s + DIR_STEPS) % DIR_STEPS;
  }
}

/** `id` is the entity index, so the server and every client get the same seed. */
export function bodySeed(id: number): number {
  return (id * 37) % 1024;
}

/** The survivor's clips a client streams after its first frame, as one group (tools/pack/split.ts): blows, tools, a
 * throw, a soul ball and a glider. */
export const ACT_GROUP = "human/act";
export const ACT_CLIPS: ReadonlySet<string> = new Set([
  "human/punch", "human/punch_cross", "human/jab", "human/cross", "human/chop_a", "human/chop_b", "human/pick_a", "human/pick_b",
  "human/tool_carry", "human/tool_carry_run", "human/tool_swing", "human/spear_thrust", "human/throw", "human/ball_carry", "human/ball_cast",
  "human/glide", "human/glide_dive", "human/glide_flare", "human/glide_folded",
]);

/** A missing gait clip leaves the body at rest. A missing hold or swing clip is skipped. */
export class HumanAnim {
  readonly set: ClipSet;
  readonly idle: Clip | null;
  readonly walk: Clip | null;
  readonly jog: Clip | null;
  readonly sprint: Clip | null;
  readonly fall: Clip | null;
  readonly swimIdle: Clip | null;
  readonly swim: Clip | null;
  readonly crouchIdle: Clip | null;
  readonly crouchWalk: Clip | null;
  readonly proneIdle: Clip | null;
  readonly proneCrawl: Clip | null;
  punch: Clip | null = null;
  punchCross: Clip | null = null;
  /** The blows of shared/anim/strikes.ts, and a tool as it is carried. */
  jab: Clip | null = null;
  cross: Clip | null = null;
  chopA: Clip | null = null;
  chopB: Clip | null = null;
  pickA: Clip | null = null;
  pickB: Clip | null = null;
  toolCarryRun: Clip | null = null;
  toolCarry: Clip | null = null;
  toolSwing: Clip | null = null;
  spearThrust: Clip | null = null;
  throwing: Clip | null = null;
  /** A soul ball (POSE_BALL) as it is carried, and its cast, which its swing plays over the act's length. */
  ballCarry: Clip | null = null;
  ballCast: Clip | null = null;
  readonly bowReady: Clip | null;
  readonly bowDrawn: Clip | null;
  readonly gunAimed: Clip | null;
  readonly gunLowered: Clip | null;
  readonly pistolAimed: Clip | null;
  readonly pistolLowered: Clip | null;
  /** A tube on the shoulder (POSE_LAUNCHER): aimed, lowered, and its reload's hand at the pouch, round at the muzzle and round home. */
  readonly launcherAimed: Clip | null;
  readonly launcherLowered: Clip | null;
  readonly launcherFetch: Clip | null;
  readonly launcherLoad: Clip | null;
  readonly launcherPush: Clip | null;
  /** The reload's poses in the order LAUNCHER_KEYS names them, or null where a clip is missing. */
  readonly launcherReload: readonly Clip[] | null;
  /** Under a glider: at its trim, in a dive, flared, and as it is thrown open (shared/anim/glide-clips.ts). */
  glide: Clip | null = null;
  skateCoast: Clip | null = null;
  skateCarveLeft: Clip | null = null;
  skateCarveRight: Clip | null = null;
  glideDive: Clip | null = null;
  glideFlare: Clip | null = null;
  glideFolded: Clip | null = null;
  /** Each emote's clip by its number (shared/anim/emotes.ts), null for none or one not loaded. */
  readonly emotes: (Clip | null)[];
  /** The gaits of each way of moving, slowest first: on foot, crouched, prone and swimming. */
  readonly standing: readonly GaitClip[];
  readonly crouching: readonly GaitClip[];
  readonly crawling: readonly GaitClip[];
  readonly swimming: readonly GaitClip[];
  /** Shares of the gaits, as gaitShares fills them. */
  readonly w = new Float64Array(3);
  private readonly strideRates = new Float64Array(3 * (SPEED_MAX + 1));

  constructor(set: ClipSet) {
    this.set = set;
    const find = (id: string): Clip | null => {
      const i = set.index.get(id);
      const clip = i === undefined ? null : set.clips[i]!;
      return clip && clip.bones === HUMAN_BONES ? clip : null;
    };
    this.idle = find("human/idle");
    this.walk = find("human/walk");
    this.jog = find("human/jog");
    this.sprint = find("human/sprint");
    this.fall = find("human/fall");
    this.swimIdle = find("human/swim_idle");
    this.swim = find("human/swim");
    this.crouchIdle = find("human/crouch_idle");
    this.crouchWalk = find("human/crouch_walk");
    this.proneIdle = find("human/prone_idle");
    this.proneCrawl = find("human/prone_crawl");
    this.bowReady = find("human/bow_ready");
    this.bowDrawn = find("human/bow_drawn");
    this.gunAimed = find("human/gun_aimed");
    this.gunLowered = find("human/gun_lowered");
    this.pistolAimed = find("human/pistol_aimed");
    this.pistolLowered = find("human/pistol_lowered");
    this.launcherAimed = find("human/launcher_aimed");
    this.launcherLowered = find("human/launcher_lowered");
    this.launcherFetch = find("human/launcher_fetch");
    this.launcherLoad = find("human/launcher_load");
    this.launcherPush = find("human/launcher_push");
    const reload = [this.launcherAimed, this.launcherLowered, this.launcherFetch, this.launcherLoad, this.launcherPush];
    this.launcherReload = reload.every((c) => c !== null) ? (reload as Clip[]) : null;
    this.addSkate(set);
    this.addActs(set);
    this.emotes = [null, ...EMOTES.map((e) => find(emoteClipId(e.id)))];
    const scratch = new Pose(HUMAN_BONES);
    const solved = new Solved(HUMAN_BONES);
    const gaits = (...list: [Clip | null, number][]): GaitClip[] =>
      list.flatMap(([clip, stride]) => (clip ? [gaitClip(clip, stride, footStart(HUMAN, clip, B_FOOT_L, scratch, solved))] : [])).sort((p, q) => p.speed - q.speed);
    this.standing = gaits([this.walk, WALK_STRIDE], [this.jog, JOG_STRIDE], [this.sprint, SPRINT_STRIDE]);
    this.crouching = gaits([this.crouchWalk, CROUCH_STRIDE]);
    // A crawl drags its feet and a swimmer has no ground, so their strides are the speed each plays at its own rate.
    this.crawling = gaits([this.proneCrawl, this.proneCrawl ? (PRONE_SPEED * this.proneCrawl.frames) / TICK_RATE : 0]);
    this.swimming = gaits([this.swim, this.swim ? (SWIM_SPEED * this.swim.frames) / TICK_RATE : 0]);
    for (const [stance, clips] of [[STANCE_STAND, this.standing], [STANCE_CROUCH, this.crouching], [STANCE_PRONE, this.crawling]] as const) {
      for (let s = 1; s <= SPEED_MAX; s++) {
        const speed = s * SPEED_STEP, stride = gaitShares(clips, speed, true, this.w);
        if (stride > 0) this.strideRates[stance * (SPEED_MAX + 1) + s] = speed / (TICK_RATE * stride);
      }
    }
  }

  /** Turns per tick for this grounded speed and stance. */
  strideRate(st: AnimState): number {
    return st.grounded && st.mode === MODE_WALK ? this.strideRates[st.stance * (SPEED_MAX + 1) + st.speed] ?? 0 : 0;
  }

  /** Takes in the act clips (ACT_CLIPS) that `set` holds: a whole pack's at once, and in a client the group's once it has come. */
  addActs(set: ClipSet): void {
    const find = (id: string): Clip | null => {
      const i = set.index.get(id);
      const clip = i === undefined ? null : set.clips[i]!;
      return clip && clip.bones === HUMAN_BONES ? clip : null;
    };
    this.punch = find("human/punch") ?? this.punch;
    this.punchCross = find("human/punch_cross") ?? this.punchCross;
    this.jab = find("human/jab") ?? this.jab;
    this.cross = find("human/cross") ?? this.cross;
    this.chopA = find("human/chop_a") ?? this.chopA;
    this.chopB = find("human/chop_b") ?? this.chopB;
    this.pickA = find("human/pick_a") ?? this.pickA;
    this.pickB = find("human/pick_b") ?? this.pickB;
    this.toolCarryRun = find("human/tool_carry_run") ?? this.toolCarryRun;
    this.toolCarry = find("human/tool_carry") ?? this.toolCarry;
    this.toolSwing = find("human/tool_swing") ?? this.toolSwing;
    this.spearThrust = find("human/spear_thrust") ?? this.spearThrust;
    this.throwing = find("human/throw") ?? this.throwing;
    this.ballCarry = find("human/ball_carry") ?? this.ballCarry;
    this.ballCast = find("human/ball_cast") ?? this.ballCast;
    this.glide = find("human/glide") ?? this.glide;
    this.glideDive = find("human/glide_dive") ?? this.glideDive;
    this.glideFlare = find("human/glide_flare") ?? this.glideFlare;
    this.glideFolded = find("human/glide_folded") ?? this.glideFolded;
  }

  /** A visible skateboard asks for the captured poses after the boot pack has arrived. */
  addSkate(set: ClipSet): void {
    const take = (id: string): Clip | null => {
      const i = set.index.get("human/skate/" + id);
      const clip = i === undefined ? null : set.clips[i];
      return clip?.bones === HUMAN_BONES ? clip : null;
    };
    this.skateCoast = take("coast");
    this.skateCarveLeft = take("carve_left");
    this.skateCarveRight = take("carve_right");
  }

  /** Takes in emote clips that came later (a client streams them after the first frame). */
  addEmotes(set: ClipSet): void {
    EMOTES.forEach((e, i) => {
      const k = set.index.get(emoteClipId(e.id));
      const clip = k === undefined ? null : set.clips[k]!;
      if (clip && clip.bones === HUMAN_BONES) this.emotes[i + 1] = clip;
    });
  }

  /** The gaits that move a body in this state. */
  gaitsOf(st: AnimState): readonly GaitClip[] {
    if (st.mode === MODE_SWIM) return this.swimming;
    if (!st.grounded) return NO_GAITS;
    return st.stance === STANCE_PRONE ? this.crawling : st.stance === STANCE_CROUCH ? this.crouching : this.standing;
  }
}

const NO_GAITS: readonly GaitClip[] = [];

/**
 * Metres one turn of each clip carries the body, measured from the clips: how fast the planted foot goes back
 * (tests/creatures/gait.test.ts). Each plays alone at its stride over its length, the walk at 0.9 m/s, the jog at 5.9 and the
 * sprint at 8.9, and they blend in step between.
 */
export const WALK_STRIDE = 1.2;
const JOG_STRIDE = 5.47;
const SPRINT_STRIDE = 5.94;
const CROUCH_STRIDE = 1.27;
/** The speeds at which a crawl and a swim play at their own rate. */
const PRONE_SPEED = 0.6;
const SWIM_SPEED = 2.4;
/** Swim clips put the water's surface at the origin. It is SWIM_FLOAT of a 1.8 m body above a swimmer's feet. */
export const SWIM_LIFT = 1.35;
/** A swimmer pitches about this height, where its body lies when level. */
const SWIM_PIVOT = 1.25;
/** Share of the look pitch taken by each of the three spine bones, the neck, and the head. */
const PITCH_SPINE = 0.14;
const PITCH_NECK = 0.2;
const PITCH_HEAD = 0.3;

/** A swing takes the upper body: the spine through the hands, then the fingers and props. The legs keep their gait. */
const UPPER_FROM = B_SPINE;
const UPPER_TO = B_UPPER_LEG_L;
const HANDS_FROM = B_FINGERS_L;
/** Ticks to ease a swing in and out. A blow of shared/anim/strikes.ts leaves and meets its rest pose within them. */
const SWING_IN = 2;
const SWING_OUT = 4;
/** A carried tool is on the right arm alone: the shoulder through the hand, then its fingers, prop and fingertips. */
const CARRY_FROM = B_SHOULDER_R;
const CARRY_TO = B_UPPER_LEG_L;

const spearHands = new Solved(HUMAN_BONES);
const haft = new Float64Array(3);

/** The shaft starts in the right palm and passes through the supporting hand. */
function spearGrip(pose: Pose): void {
  solve(HUMAN, pose, spearHands);
  const p = spearHands.pos, left = B_PROP_L * 3, right = B_PROP_R * 3;
  quatUnrotate(spearHands.rot, B_HAND_R * 4, p[left]! - p[right]!, p[left + 1]! - p[right + 1]!, p[left + 2]! - p[right + 2]!, haft, 0);
  if (Math.abs(haft[0]!) + Math.abs(haft[1]!) + Math.abs(haft[2]!) > .001) {
    toward(pose.rot, B_PROP_R * 4, 0, 0, 1, haft[0]!, haft[1]!, haft[2]!);
  }
}

/** 0 to 1, leaving and arriving level. */
export function smooth(t: number): number {
  return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
}

/** Ticks since a state's act began, at `tick`. A pose drawn a moment before the act's first tick wraps above 250, and that counts as 0. */
export function actElapsed(st: AnimState, tick: number): number {
  if ((st.action & 7) === ACT_NONE) return 0;
  let e = (tick - st.actionStart) % 256;
  if (e < 0) e += 256;
  return e > 250 ? 0 : e;
}

/** How much of a swing `e` ticks old is in the pose, 0 to 1. */
export function swingShare(e: number): number {
  return smooth(e < SWING_IN ? e / SWING_IN : (SWING_TICKS - e) / SWING_OUT);
}

/** Ticks to ease a ball's cast in and out. Its keys leave and meet the ball's carry within them. */
const CAST_IN = 2;
const CAST_OUT = 4;

/** Whether `st` holds a soul ball, whose swing is a cast (shared/anim/strikes.ts) and not a throw. */
export function holdsBall(st: AnimState): boolean {
  return st.action >>> 3 === HOLD_THROW && st.wields === POSE_BALL;
}

/** The tick of a ball's cast `e` ticks into its act, which lasts the state's coolTicks, or BALL_TICKS where it gives none. */
export function castTick(st: AnimState, e: number): number {
  const ticks = st.coolTicks > 0 ? st.coolTicks : BALL_TICKS;
  return ticks === BALL_TICKS ? e : (e * BALL_TICKS) / ticks;
}

/** How much of a ball's cast `t` ticks into it is in the pose, 0 to 1. */
export function castShare(t: number): number {
  return smooth(t < CAST_IN ? t / CAST_IN : (BALL_TICKS - t) / CAST_OUT);
}

/** Ticks for a bow to come up as the draw begins and go down after the shot, and for a gun to come down for loading. */
const BOW_RAISE = 9;
const BOW_LOWER = 6;
const GUN_LOWER = 5;
/** A gun kicks up by this many radians when it fires and settles over KICK_TICKS. */
const KICK = 0.09;
const KICK_TICKS = 5;

/**
 * A launcher's reload, as shares of its ticks: at each, the pose it has reached (an index into HumanAnim.launcherReload:
 * aimed, lowered, fetch, load, push). It lowers the tube, takes a round from the pouch, brings it to the muzzle, pushes it
 * home and shoulders the tube again, eased from each to the next.
 */
const LAUNCHER_KEYS: readonly (readonly [number, number])[] = [[0, 0], [0.12, 1], [0.3, 2], [0.36, 2], [0.58, 3], [0.72, 4], [0.78, 4], [1, 0]];
/** The shares of a launcher's reload at which the round is in the off hand, at the muzzle, and home in the tube. */
export const LAUNCHER_FETCHED = 0.3;
export const LAUNCHER_AT_MUZZLE = 0.58;
export const LAUNCHER_HOME = 0.72;
/** Ticks a gun's own kick takes to come up, and how far its shot shoves the right shoulder back and the back over, for each radian of it. */
const KICK_RISE = 1.5;
const SHOVE_TURN = 0.9;
const SHOVE_LEAN = 0.35;

/** The bones that carry each hand from the hips, the left's and the right's. */
const HAND_CHAINS = [
  [B_SPINE, B_CHEST, B_UPPER_CHEST, B_SHOULDER_L, B_UPPER_ARM_L, B_LOWER_ARM_L, B_HAND_L],
  [B_SPINE, B_CHEST, B_UPPER_CHEST, B_SHOULDER_R, B_UPPER_ARM_R, B_LOWER_ARM_R, B_HAND_R],
] as const;
const hands = new Float64Array(24);

/** Writes to `hands` at `at` how each hand of `p` is turned from the hips, or with `carried` false how its forearm is. */
function handTurns(p: Pose, at: number, carried: boolean): void {
  for (let side = 0; side < 2; side++) {
    const chain = HAND_CHAINS[side]!, o = at + side * 4;
    quatIdentity(hands, o);
    for (let k = 0; k < chain.length - (carried ? 0 : 1); k++) quatMul(hands, o, hands, o, p.rot, chain[k]! * 4);
  }
}

/**
 * Blends the upper body of `from` toward `to` by `t` into `from`, as blendPose does, and then turns each hand the share
 * `t` of the way between where the two poses have it from the hips. Joints blended one by one swing a hand, and a tube in
 * it, through ways neither pose has.
 */
function blendHeld(from: Pose, to: Pose, t: number): void {
  handTurns(from, 0, true);
  handTurns(to, 8, true);
  blendPose(from, from, to, t, UPPER_FROM, UPPER_TO);
  handTurns(from, 16, false);
  for (let side = 0; side < 2; side++) {
    quatNlerp(hands, side * 4, hands, side * 4, hands, 8 + side * 4, t);
    quatMulConj(from.rot, HAND_CHAINS[side]![6] * 4, hands, 16 + side * 4, hands, side * 4);
  }
}

const barrel = new Float64Array(3), sight = new Float64Array(3);

/** Turns the upper chest and both grips together to point the held item along the look. */
function aimGrips(p: Pose, pitch: number, raised: number): void {
  barrel[0] = 0; barrel[1] = 0; barrel[2] = 1;
  for (let bone = B_PROP_R; bone !== B_CHEST; bone = HUMAN.parent[bone]!) {
    quatRotate(p.rot, bone * 4, barrel[0]!, barrel[1]!, barrel[2]!, barrel, 0);
  }
  sight[0] = 0; sight[1] = detSin(pitch); sight[2] = detCos(pitch);
  for (let bone = B_HIPS; bone <= B_CHEST; bone++) {
    quatUnrotate(p.rot, bone * 4, sight[0]!, sight[1]!, sight[2]!, sight, 0);
  }
  toward(q, 0, barrel[0]!, barrel[1]!, barrel[2]!, sight[0]!, sight[1]!, sight[2]!);
  const chest = B_UPPER_CHEST * 4;
  quatMul(q, 0, q, 0, p.rot, chest);
  quatNlerp(p.rot, chest, p.rot, chest, q, 0, raised);
}

/** How far through its reload a launcher is at `e` ticks into it, 0 to 1. */
export function launcherReloadShare(st: AnimState, e: number): number {
  const ticks = st.reloadTicks > 0 ? st.reloadTicks : 1;
  return e <= 0 ? 0 : e >= ticks ? 1 : e / ticks;
}

/** Seconds a glider's wings take to spread once thrown open, and how fast its lean follows its dive or flare, a second. */
const WING_OPEN_SECONDS = 0.3;
const WING_LEAN_RATE = 3.5;
/**
 * Its roll into a turn: radians of roll for each radian a second its way turns, the most turn counted, the seconds the
 * rate is eased over, and the metres it must have moved since it was last drawn for its way to be read.
 */
const WING_BANK = 0.3;
const WING_TURN_MOST = 3;
const WING_TURN_EASE = 0.2;
const WING_MOVED = 0.02;
/** A boost's and a coast's roll for each radian a second their way turns, and the most a boost or a coast leans or rolls. */
const BOOST_BANK = 0.25;
const BOOST_LEAN = 0.96;
/** Ticks a flying punch takes to wind fully as it is drawn; the setting's own may differ, which only the wearer's step reads. */
export const WIND_TICKS = 15;
/** A gliding body rolls about its wings' lashing (GLIDER_LASHING's height). */
const GLIDE_PIVOT = 1.99;

const a = new Pose(HUMAN_BONES);
const b = new Pose(HUMAN_BONES);
const q = new Float64Array(4);
const v = new Float64Array(3);

/**
 * Moves a body's gait on to where it is drawn at `tick`, (x, z) facing `yaw` radians. A body seen for the first time starts
 * at the phase the server poses it at.
 */
export function advanceHuman(anim: HumanAnim, g: Gait, st: AnimState, tick: number, x: number, z: number, yaw: number): void {
  const gaits = anim.gaitsOf(st);
  const elapsed = (tick - g.tick) / TICK_RATE;
  const fromX = g.x, fromZ = g.z;
  // Its feet stay planted as it turns on the spot (client/core/render/planted.ts), so a turn is no walk.
  const metres = g.track(x, z, yaw, tick, st.speed * SPEED_STEP, 0, 1);
  if ((st.jet || st.glide || st.coast) && !st.grounded) {
    const travel = st.speed / SPEED_MAX, direction = st.dir * TAU / DIR_STEPS;
    const fresh = !g.flightJoints || metres < 0;
    const joints = g.flightJoints ??= new FlightJoints();
    joints.step(travel*detCos(direction), travel*detSin(direction), fresh ? -1 : elapsed);
  } else if (g.flightJoints) g.flightJoints = undefined;
  if (st.glide && !st.grounded) {
    const lean = st.glidePhase === GLIDE_DIVING ? 1 : st.glidePhase === GLIDE_FLARED ? -1 : 0;
    if (metres < 0 || !(elapsed >= 0)) {
      // Come into view already flying, it is open.
      g.wingOpen = 1;
      g.wingLean = lean;
    } else {
      g.wingOpen = g.wingOpen === g.wingOpen ? Math.min(1, g.wingOpen + elapsed / WING_OPEN_SECONDS) : 0;
      const was = g.wingLean === g.wingLean ? g.wingLean : lean;
      g.wingLean = was + clamp(lean - was, -elapsed * WING_LEAN_RATE, elapsed * WING_LEAN_RATE);
    }
  } else g.wingOpen = g.wingLean = Number.NaN;
  // A glider, a boost and a coast roll into a turn by how fast their way turns.
  if ((st.glide || st.coast || (st.jet && st.jetMode === JET_BOOST)) && !st.grounded) {
    // How fast its way over the ground turns, for the roll into a turn: from where it was drawn last to where it is now.
    const dx = x - fromX, dz = z - fromZ;
    let rate = 0;
    if (metres < 0 || !(elapsed > 0)) {
      g.wingTurn = 0;
      g.wingHeading = Number.NaN;
    } else if (dx * dx + dz * dz > WING_MOVED * WING_MOVED) {
      const heading = detAtan2(dx, dz);
      if (g.wingHeading === g.wingHeading) {
        let turn = heading - g.wingHeading;
        if (turn > PI) turn -= TAU;
        else if (turn < -PI) turn += TAU;
        rate = clamp(turn / elapsed, -WING_TURN_MOST, WING_TURN_MOST);
      }
      g.wingHeading = heading;
    }
    if (elapsed > 0) g.wingTurn += ((rate - g.wingTurn) * elapsed) / (WING_TURN_EASE + elapsed);
  } else {
    g.wingHeading = Number.NaN;
    g.wingTurn = 0;
  }
  if (st.stride >= 0 && st.grounded && st.mode === MODE_WALK) {
    g.phase = groundedStride(anim, st, tick);
    return;
  }
  const stride = gaitShares(gaits, g.speed, true, anim.w);
  if (metres < 0) g.phase = tickPhase(tick + st.seed, g.speed, stride);
  else g.step(metres, stride);
}

function groundedStride(anim: HumanAnim, st: AnimState, tick: number): number {
  const turns = (tick + st.seed) * anim.strideRate(st) + st.stride / 256;
  return turns - Math.floor(turns);
}

/** Plays the gaits at `speed` over the idle, in step at `phase`, or at the phase the tick gives where that is NaN. Returns their share. */
function locomote(anim: HumanAnim, idle: Clip | null, gaits: readonly GaitClip[], t: number, speed: number, phase: number, reverse: boolean, out: Pose): number {
  const stride = gaitShares(gaits, speed, true, anim.w);
  let total = 0;
  for (let i = 0; i < gaits.length; i++) total += anim.w[i]!;
  if (total < 1) loop(idle, t, out);
  return playGaits(gaits, anim.w, phase === phase ? phase : tickPhase(t, speed, stride), reverse, out, a, b);
}

/** Plays the clip at one frame per tick. */
function loop(clip: Clip | null, tick: number, out: Pose): void {
  if (!clip) out.rest();
  else sampleClip(clip, tick, out);
}

/** The axis (ax, ay, az) is in the parent's space. */
function turn(pose: Pose, bone: number, ax: number, ay: number, az: number, angle: number): void {
  if (angle === 0) return;
  quatAxis(q, 0, ax, ay, az, angle);
  quatMul(pose.rot, bone * 4, q, 0, pose.rot, bone * 4);
}

/**
 * `tick` may fall between ticks, for drawing. With `gait` the legs are where that says, and without it where the tick puts them.
 * `upright` keeps the back as its clip has it, and only the neck and head and raised arms follow the look, as a prone body's
 * do: the viewer's own body in first person, whose eye does not bend over with its back (client/core/render/characters.ts).
 * `lieAt`, a reactions.ts lyingStep, lays it down that far in place of its reaction, for a pose many bodies share.
 */
export function humanPose(anim: HumanAnim, st: AnimState, tick: number, out: Pose, gait: Gait | null = null, upright = false, lieAt = -1): void {
  const t = tick + st.seed;
  // Going down or getting up, its hips turn back from its travel as it lies, by its state alone, so every machine lays it
  // over the same way round; and it goes at the speed its state says, as the server poses it, not a gait's eased speed.
  const lies = lieAt >= 0 ? stepShare(lieAt) : lyingShare(st.react, tick);
  const clocked = st.stride >= 0 && st.grounded && st.mode === MODE_WALK;
  const speed = gait && lies <= 0 && !clocked ? gait.speed : st.speed * SPEED_STEP;
  const phase = clocked ? groundedStride(anim, st, tick) : gait ? gait.phase : Number.NaN;
  // Travelling backward plays the gait in reverse with the hips turned the other way.
  let twist = st.dir <= DIR_STEPS / 2 ? st.dir : st.dir - DIR_STEPS;
  const reverse = twist > DIR_STEPS / 4 || twist < -DIR_STEPS / 4;
  if (reverse) twist = twist > 0 ? twist - DIR_STEPS / 2 : twist + DIR_STEPS / 2;
  let twistAngle = (twist / DIR_STEPS) * TAU;
  const pitch = (st.pitch / PITCH_STEPS) * (PI / 2);
  let bodyPitch = 0;
  let spineShare = PITCH_SPINE;

  if (st.mode === MODE_SWIM) {
    const k = locomote(anim, anim.swimIdle, anim.swimming, t, speed, phase, false, out);
    out.root[1]! += SWIM_LIFT;
    // A swimmer's whole body tips toward its look, more the faster it goes.
    bodyPitch = pitch * k;
    twistAngle = 0;
  } else if ((st.jet || st.coast) && !st.grounded) {
    loop(anim.idle, t, out);
    const travel = st.speed / SPEED_MAX, direction = st.dir * TAU / DIR_STEPS;
    const forward = travel*detCos(direction), left = travel*detSin(direction);
    const joints = gait?.flightJoints?.bend;
    const pitchLag = clamp((joints?.[0] ?? forward)-forward,-0.22,0.22);
    const rollLag = clamp((joints?.[1] ?? left)-left,-0.22,0.22);
    const legLag = clamp((joints?.[2] ?? forward)-forward,-0.32,0.32);
    const sideLag = clamp((joints?.[3] ?? left)-left,-0.32,0.32);
    const drift = detSin(t*0.12), sway = detSin(t*0.077+1.2);
    const coast = !st.jet, up = st.jet && st.jetMode === JET_UP, fist = st.jet && st.jetMode === JET_FIST, dash = st.jet && st.jetMode === JET_BOOST;
    const carve = gait && (dash || coast) ? clamp(gait.wingTurn * BOOST_BANK, -0.5, 0.5) : 0;
    // A coast faces its way, so only its lag and its turn roll it.
    const bank = clamp(-((coast ? 0 : left*(dash ? 0.78 : 0.49)) + carve + 0.55*rollLag + 0.025*sway), -BOOST_LEAN, BOOST_LEAN);
    // A boost leans over along its aim: further diving, less climbing. A coast lies along its way, whatever the look.
    const aim = clamp(pitch, -JET_AIM_MOST, JET_AIM_MOST);
    const lean = dash ? clamp(forward*0.8 - 0.34*aim + 0.45*pitchLag + 0.035*drift, -0.3, BOOST_LEAN)
      : coast ? clamp(travel*0.82 + 0.45*pitchLag, -0.3, BOOST_LEAN)
      : forward*(fist ? 0.96 : st.jetMode === JET_HOVER ? 0.73 : 0.51) + 0.45*pitchLag + 0.035*drift;
    if (coast) {
      // Pitched and rolled about its own way, then turned to face it: the head turns back toward the look.
      const way = coastWay(st);
      turnRoot(out, 0, 0, 1, bank, 1.14);
      turnRoot(out, 1, 0, 0, lean, SWIM_PIVOT);
      turnRoot(out, 0, 1, 0, way, 0);
      turn(out, B_NECK, 0, 1, 0, -way * 0.3);
      turn(out, B_HEAD, 0, 1, 0, -way * 0.3);
      turn(out, B_NECK, 1, 0, 0, -lean * 0.4);
      turn(out, B_HEAD, 1, 0, 0, -lean * 0.3);
    } else {
      bodyPitch = -lean;
      turnRoot(out, 0, 0, 1, bank, 1.14);
    }
    turn(out, B_NECK, 0, 0, 1, -bank*0.38);
    turn(out, B_HEAD, 0, 0, 1, -bank*0.23);
    out.root[1]! += 0.012*drift*(1-travel);
    // Hips suspend the legs. Knees and ankles trail acceleration, then return to an asymmetric relaxed hang.
    for (let side = -1; side <= 1; side += 2) {
      const hip = side > 0 ? B_UPPER_LEG_L : B_UPPER_LEG_R;
      const arm = side > 0 ? B_UPPER_ARM_L : B_UPPER_ARM_R;
      const handFree = (st.action >>> 3) === HOLD_HANDS;
      const tuck = (up ? 0.43 : 0.0) + 0.08*side + 0.08*drift*side;
      turn(out, hip, 1,0,0, -0.18 - tuck + 0.39*forward - 0.30*legLag);
      turn(out, hip, 0,0,1, side*0.065 - 0.20*left - 0.28*sideLag);
      turn(out, side > 0 ? B_LOWER_LEG_L : B_LOWER_LEG_R, 1,0,0, 0.46 + tuck + (dash ? 0.23 : coast ? -0.2 : 0) - 0.12*forward);
      turn(out, side > 0 ? B_FOOT_L : B_FOOT_R, 1,0,0, 0.16 + 0.22*tuck - 0.15*legLag);
      if (handFree && !coast) {
        turn(out, arm, 0,0,1, side*(0.14 + 0.06*sway + 0.12*travel) - 0.16*sideLag);
        turn(out, arm, 1,0,0, 0.25*forward - 0.13*legLag - side*0.055*drift);
        turn(out, side > 0 ? B_LOWER_ARM_L : B_LOWER_ARM_R, 1,0,0, -0.18 - 0.12*side*sway - 0.15*travel);
      }
    }
    spineShare = 0.09;
    twistAngle = 0;
  } else if (st.glide && !st.grounded && anim.glide) {
    // Hung from its two wings (shared/anim/glide-clips.ts): at its trim, leaned into a dive or a flare, and spreading from
    // shut as it is thrown open. A pose with no gait, the server's, is the state's own.
    const open = gait && gait.wingOpen === gait.wingOpen ? gait.wingOpen : 1;
    const lean = gait && gait.wingLean === gait.wingLean ? gait.wingLean : st.glidePhase === GLIDE_DIVING ? 1 : st.glidePhase === GLIDE_FLARED ? -1 : 0;
    loop(anim.glide, t, out);
    if (lean > 0 && anim.glideDive) {
      loop(anim.glideDive, t, a);
      blendPose(out, out, a, lean);
    } else if (lean < 0 && anim.glideFlare) {
      sampleClip(anim.glideFlare, 0, a);
      blendPose(out, out, a, -lean);
    }
    if (open < 1 && anim.glideFolded) {
      sampleClip(anim.glideFolded, 0, a);
      // Out fast and settling, as a thing thrown open is.
      const k = 1 - open;
      blendPose(out, out, a, k * k);
    }
    // It rolls about the lashing over its head, body and wings as one: into a turn, by how fast its way turns, and a
    // little into a slip; and it swings a little under its wings as its speed changes.
    const travel = st.speed / SPEED_MAX, direction = st.dir * TAU / DIR_STEPS;
    const left = travel * detSin(direction);
    const joints = gait?.flightJoints?.bend;
    const rollLag = clamp((joints?.[1] ?? left) - left, -0.3, 0.3);
    const swing = clamp((joints?.[0] ?? 0) - travel * detCos(direction), -0.3, 0.3);
    const carve = gait ? clamp(gait.wingTurn * WING_BANK, -0.6, 0.6) : 0;
    turnRoot(out, 0, 0, 1, -(carve + left * 0.24 + rollLag * 0.4), GLIDE_PIVOT);
    if (swing !== 0) turnRoot(out, 1, 0, 0, swing * 0.35, GLIDE_PIVOT);
    spineShare = 0;
    twistAngle = 0;
  } else if (!st.grounded) {
    loop(anim.fall, t, out);
    twistAngle = 0;
  } else if (st.stance === STANCE_PRONE) {
    locomote(anim, anim.proneIdle, anim.crawling, t, speed, phase, reverse, out);
    // A prone body turns as one piece, and only the neck and head follow the look.
    twistAngle = 0;
    spineShare = 0;
  } else if (st.stance === STANCE_CROUCH) {
    locomote(anim, anim.crouchIdle, anim.crouching, t, speed, phase, reverse, out);
  } else {
    locomote(anim, anim.idle, anim.standing, t, speed, phase, reverse, out);
    if ((lies > 0 ? st.speed : speed) <= 0) twistAngle = 0;
  }

  const act = st.action & 7;
  // Both hands are on a glider's handles, whatever the body had in them.
  const hold = st.glide && !st.grounded ? HOLD_HANDS : st.action >>> 3;
  const e = actElapsed(st, tick);
  /** How far the arms are up and aimed, 0 to 1. Raised arms follow the whole look pitch, not only the spine's share. */
  let raised = 0;
  let kick = 0;
  /** Radians a launcher's shot shoves the body back by. */
  let shove = 0;
  if (hold === HOLD_BOW) {
    // The bow is carried low, comes up as the draw begins, and goes down once the arrow is gone.
    raised = act === ACT_DRAW ? clamp(e / BOW_RAISE, 0, 1) : act === ACT_HOLD ? 1 : act === ACT_COOL ? clamp(1 - e / BOW_LOWER, 0, 1) : 0;
    if (anim.bowReady && anim.bowDrawn) {
      sampleClip(anim.bowReady, 0, a);
      sampleClip(anim.bowDrawn, 0, b);
      blendPose(a, a, b, raised, UPPER_FROM, UPPER_TO);
      blendPose(out, out, a, 1, UPPER_FROM, UPPER_TO);
    }
  } else if (hold === HOLD_RIFLE && st.wields === POSE_LAUNCHER && anim.launcherReload) {
    // A tube on the shoulder, which its reload takes down, loads at the muzzle and shoulders again.
    const keys = anim.launcherReload;
    sampleClip(keys[0]!, 0, a);
    raised = 1;
    if (act === ACT_RELOAD) {
      const u = launcherReloadShare(st, e);
      let k = 1;
      while (k < LAUNCHER_KEYS.length - 1 && u >= LAUNCHER_KEYS[k]![0]) k++;
      const from = LAUNCHER_KEYS[k - 1]!, to = LAUNCHER_KEYS[k]!;
      const part = clamp((u - from[0]) / (to[0] - from[0]), 0, 1);
      sampleClip(keys[from[1]]!, 0, a);
      sampleClip(keys[to[1]]!, 0, b);
      blendHeld(a, b, part * part * (3 - 2 * part));
      // The arms follow the look only while the tube is at the shoulder or nearly.
      const first = LAUNCHER_KEYS[1]![0], last = LAUNCHER_KEYS[LAUNCHER_KEYS.length - 2]![0];
      raised = u < first ? 1 - u / first : u > last ? (u - last) / (1 - last) : 0;
    } else if (act === ACT_EQUIP) {
      const low = clamp(1 - e / EQUIP_TICKS, 0, 1);
      sampleClip(keys[1]!, 0, b);
      blendHeld(a, b, low);
      raised = 1 - low;
    }
    // Its kick goes on into the reload that follows the shot's short pause.
    const since = act === ACT_COOL ? e : act === ACT_RELOAD ? e + st.coolTicks : -1;
    if (since >= 0 && since < st.kickTicks) {
      const part = since / st.kickTicks;
      kick = st.kick * (since < KICK_RISE ? since / KICK_RISE : 1) * (1 - part * part * (3 - 2 * part));
      shove = kick * raised;
    }
    blendPose(out, out, a, 1, UPPER_FROM, UPPER_TO);
    // The back stands as its clip has it whatever way the gait turns the hips, so the tube points where the body faces.
    quatMulConj(out.rot, B_SPINE * 4, out.rot, B_HIPS * 4, out.rot, B_SPINE * 4);
  } else if (hold === HOLD_RIFLE || hold === HOLD_PISTOL) {
    // A gun is at the shoulder except during a reload or an equip.
    const low = act === ACT_RELOAD ? clamp(e / GUN_LOWER, 0, 1) : act === ACT_EQUIP ? clamp(1 - e / EQUIP_TICKS, 0, 1) : 0;
    raised = 1 - low;
    if (act === ACT_COOL && st.kickTicks > 0) {
      // A gun with a kick of its own.
      if (e < st.kickTicks) kick = st.kick * (1 - e / st.kickTicks);
    } else if (act === ACT_COOL && e < KICK_TICKS) kick = KICK * (1 - e / KICK_TICKS);
    const up = hold === HOLD_RIFLE ? anim.gunAimed : anim.pistolAimed;
    const down = hold === HOLD_RIFLE ? anim.gunLowered : anim.pistolLowered;
    if (up && down) {
      sampleClip(up, 0, a);
      sampleClip(down, 0, b);
      blendPose(a, a, b, low, UPPER_FROM, UPPER_TO);
      blendPose(out, out, a, 1, UPPER_FROM, UPPER_TO);
    }
  }

  // A tool or a ball is carried with the forearm ahead, and comes up there as it is taken in hand. A swimmer and a crawler
  // need the arm.
  const ball = hold === HOLD_THROW && st.wields === POSE_BALL;
  const carry = hold === HOLD_TOOL ? anim.toolCarry : ball ? anim.ballCarry : null;
  if (carry && st.mode === MODE_WALK && (st.stance !== STANCE_PRONE || !st.grounded)) {
    const up = act === ACT_EQUIP ? smooth(e / EQUIP_TICKS) : 1;
    sampleClip(carry, 0, a);
    if (hold === HOLD_TOOL && st.grounded && st.stance === STANCE_STAND && speed > 1 && anim.toolCarryRun) {
      const stride = phase === phase ? phase : tickPhase(t, speed, gaitShares(anim.standing, speed, true, anim.w));
      sampleClip(anim.toolCarryRun, (reverse ? -stride : stride) * anim.toolCarryRun.frames, b);
      blendPose(a, a, b, smooth((speed - 1) / 3), CARRY_FROM, CARRY_TO);
    }
    blendPose(out, out, a, up, CARRY_FROM, CARRY_TO);
    blendPose(out, out, a, up, B_FINGERS_R, B_PROP_L);
    blendPose(out, out, a, up, B_PROP_R, B_FINGERTIPS_L);
    blendPose(out, out, a, up, B_FINGERTIPS_R, HUMAN_BONES);
  }

  const spear = hold === HOLD_SPEAR && st.mode === MODE_WALK && st.stance !== STANCE_PRONE ? anim.spearThrust : null;
  if (spear) {
    const weight = act === ACT_EQUIP ? smooth(e / EQUIP_TICKS) : 1;
    const frame = act === ACT_SWING ? Math.min(e, SWING_TICKS) : 0;
    sampleClip(spear, frame, a);
    if (act === ACT_SWING && st.grounded && !st.speed && st.stance === STANCE_STAND) {
      blendPose(out, out, a, swingShare(e));
    }
    blendPose(out, out, a, weight, UPPER_FROM, UPPER_TO);
    blendPose(out, out, a, weight, HANDS_FROM, HUMAN_BONES);
    raised = weight;
  } else if (act === ACT_SWING && ball && anim.ballCast) {
    // A ball's cast, over the whole act: thrown, held open while its stream runs, and caught again.
    const t = castTick(st, e), k = castShare(t);
    if (k > 0) {
      sampleClip(anim.ballCast, (Math.min(t, BALL_TICKS) / BALL_TICKS) * (anim.ballCast.frames - 1), a);
      blendPose(out, out, a, k, UPPER_FROM, UPPER_TO);
      blendPose(out, out, a, k, HANDS_FROM, HUMAN_BONES);
      raised = k;
    }
  } else if (act === ACT_SWING && hold !== HOLD_CARRY && !st.sportGrip) {
    // Fists and tools strike by turns: a jab then a cross, one chop then the other.
    const odd = (st.actionStart & 1) !== 0;
    const clip =
      hold === HOLD_HANDS ? ((odd ? anim.cross : anim.jab) ?? (odd ? (anim.punchCross ?? anim.punch) : anim.punch))
      : hold === HOLD_TOOL ? ((st.pick ? (odd ? anim.pickB : anim.pickA) : odd ? anim.chopB : anim.chopA) ?? anim.toolSwing)
      : hold === HOLD_THROW ? anim.throwing : anim.toolSwing;
    const k = swingShare(e);
    if (clip && k > 0) {
      sampleClip(clip, (e / SWING_TICKS) * (clip.frames - 1), a);
      blendPose(out, out, a, k, UPPER_FROM, UPPER_TO);
      blendPose(out, out, a, k, HANDS_FROM, HUMAN_BONES);
      // A blow goes where the look does: the arms take the pitch the spine does not.
      if (hold === HOLD_HANDS || hold === HOLD_TOOL) raised = k;
    }
  }

  // An emote over all that: a whole-body one stands the body straight, and only its neck and head follow the look.
  if (!(st.jet && st.jetMode >= JET_UP) && emotePose(anim.emotes, st, tick, out) > 0) {
    twistAngle = 0;
    spineShare = 0;
    raised = 0;
    kick = 0;
    shove = 0;
  }
  if (upright) spineShare = 0;
  const travel = twistAngle;
  if (lies > 0) twistAngle *= 1 - lies;

  if (twistAngle !== 0) {
    // The hips turn toward the direction of travel and the spine turns back to where the body faces.
    turnRoot(out, 0, 1, 0, twistAngle, 0);
    turn(out, B_SPINE, 0, 1, 0, -twistAngle / 3);
    turn(out, B_CHEST, 0, 1, 0, -twistAngle / 3);
    turn(out, B_UPPER_CHEST, 0, 1, 0, -twistAngle / 3);
  }
  if (bodyPitch !== 0) turnRoot(out, 1, 0, 0, -bodyPitch, SWIM_PIVOT);
  const look = pitch - bodyPitch;
  if (look !== 0) {
    // Looking up is a negative turn about X, which raises +Z toward +Y.
    turn(out, B_SPINE, 1, 0, 0, -look * spineShare);
    turn(out, B_CHEST, 1, 0, 0, -look * spineShare);
    turn(out, B_UPPER_CHEST, 1, 0, 0, -look * spineShare);
    turn(out, B_NECK, 1, 0, 0, -look * PITCH_NECK);
    turn(out, B_HEAD, 1, 0, 0, -look * PITCH_HEAD);
  }
  // Raised arms take the pitch the spine did not, plus a gun's kick.
  const lift = (look * (1 - 3 * spineShare) + kick) * raised;
  if (lift !== 0) {
    turn(out, B_SHOULDER_L, 1, 0, 0, -lift);
    turn(out, B_SHOULDER_R, 1, 0, 0, -lift);
  }
  if (st.wields === POSE_SIGHTED && raised > 0 && act !== ACT_SWING) aimGrips(out, pitch + kick, raised);
  if (shove !== 0) {
    // The right shoulder goes back with the tube and the back goes over a little.
    turn(out, B_UPPER_CHEST, 0, 1, 0, -shove * SHOVE_TURN);
    turn(out, B_SPINE, 1, 0, 0, -shove * SHOVE_LEAN);
  }
  if (gait && gait.trail !== 0 && lies <= 0 && standsToTurn(st)) trailHips(out, gait.trail);
  // Arms round a creature hold it where they hold it, however the back has turned.
  if (hold === HOLD_CARRY) cradle(out, st.stance);
  if (spear && !st.emote) {
    spearGrip(out);
    aimGrips(out, pitch, act === ACT_EQUIP ? smooth(e / EQUIP_TICKS) : 1);
  }
  if (st.jet && st.jetMode === JET_FIST && hold === HOLD_HANDS) jetPunch(out, st, e, pitch);
  else if (st.wind && !st.grounded && hold === HOLD_HANDS) windPunch(out, st, tick, pitch);
  else if (!st.grounded && hold === HOLD_HANDS && (st.coast || (st.jet && st.jetMode === JET_BOOST))) flightArms(out, st, pitch);
  if (st.sportGrip && hold === HOLD_THROW && !st.emote && st.mode === MODE_WALK && st.stance !== STANCE_PRONE) poseSportArms(out, st, tick);
  // Reeling from a blow, last, over whatever it was doing.
  if (lieAt >= 0) lieStep(out, lieAt, travel, st.stance);
  else if (st.react !== 0) reactPose(out, st.react, tick, travel, st.facing, st.stance);
}

/**
 * Whether a survivor stands on its feet in a way that keeps them planted as it turns: on the ground, upright or crouched,
 * not reeling and not in a whole-body emote. It may be moving; then its feet go back to its gait.
 */
export function standsToTurn(st: AnimState): boolean {
  return st.grounded && st.mode === MODE_WALK && st.stance !== STANCE_PRONE && !st.jet && !st.glide && !st.out && !st.dead && !st.held &&
    st.react === 0 && emoteOf(st.emote)?.mask !== "full";
}

const trailAxis = new Float64Array(3);
const trailParent = new Float64Array(4);

/**
 * Turns the hips back by `trail` about the upright and the spine, chest and upper chest forward by a third each about the
 * same line, so the upper chest and all it carries face exactly as they did; turns about one line commute. trailShift
 * then says how far to move the body so the upper chest also stands where it did.
 */
function trailHips(out: Pose, trail: number): void {
  turnRoot(out, 0, 1, 0, -trail, 0);
  for (let k = 0; k < 4; k++) trailParent[k] = out.rot[B_HIPS * 4 + k]!;
  for (const b of TRAIL_BONES) {
    // The upright, in the bone's parent's frame, which its own turn is given in.
    quatUnrotate(trailParent, 0, 0, 1, 0, trailAxis, 0);
    quatAxis(q, 0, trailAxis[0]!, trailAxis[1]!, trailAxis[2]!, trail / 3);
    quatMul(out.rot, b * 4, q, 0, out.rot, b * 4);
    quatMul(trailParent, 0, trailParent, 0, out.rot, b * 4);
  }
}

/**
 * Writes to `out` (x, z) how far a body posed with its hips trailing `trail` (Gait.trail) and solved into `solved` is to
 * be moved for its upper chest to stand where it would with no trail: then its head and arms are drawn where they are hit.
 */
export function trailShift(solved: Solved, trail: number, out: Float64Array): void {
  const p = solved.pos;
  let x = 0, z = 0;
  // Each joint's step from the one before turns back by what the trail turned it: the hips by all of it, then a third less.
  for (let k = 0; k < 4; k++) {
    const b = k === 0 ? B_HIPS : TRAIL_BONES[k - 1]!, from = k === 0 ? -1 : HUMAN.parent[b]!;
    const dx = p[b * 3]! - (from < 0 ? 0 : p[from * 3]!), dz = p[b * 3 + 2]! - (from < 0 ? 0 : p[from * 3 + 2]!);
    const angle = (trail * (k === 0 ? 3 : 4 - k)) / 3, c = detCos(angle), s = detSin(angle);
    x += c * dx + s * dz;
    z += c * dz - s * dx;
  }
  out[0] = x - p[B_UPPER_CHEST * 3]!;
  out[1] = z - p[B_UPPER_CHEST * 3 + 2]!;
}
const TRAIL_BONES = [B_SPINE, B_CHEST, B_UPPER_CHEST] as const;

const fistParent = new Float64Array(4);
const fistReach = new Float64Array(4);

/** Extend the lead glove along the travel vector even when the chest is pitched over. */
function jetPunch(out: Pose, st: AnimState, elapsed: number, pitch: number): void {
  const left = (st.actionStart & 1) === 0;
  const arm = left ? B_UPPER_ARM_L : B_UPPER_ARM_R;
  const elbow = left ? B_LOWER_ARM_L : B_LOWER_ARM_R;
  const hand = left ? B_HAND_L : B_HAND_R;
  const weight = clamp(elapsed / 2, 0, 1);
  quatIdentity(fistParent, 0);
  for (let bone = HUMAN.parent[arm]!; bone >= 0; bone = HUMAN.parent[bone]!)
    quatMul(fistParent, 0, out.rot, bone * 4, fistParent, 0);
  quatAxis(fistReach, 0, 0, 1, 0, left ? -PI/2 : PI/2);
  quatAxis(q, 0, 1, 0, 0, -clamp(pitch, -0.85, 0.85) - 0.13);
  quatMul(fistReach, 0, q, 0, fistReach, 0);
  quatAxis(q, 0, 0, 1, 0, st.dir * TAU / DIR_STEPS);
  quatMul(fistReach, 0, q, 0, fistReach, 0);
  quatMulConj(q, 0, fistParent, 0, fistReach, 0);
  quatNlerp(out.rot, arm*4, out.rot, arm*4, q, 0, weight);
  quatAxis(q, 0, 0, 1, 0, left ? -0.16 : 0.16);
  quatNlerp(out.rot, elbow*4, out.rot, elbow*4, q, 0, weight);
  quatIdentity(q, 0);
  quatNlerp(out.rot, hand*4, out.rot, hand*4, q, 0, weight);
}

const aimParent = new Float64Array(4);
const aimTo = new Float64Array(4);

/**
 * Turns `bone` of an arm, by `weight`, so the line it rests along (+X on the left, -X on the right) points along (dx, dy,
 * dz) in model space, whatever its parents' turns.
 */
function aimBone(out: Pose, bone: number, left: boolean, dx: number, dy: number, dz: number, weight: number): void {
  quatIdentity(aimParent, 0);
  for (let p = HUMAN.parent[bone]!; p >= 0; p = HUMAN.parent[p]!) quatMul(aimParent, 0, out.rot, p * 4, aimParent, 0);
  const n = Math.sqrt(dx * dx + dy * dy + dz * dz), s = left ? 1 : -1;
  // The shortest turn from the rest line to the wanted one.
  aimTo[0] = 0;
  aimTo[1] = (-s * dz) / n;
  aimTo[2] = (s * dy) / n;
  aimTo[3] = 1 + (s * dx) / n;
  quatNormalize(aimTo, 0);
  quatMulConj(q, 0, aimParent, 0, aimTo, 0);
  quatNlerp(out.rot, bone * 4, out.rot, bone * 4, q, 0, weight);
}

/** The turn, toward its left, from where a coasting body faces to its way, at most a quarter: it is drawn facing that way. */
function coastWay(st: AnimState): number {
  const way = st.dir > DIR_STEPS / 2 ? st.dir - DIR_STEPS : st.dir;
  return clamp((way * TAU) / DIR_STEPS, -PI / 2, PI / 2);
}

/** Free hands in a boost reach ahead along the aim; in a coast they sweep back along the body. */
function flightArms(out: Pose, st: AnimState, pitch: number): void {
  const coast = st.coast, aim = clamp(pitch, -JET_AIM_MOST, JET_AIM_MOST), up = detSin(aim), ahead = detCos(aim);
  const c = coast ? detCos(coastWay(st)) : 1, sn = coast ? detSin(coastWay(st)) : 0;
  for (let side = -1; side <= 1; side += 2) {
    const left = side > 0;
    const arm = left ? B_UPPER_ARM_L : B_UPPER_ARM_R, elbow = left ? B_LOWER_ARM_L : B_LOWER_ARM_R;
    if (coast) {
      aimBone(out, arm, left, side * 0.5 * c - 0.75 * sn, -0.55, -side * 0.5 * sn - 0.75 * c, 0.85);
      aimBone(out, elbow, left, side * 0.35 * c - 0.85 * sn, -0.5, -side * 0.35 * sn - 0.85 * c, 0.85);
    } else {
      // A little apart and below the line of sight, so they do not cover it.
      aimBone(out, arm, left, side * 0.2, up - 0.25 * ahead, ahead + 0.25 * up, 0.9);
      aimBone(out, elbow, left, side * 0.12, up - 0.12 * ahead, ahead + 0.12 * up, 0.9);
    }
  }
}

/** A flying punch winding: the right fist drawn back by the shoulder and the left up as a guard, more the longer it is held. */
function windPunch(out: Pose, st: AnimState, tick: number, pitch: number): void {
  let e = (tick - st.actionStart) % 256;
  if (e < 0) e += 256;
  const k = smooth(clamp(e / WIND_TICKS, 0, 1)), aim = clamp(pitch, -JET_AIM_MOST, JET_AIM_MOST), up = detSin(aim), ahead = detCos(aim);
  aimBone(out, B_UPPER_ARM_R, false, -0.45, -0.35 - 0.2 * k, -0.35 - 0.5 * k, 0.4 + 0.6 * k);
  aimBone(out, B_LOWER_ARM_R, false, 0.15, 0.25 + 0.2 * k, 0.9, 0.4 + 0.6 * k);
  aimBone(out, B_UPPER_ARM_L, true, 0.35, up - 0.6, ahead * 0.8, 0.5 + 0.4 * k);
  aimBone(out, B_LOWER_ARM_L, true, -0.25, up + 0.5, ahead, 0.5 + 0.4 * k);
}

/** Turns the whole body about an axis through (0, pivotY, 0) in model space. */
function turnRoot(pose: Pose, ax: number, ay: number, az: number, angle: number, pivotY: number): void {
  quatAxis(q, 0, ax, ay, az, angle);
  quatMul(pose.rot, B_HIPS * 4, q, 0, pose.rot, B_HIPS * 4);
  const rest = HUMAN.rest;
  const x = rest[0]! + pose.root[0]!;
  const y = rest[1]! + pose.root[1]! - pivotY;
  const z = rest[2]! + pose.root[2]!;
  quatRotate(q, 0, x, y, z, v, 0);
  pose.root[0] = v[0]! - rest[0]!;
  pose.root[1] = v[1]! + pivotY - rest[1]!;
  pose.root[2] = v[2]! - rest[2]!;
}
