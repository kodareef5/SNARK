import { onLadder } from "./ladder.ts";
import { copySkate, sameSkate, type SkateState } from "./skate-state.ts";
// One fixed step for one upright capsule. Server and client run this same code, and the same state and input give the same bits.
// A position is committed only if capsuleFree accepts it, and a substep moves at most a radius sideways, so no input crosses a wall.

import { flags } from "../codes.ts";
import { BLOCK_SOFT_SPEED, blockOut, pushOut, swimLimit, turnFree } from "./blockers.ts";
import type { FieldSet } from "./field-set.ts";
import { WORLD_MAX_Y, WORLD_MIN_Y, YAW_UNITS } from "../coords.ts";
import { approach, clamp, len2, len3, PI, TAU, detAtan2, detCos, detSin } from "../math/scalar.ts";
import { sortU32 } from "../sort.ts";
import { STANCE_STAND, STANCE_CROUCH, STANCE_PRONE } from "./stance.ts";
import { breachSlip, slideBreach } from "./breach-contact.ts";
export { breachLimb, breachLimbCount } from "./breach-contact.ts";
import { breachLaunchCost, type BreachShape, type BreachStep } from "./breach-params.ts";
import { SUIT_RESERVE, SUIT_STEP_DEFAULT, type SuitStep } from "./suit-params.ts";
import { REACT_CONTROL_TICKS, REACT_FRAMES, reactClass } from "./react.ts";
import { withTurn } from "../anim/reactions.ts";
import { PAD, SKIN, wallDepth, wallOut, capsuleBox, capsuleFree, groundStands, groundUnder, nothingBuilt, push, restingAt, settleOnto, steepGround, stepOnto, type CollisionWorld } from "../world/collide.ts";
import { castWorld, HIT_NONE, rayHit } from "../world/ray.ts";
import { Found, type StructureStore } from "../world/structures.ts";

// Bit positions match the five slots in worn inventory order. Only serviceable pieces count.
export const JET_HELMET = 1 << 0;
export const JET_CUIRASS = 1 << 1;
export const JET_GLOVES = 1 << 2;
export const JET_GREAVES = 1 << 3;
export const JET_BOOTS = 1 << 4;
export const JET_FULL_SUIT = 31;
/** The reserve in units (shared/sim/suit-params.ts): each mode spends a whole number of them a tick, by its setting. */
export const JET_CAPACITY = SUIT_RESERVE;
/**
 * What the pieces add on the ground and in the water, as ARK's Tek suit does (ark.wiki.gg, Tek Armor and Tek
 * Chestpiece, 2026-11-18): the leggings "allow powerful forward movement", and under water "the jetpack boosts
 * swimming speed". The wiki gives no figures; these are ours. A sprint in the greaves still spends stamina.
 */
export const JET_STRIDE = 1.5;
export const JET_SWIM = 1.5;
// Held modes first, bursts last, so `>= JET_UP` is a burst.
export const JET_LIFT = 1;
export const JET_HOVER = 2;
export const JET_BOOST = 3;
export const JET_UP = 4, JET_FIST = 5;
const JET_BURST_TICKS = 9;
/** Pitch a boost or a punch aims at most, up or down, in radians. */
export const JET_AIM_MOST = 0.85;

export function bootThrust(mode: number, gear: number, speed: number): boolean {
  return (gear & JET_BOOTS) !== 0 && (mode >= JET_BOOST || (mode === JET_HOVER && (gear & JET_GREAVES) !== 0 && speed > 6));
}

/** A button's bit is its place among these lines. A new button is one more line, and the wire widens for it. */
const button = flags();
export const BTN_JUMP = button();
export const BTN_SPRINT = button();
/** Swing, harvest, attack. The server acts on the tick it consumes the press. */
export const BTN_PRIMARY = button();
export const BTN_USE = button();
/** Aim, draw, block. */
export const BTN_SECONDARY = button();
export const BTN_RELOAD = button();
/** Strike with the held item, or a fist. */
export const BTN_MELEE = button();
/** Held while the body should stay low. The client turns a key press into this. */
export const BTN_CROUCH = button();
export const BTN_PRONE = button();
/** Toggles the held item's attachment. */
export const BTN_MOD = button();
/**
 * A helmet's visor held up (client/core/visor.ts): the step makes nothing of it, and the server takes it as the proof a
 * visor's gaze needs (server/gaze.ts, D1084), as a sight's is the secondary held.
 */
export const BTN_VISOR = button();
/** At the wheel of a car with thrusters (shared/sim/vehicle-thrusters.ts), a flip's burst; its axis from the keys held with it. */
export const BTN_BURST = button();
export const BTN_AIR_REMOTE = button();
/** How many buttons there are. */
export const buttonCount = button.count;

/** A lower stance is a shorter capsule, a lower eye and a slower walk. */
export { STANCE_STAND, STANCE_CROUCH, STANCE_PRONE } from "./stance.ts";

/** No movement, for a dead survivor waiting to respawn. */
export const MODE_NONE = 0;
export const MODE_WALK = 1;
export const MODE_SWIM = 2;
/** Free flight with no collision. Set only by the server (admins, spectators). */
export const MODE_GHOST = 3;
/** Flight as a ghost's, but meeting the ground, pieces and nodes. Set only by the server (admins). */
export const MODE_FLY = 4;
/**
 * A creature's own flight (planning/reference/flyers-plan.md), stepped by its species' numbers (the `fly` fields of
 * MoveParams), not the admin's. A flyer is in the air while its jump is held: the client turns Space into a toggle, as it
 * does the stance keys, and a mind holds jump to stay up. 6 and 7 are free.
 */
export const MODE_FLYER = 5;
/** The most ticks either flight counter of a body holds (Body.regenWait, Body.rollWait): 10 bits on the wire, 34 s. */
export const FLIGHT_TICKS_MAX = 1023;
/** In the air a flyer's prone key is its brake, and its crouch key its barrel roll (ARK's X and C). */
export const BTN_BRAKE = BTN_PRONE;
export const BTN_ROLL = BTN_CROUCH;

/** Stamina is stored in thousandths of a point, so it steps in exact integers. */
export const STAMINA_UNITS = 1000;
/** Stamina units a tick of a held breath costs: a full hundred lasts six seconds (D1085). */
export const BREATH_STAMINA = 550;

/**
 * A glider carried and opened in the air (planning/workstreams/glider.md): the frond glider, grade 1 of Body.glideGear's
 * three. The numbers are chosen, not ARK's, whose parachute this stands for. With the stick forward it flies GLIDE_SPEED
 * metres per second and sinks GLIDE_SINK, 4.5 forward for each one lost; sideways it slips at GLIDE_SIDE. With no stick it
 * comes straight down. The stick back is a flare, which stops it and sinks GLIDE_FLARE_SINK. Sprint is a dive, GLIDE_DIVE
 * forward and GLIDE_DIVE_SINK down, and the speed a dive leaves it with floats it level as it bleeds away (GLIDE_FLOAT
 * metres per second of sink lost for each one above GLIDE_SPEED). Its speed moves toward the one wished at GLIDE_ACCEL,
 * so it carries speed, and under way its velocity turns toward the way wished at GLIDE_TURN. Sinking more than GLIDE_HARD faster than it should, it is braked at GLIDE_BRAKE,
 * the fastest fall in a second and 30 m, and the rest of the way at GLIDE_SETTLE. It never climbs: rising, the body is
 * under gravity alone.
 */
export const GLIDE_SPEED = 10;
export const GLIDE_SIDE = 6;
export const GLIDE_DIVE = 16;
export const GLIDE_SINK = 2.2;
export const GLIDE_FLARE_SINK = 1.5;
export const GLIDE_DIVE_SINK = 7;
export const GLIDE_FLOAT = 0.55;
export const GLIDE_ACCEL = 6;
/** Radians a second its velocity swings toward the way wished, 100 degrees, once both are above GLIDE_STEER metres per second. */
export const GLIDE_TURN = 1.7453292519943295;
export const GLIDE_STEER = 1.5;
export const GLIDE_BRAKE = 60;
export const GLIDE_SETTLE = 25;
export const GLIDE_HARD = 3;
/** Stamina units a tick under an open glider, 1.6 points a second, and in a dive, 3.2. None comes back in the air. */
export const GLIDE_STAMINA = 53;
export const GLIDE_DIVE_STAMINA = 107;
/** Ticks on the ground or in water after a glide before stamina comes back (Body.regenWait). */
export const GLIDE_REGEN_WAIT = 30;
/** Bits of Body.glideKeys: Jump and Crouch as last sampled. */
export const GLIDE_KEY_JUMP = 1;
export const GLIDE_KEY_CROUCH = 2;
/** How an open glider flies, for the pose and the sound (glidePhase). */
export const GLIDE_TRIM = 0;
export const GLIDE_DIVING = 1;
export const GLIDE_FLARED = 2;

/** GLIDE_TRIM, GLIDE_DIVING or GLIDE_FLARED from the velocity alone, so that every observer reads the same one. */
export function glidePhase(vx: number, vy: number, vz: number): number {
  if (vy < -(GLIDE_SINK + GLIDE_DIVE_SINK) / 2) return GLIDE_DIVING;
  return vy > -(GLIDE_SINK + GLIDE_FLARE_SINK) / 2 && vx * vx + vz * vz < 4 ? GLIDE_FLARED : GLIDE_TRIM;
}

/** The share of its usual hold on its own speed a body keeps while it reels from a blow (Body.reactTicks). */
const STAGGER_HOLD = 0.15;
/** Bits of Body.mflags. The server sets all but MF_WINDED, which the step sets and clears. */
export const MF_NO_SPRINT = 1;
export const MF_NO_JUMP = 2;
/** Carrying too much to move. */
export const MF_ROOTED = 4;
/** Set when stamina reaches zero, cleared once a quarter of it has returned. */
export const MF_WINDED = 8;
/** Unconscious. */
export const MF_OUT = 16;
/** Knocked down, lying as its ragdoll: its client follows the server and does not predict it. */
export const MF_DOWN = 32;
/** Carrying too much to move, in greaves that walk it on the suit's reserve while Sprint is held (Body.jetSpent). */
export const MF_LADEN = 64;
/** The server presses its keys (server/led.ts): its client follows the server and does not predict it. */
export const MF_LED = 128;
/** The share of its walking speed a laden body keeps, the pace of one heavy but not over (server/survival.ts HEAVY_SPEED). */
export const LADEN_PACE = 0.6;

/** A walker starts swimming when this fraction of its height is under water. */
export const SWIM_ENTER = 0.7;
/** A swimmer floats with this fraction under water. */
const SWIM_FLOAT = 0.75;
/** A swimmer stands up when less than this fraction is under water. */
const SWIM_EXIT = 0.55;
/** A swimmer above its float line settles onto it at this speed, in metres per second. */
const SWIM_SETTLE = 1;
/** Each tick, a body moving faster than 1.5 times its swim speed keeps this share of its velocity. */
const WATER_DRAG = 0.85;

/** Set by the last stepBody call. */
export const stepOut = {
  /** Downward speed at which an airborne body touched down this tick, or 0. A flyer setting down from flight has 0. */
  landSpeed: 0,
  jumped: false,
  waterEntrySpeed: 0,
  breachFlop: false,
  breachTime: 1,
  /** A hull can intercept the flight before a solid stops it or water slows it. */
  breachMotion: null as Body | null, breachEntry: false,
  breachVx: 0, breachVy: 0, breachVz: 0, breachEndX: 0, breachEndY: 0, breachEndZ: 0,
  breachYaw: 0, breachTilt: 0, breachRollWait: 0, breachRegenWait: 0,
  breachHit: 0, breachNx: 0, breachNy: 0, breachNz: 0,
  breachX: 0, breachY: 0, breachZ: 0, breachRef: -1,
  /** A flyer took off this tick, set down from flight on the ground or water unhurt, or began a barrel roll. */
  tookOff: false,
  setDown: false,
  rolled: false,
  /** A glider opened this tick, or folded: by its keys, on landing, in water, or with its stamina spent. */
  glideOpened: false,
  glideFolded: false,
  /** A flying punch left this tick: its charge from 0 (a tap) to 1 (full). -1 on any other tick. */
  punch: -1,
  /**
   * The wall a walking body met hardest this tick, all 0 where it met none: the level unit way out of it, the speed in
   * metres a second it was moving into it before it slid, at least 0, and how high above its feet it touched.
   */
  wallNx: 0,
  wallNz: 0,
  wallInto: 0,
  wallY: 0,
};

export interface MoveParams {
  readonly radius: number;
  readonly height: number;
  readonly eyeHeight: number;
  /** Creatures keep their full standing capsule when a rider presses crouch/prone. Unconsciousness is separate. */
  readonly lowStance: boolean;
  /** A survivor's body takes hold of a ladder. Civilians and animals walk past it. */
  readonly climbs: boolean;
  /** crouchMul and proneMul are shares of the walk speed. */
  readonly crouchHeight: number;
  readonly crouchEye: number;
  readonly crouchMul: number;
  readonly proneHeight: number;
  readonly proneEye: number;
  readonly proneMul: number;
  readonly walkSpeed: number;
  readonly sprintMul: number;
  readonly accelGround: number;
  readonly accelAir: number;
  readonly jumpSpeed: number;
  readonly gravity: number;
  /** Steepest walkable slope, as the cosine of its angle. */
  readonly slopeCos: number;
  /** Tallest terrain rise taken in one substep. */
  readonly stepUp: number;
  /** Largest drop a grounded body follows without leaving the ground. */
  readonly stepDown: number;
  readonly swimSpeed: number;
  readonly swimBackSpeed?: number;
  readonly aquatic?: boolean;
  readonly breach?: BreachStep;
  readonly breachShape?: BreachShape & { readonly height: number; readonly reach: number };
  /** Authored float depth below the water; absent retains the exact height-based thresholds. */
  readonly seabed?: boolean;
  readonly swimDepth?: number;
  /** Breathing only: measured head elevation of a conscious swimmer, independent of its standing view. */
  readonly swimEyeHeight?: number;
  readonly swimSprintMul: number;
  readonly accelSwim: number;
  /**
   * Stamina units per tick while sprinting, per tick while resting, and per jump. A body whose walking costs stamina
   * (staminaWalk units a tick) gets none back while it walks on land.
   */
  readonly staminaSprint: number;
  readonly staminaRegen: number;
  readonly staminaJump: number;
  readonly staminaWalk: number;
  /** In 1/65536 turns per tick. 0 means it faces the look at once, as a survivor does. */
  readonly turnRate: number;
  readonly turnRadius?: number;
  /**
   * A head held clear of walls (SpeciesDef.footprint.head): a sphere this far ahead of the origin along the facing and
   * this high, of this radius. The body neither walks nor turns it into a structure. Omitted for a body whose head is
   * within its capsule.
   */
  readonly headAhead?: number;
  readonly headUp?: number;
  readonly headRadius?: number;
  /**
   * The ends of its footprint (SpeciesDef.footprint) held clear of walls as its head is: spheres of radius `endRadius`
   * centred `endFront` and `endBack` metres along the facing (behind is negative), hung from its belly (endUp). An end is
   * tested only where it reaches past the capsule. Omitted for a body whose footprint is within its capsule.
   */
  readonly endFront?: number;
  readonly endBack?: number;
  readonly endRadius?: number;
  /** False for a body that moves only the way it faces. */
  readonly strafe: boolean;
  // A creature's own flight (MODE_FLYER), from SpeciesDef.fly. For a body that does not fly, `flies` is false and every
  // number is 0.
  readonly flies: boolean;
  /** Metres per second flying, and the sprint as a multiple of it (a tame's own in its tamedMove). */
  readonly flySpeed: number;
  readonly flySprintMul: number;
  /** Metres per second squared by which its velocity moves toward the one it wishes, so that it carries speed. */
  readonly accelFly: number;
  /** In 1/65536 turns per tick, as turnRate is: how fast its facing follows the look in the air. */
  readonly flyTurnRate: number;
  /** Stamina units per tick flying or hovering, and per tick sprinting in the air. */
  readonly staminaFly: number;
  readonly staminaFlySprint: number;
  /** Stamina units one barrel roll costs, and one grab. */
  readonly staminaRoll: number;
  readonly staminaGrab: number;
  /** Ticks after it last flew before any stamina comes back on the ground (Body.regenWait), at most FLIGHT_TICKS_MAX. */
  readonly regenWaitTicks: number;
  /** Metres per second a barrel roll adds to its speed, and the ticks from one roll to the next (Body.rollWait). */
  readonly rollBurst: number;
  readonly rollTicks: number;
  /** The flight suit's numbers, from the server's settings; absent, the defaults. */
  readonly suit?: SuitStep;
}

/**
 * The predicted state of a body. The server sends all of it for the client's own body, and the client derives none of it
 * from stats, so both sides step with the same numbers.
 */
export class Body {
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  grounded = false;
  mode = MODE_WALK;
  /** STANCE_*. Changed only by the step, from the buttons. */
  stance = STANCE_STAND;
  /** Thousandths of a point, 0 .. staminaMax * STAMINA_UNITS. */
  stamina = 100 * STAMINA_UNITS;
  /** Whole points. Set by the server from stat points. */
  staminaMax = 100;
  /** Speed on land and in water, in thousandths of the species value. Set by the server. */
  speedQ = 1000;
  swimQ = 1000;
  /** MF_ bits. */
  mflags = 0;
  /** Its reaction to a blow (shared/anim/reactions.ts), set by the server, and the ticks left of it, which the step counts down. */
  react = 0;
  reactTicks = 0;
  /**
   * The species whose movement steps this body (a content index), and its facing in 1/65536 turns. Both travel with the body,
   * so the client steps the body it was last told it drives, its survivor's or a mount's.
   */
  kind = 0;
  yaw = 0;
  /** Full vehicle controller state, copied and replayed with the ordinary body. */
  vehicle = false;
  skate: SkateState | null = null;
  vehicleYaw = 0;
  vehicleYawRate = 0;
  vehicleGear = 0;
  vehicleRpm = 0;
  vehicleShiftTime = 0;
  vehiclePayloadMass = 0;
  vehicleRotorRpm = 0;
  vehicleRotorPhase = 0;
  vehicleEngineCondition = 1;
  /** Marine hull integrity and flooded volume, separate from propulsion health. */
  vehicleHullCondition = 1;
  vehicleFlooding = 0;
  vehicleRotorCondition = 1;
  vehicleEngineOn = false;
  vehicleQx = 0;
  vehicleQy = 0;
  vehicleQz = 0;
  vehicleQw = 1;
  vehicleCollective = 0;
  /** A car's thruster state and its two cooldowns, packed (shared/sim/vehicle-thrusters.ts); 0 on every other vehicle. */
  vehicleThrust = 0;
  vehicleThrustCool = 0;
  vehiclePitchRate = 0;
  vehicleRollRate = 0;
  vehicleGroundPitch = 0;
  vehicleGroundRoll = 0;
  vehicleRideOffset = 0;
  vehicleRideVelocity = 0;

  vehiclePitch = 0;
  vehicleRoll = 0;
  steering = 0;
  wheelAngle = 0;
  fuel = 0;
  seat = 0;
  seatSlot = 0;
  seatGen = 0;

  /**
   * Action state (shared/sim/weapon.ts). `held` is the content index of the item in hand, 0 for none. `reloadTo` is the rounds a
   * reload would leave loaded, set by the server from what the body carries.
   */
  held = 0;
  act = 0;
  actTicks = 0;
  rounds = 0;
  reloadTo = 0;
  /** One plus the selected sport grip, and its latched release charge in 255ths. */
  sportGrip = 0;
  sportPower = 0;
  /**
   * Aim state, protocol 13 (planning/reference/weapons-plan.md, M1 and M2), stepped by stepAim (shared/sim/aim.ts). `bloom`
   * is how far shots have opened the weapon's cone, in 64ths of one shot's (BLOOM_SHOT); `kick` is the recoil added to the
   * pitch a shot leaves at, in 16 pitch units (KICK_UNIT). Neither is saved: both fall to nothing within seconds.
   */
  bloom = 0;
  kick = 0;
  jetGear = 0;
  /** Ticks of thrust spent from this survivor's rechargeable reserve. */
  jetSpent = 0;
  jetThrust = 0;
  /**
   * Last sampled Jump, Sprint and Melee (sampled every tick, so a key held through a seat or a swim is no press), the jump's
   * tap window, the shared burst recovery in ticks, whether Shift was pressed in the air and is still held (which a boost
   * needs), and a flying punch's charge: 0 for none, else one more than the ticks it has been held, up to the full charge.
   */
  jetKeys = 0;
  jetJumpTap = 0;
  jetRecovery = 0;
  jetArmed = 0;
  jetCharge = 0;
  /**
   * The coast: 0, JET_COAST_EARNED once the suit has thrust since the body left the ground, JET_COAST_ON once a coast has
   * begun. Either lasts until it lands, hovers, swims, opens a glider or is knocked from it.
   */
  jetCoast = 0;
  /**
   * Flight state (planning/reference/flyers-plan.md): the ticks before stamina may come back, held full in the air and
   * counted down on the ground and in water after it lands, and the ticks before it may roll again. Each is 0 for a body
   * that never flew and at most FLIGHT_TICKS_MAX. Not saved: both run out within seconds.
   */
  regenWait = 0;
  rollWait = 0;
  /** Signed whole-body pitch in 1/65536 turns during a breach. */
  tilt = 0;
  /**
   * The glider (planning/workstreams/glider.md): the grade of the best serviceable one it carries, 0 for none, set by the
   * server from its inventory; whether it is open; and Jump and Crouch as the step last sampled them (GLIDE_KEY_), so a
   * press is told from a hold on both sides. Not saved: a body saved in the air loads falling.
   */
  glideGear = 0;
  glide = 0;
  glideKeys = 0;
  /**
   * Ground creature mode, secondary cooldown, and charge strength, predicted with its action. For a wielder with moves
   * the cooldowns, the power and the side are its sword play's instead (shared/sim/wield.ts).
   */
  creatureMode = 0;
  creatureCooldown = 0;
  creaturePrimaryCooldown = 0;
  creaturePower = 0;
  creatureSide = 0;

  copy(o: Body): void {
    this.x = o.x;
    this.y = o.y;
    this.z = o.z;
    this.vx = o.vx;
    this.vy = o.vy;
    this.vz = o.vz;
    this.grounded = o.grounded;
    this.mode = o.mode;
    this.stance = o.stance;
    this.stamina = o.stamina;
    this.staminaMax = o.staminaMax;
    this.speedQ = o.speedQ;
    this.swimQ = o.swimQ;
    this.mflags = o.mflags;
    this.react = o.react;
    this.reactTicks = o.reactTicks;
    this.kind = o.kind;
    this.yaw = o.yaw;
    this.vehicle = o.vehicle;
    this.skate = copySkate(this.skate, o.skate);
    this.vehicleYaw = o.vehicleYaw;
    this.vehicleYawRate = o.vehicleYawRate;
    this.vehicleGear = o.vehicleGear;
    this.vehicleRpm = o.vehicleRpm;
    this.vehicleShiftTime = o.vehicleShiftTime;
    this.vehiclePayloadMass = o.vehiclePayloadMass;
    this.vehicleRotorRpm = o.vehicleRotorRpm;
    this.vehicleRotorPhase = o.vehicleRotorPhase;
    this.vehicleEngineCondition = o.vehicleEngineCondition;
    this.vehicleHullCondition = o.vehicleHullCondition;
    this.vehicleFlooding = o.vehicleFlooding;
    this.vehicleRotorCondition = o.vehicleRotorCondition;
    this.vehicleEngineOn = o.vehicleEngineOn;
    this.vehicleQx = o.vehicleQx;
    this.vehicleQy = o.vehicleQy;
    this.vehicleQz = o.vehicleQz;
    this.vehicleQw = o.vehicleQw;
    this.vehicleCollective = o.vehicleCollective;
    this.vehicleThrust = o.vehicleThrust;
    this.vehicleThrustCool = o.vehicleThrustCool;
    this.vehiclePitchRate = o.vehiclePitchRate;
    this.vehicleRollRate = o.vehicleRollRate;
    this.vehicleGroundPitch = o.vehicleGroundPitch;
    this.vehicleGroundRoll = o.vehicleGroundRoll;
    this.vehicleRideOffset = o.vehicleRideOffset;
    this.vehicleRideVelocity = o.vehicleRideVelocity;

    this.vehiclePitch = o.vehiclePitch;
    this.vehicleRoll = o.vehicleRoll;
    this.steering = o.steering;
    this.wheelAngle = o.wheelAngle;
    this.fuel = o.fuel;
    this.seat = o.seat;
    this.seatSlot = o.seatSlot;
    this.seatGen = o.seatGen;

    this.held = o.held;
    this.act = o.act;
    this.actTicks = o.actTicks;
    this.rounds = o.rounds;
    this.reloadTo = o.reloadTo;
    this.sportGrip = o.sportGrip;
    this.sportPower = o.sportPower;
    this.bloom = o.bloom;
    this.kick = o.kick;
    this.jetGear = o.jetGear;
    this.jetSpent = o.jetSpent;
    this.jetThrust = o.jetThrust;
    this.jetKeys = o.jetKeys;
    this.jetJumpTap = o.jetJumpTap;
    this.jetRecovery = o.jetRecovery;
    this.jetArmed = o.jetArmed;
    this.jetCharge = o.jetCharge;
    this.jetCoast = o.jetCoast;
    this.regenWait = o.regenWait;
    this.tilt = o.tilt;
    this.rollWait = o.rollWait;
    this.glideGear = o.glideGear;
    this.glide = o.glide;
    this.glideKeys = o.glideKeys;
    this.creatureMode = o.creatureMode;
    this.creatureCooldown = o.creatureCooldown;
    this.creaturePrimaryCooldown = o.creaturePrimaryCooldown;
    this.creaturePower = o.creaturePower;
    this.creatureSide = o.creatureSide;
  }

  /** Position, velocity and grounded. */
  samePosition(o: Body): boolean {
    return this.x === o.x && this.y === o.y && this.z === o.z && this.vx === o.vx && this.vy === o.vy && this.vz === o.vz && this.grounded === o.grounded;
  }

  equals(o: Body): boolean {
    return (
      this.samePosition(o) &&
      this.mode === o.mode &&
      this.stance === o.stance &&
      this.stamina === o.stamina &&
      this.staminaMax === o.staminaMax &&
      this.speedQ === o.speedQ &&
      this.swimQ === o.swimQ &&
      this.mflags === o.mflags &&
      this.react === o.react &&
      this.reactTicks === o.reactTicks &&
      this.kind === o.kind &&
      this.yaw === o.yaw &&
      this.vehicle === o.vehicle && sameSkate(this.skate, o.skate) &&
      this.vehicleYaw === o.vehicleYaw &&
      this.vehicleYawRate === o.vehicleYawRate &&
      this.vehicleGear === o.vehicleGear &&
      this.vehicleRpm === o.vehicleRpm &&
      this.vehicleShiftTime === o.vehicleShiftTime &&
      this.vehiclePayloadMass === o.vehiclePayloadMass &&
      this.vehicleRotorRpm === o.vehicleRotorRpm &&
      this.vehicleRotorPhase === o.vehicleRotorPhase &&
      this.vehicleEngineCondition === o.vehicleEngineCondition &&
      this.vehicleHullCondition === o.vehicleHullCondition &&
      this.vehicleFlooding === o.vehicleFlooding &&
      this.vehicleRotorCondition === o.vehicleRotorCondition &&
      this.vehicleEngineOn === o.vehicleEngineOn &&
      this.vehicleQx === o.vehicleQx &&
      this.vehicleQy === o.vehicleQy &&
      this.vehicleQz === o.vehicleQz &&
      this.vehicleQw === o.vehicleQw &&
      this.vehicleCollective === o.vehicleCollective &&
      this.vehicleThrust === o.vehicleThrust &&
      this.vehicleThrustCool === o.vehicleThrustCool &&
      this.vehiclePitchRate === o.vehiclePitchRate &&
      this.vehicleRollRate === o.vehicleRollRate &&
      this.vehicleGroundPitch === o.vehicleGroundPitch &&
      this.vehicleGroundRoll === o.vehicleGroundRoll &&
      this.vehicleRideOffset === o.vehicleRideOffset &&
      this.vehicleRideVelocity === o.vehicleRideVelocity &&

      this.vehiclePitch === o.vehiclePitch &&
      this.vehicleRoll === o.vehicleRoll &&
      this.steering === o.steering &&
      this.wheelAngle === o.wheelAngle &&
      this.fuel === o.fuel &&
      this.seat === o.seat &&
      this.seatSlot === o.seatSlot &&
      this.seatGen === o.seatGen &&

      this.held === o.held &&
      this.act === o.act &&
      this.actTicks === o.actTicks &&
      this.rounds === o.rounds &&
      this.reloadTo === o.reloadTo &&
      this.sportGrip === o.sportGrip && this.sportPower === o.sportPower &&
      this.bloom === o.bloom &&
      this.kick === o.kick &&
      this.jetGear === o.jetGear && this.jetSpent === o.jetSpent && this.jetThrust === o.jetThrust &&
      this.jetKeys === o.jetKeys && this.jetJumpTap === o.jetJumpTap && this.jetRecovery === o.jetRecovery && this.jetArmed === o.jetArmed && this.jetCharge === o.jetCharge && this.jetCoast === o.jetCoast &&
      this.regenWait === o.regenWait &&
      this.glideGear === o.glideGear && this.glide === o.glide && this.glideKeys === o.glideKeys &&
      this.creatureMode === o.creatureMode &&
      this.creatureCooldown === o.creatureCooldown &&
      this.creaturePrimaryCooldown === o.creaturePrimaryCooldown &&
      this.creaturePower === o.creaturePower &&
      this.creatureSide === o.creatureSide &&
      this.tilt === o.tilt && this.rollWait === o.rollWait
    );
  }
}

/** Float depth, or an entry/exit threshold scaled about it. The omitted-field path keeps the original arithmetic. */
export function swimDepth(p: { readonly height: number; readonly swimDepth?: number }, fraction = SWIM_FLOAT): number {
  return p.swimDepth === undefined ? p.height * fraction : p.swimDepth * (fraction / SWIM_FLOAT);
}

export function stanceHeight(p: MoveParams, stance: number): number {
  return stance === STANCE_STAND ? p.height : stance === STANCE_CROUCH ? p.crouchHeight : p.proneHeight;
}

/** Whether a dry shell holds the water out of (x, y, z), a point under the map's water there. */
function heldDry(hf: CollisionWorld["hf"], x: number, y: number, z: number): boolean {
  const d = hf.dry;
  return d !== null && d.dry !== 0 && hf.waterTop(x, y, z) < y && y < hf.waterAt(x, z);
}

/**
 * Lowest safe origin for an aquatic body, or Infinity where its trunk, head or tail cannot float. Given the body's height
 * `y`, it reads the water at that height (Heightfield.waterTop), and a trunk in a dry shell cannot float. Without `y`, it
 * reads the map's water, as a path or a spawn asks.
 */
export function aquaticFloor(hf: CollisionWorld["hf"], x: number, z: number, yaw: number, p: MoveParams, y?: number): number {
  return swimFloor(hf, x, z, yaw, p, y, null);
}

const TAIL_DRY = 1, NOSE_DRY = 2;
const bed = { trunk: 0, floor: 0, water: 0, dryEnds: 0 };
interface Shoal { depth: number; dryEnds: number }

function sampleBed(hf: CollisionWorld["hf"], x: number, z: number, yaw: number, p: MoveParams, y?: number): boolean {
  const trunk = groundUnder(hf, x, z, p.radius);
  let floor = trunk, dryEnds = 0;
  const dry = y !== undefined && hf.dry !== null && hf.dry.dry !== 0;
  if (dry && heldDry(hf, x, y, z)) return false;
  let water = dry ? hf.waterTop(x, y, z) : hf.waterAt(x, z);
  const angle = yaw * YAW_TO_RAD, sn = detSin(angle), cs = detCos(angle);
  const ends = p.endRadius ?? 0;
  if (ends > 0) {
    for (let i = 0; i < 2; i++) {
      const offset = i ? p.endFront! : p.endBack!, px = x + sn * offset, pz = z + cs * offset;
      if (px < ends || pz < ends || px >= hf.sizeX - ends || pz >= hf.sizeZ - ends) return false;
      const bottom = groundUnder(hf, px, pz, ends);
      const surface = dry ? hf.waterTop(px, y, pz) : hf.waterAt(px, pz);
      floor = Math.max(floor, bottom);
      if (bottom >= surface) dryEnds |= i ? NOSE_DRY : TAIL_DRY;
      else water = Math.min(water, surface);
    }
  }
  bed.dryEnds = dryEnds;
  bed.trunk = trunk;
  bed.floor = floor + p.height * .075;
  bed.water = water;
  return true;
}

function swimFloor(hf: CollisionWorld["hf"], x: number, z: number, yaw: number, p: MoveParams, y: number | undefined, shoal: Shoal | null): number {
  if (!sampleBed(hf, x, z, yaw, p, y)) return Infinity;
  const top = bed.water - swimDepth(p);
  if (!bed.dryEnds && bed.floor <= top) return bed.floor;
  // Only an end already on the bank can slide off it. The trunk stays in water.
  if (!shoal || (bed.dryEnds & ~shoal.dryEnds) || bed.trunk >= bed.water || bed.water - bed.floor < shoal.depth) return Infinity;
  return Math.max(bed.trunk, top);
}

/** A stranded swimmer can use the depth it already has, never less. */
function shoalAt(hf: CollisionWorld["hf"], b: Body, p: MoveParams): Shoal | null {
  if (!sampleBed(hf, b.x, b.z, b.yaw, p, b.y) || bed.trunk >= bed.water) return null;
  if (!bed.dryEnds && bed.floor <= bed.water - swimDepth(p)) return null;
  return { depth: bed.water - bed.floor, dryEnds: bed.dryEnds };
}

/** A free swimming height near the feet, or Infinity where the body cannot float. */
export function aquaticFloatY(w: CollisionWorld, x: number, y: number, z: number, yaw: number, p: MoveParams): number {
  const floor = aquaticFloor(w.hf, x, z, yaw, p, y);
  if (!Number.isFinite(floor)) return Infinity;
  const target = clamp(y, floor, w.hf.waterTop(x, y, z) - swimDepth(p));
  if (!capsuleFree(w, x, target, z, p.radius, p.height) || w.fields?.across(x, y, z, x, target, z, p.radius, p.height)) return Infinity;
  return target;
}

/** Above the feet. A body looks and aims from here. */
export function stanceEye(p: MoveParams, stance: number): number {
  return stance === STANCE_STAND ? p.eyeHeight : stance === STANCE_CROUCH ? p.crouchEye : p.proneEye;
}

const YAW_TO_RAD = TAU / YAW_UNITS;
const MAX_SUBSTEPS = 16;
const TERMINAL_SPEED = 60;
const GROUND_PROBE = 0.02;
/**
 * A body that set out to fall this fast, a centimetre in a tick, and was moved less than HELD_WITHIN metres is held up by
 * something, and may stand there once it is no faster than HELD_SPEED. At the top of a jump it is slower than that.
 */
const HELD_FALL = -0.3, HELD_WITHIN = 0.001, HELD_SPEED = 2;
const RESOLVE_ITERATIONS = 4;
/**
 * A ghost's or a flyer's speed, in metres per second: GHOST_SPEED, and with sprint GHOST_SPRINT times that at once, gaining
 * GHOST_RAMP each second it is held, up to GHOST_MAX. 8 km takes 17 s once at the most.
 */
const GHOST_SPEED = 12;
const GHOST_SPRINT = 5;
const GHOST_RAMP = 150;
const GHOST_MAX = 600;
/**
 * A creature's flight, where ARK gives no number (planning/quality/deviations.md): a take-off rises this many metres before it
 * hovers ("a few feet above ground"); going down to land, by choice or spent, it descends at DESCENT times its flying speed;
 * the brake stops it at BRAKE metres per second squared, a sprint in a third of a second.
 */
const TAKEOFF_RISE = 1.5;
const DESCENT = 2;
const BRAKE = 60;
const found = new Found();

/** Does the face under the starting foot descend to within a step of the ground along this move? */
function rampExit(w: CollisionWorld, b: Body, x: number, z: number, r: number, height: number, slope: number, lip: number): boolean {
  const dx = x - b.x, dz = z - b.z, probe = b.y - GROUND_PROBE;
  const store = w.structs;
  const count = store.query(b.x - r, b.z - r, b.x + r, b.z + r, found, probe - PAD, b.y + r);
  for (let i = 0; i < count; i++) {
    const ref = found.refs[i]!;
    if (!capsuleBox(store, ref, b.x, probe, b.z, r, height, 0) || !push.face || push.y <= slope * push.depth) continue;
    const fall = (dx * push.x + dz * push.z) / push.y;
    if (fall <= 0) continue;
    // The round foot touches the ramp above its lowest point.
    const contact = probe + r - (r - push.depth) * push.y / push.depth;
    const t = Math.max(0, (contact - lip - SKIN) / fall);
    // The slope must reach that height before the edge, even on a raised ramp.
    if (t <= 1 && capsuleBox(store, ref, b.x + t * dx, probe - t * fall, b.z + t * dz, r, height, 0)
      && push.face && push.y > slope * push.depth) return true;
  }
  return false;
}

/** Jump, Sprint and Melee as the suit samples them. */
const JET_KEY_MELEE = 4;
export const JET_COAST_EARNED = 1, JET_COAST_ON = 2;
/** Every jet key taken as held, so none is a press until it has been seen up. */
export const JET_KEYS_HELD = BTN_JUMP | BTN_SPRINT | JET_KEY_MELEE;

/** A body in the suit that is not stepped this tick (a passenger), or lost its cuirass: no thrust, and no key a press. */
export function stillJet(b: { jetGear: number; jetThrust: number; jetKeys: number; jetJumpTap: number; jetArmed: number; jetCharge: number; jetCoast: number }): void {
  b.jetThrust = b.jetJumpTap = b.jetArmed = b.jetCharge = b.jetCoast = 0;
  b.jetKeys = b.jetGear !== 0 ? JET_KEYS_HELD : 0;
}
function jetKeysOf(buttons: number): number {
  return (buttons & (BTN_JUMP | BTN_SPRINT)) | ((buttons & BTN_MELEE) !== 0 ? JET_KEY_MELEE : 0);
}

/** The punch's charge from 0 (a tap) to 1 (full) as `jetCharge` counts it. */
export function punchShare(charge: number, sp: SuitStep): number {
  const held = charge - 1;
  return held <= 0 ? 0 : held >= sp.chargeTicks ? 1 : held / sp.chargeTicks;
}

/**
 * The suit's mode this tick. Movement, replay and the server use the same edge detector; `pressed` are the jet keys that went
 * down this tick. Recovery survives taking a piece off. A Shift pressed in the air arms the boost while it is held, so a
 * sprint carried off the ground never boosts. Space taps count toward an up-burst only while Shift is up, so feathering
 * Space between hover and boost never bursts. Melee pressed in the air with empty hands winds a punch, which leaves on release.
 */
function jetMode(b: Body, prior: number, buttons: number, pressed: number, ready: boolean, sp: SuitStep): number {
  burstFired = false;
  if (!ready || b.grounded) {
    b.jetJumpTap = ready && (pressed & BTN_JUMP) !== 0 ? sp.tapTicks : 0;
    b.jetArmed = b.jetCharge = 0;
    return 0;
  }
  const shift = (buttons & BTN_SPRINT) !== 0;
  if ((pressed & BTN_SPRINT) !== 0) b.jetArmed = 1;
  if (!shift) b.jetArmed = 0;
  const up = (pressed & BTN_JUMP) !== 0 && b.jetJumpTap > 0 && !shift;
  b.jetJumpTap = (pressed & BTN_JUMP) !== 0 && !shift ? sp.tapTicks : Math.max(0, b.jetJumpTap - 1);
  // The punch: wound by Melee held, let go to leave. Anything taken in hand, begun, or the gloves lost lets it down.
  const gloved = (b.jetGear & JET_GLOVES) !== 0 && b.held === 0;
  let fist = false;
  if (b.jetCharge > 0 && (!gloved || b.act !== 0)) b.jetCharge = 0;
  else if (b.jetCharge > 0) {
    if ((buttons & BTN_MELEE) !== 0) {
      if (b.jetCharge <= sp.chargeTicks) b.jetCharge++;
    } else fist = true;
  } else if ((pressed & JET_KEY_MELEE) !== 0 && gloved && b.act === 0) b.jetCharge = 1;
  const mode = up ? JET_UP : fist ? JET_FIST : 0;
  const cost = mode === JET_UP ? sp.burstCost : sp.punchCost;
  if (fist) {
    const share = punchShare(b.jetCharge, sp);
    b.jetCharge = 0;
    if (b.jetRecovery === 0 && b.jetSpent + cost <= JET_CAPACITY) {
      b.jetSpent += cost;
      b.jetRecovery = sp.recoveryTicks;
      stepOut.punch = share;
      fistShare = share;
      burstFired = true;
      return JET_FIST;
    }
    // Spent or too soon, it is a fist's blow and no lunge.
    stepOut.punch = 0;
  } else if (mode && b.jetRecovery === 0 && b.jetSpent + cost <= JET_CAPACITY) {
    b.jetSpent += cost;
    b.jetRecovery = sp.recoveryTicks;
    b.jetJumpTap = 0;
    burstFired = true;
    return mode;
  }
  // A burst runs its ticks after it fires (its recovery is longer, held so by its row's range).
  if (prior >= JET_UP && b.jetRecovery > 0 && sp.recoveryTicks - b.jetRecovery < JET_BURST_TICKS && (prior !== JET_FIST || gloved)) return prior;
  if (b.jetSpent >= JET_CAPACITY) return 0;
  const jump = (buttons & BTN_JUMP) !== 0;
  const held = jump ? (shift ? JET_HOVER : JET_LIFT) : b.jetArmed !== 0 && (b.jetGear & JET_GREAVES) !== 0 && (b.mflags & MF_NO_SPRINT) === 0 ? JET_BOOST : 0;
  if (held !== 0) b.jetSpent = Math.min(JET_CAPACITY, b.jetSpent + (held === JET_BOOST ? sp.boostCost : sp.hoverCost));
  return held;
}
/** The charge of the punch that left this tick, for its lunge, and whether a burst or punch left this tick. */
let fistShare = 0;
let burstFired = false;

const COAST_FROM_MOST = 0.75;
/** How far into a coast a body's level speed puts it, 0 to 1: from coastFrom times its own sprint, over a quarter of that sprint. */
export function coastShare(b: Body, p: MoveParams): number {
  const sp = p.suit ?? SUIT_STEP_DEFAULT;
  const sprintTop = p.walkSpeed * (b.speedQ / 1000) * p.sprintMul * ((b.jetGear & JET_GREAVES) !== 0 ? JET_STRIDE : 1);
  // Never above three quarters of the boost's speed, so a fast build still coasts out of one.
  const from = Math.min(sp.coastFrom * sprintTop, COAST_FROM_MOST * sp.boostSpeed);
  const over = (Math.sqrt(b.vx * b.vx + b.vz * b.vz) - from) / ((0.25 * from) / sp.coastFrom);
  return over <= 0 ? 0 : over >= 1 ? 1 : over;
}

/** Whether a stepped body coasts, as others are shown it: a coast begun and no thrust over it. */
export function suitCoasting(b: Body, _p?: MoveParams): boolean {
  return b.jetCoast === JET_COAST_ON && b.jetThrust === 0 && !b.grounded;
}

function clampAim(pitch: number): number {
  const aim = pitch * YAW_TO_RAD;
  return aim > JET_AIM_MOST ? JET_AIM_MOST : aim < -JET_AIM_MOST ? -JET_AIM_MOST : aim;
}

const coastOut = { x: 0, z: 0 };
/**
 * A coast over the ground: the stick's wish (wx, wz, at most a unit) pushes at coastControl and the speed is then held to
 * what it was, so sideways turns it, back brakes it and forward adds nothing; drag then takes its share.
 */
function coastLevel(vx: number, vz: number, wx: number, wz: number, sp: SuitStep, dt: number): void {
  const have = Math.sqrt(vx * vx + vz * vz);
  let nx = vx + wx * sp.coastControl * dt;
  let nz = vz + wz * sp.coastControl * dt;
  const n = Math.sqrt(nx * nx + nz * nz);
  const kept = 1 - sp.coastDrag * dt;
  const speed = (n < have ? n : have) * (kept > 0 ? kept : 0);
  if (n > 1e-6) {
    nx *= speed / n;
    nz *= speed / n;
  } else nx = nz = 0;
  coastOut.x = nx;
  coastOut.z = nz;
}

const glideOut = { x: 0, y: 0, z: 0 };
/**
 * A coast flown as a glide, by its path's angle. Its speed along the path is gained diving and spent climbing, as
 * gravity gives it, less its drag. Its trim, the angle it eases to with the stick free, steepens as it slows, so it settles
 * into a steady glide. W tips the path down, S pulls it up as far as its speed allows: fast, a pull climbs; slow, it
 * stalls and the nose drops. A and D bend its way. The view does not turn it. `mx` and `mz` are the stick, a unit at most.
 */
function glideCoast(b: Body, mx: number, mz: number, sp: SuitStep, gravity: number, dt: number): void {
  const h = Math.sqrt(b.vx * b.vx + b.vz * b.vz);
  const v = Math.sqrt(h * h + b.vy * b.vy);
  let path = detAtan2(b.vy, h);
  const sink = sp.coastSink + sp.coastStall * (sp.boostSpeed > v ? sp.boostSpeed - v : 0);
  const trim = sink >= v ? -PI / 2 : -detAtan2(sink, Math.sqrt(v * v - sink * sink));
  const authority = v >= sp.boostSpeed ? 1 : v / sp.boostSpeed;
  let want = trim + (mz < 0 ? -mz * sp.coastPull * authority : -mz * sp.coastDive);
  if (want < -PI / 2) want = -PI / 2;
  else if (want > GLIDE_PATH_MOST) want = GLIDE_PATH_MOST;
  const most = sp.coastPitch * dt;
  path += want - path > most ? most : want - path < -most ? -most : want - path;
  let speed = v + (-gravity * detSin(path) - sp.coastDrag * v) * dt;
  if (speed < 0) speed = 0;
  else if (speed > TERMINAL_SPEED) speed = TERMINAL_SPEED;
  let ux = h > 1e-3 ? b.vx / h : 0, uz = h > 1e-3 ? b.vz / h : 0;
  // Across its way, as a lateral push of coastControl at this speed.
  const across = (mx * sp.coastControl * dt) / (h > 2 ? h : 2);
  const tx = ux - uz * across, tz = uz + ux * across;
  const t = Math.sqrt(tx * tx + tz * tz);
  if (t > 1e-9) {
    ux = tx / t;
    uz = tz / t;
  }
  const level = speed * detCos(path);
  glideOut.x = ux * level;
  glideOut.z = uz * level;
  glideOut.y = speed * detSin(path);
}
/** The steepest a coast's path climbs, in radians. */
const GLIDE_PATH_MOST = 1.4;

/** How deep in a wall the head of a body of `p` at (x, y, z) facing `yaw` (65536ths of a turn) is (MoveParams.headRadius, collide.ts wallDepth). */
export function headDepth(w: CollisionWorld, p: MoveParams, x: number, y: number, z: number, yaw: number): number {
  const r = p.headRadius!, a = (yaw * TAU) / 65536, ahead = p.headAhead!;
  return wallDepth(w, x + detSin(a) * ahead, y + headBottom(p), z + detCos(a) * ahead, r, y + p.height);
}

/**
 * How high above the feet the bottom of the head stands: as it hangs, and never lower than a step up, as the ends. A low
 * head, a dog's, meets walls; a ledge its legs step onto passes under it.
 */
export function headBottom(p: MoveParams): number {
  const bottom = p.headUp! - p.headRadius!;
  return bottom > p.stepUp ? bottom : p.stepUp;
}

/** Whether the head of a body of `p` at (x, y, z) facing `yaw` is clear of every wall. */
export function headClear(w: CollisionWorld, p: MoveParams, x: number, y: number, z: number, yaw: number): boolean {
  return headDepth(w, p, x, y, z, yaw) === 0;
}

/** A footprint's ends hang from the belly: this share of the body's height above its feet. */
const BELLY = 0.4;

/**
 * How high above the feet the bottom of a footprint's end stands: at its belly, and never lower than a step up. Walls
 * meet it; blocks and kerbs, which its legs stop at or step onto, pass under it.
 */
export function endUp(p: MoveParams): number {
  return p.height * BELLY > p.stepUp ? p.height * BELLY : p.stepUp;
}

/** How deep in a wall the front end of the footprint of a body of `p` at (x, y, z) facing `yaw` is, or its back end (MoveParams.endRadius). */
export function endDepth(w: CollisionWorld, p: MoveParams, x: number, y: number, z: number, yaw: number, front: boolean): number {
  const r = p.endRadius!, a = (yaw * TAU) / 65536, at = front ? p.endFront! : p.endBack!;
  return wallDepth(w, x + detSin(a) * at, y + endUp(p), z + detCos(a) * at, r, y + p.height);
}

const BREACH_PITCH = Math.round(80 * 65536 / 360);

function recordBreachHit(p: MoveParams, speed: number, nx: number, ny: number, nz: number,
    x: number, y: number, z: number, ref: number): void {
  if (speed < p.breach!.raw.hitSpeed || speed <= stepOut.breachHit) return;
  stepOut.breachHit = speed;
  stepOut.breachNx = nx; stepOut.breachNy = ny; stepOut.breachNz = nz;
  stepOut.breachX = x; stepOut.breachY = y; stepOut.breachZ = z;
  stepOut.breachRef = ref;
}

function breachMotion(b: Body, x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
  stepOut.breachMotion = b;
  stepOut.breachEndX = x; stepOut.breachEndY = y; stepOut.breachEndZ = z;
  stepOut.breachVx = vx; stepOut.breachVy = vy; stepOut.breachVz = vz;
  stepOut.breachYaw = b.yaw; stepOut.breachTilt = b.tilt;
  stepOut.breachRollWait = b.rollWait; stepOut.breachRegenWait = b.regenWait;
}

function tumble(b: Body, p: MoveParams): void {
  const breach = p.breach!;
  b.vx = Math.fround(b.vx * breach.raw.hitKeep);
  b.vz = Math.fround(b.vz * breach.raw.hitKeep);
  b.rollWait = breach.tumbleTicks;
  stepOut.landSpeed = 0;
}

export function breachImpact(b: Body, p: MoveParams, speed: number, nx: number, ny: number, nz: number,
    x: number, y: number, z: number, ref = -1): void {
  if (!p.breach || speed < p.breach.raw.hitSpeed || speed <= stepOut.breachHit) return;
  recordBreachHit(p, speed, nx, ny, nz, x, y, z, ref);
  tumble(b, p);
}

/** Metres deeper into a wall a head may go in a step: rounding, not a graze. */
const HEAD_SKIN = 0.002;

// The limbs a walker holds clear of walls: its head, and its footprint's ends where they reach past its capsule, hung from
// its belly (endUp). No step or turn takes one deeper into a wall than it is, and none is pushed out, so a body put in a
// wall is never thrown from it.
const HEAD = 0, FRONT = 1, BACK = 2;
/** Per limb: 1 if it is held clear, metres ahead along the facing, its radius, the height of its middle above the feet. */
const limbOn = new Uint8Array(3);
const limbAhead = new Float64Array(3);
const limbR = new Float64Array(3);
const limbMid = new Float64Array(3);
/** Per limb, its level offset from the origin at the facing `limbsFace` was given. */
const limbX = new Float64Array(3);
const limbZ = new Float64Array(3);
/** Where a move tried starts, as limbsWere noted it: the body's place, each limb's offset, and its depth, NaN until asked. */
let wasX = 0;
let wasY = 0;
let wasZ = 0;
const wasOffX = new Float64Array(3);
const wasOffZ = new Float64Array(3);
const limbWas = new Float64Array(3);
/** The height of the body whose limbs they are, and how far above its feet the bottom of an end stands (endUp). */
let limbOver = 0;
let endBottom = 0;
let headLow = 0;
/** How much deeper the limb `limbDeeper` named would go. */
let limbGain = 0;

/** Sets the limbs of a body moving by `p`. False when it holds none clear. */
function limbsFor(p: MoveParams): boolean {
  const er = p.endRadius ?? 0;
  limbOn[HEAD] = p.headRadius ? 1 : 0;
  limbOn[FRONT] = er > 0 && p.endFront! + er > p.radius ? 1 : 0;
  limbOn[BACK] = er > 0 && er - p.endBack! > p.radius ? 1 : 0;
  if (limbOn[HEAD] === 0 && limbOn[FRONT] === 0 && limbOn[BACK] === 0) return false;
  limbOver = p.height;
  endBottom = er > 0 ? endUp(p) : 0;
  headLow = p.headRadius ? headBottom(p) : 0;
  for (let k = HEAD; k <= BACK; k++) {
    if (limbOn[k] === 0) continue;
    const r = k === HEAD ? p.headRadius! : er;
    limbAhead[k] = k === HEAD ? p.headAhead! : k === FRONT ? p.endFront! : p.endBack!;
    limbR[k] = r;
    limbMid[k] = k === HEAD ? p.headUp! : endBottom + r;
  }
  return true;
}

/** Turns the limbs to facing `yaw`, in 65536ths of a turn. */
function limbsFace(yaw: number): void {
  const a = (yaw * TAU) / 65536, s = detSin(a), c = detCos(a);
  for (let k = HEAD; k <= BACK; k++) {
    limbX[k] = s * limbAhead[k]!;
    limbZ[k] = c * limbAhead[k]!;
  }
}

/** How deep limb `k`, offset (ox, oz), of a body at (x, y, z) is in a wall (collide.ts wallDepth), leaving its way out in wallOut. */
function limbDepth(w: CollisionWorld, k: number, x: number, y: number, z: number, ox: number, oz: number): number {
  const r = limbR[k]!;
  return wallDepth(w, x + ox, k === HEAD ? y + headLow : y + endBottom, z + oz, r, y + limbOver);
}

/** Notes a body at (x, y, z), its limbs as they now face, as where the moves `limbDeeper` tries start. */
function limbsWere(x: number, y: number, z: number): void {
  wasX = x;
  wasY = y;
  wasZ = z;
  for (let k = HEAD; k <= BACK; k++) {
    wasOffX[k] = limbX[k]!;
    wasOffZ[k] = limbZ[k]!;
    limbWas[k] = Number.NaN;
  }
}

/**
 * The first limb, plus one, that a body at (x, y, z) has more than `skin` deeper in a wall than where limbsWere noted, or 0.
 * Sets limbGain and wallOut. A limb clear of every wall is no deeper, so where it started is measured only for one in a wall.
 */
function limbDeeper(w: CollisionWorld, x: number, y: number, z: number, skin = HEAD_SKIN, ends = true): number {
  for (let k = HEAD; k <= (ends ? BACK : HEAD); k++) {
    if (limbOn[k] === 0) continue;
    const d = limbDepth(w, k, x, y, z, limbX[k]!, limbZ[k]!);
    if (!(d > skin)) continue;
    let was = limbWas[k]!;
    if (was !== was) {
      const ox = wallOut.x, oz = wallOut.z;
      was = limbWas[k] = limbDepth(w, k, wasX, wasY, wasZ, wasOffX[k]!, wasOffZ[k]!);
      wallOut.x = ox;
      wallOut.z = oz;
    }
    if (d > was + skin) {
      limbGain = d - was;
      return k + 1;
    }
  }
  return 0;
}

/**
 * Lets go each limb of a body at (x, y, z) that no structure stands within `more` metres of, where it is as it faces now
 * or, `turning`, anywhere it may swing to. Whether one is left.
 */
function limbsNear(w: CollisionWorld, x: number, y: number, z: number, more: number, turning: boolean): boolean {
  // Each limb's box, and first the box round them all: in the open one look finds nothing.
  let x0 = Infinity, z0 = Infinity, y0 = Infinity, x1 = -Infinity, z1 = -Infinity, y1 = -Infinity;
  for (let k = HEAD; k <= BACK; k++) {
    if (limbOn[k] === 0) continue;
    const reach = (turning ? Math.abs(limbAhead[k]!) : 0) + limbR[k]! + more;
    const cx = turning ? x : x + limbX[k]!, cz = turning ? z : z + limbZ[k]!;
    const low = y + limbMid[k]! - limbR[k]! - more - PAD;
    nearBox[k * 6] = cx - reach;
    nearBox[k * 6 + 1] = cz - reach;
    nearBox[k * 6 + 2] = low;
    nearBox[k * 6 + 3] = cx + reach;
    nearBox[k * 6 + 4] = cz + reach;
    nearBox[k * 6 + 5] = low + 2 * (limbR[k]! + more + PAD);
    x0 = Math.min(x0, cx - reach); z0 = Math.min(z0, cz - reach); y0 = Math.min(y0, nearBox[k * 6 + 2]!);
    x1 = Math.max(x1, cx + reach); z1 = Math.max(z1, cz + reach); y1 = Math.max(y1, nearBox[k * 6 + 5]!);
  }
  const s = w.structs;
  if (!s.any(x0, z0, x1, z1, y0, y1)) return false;
  let near = false;
  for (let k = HEAD; k <= BACK; k++) {
    if (limbOn[k] === 0) continue;
    const o = k * 6;
    if (s.any(nearBox[o]!, nearBox[o + 1]!, nearBox[o + 3]!, nearBox[o + 4]!, nearBox[o + 2]!, nearBox[o + 5]!)) near = true;
    else limbOn[k] = 0;
  }
  return near;
}
/** Per limb, the box limbsNear looks in: its least x, z and y, then its most. */
const nearBox = new Float64Array(18);

/**
 * Facings a turn's way round is tried at: each whole SWEEP of 65536 for the head, and each fourth of those for the ends,
 * whose circles are small. Tried at the same facings every tick, a way's facings only grow or shrink as the body turns.
 */
const SWEEP = 2048;
const SWEEP_ENDS = 4 * SWEEP;
/** Metres deeper a limb must go somewhere on a way round for it to be blocked: a graze between two facings tried is not. */
const SWEEP_SKIN = 0.05;

/** Whether no limb of a body at (x, y, z) facing `yaw` is more than `skin` deeper than limbsWere found; with `ends` false, the head alone. */
function faceClear(w: CollisionWorld, x: number, y: number, z: number, yaw: number, skin: number, ends = true): boolean {
  limbsFace(yaw);
  return limbDeeper(w, x, y, z, skin, ends) === 0;
}

/** Whether a body at (x, y, z) turning `arc` from `from` keeps its limbs clear (faceClear) at the facings tried on the way, short of its end. */
function sweepClear(w: CollisionWorld, x: number, y: number, z: number, from: number, arc: number): boolean {
  const way = arc > 0 ? 1 : -1;
  for (let k = way > 0 ? SWEEP - (from % SWEEP) : -(from % SWEEP || SWEEP); k * way < arc * way; k += way * SWEEP) {
    const yaw = (from + k) & 0xffff;
    if (!faceClear(w, x, y, z, yaw, SWEEP_SKIN, yaw % SWEEP_ENDS === 0)) return false;
  }
  return true;
}

/**
 * The turn this tick of a walker that holds limbs clear, `want` from its facing to its look and `turn` the first step of
 * it. Where a limb would go into a wall on the short way round and not on the long, it turns the long way, if its first
 * step there is clear and the bodies about it let it, and else not at all; otherwise the short way while its step is
 * clear. The ways round are tried at the same facings every tick, so once it has chosen a way it keeps to it. A look that
 * would itself put a limb in a wall is the end of both ways, so it is tried first.
 */
function turnClear(w: CollisionWorld, b: Body, p: MoveParams, want: number, turn: number, rate: number): number {
  const x = b.x, y = b.y, z = b.z, from = b.yaw;
  limbsFace(from);
  limbsWere(x, y, z);
  const step = faceClear(w, x, y, z, (from + turn) & 0xffff, HEAD_SKIN);
  const other = want > 0 ? want - 65536 : want + 65536;
  if (turn === want || !faceClear(w, x, y, z, (from + want) & 0xffff, SWEEP_SKIN)) return step ? turn : 0;
  if (sweepClear(w, x, y, z, from, want) || !sweepClear(w, x, y, z, from, other)) return step ? turn : 0;
  const back = other > 0 ? rate : -rate;
  const bodies = w.blockers;
  return faceClear(w, x, y, z, (from + back) & 0xffff, HEAD_SKIN)
    && (!bodies || bodies.count === 0 || turnFree(bodies, b.kind, x, y, z, from, (from + back) & 0xffff, stanceHeight(p, b.stance))) ? back : 0;
}

/** How hard the strongest wall this step pushed, or a limb would have gone into, as stepOut has it. */
let wallMost = 0;

/** A wall met with strength `most`, its level unit way out (nx, nz), touched `at` metres above the feet: kept if the strongest yet. */
function metWall(most: number, nx: number, nz: number, at: number): void {
  if (most <= wallMost) return;
  wallMost = most;
  stepOut.wallNx = nx;
  stepOut.wallNz = nz;
  stepOut.wallY = at;
}

/**
 * Metres above its feet at `ny` that a capsule `r` wide and `h` tall touches what puts it out along a way whose upward
 * share is `uy`: on a sphere where the way leans up or down, else halfway up what it shares with the piece `ref` of
 * `store` (none for the ground).
 */
function touchAt(uy: number, store: StructureStore | null, ref: number, ny: number, r: number, h: number): number {
  if (uy > LEVEL) return r * (1 - uy);
  if (uy < -LEVEL) return h - r * (1 + uy);
  if (!store) return h * 0.5;
  const t = store.chunks[Math.floor(ref / 65536)]!, slot = ref & 0xffff, kind = t.kind[slot]!;
  const low = Math.max(0, t.y[slot]! + store.low[kind]! - ny), high = Math.min(h, t.y[slot]! + store.top[kind]! - ny);
  return high > low ? (low + high) * 0.5 : h * 0.5;
}
/** The upward share of a way out under which it is level, through a capsule's side. */
const LEVEL = 0.05;

/**
 * Where a body that ended a step across a shell it may not cross ends instead: set back on the shell if that is free,
 * else where the step began.
 */
function fieldHeld(w: CollisionWorld, fs: FieldSet, b: Body, x: number, y: number, z: number, r: number, h: number): [number, number, number] {
  const o = fs.out;
  if (fs.push(b.x, b.y, b.z, x, y, z, r, h) && !fs.bars(b.x, b.y, b.z, o.x, o.y, o.z, r, h) && capsuleFree(w, o.x, o.y, o.z, r, h)) return [o.x, o.y, o.z];
  return [b.x, b.y, b.z];
}

/** Clears what the last step told, as a step begins. A step of a body's own (shared/sim/soar-late.ts) calls it too. */
export function clearStepOut(): void {
  stepOut.landSpeed = 0;
  stepOut.breachHit = 0;
  stepOut.breachTime = 1;
  stepOut.breachRef = -1;
  stepOut.breachFlop = false;
  stepOut.breachMotion = null;
  stepOut.breachEntry = false;
  stepOut.wallNx = stepOut.wallNz = stepOut.wallInto = stepOut.wallY = 0;
  wallMost = 0;
  stepOut.punch = -1;
  stepOut.jumped = false;
  stepOut.waterEntrySpeed = 0;
  stepOut.tookOff = false;
  stepOut.setDown = false;
  stepOut.rolled = false;
  stepOut.glideOpened = false;
  stepOut.glideFolded = false;
}

/** Axes run from −127 to 127. Yaw and pitch use 65536 units per turn. */
export function stepBody(w: CollisionWorld, b: Body, moveX: number, moveZ: number, yaw: number, pitch: number, buttons: number, p: MoveParams, dt: number): void {
  clearStepOut();
  const priorThrust = b.jetThrust;
  b.jetThrust = 0;
  if (b.jetRecovery > 0) b.jetRecovery--;
  // Sampled every tick, so a key held into the air from a swim or an open glider is not a press when it gets there.
  const jetKeys = b.jetGear !== 0 ? jetKeysOf(buttons) : 0;
  const jetPressed = jetKeys & ~b.jetKeys;
  b.jetKeys = jetKeys;
  if (b.mode !== MODE_WALK || b.seat || !(b.jetGear & JET_CUIRASS)) b.jetJumpTap = b.jetArmed = b.jetCharge = b.jetCoast = 0;
  // A glider is flown in the walking step alone. Any other mode folds it and forgets its keys.
  if (b.mode !== MODE_WALK) {
    if (b.glide) stepOut.glideFolded = true;
    b.glide = 0;
    b.glideKeys = 0;
  }
  if (b.mode === MODE_NONE) {
    b.vx = 0;
    b.vy = 0;
    b.vz = 0;
    return;
  }
  // The facing follows the look, at once or at turnRate, or in its own flight at flyTurnRate. The body then moves the way it faces.
  const previousYaw = b.yaw;
  const shoal = p.swimBackSpeed ? shoalAt(w.hf, b, p) : null;
  const breach = p.breach;
  if (breach && b.rollWait > 0) b.rollWait--;
  const previousTilt = b.tilt;
  const airborneShark = breach && b.mode === MODE_WALK && !b.grounded;
  const rate = airborneShark ? breach.turn : b.mode === MODE_FLYER ? p.flyTurnRate : p.turnRate;
  if (rate <= 0 || b.mode === MODE_GHOST || b.mode === MODE_FLY) b.yaw = yaw & 0xffff;
  else {
    const want = ((yaw - b.yaw + 32768) & 0xffff) - 32768;
    // A crawler steers by the ground it covers, including when backing up.
    const limit = p.turnRadius && b.mode === MODE_WALK
      ? Math.min(rate, Math.floor(len2(b.vx, b.vz) * dt * 65536 / (TAU * p.turnRadius))) : rate;
    let turn = clamp(want, -limit, limit);
    // A long body does not swing itself into a body standing still (shared/sim/blockers.ts), nor its head or ends into a wall.
    const bodies = w.blockers;
    if (airborneShark && b.rollWait) turn = 0;
    else if (!airborneShark && bodies && bodies.count > 0 && (b.mode === MODE_WALK || b.mode === MODE_SWIM) && !turnFree(bodies, b.kind, b.x, b.y, b.z, b.yaw, (b.yaw + turn) & 0xffff, stanceHeight(p, b.stance))) turn = 0;
    else if (!airborneShark && turn !== 0 && b.mode === MODE_WALK && limbsFor(p) && limbsNear(w, b.x, b.y, b.z, 0, true)) turn = turnClear(w, b, p, want, turn, limit);
    if (p.aquatic && (!breach || b.mode === MODE_SWIM) && turn && swimFloor(w.hf, b.x, b.z, (b.yaw + turn) & 0xffff, p, b.y, shoal) > b.y + GROUND_PROBE) turn = 0;
    b.yaw = (b.yaw + turn) & 0xffff;
  }
  yaw = b.yaw;
  if (!p.strafe) moveX = 0;
  if (b.mode === MODE_GHOST) {
    stepGhost(w, b, moveX, moveZ, yaw, pitch, buttons, dt);
    return;
  }
  if (b.mode === MODE_FLY) {
    stepFly(w, b, moveX, moveZ, yaw, pitch, buttons, p, dt);
    return;
  }
  if (p.flies || b.mode === MODE_FLYER) {
    buttons = takeWing(w, b, buttons, p);
    if (b.mode === MODE_FLYER) {
      stepFlyer(w, b, moveZ, yaw, pitch, buttons, p, dt);
      return;
    }
  }
  if (p.aquatic && b.mode === MODE_WALK && (!breach || (!b.tilt && b.vy === 0 &&
      w.hf.waterTop(b.x, b.y, b.z) - b.y >= swimDepth(p) && Number.isFinite(aquaticFloatY(w, b.x, b.y, b.z, yaw, p))))) b.mode = MODE_SWIM;
  if (b.mode === MODE_SWIM) {
    if (p.aquatic && !p.swimBackSpeed) moveZ = Math.max(0, moveZ);
    if (shoal && (shoal.dryEnds & (moveZ < 0 ? TAIL_DRY : NOSE_DRY))) moveZ = 0;
    stepSwim(w, b, moveX, moveZ, yaw, pitch, buttons, p, dt, shoal);
    return;
  }
  const hf = w.hf;
  const structs = w.structs;
  const r = p.radius;
  const flags = b.mflags;
  if (breach) {
    moveX = moveZ = 0;
    if (b.grounded) b.tilt = 0;
    else if (!b.rollWait) b.tilt = approach(b.tilt, clamp(pitch, -BREACH_PITCH, BREACH_PITCH), breach.turn);
    buttons &= b.grounded && b.rollWait === 0 ? BTN_JUMP : 0;
  }

  // Going lower happens at once. Rising needs room for the taller capsule.
  let stance = b.stance;
  // An unconscious body lies prone and ignores every button.
  const out = (flags & MF_OUT) !== 0;
  if (out) buttons = 0;
  // The glider's keys: Crouch pressed in the air opens it and folds it, and Jump too, which opens it only without the
  // cuirass, whose jet is Jump's in the air. In the air a body that carries one does not crouch, so the key is the glider's.
  const wasGliding = b.glide !== 0;
  let glide = 0;
  if (b.glideGear !== 0 && !b.seat) {
    const keys = ((buttons & BTN_JUMP) !== 0 ? GLIDE_KEY_JUMP : 0) | ((buttons & BTN_CROUCH) !== 0 ? GLIDE_KEY_CROUCH : 0);
    const pressed = keys & ~b.glideKeys;
    b.glideKeys = keys;
    if (!b.grounded && (flags & (MF_OUT | MF_ROOTED | MF_LADEN)) === 0) {
      buttons &= ~(BTN_CROUCH | BTN_PRONE);
      if (wasGliding) glide = pressed !== 0 ? 0 : 1;
      else if (((pressed & GLIDE_KEY_CROUCH) !== 0 || ((pressed & GLIDE_KEY_JUMP) !== 0 && (b.jetGear & JET_CUIRASS) === 0)) && b.stance === STANCE_STAND && (flags & MF_WINDED) === 0 && b.stamina > 0) glide = 1;
    }
  } else b.glideKeys = 0;
  // In the air a working cuirass keeps the body standing, so a stray crouch never cuts its thrust.
  if ((b.jetGear & JET_CUIRASS) !== 0 && !b.seat && !b.grounded && (flags & (MF_OUT | MF_ROOTED | MF_LADEN)) === 0) buttons &= ~(BTN_CROUCH | BTN_PRONE);
  // The same buttons are a flyer's roll/brake in the air; only suppress their ground stance meaning.
  if (!p.lowStance) buttons &= ~(BTN_CROUCH | BTN_PRONE);
  const want = out || (buttons & BTN_PRONE) !== 0 ? STANCE_PRONE : (buttons & BTN_CROUCH) !== 0 ? STANCE_CROUCH : STANCE_STAND;
  if (want !== stance) {
    if (want > stance || capsuleFree(w, b.x, b.y, b.z, r, stanceHeight(p, want))) stance = want;
    else if (stance === STANCE_PRONE && capsuleFree(w, b.x, b.y, b.z, r, p.crouchHeight)) stance = STANCE_CROUCH;
  }
  const height = stanceHeight(p, stance);
  const standing = stance === STANCE_STAND;

  // Horizontal velocity moves toward the wished velocity at a bounded rate.
  let mx = moveX / 127;
  let mz = moveZ / 127;
  const sp = p.suit ?? SUIT_STEP_DEFAULT;
  // Laden, the greaves walk it while Sprint is held and their reserve lasts; otherwise it stands as one rooted. Pushing
  // on with the reserve spent refills nothing: it must stand to recharge.
  const pushing = (flags & MF_LADEN) !== 0 && (mx !== 0 || mz !== 0) && (buttons & BTN_SPRINT) !== 0;
  const hauling = pushing && standing && b.grounded && !b.seat && (b.jetGear & JET_GREAVES) !== 0 && b.jetSpent + sp.haulCost <= JET_CAPACITY;
  const stuck = (flags & (MF_ROOTED | MF_OUT)) !== 0 || ((flags & MF_LADEN) !== 0 && !hauling);
  if (stuck) mx = mz = 0;
  const m2 = mx * mx + mz * mz;
  if (m2 > 1) {
    const inv = 1 / Math.sqrt(m2);
    mx *= inv;
    mz *= inv;
  }
  const a = yaw * YAW_TO_RAD;
  const s = detSin(a);
  const c = detCos(a);
  const jetEquipped = (b.jetGear & JET_CUIRASS) !== 0 && !b.seat;
  const jetReady = jetEquipped && standing && (flags & (MF_OUT | MF_ROOTED | MF_NO_JUMP)) === 0;
  if (hauling) b.jetSpent += sp.haulCost;
  else if ((jetEquipped || ((b.jetGear & JET_GREAVES) !== 0 && !b.seat)) && b.grounded && !pushing) b.jetSpent = Math.max(0, b.jetSpent - (b.jetGear === JET_FULL_SUIT ? sp.rechargeFull : sp.rechargePart));
  // An open glider keeps the jet quiet. Jump folds it, and the jet answers that same press.
  b.jetThrust = jetMode(b, priorThrust, buttons, jetPressed, jetReady && glide === 0, sp);
  const diving = glide !== 0 && (buttons & BTN_SPRINT) !== 0;
  const sprint = glide === 0 && !b.jetThrust && m2 > 0 && standing && canSprint(b, buttons);
  // None comes back in the air once it has glided, nor for a moment after it lands.
  if (glide !== 0 && b.regenWait < GLIDE_REGEN_WAIT) b.regenWait = GLIDE_REGEN_WAIT;
  // Aimed and still with the sprint key held, the breath is held (shared/sim/aim.ts holdsBreath, D1085): it costs stamina,
  // and as it runs out the body is winded.
  const breath = glide === 0 && !b.jetThrust && m2 === 0 && (buttons & (BTN_SPRINT | BTN_SECONDARY)) === (BTN_SPRINT | BTN_SECONDARY) && b.stamina > 0 && (b.mflags & MF_WINDED) === 0;
  let stamina = spendStamina(b, p, sprint, glide !== 0 ? (diving ? GLIDE_DIVE_STAMINA : GLIDE_STAMINA) : m2 > 0 ? p.staminaWalk : breath ? BREATH_STAMINA : 0);
  // Spent, it folds, and the body falls.
  if (glide !== 0 && stamina <= 0) glide = 0;
  const fastCruise = b.jetThrust === JET_HOVER && (b.jetGear & JET_GREAVES) !== 0 && !(flags & MF_NO_SPRINT);
  const speed = b.jetThrust ? (fastCruise ? sp.hoverFastSpeed : sp.hoverSpeed) :
    p.walkSpeed * (b.speedQ / 1000) * (hauling ? LADEN_PACE : sprint ? p.sprintMul * ((b.jetGear & JET_GREAVES) !== 0 ? JET_STRIDE : 1) : standing ? 1 : stance === STANCE_CROUCH ? p.crouchMul : p.proneMul);
  let dvx = (s * mz - c * mx) * speed - b.vx;
  let dvz = (c * mz + s * mx) * speed - b.vz;
  let maxDv = (b.jetThrust ? sp.hoverAccel : b.grounded ? p.accelGround : p.accelAir) * dt;
  // Knocked off balance, it keeps going the way it was shoved and has little say in it until it finds its feet. The
  // reaction ends on the same tick on the server and in prediction.
  if (b.reactTicks > 0) {
    const kind = reactClass(b.react);
    const hold = REACT_CONTROL_TICKS[kind] ?? 0;
    if (hold > 0 && (REACT_FRAMES[kind] ?? 0) - b.reactTicks < hold) maxDv *= STAGGER_HOLD;
    if (--b.reactTicks === 0) b.react = 0;
  }
  // Laid down by its reaction, how far round it has turned since goes with its facing, alike in prediction.
  if (b.react !== 0) b.react = withTurn(b.react, b.yaw / YAW_UNITS, previousYaw / YAW_UNITS, (REACT_FRAMES[reactClass(b.react)] ?? 0) - b.reactTicks);
  // A body with no hold on where it goes (knocked off its feet, tangled, out cold) does not steer or brake in the air: it
  // flies as it was thrown until it lands.
  if (!b.grounded && !b.jetThrust && (stuck || (flags & MF_LADEN) !== 0)) maxDv = 0;
  if (glide !== 0) {
    // Forward by the stick, faster in a dive, and slipping sideways. The stick back wishes it still, and stops it sooner.
    const forward = mz > 0 ? mz * (diving ? GLIDE_DIVE : GLIDE_SPEED) : 0;
    const side = mx * GLIDE_SIDE;
    const wx = s * forward - c * side;
    const wz = c * forward + s * side;
    const want = Math.sqrt(wx * wx + wz * wz);
    const have = Math.sqrt(b.vx * b.vx + b.vz * b.vz);
    maxDv = GLIDE_ACCEL * (mz < 0 ? 1 - mz : 1) * dt;
    if (want > GLIDE_STEER && have > GLIDE_STEER) {
      // Under way, it turns: its velocity swings toward the way wished at GLIDE_TURN and keeps its speed, which moves toward
      // the speed wished. So a turn is flown round at full speed, where a velocity pulled straight across would stall in it.
      const heading = detAtan2(b.vx, b.vz);
      let turn = detAtan2(wx, wz) - heading;
      if (turn > PI) turn -= TAU;
      else if (turn < -PI) turn += TAU;
      const most = GLIDE_TURN * dt;
      if (turn > most) turn = most;
      else if (turn < -most) turn = -most;
      const speed = want > have ? (want - have > maxDv ? have + maxDv : want) : have - want > maxDv ? have - maxDv : want;
      dvx = detSin(heading + turn) * speed - b.vx;
      dvz = detCos(heading + turn) * speed - b.vz;
      maxDv = Infinity;
    } else {
      dvx = wx - b.vx;
      dvz = wz - b.vz;
    }
  }
  const dv2 = dvx * dvx + dvz * dvz;
  if (dv2 > maxDv * maxDv) {
    const k = maxDv / Math.sqrt(dv2);
    dvx *= k;
    dvz *= k;
  }
  let vx = b.vx + dvx;
  let vz = b.vz + dvz;
  let vy = b.vy;

  const wasGrounded = b.grounded;
  let jumped = false;
  /** Fastest downward speed stopped by something this tick. */
  let fall = 0;
  if (wasGrounded) {
    if (p.jumpSpeed > 0 && (buttons & BTN_JUMP) !== 0 && standing && (flags & (MF_NO_JUMP | MF_ROOTED)) === 0 && stamina >= p.staminaJump) {
      vy = p.jumpSpeed;
      jumped = true;
      stamina -= p.staminaJump;
      if (breach) {
        vx = s * breach.raw.hopSpeed;
        vz = c * breach.raw.hopSpeed;
        b.rollWait = breach.hopTicks;
      }
    } else vy = 0;
  }
  // Let go above the wearer's own sprint, the suit coasts as a glide (glideCoast), so an ordinary jump at any speed is the
  // same as without the suit. Climbing that fast keeps its level speed by coastLevel, blended in over a quarter of that sprint.
  const coastable = jetEquipped && glide === 0 && !wasGrounded && b.reactTicks === 0 && (flags & (MF_OUT | MF_ROOTED | MF_LADEN)) === 0;
  // Begun above that speed with no thrust, a coast lasts until something ends it, so it glides on as it slows.
  // Only speed the suit's own thrust gave this time in the air is coasted on: a bail from a car or a shove falls as any.
  if (!coastable || b.jetThrust === JET_HOVER) b.jetCoast = 0;
  else if (b.jetCoast === 0 && b.jetThrust !== 0) b.jetCoast = JET_COAST_EARNED;
  if (b.jetCoast === JET_COAST_EARNED && (b.jetThrust === 0 || b.jetThrust === JET_LIFT) && coastShare(b, p) > 0) b.jetCoast = JET_COAST_ON;
  const gliding = b.jetCoast === JET_COAST_ON && b.jetThrust === 0;
  // Climbing on a coast keeps all its level speed; climbing faster than a sprint before one, a share by that speed.
  const coast = coastable && b.jetThrust === JET_LIFT ? (b.jetCoast === JET_COAST_ON ? 1 : coastShare(b, p)) : 0;
  if (coast > 0) {
    coastLevel(b.vx, b.vz, s * mz - c * mx, c * mz + s * mx, sp, dt);
    vx += (coastOut.x - vx) * coast;
    vz += (coastOut.z - vz) * coast;
  }
  if (b.jetThrust >= JET_UP) {
    // Commit the impulse once. Turning the camera cannot turn a burst or reinstate velocity stopped by a wall.
    vx = b.vx; vy = b.vy; vz = b.vz;
    if (burstFired) {
      if (b.jetThrust === JET_UP) vy = Math.max(sp.burstSpeed, vy);
      else {
        // Along the aim, faster the longer it was wound, and never slower than it was going, so a punch out of a boost
        // turns it and does not brake it.
        const aim = clampAim(pitch);
        const have = Math.sqrt(vx * vx + vy * vy + vz * vz);
        const lunge = sp.punchTapSpeed + (sp.punchSpeed - sp.punchTapSpeed) * fistShare;
        const speed = lunge > have ? lunge : have;
        vx = speed * s * detCos(aim); vz = speed * c * detCos(aim); vy = speed * detSin(aim);
      }
    }
    vy -= p.gravity * dt * 0.25;
  } else if (b.jetThrust === JET_BOOST) {
    // Thrust along the aim. The path then eases toward it at its grip and keeps its speed, which is held to the boost's for
    // that pitch: slower climbing, faster diving. No gravity. A turn is flown wide at speed.
    const aim = clampAim(pitch);
    const cp = detCos(aim), ay = detSin(aim), ax = s * cp, az = c * cp;
    const top = sp.boostSpeed * (ay > 0 ? 1 - sp.boostClimbLoss * ay : 1 - sp.boostDiveGain * ay);
    const thrust = sp.boostAccel * dt;
    const before = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
    vx = b.vx + ax * thrust; vy = b.vy + ay * thrust; vz = b.vz + az * thrust;
    const have = Math.sqrt(vx * vx + vy * vy + vz * vz);
    const speed = have > top ? (before - thrust > top ? before - thrust : top) : have;
    const k = sp.boostGrip * dt < 1 ? sp.boostGrip * dt : 1;
    let ux = vx / have, uy = vy / have, uz = vz / have;
    ux += (ax - ux) * k; uy += (ay - uy) * k; uz += (az - uz) * k;
    const u = Math.sqrt(ux * ux + uy * uy + uz * uz);
    if (u > 1e-6) { ux /= u; uy /= u; uz /= u; } else { ux = ax; uy = ay; uz = az; }
    vx = ux * speed; vy = uy * speed; vz = uz * speed;
  } else if (b.jetThrust) {
    const target = b.jetThrust === JET_HOVER ? 0 : sp.climbSpeed;
    const impulse = sp.liftAccel * dt;
    vy += Math.max(-impulse, Math.min(impulse, target - vy));
  } else if (glide !== 0) {
    // It sinks at its trim, less in a flare and more in a dive, and what speed a dive left it floats it level for a moment.
    let sink = diving ? GLIDE_DIVE_SINK : mz < 0 ? GLIDE_SINK + (GLIDE_SINK - GLIDE_FLARE_SINK) * mz : GLIDE_SINK;
    const over = Math.sqrt(vx * vx + vz * vz) - GLIDE_SPEED;
    if (!diving && over > 0) {
      sink -= GLIDE_FLOAT * over;
      if (sink < 0) sink = 0;
    }
    if (vy > -sink) {
      // Rising, or sinking slower than it should: gravity alone, so it never climbs and is no higher a jump.
      vy -= p.gravity * dt;
      if (vy < -sink) vy = -sink;
    } else {
      vy += (vy < -sink - GLIDE_HARD ? GLIDE_BRAKE : GLIDE_SETTLE) * dt;
      if (vy > -sink) vy = -sink;
    }
  } else if (gliding) {
    glideCoast(b, mx, mz, sp, p.gravity, dt);
    vx = glideOut.x;
    vy = glideOut.y;
    vz = glideOut.z;
  } else if (!wasGrounded || jumped) {
    vy -= p.gravity * dt;
    if (vy < -TERMINAL_SPEED) vy = -TERMINAL_SPEED;
  }
  // The standing survivor uses a ladder with the same controls in prediction and on the server.
  const ladder = p.climbs && standing && !b.seat && !b.reactTicks && !b.jetThrust && !glide && !gliding &&
    !(buttons & BTN_JUMP) && !(flags & (MF_ROOTED | MF_LADEN | MF_OUT | MF_NO_JUMP)) &&
    Math.abs(mx) < .3 && Math.abs(b.vy) < 6 && onLadder(w.structs, b.x, b.y, b.z, r, s, c, mz, wasGrounded);
  if (ladder) {
    vx = ladder.x;
    vz = ladder.z;
    vy = ladder.y;
  }
  /** On the ground for the whole tick, so it may step up and follow the ground down. */
  const walking = wasGrounded && !jumped && !ladder;

  // Split the move so no substep exceeds half a radius.
  const dist = Math.sqrt(vx * vx + vy * vy + vz * vz) * dt;
  const maxStep = r * 0.5;
  let n = Math.ceil(dist / maxStep);
  let scale = dt;
  if (n < 1) n = 1;
  else if (n > MAX_SUBSTEPS) {
    scale = (dt * MAX_SUBSTEPS * maxStep) / dist;
    n = MAX_SUBSTEPS;
  }
  const sx = (vx * scale) / n;
  const sy = (vy * scale) / n;
  const sz = (vz * scale) / n;
  const maxX = hf.sizeX - r;
  const maxZ = hf.sizeZ - r;
  const maxSide2 = r * r;
  const maxRise = (p.stepUp > r ? p.stepUp : r) + maxStep;
  const tall = height > 2 * r ? height : 2 * r;
  const slope = p.slopeCos;
  /** How far a substep goes, and so the deepest a body clear at its start can go into anything. */
  const stride = Math.sqrt(sx * sx + sy * sy + sz * sz) + SKIN;
  /** The last surface this tick a falling body slid along, as a unit normal. */
  let slid = false;
  let slideX = 0;
  let slideY = 0;
  let slideZ = 0;
  // Its limbs are held clear only where a structure stands near enough for one to reach this tick: a substep goes at most a
  // radius sideways and maxRise up or down.
  let limbs = !airborneShark && limbsFor(p);
  if (limbs) {
    limbsFace(b.yaw);
    limbs = limbsNear(w, b.x, b.y, b.z, n * (r > maxRise ? r : maxRise), false);
  }
  /** Its velocity as it set out, for how fast it went into the wall it met. */
  const wishX = vx;
  const wishZ = vz;
  const wishY = vy;
  if (airborneShark || (breach && jumped)) breachMotion(b, b.x + vx * scale, b.y + vy * scale, b.z + vz * scale, vx, vy, vz);

  let x = b.x;
  let y = b.y;
  let z = b.z;
  const fs = w.fields;

  for (let i = 0; i < n; i++) {
    let nx = x + sx;
    let ny = y + sy;
    let nz = z + sz;
    if (nx < r) nx = r;
    else if (nx > maxX) nx = maxX;
    if (nz < r) nz = r;
    else if (nz > maxZ) nz = maxZ;

    // Terrain: rise onto walkable ground, or slide along or stop at a rise too high. What is walkable is where the body touches
    // it. Ground too steep is met below as a part's face is.
    let h = groundUnder(hf, nx, nz, r);
    if (ny < h && groundStands(slope)) {
      if (airborneShark && sy < 0) stepOut.breachTime = Math.min(stepOut.breachTime, (i + clamp((h - y) / sy, 0, 1)) / n);
      // A fast fall can cross a step's height in one substep. Measure the rise from the higher of
      // its feet before and after that fall, so landing on lower ground never looks like climbing it.
      const stepFrom = Math.max(y, ny);
      if (h - stepFrom > p.stepUp) {
        const hx = groundUnder(hf, nx, z, r);
        if (ny >= hx || (hx - stepFrom <= p.stepUp && groundStands(slope))) {
          nz = z;
          h = hx;
        } else {
          const hz = groundUnder(hf, x, nz, r);
          if (ny >= hz || (hz - stepFrom <= p.stepUp && groundStands(slope))) {
            nx = x;
            h = hz;
          } else {
            nx = x;
            nz = z;
            h = groundUnder(hf, x, z, r);
          }
        }
      }
      if (ny < h) {
        ny = h;
        if (vy < 0) {
          if (-vy > fall) fall = -vy;
          vy = 0;
        }
      }
    }

    // Bodies: pushed level out of any it walks into (shared/sim/blockers.ts), before the structures, which have the last say.
    const bodies = w.blockers;
    if (bodies?.deckCount && ny < y) {
      const deck = bodies.deckBelow(nx, y + SKIN, nz);
      if (deck > ny) {
        ny = deck;
        if (-vy > fall) fall = -vy;
        vy = 0;
      }
    }
    if (bodies && bodies.count > 0 && pushOut(bodies, b.kind, nx, ny, nz, b.yaw, height, (BLOCK_SOFT_SPEED * scale) / n, x, z)) {
      nx = blockOut.x < r ? r : blockOut.x > maxX ? maxX : blockOut.x;
      nz = blockOut.z < r ? r : blockOut.z > maxZ ? maxZ : blockOut.z;
    }
    // Shells it may not cross: set back on the shell, losing what of its speed went into it.
    if (fs && fs.push(x, y, z, nx, ny, nz, r, height, walking ? slope : 0)) {
      const o = fs.out;
      if (airborneShark) {
        const across = -(sx * o.nx + sy * o.ny + sz * o.nz);
        const depth = (o.x - nx) * o.nx + (o.y - ny) * o.ny + (o.z - nz) * o.nz;
        if (across > 0) stepOut.breachTime = Math.min(stepOut.breachTime, (i + clamp(1 - depth / across, 0, 1)) / n);
      }
      nx = o.x < r ? r : o.x > maxX ? maxX : o.x;
      ny = o.y;
      nz = o.z < r ? r : o.z > maxZ ? maxZ : o.z;
      fs.slide(vx, vy, vz);
      [vx, vy, vz] = [o.vx, o.vy, o.vz];
    }
    // Where the shells left it: if nothing moves it after, the step's own test of them is asked already.
    const fx = nx, fy = ny, fz = nz;

    // Structures: push out along the shortest exit, a few rounds.
    let blocked = false;
    /** The last round touched nothing, and the body has not moved since. */
    let clear = false;
    /** The highest a body on foot may rise onto in this substep, and the highest a falling one is going. */
    const top = y + p.stepUp;
    const rise = sy > 0 ? y + sy : y;
    /** Ground too steep is tried in the first round if the body is in it, and in each after one it pushed in, as in a gully. */
    let banks = ny < h;
    for (let iter = 0; iter < RESOLVE_ITERATIONS; iter++) {
      let moved = false;
      const bank = banks;
      banks = false;
      // Ground too steep to stand on, met as a part's face is, then structures, then resource nodes.
      for (let pass = bank ? -1 : 0; pass < 2; pass++) {
        const store = pass === 0 ? structs : w.nodes;
        let count = 1;
        if (pass >= 0) {
          if (!store) continue;
          // A radius of margin each way, for what a push within the round may bring into reach.
          count = store.query(nx - r, nz - r, nx + r, nz + r, found, ny - r, ny + tall + r);
          // A push moves the body before the next piece is tried, so the order decides where it ends. The grid lists pieces
          // in the order they were stored, which differs between a client and its server. Refs are the same on both.
          sortU32(found.refs, count);
        }
        for (let k = 0; k < count; k++) {
          if (pass >= 0) {
            if (!capsuleBox(store!, found.refs[k]!, nx, ny, nz, r, height, 0)) continue;
          } else if (steepGround(hf, nx, ny, nz, r, slope)) banks = true;
          else continue;
          moved = true;
          // Where it touches, both the way out and the surface must be level enough for it to stand.
          const stands = push.y > slope * push.depth && push.up > slope;
          if (airborneShark && push.depth > 0) {
            const across = -(sx * push.x + sy * push.y + sz * push.z) / push.depth;
            if (across > 0) stepOut.breachTime = Math.min(stepOut.breachTime, (i + Math.max(0, 1 - push.depth / across)) / n);
          }
          if (airborneShark && !stands && !b.rollWait && push.depth > 0) {
            const ux = push.x / push.depth, uy = push.y / push.depth, uz = push.z / push.depth;
            const closing = -(wishX * ux + wishY * uy + wishZ * uz);
            recordBreachHit(p, closing, ux, uy, uz, nx - ux * r, ny + (uy < 0 ? tall - r : r) - uy * r, nz - uz * r, pass === 0 ? found.refs[k]! : -1);
          }
          let level = false;
          let joined = false;
          if (push.y > 0 && (walking ? !(push.face && stands) : !stands && ny + push.y > rise && push.depth <= stride)) {
            // The piece meets the lower sphere `down` below its centre. Higher than a step, or too steep there to stand on, it is
            // a wall to a body on foot, which leaves it level and is not pushed up it: off a face as far as clears its plane, off an
            // edge to where the sphere is as wide as it is there. Nor is a falling body lifted higher than it was going by what
            // is too steep to stand on and it went into this substep, as Unreal keeps a slide from boosting it up a slope.
            const gap = r - push.depth;
            const lean = push.y / push.depth;
            const down = (push.y * gap) / push.depth;
            const side = Math.sqrt(push.x * push.x + push.z * push.z);
            const rimY = ny + r - down;
            if (walking && !push.face && stands && side > 0 && push.depth < r && rimY > top + SKIN) {
              // A wide foot first meets a ramp-to-deck seam high on its lower sphere.
              // Check for walkable ground immediately outside that edge at the same height.
              const edge = gap / push.depth - 0.02 / side;
              const hit = castWorld(w, nx - push.x * edge, rimY + 0.02, nz - push.z * edge, 0, -1, 0, 0.05, true);
              joined = hit !== HIT_NONE && rayHit.ny >= slope;
            }
            if (!joined && side > 0 && (!walking || push.up <= slope || (push.depth < r && rimY > top + SKIN))) {
              const px = push.x, pz = push.z;
              let out: number;
              if (push.face) out = (push.depth * push.depth) / (side * side);
              else {
                const offset = (side * gap) / push.depth;
                out = (Math.sqrt(r * r - down * down) - offset) / side;
                if (walking && !stands && push.up > slope && ny - h > GROUND_PROBE) {
                  // On level footing the capsule can approach the rim at its rounded width, just as groundAt tests.
                  // Only clear it at full width when there is room below to follow the floor downhill beside it.
                  const full = (r - offset) / side;
                  if (capsuleFree(w, nx + px * full, ny - GROUND_PROBE, nz + pz * full, r, height)) out = full;
                }
              }
              nx += px * out;
              nz += pz * out;
              blocked = true;
              if (side > wallMost) metWall(side, px / side, pz / side, touchAt(lean, pass >= 0 ? store! : null, found.refs[k]!, ny, r, height));
              if (walking) continue;
              level = true;
            }
          }
          if (!level) {
            const at = ny;
            if ((push.hull || joined) && stands) {
              // A sloped part it can stand on lifts it straight up, as the ground does, so a ramp is climbed at a full stride.
              ny += (push.depth * push.depth) / push.y;
            } else {
              nx += push.x;
              ny += push.y;
              nz += push.z;
            }
            if (stands) {
              if (vy < 0) {
                if (-vy > fall) fall = -vy;
                vy = 0;
              }
              continue;
            }
            blocked = true;
            const side = Math.sqrt(push.x * push.x + push.z * push.z);
            if (side > wallMost) metWall(side, push.x / side, push.z / side, touchAt(push.y / push.depth, pass >= 0 ? store! : null, found.refs[k]!, at, r, height));
          }
          if (push.y < -0.7 * push.depth && vy > 0) vy = 0;
          else if (push.y > 0 && !walking) {
            // What holds a falling body up too steeply to stand on, it slides along, losing what of its speed went into it, so
            // it banks no speed there to land with, and level where sliding would lift it. Pressed into a second such surface,
            // it slides along their crease, unless that would lift it.
            const ux = push.x / push.depth;
            const uy = push.y / push.depth;
            const uz = push.z / push.depth;
            const into = vx * ux + vy * uy + vz * uz;
            if (into < 0) {
              const going = vy > 0 ? vy : 0;
              if (vy - uy * into > going) {
                const across = (vx * ux + vz * uz) / (ux * ux + uz * uz);
                if (across < 0) {
                  vx -= ux * across;
                  vz -= uz * across;
                }
              } else {
                vx -= ux * into;
                vy -= uy * into;
                vz -= uz * into;
              }
              const cx = slideY * uz - slideZ * uy;
              const cy = slideZ * ux - slideX * uz;
              const cz = slideX * uy - slideY * ux;
              const c2 = cx * cx + cy * cy + cz * cz;
              if (slid && c2 > 1e-6 && vx * slideX + vy * slideY + vz * slideZ < -1e-9) {
                const along = (vx * cx + vy * cy + vz * cz) / c2;
                if (cy * along <= going) {
                  vx = cx * along;
                  vy = cy * along;
                  vz = cz * along;
                }
              }
            }
            slideX = ux;
            slideY = uy;
            slideZ = uz;
            slid = true;
          }
        }
      }
      if (!moved) {
        clear = true;
        break;
      }
    }
    h = groundUnder(hf, nx, nz, r);
    if (ny < h && h - ny <= p.stepUp) {
      ny = h;
      clear = false;
    }

    // A head and footprint ends held clear of walls: no step takes one deeper into a wall than it is, at any angle. A step
    // that would slides along the wall it met, as the body slides along what it meets, or is not taken; a limb already in
    // one (turned there by something else, or put there) is let back out, and one past a wall's end walks on. Only the
    // level step is held, at the height it began: a body walking down a slope beside a wall may dip its head toward the
    // wall's top.
    if (limbs) {
      limbsWere(x, y, z);
      const k = limbDeeper(w, nx, y, nz);
      if (k !== 0) {
        const ox = wallOut.x, oz = wallOut.z;
        metWall(limbGain, ox, oz, limbMid[k - 1]!);
        let dx = nx - x, dz = nz - z;
        const into = dx * ox + dz * oz;
        if (into < 0) {
          dx -= ox * into;
          dz -= oz * into;
        }
        // Along the wall; failing that (at a corner the deepest wall turns), the step's one way or its other.
        if (limbDeeper(w, x + dx, y, z + dz) === 0) {
          nx = x + dx;
          nz = z + dz;
        } else if (limbDeeper(w, x, y, nz) === 0) nx = x;
        else if (limbDeeper(w, nx, y, z) === 0) nz = z;
        else {
          nx = x;
          nz = z;
        }
        clear = false;
      }
    }

    // Step up: a grounded body blocked by something no higher than a step climbs onto it, unless that takes a limb, where
    // it rises to, into a wall.
    if (blocked && walking) {
      let tx = x + sx;
      let tz = z + sz;
      if (tx < r) tx = r;
      else if (tx > maxX) tx = maxX;
      if (tz < r) tz = r;
      else if (tz > maxZ) tz = maxZ;
      if (capsuleFree(w, x, top, z, r, height) && capsuleFree(w, tx, top, tz, r, height)) {
        const on = stepOnto(w, tx, tz, y, top, r, height, slope);
        if (!Number.isNaN(on) && !(limbs && limbDeeper(w, tx, on, tz) !== 0)) {
          nx = tx;
          ny = on;
          nz = tz;
          clear = false;
        }
      }
    }

    // Test the float32 position the body will publish when resolving a contact at the skin boundary.
    // A body the last round found clear of every structure is
    // clear of them at capsuleFree's smaller reach too, so only the ground is asked again.
    const ddx = nx - x;
    const ddz = nz - z;
    const ddy = ny - y;
    if (ddx * ddx + ddz * ddz > maxSide2 || ddy > maxRise || ddy < -maxRise || (clear ? nx < 0 || nz < 0 || nx > hf.sizeX || nz > hf.sizeZ || ny < h - SKIN : !capsuleFree(w, Math.fround(nx), Math.fround(ny), Math.fround(nz), r, height)) || (fs && (nx !== fx || ny !== fy || nz !== fz) && fs.bars(x, y, z, Math.fround(nx), Math.fround(ny), Math.fround(nz), r, height))) {
      vx = 0;
      vz = 0;
      if (vy > 0) vy = 0;
      break;
    }
    x = nx;
    y = ny;
    z = nz;
  }
  if (wallMost > 0) {
    const into = -(wishX * stepOut.wallNx + wishZ * stepOut.wallNz);
    stepOut.wallInto = into > 0 ? into : 0;
  }

  // Grounded means resting on terrain or on a structure it can stand on, held where it has no way down, or close enough above
  // support to follow it down (slopes, stairs, kerbs). A sloped part it can stand on is followed as far down as the steepest
  // such slope falls over the way the body went this tick, so a ramp is kept at any speed. Ground too steep where it touches
  // holds it up as a steep part does.
  let grounded = false;
  if (vy <= 0) {
    const under = groundUnder(hf, x, z, r);
    const level = groundStands(slope);
    const low = y - p.stepDown;
    let lowest = low;
    if (walking) {
      const ddx = x - b.x;
      const ddz = z - b.z;
      const fallsTo = y - Math.sqrt((ddx * ddx + ddz * ddz) * (1 / (slope * slope) - 1));
      if (fallsTo < low) lowest = fallsTo;
    }
    // A shell's cap it may not cross is ground to stand on.
    const cap = fs ? fs.rests(x, y, z, r, height, walking ? lowest : y - GROUND_PROBE, slope) : NaN;
    if (cap >= under) {
      y = cap;
      grounded = true;
    } else if (level && y - under <= GROUND_PROBE) grounded = true;
    else if (level && walking && nothingBuilt(w, x, z, r, lowest, y + tall)) {
      // Only the ground is near, and where the body rests on it is known.
      if (under >= low) {
        y = under;
        grounded = true;
      }
    } else {
      let on = restingAt(w, x, y, z, r, height, GROUND_PROBE, slope);
      if (Number.isNaN(on) && walking) on = settleOnto(w, x, z, lowest, low, y, r, height, slope);
      if (!Number.isNaN(on)) {
        y = on;
        grounded = true;
      }
    }
    if (!grounded && walking && level && under < low && rampExit(w, b, x, z, r, height, slope, under + p.stepDown)) {
      const on = settleOnto(w, x, z, under - PAD, under - PAD, y, r, height, slope);
      if (Number.isFinite(on)) {
        y = on;
        grounded = true;
      }
    }
    if (!grounded && w.blockers?.deckCount) {
      const deck = w.blockers.deckBelow(x, y + SKIN, z);
      if (deck >= (walking ? low : y - GROUND_PROBE) && capsuleFree(w, x, deck, z, r, height)) {
        y = deck;
        grounded = true;
      }
    }
    if (grounded) {
      if (-vy > fall) fall = -vy;
      vy = 0;
    }
  }
  // A body that fell into a crack too narrow for it, between two roof vents or a slab and its broken edge, had its step
  // refused and kept its speed. The faster it means to go the surer the next step is refused, so it hung there falling
  // at 60 m/s, with nothing to stand on or jump from: a led survivor did for two hours, until he died of thirst. One that
  // set out to fall and got nowhere is held, and loses half its speed a tick, and once it is slow it stands. What is under
  // it is not asked: in an even crack the space below counts as free, by the hair that a body may lean into a wall.
  if (!grounded && vy <= 0 && wishY < HELD_FALL && !breach
      && Math.abs(x - b.x) < HELD_WITHIN && Math.abs(y - b.y) < HELD_WITHIN && Math.abs(z - b.z) < HELD_WITHIN) {
    if (vy < -HELD_SPEED) vy *= 0.5;
    else {
      grounded = true;
      vy = 0;
    }
  }
  if (grounded) {
    b.jetThrust = b.jetCoast = 0;
    glide = 0;
  }
  if (grounded && !wasGrounded) stepOut.landSpeed = fall;
  // Whatever moved it after its substeps (following the ground down, settling) never takes it across a shell.
  if (fs && fs.bars(b.x, b.y, b.z, x, y, z, r, height)) {
    [x, y, z] = fieldHeld(w, fs, b, x, y, z, r, height);
    if (x === b.x && y === b.y && z === b.z) vx = vy = vz = 0;
  }

  if (airborneShark && !grounded && !b.rollWait && !stepOut.breachHit) {
    const dx = vx - wishX, dy = vy - wishY, dz = vz - wishZ;
    const loss = len3(dx, dy, dz);
    if (loss >= breach.raw.hitSpeed) recordBreachHit(p, loss, dx / loss, dy / loss, dz / loss, x, y + height / 2, z, -1);
  }
  // Compare both shapes along the same unconstrained tick before tracing any slide.
  let limb = airborneShark && slideBreach(w, b, p, previousYaw, previousTilt,
    stepOut.breachEndX, stepOut.breachEndY, stepOut.breachEndZ, wishX, wishY, wishZ, true);
  if (limb && limb.time === 1) stepOut.breachTilt = b.tilt = limb.tilt;
  const limbFirst = limb && limb.time < stepOut.breachTime;
  if (airborneShark && !limbFirst && (x !== stepOut.breachEndX || y !== stepOut.breachEndY || z !== stepOut.breachEndZ)) {
    limb = slideBreach(w, b, p, previousYaw, previousTilt, x, y, z, vx, vy, vz, true);
  }
  if (limb) b.tilt = limb.tilt;
  if (limb && limb.time < 1) {
    x = limb.x; y = limb.y; z = limb.z;
    b.yaw = limb.yaw;
    if (limbFirst) {
      stepOut.breachTime = limb.time;
      stepOut.breachHit = 0;
      if (!b.rollWait) recordBreachHit(p, limb.speed, limb.nx, limb.ny, limb.nz, limb.atX, limb.atY, limb.atZ, limb.ref);
    }
    vx = limb.vx; vy = limb.vy; vz = limb.vz;
    grounded = grounded && Number.isFinite(restingAt(w, x, y, z, r, height, GROUND_PROBE, slope));
    if (!grounded) {
      stepOut.landSpeed = 0;
      // An unsupported trunk slips off a nose or tail resting on a ledge.
      const awayX = x - limb.atX, awayZ = z - limb.atZ, arm = len2(awayX, awayZ);
      if (limb.speed > 0 && limb.ny >= slope && arm > r && !Number.isFinite(restingAt(w, x, y, z, r, height, GROUND_PROBE, slope))) {
        const slip = breachSlip(p, arm, dt);
        vx += awayX * slip; vz += awayZ * slip;
      }
    } else vy = 0;
  }

  // Deep enough to float, the body swims from the next tick, and a swimmer has no stance.
  // A swimmer is as tall as a standing body, so one held low by a ceiling stays as it is.
  if (!p.seabed && !stepOut.breachHit && hf.waterTop(x, y, z) - y > swimDepth(p, SWIM_ENTER) && (!breach || (vy <= 0 && Number.isFinite(aquaticFloatY(w, x, y, z, yaw, p)))) && (standing || capsuleFree(w, x, y, z, r, p.height))) {
    b.mode = MODE_SWIM;
    stance = STANCE_STAND;
    grounded = false;
    b.jetThrust = b.jetCoast = 0;
    glide = 0;
    stepOut.waterEntrySpeed = wasGrounded ? 0 : Math.max(0, -vy, fall);
    if (breach) {
      const tilt = b.tilt * YAW_TO_RAD, cp = detCos(tilt);
      const clean = (vx * s + vz * c) * cp + vy * detSin(tilt) >= len3(vx, vy, vz) * breach.cleanDot;
      stepOut.breachEntry = true;
      stepOut.breachFlop = !clean;
      const keep = clean ? breach.raw.cleanKeep : breach.raw.flopKeep;
      vx *= keep; vy *= keep; vz *= keep;
      b.rollWait = Math.max(b.rollWait, clean ? breach.cleanTicks : breach.flopTicks);
      b.regenWait = breach.regenTicks;
    }
    stepOut.landSpeed = 0;
  }
  stepOut.jumped = jumped && !grounded && b.mode === MODE_WALK;
  if (glide !== 0 && !wasGliding) stepOut.glideOpened = true;
  else if (glide === 0 && wasGliding) stepOut.glideFolded = true;
  b.glide = glide;

  if (breach && (grounded || b.mode === MODE_SWIM)) b.tilt = 0;
  // Round to float32, the stored and transmitted precision. Both sides do this.
  b.x = Math.fround(x);
  b.y = Math.fround(y);
  b.z = Math.fround(z);
  b.vx = Math.fround(vx);
  b.vy = Math.fround(vy);
  b.vz = Math.fround(vz);
  b.grounded = grounded;
  b.stance = stance;
  b.stamina = stamina;
  if (stepOut.breachHit > 0) {
    const { breachNx: nx, breachNy: ny, breachNz: nz } = stepOut;
    const inward = Math.min(0, b.vx * nx + b.vy * ny + b.vz * nz);
    b.vx = Math.fround(b.vx - inward * nx);
    b.vy = Math.fround(b.vy - inward * ny);
    b.vz = Math.fround(b.vz - inward * nz);
    tumble(b, p);
  }
}

function canSprint(b: Body, buttons: number): boolean {
  return (buttons & BTN_SPRINT) !== 0 && (b.mflags & (MF_NO_SPRINT | MF_ROOTED | MF_WINDED)) === 0 && b.stamina > 0;
}

/**
 * Sets and clears MF_WINDED on the body. Returns the new stamina, which the caller stores after taking any jump cost from it.
 * `walk` is what walking costs this tick, 0 when it does not move or walking is free.
 */
function spendStamina(b: Body, p: MoveParams, sprint: boolean, walk = 0): number {
  const cap = b.staminaMax * STAMINA_UNITS;
  let stamina = b.stamina > cap ? cap : b.stamina;
  // A flyer gets none back until its wait after flying is over, counted on the ground and in water.
  const waits = b.regenWait > 0;
  if (waits && (b.grounded || b.mode === MODE_SWIM)) b.regenWait--;
  if (sprint || walk > 0) {
    stamina -= sprint ? p.staminaSprint : walk;
    if (stamina <= 0) {
      stamina = 0;
      b.mflags |= MF_WINDED;
    }
  } else if (!waits) {
    stamina += p.staminaRegen;
    if (stamina > cap) stamina = cap;
    if ((b.mflags & MF_WINDED) !== 0 && stamina * 4 >= cap) b.mflags &= ~MF_WINDED;
  }
  return stamina;
}

/** Moves in three dimensions along the look direction, with no gravity. As on land, a position is committed only if capsuleFree accepts it. */
function stepSwim(w: CollisionWorld, b: Body, moveX: number, moveZ: number, yaw: number, pitch: number, buttons: number, p: MoveParams, dt: number, shoal: Shoal | null): void {
  const hf = w.hf;
  const structs = w.structs;
  const r = p.radius;
  let mx = moveX / 127;
  let mz = moveZ / 127;
  if ((b.mflags & (MF_ROOTED | MF_OUT)) !== 0) {
    mx = mz = 0;
    // Nor does it rise by the jump button. An unconscious swimmer would otherwise never drown.
    buttons &= ~BTN_JUMP;
  }
  const m2 = mx * mx + mz * mz;
  if (m2 > 1) {
    const inv = 1 / Math.sqrt(m2);
    mx *= inv;
    mz *= inv;
  }
  const a = yaw * YAW_TO_RAD;
  const s = detSin(a);
  const c = detCos(a);
  const back = !!p.swimBackSpeed && mz < 0;
  const e = pitch * YAW_TO_RAD;
  const sp = detSin(e);
  const cp = detCos(e);
  const sprint = !back && !shoal && m2 > 0 && canSprint(b, buttons);
  const breach = p.breach;
  const surge = breach && (buttons & BTN_ROLL) !== 0 && b.rollWait === 0 &&
    (b.mflags & (MF_OUT | MF_NO_SPRINT | MF_ROOTED | MF_WINDED)) === 0 && b.stamina >= breach.surgeCost && b.stamina > 0;
  let stamina = spendStamina(b, p, !surge && sprint, surge ? breach.surgeCost : 0);
  const pace = shoal ? p.swimBackSpeed! * .5 : back ? p.swimBackSpeed! : p.swimSpeed;
  const speed = pace * (b.swimQ / 1000) * (sprint ? p.swimSprintMul : 1) * ((b.jetGear & JET_CUIRASS) !== 0 ? JET_SWIM : 1);

  // Water slows a body that arrives faster than 1.5 times its swim speed.
  let vx = b.vx;
  let vy = b.vy;
  let vz = b.vz;
  if (shoal) {
    vx = s * mz * speed;
    vy = 0;
    vz = c * mz * speed;
  } else if (surge) {
    const ax = s * cp, az = c * cp, impulse = breach.raw.surgeAccel * dt;
    vx += ax * impulse; vy += sp * impulse; vz += az * impulse;
    const have = len3(vx, vy, vz), k = Math.min(1, breach.raw.surgeGrip * dt);
    vx += (ax * have - vx) * k; vy += (sp * have - vy) * k; vz += (az * have - vz) * k;
    const size = len3(vx, vy, vz);
    const mul = size > 0 ? Math.min(have, breach.raw.surgeSpeed) / size : 0;
    vx *= mul; vy *= mul; vz *= mul;
  } else {
    if (vx * vx + vy * vy + vz * vz > speed * speed * 2.25) {
      vx *= WATER_DRAG;
      vy *= WATER_DRAG;
      vz *= WATER_DRAG;
    }
    // Forward follows the view, so looking down dives. Jump rises.
    let wy = sp * mz + ((buttons & BTN_JUMP) !== 0 ? 1 : 0);
    if (wy > 1) wy = 1;
    let dvx = (s * cp * mz - c * mx) * speed - vx;
    let dvy = wy * speed - vy;
    let dvz = (c * cp * mz + s * mx) * speed - vz;
    const maxDv = p.accelSwim * dt;
    const dv2 = dvx * dvx + dvy * dvy + dvz * dvz;
    if (dv2 > maxDv * maxDv) {
      const k = maxDv / Math.sqrt(dv2);
      dvx *= k;
      dvy *= k;
      dvz *= k;
    }
    vx += dvx;
    vy += dvy;
    vz += dvz;
  }

  let launched = false, stranded = false;
  let exitX = b.x, exitY = b.y, exitZ = b.z;
  const dist = Math.sqrt(vx * vx + vy * vy + vz * vz) * dt;
  const maxStep = r * 0.5;
  let n = Math.ceil(dist / maxStep);
  let scale = dt;
  if (n < 1) n = 1;
  else if (n > MAX_SUBSTEPS) {
    scale = (dt * MAX_SUBSTEPS * maxStep) / dist;
    n = MAX_SUBSTEPS;
  }
  const sx = (vx * scale) / n;
  const sy = (vy * scale) / n;
  const sz = (vz * scale) / n;
  const maxX = hf.sizeX - r;
  const maxZ = hf.sizeZ - r;
  const maxSide2 = r * r;
  const maxRise = (p.stepUp > r ? p.stepUp : r) + maxStep;
  const sink = swimDepth(p);
  const fs = w.fields;

  let x = b.x;
  let y = b.y;
  let z = b.z;
  for (let i = 0; i < n; i++) {
    let nx = x + sx;
    let ny = y + sy;
    let nz = z + sz;
    if (nx < r) nx = r;
    else if (nx > maxX) nx = maxX;
    if (nz < r) nz = r;
    else if (nz > maxZ) nz = maxZ;
    const bodies = w.blockers;
    if (bodies && bodies.count) {
      const level = swimLimit(bodies, b.kind, nx, y, nz, yaw, p.height, ny);
      if (level !== ny) { ny = level; vy = 0; }
      if (pushOut(bodies, b.kind, nx, ny, nz, yaw, p.height, BLOCK_SOFT_SPEED * scale / n, x, z)) {
        nx = clamp(blockOut.x, r, maxX);
        nz = clamp(blockOut.z, r, maxZ);
      }
    }
    // A swimmer rises no higher than its float line in the water it is going into. One that walked in above the line
    // settles down to it.
    const waterX = nx, waterZ = nz;
    const floatY = hf.waterTop(nx, ny, nz) - sink;
    const launch = ny > floatY && surge && vy >= breach.raw.launchSpeed && stamina >= breachLaunchCost(breach, vy) &&
      (launched || y <= hf.waterTop(x, y, z) - sink + SKIN) && Number.isFinite(aquaticFloor(hf, nx, nz, yaw, p, y));
    if (ny > floatY && !launch) {
      const settle = y - (SWIM_SETTLE * scale) / n;
      ny = y > floatY ? (settle > floatY ? settle : floatY) : floatY;
      if (vy > 0) vy = 0;
    }

    let aquaticBottom = -Infinity;
    if (p.aquatic && !launch) {
      aquaticBottom = swimFloor(hf, nx, nz, yaw, p, ny, shoal);
      if (!Number.isFinite(aquaticBottom) || aquaticBottom - ny > maxRise) {
        vx = vz = 0;
        nx = x; nz = z;
        aquaticBottom = swimFloor(hf, x, z, yaw, p, y, shoal);
        if (!Number.isFinite(aquaticBottom)) { vy = 0; stranded = !!breach; break; }
        ny = Math.max(aquaticBottom, Math.min(y + sy, hf.waterTop(x, y, z) - sink));
      } else ny = Math.max(ny, aquaticBottom);
      if (ny > y + sy && vy < 0) vy = 0;
    }

    const sampledX = nx, sampledZ = nz;
    // The aquatic floor already tested the ground under the trunk and both ends.
    const aboveBed = p.aquatic && !launch && ny >= aquaticBottom;
    let h = aboveBed ? -Infinity : groundUnder(hf, nx, nz, r);
    if (ny < h) {
      if (h - ny > maxRise) {
        const hx = groundUnder(hf, nx, z, r);
        if (ny >= hx || hx - ny <= maxRise) {
          nz = z;
          h = hx;
        } else {
          const hz = groundUnder(hf, x, nz, r);
          if (ny >= hz || hz - ny <= maxRise) {
            nx = x;
            h = hz;
          } else {
            nx = x;
            nz = z;
            h = groundUnder(hf, x, z, r);
          }
        }
      }
      if (ny < h) {
        ny = h;
        if (vy < 0) vy = 0;
      }
    }

    if (fs && fs.push(x, y, z, nx, ny, nz, r, p.height)) {
      const o = fs.out;
      [nx, ny, nz] = [o.x, o.y, o.z];
      fs.slide(vx, vy, vz);
      [vx, vy, vz] = [o.vx, o.vy, o.vz];
    }
    let clear = false;
    for (let iter = 0; iter < RESOLVE_ITERATIONS; iter++) {
      let moved = false;
      for (let pass = 0; pass < 2; pass++) {
        const store = pass === 0 ? structs : w.nodes;
        if (!store) continue;
        const count = store.query(nx - r, nz - r, nx + r, nz + r, found, ny - r, ny + (p.height > 2 * r ? p.height : 2 * r) + r);
        // In ref order, as on land.
        sortU32(found.refs, count);
        for (let k = 0; k < count; k++) {
          if (!capsuleBox(store, found.refs[k]!, nx, ny, nz, r, p.height, 0)) continue;
          nx += push.x;
          ny += push.y;
          nz += push.z;
          if (push.y > 0.7 * push.depth) {
            if (vy < 0) vy = 0;
          } else if (push.y < -0.7 * push.depth && vy > 0) vy = 0;
          moved = true;
        }
      }
      if (!moved) { clear = true; break; }
    }
    if (!aboveBed || nx !== sampledX || nz !== sampledZ || ny < aquaticBottom) h = groundUnder(hf, nx, nz, r);
    if (ny < h && h - ny <= maxRise) { ny = h; clear = false; }

    const ddx = nx - x;
    const ddz = nz - z;
    const ddy = ny - y;
    if (p.aquatic && (nx !== sampledX || nz !== sampledZ)) aquaticBottom = swimFloor(hf, nx, nz, yaw, p, ny, shoal);
    const outsideWater = p.aquatic && !launch && (ny < aquaticBottom - SKIN || ny > Math.max(y, nx === waterX && nz === waterZ ? floatY : hf.waterTop(nx, ny, nz) - sink) + SKIN);
    // The final solve already checked each solid at this position.
    const free = clear ? nx >= 0 && nz >= 0 && nx <= hf.sizeX && nz <= hf.sizeZ && ny >= h - SKIN : capsuleFree(w, nx, ny, nz, r, p.height);
    if (outsideWater || ddx * ddx + ddz * ddz > maxSide2 || ddy > maxRise || ddy < -maxRise || !free || (fs && fs.bars(x, y, z, nx, ny, nz, r, p.height))) {
      vx = 0;
      vy = 0;
      vz = 0;
      break;
    }
    if (launch && (vy < breach.raw.launchSpeed || ny <= floatY || !capsuleFree(w, nx, y + sy, nz, r, p.height))) {
      vy = 0; break;
    }
    if (launch && !launched) { exitX = x; exitY = y; exitZ = z; launched = true; }
    x = nx; y = ny; z = nz;
  }

  if (launched && vy < breach!.raw.launchSpeed) {
    x = exitX; y = exitY; z = exitZ; launched = false;
  }
  if (breach && (surge || b.tilt)) {
    const horizontal = len2(vx, vz);
    const target = surge && !stranded ? clamp(Math.round(detAtan2(vy, horizontal) / YAW_TO_RAD), -BREACH_PITCH, BREACH_PITCH) : 0;
    const speed = len2(horizontal, vy);
    const turn = Math.round(breach.turn * clamp(2 * speed / breach.raw.surgeSpeed, 1, 2));
    b.tilt = approach(b.tilt, target, turn);
  }
  if (launched) {
    b.mode = MODE_WALK;
    stamina -= breachLaunchCost(breach!, vy);
    b.regenWait = Math.max(1, breach!.regenTicks);
    breachMotion(b, x, y, z, vx, vy, vz);
    stepOut.jumped = true;
  }
  // Too shallow to float, so it stands if there is support and falls if there is none.
  let grounded = false;
  if (stranded || (!p.aquatic && hf.waterTop(x, y, z) - y < swimDepth(p, SWIM_EXIT))) {
    b.mode = MODE_WALK;
    if ((y - groundUnder(hf, x, z, r) <= GROUND_PROBE && groundStands(p.slopeCos)) || !Number.isNaN(restingAt(w, x, y, z, r, p.height, GROUND_PROBE, p.slopeCos))) {
      grounded = true;
      vy = 0;
    }
  }

  b.x = Math.fround(x);
  b.y = Math.fround(y);
  b.z = Math.fround(z);
  b.vx = Math.fround(vx);
  b.vy = Math.fround(vy);
  b.vz = Math.fround(vz);
  b.grounded = grounded;
  b.stance = STANCE_STAND;
  b.stamina = stamina;
}

/** A ghost's or a flyer's velocity, set by `flight`. */
const flown = [0, 0, 0];

/**
 * Along the look, rising by the jump button, at once. The way is at most a unit long, so the speed a sprint ramps from is the
 * length of the velocity the body kept from its last tick: no new state, and both sides ramp alike.
 */
function flight(b: Body, moveX: number, moveZ: number, yaw: number, pitch: number, buttons: number, dt: number): void {
  let mx = moveX / 127;
  let mz = moveZ / 127;
  const m2 = mx * mx + mz * mz;
  if (m2 > 1) {
    const inv = 1 / Math.sqrt(m2);
    mx *= inv;
    mz *= inv;
  }
  const a = yaw * YAW_TO_RAD;
  const s = detSin(a);
  const c = detCos(a);
  const e = pitch * YAW_TO_RAD;
  const sp = detSin(e);
  const cp = detCos(e);
  let dx = s * cp * mz - c * mx;
  let dy = sp * mz + ((buttons & BTN_JUMP) !== 0 ? 1 : 0);
  let dz = c * cp * mz + s * mx;
  const d2 = dx * dx + dy * dy + dz * dz;
  if (d2 > 1) {
    const inv = 1 / Math.sqrt(d2);
    dx *= inv;
    dy *= inv;
    dz *= inv;
  }
  let speed = GHOST_SPEED;
  if ((buttons & BTN_SPRINT) !== 0) {
    const was = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz) + GHOST_RAMP * dt;
    speed = was < GHOST_SPEED * GHOST_SPRINT ? GHOST_SPEED * GHOST_SPRINT : was > GHOST_MAX ? GHOST_MAX : was;
  }
  flown[0] = dx * speed;
  flown[1] = dy * speed;
  flown[2] = dz * speed;
}

/** Flies as a ghost does, with no gravity, but meets the ground, pieces and nodes (flyThrough). It stands while it flies. */
function stepFly(w: CollisionWorld, b: Body, moveX: number, moveZ: number, yaw: number, pitch: number, buttons: number, p: MoveParams, dt: number): void {
  flight(b, moveX, moveZ, yaw, pitch, buttons, dt);
  flyThrough(w, b, flown[0]!, flown[1]!, flown[2]!, p, dt, Infinity);
  b.grounded = false;
  b.stance = STANCE_STAND;
}

/**
 * Before a flyer's step, its roll's clock runs, and it takes off or falls. Its jump held on the ground, in water or falling,
 * it takes off unless winded, too heavy (MF_NO_JUMP), rooted or out, from the ground rising TAKEOFF_RISE to a hover. Knocked
 * out or caught by a bola in the air, it stops flying and falls as a walker does; too heavy and so rooted by its load, it is
 * put down by its flight as one spent is. Returns the buttons its walking or swimming step takes: it never hops, has no low
 * stance, and floats.
 */
function takeWing(w: CollisionWorld, b: Body, buttons: number, p: MoveParams): number {
  if (b.rollWait > 0) b.rollWait--;
  const flags = b.mflags;
  if (b.mode === MODE_FLYER) {
    if (!p.flies || (flags & MF_OUT) !== 0 || (flags & (MF_ROOTED | MF_NO_JUMP)) === MF_ROOTED) b.mode = MODE_WALK;
  } else if ((buttons & BTN_JUMP) !== 0 && (b.mode === MODE_WALK || b.mode === MODE_SWIM) && b.stance === STANCE_STAND && (flags & (MF_NO_JUMP | MF_ROOTED | MF_OUT | MF_WINDED)) === 0) {
    // From the ground it springs up, and from the water clear of the surface first. Falling, it flies on from its fall.
    const sea = w.hf.waterTop(b.x, b.y, b.z);
    const rise = TAKEOFF_RISE + (b.mode === MODE_SWIM && b.y < sea ? sea - b.y : 0);
    if (b.grounded || b.mode === MODE_SWIM) b.vy = Math.fround(Math.sqrt(2 * p.accelFly * rise));
    b.mode = MODE_FLYER;
    b.grounded = false;
    stepOut.tookOff = true;
    return buttons;
  }
  if (b.mode === MODE_FLYER) return buttons;
  return (buttons & ~(BTN_JUMP | BTN_CROUCH | BTN_PRONE)) | (b.mode === MODE_SWIM ? BTN_JUMP : 0);
}

/**
 * A creature's own flight: along its look, pitch included, at its flying speed or its sprint's, its velocity moving toward
 * the one it wishes at accelFly, so it carries speed and lags its facing through a turn. With no way forward it slows to a
 * hover, and the brake stops it. Flying, hovering and sprinting cost stamina and none comes back. Let go of its jump, spent
 * or too heavy, it goes down to the ground or the water under it and sets down there unhurt.
 */
function stepFlyer(w: CollisionWorld, b: Body, moveZ: number, yaw: number, pitch: number, buttons: number, p: MoveParams, dt: number): void {
  const flags = b.mflags;
  const down = (buttons & BTN_JUMP) === 0 || (flags & (MF_WINDED | MF_NO_JUMP)) !== 0;
  const brake = !down && (buttons & BTN_BRAKE) !== 0;
  // It goes forward only; held back, it hovers. Rooted, it goes nowhere.
  const mz = down || brake || moveZ <= 0 || (flags & MF_ROOTED) !== 0 ? 0 : moveZ >= 127 ? 1 : moveZ / 127;
  const sprint = mz > 0 && canSprint(b, buttons);
  const cap = b.staminaMax * STAMINA_UNITS;
  let stamina = (b.stamina > cap ? cap : b.stamina) - (sprint ? p.staminaFlySprint : p.staminaFly);
  // The barrel roll, rollTicks apart, not encumbered (ASE 203.1): a burst of speed along its look.
  const roll = !down && p.rollTicks > 0 && (buttons & BTN_ROLL) !== 0 && b.rollWait === 0 && (flags & MF_NO_SPRINT) === 0 && stamina >= p.staminaRoll;
  if (roll) {
    stamina -= p.staminaRoll;
    b.rollWait = p.rollTicks;
    stepOut.rolled = true;
  }
  if (stamina <= 0) {
    stamina = 0;
    b.mflags |= MF_WINDED;
  }
  b.stamina = stamina;
  b.regenWait = p.regenWaitTicks;

  const a = yaw * YAW_TO_RAD;
  const s = detSin(a);
  const c = detCos(a);
  const e = pitch * YAW_TO_RAD;
  const sp = detSin(e);
  const cp = detCos(e);
  let wx = 0;
  let wy = 0;
  let wz = 0;
  if (down) wy = -DESCENT * p.flySpeed;
  else if (mz > 0) {
    const speed = p.flySpeed * (b.speedQ / 1000) * (sprint ? p.flySprintMul : 1) * mz;
    wx = s * cp * speed;
    wy = sp * speed;
    wz = c * cp * speed;
  }
  let dvx = wx - b.vx;
  let dvy = wy - b.vy;
  let dvz = wz - b.vz;
  const maxDv = (brake ? BRAKE : p.accelFly) * dt;
  const dv2 = dvx * dvx + dvy * dvy + dvz * dvz;
  if (dv2 > maxDv * maxDv) {
    const k = maxDv / Math.sqrt(dv2);
    dvx *= k;
    dvy *= k;
    dvz *= k;
  }
  let vx = b.vx + dvx;
  let vy = b.vy + dvy;
  let vz = b.vz + dvz;
  if (roll) {
    vx += s * cp * p.rollBurst;
    vy += sp * p.rollBurst;
    vz += c * cp * p.rollBurst;
  }
  // Flyers do not go under water (ARK's Flying page): it skims the surface, and going down it settles to its float line.
  flyThrough(w, b, vx, vy, vz, p, dt, down ? swimDepth(p) : 0);
  b.grounded = false;
  b.stance = STANCE_STAND;
  if (b.y >= WORLD_MAX_Y && b.vy > 0) b.vy = 0;
  if (down && b.vy <= 0) flyerSetDown(w, b, p);
}

/** A flyer going down sets down on what it can stand on, as a walker comes to rest, or afloat on water deep enough to swim in. Whether it did. */
export function flyerSetDown(w: CollisionWorld, b: Body, p: MoveParams): boolean {
  const hf = w.hf;
  const under = groundUnder(hf, b.x, b.z, p.radius);
  const on = b.y - under <= GROUND_PROBE && groundStands(p.slopeCos) ? b.y : restingAt(w, b.x, b.y, b.z, p.radius, p.height, GROUND_PROBE, p.slopeCos);
  if (!Number.isNaN(on)) {
    b.y = Math.fround(on);
    b.vy = 0;
    b.grounded = true;
    b.mode = MODE_WALK;
    return (stepOut.setDown = true);
  }
  const sea = hf.waterTop(b.x, b.y, b.z);
  if (b.y <= sea - swimDepth(p) + GROUND_PROBE && sea - under > swimDepth(p, SWIM_ENTER)) {
    b.mode = MODE_SWIM;
    return (stepOut.setDown = true);
  }
  return false;
}

/**
 * Moves a body by (vx, vy, vz) for dt with no gravity, meeting the ground, pieces and nodes as a swimmer does, half a radius at
 * a time however fast, so it crosses nothing; over the ground it skims up a small rise. Over water deep enough to swim in it
 * goes no lower than `sink` under the surface where it is going, though it may rise from under it: Infinity for the admin's
 * fly. Stores its position and velocity.
 */
export function flyThrough(w: CollisionWorld, b: Body, vx: number, vy: number, vz: number, p: MoveParams, dt: number, sink: number): void {
  const hf = w.hf;
  const r = p.radius;
  const height = p.height;
  const tall = height > 2 * r ? height : 2 * r;
  const maxStep = r * 0.5;
  // At GHOST_MAX a survivor takes a hundred.
  const n = Math.max(1, Math.ceil((Math.sqrt(vx * vx + vy * vy + vz * vz) * dt) / maxStep));
  const sx = (vx * dt) / n;
  const sy = (vy * dt) / n;
  const sz = (vz * dt) / n;
  const maxX = hf.sizeX - r;
  const maxZ = hf.sizeZ - r;
  const maxSide2 = r * r;
  const maxRise = (p.stepUp > r ? p.stepUp : r) + maxStep;
  const deep = swimDepth(p, SWIM_ENTER);
  const fs = w.fields;
  let x = b.x;
  let y = b.y;
  let z = b.z;
  for (let i = 0; i < n; i++) {
    let nx = x + sx;
    let ny = y + sy;
    let nz = z + sz;
    if (nx < r) nx = r;
    else if (nx > maxX) nx = maxX;
    if (nz < r) nz = r;
    else if (nz > maxZ) nz = maxZ;
    // The world's top is the ceiling (ARK has one; its height is not published).
    if (ny > WORLD_MAX_Y) ny = WORLD_MAX_Y;
    // Over the ground it skims up a small rise, else along one axis, else stays.
    let h = groundUnder(hf, nx, nz, r);
    if (ny < h) {
      if (h - ny > maxRise) {
        const hx = groundUnder(hf, nx, z, r);
        if (ny >= hx || hx - ny <= maxRise) {
          nz = z;
          h = hx;
        } else {
          const hz = groundUnder(hf, x, nz, r);
          if (ny >= hz || hz - ny <= maxRise) {
            nx = x;
            h = hz;
          } else {
            nx = x;
            nz = z;
            h = groundUnder(hf, x, z, r);
          }
        }
      }
      if (ny < h) {
        ny = h;
        if (vy < 0) vy = 0;
      }
    }
    const sea = hf.waterTop(nx, ny, nz);
    if (w.blockers?.deckCount && ny < y) {
      const deck = w.blockers.deckBelow(nx, y + SKIN, nz);
      if (deck > ny) {
        ny = deck;
        vy = 0;
      }
    }
    const floor = sea - sink;
    if (ny < floor && ny < y && sea - h > deep) {
      ny = y < floor ? y : floor;
      if (vy < 0) vy = 0;
    }
    if (fs && fs.push(x, y, z, nx, ny, nz, r, height)) {
      const o = fs.out;
      [nx, ny, nz] = [o.x, o.y, o.z];
      fs.slide(vx, vy, vz);
      [vx, vy, vz] = [o.vx, o.vy, o.vz];
    }
    for (let iter = 0; iter < RESOLVE_ITERATIONS; iter++) {
      let moved = false;
      for (let pass = 0; pass < 2; pass++) {
        const store = pass === 0 ? w.structs : w.nodes;
        if (!store) continue;
        const count = store.query(nx - r, nz - r, nx + r, nz + r, found, ny - r, ny + tall + r);
        // In ref order, as on land.
        sortU32(found.refs, count);
        for (let k = 0; k < count; k++) {
          if (!capsuleBox(store, found.refs[k]!, nx, ny, nz, r, height, 0)) continue;
          nx += push.x;
          ny += push.y;
          nz += push.z;
          moved = true;
        }
      }
      if (!moved) break;
    }
    h = groundUnder(hf, nx, nz, r);
    if (ny < h && h - ny <= maxRise) ny = h;
    const ddx = nx - x;
    const ddz = nz - z;
    const ddy = ny - y;
    // Check the position a flyer sends. Rounding can put it back inside a sloping face.
    const tx = Math.fround(nx), ty = Math.fround(ny), tz = Math.fround(nz);
    if (ddx * ddx + ddz * ddz > maxSide2 || ddy > maxRise || ddy < -maxRise || !capsuleFree(w, tx, ty, tz, r, height) || (fs && fs.bars(x, y, z, tx, ty, tz, r, height))) {
      vx = 0;
      vy = 0;
      vz = 0;
      break;
    }
    x = nx;
    y = ny;
    z = nz;
  }
  b.x = Math.fround(x);
  b.y = Math.fround(y);
  b.z = Math.fround(z);
  b.vx = Math.fround(vx);
  b.vy = Math.fround(vy);
  b.vz = Math.fround(vz);
}

/** No collision. Bounded to the map's box. */
function stepGhost(w: CollisionWorld, b: Body, moveX: number, moveZ: number, yaw: number, pitch: number, buttons: number, dt: number): void {
  flight(b, moveX, moveZ, yaw, pitch, buttons, dt);
  const vx = flown[0]!;
  const vy = flown[1]!;
  const vz = flown[2]!;
  let x = b.x + vx * dt;
  let y = b.y + vy * dt;
  let z = b.z + vz * dt;
  const hf = w.hf;
  if (x < 0) x = 0;
  else if (x > hf.sizeX) x = hf.sizeX;
  if (z < 0) z = 0;
  else if (z > hf.sizeZ) z = hf.sizeZ;
  if (y < WORLD_MIN_Y) y = WORLD_MIN_Y;
  else if (y > WORLD_MAX_Y) y = WORLD_MAX_Y;
  b.x = Math.fround(x);
  b.y = Math.fround(y);
  b.z = Math.fround(z);
  b.vx = Math.fround(vx);
  b.vy = Math.fround(vy);
  b.vz = Math.fround(vz);
  b.grounded = false;
}
