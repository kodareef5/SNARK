import type { CarCrash } from "./car-crash.ts";
// Native wheel chassis contract. Authority and prediction use the same fixed-tick solver.
// Occupancy grants control; this module does not grant ownership or spend inventory items.
import { type SkateMotionState } from "./skate-state.ts";
import { TICK_RATE } from "../coords.ts";
import { clamp } from "../math/scalar.ts";
import type { VehicleTyreSpec } from "./vehicle-tyre.ts";
import type { SkateParams } from "./skate-params.ts";
import type { Seat } from "./seats.ts";
import type { ThrusterNozzle, VehicleThrusterSpec } from "./vehicle-thrusters.ts";
import type { VehicleDrivetrainSpec, VehicleDrivetrainState } from "./vehicle-drivetrain.ts";

/** Physical dimensions and resources every mechanical vehicle shares. Motion-specific tuning stays in its controller. */
export interface VehicleHullSpec {
  readonly halfWidth: number;
  readonly halfLength: number;
  readonly height: number;
  readonly clearance: number;
  readonly mass?: number;
  readonly maxForward: number;
  readonly maxReverse: number;
  readonly fuelCapacity: number;
  readonly fuelPerSecond: number;
}

export interface VehicleSpec extends VehicleHullSpec {
  /** Separate solid sections for an open chassis, in local metres and within the broadphase envelope. */
  readonly bodyBoxes?: readonly VehicleCollisionBox[];
  /** A tractor's coupling point on its fifth wheel, local metres (vehicle-hitch.ts). */
  readonly fifthWheel?: readonly [number, number, number];
  /** A trailer's kingpin, local metres. Its axles then carry only part of its weight. */
  readonly kingpin?: readonly [number, number, number];
  readonly halfWidth: number;
  readonly halfLength: number;
  readonly height: number;
  readonly clearance: number;
  readonly wheelbase: number;
  /** Front axle first, followed by the rear bogie. Fractions are for the entire axle at rest. */
  readonly axles?: readonly { z: number; track: number; loadShare: number }[];
  readonly track: number;
  readonly wheelRadius: number;
  /** Legacy nominal acceleration, used only by definitions without a drivetrain component. */
  readonly acceleration: number;
  /** Curb mass in kilograms. Cargo and occupants live in VehicleState.payloadMass. */
  readonly mass?: number;
  readonly drivetrain?: VehicleDrivetrainSpec;
  readonly tyre?: VehicleTyreSpec;
  readonly brake: number;
  readonly maxForward: number;
  readonly maxReverse: number;
  readonly maxSteer: number;
  readonly steerRate: number;
  readonly maxRise: number;
  readonly maxDrop: number;
  readonly minGroundNormal: number;
  readonly fuelCapacity: number;
  readonly fuelPerSecond: number;
  /** Tire and chassis tuning; omitted values use the deterministic arcade defaults. */
  readonly frontGrip?: number;
  readonly rearGrip?: number;
  readonly corneringStiffness?: number;
  readonly yawInertia?: number;
  readonly yawDamping?: number;
  readonly steerSpeed?: number;
  readonly handbrakeGrip?: number;
  readonly suspensionFrequency?: number;
  readonly suspensionDamping?: number;
  readonly suspensionTravel?: number;
  readonly gravity?: number;
  readonly airDrag?: number;
  /** Fraction of engine torque sent to the front axle. Omitted uses the legacy load-proportional split. */
  readonly frontDriveShare?: number;
  /** Aero load in newtons per (m/s) squared, toward the underside on a forward run. */
  readonly downforce?: number;
  /** Multiplier on the surface speed-squared resistance (body/tire drag). */
  readonly dragScale?: number;
  /** Cold-gas boost and flip nozzles (shared/sim/vehicle-thrusters.ts). Without them the car has none. */
  readonly thrusters?: VehicleThrusterSpec;
}

/** A vehicle's seats are seats like any host's (shared/sim/seats.ts), in its chassis frame. */
export type VehicleSeat = Seat;

/** A rigid door, driven by its replicated open fraction. Sliding doors first release out of the seal, then run aft. */
export type VehicleDoor = {
  readonly bone: string;
  /** The closed handle and hinge in chassis space. */
  readonly handle?: VehiclePoint3;
  readonly hinge?: VehiclePoint3;
  readonly openTicks: number;
  readonly closeTicks: number;
} & ({
  readonly axis: readonly [number, number, number];
  readonly open: number;
  readonly slide?: never;
} | {
  /** Signed local X, Z and (optionally) Y travel in metres: a door slides, a landing leg cranks up. */
  readonly slide: { readonly outward: number; readonly along: number; readonly up?: number };
  readonly axis?: never;
  readonly open?: never;
});

/** A wheel bone rolls about the chassis X axis with the wheel angle; one that steers turns about Y first. */
export interface VehicleWheel {
  readonly bone: string;
  readonly steers?: boolean;
}

/** At most this many doors a vehicle: their open fractions travel in eight bits each (shared/sim/vehicle-body.ts). */
export const MAX_VEHICLE_DOORS = 4;

/** One kind of vehicle: its mechanics, its seats and the parts of its rig that move. Content, never code, says each. */
type VehiclePoint3 = readonly [number, number, number];
export interface VehiclePanel {
  readonly bone: string;
  readonly faces: readonly (readonly [VehiclePoint3, VehiclePoint3, VehiclePoint3, VehiclePoint3])[];
  readonly door?: number;
  readonly hinge?: VehiclePoint3;
}
interface VehicleDefinitionBase {
  readonly id: string;
  readonly noBall?: true;
  /** Mesh used by the native persistent corpse for an opted-in mechanical wreck. */
  readonly wreck?: string;
  readonly seats: readonly VehicleSeat[];
  readonly doors: readonly VehicleDoor[];
  /** Door held open while the vehicle's inventory is being accessed. */
  readonly cargoDoor?: number;
  readonly wheels: readonly VehicleWheel[];
  /** The bone the driver's hands turn, about `axis`, `ratio` times the road wheels' steering angle. */
  readonly steeringWheel?: { readonly bone: string; readonly axis: readonly [number, number, number]; readonly ratio: number };
  /** Ticks a door action takes: getting in, getting out, pulling a driver out. */
  readonly actionTicks: number;
  /** Bones the game may hide for a while, by state the vehicle does not carry itself: a rack's launched drones. */
  readonly hides?: readonly string[];
  /** Metres up from the ground to where the body shell ends and the open cabin begins: a shot above it reaches whoever sits inside. */
  readonly beltline: number;
  /** Each entry has one bit in the replicated missing-panel mask. */
  readonly breakablePanels?: readonly VehiclePanel[];
  /** Solid cabin panels above the belt in vehicle-local metres. Openings between them admit shots. */
  readonly shotPanels?: readonly (readonly [VehiclePoint3, VehiclePoint3, VehiclePoint3, VehiclePoint3])[];
  /** Guns and missiles the driver fires (server/vehicle-weapons.ts). Omitted, the vehicle is unarmed. */
  readonly weapons?: VehicleWeapons;
}

/**
 * A gun fixed to the hull: hitscan rounds of `ammo` along the nose from `muzzle`, through the round path of a survivor's
 * shot (server/projectiles.ts). `weapon` and `ammo` are item ids, so damage and its type are the ammunition's and the
 * kill line names the weapon. `interval` is seconds between rounds; `spread` a cone in radians.
 */
export interface VehicleCannon {
  readonly weapon: string;
  readonly ammo: string;
  readonly rounds: number;
  readonly interval: number;
  readonly muzzle: VehiclePoint3;
  readonly spread: number;
}
/**
 * Guided missiles. SECONDARY held looks for a target in a `cone` (half angle, radians) out to `range` metres with a clear
 * line and holds it `lock` seconds; let go, a missile flies at `speed` by proportional navigation of gain `navigation`,
 * turning at most `turn` m/s², for `life` seconds. It goes off within `fuse` metres of its target, or on what it meets,
 * as `ammo`'s blast. `prop` is the live missile every client draws. The next rail is ready `reload` seconds after a
 * launch; the vehicle service fills the racks again (`count`). `rail` is where a missile leaves from.
 */
export interface VehicleMissiles {
  readonly weapon: string;
  readonly ammo: string;
  readonly prop: string;
  readonly count: number;
  readonly reload: number;
  readonly lock: number;
  readonly cone: number;
  readonly range: number;
  readonly speed: number;
  readonly navigation: number;
  readonly turn: number;
  readonly life: number;
  readonly fuse: number;
  readonly rail: VehiclePoint3;
}
export interface VehicleWeapons {
  readonly cannon?: VehicleCannon;
  readonly missiles?: VehicleMissiles;
}

/** A lens surface in chassis-local metres. A lens with no facing is visible from every side. */
export interface EmergencyLamp {
  readonly at: VehiclePoint3;
  readonly color: "red" | "blue";
  /** Visible width of the emitting lens in metres. */
  readonly width?: number;
  readonly facing?: "front" | "rear";
}
export const PATROL_LIGHT_MODES = ["Off", "Patrol", "Response", "Pursuit"] as const;

/** Existing packs omit movement; their controller remains the wheeled one. */
export interface WheelVehicleDefinition extends VehicleDefinitionBase {
  readonly skate?: SkateParams;
  readonly movement?: "wheeled";
  /** Road chassis family shown in the catalogue. Older wheel definitions use the car family. */
  readonly frame?: "car" | "sports_car" | "van" | "off_road" | "skateboard";
  readonly emergencyLights?: readonly EmergencyLamp[];
  /** Where a thruster car's gas leaves it, for its plumes and sound (shared/sim/vehicle-thrusters.ts); none on another car. */
  readonly nozzles?: readonly ThrusterNozzle[];
  /** Local X of the aisle from a shared passenger entrance to its rows. */
  readonly passengerAisle?: number;
  readonly spec: VehicleSpec;
  /** A trailer's spec while it rides a fifth wheel: its landing legs up, its kingpin on the tractor. */
  readonly towed?: VehicleSpec;
}

/** A spinning rigid part, with its physical disc in the chassis frame. Phase is main-rotor phase times ratio. */
export interface VehicleRotor {
  readonly bone: string;
  readonly at: readonly [number, number, number];
  readonly axis: readonly [number, number, number];
  readonly radius: number;
  readonly ratio: number;
  /** Authored blade count and mean chord in metres. Enables bounded client blur; only blades may follow this bone. */
  readonly blur?: { readonly blades: number; readonly chord: number };
}

/** A rigid part in the vehicle's local frame. */
export interface VehicleCollisionBox { readonly at: readonly [number, number, number]; readonly half: readonly [number, number, number] }

/** Stabilized rotorcraft tuning, in metres, seconds, kilograms and radians. */
export interface HelicopterSpec extends VehicleHullSpec {
  readonly mass: number;
  /** Total mass the healthy rotor can support at nominal speed; includes occupants and cargo. */
  readonly liftMass: number;
  readonly maxSide: number;
  readonly climbSpeed: number;
  readonly descendSpeed: number;
  readonly cruiseMultiplier: number;
  readonly acceleration: number;
  readonly brake: number;
  readonly turnRate: number;
  readonly turnAcceleration: number;
  readonly pitchRate: number;
  readonly rollRate: number;
  readonly bankAngle: number;
  readonly pitchAngle: number;
  readonly attitudeResponse: number;
  readonly gravity: number;
  readonly rotorRpm: number;
  readonly spoolUp: number;
  readonly spoolDown: number;
  readonly skidHalfWidth: number;
  readonly skidHalfLength: number;
  readonly minGroundNormal: number;
  /** Engine cowling outside the cabin; also determines water ingress when tilted or inverted. */
  readonly engineBox?: VehicleCollisionBox;
  /** Other rigid body parts, such as the mast and hub, without widening the cabin or rotor disc. */
  readonly bodyBoxes?: readonly VehicleCollisionBox[];
  /** Tail boom is a separate capsule: rotor radius never expands the cabin's interaction hull. */
  readonly tail: { readonly from: readonly [number, number, number]; readonly to: readonly [number, number, number]; readonly radius: number; readonly tipRadius?: number; readonly boxes?: readonly { readonly at: readonly [number, number, number]; readonly half: readonly [number, number, number] }[] };
}

export interface RotorVehicleDefinition extends VehicleDefinitionBase {
  readonly movement: "rotor";
  readonly spec: HelicopterSpec;
  readonly rotors: readonly VehicleRotor[];
}

/** A weighted float volume. Its centre and the common buoyancyHeight describe its vertical extent. */
export interface BoatFloat { readonly at: readonly [number, number, number]; readonly weight: number }

export interface BoatDrive {
  /** Steerable housing and skeg in chassis coordinates at zero steering. */
  readonly outboard?: { readonly pivot: readonly [number, number, number]; readonly boxes: readonly VehicleCollisionBox[] };
  readonly propeller: { readonly at: readonly [number, number, number]; readonly radius: number; readonly enclosed?: boolean; readonly intake?: readonly [number, number, number] };
}

/** Boat tuning in metres, kilograms, seconds and radians. Water geometry comes from the world. */
export interface BoatSpec extends VehicleHullSpec, BoatDrive {
  /** Its drive stops pushing past `maxForward`: set where a server's settings give this boat a top speed of its own. Left alone, a boat runs as fast as its hull and engine make it. */
  readonly governed?: boolean;
  readonly mass: number;
  /** Maximum kilograms of water displaced by the intact dry hull, never an unlimited height servo. */
  readonly displacement: number;
  /** Nominal unladen keel depth, used by authored sites and checked against the float geometry. */
  readonly draft: number;
  readonly buoyancyHeight: number;
  readonly buoyancyDamping: number;
  readonly centerOfMass: readonly [number, number, number];
  readonly buoyancyPoints: readonly BoatFloat[];
  readonly hullBoxes: readonly VehicleCollisionBox[];
  /** A second independently immersed drive shares available engine thrust with the first. */
  readonly secondDrive?: BoatDrive;
  readonly thrust: number;
  readonly reverseThrust: number;
  readonly idleRpm: number;
  readonly maxRpm: number;
  readonly rpmRate: number;
  readonly shiftDelay: number;
  readonly maxSteer: number;
  readonly steerRate: number;
  readonly planingSpeed: number;
  /** Maximum fraction of unloaded weight supported by dynamic lift. */
  readonly planingLift: number;
  readonly planingTrim: number;
  /** Effective roll lever of dynamic lift in a turn, in metres. The utility launch uses .55. */
  readonly planingBankArm?: number;
  /** Hydrodynamic resistance coefficients; forward/side forces include linear and quadratic terms. */
  readonly forwardDrag: number;
  readonly sideDrag: number;
  readonly angularDrag: number;
  readonly gravity: number;
}
export interface BoatDriveRig {
  readonly propeller?: { readonly bone: string; readonly axis: readonly [number, number, number]; readonly ratio: number };
  readonly outboard?: { readonly bone: string; readonly axis: readonly [number, number, number]; readonly ratio: number };
}

export interface BoatBoarding {
  readonly water: readonly [number, number, number];
  readonly ladder: readonly [number, number, number];
  readonly deck: readonly [number, number, number];
}
export interface BoatVehicleDefinition extends VehicleDefinitionBase, BoatDriveRig {
  readonly movement: "boat";
  readonly spec: BoatSpec;
  readonly secondDrive?: BoatDriveRig;
  readonly boarding?: BoatBoarding;
  readonly family?: "offshore" | "jon" | "pwc" | "yacht" | "catamaran";
}

const driveSets = new WeakMap<BoatSpec, readonly BoatDrive[]>();
export function boatDrives(p: BoatSpec): readonly BoatDrive[] {
  let drives = driveSets.get(p);
  if (!drives) { drives = p.secondDrive ? [p, p.secondDrive] : [p]; driveSets.set(p, drives); }
  return drives;
}

/**
 * Fixed-wing tuning with a vectored-thrust hover, in metres, seconds, kilograms and radians (shared/sim/jet.ts). Speeds
 * set the drag: full military thrust holds `cruiseSpeed` level and the afterburner `topSpeed`. The wing at its
 * `criticalAngle` carries one weight at `stallSpeed`. The origin is on the ground under the wheels.
 */
export interface JetSpec extends VehicleHullSpec {
  readonly mass: number;
  readonly cruiseSpeed: number;
  readonly topSpeed: number;
  /** Acceleration from full military thrust, m/s². The afterburner's follows from the two speeds. */
  readonly thrust: number;
  readonly stallSpeed: number;
  readonly criticalAngle: number;
  /** The wing's angle to the body's axis: lift at a level nose. */
  readonly incidence: number;
  /** Lift drag at the critical angle, as a share of that lift. */
  readonly inducedDrag: number;
  /** The most the flight controls let the wing pull, in weights. */
  readonly gLimit: number;
  readonly pitchRate: number;
  readonly rollRate: number;
  readonly yawRate: number;
  /** Angular acceleration of the controls, rad/s². */
  readonly turnAcceleration: number;
  /** How hard the flight controls chase the aim, 1/s. */
  readonly aimResponse: number;
  /** Below this speed the lift fan and swivel nozzle carry the jet; they fade out over `vtolFade` more. */
  readonly vtolSpeed: number;
  readonly vtolFade: number;
  /** Vertical acceleration the lift fan and nozzle can give, m/s². */
  readonly vtolLift: number;
  readonly climbSpeed: number;
  readonly descendSpeed: number;
  /** Fractions of full thrust a second the engine gains and loses. */
  readonly spoolUp: number;
  readonly spoolDown: number;
  readonly gravity: number;
  /** Nose wheel and main wheels: local Z of each, and the main wheels' half track. */
  readonly noseGear: number;
  readonly mainGear: number;
  readonly gearTrack: number;
  /** Speed from which the nose may lift on the runway. */
  readonly rotateSpeed: number;
  /** Wheel braking deceleration, m/s². */
  readonly brake: number;
  readonly minGroundNormal: number;
  /** Fuselage, wings and tails in the chassis frame, above `clearance`. */
  readonly bodyBoxes: readonly VehicleCollisionBox[];
}
export interface JetVehicleDefinition extends VehicleDefinitionBase {
  readonly movement: "jet";
  readonly spec: JetSpec;
}

/** The fastest any jet may be tuned: lag compensation pads each rewound shot, and structures are known 192 m ahead. */
export const JET_SPEED_CAP = 180;

/** Seconds of a server setting as a thruster's cooldown in ticks, 0 for none, within what the state carries. */
export const cooldownTicks = (seconds: number): number => Number.isFinite(seconds) && seconds > 0 ? clamp(Math.round(seconds * TICK_RATE), 0, 0xffff) : 0;

export type VehicleDefinition = WheelVehicleDefinition | RotorVehicleDefinition | BoatVehicleDefinition | JetVehicleDefinition;
export const isRotorVehicle = (d: VehicleDefinition): d is RotorVehicleDefinition => d.movement === "rotor";
export const isJetVehicle = (d: VehicleDefinition): d is JetVehicleDefinition => d.movement === "jet";
/** Aircraft keep their whole attitude as a quaternion, have no handbrake and are refused an exit while airborne. */
export const isAircraft = (d: VehicleDefinition): d is RotorVehicleDefinition | JetVehicleDefinition => d.movement === "rotor" || d.movement === "jet";
export const isBoatVehicle = (d: VehicleDefinition): d is BoatVehicleDefinition => d.movement === "boat";
export const isWheelVehicle = (d: VehicleDefinition): d is WheelVehicleDefinition => d.movement === undefined || d.movement === "wheeled";

/** A vehicle's thrusters, if it is a road car that has them. */
export function thrustersOf(def: VehicleDefinition | null | undefined): VehicleThrusterSpec | undefined {
  return def && isWheelVehicle(def) ? def.spec.thrusters : undefined;
}

export const isSkateboard = (d: VehicleDefinition | null | undefined): d is WheelVehicleDefinition & { frame: "skateboard" } => !!d && isWheelVehicle(d) && d.frame === "skateboard";
/** A car or a boat has a horn its driver sounds (VEHICLE_HORN); a board or an aircraft has none. */
export const hasHorn = (d: VehicleDefinition | null | undefined): boolean => !!d && (isBoatVehicle(d) || isWheelVehicle(d) && !isSkateboard(d));

/** Physical surface values, independent of terrain palette or art material names. */
export interface VehicleSurface {
  readonly id: string;
  readonly grip: number;
  readonly rolling: number;
  readonly drag: number;
}

export interface VehicleState extends VehicleDrivetrainState, SkateMotionState {
  skateMove?: number;
  boardFrom?: number;
  skateSpeed?: number;
  switched?: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Derived presentation angles. Quaternion, when present, is the physical attitude. */
  pitch: number;
  roll: number;
  qx?: number; qy?: number; qz?: number; qw?: number;
  vx: number;
  vy: number;
  vz: number;
  grounded: boolean;
  yawRate: number;
  pitchRate: number;
  rollRate: number;
  groundPitch: number;
  groundRoll: number;
  /** Mean wheel suspension displacement, for rendering; never a second body-position authority. */
  rideOffset: number;
  rideVelocity: number;
  steering: number;
  wheelAngle: number;
  fuel: number;
  /** Thruster state and cooldowns, packed (shared/sim/vehicle-thrusters.ts). 0 on a car without thrusters. */
  thrust?: number;
  thrustCool?: number;
}
export interface CarState extends VehicleState {
  qx: number; qy: number; qz: number; qw: number;
  engineCondition: number; engineOn: boolean; hullCondition: number; flooding: number;
}

export interface VehicleInput {
  /** Signed throttle; changing direction first brakes to zero. */
  throttle: number;
  steer: number;
  brake: number;
  handbrake: boolean;
  /** Disengages the transmission for coasting/free revving; an optional future input binding. */
  neutral?: boolean;
  pilot?: boolean;
  /** Held: the boost nozzles fire when ready. Pressed: a flip starts, its axis from throttle and steer. */
  boost?: boolean;
  burst?: boolean;
}

export interface VehicleWorld {
  /** Authority may fracture a contacted obstacle after paying its work through a point impulse. Null keeps the solid response. */
  breakContact?(state: VehicleState, spec: VehicleSpec, hit: VehicleContact): number | null;
  /** Surface normal points out of the obstacle, toward the chassis. Scratch result: consume before another query. */
  contact(from: Readonly<VehicleState>, to: Readonly<VehicleState>, spec: VehicleSpec, overlap?: number): VehicleContact | null;
  /** Actual current overlap, without the moving-contact skin; use only for bounded position recovery. */
  penetration(at: Readonly<VehicleState>, spec: VehicleSpec): VehicleContact | null;
  wheelRay(x: number, y: number, z: number, dx: number, dy: number, dz: number, reach: number, spec: VehicleSpec): WheelRayContact | null;
  /** The top of the water that holds (x, y, z) or lies under it (Heightfield.waterTop). */
  waterTop(x: number, y: number, z: number): number;
}

export interface WheelRayContact { distance: number; nx: number; ny: number; nz: number; surface: VehicleSurface }
export interface VehicleContact { restitution?: number; reason: string; nx: number; ny: number; nz: number; x?: number; y?: number; z?: number; depth?: number; balanced?: boolean; geometryNx?: number; geometryNy?: number; geometryNz?: number; points?: readonly { x: number; y: number; z: number }[] }

export interface VehicleStep {
  crash?: CarCrash;
  skateHurt?: number;
  blocked: string | null;
  impactSpeed: number;
  /** First wheel contact closing speed, separate from hull/wall impacts. */
  landSpeed: number;
  fuelUsed: number;
  surface: string;
  water?: boolean;
  immersion?: number;
}

