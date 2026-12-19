import { electricSwimmer } from "../../shared/sim/school.ts";
import { readTekStorage, type TekStorageSummary } from "../../shared/net/tek-storage.ts";
import { StrikeRing } from "./strike-ring.ts";
import { STAT_COUNT } from "../../shared/sim/genome.ts";
import { readSentryScan, type SentryScan } from "../../shared/sim/sentry.ts";
import { skateClock, skateWordMotion } from "../../shared/sim/skate-state.ts";
import { makeBuildPreview, readBuildPreview } from "../../shared/net/build-preview.ts";
import { PREDICTED_REACH } from "./map-first.ts";
export { PREDICTED_REACH } from "./map-first.ts";
import { DECK_REACH } from "../../shared/grayzer.ts";
import { Blockers, blockingReach, bodyBlocks, hasDeck, mostBlockingReach, survivorKind } from "../../shared/sim/blockers.ts";
import "./fields-load.ts";
import type { SessionFields } from "./fields-load.ts";
import { chainedEmote, bedCarriesBody, emoteAt } from "../../shared/anim/emote.ts";
import { ANIM_ACTION_SHIFT, CUE_DEAD, CUE_DOWN, CUE_OUT, EMOTE_BITS, OWN_STRIDE_BITS, blendPitch, fallFrameChanged, predictedStride, type AnimState } from "../../shared/anim/pose.ts";
import { JACK_FREE, JACK_HAUL, JACK_WIND, JACKED_OUT, reactFrames, reactStart, seatMoveOf } from "../../shared/anim/reactions.ts";
import { atDoor, pinned, seatIndexOf } from "../../shared/sim/seats.ts";
// One client's connection, with no DOM, clock or socket. The shell or a test supplies a Connection and calls update().
// It runs ahead of the server so input T arrives before tick T, and steers its tick clock to keep the reported margin small and positive.

import type { AdminGun } from "./admin-gun.ts";
import type { PredictedTrees } from "./vehicle-trees.ts";
import { DRIVE_CODE } from "./vehicle-load.ts";
import { messages, ownKinds, type Readers } from "./readers.ts";
import { SNAP_BODIES, SNAP_CONTACTS, SNAP_HEAD, SNAP_OWN, SNAP_REST, type NetTap } from "./net-tap.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { deriveRegistry, parseTuning } from "../../shared/content/tuning.ts";
import { CHUNK_SIZE, STRUCT_UNITS, TICK_DT, TICK_RATE, YAW_UNITS, chunkAt, chunkCx, chunkCz, type MapDims } from "../../shared/coords.ts";
import { handleGen, handleIndex, makeHandle } from "../../shared/ids.ts";
import { PI, TAU } from "../../shared/math/scalar.ts";
import { bolt, readBolt } from "../../shared/net/bolts.ts";
import { blast, readBlast, readRocket, rocket } from "../../shared/net/rockets.ts";
import { BitReader, BitWriter, fitBytes } from "../../shared/net/codec.ts";
import { makePlaced, readPlaced, type Placed } from "../../shared/net/placed.ts";
import { readChat, type TextRun } from "../../shared/net/chat.ts";
import { ContactBaseline, ContactSnapshot, readContacts } from "../../shared/net/contact.ts";
import type { AirFeedView } from "./air-feed.ts";
import { DASH_CODE, StandInCamera, type DroneCamera } from "./dash-load.ts";
import { FarRoadLights } from "./far-road-lights.ts";
import type { VehiclePrediction } from "./vehicle-prediction.ts";
import { CORRECTION_FADE_MS, VehicleCorrection } from "./vehicle-correction.ts";
import { FallCheckpoints, type FallOrigin } from "./fall-checkpoints.ts";
import { hear, type Speech } from "./speech.ts";
import type { EeTold } from "./led-load.ts";
import { readCorpseMotion } from "../../shared/net/corpse.ts";
import { CMD_CORPSE, IMPACT_MELEE, S_CORPSE } from "../../shared/net/protocol.ts";
import {
  CMD_TEXT,
  CMD_VIEW,
  BUTTON_BITS,
  BUTTON_MASK,
  HELLO_SPECTATE,
  HELLO_STATICS, HELLO_NEW, HELLO_RESUME,
  holdTicks,
  letGoButtons,
  INPUT_REDUNDANCY,
  InputBuffer,
  MARGIN_UNKNOWN,
  MAX_CLIENT_MESSAGE,
  MAX_NAME_BYTES,
  MAX_PLACE_NAME_BYTES,
  MAX_SERVER_TEXT_BYTES,
  MAX_TEXT_BYTES,
  CMD_CREATE,
  CMD_GROOM,
  CMD_REMAKE,
  OWN_REMAKE,
  OWN_PEOPLE,
  OWN_BUFFS,
  OWN_RULES,
  OWN_SCREEN,
  RULE_CORPSE_LOCATOR,
  SPLASH_UNITS,
  RULE_CREATIVE,
  RULE_PVE,
  RULE_SHOP,
  RULE_SEARCH_STREET,
  RULE_SEARCH_WRECKS,
  RULE_SURVIVORS_PASS,
  RULE_CROSSHAIR,
  RULE_DAMAGE_NUMBERS,
  RULE_GLOBAL_CHAT,
  RULE_HIT_MARKERS,
  RULE_MAP_LOCATION,
  RULE_THIRD_PERSON,
  MAX_TUNING_BYTES,
  OWN_TRIBE,
  OWN_TRIBE_LOG,
  OWN_VOICE,
  CMD_CHAT,
  CMD_EMOTE,
  MAX_CHAT_CHARS,
  OWN_HELD,
  OWN_LOOK,
  OWN_MARKERS,
  OWN_PINS,
  OWN_TALK,
  OWN_OPEN,
  MAX_OPEN_NAME_BYTES,
  OPEN_TAKE_ONLY,
  OPEN_SOURCE_KIND,
  OPEN_DEVICE_REF,
  OPEN_TURRET_REF,
  OWN_STATION,
  OWN_PROGRESSION,
  OWN_XP,
  OWN_WEIGHT,
  OWN_COMPANION,
  OWN_TEK_HUM,
  OWN_TEK_STORAGE,
  OWN_STRUCTURES,
  OWN_RESPAWN,
  CHOOSE_ARRIVED,
  CHOOSE_DIED,
  OWN_SESSION,
  OWN_SLOTS,
  OWN_VITALS,
  BOX_SELF,
  PITCH_LIMIT,
  PROTOCOL_VERSION,
  SESSION_ALIVE,
  SESSION_DEAD,
  S_CHUNK,
  S_CHUNK_SEEN,
  S_CHUNK_HIDDEN,
  S_FRAME_POSE,
  S_CHUNK_DROP,
  S_EVENT,
  S_NODES, NODES_CHANGES, TOLD_CRUSHED, TOLD_CUT, TOLD_STANDS,
  EVENT_DEATH,
  EVENT_CRASH,
  EVENT_HIT,
  EVENT_BREATH, EVENT_HEAL, HEAL_TARGETS, EVENT_ROAR, ROAR_TARGETS, EVENT_SENTRY, EVENT_STRIKE, EVENT_GAINED, EVENT_GATHER_NOTICE, EVENT_HAND_PICK, EVENT_CLASH, EVENT_CRESCENT, EVENT_FELL, EVENT_GUARD, EVENT_HORN, EVENT_WHISTLE, GATHER_BROKE,
  EVENT_TAMED,
  OWN_SUBJECT,
  OWN_PLATFORM_BRAKE,
  OWN_RIDE,
  OWN_OVERHEAD,
  EVENT_HURT,
  EVENT_KILL,
  EVENT_NAME_BYTES,
  EVENT_SHOT,
  EVENT_BOLTS,
  EVENT_BLAST,
  EVENT_ROCKET,
  EVENT_COLLAPSE,
  EVENT_GROAN,
  EVENT_IMPACT,
  EVENT_OUT, EVENT_COLLECT,
  EVENT_SPORT_CONTACT,
  EVENT_BALL,
  OWN_KEPT,
  S_OWN,
  S_REJECT,
  S_RESULT,
  S_PLACED,
  S_SNAPSHOT,
  S_TEXT,
  S_CHAT,
  S_SECRET,
  MAX_SECRET_BYTES,
  RESTART_GO,
  RESTART_OFF,
  S_RESTART,
  S_TRAVEL,
  S_TUNING,
  S_MOTION,
  S_SUPPLY,
  S_AIR_SUPPORT,
  CMD_AIR_SUPPORT,
  S_WELCOME,
  C_COMMAND,
  C_HELLO,
  C_INPUT,
  REJECT_TRAVEL,
  TICKET_BYTES,
  nextCommandSeq,
  readBody,
  writeCommand,
  writeHello,
  PASSENGER_VIEW_DELAY,
  TEXT_LOCAL,
  writeInputs,
} from "../../shared/net/protocol.ts";
import { LOOK_BYTES } from "../../shared/anim/look.ts";
import { HAIR_TICK, NO_CLOCK } from "../../shared/people/hair.ts";
import { readMotions, type MotionState } from "../../shared/sim/motion.ts";
import { AIR_ACTION, emptyAirSupport, readAirSupport, type AirSupportView } from "../../shared/sim/air-support.ts";
import { readSupply, type SupplyList } from "../../shared/sim/supply.ts";
import type { MotionSource } from "./render/motion.ts";
import { TOKEN_BYTES } from "../../shared/voice/packet.ts";
import { CH_RELIABLE, CH_UNRELIABLE, type Connection } from "../../shared/net/transport.ts";
import { EntityView, MAX_VIEW, POS_UNITS, VIEW_RING, ViewRing, dequantX, dequantY, readViewDelta, viewIndex, type MakePerson } from "../../shared/net/view.ts";
import { BTN_AIR_REMOTE, BTN_PRIMARY, BTN_RELOAD, BTN_SECONDARY, BTN_SPRINT, Body, MF_DOWN, MF_LED, MODE_SWIM, stanceEye, stepBody, stepOut, stillJet, type MoveParams } from "../../shared/sim/character.ts";
import { REACT_RULES } from "../../shared/sim/react.ts";
import { B_CHEST, ZONE_NONE } from "../../shared/anim/human.ts";
import { quatNlerp } from "../../shared/math/quat.ts";
import { unpackBoatHullCondition, unpackBoatFlooding, unpackVehicleRadio, interpolateRotorPhase, unpackVehicleQuaternion, unpackRotorRpm, unpackRotorPhase, unpackVehicleFuel, unpackEngineCondition, unpackRotorCondition, vehicleEngineRunning } from "../../shared/sim/vehicle-presentation.ts";
import { blendDoors } from "../../shared/sim/vehicle-panels.ts";
import { isSkateboard, isWheelVehicle } from "../../shared/sim/vehicle.ts";
import { jetSpoolOfRpm, unpackJetNozzle } from "../../shared/sim/jet-gauge.ts";
import { PredictionTrace } from "./diagnostics.ts";
import { sampleTyres } from "./car-tyres.ts";
import { CarCrashes } from "./car-crashes.ts";
import { readCrash, type RoadImpact } from "../../shared/net/car-crash.ts";
import { unpackVehiclePitch, unpackVehicleRoll, unpackVehicleSteering, unpackVehicleWheel, unpackVehicleGroundPitch, unpackVehicleGroundRoll, unpackVehicleRideOffset, vehicleRideGrounded, unpackVehicleGear, unpackVehicleRpm, vehicleShifting, unpackVehicleLightMode, unpackVehicleMissingPanels } from "../../shared/sim/vehicle-words.ts";
import { actionsOf, stepCreature, usesBite } from "../../shared/sim/creature-actions.ts";
import { ACT_NONE, FISTS, W_GUN, actionOut, biteCost, poseHold, stepAction, suitButtons } from "../../shared/sim/weapon.ts";
import { aimSeed, aimShot, scopeFitted, shotAim, stepAim, zeroUnits } from "../../shared/sim/aim.ts";
import { F_PROP, GEAR_COUNT, GEAR_WORN, WORN_LENGTH } from "../../shared/sim/entities.ts";
import { FootContacts, FootVehicles } from "../../shared/sim/foot-contact.ts";
import { Inventory } from "../../shared/sim/items.ts";
import type { Kept } from "./balls.ts";
import { readTribe, readTribeLog, TribeState } from "./tribe.ts";
import { readPins, type PinView } from "./pins.ts";
import { readTalk, type TalkView } from "./talk.ts";
import { V_COUNT, Vitals } from "../../shared/sim/vitals.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import type { Heightfield } from "../../shared/world/heightfield.ts";
import type { TideEyeSite } from "../../shared/world/tide-eye.ts";
import { ORB_GAIN_UNITS, type OrbSite } from "../../shared/world/orb.ts";
import { MESH_LEAST } from "./render/splash-weight.ts";
import { readScreens, type ScreenState } from "../../shared/video/screen.ts";
import { staticKinds, type MapLandmark, type MapPart, type MapSpawn, type MapStatics } from "../../shared/world/mapfile.ts";
import type { Buildings } from "../../shared/world/buildings.ts";
import { NodeField, type NodeSource } from "../../shared/world/nodes.ts";
import { heapAt, heapHealth } from "../../shared/world/breaking.ts";
import { FramesTold, ROW_EMPTY, ROW_IN_PLACE, ROW_KEYED, RowCoder, networkRowOptions } from "../../shared/world/rows.ts";
import type { FrameDef } from "../../shared/world/lattice/frames.ts";
import { GONE_BLAST, GONE_TAKEN, PUT_AS_IS, PUT_FREE, StructureStore, withSurfaces, type ChunkTable } from "../../shared/world/structures.ts";
import { CMD_CHUNK_AGAIN, CMD_FAR, CMD_HAVE, CMD_SELECT, CMD_STATICS, HAVE_MOST, HAVE_REACH, RESULT_BUSY, RESULT_OK, S_FAR, S_MARKS, S_TACTICAL } from "../../shared/net/protocol.ts";
import { FarStore } from "./farcells.ts";
import { GoneStore } from "./gonelists.ts";
// Read by every session, so the cut holds headless too.
import "./teleport-load.ts";
import { ArmsState } from "./arms.ts";
import { PlayState } from "./play.ts";
import type { FarSource } from "./render/far.ts";
import type { CityMaker } from "./render/citymake.ts";
import type { CitySource } from "./render/farcity.ts";
import type { HeldTops } from "./render/blocks.ts";
import type { HeldStatics, MapRows } from "./map-statics.ts";
import type { BlocksSource } from "./render/cityblocks.ts";
import { CityStatics } from "../../shared/world/city.ts";
import { NodeChanges, type FarNodeSource } from "./render/farnodes.ts";
import { MapStore } from "./tactical.ts";
import { PeopleBook } from "./people-book.ts";

/** What the server tells of the creature whose inventory is open (OWN_SUBJECT). */
export interface Subject {
  taming: boolean;
  owned: boolean;
  level: number;
  progress: number;
  te: number;
  torpor: number;
  food: number;
  id: number;
  points: number;
  stance: number;
  following: boolean;
  wandering: boolean;
  shell?: number;
  watch?: number;
  saddled: boolean;
  breeds: boolean;
  mating: boolean;
  female: boolean;
  stage: number;
  maturity: number;
  mate: number;
  wait: number;
  xp: number;
  nextXp: number;
  levelCap: number;
  wild: number[];
  mutated: number[];
  tamed: number[];
  healthNow: number;
  healthMax: number;
  staminaNow: number;
  staminaMax: number;
  oxygenNow: number;
  oxygenMax: number;
  foodNow: number;
  foodMax: number;
  torporNow: number;
  torporMax: number;
  load: number;
  capacity: number;
  melee: number;
  speed: number;
  imprint: number;
  mutMat: number;
  mutPat: number;
  mother: string;
  father: string;
  saddle: number;
  saddleQuality: number;
  /** Who it is imprinted on, "" for none. */
  imprinter: string;
  /** Its care while young (careText in client/core/hud.ts says it). */
  want: number;
  wantItem: number;
  careAt: number;
  late: boolean;
  walked: number;
}

/** A young creature's care as the look at it is told (OWN_OVERHEAD): a WANT_ of shared/sim/breeding.ts and its due tick. Shares are 0 to 1. */
export interface LookedCare {
  imprint: number;
  want: number;
  wantItem: number;
  careAt: number;
  late: boolean;
  walked: number;
}

/** The tribe's creature's orders as the look at it is told (OWN_OVERHEAD): a stance of server/behavior.ts, and three switches. */
export interface LookedOrders {
  stance: number;
  following: boolean;
  wandering: boolean;
  mating: boolean;
  /** 0 where it cannot stand watch, else 1 plus its SENTRY_ mode (shared/sim/sentry.ts watchOf). */
  watch: number;
}

export interface SessionOptions {
  intent?: "create" | "resume";
  createRequest?: Uint8Array;
  name: string;
  /** The device key that owns the name, 16 random bytes kept by this client. */
  key: Uint8Array;
  /** Join without a body, if the server allows it. */
  spectate?: boolean;
  /** Content as written. ClientSession.registry holds the server-tuned version after the welcome. */
  registry: Registry;
  password?: string;
  /** Manifest.clipHash, the hash of every clip of the build. The server must pose with the same clips. */
  clipHash?: number;
  /** A look for a new survivor (shared/anim/look.ts). Without one, a new name waits in the creator for `create`. */
  look?: Uint8Array;
  /** A travel ticket: the survivor arrives with it from another server of the cluster (S_TRAVEL). */
  ticket?: Uint8Array;
  /** Returns null if this client does not have the map. */
  resolveMap(mapId: string, mapHash: number, dims: MapDims): Heightfield | null;
  /** The map's resource nodes, from the same pure function the server uses. */
  nodes?(hf: Heightfield, registry: Registry): NodeSource | null;
  /**
   * The map's static pieces by chunk, which the far city draws past the near rows (render/farcity.ts); without it the far
   * city is made of the statics staticsArrived gives. And where its levels are made, here if not given.
   */
  city?(registry: Registry): CityStatics | null;
  cityMaker?: CityMaker;
  /** The statics of the map file resolveMap accepts. With them the server sends a chunk's only where they differ (HELLO_STATICS). */
  statics?: MapStatics;
  /**
   * That map's statics a sector at a time, as the page holds them (map-statics.ts). With them the server is told at once
   * (CMD_STATICS), and a chunk message that takes from a sector not yet held waits for it, with every one after it.
   */
  held?: HeldStatics;
  /** The landmarks that map file sets down (MapContent). Past the near rows the scene draws each from its far mesh. */
  landmarks?: readonly MapLandmark[];
  /** Named public places baked into this map header. */
  chartPlaces?: readonly MapSpawn[];
  tideEyes?: readonly TideEyeSite[];
  /** The orbs in that map's head, which the scene draws at any distance. */
  orbs?: readonly OrbSite[];
  /** That map's tops as they come (mapload.ts StagedMap), of which the scene draws the city past the far city as blocks, where its levels are made. */
  tops?: HeldTops;
  /** That map's buildings, each sector's set in as it comes (mapload.ts StagedMap), or as a file read whole has them. */
  buildings?: Buildings | null;
}

/** Null if the tuning does not parse or the derived content does not compile. */
function derive(reg: Registry, tuning: string): Registry | null {
  const t = parseTuning(tuning);
  if (!t) return null;
  try {
    return deriveRegistry(reg, t);
  } catch {
    return null;
  }
}

/** A structure that was just destroyed, fell or was blown apart. */
export interface Rubble {
  /** The kind it was as it went: a city piece's form. */
  kind: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Its turn class as it stood (ChunkTable.twAt), or -1 for a kind with no form, which is turned by its yaw alone. */
  tw: number;
  /** GONE_DESTROYED, GONE_FELL or GONE_BLAST. */
  cause: number;
  /** Where the removal began. For a fall, where support was lost; for a blast, its centre. */
  ox: number;
  oy: number;
  oz: number;
  /** The server's tick it went at. */
  tick: number;
  /** A blast's reach in metres, 0 for any other cause. */
  radius: number;
  /** The heap's kind its slot took in its place, or 0 where the slot was emptied. */
  into: number;
  /** The kind the map placed there, whose finish a city piece and its heap are drawn in, or 0 for a piece that is not the map's. */
  map: number;
}

/** Beyond this the oldest queued rubble is dropped. */
const MAX_RUBBLE_QUEUED = 2048;

/** A blow that landed on body `id` (an entity index): the bone hit or -1, the unit way it went, how hard 0 to 1, and its IMPACT_ kind. */
export interface Impact {
  /** Melee contact relative to the feet, in metres, when the blow struck flesh. */
  readonly x?: number;
  readonly y?: number;
  readonly z?: number;
  readonly generation?: number;
  readonly id: number;
  readonly bone: number;
  readonly dx: number;
  readonly dy: number;
  readonly dz: number;
  readonly strength: number;
  readonly kind: number;
}
/** Impacts kept for the scene between frames. */
const MAX_IMPACTS = 64;

export class RemoteSample {
  /** Metres per second between the two snapshots, when a flying projectile mount asks for motion. */
  velocity: Float32Array | null = null;
  count = 0;
  /** The bodies the server said died, by id, with the tick of the snapshot that said so. Kept for a few seconds. */
  died: ReadonlyMap<number, number> = new Map();
  readonly id = new Uint32Array(MAX_VIEW);
  readonly gen = new Uint16Array(MAX_VIEW);
  readonly kind = new Uint16Array(MAX_VIEW);
  readonly x = new Float32Array(MAX_VIEW);
  readonly y = new Float32Array(MAX_VIEW);
  readonly z = new Float32Array(MAX_VIEW);
  /** Radians. */
  readonly yaw = new Float32Array(MAX_VIEW);
  readonly vehiclePitch = new Float32Array(MAX_VIEW);
  readonly vehicleRoll = new Float32Array(MAX_VIEW);
  readonly steering = new Float32Array(MAX_VIEW);
  readonly wheelAngle = new Float32Array(MAX_VIEW);
  readonly vehicleGroundPitch = new Float32Array(MAX_VIEW);
  readonly vehicleGroundRoll = new Float32Array(MAX_VIEW);
  readonly vehicleRideOffset = new Float32Array(MAX_VIEW);
  readonly tyreSpeed = new Float32Array(MAX_VIEW);
  readonly tyreSlip = new Float32Array(MAX_VIEW);
  readonly vehicleGrounded = new Uint8Array(MAX_VIEW);
  /** Each door's open share, 8 bits a door (shared/sim/vehicle-body.ts vehicleDoor). */
  readonly vehicleDoors = new Uint32Array(MAX_VIEW);
  readonly vehicleGear = new Int8Array(MAX_VIEW);
  readonly vehicleRpm = new Float32Array(MAX_VIEW);
  readonly vehicleMissingPanels = new Uint16Array(MAX_VIEW);
  readonly vehicleLightMode = new Uint8Array(MAX_VIEW);
  /** A thruster car's packed thruster state (shared/sim/vehicle-thrusters.ts), from its rotor word. */
  readonly skateClock = new Float32Array(MAX_VIEW);
  readonly vehicleThrust = new Uint32Array(MAX_VIEW);
  readonly vehicleShifting = new Uint8Array(MAX_VIEW);
  readonly vehicleRotorcraft = new Uint8Array(MAX_VIEW);
  readonly vehicleBoat = new Uint8Array(MAX_VIEW);
  readonly vehicleHullCondition = new Float32Array(MAX_VIEW);
  readonly vehicleFlooding = new Float32Array(MAX_VIEW);
  readonly vehicleRotorRpm = new Float32Array(MAX_VIEW);
  readonly vehicleRotorPhase = new Float32Array(MAX_VIEW);
  readonly vehicleFuel = new Float32Array(MAX_VIEW);
  readonly vehicleEngineCondition = new Float32Array(MAX_VIEW);
  readonly vehicleRotorCondition = new Float32Array(MAX_VIEW);
  readonly vehicleEngineOn = new Uint8Array(MAX_VIEW);
  readonly vehicleQx = new Float32Array(MAX_VIEW);
  readonly vehicleQy = new Float32Array(MAX_VIEW);
  readonly vehicleQz = new Float32Array(MAX_VIEW);
  readonly vehicleQw = new Float32Array(MAX_VIEW);
  /** 1 where the vehicle columns hold what a body sent no vehicle parts has, which then need not be written again. */
  readonly bare = new Uint8Array(MAX_VIEW);
  readonly flags = new Uint8Array(MAX_VIEW);
  readonly level = new Uint16Array(MAX_VIEW);
  /** Six colour regions per entity. Zero means the species' own colour. */
  readonly colors = new Uint8Array(MAX_VIEW * 6);
  readonly name: string[] = new Array<string>(MAX_VIEW).fill("");
  /** The moment sampled, in ticks. It may be fractional. */
  tick = 0;
  /** The pose and the cues, packed as the server sent them. See `AnimState.pack` and `packCue`. */
  readonly anim = new Uint32Array(MAX_VIEW);
  readonly tilt = new Float32Array(MAX_VIEW).fill(NaN);

  pose(st: AnimState, i: number): void {
    st.unpack(this.anim[i]!, this.cue[i]!, this.emote[i]!, this.react[i]!, this.stride[i]!);
    if (Number.isFinite(this.tilt[i])) st.pitch = this.tilt[i]!;
    st.ridden = this.ridden(i);
  }

  /** The seat numbers (an id and one) that bodies in view sit on, found once for each sample. */
  private readonly sat = new Set<number>();
  private satAt = Number.NaN;

  /** Whether a body in view sits on body `i`: a rider or a passenger, not one held or impaled. A rider's own view holds the rider. */
  ridden(i: number): boolean {
    if (this.satAt !== this.tick) {
      this.satAt = this.tick;
      this.sat.clear();
      for (let j = 0; j < this.count; j++) if (this.seat[j] !== 0 && this.seatSlot[j] !== 0 && !pinned(this.seatSlot[j]) && !atDoor(this.seatSlot[j]!)) this.sat.add(this.seat[j]!);
    }
    return this.sat.has(this.id[i]! + 1);
  }
  readonly cue = new Uint32Array(MAX_VIEW);
  /** A survivor's emote, packed as `AnimState.packEmote` does; 0 for none. */
  readonly emote = new Uint32Array(MAX_VIEW);
  /** The predicted survivor has no row in the view. Its snapshot carries this word separately. */
  ownEmote = 0;
  /** A survivor's reaction to a blow, as shared/anim/reactions.ts packs it; 0 for none. */
  readonly react = new Uint32Array(MAX_VIEW);
  readonly stride = new Uint8Array(MAX_VIEW);
  /** LOOK_BYTES each, valid where `hasLook` is 1. */
  readonly look = new Uint8Array(MAX_VIEW * LOOK_BYTES);
  readonly hasLook = new Uint8Array(MAX_VIEW);
  /** GEAR_COUNT content indices each, 0 for nothing. */
  readonly gear = new Uint16Array(MAX_VIEW * GEAR_COUNT);
  /** A survivor's hair clock start, -1 for none (shared/people/hair.ts), and WORN_LENGTH each, valid where `hasWardrobe` is 1. */
  readonly hairFrom = new Float64Array(MAX_VIEW).fill(-1);
  readonly wardrobe = new Uint32Array(MAX_VIEW * WORN_LENGTH);
  readonly hasWardrobe = new Uint8Array(MAX_VIEW);
  /** How fast hair grows, as the server sent it (shared/people/hair.ts hairRate). */
  hairRate = 0;
  /** 1 while the laser in its hand is on (the gear's "on" bit). */
  readonly on = new Uint8Array(MAX_VIEW);
  /** The station a vehicle's radio or the radio in a body's hand is tuned to, 0 for off or none (shared/sound/radio.ts). */
  readonly radio = new Uint8Array(MAX_VIEW);
  /** Each 0 for none: the owning team, the entity it sits on plus one, the ticks its growing takes, and the tick it will be grown. */
  readonly team = new Uint32Array(MAX_VIEW);
  readonly seat = new Uint32Array(MAX_VIEW);
  readonly seatSlot = new Uint8Array(MAX_VIEW);
  readonly seatGen = new Uint16Array(MAX_VIEW);
  readonly span = new Uint32Array(MAX_VIEW);
  readonly grown = new Uint32Array(MAX_VIEW);
}

const HISTORY = 128;
/**
 * Remote entities are drawn at least this many ticks behind the render clock, so there are two snapshots to blend between,
 * and further while snapshots come unevenly, up to REMOTE_DELAY_MAX. The server allows for it when it judges a shot (REWIND_SLACK).
 */
export const REMOTE_DELAY = 2;
export const REMOTE_DELAY_MAX = 4;
/** Seconds of how far the render clock ran past the newest snapshot before the next came, that the delay is set from. */
const JITTER_SECONDS = 5;
/** Ticks the client starts ahead of the server before any feedback. */
const INITIAL_LEAD = 4;
/**
 * The clock steers on the margins of the last MARGIN_WINDOW ticks of snapshots: the server should have had at least
 * TARGET_MARGIN inputs in hand each time, and never more than MARGIN_CAP, so that a lossy line does not spend on inputs in
 * hand the rewind a shot may have (REWIND_TICKS).
 */
const TARGET_MARGIN = 1;
const MARGIN_CAP = 5;
/** Ticks more of its sent inputs than the window's least the server may lack before late inputs say the line held them back. */
const STALL_TICKS = 4;
const MARGIN_WINDOW = 90;
const MAX_STEPS_PER_UPDATE = 8;
/** Ticks a teleport's cut is kept past the tick drawn. */
const CUT_PAST = 10;
/** Time constant of the fade that hides a correction, and the largest correction hidden, in metres. */
const SMOOTH_MS = CORRECTION_FADE_MS;
const SMOOTH_LIMIT = 3;
/** A fast body's largest hidden correction is its travel over this many seconds, so a boost's few ticks are eased. */
const SMOOTH_TRAVEL = 0.2;
/** The largest correction hidden of a vehicle driven: at its speed a tick's disagreement is metres. */
const VEHICLE_SMOOTH_LIMIT = 12;
/** Chunks around the body whose nodes stay filled until the tier says how many (assets/tiers.ts `nodes`). Collision needs one, drawing wants more. */
const NODE_RADIUS = 3;
/** Chunks kept after a drop on a desktop and on a touch device, the bytes of their tables at most, and a slot's bytes in a table. */
export const PARK_CHUNKS = 8;
export const PARK_CHUNKS_TOUCH = 2;
const PARK_BYTES = 4 * 1024 * 1024;
const SLOT_BYTES = 32;
/** Chunk messages kept waiting for a sector at most: past that the oldest is read, its slots from the map left out. */
export const WAITING_MOST = 2048;
/**
 * Milliseconds a chunk message is kept for its sector at most, and then read as one past WAITING_MOST is. A near
 * sector's statics come within a second or two of its chunks on a fair link; one that is slow, or fails, hides what
 * players built there no longer than this.
 */
export const WAITING_MS = 4000;
/** In `whole`: the chunk was put back from those kept, and the server's next rows for it bring it up to date. */
const CAUGHT_UP_NEXT = 2;
/** Milliseconds after a hand change is answered that its slot is still awaited. */
const HAND_GRACE_MS = 80;
/** Milliseconds with no snapshot past which the game's socket is taken as held back (`behind`): some snapshots' worth. */
export const BEHIND_MS = 300;
/** A view or far request the server was too busy to take is sent again this long after. The server reads either once a second. */
const ASK_AGAIN_MS = 1000;
/**
 * Ticks of snapshots after which a page that sent no input, such as a hidden one that draws no frames, acknowledges by
 * itself. The server reads against an acknowledged view only while it is younger than VIEW_RING, and sends it whole after.
 */
const QUIET_TICKS = 8;
export const CLOSED_BY_PEER = -1;
const CLOSED_BAD_MAP = -2;
/** The content this client derives from the server's tuning does not hash to the server's. */
export const CLOSED_BAD_CONTENT = -3;
/** The server speaks another version of the protocol. REJECT_VERSION is the same news from the server's side. */
export const CLOSED_BAD_VERSION = -4;
const LOG_LINES = 200;
/** Ticks a death the server told of is kept for the bodies drawn behind it. */
const DIED_KEPT = 2 * TICK_RATE;

/** Shots and feedback each keep this many events between frames. */
const MAX_EVENTS = 64;
/** A delayed frame can receive both launches and blasts from a hundred players. */
const MAX_ROCKET_EVENTS = 256;
export const MAX_SENTRIES = 8;
export type TimedScan = SentryScan & { received?: number };
/** The felled trees kept (EVENT_FELL), and the ticks one is news for. */
const FELLS_KEPT = 64;
const FELL_NEWS = 60;

/** One S_EVENT as received. Fields its kind does not carry are zero. See EVENT_* in shared/net/protocol.ts. */
export interface CombatEvent {
  amount?: number;
  reason?: number;
  kind: number;
  /** Ball contact speed in metres per second. Only the server reports a bounce. */
  contactSpeed?: number;
  contactBody?: boolean;
  sportHit?: boolean;
  /** Where a hit landed. */
  x: number;
  y: number;
  z: number;
  /** A ZONE_ of shared/anim/human.ts. */
  zone: number;
  /** For the attacker's hit with no zone, the kind of what is built that it landed on, a city piece as its map placed it: 0 for nothing built. */
  struck?: number;
  melee?: boolean;
  /** Set once BreakEffects.blows has taken the hit in. */
  blown?: boolean;
  damage: number;
  kill: boolean;
  /** Armor stopped some of it. */
  blocked: boolean;
  /** The side harm came from, as a facing in 256ths of a turn, if `side`; a silenced shot's is not told (Silencer Attachment). */
  bearing: number;
  side: boolean;
  /** A shot from a weapon with a silencer: no flash is drawn. */
  silenced: boolean;
  /** A round that flies: its weapon works under water, so it goes on there. */
  wet?: boolean;
  /** A round that is this client's own, told back to it: a throw, or its vehicle's gun. */
  mine?: boolean;
  /** The pilot already saw and heard this round on its input tick. */
  previewed?: boolean;
  /** The entity that fired a shot: the body holding the weapon, or the vehicle whose gun it is. */
  shooter?: number;
  /**
   * For a shot of one ray that ended, what the tracers found its line met (Shots.absorb), as a word of the sound
   * catalogue's materials (shared/sound/cues.ts VARIANTS); absent where they found nothing or have not looked.
   */
  material?: string;
  barrel?: number;
  /** A structure whose barrel launched this numbered round. */
  mount?: number;
  /**
   * A soul ball's (EVENT_BALL): the handle of the body that threw it (0 for none), and the tame's. A crescent's
   * (EVENT_CRESCENT): (x, y, z) is its middle as it left, `seed` the tick it left, `thrower` its thrower's handle, `far`
   * the metres it flies, `id` its facing (65536 to a turn) and `item` its thrower's kind. A guard's (EVENT_GUARD):
   * (x, y, z) is where the blow met it, `seed` the handle of the body that guards, `thrower` the handle of the body whose
   * blow it was (0 for none) and `id` a GUARD_ of shared/sim/wield.ts.
   */
  thrower?: number;
  tame?: number;
  /** A soul ball's: the tame came out ball sick. */
  sick?: boolean;
  /** Who killed this body, or what this body killed. */
  name: string;
  /**
   * The killing item's content index (0 for bare hands), and the range in metres. For a blast, `far` is its reach, `item`
   * what blew (0 for none) and (vx, vy, vz) the unit way out of what it went off on. For a soul ball's (EVENT_BALL),
   * (x, y, z) is the tame's feet, `item` its kind, `far` its body's radius, `vy` its height, and `kill` whether it went in.
   */
  item: number;
  far: number;
  /** The killed body's level, and the experience the kill gave. */
  level: number;
  xp: number;
  /**
   * For a shot, (x, y, z) is the origin and `item` the ammunition. If it `flies`, (vx, vy, vz) is its
   * velocity and `back` the ticks since it left. If not, (vx, vy, vz) is where it ended, as near as its message says it
   * (shared/net/bolts.ts); for a shot of more than one ray (`rays`, a shotgun's pellets) it is the aim's yaw and pitch in
   * wire units and its cone in degrees, and each ray is shotDir(`seed`, k, ...) of shared/sim/aim.ts.
   */
  flies: boolean;
  vx: number;
  vy: number;
  vz: number;
  back: number;
  rays: number;
  seed: number;
  /**
   * A round that goes off where it ends (EVENT_ROCKET) is read as a shot that flies, with its number here and whether it is
   * the reader's `own`. Its blast (EVENT_BLAST) says the number again, 0 for a blast with no round, and what it met: a
   * SURFACE_ and a MADE_ of shared/net/rockets.ts.
   */
  id: number;
  own: boolean;
  surface: number;
  made: number;
}

/** A predicted shot of this client's own, from its eye. yaw and pitch are in input units. */
export interface LocalShot {
  /** A pilot gets just the flash and sound until the server supplies the line. */
  vehicle?: number;
  x: number;
  y: number;
  z: number;
  /** Where the shot was pointed, with its kick and sway, in wire units, and its cone in degrees and seed (shared/sim/aim.ts). */
  yaw: number;
  pitch: number;
  cone: number;
  seed: number;
  draw: number;
  ammo: number;
  /** The weapon's content index: its rays a shot are shotRays of it and the ammunition. */
  weapon: number;
}

export interface TextLine {
  channel: number;
  /** A chat line's runs joined, or the whole of a plain line. */
  text: string;
  /** A chat line's runs (S_CHAT); absent for a plain line. */
  runs?: readonly TextRun[];
  /** The handle of the body that said a local chat line aloud; absent otherwise. */
  speaker?: number;
}

/** Chunks a side round what a sight is on whose near nodes are held, past the centre (D1090). */
const FOCUS_NODES = 1;

export class ClientSession {
  state: "connecting" | "active" | "closed" = "connecting";
  /** Reject reason from the server, or a negative local reason. */
  closeReason = 0;
  /** What the server said of a REJECT_TRAVEL. */
  closeText = "";
  /** The survivor left for another server of the cluster: the ticket to take there, and that server's world id (S_TRAVEL). */
  travelled: { ticket: Uint8Array; world: number } | null = null;
  /**
   * The server said it is stopping (S_RESTART): when, in ms since 1970, or 0 for no stop said. `leaving` is its "go":
   * the page is on its way to its waiting page. `lost` is a session that was in the world and whose connection
   * closed with no word, which the page waits out in place (client/core/waiting.ts).
   */
  restartAt = 0;
  leaving = false;
  lost = false;
  /** What the page waiting in place has to say, shown as the status; "" until it waits. */
  waiting = "";
  /** Told as each arrives, not at the next frame: a hidden tab draws no frames, and must leave all the same. */
  onRestart: ((go: boolean) => void) | null = null;
  onLost: (() => void) | null = null;

  /** The supply drops live on the map as the server last told them (S_SUPPLY), whole, and a count raised each time it does. */
  supply: SupplyList = { tiers: [], classes: [], rows: [] };
  supplyVersion = 0;
  airSupport = emptyAirSupport();
  private camera: DroneCamera = new StandInCamera();
  private readonly feedView: AirFeedView = { active: false, bay: 0, fuel: 0, signal: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, speed: 0 };

  /** The drone this page flies (air-camera.ts), predicted once the vehicles' code has come and set from the last view then. */
  get airCamera(): DroneCamera {
    const make = DASH_CODE.code?.camera;
    if (make && this.camera instanceof StandInCamera) {
      this.camera = Object.assign(make(), { alphaOf: () => this.alpha });
      this.camera.receive(this.airSupport, this.inputs, this.simTick);
    }
    return this.camera;
  }

  /**
   * The drone this page flies, as its feed shows it (air-feed.ts): its bay, fuel and signal, its camera and its speed.
   * The signal is the server's, falling with the distance from the rack it flew from.
   */
  get airFeed(): AirFeedView {
    const v = this.feedView, air = this.airSupport, pose = this.airCamera.sample(this.renderClock);
    let drone = null;
    for (let i = 0; pose && air.flight && i < air.drones.length; i++) if (air.drones[i]!.id === air.flight) drone = air.drones[i]!;
    v.active = pose !== null && drone !== null;
    if (!pose || !drone) return v;
    v.bay = drone.bay;
    v.fuel = drone.fuel;
    // The server counts the link from the drone's rack (AirDroneRange).
    v.signal = drone.signal;
    v.x = pose.x; v.y = pose.y; v.z = pose.z; v.yaw = pose.yaw; v.pitch = pose.pitch;
    v.speed = Math.hypot(pose.vx, pose.vz);
    return v;
  }

  airCommand(action: number, target = 0, bay = 0, ground?: { x: number; z: number; yaw: number }): number {
    if (action === AIR_ACTION.ground && !ground) return 0;
    return this.command(CMD_AIR_SUPPORT, (w) => {
      w.u8(action);
      w.u32(target);
      w.u8(bay);
      if (action === AIR_ACTION.ground && ground) {
        w.f32(ground.x);
        w.f32(ground.z);
        w.f32(ground.yaw);
      }
    });
  }
  /** Every moving static's state as the server last told it (S_MOTION), by ref: all after a welcome, then each as it is thrown. */
  readonly motions = new Map<number, MotionState>();
  readonly roadLights = new FarRoadLights();
  /** Sparse exact launch/resume state, keyed by generation-qualified entity handle. Kept across packet/snapshot ordering. */
  readonly corpseMotions = new FallCheckpoints();
  private corpseRetryAt = -TICK_RATE;
  private readonly motionSource: MotionSource = { states: () => this.motions, tick: () => this.tickClock, statics: () => this.world?.city?.statics ?? this.wholeCity() };
  world: (CollisionWorld & { mapId: string; dims: MapDims; far: FarSource; farNodes?: FarNodeSource; city?: CitySource; motion?: MotionSource; tideEyes?: readonly TideEyeSite[]; orbs?: readonly OrbSite[]; landmarks?: readonly MapLandmark[]; tops?: BlocksSource }) | null = null;
  /** Handle of the local entity, or 0 while there is none (spectating, dead). */
  ownHandle = 0;
  ownStride = 0;
  /** The emote word of the predicted survivor, as its snapshot carries it; 0 for none. */
  ownEmote = 0;
  private riderReact = 0;
  private wheelTaken = -1;
  private wheelRider = -1;
  /** The word on the driver whose seat the survivor is pulling at. */
  heldDriverReact = 0;
  ownKind = 0;
  /** Index of the entity its inputs drive in place of its own body, or -1. */
  driving = -1;

  /** At the wheel the predicted body is the vehicle and the survivor is in the view. */
  get survivorReact(): number {
    return this.driving < 0 ? this.own.react : this.riderReact;
  }

  /** Species of the predicted body: the survivor's own, or its mount's. */
  get bodyKind(): number {
    return this.own.kind !== 0 ? this.own.kind : this.ownKind;
  }
  /** A seat may stow the held item without changing its inventory slot. */
  get weaponsAllowed(): boolean {
    if (this.driving >= 0) return !this.registry.vehicle[this.own.kind];
    const b = this.own;
    if (!b.seat || !b.seatSlot) return true;
    if (pinned(b.seatSlot) || atDoor(b.seatSlot)) return false;
    const view = this.views.find(this.latestSnapshot);
    if (!view) return false;
    const parent = b.seat - 1;
    for (let i = 0; i < view.count; i++) if (view.id[i] === parent && view.gen[i] === b.seatGen) {
      const seat = this.registry.vehicle[view.kind[i]!]?.seats[b.seatSlot - 1];
      return seat?.driver !== true && seat?.weapons !== false;
    }
    return false;
  }
  /** A SESSION_* state, as the server last sent it. */
  sessionState = SESSION_ALIVE;
  readonly name: string;
  /** Cheats enabled. */
  admin = false;
  adminGun: AdminGun | null = null;
  ownLook: Uint8Array | null = null;
  /** The own survivor's hair clock start (OWN_LOOK), -1 for none, and how fast every head grows (shared/people/hair.ts). */
  ownHairFrom = -1;
  hairRate = 0;
  /** The server lets the own survivor be made again in the creator (OWN_REMAKE). */
  remaking = false;
  /** The id of the cluster's people manifest, its editions (OWN_PEOPLE, shared/people/doc.ts), or "" for none yet. */
  peopleManifest = "";
  /** The cluster's admin populations this client has loaded from the people manifests it was named. */
  readonly peopleBook = new PeopleBook();
  /** The latest counts and caps for the builder's preview. */
  buildPreview = makeBuildPreview();
  buildLimitsVersion = 0;
  get structuresNear(): number { return this.buildPreview.have; }
  get structuresCap(): number { return this.buildPreview.cap; }
  /** Hotbar slot in hand, 0 to 9, or -1. */
  held = -1;
  /** The station the radio in the own survivor's hand is tuned to, 0 for none (OWN_HELD). Others' are RemoteSample.radio. */
  ownRadio = 0;
  /** The last CMD_SELECT not yet answered, and until when its answer's slot may still be on its way. */
  private handSeq = 0;
  private handGrace = -1;
  /** Whether the hand is changing: `held` is then the slot the server is leaving. */
  get handChanging(): boolean {
    return this.handSeq !== 0 || this.lastNow < this.handGrace;
  }
  /** Added to the tick to get the time of day. */
  dayOffset = 0;
  /** Text from the server, oldest first. `logVersion` counts every line ever added. */
  readonly log: TextLine[] = [];
  logVersion = 0;
  /** The newest line each body said aloud, by entity index, until the HUD lets it go (client/core/speech.ts). */
  readonly speech = new Map<number, Speech>();
  /** Sir. EE as the server last told of him (OWN_EE, led-load.ts); null until it has. */
  ee: EeTold | null = null;
  /** The last secret the server sent this session alone (S_SECRET), until the console has shown it and closed; "" for none. Never in `log`. */
  secret = "";
  /** Values at a tick and their rates, as the server last sent them. Evaluate with `vitals.at(i, serverTick)`. */
  readonly vitals = new Vitals();
  /** It came from another server of the cluster and chooses where to rise, as the server says (CHOOSE_ARRIVED). */
  get arriving(): boolean {
    return this.sessionState === SESSION_DEAD && this.choosing === CHOOSE_ARRIVED;
  }
  hasVitals = false;
  /** Oldest first. Falling.absorb empties it. */
  readonly rubble: Rubble[] = [];
  /** Server rules the client acts on. */
  generatorRange = 0;
  turretRangeMultiplier = 1;
  damageNumbers = true;
  globalChat = true;
  hitMarkers = true;
  thirdPerson = true;
  crosshair = true;
  mapLocation = true;
  corpseLocator = true;
  /** The server shows creative mode: the menu has a Creative entry. Whether its tools work is the admin role's to say. */
  creative = false;
  pve = false;
  motdSeconds = 20;
  /** The server's clock scales: the whole cycle, and the day and the night within it. */
  readonly clock = { cycle: 1, day: 1, night: 1 };
  /** Content as written until the welcome, then what the server's tuning makes of it (shared/content/tuning.ts). */
  registry: Registry;
  /**
   * voice is what opens the voice socket: speaker number, token and rights. In tribe, name is "" alone
   * and invite is "" for none. Each `version` counts updates.
   */
  readonly voice = { slot: 0, token: new Uint8Array(TOKEN_BYTES), rights: 0, version: 0 };
  readonly tribe = new TribeState();
  /** Each is a buff's content index and the tick it ends, or 0 for no end. */
  readonly buffs: { buff: number; until: number }[] = [];
  /** Predicted shots of its own body, oldest first. Shots.absorb empties it. */
  readonly fired: LocalShot[] = [];
  /** Presentation-time carrier, current own pose. Installed by App; false retains the bootstrap capsule fallback. */
  shotOrigin: ((out: Float64Array, tick: number, yaw: number, pitch: number) => boolean) | null = null;
  private readonly shotEye = new Float64Array(3);
  private firedTick = 0;
  /** Presses of its gun's trigger with no rounds and none to load, as predicted: the sound clicks for each new one. */
  dry = 0;
  private dryTick = 0;
  /** The last tick its own body was felt bumping a wall, and the last it touched one at all. */
  private bumpTick = 0;
  breachLaunchMount = -1;
  breachLaunchTick = -100;
  /** The next rendered frame takes the strongest breach impact since it last drew. */
  breachShake = 0;
  private wallTick = -2;
  /** Oldest first. Shots.absorb takes the shots and blasts, then Feedback.absorb empties it. */
  readonly crashes = new CarCrashes();
  readonly events: CombatEvent[] = [];
  /** Blows that landed on bodies near, oldest first (EVENT_IMPACT). The scene takes them each frame. */
  readonly impacts: Impact[] = [];
  /** Paid healing pulses since the last frame. The scene resolves handles against the bodies in view. */
  readonly heals: { healer: number; radius: number; targets: number[] }[] = [];
  readonly roars: { caller: number; radius: number; targets: number[]; seconds: number }[] = [];
  scans: TimedScan[] = [];
  /** Bodies near that went out cold or came round, oldest first (EVENT_OUT). Sound takes them (sound/people.ts). */
  readonly outs: { id: number; out: boolean }[] = [];
  readonly strikes = new StrikeRing();
  /**
   * Collapses told since they were last taken (EVENT_COLLAPSE), for the dust drawn over them from afar: the middle of what
   * fell, its foot, and how far across and how tall it stood, in metres. The oldest goes when a ninth comes.
   */
  readonly collapses: { x: number; z: number; foot: number; across: number; tall: number }[] = [];
  /** Buildings heard to give since they were last taken (EVENT_GROAN): where each gave. The oldest goes when a ninth comes. */
  readonly groans: { x: number; y: number; z: number }[] = [];
  /** The last trees told felled (EVENT_FELL), a ring: each one's ref, the tick, the cutter's handle and the way its top is pushed. */
  private readonly fellRef = new Uint32Array(FELLS_KEPT);
  private readonly fellTick = new Uint32Array(FELLS_KEPT);
  private readonly fellCutter = new Uint32Array(FELLS_KEPT);
  private readonly fellPush = new Uint8Array(FELLS_KEPT);
  private fells = 0;
  /** Creatures just tamed, waiting for the naming prompt. te is in percent. */
  readonly tamed: { handle: number; kind: number; level: number; te: number }[] = [];
  /**
   * The creature whose inventory is open, or null when the open container is not a creature. Shares are 0 to 1. Its stats
   * follow (OWN_SUBJECT): points per stat in STAT_NAMES order, vitals as current and most, load and capacity in kilograms,
   * melee and speed as multiples of the base, imprint 0 to 1, and the parents' names ("" for one unnamed or gone). Then who
   * it is imprinted on and, while young, its want.
   */
  subject: Subject | null = null;
  private platformBrake = 0;
  /** The creature the survivor rides (OWN_RIDE), or null. Shares are 0 to 1; `xp` is the share of its level. */
  mount: { name: string; level: number; xp: number; health: number; food: number; weight: number } | null = null;
  /**
   * What the server tells of the creature the survivor looks at (OWN_OVERHEAD), or null. Shares are 0 to 1, or -1 where it
   * tells nothing. `orders` and `care`, a young one's, are told to its tribe, or null.
   */
  looked: { id: number; health: number; food: number; torpor: number; taming: number; te: number; mating: number; tribe: string; orders: LookedOrders | null; care: LookedCare | null } | null = null;
  inventory: Inventory | null = null;
  open: { name: string; inventory: Inventory; takeOnly: boolean; kind?: number; deviceRef?: number; turretRef?: number } | null = null;
  /** The tames kept in the soul balls of the own inventory and of the open box, by slot (OWN_KEPT). */
  readonly kept: [Map<number, Kept>, Map<number, Kept>] = [new Map(), new Map()];
  /**
   * The open container when it is a crafting station (OWN_STATION), or null. `kind` is the station's structure kind and `ref`
   * the structure; `out` the tick its fire is due to go out (0 when it does not burn); `lanes` what its fire makes by itself,
   * each unit done at `doneAt` (0 while it waits); `jobs` its queue, a unit paused for want of fuel with `rest` ticks left.
   */
  station: { kind: number; ref: number; out: number; lanes: { item: number; doneAt: number }[]; jobs: { item: number; left: number; doneAt: number; rest: number }[] } | null = null;
  /** Oldest first. */
  readonly markers: { kind: number; x: number; y: number; z: number; tick: number; kit?: boolean }[] = [];
  /** The pins of its team that the survivor may see, oldest first (OWN_PINS). */
  readonly pins: PinView[] = [];
  /** The talk with one of Cast's people the survivor has open, or null (OWN_TALK). */
  talk: TalkView | null = null;
  /**
   * While the survivor has no body: the map's spawn points, then its tribe's beds. `kind` is the bed's structure kind (0 for a
   * spawn point), `readyAt` the tick it may be risen at from (0 for now). `choosing` says why (CHOOSE_), and `placesList` is the
   * list's number, which a choice names.
   */
  readonly respawnPoints: { kind: number; name: string; x: number; z: number; readyAt: number }[] = [];
  choosing = CHOOSE_DIED;
  placesList = 0;
  /** The map beyond the view: structure cells and marks, as the server sends them. */
  readonly tactical = new MapStore();
  /** The zero, metres, the sight the app has raised has dialled (0 for none): a predicted shot is lifted as the server lifts it. */
  sightZero = 0;
  /** Every tribe's structures beyond the view, within the reach `askFar` names, for drawing and never for the map. */
  readonly far = new FarStore();
  /** Which of the map's own pieces no longer stand in the chunks within the reach `askFar` names for them. */
  readonly gone = new GoneStore();
  /** The weapons of what it drives, and any seeker on what it rides (client/core/arms.ts). */
  readonly arms = new ArmsState();
  /** The soul ball's play throw and the tame played through it (client/core/play.ts). */
  readonly play = new PlayState();
  /**
   * Per chunk, 1 once its last row has come since it was last dropped: the near store holds it whole. CAUGHT_UP_NEXT for
   * one put back from those kept, until the rows changed while it was away have come: they are not news.
   */
  private whole = new Uint8Array(0);
  /** The most chunks kept after the server says to drop them, for coming back to (CMD_HAVE). The shell sets fewer on a touch device. 0 keeps none. */
  parkMost = PARK_CHUNKS;
  /** The tables of the chunks kept, oldest first, and their bytes. */
  private readonly parked = new Map<number, ChunkTable>();
  private parkedBytes = 0;
  /** The command that said which it kept (CMD_HAVE), until its answer; the chunks it named; and the chunk the body was in when they were last looked through. */
  private haveSeq = 0;
  private readonly haveSaid = new Set<number>();
  /** Accepted tables stay detached while the server withdraws rows that have left sight. */
  private readonly returning = new Set<number>();
  private haveAt = -1;
  /** The map's statics, come after the session began (staticsArrived). */
  private arrived: MapStatics | null = null;
  private heldCity: CityStatics | null = null;
  /** The command that told the server of them (CMD_STATICS), until its answer. */
  private staticsSeq = 0;
  /** The map's statics' kinds as content indices, from the welcome or CMD_STATICS's answer, when the client takes chunks from them. */
  private staticKinds: Uint16Array | null = null;
  /**
   * Chunk messages kept, oldest first: each takes slots from a sector of `opts.held` not yet held, or follows one kept of
   * its own chunk or one that names a frame it names. How many are kept of each chunk and name each frame, the chunks
   * and frames a pass has left kept, the frames of the one being read, a reader for them, and the rows of a whole map's
   * table.
   */
  private readonly waitingRows: KeptMessage[] = [];
  private readonly waitingOf = new Map<number, number>();
  private readonly waitingFrames = new Map<number, number>();
  private readonly stuck = new Set<number>();
  private readonly stuckFrames = new Set<number>();
  private keptFrames: ReadonlyMap<number, FrameDef> | null = null;
  private readonly waitingReader = new BitReader();
  /** Chunk messages kept waiting at most (WAITING_MOST), and the milliseconds one is kept at most (WAITING_MS). */
  waitingMost = WAITING_MOST;
  waitingMs = WAITING_MS;
  private readonly wholeRows: MapRows = { kind: new Uint16Array(0), yaw: new Uint16Array(0), x: new Float32Array(0), y: new Float32Array(0), z: new Float32Array(0), from: 0, to: 0 };
  /** Reads a chunk message's rows (shared/world/rows.ts), made with the world. */
  private rows: RowCoder | null = null;
  /** The frames the server has defined to this session, for one this store let go with its last row and a row names again. */
  private readonly framesTold = new FramesTold();
  carryWeight: [number, number] | null = null;
  hasCompanion = false;
  tekHum = false;
  tekStorage: ReadonlyMap<number, TekStorageSummary> = new Map();
  tekStorageVersion = 0;
  /** `spent` is the points spent per stat in STAT_NAMES order; melee, speed and crafting are multiples of the base. */
  readonly progress = { xp: 0, level: 1, statPoints: 0, spent: [] as number[], melee: 1, speed: 1, crafting: 1, engramPoints: 0, engrams: [] as number[], jobs: [] as { item: number; left: number; doneAt: number }[], version: 0 };
  /** Resource nodes around the body, filled from the map minus those the server reports used up. */
  nodeField: NodeField | null = null;
  private vehicleTrees: PredictedTrees | null = null;
  get predictedTrees(): PredictedTrees | null { return this.vehicleTrees; }
  private treeDriver = 0;
  saddleTrigger = 0;
  /** The hold of the creature driven, as its last snapshot packs it: HOLD_WIELD while an item is in its jaws. */
  mountHold = 0;
  private nodeChunk = -1;
  private nodeRadius = NODE_RADIUS;
  /** The chunk a sight is on whose near nodes are held too (focusNodes), or -1. */
  private nodeFocus = -1;
  /** The chunks the near node field holds for the body, and the ground's changes when they were chosen. */
  private nodeHeld: number[] = [];
  private nodeSeen = -1;
  private readonly nodeGone = new Map<number, number[]>();
  private readonly nodeCrushed = new Map<number, number[]>();
  /** Per chunk told of that holds a cut tree, each one's word by its slot (cutWord). */
  private readonly nodeCut = new Map<number, Map<number, number>>();
  /** Chunks whose used-up nodes were told, for the far nodes. */
  private nodeChanges: NodeChanges | null = null;
  /** Bodies the server said died, by id, and the ids one snapshot said so of. */
  private readonly died = new Map<number, number>();
  private readonly dying: number[] = [];
  onResult: ((seq: number, code: number) => void) | null = null;
  /** The server's answer to a placement (S_PLACED), the same object each time, and a chunk row that has landed, by its ref. */
  onPlaced: ((placed: Placed) => void) | null = null;
  private readonly placed = makePlaced();
  onRow: ((ref: number) => void) | null = null;
  /**
   * Told of each structure row a snapshot changes in a chunk already whole: its kind before and after (0 where there is
   * none), where, its health before and after, and for a removal its GONE_ cause (else -1). For sound only.
   */
  onStructure: ((was: number, kind: number, x: number, y: number, z: number, hpWas: number, hp: number, cause: number) => void) | null = null;
  /**
   * A witnessed depletion/regrowth in a known chunk. Crushed trees leave no stump; initial join state emits no effects.
   * `word` is the slot's cut now (cutWord), 0 for none, and `wordBefore` its cut before.
   */
  onNode: ((chunk: number, index: number, used: boolean, crushed: boolean, form?: number, word?: number, wordBefore?: number) => void) | null = null;
  /** Predicted local body after the latest simulated tick; while its ground is not held, the body the server last told. */
  readonly own = new Body();
  /** The fields once their code has come (fields-load.ts), else null: nothing to meet. */
  fields: SessionFields | null = null;
  /** Field news reached ticks already stepped: the next snapshot replays from itself. */
  private fieldsReplay = false;
  /** The server has a dry field and its feed has not been read yet: the body is not predicted till it has. */
  private fieldsOwed = false;
  /** The ground within PREDICTED_REACH of the body is the map's own and its nodes held, so the body is predicted on it. */
  predicting = false;
  /** Settles once the welcome has come or the session has closed. */
  readonly welcomed: Promise<void>;
  private welcomedNow!: () => void;
  /** One tick earlier, for render interpolation. */
  readonly ownPrev = new Body();
  ownYaw = 0;
  ownPitch = 0;

  /** Latest tick the client has simulated. */
  simTick = 0;
  /** Fractional tick clock that `simTick` follows. */
  tickClock = 0;
  /** Smoothed estimate of the newest server tick received. */
  renderClock = 0;
  /** How many ticks behind the render clock remote entities are drawn: further while snapshots come unevenly. */
  remoteDelay = REMOTE_DELAY;
  /** The tick sampleRemote last drew remote entities at, which is what was on screen when the next input is sampled. 0 before the first. */
  shown = 0;
  /** Bodies moved at once by a teleport, by entity index: the tick of the move, across which they are not blended. */
  readonly cuts = new Map<number, number>();
  latestSnapshot = 0;
  /** The snapshot before the newest, which a correction was compared from. */
  private previousSnapshot = 0;
  /** The server's tick at the welcome. */
  joined = 0;
  /** The frame clock, in ms, when the newest snapshot was taken in; -1 before the first. */
  private snapshotAt = -1;

  /**
   * `corrections` counts snapshots that moved the predicted body. `stateCorrections` counts those that changed only other
   * predicted state. `transitions` counts those that changed which body it is or where it sits (a mount, a seat), which
   * nothing predicts and are not counted as either. `unsent` counts commands too long for a message.
   */
  readonly stats = { snapshots: 0, undecodable: 0, corrections: 0, stateCorrections: 0, transitions: 0, clockJumps: 0, margin: 0, rttTicks: 0, bytesIn: 0, bytesOut: 0, unsent: 0, unheld: 0 };
  /** Counts every message on the socket while the debug bar is on (debug/net.ts). */
  tap: NetTap | null = null;
  /** Where the tap was last told a snapshot's section ended, in bits from the message's start. */
  private marked = 0;
  /** A person sent as a seed, made from the content the server tuned or the cluster's admin populations (shared/people/person.ts). */
  private readonly makePerson: MakePerson = (seed, population, revision) => this.peopleBook.body(this.registry, seed, population, revision);
  private readonly tally = (op: number, kind: number, bits: number): void => {
    this.marked += bits;
    this.tap?.snapshot(SNAP_BODIES, op, kind, bits);
  };
  readonly prediction = new PredictionTrace();
  /** What is left to hide of the last correction. Add it to the body's position when drawing. */
  smoothX = 0;
  smoothY = 0;
  smoothZ = 0;
  readonly vehicleCorrection = new VehicleCorrection();
  vehicleContacts: VehiclePrediction | null = null;
  private readonly contactSnapshot = new ContactSnapshot();
  private readonly contactBefore = new Body();
  private readonly footBefore = new Body();
  private feet: FootContacts | null = null;
  private feetWorld: CollisionWorld | null = null;
  /** The vehicles of the newest snapshot, as its view carries them, and the tick they were read at. */
  private readonly footVehicles = new FootVehicles();
  private footTick = -1;
  /** The bodies the own body meets in its step, and the widest any reaches; -1 until measured. */
  private readonly blockers = new Blockers();
  /** SurvivorsBlock is off on this server: survivors pass through one another (server/blocking.ts). */
  survivorsPass = false;
  /** Whether street things, and dead wrecks and hulls, are searched for loot on this server (OWN_RULES). */
  searchStreet = false;
  searchWrecks = false;
  /** The shop is open on this server (OWN_RULES). */
  shop = false;
  /** What the server holds an orb's screen to: a scene's number or -1 for its programme, and its brightness. */
  orbOnly = -1;
  orbGain = 1;
  /** The server's water settings: how slow a hit may be and still splash, how much it throws, and where geometry starts. */
  splashSensitivity = 1;
  splashStrength = 1;
  splashMeshSize = MESH_LEAST;
  /** What each screen plays (shared/video/screen.ts), in SCREENS order: the orb's first. */
  screens: ScreenState[] = [];
  private blockReach = -1;
  /** Per tick stepped, the snapshot its input acknowledges, which its step meets the bodies in. */
  private readonly blockAck = new Uint32Array(HISTORY);
  private readonly blockAckTick = new Int32Array(HISTORY).fill(-1);
  /** Where each of those stood in that snapshot, and the metres a tick it went over the few before it. */
  private footFrom = new Float64Array(48);
  private footRate = new Float64Array(48);

  private readonly conn: Connection;
  private readonly opts: SessionOptions;

  get chartPlaces(): readonly MapSpawn[] | undefined { return this.opts.chartPlaces; }
  private move: MoveParams | null = null;
  private readonly inputs = new InputBuffer(HISTORY);
  /** Buttons seen down on any frame since the last tick was sampled. */
  private tapped = 0;
  private readonly bodies: Body[] = [];
  private readonly bodyTick = new Uint32Array(HISTORY);
  private readonly rotorQuatA = new Float64Array(4);
  private readonly rotorQuatB = new Float64Array(4);
  private readonly rotorQuat = new Float64Array(4);
  private readonly views = new ViewRing(() => new EntityView());
  /** What is drawn after each snapshot: every body as it was last told of. `views` are what deltas are read against. */
  private readonly drawn = new ViewRing(() => new EntityView());
  private readonly w = new BitWriter(MAX_CLIENT_MESSAGE);
  private readonly r = new BitReader();
  private readonly serverBody = new Body();
  /** The body the server last told while it was not predicted, that prediction starts again from. */
  private readonly told = new Body();
  private readonly passengerCompared = new Body();
  private lastNow = -1;
  private dilation = 1;
  private guardTick = 0;
  /** Ticks the margins say the clock is behind, which the next frame jumps unless it was long: then the frame was why. */
  private lateBy = 0;
  /** Ticks the server has told it gave up since the welcome, wrapping at 16 bits. */
  private given = 0;
  /** The newest tick stepped as the server steps a missing input, not sampled: no input at or before it is sent again. */
  private heldTo = 0;
  /** Ticks whose input is one the server let go of, which a replay steps with no pilot, as the server does. */
  private readonly letGo = new Uint8Array(HISTORY);
  /** The furthest the render clock ran past the newest snapshot before the next came, in each of the last few seconds, and which second each is. */
  private readonly ahead = new Float32Array(8);
  private readonly aheadAt = new Int32Array(8).fill(-1);
  /** A frame came late, and the render clock has not yet come back to the snapshots. */
  private hitch = false;
  /**
   * The margins reported, by their snapshot's tick, and how many inputs this client had sent past the newest the server had
   * then, as each came (NaN where the margin is a bound).
   */
  private readonly margins = new Int8Array(128);
  private readonly marginAt = new Uint32Array(128);
  private readonly marginHeld = new Float32Array(128);
  private needFull = true;
  /** The newest input sent, and the snapshot it acknowledged. */
  private sentInput = 0;
  private sentAck = 0;
  private commandSeq = 0;
  /** What `view` and `askFar` last asked the server for, and the commands that asked. After the server refuses one, neither is sent before `askAt`. */
  private viewCap = 0;
  private viewBytes = 0;
  private viewSeq = 0;
  private farAsked = -1;
  private goneAsked = -1;
  private farSeq = 0;
  private askAt = -Infinity;

  constructor(conn: Connection, opts: SessionOptions) {
    this.registry = opts.registry;
    this.name = opts.name;
    this.conn = conn;
    this.opts = opts;
    this.welcomed = new Promise((go) => (this.welcomedNow = go));
    for (let i = 0; i < HISTORY; i++) this.bodies.push(new Body());
    conn.onMessage = (channel, data) => this.receive(channel, data);
    opts.held?.onSet(() => (this.readWaiting(), this.askAgain()));
    if (opts.held) opts.held.keep = (part) => this.holdsSector(part);
    conn.onClose = () => {
      this.clearTekStorage();
      if (this.state !== "closed") {
        const was = this.state;
        if (was === "active") this.prediction.closed(this, "the socket closed");
        this.state = "closed";
        this.closeReason = CLOSED_BY_PEER;
        // One that was in the world and was told nothing has lost its server: a stop, a crash or the line between.
        if (was === "active" && !this.leaving && !this.travelled) {
          this.lost = true;
          this.onLost?.();
        }
      }
      this.welcomedNow();
    };
    const w = this.w;
    writeHello(w, PROTOCOL_VERSION, (opts.registry.source ?? opts.registry).hash, opts.clipHash ?? 0, opts.name, (opts.intent === "create" ? HELLO_NEW : opts.intent === "resume" ? HELLO_RESUME : 0) | (opts.spectate ? HELLO_SPECTATE : 0) | (opts.statics ? HELLO_STATICS : 0), opts.key, opts.look ?? null, opts.password ?? "", opts.ticket ?? null,opts.createRequest);
    this.send(CH_RELIABLE, C_HELLO, -1);
  }

  /** Sends what `w` holds, a message of C_ `kind` and CMD_ `sub` (or -1), and counts it. */
  private send(channel: number, kind: number, sub: number): void {
    const data = this.w.bytes();
    this.conn.send(channel, data);
    this.stats.bytesOut += data.length;
    this.tap?.sent(kind, sub, data.length);
  }

  /** `args` appends the op's arguments. Returns the sequence number, or 0 if nothing was sent. Commands are not predicted or resent. */
  command(op: number, args?: (w: BitWriter) => void): number {
    // The server expects sequence numbers without gaps, so an unsent command uses none.
    if (this.state !== "active") return 0;
    const seq = nextCommandSeq(this.commandSeq);
    const w = this.w;
    w.reset();
    writeCommand(w, seq, op);
    args?.(w);
    // Part of a command is worse than none, so one that does not fit a message is counted and not sent.
    if (w.overflow) {
      this.stats.unsent++;
      return 0;
    }
    this.commandSeq = seq;
    if (op === CMD_SELECT) {
      this.adminGun?.stow();
      this.handSeq = seq;
    }
    this.send(CH_RELIABLE, C_COMMAND, op);
    return seq;
  }

  /** A stalled/resumed renderer asks for current visible corpse state instead of replaying an unbounded old fall. */
  requestCorpseMotions(wanted: ReadonlySet<number>): void {
    if (wanted.size === 0 || this.tickClock - this.corpseRetryAt < TICK_RATE) return;
    const ids: number[] = [];
    for (const id of wanted) { ids.push(id); if (ids.length === 8) break; }
    if (this.command(CMD_CORPSE, w => { w.u8(ids.length); for (const id of ids) w.u32(id); })) this.corpseRetryAt = this.tickClock;
  }

  /**
   * Asks to be shown at most `cap` entities, in snapshots of at most `bytes`. Sent when either changes, and again when the
   * server was too busy to take it. The server holds both to its limits.
   */
  view(cap: number, bytes: number): void {
    if ((cap === this.viewCap && bytes === this.viewBytes) || this.lastNow < this.askAt) return;
    const seq = this.command(CMD_VIEW, (w) => (w.u16(cap), w.u16(bytes)));
    if (seq === 0) return;
    this.viewCap = cap;
    this.viewBytes = bytes;
    this.viewSeq = seq;
  }

  /**
   * Asks for far cells within `metres`, and for the lists of the map's pieces gone within `lists`. Sent when either changes,
   * and again when the server was too busy to take it. The server holds them to its FarRadius and GoneRadius.
   */
  askFar(metres: number, lists = 0): void {
    const m = Math.max(0, Math.min(0xffff, Math.round(metres)));
    const g = Math.max(0, Math.min(0xffff, Math.round(lists)));
    if ((m === this.farAsked && g === this.goneAsked) || this.lastNow < this.askAt) return;
    const seq = this.command(CMD_FAR, (w) => (w.u16(m), w.u16(g)));
    if (seq === 0) return;
    this.farAsked = m;
    this.goneAsked = g;
    this.farSeq = seq;
  }

  /** Ends the remake the server offered: with a look, the survivor is made again so; with null, it stays as it is. */
  remake(look: Uint8Array | null): number {
    return this.command(CMD_REMAKE, (w) => {
      w.bool(look !== null);
      for (let i = 0; look && i < LOOK_BYTES; i++) w.u8(look[i] ?? 0);
    });
  }

  /** Scissors or a hair dye in `slot` used on the survivor `handle` (0 for one's own): see CMD_GROOM. */
  groom(slot: number, item: number, handle: number, what: number, stage = 0): number {
    return this.command(CMD_GROOM, (w) => (w.varint(slot), w.u16(item), w.u32(handle), w.u8(what), w.u8(stage)));
  }

  create(look: Uint8Array, spawn?: number): number {
    return this.command(CMD_CREATE, (w) => {
      for (let i = 0; i < LOOK_BYTES; i++) w.u8(look[i] ?? 0);
      if (spawn !== undefined) w.u8(spawn);
    });
  }

  /** Send a console line. */
  text(line: string): number {
    return this.command(CMD_TEXT, (w) => w.string(fitBytes(line, MAX_TEXT_BYTES)));
  }

  /** An emote (shared/anim/emotes.ts): play (op 0) its number, at `target` for a pair; stop (1); join (2) `target`'s dance. */
  emote(op: number, n: number, target = -1): number {
    return this.command(CMD_EMOTE, (w) => (w.bits(op, 2), w.u16(n), w.varint(target + 1)));
  }

  /** The server chooses who hears the line on this channel. */
  chat(channel: number, words: string): number {
    const cut = words.length > MAX_CHAT_CHARS ? words.slice(0, MAX_CHAT_CHARS) : words;
    return this.command(CMD_CHAT, (w) => (w.bits(channel, 3), w.string(cut)));
  }

  /** Fraction of the way from `ownPrev` to `own` at the last `update`. */
  get alpha(): number {
    const a = this.tickClock - this.simTick;
    return a < 0 ? 0 : a > 1 ? 1 : a;
  }

  /**
   * Samples the given input for every tick that elapses. moveX and moveZ are -1..1 (right, forward). yaw and pitch are radians.
   * A held button seen between ticks reaches the next tick. The caller keeps single-tick buttons until sampled or canceled.
   */
  update(nowMs: number, moveX: number, moveZ: number, yaw: number, pitch: number, buttons: number, singleTick = 0): void {
    if (this.state !== "active") return;
    let dt = this.lastNow < 0 ? 0 : nowMs - this.lastNow;
    const frameMs = dt;
    this.lastNow = nowMs;
    if ((this.arrived || this.opts.held) && !this.staticKinds && this.staticsSeq === 0) this.staticsSeq = this.command(CMD_STATICS);
    this.peopleBook.poll();
    if (dt > 250) dt = 250;
    const ticks = (dt / 1000) * TICK_RATE;
    // The input clock keeps real time through a long frame, so the first input after it is on time. Margins told of
    // inputs sent before it say nothing of the clock, and none counts until snapshots can show those sent after.
    this.tickClock += (frameMs / 1000) * TICK_RATE + ticks * (this.dilation - 1);
    const long = frameMs > 100;
    if (long) {
      this.hitch = true;
      this.ignoreMargins(Math.floor(this.tickClock));
    } else if (this.lateBy > 0) this.jump(this.lateBy);
    this.renderClock += ticks;
    this.followJitter(ticks);
    this.vehicleCorrection.update(dt);
    this.vehicleContacts?.update(dt);
    if (this.smoothX !== 0 || this.smoothY !== 0 || this.smoothZ !== 0) {
      const keep = Math.exp(-dt / SMOOTH_MS);
      this.smoothX *= keep;
      this.smoothY *= keep;
      this.smoothZ *= keep;
      if (this.smoothX * this.smoothX + this.smoothY * this.smoothY + this.smoothZ * this.smoothZ < 1e-8) this.smoothX = this.smoothY = this.smoothZ = 0;
    }

    if (this.airCamera.id) {
      moveX = moveZ = 0;
      buttons = BTN_AIR_REMOTE | (buttons & BTN_SPRINT);
    }
    const qx = Math.round(clamp1(moveX) * 127);
    const qz = Math.round(clamp1(moveZ) * 127);
    const qyaw = Math.round((yaw / TAU) * YAW_UNITS) & 0xffff;
    const qpitch = Math.round((pitch / (PI / 2)) * PITCH_LIMIT);
    // Aimed, the look past its units goes too, in 256ths, for the shot (D1083): through a sight one unit is pixels wide.
    const aimed = (buttons & BTN_SECONDARY) !== 0;
    const fineYaw = aimed ? Math.round(((yaw / TAU) * YAW_UNITS - Math.round((yaw / TAU) * YAW_UNITS)) * 256) : 0;
    const finePitch = aimed ? Math.round(((pitch / (PI / 2)) * PITCH_LIMIT - qpitch) * 256) : 0;
    this.ownYaw = yaw;
    this.ownPitch = pitch;

    const once = buttons & singleTick;
    buttons &= ~singleTick;
    this.tapped |= buttons;
    this.holdGround();
    const target = Math.floor(this.tickClock);
    // After a long frame, or a jump past what one update steps, the ticks but the newest were never sampled and the
    // server may have stepped some already: they go as the server takes ticks it has no input for, and the input sampled
    // now is for the newest, which is on time.
    const unsampled = long || target - this.simTick > MAX_STEPS_PER_UPDATE ? Math.max(0, target - 1 - this.simTick) : 0;
    if (unsampled > 0) this.hold(target - 1);
    let steps = 0;
    while (this.simTick < target && steps < MAX_STEPS_PER_UPDATE) {
      const t = ++this.simTick;
      steps++;
      this.inputs.set(t, qx, qz, qyaw, qpitch, this.tapped | buttons | (steps === 1 ? once : 0), fineYaw, finePitch);
      if (this.driving >= 0 && (this.inputs.buttons[t & this.inputs.mask]! & (BTN_PRIMARY | BTN_AIR_REMOTE)) === BTN_PRIMARY) this.arms.primaryTick = t;
      this.letGo[t & (HISTORY - 1)] = 0;
      this.tapped = 0;
      this.ownPrev.copy(this.own);
      if (this.predicting) this.step(t);
      else this.stats.unheld++;
    }
    const newestInput = this.simTick;
    this.prediction.frame(frameMs, steps, unsampled, this, nowMs);
    const kept = this.waitingRows;
    // A message's wait runs from the first frame after it came, so a frame that stalls does not use it up.
    for (let k = kept.length - 1; k >= 0 && kept[k]!.at < 0; k--) kept[k]!.at = nowMs;
    if (kept.length > 0 && kept[0]!.at <= nowMs - this.waitingMs) this.readWaiting();
    if (steps > 0) {
      this.sendInputs(newestInput, steps);
      this.recenterNodes();
      this.sayKept();
      this.askAgain();
    }
  }

  /**
   * Steps the ticks to `to`, none of them sampled, as the server steps those it has no input for (server/game.ts): the
   * last input sent goes on for a while and is then let go of, as a replay does. They are not sent.
   */
  private hold(to: number): void {
    const inp = this.inputs;
    const last = this.sentInput;
    const i = last & inp.mask;
    const known = last > 0 && inp.has(last);
    const vehicle = this.registry.vehicle[this.own.kind];
    const span = holdTicks(!!vehicle && this.driving >= 0);
    const [x, z, buttons] = [inp.moveX[i]!, inp.moveZ[i]!, inp.buttons[i]!];
    const yaw = known ? inp.yaw[i]! : Math.round((this.ownYaw / TAU) * YAW_UNITS) & 0xffff;
    const pitch = known ? inp.pitch[i]! : 0;
    const quiet = known ? letGoButtons(vehicle, buttons) : 0;
    // Past its history the body is not stepped: the next snapshot gives it.
    if (to - this.simTick < HISTORY) for (let t = this.simTick + 1; t <= to; t++) {
      const held = known && t - last <= span;
      inp.set(t, held ? x : 0, held ? z : 0, yaw, pitch, held ? buttons & BUTTON_MASK : quiet);
      this.letGo[t & (HISTORY - 1)] = known && !held ? 1 : 0;
      this.ownPrev.copy(this.own);
      if (this.predicting) this.step(t, !known || held);
    }
    this.simTick = this.heldTo = to;
  }

  /** Where its living body is and how it moves, or null before the welcome, while dead or choosing, and watching. */
  get place(): { readonly x: number; readonly z: number; readonly vx: number; readonly vz: number } | null {
    return this.state === "active" && this.sessionState === SESSION_ALIVE && this.ownHandle !== 0 ? this.own : null;
  }

  /** The thief starts from the last predicted stride before the door took its body. */
  doorApproach(st: AnimState): void {
    if (seatMoveOf(this.own.react) !== JACK_WIND) return;
    const tick = this.simTick - ((this.simTick - reactStart(this.own.react)) & 255) - 1;
    const slot = tick & (HISTORY - 1);
    if (this.bodyTick[slot] !== tick || !this.inputs.has(tick)) return;
    const body = this.bodies[slot]!;
    if (body.seat || body.kind !== this.ownKind) return;
    st.stance = body.stance; st.mode = body.mode; st.grounded = body.grounded;
    st.setMotion(body.vx, body.vz, this.own.yaw * TAU / 65536, this.inputs.pitch[tick & this.inputs.mask]! * PI / 32768, body.vy);
    st.setAction(body.act, poseHold(this.registry.weapon[body.held] ?? FISTS), tick - body.actTicks, body.sportGrip, body.sportPower);
    st.stride = predictedStride(this.ownStride, st);
  }

  /** How far the predicted body turned over its last tick, in 1/65536 turns; 0 where that tick's body is not kept. */
  get ownTurn(): number {
    const t = this.simTick - 1, slot = t & (HISTORY - 1);
    if (t < 0 || this.bodyTick[slot] !== t) return 0;
    return ((this.own.yaw - this.bodies[slot]!.yaw + 32768) & 0xffff) - 32768;
  }

  /**
   * Whether the body is predicted from here on: the near node field takes the chunks whose ground has come, and the body
   * is predicted while all within PREDICTED_REACH hold the map's own ground. Where they do not it is drawn as the server
   * last told it, and where they come to, its prediction starts again from that.
   */
  private holdGround(): void {
    this.recenterNodes();
    this.makeDrive();
    // Knocked down, the body lies where the server's ragdoll has it, and is predicted again once it gets up. A vehicle is
    // predicted once the vehicles' code has come. Led, the server presses its keys (MF_LED).
    const held = !this.airCamera.id && this.groundHeld() && (this.own.mflags & (MF_DOWN | MF_LED)) === 0 && (this.vehicleContacts !== null || !this.registry.vehicle[this.own.kind]);
    if (held && !this.predicting && this.latestSnapshot > 0 && this.latestSnapshot < this.simTick) {
      this.predicting = true;
      this.told.copy(this.own);
      this.reconcile(this.latestSnapshot, this.told);
    }
    this.predicting = held;
  }

  /** The own vehicle's trees and prediction, made once the vehicles' code has come. */
  private makeDrive(): void {
    const drive = DRIVE_CODE.code, world = this.world;
    if (!drive || !world || this.vehicleContacts) return;
    const reg = this.registry, field = this.nodeField;
    this.vehicleTrees = drive.trees(world, reg, field);
    this.vehicleContacts = drive.prediction(world, reg, () => drive.trees(world, reg, field), this.vehicleTrees);
  }

  /**
   * What this page holds of the chunk at (x, z), for the record of play: whether all its rows have come, how many, whether
   * its statics are the page's own map's, and the nearest other body of the newest view within 4 m, its kind and metres.
   */
  private heldAt(x: number, z: number): { whole: boolean; rows: number; statics: boolean; near: string } {
    const world = this.world;
    if (!world) return { whole: false, rows: 0, statics: false, near: "" };
    const chunk = chunkAt(world.dims, x, z);
    const view = this.views.find(this.latestSnapshot), own = handleIndex(this.ownHandle);
    let near = "", best = 4;
    for (let i = 0; view && i < view.count; i++) {
      const d = Math.hypot(dequantX(view.qx[i]!) - x, dequantX(view.qz[i]!) - z);
      if (d < best && view.id[i] !== own && view.id[i] !== this.driving) [best, near] = [d, `${this.registry.defs[view.kind[i]!]?.id ?? view.kind[i]} ${d.toFixed(1)} m`];
    }
    return { whole: this.whole[chunk] !== 0, rows: world.structs.chunks[chunk]?.live ?? 0, statics: this.staticKinds !== null, near };
  }

  /** The server's air support view: the drone camera sets itself right from it. */
  receiveAir(view: AirSupportView): void {
    this.airCamera.receive(view, this.inputs, this.simTick);
  }

  get mapFocus(): ClientSession["place"] {
    return this.airCamera.sample(this.renderClock) ?? this.place;
  }

  private groundHeld(): boolean {
    if (this.fieldsOwed) return false;
    const b = this.own, r = PREDICTED_REACH, hf = this.world?.hf;
    if (!hf?.exactIn(b.x - r, b.z - r, b.x + r, b.z + r)) return false;
    // A wheel grips by the streets' lines where they are held and the 4 m cells where not; the server holds them all.
    const wheeled = this.driving >= 0 && !!this.registry.vehicle[this.own.kind];
    return !wheeled || (hf.streets?.heldIn(b.x - r, b.z - r, b.x + r, b.z + r) ?? true);
  }

  /** Fill `out` with remote entities interpolated to the current render time. */
  sampleRemote(out: RemoteSample, delayTicks = this.remoteDelay): void {
    out.count = 0;
    out.died = this.died;
    out.ownEmote = this.ownEmote;
    const renderAt = this.renderClock - delayTicks;
    const at = this.own.seat && this.driving < 0 ? Math.max(renderAt, this.latestSnapshot - PASSENGER_VIEW_DELAY) : renderAt;
    out.tick = at;
    out.hairRate = this.hairRate;
    this.shown = at;
    let a: EntityView | null = null;
    let b: EntityView | null = null;
    for (let i = 0; i < VIEW_RING; i++) {
      const v = this.drawn.at(i);
      if (v.tick === 0) continue;
      if (v.tick <= at) {
        if (!a || v.tick > a.tick) a = v;
      } else if (!b || v.tick < b.tick) b = v;
    }
    if (!b) {
      // Nothing newer has come: everyone stands as the newest snapshot has them, and that is the moment drawn.
      b = a;
      if (a) out.tick = this.shown = a.tick;
    }
    this.roadLights.delay = this.renderClock - out.tick;
    if (!b) return;
    const k = a && a !== b ? (at - a.tick) / (b.tick - a.tick) : 1;
    // The wheel changes owners on this tick. Its local driver must arrive with it even in a delayed view.
    const later = b, take = this.wheelRider >= 0 && at < this.wheelTaken ? this.drawn.find(this.wheelTaken) : null;
    let insert = -1, extra = 0, stale = -1;
    if (take) {
      const rider = take.id[this.wheelRider]!;
      insert = 0;
      while (insert < later.count && later.id[insert]! < rider) insert++;
      extra = insert >= later.count || later.id[insert] !== rider ? 1 : 0;
      if (extra && later.count === out.id.length) {
        // A full view trades a row the takeover snapshot dropped for the arriving rider.
        let j = 0;
        for (let old = 0; old < later.count; old++) {
          const id = later.id[old]!;
          while (j < take.count && take.id[j]! < id) j++;
          if (j === take.count || take.id[j] !== id || take.gen[j] !== later.gen[old]) { stale = old; break; }
        }
        if (stale >= 0 && stale < insert) insert--;
      }
    }
    let i = 0;
    const na = a ? a.count : 0, count = later.count + extra - (stale >= 0 ? 1 : 0);
    for (let row = 0; row < count; row++) {
      const fresh = row === insert, b = fresh ? take! : later;
      const old = row - (extra && row > insert ? 1 : 0);
      const j = fresh ? this.wheelRider : old + (stale >= 0 && old >= stale ? 1 : 0);
      const id = b.id[j]!;
      while (i < na && a!.id[i]! < id) i++;
      const n = out.count++;
      out.id[n] = id;
      out.gen[n] = b.gen[j]!;
      out.kind[n] = b.kind[j]!;
      out.flags[n] = b.flags[j]!;
      out.level[n] = b.level[j]!;
      out.name[n] = b.name[j]!;
      const look = b.look[j]!;
      out.hasLook[n] = look ? 1 : 0;
      if (look) out.look.set(look, n * LOOK_BYTES);
      out.hairFrom[n] = b.hairFrom[j]!;
      const worn = b.wardrobe[j]!;
      out.hasWardrobe[n] = worn ? 1 : 0;
      if (worn) out.wardrobe.set(worn, n * WORN_LENGTH);
      const gear = b.gear[j]!;
      if (gear) out.gear.set(gear, n * GEAR_COUNT);
      else out.gear.fill(0, n * GEAR_COUNT, (n + 1) * GEAR_COUNT);
      out.on[n] = b.on[j]!;
      out.radio[n] = b.radio[j]!;
      for (let q = 0; q < 6; q++) out.colors[n * 6 + q] = b.colors[j * 6 + q]!;
      out.team[n] = b.team[j]!;

      out.span[n] = b.span[j]!;
      out.grown[n] = b.grown[j]!;
      const both = !fresh && a !== b && i < na && a!.id[i] === id && a!.gen[i] === b.gen[j];
      const sameSeat = both && a!.seat[i] === b.seat[j] && a!.seatGen[i] === b.seatGen[j] && a!.seatSlot[i] === b.seatSlot[j];
      // A fall switches between feet and hips only at the first snapshot in its new frame.
      const switched = both && fallFrameChanged(this.registry.ids[b.kind[j]!] === "core:survivor", a!.cue[i]!, a!.react[i]!, b.cue[j]!, b.react[j]!);
      const cut = this.cuts.size > 0 ? this.cuts.get(id) : undefined;
      const across = cut !== undefined && both && a!.tick < cut && b.tick >= cut;
      let earlier = switched || k < .5;
      let launch: FallOrigin | undefined;
      if (both && a!.react[i] !== b.react[j]) {
        const old = a!.react[i]!, next = b.react[j]!, move = seatMoveOf(old);
        if (move || seatMoveOf(next)) {
          let change = b.tick;
          if (next) change -= (b.tick - reactStart(next)) & 255;
          else if (move === JACK_HAUL || move === JACKED_OUT || move === JACK_FREE) {
            change = a!.tick - ((a!.tick - reactStart(old)) & 255) + reactFrames(old);
            if (move === JACKED_OUT && (b.cue[j]! & CUE_DOWN) && b.tick > a!.tick + 1) {
              launch = this.corpseMotions.departure(makeHandle(id, b.gen[j]!), a!.tick, b.tick);
              if (launch) change = launch.tick;
            }
          }
          earlier = at < Math.min(b.tick, Math.max(a!.tick, change));
        }
      }
      const attachment = both && (across ? at < cut! : earlier) ? a! : b, attachmentRow = attachment === a ? i : j;
      out.stride[n] = attachment.stride[attachmentRow]!;
      out.seat[n] = attachment.seat[attachmentRow]!; out.seatSlot[n] = attachment.seatSlot[attachmentRow]!; out.seatGen[n] = attachment.seatGen[attachmentRow]!;
      const vehicle = this.registry.vehicle[b.kind[j]!];
      if (vehicle || hasVehicleParts(b, j) || (both && hasVehicleParts(a!, i))) {
        this.vehicleColumns(out, n, b, j, both ? a : null, i, k, isSkateboard(vehicle) ? "skateboard" : vehicle?.movement);
        out.bare[n] = 0;
      } else if (out.bare[n] === 0) {
        noVehicle(out, n);
        out.bare[n] = 1;
      }
      if (out.velocity) {
        const v = out.velocity, at = n * 3;
        if (sameSeat && !switched && !across) {
          const scale = TICK_RATE / ((b.tick - a!.tick) * POS_UNITS);
          v[at] = (b.qx[j]! - a!.qx[i]!) * scale;
          v[at + 1] = (b.qy[j]! - a!.qy[i]!) * scale;
          v[at + 2] = (b.qz[j]! - a!.qz[i]!) * scale;
        } else v.fill(0, at, at + 3);
      }
      if (sameSeat && !switched && !across) {
        out.x[n] = dequantX(a!.qx[i]! + (b.qx[j]! - a!.qx[i]!) * k);
        out.y[n] = dequantY(a!.qy[i]! + (b.qy[j]! - a!.qy[i]!) * k);
        out.z[n] = dequantX(a!.qz[i]! + (b.qz[j]! - a!.qz[i]!) * k);
        let turn = b.yaw[j]! - a!.yaw[i]!;
        if (turn > 512) turn -= 1024;
        else if (turn < -512) turn += 1024;
        out.yaw[n] = ((a!.yaw[i]! + turn * k) * TAU) / 1024;
      } else {
        out.x[n] = dequantX(attachment.qx[attachmentRow]!);
        out.y[n] = dequantY(attachment.qy[attachmentRow]!);
        out.z[n] = dequantX(attachment.qz[attachmentRow]!);
        out.yaw[n] = (attachment.yaw[attachmentRow]! * TAU) / 1024;
        if (vehicle && !both && a && !fresh && (cut === undefined || cut < a.tick)) this.roadLights.arriving(out, n, b.tick);
        if (launch && attachment === b && b.tick > launch.tick) {
          const back = (b.tick - at) / (b.tick - launch.tick);
          out.x[n]! += (launch.x - out.x[n]!) * back;
          out.y[n]! += (launch.y - out.y[n]!) * back;
          out.z[n]! += (launch.z - out.z[n]!) * back;
        }
      }
      out.tyreSpeed[n] = out.tyreSlip[n] = 0;
      if (vehicle && isWheelVehicle(vehicle) && !isSkateboard(vehicle)) sampleTyres(out, n, vehicle.spec.wheelbase,
        id === this.driving && this.predicting ? this.own : null, sameSeat && !switched && !across ? a : null, i, b, j);
      out.anim[n] = attachment.anim[attachmentRow]!;
      out.tilt[n] = sameSeat && !switched && !across && this.registry.tamedMove[out.kind[n]!]?.breach && !((a!.cue[i]! | b.cue[j]!) & (CUE_DEAD | CUE_OUT))
        ? blendPitch(a!.anim[i]!, b.anim[j]!, k, out.anim[n]!) : NaN;
      out.cue[n] = attachment.cue[attachmentRow]!;
      out.emote[n] = sameSeat && !switched && !across ? emoteAt(a!.emote[i]!, b.emote[j]!, at, b.tick) : attachment.emote[attachmentRow]!;
      out.react[n] = attachment.react[attachmentRow]!;
      if (this.predicting && this.driving >= 0 && this.registry.vehicle[this.own.kind]) this.vehicleContacts?.draw(out, n, Math.max(0, Math.min(1, this.tickClock - this.simTick)), this.simTick);
    }
  }

  /** The vehicle columns of `out` at `n`, from entity `j` of `b`, blended with entity `i` of `a` where it is given. */
  private vehicleColumns(out: RemoteSample, n: number, b: EntityView, j: number, a: EntityView | null, i: number, k: number, movement: string | undefined): void {
    const vehiclePose = b.vehiclePose[j]!;
    out.vehiclePitch[n] = unpackVehiclePitch(vehiclePose);
    out.vehicleRoll[n] = unpackVehicleRoll(vehiclePose);
    out.steering[n] = unpackVehicleSteering(vehiclePose);
    out.wheelAngle[n] = unpackVehicleWheel(b.vehicleWheel[j]!);
    const ride = b.vehicleRide[j]!;
    out.vehicleGroundPitch[n] = unpackVehicleGroundPitch(ride);
    out.vehicleGroundRoll[n] = unpackVehicleGroundRoll(ride);
    out.vehicleRideOffset[n] = unpackVehicleRideOffset(ride);
    out.vehicleGrounded[n] = vehicleRideGrounded(ride) ? 1 : 0;
    out.vehicleDoors[n] = b.vehicleDoors[j]!;
    out.vehicleRotorcraft[n] = movement === "rotor" ? 1 : 0;
    out.vehicleBoat[n] = movement === "boat" ? 1 : 0;
    out.vehicleHullCondition[n] = unpackBoatHullCondition(b.vehicleWater[j]!);
    out.vehicleFlooding[n] = unpackBoatFlooding(b.vehicleWater[j]!);
    out.radio[n] = unpackVehicleRadio(b.vehicleWater[j]!);
    const rotor = b.vehicleRotor[j]!, systems = b.vehicleSystems[j]!;
    out.vehicleRotorRpm[n] = movement === "rotor" ? unpackRotorRpm(rotor) : 0; out.vehicleRotorPhase[n] = movement === "rotor" ? unpackRotorPhase(rotor) : 0;
    out.skateClock[n] = 0;
    out.vehicleThrust[n] = movement === "rotor" || movement === "jet" ? 0 : rotor;
    out.vehicleFuel[n] = unpackVehicleFuel(systems); out.vehicleEngineCondition[n] = unpackEngineCondition(systems);
    out.vehicleRotorCondition[n] = unpackRotorCondition(systems); out.vehicleEngineOn[n] = vehicleEngineRunning(systems) ? 1 : 0;
    unpackVehicleQuaternion(b.vehicleAttitudeA[j]!, b.vehicleAttitudeB[j]!, this.rotorQuat);
    const drive = b.vehicleDrive[j]!;
    out.vehicleGear[n] = unpackVehicleGear(drive);
    out.vehicleRpm[n] = unpackVehicleRpm(drive);
    out.vehicleShifting[n] = vehicleShifting(drive) ? 1 : 0;
    out.vehicleMissingPanels[n] = unpackVehicleMissingPanels(a && k < .5 ? a.vehicleDrive[i]! : drive);
    out.vehicleLightMode[n] = unpackVehicleLightMode(drive);
    // A jet's rotor word is its nozzle alone; its spool is read from the engine speed (shared/sim/jet.ts).
    if (movement === "jet") {
      out.vehicleRotorPhase[n] = a ? unpackJetNozzle(a.vehicleRotor[i]!) + (unpackJetNozzle(rotor) - unpackJetNozzle(a.vehicleRotor[i]!)) * k : unpackJetNozzle(rotor);
      const rpm = a ? unpackVehicleRpm(a.vehicleDrive[i]!) + (unpackVehicleRpm(drive) - unpackVehicleRpm(a.vehicleDrive[i]!)) * k : unpackVehicleRpm(drive);
      out.vehicleRotorRpm[n] = jetSpoolOfRpm(rpm, out.vehicleEngineOn[n] !== 0);
    }
    if (a) {
      const oldDrive = a.vehicleDrive[i]!;
      const newTrick = movement === "skateboard" && unpackVehicleGear(oldDrive) !== unpackVehicleGear(drive);
      if (newTrick && k < .5) out.vehicleThrust[n] = a.vehicleRotor[i]!;
      if (movement === "skateboard" && !newTrick) out.skateClock[n] = skateClock(skateWordMotion(a.vehicleRotor[i]!), skateWordMotion(rotor), k);
      if (b.vehicleAttitudeA[j] || b.vehicleAttitudeB[j]) {
        unpackVehicleQuaternion(a.vehicleAttitudeA[i]!, a.vehicleAttitudeB[i]!, this.rotorQuatA);
        this.rotorQuatB.set(this.rotorQuat);
        quatNlerp(this.rotorQuat, 0, this.rotorQuatA, 0, this.rotorQuatB, 0, k);
      }
      if (out.vehicleRotorcraft[n]) {
        const oldRotor = a.vehicleRotor[i]!, rpm = unpackRotorRpm(oldRotor);
        out.vehicleRotorPhase[n] = interpolateRotorPhase(unpackRotorPhase(oldRotor), unpackRotorPhase(rotor), rpm, out.vehicleRotorRpm[n]!, (b.tick - a.tick) / TICK_RATE, k);
        out.vehicleRotorRpm[n] = rpm + (out.vehicleRotorRpm[n]! - rpm) * k;
      }
      const oldPose = a.vehiclePose[i]!;
      out.vehiclePitch[n] = unpackVehiclePitch(oldPose) + (out.vehiclePitch[n]! - unpackVehiclePitch(oldPose)) * k;
      out.vehicleRoll[n] = unpackVehicleRoll(oldPose) + (out.vehicleRoll[n]! - unpackVehicleRoll(oldPose)) * k;
      out.steering[n] = unpackVehicleSteering(oldPose) + (out.steering[n]! - unpackVehicleSteering(oldPose)) * k;
      const oldRide = a.vehicleRide[i]!;
      out.vehicleGroundPitch[n] = unpackVehicleGroundPitch(oldRide) + (out.vehicleGroundPitch[n]! - unpackVehicleGroundPitch(oldRide)) * k;
      out.vehicleGroundRoll[n] = unpackVehicleGroundRoll(oldRide) + (out.vehicleGroundRoll[n]! - unpackVehicleGroundRoll(oldRide)) * k;
      out.vehicleRideOffset[n] = unpackVehicleRideOffset(oldRide) + (out.vehicleRideOffset[n]! - unpackVehicleRideOffset(oldRide)) * k;
      out.vehicleGrounded[n] = vehicleRideGrounded(k < .5 ? oldRide : ride) ? 1 : 0;
      out.vehicleDoors[n] = blendDoors(a.vehicleDoors[i]!, b.vehicleDoors[j]!, k);
      out.vehicleGear[n] = unpackVehicleGear(k < .5 ? oldDrive : drive);
      out.vehicleRpm[n] = unpackVehicleRpm(oldDrive) + (out.vehicleRpm[n]! - unpackVehicleRpm(oldDrive)) * k;
      out.vehicleShifting[n] = vehicleShifting(k < .5 ? oldDrive : drive) ? 1 : 0;
      const oldWheel = unpackVehicleWheel(a.vehicleWheel[i]!);
      let wheelTurn = out.wheelAngle[n]! - oldWheel;
      wheelTurn -= Math.floor((wheelTurn + TAU / 2) / TAU) * TAU;
      out.wheelAngle[n] = out.vehicleBoat[n]
        ? interpolateRotorPhase(oldWheel, out.wheelAngle[n]!, unpackVehicleRpm(oldDrive) * unpackVehicleGear(oldDrive), unpackVehicleRpm(drive) * unpackVehicleGear(drive), (b.tick - a.tick) / TICK_RATE, k)
        : newTrick ? (k < .5 ? oldWheel : out.wheelAngle[n]!) : oldWheel + wheelTurn * k;
    }
    out.vehicleQx[n] = this.rotorQuat[0]!; out.vehicleQy[n] = this.rotorQuat[1]!;
    out.vehicleQz[n] = this.rotorQuat[2]!; out.vehicleQw[n] = this.rotorQuat[3]!;
  }

  close(): void {
    if (this.state === "active") this.prediction.closed(this, "the page left");
    this.state = "closed";
    this.conn.close();
    this.welcomedNow();
  }

  /**
   * How far the render clock ran past the newest snapshot before snapshot `tick` came. After a long frame the render clock
   * runs ahead of the snapshots until it is pulled back, and that is not an uneven line.
   */
  private noteGap(tick: number): void {
    const gap = this.renderClock - this.latestSnapshot;
    if (this.hitch) {
      this.hitch = gap > 1.5;
      return;
    }
    const second = Math.floor(tick / TICK_RATE);
    const k = second & 7;
    if (this.aheadAt[k] !== second) {
      this.aheadAt[k] = second;
      this.ahead[k] = gap;
    } else if (gap > this.ahead[k]!) this.ahead[k] = gap;
  }

  /**
   * Draws remote entities far enough behind that the newest snapshot was ahead of them at every moment of the last few
   * seconds. The delay grows quickly and shrinks slowly, so what is drawn never jumps.
   */
  private followJitter(ticks: number): void {
    const second = Math.floor(this.latestSnapshot / TICK_RATE);
    let most = 0;
    for (let i = 0; i < 8; i++) if (this.aheadAt[i]! > second - JITTER_SECONDS && this.ahead[i]! > most) most = this.ahead[i]!;
    // Half a tick more than the furthest, within the bounds. It moves a tenth of a tick a tick when growing, a hundredth when shrinking.
    const want = most + 0.5 < REMOTE_DELAY ? REMOTE_DELAY : most + 0.5 > REMOTE_DELAY_MAX ? REMOTE_DELAY_MAX : most + 0.5;
    const d = this.remoteDelay;
    this.remoteDelay = want > d ? Math.min(want, d + ticks * 0.1) : Math.max(want, d - ticks * 0.01);
  }

  /**
   * Its own body coming up against a wall hard enough to feel it, on the tick's first step only: drawn as a soft blow at
   * the chest, back off the wall (render/impact-springs.ts). Drawn only; nothing else changes.
   */
  private bumped(t: number): void {
    const into = stepOut.wallInto;
    if (into <= 0) return;
    const fresh = t - this.wallTick > 1;
    this.wallTick = t;
    if (!fresh || t <= this.bumpTick || into < REACT_RULES.bump) return;
    this.bumpTick = t;
    if (this.impacts.length >= MAX_IMPACTS) this.impacts.shift();
    this.impacts.push({ id: handleIndex(this.ownHandle), bone: B_CHEST, dx: stepOut.wallNx, dy: 0, dz: stepOut.wallNz, strength: Math.min(0.4, into / 8), kind: IMPACT_MELEE });
  }

  /** The fields changed from tick `at`: a prediction already past it is stepped again at the next snapshot. */
  fieldNews(at: number): void {
    this.fieldsOwed = false;
    if (at <= this.simTick) this.fieldsReplay = true;
  }

  feelsCrash(hit: RoadImpact): boolean {
    const car = this.driving >= 0 ? this.treeDriver : this.own.seat ? makeHandle(this.own.seat - 1, this.own.seatGen) : 0;
    return car !== 0 && (hit.car === car || hit.other === car);
  }

  private step(t: number, pilot = true, replay = false): void {
    const i = t & this.inputs.mask;
    const inp = this.inputs;
    const remote = (inp.buttons[i]! & BTN_AIR_REMOTE) !== 0;
    if (remote) {
      this.airCamera.step(t, inp.yaw[i]!, inp.pitch[i]!, inp.buttons[i]!);
      this.bodies[t & (HISTORY - 1)]!.copy(this.own);
      this.bodyTick[t & (HISTORY - 1)] = t;
      return;
    }
    const resting = this.driving < 0 && chainedEmote(this.ownEmote);
    const buttons = resting ? 0 : inp.buttons[i]!;
    // The body steps with the move parameters of the kind the server last sent: its own species, or its mount's once tamed.
    const vehicle = this.registry.vehicle[this.own.kind];
    const combat = this.driving >= 0 ? actionsOf(this.registry, this.own.kind, this.mountHold) : this.registry.groundActions[this.own.kind];
    const was = inp.has(t - 1) ? inp.buttons[(t - 1) & inp.mask]! : 0;
    // This body's own punch this tick, for the action step.
    let punch = -1;
    this.world!.fields = this.fields ? this.fields.near(t) : null;
    this.world!.hf.dryTick = t;
    // Before the vehicles' code comes a vehicle is not predicted: it stands where the server last put it.
    const drive = DRIVE_CODE.code;
    if (vehicle) {
      if (drive) {
        this.contactBefore.copy(this.own);
        this.vehicleTrees?.begin(t, this.treeDriver);
        if (!this.vehicleContacts?.stepTowing(t, this.own, inp.moveX[i]!, inp.moveZ[i]!, buttons, vehicle, pilot, this.vehicleTrees ?? undefined)) {
          drive.step(this.world!, this.own, inp.moveX[i]!, inp.moveZ[i]!, buttons, vehicle, TICK_DT, inp.yaw[i]!, pilot, this.vehicleTrees ?? undefined, inp.pitch[i]!);
        }
        const fresh = !replay && this.treeDriver !== 0 && isWheelVehicle(vehicle) && !isSkateboard(vehicle);
        if (fresh && drive.report.crash) this.crashes.add({ ...drive.report.crash, tick: t, car: this.treeDriver, other: 0, kind: this.own.kind });
        this.vehicleContacts?.step(t, this.contactBefore, this.own, vehicle, fresh ? this.crashes : undefined);
      }
    }
    // Any vehicle seat slot other than 0 holds the body still, as the server does (server/game.ts).
    else if (resting && bedCarriesBody(this.ownEmote)) stillJet(this.own);
    else if (combat && this.driving >= 0 || this.own.seatSlot === 0) {
      const p = this.registry.tamedMove[this.own.kind] ?? this.move!;
      this.footBefore.copy(this.own);
      this.world!.blockers = this.gatherBlockers(t, p);
      // R that recalls a played tame (play.ts) is not also its stance key, as the server has it (server/play.ts).
      const recall = this.play.on && this.play.reach ? BTN_RELOAD : 0;
      if (combat && this.driving >= 0) stepCreature(this.world!, this.own, inp.moveX[i]!, inp.moveZ[i]!, inp.yaw[i]!, inp.pitch[i]!, buttons, buttons & ~was & ~recall, p, combat, TICK_DT, true, !pilot);
      else {
        stepBody(this.world!, this.own, resting ? 0 : inp.moveX[i]!, resting ? 0 : inp.moveZ[i]!, resting ? this.own.yaw : inp.yaw[i]!, inp.pitch[i]!, buttons, p, TICK_DT);
        punch = stepOut.punch;
      }
      this.world!.blockers = null;
      this.bumped(t);
      this.meetVehicles(t, p);
      const brake = this.platformBrake;
      if (brake && this.driving >= 0 && (this.registry.ids[this.own.kind] === "core:grayzer" || this.registry.ids[this.own.kind] === "core:bronto") &&
          (brake === 3 || (brake === 1 ? inp.moveZ[i]! > 0 : inp.moveZ[i]! < 0))) {
        const b = this.own, was = this.footBefore;
        b.x = was.x; b.z = was.z; b.vx = b.vz = 0;
        if (brake === 3) { b.yaw = was.yaw; b.y = was.y; b.vy = 0; b.grounded = true; }
      }
      if (p.breach && stepOut.jumped && this.footBefore.mode === MODE_SWIM) {
        this.breachLaunchMount = this.driving;
        this.breachLaunchTick = t;
      }
      if (!replay && p.breach && (stepOut.breachFlop || stepOut.breachHit > 0)) {
        this.breachShake = Math.max(this.breachShake, p.breach.raw.viewShake);
      }
    } else {
      if (!atDoor(this.own.seatSlot)) this.own.yaw = inp.yaw[i]!;
      stillJet(this.own);
    }
    this.world!.fields = null;
    if (this.driving >= 0) {
      // A mount's bite is stepped here as the server steps it, so both agree on the body's action.
      const jaws = this.registry.weapon[this.own.kind];
      if (jaws && !vehicle && usesBite(combat, this.own.act)) {
        const was = inp.has(t - 1) ? inp.buttons[(t - 1) & inp.mask]! : 0;
        stepAction(this.own, buttons & ~this.saddleTrigger, buttons & ~was & ~this.saddleTrigger, jaws);
        biteCost(this.own, this.registry.biteStamina[this.own.kind]!);
      }
      this.bodies[t & (HISTORY - 1)]!.copy(this.own);
      this.bodyTick[t & (HISTORY - 1)] = t;
      return;
    }
    // The action step takes the same buttons as the server's, and those that went down since the tick before.
    const before = inp.has(t - 1) ? inp.buttons[(t - 1) & inp.mask]! : 0;
    // Both hands are on an open glider, as the server has it (server/game.ts).
    const armed = !resting && this.weaponsAllowed && this.own.glide === 0;
    if (!armed) { this.own.act = ACT_NONE; this.own.actTicks = 0; }
    const w = armed ? this.registry.weapon[this.own.held] ?? FISTS : FISTS;
    const acts = armed ? suitButtons(this.own, buttons, punch) : 0;
    stepAction(this.own, acts, acts & ~before, w);
    stepAim(this.own, w, t);
    // A saw without fuel clicks on a cut or a press of its motor key.
    const trigger = w.saw ? BTN_PRIMARY | BTN_RELOAD : BTN_PRIMARY;
    if ((w.kind === W_GUN || w.saw) && (acts & ~before & trigger) !== 0 && this.own.rounds === 0 && this.own.act === ACT_NONE && t > this.dryTick) {
      this.dryTick = t;
      this.dry++;
    }
    if (actionOut.fire && !w.sport && t > this.firedTick) {
      this.firedTick = t;
      const inv = this.inventory;
      const slot = inv && inv.hotbar >= 0 && this.held >= 0 ? inv.hotbar + this.held : -1;
      const ammo = slot >= 0 ? inv!.ammo[slot]! : 0;
      // It leaves where the server will send it: the look with its kick, sway and cone, from the same body and seed.
      // With the aimed look's 256ths, as the server takes the shot (D1083).
      // And the zero the sight has dialled, for a round that flies, as the server lifts it (D1083).
      const zero = ammo !== 0 ? zeroUnits(this.sightZero, this.registry.ammoSpeed[ammo]!, this.registry.ammoGravity[ammo]!) : 0;
      aimShot(this.own, buttons, w, this.registry.tamedMove[this.own.kind] ?? this.move!, inp.yaw[i]! + inp.fineYaw[i]! / 256, inp.pitch[i]! + inp.finePitch[i]! / 256, scopeFitted(this.registry, inv, slot), this.ownHandle, t, zero);
      if (ammo !== 0 && this.fired.length < 16) {
        const eye = this.shotEye;
        eye[0] = this.own.x; eye[1] = this.own.y + stanceEye(this.move!, this.own.stance); eye[2] = this.own.z;
        this.shotOrigin?.(eye, t, inp.yaw[i]! * TAU / 65536, inp.pitch[i]! * Math.PI / 32768);
        this.fired.push({ x: eye[0]!, y: eye[1]!, z: eye[2]!, yaw: shotAim.yaw, pitch: shotAim.pitch, cone: shotAim.cone, seed: aimSeed(this.ownHandle, t), draw: actionOut.draw, ammo, weapon: inv!.item[slot]! });
      }
    }
    this.bodies[t & (HISTORY - 1)]!.copy(this.own);
    this.bodyTick[t & (HISTORY - 1)] = t;
  }

  /**
   * The body on foot, stepping tick `t`, meets the vehicles of the newest snapshot as the server meets them
   * (shared/sim/foot-contact.ts). The server meets each where it stands as the body steps, after tick t - 1 for one
   * nobody drives. One that stands is where the snapshot has it, to the bit; one that moves is carried on as the
   * snapshots before showed it going.
   */
  private meetVehicles(t: number, p: MoveParams): void {
    const world = this.world!;
    if (this.feetWorld !== world) {
      this.feet = new FootContacts(world, this.registry);
      this.feetWorld = world;
      this.footTick = -1;
    }
    const list = this.footVehicles, at = this.latestSnapshot;
    if (this.footTick !== at) {
      this.footTick = at;
      list.count = 0;
      const v = this.drawn.find(at);
      let back = 0, old: EntityView | null = null;
      for (let k = 4; k > 0 && !old; k--) if (at > k) { old = this.drawn.find(at - k); back = k; }
      if (v) for (let j = 0, k = 0; j < v.count; j++) {
        if (!this.registry.vehicle[v.kind[j]!] || (v.flags[j]! & (F_PROP >>> 1)) !== 0) continue;
        const n = list.count;
        list.push(v.kind[j]!, dequantX(v.qx[j]!), dequantY(v.qy[j]!), dequantX(v.qz[j]!), v.vehiclePose[j]!, v.vehicleAttitudeA[j]!, v.vehicleAttitudeB[j]!, unpackVehicleGear(v.vehicleDrive[j]!));
        if (this.footFrom.length < n * 3 + 3) {
          const from = new Float64Array(n * 6), rate = new Float64Array(n * 6);
          from.set(this.footFrom); rate.set(this.footRate); this.footFrom = from; this.footRate = rate;
        }
        this.footFrom[n * 3] = list.x[n]!; this.footFrom[n * 3 + 1] = list.y[n]!; this.footFrom[n * 3 + 2] = list.z[n]!;
        this.footRate[n * 3] = this.footRate[n * 3 + 1] = this.footRate[n * 3 + 2] = 0;
        // Both views are in ascending id, so the older one is walked once.
        while (old && k < old.count && old.id[k]! < v.id[j]!) k++;
        if (!old || k === old.count || old.id[k] !== v.id[j] || old.gen[k] !== v.gen[j]) continue;
        const dx = (v.qx[j]! - old.qx[k]!) / (POS_UNITS * back), dy = (v.qy[j]! - old.qy[k]!) / (POS_UNITS * back), dz = (v.qz[j]! - old.qz[k]!) / (POS_UNITS * back);
        // A jump is a vehicle placed, not driven.
        if (dx * dx + dy * dy + dz * dz > 4) continue;
        this.footRate[n * 3] = dx; this.footRate[n * 3 + 1] = dy; this.footRate[n * 3 + 2] = dz;
      }
    }
    const ahead = Math.max(0, Math.min(TICK_RATE, t - 1 - at));
    for (let i = 0; i < list.count; i++) {
      list.x[i] = this.footFrom[i * 3]! + this.footRate[i * 3]! * ahead;
      list.y[i] = this.footFrom[i * 3 + 1]! + this.footRate[i * 3 + 1]! * ahead;
      list.z[i] = this.footFrom[i * 3 + 2]! + this.footRate[i * 3 + 2]! * ahead;
    }
    this.feet!.meet(this.footBefore, this.own, p, list);
  }

  /**
   * The bodies the own body meets stepping tick `t` (shared/sim/blockers.ts), as the snapshot it first stepped `t` with
   * showed them: the snapshot its input for `t` acknowledges, which the server meets them in too (server/blocking.ts
   * inView), so that walking into a body is predicted to the bit, still or moving, and a replay meets them as the first
   * step did. Null where none is near.
   */
  private gatherBlockers(t: number, p: MoveParams): Blockers | null {
    const k = t & (HISTORY - 1);
    if (this.blockAckTick[k] !== t) {
      this.blockAckTick[k] = t;
      this.blockAck[k] = this.needFull ? 0 : this.latestSnapshot;
    }
    const v = this.views.find(this.blockAck[k]!) ?? this.drawn.find(this.latestSnapshot);
    if (!v) return null;
    const reg = this.registry, list = this.blockers;
    list.clear();
    if (this.blockReach < 0) this.blockReach = mostBlockingReach(reg);
    // The own body is not in its view: its team is the survivor's, which the server meets bodies by too.
    const own = this.driving >= 0 ? this.driving : handleIndex(this.ownHandle), team = this.tribe.team;
    // As the server gathers them (server/blocking.ts inView), with the own body's travel this tick.
    const x = this.own.x, z = this.own.z, far = this.blockReach + Math.max(p.radius, blockingReach(reg, this.own.kind)) + 1 + Math.hypot(this.own.vx, this.own.vy, this.own.vz) * TICK_DT + 0.05;
    for (let j = 0; j < v.count; j++) {
      const id = v.id[j]!, kind = v.kind[j]!;
      if (id === own || !(reg.footRadius[kind]! > 0) || reg.vehicle[kind] || (v.flags[j]! & (F_PROP >>> 1)) !== 0) continue;
      if (v.seat[j] !== 0 || v.grown[j] !== 0) continue;
      const bx = dequantX(v.qx[j]!), bz = dequantX(v.qz[j]!);
      const deck = hasDeck(reg, kind, v.cue[j]!, this.own.kind, v.gear[j]?.[GEAR_WORN]);
      const reach = deck ? far + DECK_REACH : far;
      if (Math.abs(bx - x) > reach || Math.abs(bz - z) > reach) continue;
      const by = dequantY(v.qy[j]!), yaw = (v.yaw[j]! * TAU) / 1024;
      if (deck) list.addDeck(bx, by, bz, yaw, reg.ids[kind] === "core:bronto");
      if (!bodyBlocks(reg, kind, v.cue[j]!, team !== 0 && v.team[j] === team)) continue;
      if (this.survivorsPass && survivorKind(reg, kind) && survivorKind(reg, this.own.kind)) continue;
      list.add(reg, id, kind, bx, by, bz, yaw, (v.anim[j]! & 15) !== 0, this.own.kind, x, this.own.y, z, this.own.yaw, false, false, v.anim[j]!, v.cue[j]!, v.tick);
    }
    return list.count || list.deckCount ? list : null;
  }

  private sendInputs(newest: number, sampled: number): void {
    // Every freshly sampled tick must be sent, including a short tap at the start of a catch-up frame.
    // The existing wire count holds eight ticks, the same bound as one update's simulation work.
    let count = 1;
    while (count < Math.max(INPUT_REDUNDANCY, sampled) && newest - count > this.heldTo && this.inputs.has(newest - count)) count++;
    const w = this.w;
    w.reset();
    // The last argument is how far behind the newest snapshot remote entities were drawn when the newest input was sampled.
    writeInputs(w, this.inputs, this.needFull ? 0 : this.latestSnapshot, newest, count, this.latestSnapshot - (this.shown > 0 ? this.shown : this.renderClock - this.remoteDelay));
    this.send(CH_UNRELIABLE, C_INPUT, -1);
    [this.sentInput, this.sentAck] = [newest, this.latestSnapshot];
  }

  /** The two tables the server is read by (client/core/readers.ts), with this file's readers added. */
  private static readonly messages = ClientSession.addMessages();
  private static readonly ownKinds = ClientSession.addOwnKinds();

  private receive(_channel: number, data: Uint8Array): void {
    if (this.state === "closed") return;
    this.stats.bytesIn += data.length;
    const r = this.r;
    r.reset(data);
    const kind = r.u8();
    const tap = this.tap;
    if (tap) {
      // Owner state, an event and a line of text come one to a message, named by the byte after the kind.
      tap.received(kind, kind === S_OWN || kind === S_EVENT || kind === S_TEXT || kind === S_CHAT ? (data[1] ?? -1) : -1, data.length);
      this.marked = 0;
    }
    // A kind with no reader is ignored.
    ClientSession.messages.read(kind, this, r);
    // The bits no section took: the last byte's padding, or all past where a stale or broken snapshot stopped being read.
    if (tap && kind === S_SNAPSHOT) tap.snapshot(SNAP_REST, -1, -1, data.length * 8 - this.marked);
  }

  /** Tells the tap the bits from the last section's end to where the snapshot is read to, as section `section`. */
  private mark(section: number): void {
    if (!this.tap) return;
    this.tap.snapshot(section, -1, -1, this.r.pos - this.marked);
    this.marked = this.r.pos;
  }

  /** Adds the readers of the server's messages that are this file's, and gives the table. A feature's own message is added from its own file (client/core/readers.ts). */
  private static addMessages(): Readers {
    messages.add({
      kind: S_SNAPSHOT,
      read(s, r) {
        if (s.state === "active") s.snapshot(r);
      },
    });
    messages.add({ kind: S_CHUNK, read: (s, r) => s.chunkOrKeep(r) });
    messages.add({ kind: S_CHUNK_SEEN, read: (s, r) => s.chunkSeen(r) });
    messages.add({ kind: S_CHUNK_HIDDEN, read: (s, r) => s.chunkHidden(r) });
    messages.add({
      kind: S_CHUNK_DROP,
      read(s, r) {
        const chunk = r.u16();
        if (s.waitingOf.has(chunk)) s.keep(chunk, null, null);
        else s.park(chunk);
      },
    });
    messages.add({
      kind: S_FRAME_POSE,
      read(s, r) {
        const gid = r.u32(), ox = r.u32() | 0, oy = r.u32() | 0, oz = r.u32() | 0, yaw = r.u16(), mount = r.u32();
        if (r.overflow || !s.world) return;
        const def = s.framesTold.get(gid);
        if (def) Object.assign(def, { ox, oy, oz, yaw, mount });
        // The map sector may still be loading when a pose arrives. Every retained
        // definition for this frame needs the latest same-chunk coordinates.
        if (s.waitingFrames.has(gid)) for (const row of s.waitingRows) {
          const queued = row.frames?.get(gid);
          if (queued) Object.assign(queued, { ox, oy, oz, yaw, mount });
        }
        const frame = s.world.structs.frames.get(gid);
        if (frame) frame.mount = mount;
        s.world.structs.slideFrame(gid, ox, oy, oz, yaw);
      },
    });
    messages.add({ kind: S_NODES, read: (s, r) => s.nodes(r) });
    messages.add({ kind: S_EVENT, read: (s, r) => s.event(r) });
    messages.add({
      kind: S_TACTICAL,
      read(s, r) {
        if (s.world) s.tactical.readCells(r, s.world.hf);
      },
    });
    messages.add({
      kind: S_MARKS,
      read(s, r) {
        if (s.world) s.tactical.readMarks(r, s.world.hf);
      },
    });
    messages.add({
      kind: S_FAR,
      read(s, r) {
        if (s.world) s.far.read(r, s.world.dims);
      },
    });
    messages.add({ kind: S_WELCOME, read: (s, r) => s.welcome(r) });
    messages.add({
      kind: S_RESULT,
      read(s, r) {
        const seq = r.u16();
        const code = r.u8();
        if (r.overflow) return;
        if (seq !== 0 && seq === s.staticsSeq) {
          if (code === RESULT_OK) s.staticKinds = staticKinds(s.opts.held ?? s.arrived!, s.registry);
          else if (code === RESULT_BUSY) s.staticsSeq = 0;
        }
        if (seq !== 0 && seq === s.haveSeq) s.unpark(code === RESULT_OK);
        if (seq !== 0 && seq === s.againSeq) s.againAnswered(code === RESULT_OK);
        if (seq !== 0 && seq === s.handSeq) {
          // The slot it left in hand comes after this, in the same tick's own state.
          s.handSeq = 0;
          s.handGrace = code === RESULT_OK ? s.lastNow + HAND_GRACE_MS : -1;
        }
        // The newest view or far request, refused, is forgotten so that it is asked again.
        if (code === RESULT_BUSY && seq !== 0 && (seq === s.viewSeq || seq === s.farSeq)) {
          if (seq === s.viewSeq) s.viewCap = s.viewBytes = -1;
          else s.farAsked = -1;
          s.askAt = s.lastNow + ASK_AGAIN_MS;
        }
        s.adminGun?.result(seq, code);
        s.play.result(seq, code);
        s.onResult?.(seq, code);
      },
    });
    messages.add({
      kind: S_PLACED,
      read(s, r) {
        if (readPlaced(r, s.placed)) s.onPlaced?.(s.placed);
      },
    });
    messages.add({
      kind: S_TEXT,
      read(s, r) {
        const channel = r.u8();
        const text = r.string(MAX_SERVER_TEXT_BYTES);
        if (r.overflow) return;
        s.log.push({ channel, text });
        if (s.log.length > LOG_LINES) s.log.shift();
        s.logVersion++;
      },
    });
    messages.add({
      kind: S_CHAT,
      read(s, r) {
        const line = readChat(r);
        if (!line) return;
        if (line.speaker !== undefined && line.channel === TEXT_LOCAL) hear(s.speech, line.speaker, line.text, s.tickClock, line.companion);
        // Another survivor's companion is heard as its bubble alone.
        if (line.companion && line.speaker !== s.ownHandle) return;
        s.log.push(line);
        if (s.log.length > LOG_LINES) s.log.shift();
        s.logVersion++;
      },
    });
    messages.add({
      kind: S_SECRET,
      read(s, r) {
        const secret = r.string(MAX_SECRET_BYTES);
        if (!r.overflow) s.secret = secret;
      },
    });
    messages.add({ kind: S_OWN, read: (s, r) => s.ownState(r) });
    messages.add({
      kind: S_MOTION,
      read(s, r) {
        const told = readMotions(r);
        if (told) for (const [ref, motion] of told) s.motions.set(ref, motion);
      },
    });
    messages.add({
      kind: S_AIR_SUPPORT,
      read(s, r) {
        const view = readAirSupport(r);
        if (view && view.tick >= s.airSupport.tick) {
          if (s.airSupport.flight !== view.flight) s.tapped = 0;
          s.airSupport = view;
          s.receiveAir(view);
        }
      },
    });
    messages.add({
      kind: S_SUPPLY,
      read(s, r) {
        const told = readSupply(r);
        if (told) {
          s.supply = told;
          s.supplyVersion++;
        }
      },
    });
    messages.add({
      kind: S_CORPSE,
      read(s, r) {
        const motion = readCorpseMotion(r);
        if (motion) s.corpseMotions.set(motion.id, motion);
      },
    });
    messages.add({
      kind: S_REJECT,
      read(s, r) {
        const was = s.state;
        s.state = "closed";
        s.closeReason = r.u8();
        if (was === "active") s.prediction.closed(s, `the server put it out (${s.closeReason})`);
        if (s.closeReason === REJECT_TRAVEL) s.closeText = r.string(MAX_SERVER_TEXT_BYTES);
        s.welcomedNow();
      },
    });
    messages.add({
      kind: S_TRAVEL,
      read(s, r) {
        const ticket = new Uint8Array(TICKET_BYTES);
        for (let i = 0; i < TICKET_BYTES; i++) ticket[i] = r.u8();
        const world = r.u16();
        if (!r.overflow) s.travelled = { ticket, world };
      },
    });
    messages.add({
      kind: S_RESTART,
      read(s, r) {
        const seconds = r.u16();
        // One who joins during the countdown is told before its welcome.
        if (r.overflow || s.state === "closed") return;
        if (seconds === RESTART_OFF) s.restartAt = 0;
        else if (seconds === RESTART_GO) s.leaving = true;
        else s.restartAt = Date.now() + seconds * 1000;
        if (seconds !== RESTART_OFF) s.onRestart?.(seconds === RESTART_GO);
      },
    });
    messages.add({
      kind: S_TUNING,
      read(s, r) {
        const hash = r.u32();
        const tuning = r.string(MAX_TUNING_BYTES);
        if (!r.overflow && s.state === "active") s.retune(hash, tuning);
      },
    });
    return messages;
  }

  /**
   * The used-up nodes of a chunk: every one, or only the slots changed since the list held here. Applied now if the
   * chunk is filled, and remembered for when it is.
   */
  private nodes(r: BitReader): void {
    const chunk = r.u16();
    r.u32();
    const head = r.u16(), count = head & (NODES_CHANGES - 1), changes = (head & NODES_CHANGES) !== 0;
    const known = this.nodeGone.has(chunk);
    const before = this.nodeGone.get(chunk) ?? [];
    const oldCrushed = this.nodeCrushed.get(chunk) ?? [];
    const oldCut = this.nodeCut.get(chunk);
    // The lists held are left as they are for whoever reads them, and new ones made.
    const gone = changes ? before.slice() : [];
    const crushed = changes ? oldCrushed.slice() : [];
    const cut = new Map<number, number>(changes ? oldCut : undefined);
    for (let k = 0; k < count; k++) {
      const slot = r.u8(), state = r.bits(2), word = state === TOLD_CUT ? r.bits(24) : 0;
      if (changes) {
        for (const list of [gone, crushed]) if (list.includes(slot)) list.splice(list.indexOf(slot), 1);
        cut.delete(slot);
      }
      if (state === TOLD_STANDS) continue;
      gone.push(slot);
      if (state === TOLD_CRUSHED) crushed.push(slot);
      if (word !== 0) cut.set(slot, word);
    }
    const field = this.nodeField;
    if (r.overflow || !field) return;
    // By slot, as a whole list comes.
    if (changes) [gone, crushed].forEach((list) => list.sort((a, b) => a - b));
    this.nodeGone.set(chunk, gone);
    this.nodeCrushed.set(chunk, crushed);
    if (cut.size > 0) this.nodeCut.set(chunk, cut);
    else this.nodeCut.delete(chunk);
    for (const i of before) if (!gone.includes(i)) {
      field.set(chunk, i, true);
      if (known) this.onNode?.(chunk, i, false, false, undefined, 0, oldCut?.get(i) ?? 0);
    }
    for (const i of gone) {
      const word = cut.get(i) ?? 0, wordBefore = oldCut?.get(i) ?? 0;
      if (before.includes(i) && oldCrushed.includes(i) === crushed.includes(i) && word === wordBefore) continue;
      const form = field.store.chunks[chunk]?.kind[i];
      field.set(chunk, i, false, crushed.includes(i), word);
      if (known) this.onNode?.(chunk, i, true, crushed.includes(i), form, word, wordBefore);
    }
    this.vehicleTrees?.confirm(chunk, gone, crushed);
    this.nodeChanges?.touch(chunk);
  }

  /** The near node field holds `chunks` round the body's chunk from now on, as the tier says. */
  /**
   * The chunk a sight that magnifies is on (-1 for none): the near node field holds the chunks round it as well as those
   * round the body, so its trees are drawn as near ones are (D1090).
   */
  focusNodes(chunk: number): void {
    if (chunk === this.nodeFocus) return;
    this.nodeFocus = chunk;
    this.nodeSeen = -1;
    this.recenterNodes();
  }

  holdNodes(chunks: number): void {
    if (chunks === this.nodeRadius) return;
    this.nodeRadius = chunks;
    this.nodeSeen = -1;
    this.recenterNodes();
  }

  /**
   * The near node field holds the chunks round the body's chunk whose ground is the map's own: a node there is placed as
   * the server places it. Each is taken before those left are let go, so a chunk in both stays filled.
   */
  private recenterNodes(): void {
    const field = this.nodeField;
    const world = this.world;
    if (!field || !world) return;
    const { dims, hf } = world;
    const focus = this.mapFocus ?? this.own;
    const chunk = chunkAt(dims, focus.x, focus.z);
    if (chunk === this.nodeChunk && hf.changes.length === this.nodeSeen) return;
    [this.nodeChunk, this.nodeSeen] = [chunk, hf.changes.length];
    const gone = (c: number, i: number): boolean => this.nodeGone.get(c)?.includes(i) ?? false;
    const held: number[] = [];
    const square = (centre: number, r: number): void => {
      const cx = chunkCx(dims, centre), cz = chunkCz(dims, centre);
      for (let z = Math.max(0, cz - r); z <= Math.min(dims.chunksZ - 1, cz + r); z++) {
        for (let x = Math.max(0, cx - r); x <= Math.min(dims.chunksX - 1, cx + r); x++) {
          const c = z * dims.chunksX + x;
          if (hf.exact[c] === 0 || held.includes(c)) continue;
          if (!this.nodeHeld.includes(c)) field.retain(c, 0, 1, gone, undefined, (chunk, index) => this.nodeCrushed.get(chunk)?.includes(index) ?? false, undefined, (chunk, index) => this.nodeCut.get(chunk)?.get(index) ?? 0);
          held.push(c);
        }
      }
    };
    square(chunk, this.nodeRadius);
    if (this.nodeFocus >= 0) square(this.nodeFocus, FOCUS_NODES);
    for (const c of this.nodeHeld) if (!held.includes(c)) field.retain(c, 0, -1, gone);
    this.nodeHeld = held;
  }

  /** One kind of owner state per message. A kind with no reader is ignored. */
  /**
   * The server's settings changed its content while it runs (S_TUNING). The content is derived as at the welcome, and
   * a session whose content hashes otherwise would predict other numbers, so it leaves. What was predicted under the
   * old content is corrected by the server's next snapshot.
   */
  private retune(hash: number, tuning: string): void {
    const reg = derive(this.registry, tuning);
    if (!reg || reg.hash !== hash) {
      this.state = "closed";
      this.closeReason = CLOSED_BAD_CONTENT;
      this.prediction.closed(this, "its content is not the server's after a change of settings");
      this.conn.close();
      return;
    }
    if (reg === this.registry) return;
    this.registry = reg;
    this.move = reg.move[this.ownKind] ?? this.move;
    this.nodeField?.retable(reg);
    this.vehicleContacts?.retable(reg);
    // A wheel's ray reads each road piece's surface, and the ground's grips, from the parts.
    if (this.world) this.world.structs.parts = withSurfaces(this.world.structs.parts, reg.parts);
    // The foot contacts are made again from the content in force.
    this.feetWorld = null;
  }

  private ownState(r: BitReader): void {
    ClientSession.ownKinds.read(r.u8(), this, r);
  }

  /** Adds the readers of owner state that are this file's, and gives the table. A feature's own kind is added from its own file (client/core/readers.ts). */
  private static addOwnKinds(): Readers {
    ownKinds.add({
      kind: OWN_SESSION,
      read(s, r) {
        const state = r.bits(2);
        const admin = r.bool();
        const handle = r.u32();
        const dayOffset = r.u32();
        const cycle = r.f64(), day = r.f64(), night = r.f64();
        const hairRate = r.varint();
        if (r.overflow) return;
        s.hairRate = hairRate;
        s.clock.cycle = cycle;
        s.clock.day = day;
        s.clock.night = night;
        s.sessionState = state;
        // A survivor with a body has no places to choose among. The list of the next spell without one follows this message.
        if (state !== SESSION_DEAD) {
          s.respawnPoints.length = 0;
          s.choosing = CHOOSE_DIED;
        }
        s.admin = admin;
        if (!admin || state !== SESSION_ALIVE || handle !== s.ownHandle) s.adminGun = null;
        if (handle !== s.ownHandle) {
          s.ownStride = 0;
          s.ownEmote = 0;
          s.strikes.count = 0;
        }
        s.ownHandle = handle;
        s.dayOffset = dayOffset;
      },
    });
    ownKinds.add({
      kind: OWN_VITALS,
      read(s, r) {
        const v = s.vitals;
        const tick = r.u32();
        const fields = new Array<number>(V_COUNT * 3).fill(0);
        for (let i = 0; i < V_COUNT * 3; i += 3) {
          fields[i] = r.uint53();
          fields[i + 1] = r.svarint();
          fields[i + 2] = r.uint53();
        }
        if (r.overflow) return;
        v.tick = tick;
        for (let i = 0; i < V_COUNT; i++) {
          v.value[i] = fields[i * 3]!;
          v.rate[i] = fields[i * 3 + 1]!;
          v.max[i] = fields[i * 3 + 2]!;
        }
        v.version++;
        s.hasVitals = true;
      },
    });
    ownKinds.add({
      kind: OWN_SLOTS,
      read(s, r) {
        const box = r.bits(1);
        const cap = r.varint();
        const bag = r.varint();
        const full = r.bool();
        const count = r.u16();
        if (r.overflow || bag > cap) return;
        let inv: Inventory | null;
        if (box === BOX_SELF) {
          inv = s.inventory;
          if (!inv || inv.cap !== cap || inv.bag !== bag || full) inv = s.inventory = new Inventory(cap, bag);
        } else {
          if (!s.open) return;
          if (s.open.inventory.cap !== cap || s.open.inventory.bag !== bag || full) s.open.inventory = new Inventory(cap, bag);
          inv = s.open.inventory;
          inv.dedicated = s.registry.dedicated[s.open.kind ?? 0] === 1;
        }
        for (let k = 0; k < count; k++) {
          const slot = r.varint();
          const item = r.u16();
          const n = item === 0 ? 0 : r.u16();
          const quality = item === 0 ? 0 : r.u8();
          // Flags (SLOT_ bits): a blueprint.
          const flags = item === 0 ? 0 : r.u8();
          const dur = item === 0 ? 0 : r.u16();
          const spoilAt = item === 0 ? 0 : r.u32();
          const holds = item !== 0 && r.bool();
          const ammo = holds ? r.u16() : 0;
          const loaded = holds ? r.u8() : 0;
          const attach = holds ? r.u16() : 0;
          const styled = item !== 0 && r.bool();
          const edition = styled ? r.u32() : 0;
          const dye = styled ? r.u8() | (r.u8() << 8) | (r.u8() << 16) : 0;
          if (r.overflow || slot >= cap) return;
          inv.set(slot, item, n, quality, dur, spoilAt, flags);
          if (holds) inv.setGear(slot, ammo, loaded, attach);
          inv.setStyle(slot, edition, dye);
        }
      },
    });
    ownKinds.add({
      kind: OWN_KEPT,
      read(s, r) {
        const box = r.bits(1);
        const first = r.bool();
        const count = r.varint();
        const got: [number, Kept][] = [];
        for (let k = 0; k < count && !r.overflow; k++) got.push([r.varint(), { kind: r.u16(), level: r.u16(), name: r.string(MAX_NAME_BYTES * 3) }]);
        if (r.overflow) return;
        const kept = s.kept[box === BOX_SELF ? 0 : 1]!;
        if (first) kept.clear();
        for (const [slot, tame] of got) kept.set(slot, tame);
      },
    });
    ownKinds.add({
      kind: OWN_SUBJECT,
      read(s, r) {
        if (!r.bool()) s.subject = null;
        else {
          const head = { taming: r.bool(), owned: r.bool(), level: r.u16(), progress: r.bits(10) / 1000, te: r.bits(10) / 1000, torpor: r.bits(10) / 1000, food: r.bits(10) / 1000, id: r.u32(), points: r.u8(), stance: r.bits(2), following: r.bool(), wandering: r.bool(), saddled: r.bool(), breeds: r.bool(), mating: r.bool(), female: r.bool(), stage: r.bits(2), maturity: r.bits(10) / 1000, mate: r.bits(10) / 1000, wait: r.varint(), shell: r.bits(2), watch: r.bits(2) };
          const xp = r.f64(), nextXp = r.f64(), levelCap = r.u16();
          const wild: number[] = [], mutated: number[] = [], tamed: number[] = [];
          for (let k = 0; k < STAT_COUNT; k++) {
            wild.push(r.u8());
            mutated.push(r.u8());
            tamed.push(r.u8());
          }
          const next: Subject = {
            ...head, xp, nextXp, levelCap, wild, mutated, tamed,
            healthNow: r.f32(), healthMax: r.f32(), staminaNow: r.f32(), staminaMax: r.f32(), oxygenNow: r.f32(), oxygenMax: r.f32(),
            foodNow: r.f32(), foodMax: r.f32(), torporNow: r.f32(), torporMax: r.f32(), load: r.f32(), capacity: r.f32(),
            melee: r.u16() / 1000, speed: r.u16() / 1000, imprint: r.u8() / 100, mutMat: r.u16(), mutPat: r.u16(),
            mother: r.string(MAX_NAME_BYTES * 3), father: r.string(MAX_NAME_BYTES * 3), saddle: r.u16(), saddleQuality: r.u8(),
            imprinter: r.string(MAX_NAME_BYTES * 3), want: r.u8(), wantItem: r.u16(), careAt: r.u32(), late: r.bool(), walked: r.bits(10) / 1000,
          };
          if (!r.overflow) s.subject = next;
        }
      },
    });
    ownKinds.add({ kind: OWN_PLATFORM_BRAKE, read(s, r) {
      const code = r.bits(2);
      if (!r.overflow) s.platformBrake = code;
    } });
    ownKinds.add({
      kind: OWN_RIDE,
      read(s, r) {
        if (!r.bool()) s.mount = null;
        else {
          const next = { name: r.string(MAX_NAME_BYTES * 3), level: r.u16(), xp: r.bits(10) / 1000, health: r.bits(10) / 1000, food: r.bits(10) / 1000, weight: r.bits(10) / 1000 };
          if (!r.overflow) s.mount = next;
        }
      },
    });
    ownKinds.add({
      kind: OWN_OVERHEAD,
      read(s, r) {
        if (!r.bool()) s.looked = null;
        else {
          const share = (): number => (r.bool() ? r.bits(10) / 1000 : -1);
          const id = r.u32();
          const [health, food, torpor] = [share(), share(), share()];
          const tamed = r.bool();
          const taming = tamed ? r.bits(10) / 1000 : -1;
          const te = tamed ? r.bits(10) / 1000 : -1;
          const mating = share();
          const tribe = r.bool() ? r.string(MAX_NAME_BYTES * 3) : "";
          const orders = r.bool() ? { stance: r.bits(2), following: r.bool(), wandering: r.bool(), mating: r.bool(), watch: r.bits(2) } : null;
          let care: LookedCare | null = null;
          if (r.bool()) {
            const imprint = r.bits(10) / 1000;
            const want = r.bits(2);
            care = want === 0 ? { imprint, want, wantItem: 0, careAt: 0, late: false, walked: 0 } : { imprint, want, wantItem: r.u16(), careAt: r.u32(), late: r.bool(), walked: r.bits(10) / 1000 };
          }
          if (!r.overflow) s.looked = { id, health, food, torpor, taming, te, mating, tribe, orders, care };
        }
      },
    });
    ownKinds.add({
      kind: OWN_STATION,
      read(s, r) {
        const kind = r.u16();
        const ref = r.u32();
        const out = r.u32();
        const lanes: { item: number; doneAt: number }[] = [];
        for (let k = r.u8(); k > 0 && !r.overflow; k--) lanes.push({ item: r.u16(), doneAt: r.u32() });
        const jobs: { item: number; left: number; doneAt: number; rest: number }[] = [];
        for (let k = r.u8(); k > 0 && !r.overflow; k--) jobs.push({ item: r.u16(), left: r.u8(), doneAt: r.u32(), rest: r.u32() });
        if (!r.overflow) s.station = kind === 0 ? null : { kind, ref, out, lanes, jobs };
      },
    });
    ownKinds.add({
      kind: OWN_OPEN,
      read(s, r) {
        // A station's queue comes after it is opened, and so does what its soul balls hold.
        s.station = null;
        s.kept[1].clear();
        if (!r.bool()) s.open = null;
        else {
          const cap = r.varint();
          const name = r.string(MAX_OPEN_NAME_BYTES);
          const flags = r.u8();
          const kind = flags & OPEN_SOURCE_KIND ? r.u16() : undefined;
          const deviceRef = flags & OPEN_DEVICE_REF ? r.u32() : undefined;
          const turretRef = flags & OPEN_TURRET_REF ? r.u32() : undefined;
          if (!r.overflow) s.open = { name, inventory: new Inventory(cap), takeOnly: (flags & OPEN_TAKE_ONLY) !== 0, kind, deviceRef, turretRef };
        }
      },
    });
    ownKinds.add({
      kind: OWN_MARKERS,
      read(s, r) {
        const count = r.u8();
        const list = [];
        for (let k = 0; k < count; k++) list.push({ kind: r.u8(), x: r.f32(), y: r.f32(), z: r.f32(), tick: r.u32(), kit: r.bool() });
        if (r.overflow) return;
        s.markers.length = 0;
        s.markers.push(...list);
      },
    });
    ownKinds.add({ kind: OWN_PINS, read: (s, r) => readPins(r, s.pins) });
    ownKinds.add({
      kind: OWN_TALK,
      read(s, r) {
        const t = readTalk(r);
        if (t !== undefined) s.talk = t;
      },
    });
    ownKinds.add({
      kind: OWN_RULES,
      read(s, r) {
        const flags = r.u16(), only = r.u8() - 1, gain = r.u8() / ORB_GAIN_UNITS;
        const sensitivity = r.u16() / SPLASH_UNITS, strength = r.u16() / SPLASH_UNITS, meshSize = r.u16() / SPLASH_UNITS;
        const generatorRange = r.f32(), turretRangeMultiplier = r.f32();
        if (r.overflow) return;
        s.generatorRange = generatorRange;
        s.turretRangeMultiplier = turretRangeMultiplier;
        s.damageNumbers = (flags & RULE_DAMAGE_NUMBERS) !== 0;
        s.globalChat = (flags & RULE_GLOBAL_CHAT) !== 0;
        s.hitMarkers = (flags & RULE_HIT_MARKERS) !== 0;
        s.thirdPerson = (flags & RULE_THIRD_PERSON) !== 0;
        s.crosshair = (flags & RULE_CROSSHAIR) !== 0;
        s.mapLocation = (flags & RULE_MAP_LOCATION) !== 0;
        s.corpseLocator = (flags & RULE_CORPSE_LOCATOR) !== 0;
        s.creative = (flags & RULE_CREATIVE) !== 0;
        if (!s.creative) s.adminGun = null;
        s.pve = (flags & RULE_PVE) !== 0;
        s.survivorsPass = (flags & RULE_SURVIVORS_PASS) !== 0;
        s.searchStreet = (flags & RULE_SEARCH_STREET) !== 0;
        s.searchWrecks = (flags & RULE_SEARCH_WRECKS) !== 0;
        s.shop = (flags & RULE_SHOP) !== 0;
        s.orbOnly = only;
        s.orbGain = gain;
        s.splashSensitivity = sensitivity;
        s.splashStrength = strength;
        s.splashMeshSize = meshSize;
      },
    });
    ownKinds.add({
      kind: OWN_SCREEN,
      read(s, r) {
        const screens = s.screens.map((x) => ({ ...x }));
        readScreens(r, screens);
        if (!r.overflow) s.screens = screens;
      },
    });
    ownKinds.add({
      kind: OWN_VOICE,
      read(s, r) {
        const slot = r.u16();
        const token = new Uint8Array(TOKEN_BYTES);
        for (let i = 0; i < TOKEN_BYTES; i++) token[i] = r.u8();
        const rights = r.u8();
        if (r.overflow) return;
        s.voice.slot = slot;
        s.voice.token = token;
        s.voice.rights = rights;
        s.voice.version++;
      },
    });
    ownKinds.add({ kind: OWN_TRIBE, read: (s, r) => readTribe(s.tribe, r) });
    ownKinds.add({ kind: OWN_TRIBE_LOG, read: (s, r) => readTribeLog(s.tribe, r) });
    ownKinds.add({
      kind: OWN_BUFFS,
      read(s, r) {
        const n = r.u8();
        const got: { buff: number; until: number }[] = [];
        for (let i = 0; i < n; i++) got.push({ buff: r.u16(), until: r.u32() });
        if (r.overflow) return;
        s.buffs.length = 0;
        s.buffs.push(...got);
      },
    });
    ownKinds.add({
      kind: OWN_HELD,
      read(s, r) {
        const held = r.u8(), radio = r.u8();
        if (r.overflow) return;
        s.held = held === 255 ? -1 : held;
        s.ownRadio = radio;
        if (s.handSeq === 0) s.handGrace = -1;
      },
    });
    ownKinds.add({
      kind: OWN_LOOK,
      read(s, r) {
        const look = new Uint8Array(LOOK_BYTES);
        for (let i = 0; i < LOOK_BYTES; i++) look[i] = r.u8();
        const clock = r.bool() ? r.svarint() * HAIR_TICK : NO_CLOCK;
        if (r.overflow) return;
        s.ownLook = look;
        s.ownHairFrom = clock;
      },
    });
    ownKinds.add({
      kind: OWN_REMAKE,
      read(s, r) {
        const on = r.u8() === 1;
        if (!r.overflow) s.remaking = on;
      },
    });
    ownKinds.add({
      kind: OWN_PEOPLE,
      read(s, r) {
        const id = r.string(16);
        if (r.overflow || !(id === "" || /^[0-9a-f]{16}$/.test(id))) return;
        s.peopleManifest = id;
        s.peopleBook.want(id);
      },
    });
    ownKinds.add({
      kind: OWN_PROGRESSION,
      read(s, r) {
        const p = s.progress;
        const engramPoints = r.varint();
        const engrams: number[] = [];
        for (let k = r.varint(); k > 0 && !r.overflow; k--) engrams.push(r.u16());
        const jobs: { item: number; left: number; doneAt: number }[] = [];
        for (let k = r.u8(); k > 0 && !r.overflow; k--) jobs.push({ item: r.u16(), left: r.u8(), doneAt: r.u32() });
        if (r.overflow) return;
        p.engramPoints = engramPoints;
        p.engrams = engrams;
        p.jobs = jobs;
        p.version++;
      },
    });
    ownKinds.add({
      kind: OWN_STRUCTURES,
      read(s, r) {
        const preview = readBuildPreview(r);
        if (preview) {
          s.buildPreview = preview;
          s.buildLimitsVersion++;
        }
      },
    });
    ownKinds.add({
      kind: OWN_TEK_STORAGE,
      read(s, r) {
        const rows = readTekStorage(r, s.tekStorage);
        if (rows) {
          s.tekStorage = rows;
          s.tekStorageVersion++;
        }
      },
    });
    ownKinds.add({ kind: OWN_TEK_HUM, read(s, r) { const on = r.bool(); if (!r.overflow) s.tekHum = on; } });
    ownKinds.add({ kind: OWN_COMPANION, read(s, r) { const has = r.bool(); if (!r.overflow) s.hasCompanion = has; } });
    ownKinds.add({
      kind: OWN_WEIGHT,
      read(s, r) {
        const load = r.f32(), capacity = r.f32();
        if (!r.overflow) s.carryWeight = [load, capacity];
      },
    });
    ownKinds.add({
      kind: OWN_XP,
      read(s, r) {
        const p = s.progress;
        const xp = r.f64();
        const level = r.u16();
        const statPoints = r.u16();
        const spent: number[] = [];
        for (let k = 0; k < STAT_COUNT; k++) spent.push(r.u8());
        const melee = r.u16() / 1000, speed = r.u16() / 1000, crafting = r.u16() / 1000;
        if (r.overflow) return;
        p.xp = xp;
        p.level = level;
        p.statPoints = statPoints;
        p.spent = spent;
        p.melee = melee;
        p.speed = speed;
        p.crafting = crafting;
        p.version++;
      },
    });
    ownKinds.add({
      kind: OWN_RESPAWN,
      read(s, r) {
        const why = r.u8();
        const number = r.u8();
        const count = r.u8();
        const list = [];
        for (let k = 0; k < count; k++) list.push({ kind: r.u16(), name: r.string(MAX_PLACE_NAME_BYTES), x: r.f32(), z: r.f32(), readyAt: r.u32() });
        if (r.overflow) return;
        s.choosing = why;
        s.placesList = number;
        s.respawnPoints.length = 0;
        s.respawnPoints.push(...list);
      },
    });
    return ownKinds;
  }

  /**
   * Whether the game's socket is held back: no snapshot has come for BEHIND_MS of the frame clock while the session
   * plays, as when what the page fetches besides takes the link. That fetching holds back then (Residency.holdBack, the
   * map's loader), so the game's own packets come first.
   */
  get behind(): boolean {
    return this.state === "active" && this.snapshotAt >= 0 && this.lastNow - this.snapshotAt > BEHIND_MS;
  }

  /** The client's estimate of the server tick, for evaluating vitals and spoil clocks. */
  get serverTick(): number {
    return Math.floor(this.renderClock);
  }

  /** The newest word of a blade felling the tree of node ref `ref` (EVENT_FELL), if it is no more than FELL_NEWS ticks old: its tick, cutter and push. */
  fellOf(ref: number): { tick: number; cutter: number; push: number } | null {
    for (let back = 1; back <= FELLS_KEPT && back <= this.fells; back++) {
      const at = (this.fells - back) % FELLS_KEPT;
      if (this.fellRef[at] !== ref) continue;
      const tick = this.fellTick[at]!;
      return this.serverTick - tick > FELL_NEWS ? null : { tick, cutter: this.fellCutter[at]!, push: this.fellPush[at]! };
    }
    return null;
  }

  private event(r: BitReader): void {
    const kind = r.u8();
    const ev: CombatEvent = { kind, x: 0, y: 0, z: 0, zone: 0, damage: 0, kill: false, blocked: false, bearing: 0, side: false, silenced: false, name: "", item: 0, far: 0, level: 0, xp: 0, flies: false, vx: 0, vy: 0, vz: 0, back: 0, rays: 1, seed: 0, id: 0, own: false, surface: 0, made: 0 };
    if (kind === EVENT_CRASH) {
      const hit = readCrash(r);
      if (!r.overflow && this.registry.vehicle[hit.kind] && Number.isFinite(hit.x + hit.y + hit.z)) this.crashes.add(hit);
      return;
    }
    if (kind === EVENT_BOLTS) {
      // The tick's rounds of one ray, each read as the shot it is. One that flies has its ammunition's speed, and `far` the
      // metres it had gone if it has ended. One with no speed is a shot that ended `ended` metres along its way.
      let last = 0;
      for (let n = r.u8(); n > 0 && !r.overflow; n--) {
        readBolt(r, last, this.registry.saddleAmmo);
        last = bolt.ammo;
        const def = this.registry.defs[bolt.ammo];
        // A round of no ammunition this client knows: the message is not what it seems, and no more of it is read.
        if (r.overflow || def?.type !== "item" || !def.ammo) break;
        const speed = this.registry.ammoSpeed[bolt.ammo]! * bolt.speed;
        const shooter = bolt.shooter >= 0 ? bolt.shooter : undefined;
        if (speed > 0) this.events.push({ ...ev, kind: EVENT_SHOT, x: bolt.x, y: bolt.y, z: bolt.z, item: bolt.ammo, flies: true, vx: bolt.dx * speed, vy: bolt.dy * speed, vz: bolt.dz * speed, back: bolt.back, silenced: bolt.silenced, far: bolt.ended, wet: bolt.wet, mine: bolt.mine, shooter, barrel: bolt.barrel });
        else this.events.push({ ...ev, kind: EVENT_SHOT, x: bolt.x, y: bolt.y, z: bolt.z, item: bolt.ammo, vx: bolt.x + bolt.dx * bolt.ended, vy: bolt.y + bolt.dy * bolt.ended, vz: bolt.z + bolt.dz * bolt.ended, silenced: bolt.silenced, mine: bolt.mine, shooter });
      }
      this.trimEvents();
      return;
    }
    if (kind === EVENT_SHOT) {
      // A shot of many rays: its aim and cone, the seed its rays are laid from (W3), its silencer (W7) and who fired it.
      ev.x = r.f32();
      ev.y = r.f32();
      ev.z = r.f32();
      ev.item = r.u16();
      ev.vx = r.f32();
      ev.vy = r.f32();
      ev.vz = r.f32();
      ev.rays = r.u8();
      ev.seed = r.u32();
      ev.silenced = r.bool();
      if (r.bool()) ev.shooter = r.varint();
    } else if (kind === EVENT_ROCKET) {
      readRocket(r);
      const speed = this.registry.ammoSpeed[rocket.ammo] ?? 0;
      if (!(speed > 0)) return;
      ev.x = rocket.x;
      ev.y = rocket.y;
      ev.z = rocket.z;
      ev.item = rocket.ammo;
      ev.flies = true;
      ev.vx = rocket.dx * speed;
      ev.vy = rocket.dy * speed;
      ev.vz = rocket.dz * speed;
      ev.back = rocket.age;
      ev.id = rocket.id;
      ev.own = rocket.own;
      if (rocket.mount >= 0) ev.mount = rocket.mount;
    } else if (kind === EVENT_BLAST) {
      readBlast(r);
      ev.x = blast.x;
      ev.y = blast.y;
      ev.z = blast.z;
      ev.vx = blast.dx;
      ev.vy = blast.dy;
      ev.vz = blast.dz;
      ev.far = blast.radius;
      ev.item = blast.item;
      ev.id = blast.id;
      ev.surface = blast.surface;
      ev.made = blast.made;
    } else if (kind === EVENT_BALL) {
      // A tame into a soul ball (`kill`: it left the world) or out of one: who threw it, the tame and its feet.
      ev.kill = r.bool();
      ev.sick = r.bool();
      ev.thrower = r.u32();
      ev.tame = r.u32();
      ev.item = r.u16();
      ev.x = r.f32();
      ev.y = r.f32();
      ev.z = r.f32();
      ev.far = this.registry.bodyRadius[ev.item] ?? 0;
      ev.vy = this.registry.bodyHeight[ev.item] ?? 0;
    } else if (kind === EVENT_SPORT_CONTACT) {
      ev.item = r.u16();
      ev.x = r.f32();
      ev.y = r.f32();
      ev.z = r.f32();
      ev.contactSpeed = r.u8() / 8;
      ev.contactBody = r.bool();
      if (!this.registry.sportBall[ev.item]) return;
    } else if (kind === EVENT_HIT) {
      ev.x = r.f32();
      ev.y = r.f32();
      ev.z = r.f32();
      ev.zone = r.bits(4);
      ev.damage = r.u16();
      ev.kill = r.bool();
      ev.blocked = r.bool();
      if (ev.zone === ZONE_NONE) {
        ev.struck = r.u16();
        if (ev.struck && r.bool()) ev.melee = true;
      } else if (r.bool()) ev.sportHit = true;
    } else if (kind === EVENT_HURT || kind === EVENT_DEATH) {
      ev.damage = r.u16();
      ev.bearing = r.u8();
      ev.zone = r.bits(4);
      // Protocol 13: whether the side is shown. A silenced shot's is not.
      ev.side = r.bool();
      if (kind === EVENT_DEATH) {
        ev.kill = true;
        ev.name = r.string(EVENT_NAME_BYTES);
        ev.item = r.u16();
        ev.far = r.u16() / 10;
      }
    } else if (kind === EVENT_KILL) {
      ev.name = r.string(EVENT_NAME_BYTES);
      ev.level = r.u16();
      ev.xp = r.u16() / 10;
    } else if (kind === EVENT_TAMED) {
      // Not a combat event. It is queued for the naming prompt.
      const won = { handle: r.u32(), kind: r.u16(), level: r.u16(), te: r.u8() };
      if (!r.overflow && this.tamed.length < 8) this.tamed.push(won);
      return;
    } else if (kind === EVENT_COLLAPSE) {
      // Not a combat event: where much of a building came down at once, far enough off to be drawn as a column of dust.
      const fell = { x: r.f32(), z: r.f32(), foot: r.sbits(16) / 2, across: r.u8(), tall: r.u8() * 2 };
      if (r.overflow) return;
      if (this.collapses.length >= 8) this.collapses.shift();
      this.collapses.push(fell);
      return;
    } else if (kind === EVENT_STRIKE) {
      const tick = r.u32(), node = r.varint();
      const x = node ? r.f32() : 0, y = node ? r.f32() : 0, z = node ? r.f32() : 0;
      const health = node ? r.u8() : 0, refused = !!node && r.bool(), picked = !!node && r.bool();
      if (!r.overflow) this.strikes.push(tick, node, x, y, z, health, refused, picked);
      return;
    } else if (kind === EVENT_HAND_PICK) {
      ev.id = r.u16() * 65536 + r.u8();
    } else if (kind === EVENT_HORN) {
      // A vehicle near sounded its horn: `id` is its handle (client/core/sound/vehicles.ts).
      ev.id = r.u32();
    } else if (kind === EVENT_WHISTLE) {
      // A survivor near whistled to its creatures: `id` its handle, `reason` the order (client/core/sound/actions.ts).
      ev.id = r.u32();
      ev.reason = r.u8();
    } else if (kind === EVENT_HEAL || kind === EVENT_ROAR) {
      const source = r.u32(), radius = r.f32(), n = r.u8();
      if (!source || !(radius >= 1 && radius <= 100) || n > (kind === EVENT_HEAL ? HEAL_TARGETS : ROAR_TARGETS)) return;
      const targets: number[] = [];
      for (let i = 0; i < n; i++) targets.push(r.u32());
      if (kind === EVENT_ROAR) {
        const seconds = r.f32();
        if (r.overflow || !seconds || Math.abs(seconds) > 300) return;
        if (this.roars.length >= 8) this.roars.shift();
        this.roars.push({ caller: source, radius, targets, seconds });
      } else {
        if (r.overflow) return;
        if (this.heals.length >= 8) this.heals.shift();
        this.heals.push({ healer: source, radius, targets });
      }
      return;
    } else if (kind === EVENT_SENTRY) {
      const scan: TimedScan | null = readSentryScan(r);
      if (!scan) return;
      if (this.lastNow >= 0) scan.received = this.lastNow;
      if (this.scans.length >= MAX_SENTRIES) this.scans.shift();
      this.scans.push(scan);
      return;
    } else if (kind === EVENT_BREATH) {
      ev.id = r.u8(); ev.item = r.u16(); ev.seed = r.u32();
      ev.x = r.f32(); ev.y = r.f32(); ev.z = r.f32();
      ev.vx = r.f32(); ev.vy = r.f32(); ev.vz = r.f32();
      if (electricSwimmer(this.registry.ids[ev.item])) ev.thrower = r.u32();
      if (!Number.isFinite(ev.x + ev.y + ev.z + ev.vx + ev.vy + ev.vz)) return;
    } else if (kind === EVENT_CLASH) {
      ev.x = r.f32();
      ev.y = r.f32();
      ev.z = r.f32();
      if (!Number.isFinite(ev.x + ev.y + ev.z)) return;
    } else if (kind === EVENT_CRESCENT || kind === EVENT_GUARD) {
      // A crescent thrown, or a guard that took a blow: kept for sword play's late code to fly and to show.
      ev.x = r.f32();
      ev.y = r.f32();
      ev.z = r.f32();
      ev.seed = r.u32();
      ev.thrower = r.u32();
      ev.far = r.f32();
      ev.id = r.u16();
      ev.item = r.u16();
      if (!Number.isFinite(ev.x + ev.y + ev.z + ev.far)) return;
    } else if (kind === EVENT_FELL) {
      // Not a combat event: the trees a blade felled, kept for the draw of their fall (fellOf).
      const tick = r.u32(), cutter = r.u32();
      for (let n = r.u8(); n > 0; n--) {
        const ref = r.u16() * 65536 + r.u8(), push = r.u8(), at = this.fells % FELLS_KEPT;
        if (r.overflow) return;
        this.fellRef[at] = ref;
        this.fellTick[at] = tick;
        this.fellCutter[at] = cutter;
        this.fellPush[at] = push;
        this.fells++;
      }
      return;
    } else if (kind === EVENT_GAINED) {
      ev.item = r.varint(); ev.amount = r.varint();
    } else if (kind === EVENT_GATHER_NOTICE) {
      ev.reason = r.u8();
      if (ev.reason === GATHER_BROKE) ev.item = r.varint();
    } else if (kind === EVENT_GROAN) {
      // Not a combat event: a building near is about to come down.
      const gave = { x: r.f32(), y: r.f32(), z: r.f32() };
      if (r.overflow) return;
      if (this.groans.length >= 8) this.groans.shift();
      this.groans.push(gave);
      return;
    } else if (kind === EVENT_COLLECT) {
      ev.seed = r.u32(); ev.item = r.u16(); ev.reason = r.u8();
      ev.x = r.f32(); ev.y = r.f32(); ev.z = r.f32();
      ev.vx = r.f32(); ev.vy = r.f32(); ev.vz = r.f32();
      if (!Number.isFinite(ev.x + ev.y + ev.z + ev.vx + ev.vy + ev.vz)) return;
    } else if (kind === EVENT_OUT) {
      const handle = r.u32(), out = r.bool();
      if (r.overflow) return;
      if (this.outs.length >= 8) this.outs.shift();
      this.outs.push({ id: handleIndex(handle), out });
      return;
    } else if (kind === EVENT_IMPACT) {
      // Not a combat event: where a blow landed on a body, for its draw to snap back from it (render/impact-springs.ts).
      const handle = r.u32(), bone = r.u8(), facing = r.u8(), pitch = (r.u8() << 24) >> 24, strength = r.u8(), how = r.bits(2), flesh = r.bool();
      const x = flesh ? r.sbits(8) / 8 : undefined, y = flesh ? r.sbits(8) / 8 : undefined, z = flesh ? r.sbits(8) / 8 : undefined;
      if (r.overflow) return;
      const up = (pitch / 127) * (Math.PI / 2), level = Math.cos(up), turn = (facing / 256) * Math.PI * 2;
      if (this.impacts.length >= MAX_IMPACTS) this.impacts.shift();
      this.impacts.push({ id: handleIndex(handle), bone: bone === 255 ? -1 : bone, dx: Math.sin(turn) * level, dy: Math.sin(up), dz: Math.cos(turn) * level, strength: strength / 255, kind: how, generation: handleGen(handle), x, y, z });
      return;
    } else return;
    if (r.overflow) return;
    this.events.push(ev);
    this.trimEvents();
  }

  private trimEvents(): void {
    const events = this.events;
    if (events.length <= MAX_EVENTS) return;
    let shots = 0, rockets = 0, feedback = 0;
    let first = events.length;
    // Keep the newest of each kind in arrival order for sound, shots and feedback.
    for (let i = first - 1; i >= 0; i--) {
      const ev = events[i]!;
      if (ev.kind === EVENT_SHOT) {
        if (++shots > MAX_EVENTS) continue;
      } else if (ev.kind === EVENT_ROCKET || ev.kind === EVENT_BLAST) {
        if (++rockets > MAX_ROCKET_EVENTS) continue;
      } else if (++feedback > MAX_EVENTS) continue;
      first--;
      if (first !== i) events[first] = ev;
    }
    if (first > 0) events.splice(0, first);
  }

  private clearTekStorage(): void {
    if (this.tekStorage.size) {
      this.tekStorage = new Map();
      this.tekStorageVersion++;
    }
  }

  private welcome(r: BitReader): void {
    this.clearTekStorage();
    // A new connection is told its weapons and warnings afresh, and only when it has some.
    this.arms.now = null; this.arms.warned = 0;
    this.play.reset();
    this.heals.length = 0;
    this.roars.length = 0;
    // A fresh queue also clears the alarms kept by the scene.
    this.scans = [];
    this.platformBrake = 0;
    this.adminGun = null;
    this.hasCompanion = false;
    this.tekHum = false;
    this.crashes.clear();
    this.motions.clear(); this.corpseMotions.clear(); this.corpseRetryAt = -TICK_RATE;
    this.roadLights.clear();
    const version = r.u32();
    const tick = r.u32();
    this.ownHandle = r.u32();
    this.ownStride = 0;
    this.ownEmote = 0;
    this.ownKind = r.u16();
    this.sessionState = r.bits(2);
    this.admin = r.bool();
    this.dayOffset = r.u32();
    const mapId = r.string(64);
    const mapHash = r.u32();
    const dims = { chunksX: r.u8() + 1, chunksZ: r.u8() + 1 };
    readBody(r, this.own);
    const yaw = r.u16();
    const hairRate = r.varint();
    const contentHash = r.u32();
    const tuning = r.string(MAX_TUNING_BYTES);
    const cycle = r.f64();
    const day = r.f64();
    const night = r.f64();
    const motdSeconds = r.u16();
    const fills = r.bool();
    this.fieldsOwed = r.bool();
    const refuse = (reason: number): void => {
      this.state = "closed";
      this.closeReason = reason;
      this.conn.close();
      this.welcomedNow();
    };
    // Another version lays the rest out differently, so nothing after the version is believed.
    if (version !== PROTOCOL_VERSION) return refuse(CLOSED_BAD_VERSION);
    if (r.overflow) return refuse(CLOSED_BAD_MAP);
    // Derive the server's content here with the same function. If the hash differs, this client would predict other numbers, so it leaves.
    const reg = derive(this.registry, tuning);
    if (!reg || reg.hash !== contentHash) return refuse(CLOSED_BAD_CONTENT);
    const hf = this.opts.resolveMap(mapId, mapHash, dims);
    const move = reg.move[this.ownKind];
    if (!hf || !move) return refuse(CLOSED_BAD_MAP);
    this.registry = reg;
    this.clock.cycle = cycle;
    this.clock.day = day;
    this.clock.night = night;
    this.hairRate = hairRate;
    this.motdSeconds = motdSeconds;
    const source = this.opts.nodes?.(hf, reg) ?? null;
    this.nodeField = source ? new NodeField(dims, reg, source) : null;
    this.nodeGone.clear(); this.nodeCrushed.clear(); this.nodeCut.clear();
    [this.nodeChunk, this.nodeSeen, this.nodeHeld] = [-1, -1, []];
    this.whole = new Uint8Array(dims.chunksX * dims.chunksZ);
    this.parked.clear();
    this.returning.clear();
    this.haveSaid.clear();
    this.framesTold.clear();
    this.rows = null;
    [this.parkedBytes, this.haveSeq, this.haveAt] = [0, 0, -1];
    this.staticKinds = fills && this.opts.statics ? staticKinds(this.opts.statics, reg) : null;
    this.staticsSeq = 0;
    this.waitingRows.length = 0;
    this.waitingOf.clear();
    this.waitingFrames.clear();
    [this.unbased, this.againAsked].forEach((s) => s.clear());
    this.againSeq = 0;
    this.opts.held?.needed.clear();
    const far: FarSource = { cells: this.far, lists: this.gone, complete: (chunk) => this.whole[chunk] !== 0 };
    const field = this.nodeField;
    this.nodeChanges = field ? new NodeChanges(dims) : null;
    const nodes = field ? { nodes: field.store, cutAt: (c: number, i: number) => field.cutAt(c, i), farNodes: { nodes: field.source, held: (c: number) => field.isLoaded(c), gone: (c: number) => this.nodeGone.get(c), changes: this.nodeChanges!, city: () => this.world?.city?.statics ?? this.nodeCity(), ground: hf } } : {};
    // The file's dims, which say where the map sits on the lattice as the welcome's do not.
    this.world = { mapId, tideEyes: this.opts.tideEyes, ...(this.opts.orbs?.length ? { orbs: this.opts.orbs } : {}), dims: hf.dims, hf, structs: new StructureStore(dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts), far, ...nodes, ...(reg.motion.some((t) => t !== null) ? { motion: this.motionSource } : {}), ...(this.opts.landmarks?.length ? { landmarks: this.opts.landmarks } : {}), ...(this.opts.tops ? { tops: { tops: this.opts.tops, ...(this.opts.cityMaker ? { maker: this.opts.cityMaker } : {}), ...(this.opts.held ? { rows: this.opts.held, kinds: this.opts.held.kinds } : {}) } } : {}) };
    this.vehicleTrees = this.vehicleContacts = null;
    this.makeDrive();
    this.startCity(this.arrived);
    this.recenterNodes();
    this.move = move;
    this.ownPrev.copy(this.own);
    this.ownYaw = (yaw * TAU) / YAW_UNITS;
    this.tickClock = tick + INITIAL_LEAD;
    this.simTick = tick + INITIAL_LEAD;
    this.renderClock = tick;
    this.joined = tick;
    this.state = "active";
    this.predicting = this.groundHeld();
    this.welcomedNow();
  }

  /**
   * Call when map statics arrive after the session began, on a page that holds no store of them a sector at a time: those
   * of the sectors round the body first, `whole` false, which the far city starts with, and then the whole map's, which it
   * is made again of and the server is told of, so that from its answer on it sends a chunk's statics only where they
   * differ from them (CMD_STATICS).
   */
  staticsArrived(statics: MapStatics, whole = true): void {
    const steps = this.staticsSteps(statics, whole);
    while (!steps.next().done);
  }

  /**
   * staticsArrived a step at a time (CityStatics.steps), for a page that lets frames go between them: what it changes of
   * this session and its world is changed at the last step. Without `statics`, the statics a page holds a sector at a time
   * were handed over: the city follows them already.
   */
  *staticsSteps(statics?: MapStatics, whole = true): Generator<void, void> {
    this.prediction.handed++;
    if (!statics) return;
    const world = this.world, reg = this.registry;
    const city = world && !this.opts.city ? yield* CityStatics.steps(world.dims, statics, reg) : null;
    if (whole && this.arrived !== statics) [this.arrived, this.heldCity] = [statics, null];
    this.startCity(statics, true, world === this.world && reg === this.registry ? city : null);
  }

  /** The city of the whole map's statics this session was given or handed, made once, or null. */
  private wholeCity(): CityStatics | null {
    const statics = this.arrived ?? this.opts.statics;
    if (!this.world || !statics) return null;
    return (this.heldCity ??= new CityStatics(this.world.dims, statics, this.registry));
  }

  /**
   * The map's statics for the far nodes' tops where this session draws no far city of them (it was given them at its
   * hello): the server sends no far cells of a chunk still as the map placed it to a session that holds them.
   */
  private nodeCity(): CityStatics | null {
    return this.staticKinds ? this.wholeCity() : null;
  }

  /**
   * The far city of `statics`, `made` where it is made already, where the world has none or, `again`, in place of the one it
   * has; on a page that holds its statics a sector at a time, of those, followed as they come and go.
   */
  private startCity(statics: MapStatics | null, again = false, made: CityStatics | null = null): void {
    const world = this.world, held = this.opts.held;
    if (!world || (world.city && !again)) return;
    const city = this.opts.city?.(this.registry) ?? made ?? (held ? held.follow(this.registry) : statics ? new CityStatics(world.dims, statics, this.registry) : null);
    if (city && (city.count > 0 || city.byParts)) world.city = { statics: city, complete: world.far.complete, maker: this.opts.cityMaker };
  }

  /** Whether the near store holds or keeps aside a chunk of sector `part`, whose rows it then reads (mapKind, the near city). */
  private holdsSector(part: MapPart): boolean {
    const structs = this.world?.structs, held = this.opts.held;
    if (!structs || !held) return false;
    for (const c of structs.held) if (held.partOf(c) === part) return true;
    for (const c of this.parked.keys()) if (held.partOf(c) === part) return true;
    return false;
  }

  private snapshot(r: BitReader): void {
    const tick = r.u32();
    const age = r.u8();
    const margin = r.sbits(8);
    const given = r.bool() ? r.u16() : 0;
    const carried = r.bool() ? r.bits(BUTTON_BITS) : 0;
    const state = r.bits(2);
    const driving = r.varint() - 1;
    const stride = r.bool() ? r.bits(OWN_STRIDE_BITS) : null;
    const emote = r.bool() ? r.bits(EMOTE_BITS) : null;
    const sb = this.serverBody;
    this.mark(SNAP_HEAD);
    readBody(r, sb);
    this.mark(SNAP_OWN);
    if (r.overflow || tick <= this.latestSnapshot) return;
    const base = age > 0 ? this.views.find(tick - age) : null;
    if (age > 0 && !base) {
      // Encoded against a view this client no longer has. Ask for a full one.
      this.stats.undecodable++;
      this.needFull = true;
      return;
    }
    if (!readContacts(r, this.contactSnapshot, tick, this.world?.hf.sizeX, this.world?.hf.sizeZ, base?.contacts)) { this.stats.undecodable++; this.needFull = true; return; }
    this.mark(SNAP_CONTACTS);
    const gapMs = this.snapshotAt < 0 ? 0 : this.lastNow - this.snapshotAt;
    this.snapshotAt = this.lastNow;

    const next = this.views.alloc(tick);
    const drawn = this.drawn.alloc(tick);
    const dying = this.dying;
    dying.length = 0;
    const valid = readViewDelta(r, base, next, this.drawn.find(this.latestSnapshot), drawn, dying, this.tap && this.tally, this.makePerson);
    const hasLaunch = valid && r.remainingBits >= 8, launch = hasLaunch ? readCorpseMotion(r) : null;
    if (!valid || r.overflow || (hasLaunch && !launch) || r.remainingBits >= 8) {
      next.tick = drawn.tick = 0;
      this.stats.undecodable++;
      this.needFull = true;
      return;
    }
    if (this.contactSnapshot.count) (next.contacts ??= new ContactBaseline()).keep(this.contactSnapshot, this.contactSnapshot.count);
    else if (next.contacts) next.contacts.count = 0;
    if (launch) this.corpseMotions.set(launch.id, launch);
    // A death is told again until a snapshot that told it is acknowledged, so the first telling is the one kept.
    for (const id of dying) if (!this.died.has(id)) this.died.set(id, tick);
    for (const [id, at] of this.died) if (tick - at > DIED_KEPT) this.died.delete(id);
    if (this.latestSnapshot > 0) this.noteGap(tick);
    this.ownStride = next.ownStride = stride ?? base?.ownStride ?? 0;
    this.ownEmote = next.ownEmote = emote ?? base?.ownEmote ?? 0;
    this.previousSnapshot = this.latestSnapshot;
    this.latestSnapshot = tick;
    // A cut long behind what is drawn spans no two views any more.
    if (this.cuts.size > 0) for (const [id, at] of this.cuts) if (at + CUT_PAST < tick - this.remoteDelay) this.cuts.delete(id);
    this.needFull = false;
    this.sessionState = state;
    const changedDrive = this.driving !== driving;
    this.driving = driving;
    if (changedDrive) this.wheelRider = this.arms.primaryTick = -1;
    this.riderReact = 0;
    this.heldDriverReact = 0;
    if (driving >= 0) {
      const id = handleIndex(this.ownHandle);
      const i = viewIndex(drawn, id);
      if (i >= 0 && makeHandle(id, drawn.gen[i]!) === this.ownHandle) {
        this.riderReact = drawn.react[i]!;
        if (changedDrive && this.registry.vehicle[sb.kind] && drawn.seat[i] === driving + 1) {
          this.wheelTaken = tick; this.wheelRider = i;
        }
      }
    } else if (seatMoveOf(sb.react) === JACK_WIND && atDoor(sb.seatSlot)) {
      const seat = seatIndexOf(sb.seatSlot) + 1;
      for (let i = 0; i < drawn.count; i++) {
        if (drawn.seat[i] === sb.seat && drawn.seatGen[i] === sb.seatGen && drawn.seatSlot[i] === seat) {
          this.heldDriverReact = drawn.react[i]!;
          break;
        }
      }
    }
    const drivenRow = driving >= 0 ? viewIndex(next, driving) : -1;
    this.saddleTrigger = this.registry.saddlePulse[next.gear[drivenRow]?.[GEAR_WORN] ?? 0]?.trigger ?? 0;
    this.mountHold = drivenRow >= 0 ? (next.anim[drivenRow]! >>> (ANIM_ACTION_SHIFT + 3)) & 7 : 0;
    this.treeDriver = drivenRow >= 0 ? makeHandle(driving, next.gen[drivenRow]!) : 0;
    this.stats.snapshots++;
    this.prediction.snapshot(tick, margin, gapMs, tick - this.previousSnapshot);
    // The inputs sent again are ones the server has, so this says only which snapshot came.
    if (this.sentInput > 0 && tick - this.sentAck >= QUIET_TICKS) this.sendInputs(this.sentInput, 1);

    // Render clock follows the newest server tick, smoothly unless far off. Ahead of it, as when the server stalled, it
    // comes back no further than keeps what is drawn from going back.
    const lag = tick - this.renderClock;
    if (lag > 6) this.renderClock = tick;
    else if (lag < -6) this.renderClock = Math.max(tick, this.shown + this.remoteDelay);
    else this.renderClock += lag * 0.1;

    // The server's loop gave ticks up, and its clock is that much behind where it was: this one moves back as many at
    // once. The inputs sent past the new time stand, and the server will step them.
    const shift = ((given - this.given) << 16) >> 16;
    if (shift > 0) {
      this.given = given;
      this.jump(-shift, true);
    }

    // Until an input of its own reaches the server there is no margin to steer by. A page that stalled as it joined, a
    // great landmark's files coming, is behind the server by then and samples no input at all, so it would never have
    // one: its input clock starts again ahead of this snapshot, as at the welcome.
    if (margin === MARGIN_UNKNOWN && this.tickClock < tick) this.tickClock = tick + INITIAL_LEAD;
    // The input clock keeps the server's margin near the target, once the server has one to report. A stall that held
    // inputs back lowers the least margin for a few seconds and speeds the clock gently; it is not a reason to jump.
    if (margin !== MARGIN_UNKNOWN) {
      this.stats.margin = margin;
      // At either end of its range the margin is a bound, not a measurement.
      const bound = margin <= -127 || margin >= 127;
      if (!bound) this.stats.rttTicks = this.simTick - tick - margin;
      if (this.simTick >= this.guardTick) {
        this.margins[tick & 127] = margin;
        this.marginAt[tick & 127] = tick;
        this.marginHeld[tick & 127] = bound ? NaN : this.sentInput - tick - margin;
        // The least and most of the window, and of its last quarter second; the fewest inputs in flight of the window, and
        // the most of its last quarter second.
        let lo = 127;
        let hi = -127;
        let nowLo = 127;
        let nowHi = -127;
        let n = 0;
        let least = Infinity;
        let most = -Infinity;
        for (let i = 0; i < 128; i++) {
          if (this.marginAt[i] === 0 || this.marginAt[i]! + MARGIN_WINDOW <= tick) continue;
          const m = this.margins[i]!;
          if (m < lo) lo = m;
          if (m > hi) hi = m;
          if (this.marginHeld[i]! < least) least = this.marginHeld[i]!;
          if (this.marginAt[i]! + 8 > tick) {
            if (m < nowLo) nowLo = m;
            if (m > nowHi) nowHi = m;
            if (this.marginHeld[i]! > most) most = this.marginHeld[i]!;
            n++;
          }
        }
        // Far off is every input late for a quarter second, or every one early. That moves the best of them, or the worst, to
        // the target. Late inputs the client did not send are a reason to jump, but only at the next frame: a page that
        // stopped drawing sends none either, and the long frame that ends the stop puts its clock right. Late inputs it
        // sent that the line holds back are not: then the server lacks more of those sent than it did, as it never does
        // while it lacks only those not sent.
        const behind = n >= 4 && nowHi < 0 && !(most > least + STALL_TICKS);
        if (behind) this.lateBy = TARGET_MARGIN - nowHi;
        // Early, the server holds every input sent unless a margin was a bound: then some were past its window.
        else if (n >= 4 && nowLo >= TARGET_MARGIN + 7) this.jump(TARGET_MARGIN - nowLo, nowHi < 127);
        else {
          this.lateBy = 0;
          const e = Math.min(TARGET_MARGIN - lo, MARGIN_CAP - hi);
          this.dilation = 1 + (e > 2 ? 2 : e < -1 ? -1 : e) * 0.01;
        }
      }
    }

    // The server stepped this tick with buttons of an input of this page's that came after its own tick: so does a replay.
    if (carried !== 0 && this.inputs.has(tick)) this.inputs.buttons[tick & this.inputs.mask] |= carried;
    const discontinuity = this.vehicleContacts?.accept(this.contactSnapshot, sb, this.simTick, this.alpha);
    this.reconcile(tick, sb);
    if (discontinuity) {
      this.smoothX = this.smoothY = this.smoothZ = 0;
      this.vehicleCorrection.reset();
    }
    this.vehicleContacts?.finishReplay(this.alpha);
  }

  /**
   * Moves the input clock `by` ticks at once. With `keep` the server holds every input sent and will step each, so the
   * page keeps them and samples none of those ticks again, as far as its history reaches. Without, simulated far past the
   * new time, waiting for the clock would freeze the player, so it starts again there and the next snapshot supplies the
   * body. Short of that, the inputs already sent stand, and the server's margin is the newest of them until one past them
   * is sent on the new clock.
   */
  private jump(by: number, keep = false): void {
    this.tickClock += by;
    this.stats.clockJumps++;
    this.prediction.jump(this.latestSnapshot, by, by > 0);
    const at = Math.floor(this.tickClock);
    let from = Math.max(at, this.sentInput);
    if (this.simTick - at > (keep ? HISTORY - 1 : TICK_RATE)) {
      this.simTick = from = at;
      this.bodyTick.fill(0);
      this.inputs.tick.fill(0);
    }
    this.ignoreMargins(from);
  }

  /**
   * Ignores margins until snapshots can reflect inputs sent from tick `from` on. That is a round trip, capped at a second
   * because the estimate is unreliable just after a jump.
   */
  private ignoreMargins(from: number): void {
    this.marginAt.fill(0);
    this.dilation = 1;
    this.lateBy = 0;
    const wait = Math.ceil(this.stats.rttTicks);
    this.guardTick = from + (wait < 0 ? 0 : wait > TICK_RATE ? TICK_RATE : wait) + 2;
  }

  /** On a mismatch with the body predicted for `tick`, rewinds and replays. */
  private reconcile(tick: number, sb: Body): void {
    this.vehicleTrees?.acknowledge(tick);
    const passenger = this.driving < 0 && sb.seatSlot !== 0 && sb.seat > 0;
    if (tick >= this.simTick) {
      // The server is at or past the prediction (join, stall), so adopt its state.
      this.vehicleContacts?.beginReplay(this.alpha);
      this.prediction.adopt(tick, this.simTick);
      this.own.copy(sb);
      this.ownPrev.copy(sb);
      this.vehicleCorrection.reset();
      // This is the state AFTER tick, so no later update may step tick (or an earlier one) again.
      // Keep the input clock's elapsed time: moving its clock here would add the stalled interval twice.
      this.simTick = tick;
      const slot = tick & (HISTORY - 1);
      this.bodies[slot]!.copy(sb);
      this.bodyTick[slot] = tick;
      return;
    }
    if ((sb.mflags & (MF_DOWN | MF_LED)) !== 0) this.predicting = false;
    if (!this.predicting) {
      // Drawn from snapshots, as nothing is predicted.
      this.own.copy(sb);
      this.ownPrev.copy(sb);
      this.smoothX = this.smoothY = this.smoothZ = 0;
      this.vehicleCorrection.reset();
      return;
    }
    const slot = tick & (HISTORY - 1);
    const predicted = this.bodyTick[slot] === tick;
    let compared = this.bodies[slot]!;
    const pinned = passenger && predicted && compared.seat === sb.seat && compared.seatSlot === sb.seatSlot && compared.seatGen === sb.seatGen;
    if (pinned) {
      // The host owns passenger movement. Look, weapon actions, ammo, bloom and recoil still predict normally.
      this.passengerCompared.copy(compared);
      compared = this.passengerCompared;
      compared.x = sb.x; compared.y = sb.y; compared.z = sb.z;
      compared.vx = sb.vx; compared.vy = sb.vy; compared.vz = sb.vz;
      compared.grounded = sb.grounded;
    }
    const matches = predicted && compared.equals(sb);
    // Even an exact own-body baseline can have newer target facts that change the future replay.
    const replayContacts = this.registry.vehicle[sb.kind] && this.vehicleContacts?.needsReplay;
    if (matches && !passenger && !replayContacts && !this.fieldsReplay) return;
    this.fieldsReplay = false;
    const moved = !predicted || !compared.samePosition(sb);
    // The server changed which body this is or where it sits (a mount, a seat, getting out, being pulled out), or what the
    // vehicle it drives carries (someone getting in or out of it, its hold changed). Nothing
    // predicts when the server commits one, so it is no misprediction; it is taken as told and shown at once.
    const changed = predicted && (compared.kind !== sb.kind || compared.vehicle !== sb.vehicle || compared.seat !== sb.seat || compared.seatSlot !== sb.seatSlot || compared.seatGen !== sb.seatGen || compared.vehiclePayloadMass !== sb.vehiclePayloadMass);
    if (predicted && !matches && this.prediction.enabled) {
      const i = tick & this.inputs.mask;
      const input = [this.inputs.moveX[i]!, this.inputs.moveZ[i]!, this.inputs.buttons[i]!, this.inputs.yaw[i]!, this.inputs.pitch[i]!];
      this.prediction.record(tick, this.simTick, this.stats.margin, this.driving, compared, sb, input);
      this.prediction.corrected(this, tick, this.previousSnapshot, changed ? "seat" : moved ? "moved" : "state", compared, sb, input, this.heldAt(sb.x, sb.z));
    }
    if (predicted && !matches) {
      if (changed) this.stats.transitions++;
      else if (moved) this.stats.corrections++;
      else this.stats.stateCorrections++;
    }
    // Older than the prediction's history, as the first snapshots after a server's long stall are: nothing to compare or
    // replay from, and the snapshots that follow are within it.
    if (this.simTick - tick >= HISTORY) return;
    const vehicle = !!this.registry.vehicle[this.own.kind];
    const alpha = vehicle ? this.alpha : 1;
    const wasX = this.ownPrev.x + (this.own.x - this.ownPrev.x) * alpha;
    const wasY = this.ownPrev.y + (this.own.y - this.ownPrev.y) * alpha;
    const wasZ = this.ownPrev.z + (this.own.z - this.ownPrev.z) * alpha;
    // Replay can replace both render endpoints. Preserve the actual interpolated pose visible this frame.
    this.vehicleCorrection.capture(this.own, this.ownPrev, alpha);
    this.vehicleContacts?.beginReplay(this.alpha);
    this.own.copy(sb);
    this.bodies[slot]!.copy(sb);
    this.bodyTick[slot] = tick;
    // Replay. Ticks with no stored input repeat the previous one for as long as the server did, then stop as it did.
    let last = this.inputs.has(tick) ? tick : 0;
    let gap = 0;
    for (let t = tick + 1; t <= this.simTick; t++) {
      let pilot = true;
      if (this.inputs.has(t)) {
        last = t;
        gap = 0;
        pilot = this.letGo[t & (HISTORY - 1)] === 0;
      } else if (last !== 0) {
        const i = last & this.inputs.mask;
        // Past the hold the server stops a quiet car on its handbrake (server/game.ts); replay the same.
        const driven = this.registry.vehicle[this.own.kind];
        const held = ++gap <= holdTicks(!!driven && this.driving >= 0);
        const quiet = letGoButtons(driven, this.inputs.buttons[i]!);
        pilot = held;
        this.inputs.set(t, held ? this.inputs.moveX[i]! : 0, held ? this.inputs.moveZ[i]! : 0, this.inputs.yaw[i]!, this.inputs.pitch[i]!, held ? this.inputs.buttons[i]! & BUTTON_MASK : quiet);
        this.letGo[t & (HISTORY - 1)] = held ? 0 : 1;
        last = t;
      } else {
        this.inputs.set(t, 0, 0, Math.round((this.ownYaw / TAU) * YAW_UNITS) & 0xffff, 0, 0);
        this.letGo[t & (HISTORY - 1)] = 0;
      }
      if (t === this.simTick) this.ownPrev.copy(this.own);
      this.step(t, pilot, true);
    }
    // Replaying a seated body only steps look/action/aim. Its spatial state is the latest authoritative pin;
    // rendering attaches it to the interpolated host, so it needs no independent correction fade.
    if (passenger || changed) { this.smoothX = this.smoothY = this.smoothZ = 0; this.vehicleCorrection.reset(); return; }
    // Keep drawing from where the body appeared to be, and let that fade. A large jump (a teleport) is shown at once.
    const dx = wasX - (this.ownPrev.x + (this.own.x - this.ownPrev.x) * alpha) + this.smoothX;
    const dy = wasY - (this.ownPrev.y + (this.own.y - this.ownPrev.y) * alpha) + this.smoothY;
    const dz = wasZ - (this.ownPrev.z + (this.own.z - this.ownPrev.z) * alpha) + this.smoothZ;
    const limit = vehicle ? VEHICLE_SMOOTH_LIMIT : Math.max(SMOOTH_LIMIT, Math.hypot(this.own.vx, this.own.vy, this.own.vz) * SMOOTH_TRAVEL);
    const hidden = predicted && dx * dx + dy * dy + dz * dz < limit * limit;
    if (hidden) {
      this.smoothX = dx;
      this.smoothY = dy;
      this.smoothZ = dz;
    } else this.smoothX = this.smoothY = this.smoothZ = 0;
    this.vehicleCorrection.reconcile(this.own, vehicle && hidden, this.ownPrev, alpha);
  }

  /** The map's buildings, of the sectors come so far, or null where the map has none or the page was given none. */
  get buildings(): Buildings | null {
    return this.opts.buildings ?? null;
  }

  /**
   * The kind the map placed in `slot` of `chunk`, whatever stands there now. A city piece (owned by nobody, in a map slot)
   * has that kind's finish, material and full health in any form. 0 for a slot past the map's, or without the map's statics.
   */
  mapKind(chunk: number, slot: number): number {
    const rows = this.mapRows(chunk);
    if (!rows) return 0;
    const at = rows.from + slot;
    return at < rows.to ? this.staticKinds![rows.kind[at]!]! : 0;
  }

  /** The server names the aimed chunk's map slots. Elsewhere a missing map waits for its own count. */
  readonly previewMapped = (chunk: number): number => chunk === this.buildPreview.chunk ? this.buildPreview.mapped
    : this.staticKinds ? this.mapCount(chunk) : Infinity;

  /** How many rows the map holds in `chunk`, where this client takes chunks from the map's statics; else 0. */
  private mapCount(chunk: number): number {
    if (!this.staticKinds) return 0;
    const held = this.opts.held, whole = this.arrived ?? this.opts.statics;
    if (held) return held.count(chunk);
    return whole && chunk + 1 < whole.first.length ? whole.first[chunk + 1]! - whole.first[chunk]! : 0;
  }

  /**
   * Where the map's rows of `chunk` are read, where this client takes chunks from the map's statics: from the sector held,
   * or from the whole map's table. Null where they are not held.
   */
  private mapRows(chunk: number): MapRows | null {
    if (!this.staticKinds) return null;
    const held = this.opts.held;
    if (held) return held.find(chunk);
    const t = this.arrived ?? this.opts.statics;
    if (!t || chunk + 1 >= t.first.length) return null;
    const r = this.wholeRows;
    [r.kind, r.yaw, r.x, r.y, r.z, r.from, r.to] = [t.kind, t.yaw, t.x, t.y, t.z, t.first[chunk]!, t.first[chunk + 1]!];
    return r;
  }

  /**
   * S_CHUNK. Kept where it takes slots from a sector of the map not yet held, or follows a message kept of its own chunk
   * or one that names a frame it names: a chunk's messages, and a frame's, are read in the order they came once the
   * sector is held (readWaiting). No other message waits for them. Rows sent for a chunk kept aside mean it comes whole,
   * so that is let go at once.
   */
  /** A withdrawal follows the rows it hides, even while their sector is waiting. */
  private chunkHidden(r: BitReader, kept = false): void {
    const start = r.pos, chunk = r.u16();
    if (!kept && this.waitingOf.has(chunk)) {
      r.pos = start;
      this.keep(chunk, r.rest(), null, true);
      if (this.waitingRows.length > this.waitingMost) this.readWaiting();
      return;
    }
    const t = this.returning.has(chunk) ? this.parked.get(chunk) : this.world?.structs.chunks[chunk];
    if (!t) return;
    for (let n = r.u16(); n > 0; n--) {
      const slot = r.u16();
      if (r.overflow) return;
      t.conceal(slot);
    }
  }

  /** Rows long in a chunk that came into sight (S_CHUNK_SEEN): read as a chunk's, but heard as nothing new. One kept to read later is heard. */
  private chunkSeen(r: BitReader): void {
    this.quietRows = true;
    try {
      this.chunkOrKeep(r);
    } finally {
      this.quietRows = false;
    }
  }
  private quietRows = false;

  private chunkOrKeep(r: BitReader): void {
    if (!this.world) return;
    const start = r.pos;
    const waits = this.waitsFor(r) >= 0;
    r.pos = start;
    if (!waits && this.waitingRows.length === 0) return this.chunk(r);
    const chunk = r.u16();
    r.pos = start;
    // While any is kept, each message's definitions are counted as it comes, and it is read as one kept is.
    const frames = this.framesNamed(r);
    r.pos = start;
    if (!waits && !this.waitingOf.has(chunk) && !namesAny(frames, this.waitingFrames)) return this.readKept(r, frames);
    if (!this.returning.has(chunk)) this.forget(chunk);
    if (waits) this.opts.held?.need(chunk);
    this.keep(chunk, r.rest(), frames);
    if (this.waitingRows.length > this.waitingMost) this.readWaiting();
  }

  /** Keeps a chunk message's bytes, or for a drop null, to be read after those kept of its chunk and of its frames. */
  private keep(chunk: number, bytes: Uint8Array | null, frames: ReadonlyMap<number, FrameDef> | null, hidden = false): void {
    this.waitingRows.push({ chunk, at: -1, bytes, frames, read: false, hidden });
    this.waitingOf.set(chunk, (this.waitingOf.get(chunk) ?? 0) + 1);
    for (const gid of frames?.keys() ?? []) this.waitingFrames.set(gid, (this.waitingFrames.get(gid) ?? 0) + 1);
  }

  /** Reads a chunk message whose definitions were counted when it came, with the frames it named then. */
  private readKept(r: BitReader, frames: ReadonlyMap<number, FrameDef> | null): void {
    this.keptFrames = frames ?? NO_FRAMES;
    try {
      this.chunk(r);
    } finally {
      this.keptFrames = null;
    }
  }

  /**
   * Counts the frames a chunk message read from `r` defines, now, as the server counted them when it sent it: other
   * messages are read before this one is. Gives each frame its keyed rows name as it is defined now, for when it is
   * read: by then either end may have emptied its count.
   */
  private framesNamed(r: BitReader): ReadonlyMap<number, FrameDef> | null {
    const world = this.world!, told = this.framesTold;
    const chunk = r.u16();
    r.u32();
    r.bool();
    const count = r.bits(16);
    if (r.overflow || chunk >= world.structs.chunks.length) return null;
    if (this.mapCount(chunk) > 0 && r.bool()) (r.u16(), r.u16());
    const row = this.rowCoder(world.structs);
    row.begin(chunkCx(world.dims, chunk) * CHUNK_SIZE, chunkCz(world.dims, chunk) * CHUNK_SIZE);
    told.settle();
    let named: Map<number, FrameDef> | null = null;
    for (let i = 0; i < count; i++) {
      row.read(r);
      if (r.overflow) break;
      if (row.form !== ROW_KEYED) continue;
      if (row.def) told.take(row.def);
      const def = told.get(row.fr);
      if (def) (named ??= new Map()).set(row.fr, def);
    }
    told.settle();
    return named;
  }

  /** The reader of a chunk message's rows (shared/world/rows.ts), made with the world. */
  private rowCoder(structs: StructureStore): RowCoder {
    const row = (this.rows ??= new RowCoder(structs.forms, this.registry.maxHp, networkRowOptions(this.registry)));
    row.maxHp = this.registry.maxHp;
    return row;
  }

  /** The chunk whose sector a chunk message read from `r` takes slots from where that is not held; else -1. */
  private waitsFor(r: BitReader): number {
    const chunk = r.u16();
    r.u32();
    r.bool();
    r.bits(16);
    return !r.overflow && chunk < this.world!.structs.chunks.length && this.mapCount(chunk) > 0 && r.bool() && !this.mapRows(chunk) && !this.opts.held?.brokenAt(chunk) ? chunk : -1;
  }

  /**
   * Reads the chunk messages kept whose sector is held now, each chunk's and each frame's in the order they came. One
   * kept `waitingMs`, or older than the newest `waitingMost`, is read whatever it waits for, its slots from the map left
   * out and its chunk not whole; the player is told of those past the most.
   */
  private readWaiting(): void {
    const q = this.waitingRows, r = this.waitingReader, stuck = this.stuck, stuckFrames = this.stuckFrames;
    const n = q.length, due = this.lastNow - this.waitingMs;
    stuck.clear();
    stuckFrames.clear();
    try {
      for (let k = 0; k < n; k++) {
        const m = q[k]!, chunk = m.chunk;
        let waits = stuck.has(chunk) || namesAny(m.frames, stuckFrames);
        if (!waits && m.bytes && !m.hidden && this.world) {
          r.reset(m.bytes);
          if (this.waitsFor(r) >= 0) {
            const over = n - k > this.waitingMost;
            waits = !over && (m.at < 0 || m.at > due);
            if (waits) this.opts.held?.need(chunk);
            else {
              if (over) this.opts.held?.say?.(`the map's statics of chunk ${chunk} were waited for too long: its pieces the map set are left out until it comes whole`);
              this.unbased.add(chunk);
              this.againAsked.delete(chunk);
              this.whole[chunk] = 0;
            }
          }
        }
        if (waits) {
          stuck.add(chunk);
          for (const gid of m.frames?.keys() ?? []) stuckFrames.add(gid);
          continue;
        }
        m.read = true;
        lessOne(this.waitingOf, chunk);
        for (const gid of m.frames?.keys() ?? []) lessOne(this.waitingFrames, gid);
        if (!m.bytes) this.park(chunk);
        else {
          r.reset(m.bytes);
          if (m.hidden) this.chunkHidden(r, true);
          else this.readKept(r, m.frames);
        }
      }
    } finally {
      // Those read leave the queue even where a reader's caller threw.
      let kept = 0;
      for (let k = 0; k < q.length; k++) if (!q[k]!.read) q[kept++] = q[k]!;
      q.length = kept;
    }
  }

  /**
   * S_CHUNK_DROP. A chunk held whole is kept aside, the newest of `parkMost` chunks and PARK_BYTES, for the server to be
   * told of when the body is near it again. One already kept is let go: the server refused it.
   */
  private park(chunk: number): void {
    const structs = this.world?.structs;
    if (!structs || chunk >= structs.chunks.length) return;
    this.unbased.delete(chunk);
    const was = this.whole[chunk];
    this.whole[chunk] = 0;
    if (this.forget(chunk)) return;
    const rows = structs.chunks[chunk];
    const t = was === 1 && this.parkMost > 0 && rows?.version ? structs.detach(chunk) : null;
    if (!t) return structs.dropChunk(chunk);
    this.parked.set(chunk, t);
    this.parkedBytes += t.cap * SLOT_BYTES;
    for (const old of this.parked.keys()) {
      if (this.parked.size <= this.parkMost && this.parkedBytes <= PARK_BYTES) break;
      if (this.haveSaid.has(old) || this.returning.has(old)) continue;
      this.forget(old);
    }
  }

  /**
   * Chunks read without the map's slots, their sector waited for too long (readWaiting): never complete until the server
   * sends one again whole, which is asked for once the sector is held (CMD_CHUNK_AGAIN). Those the server took the asking
   * of, until one comes whole or is read without its slots again; the command under way and the chunks it named; and
   * when one refused may be sent again.
   */
  private readonly unbased = new Set<number>();
  private readonly againAsked = new Set<number>();
  private againSeq = 0;
  private readonly againSaid: number[] = [];
  private againAt = -Infinity;

  /** Asks the server to send again whole the chunks read without the map's slots whose sector is now held, HAVE_MOST a command. */
  private askAgain(): void {
    if (this.unbased.size === 0 || this.againSeq !== 0 || this.lastNow < this.againAt) return;
    const said = this.againSaid;
    said.length = 0;
    // A sector found broken counts as come: its chunks are sent again and read as its others are, the map's slots left out.
    for (const chunk of this.unbased) if (said.length < HAVE_MOST && !this.againAsked.has(chunk) && (this.mapRows(chunk) || this.opts.held?.brokenAt(chunk))) said.push(chunk);
    if (said.length === 0) return;
    this.againSeq = this.command(CMD_CHUNK_AGAIN, (w) => (w.u8(said.length), said.forEach((chunk) => w.u16(chunk))));
  }

  /** CMD_CHUNK_AGAIN's answer: the next chunks are asked for at once, and those refused after ASK_AGAIN_MS. */
  private againAnswered(ok: boolean): void {
    this.againSeq = 0;
    if (ok) for (const chunk of this.againSaid) this.againAsked.add(chunk);
    else this.againAt = this.lastNow + ASK_AGAIN_MS;
    this.askAgain();
  }

  /** Lets go of what was kept of `chunk`, and says whether anything was. */
  private forget(chunk: number): boolean {
    const t = this.parked.get(chunk);
    if (!t) return false;
    this.parked.delete(chunk);
    this.haveSaid.delete(chunk);
    this.returning.delete(chunk);
    this.parkedBytes -= t.cap * SLOT_BYTES;
    return true;
  }

  /** Once the body is in another chunk: tells the server which chunks within HAVE_REACH of it are kept, and at what version. */
  private sayKept(): void {
    const world = this.world;
    if (!world || this.parked.size === 0 || this.haveSeq !== 0) return;
    const focus = this.mapFocus ?? this.own;
    const at = chunkAt(world.dims, focus.x, focus.z);
    if (at === this.haveAt) return;
    this.haveAt = at;
    const said = this.haveSaid;
    said.clear();
    const [cx, cz] = [chunkCx(world.dims, at), chunkCz(world.dims, at)];
    for (const chunk of this.parked.keys()) {
      if (this.returning.has(chunk)) continue;
      if (said.size < HAVE_MOST && Math.abs(chunkCx(world.dims, chunk) - cx) <= HAVE_REACH && Math.abs(chunkCz(world.dims, chunk) - cz) <= HAVE_REACH) said.add(chunk);
    }
    if (said.size === 0) return;
    this.haveSeq = this.command(CMD_HAVE, (w) => {
      w.u8(said.size);
      for (const chunk of said) {
        w.u16(chunk);
        w.u32(this.parked.get(chunk)!.version);
      }
    });
  }

  /** A claim the server accepted gets its table back on the first chunk message after the answer. */
  private unpark(ok: boolean): void {
    this.haveSeq = 0;
    if (ok) for (const chunk of this.haveSaid) if (this.parked.has(chunk)) this.returning.add(chunk);
    this.haveSaid.clear();
  }

  /**
   * Whether this store has the frame a keyed row names, made again from its definition where it went with its last row:
   * for a message that was kept, as it was defined when the message came.
   */
  private frameFor(structs: StructureStore, gid: number): boolean {
    if (structs.frames.get(gid)) return true;
    const def = gid !== 0 ? (this.keptFrames?.get(gid) ?? this.framesTold.get(gid)) : undefined;
    if (def) structs.frames.make(def.ox, def.oy, def.oz, def.yaw, def.team, gid).mount = def.mount ?? 0;
    return def !== undefined;
  }

  private chunk(r: BitReader): void {
    const world = this.world;
    if (!world) return;
    const chunk = r.u16();
    const version = r.u32();
    const final = r.bool();
    const count = r.bits(16);
    if (chunk >= world.structs.chunks.length) return;
    // A message that beats the claim is a full send. After acceptance it is a delta.
    const kept = this.returning.has(chunk) ? this.parked.get(chunk) : null;
    this.forget(chunk);
    const structs = world.structs;
    if (kept) {
      structs.attach(chunk, kept);
      this.whole[chunk] = CAUGHT_UP_NEXT;
    }
    const maxHp = this.registry.maxHp;
    if (this.mapCount(chunk) > 0 && r.bool()) {
      // Slots the server has as the map has them, set down from this client's own copy of the map.
      const first = r.u16();
      const n = r.u16();
      // Where its sector is broken, or was waited for too long, the slots the map sets are left out.
      const statics = this.mapRows(chunk);
      // Only a send's first message makes a chunk read without its slots good: a later part of the same send does not.
      if (first === 0 && n > 0 && (statics || this.opts.held?.brokenAt(chunk))) [this.unbased, this.againAsked].forEach((s) => s.delete(chunk));
      const at = statics ? statics.from + first : 0;
      if (r.overflow || (statics && at + n > statics.to)) return;
      for (let m = at; statics && m < at + n; m++) {
        const kind = this.staticKinds![statics.kind[m]!]!;
        structs.put(chunk, m - at + first, kind, statics.x[m]!, statics.y[m]!, statics.z[m]!, statics.yaw[m]!, 0, maxHp[kind]!, version, PUT_FREE);
      }
    }
    const x0 = chunkCx(world.dims, chunk) * CHUNK_SIZE;
    const z0 = chunkCz(world.dims, chunk) * CHUNK_SIZE;
    const kinds = this.registry.defs.length;
    const told = this.onStructure && this.whole[chunk] === 1 && !this.quietRows ? this.onStructure : null;
    const rows = structs.chunks[chunk];
    const row = this.rowCoder(structs);
    row.begin(x0, z0);
    // The frames a message defines count once its rows are read, as the server counts them once it is sent.
    this.framesTold.settle();
    for (let i = 0; i < count; i++) {
      row.read(r);
      const slot = row.slot;
      const kind = row.kind;
      if (r.overflow || slot > 0xffff || kind >= kinds) return;
      const was = rows && slot < rows.high ? rows.kind[slot]! : 0;
      const hpWas = was !== 0 ? rows!.hp[slot]! : 0;
      if (row.form === ROW_IN_PLACE) {
        // A row in place may still say another kind: a door opened, a city piece in a broken form.
        const now = kind !== 0 ? kind : was;
        const hp = row.health(maxHp[now]!);
        if (was === 0) continue;
        if (told && (was !== now || hpWas !== Math.fround(hp))) told(was, now, rows!.x[slot]!, rows!.y[slot]!, rows!.z[slot]!, hpWas, hp, -1);
        structs.put(chunk, slot, now, rows!.x[slot]!, rows!.y[slot]!, rows!.z[slot]!, rows!.yaw[slot]!, row.owner, hp, version, PUT_AS_IS);
        if (kind !== 0 && (row.screenSource || rows!.screenSource)) rows!.setScreenSource(slot, row.screenSource);
        if (kind !== 0 && (row.mountOnline || rows!.mountOnline)) rows!.setMountOnline(slot, row.mountOnline);
        if (kind !== 0 && (row.phaseTick !== undefined || rows!.phaseTick)) rows!.setPhaseTick(slot, row.phaseTick);
        continue;
      }
      if (row.form === ROW_EMPTY) {
        if (told && was !== 0) told(was, 0, rows!.x[slot]!, rows!.y[slot]!, rows!.z[slot]!, hpWas, 0, GONE_TAKEN);
        structs.put(chunk, slot, 0, 0, 0, 0, 0, 0, 0, version);
        continue;
      }
      if (kind === 0) return;
      let [x, y, z, yaw, fr] = [row.x, row.y, row.z, row.yaw, PUT_FREE];
      if (row.form === ROW_KEYED) {
        // Its place and turn are its key's in its frame, as the server's are.
        // A message that was kept had its definitions counted when it came (framesNamed).
        if (row.def && !this.keptFrames) this.framesTold.take(row.def);
        const pose = this.frameFor(structs, row.fr) ? structs.keyedPose(chunk, kind, row.fr, row.k0, row.k1) : null;
        if (!pose) return void structs.frames.drop(row.fr);
        [x, y, z, yaw, fr] = [pose.x / STRUCT_UNITS, pose.y / STRUCT_UNITS, pose.z / STRUCT_UNITS, pose.yaw, row.fr];
      }
      const hp = row.health(maxHp[kind]!);
      if (told && (was !== kind || hpWas !== Math.fround(hp))) told(was, kind, x, y, z, hpWas, hp, -1);
      structs.put(chunk, slot, kind, x, y, z, yaw, row.owner, hp, version, fr, row.k0, row.k1);
      const table = structs.chunks[chunk]!;
      if (row.deckId) (table.deckId ??= new Map()).set(slot,row.deckId);
      else table.deckId?.delete(slot);
      if (row.screenSource || table.screenSource) table.setScreenSource(slot, row.screenSource);
      if (row.mountOnline || table.mountOnline) table.setMountOnline(slot, row.mountOnline);
      if (row.phaseTick !== undefined || table.phaseTick) table.setPhaseTick(slot, row.phaseTick);
      // A frame is its rows' owner's.
      if (fr !== PUT_FREE) structs.frames.get(fr)!.team = row.owner;
      this.onRow?.(chunk * 65536 + slot);
    }
    this.framesTold.settle();
    // Removals follow, each as runs of slots. A row newer than its removal (the slot was reused) is left alone.
    const t = world.structs.chunks[chunk];
    const news = this.whole[chunk] !== CAUGHT_UP_NEXT;
    const reg = this.registry;
    for (let b = r.u8(); b > 0 && !r.overflow; b--) {
      const at = version - r.varint();
      const cause = r.bits(2);
      const told = cause !== GONE_TAKEN;
      const ox = told ? r.f32() : 0;
      const oy = told ? r.f32() : 0;
      const oz = told ? r.f32() : 0;
      const tick = told ? r.u32() : 0;
      const radius = cause === GONE_BLAST ? r.u8() / 4 : 0;
      // Slots that take their heap where they stood come first where there are any, then those emptied.
      const leaves = r.bool();
      for (let list = leaves ? 1 : 0; list >= 0 && !r.overflow; list--) {
        if (leaves && list === 0 && !r.bool()) break;
        let last = 0;
        for (let runs = r.varint(); runs > 0 && !r.overflow; runs--) {
          const first = last + r.svarint();
          const more = r.varint();
          last = first + more + 1;
          if (r.overflow || !t || first < 0) break;
          for (let slot = first; slot <= first + more && slot < t.high; slot++) {
            const kind = t.kind[slot]!;
            if (kind === 0 || t.mod[slot]! >= at) continue;
            const [x, y, z, yaw] = [t.x[slot]!, t.y[slot]!, t.z[slot]!, t.yaw[slot]!];
            const into = list === 1 ? heapAt(reg, kind, x, y, z) : 0;
            if (news) this.onStructure?.(kind, 0, x, y, z, t.hp[slot]!, 0, cause);
            if (told && news) {
              if (this.rubble.length >= MAX_RUBBLE_QUEUED) this.rubble.shift();
              // Its class is read here: the row is emptied below.
              this.rubble.push({ kind, x, y, z, yaw, tw: reg.forms?.def[kind] ? t.twAt(slot) : -1, cause, ox, oy, oz, tick, radius, into, map: t.owner[slot] === 0 ? this.mapKind(chunk, slot) : 0 });
            }
            // A heap is as old as its batch, so a later batch of the same message may still take it.
            if (into !== 0) world.structs.put(chunk, slot, into, x, y, z, yaw, t.owner[slot]!, heapHealth(reg, into), at, PUT_AS_IS);
            else world.structs.put(chunk, slot, 0, 0, 0, 0, 0, 0, 0, version);
          }
        }
      }
    }
    if (!final) return;
    world.structs.setVersion(chunk, version);
    if (!this.unbased.has(chunk)) this.whole[chunk] = 1;
  }
}

/**
 * A chunk message kept for its sector's statics: its chunk, the first frame's time after it came (-1 until then), its
 * bytes after its kind (null for a drop), the frames its keyed rows name as they were defined then, and whether it has
 * been read.
 */
interface KeptMessage {
  readonly chunk: number;
  readonly hidden: boolean;
  at: number;
  readonly bytes: Uint8Array | null;
  readonly frames: ReadonlyMap<number, FrameDef> | null;
  read: boolean;
}

const NO_FRAMES: ReadonlyMap<number, FrameDef> = new Map();

/** Whether a message's `frames` name any of `among`. */
function namesAny(frames: ReadonlyMap<number, FrameDef> | null, among: { has(gid: number): boolean; readonly size: number }): boolean {
  if (!frames || among.size === 0) return false;
  for (const gid of frames.keys()) if (among.has(gid)) return true;
  return false;
}

/** One fewer of `key` in a count by key. */
function lessOne(counts: Map<number, number>, key: number): void {
  const left = counts.get(key)! - 1;
  if (left > 0) counts.set(key, left);
  else counts.delete(key);
}

/** Whether entity `j` of a view was sent any vehicle part. */
function hasVehicleParts(v: EntityView, j: number): boolean {
  return (v.vehiclePose[j]! | v.vehicleWheel[j]! | v.vehicleRide[j]! | v.vehicleDoors[j]! | v.vehicleDrive[j]! | v.vehicleRotor[j]! | v.vehicleSystems[j]! | v.vehicleAttitudeA[j]! | v.vehicleAttitudeB[j]! | v.vehicleWater[j]!) !== 0;
}

/** The vehicle columns of a body that is no vehicle and was sent no vehicle part: each part as it unpacks from 0 (vehicleColumns). */
export function noVehicle(out: RemoteSample, n: number): void {
  out.vehiclePitch[n] = 0; out.vehicleRoll[n] = 0; out.steering[n] = 0; out.wheelAngle[n] = 0;
  out.vehicleGroundPitch[n] = 0; out.vehicleGroundRoll[n] = 0; out.vehicleRideOffset[n] = 0; out.vehicleGrounded[n] = 0;
  out.vehicleDoors[n] = 0; out.vehicleRotorcraft[n] = 0; out.vehicleBoat[n] = 0;
  out.vehicleHullCondition[n] = 1; out.vehicleFlooding[n] = 0;
  out.vehicleRotorRpm[n] = 0; out.vehicleRotorPhase[n] = 0; out.vehicleFuel[n] = 0; out.vehicleEngineCondition[n] = 0; out.vehicleRotorCondition[n] = 0; out.vehicleEngineOn[n] = 0;
  out.skateClock[n] = 0; out.vehicleMissingPanels[n] = 0; out.vehicleLightMode[n] = 0; out.vehicleThrust[n] = 0; out.vehicleGear[n] = -1; out.vehicleRpm[n] = 0; out.vehicleShifting[n] = 0;
  out.vehicleQx[n] = 0; out.vehicleQy[n] = 0; out.vehicleQz[n] = 0; out.vehicleQw[n] = 1;
}

function clamp1(v: number): number {
  return v < -1 ? -1 : v > 1 ? 1 : v;
}

/** Index of the local body among replicated entities, for callers that exclude it. */
export function ownIndex(session: ClientSession): number {
  return handleIndex(session.ownHandle);
}
