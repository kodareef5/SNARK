import { makeHandle } from "../../../shared/ids.ts";
import { copySkateMotion, type SkateMotionState } from "../../../shared/sim/skate-state.ts";
import type { SkateBlend } from "../../../shared/anim/skate-rig.ts";
import type { StrikeMaterial } from "./strike-contact.ts";
import type { Move } from "../../../shared/anim/strikes.ts";
import type { PunchGuard, ToolCarry } from "./own-arms.ts";
import { ARM_POSES } from "./arm-poses.ts";
import { ImpactSprings } from "./impact-springs.ts";
import { jetPoseOf, jetRig, type JetPose, type JetRig } from "./jet-bones.ts";
import { askJet, JET_CODE, type JetPartsCode } from "../jet-load.ts";
import { flatBodies } from "../assets/tiers.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { survivorKind } from "../../../shared/sim/blockers.ts";
import { bodyMass } from "../../../shared/sim/body-mass.ts";
import { atDoor, CLAW_LEFT, CLAW_RIGHT, pinned, MAX_SEATS, seatIndexOf } from "../../../shared/sim/seats.ts";
// A body is one skeleton and several meshes, one per body slot, so a worn piece can replace the part under it.
// Its bones go into the packet once, and each of its meshes is one instance that names the body's first bone.

import type { SpeciesDef } from "../../../shared/content/defs.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { Pose, sampleClip, type Clip } from "../../../shared/anim/clip.ts";
import { conformCreature } from "../../../shared/anim/ground-conform.ts";
import type { MountMotionRole } from "../../../shared/anim/mount.ts";
import type { OccupantSeat } from "../../../shared/anim/occupant.ts";
import { mountOrigin, poseImpaled, poseSitting } from "../../../shared/anim/seated.ts";
import { toward } from "../../../shared/anim/ik.ts";
import { JACK_HAUL, JACK_WIND, JACKED_OUT, reactAge, reactFrames, seatMoveOf, facingOf, LIE_STEPS, LIE_STEP_COUNT, RISE_STEP_BASE, lyingStep, lyingStepTurn, REACT_CREATURE_DOWN, REACT_DIRS, REACT_FALL, reactKind, stepShare } from "../../../shared/anim/reactions.ts";
import { vehicleRotation, type VehicleFrame } from "../../../shared/sim/vehicle-frame.ts";
import { vehicleDoor } from "../../../shared/sim/vehicle-panels.ts";
import type { Seat } from "../../../shared/sim/seats.ts";
import { isAircraft, isSkateboard, isBoatVehicle, isWheelVehicle, type VehicleDefinition } from "../../../shared/sim/vehicle.ts";
import { quatAxis, quatMul, quatNlerp, quatRotate } from "../../../shared/math/quat.ts";
import { TAU } from "../../../shared/math/scalar.ts";
import { GRIP_ROWS } from "../../../shared/anim/grip.ts";
import { B_FINGERS_R, B_HAND_R, B_HEAD, B_HIPS, B_NECK, B_PROP_L, B_PROP_R, B_SHOULDER_L, B_SHOULDER_R, B_UPPER_CHEST, SOCKET_EYE, HUMAN, HUMAN_BONES, HUMAN_PLANT, SLOT_COUNT, SLOT_HEAD, SLOT_FEET, SLOT_HANDS, SLOT_LEGS, SLOT_NAMES, SLOT_TORSO } from "../../../shared/anim/human.ts";
import { WARDROBE_SLOTS } from "../../../shared/sim/items.ts";
import { cutMesh } from "../../../shared/people/cuts.ts";
import type { RiderSoles } from "../../../shared/anim/rider-soles.ts";
import type { RiderGrips } from "../../../shared/anim/rider-grips.ts";
import { BEARD_STYLES, HAIR_STYLES, LOOK_BEARD, LOOK_BEARD_LENGTH, LOOK_BODY_BYTES, LOOK_BYTES, LOOK_HAIR, LOOK_HAIR_LENGTH, LOOK_SEX, REGION_MAIN, REGION_SECOND, REGION_TRIM, SEX_IDS, defaultLook, lookColors, lookJoints, plantLookFeet, lookScales } from "../../../shared/anim/look.ts";
import { EMOTES, EMOTE_GROUP, emoteClipId, emoteOf } from "../../../shared/anim/emotes.ts";
import { ACT_GROUP, AnimState, CUE_TORPOR, DIR_STEPS, HumanAnim, PITCH_STEPS, LAUNCHER_AT_MUZZLE, LAUNCHER_FETCHED, LAUNCHER_HOME, advanceHuman, humanPose, launcherReloadShare, standsToTurn, trailShift } from "../../../shared/anim/pose.ts";
import type { Planted, PlantTable } from "./planted.ts";
import { PLANT_DROP, PLANT_EASE, PLANT_HOLD, PLANTING } from "./planting.ts";
import { ROUND_HELD, ROUND_SLIDE } from "../../../shared/anim/launcher-pose.ts";
import { wield } from "../../../shared/anim/wield.ts";
import { HELD_MUZZLE, HELD_ROUND } from "../../../shared/content/kinds/weapons.ts";
import { handsAt } from "../../../shared/anim/hold.ts";
import { ACT_COOL, ACT_NONE, ACT_RELOAD, HOLD_CARRY, HOLD_TOOL, POSE_BALL } from "../../../shared/sim/weapon.ts";
import { sportCenter } from "../../../shared/anim/sport-throw.ts";
import { castAt, castAway } from "../../../shared/anim/ball-cast.ts";
import { JET_BOOST, MODE_FLYER, MODE_SWIM, MODE_WALK, STANCE_CROUCH, STANCE_PRONE, STANCE_STAND } from "../../../shared/sim/character.ts";
import { Solved, boneToModel, solve, type Skeleton } from "../../../shared/anim/skeleton.ts";
import { LAYER_SHELL, SHELL_ACTION, SHELL_TICKS, shellFrame } from "../../../shared/anim/shell.ts";
import { CreatureAnim, advanceCreature, aquaticRotation, creaturePose, dogTrick, creatureFootfallDomain, FOOTFALL_NONE, mouthFullOf, speciesAnim, type FootfallGait } from "../../../shared/anim/creature.ts";
import { Gait } from "../../../shared/anim/gait.ts";
import { PITBULL_BODY, PITBULL_PUP, pitbullForm } from "../../../shared/pitbull.ts";
import { buildRig, buildRigs, type Rig, type PlantLeg } from "../../../shared/anim/rigs.ts";
import { fallenPose, blendFromFall } from "../../../shared/anim/fall-pose.ts";
import { BODY_REACH } from "../../../shared/anim/zones.ts";
import { fittedSaddleId, type Pack, type PackRig, type PackGrip } from "../../../shared/pack/pack.ts";
import { withGrips } from "../../../shared/pack/grips.ts";
import type { CollisionWorld } from "../../../shared/world/collide.ts";
import { groundSpeedScale } from "../../../shared/anim/ground-conform.ts";
import { poseCreatureOn } from "../../../shared/anim/creature.ts";
import type { Assets } from "../assets/assets.ts";
import { Faces, type MadeHead } from "./faces.ts";
import { HAIR_ROWS, HairMotion } from "./hair-motion.ts";
import { FACE_EYE_L, FACE_EYE_R, FACE_JAW, FACE_LID_L, FACE_LID_R, FACE_ROWS, PIVOT_EYE_L, PIVOT_EYE_R, PIVOT_JAW } from "../../../shared/people/faces.ts";
import { HAIR_STAGES, NO_CLOCK, lengthAt, stageMesh, stageOf, underHat } from "../../../shared/people/hair.ts";
import { bodiesFor, StandInBodies, type Bodies, type Corpse, type HumanFall } from "../ragdoll-load.ts";
import type { CorpseMotion } from "../../../shared/net/corpse.ts";
import type { RemoteSample } from "../session.ts";
import type { ShotSource } from "../emitters.ts";
import { SOURCE_SADDLE } from "../shot-kinds.ts";
import type { Camera } from "./camera.ts";
import { nearestColour, REGION_BASE } from "../../../shared/pack/palette.ts";
import { riderHands, RIDER_LEAN, RIDER_TARGET_FLOATS, RIDER_SOLES, RIDER_GRIPS, RIDER_GRIP_RADIUS, RIDER_GRIP_LOW, RIDER_GRIP_HIGH, RIDER_FOREARM_ALIGNMENT } from "../../../shared/anim/rider-targets.ts";
import { anchorFrame, mountSeat, profileFrom, profileSeat, riderTargets, seatFrame, seatProfile } from "../../../shared/anim/seat.ts";
import { GEAR_HELD, GEAR_WORN, WORN_FIELDS, WORN_LENGTH } from "../../../shared/sim/entities.ts";
import { BONE_FLOATS, DRAW_HEAT_SHIFT, DRAW_NEAR, DRAW_ONE_BONE, DRAW_PLAIN, DRAW_PRINTED, DRAW_SKINNED, HEAT_COLD, HEAT_WARM, HEAT_WORLD, MAX_BONES, MAX_SKINNED, type FramePacket, type InstanceWriter } from "./packet.ts";
import { Layers, corpseWanted, layerWanted } from "./layers.ts";
import { MARINE_STORIES, ROAD_STORIES, WEAR_KEY, wearOf } from "./wear.ts";
import { FallingDoors } from "./falling-doors.ts";
import { Windscreens } from "./windscreens.ts";
import { CameraBody } from "../camera-body.ts";
import { RIDE_CODE, type RideCards, type RideCode } from "../ride-load.ts";
import { askVehicles } from "../vehicle-load.ts";
import type { PackDetails } from "../../../shared/pack/details.ts";
import { solidOf } from "../../../shared/sim/vehicle-movers.ts";
import { sortU32 } from "../../../shared/sort.ts";
import { shimmerSwell } from "./shimmer-glsl.ts";
import { DIGIT_HALF, DIGIT_RAGGED, DIGIT_TINT, digitFront } from "./digitize.ts";

/** A body is culled when its origin is farther than this outside the view. No pose reaches farther from its origin. */
/** The places of a held item that has none. */
const NO_POINTS = new Float32Array(9);

export const BODY_RADIUS = BODY_REACH;
/**
 * An outfit is heavy where its pieces' coarsest levels hold more than this many times the triangles of the body parts
 * they stand in for: a tailored suit of plates over a liner, not a shirt cut from the body's own mesh. The Meridian
 * suit is 2,243 triangles there on a body of about 420.
 */
const HEAVY_OUTFIT = 2;
/**
 * How much sooner a heavy outfit goes to its next level than the body would: its levels are chosen as if it stood this
 * many times as far off. A body's levels change where a quarter of a pixel of error would show (Tier.threshold on
 * medium), a figure for a body of 4,400 triangles; a suit of 21,000 on it gives up three times that, still under a
 * pixel, and is drawn at its finest only within about 8 m where the body is to 25. At the body's last level the outfit
 * is not drawn at all: the body's own part stands in for it in the outfit's colours.
 */
const HEAVY_RELAX = 3;
/**
 * How much sooner a survivor whose finer levels are textured goes to its next level on a tier that draws them so: as if
 * it stood this many times as far off. With only the nearest heads at their finest (Tier.finestBodies), this sets where
 * a body turns flat: about 15 m on medium at 1,080 rows. 40 bodies at 8 to 25 m on medium are held to 140,000 triangles,
 * and in mixed gear they come to 130,000 at this and 164,000 at 1.5.
 */
const TEXTURED_BODY_RELAX = 2.05;
/**
 * In first person the eye is where the head would be, and the head and what is on it are left out (`add`'s `headless`),
 * so what has no head over it is the opening at the top of the torso, where the neck comes out of the body or the
 * suit. Looking down, the camera would look into it from above. Its front is taken as the point OPENING_AHEAD in front of
 * the neck's joint and OPENING_BELOW under it, on the upper chest: past the front of every collar and cowl the survivors
 * wear (the Meridian's reaches 0.15 m there, a shirt's or a hide's 0.13). VIEW_MARGIN is radians kept between it and
 * the bottom edge of the view.
 */
const OPENING_AHEAD = 0.16;
const OPENING_BELOW = 0.02;
const VIEW_MARGIN = 0.05;
/**
 * Beside the opening, the tops of the shoulders, which a crouch leans forward under the eye: points SHOULDER_UP over each
 * shoulder's joint and SHOULDER_OUT out from it, where a suit's or a shirt's shoulder comes nearest the head.
 */
const SHOULDER_UP = 0.06;
const SHOULDER_OUT = 0.09;
/**
 * How far forward point `at` of a body, its origin `y` under the eye, would have to go back along its facing to lie
 * behind a bottom edge of the view that leans `lean` (the cotangent of its angle below level); 0 where it is already.
 */
function pastEdge(at: Float64Array, y: number, lean: number): number {
  const below = -(at[1]! + y);
  return below > 0 ? Math.max(0, at[2]! - below * lean) : 0;
}
/** The most meshes one body queues: its slots, hair, a beard, a piece worn on its head, deployed vents, a held item and its round, and its garments. */
const PARTS = SLOT_COUNT + 7 + WARDROBE_SLOTS;
/**
 * The body slot each wardrobe slot (WARDROBE_NAMES: top, bottom, outer, shoes, hat) lies on: a garment is drawn at that
 * slot's level, and not at all while armour is drawn there.
 */
const GARMENT_ON: readonly number[] = [SLOT_TORSO, SLOT_LEGS, SLOT_TORSO, SLOT_FEET, SLOT_HEAD];
/** The palette byte of a garment's instance that carries its print (shared/people/cuts.ts: its regions are 1, 4 and 5). */
const PRINT_BYTE = 2;
/** The wardrobe slots of a top and of what is worn over it. */
const WARDROBE_TOP = 0;
const WARDROBE_OUTER = 2;
const PLAIN = defaultLook();

/** Warm a small area of the living hide while keeping its inherited colour visible.
 * Bright dyes deepen towards russet and dark dyes flush towards copper. */
function rivalryColor(palette: Uint8Array, base: number): number {
  // An unset region leaves the material undyed. Use neutral grey as its starting tint.
  const i = (base > 0 && base < REGION_BASE ? base : 15) * 4;
  const r = palette[i]!, g = palette[i + 1]!, b = palette[i + 2]!;
  const bright = .2126 * r + .7152 * g + .0722 * b > 123;
  const flush = nearestColour(palette, .48 * r + .52 * (bright ? 174 : 234),
    .48 * g + .52 * (bright ? 51 : 97), .48 * b + .52 * (bright ? 36 : 53));
  // An already copper-red dye can round back to itself in the fixed palette.
  return flush === base ? nearestColour(palette, r * .78, g * .64, b * .64) : flush;
}

/** The meshes on one rig: one sex of a species, or the whole of a species modelled without sexes. */
/** How hot a body of `kind` shows in a visor's heat view (packet.ts HEAT_, D1081): a vehicle as the world does, a cold-blooded kind cold, the rest warm. */
export function kindHeat(reg: Registry, kind: number): number {
  const d = reg.defs[kind] as SpeciesDef | null;
  return reg.vehicle[kind] ? HEAT_WORLD : d?.blood === "cold" ? HEAT_COLD : HEAT_WARM;
}

interface Creature {
  /** What it plays on its rig. */
  anim: CreatureAnim;
  /** The manifest's skeleton whose clips it waits for, standing at rest until they come; -1 once it has its clips. */
  clips: number;
  mesh: number;
  color: number;
  /** An unset gene on a palette-only draw takes its region's first colour. Null regions have no dye. */
  flatColors: Uint8Array | null;
  /** How hot it shows in a visor's heat view (packet.ts HEAT_): a vehicle as the world does, a cold-blooded thing cold, the rest warm. */
  heat: number;
  /** How far each level of its mesh lies from the finest, in metres. */
  error: readonly number[];
  /**
   * Its whole model as it is saddled, made on its rig, drawn in place of `mesh` while it wears any saddle, and how far
   * each of its levels lies from its finest; -1 where it has none (D491).
   */
  saddled: number;
  saddledError: readonly number[];
  /** Each saddle that fits it and has a mesh made on its rig: that mesh, by the saddle's content index, drawn on its bones. */
  worn: ReadonlyMap<number, number>;
  /** A vehicle poses its rig from its definition, not from a gait; null for a creature. */
  vehicle: VehicleRig | null;
  /** A road vehicle or a vessel wears its layer as the story its colours give it among its kind's: their first (wear.ts), 0 for none. */
  wear: number;
  wreck: number;
  wreckError: readonly number[];
  oriented: Solved;
}

/** A vehicle's definition bound to its rig once: the bone each wheel, door and the steering wheel turns, -1 where the rig lacks it. */
interface VehicleRig {
  def: VehicleDefinition;
  wheels: Int16Array;
  rotors: Int16Array;
  doors: Int16Array;
  panels: Int16Array;
  /** The bones of `def.hides`, -1 where the rig lacks one. */
  hides: Int16Array;
  slideOffsets?: Float32Array;
  steer: number;
  drives: { bone: number; axis: readonly [number, number, number]; ratio: number; spin: boolean }[];
  /** A jet's moving bones (jet-parts.ts). */
  jet?: JetRig;
}

export interface VehicleRenderPose extends SkateMotionState {
  /** The camera is inside this vehicle for the current draw. */
  cockpit?: boolean;
  /** A skateboard's move, trick and the crouch of a held pop (shared/sim/skate-state.ts). */
  skateMove?: number;
  boardFrom?: number;
  skateSpeed?: number;
  skateTrick?: number;
  crouch?: number;
  switched?: boolean;
  pitch: number; roll: number; steering: number; wheelAngle: number;
  qx?: number; qy?: number; qz?: number; qw?: number;
  rotorRpm?: number; rotorPhase?: number; engineCondition?: number; rotorCondition?: number;
  engineRpm?: number; engineOn?: boolean; hullCondition?: number; flooding?: number;
  groundPitch?: number; groundRoll?: number; rideOffset?: number; grounded?: boolean;
  /** Each door's open share, 8 bits a door (shared/sim/vehicle-body.ts vehicleDoor). */
  doors?: number;
  missingPanels?: number;
  lightMode?: number;
  /** A thruster car's packed state (shared/sim/vehicle-thrusters.ts): which nozzles blow. */
  thrust?: number;
  /** Its gear and whether its drive word's shift bit is set: a jet's wheels down, and its afterburner lit. */
  gear?: number;
  shifting?: boolean;
}
/** The pelvis target in camera-relative world space; the character's own rest proportions determine its origin. */
export interface VehicleSeatPose extends VehicleRenderPose, OccupantSeat {
  wheelAngle: number;
  x: number; y: number; z: number; yaw: number; driver: boolean; aimYaw?: number;
  /** The road wheels' steering as a share of the vehicle's most, -1 to 1, for the driver's arms. */
  steer: number;
  role?: Seat["pose"];
  weapons?: boolean;
  definition?: Seat;
}

/** A seat's pose for Characters.seatPose to fill, made once by whoever keeps it. */
export function seatScratch(): VehicleSeatPose {
  return { pitch: 0, roll: 0, steering: 0, wheelAngle: 0, x: 0, y: 0, z: 0, yaw: 0, driver: false, steer: 0 };
}

interface BodySet {
  /** Each sole calibration of the rig, by pack mesh, and those that fit worked out once the riders' code comes (solesOf). */
  solePoints: readonly (readonly [number, readonly number[]])[];
  fitSoles?: { soles: Map<number, readonly number[]>; neutral: Map<number, Float64Array> };
  grips: Map<number, PackGrip>;
  /** Pack mesh per body slot, -1 where there is none. */
  slots: Int32Array;
  closeHands: number;
  closeGloves: Int32Array;
  /** How far each level of the body lies from the finest, in metres. */
  error: readonly number[];
  /**
   * Pack mesh per hair style and stage of growth (style * HAIR_STAGES.length + stage), per hair style under a hat, and
   * per beard style and stage; -1 for none. Stage 0 is in the boot file; the other stages and the hats come with a page.
   */
  hair: Int32Array;
  hat: Int32Array;
  beard: Int32Array;
  /** Rest positions of the joints of the body these meshes were made on. */
  rest: Float32Array;
  /** Per armor set, indexed as Worn.set. The pack mesh worn in each body slot, -1 where the set has none. */
  armor: Int32Array[];
  vents: Int32Array;
  /** Per armor set, 1 where the set is heavy (HEAVY_OUTFIT). */
  heavy: Uint8Array;
  /** Per content index: the mesh of a garment's cut made on this body, -1 for anything else. */
  garments: Int32Array;
}

interface Worn {
  sealed: boolean;
  vented: boolean;
  slot: number;
  set: number;
  colors: readonly [number, number, number];
  /** The skin zones it covers, a bit each (WearFacet.covers), which the body does not draw while the piece is drawn. */
  hides: number;
}

interface Held {
  mesh: number;
  chain: number;
  bone: number;
  /** Its content index, the places on it that Registry.heldHas says it has, and the mesh of its first ammunition's round drawn in it (-1 for none). */
  item: number;
  has: number;
  round: number;
  /** Every ammunition it fires. */
  fires: Uint16Array;
  /** The column of its bone that its barrel lies along: 0 for a bow's +X, 2 for a gun's +Z. */
  axis: number;
}

/** Bodies whose held item's places are kept from frame to frame (Characters.heldPoint). */
const HELD_NOTES = 128;
/** Metres from the camera within which a body's held gun is noted; the viewer's own always is. */
const NOTE_NEAR = 150;
/** Kept for each: where it stood, its item's muzzle, vent and loaded round, then the forward direction of the held mesh. */
const NOTE_AXIS = 12;
const NOTE_FLOATS = NOTE_AXIS + 3;
/** Bodies holding a soul ball whose hands are kept from frame to frame (Characters.ballNote); the viewer's own takes the last. */
export const BALL_NOTES = 16;
/** What a soul ball's show reads of a body that holds one, as it was posed this frame (client/core/soul-show.ts). */
export interface BallNote {
  id: number;
  /** The tick of the ball's act it is drawn at, 0 to BALL_TICKS (castAt), or -1 out of one; the low byte of the act's first tick. */
  tick: number;
  start: number;
  /** The item in its hand, and whether that is a soul ball. */
  item: number;
  ball: boolean;
  /** Its feet, the palm of its right hand and the unit way it looks, in the world. */
  readonly feet: Float64Array;
  readonly palm: Float64Array;
  readonly look: Float64Array;
}
export const ballNote = (): BallNote => ({ id: 0, tick: -1, start: 0, item: 0, ball: false, feet: new Float64Array(3), palm: new Float64Array(3), look: new Float64Array(3) });
/**
 * The bodies digitizing in a frame (Characters.digits): their ids, amounts and balls in the world, and, written back by
 * the drawing, up to DIGIT_EDGES points in the world on each body's front, which its stream starts from.
 */
export interface Digits {
  readonly count: number;
  readonly ids: Int32Array;
  readonly amount: Float32Array;
  readonly ball: Float64Array;
  readonly edges?: Int32Array;
  readonly edge?: Float64Array;
}
/** Still copies of tames kept into a ball (Characters.keepGhost), and the frames and metres within which one may be copied. */
export const GHOSTS = 4;
export const GHOST_FRAMES = 12;
export const GHOST_NEAR = 3;
/** A still copy drawn digitizing away, as the dead are drawn: no id, so nothing aims at it, prompts it or hears it. */
class Ghost {
  live = false;
  kind = 0;
  x = 0;
  y = 0;
  z = 0;
  yaw = 0;
  size = 1;
  saddled = false;
  worn = -1;
  saddle = 0;
  missingPanels = 0;
  layer = 0;
  readonly colors = new Uint8Array(6);
  solved: Solved | null = null;
  /** Its joints in the world as it stands, worked out the first time it is drawn: its pose never changes. */
  joints = new Float64Array(0);
  jointed = false;
}
/** Metres a shooter may stand from where its shot is said to have left, level and upright, to be taken for its shooter. */
const SHOOTER_NEAR = 1.6;
const SHOOTER_TALL = 2.6;

interface BodyKind {
  /** Indexed by sex, or a single set. */
  sets: BodySet[];
  color: number;
}

/**
 * `layer` is the level of the bodies' hurt and decay layer (layers.ts), 0 for none, and their wear story with it
 * (wear.ts WEAR_KEY). `standIn`, on a DRAW_ONE_BONE draw, is the first bone of the pose its bodies stand in. `hide` is
 * the skin zones its bodies leave undrawn, a bit each (shared/anim/skin-zones.ts), 0 for none. `made` is the slot of the
 * made head (faces.ts) its bodies draw in place of the level's own, 0 for none.
 */
export type DrawFn = (mesh: number, lod: number, first: number, count: number, flags: number, layer: number, standIn: number, hide: number, made: number, sweep?: number) => void;
/** Puts instances into the shadow caster list for `cascades`, a bit each. `lod` is the level the view would draw them at. */
export type CastFn = (mesh: number, lod: number, first: number, count: number, flags: number, cascades: number, standIn: number, sweep?: number) => void;

/** What a body's shadow takes, while the sun casts: the cascades a body within `radius` of a camera-relative point can shade, and those a mesh is large enough for. */
export interface BodyShadows {
  body(x: number, y: number, z: number, radius: number): number;
  mesh(mesh: number): number;
}

/** An instance drawn in the view, one of the viewer's own body drawn over everything, and one that only casts a shadow. */
const SEEN = 0;
const OWN = 1;
const CASTS = 2;
/** One the frame had no draw left for, counted dropped. */
const NONE = 3;
/** One of a stat sheet's figure (figure-late.ts), drawn on its own stage alone. */
const FIGURE = 4;
/** Cascade masks an instance may have: a bit each for up to four, and one for the street lamp's map (lamp.ts LAMP_BIT). */
const MASKS = 32;
/** The most bodies of the dead out of view kept a frame to be posed for their shadows: the first found, not the nearest. */
const UNSEEN_DEAD = 256;

/**
 * A body's gait, the frame it was last drawn in and the frame its gait last moved, a survivor's look with the bone scales
 * it gives, kept while it is the same, and its pose as last worked out, in frame `posedAt` as `form`, drawn until it is due.
 */
class Stride extends Gait {
  generation = -1;
  seen = 0;
  moved = -1;
  /** A held item whose round is drawn in it (a launcher), and whether it has been seen to fire and not yet to load. */
  tube = 0;
  tubeEmpty = false;
  look: Uint8Array | null = null;
  scales: Float32Array | null = null;
  solved: Solved | null = null;
  posedAt = -1;
  form = -1;
  kind = 0;
  riderProfile = 0;
  tiltedStand: Solved | null = null;
  tiltedFrame = -1;
  /** Metres a seated pose's hips sink below its seat's anchor, and shift along its side and forward (shared/anim/seat-fit.ts). */
  seatDrop = 0;
  seatSide = 0;
  seatAhead = 0;
  exit?: { seat: VehicleSeatPose; word: number; end: number; generation: number };
  soles: RiderSoles | null = null;
  readonly posedGait = { phase: 0, speed: 0, domain: FOOTFALL_NONE };
  shown: Solved | null = null;
  shownFrame = -1;
  shownTick = Number.NaN;
  shownRigid = false;
  /** The side its kept pose drags a heavy thing on, 0 for none. */
  drag = 0;
  /** A creature as it was drawn with `shown`: its place in the world, yaw, size, saddle and colours (Characters.keepGhost). */
  shownX = 0;
  shownY = 0;
  shownZ = 0;
  shownYaw = 0;
  shownSize = 1;
  shownSaddled = false;
  shownWorn = -1;
  shownSaddle = 0;
  shownMissing = 0;
  shownLayer = 0;
  shownTurn?: Float64Array;
  readonly shownColors = new Uint8Array(6);
  grips: RiderGrips | null = null;
  punchGuard?: PunchGuard;
  toolCarry?: ToolCarry;
  sawMotion?: Float64Array;
  armRest?: Solved;
  /** Its feet planted as it turns where it stands (planted.ts), once it first has. */
  planted: Planted | null = null;
  /** The last skate sample, held across drawing frames for this rider. */
  skate: SkateBlend | null = null;
}

const REST_POSE = new Pose(HUMAN_BONES);
/** A body standing still, which a skater stands in until the riders' code comes. */
const STANDING = new AnimState();

/** A body set's sole calibrations that fit its rest, and the offsets each gives it unscaled, worked out once. */
function solesOf(set: BodySet, ride: RideCode): NonNullable<BodySet["fitSoles"]> {
  if (set.fitSoles) return set.fitSoles;
  const soles = new Map<number, readonly number[]>(), neutral = new Map<number, Float64Array>();
  for (const sole of set.solePoints) {
    const mesh = sole[0], points = sole[1], offsets = new Float64Array(6);
    if (ride.soleOffsets(points, set.rest, null, offsets)) { soles.set(mesh, points); neutral.set(mesh, offsets); }
  }
  return (set.fitSoles = { soles, neutral });
}
const STILL_GAIT = { phase: 0, speed: 0, domain: FOOTFALL_NONE } as const;

/** A pose a body stands in while the frame has no bones to pose it: its rows about its origin, and its bones this frame. */
/** One allocation per observed rider, reused across frames; profile identifies a saddle seat's rigid fallback. */
export interface RiderFit { profile: number; posture?: "tuck"; readonly targets: Float64Array }
export function riderFitScratch(): RiderFit { return { profile: 0, targets: new Float64Array(RIDER_TARGET_FLOATS) }; }

interface StandIn {
  rows: Float32Array;
  solved: Solved;
  counted: number;
  written: number;
  first: number;
}

/** Frames a body may go undrawn before its gait is forgotten. */
const FORGET_GAIT = 600;
/** Numbers kept for each held creature posed in a frame (Characters.inArms). */
const HELD_FIELDS = 10;
/** Draws a frame may have of bodies whose layer shows or that stand in a pose, each a mesh, level, layer and pose of its own. */
const EXTRA_KEYS = 1024;
/** Per extra key: its mesh level, layer, standing bone, hidden zones, shimmering or digitizing body and made head. */
const EXTRA_FIELDS = 6;
/** Bodies digitizing at once at the most (Characters.digits), and where their numbers begin in a key's shimmer field, past the shimmers'. */
const DIGITS = 8;
const DIGIT_KEY = 16;
/** A digitizing body more than this share gone casts no shadow. */
const DIGIT_DARK = 0.5;
/** Metres of flesh a digitizing body is taken to have past its joints, at its size. */
const DIGIT_FLESH = 0.2;
/** Points on a digitizing body's front kept for its stream (Characters.digits `edge`), and the metres from the front a joint may be to be one. */
export const DIGIT_EDGES = 6;
const DIGIT_EDGE_BAND = 0.3;
const ONES = new Float32Array(HUMAN_BONES * 3).fill(1);
/**
 * A body is posed every frame while a metre of it covers FULL_RATE_PIXELS, then every 2nd, 4th or 8th frame as that halves,
 * and no less often than a planted foot slides SLIDE_PIXELS between poses at 60 frames a second.
 */
const FULL_RATE_PIXELS = 32;
const SLIDE_PIXELS = 2;
const POSE_EVERY = 8;
/** Metres from its middle at which a body turning or stepping where it stands is posed as often as one walking. */
const TURN_REACH = 0.5;
/** Metres a second a body stepping round is posed as if it walked, however slowly it turns. */
const STEPPING = 0.5;
/** A skeleton's legs that plant, once the planted feet's code has come (planting.ts): null before, and for one that plants none. */
const plantLegs = (skel: Skeleton, legs: readonly PlantLeg[]): PlantTable | null => PLANTING.code?.plantTable(skel, legs) ?? null;
const survivorLegs = (): PlantTable | null => plantLegs(HUMAN, HUMAN_PLANT);

/** Metres a second its feet and shoulders cover as a body turns or steps where it stands, for how often it is posed. */
function turning(g: Stride): number {
  const p = g.planted;
  return p && p.active ? Math.max(STEPPING, Math.abs(p.rate) * TURN_REACH) : 0;
}

export class Characters {
  stings?: ReadonlyMap<number, import("./sting.ts").Shock>;
  /** Directed gaze on a mounted actor, in radians relative to the saddle. */
  seatedHeadTurn = 0;
  /** By entity, the side a creature drags a heavy thing on in its mouth (dragAside), which heavy-late.ts sets each frame. */
  readonly drags = new Map<number, number>();
  /** The rest joints of the body hits are judged on, for the body being posed. */
  private standard: Float32Array = HUMAN.rest;
  /** The joint offsets a body on foot is posed with (look.ts lookJoints). */
  private readonly joints = new Float32Array(HUMAN_BONES * 3);
  private readonly fallingDoors = new FallingDoors();
  readonly windscreens = new Windscreens();
  /** The cards drawn on vehicles, made once the riders' code has come (rideCards), and the pack's pictures for them. */
  private cards: RideCards | null = null;
  private pictures: PackDetails | undefined;
  /** Whether the riders' code had come by the last frame's begin. */
  private rideHere = false;
  readonly anim: HumanAnim;
  /** Bodies drawn on bones of their own this frame, and those of them whose pose was worked out anew. */
  posed = 0;
  /**
   * A clip body `id` plays at `frame` in place of what its state would have it do, posed every frame: the wiki's studio
   * (client/entry/studio.ts) shows any move a body has this way. Null in the game.
   */
  override: { id: number; clip: Clip; frame: number } | null = null;
  fresh = 0;
  /** The camera's pitch and half the height of its view, in radians, which the scene sets for the viewer's body (eyeRoom). */
  readonly eye = { pitch: 0, half: 35 * Math.PI / 180, aspect: 16 / 9, verticalSpeed: 0, strikeAt: -Infinity, strikeDistance: 0, strikeMaterial: null as StrikeMaterial | null };
  ownCamera?: Camera;
  doorFallActor = -1;
  private readonly seatArmRest = new Solved(HUMAN_BONES);
  /** The viewer's own origin under its eye, metres, as its body is posed. */
  private eyeDrop = 0;
  private readonly sportCenter: [number, number, number] = [0, 0, 0];
  /** Which of a vehicle's `hides` bones to hide, bit by bit, for the entity with this id; null hides none. */
  hiddenBones: ((kind: number, id: number) => number) | null = null;
  /**
   * The skin zones of the survivor with this id that are not drawn, a bit each by shared/anim/skin-zones.ts: what it wears
   * covers them. Null hides none. Read through `hideOf`, the one place a body's mask comes from.
   */
  skinHidden: ((id: number) => number) | null = null;
  /**
   * Fills `out` with the wardrobe of the survivor with this id, WORN_LENGTH numbers as EntityStore.wardrobes, and says
   * whether it has one. Null for none. The zones of its garments that are drawn are hidden.
   */
  wardrobe: ((id: number, out: Uint32Array) => boolean) | null = null;
  /**
   * Fills `out` with the three colours of garment edition `edition` (main, accent and trim; 0 for the garment's own) and
   * says whether this client knows it. Null knows none, and each garment is drawn in its own colours.
   */
  edition: ((edition: number, out: Uint8Array) => boolean) | null = null;
  /**
   * The byte a wearer of `edition` carries in its print's region (palette byte 2) at a level drawn `flat` or with
   * pictures: 0 for no print. Null draws no prints.
   */
  printByte: ((edition: number, flat: boolean) => number) | null = null;
  /** The three dye colours of armour slot `slot` of survivor `id`, as Inventory.dyeOf packs them; 0 for none. Null dyes none. */
  armorDye: ((id: number, slot: number) => number) | null = null;
  /** Set while the sun casts. Null leaves every body out of the shadows. */
  shadows: BodyShadows | null = null;
  private readonly kinds: (BodyKind | null)[];
  /** Per content index. Set for a species with a non-human skeleton whose rig and mesh are in the pack. */
  private readonly creatures: (Creature | null)[];
  private readonly dogKind: number;
  private readonly puppy: Creature | null;
  /** What creatures set their feet on, as begin() was given it; null stands them on level ground, as a figure stands (figure-late.ts). */
  groundWorld: CollisionWorld | null = null;
  /** What each kind of creature plays, by content index, which its dead are posed by too; and the kinds whose clips have not come. */
  readonly anims: (CreatureAnim | null)[];
  private readonly waiting: { kind: number; body: Creature }[];
  private readonly rigs: readonly PackRig[];
  private readonly streamedRigs = new Map<number, Rig>();
  /** Per content index. */
  private readonly worn: (Worn | null)[];
  /** Per item: the skin zones a garment hides while its cut is drawn, a bit each; 0 for anything else. */
  private readonly garmentHides: Uint32Array;
  /** Per item: its own colour, which a garment's regions take where neither edition nor dye gives one; and 1 where it takes dye. */
  private readonly garmentColor: Uint8Array;
  private readonly garmentDyes: Uint8Array;
  private readonly wornNow = new Uint32Array(WORN_LENGTH);
  /** Per wardrobe slot of the body being added: the mesh of the garment drawn there this frame, -1 for none. */
  private readonly garmentAt = new Int32Array(WARDROBE_SLOTS);
  /** Per body slot of the body being added: 1 while armour is drawn there, as its piece or painted on the body's part. */
  private readonly armorAt = new Uint8Array(SLOT_COUNT);
  private readonly editionColor = new Uint8Array(3);
  /** The instances queued this frame that name a print's layer, and per key while a group is written, 1 where one does. */
  private readonly printedAt = new Int32Array(MAX_SKINNED);
  private printedCount = 0;
  private readonly printedKey: Uint8Array;
  private readonly garmentTint = new Uint8Array(6);
  /** Per slot of the body being added: the mesh drawn for its worn piece, -1 for its own part. */
  private readonly pieceAt = new Int32Array(SLOT_COUNT);
  private readonly held: (Held | null)[];
  private readonly ballGrip = new Float64Array(3);
  /** The bodies posed holding an item with places on it: each one's id, the frame it was last posed in, and its floats. */
  private readonly noteId = new Int32Array(HELD_NOTES);
  private readonly noteFrame = new Int32Array(HELD_NOTES).fill(-9);
  private readonly noteItem = new Uint16Array(HELD_NOTES);
  private readonly noteHas = new Uint8Array(HELD_NOTES);
  private readonly noteAt = new Float64Array(HELD_NOTES * NOTE_FLOATS);
  private notes = 0;
  /** The bodies posed holding a soul ball, or lately so, and the frame each was noted in. */
  private readonly balls: BallNote[] = Array.from({ length: BALL_NOTES }, ballNote);
  private readonly ballFrame = new Int32Array(BALL_NOTES).fill(-9);
  private readonly ghosts: Ghost[] = Array.from({ length: GHOSTS }, () => new Ghost());
  /** The rounds loaded in the viewer's own gun, which whoever knows them sets; below 0 while they are not known. */
  ownRounds = -1;
  /** The viewer’s body in either camera mode. */
  ownBodyId = -1;
  ownSawEmpty = false;
  /** A local tool can set the solid colour and first-person grip of the held mesh. */
  ownTool: { tint: number; move: Move } | null = null;
  /** Each active transfer groups travellers by the plane cutting their meshes and shadows. */
  sweep: { group(id: number, x: number, y: number, z: number): number; readonly heights: Float32Array } | null = null;
  /** The meshes of a glider's two wings, -1 for one not there, or null where no glider has any. */
  private wings: { right: number; left: number } | null;
  /** 1 for each content index that is a saddle. */
  private readonly saddle: Uint8Array;
  private readonly wornColor = new Uint8Array(6);
  private readonly pose = new Pose(HUMAN_BONES);
  private readonly solved = new Solved(HUMAN_BONES);
  private readonly mounted = new Solved(HUMAN_BONES);
  private readonly rotation = new Float64Array(4);
  private readonly groundRotation = new Float64Array(4);
  private readonly wheel = new Float64Array(4);
  private readonly steer = new Float64Array(4);
  private readonly lastExitSeat = seatScratch();
  private readonly seatState = new AnimState();
  private readonly origin = new Float64Array(3);
  private readonly opening = new Float64Array(3);
  private readonly lookColor = new Uint8Array(6);
  /** Scratch: a body's look, a vehicle's frame for its turn, a seat's place and what a seated body is posed from. */
  private readonly lookView = new Uint8Array(LOOK_BYTES);
  private readonly turnFrame: VehicleFrame = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, qx: undefined, qy: undefined, qz: undefined, qw: undefined };
  private readonly seatPlace = new Float64Array(3);
  private readonly muzzleFrame = new Float64Array(12);
  private readonly seating: { role: MountMotionRole; tick: number; startTick: number; durationTicks: number; steering: number | undefined; upper: Pose | undefined } = { role: "ride", tick: 0, startTick: 0, durationTicks: 1, steering: undefined, upper: undefined };
  /** What the meshes of the survivor being added share (queuePart). `stand` is its stand-in's first bone, or -1 posed. */
  private readonly part = { lod: 0, far: 0, stand: -1, first: 0, color: 0, id: 0, own: false, casts: 0, rest: null as Float32Array | null, made: 0, sweep: 0 };
  /** The level each slot of the survivor being added is drawn at: its body's level, or the next where the tier's finestBodies leave it out. */
  private readonly slotLod = new Uint8Array(SLOT_COUNT);
  /** The frame each survivor last drew a slot at its finest level, by its id, which keeps its place in the near ranks (finestKept). */
  private readonly finestAt = new Map<number, number>();

  // Instances queued this frame, one per mesh of each body.
  private count = 0;
  /**
   * Pack mesh * levels + level of detail. A body whose layer shows, that stands in a pose, hides skin zones or draws a
   * made head takes a key from `plain` on, for that key, its layer level, its stand-in's first bone (-1 for none), its
   * hide mask and the made head's slot (0 for none), which `extra` holds.
   */
  private readonly key = new Uint32Array(MAX_SKINNED);
  private readonly plain: number;
  private readonly extra = new Int32Array(EXTRA_KEYS * EXTRA_FIELDS);
  /**
   * The bodies that shimmer this frame (client/core/shimmer.ts), by id, and how far each has come, 0 to 1: each is drawn
   * apart from its mesh's others while it does, with its shimmer on its draw. Null for none.
   */
  glow: { readonly count: number; readonly ids: Int32Array; readonly phase: Float32Array } | null = null;
  /** While `group` gives a draw: the shimmering body it is of, counting from 1, or 0. */
  glowNow = 0;
  /** Per shimmering body, its origin's height from the eye and how far it reaches from there, set as it is queued. */
  private readonly glowFoot = new Float32Array(8);
  private readonly glowTall = new Float32Array(8);
  /**
   * The bodies drawn into a soul ball or out of it this frame (digitize.ts), by id, each with how far it has gone, 0 to
   * 1, and the ball's place in the world, three numbers a body. A body going runs its amount from 0 to 1, and one forming
   * from 1 to 0. Each is drawn apart from its mesh's others, with its saddle, and never shimmers then. A body with no
   * id, as a still copy is, is listed with id 0 and named by setting `digitNext` just before it is queued. Null for none.
   */
  digits: Digits | null = null;
  /** Whether a show flies body `id`'s soul ball, so it is not drawn in the hand too; null until the shows' code has come. */
  ballFlown: ((id: number) => boolean) | null = null;
  /** One more than the place in `digits` of the body the next queued creature is, whatever its id; 0 for none. Each queue takes it. */
  digitNext = 0;
  /** While `group` gives a draw: the digitizing body it is of, counting from 1, or 0. */
  digitNow = 0;
  /** Per digitizing body as it was queued: its middle from the eye and its amount, then the ball from its middle and the front's distance from the ball (packet.ts drawDigit). */
  private readonly digitRows = new Float32Array(DIGITS * 8);
  /** The key field (`keyOf` glow) of the creature queued last, which its saddle takes, and whether it is gone past casting a shadow. */
  private lastDigit = 0;
  private digitDark = false;
  /** The still copy being queued, whose joints are kept (`jointsOf`), or null; and the joints of any other body digitizing. */
  private ghostNow: Ghost | null = null;
  private digitJoints = new Float64Array(0);
  private extraKeys = 0;
  /** An open hash of those keys: one more than each one's place in `extra`, and 0 where there is none. */
  private readonly extraAt = new Int32Array(EXTRA_KEYS * 4);
  /** Stand-ins made so far, by body set and then by what they do (standIn). */
  private readonly standIns: (StandIn | undefined)[][] = [];
  /** Stand-ins of survivors in whole-body emotes, by body kind and set and the emote. */
  private readonly emoteStandIns = new Map<number, StandIn>();
  /** Bodies down or getting up, by kind, body set, stance, way of going and how they lie: LYING_KEPT, the last used last. */
  private readonly lyingStandIns = new Map<number, StandIn>();
  /** The manifest's slot of the emotes' clips while they are still to come, else -1; and whether they are wanted. */
  private emoteSlot = -1;
  private skateSlot = -1;
  /** The group of the acts' clips, -1 once taken in; and whether the riders' grips are still to come. */
  private actSlot = -1;
  private gripsToCome = false;
  private emotesWanted = false;
  private readonly riderStandIns = new Map<number, Map<number, Map<number, StandIn>>>();
  private readonly riderCounted = new Map<number, Map<number, Set<number>>>();
  private neutralGrip: RiderGrips | null = null;
  private readonly layers = new Layers();
  /** The most levels of detail any mesh of the pack has, so that a body can be drawn at every level its mesh has. */
  private readonly levels: number;
  private readonly firstBone = new Uint16Array(MAX_SKINNED);
  private readonly region0 = new Uint8Array(MAX_SKINNED);
  private readonly colors = new Uint8Array(MAX_SKINNED * 6);
  private readonly rivalryColors = new Uint8Array(256);
  private readonly palette: Uint8Array;
  private readonly id = new Uint32Array(MAX_SKINNED);
  /** SEEN, OWN or CASTS. */
  private readonly near = new Uint8Array(MAX_SKINNED);
  /** The shadow cascades each instance casts into, a bit each. */
  private readonly mask = new Uint8Array(MAX_SKINNED);
  /** Added to each vertex before its bone is applied. The rest position of the bone a held item hangs on, or zero for a body mesh. */
  private readonly offset = new Float32Array(MAX_SKINNED * 3);
  private readonly counts: Uint32Array;
  private readonly cursor: Uint32Array;
  /** The keys a group has instances of, as they were first met: a few dozen of the tens of thousands (group). */
  private readonly used = new Int32Array(MAX_SKINNED);
  /** Per key and cascade mask, while casting: how many instances, and where the next goes. A key's instances are ordered by mask. */
  private readonly maskCounts: Uint32Array;
  private readonly maskCursor: Uint32Array;
  private readonly assets: Assets;
  /** The level each body was last drawn at, by its id. */
  private readonly last = new Map<number, number>();
  /** The level each body's heavy outfit was last drawn at, as `last` is the body's. */
  private readonly lastHeavy = new Map<number, number>();
  /** The level each survivor's head was last chosen at by its own error, as `last` is the body's. */
  private readonly lastHead = new Map<number, number>();
  /** Heads made from face tables (faces.ts), and the one the survivor being added draws. */
  readonly faces: Faces;
  private madeHead: MadeHead | null = null;
  /** The hair and beard meshes the survivor being added draws, -1 for none (hairOf). */
  private hairMesh = -1;
  private beardMesh = -1;
  /** The hair clock of the next body add() draws, which it then forgets, and how fast hair grows (shared/people/hair.ts). */
  hairFrom = NO_CLOCK;
  hairRate = 0;
  /** Whether the next survivor add() draws turns as a whole on a stand, as the creator shows it, its feet with it. */
  turntable = false;
  /** The swing of long hair's guides, and the survivors that took guide rows this frame. */
  readonly hairMotion = new HairMotion();
  groomed = 0;
  /** Survivors that took face rows this frame. */
  faced = 0;
  /** How open a survivor's mouth is as it is heard speaking, 0 to 1, by its id; null where nothing is heard. */
  voice: ((id: number, own: boolean, tick: number) => number) | null = null;
  /** Ticks creature `id`'s drawn clock is held behind `tick` by a blow's hit stop (hit-stop.ts); null before that code comes. */
  holdBack: ((id: number, tick: number) => number) | null = null;
  /**
   * Blends the pose of creature `id`, of a kind that wields, through a jump in what it does, and says whether it is in
   * such a blend, when it is posed every frame (wield-fade.ts); null before that code comes.
   */
  fade: { pose(id: number, anim: CreatureAnim, st: AnimState, tick: number, pose: Pose, gait: Gait, yaw: number, dragging: boolean): void; active(id: number): boolean } | null = null;
  /** Each body's gait, by its id, so its legs go by the ground it covers (shared/anim/gait.ts). */
  private readonly gaits = new Map<number, Stride>();
  private frame = 0;
  /** Blows landed on bodies, drawn as springs (impact-springs.ts), the body being posed now, and the clock they last moved at. */
  readonly springs = new ImpactSprings();
  /** Each jet's gear, nozzle, surfaces and burner as drawn (jet-parts.ts). */
  private jetMoves: JetPartsCode | null = null;
  /** What moves on each jet drawn, once the jet's code has come (jet-load.ts). */
  get jetParts(): JetPartsCode | null {
    return (this.jetMoves ??= JET_CODE.code?.parts() ?? null);
  }
  private readonly jetPose: JetPose = { gear: 1, nozzle: 0, wheelAngle: 0, qx: 0, qy: 0, qz: 0, qw: 1, burner: false };
  private posingId = -1;
  private springsAt = -1;
  /** The session's tick clock at this frame, fractional (ClientSession.tickClock); the scene sets it before `begin`. */
  clock = 0;
  /** The packet is the same one every frame, and holds the camera by the time seat() is asked. */
  private packet: FramePacket | null = null;
  /** Bodies that died, as their death clips and ragdolls pose them. */
  private dead: Bodies;
  /** This frame's dead out of view whose shadows may fall in it: how many, each one's place in `dead.list`, and nearest first. */
  private unseenDead = 0;
  private readonly unseenDeadAt = new Uint32Array(UNSEEN_DEAD);
  private readonly unseenDeadOrder = new Uint32Array(UNSEEN_DEAD);
  /**
   * This frame: whose arms each held creature is in, by id; the point between the palms of each survivor posed holding one,
   * camera-relative, by id; and the held creatures posed, each its first bone, its bones, its place, facing, size, carrier,
   * kind and id.
   */
  private readonly carriedBy = new Map<number, number>();
  private readonly palms = new Map<number, Float64Array>();
  private readonly palmPool: Float64Array[] = [];
  private readonly inArms: number[] = [];
  private placed = false;
  /** The point between the palms of a survivor standing and crouched, from its clips, for a held creature not yet put right. */
  private readonly cradled: Float64Array[] = [];
  /**
   * Where each creature posed this frame shows its overhead marks, by its id: a slot of three world coordinates in `headAt`,
   * whose id `headIds` holds. Kept from frame to frame, as clearing it would make it grow again each frame.
   */
  private readonly heads = new Map<number, number>();
  private headAt = new Float32Array(3 * 256);
  private headIds = new Uint32Array(256);
  private headCount = 0;
  /** The pack leaders drawn this frame, each brow in camera space, its id and whether it is biting. */
  readonly brows = new Float32Array(16 * 5);
  browCount = 0;
  readonly canopyBones = new Uint16Array(8);
  canopyCount = 0;
  private readonly socketAt = [0, 0, 0];

  private readonly reg: Registry;

  constructor(reg: Registry, pack: Pack, assets: Assets) {
    const { table, bind } = assets;
    this.reg = reg;
    this.palette = pack.palette;
    this.assets = assets;
    this.anim = new HumanAnim(pack.clips);
    this.emoteSlot = assets.table.skeletons.get(EMOTE_GROUP) ?? -1;
    this.skateSlot = assets.table.skeletons.get("human/skate") ?? -1;
    this.actSlot = assets.table.skeletons.get(ACT_GROUP) ?? -1;
    this.gripsToCome = assets.manifest.grips !== undefined;
    this.levels = table.error.reduce((most, e) => Math.max(most, e.length), 1);
    this.plain = table.count * this.levels;
    this.counts = new Uint32Array(this.plain + EXTRA_KEYS);
    this.printedKey = new Uint8Array(this.plain + EXTRA_KEYS);
    this.cursor = new Uint32Array(this.plain + EXTRA_KEYS);
    this.maskCounts = new Uint32Array(this.counts.length * MASKS);
    this.maskCursor = new Uint32Array(this.counts.length * MASKS);
    /** Only a mesh on the human skeleton is drawn as part of a body. */
    const human = (mesh: number): number => (mesh >= 0 && table.skeleton[mesh] === HUMAN.id ? mesh : -1);
    const sets: string[] = [];
    this.worn = reg.defs.map((d, i) => {
      if (d?.type !== "item" || !d.wear) return null;
      if (!sets.includes(d.wear.set)) sets.push(d.wear.set);
      return { sealed: d.wear.sealed === true, vented: !!d.wear.vents, slot: SLOT_NAMES.indexOf(d.wear.slot), set: sets.indexOf(d.wear.set), colors: d.wear.colors, hides: reg.wearZones[i]! };
    });
    this.garmentHides = Uint32Array.from(reg.defs, (d, i) => (d?.type === "item" && d.garment?.cut ? reg.garmentZones[i]! : 0));
    this.garmentColor = Uint8Array.from(reg.defs, (d) => (d?.type === "item" && d.garment ? d.color || 15 : 0));
    this.garmentDyes = Uint8Array.from(reg.defs, (d, i) => (d?.type === "item" && d.garment ? reg.garmentDyes[i]! : 0));
    // Any item whose class gives it a held slot (shared/content/classes.ts) is drawn in the hand by its mesh there: a
    // weapon's code-made box, or a piece converted onto a prop bone (tools/art/build.ts, heldOn).
    this.held = reg.defs.map((d, item) => {
      const mesh = d?.type === "item" ? human(bind.own(d.id, "held")) : -1;
      if (mesh < 0) return null;
      const has = reg.heldHas[item]!, w = d?.type === "item" ? d.weapon : undefined, ammo = w?.ammo?.[0];
      const fires = Uint16Array.from(w?.ammo ?? [], (a) => reg.index.get(a) ?? 0);
      const chain = w?.hold === "tool" && w.mesh ? table.find(w.mesh + "/chain") : -1;
      return { mesh, chain, bone: table.bone[mesh]!, item, has, round: (has & (1 << HELD_ROUND)) !== 0 && ammo ? bind.own(ammo, "shot") : -1, fires, axis: w?.hold === "bow" ? 0 : 2 };
    });
    // The wings of the first glider that has them, one for each hand.
    this.wings = null;
    for (const d of reg.defs) {
      if (this.wings || d?.type !== "item" || !d.glide) continue;
      const right = human(bind.own(d.id, "wing_r")), left = human(bind.own(d.id, "wing_l"));
      if (right >= 0 || left >= 0) this.wings = { right, left };
    }
    /** One piece of each armor set for each part. Its `worn` slot says where the set's mesh for a body is. */
    const piece = (set: string, part: string): string => reg.defs.find((d) => d?.type === "item" && d.wear?.set === set && d.wear.slot === part)?.id ?? "";
    const bodyOf = (d: SpeciesDef, sex: string): BodySet | null => {
      const slots = Int32Array.from(SLOT_NAMES, (part) => human(bind.mesh(d.id, "body", `${sex}/${part}`)));
      const first = slots.find((m) => m >= 0);
      if (first === undefined) return null;
      const rig = table.rig[first]!;
      // A body is drawn at one level, so that its parts meet. Its error at a level is the average of its parts'.
      const parts = [...slots].filter((m) => m >= 0).map((m) => table.error[m]!);
      const error = Array.from({ length: Math.min(...parts.map((e) => e.length)) }, (_, level) => parts.reduce((sum, e) => sum + e[level]!, 0) / parts.length);
      // Armor is cut for a body, and keyed by the body's name without its pack.
      const body = `${d.mesh}_${sex}`.replace(/^[^:]*:/, "");
      const rest = rig < 0 ? HUMAN.rest : Float32Array.from(pack.header.rigs[rig]!.rest);
      const solePoints: [number, readonly number[]][] = [];
      for (const support of pack.header.rigs[rig]?.soles ?? []) {
        const mesh = table.find(support.mesh);
        if (mesh >= 0) solePoints.push([mesh, support.points]);
      }
      const grips = new Map<number, PackGrip>();
      for (const grip of pack.header.rigs[rig]?.grips ?? []) { const mesh = table.find(grip.mesh); if (mesh >= 0) grips.set(mesh, grip); }
      return {
        solePoints, grips,
        closeHands: human(table.find(`${d.mesh}_${sex}/hands/grip`)),
        closeGloves: Int32Array.from(sets, set => human(table.find(`${d.mesh}_${sex}/armor/${set}/hands/grip`))),
        slots,
        error,
        hair: Int32Array.from(HAIR_STYLES.flatMap((s) => HAIR_STAGES.map((_, g) => human(g === 0 ? bind.own(d.id, "hair", `${sex}/${s.id}`) : table.find(stageMesh(`${d.mesh}_${sex}/hair/${s.id}`, g)))))),
        hat: Int32Array.from(HAIR_STYLES, (s) => human(table.find(underHat(`${d.mesh}_${sex}/hair/${s.id}`)))),
        beard: Int32Array.from(BEARD_STYLES.flatMap((s) => HAIR_STAGES.map((_, g) => human(g === 0 ? bind.own(d.id, "beard", `${sex}/${s.id}`) : table.find(stageMesh(`${d.mesh}_${sex}/beard/${s.id}`, g)))))),
        rest,
        // A missing piece is -1 here, and the body's own part is drawn in the piece's colours.
        vents: Int32Array.from(sets.flatMap(set => SLOT_NAMES.map(part => human(bind.own(piece(set, part), "vents", body))))),
        armor: sets.map((set) => Int32Array.from(SLOT_NAMES, (part) => human(bind.own(piece(set, part), "worn", body)))),
        // A garment is cut for a body, and keyed by the body's mesh id with the sex.
        garments: Int32Array.from(reg.defs, (g) => (g?.type === "item" && g.garment?.cut ? human(table.find(cutMesh(`${d.mesh}_${sex}`, g.garment.cut))) : -1)),
        heavy: Uint8Array.from(sets, (set) => {
          const coarsest = (m: number): number => assets.manifest.meshes[m]!.levels.at(-1)!.tris;
          let worn = 0, bare = 0;
          SLOT_NAMES.forEach((part, k) => {
            const m = human(bind.own(piece(set, part), "worn", body));
            if (m < 0 || slots[k]! < 0) return;
            worn += coarsest(m);
            bare += coarsest(slots[k]!);
          });
          return worn > HEAVY_OUTFIT * bare ? 1 : 0;
        }),
      };
    };
    this.rigs = pack.header.rigs;
    const rigs = buildRigs(pack.header.rigs, pack.clips);
    this.saddle = Uint8Array.from(reg.saddleFits, (fits) => (fits !== 0 ? 1 : 0));
    this.creatures = reg.defs.map((d, i) => {
      if (d?.type !== "species" || d.skeleton === undefined || d.skeleton === HUMAN.id) return null;
      const id = bind.id(d.id, "rig");
      const rig = rigs.get(id);
      const on = (m: number, owner = id): number => (m >= 0 && pack.header.rigs[table.rig[m]!]?.id === owner ? m : -1);
      let mesh = bind.own(d.id, "body");
      if (d.family && on(mesh) < 0) mesh = on(bind.own(d.family.base, "body"));
      if (!rig || mesh < 0) return null;
      const saddled = on(bind.own(d.id, "saddled"));
      const worn = new Map<number, number>();
      const saddleRig = d.family ? bind.id(d.family.base, "rig") : id;
      reg.saddleFits.forEach((fits, item) => {
        if (fits !== reg.family[i]) return;
        const itemId = reg.ids[item]!, wornId = bind.id(itemId, "worn");
        const fitted = d.family && wornId ? on(table.find(fittedSaddleId(wornId, d.mesh))) : -1;
        const m = fitted >= 0 ? fitted : on(bind.own(itemId, "worn"), saddleRig);
        if (m >= 0) worn.set(item, m);
      });
      const wreck = bind.own(d.id, "wreck");
      const flatColors = d.class === "creature" && d.regions ? Uint8Array.from(d.regions, (r) => r?.colors[0]?.[0] ?? 0) : null;
      return { flatColors, heat: kindHeat(reg, i), wreck, wreckError: wreck >= 0 ? table.error[wreck]! : [], anim: speciesAnim(reg, i, rig), clips: table.skeletons.get(id) ?? -1, mesh, color: d.color, error: table.bodyError[mesh]!, saddled, saddledError: saddled >= 0 ? table.error[saddled]! : [], worn, vehicle: vehicleRig(reg.vehicle[i] ?? null, rig.names), wear: storiesOf(reg.vehicle[i] ?? null), oriented: new Solved(rig.bones) };
    });
    this.dogKind = reg.index.get(PITBULL_BODY) ?? -1;
    const dog = this.creatures[this.dogKind], pupRig = rigs.get(PITBULL_PUP), pupMesh = table.find(PITBULL_PUP);
    this.puppy = dog && pupRig && pupMesh >= 0 && pack.header.rigs[table.rig[pupMesh]!]?.id === pupRig.id
      ? { ...dog, mesh: pupMesh, anim: speciesAnim(reg, this.dogKind, pupRig), clips: table.skeletons.get(PITBULL_PUP) ?? -1,
          error: table.bodyError[pupMesh]!, oriented: new Solved(pupRig.bones) }
      : null;
    if (dog && this.puppy) dog.anim.puppy = this.puppy.anim;
    this.kinds = reg.defs.map((d) => {
      if (d?.type !== "species" || d.skeleton !== HUMAN.id) return null;
      // A body for each sex. Where both are the same stand-in (a species with no art of its own) there is one body.
      const bodies: BodySet[] = [];
      for (const sex of SEX_IDS) {
        const body = bodyOf(d, sex);
        if (body && !bodies.some((b) => b.slots.every((m, k) => m === body.slots[k]))) bodies.push(body);
      }
      return bodies.length > 0 ? { sets: bodies, color: d.color } : null;
    });
    const r = assets.residency;
    this.faces = new Faces({
      facesOf: (m) => r.facesOf(m), wantFaces: (m) => r.wantFaces(m), faces: (m) => r.faces(m), keepBytes: (m, l) => r.keepBytes(m, l), keptBytes: (m, l) => r.keptBytes(m, l),
      bounds: (m) => assets.manifest.meshes[m]!, spend: (b) => r.spend(b), reserve: (name, b) => r.reserve(name, b),
    });
    for (const k of this.kinds) for (const set of k?.sets ?? []) {
      const head = set.slots[SLOT_HEAD]!;
      this.faces.register(head, set.rest);
      for (const m of [...set.hair, ...set.hat]) this.faces.wear(head, m, false);
      for (const m of set.beard) this.faces.wear(head, m, true);
    }
    this.anims = this.creatures.map((c) => c?.anim ?? null);
    this.waiting = this.creatures.flatMap((body, kind) => body && body.clips >= 0 ? [{ kind, body }] : []);
    if (this.puppy && this.puppy.clips >= 0) this.waiting.push({ kind: this.dogKind, body: this.puppy });
    this.dead = bodiesFor(this.anims, (kind) => survivorKind(reg, kind), (kind) => solidOf(reg, kind));
    const st = new AnimState();
    for (const stance of [STANCE_STAND, STANCE_CROUCH]) {
      st.stance = stance;
      st.setAction(ACT_NONE, HOLD_CARRY, 0);
      humanPose(this.anim, st, 0, this.pose);
      solve(HUMAN, this.pose, this.solved);
      const at = new Float64Array(3);
      handsAt(this.solved, at);
      this.cradled.push(at);
    }
  }

  /** The gait of the body with this id, kept from frame to frame. */
  private gaitOf(id: number): Stride {
    let g = this.gaits.get(id);
    if (!g) this.gaits.set(id, (g = new Stride()));
    g.seen = this.frame;
    return g;
  }

  private readonly cameraBody = new CameraBody();

  /** After begin(), before the camera: reserve the driven mount's current pose in world coordinates. */
  prepareCameraBody(kind: number, id: number, generation: number, x: number, y: number, z: number, yaw: number, st: AnimState, tick: number): CameraBody | null {
    const c = this.creatures[kind], body = this.cameraBody;
    if (!c || c.vehicle) return null;
    if (body.frame === this.frame && body.id === id && body.generation === generation && body.kind === kind) return body;
    // An entity slot reused by another generation must not inherit its predecessor's gait.
    const previous = this.gaits.get(id);
    if (previous && (previous.generation !== generation || previous.kind !== kind)) this.gaits.delete(id);
    this.gaitOf(id).generation = generation;
    const solved = this.solveCreature(kind, c, id, x, y, z, yaw, st, tick, 1, false, 0, true);
    return body.set(c.anim.rig, solved, id, generation, kind, this.frame, x, y, z, yaw, 1, this.reg.move[kind]?.height ?? 0);
  }

  /** Whether content of this kind is drawn here rather than as a rigid mesh. */
  has(kind: number): boolean {
    return this.kinds[kind] != null || this.creatures[kind] != null;
  }

  /** What a creature of this kind plays, or null for a kind not drawn on a rig of its own. */
  private bodyAtSize(kind: number, size: number): Creature | null {
    const adult = this.creatures[kind] ?? null;
    return kind === this.dogKind ? pitbullForm(adult, this.puppy, size) : adult;
  }

  creature(kind: number, size = 1): CreatureAnim | null {
    return this.bodyAtSize(kind, size)?.anim ?? null;
  }

  /** The current visible pose's gait, for effects to keep their origins and footfalls on the drawn body. */
  drawnGait(id: number, kind: number, tick: number): FootfallGait | null {
    const g = this.gaits.get(id);
    return g && g.kind === kind && g.shownFrame === this.frame && g.shownTick === tick ? g.shownRigid ? STILL_GAIT : g.posedGait : null;
  }

  /** The pose creature `id` was drawn in this frame, and its place, yaw and size into `out` as [x, y, z, yaw, size]. */
  drawnPlace(id: number, kind: number, out: Float64Array): Solved | null {
    const g = this.gaits.get(id);
    if (!g?.shown || g.kind !== kind || g.shownFrame !== this.frame) return null;
    out[0] = g.shownX;
    out[1] = g.shownY;
    out[2] = g.shownZ;
    out[3] = g.shownYaw;
    out[4] = g.shownSize;
    return g.shown;
  }

  /** Frames since the pose creature `id` is drawn in was worked out: 0 for this frame's, -1 for a stand-in's or none. */
  drawnAge(id: number): number {
    const g = this.gaits.get(id);
    return g && g.shown === g.solved ? this.frame - g.posedAt : -1;
  }

  /** The side creature `id` was drawn dragging a heavy thing on this frame, as drawnPlace has it; 0 for none or a stand-in. */
  drawnDrag(id: number): number {
    const g = this.gaits.get(id);
    return g && g.shownFrame === this.frame && !g.shownRigid && g.shown === g.solved ? g.drag : 0;
  }

  /** The exact submitted creature pose, including cached low-rate and rigid budget poses. */
  drawnPose(id: number, kind: number, tick: number): Solved | null {
    const g = this.gaits.get(id);
    return g && g.kind === kind && g.shownFrame === this.frame && g.shownTick === tick ? g.shown : null;
  }

  /** Bodies that died and lie or fall where they died, as they are drawn. */
  get fallen(): readonly Corpse[] {
    return this.dead.list;
  }
  corpseMotions: ReadonlyMap<number, CorpseMotion> | undefined;
  get corpseCheckpointRequests(): ReadonlySet<number> { return this.dead.needsCheckpoint; }

  /** Whether entity `id` is a survivor's body lying as its ragdoll, drawn as a survivor (client/core/ragdoll.ts HumanFalls). */
  lyingHuman(id: number): boolean {
    return this.dead.humans.of(id) !== undefined;
  }

  /** The fall survivor `id` is drawn by, lying or getting up, as the last frame left it. */
  humanFall(id: number): HumanFall | undefined {
    return this.dead.humans.of(id);
  }

  /** Whether survivor `id` drew a slot at its finest level in the frame before this one, or in this one so far. */
  finestKept(id: number): boolean {
    const at = this.finestAt.get(id);
    return at !== undefined && this.frame - at <= 1;
  }

  /** Whether this kind is on the humanoid skeleton. */
  human(kind: number): boolean {
    return this.kinds[kind] != null;
  }

  vehicle(kind: number): boolean { return this.creatures[kind]?.vehicle != null; }

  /** Fills `out` with the pose of seat `slot` (1 for a vehicle's first seat) of a vehicle at `at`, for drawing who sits in it. */
  seatPose(kind: number, slot: number, vehicle: VehicleRenderPose, at: ArrayLike<number>, yaw: number, aimYaw: number | undefined, out: VehicleSeatPose): VehicleSeatPose | undefined {
    const def = this.creatures[kind]?.vehicle?.def, seat = def?.seats[seatIndexOf(slot)];
    if (!def || !seat) return undefined;
    out.pitch = vehicle.pitch; out.roll = vehicle.roll; out.steering = vehicle.steering; out.wheelAngle = vehicle.wheelAngle;
    out.qx = vehicle.qx; out.qy = vehicle.qy; out.qz = vehicle.qz; out.qw = vehicle.qw;
    out.rotorRpm = vehicle.rotorRpm; out.rotorPhase = vehicle.rotorPhase; out.engineCondition = vehicle.engineCondition; out.rotorCondition = vehicle.rotorCondition;
    out.engineRpm = vehicle.engineRpm; out.engineOn = vehicle.engineOn; out.hullCondition = vehicle.hullCondition; out.flooding = vehicle.flooding;
    out.groundPitch = vehicle.groundPitch; out.groundRoll = vehicle.groundRoll; out.rideOffset = vehicle.rideOffset; out.grounded = vehicle.grounded; out.doors = vehicle.doors; out.missingPanels = vehicle.missingPanels;
    out.vehicle = def; out.definition = seat; out.x = at[0]!; out.y = at[1]! + (seat.pose === "skate" ? vehicle.rideOffset ?? 0 : 0); out.z = at[2]!; out.yaw = yaw; out.driver = seat.driver === true;
    out.steer = isAircraft(def) ? 0 : vehicle.steering / def.spec.maxSteer;
    copySkateMotion(out, vehicle);
    out.boardFrom = vehicle.boardFrom; out.skateSpeed = vehicle.skateSpeed;
    out.skateMove = vehicle.skateMove; out.skateTrick = vehicle.skateTrick; out.crouch = vehicle.crouch; out.switched = vehicle.switched; out.role = seat.pose; out.weapons = atDoor(slot) ? false : seat.weapons; out.aimYaw = aimYaw;
    return out;
  }

  /** Root on a seat, using the canonical proportions for the camera (D54). Does not emit a draw. */
  seatedOrigin(kind: number, seat: VehicleSeatPose, out: Float64Array | number[], st = this.seatState, tick = 0): boolean {
    const k = this.kinds[kind];
    if (!k) return false;
    const ride = RIDE_CODE.code;
    if (ride) ride.seatBody(this.anim, st, tick, seat, k.sets[0]!.rest, null, this.pose, this.solved, this.rotation, out);
    else {
      this.plainSeated(seat, k.sets[0]!.rest, null, this.solved);
      vehicleRotation(seat, this.rotation);
      this.plainOrigin(this.solved, seat, k.sets[0]!.rest, out);
    }
    return true;
  }

  /** Eye in the posed head, for enclosed seats where weapons are stowed. */
  seatedEye(kind: number, seat: VehicleSeatPose, out: Float64Array, st = this.seatState, tick = 0): boolean {
    if (!this.seatedOrigin(kind, seat, out, st, tick)) return false;
    const x = out[0]!, y = out[1]!, z = out[2]!;
    boneToModel(this.solved, SOCKET_EYE.bone, SOCKET_EYE.x, SOCKET_EYE.y, SOCKET_EYE.z, out);
    quatRotate(this.rotation, 0, out[0]!, out[1]!, out[2]!, out, 0);
    out[0] += x; out[1] += y; out[2] += z;
    return true;
  }

  /** The eye of a sitting or resting survivor, from the same clip and fitted skeleton as their body. */
  restingEye(kind: number, look: Uint8Array | null, st: AnimState, tick: number, id: number, yaw: number, out: Float64Array): boolean {
    const k = this.kinds[kind];
    if (!k || !emoteOf(st.emote)?.chain || !this.anim.emotes[st.emote]) return false;
    const rest = k.sets[this.setOf(k, look, 0)]!.rest;
    const scales = look ? scalesOf(this.gaitOf(id), look, rest) : null;
    humanPose(this.anim, st, tick, this.pose);
    lookJoints(rest, scales, this.joints);
    solve(HUMAN, this.pose, this.solved, rest, scales, this.joints);
    if (scales) plantLookFeet(this.pose, this.solved, scales, rest);
    boneToModel(this.solved, SOCKET_EYE.bone, SOCKET_EYE.x, SOCKET_EYE.y, SOCKET_EYE.z, out);
    const x = out[0]!, z = out[2]!, c = Math.cos(yaw), s = Math.sin(yaw);
    const at = B_HEAD * 4, q = this.solved.rot;
    const forwardY = 2 * (q[at + 1]! * q[at + 2]! - q[at]! * q[at + 3]!);
    out[3] = emoteOf(st.emote)?.chain?.family === "rest" ? Math.asin(Math.max(0, Math.min(1, forwardY))) : 0;
    out[0] = c * x + s * z;
    out[2] = c * z - s * x;
    return true;
  }

  /** The farthest any part of a body of this kind gets from its origin, for culling. */
  reach(kind: number): number {
    const c = this.creatures[kind];
    if (!c) return BODY_RADIUS;
    // Wheel and door pivots sit inside the bodywork. Include the mesh when framing a vehicle with long overhangs.
    const radius = this.assets.table.radius[c.mesh]!;
    return c.vehicle ? Math.max(c.anim.rig.reach, radius, c.vehicle.def.spec.halfLength) : c.anim.rig.reach || radius;
  }

  /** A creature's mesh, by whose bounds a figure is framed (figure-late.ts); -1 for a survivor. */
  meshOf(kind: number): number {
    return this.creatures[kind]?.mesh ?? -1;
  }

  /** The bones a body of this kind takes when it is posed. */
  bones(kind: number): number {
    return this.creatures[kind]?.anim.rig.bones ?? HUMAN_BONES;
  }

  /**
   * Writes where a rider sits in seat `seatSlot` (1 for its first) of a creature of this kind wearing the saddle `saddle`
   * (0: its own seats) at (x, y, z) facing `yaw` radians, posed as it is drawn: the rider's origin and its turn's rows, in the seat
   * socket's whole frame (shared/anim/seat.ts), or at the seat's anchor where the rig has no such socket. False for a kind
   * without that seat. A vehicle's seat is its anchor alone, at out[0..2]; its turn is the car's. Given the mount's `id`, it
   * is posed once this frame for its seat and its own draw, or `rigid`, stands in the pose it is drawn in.
   */
  impaleDrop(kind: number, size = 1): number { return this.reg.bodyHeight[kind]! * size * .5; }

  seat(kind: number, x: number, y: number, z: number, yaw: number, st: AnimState, tick: number, out: Float64Array, seatSlot = 0, vehicle?: VehicleRenderPose, saddle = 0, id = -1, rigid = false, size = 1, rider?: RiderFit): boolean {
    if (rider) {
      rider.profile = 0;
      rider.posture = undefined;
      rider.targets[0] = 0;
    }
    const c = this.creatures[kind];
    const rig = c?.anim.rig;
    if (c?.vehicle) {
      // The seat's anchor in the sprung chassis frame, where the server pins its occupant (server/urban.ts pin).
      const anchor = c.vehicle.def.seats[seatIndexOf(seatSlot)]?.anchor;
      if (!anchor) return false;
      this.turn(vehicle, yaw, vehicle?.pitch ?? 0, vehicle?.roll ?? 0, this.rotation);
      quatRotate(this.rotation, 0, anchor[0], anchor[1], anchor[2], out, 0);
      out[0]! += x; out[1]! += y; out[2]! += z;
      return true;
    }
    // A body seated with no saddle seat to name (a picture's) sits on the rig's `seat`.
    const def = mountSeat(this.reg, kind, saddle, seatSlot);
    if (rider && def?.rider?.posture) {
      rider.posture = def.rider.posture;
      rider.profile = seatProfile(kind, saddle, seatSlot);
    }
    const name = seatSlot === CLAW_LEFT ? "carry_l" : seatSlot === CLAW_RIGHT ? "carry_r" : pinned(seatSlot) ? this.reg.combat[kind]?.secondary?.impale?.socket : def ? def.socket : "seat";
    const socket = name !== undefined ? rig?.sockets.get(name) : undefined;
    if (!c || !rig || !socket) {
      if (!def) return false;
      anchorFrame(def.anchor, x, y, z, yaw, out, def.rearFacing);
      return true;
    }
    let solved = rig.solved;
    if (rigid) {
      solved = this.standIn(kind, 0, st, false, tick).solved;
      if (aquaticRotation(c.anim, st, this.rotation)) solved = this.tiltStand(c, id, solved);
    }
    else if (id >= 0) solved = this.creatureSolved(kind, c, id, x, y, z, yaw, st, tick, size, false);
    else {
      poseCreatureOn(c.anim, st, tick, this.groundWorld, x + (this.packet?.camX ?? 0), y + (this.packet?.camY ?? 0), z + (this.packet?.camZ ?? 0), yaw, size);
    }
    seatFrame(solved, socket, x, y, z, yaw, out, pinned(seatSlot) ? 0 : undefined, def?.rearFacing);
    if (rider && def && riderTargets(rig, solved, def, rider.targets)) rider.profile = seatProfile(kind, saddle, seatSlot);
    if (size !== 1) { out[0] = x + (out[0]! - x) * size; out[1] = y + (out[1]! - y) * size; out[2] = z + (out[2]! - z) * size; }
    return true;
  }

  /**
   * The pose creature `id` is drawn in this frame: worked out anew when it is due, and otherwise as it last was. Its gait
   * moves once a frame, whether it is posed for its seat or for itself.
   */
  private creatureSolved(kind: number, c: Creature, id: number, x: number, y: number, z: number, yaw: number, st: AnimState, tick: number, size: number, unseen: boolean): Solved {
    return this.solveCreature(kind, c, id, x + (this.packet?.camX ?? 0), y + (this.packet?.camY ?? 0), z + (this.packet?.camZ ?? 0), yaw, st, tick, size, unseen, Math.sqrt(x * x + y * y + z * z) / size);
  }

  private solveCreature(kind: number, c: Creature, id: number, worldX: number, worldY: number, worldZ: number, yaw: number, st: AnimState, tick: number, size: number, unseen: boolean, distance: number, always = false): Solved {
    if (this.holdBack) tick -= this.holdBack(id, tick);
    const rig = c.anim.rig;
    const g = this.gaitOf(id);
    if (g.moved !== this.frame) {
      g.moved = this.frame;
      advanceCreature(c.anim, g, st, tick, worldX, worldZ, yaw, size, groundSpeedScale(rig, st, this.groundWorld, worldX, worldY, worldZ, yaw, size, c.anim.turns), worldY);
      const legs = plantLegs(rig, rig.planted);
      if (legs) this.turnFeet(g, legs, yaw, tick, this.override?.id === id || creatureFootfallDomain(c.anim, st, tick) === FOOTFALL_NONE ? PLANT_DROP : st.speed > 0 ? PLANT_EASE : PLANT_HOLD);
    }
    const solved = this.kept(g, rig.bones);
    const drag = this.drags.get(id) ?? 0;
    const form = (kind * 4 + (c === this.puppy ? 1 : 0)) * 3 + drag + 1;
    const aloft = st.mode === MODE_FLYER && !st.grounded;
    const breaching = c.anim.aquatic && st.mode === MODE_WALK && !st.grounded && !st.dead;
    g.kind = kind;
    const over = this.override !== null && this.override.id === id ? this.override : null;
    // One with its mouth full is posed every frame: what it holds is drawn from its jaws, and is long.
    const fade = c.anim.wield ? this.fade : null;
    const everyFrame = always || breaching || !!dogTrick(c.anim, st, tick) || this.springs.active(id) || mouthFullOf(c.anim, st, drag !== 0) || !!fade?.active(id);
    if (over) {
      if (this.due(g, form, id, distance, unseen, 0, true)) {
        sampleClip(over.clip, over.frame, rig.a);
        solve(rig, rig.a, solved);
        conformCreature(rig, st, rig.a, solved, this.groundWorld, worldX, worldY, worldZ, yaw, size);
        g.drag = 0;
      }
    } else if (this.due(g, form, id, distance, unseen, aloft ? 0 : Math.max(g.speed, turning(g) / size), everyFrame)) {
      const springs = this.springs, sprung = springs.active(id);
      poseCreatureOn(c.anim, st, tick, this.groundWorld, worldX, worldY, worldZ, yaw, size, g, solved, sprung || fade ? (pose) => {
        fade?.pose(id, c.anim, st, tick, pose, g, yaw, drag !== 0);
        if (sprung) springs.apply(id, rig, pose, solved);
      } : null, drag);
      g.drag = drag;
      const legs = g.planted ? plantLegs(rig, rig.planted) : null;
      if (legs && g.planted!.fit(legs, rig, rig.a, solved, 0, 0)) solve(rig, rig.a, solved);
      g.posedGait.phase = g.phase; g.posedGait.speed = g.speed; g.posedGait.domain = creatureFootfallDomain(c.anim, st, tick);
    }
    return solved;
  }

  /**
   * Moves the planted feet of `g` on to `yaw` at `tick` for legs `t` as `mode` says (planted.ts), and returns the radians
   * its hips trail. A body is given its planter the first time it holds its feet.
   */
  private turnFeet(g: Stride, t: PlantTable, yaw: number, tick: number, mode: number): number {
    if (!g.planted) {
      if (mode !== PLANT_HOLD) return 0;
      g.planted = new PLANTING.code!.Planted();
    }
    return g.planted.turn(t, yaw, tick, mode) ? g.planted.trail : 0;
  }

  /** The body's kept pose, made for `bones` bones. */
  private kept(g: Stride, bones: number): Solved {
    if (g.solved === null || g.solved.pos.length !== bones * 3) {
      g.solved = new Solved(bones);
      g.form = -1;
    }
    return g.solved;
  }

  /**
   * Whether a body is posed anew this frame (and counted so), `distance` metres off as it is drawn and walking at `speed`
   * metres a second: when it is first posed as `form`, and then as often as its size on screen and its feet ask, staggered by
   * its `id`; and every frame `always`. One `unseen`, posed for its shadow alone, is posed half as often.
   */
  private due(g: Stride, form: number, id: number, distance: number, unseen: boolean, speed: number, always = false): boolean {
    // Once a frame at most: a body is asked for its seat's sake and for its own.
    if (g.form === form && g.posedAt === this.frame) return false;
    if (!always && g.form === form && this.frame - g.posedAt < POSE_EVERY) {
      // A metre's pixels there.
      const pixels = this.assets.scale / (distance > 1 ? distance : 1);
      let every = (2 * FULL_RATE_PIXELS) / pixels;
      if (speed > 0) every = Math.min(every, 1 + (SLIDE_PIXELS * 60) / (speed * pixels));
      if (unseen) every *= 2;
      every = every >= POSE_EVERY ? POSE_EVERY : every >= 4 ? 4 : every >= 2 ? 2 : 1;
      if (((this.frame + id) & (every - 1)) !== 0) return false;
    }
    g.form = form;
    g.posedAt = this.frame;
    this.fresh++;
    return true;
  }

  /** The rigid instance's model-space joints serve its rider, effects and muzzle. */
  private tiltStand(c: Creature, id: number, neutral: Solved): Solved {
    const g = this.gaitOf(id), q = this.rotation, pivot = c.anim.pivot;
    if (!g.tiltedStand || g.tiltedStand.pos.length !== neutral.pos.length) g.tiltedStand = new Solved(c.anim.rig.bones);
    const posed = g.tiltedStand;
    if (g.tiltedFrame === this.frame) return posed;
    g.tiltedFrame = this.frame;
    posed.copyStretch(neutral.stretch);
    for (let b = 0; b < c.anim.rig.bones; b++) {
      const at = b * 3;
      quatRotate(q, 0, neutral.pos[at]! - pivot[0]!, neutral.pos[at + 1]! - pivot[1]!, neutral.pos[at + 2]! - pivot[2]!, posed.pos, at);
      for (let j = 0; j < 3; j++) posed.pos[at + j]! += pivot[j]!;
      quatMul(posed.rot, b * 4, q, 0, neutral.rot, b * 4);
    }
    return posed;
  }

  /** The shared pose a body takes when the frame has room for one instance bone. */
  private standIn(kind: number, set: number, st: AnimState, seated: boolean, tick = 0, impaled = false, rider?: RiderFit, foot = -1, hand = -1, missingPanels = 0, saddled = false): StandIn {
    const c = kind === this.dogKind && set === 1 ? this.puppy : this.creatures[kind];
    // A survivor in a whole-body emote (sitting, lying, dancing) stands in at the middle of it.
    const emote = !c && !seated && !impaled ? emoteOf(st.emote) : null;
    if (st.emote !== 0 && !this.anim.emotes[st.emote]) this.wantEmotes();
    if (emote?.mask === "full") {
      const key = (kind * 2 + set) * 1024 + st.emote;
      let e = this.emoteStandIns.get(key);
      if (e) return e;
      const like = new AnimState();
      like.emote = st.emote;
      like.emoteStart = 0;
      const frames = this.anim.emotes[st.emote]?.frames ?? 2;
      humanPose(this.anim, like, Math.floor(frames / 2), this.pose, null);
      const body = this.kinds[kind]!.sets[set]!;
      const solved = new Solved(HUMAN_BONES);
      solve(HUMAN, this.pose, solved, body.rest, null);
      const rows = new Float32Array(HUMAN_BONES * BONE_FLOATS);
      writeBones(rows, 0, solved, body.rest, null, 0, 0, 0, 0);
      this.emoteStandIns.set(key, (e = { rows, solved, counted: -1, written: -1, first: 0 }));
      return e;
    }
    const age = c && st.cue === CUE_TORPOR && !st.out && st.react !== REACT_CREATURE_DOWN ? (Math.floor(tick) - st.cueStart) & 255 : Infinity;
    const duration = c?.anim.torporOut?.frames ?? 30;
    const rising = age < duration ? 1 + Math.floor(age * 8 / duration) : 0;
    const sitting = kind === this.dogKind && st.rivalry && st.speed === 0;
    const guarding = c?.anim.retract && !st.out && !st.dead && !st.held && (!!(st.action & SHELL_ACTION) || st.layer === LAYER_SHELL);
    const shellStep = guarding ? Math.round(shellFrame(!!(st.action & SHELL_ACTION), st.layer === LAYER_SHELL, st.layerStart, tick) * 8 / SHELL_TICKS) : 0;
    const hides = !!c && !c.vehicle && saddled && c.anim.rig.saddleHides.length > 0;
    const doing = c?.vehicle ? missingPanels : this.standState(st, seated, impaled, !c) | ((guarding ? shellStep : rising) << 10) | (sitting || guarding ? 1 << 14 : 0) | (hides ? 1 << 15 : 0);
    const of = (this.standIns[kind * 2 + set] ??= []);
    // Content indices are 16-bit and seats at most 16: this numeric key stays exactly representable and bounded by content.
    const fitKey = this.standKey(kind, set, rider?.profile ?? 0, doing);
    let feet = this.riderStandIns.get(foot), variants = feet?.get(hand);
    let s = rider?.profile ? variants?.get(fitKey) : of[doing];
    if (s) return s;
    const like = new AnimState();
    like.mode = st.mode;
    like.grounded = st.grounded;
    like.stance = st.stance;
    like.out = st.out || st.react === REACT_CREATURE_DOWN;
    like.held = st.held;
    like.rivalry = sitting;
    if (rising) like.cue = CUE_TORPOR;
    if (!c) moving(like, doing >>> 10);
    let solved: Solved;
    let rest: Float32Array;
    if (c) {
      const rig = c.anim.rig;
      if (c.vehicle) rig.a.rest();
      else if (guarding) sampleClip(c.anim.retract!, shellStep * (c.anim.retract!.frames - 1) / 8, rig.a);
      else creaturePose(c.anim, like, rising ? (rising - 1) * duration / 8 : 0, rig.a, null);
      solve(rig, rig.a, (solved = new Solved(rig.bones)));
      rest = rig.rest;
    } else {
      const body = this.kinds[kind]!.sets[set]!;
      if (impaled) poseImpaled(this.pose);
      else if (seated) this.seatedPose(rider?.posture ?? "ride", 0, undefined, undefined);
      else humanPose(this.anim, like, 0, this.pose, null);
      solve(HUMAN, this.pose, (solved = new Solved(HUMAN_BONES)), body.rest, null);
      const ride = RIDE_CODE.code;
      if (rider?.profile && ride) {
        const t = rider.targets, grip = hand < 0 ? null : (this.neutralGrip ??= ride.grips()).update(body.grips.get(hand) ?? null, null, t[RIDER_GRIP_RADIUS]!, t[RIDER_GRIP_LOW]!, t[RIDER_GRIP_HIGH]!, 0, t[RIDER_FOREARM_ALIGNMENT] ?? 0);
        // This pose is shared across clips. A passing lean belongs to the live rider.
        const lean = t[RIDER_LEAN]!;
        t[RIDER_LEAN] = 0;
        ride.fitRiderControls(this.pose, solved, body.rest, null, t, true, undefined, solesOf(body, ride).neutral.get(foot) ?? null, grip);
        t[RIDER_LEAN] = lean;
      }
      rest = body.rest;
    }
    const rows = new Float32Array((solved.pos.length / 3) * BONE_FLOATS);
    writeBones(rows, 0, solved, rest, null, 0, 0, 0, 0);
    if (c?.vehicle && missingPanels) hidePanels(rows, 0, c.vehicle.panels, missingPanels);
    if (hides) shrinkToJoints(rows, 0, c.anim.rig.saddleHides, rest);
    s = { rows, solved, counted: -1, written: -1, first: 0 };
    if (rider?.profile) {
      if (!feet) this.riderStandIns.set(foot, feet = new Map());
      if (!variants) feet.set(hand, variants = new Map());
      variants.set(fitKey, s);
    }
    else of[doing] = s;
    return s;
  }

  private readonly fallVector = new Float64Array(3);
  private readonly hipTurn = new Float64Array(4);
  private readonly fallTurn = new Float64Array(4);

  /** The shared pose follows the height of the head above the hips. */
  private fallStep(h: HumanFall): number {
    const s = h.solved;
    quatRotate(s.rot, B_HIPS * 4, 0, 0, 1, this.fallVector, 0);
    const up = this.fallVector[1]! > 0;
    const reach = HUMAN.rest[B_HEAD * 3 + 1]! - HUMAN.rest[B_HIPS * 3 + 1]!;
    const down = (reach - (s.pos[B_HEAD * 3 + 1]! - s.pos[B_HIPS * 3 + 1]!)) / (reach - LAID);
    return (up ? REACT_DIRS + REACT_DIRS / 2 : 0) * (LIE_STEPS + 1) + Math.round(Math.max(0, Math.min(1, down)) * LIE_STEPS);
  }

  /** The hips and head follow the physical body until its shared get-up takes their weight. */
  private writeFallen(p: FramePacket, first: number, pose: Solved, h: HumanFall, x: number, y: number, z: number, yaw: number): void {
    const src = pose.pos, dst = h.solved.pos, hips = B_HIPS * 3, head = B_HEAD * 3, q = B_HIPS * 4;
    const hip = this.hipTurn, turn = this.fallTurn, v = this.fallVector;
    hip[0] = -pose.rot[q]!; hip[1] = -pose.rot[q + 1]!; hip[2] = -pose.rot[q + 2]!; hip[3] = pose.rot[q + 3]!;
    quatMul(hip, 0, h.solved.rot, q, hip, 0);
    quatRotate(hip, 0, src[head]! - src[hips]!, src[head + 1]! - src[hips + 1]!, src[head + 2]! - src[hips + 2]!, v, 0);
    toward(turn, 0, v[0]!, v[1]!, v[2]!, dst[head]! - dst[hips]!, dst[head + 1]! - dst[hips + 1]!, dst[head + 2]! - dst[hips + 2]!);
    quatMul(turn, 0, turn, 0, hip, 0);
    quatRotate(turn, 0, src[hips]!, src[hips + 1]!, src[hips + 2]!, v, 0);
    const dx = dst[hips]! - v[0]!, dy = dst[hips + 1]! - v[1]!, dz = dst[hips + 2]! - v[2]!;
    quatAxis(hip, 0, 0, 1, 0, h.yaw);
    quatRotate(hip, 0, dx, dy, dz, v, 0);
    quatMul(turn, 0, hip, 0, turn, 0);
    if (h.down) {
      writeRigid(p.bones, first * BONE_FLOATS, x + v[0]!, y + v[1]!, z + v[2]!, 0, 1, turn);
      return;
    }
    const share = h.risen * h.risen * (3 - 2 * h.risen);
    const px = h.x - p.camX + v[0]!, py = h.y - p.camY + v[1]!, pz = h.z - p.camZ + v[2]!;
    quatAxis(hip, 0, 0, 1, 0, yaw);
    quatNlerp(turn, 0, turn, 0, hip, 0, share);
    writeRigid(p.bones, first * BONE_FLOATS, px + (x - px) * share, py + (y - py) * share, pz + (z - pz) * share, 0, 1, turn);
  }

  /** Toppled bodies lying flat share one pose per side and turn about their hips. */
  private sharedStep(step: number): number {
    this.turnBy = 0;
    if (step < 0 || step >= RISE_STEP_BASE || stepShare(step) < 1) return step;
    const at = Math.floor(step / (LIE_STEPS + 1)), up = at >= REACT_DIRS, w0 = up ? REACT_DIRS / 2 : 0;
    this.turnBy = (((at % REACT_DIRS) - w0) / REACT_DIRS) * 2 * Math.PI;
    return ((up ? REACT_DIRS : 0) + w0) * (LIE_STEPS + 1) + LIE_STEPS;
  }
  private turnBy = 0;

  /** Bodies share the pose at this step, with their stance and travel as they recover. */
  private lyingStandIn(kind: number, set: number, step: number, st: AnimState, physical: boolean): StandIn {
    const down = physical || (step < RISE_STEP_BASE && stepShare(step) === 1);
    const move = down ? STILL : standMove(st), stance = down ? STANCE_STAND : st.stance;
    const key = (((kind * 2 + set) * 4 + (stance & 3)) * MOVES + move) * LIE_STEP_COUNT + step;
    let s = this.lyingStandIns.get(key);
    if (s) {
      this.lyingStandIns.delete(key);
      this.lyingStandIns.set(key, s);
      return s;
    }
    const like = moving(new AnimState(), move);
    like.stance = stance;
    humanPose(this.anim, like, 0, this.pose, null, false, step);
    const body = this.kinds[kind]!.sets[set]!;
    const solved = new Solved(HUMAN_BONES);
    solve(HUMAN, this.pose, solved, body.rest, null);
    const rows = new Float32Array(HUMAN_BONES * BONE_FLOATS);
    writeBones(rows, 0, solved, body.rest, null, 0, 0, 0, 0);
    this.lyingStandIns.set(key, (s = { rows, solved, counted: -1, written: -1, first: 0 }));
    // The ones used longest ago go, but none this frame has used.
    for (const old of this.lyingStandIns.keys()) {
      if (this.lyingStandIns.size <= LYING_KEPT) break;
      const kept = this.lyingStandIns.get(old)!;
      if (kept.written !== this.frame && kept.counted !== this.frame) this.lyingStandIns.delete(old);
    }
    return s;
  }

  /** How many poses of bodies down or getting up are kept. */
  get lyingKept(): number {
    return this.lyingStandIns.size;
  }

  /** The body set a survivor of this kind with `look` at `lookAt` (null for none) is drawn as. */
  private setOf(k: BodyKind, look: Uint8Array | null, lookAt: number): number {
    if (k.sets.length < 2) return 0;
    const sex = look ? look[lookAt + LOOK_SEX]! : PLAIN[LOOK_SEX]!;
    return sex < k.sets.length ? sex : 0;
  }

  /**
   * The bones the pose a body would stand in takes, the first time this frame it is asked for, and 0 after: what a frame
   * short of bones keeps for those it leaves unposed (Scene). `seated` as add() is given a saddle seat.
   */
  standInBones(kind: number, look: Uint8Array | null, lookAt: number, st: AnimState, seated: boolean, impaled = false, profile = 0, gear: Uint16Array | null = null, gearAt = 0, id = -1, tick = 0, missingPanels = 0, size = 1): number {
    const k = this.kinds[kind];
    if (!k && !this.creatures[kind]) return 0;
    const set = k ? this.setOf(k, look, lookAt) : this.puppy && this.bodyAtSize(kind, size) === this.puppy ? 1 : 0;
    // As add() draws it: a laid fall lying, a body toppled or getting up, or one down before its fall's checkpoint, on a
    // shared lying pose.
    const fall = k && !seated && !impaled ? this.dead.humans.of(id) : undefined;
    const step = this.sharedStep(fall?.down ? this.fallStep(fall) : k && !seated && !impaled ? lyingStep(st.react !== 0 || fall ? st.react : this.dead.humans.waiting(id, tick), tick) : -1);
    if (step >= 0) {
      const s = this.lyingStandIn(kind, set, step, st, fall?.down === true);
      if (s.counted === this.frame || s.written === this.frame) return 0;
      s.counted = this.frame;
      return HUMAN_BONES;
    }
    if (profile && k) {
      // Thinning precedes the host's final pose. Reserve the exact profile key without caching an unfitted pose.
      const key = this.standKey(kind, set, profile, this.standState(st, seated, impaled, true));
      const controls = profileSeat(this.reg, profile)?.rider;
      const foot = controls?.soles ? this.partOf(k.sets[set]!, gear, gearAt, SLOT_FEET) : -1;
      const hand = controls?.grips ? this.partOf(k.sets[set]!, gear, gearAt, SLOT_HANDS) : -1;
      let feet = this.riderCounted.get(foot), counted = feet?.get(hand);
      if (counted?.has(key) || this.riderStandIns.get(foot)?.get(hand)?.get(key)?.written === this.frame) return 0;
      if (!feet) this.riderCounted.set(foot, feet = new Map());
      if (!counted) feet.set(hand, counted = new Set());
      counted.add(key);
      return HUMAN_BONES;
    }
    const s = this.standIn(kind, set, st, seated && k !== null, tick, impaled, undefined, -1, -1, missingPanels, !k && !!gear && gear[gearAt + GEAR_WORN] !== 0);
    if (s.counted === this.frame || s.written === this.frame) return 0;
    s.counted = this.frame;
    return s.rows.length / BONE_FLOATS;
  }

  /** What a body doing as `st` says stands in on one bone, as a number; a survivor on foot `walks`, and goes as standMove says. */
  private standState(st: AnimState, seated: boolean, impaled: boolean, walks: boolean): number {
    return (st.mode & 7) | (st.grounded ? 8 : 0) | ((st.stance & 3) << 4) | ((st.out || st.react === REACT_CREATURE_DOWN) ? 64 : 0) | (st.held ? 128 : 0) | (seated ? 256 : 0) | (impaled ? 512 : 0) | ((walks && !seated && !impaled ? standMove(st) : STILL) << 10);
  }

  private standKey(kind: number, set: number, profile: number, doing: number): number {
    return ((kind * 2 + set) * (65536 * (MAX_SEATS + 1)) + profile) * 65536 + doing;
  }

  /** Match the actually displayed footwear/glove mesh, including the bare fallback while a worn mesh is unavailable. */
  private partOf(set: BodySet, gear: Uint16Array | null, at: number, slot: number): number {
    const worn = gear ? this.worn[gear[at + GEAR_WORN + slot]!] : null;
    const mesh = worn?.slot === slot ? (set.armor[worn.set]?.[slot] ?? -1) : -1;
    return mesh >= 0 && this.assets.known(mesh) ? mesh : set.slots[slot]!;
  }

  /** The first bone of stand-in `s` this frame, put in the packet the first time it is asked for, or -1 without room. */
  private standInAt(p: FramePacket, s: StandIn): number {
    if (s.written === this.frame) return s.first;
    const first = this.room(p, s.rows.length / BONE_FLOATS, 0, false);
    if (first < 0) return -1;
    p.bones.set(s.rows, first * BONE_FLOATS);
    s.written = this.frame;
    s.first = first;
    return first;
  }

  /**
   * Writes to `out` where the creature `id`, of `kind`, goes in the arms of the survivor `carrier`, of `carrierKind`, at
   * (x, y, z) facing `yaw` radians: as near as a survivor of its stance holds one. Once its carrier is posed this frame it
   * is put right, to where the palms are drawn. False for a pair that is not drawn so.
   */
  heldAt(id: number, kind: number, carrier: number, carrierKind: number, x: number, y: number, z: number, yaw: number, st: AnimState, out: Float64Array): boolean {
    const at = this.creatures[kind]?.anim.holdAt;
    if (!at || !this.kinds[carrierKind]) return false;
    this.carriedBy.set(id, carrier);
    const palms = this.cradled[st.stance === STANCE_CROUCH ? 1 : 0]!;
    const mx = palms[0]! - at[0]!;
    const mz = palms[2]! - at[2]!;
    const s = Math.sin(yaw);
    const co = Math.cos(yaw);
    out[0] = x + co * mx + s * mz;
    out[1] = y + palms[1]! - at[1]!;
    out[2] = z + co * mz - s * mx;
    return true;
  }

  /**
   * Moves each held creature posed this frame from where it was placed to where its carrier's palms are drawn, if its
   * carrier was posed. Once a frame, before the bones are used.
   */
  private placeHeld(p: FramePacket): void {
    if (this.placed) return;
    this.placed = true;
    const list = this.inArms;
    for (let k = 0; k < list.length; k += HELD_FIELDS) {
      const palms = this.palms.get(list[k + 7]!);
      const at = this.creatures[list[k + 8]!]?.anim.holdAt;
      if (!palms || !at) continue;
      const yaw = list[k + 5]!;
      const size = list[k + 6]!;
      const s = Math.sin(yaw);
      const co = Math.cos(yaw);
      const dx = palms[0]! - (co * at[0]! + s * at[2]!) * size - list[k + 2]!;
      const dy = palms[1]! - at[1]! * size - list[k + 3]!;
      const dz = palms[2]! - (co * at[2]! - s * at[0]!) * size - list[k + 4]!;
      for (let b = 0, o = list[k]! * BONE_FLOATS; b < list[k + 1]!; b++, o += BONE_FLOATS) {
        p.bones[o + 3]! += dx;
        p.bones[o + 7]! += dy;
        p.bones[o + 11]! += dz;
      }
      // Its overhead marks go with it.
      const head = this.headOf(list[k + 9]!);
      if (head >= 0) {
        this.headAt[head * 3]! += dx;
        this.headAt[head * 3 + 1]! += dy;
        this.headAt[head * 3 + 2]! += dz;
      }
    }
  }

  private addCreature(p: FramePacket, kind: number, c: Creature, x: number, y: number, z: number, yaw: number, st: AnimState, tick: number, colors: Uint8Array, colorAt: number, gear: Uint16Array | null, gearAt: number, id: number, size: number, rigid: boolean, unseen: boolean, vehicle: VehicleRenderPose | undefined, generation: number): boolean {
    const down = st.react === REACT_CREATURE_DOWN;
    const fallen = down ? this.dead.humans.of(id) : undefined;
    if (fallen) {
      x = (fallen.drawn?.[0] ?? fallen.x) - p.camX;
      y = (fallen.drawn?.[1] ?? fallen.y) - p.camY;
      z = (fallen.drawn?.[2] ?? fallen.z) - p.camZ;
      yaw = fallen.yaw;
      size = fallen.size ?? size;
    }
    if (kind === this.dogKind) c = pitbullForm(c, this.puppy, size);
    if (rigid && dogTrick(c.anim, st, tick)) rigid = false;
    if (c.vehicle && isSkateboard(c.vehicle.def)) y += vehicle?.rideOffset ?? 0;
    const rig = c.anim.rig, set = c === this.puppy ? 1 : 0;
    // A saddle is drawn as the saddled model in place of the body, or else as its own mesh on the body's bones (D491).
    const saddle = gear ? gear[gearAt + GEAR_WORN]! : 0;
    const saddled = saddle !== 0 && this.saddle[saddle] === 1 && c.saddled >= 0;
    const worn = saddle === 0 || saddled ? -1 : (c.worn.get(saddle) ?? -1);
    this.packet = p;
    const standing = rigid ? this.standIn(kind, set, st, false, tick, false, undefined, -1, -1, vehicle?.missingPanels, saddle !== 0) : null;
    const stand = standing ? this.standInAt(p, standing) : -1;
    const first = rigid && stand < 0 ? -1 : this.room(p, rigid ? 1 : rig.bones, worn >= 0 ? 2 : 1, !unseen);
    if (first < 0) {
      if (rigid && stand < 0 && !unseen) p.dropped++;
      return false;
    }
    const drawing = c.vehicle && !c.vehicle.def.noBall && !unseen ? this.gaitOf(id) : null;
    const fittings = !unseen && (!c.vehicle || !this.formingVehicle(id));
    let solved = standing?.solved ?? rig.solved;
    if (rigid) {
      if (c.vehicle && vehicle?.qw !== undefined) {
        this.turn(vehicle, yaw, vehicle.pitch, vehicle.roll, this.rotation);
        writeRigid(p.bones, first * BONE_FLOATS, x, y, z, yaw, size, this.rotation);
      } else if (aquaticRotation(c.anim, st, this.rotation)) {
        solved = this.tiltStand(c, id, solved);
        const v = this.origin, pivot = c.anim.pivot;
        quatRotate(this.rotation, 0, pivot[0]!, pivot[1]!, pivot[2]!, v, 0);
        quatAxis(this.steer, 0, 0, 1, 0, yaw);
        quatRotate(this.steer, 0, pivot[0]! - v[0]!, pivot[1]! - v[1]!, pivot[2]! - v[2]!, v, 0);
        quatMul(this.rotation, 0, this.steer, 0, this.rotation, 0);
        writeRigid(p.bones, first * BONE_FLOATS, x + v[0]! * size, y + v[1]! * size, z + v[2]! * size, yaw, size, this.rotation);
      } else writeRigid(p.bones, first * BONE_FLOATS, x, y, z, yaw, size);
      if (drawing) {
        const turn = drawing.shownTurn ??= new Float64Array(4);
        if (vehicle?.qw !== undefined) turn.set(this.rotation);
        else quatAxis(turn, 0, 0, 1, 0, yaw);
      }
    }
    else {
      const v = c.vehicle;
      if (v) {
        rig.a.rest();
        if (isSkateboard(v.def)) {
          RIDE_CODE.code?.skateDeckRotation(vehicle?.skateMove ?? 0, vehicle?.skateTrick ?? 0, vehicle?.wheelAngle ?? 0, rig.a.rot, vehicle, rig.a.root);
        }
        const steering = vehicle?.steering ?? 0, s = v.def.steeringWheel;
        if (s && v.steer >= 0) quatAxis(rig.a.rot, v.steer * 4, s.axis[0], s.axis[1], s.axis[2], steering * s.ratio);
        for (let d = 0; d < v.def.doors.length; d++) {
          const door = v.def.doors[d]!, b = v.doors[d]!;
          if (b < 0) continue;
          const fraction = vehicleDoor(vehicle?.doors ?? 0, d);
          if (door.slide) {
            const offsets = v.slideOffsets!;
            offsets[b * 3] = door.slide.outward * Math.min(1, fraction * 5);
            offsets[b * 3 + 1] = (door.slide.up ?? 0) * fraction;
            offsets[b * 3 + 2] = door.slide.along * Math.max(0, (fraction - .2) / .8);
          } else quatAxis(rig.a.rot, b * 4, door.axis[0], door.axis[1], door.axis[2], fraction * door.open);
        }
        if (v.def.movement === "rotor") {
          for (let r = 0; r < v.def.rotors.length; r++) {
            const rotor = v.def.rotors[r]!, b = v.rotors[r]!;
            if (b >= 0) quatAxis(rig.a.rot, b * 4, rotor.axis[0], rotor.axis[1], rotor.axis[2], (vehicle?.rotorPhase ?? 0) * rotor.ratio);
          }
        }
        if (v.jet && vehicle) {
          const parts = this.jetParts;
          if (parts) parts.pose(rig.a.rot, v.jet, id, jetPoseOf(vehicle, yaw, this.jetPose), this.clock);
          else void askJet().catch(() => {});
        }
        for (const part of v.drives) {
          const angle = part.spin ? vehicle?.wheelAngle ?? 0 : steering;
          quatAxis(rig.a.rot, part.bone * 4, part.axis[0], part.axis[1], part.axis[2], angle * part.ratio);
        }
        quatAxis(this.wheel, 0, 1, 0, 0, vehicle?.wheelAngle ?? 0);
        for (let w = 0; w < v.def.wheels.length; w++) {
          const b = v.wheels[w]!;
          if (b < 0) continue;
          quatAxis(this.steer, 0, 0, 1, 0, v.def.wheels[w]!.steers ? steering : 0);
          quatMul(rig.a.rot, b * 4, this.steer, 0, this.wheel, 0);
        }
        solve(rig, rig.a, rig.solved, rig.rest, null, v.slideOffsets);
        this.fresh++;
      } else if (fallen) solved = fallen.solved;
      else if (down) solved = this.standIn(kind, set, st, false).solved;
      else solved = this.creatureSolved(kind, c, id, x, y, z, yaw, st, tick, size, unseen);
      if (v) {
        this.turn(vehicle, yaw, vehicle?.pitch ?? 0, vehicle?.roll ?? 0, this.rotation);
        const oriented = drawing ? this.kept(drawing, rig.bones) : c.oriented;
        orientSolved(rig.solved, this.rotation, oriented);
        // Wheel contact follows the support plane while the sprung body and its occupants roll, pitch and heave.
        this.turn(undefined, yaw, vehicle?.groundPitch ?? vehicle?.pitch ?? 0, vehicle?.groundRoll ?? vehicle?.roll ?? 0, this.groundRotation);
        // Without a full attitude, a wheel in the air hangs a quarter of its travel below the body.
        const droop = isWheelVehicle(v.def) ? (v.def.spec.suspensionTravel ?? 0.18) / 4 : 0;
        for (const b of v.wheels) {
          if (b < 0) continue;
          if (vehicle?.qw !== undefined && isWheelVehicle(v.def)) {
            // A rigid car's wheels travel along its local spring axes, also when it rolls onto its roof. The ride offset is
            // that travel, all of it where no wheel has ground. The grounded bit is the hull's contact too, and a rolled car
            // rocking on its side or roof touches and leaves the ground from tick to tick, so it does not move the wheels.
            quatRotate(this.rotation, 0, 0, -(vehicle.rideOffset ?? 0), 0, this.seatPlace, 0);
            for (let axis = 0; axis < 3; axis++) oriented.pos[b * 3 + axis]! += this.seatPlace[axis]!;
          } else if (vehicle?.grounded !== false) {
            quatRotate(this.groundRotation, 0, rig.solved.pos[b * 3]!, rig.solved.pos[b * 3 + 1]!, rig.solved.pos[b * 3 + 2]!, oriented.pos, b * 3);
            oriented.pos[b * 3 + 1]! -= vehicle?.rideOffset ?? 0;
            quatMul(oriented.rot, b * 4, this.groundRotation, 0, rig.solved.rot, b * 4);
          } else oriented.pos[b * 3 + 1]! -= droop;
        }
        writeBones(p.bones, first * BONE_FLOATS, oriented, rig.rest, null, x, y, z, 0, size);
        if (vehicle?.missingPanels) hidePanels(p.bones, first, v.panels, vehicle.missingPanels);
        if (!unseen && v.def.breakablePanels) this.fallingDoors.draw(p, first, v.def.breakablePanels, v.panels, v.doors,
          id, kind, this.frame, this.clock, vehicle?.missingPanels ?? 0, x, y, z);
        if (vehicle?.cockpit && v.jet && v.jet.canopy >= 0) {
          const start = (first + v.jet.canopy) * BONE_FLOATS;
          p.bones.fill(0, start, start + BONE_FLOATS);
        }
        // A jet's afterburner glow is there only while it is lit.
        if (v.jet && v.jet.burner >= 0 && !vehicle?.shifting) for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) p.bones[(first + v.jet.burner) * BONE_FLOATS + row * 4 + col]! *= 1e-4;
        // Bones game state hides, as a rack's launched drones, shrink to nothing.
        const hidden = v.hides.length ? this.hiddenBones?.(kind, id) ?? 0 : 0;
        for (let h = 0; h < v.hides.length; h++) {
          const b = v.hides[h]!;
          if (b < 0 || (hidden & (1 << h)) === 0) continue;
          for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) p.bones[(first + b) * BONE_FLOATS + row * 4 + col]! *= 1e-4;
        }
        if (fittings && p.tier.contact && isWheelVehicle(v.def) && Math.hypot(x,y,z) < 16 + v.def.spec.halfLength * size) {
          this.cards?.tireContacts.consider(p, first, v.wheels, rig.rest, v.def.spec.wheelRadius * size, makeHandle(id, generation));
        }
        if (fittings && v.def.movement === "rotor") {
          for (let r = 0; r < v.def.rotors.length; r++) {
            const b = v.rotors[r]!;
            if (b >= 0) this.cards?.rotorBlur.add(p, first + b, id * 4 + r, v.def.rotors[r]!, vehicle?.rotorRpm ?? 0, this.rotation, x, y, z, size);
          }
        }
      } else {
        writeBones(p.bones, first * BONE_FLOATS, solved, rig.rest, null, x, y, z, yaw, size);
        if (saddle !== 0) shrinkToJoints(p.bones, first, rig.saddleHides, rig.rest);
        if (!unseen && st.ridden && !st.dead && !st.out && this.reg.saddlePulse[saddle]?.volley &&
            this.canopyCount < this.canopyBones.length && x*x + y*y + z*z < 96*96) {
          const chest = rig.names.indexOf("chest");
          if (chest >= 0) this.canopyBones[this.canopyCount++] = first + chest;
        }
      }
      this.posed++;
      if (!unseen) this.keepHead(c, solved, id, p.camX + x, p.camY + y, p.camZ + z, yaw, size);
      if (!unseen && !st.dead && !st.out && (st.action >> 3) === 2 && c.anim.combat?.secondary?.leaderOnly &&
        this.browCount * 5 < this.brows.length && x * x + z * z < 75 * 75) {
        const bite = rig.sockets.get("bite"), point = this.socketAt;
        if (bite) {
          boneToModel(solved, bite.bone, 0, .17, .43, point);
          const at = this.browCount++ * 5, co = Math.cos(yaw), s = Math.sin(yaw);
          this.brows[at] = x + (co * point[0]! + s * point[2]!) * size;
          this.brows[at + 1] = y + point[1]! * size;
          this.brows[at + 2] = z + (co * point[2]! - s * point[0]!) * size;
          this.brows[at + 3] = id;
          this.brows[at + 4] = (st.action & 7) === ACT_RELOAD ? 1 : 0;
        }
      }
    }
    const def = c.vehicle?.def;
    if (def && fittings && !st.dead) this.windscreens.add(p, first, def.id, id, st.hurt, vehicle?.missingPanels, rigid ? undefined : c.vehicle?.panels, this.groundWorld?.hf);
    if (fittings && vehicle?.lightMode && def && isWheelVehicle(def) && def.emergencyLights) {
      this.cards?.patrolLights.add(p, first, def.emergencyLights, vehicle.lightMode, tick, id, size);
    }
    if (fittings && vehicle?.thrust && def && isWheelVehicle(def) && def.nozzles) {
      this.cards?.thrusterPlumes.add(p, first, def.nozzles, vehicle.thrust, tick, id, size);
    }
    const layer = unseen || !this.assets.tier.lit ? 0 : this.layers.level(id, layerWanted(st), tick, this.last.has(id));
    if (!c.vehicle || drawing) {
      const g = drawing ?? this.gaitOf(id);
      g.kind = kind; g.shown = drawing && !rigid ? g.solved : solved; g.shownFrame = this.frame; g.shownRigid = rigid;
      g.shownTick = drawing ? Number.NaN : tick;
      if (drawing) {
        g.generation = generation;
        g.shownMissing = vehicle?.missingPanels ?? 0;
        g.shownLayer = layer;
      }
      g.shownX = x + p.camX; g.shownY = y + p.camY; g.shownZ = z + p.camZ; g.shownYaw = yaw; g.shownSize = size;
      g.shownSaddle = saddle;
      g.shownSaddled = saddled; g.shownWorn = worn;
      for (let q = 0; q < 6; q++) g.shownColors[q] = colors[colorAt + q]!;
    }
    const carrier = st.held ? this.carriedBy.get(id) : undefined;
    if (carrier !== undefined) this.inArms.push(first, rigid ? 1 : rig.bones, x, y, z, yaw, size, carrier, kind, id);
    const body = this.count;
    const lod = saddled ? this.queueCreature(c, c.saddled, c.saddledError, first, x, y, z, colors, colorAt, id, size, stand, unseen, layer, yaw) : this.queueCreature(c, c.mesh, c.error, first, x, y, z, colors, colorAt, id, size, stand, unseen, layer, yaw);
    if (worn >= 0) this.queueWorn(c, worn, lod, x, y, z, size, stand, colors, colorAt);
    if (st.rivalry && !st.out) {
      const region = this.reg.ids[kind] === "core:giga" ? 3 : c.anim.combat?.rivalry?.signalRegion;
      if (region !== undefined) {
        const at = body * 6 + region, base = this.colors[at]!;
        this.colors[at] = this.rivalryColors[base] || (this.rivalryColors[base] = rivalryColor(this.palette, base));
      }
    }
    return true;
  }

  /**
   * Keeps where the pose just solved puts its `overhead` socket, or a little above its highest joint on a rig without one.
   * A head turned over, as on a body lying on its back, takes the socket below it, so the socket is held at its bone's height.
   */
  private keepHead(c: Creature, solved: Solved, id: number, x: number, y: number, z: number, yaw: number, size: number): void {
    const rig = c.anim.rig;
    const out = this.socketAt;
    const socket = rig.sockets.get("overhead");
    const pos = solved.pos;
    if (socket) {
      boneToModel(solved, socket.bone, socket.x, socket.y, socket.z, out);
      out[1] = Math.max(out[1]!, pos[socket.bone * 3 + 1]!);
    } else {
      let top = 0;
      for (let b = 1; b < rig.bones; b++) if (pos[b * 3 + 1]! > pos[top * 3 + 1]!) top = b;
      out[0] = pos[top * 3]!;
      out[1] = pos[top * 3 + 1]! + 0.2;
      out[2] = pos[top * 3 + 2]!;
    }
    const n = this.headCount++;
    if (n * 3 + 3 > this.headAt.length) {
      const wider = new Float32Array(this.headAt.length * 2);
      wider.set(this.headAt);
      this.headAt = wider;
      const ids = new Uint32Array(this.headIds.length * 2);
      ids.set(this.headIds);
      this.headIds = ids;
    }
    const s = Math.sin(yaw);
    const co = Math.cos(yaw);
    this.headAt[n * 3] = x + (co * out[0]! + s * out[2]!) * size;
    this.headAt[n * 3 + 1] = y + out[1]! * size;
    this.headAt[n * 3 + 2] = z + (co * out[2]! - s * out[0]!) * size;
    this.headIds[n] = id;
    this.heads.set(id, n);
  }

  /** The slot in `headAt` of creature `id` posed this frame, or -1. */
  private headOf(id: number): number {
    const n = this.heads.get(id);
    return n !== undefined && n < this.headCount && this.headIds[n] === id ? n : -1;
  }

  /** Writes to `out` where creature `id` shows its overhead marks as drawn this frame, in world coordinates. False if it was not posed. */
  overhead(id: number, out: number[]): boolean {
    const n = this.headOf(id);
    if (n < 0) return false;
    out[0] = this.headAt[n * 3]!;
    out[1] = this.headAt[n * 3 + 1]!;
    out[2] = this.headAt[n * 3 + 2]!;
    return true;
  }

  /**
   * Queues a creature's `mesh`, whose levels lie `error` from its finest, on the bones from `first`, at the level its
   * distance and size call for, and with its layer at `layer` where that level is drawn with materials, worn as its
   * colours say where it is a road vehicle. One `unseen`
   * only casts, and asks for nothing. `stand` is the first bone of the pose it stands in on one bone, or -1. `yaw` turns
   * its box where it digitizes. Returns the level.
   */
  private queueCreature(c: Creature, mesh: number, error: readonly number[], first: number, x: number, y: number, z: number, colors: Uint8Array, colorAt: number, id: number, size: number, stand: number, unseen: boolean, layer = 0, yaw = 0): number {
    const n = this.count++;
    if (c.heat !== HEAT_WARM) this.meshHeat.set(mesh, c.heat);
    // A young one is the same mesh drawn smaller, and so are its errors.
    const far = Math.sqrt(x * x + y * y + z * z) / size;
    const lod = this.levelOf(id, error, far);
    if (!unseen) this.assets.wantTextured(mesh, lod, far);
    if (!unseen && c.clips >= 0) this.assets.wantClips(c.clips);
    const shown = layer > 0 && this.assets.wantLayers(mesh, lod, far) ? layer + (c.wear ? wearOf(colors, colorAt, c.wear) * WEAR_KEY : 0) : 0;
    const digit = this.digitizing(c, first, mesh, id, x, y, z, yaw, size, unseen);
    this.lastDigit = digit > 0 ? DIGIT_KEY + digit - 1 : 0;
    const sweep = this.sweep?.group(id, x, y, z) ?? 0;
    // One effect a body: digitizing, else a transfer's sweep, else a shimmer.
    const effect = digit > 0 ? this.lastDigit : sweep ? -sweep : unseen ? 0 : this.glowing(id, y, c.anim.rig.reach * size);
    const key = this.keyOf(mesh * this.levels + lod, shown, stand, 0, effect);
    this.key[n] = key < 0 ? 0 : key;
    this.firstBone[n] = first;
    this.region0[n] = c.flatColors?.[0] ? 0 : c.color;
    this.bodyColors(n, c, mesh, lod, colors, colorAt, !unseen);
    this.id[n] = id;
    this.near[n] = key < 0 ? NONE : unseen ? CASTS : SEEN;
    const s = this.shadows;
    this.mask[n] = s && !this.digitDark ? s.body(x, y, z, c.anim.rig.reach * size) & s.mesh(mesh) : 0;
    this.offset.fill(0, n * 3, n * 3 + 3);
    return lod;
  }

  /** Which of the shimmering bodies `id` is, counting from 1, or 0; its foot and reach are kept for its draw. */
  private glowing(id: number, y: number, reach: number): number {
    const g = this.glow;
    if (g === null) return 0;
    for (let k = 0; k < g.count && k < this.glowFoot.length; k++) {
      if (g.ids[k] !== id) continue;
      this.glowFoot[k] = y;
      this.glowTall[k] = reach;
      return k + 1;
    }
    return 0;
  }

  /** The shimmer of the body `glowNow` names, to `out` as a draw carries it (packet.ts drawGlow): easing in and out over its moment. */
  glowOf(which: number, out: Float32Array): void {
    const t = this.glow ? this.glow.phase[which - 1]! : 1;
    out[0] = shimmerSwell(t);
    out[1] = t;
    out[2] = this.glowFoot[which - 1]!;
    out[3] = this.glowTall[which - 1]!;
  }

  formingVehicle(id: number): boolean {
    const k = this.digitSlot(id);
    return k >= 0 && this.digits!.amount[k]! > DIGIT_TINT;
  }

  vehicleYaw(id: number, kind: number, generation: number): number | undefined {
    const g = this.gaits.get(id);
    return g?.kind === kind && g.generation === generation && this.frame - g.shownFrame <= GHOST_FRAMES ? g.shownYaw : undefined;
  }

  private digitSlot(id: number): number {
    const g = this.digits;
    if (g && id !== 0) for (let i = 0; i < Math.min(g.count, DIGITS); i++) if (g.ids[i] === id) return i;
    return -1;
  }

  /**
   * Which of the digitizing bodies the creature queued now is, counting from 1, or 0: the one `digitNext` names, else
   * the one listed by `id`; 0 for one `unseen`. Its middle, the ball from it and the front are kept for its draw: the
   * front sweeps the posed body, from its joints (on its bones from `first`) nearest and farthest from the ball, within the
   * box of `mesh` at (x, y, z) from the eye turned by `yaw`. The joints nearest the front go back as its edge. One more
   * than half gone casts no shadow (`digitDark`).
   */
  private digitizing(c: Creature, first: number, mesh: number, id: number, x: number, y: number, z: number, yaw: number, size: number, unseen: boolean): number {
    const g = this.digits, next = this.digitNext;
    this.digitNext = 0;
    this.digitDark = false;
    if (g === null) return 0;
    const k = next > 0 ? next - 1 : this.digitSlot(id);
    if (k < 0 || k >= g.count || k >= DIGITS || !(g.amount[k]! > 0)) return 0;
    this.digitDark = g.amount[k]! > DIGIT_DARK;
    if (unseen) return 0;
    const { center, half } = this.assets.manifest.meshes[mesh]!, p = this.packet!, o = k * 8;
    const co = Math.cos(yaw), s = Math.sin(yaw), amount = Math.min(g.amount[k]!, 1);
    let mx = x + (co * center[0] + s * center[2]) * size, my = y + center[1] * size, mz = z + (co * center[2] - s * center[0]) * size;
    const m = p.bones, q = first * BONE_FLOATS;
    if (c.vehicle) {
      mx = m[q]! * center[0] + m[q + 1]! * center[1] + m[q + 2]! * center[2] + m[q + 3]!;
      my = m[q + 4]! * center[0] + m[q + 5]! * center[1] + m[q + 6]! * center[2] + m[q + 7]!;
      mz = m[q + 8]! * center[0] + m[q + 9]! * center[1] + m[q + 10]! * center[2] + m[q + 11]!;
    }
    const bx = g.ball[k * 3]! - p.camX - mx, by = g.ball[k * 3 + 1]! - p.camY - my, bz = g.ball[k * 3 + 2]! - p.camZ - mz;
    let ax = Math.abs(co * bx - s * bz), ay = Math.abs(by), az = Math.abs(s * bx + co * bz);
    if (c.vehicle) {
      ax = Math.abs(bx * m[q]! + by * m[q + 4]! + bz * m[q + 8]!) / size;
      ay = Math.abs(bx * m[q + 1]! + by * m[q + 5]! + bz * m[q + 9]!) / size;
      az = Math.abs(bx * m[q + 2]! + by * m[q + 6]! + bz * m[q + 10]!) / size;
    }
    const hx = half[0] * size, hy = half[1] * size, hz = half[2] * size;
    let outer = Math.hypot(ax + hx, ay + hy, az + hz);
    let near = Math.hypot(Math.max(ax - hx, 0), Math.max(ay - hy, 0), Math.max(az - hz, 0)), far = outer;
    // Within the box, the joints as posed, so the front spends its time on the body and not on the air about it.
    const joints = this.jointsOf(c, first, id), count = c.anim.rig.bones, flesh = DIGIT_FLESH * size;
    const wx = g.ball[k * 3]!, wy = g.ball[k * 3 + 1]!, wz = g.ball[k * 3 + 2]!;
    let least = Infinity, most = 0;
    for (let b = 0; b < count; b++) {
      const d = Math.hypot(joints[b * 3]! - wx, joints[b * 3 + 1]! - wy, joints[b * 3 + 2]! - wz);
      if (d < least) least = d;
      if (d > most) most = d;
    }
    // Half the flesh on the near side, so the mass nearest the ball is not gone before the end.
    if (c.vehicle) {
      near = Math.min(near, least);
      outer = far = Math.max(outer, most);
    } else if (count > 0) {
      near = Math.max(near, Math.min(least - 0.5 * flesh, far));
      far = Math.max(near, Math.min(far, most + flesh));
    }
    const front = digitFront(amount, Math.max(near - DIGIT_HALF, 0), far + DIGIT_HALF, outer + DIGIT_HALF);
    if (g.edges && g.edge) g.edges[k] = digitEdge(joints, count, wx, wy, wz, front - 0.5 * DIGIT_RAGGED, amount, g.edge, k * DIGIT_EDGES);
    this.digitRows[o] = mx;
    this.digitRows[o + 1] = my;
    this.digitRows[o + 2] = mz;
    this.digitRows[o + 3] = amount;
    this.digitRows[o + 4] = bx;
    this.digitRows[o + 5] = by;
    this.digitRows[o + 6] = bz;
    this.digitRows[o + 7] = front;
    return k + 1;
  }

  /** The joints of the body on the bones from `first`, as written to the packet, in the world: a still copy's kept from its first frame. */
  private jointsOf(c: Creature, first: number, id: number): Float64Array {
    const h = this.ghostNow, count = c.anim.rig.bones;
    if (h?.jointed && h.joints.length >= count * 3) return h.joints;
    if (h && h.joints.length < count * 3) h.joints = new Float64Array(count * 3);
    if (!h && this.digitJoints.length < count * 3) this.digitJoints = new Float64Array(count * 3);
    const out = h ? h.joints : this.digitJoints;
    const p = this.packet!, m = p.bones, rest = c.anim.rig.rest;
    const rigid = c.vehicle && !h && this.gaits.get(id)?.shownRigid;
    for (let b = 0; b < count; b++) {
      let o = (first + (rigid ? 0 : b)) * BONE_FLOATS;
      let joint = b * 3;
      if (c.vehicle && m[o] === 0 && m[o + 1] === 0 && m[o + 2] === 0) {
        o = first * BONE_FLOATS;
        joint = 0;
      }
      const rx = rest[joint]!, ry = rest[joint + 1]!, rz = rest[joint + 2]!;
      out[b * 3] = m[o]! * rx + m[o + 1]! * ry + m[o + 2]! * rz + m[o + 3]! + p.camX;
      out[b * 3 + 1] = m[o + 4]! * rx + m[o + 5]! * ry + m[o + 6]! * rz + m[o + 7]! + p.camY;
      out[b * 3 + 2] = m[o + 8]! * rx + m[o + 9]! * ry + m[o + 10]! * rz + m[o + 11]! + p.camZ;
    }
    if (h) h.jointed = true;
    return out;
  }

  /** The digitizing of the body `digitNow` names, to `at` and `ball` as a draw carries it (packet.ts drawDigit, drawDigitBall). */
  digitOf(which: number, at: Float32Array, ball: Float32Array): void {
    const o = (which - 1) * 8;
    for (let k = 0; k < 4; k++) {
      at[k] = this.digitRows[o + k]!;
      ball[k] = this.digitRows[o + 4 + k]!;
    }
  }

  /** Zero is undyed in the surface shader. A flat region vertex needs a real palette index for the same gene. */
  private bodyColors(n: number, c: Creature, mesh: number, lod: number, genome: Uint8Array, at: number, visible: boolean): void {
    const defaults = c.flatColors;
    let missing = false;
    for (let q = 0; q < 6; q++) {
      const colour = genome[at + q]!;
      this.colors[n * 6 + q] = colour;
      if (colour === 0 && defaults?.[q]) missing = true;
    }
    if (visible && missing && this.assets.texturedLevel(mesh, lod, this.assets.heldLevel(mesh, lod)) < 0) {
      for (let q = 0; q < 6; q++) this.colors[n * 6 + q] ||= defaults![q]!;
    }
  }

  /**
   * Queues the saddle `mesh` on the creature queued last, on its bones, in its colours and at its level `lod`, or the
   * saddle's coarsest where it has fewer. Nothing in ARK dyes a saddle, so the saddle is drawn in its own colours, but
   * where it names a colour region it takes the creature's.
   */
  private queueWorn(c: Creature, mesh: number, lod: number, x: number, y: number, z: number, size: number, stand: number, colors: Uint8Array, colorAt: number): void {
    const body = this.count - 1;
    const n = this.count++;
    const level = Math.min(lod, this.assets.table.error[mesh]!.length - 1);
    if (this.near[body] !== CASTS) this.assets.wantTextured(mesh, level, Math.sqrt(x * x + y * y + z * z) / size);
    // It digitizes with its creature, on the same cells, or sweeps with it.
    const key = this.keyOf(mesh * this.levels + level, 0, stand, 0, this.lastDigit || -(this.sweep?.group(this.id[body]!, x, y, z) ?? 0));
    this.key[n] = key < 0 ? 0 : key;
    this.firstBone[n] = this.firstBone[body]!;
    this.region0[n] = this.region0[body]!;
    this.bodyColors(n, c, mesh, level, colors, colorAt, this.near[body] === SEEN);
    this.id[n] = this.id[body]!;
    this.near[n] = key < 0 ? NONE : this.near[body]!;
    const s = this.shadows;
    this.mask[n] = s && !this.digitDark ? s.body(x, y, z, c.anim.rig.reach * size) & s.mesh(mesh) : 0;
    this.offset.fill(0, n * 3, n * 3 + 3);
  }

  /**
   * Copies body `id` of `kind` into a still copy as it was last drawn, for a tame kept into a soul ball at its feet (x, y,
   * z), whose body the snapshot soon drops. Refused, -1, where it was not drawn as that kind in the last GHOST_FRAMES
   * frames or stood more than GHOST_NEAR metres from there, or where every copy is taken. Returns the copy's slot.
   */
  keepGhost(id: number, kind: number, x: number, y: number, z: number, generation?: number): number {
    const g = this.gaits.get(id), c = this.creatures[kind];
    if (!g || !c || g.kind !== kind || !g.shown || this.frame - g.shownFrame > GHOST_FRAMES) return -1;
    if (c.vehicle ? generation !== undefined && g.generation !== generation : g.shownRigid) return -1;
    if (Math.hypot(g.shownX - x, g.shownY - y, g.shownZ - z) > GHOST_NEAR) return -1;
    const slot = this.ghosts.findIndex((h) => !h.live);
    if (slot < 0) return -1;
    const h = this.ghosts[slot]!, bones = c.anim.rig.bones;
    if (!h.solved || h.solved.pos.length !== bones * 3) h.solved = new Solved(bones);
    if (c.vehicle && g.shownRigid) orientSolved(g.shown, g.shownTurn!, h.solved);
    else {
      h.solved.rot.set(g.shown.rot.subarray(0, bones * 4));
      h.solved.pos.set(g.shown.pos.subarray(0, bones * 3));
      h.solved.copyStretch(g.shown.stretch?.subarray(0, bones));
    }
    h.missingPanels = c.vehicle ? g.shownMissing : 0;
    h.layer = c.vehicle ? g.shownLayer : 0;
    h.live = true;
    h.kind = kind;
    h.x = g.shownX; h.y = g.shownY; h.z = g.shownZ; h.yaw = g.shownYaw; h.size = g.shownSize;
    h.saddled = g.shownSaddled;
    h.worn = g.shownWorn;
    h.saddle = g.shownSaddle;
    h.colors.set(g.shownColors);
    h.jointed = false;
    return slot;
  }

  /** Lets the still copy in `slot` go. */
  dropGhost(slot: number): void {
    if (slot >= 0 && slot < GHOSTS) this.ghosts[slot]!.live = false;
  }

  /** The bones the still copies take a frame, which the bodies in view leave them. */
  ghostBones(): number {
    let n = 0;
    for (const h of this.ghosts) if (h.live) n += this.creatures[h.kind]!.anim.rig.bones;
    return n;
  }

  /**
   * Draws the still copy in `slot` as the dead are drawn, with no id, digitizing as entry `digit` of `digits` (counting
   * from 1, 0 for none) says. False where the frame has no room for it.
   */
  poseGhost(p: FramePacket, slot: number, digit: number): boolean {
    const h = this.ghosts[slot];
    const c = h?.live ? this.bodyAtSize(h.kind, h.size) : null;
    if (!h || !c || !h.solved) return false;
    this.packet = p;
    const first = this.room(p, c.anim.rig.bones, h.worn >= 0 ? 2 : 1);
    if (first < 0) return false;
    const x = h.x - p.camX, y = h.y - p.camY, z = h.z - p.camZ;
    writeBones(p.bones, first * BONE_FLOATS, h.solved, c.anim.rig.rest, null, x, y, z, c.vehicle ? 0 : h.yaw, h.size);
    if (c.vehicle && h.missingPanels) hidePanels(p.bones, first, c.vehicle.panels, h.missingPanels);
    if (h.saddle !== 0) shrinkToJoints(p.bones, first, c.anim.rig.saddleHides, c.anim.rig.rest);
    this.digitNext = digit;
    this.ghostNow = h;
    const lod = h.saddled ? this.queueCreature(c, c.saddled, c.saddledError, first, x, y, z, h.colors, 0, 0, h.size, -1, false, h.layer, h.yaw) : this.queueCreature(c, c.mesh, c.error, first, x, y, z, h.colors, 0, 0, h.size, -1, false, h.layer, h.yaw);
    this.ghostNow = null;
    if (h.worn >= 0) this.queueWorn(c, h.worn, lod, x, y, z, h.size, -1, h.colors, 0);
    return true;
  }

  /**
   * The note of body `id` holding a soul ball as it was posed this frame, into `out`; false where it was not. A body noted
   * once is noted on while it is drawn, holding a ball or not, so a show sees its act end.
   */
  ballNote(id: number, out: BallNote): boolean {
    for (let k = 0; k < BALL_NOTES; k++) if (this.balls[k]!.id === id && this.ballNoteAt(k, out)) return true;
    return false;
  }

  /** Note `k` of the BALL_NOTES, into `out`, where it was made this frame. */
  ballNoteAt(k: number, out: BallNote): boolean {
    if (this.ballFrame[k] !== this.frame) return false;
    const b = this.balls[k]!;
    out.id = b.id; out.tick = b.tick; out.start = b.start; out.item = b.item; out.ball = b.ball;
    for (let a = 0; a < 3; a++) {
      out.feet[a] = b.feet[a]!;
      out.palm[a] = b.palm[a]!;
      out.look[a] = b.look[a]!;
    }
    return true;
  }

  /**
   * Notes survivor `id` posed from `first` at (x, y, z) from the eye, facing `yaw`, holding `item` on `bone` or none, where
   * that is a soul ball or the body was noted before: its act, its palm through its posed bone, and its look.
   */
  private noteBall(p: FramePacket, st: AnimState, tick: number, item: number, bone: number, first: number, stand: number, id: number, yaw: number, x: number, y: number, z: number): void {
    const ball = bone >= 0 && this.reg.holdPose[item] === POSE_BALL;
    let n = -1, old = -1;
    for (let k = 0; k < BALL_NOTES - 1; k++) {
      if (this.balls[k]!.id === id && this.ballFrame[k]! >= this.frame - 1) { n = k; break; }
      if (old < 0 && this.ballFrame[k]! < this.frame - 1) old = k;
    }
    if (id === this.ownBodyId) n = BALL_NOTES - 1;
    if (n < 0 && !ball) return;
    if (n < 0) n = old;
    if (n < 0) return;
    const b = this.balls[n]!;
    this.ballFrame[n] = this.frame;
    b.id = id;
    b.ball = ball;
    b.item = item;
    b.tick = ball ? castAt(st, tick) : -1;
    b.start = st.actionStart;
    b.feet[0] = x + p.camX; b.feet[1] = y + p.camY; b.feet[2] = z + p.camZ;
    const pitch = (st.pitch / PITCH_STEPS) * (Math.PI / 2), level = Math.cos(pitch);
    b.look[0] = Math.sin(yaw) * level; b.look[1] = Math.sin(pitch); b.look[2] = Math.cos(yaw) * level;
    if (!ball) return;
    const posed = stand < 0 ? first : stand;
    pointOnBone(p.bones, posed + bone, this.ballGrip, b.palm);
    if (stand >= 0) pointOnBone(p.bones, first, b.palm, b.palm);
    b.palm[0] = b.palm[0]! + p.camX;
    b.palm[1] = b.palm[1]! + p.camY;
    b.palm[2] = b.palm[2]! + p.camZ;
  }

  /**
   * Finds the creatures that have died among the remote entities, moves the dead on through their death clips and
   * ragdolls, and draws those in view where they lie. Those out of view whose shadows may fall in it are kept for
   * `unseenCorpses`. `world` is what a ragdoll falls on.
   */
  corpses(p: FramePacket, cam: Camera, remote: RemoteSample, world: CollisionWorld, own = 0, ownDown = false): void {
    if (this.dead instanceof StandInBodies) this.dead = this.dead.come() ?? this.dead;
    this.dead.update(remote, world, cam.x, cam.z, this.gaits, this.corpseMotions, own, ownDown);
    const lit = this.assets.tier.lit;
    const s = this.shadows;
    this.unseenDead = 0;
    const list = this.dead.list;
    for (let i = 0; i < list.length; i++) {
      const d = list[i]!;
      const c = this.bodyAtSize(d.kind, d.size)!;
      const x = (d.drawn?.[0] ?? d.x) - cam.x;
      const y = (d.drawn?.[1] ?? d.y) - cam.y;
      const z = (d.drawn?.[2] ?? d.z) - cam.z;
      // A ragdoll may roll from where it died: its root bone says how far.
      const r = (c.anim.rig.reach + Math.abs(d.solved.pos[0]!) + Math.abs(d.solved.pos[2]!)) * d.size;
      if (!cam.boxVisible(x - r, y - r, z - r, x + r, y + r, z + r)) {
        const n = this.unseenDead;
        if (s === null || n === UNSEEN_DEAD || s.body(x, y, z, r) === 0) continue;
        this.unseenDeadAt[n] = i;
        this.unseenDeadOrder[n] = Math.min(Math.floor(Math.sqrt(x * x + y * y + z * z) * 256), 0xffffff) * UNSEEN_DEAD + n;
        this.unseenDead = n + 1;
        continue;
      }
      const first = this.room(p, c.anim.rig.bones, 1);
      if (first < 0) return;
      this.poseCorpse(p, d, c, first, x, y, z, false, lit ? this.layers.level(d.id, corpseWanted(d.decay), remote.tick, this.last.has(d.id)) : 0);
    }
  }

  /**
   * Poses the dead `corpses` kept out of view, nearest first, for their shadows alone, with the bones those in view have
   * left. Called after every body in view is posed; `cam` is the camera `corpses` was given.
   */
  unseenCorpses(p: FramePacket, cam: Camera): void {
    const count = this.unseenDead;
    this.unseenDead = 0;
    if (count === 0 || this.shadows === null) return;
    sortU32(this.unseenDeadOrder, count);
    const list = this.dead.list;
    for (let o = 0; o < count; o++) {
      const d = list[this.unseenDeadAt[this.unseenDeadOrder[o]! % UNSEEN_DEAD]!]!;
      const c = this.bodyAtSize(d.kind, d.size)!;
      const first = this.room(p, c.anim.rig.bones, 1, false);
      if (first < 0) continue;
      this.poseCorpse(p, d, c, first, (d.drawn?.[0] ?? d.x) - cam.x, (d.drawn?.[1] ?? d.y) - cam.y, (d.drawn?.[2] ?? d.z) - cam.z, true, 0);
    }
  }

  /** Writes a body of the dead's bones from `first`, camera-relative at (x, y, z), and queues its mesh or its wreck. */
  private poseCorpse(p: FramePacket, d: Corpse, c: Creature, first: number, x: number, y: number, z: number, unseen: boolean, layer: number): void {
    if (d.rigid) {
      this.rotation[0] = d.qx; this.rotation[1] = d.qy; this.rotation[2] = d.qz; this.rotation[3] = d.qw;
      orientSolved(d.solved, this.rotation, c.oriented);
      writeBones(p.bones, first * BONE_FLOATS, c.oriented, c.anim.rig.rest, null, x, y, z, 0, d.size);
    } else writeBones(p.bones, first * BONE_FLOATS, d.solved, c.anim.rig.rest, null, x, y, z, d.yaw, d.size);
    this.queueCreature(c, c.wreck >= 0 ? c.wreck : c.mesh, c.wreck >= 0 ? c.wreckError : c.error, first, x, y, z, d.colors, 0, d.id, d.size, -1, unseen, layer, d.yaw);
  }

  /**
   * The key of `key`'s bodies whose layer is at `layer`, with its wear story, that stand in the pose at bone `stand` (-1
   * for none), leave the skin zones `hide` undrawn and shimmer as body `glow` (0 for none), or digitize as body `glow`
   * less DIGIT_KEY, counting from 0, where it is that or more. With no key left those with a
   * layer, a mask or a shimmer are drawn as `key`'s,
   * without them, and those standing in a pose not at all: -1, counted dropped.
   */
  private keyOf(key: number, layer: number, stand: number, hide = 0, glow = 0, made = 0): number {
    if (layer === 0 && stand < 0 && hide === 0 && glow === 0 && made === 0) return key;
    const l = this.extra;
    const at = this.extraAt;
    let h = (Math.imul(key, 0x9e3779b1) ^ Math.imul(stand + 1, 0x85ebca6b) ^ Math.imul(hide, 0xc2b2ae35) ^ Math.imul(glow, 0x27d4eb2f) ^ Math.imul(made, 0x165667b1) ^ layer) & (at.length - 1);
    for (; at[h] !== 0; h = (h + 1) & (at.length - 1)) {
      const k = at[h]! - 1, e = k * EXTRA_FIELDS;
      if (l[e] === key && l[e + 1] === layer && l[e + 2] === stand && l[e + 3] === hide && l[e + 4] === glow && l[e + 5] === made) return this.plain + k;
    }
    if (this.extraKeys === EXTRA_KEYS) {
      if (stand < 0) return key;
      if (this.packet) this.packet.dropped++;
      return -1;
    }
    const e = this.extraKeys * EXTRA_FIELDS;
    l[e] = key;
    l[e + 1] = layer;
    l[e + 2] = stand;
    l[e + 3] = hide;
    l[e + 4] = glow;
    l[e + 5] = made;
    at[h] = this.extraKeys + 1;
    return this.plain + this.extraKeys++;
  }

  /**
   * The skin zones a survivor leaves undrawn, a bit each: the one place a body's hide mask is made. The pieces drawn for
   * it (pieceAt) and the garments drawn for it (garmentAt, after `dress`) hide what they cover.
   */
  private hideOf(id: number, gear: Uint16Array | null, gearAt: number): number {
    let hide = this.skinHidden?.(id) ?? 0;
    if (gear) for (let slot = 0; slot < SLOT_COUNT; slot++) if (this.pieceAt[slot]! >= 0) hide |= this.worn[gear[gearAt + GEAR_WORN + slot]!]!.hides;
    for (let k = 0; k < WARDROBE_SLOTS; k++) if (this.garmentAt[k]! >= 0) hide |= this.garmentHides[this.wornNow[k * WORN_FIELDS]!]!;
    return hide >>> 0;
  }

  /**
   * Which garments of survivor `id` are drawn this frame, into garmentAt, its wardrobe into wornNow: each whose cut is
   * made on `set` and can be drawn now, where no armour is drawn on its body slot (armorAt). A top under something worn
   * over it that covers all the top does is left out.
   */
  private dress(id: number, set: BodySet, headless: boolean): void {
    const at = this.garmentAt.fill(-1);
    if (!this.wardrobe?.(id, this.wornNow)) return;
    for (let k = 0; k < WARDROBE_SLOTS; k++) {
      const mesh = set.garments[this.wornNow[k * WORN_FIELDS]!] ?? -1, slot = GARMENT_ON[k]!;
      if (mesh < 0 || this.armorAt[slot] === 1 || (headless && slot === SLOT_HEAD)) continue;
      // A cut whose page has not come, or with no level here yet, is asked for, and the skin is drawn until it can be.
      if (this.assets.known(mesh) && this.assets.level(mesh, this.slotLod[slot]!) >= 0) at[k] = mesh;
    }
    const top = this.garmentHides[this.wornNow[WARDROBE_TOP * WORN_FIELDS]!]!, over = this.garmentHides[this.wornNow[WARDROBE_OUTER * WORN_FIELDS]!]!;
    if (at[WARDROBE_TOP]! >= 0 && at[WARDROBE_OUTER]! >= 0 && top !== 0 && (top & ~over) === 0) at[WARDROBE_TOP] = -1;
  }

  /**
   * Queues the garments `dress` chose for the body being added, each at its body slot's level, in its slot's dye over its
   * edition's colours over its own, the look's colours `tint` in the other regions. They cast no shadow: the body does.
   */
  private queueGarments(tint: Uint8Array, tintAt: number): void {
    const part = this.part, casts = part.casts, c = this.garmentTint, e = this.editionColor;
    part.casts = 0;
    for (let k = 0; k < WARDROBE_SLOTS; k++) {
      const mesh = this.garmentAt[k]!;
      if (mesh < 0) continue;
      const item = this.wornNow[k * WORN_FIELDS]!, edition = this.wornNow[k * WORN_FIELDS + 1]!;
      const dye = this.garmentDyes[item] === 1 ? this.wornNow[k * WORN_FIELDS + 2]! : 0, own = this.garmentColor[item]!;
      if (edition === 0 || !this.edition?.(edition, e)) e.fill(0);
      for (let q = 0; q < 6; q++) c[q] = tint[tintAt + q]!;
      c[REGION_MAIN - REGION_BASE] = (dye & 0xff) || e[0]! || own;
      c[REGION_SECOND - REGION_BASE] = ((dye >>> 8) & 0xff) || e[1]! || own;
      c[REGION_TRIM - REGION_BASE] = ((dye >>> 16) & 0xff) || e[2]! || own;
      part.lod = this.slotLod[GARMENT_ON[k]!]!;
      const flat = part.lod >= this.assets.table.flat[mesh]!;
      c[PRINT_BYTE] = edition !== 0 && this.printByte ? this.printByte(edition, flat) : 0;
      // A flat level's print area is cloth where no swatch is shown.
      if (flat && c[PRINT_BYTE] === 0) c[PRINT_BYTE] = c[REGION_MAIN - REGION_BASE]!;
      this.queuePart(mesh, c, 0, -1, false);
      // Only a draw with a print in it takes the printed program, which costs more on every pixel.
      if (c[PRINT_BYTE] !== 0 && !flat) this.printedAt[this.printedCount++] = this.count - 1;
    }
    part.casts = casts;
  }

  /** A coarse torso leaves holes above finer legs. Draw the finest shared level until both arrive. */
  private joinWaist(set: BodySet, far: number): void {
    const torso = set.slots[SLOT_TORSO]!, legs = set.slots[SLOT_LEGS]!;
    if (torso < 0 || legs < 0 || this.pieceAt[SLOT_TORSO]! >= 0 || this.pieceAt[SLOT_LEGS]! >= 0) return;
    const wanted = this.slotLod[SLOT_TORSO]!, held = this.assets.held(torso) & this.assets.held(legs);
    if (held & (1 << wanted)) return;
    for (let l = wanted + 1; l < set.error.length; l++) if (held & (1 << l)) {
      this.assets.wantTextured(torso, wanted, far);
      this.assets.wantTextured(legs, wanted, far);
      this.slotLod[SLOT_TORSO] = this.slotLod[SLOT_LEGS] = l;
      break;
    }
  }

  /** The first level from which each of a body set's parts is flat. */
  private flatFrom(set: BodySet): number {
    let at = 0;
    for (const m of set.slots) if (m >= 0) at = Math.max(at, this.assets.table.flat[m]!);
    return at;
  }

  /** The skin zones level `lod` of `mesh` holds, a bit each; 0 where the level is not cut by zone. */
  private zonesIn(mesh: number, lod: number): number {
    const zones = this.assets.table.zones[mesh]!;
    const runs = zones[Math.min(lod, zones.length - 1)] ?? [];
    let bits = 0;
    for (let r = 0; r < runs.length; r += 3) bits |= 1 << runs[r]!;
    return bits;
  }

  /** The level add() draws the head of survivor `id` of `set` at, `far` metres off, without keeping what it chose. */
  private headLevelAt(id: number, set: BodySet, far: number, own: boolean, rank: number): number {
    const flatFrom = this.flatFrom(set);
    const least = flatBodies(this.assets.tier) ? flatFrom : 0;
    const relax = least === 0 && flatFrom > 0 ? TEXTURED_BODY_RELAX : 1;
    const error = this.assets.tier.bodyError;
    const lod = own ? this.assets.choose(set.error, 0, -1, least) : this.assets.choose(set.error, far * relax * error, this.last.get(id) ?? -1, least);
    const finest = own || rank < 0 ? null : this.assets.tier.finestBodies, next = Math.min(1, set.error.length - 1);
    let level = finest && rank >= (finest[SLOT_HEAD] ?? 0) ? Math.max(lod, next) : lod;
    const head = set.slots[SLOT_HEAD]!;
    if (!own && head >= 0 && level === 0 && this.assets.choose(this.assets.table.error[head]!, far * relax * error, this.lastHead.get(id) ?? -1, least) > 0) level = next;
    return level;
  }

  /**
   * Sets hairMesh and beardMesh to what a body of `set` in `view`, wearing `gear` at `gearAt`, draws: each at the stage
   * it has grown to, the hair's form under a hat under open headgear, and neither under sealed headgear. A stage or a
   * hat's form whose page has not come is asked for; the style as modelled stands in for a stage, and no hair for a hat's
   * or for a style whose page has not come.
   */
  private hairOf(set: BodySet, view: Uint8Array, gear: Uint16Array | null, gearAt: number): void {
    const worn = gear ? this.worn[gear[gearAt + GEAR_WORN + SLOT_HEAD]!] : null;
    const cut = worn && worn.slot === SLOT_HEAD ? (set.armor[worn.set]?.[SLOT_HEAD] ?? -1) : -1;
    const capped = cut >= 0 && this.assets.known(cut), stages = HAIR_STAGES.length;
    if (capped && worn!.sealed) {
      this.hairMesh = this.beardMesh = -1;
      return;
    }
    const style = view[LOOK_HAIR]! * stages, beard = view[LOOK_BEARD]! * stages;
    const grown = stageOf(view[LOOK_HAIR_LENGTH]!), bearded = stageOf(view[LOOK_BEARD_LENGTH]!);
    this.hairMesh = capped ? this.paged(set.hat[view[LOOK_HAIR]!] ?? -1) : grown > 0 && this.paged(set.hair[style + grown] ?? -1) >= 0 ? set.hair[style + grown]! : this.paged(set.hair[style] ?? -1);
    this.beardMesh = bearded > 0 && this.paged(set.beard[beard + bearded] ?? -1) >= 0 ? set.beard[beard + bearded]! : this.paged(set.beard[beard] ?? -1);
  }

  /** `m` where its page has come, else -1, asking for it. */
  private paged(m: number): number {
    return m >= 0 && this.assets.known(m) ? m : -1;
  }

  /**
   * Writes the face rows of the survivor posed from bone `first`: its jaw, each upper lid and each eye, its head's row
   * turned about a pivot of its made head. It blinks and glances on the clock; its jaw opens as it is heard to speak.
   */
  private faceRows(p: FramePacket, first: number, pivots: Float32Array, id: number, tick: number, own: boolean): void {
    const t = tick / TICK_RATE, b = p.bones, head = (first + B_HEAD) * BONE_FLOATS, rows = (first + HUMAN_BONES) * BONE_FLOATS;
    const yaw = glance(id, t, 0) * GLANCE_YAW, pitch = glance(id, t, 1) * GLANCE_PITCH;
    const shut = Math.min(1, blinkAt(id, t) + Math.max(0, pitch) * LID_FOLLOW) * LID_SHUT;
    const jaw = (this.voice?.(id, own, tick) ?? 0) * JAW_OPEN;
    turned(b, head, rows + FACE_JAW * BONE_FLOATS, pivots, PIVOT_JAW, 0, jaw);
    turned(b, head, rows + FACE_LID_L * BONE_FLOATS, pivots, PIVOT_EYE_L, 0, shut);
    turned(b, head, rows + FACE_LID_R * BONE_FLOATS, pivots, PIVOT_EYE_R, 0, shut);
    turned(b, head, rows + FACE_EYE_L * BONE_FLOATS, pivots, PIVOT_EYE_L, yaw, pitch);
    turned(b, head, rows + FACE_EYE_R * BONE_FLOATS, pivots, PIVOT_EYE_R, yaw, pitch);
  }

  /**
   * Takes `bones` bones for a body of `parts` meshes and returns the first, or returns -1, counting the body as dropped if
   * `counted`. A frame has the bones its tier has, and the texture holds no more.
   */
  private room(p: FramePacket, bones: number, parts: number, counted = true): number {
    const first = p.boneCount;
    if (first + bones > Math.min(p.tier.bones, MAX_BONES) || this.count + parts > MAX_SKINNED) {
      if (counted) p.dropped++;
      return -1;
    }
    p.boneCount = first + bones;
    return first;
  }

  /** Begins a frame, in `p` where one is drawn. */
  /** A blow landed on body `id` of `kind`, drawn facing `yaw` radians: at `bone` (-1 for none), the unit way (dx, dy, dz), `strength` 0 to 1. */
  impact(kind: number, id: number, yaw: number, bone: number, dx: number, dy: number, dz: number, strength: number): void {
    const skel = this.kinds[kind] != null ? HUMAN : this.creatures[kind]?.anim.rig;
    if (skel) this.springs.hit(id, skel, yaw, bone, dx, dy, dz, strength, bodyMass(this.reg, kind));
  }

  begin(p: FramePacket | null = null, world: CollisionWorld | null = null): void {
    // The springs move on by the frame's time, on the session's tick clock (`clock`), as the scene sets it.
    if (this.springsAt >= 0 && this.clock > this.springsAt) this.springs.step(Math.min(0.1, (this.clock - this.springsAt) / TICK_RATE));
    this.springsAt = this.clock;
    this.jetMoves?.sweep(this.clock);
    this.cameraBody.clear();
    this.groundWorld = world;
    this.packet = p ?? this.packet;
    this.count = 0;
    this.printedCount = 0;
    if (!this.rideHere && RIDE_CODE.code) this.rideCame();
    const cards = this.rideCards();
    cards?.tireContacts.begin();
    this.windscreens.begin();
    this.fallingDoors.begin(this.frame + 1);
    cards?.rotorBlur.begin();
    cards?.patrolLights.begin();
    cards?.thrusterPlumes.begin();
    this.posed = 0;
    this.fresh = 0;
    for (const at of this.palms.values()) this.palmPool.push(at);
    this.palms.clear();
    this.carriedBy.clear();
    for (const feet of this.riderCounted.values()) for (const counted of feet.values()) counted.clear();
    this.inArms.length = 0;
    this.placed = false;
    this.headCount = this.browCount = this.canopyCount = 0;
    if (this.heads.size > 4096) this.heads.clear();
    if (this.extraKeys > 0) this.extraAt.fill(0);
    this.extraKeys = 0;
    this.layers.begin();
    // Ids of bodies long gone would otherwise be kept for good.
    if (this.last.size > 4096) this.last.clear();
    if (this.finestAt.size > 4096) this.finestAt.clear();
    if (this.lastHeavy.size > 4096) this.lastHeavy.clear();
    if (this.lastHead.size > 4096) this.lastHead.clear();
    if (++this.frame % FORGET_GAIT === 0) for (const id of this.gaits.keys()) if (this.frame - this.gaits.get(id)!.seen > FORGET_GAIT) this.gaits.delete(id);
    if (p) this.faces.begin(p.tier, p.assetUploads, p.assetDrops);
    this.faced = 0;
    this.groomed = 0;
    if (this.waiting.length > 0) this.takeClips();
    if (this.emoteSlot >= 0 && this.emotesWanted) this.takeEmotes();
    if (this.frame > 1) this.takeLate();
  }

  /**
   * From the second frame, what the first world frame does without: the acts' clips and the riders' grips, each a part
   * of the clip file. Until they come a blow or a carried tool is not posed, and a rider's hands hold the bar by its
   * markers alone.
   */
  private takeLate(): void {
    if (this.actSlot >= 0) {
      this.assets.wantClips(this.actSlot);
      const set = this.assets.clips(this.actSlot);
      if (set) {
        this.anim.addActs(set);
        this.actSlot = -1;
        this.standIns.length = 0;
        this.riderStandIns.clear();
      }
    }
    if (!this.gripsToCome) return;
    const r = this.assets.residency;
    r.wantGrips();
    const grips = r.grips();
    if (!grips) return;
    this.gripsToCome = false;
    this.takeGrips(withGrips(this.rigs, grips));
  }

  /** Takes in the riders' grips: each body's hands hold by them from then, and the riders' stand-ins are made again. */
  takeGrips(rigs: readonly PackRig[]): void {
    const table = this.assets.table;
    rigs.forEach((rig, r) => (this.rigs[r]!.grips = rig.grips));
    for (const k of this.kinds) for (const set of k?.sets ?? []) {
      const first = set.slots.find((m) => m >= 0);
      for (const grip of (first === undefined ? undefined : this.rigs[table.rig[first]!])?.grips ?? []) {
        const mesh = table.find(grip.mesh);
        if (mesh >= 0) set.grips.set(mesh, grip);
      }
    }
    this.riderStandIns.clear();
  }

  /** Whether the game has emote `n` here: its clip is in the boot pack, or in the group that streams. */
  /** Whether the emotes' clips have come (or this build has none to come). */
  get emotesHere(): boolean {
    return this.emoteSlot < 0;
  }

  emoteKnown(n: number): boolean {
    const e = EMOTES[n - 1];
    return !!e && (!!this.anim.emotes[n] || this.assets.table.has("clip", emoteClipId(e.id)));
  }

  /** Asks for the emotes' clips, as a body plays one or the emote menu opens. */
  wantEmotes(): void {
    if (this.emoteSlot < 0) return;
    this.emotesWanted = true;
    this.assets.wantClips(this.emoteSlot);
  }

  /** The emotes' clips, once come: every body plays them from then, and its whole-body stand-ins are made again. */
  private takeEmotes(): void {
    this.assets.wantClips(this.emoteSlot);
    const set = this.assets.clips(this.emoteSlot);
    if (!set) return;
    this.anim.addEmotes(set);
    this.emoteStandIns.clear();
    this.emoteSlot = -1;
  }

  /**
   * Gives each creature waiting for its skeleton's clips those that have come. From then it plays them as it would have
   * from the first: its stand-ins are made again, and each of its bodies is posed anew, its gait taken up where the server
   * has it, as a body first seen then is.
   */
  private takeClips(): void {
    let kept = 0;
    for (const entry of this.waiting) {
      const { kind, body: c } = entry;
      const set = this.assets.clips(c.clips);
      if (!set) {
        this.waiting[kept++] = entry;
        continue;
      }
      let rig = this.streamedRigs.get(c.clips);
      if (!rig) {
        rig = buildRig(this.rigs.find((r) => r.id === c.anim.rig.id)!, set)!;
        this.streamedRigs.set(c.clips, rig);
      }
      c.anim = speciesAnim(this.reg, kind, rig);
      if (c !== this.puppy) this.anims[kind] = c.anim;
      const dog = this.creatures[this.dogKind];
      if (kind === this.dogKind && dog && this.puppy) dog.anim.puppy = this.puppy.anim;
      c.clips = -1;
      this.standIns[kind * 2 + (c === this.puppy ? 1 : 0)] = [];
      this.riderStandIns.clear();
      for (const id of this.gaits.keys()) {
        const gait = this.gaits.get(id)!;
        if (gait.kind === kind) this.gaits.delete(id);
        else if (profileFrom(gait.riderProfile) === kind || this.reg.saddleFits[profileFrom(gait.riderProfile)] === this.reg.family[kind]) gait.form = -1;
      }
    }
    this.waiting.length = kept;
  }

  /**
   * The level a body `distance` off is drawn at: as the tier asks, and coarser at the governor's bodies step
   * (Tier.bodyError), and none finer than `least`.
   */
  private levelOf(id: number, errors: readonly number[], distance: number, least = 0): number {
    const level = this.assets.choose(errors, distance * this.assets.tier.bodyError, this.last.get(id) ?? -1, least);
    this.last.set(id, level);
    return level;
  }

  /**
   * `x, y, z` is the origin relative to the camera, `yaw` is in radians, and `tick` may fall between ticks. `look` holds a
   * look (LOOK_BYTES) at `lookAt`, or is null for a body drawn in the six colour regions of `colors` at `colorAt`. `gear` is
   * laid out as EntityStore.gear, at `gearAt`, or is null. `own` draws it in the near pass. `headless` leaves out the head
   * and what is on it. `size` scales a creature, below 1 for a young one. `rigid` draws it on one bone, standing in a pose
   * for what it is doing (standIn), for a frame without the bones to pose it. `unseen` poses it as a body in view is posed, for its shadow alone: none of it is
   * drawn in the view and it asks for nothing. Returns false when the frame has no room left even for that, and counts a
   * body in view dropped. While the sun casts, what `headless` leaves out still casts. `seat` holds, at `seatAt`, the rows
   * of the turn of the saddle seat a survivor rides in (seat()), which turns it in place of `yaw`; it sits astride, its hands
   * on the grips where it `steers`, else its upper body its own, to look and aim. `rank` is its place among the survivors
   * in view, nearest on screen first, by which the tier's finestBodies let each slot draw its finest level; below 0 for a
   * body never held back from it.
   */
  add(p: FramePacket, kind: number, x: number, y: number, z: number, yaw: number, st: AnimState, tick: number, look: Uint8Array | null, lookAt: number, colors: Uint8Array, colorAt: number, gear: Uint16Array | null, gearAt: number, id: number, own: boolean, headless: boolean, size = 1, rigid = false, unseen = false, seat: Float64Array | null = null, seatAt = 0, vehicle?: VehicleRenderPose, vehicleSeat?: VehicleSeatPose, steers = true, impaled = false, rider?: RiderFit, rank = -1, generation = 0): boolean {
    const turntable = this.turntable;
    this.turntable = false;
    const creature = this.creatures[kind];
    if (creature) return this.addCreature(p, kind, creature, x, y, z, yaw, st, tick, colors, colorAt, gear, gearAt, id, size, rigid, unseen, vehicle, generation);
    const k = this.kinds[kind];
    if (!k) return false;
    if (headless && id === this.doorFallActor) unseen = true;
    const fallen = seat || vehicleSeat ? undefined : this.dead.humans.of(id);
    const waiting = !fallen && !seat && !vehicleSeat && st.react === 0 ? this.dead.humans.waiting(id, tick, facingOf((yaw / TAU) * 65536)) : 0;
    if (vehicleSeat && seatMoveOf(st.react) === JACKED_OUT) {
      const gait = this.gaitOf(id);
      const exit = gait.exit ??= { seat: seatScratch(), word: 0, end: 0, generation };
      Object.assign(exit.seat, vehicleSeat);
      exit.seat.x += p.camX; exit.seat.y += p.camY; exit.seat.z += p.camZ;
      exit.word = st.react; exit.end = tick - reactAge(st.react, tick) + reactFrames(st.react); exit.generation = generation;
    } else {
      const gait = this.gaits.get(id), exit = gait?.exit;
      if (waiting && exit && exit.generation === generation) {
        // The checkpoint takes over at the last authored frame, even if the watcher never drew its last tick.
        vehicleSeat = Object.assign(this.lastExitSeat, exit.seat);
        vehicleSeat.x -= p.camX; vehicleSeat.y -= p.camY; vehicleSeat.z -= p.camZ;
        st.react = exit.word; tick = exit.end;
      } else {
        if (gait && exit) gait.exit = undefined;
        if (waiting) st.react = waiting;
      }
    }
    if (vehicleSeat) rigid = false;
    // A laid fall lying is drawn as its ragdoll on every bone; on one, in the lying pose all share, the way its ragdoll lies.
    if (fallen?.down && fallen.drawn) {
      x = fallen.drawn[0]! - p.camX; y = fallen.drawn[1]! - p.camY; z = fallen.drawn[2]! - p.camZ;
    }
    const onOne = fallen?.down && rigid ? fallen : null;
    // A body toppled or getting up lies against the facing it had then (shared/anim/reactions.ts).
    st.facing = yaw / TAU;
    // Its hold is posed as its item says, which the server's hit test is given too (shared/anim/wield.ts).
    const equipped = gear ? gear[gearAt + GEAR_HELD]! : 0;
    wield(st, this.reg, equipped);
    const held = this.held[equipped] ?? null;
    const saw = !!held && held.chain >= 0 && st.action >>> 3 === HOLD_TOOL;
    // On one bone, a body toppled, getting up or waiting for its fall is drawn in the shared pose of the step it is at.
    const lying = this.sharedStep(onOne ? this.fallStep(onOne) : rigid && !fallen?.down && !seat && !vehicleSeat && !impaled ? lyingStep(st.react, tick) : -1), turnBy = this.turnBy;
    this.packet = p;
    const at = this.setOf(k, look, lookAt);
    const set = k.sets[at]!;
    const skating = vehicleSeat?.role === "skate";
    if (skating && this.skateSlot >= 0) {
      this.assets.wantClips(this.skateSlot);
      const set = this.assets.clips(this.skateSlot);
      if (set) { this.anim.addSkate(set); this.skateSlot = -1; }
    }
    const foot = skating || rider?.profile && (rider.targets[0]! & RIDER_SOLES) !== 0 ? this.partOf(set, gear, gearAt, SLOT_FEET) : -1;
    const hand = rider?.profile && (rider.targets[0]! & RIDER_GRIPS) !== 0 ? this.partOf(set, gear, gearAt, SLOT_HANDS) : -1;
    const standing = !rigid ? null : lying >= 0 ? this.lyingStandIn(kind, at, lying, st, onOne !== null) : this.standIn(kind, at, st, seat !== null, tick, impaled, rider, foot, hand);
    const stand = standing ? this.standInAt(p, standing) : -1;
    // A modelled body without a look gets the plain one, so its regions have colours.
    let view: Uint8Array | null = k.sets.length > 1 ? PLAIN : null;
    if (look) {
      for (let q = 0; q < LOOK_BYTES; q++) this.lookView[q] = look[lookAt + q]!;
      view = this.lookView;
      // Its hair and beard as grown by the tick drawn.
      view[LOOK_HAIR_LENGTH] = lengthAt(view[LOOK_HAIR_LENGTH]!, this.hairFrom, tick, this.hairRate);
      view[LOOK_BEARD_LENGTH] = lengthAt(view[LOOK_BEARD_LENGTH]!, this.hairFrom, tick, this.hairRate);
    }
    this.hairFrom = NO_CLOCK;
    if (view) this.hairOf(set, view, gear, gearAt);
    else this.hairMesh = this.beardMesh = -1;
    // A head drawn at its finest level with a face of its own takes the face rows, and long hair on it the guide rows
    // too, out of a seat (the vehicle fits are measured on hair that follows the head and chest), decided before the
    // bones are counted.
    const headMesh = set.slots[SLOT_HEAD]!;
    const faced = !rigid && !unseen && !headless && look !== null && headMesh >= 0 && this.headLevelAt(id, set, own ? 0 : Math.sqrt(x * x + y * y + z * z), own, rank) === 0 && this.faces.ready(headMesh);
    const groomed = faced && !seat && !vehicleSeat && this.hairMesh >= 0 && this.faces.groomed(this.hairMesh);
    const first = rigid && stand < 0 ? -1 : this.room(p, rigid ? 1 : faced ? HUMAN_BONES + FACE_ROWS + (groomed ? HAIR_ROWS : 0) : HUMAN_BONES, PARTS, !unseen);
    if (first < 0) {
      if (rigid && stand < 0 && !unseen) p.dropped++;
      return false;
    }
    if (view) lookColors(view, this.lookColor);
    // The viewer's own body in first person, up on its feet or swimming: its eye does not bend over with its back.
    const eyeOwn = !rigid && own && headless && !seat && !vehicleSeat && !impaled && st.stance !== STANCE_PRONE && !st.out && !st.dead && !fallen && !emoteOf(st.emote)?.chain;
    if (rigid) {
      if (seat) {
        writeRigid(p.bones, first * BONE_FLOATS, 0, 0, 0, 0, 1);
        inFrame(p.bones, first * BONE_FLOATS, 1, seat, seatAt, x, y, z);
      } else {
        const poseYaw = lying >= 0 ? yaw + turnBy + lyingStepTurn(st.react, st.facing, lying) : yaw;
        if (fallen && lying >= 0) this.writeFallen(p, first, standing!.solved, fallen, x, y, z, poseYaw);
        else writeRigid(p.bones, first * BONE_FLOATS, x, y, z, poseYaw, 1);
      }
    } else {
      // A laid fall lies posed as its ragdoll stepped to the tick it has reached, about where its body is now: as the
      // server judges a shot at it (server/combat.ts).
      if (fallen?.down) yaw = fallen.yaw;
      const g = this.gaitOf(id);
      advanceHuman(this.anim, g, st, tick, x + p.camX, z + p.camZ, yaw);
      const onFoot = !seat && !vehicleSeat && !impaled && !fallen && !turntable;
      const legs = onFoot ? survivorLegs() : null;
      g.trail = legs ? this.turnFeet(g, legs, yaw, tick, standsToTurn(st) ? (st.speed > 0 ? PLANT_EASE : PLANT_HOLD) : PLANT_DROP) : 0;
      if (!onFoot) g.planted?.reset();
      const solved = this.kept(g, HUMAN_BONES);
      const scales = view ? scalesOf(g, view, set.rest) : null;
      const ride = RIDE_CODE.code, revision = g.soles?.revision ?? 0;
      if (!skating) g.skate?.reset();
      const soles = ride && (skating || rider?.profile) ? (g.soles ??= ride.soles()).update(solesOf(set, ride).soles.get(foot) ?? null, set.rest, view) : null;
      if (revision !== (g.soles?.revision ?? 0)) { g.form = -1; g.skate?.reset(); }
      const gripRevision = g.grips?.revision ?? 0, targets = rider?.targets;
      const grips = ride && hand >= 0 && targets ? (g.grips ??= ride.grips()).update(set.grips.get(hand) ?? null, view, targets[RIDER_GRIP_RADIUS]!, targets[RIDER_GRIP_LOW]!, targets[RIDER_GRIP_HIGH]!, 0, targets[RIDER_FOREARM_ALIGNMENT] ?? 0) : null;
      if (gripRevision !== (g.grips?.revision ?? 0)) g.form = -1;
      g.kind = kind;
      if (g.riderProfile !== (rider?.profile ?? 0)) { g.form = -1; g.riderProfile = rider?.profile ?? 0; }
      const form = kind * 8 + at * 4 + (seat ? 1 : 0) + (impaled ? 2 : 0);
      const over = this.override !== null && this.override.id === id ? this.override : null;
      // A body reeling moves at least as fast as one walking; one toppling or getting up moves whole, so is posed each frame.
      const moving = seat || !st.grounded ? 0 : st.react !== 0 ? Math.max(g.speed, REACTING_SPEED) : Math.max(g.speed, turning(g)), whole = reactKind(st.react) >= REACT_FALL;
      const shock = !st.dead && !seat && !fallen && this.stings?.get(makeHandle(id, generation));
      if (this.due(g, form, id, Math.sqrt(x * x + y * y + z * z), unseen, moving, !!shock || own || vehicleSeat !== undefined || over !== null || fallen !== undefined || whole || this.springs.active(id))) {
        this.posingId = id;
        // The proportions hits are judged on, which a seat's fit is worked out for (shared/anim/seat-fit.ts).
        this.standard = k.sets[0]!.rest;
        this.eyeDrop = y;
        if (fallen?.down) fallenPose(fallen, fallen.x, fallen.y, fallen.z, fallen.yaw, set.rest, this.pose);
        else this.posing(st, tick, g, seat, seatAt, yaw, vehicleSeat, steers, scales, set, solved, impaled, rider, soles, grips, over, eyeOwn, saw);
        if (shock) {
          shock.contract(this.pose);
          solve(HUMAN, this.pose, solved, set.rest, scales, this.joints);
        }
        if (fallen && !fallen.down) blendFromFall(fallen, x + p.camX, y + p.camY, z + p.camZ, yaw, set.rest, fallen.risen, this.pose);
        if (fallen) {
          lookJoints(set.rest, scales, this.joints);
          solve(HUMAN, this.pose, solved, set.rest, scales, this.joints);
        }
        this.posingId = -1;
      }
      if (seat) {
        // A rider sits in its seat's whole frame, and leans, pitches and banks as the seat does.
        writeBones(p.bones, first * BONE_FLOATS, solved, set.rest, scales, 0, 0, 0, 0);
        inFrame(p.bones, first * BONE_FLOATS, HUMAN_BONES, seat, seatAt, x, y, z);
      } else if (vehicleSeat) {
        vehicleRotation(vehicleSeat, this.rotation);
        const ride = RIDE_CODE.code;
        if (ride) ride.seatOrigin(solved, vehicleSeat, g.seatDrop, this.rotation, this.origin, set.rest, g.seatSide, g.seatAhead);
        else this.plainOrigin(solved, vehicleSeat, set.rest, this.origin);
        if (own && headless && this.ownCamera && vehicleSeat.definition && seatMoveOf(st.react)) {
          if (scales) solve(HUMAN, REST_POSE, this.seatArmRest, set.rest, scales);
          const side = vehicleSeat.definition.entry[0] >= 0 ? 1 : -1;
          const door = vehicleSeat.vehicle?.doors[vehicleSeat.definition.door ?? -1];
          if (door && ARM_POSES.code?.ownSeatArms(this.pose, st.react, tick, side, door.openTicks, this.ownCamera, this.rotation, this.origin, scales ? this.seatArmRest.pos : set.rest, door.open))
            solve(HUMAN, this.pose, solved, set.rest, scales);
        }
        orientSolved(solved, this.rotation, this.mounted);
        x = this.origin[0]!; y = this.origin[1]!; z = this.origin[2]!; yaw = 0;
        writeBones(p.bones, first * BONE_FLOATS, this.mounted, set.rest, scales, x, y, z, 0);
      } else {
        if (eyeOwn) {
          const back = this.eyeRoom(solved, set.rest, y);
          x -= Math.sin(yaw) * back;
          z -= Math.cos(yaw) * back;
        }
        writeBones(p.bones, first * BONE_FLOATS, solved, set.rest, scales, x, y, z, yaw);
        if (shock) shock.follow(solved, x + p.camX, y + p.camY, z + p.camZ, yaw);
      }
      this.posed++;
      if (faced) {
        this.faced++;
        // Long hair made with guide rows is drawn made only on a body that takes them.
        const hair = groomed || !this.faces.groomed(this.hairMesh) ? this.hairMesh : -1;
        this.madeHead = this.faces.head(headMesh, look!, lookAt, scales ?? ONES, B_HEAD * 3, rank < 0 ? 0 : rank, hair, this.beardMesh);
        this.faceRows(p, first, this.madeHead.pivots, id, tick, own);
        if (groomed) {
          this.groomed++;
          this.hairMotion.rows(p.bones, first, set.rest, solved, id, tick, TICK_RATE, p.camX, p.camY, p.camZ);
        }
      }
      if (st.action >>> 3 === HOLD_CARRY) {
        // Where the palms are drawn, for the creature in them.
        const at = this.palmPool.pop() ?? new Float64Array(3);
        handsAt(seat ? this.mounted : solved, at);
        const s = Math.sin(yaw);
        const co = Math.cos(yaw);
        const mx = at[0]!, my = at[1]!, mz = at[2]!;
        at[0] = x + co * mx + s * mz;
        at[1] = y + my;
        at[2] = z + co * mz - s * mx;
        const was = this.palms.get(id);
        if (was) this.palmPool.push(was);
        this.palms.set(id, at);
      }
    }
    // The viewer's own body is as fine as the tier draws anything.
    const far = own ? 0 : Math.sqrt(x * x + y * y + z * z);
    // A tier that draws bodies flat starts at the first level every part has flat.
    const flatFrom = this.flatFrom(set);
    const least = flatBodies(this.assets.tier) ? flatFrom : 0;
    const relax = least === 0 && flatFrom > 0 ? TEXTURED_BODY_RELAX : 1;
    const lod = own ? this.assets.choose(set.error, 0, -1, least) : this.levelOf(id, set.error, far * relax, least);
    const finest = own || rank < 0 ? null : this.assets.tier.finestBodies, next = Math.min(1, set.error.length - 1);
    for (let slot = 0; slot < SLOT_COUNT; slot++) this.slotLod[slot] = finest && rank >= (finest[slot] ?? 0) ? Math.max(lod, next) : lod;
    // The head's next level errs least of the five, so its finest is held only as near as its own error asks.
    const head = set.slots[SLOT_HEAD]!;
    if (!own && head >= 0) {
      const level = this.assets.choose(this.assets.table.error[head]!, far * relax * this.assets.tier.bodyError, this.lastHead.get(id) ?? -1, least);
      this.lastHead.set(id, level);
      if (level > 0 && this.slotLod[SLOT_HEAD] === 0) this.slotLod[SLOT_HEAD] = next;
    }
    if (!unseen && this.slotLod.includes(0)) this.finestAt.set(id, this.frame);
    const s = this.shadows;
    const casts = s ? s.body(x, y, z, BODY_RADIUS) : 0;
    const part = this.part;
    part.lod = lod;
    part.far = far;
    part.stand = stand;
    part.first = first;
    part.sweep = -(this.sweep?.group(id, x, y, z) ?? 0);
    part.color = k.color;
    part.id = id;
    const atDoor = vehicleSeat && seatMoveOf(st.react);
    // The door and driver's coat occlude a hand reaching into the cabin.
    part.own = own && atDoor !== JACK_WIND && atDoor !== JACK_HAUL;
    part.casts = casts;
    part.rest = set.rest;
    const local = id >= 0 && id === this.ownBodyId && !unseen;
    for (let slot = 0; slot < SLOT_COUNT; slot++) {
      const worn = gear ? this.worn[gear[gearAt + GEAR_WORN + slot]!] : null;
      // A piece whose page has not come is asked for, and the body's own part stands in until it does.
      const cut = worn && worn.slot === slot ? (set.armor[worn.set]?.[slot] ?? -1) : -1;
      const piece = cut >= 0 && this.assets.known(cut) ? cut : -1;
      // Too far to tell plates from paint, a heavy outfit is drawn as the body's own part in its colours.
      const painted = piece >= 0 && !own && set.heavy[worn!.set] === 1 && lod === set.error.length - 1 && set.slots[slot]! >= 0;
      this.pieceAt[slot] = painted ? -1 : piece;
      this.armorAt[slot] = piece >= 0 ? 1 : 0;
      if (local && !(headless && slot === SLOT_HEAD)) {
        const mesh = piece >= 0 && !painted ? piece : set.slots[slot]!;
        if (mesh >= 0) this.assets.wantFirst(mesh, this.slotLod[slot]!, far);
      }
    }
    // A body seen only in the shadows wears nothing over its skin: its garments cast none.
    if (unseen) this.garmentAt.fill(-1);
    else this.dress(id, set, headless);
    const hide = unseen ? 0 : this.hideOf(id, gear, gearAt);
    if (local && !hide) this.joinWaist(set, far);
    const tint = view ? this.lookColor : colors;
    const tintAt = view ? 0 : colorAt;
    let sealed = false, trail = false, grip = -1;
    for (let slot = 0; slot < SLOT_COUNT; slot++) {
      const worn = gear ? this.worn[gear[gearAt + GEAR_WORN + slot]!] : null;
      const cut = worn && worn.slot === slot ? (set.armor[worn.set]?.[slot] ?? -1) : -1;
      const piece = cut >= 0 && this.assets.known(cut) ? cut : -1;
      const hidden = headless && slot === SLOT_HEAD;
      if (hidden && casts === 0) continue;
      const heavy = piece >= 0 && !own && set.heavy[worn!.set] === 1;
      part.lod = this.slotLod[slot]!;
      if (heavy && lod === set.error.length - 1 && set.slots[slot]! >= 0) {
        // Too far to tell plates from paint: the body's own part in the outfit's colours, a fifth of the triangles.
        const c = this.wornColor, dye = this.armorDye?.(id, slot) ?? 0;
        c.fill((dye & 0xff) || worn!.colors[0]);
        c[REGION_SECOND - REGION_BASE] = ((dye >>> 8) & 0xff) || worn!.colors[1];
        c[REGION_TRIM - REGION_BASE] = ((dye >>> 16) & 0xff) || worn!.colors[2];
        this.queuePart(set.slots[slot]!, c, 0, -1, unseen || hidden);
        if (slot === SLOT_HEAD) sealed = worn!.sealed;
        continue;
      }
      let close = -1;
      if (slot === SLOT_HANDS && eyeOwn && !unseen && part.lod === 0 && ARM_POSES.code && !seatMoveOf(st.react)) {
        close = this.paged(piece >= 0 ? set.closeGloves[worn!.set]! : set.closeHands);
        if (close >= 0) {
          this.assets.wantTextured(close, 0, 0);
          if (this.assets.held(close) !== 0) grip = this.room(p, 2 * GRIP_ROWS, 1, false);
          if (grip >= 0) {
            ARM_POSES.code.closeGrip(p.bones, first, grip, set.rest, st, saw);
            part.first = grip;
          } else close = -1;
        }
      }
      if (piece >= 0) {
        // The piece uses its own three colours or its slot's dye, and the body's colours for the other regions.
        const c = this.wornColor, dye = this.armorDye?.(id, slot) ?? 0;
        for (let q = 0; q < 6; q++) c[q] = view ? this.lookColor[q]! : colors[colorAt + q]!;
        c[REGION_MAIN - REGION_BASE] = (dye & 0xff) || worn!.colors[0];
        c[REGION_SECOND - REGION_BASE] = ((dye >>> 8) & 0xff) || worn!.colors[1];
        c[REGION_TRIM - REGION_BASE] = ((dye >>> 16) & 0xff) || worn!.colors[2];
        if (heavy) {
          // Never finer than the body beside it, and coarser sooner (HEAVY_RELAX).
          const level = Math.max(part.lod, this.assets.choose(set.error, far * this.assets.tier.bodyError * HEAVY_RELAX, this.lastHeavy.get(id) ?? -1));
          this.lastHeavy.set(id, level);
          part.lod = level;
        }
        this.queuePart(close >= 0 ? close : piece, c, 0, -1, unseen || hidden);
        part.lod = this.slotLod[slot]!;
        if (worn!.vented && (slot !== SLOT_FEET || st.bootJets) && st.jet && !st.grounded && st.mode !== MODE_SWIM && !seat && !vehicleSeat && !st.dead && !st.out) {
          if (slot !== SLOT_FEET) trail = st.jetMode === JET_BOOST && !unseen && !hidden;
          const vents = set.vents[worn!.set * SLOT_COUNT + slot]!;
          if (vents >= 0 && !unseen && !hidden && this.assets.known(vents)) {
            // The fixed housings already cast with the cuirass. Exhaust never enters a shadow cascade.
            part.casts = 0;
            this.queuePart(vents, c, 0, -1, false);
            part.casts = casts;
          }
        }
        if (slot === SLOT_HEAD) sealed = worn!.sealed;
      }
      // Open headgear keeps the underlying face visible.
      const body = set.slots[slot]!;
      if (body >= 0 && (piece < 0 || (slot === SLOT_HEAD && !sealed))) {
        // A head with face rows draws its own made head at its finest level, which reads them; any other the pack's.
        part.made = slot === SLOT_HEAD && faced && part.lod === 0 && !(unseen || hidden) && this.madeHead ? this.madeHead.slot : 0;
        this.queuePart(close >= 0 ? close : body, tint, tintAt, -1, unseen || hidden, hide);
        part.made = 0;
      }
      if (close >= 0) part.first = first;
    }
    if (trail) this.cards?.thrusterPlumes.addSuit(p, first, set.rest, st.bootJets, tick, id, 1);
    this.queueGarments(tint, tintAt);
    // Hair and a beard go with the head, made with a made head at its finest level; wings and what is held with the hands.
    part.lod = this.slotLod[SLOT_HEAD]!;
    if (view && (!headless || casts !== 0)) {
      const made = faced && part.lod === 0 && !(unseen || headless) && this.madeHead !== null;
      part.made = made ? this.madeHead!.hair : 0;
      if (this.hairMesh >= 0) this.queuePart(this.hairMesh, tint, tintAt, -1, unseen || headless);
      part.made = made ? this.madeHead!.beard : 0;
      if (this.beardMesh >= 0) this.queuePart(this.beardMesh, tint, tintAt, -1, unseen || headless);
      part.made = 0;
    }
    // Under an open glider each hand has a wing on its prop bone, and what the body held is put away
    // (planning/workstreams/glider.md). An observer is not told which glider, and there is one kind.
    part.lod = this.slotLod[SLOT_HANDS]!;
    const wings = st.glide && !st.grounded && !impaled && !seat && !vehicleSeat && !st.dead && !st.out ? this.wings : null;
    if (wings) {
      if (wings.right >= 0) this.queuePart(wings.right, tint, tintAt, B_PROP_R, unseen);
      if (wings.left >= 0) this.queuePart(wings.left, tint, tintAt, B_PROP_L, unseen);
    }
    const inHand = !wings && !impaled && vehicleSeat?.weapons !== false && seatMoveOf(st.react) !== JACK_HAUL ? held : null;
    // A soul ball is out of the hand from its release to its catch where a show draws it (client/core/soul-show.ts).
    const ball = inHand !== null && this.reg.holdPose[inHand.item] === POSE_BALL;
    if (ball) {
      const knuckle = B_FINGERS_R * 3, shell = this.assets.manifest.meshes[inHand.mesh]!;
      // The pads touch the shell four centimetres behind the knuckles and two below their joints.
      this.ballGrip[0] = set.rest[knuckle]! + 0.04;
      this.ballGrip[1] = set.rest[knuckle + 1]! - 0.02 - shell.half[1];
      this.ballGrip[2] = set.rest[knuckle + 2]! - 0.006;
      if (eyeOwn) {
        // Rotate around the shell centre and keep the palm's position even on scaled hands.
        const center = this.ballGrip, m = p.bones;
        for (let axis = 0; axis < 3; axis++) {
          const h = (grip >= 0 ? grip : first + B_HAND_R) * BONE_FLOATS + axis * 4;
          const b = (first + B_PROP_R) * BONE_FLOATS + axis * 4;
          m[b + 3] = m[h + 3]! + (m[h]! - m[b]!) * center[0]! + (m[h + 1]! - m[b + 1]!) * center[1]! + (m[h + 2]! - m[b + 2]!) * center[2]!;
        }
      }
    }
    if (inHand && !(st.sportGrip && (st.action & 7) === ACT_COOL) && !(ball && castAway(st, tick) && this.ballFlown?.(id) === true)) {
      this.queuePart(inHand.mesh, tint, tintAt, inHand.bone, unseen, 0, ball ? this.ballGrip : undefined, id === this.ownBodyId ? this.ownTool?.tint : 0);
      const motion = inHand.chain >= 0 && !rigid && !unseen && far < 18 && ARM_POSES.code?.chainsaw;
      if (motion) {
        const start = this.room(p, motion.links, 1, false);
        if (start >= 0) {
          motion.drive(p.bones, start, first + inHand.bone, set.rest, st, tick, id !== this.ownBodyId || !this.ownSawEmpty);
          part.first = start;
          this.queuePart(inHand.chain, null, 0, -1, false);
          part.first = first;
        }
      }
    }
    if (!unseen) this.noteBall(p, st, tick, inHand?.item ?? 0, ball ? inHand.bone : -1, first, stand, id, yaw, x, y, z);
    if (inHand && inHand.has !== 0 && !rigid) this.holding(p, inHand, st, tick, set.rest, first, id, own, unseen, x, y, z);
    return true;
  }

  /**
   * A body posed this frame holds an item with places on it: they are kept for heldPoint, and its round is drawn where it
   * is: in the tube while loaded, in the off hand from the pouch to the muzzle, and sliding home from there.
   */
  private holding(p: FramePacket, h: Held, st: AnimState, tick: number, rest: Float32Array, first: number, id: number, own: boolean, unseen: boolean, x: number, y: number, z: number): void {
    const bones = p.bones, reg = this.reg;
    let n = -1, old = -1;
    const far = id !== this.ownBodyId && x * x + y * y + z * z > NOTE_NEAR * NOTE_NEAR;
    for (let k = 0; !far && k < this.notes; k++) {
      if (this.noteId[k] === id) { n = k; break; }
      if (old < 0 && this.noteFrame[k]! < this.frame - 1) old = k;
    }
    if (n < 0 && !far) n = old >= 0 ? old : this.notes < HELD_NOTES ? this.notes++ : -1;
    if (n < 0 && id === this.ownBodyId) n = HELD_NOTES - 1;
    const m = (first + h.bone) * BONE_FLOATS, r = h.bone * 3;
    if (n >= 0) {
      this.noteId[n] = id;
      this.noteFrame[n] = this.frame;
      this.noteHas[n] = h.has;
      this.noteItem[n] = h.item;
      const at = this.noteAt, o = n * NOTE_FLOATS, c = m + h.axis;
      at[o] = x + p.camX; at[o + 1] = y + p.camY; at[o + 2] = z + p.camZ;
      // The bone's column carries the barrel's way through the same pose as the mesh.
      at[o + NOTE_AXIS] = bones[c]!; at[o + NOTE_AXIS + 1] = bones[c + 4]!; at[o + NOTE_AXIS + 2] = bones[c + 8]!;
      for (let k = 0; k < 3; k++) {
        // A vertex of the held mesh goes through its bone from where the bone rests, and so does a place on it.
        const q = k * 3, pt = reg.heldPoints[h.item] ?? NO_POINTS, vx = rest[r]! + pt[q]!, vy = rest[r + 1]! + pt[q + 1]!, vz = rest[r + 2]! + pt[q + 2]!;
        at[o + 3 + k * 3] = bones[m]! * vx + bones[m + 1]! * vy + bones[m + 2]! * vz + bones[m + 3]! + p.camX;
        at[o + 4 + k * 3] = bones[m + 4]! * vx + bones[m + 5]! * vy + bones[m + 6]! * vz + bones[m + 7]! + p.camY;
        at[o + 5 + k * 3] = bones[m + 8]! * vx + bones[m + 9]! * vy + bones[m + 10]! * vz + bones[m + 11]! + p.camZ;
      }
    }
    if (h.round < 0) return;
    // What is loaded is not told of another: its tube is empty from its shot until its reload pushes a round home.
    const g = this.gaitOf(id), act = st.action & 7;
    let e = act === ACT_NONE ? 0 : (tick - st.actionStart) % 256;
    if (e < 0) e += 256;
    if (e > 250) e = 0;
    const share = act === ACT_RELOAD ? launcherReloadShare(st, e) : -1;
    if (g.tube !== h.item) { g.tube = h.item; g.tubeEmpty = false; }
    if (act === ACT_COOL || (share >= 0 && share < LAUNCHER_HOME)) g.tubeEmpty = true;
    else if (share >= LAUNCHER_HOME) g.tubeEmpty = false;
    const loaded = own && this.ownRounds >= 0 ? this.ownRounds > 0 || share >= LAUNCHER_HOME : !g.tubeEmpty;
    if (unseen) return;
    const q = HELD_ROUND * 3, pt = reg.heldPoints[h.item] ?? NO_POINTS;
    if (share >= LAUNCHER_FETCHED && share < LAUNCHER_AT_MUZZLE) this.roundOn(p, h.round, first + B_PROP_L, rest[B_PROP_L * 3]!, rest[B_PROP_L * 3 + 1]!, rest[B_PROP_L * 3 + 2]! - ROUND_HELD, own, id);
    else if (share >= LAUNCHER_AT_MUZZLE && share < LAUNCHER_HOME) {
      const k = (share - LAUNCHER_AT_MUZZLE) / (LAUNCHER_HOME - LAUNCHER_AT_MUZZLE);
      this.roundOn(p, h.round, first + h.bone, rest[r]! + pt[q]!, rest[r + 1]! + pt[q + 1]!, rest[r + 2]! + pt[q + 2]! + ROUND_SLIDE * (1 - k * k * (3 - 2 * k)), own, id);
    } else if (loaded) this.roundOn(p, h.round, first + h.bone, rest[r]! + pt[q]!, rest[r + 1]! + pt[q + 1]!, rest[r + 2]! + pt[q + 2]!, own, id);
  }

  /** Queues the rigid mesh `mesh` as bone `bone` of this frame carries the point (vx, vy, vz) of its body's rest. */
  private roundOn(p: FramePacket, mesh: number, bone: number, vx: number, vy: number, vz: number, own: boolean, id: number): void {
    const first = this.room(p, 1, 1, false);
    if (first < 0) return;
    const b = p.bones, m = bone * BONE_FLOATS, o = first * BONE_FLOATS;
    for (let row = 0; row < 3; row++) {
      const i = m + row * 4;
      b[o + row * 4] = b[i]!;
      b[o + row * 4 + 1] = b[i + 1]!;
      b[o + row * 4 + 2] = b[i + 2]!;
      b[o + row * 4 + 3] = b[i]! * vx + b[i + 1]! * vy + b[i + 2]! * vz + b[i + 3]!;
    }
    showMaterials(this.assets, mesh, Math.sqrt(b[o + 3]! * b[o + 3]! + b[o + 7]! * b[o + 7]! + b[o + 11]! * b[o + 11]!), 1);
    const n = this.count++;
    this.key[n] = mesh * this.levels;
    this.firstBone[n] = first;
    this.region0[n] = 0;
    this.colors.fill(0, n * 6, n * 6 + 6);
    this.id[n] = id;
    this.near[n] = own ? OWN : SEEN;
    this.mask[n] = 0;
    this.offset.fill(0, n * 3, n * 3 + 3);
  }

  /**
   * Where place `which` (HELD_MUZZLE, HELD_VENT, HELD_ROUND) of the item body `id` holds is in the world, from its prop
   * bone as it was last posed, into `out`. False for a body not posed in the last frame, or whose item has no such place.
   */
  heldPoint(id: number, which: number, out: Float64Array | number[]): boolean {
    for (let k = 0; k < this.notes; k++) if (this.noteId[k] === id) return this.noted(k, which, out);
    return false;
  }

  /**
   * The same for the held gun that fired `source`, with `axis` the unit way its barrel points (emitters.ts): the
   * viewer's own, the body the round names, else the nearest under where its line starts, a body's eye.
   */
  firedFrom(source: ShotSource, which: number, out: Float64Array | number[], axis?: Float64Array | number[]): boolean {
    if (source.kind === SOURCE_SADDLE) {
      const g = this.gaits.get(source.id);
      if (which !== HELD_MUZZLE || !g?.shown || g.shownFrame < this.frame - 1) return false;
      const pulse = this.reg.saddlePulse[g.shownSaddle];
      if (!pulse || pulse.ammo !== source.ammo) return false;
      const socket = this.creatures[g.kind]?.anim.rig.sockets.get(pulse.sockets[source.barrel ?? 0]!);
      if (!socket) return false;
      const at = this.muzzleFrame;
      seatFrame(g.shown, socket, 0, 0, 0, g.shownYaw, at, 0);
      out[0] = g.shownX + g.shownSize * at[0]!;
      out[1] = g.shownY + g.shownSize * at[1]!;
      out[2] = g.shownZ + g.shownSize * at[2]!;
      if (axis) { axis[0] = at[5]!; axis[1] = at[8]!; axis[2] = at[11]!; }
      return true;
    }
    const n = this.nearestGun(source, which);
    if (n < 0 || !this.noted(n, which, out)) return false;
    if (!axis) return true;
    const o = n * NOTE_FLOATS + NOTE_AXIS, at = this.noteAt;
    const length = Math.hypot(at[o]!, at[o + 1]!, at[o + 2]!);
    if (length < 1e-6) return false;
    for (let i = 0; i < 3; i++) axis[i] = at[o + i]! / length;
    return true;
  }

  private nearestGun(source: ShotSource, which: number): number {
    let best = -1, near = SHOOTER_NEAR * SHOOTER_NEAR;
    const at = this.noteAt, { x, y, z, ammo, own, id } = source;
    for (let k = 0; k < this.notes; k++) {
      if (this.noteFrame[k]! < this.frame - 1 || (this.noteHas[k]! & (1 << which)) === 0) continue;
      if ((this.noteId[k] === this.ownBodyId) !== own) continue;
      if (id >= 0 && this.noteId[k] !== id) continue;
      // The viewer's own gun and a named shooter's are theirs whatever they fired.
      if (own || id >= 0) return k;
      if (ammo && !this.held[this.noteItem[k]!]!.fires.includes(ammo)) continue;
      const o = k * NOTE_FLOATS, dx = at[o]! - x, dy = y - at[o + 1]!, dz = at[o + 2]! - z, d = dx * dx + dz * dz;
      if (d < near && dy > -0.5 && dy < SHOOTER_TALL) { near = d; best = k; }
    }
    return best;
  }

  private noted(k: number, which: number, out: Float64Array | number[]): boolean {
    if (this.noteFrame[k]! < this.frame - 1 || (this.noteHas[k]! & (1 << which)) === 0) return false;
    const o = k * NOTE_FLOATS + 3 + which * 3;
    out[0] = this.noteAt[o]!;
    out[1] = this.noteAt[o + 1]!;
    out[2] = this.noteAt[o + 2]!;
    return true;
  }

  /**
   * How far back along its facing the viewer's body in first person is drawn from where it stands, its posed bones in
   * `solved` on `rest`, its origin `y` under the camera: just as far as puts the front of its neck's opening and the tops
   * of its shoulders behind the bottom edge of the view, and nothing while they are out of view already. The eye is over
   * its origin, as on foot it is.
   */
  private eyeRoom(solved: Solved, rest: Float32Array, y: number): number {
    const c = B_UPPER_CHEST * 3, n = B_NECK * 3, at = this.opening;
    // The bottom edge of the view goes down at `edge` below level; past a quarter turn it leans back under the eye.
    const edge = this.eye.half - this.eye.pitch + VIEW_MARGIN;
    if (edge <= 0 || edge >= Math.PI) return 0;
    const lean = Math.cos(edge) / Math.sin(edge);
    boneToModel(solved, B_UPPER_CHEST, -rest[c]!, rest[n + 1]! - OPENING_BELOW - rest[c + 1]!, rest[n + 2]! + OPENING_AHEAD - rest[c + 2]!, at);
    let back = pastEdge(at, y, lean);
    for (let side = 1; side >= -1; side -= 2) {
      boneToModel(solved, side > 0 ? B_SHOULDER_L : B_SHOULDER_R, side * SHOULDER_OUT, SHOULDER_UP, 0, at);
      back = Math.max(back, pastEdge(at, y, lean));
    }
    return back;
  }

  /**
   * Works out a survivor's pose into `solved`: from its state at `tick` and its gait, seated in a saddle `seat` or a
   * vehicle's, aiming from there, and stretched by its look's `scales`. On foot, `upright` keeps its back out of its look
   * (humanPose).
   */
  private posing(st: AnimState, tick: number, g: Stride, seat: Float64Array | null, seatAt: number, yaw: number, vehicleSeat: VehicleSeatPose | undefined, steers: boolean, scales: Float32Array | null, set: BodySet, solved: Solved, impaled = false, rider?: RiderFit, soles: Float64Array | null = null, grips: Float64Array | null = null, over: { clip: Clip; frame: number } | null = null, upright = false, saw = false): void {
    g.seatDrop = g.seatSide = g.seatAhead = 0;
    const ride = RIDE_CODE.code;
    if (vehicleSeat && !over && !impaled && !ride) {
      this.plainSeated(vehicleSeat, set.rest, scales, solved);
      return;
    }
    if (vehicleSeat && !over && !impaled && ride) {
      const spring = this.posingId >= 0 && this.springs.active(this.posingId) ? this.spring : undefined;
      const skate = vehicleSeat.role === "skate" ? g.skate ??= ride.skate() : undefined;
      if (skate) {
        skate.speed = vehicleSeat.skateSpeed ?? g.speed;
        skate.worldX = vehicleSeat.x + (this.packet?.camX ?? 0);
        skate.worldZ = vehicleSeat.z + (this.packet?.camZ ?? 0);
      }
      g.seatDrop = ride.poseSeated(this.anim, st, tick, vehicleSeat, set.rest, scales, this.pose, solved, ride.mount, spring, this.standard, false, skate, soles);
      g.seatSide = ride.seatFit.side; g.seatAhead = ride.seatFit.ahead;
      return;
    }
    if (over) sampleClip(over.clip, over.frame, this.pose);
    else if (impaled) {
      humanPose(this.anim, st, tick, this.pose, g);
      poseImpaled(this.pose);
    } else if (vehicleSeat || seat) {
      if (ride) ride.occupantPose(this.anim, st, tick, this.pose, vehicleSeat, seat, seatAt, yaw, steers, rider?.posture, ride.mount, this.seatedHeadTurn);
      else this.sitPlainly();
    }
    else {
      if (st.emote !== 0 && !this.anim.emotes[st.emote]) this.wantEmotes();
      humanPose(this.anim, st, tick, this.pose, g, upright);
    }
    this.spring(this.pose, solved);
    // On foot its joints over the hips are the hit body's, so its head goes where shots are judged (look.ts).
    const onFoot = !seat && !vehicleSeat && !impaled;
    if (onFoot) lookJoints(set.rest, scales, this.joints);
    solve(HUMAN, this.pose, solved, set.rest, scales, onFoot ? this.joints : undefined);
    if (onFoot && scales) plantLookFeet(this.pose, solved, scales, set.rest);
    if (onFoot && g.planted) this.plantFeet(g.planted, g.trail, set.rest, scales, solved, upright);
    const arms = ARM_POSES.code;
    if (arms && (upright || saw && onFoot && !st.out && !st.dead && !st.emote && !over)) {
      if (!g.armRest) {
        g.armRest = new Solved(HUMAN_BONES);
        solve(HUMAN, REST_POSE, g.armRest, set.rest, scales, this.joints);
      }
      const ahead = upright ? this.eyeRoom(solved, set.rest, this.eyeDrop) : 0;
      if (saw) {
        arms.chainsaw.pose(this.pose, g.armRest.pos, st, tick, upright ? -this.eyeDrop : 0, ahead, this.eye.pitch, this.posingId !== this.ownBodyId || !this.ownSawEmpty,
          g.phase, g.speed, g.sawMotion ??= new Float64Array(3), this.joints, scales);
        solve(HUMAN, this.pose, solved, set.rest, scales, this.joints);
        return;
      }
      const guard = g.punchGuard ??= new arms.PunchGuard();
      const tool = st.action >>> 3 === HOLD_TOOL ? g.toolCarry ??= new arms.ToolCarry() : undefined;
      tool?.step(st, tick, g.speed, yaw, this.eye.pitch, this.eye.verticalSpeed);
      if (arms.ownArms(this.pose, st, tick, -this.eyeDrop, ahead, this.eye.pitch, g.phase, g.speed, guard, g.armRest.pos, this.eye.half, this.eye.aspect, tool, this.eye, this.ownTool?.move) ||
          arms.weaponGrip(this.pose, st, tick, -this.eyeDrop, ahead, this.eye.pitch, g.phase, g.speed, g.armRest.pos, this.eye.half, this.eye.aspect, this.joints)) {
        solve(HUMAN, this.pose, solved, set.rest, scales, this.joints);
      }
    } else g.punchGuard?.lower();
    if (st.sportGrip && onFoot && st.stance !== STANCE_PRONE && !st.dead && !st.out && !st.emote) {
      const eye = upright ? { y: -this.eyeDrop, ahead: this.eyeRoom(solved, set.rest, this.eyeDrop), pitch: this.eye.pitch } : undefined;
      sportCenter(st, tick, this.sportCenter, eye);
      solved.pos.set(this.sportCenter, B_PROP_R * 3);
    }
    if (rider?.profile && seat) ride?.fitRiderControls(this.pose, solved, set.rest, scales, rider.targets, riderHands(steers, rider.targets, st), undefined, soles, grips);
    if (vehicleSeat?.definition) ride?.fitSeatControls(this.pose, solved, set.rest, scales, vehicleSeat.definition, vehicleSeat.steering);
  }

  /**
   * Puts a survivor's planted feet where they stand (planted.ts), its body moved so its upper chest stands where it is
   * hit however its hips trail. In first person it is drawn pushed back from where it stands, and its feet turn about there.
   */
  private plantFeet(planted: Planted, trail: number, rest: Float32Array, scales: Float32Array | null, solved: Solved, upright: boolean): void {
    const moved = this.trailMoved;
    moved[0] = moved[1] = 0;
    if (trail !== 0) {
      trailShift(solved, trail, moved);
      this.pose.root[0]! += moved[0]!;
      this.pose.root[2]! += moved[1]!;
      for (let i = 0; i < solved.pos.length; i += 3) {
        solved.pos[i]! += moved[0]!;
        solved.pos[i + 2]! += moved[1]!;
      }
    }
    const pivot = upright ? this.eyeRoom(solved, rest, this.eyeDrop) : 0;
    if (planted.fit(survivorLegs()!, HUMAN, this.pose, solved, pivot, trail, moved[0]!, moved[1]!)) solve(HUMAN, this.pose, solved, rest, scales, this.joints);
  }
  private readonly trailMoved = new Float64Array(2);

  /**
   * Queues mesh `m` of the survivor `add` is adding, tinted from `tint` at `tintAt`, hung on `bone` for a held item, and
   * for its shadow `only`, its skin zones `hide` left undrawn. It casts whole.
   */
  private queuePart(m: number, tint: Uint8Array | null, tintAt: number, bone: number, only: boolean, hide = 0, centerAt?: Float64Array, solid = 0): void {
    const part = this.part;
    // Only the zones this level holds split its draw, and a mesh hidden whole is drawn into the shadows alone.
    if (hide !== 0) {
      const held = this.zonesIn(m, part.lod);
      hide &= held;
      if (hide !== 0 && hide === held) {
        only = true;
        hide = 0;
      }
    }
    const n = this.count++;
    if (!only && solid) this.assets.want(m, part.lod, part.far);
    else if (!only) this.assets.wantTextured(m, part.lod, part.far);
    // A negative layer groups a solid mesh apart from other instances that keep their materials.
    const key = this.keyOf(m * this.levels + part.lod, -solid, part.stand, only ? 0 : hide, part.sweep, only ? 0 : part.made);
    this.key[n] = key < 0 ? 0 : key;
    this.firstBone[n] = part.first;
    this.region0[n] = part.color;
    for (let q = 0; q < 6; q++) this.colors[n * 6 + q] = tint ? tint[tintAt + q]! : 0;
    this.id[n] = part.id;
    this.near[n] = key < 0 ? NONE : only ? CASTS : part.own ? OWN : SEEN;
    this.mask[n] = part.casts === 0 ? 0 : part.casts & this.shadows!.mesh(m);
    if (centerAt) {
      const center = this.assets.manifest.meshes[m]!.center;
      for (let a = 0; a < 3; a++) this.offset[n * 3 + a] = centerAt[a]! - center[a]!;
    } else {
      for (let a = 0; a < 3; a++) this.offset[n * 3 + a] = bone < 0 ? 0 : part.rest![bone * 3 + a]!;
    }
  }

  /** Snaps the body being posed back where a blow landed (impact-springs.ts), from the pose it was last solved in. */
  private readonly spring = (pose: Pose, solved: Solved): void => {
    if (this.posingId >= 0 && this.springs.active(this.posingId)) this.springs.apply(this.posingId, HUMAN, pose, solved);
  };

  /** Poses `this.pose` seated as `role`, its arms on a wheel turned `steering`, its upper body from `upper` where given. */
  private seatedPose(role: MountMotionRole, tick: number, steering: number | undefined, upper: Pose | undefined): void {
    const input = this.seating;
    input.role = role;
    input.tick = tick;
    input.steering = steering;
    input.upper = upper;
    const ride = RIDE_CODE.code;
    if (ride) ride.mountPose(ride.mount, input, this.pose);
    else this.sitPlainly();
  }

  /** Sits `this.pose` plainly, or stands it, and asks for the riders' code for a page that has not (vehicle-load.ts). */
  private sitPlainly(standing = false): void {
    if (standing) humanPose(this.anim, STANDING, 0, this.pose);
    else poseSitting(this.pose);
    askVehicles().catch(() => {});
  }

  /** Poses a body plainly in `seat` until the riders' code comes: standing on a board, else sitting. */
  private plainSeated(seat: OccupantSeat, rest: Float32Array, scales: Float32Array | null, solved: Solved): void {
    this.sitPlainly(seat.role === "skate");
    solve(HUMAN, this.pose, solved, rest, scales);
  }

  /** The origin that puts a plainly seated body's hips at its seat, or a plain skater's rest hips over its board. */
  private plainOrigin(solved: Solved, seat: OccupantSeat, rest: Float32Array, out: Float64Array | number[]): void {
    const at = this.plainAt;
    at[0] = seat.x; at[1] = seat.y; at[2] = seat.z;
    mountOrigin(solved, at, this.rotation, out, seat.role === "skate" ? rest : undefined);
  }
  private readonly plainAt = new Float64Array(3);

  /** The cards drawn on vehicles, null until the riders' code has come (ride-load.ts). */
  rideCards(): RideCards | null {
    if (!this.cards && RIDE_CODE.code) {
      this.cards = RIDE_CODE.code.cards();
      this.cards.thrusterPlumes.pictures(this.pictures);
    }
    return this.cards;
  }

  /** The pack's pictures the thruster plumes draw with. */
  set cardPictures(details: PackDetails | undefined) {
    this.pictures = details;
    this.cards?.thrusterPlumes.pictures(details);
  }

  /** Riders posed plainly before the riders' code came are posed anew, and their stand-ins made again. */
  private rideCame(): void {
    this.rideHere = true;
    for (let kind = 0; kind < this.kinds.length; kind++) if (this.kinds[kind]) this.standIns[kind * 2] = this.standIns[kind * 2 + 1] = [];
    this.riderStandIns.clear();
    for (const g of this.gaits.values()) g.form = -1;
  }

  /** `vehicleRotation` of a vehicle turned `yaw`, `pitch` and `roll`, or as its pose's quaternion says where it has one. */
  private turn(vehicle: VehicleRenderPose | undefined, yaw: number, pitch: number, roll: number, out: Float64Array): void {
    const f = this.turnFrame;
    f.yaw = yaw;
    f.pitch = pitch;
    f.roll = roll;
    f.qx = vehicle?.qx;
    f.qy = vehicle?.qy;
    f.qz = vehicle?.qz;
    f.qw = vehicle?.qw;
    vehicleRotation(f, out);
  }

  /**
   * Queues a rigid mesh that has its own position and direction, such as an arrow in the air. Its origin goes to (x, y, z)
   * relative to the camera and its +Z along the unit direction (dx, dy, dz), stretched `length` times along it and `wide`
   * times across. It is drawn through the bone path with one bone, which gives it a tilt and a size as well as a facing.
   * `region0` is the palette colour of its first colour region, for a mesh that has one. `roll` turns it about its direction.
   * False when the frame has no room left, and then it is counted dropped.
   */
  loose(p: FramePacket, mesh: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, length: number, wide = 1, region0 = 0, roll = 0, near = false): boolean {
    const first = this.room(p, 1, 1);
    if (first < 0) return false;
    this.poseLoose(p, first, x, y, z, dx, dy, dz, length, wide, roll);
    showMaterials(this.assets, mesh, Math.sqrt(x * x + y * y + z * z), wide);
    const n = this.count++;
    this.key[n] = mesh * this.levels;
    this.firstBone[n] = first;
    this.region0[n] = 0;
    this.colors.fill(0, n * 6, n * 6 + 6);
    this.colors[n * 6] = region0;
    this.id[n] = 0;
    this.near[n] = near ? OWN : SEEN;
    this.mask[n] = 0;
    this.offset.fill(0, n * 3, n * 3 + 3);
    return true;
  }

  /** Updates the transform of an already queued effect after its parent's bones are posed. */
  poseLoose(p: FramePacket, first: number, x: number, y: number, z: number, dx: number, dy: number, dz: number, length: number, wide: number, roll = 0): void {
    // Right is level and square to the direction. Up is the direction crossed with right, so the basis keeps its handedness.
    let rx = dz;
    let ry = 0;
    let rz = -dx;
    const rl = Math.sqrt(rx * rx + rz * rz);
    if (rl < 1e-6) {
      rx = 1;
      rz = 0;
    } else {
      rx /= rl;
      rz /= rl;
    }
    let ux = dy * rz;
    let uy = dz * rx - dx * rz;
    let uz = -dy * rx;
    if (roll !== 0) {
      // Rolled about its direction by `roll` radians: right and up turn into each other.
      const c = Math.cos(roll), s = Math.sin(roll), ax = rx, az = rz;
      rx = ax * c + ux * s; ry = uy * s; rz = az * c + uz * s;
      ux = ux * c - ax * s; uy = uy * c; uz = uz * c - az * s;
    }
    const o = first * BONE_FLOATS;
    const b = p.bones;
    b[o] = rx * wide;
    b[o + 1] = ux * wide;
    b[o + 2] = dx * length;
    b[o + 3] = x;
    b[o + 4] = ry * wide;
    b[o + 5] = uy * wide;
    b[o + 6] = dy * length;
    b[o + 7] = y;
    b[o + 8] = rz * wide;
    b[o + 9] = uz * wide;
    b[o + 10] = dz * length;
    b[o + 11] = z;
  }

  /**
   * Writes the viewer's own body when `own`, and every other body otherwise. With `cast`, the instances of a draw are
   * ordered by the cascades they cast into, each run of them a caster; and after the viewer's own body come the
   * instances that only cast, which no draw takes.
   */
  flush(p: FramePacket, writer: InstanceWriter, own: boolean, draw: DrawFn, cast: CastFn | null = null): void {
    this.placeHeld(p);
    this.group(p, writer, own ? OWN : SEEN, draw, cast, DRAW_SKINNED | DRAW_PLAIN | (own ? DRAW_NEAR : 0));
    if (own && cast) this.group(p, writer, CASTS, null, cast, DRAW_SKINNED | DRAW_PLAIN);
  }

  /** The instances queued so far this frame. */
  get queued(): number {
    return this.count;
  }

  /** Marks the instances queued from `from` on as the figure's, which neither flush takes and nothing casts (figure-late.ts). */
  figure(from: number): void {
    for (let i = from; i < this.count; i++) if (this.near[i] !== NONE) this.near[i] = FIGURE;
  }

  /** Writes the figure's instances, a draw for each key. */
  flushFigure(p: FramePacket, writer: InstanceWriter, draw: DrawFn): void {
    this.group(p, writer, FIGURE, draw, null, DRAW_SKINNED | DRAW_PLAIN);
  }

  /** Writes the instances queued as `want`, a draw for each key unless `draw` is null. */
  /** The meshes of kinds that show other than warm in a heat view, and how (packet.ts HEAT_); the rest are warm. */
  private readonly meshHeat = new Map<number, number>();
  /** A visor's heat view is on this frame (the scene sets it): only then do bodies' draws say how hot they are. */
  heatView = false;

  private group(p: FramePacket, writer: InstanceWriter, want: number, draw: DrawFn | null, cast: CastFn | null, flags: number): void {
    // Counts are all 0 between groups: each key's is cleared once its draw is made.
    const counts = this.counts, used = this.used;
    const byMask = cast ? this.maskCounts : null;
    let any = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.near[i] !== want) continue;
      if (counts[this.key[i]!]!++ === 0) used[any++] = this.key[i]!;
      if (byMask) byMask[this.key[i]! * MASKS + this.mask[i]!]!++;
    }
    if (any === 0) return;
    // In key order, as a walk of every key made them.
    used.subarray(0, any).sort();
    const printed = this.printedKey;
    if (this.printedCount > 0) for (let q = 0; q < this.printedCount; q++) if (this.near[this.printedAt[q]!] === want) printed[this.key[this.printedAt[q]!]!] = 1;
    let total = p.transientCount;
    for (let u = 0; u < any; u++) {
      const k = used[u]!;
      this.cursor[k] = total;
      const x = (k - this.plain) * EXTRA_FIELDS;
      const key = x < 0 ? k : this.extra[x]!;
      const stand = x < 0 ? -1 : this.extra[x + 2]!;
      const mesh = Math.floor(key / this.levels), lod = key % this.levels;
      // Bodies standing in a pose on one bone are a draw of their own. Each shows as hot as its kind in a heat view.
      const f = (stand >= 0 ? flags | DRAW_ONE_BONE : flags) | (this.heatView ? (this.meshHeat.get(mesh) ?? HEAT_WARM) << DRAW_HEAT_SHIFT : 0) | (printed[k] === 1 ? DRAW_PRINTED : 0);
      printed[k] = 0;
      const effect = x < 0 ? 0 : this.extra[x + 4]!;
      this.glowNow = effect < DIGIT_KEY ? effect : 0;
      this.digitNow = effect < DIGIT_KEY ? 0 : effect - DIGIT_KEY + 1;
      const sweep = this.glowNow < 0 ? this.sweep!.heights[-this.glowNow] : undefined;
      draw?.(mesh, lod, total, counts[k]!, f, x < 0 ? 0 : this.extra[x + 1]!, stand < 0 ? 0 : stand, x < 0 ? 0 : this.extra[x + 3]!, x < 0 ? 0 : this.extra[x + 5]!, sweep);
      this.glowNow = this.digitNow = 0;
      if (byMask) {
        for (let m = 0, at = total; m < MASKS; m++) {
          const n = byMask[k * MASKS + m]!;
          this.maskCursor[k * MASKS + m] = at;
          if (n > 0 && m > 0) cast!(mesh, lod, at, n, f, m, stand < 0 ? 0 : stand, sweep);
          byMask[k * MASKS + m] = 0;
          at += n;
        }
      }
      total += counts[k]!;
      counts[k] = 0;
    }
    for (let i = 0; i < this.count; i++) {
      if (this.near[i] !== want) continue;
      const at = byMask ? this.maskCursor[this.key[i]! * MASKS + this.mask[i]!]!++ : this.cursor[this.key[i]!]!++;
      writer.setSkinned(at, this.firstBone[i]!, this.region0[i]!, this.offset[i * 3]!, this.offset[i * 3 + 1]!, this.offset[i * 3 + 2]!);
      writer.regions(at, this.colors, i * 6);
      p.transientIds[at] = this.id[i]!;
    }
    p.transientCount = total;
  }
}

function pointOnBone(bones: Float32Array, bone: number, point: Float64Array, out: Float64Array): void {
  const x = point[0]!, y = point[1]!, z = point[2]!;
  for (let a = 0; a < 3; a++) {
    const row = bone * BONE_FLOATS + a * 4;
    out[a] = bones[row]! * x + bones[row + 1]! * y + bones[row + 2]! * z + bones[row + 3]!;
  }
}

/** Metres a second a body with a reaction word is posed as moving at, at least, for how often it is posed. */
const REACTING_SPEED = 2;
/** The most poses of bodies down or getting up kept, which bodies drawn on one bone share. */
const LYING_KEPT = 256;
/** Metres a ragdoll's head may lie above its hips' joint and be drawn on one bone lying all the way down. */
const LAID = 0.15;
/** The speeds (SPEED_STEP units) a survivor drawn on one bone is shown going at: still, walking, running and sprinting. */
const STAND_SPEEDS = [0, 2, 8, 12];
/** The turns of its hips toward where it goes it is shown with, sixteenths of a turn either way: as humanPose turns them. */
const TWISTS = DIR_STEPS / 4;
/** How many ways a survivor on one bone may be shown going (standMove), and the way of one standing still. */
const MOVES = STAND_SPEEDS.length * (2 * TWISTS + 1);
const STILL = TWISTS;

/** How a survivor going as `st` says is shown going on one bone: its speed's band, and its hips' turn toward its travel. */
function standMove(st: AnimState): number {
  const band = st.speed <= 0 ? 0 : st.speed <= 4 ? 1 : st.speed <= 9 ? 2 : 3;
  if (band === 0) return STILL;
  let twist = st.dir <= DIR_STEPS / 2 ? st.dir : st.dir - DIR_STEPS;
  // Going backward it plays its gait in reverse, its hips turned the other way (shared/anim/pose.ts humanPose).
  if (twist > TWISTS || twist < -TWISTS) twist = twist > 0 ? twist - DIR_STEPS / 2 : twist + DIR_STEPS / 2;
  return band * (2 * TWISTS + 1) + twist + TWISTS;
}

/** Sets `st` going as `move` (standMove) says. */
function moving(st: AnimState, move: number): AnimState {
  const twist = (move % (2 * TWISTS + 1)) - TWISTS;
  st.speed = STAND_SPEEDS[Math.floor(move / (2 * TWISTS + 1))]!;
  st.dir = twist >= 0 ? twist : twist + DIR_STEPS;
  return st;
}

/**
 * The bone scales of the look `view` (lookScales) on the body set with rest joints `rest`, worked out again only when
 * the body's look is not the one it last had: the look picks the set.
 */
function scalesOf(g: Stride, view: Uint8Array, rest: Float32Array): Float32Array {
  let same = g.look !== null;
  for (let q = 0; q < LOOK_BODY_BYTES && same; q++) same = g.look![q] === view[q];
  if (same) return g.scales!;
  g.look ??= new Uint8Array(LOOK_BODY_BYTES);
  g.scales ??= new Float32Array(HUMAN_BONES * 3);
  for (let q = 0; q < LOOK_BODY_BYTES; q++) g.look[q] = view[q]!;
  lookScales(g.look, g.scales, rest);
  g.armRest = undefined;
  return g.scales;
}

/**
 * Says the materials of a mesh's finest level are on screen, `distance` metres off and `size` times as large as modelled.
 * For a thing drawn at its finest however far off, which so never says what level it wants.
 */
export function showMaterials(assets: Assets, mesh: number, distance: number, size = 1): void {
  const runs = assets.table.sections[mesh]![0]!;
  for (let k = 0; k < runs.length; k += 3) assets.material(runs[k]!, distance, size);
}

/**
 * Turns the rows of `bones` bones at `at`, written about the origin facing +Z, by the turn whose rows are at `turnAt` in
 * `turn`, and moves them to (x, y, z).
 */
function inFrame(out: Float32Array, at: number, bones: number, turn: Float64Array, turnAt: number, x: number, y: number, z: number): void {
  const f00 = turn[turnAt]!, f01 = turn[turnAt + 1]!, f02 = turn[turnAt + 2]!;
  const f10 = turn[turnAt + 3]!, f11 = turn[turnAt + 4]!, f12 = turn[turnAt + 5]!;
  const f20 = turn[turnAt + 6]!, f21 = turn[turnAt + 7]!, f22 = turn[turnAt + 8]!;
  for (let b = 0; b < bones; b++) {
    const o = at + b * BONE_FLOATS;
    for (let col = 0; col < 4; col++) {
      const r0 = out[o + col]!, r1 = out[o + 4 + col]!, r2 = out[o + 8 + col]!;
      const last = col === 3 ? 1 : 0;
      out[o + col] = f00 * r0 + f01 * r1 + f02 * r2 + last * x;
      out[o + 4 + col] = f10 * r0 + f11 * r1 + f12 * r2 + last * y;
      out[o + 8 + col] = f20 * r0 + f21 * r1 + f22 * r2 + last * z;
    }
  }
}

/** Writes at `at` the one bone of a body left in its rest pose: it turns the body about +Y, sizes it and puts it in its place. */
export function writeRigid(out: Float32Array | Float64Array, at: number, x: number, y: number, z: number, yaw: number, size: number, q?: Float64Array): void {
  if (q) {
    const qx = q[0]!, qy = q[1]!, qz = q[2]!, qw = q[3]!;
    out[at] = (1 - 2 * (qy * qy + qz * qz)) * size; out[at + 1] = 2 * (qx * qy - qz * qw) * size; out[at + 2] = 2 * (qx * qz + qy * qw) * size; out[at + 3] = x;
    out[at + 4] = 2 * (qx * qy + qz * qw) * size; out[at + 5] = (1 - 2 * (qx * qx + qz * qz)) * size; out[at + 6] = 2 * (qy * qz - qx * qw) * size; out[at + 7] = y;
    out[at + 8] = 2 * (qx * qz - qy * qw) * size; out[at + 9] = 2 * (qy * qz + qx * qw) * size; out[at + 10] = (1 - 2 * (qx * qx + qy * qy)) * size; out[at + 11] = z;
    return;
  }
  const s = Math.sin(yaw) * size;
  const c = Math.cos(yaw) * size;
  out.fill(0, at, at + BONE_FLOATS);
  out[at] = c;
  out[at + 2] = s;
  out[at + 3] = x;
  out[at + 5] = size;
  out[at + 7] = y;
  out[at + 8] = -s;
  out[at + 10] = c;
  out[at + 11] = z;
}

/** The first wear story of a vehicle's kind (wear.ts): a road vehicle's or a vessel's, and 0 for anything else. */
function storiesOf(def: VehicleDefinition | null): number {
  return !def ? 0 : isWheelVehicle(def) ? ROAD_STORIES : isBoatVehicle(def) ? MARINE_STORIES : 0;
}

function vehicleRig(def: VehicleDefinition | null, names: readonly string[]): VehicleRig | null {
  if (!def) return null;
  const bone = (name: string): number => names.indexOf(name);
  const drives: VehicleRig["drives"] = [];
  if (def.movement === "boat") for (const drive of [def, def.secondDrive]) {
    for (const kind of ["outboard", "propeller"] as const) {
      const joint = drive?.[kind];
      if (joint && bone(joint.bone) >= 0) drives.push({ ...joint, bone: bone(joint.bone), spin: kind === "propeller" });
    }
  }
  return { def, drives, panels: Int16Array.from(def.breakablePanels ?? [], p => bone(p.bone)), ...(def.doors.some(d => d.slide) ? { slideOffsets: new Float32Array(names.length * 3) } : {}), rotors: Int16Array.from(def.movement === "rotor" ? def.rotors : [], (r) => bone(r.bone)), ...(def.movement === "jet" ? { jet: jetRig(names) } : {}), hides: Int16Array.from(def.hides ?? [], bone), wheels: Int16Array.from(def.wheels, (w) => bone(w.bone)), doors: Int16Array.from(def.doors, (d) => bone(d.bone)), steer: def.steeringWheel ? bone(def.steeringWheel.bone) : -1 };
}

function hidePanels(rows: Float32Array, first: number, bones: Int16Array, missing: number): void {
  for (let i = 0; i < bones.length; i++) {
    if (!(missing & (1 << i)) || bones[i]! < 0) continue;
    const start = (first + bones[i]!) * BONE_FLOATS;
    rows.fill(0, start, start + BONE_FLOATS);
  }
}

function orientSolved(source: Solved, rotation: Float64Array, out: Solved): void {
  out.copyStretch(source.stretch);
  for (let b = 0; b < source.rot.length / 4; b++) {
    quatMul(out.rot, b * 4, rotation, 0, source.rot, b * 4);
    quatRotate(rotation, 0, source.pos[b * 3]!, source.pos[b * 3 + 1]!, source.pos[b * 3 + 2]!, out.pos, b * 3);
  }
}

/**
 * Writes three rows per bone at `at`. They take a vertex of a mesh made on `rest` to its place on the posed, stretched,
 * turned and placed body. `scale` is each bone's stretch along its own axes, or null. `size` scales the whole body
 * about its origin.
 */
/** How far a face row turns, in radians: the lids shut, the jaw at its widest as it speaks, and a glance either way. */
const LID_SHUT = 0.55;
const JAW_OPEN = 0.2;
const GLANCE_YAW = 0.25;
const GLANCE_PITCH = 0.1;
/** The share of a glance down the upper lids follow. */
const LID_FOLLOW = 0.6;
/** A body's blinks: at most one in each cycle of its own length, from 2.5 to 5.5 seconds, each a fifth of a second. */
const BLINK_SHORTEST = 2.5;
const BLINK_SPREAD = 3;
const BLINK_HALF = 0.1;
/** Its glances: one each 1.2 to 2.4 seconds, the eyes getting there in a twentieth of a second. */
const GLANCE_SHORTEST = 1.2;
const GLANCE_SPREAD = 1.2;
const SACCADE = 0.05;

/** A number from 0 to 1 for body `id`, cycle `k` and what it is for, `n`. */
function draw01(id: number, k: number, n: number): number {
  let h = Math.imul(id ^ 0x5bd1e995, 0x9e3779b1) ^ Math.imul(k + 0x27d4eb2f, 0x85ebca6b) ^ Math.imul(n + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** How shut body `id`'s upper lids are at `t` seconds, 0 to 1. */
export function blinkAt(id: number, t: number): number {
  const cycle = BLINK_SHORTEST + BLINK_SPREAD * draw01(id, 0, 0);
  const shifted = t + cycle * draw01(id, 0, 1), k = Math.floor(shifted / cycle), at = shifted - k * cycle;
  const middle = BLINK_HALF + (cycle - 2 * BLINK_HALF) * draw01(id, k, 2);
  const d = Math.abs(at - middle) / BLINK_HALF;
  return d >= 1 ? 0 : 1 - d * d * (3 - 2 * d);
}

/** Where body `id` looks at `t` seconds, -1 to 1: across for `axis` 0, down for 1. */
export function glance(id: number, t: number, axis: number): number {
  const span = GLANCE_SHORTEST + GLANCE_SPREAD * draw01(id, 1, 3);
  const shifted = t + span * draw01(id, 1, 4), k = Math.floor(shifted / span), at = shifted - k * span;
  const to = draw01(id, k, 5 + axis) * 2 - 1, from = draw01(id, k - 1, 5 + axis) * 2 - 1;
  const s = at >= SACCADE ? 1 : at / SACCADE;
  return from + (to - from) * s * s * (3 - 2 * s);
}

/**
 * Writes at `to` the bone row at `from` (a 3 x 4 matrix of the head's rest into the frame) after a turn of the head's rest
 * about pivot `k` of `pivots`: `yaw` about +Y, then `pitch` about +X, which brings the front down.
 */
function turned(b: Float32Array, from: number, to: number, pivots: Float32Array, k: number, yaw: number, pitch: number): void {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  // R = Ry(yaw) Rx(pitch), rows.
  const r00 = cy, r01 = sy * sp, r02 = sy * cp;
  const r10 = 0, r11 = cp, r12 = -sp;
  const r20 = -sy, r21 = cy * sp, r22 = cy * cp;
  const px = pivots[k * 3]!, py = pivots[k * 3 + 1]!, pz = pivots[k * 3 + 2]!;
  // The turn keeps the pivot where it is: it moves a point by p - R p.
  const ox = px - (r00 * px + r01 * py + r02 * pz), oy = py - (r10 * px + r11 * py + r12 * pz), oz = pz - (r20 * px + r21 * py + r22 * pz);
  for (let row = 0; row < 3; row++) {
    const a0 = b[from + row * 4]!, a1 = b[from + row * 4 + 1]!, a2 = b[from + row * 4 + 2]!, t = b[from + row * 4 + 3]!;
    b[to + row * 4] = a0 * r00 + a1 * r10 + a2 * r20;
    b[to + row * 4 + 1] = a0 * r01 + a1 * r11 + a2 * r21;
    b[to + row * 4 + 2] = a0 * r02 + a1 * r12 + a2 * r22;
    b[to + row * 4 + 3] = a0 * ox + a1 * oy + a2 * oz + t;
  }
}

/** Shrinks each of `bones` of the body whose first bone is `first` to a point at its posed joint, as a saddle hides them. */
export function shrinkToJoints(out: Float32Array, first: number, bones: readonly number[], rest: Float32Array): void {
  for (const b of bones) {
    const o = (first + b) * BONE_FLOATS, x = rest[b * 3]!, y = rest[b * 3 + 1]!, z = rest[b * 3 + 2]!;
    for (let r = o; r < o + BONE_FLOATS; r += 4) {
      out[r + 3]! += out[r]! * x + out[r + 1]! * y + out[r + 2]! * z;
      out[r] = out[r + 1] = out[r + 2] = 0;
    }
  }
}

export function writeBones(out: Float32Array, at: number, solved: Solved, rest: Float32Array, scale: Float32Array | null, x: number, y: number, z: number, yaw: number, size = 1): void {
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  const rot = solved.rot;
  const pos = solved.pos;
  const bones = rot.length >> 2;
  for (let b = 0; b < bones; b++) {
    const qx = rot[b * 4]!, qy = rot[b * 4 + 1]!, qz = rot[b * 4 + 2]!, qw = rot[b * 4 + 3]!;
    const stretch = size * (solved.stretch?.[b] ?? 1);
    const sx = (scale?.[b * 3] ?? 1) * stretch, sy = (scale?.[b * 3 + 1] ?? 1) * stretch, sz = (scale?.[b * 3 + 2] ?? 1) * stretch;
    // The bone's rotation matrix with its stretch applied first, so its columns are scaled. Rows r0, r1, r2.
    const r00 = (1 - 2 * (qy * qy + qz * qz)) * sx, r01 = 2 * (qx * qy - qz * qw) * sy, r02 = 2 * (qx * qz + qy * qw) * sz;
    const r10 = 2 * (qx * qy + qz * qw) * sx, r11 = (1 - 2 * (qx * qx + qz * qz)) * sy, r12 = 2 * (qy * qz - qx * qw) * sz;
    const r20 = 2 * (qx * qz - qy * qw) * sx, r21 = 2 * (qy * qz + qx * qw) * sy, r22 = (1 - 2 * (qx * qx + qy * qy)) * sz;
    // A vertex v goes to size * pos + R S (v - rest), so the translation is t = size * pos - R S rest. S already includes size.
    const bx = rest[b * 3]!, by = rest[b * 3 + 1]!, bz = rest[b * 3 + 2]!;
    const tx = pos[b * 3]! * size - (r00 * bx + r01 * by + r02 * bz);
    const ty = pos[b * 3 + 1]! * size - (r10 * bx + r11 * by + r12 * bz);
    const tz = pos[b * 3 + 2]! * size - (r20 * bx + r21 * by + r22 * bz);
    // Then the body's yaw about +Y and its place: x' = c x + s z, z' = c z - s x.
    const o = at + b * BONE_FLOATS;
    out[o] = c * r00 + s * r20;
    out[o + 1] = c * r01 + s * r21;
    out[o + 2] = c * r02 + s * r22;
    out[o + 3] = c * tx + s * tz + x;
    out[o + 4] = r10;
    out[o + 5] = r11;
    out[o + 6] = r12;
    out[o + 7] = ty + y;
    out[o + 8] = c * r20 - s * r00;
    out[o + 9] = c * r21 - s * r01;
    out[o + 10] = c * r22 - s * r02;
    out[o + 11] = c * tz - s * tx + z;
  }
}

/**
 * Up to DIGIT_EDGES of the `count` joints in `joints` within DIGIT_EDGE_BAND of `at` metres from the ball at (bx, by, bz),
 * the nearest to it first, into `out` from point `from`, while the front sweeps (`amount` past the wash). Returns how many.
 */
function digitEdge(joints: Float64Array, count: number, bx: number, by: number, bz: number, at: number, amount: number, out: Float64Array, from: number): number {
  if (!(amount > DIGIT_TINT && amount < 1)) return 0;
  let n = 0;
  const off = edgeOff;
  for (let b = 0; b < count; b++) {
    const d = Math.abs(Math.hypot(joints[b * 3]! - bx, joints[b * 3 + 1]! - by, joints[b * 3 + 2]! - bz) - at);
    if (d > DIGIT_EDGE_BAND || (n === DIGIT_EDGES && d >= off[n - 1]!)) continue;
    // Kept in order of nearness, the farthest let go when full.
    let i = n < DIGIT_EDGES ? n++ : n - 1;
    for (; i > 0 && off[i - 1]! > d; i--) {
      off[i] = off[i - 1]!;
      for (let a = 0; a < 3; a++) out[(from + i) * 3 + a] = out[(from + i - 1) * 3 + a]!;
    }
    off[i] = d;
    for (let a = 0; a < 3; a++) out[(from + i) * 3 + a] = joints[b * 3 + a]!;
  }
  return n;
}
const edgeOff = new Float64Array(DIGIT_EDGES);
