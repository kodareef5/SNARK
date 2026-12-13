// Vehicle seats in the normal game world. The surviving actor, its record, inventory,
// team and connection stay the same; only the body its inputs drive changes.
import { reachBarred } from './place.ts';
import { LAUNCH_BOARDING } from '../content/vehicles/boat-art.ts';
import { doorRecoil, JACK_FREE, JACK_HAUL, JACK_HELD, JACK_WIND, JACKED_OUT, packJackHeld, packSeatMove, reactFrames, seatMoveOf, JACK_SETTLE_TICKS, packJackSettle } from '../shared/anim/reactions.ts';
import { doorStand, jackExitPath, jackStyle, seatApproach, seatMovePlace, seatMovePhase, seatRecoil } from '../shared/anim/seat-move.ts';
import { atDoor, DOOR_SLOT, seatIndexOf } from '../shared/sim/seats.ts';
import { wield } from '../shared/anim/wield.ts';
import { Pose } from '../shared/anim/clip.ts';
import { HUMAN, HUMAN_BONES, SOCKET_EYE } from '../shared/anim/human.ts';
import type { PackRig } from '../shared/pack/pack.ts';
import { createMountMotion } from '../shared/anim/mount.ts';
import { occupantSeat, createOccupantSeat, seatBody } from '../shared/anim/occupant.ts';
import { animPitch, AnimState, bodySeed } from '../shared/anim/pose.ts';
import { boneToModel, Solved } from '../shared/anim/skeleton.ts';
import { CHUNK_SIZE, TICK_DT, TICK_RATE, chunkAt } from '../shared/coords.ts';
import { CAPSULE_EXTENT } from '../shared/world/vehicle-pair.ts';
import { makeHandle } from '../shared/ids.ts';
import { detAtan2, detCos, detSin, TAU } from '../shared/math/scalar.ts';
import { quatRotate, quatUnrotate } from '../shared/math/quat.ts';
import { RESULT_BUSY, RESULT_COOLDOWN, RESULT_DENIED, RESULT_FAR, RESULT_INVALID, RESULT_NOT_YOURS, RESULT_OBSTRUCTED, RESULT_OK, RESULT_TOO_HIGH, RESULT_WAIT, SESSION_ALIVE, TEXT_NOTICE } from '../shared/net/protocol.ts';
import { bodyMass } from '../shared/sim/body-mass.ts';
import { BTN_JUMP, Body, MF_DOWN, MF_OUT, MODE_SWIM, MODE_WALK, STANCE_CROUCH, STANCE_PRONE, STANCE_STAND, stanceHeight, type MoveParams } from '../shared/sim/character.ts';
import { F_ALIVE, F_AWAKE, F_GROUNDED, F_PLAYER, F_PROP, GEAR_HELD } from '../shared/sim/entities.ts';
import { stepRotorBody, stepVehicleBody, vehicleDoor, withVehicleDoor, vehicleStep } from '../shared/sim/vehicle-body.ts';
import type { FieldSet } from '../shared/sim/field-set.ts';
import type { HelicopterInput } from '../shared/sim/helicopter.ts';
import { vehiclePoint, vehicleRotation } from '../shared/sim/vehicle-frame.ts';
import { skateBail } from "../shared/sim/skateboard.ts";
import { BAIL, BOARD_BRAKE, BOARD_OFF, BOARD_OFF_TICKS, BOARD_ON, BOARD_REACH, CHARGE_TICKS, ROLL, SkateState, boardFrom, boardFromX, readSkateMotion } from "../shared/sim/skate-state.ts";
import { vehicleMassProperties } from '../shared/sim/vehicle-rigid.ts';
import { isAircraft, isJetVehicle, isSkateboard, isBoatVehicle, isRotorVehicle, isWheelVehicle, type BoatVehicleDefinition, type RotorVehicleDefinition, type VehicleDefinition, type VehicleSeat, type VehicleState } from '../shared/sim/vehicle.ts';
import { ACT_NONE } from '../shared/sim/weapon.ts';
import { V_HEALTH } from '../shared/sim/vitals.ts';
import { MICRO } from '../shared/sim/lazy.ts';
import { Found } from '../shared/world/structures.ts';
import { capsuleBox, capsuleFree, groundUnder, push, stepOnto } from '../shared/world/collide.ts';
import { boatMeetsCapsule } from '../shared/world/boat.ts';
import { BOARD_HIGH, BOARD_OK, boatBoarding, type BoatBoard } from '../shared/sim/boat-boarding.ts';
import { familyOf } from '../shared/sim/families.ts';
import { JET_GEAR_SINK, jetSpoolAt } from '../shared/sim/jet.ts';
import { vehiclePointVelocity } from '../shared/sim/vehicle-rigid.ts';
import type { Connection } from '../shared/net/transport.ts';
import type { Items } from './items.ts';
import { STILL, type VehicleCollisionPair, type VehicleCollisionParty, type VehicleContacts } from './vehicle-contacts.ts';
import type { Creatures } from './creatures.ts';
import type { Client, GameServer } from './game.ts';
import { Occupancy, type OccupancyAction, type OccupancyApproval, type OccupancyEffect, type OccupancyLanding } from './occupancy.ts';
import type { EntityRecord, Records } from './records.ts';
import { seatObstacleRadius, Seating, type Point } from './seating.ts';
import { VEHICLE_ORIGIN } from './vehicle-service.ts';
import { COMP_CAST } from './cast/mark.ts';
import { RestingBeat } from './vehicle-rest.ts';
import { damagePanel, savedPanels } from "./vehicle-panels.ts";
import { missingDoor } from "../shared/sim/vehicle-panels.ts";
import { PATROL_LAMPS, VEHICLE_COMPONENT, VehicleSaver, restoreVehicle, startVehicle } from "./vehicles/save.ts";
import type { Rules } from './settings/rules.ts';
import type { ServerWorld } from './world.ts';

import { CRASH_REARM, CRASH_SPEED } from "../shared/sim/car-crash.ts";
import { tellCarCrash } from "./car-crashes.ts";
import type { RoadImpact } from "../shared/net/car-crash.ts";

interface UrbanContext {
  world: ServerWorld;
  game: GameServer;
  records: Records;
  rules: Rules;
  items: Items;
  creatures: Creatures;
  rigs: readonly PackRig[];
  refresh(rec: EntityRecord): void;
  /** The result of asking to take or keep a seat and displace its occupant. */
  may?(actor: EntityRecord, vehicle: EntityRecord, victim: EntityRecord | null): number;
  settleClaim(car: EntityRecord): void;
  disabled?(car: EntityRecord): boolean;
  claim?(actor: EntityRecord, vehicle: EntityRecord, victim: EntityRecord | null): void;
  /** Shares the engine's immobilization rule with ordinary dinosaur mounting. */
  tangled?(record: EntityRecord): boolean;
  /** Native health/death path, supplied by the host. */
  damage?(record: EntityRecord, points: number, by: number): number;
  /** Physical collision harm uses the opposing qualified body/driver and ordinary PvE rules. */
  collisionDamage?(record: EntityRecord, points: number, by: EntityRecord): number;
  mayDisplaceRider?(by: EntityRecord, vehicle: EntityRecord, rider: EntityRecord): boolean;
  /** The same authoritative resource-aware step as driven vehicles use. */
  vehicleStep?: typeof stepVehicleBody;
}
function boatRouteLength(def: BoatVehicleDefinition): number | undefined {
  return def.boarding ? Math.hypot(2 * def.spec.halfLength, def.spec.height, 2 * def.spec.halfWidth) : undefined;
}

interface HostSeat {
  pid: number; entity: number; handle: number; definition: VehicleDefinition; last: Point & { vx: number; vy: number; vz: number }; beat?: RestingBeat;
  doorBody?: number;
  lastStaticCrash?: RoadImpact;
  haulDoor?: { door: number; until: number; action: Readonly<OccupancyAction>; committed: VehicleState; pinned: VehicleState };
  /** Active vehicles step in registration order. */
  order: number;
  /** Off the active list: at rest with nothing to do and nothing near, it is not looked at until something wakes it. */
  asleep: boolean;
  /** The tick it last had anything to do or was touched, and the tick of its last heartbeat that left it as it was. */
  busyAt: number; beatAt: number;
  /** The tick it was last driven, or stepped out of the pose it had: what stands asleep near it must then be awake to meet it. */
  movedAt: number;
  /** While asleep: the chunk it is counted in, and its token in History. */
  chunk: number; epoch: number;
}
const JACK_FAILURE = new Map([
  ['host-moving', 'The driver pulled away.'],
  ['rolled', 'The vehicle rolled away.'],
  ['harmed', 'You were hit.'],
  ['door-blocked', 'The door is blocked.'],
  ['corridor-blocked', 'The way to the driver is blocked.'],
  ['seat-blocked', 'The way to the seat is blocked.'],
  ['landing-blocked', 'There is no room to pull the driver out.'],
]);

interface Jack { id: number; x: number; y: number; z: number; slip: number; health: number; posed: boolean; yaw: number; anim: number; approach?: number[]; exitCheck?: ExitCheck }
function jackRoute(def: VehicleDefinition, seat: VehicleSeat, state: VehicleState) {
  const route = jackExitPath(def, seat, state), point = [0, 0, 0];
  const at = (local: ArrayLike<number>): Point => {
    vehiclePoint(state, local, point);
    return { x: point[0]!, y: point[1]!, z: point[2]! };
  };
  return { caught: at(route.caught), sill: at(route.sill), release: at(route.release), landing: at(route.landing) };
}

interface ExitCheck {
  reg: ServerWorld['reg']; state: VehicleState; terrain: number; route: ReturnType<typeof jackRoute>; inputs: number[];
}
interface Finish {
  action: Readonly<OccupancyAction>; seat: VehicleSeat; move: number; until: number;
  landing?: OccupancyLanding; stumble?: Point; exitCheck?: ExitCheck;
}
interface Scope { epoch: number; request: number; connection: Connection | null }
export interface UrbanIncident { action: number; tick: number; offender: number; victim: number; vehicle: number }
/** Seat tables are pruned as hosts disappear and actors go idle; these only bound a pathological world. */
const MAX_HOSTS = 1 << 16;
const MAX_ACTORS = 1 << 16;
/** How often a car at rest that nobody drives is stepped, to find the ground gone from under it. */
const REST_TICKS = 30;
/** Metres a second of a strike, and of an aircraft's or a boat's landing, under which a vehicle takes no health. */
export const HURT_IMPACT = 5, HURT_LANDING = 6;
/** A jet breaks up when its airframe hits a solid at this many metres a second. */
const JET_CRASH_SPEED = 20;
function jetCrashDamage(rec: EntityRecord, speed: number, tick: number): number {
  return speed >= JET_CRASH_SPEED && rec.vitals ? rec.vitals.at(V_HEALTH, tick) / MICRO : 0;
}
/** Ticks a vehicle has nothing to do before it sleeps: two heartbeats, and longer than History keeps. */
const SLEEP_AFTER = 2 * REST_TICKS;
/** Metres past the reach of the contact sweeps within which nothing may be awake round a sleeping vehicle. */
const SLEEP_MARGIN = 16;
const still = (n: number): boolean => Math.abs(n) < 1e-3;
/** A vehicle at rest is not saved again until a number of its state is this far from what its record holds. */
const REST_HAIR = 1e-3;

/** Metres a second a car goes at, at least, for a door standing open on it to strike, and how open the door must stand. */
export const DOOR_STRIKE_SPEED = 3;
const DOOR_STRIKE_OPEN = 0.5;
/** Metres out from the door's sill the open door's blade stands, how far about it it reaches, and how high it stands. */
const DOOR_SWING = 0.45;
const DOOR_REACH = 0.6;
const DOOR_HEIGHT = 1.5;
/** Kilograms a door's blow throws a body with: a survivor of 80 kg is thrown at about three fifths of what it carries. */
const DOOR_MASS = 120;
/** Of the car's speed, what the door's blow throws a body out from its side with, and up. */
const DOOR_OUT = 0.8;
const DOOR_UP = 0.6;

export class Urban {
  readonly occupancy: Occupancy;
  contacts: VehicleContacts | null = null;
  /** Diagnostics, not replicated gameplay state: vehicles nobody drives stepped, and of those heartbeats the ones answered by the last (server/vehicle-rest.ts). */
  stepped = 0;
  restingKept = 0;
  /** Diagnostics: vehicles whose health was looked at before a step, and vehicles asleep now. */
  observed = 0;
  asleepCount = 0;
  /** Bounded live incident feed; production save components are a separate follow-up. */
  readonly incidents: UrbanIncident[] = [];
  private readonly ctx: UrbanContext;
  /** The shells a vehicle nobody drives may not cross, for its team and riders (server/fields.ts); unset, none. */
  fieldsFor: ((e: number, b: Body) => FieldSet | null) | null = null;
  private readonly hosts = new Map<number, HostSeat>();

  /** Gives each vehicle its definition from the world's content again, which its settings may have changed. */
  retable(): void {
    this.seatRest.length = 0;
    for (const host of this.hosts.values()) host.definition = this.ctx.world.reg.vehicle[this.ctx.world.ents.kind[host.entity]!] ?? host.definition;
  }
  /**
   * The vehicles the tick looks at, in the order they were registered. A vehicle sleeps, and leaves the list, once it has
   * rested with nothing to do for SLEEP_AFTER ticks where no chunk near it is awake; it wakes, and is listed again in its
   * place, when anything touches it (`touch`), moves it or moves near it, its health is settled, a chunk near it wakes,
   * a piece or the ground near it changes, or its body leaves the world.
   */
  private readonly active: HostSeat[] = [];
  /** Where the walk of `active` under way stands, moved as vehicles are listed and delisted during it; -1 when none is. */
  private cursor = -1;
  private orders = 0;
  /** Per entity slot, 1 while the vehicle there sleeps. Per chunk, the vehicles asleep in it, and those asleep within `ring` chunks of it. */
  private dozing: Uint8Array;
  private readonly asleepIn: Uint16Array;
  private readonly nearAsleep: Uint16Array;
  /** Chunks round a sleeping vehicle that must be asleep: the contact sweeps' reach and a margin, in whole chunks. 0 until first asked. */
  private ring = 0;
  /** The tick vehicles were last captured for contacts, and the length of the ground's log of changes then. */
  private capturedAt = -1;
  private terrainSeen = 0;
  private readonly jacks = new Map<number, Jack>();
  private readonly finishes = new Map<number, Finish>();
  private exitInputs: number[] = [];
  private readonly jackAfter = new Map<number, number>();
  private readonly scopes = new Map<number, Scope>();
  /** The step's own list of the actors it walks while it retires them: filled anew at each walk. */
  private readonly walkPids: number[] = [];
  /** The entities sessions drive this tick. */
  private readonly drivers = new Set<number>();
  /** Steps a tractor with its trailer (server/hitches.ts); false leaves the single step. */
  pairStep: ((e: number, b: Body, moveX: number, moveZ: number, buttons: number, def: VehicleDefinition, pilot: boolean) => boolean) | null = null;
  /** The tractor entity towing trailer entity `e`, or -1. */
  towedBy: ((e: number) => number) | null = null;
  /** Doors held open by another system, by vehicle record: each a bit mask of the vehicle's doors. */
  doorsHeld: (() => Iterable<[number, number]>) | null = null;
  /** A vehicle another system moves every tick, such as a flying drone (server/air-flight.ts): never stepped here. */
  external: ((e: number) => boolean) | null = null;
  /** Commands for an aircraft nobody sits in that flies itself (shared/autopilot.ts), or null to leave it unflown. */
  autopilot: ((e: number, b: Body) => HelicopterInput | null) | null = null;
  /** Hears each step `autopilot` flew, with what it met in vehicleStep; and says which aircraft it flies even from cold. */
  autopiloted: ((e: number, b: Body) => void) | null = null;
  autopiloting: ((e: number) => boolean) | null = null;
  /** Rotorcraft the world's people fly (Cast's pilots), by vehicle entity: the commands for this tick, read before
   * `autopilot` and only while one who is not a survivor holds its controls. Many fly at once. */
  private readonly pilots = new Map<number, (b: Body) => HelicopterInput | null>();
  /** Drive intents of the world's people (Cast's drivers, server/cast/drive.ts): a vehicle's steer, throttle and buttons
   * as a driver's keys would give them, and the tick they were given; a stale one stops the car on its handbrake. */
  private readonly npcDrive = new Map<number, { x: number; z: number; buttons: number; t: number; since: number }>();
  /** The bytes a car's mechanical component would be saved as, made again each tick without allocating. */
  private readonly saver = new VehicleSaver();
  /** Per host this tick, a bit for each door someone is getting in or out by. */
  private readonly opening = new Map<number, number>();
  /**
   * Doors their own occupants hold open (VEHICLE_DOOR), by the host's pid: each occupant's pid and its seat's door. A door
   * held open on a car going at DOOR_STRIKE_SPEED or more strikes whoever stands where it swings (`doorStrikes`).
   */
  private readonly held = new Map<number, Map<number, number>>();
  /** The tick each body was last struck by a door, by vehicle entity and body: a door strikes a body once a second. */
  private readonly struckAt = new Map<number, number>();
  onJackShake: ((body: number, dx: number, dz: number, recoil: number) => void) | null = null;
  onSeatMove: ((body: number) => void) | null = null;
  onJackOut: ((body: number, by: number, solved: Solved, rotation: Float64Array) => boolean) | null = null;
  /** A rider thrown from a board falls on a hard landing and stumbles on a softer one. */
  onSkateFall: ((actor: number, yaw: number, hard: boolean, switched: boolean, solved: Solved, rotation: Float64Array) => void) | null = null;
  /** A swinging door passes its car's speed and the direction of its blow to the host. */
  onDoorStrike: ((vehicle: number, body: number, speed: number, dx: number, dz: number) => void) | null = null;
  /** Diagnostics: bodies struck by doors. */
  doorStruck = 0;
  private epochs = 0;
  private readonly body = new Body();
  /** A vehicle's state as `save` reads it. */
  private readonly saved = new Body();
  private readonly pose = new Pose(HUMAN_BONES);
  private readonly solved = new Solved(HUMAN_BONES);
  private readonly exitFound = new Found();
  private readonly board: BoatBoard = { x: 0, y: 0, z: 0, top: 0 };
  /** Where bodies leaving a seat this tick are to be set down, at tick `grantedAt`: two never share one. */
  private readonly granted: Point[] = [];
  private grantedAt = -1;
  private readonly seatAt = new Float64Array(3);
  private readonly seatRotation = new Float64Array(4);
  private readonly seatOrigin = new Float64Array(3);
  private readonly motion = createMountMotion();
  private readonly occupantState = new AnimState();
  private readonly occupantSeat = createOccupantSeat();
  private readonly rests = new Map<string, Float32Array>();
  private readonly seatRest: Float32Array[] = [];
  private readonly seating: Seating;
  private readonly impacts = new Map<number, { skateHurt: number; speed: number; rotor: boolean; prop: boolean; water: boolean; landing: number }>();
  private readonly hurtAt = new Map<number, number>();
  private readonly health = new Map<number, number>();
  private readonly collisionCharges: { party: VehicleCollisionParty; by: EntityRecord; damage: number; rotor: boolean; propeller: boolean }[] = [];
  private readonly pushes = new Map<number, { until: number; x: number; z: number }>();

  constructor(ctx: UrbanContext) {
    this.ctx = ctx;
    const ents = ctx.world.ents, chunks = ctx.world.dims.chunksX * ctx.world.dims.chunksZ;
    this.dozing = new Uint8Array(ents.cap);
    ents.onGrow.push((cap) => { const wide = new Uint8Array(cap); wide.set(this.dozing); this.dozing = wide; });
    this.asleepIn = new Uint16Array(chunks);
    this.nearAsleep = new Uint16Array(chunks);
    this.terrainSeen = ctx.world.hf.changes.length;
    // Before History's own listener, so a sleeping vehicle that is moved is tracked from where it stood.
    ents.onPosition.unshift((e, fromX, fromY, fromZ) => this.moved(e, fromX, fromY, fromZ));
    ctx.creatures.onChunkWake.on((chunk) => { if (this.nearAsleep[chunk] !== 0) this.stir(chunk); });
    ctx.creatures.onRemove.on((e) => { if (this.dozing[e] !== 0) this.touchBody(e); this.pilots.delete(e); ctx.game.replication.seatOrigin(e, -1); });
    // A body set down among sleepers is met by them as anything newly placed is.
    ctx.creatures.onAdopt.on((e) => { if (this.asleepCount > 0 && this.nearAsleep[ents.chunk[e]!] !== 0) this.stir(ents.chunk[e]!); });
    const shaped = (chunk: number): void => { if (this.nearAsleep[chunk] !== 0) this.stir(chunk); };
    ctx.world.structs.onShape.push(shaped);
    ctx.world.nodes?.onShape.push(shaped);
    this.seating = new Seating(ctx.world, ctx.records);
    for (const rig of ctx.rigs) if (rig.rest.length === HUMAN_BONES * 3) this.rests.set(rig.id, Float32Array.from(rig.rest));
    this.occupancy = new Occupancy({
      actor: pid => {
        const e = this.entity(pid), rec = ctx.records.byPid.get(pid);
        return e < 0 || !rec ? null : { handle: makeHandle(e, ctx.world.ents.gen[e]!), alive: !rec.dead,
          ready: !rec.out && !(ctx.world.ents.mflags[e]! & MF_DOWN) && !ctx.tangled?.(rec) };
      },
      host: pid => {
        const host = this.hosts.get(pid), e = host?.entity ?? -1;
        const valid = host && this.entity(pid) === e && makeHandle(e, ctx.world.ents.gen[e]!) === host.handle;
        const record = ctx.records.byPid.get(pid);
        return valid && record ? { handle: host.handle, ready: !record.dead && !ctx.tangled?.(record),
          speed: Math.hypot(ctx.world.ents.vx[e]!, ctx.world.ents.vz[e]!) } : null;
      },
      check: (action, phase) => this.checked(action, phase),
      canControl: (actor, host) => (!this.finishes.size || this.finishes.get(actor)?.move !== JACK_HAUL) && this.entity(actor) >= 0 && this.hosts.has(host) && this.access(actor, host, 0) === RESULT_OK,
    }, { runtimeEpoch: 1, maxHosts: MAX_HOSTS, maxActors: MAX_ACTORS });
  }

  /** One access rule for taking a seat and for keeping control of one. */
  private access(actor: number, host: number, victim: number): number {
    const { records } = this.ctx, me = records.byPid.get(actor), car = records.byPid.get(host);
    if (!me || !car) return RESULT_NOT_YOURS;
    if (this.ctx.disabled?.(car)) return RESULT_DENIED;
    return this.ctx.may?.(me, car, records.byPid.get(victim) ?? null) ?? RESULT_OK;
  }

  canRegister(pid: number): boolean {
    return this.hosts.size < MAX_HOSTS || this.hosts.has(pid);
  }

  register(e: number): boolean {
    const { world } = this.ctx, ents = world.ents;
    const definition = world.reg.vehicle[ents.kind[e]!];
    if (!definition || (ents.flags[e]! & F_ALIVE) === 0) return false;
    const pid = ents.pid[e]!;
    const handle = makeHandle(e, ents.gen[e]!);
    const known = this.hosts.get(pid);
    if (known?.handle === handle) return true;
    // The same record rematerialized in another slot: the old body's seats are released first.
    if (!this.canRegister(pid)) return false;
    if (known) this.evict(pid);
    this.occupancy.addHost(pid, handle, definition.seats);
    const host: HostSeat = { pid, entity: e, handle, definition, last: { x: ents.x[e]!, y: ents.y[e]!, z: ents.z[e]!, vx: 0, vy: 0, vz: 0 },
      order: ++this.orders, asleep: false, busyAt: world.tick, beatAt: -1, movedAt: world.tick, chunk: 0, epoch: 0 };
    this.hosts.set(pid, host);
    this.active.push(host);
    ents.loadBody(e, this.body);
    if (!this.body.vehicle) {
      startVehicle(this.body, definition);
      const saved = this.ctx.records.byPid.get(pid)?.extra.get(VEHICLE_COMPONENT);
      if (saved) restoreVehicle(this.body, pid, saved, definition);
      else if (!isAircraft(definition)) {
        const vitals = this.ctx.records.byPid.get(pid)?.vitals;
        this.body.vehicleHullCondition = Math.fround(vitals ? Math.max(0, Math.min(1, vitals.at(V_HEALTH, world.tick) / Math.max(1, vitals.max[V_HEALTH]!))) : 1);
      }
      ents.storeBody(e, this.body);
    }
    if (definition.breakablePanels) {
      const rec = this.ctx.records.byPid.get(pid);
      if (rec) ents.vehicleMissingPanels[ents.vrow[e]!] = savedPanels(rec);
    }
    if (isWheelVehicle(definition) && definition.emergencyLights) ents.vehicleLightMode[ents.vrow[e]!] = (this.ctx.records.byPid.get(pid)?.extra.get(PATROL_LAMPS)?.[0] ?? 0) & 3;
    ents.vehiclePayloadMass[ents.vrow[e]!] = Math.fround(this.payloadMass(e));
    this.health.set(pid, this.ctx.records.byPid.get(pid)?.vitals?.at(V_HEALTH, world.tick) ?? 0);
    this.note(this.hosts.get(pid)!);
    world.history.track(e);
    this.save(e);
    return true;
  }

  hitPanel(e: number, index: number, damage: number): void {
    const { world, records } = this.ctx, ents = world.ents, pid = ents.pid[e]!;
    const record = records.byPid.get(pid), def = this.hosts.get(pid)?.definition;
    if (!record || !def?.breakablePanels?.[index]) return;
    this.touchBody(e);
    const row = ents.vrow[e]!;
    ents.vehicleMissingPanels[row] = damagePanel(record, def, index, damage);
    const door = def.breakablePanels[index]!.door;
    if (door !== undefined && missingDoor(def, door, ents.vehicleMissingPanels[row]!)) {
      ents.vehicleDoors[row] = withVehicleDoor(ents.vehicleDoors[row]!, door, 0);
      const held = this.held.get(pid);
      if (held) for (const [actor, open] of held) if (open === door) held.delete(actor);
    }
    records.dirty.add(pid);
  }

  setLightMode(e: number, mode: number): void {
    const { world, records } = this.ctx, ents = world.ents, row = ents.vrow[e]!;
    const rec = records.byPid.get(ents.pid[e]!)!;
    ents.vehicleLightMode[row] = mode;
    if (mode) rec.extra.set(PATROL_LAMPS, Uint8Array.of(mode));
    else rec.extra.delete(PATROL_LAMPS);
    records.dirty.add(rec.pid);
  }

  private note(host: HostSeat): void {
    const ents = this.ctx.world.ents, e = host.entity;
    host.last.x = ents.x[e]!; host.last.z = ents.z[e]!;
    host.last.y = ents.y[e]! - ((ents.flags[e]! & F_GROUNDED) !== 0 ? ents.vehicleRideOffset[ents.vrow[e]!]! : 0);
    host.last.vx = ents.vx[e]!; host.last.vy = ents.vy[e]!; host.last.vz = ents.vz[e]!;
  }

  /** Releases everything seated in or headed for a vehicle whose entity is gone. Living
   * occupants use a locally reachable capsule/stance; a low roof never forces standing.
   */
  private evict(pid: number): void {
    const { world, records } = this.ctx, ents = world.ents;
    const host = this.hosts.get(pid);
    for (const effect of this.occupancy.evictHost(pid, world.tick)) {
      this.apply(effect);
      if (effect.type !== 'detach') continue;
      const e = this.entity(effect.actor);
      if (e < 0 || makeHandle(e, ents.gen[e]!) !== effect.actorHandle) continue;
      this.recover(e, host?.last);
      ents.vx[e] = host && !isWheelVehicle(host.definition) ? host.last.vx : 0;
      ents.vy[e] = host && !isWheelVehicle(host.definition) ? host.last.vy : 0;
      ents.vz[e] = host && !isWheelVehicle(host.definition) ? host.last.vz : 0;
      ents.flags[e] = ents.flags[e]! & ~F_GROUNDED;
      ents.pose(e, world.tick);
      records.dirty.add(effect.actor);
      const c = this.client(effect.actor);
      if (c) c.ownDirty = true;
    }
    if (host) {
      this.npcDrive.delete(host.entity);
      if (host.asleep) this.counted(host, -1);
      else this.delist(host);
    }
    this.hosts.delete(pid);
    this.impacts.delete(pid); this.hurtAt.delete(pid); this.health.delete(pid); this.pushes.delete(pid);
  }

  private enlist(host: HostSeat): void {
    const a = this.active;
    let lo = 0, hi = a.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (a[mid]!.order < host.order) lo = mid + 1; else hi = mid;
    }
    a.splice(lo, 0, host);
    // One listed at or before where the walk stands has had its turn; one listed after gets it, as it did when every vehicle was walked.
    if (lo <= this.cursor) this.cursor++;
  }

  private delist(host: HostSeat): void {
    const a = this.active;
    let lo = 0, hi = a.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (a[mid]!.order < host.order) lo = mid + 1; else hi = mid;
    }
    if (a[lo] !== host) return;
    a.splice(lo, 1);
    if (lo <= this.cursor) this.cursor--;
  }

  /** How many chunks out from a sleeping vehicle's own everything must be asleep. */
  private reach(): number {
    if (this.ring === 0) this.ring = Math.max(1, Math.ceil((2 * (this.contacts?.reach ?? 0) + SLEEP_MARGIN) / CHUNK_SIZE));
    return this.ring;
  }

  /** Counts a vehicle into (`by` 1) or out of (-1) the sleepers of its chunk and of the chunks round it. */
  private counted(host: HostSeat, by: number): void {
    const { dims } = this.ctx.world, ring = this.reach(), cx = host.chunk % dims.chunksX, cz = (host.chunk - cx) / dims.chunksX;
    this.dozing[host.entity] = by > 0 ? 1 : 0;
    this.asleepCount += by;
    this.asleepIn[host.chunk] = this.asleepIn[host.chunk]! + by;
    for (let z = Math.max(0, cz - ring); z <= Math.min(dims.chunksZ - 1, cz + ring); z++) {
      for (let x = Math.max(0, cx - ring); x <= Math.min(dims.chunksX - 1, cx + ring); x++) this.nearAsleep[z * dims.chunksX + x] = this.nearAsleep[z * dims.chunksX + x]! + by;
    }
  }

  /** Whether a vehicle with nothing to do may sleep: its health is steady, nobody means to drive or push it, and no chunk near it is awake. */
  private maySleep(host: HostSeat): boolean {
    const { world, records, creatures } = this.ctx, ents = world.ents, e = host.entity, pid = host.pid, dims = world.dims;
    if (!this.contacts || this.drivers.has(e) || this.npcDrive.has(e) || this.pushes.has(pid) || this.held.has(pid)) return false;
    if (this.external?.(e)) return false;
    // A towed trailer sleeps only behind a sleeping tractor.
    const tractor = this.towedBy?.(e) ?? -1;
    if (tractor >= 0 && this.dozing[tractor] === 0) return false;
    const vitals = records.byPid.get(pid)?.vitals, hp = vitals?.at(V_HEALTH, world.tick) ?? 0;
    if (this.health.get(pid) !== hp || (vitals && vitals.at(V_HEALTH, world.tick + 1) !== hp)) return false;
    const ring = this.reach(), chunk = ents.chunk[e]!, cx = chunk % dims.chunksX, cz = (chunk - cx) / dims.chunksX;
    for (let z = Math.max(0, cz - ring); z <= Math.min(dims.chunksZ - 1, cz + ring); z++) {
      for (let x = Math.max(0, cx - ring); x <= Math.min(dims.chunksX - 1, cx + ring); x++) if (creatures.isChunkAwake(z * dims.chunksX + x)) return false;
    }
    return true;
  }

  /** A vehicle that had nothing to do this tick: it sleeps once that has lasted, a heartbeat since has left it as it was, and it may. */
  private rested(host: HostSeat): void {
    const { world } = this.ctx;
    if (host.beatAt <= host.busyAt || world.tick - host.busyAt < SLEEP_AFTER || !this.maySleep(host)) return;
    // Its chunk went to sleep this tick and took its row: the next capture gives it one, and it sleeps after that.
    if (!world.history.follows(host.entity)) return;
    host.asleep = true;
    host.chunk = world.ents.chunk[host.entity]!;
    this.delist(host);
    this.counted(host, 1);
    host.epoch = world.history.suspend(host.entity);
  }

  /** Something concerns this vehicle now: it is busy this tick, and awake if it slept. */
  private touch(host: HostSeat): void {
    const { world } = this.ctx;
    host.busyAt = world.tick;
    if (!host.asleep) return;
    host.asleep = false;
    this.counted(host, -1);
    this.enlist(host);
    world.history.resume(host.entity, host.epoch);
    // As it stood through every tick it slept, so this tick's contacts find it as they would have.
    this.contacts?.seed(host.entity, this.capturedAt);
  }

  /** `touch` for the vehicle whose body is entity `e`, if it is one. */
  private touchBody(e: number): void {
    const host = this.hosts.get(this.ctx.world.ents.pid[e]!);
    if (host && host.entity === e) this.touch(host);
  }

  /** For whoever is about to write the columns of the vehicle whose body is `e`: it wakes as it stands if it sleeps, and takes a heartbeat before it sleeps again. */
  rouse(e: number): void {
    this.touchBody(e);
  }

  /** Whether the vehicle whose body is `e` sleeps (server/vehicle-contacts.ts). */
  asleep(e: number): boolean {
    return this.dozing[e] !== 0;
  }

  /** Health of vehicle record `pid` was settled (Survival.onRated): it is looked at before the next step. */
  rated(pid: number): void {
    const host = this.hosts.get(pid);
    if (host) this.touch(host);
  }

  /** Wakes every vehicle asleep within reach of chunk `chunk`. */
  private stir(chunk: number): void {
    const { world } = this.ctx, ents = world.ents, dims = world.dims, ring = this.reach(), cx = chunk % dims.chunksX, cz = (chunk - cx) / dims.chunksX;
    for (let z = Math.max(0, cz - ring); z <= Math.min(dims.chunksZ - 1, cz + ring); z++) {
      for (let x = Math.max(0, cx - ring); x <= Math.min(dims.chunksX - 1, cx + ring); x++) {
        const k = z * dims.chunksX + x;
        if (this.asleepIn[k] === 0) continue;
        for (let e = ents.chunkHead[k]!; e >= 0; e = ents.next[e]!) if (this.dozing[e] !== 0) this.touchBody(e);
      }
    }
  }

  /** EntityStore.onPosition: a sleeping vehicle that is moved wakes as it stood, and a body that moves near sleeping ones wakes them. */
  private moved(e: number, fromX: number, fromY: number, fromZ: number): void {
    if (this.asleepCount === 0) return;
    const { world } = this.ctx, ents = world.ents, x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
    if (x === fromX && y === fromY && z === fromZ) return;
    if (this.dozing[e] !== 0) {
      ents.x[e] = fromX; ents.y[e] = fromY; ents.z[e] = fromZ;
      this.touchBody(e);
      ents.x[e] = x; ents.y[e] = y; ents.z[e] = z;
      return;
    }
    // A survivor keeps the chunks round it awake, a prop meets no vehicle, and an awake creature is in an awake chunk.
    const flags = ents.flags[e]!, vehicle = world.reg.vehicle[ents.kind[e]!];
    if ((flags & (F_PLAYER | F_PROP)) !== 0 || ((flags & F_AWAKE) !== 0 && !vehicle)) return;
    // A vehicle at rest moved by a hair on its heartbeat keeps its pose as contacts go by it, and meets nothing.
    if (vehicle && Math.abs(x - fromX) <= STILL && Math.abs(y - fromY) <= STILL && Math.abs(z - fromZ) <= STILL && this.resting(e)) return;
    const chunk = chunkAt(world.dims, x, z);
    if (this.nearAsleep[chunk] !== 0) this.stir(chunk);
  }

  private recover(e: number, base?: Point): void {
    const { world } = this.ctx, ents = world.ents, actor = ents.pid[e]!, p = world.reg.move[ents.kind[e]!]!;
    const origin = { x: ents.x[e]!, y: Math.max(base?.y ?? ents.y[e]!, groundUnder(world.hf, ents.x[e]!, ents.z[e]!, p.radius)), z: ents.z[e]! };
    // The chassis support origin survives entity recycling. Most recoveries stay
    // here; the small bounded search also handles a nearby ledge or another body.
    for (const radius of [0, 0.6, 1.2, 2.4]) for (let side = 0; side < (radius === 0 ? 1 : 8); side++) {
      const x = origin.x + detSin(side * TAU / 8) * radius, z = origin.z + detCos(side * TAU / 8) * radius;
      const point = { x, y: Math.max(origin.y, groundUnder(world.hf, x, z, p.radius)), z };
      for (const stance of [STANCE_STAND, STANCE_CROUCH, STANCE_PRONE]) {
        const height = stanceHeight(p, stance);
        if (!this.seating.free(point, actor, [actor], 0, height) || !this.seating.corridor(origin, point, actor, [actor], 0, height)) continue;
        ents.setPosition(e, point.x, point.y, point.z); ents.stance[e] = stance;
        return;
      }
    }
    // Do not invent a teleport through a wall if geometry changed around the car.
    // Keep the smaller seated capsule; ordinary obstruction recovery can retry later.
    ents.stance[e] = STANCE_CROUCH;
  }

  /** Stands a body that was in a vehicle, or is inside its hull, where it can stand beside it: by the doors first, then
   * anywhere round the hull, each reached from the hull's middle through nothing but the vehicle itself. False when
   * there is nowhere; the body then stays crouched where it is. */
  private standBeside(e: number, host: HostSeat): boolean {
    const { world } = this.ctx, ents = world.ents, p = world.reg.move[ents.kind[e]!]!;
    const state = this.state(host.entity), spec = host.definition.spec, out = [0, 0, 0];
    if (isBoatVehicle(host.definition)) {
      const actor = ents.pid[e]!, pid = ents.pid[host.entity]!, ignored = [actor, ...host.definition.seats.map(s => this.occupancy.occupant(pid, s.id))];
      const from = { x: ents.x[e]!, y: ents.y[e]!, z: ents.z[e]! };
      const w = spec.halfWidth + p.radius + .15, l = spec.halfLength + p.radius + .4;
      for (const local of [(host.definition.boarding ?? LAUNCH_BOARDING).water, [w, 0, 0], [-w, 0, 0], [w, 0, -l], [-w, 0, -l], [w, 0, l], [-w, 0, l]]) {
        const point = this.boatPoint(e, host, local);
        if (!this.seating.free(point, actor, ignored) || !this.seating.corridor(from, point, actor, ignored, pid, undefined, boatRouteLength(host.definition))) continue;
        ents.setPosition(e, point.x, point.y, point.z); ents.stance[e] = STANCE_STAND; this.waterExit(e); return true;
      }
      ents.stance[e] = STANCE_CROUCH;
      return false;
    }
    const at = (x: number, z: number): Point => {
      vehiclePoint(state, [x, 0, z], out);
      return { x: out[0]!, y: Math.max(isAircraft(host.definition) ? out[1]! : state.y - state.rideOffset, groundUnder(world.hf, out[0]!, out[2]!, p.radius)), z: out[2]! };
    };
    const spots: Point[] = [];
    for (const seat of host.definition.seats) {
      const side = seat.entry[0] >= 0 ? 1 : -1, x = side * (isJetVehicle(host.definition) ? Math.abs(seat.entry[0]) : Math.max(Math.abs(seat.entry[0]), spec.halfWidth + p.radius + 0.08));
      spots.push(at(x, seat.entry[2]), at(x + side * 1.1, seat.entry[2]));
    }
    // Then round the hull: its sides, its ends and its corners, just clear of it.
    const w = spec.halfWidth + p.radius + 0.1, l = spec.halfLength + p.radius + 0.1;
    for (const [x, z] of [[w, 0], [-w, 0], [0, l], [0, -l], [w, l], [-w, l], [w, -l], [-w, -l], [w, l / 2], [-w, l / 2], [w, -l / 2], [-w, -l / 2]] as const) spots.push(at(x, z));
    return this.seating.standAt(e, at(0, 0), spots, ents.pid[host.entity]!);
  }

  /** Seats are not saved. Before a seated body leaves the world, and for everyone as the server stops, its seat is freed
   * and it is stood beside its vehicle, so a save never keeps a body where a seat had it. */
  standDown(pid: number): void {
    const { world, records } = this.ctx, ents = world.ents, place = this.occupancy.seatOf(pid);
    const host = place ? this.hosts.get(place.host) : undefined, e = this.entity(pid);
    for (const effect of this.occupancy.remove(pid, world.tick)) this.apply(effect);
    if (!host || e < 0 || makeHandle(host.entity, ents.gen[host.entity]!) !== host.handle) return;
    const flying = !isWheelVehicle(host.definition) && (ents.flags[host.entity]! & F_GROUNDED) === 0;
    const vx = flying ? ents.vx[host.entity]! : 0, vy = flying ? ents.vy[host.entity]! : 0, vz = flying ? ents.vz[host.entity]! : 0;
    this.standBeside(e, host);
    ents.vx[e] = vx; ents.vy[e] = vy; ents.vz[e] = vz;
    if (flying) ents.flags[e] = ents.flags[e]! & ~F_GROUNDED;
    ents.pose(e, world.tick);
    records.dirty.add(pid);
  }

  private waterExit(e: number): void {
    const { world } = this.ctx, ents = world.ents, p = world.reg.move[ents.kind[e]!]!;
    ents.flags[e] = ents.flags[e]! & ~F_GROUNDED;
    ents.mode[e] = world.hf.waterTop(ents.x[e]!, ents.y[e]!, ents.z[e]!) - ents.y[e]! > p.height * .7 ? MODE_SWIM : MODE_WALK;
  }

  standDownAll(): void {
    for (const pid of [...this.scopes.keys()]) if (this.occupancy.seatOf(pid)) this.standDown(pid);
  }

  /** Release a doomed boat's crew while its live hull can still be excluded from the ladder corridor. */
  releaseHost(pid: number): void {
    const host = this.hosts.get(pid);
    if (!host) return;
    for (const seat of host.definition.seats) {
      const actor = this.occupancy.occupant(pid, seat.id);
      if (actor) this.standDown(actor);
    }
  }

  /** A body coming into the world inside a vehicle's hull, saved so by a server that stopped without standing it down, is
   * stood beside the vehicle. */
  settle(e: number): void {
    const { world, records } = this.ctx, ents = world.ents, p = world.reg.move[ents.kind[e]!];
    if (!p || this.occupancy.seatOf(ents.pid[e]!)) return;
    const pad = p.radius + this.seating.reach;
    const x0 = Math.max(0, Math.floor((ents.x[e]! - pad) / CHUNK_SIZE)), x1 = Math.min(world.dims.chunksX - 1, Math.floor((ents.x[e]! + pad) / CHUNK_SIZE));
    const z0 = Math.max(0, Math.floor((ents.z[e]! - pad) / CHUNK_SIZE)), z1 = Math.min(world.dims.chunksZ - 1, Math.floor((ents.z[e]! + pad) / CHUNK_SIZE));
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) for (let car = ents.chunkHead[cz * world.dims.chunksX + cx]!; car >= 0; car = ents.next[car]!) {
      const host = this.hosts.get(ents.pid[car]!);
      if (!host || host.entity !== car || car === e) continue;
      if (isBoatVehicle(host.definition) && host.definition.boarding) {
        if (!boatMeetsCapsule(host.definition, this.state(car), ents.x[e]!, ents.y[e]!, ents.z[e]!, p.radius, p.height)) continue;
      } else {
        const spec = host.definition.spec, a = ents.vehicleYaw[ents.vrow[car]!]!, dx = ents.x[e]! - ents.x[car]!, dz = ents.z[e]! - ents.z[car]!;
        const x = Math.abs(Math.cos(a) * dx - Math.sin(a) * dz) - spec.halfWidth, z = Math.abs(Math.sin(a) * dx + Math.cos(a) * dz) - spec.halfLength;
        const outside = Math.max(0, x) ** 2 + Math.max(0, z) ** 2 >= p.radius * p.radius;
        if (outside || ents.y[e]! >= ents.y[car]! + spec.height || ents.y[e]! + p.height <= ents.y[car]! - spec.height) continue;
      }
      this.standBeside(e, host);
      ents.pose(e, world.tick);
      records.dirty.add(ents.pid[e]!);
      return;
    }
  }

  /** Curb mass is content; cargo and the mass/possessions of every committed occupant are authority data. */
  payloadMass(e: number): number {
    const { world, records, items } = this.ctx, ents = world.ents;
    const pid = ents.pid[e]!, rec = records.byPid.get(pid), host = this.hosts.get(pid);
    let mass = rec?.inv ? items.inv(rec).weight(items.table) : 0;
    if (host) for (const seat of host.definition.seats) {
      const actor = this.occupancy.occupant(pid, seat.id), ae = this.entity(actor), occupant = records.byPid.get(actor);
      if (!occupant || ae < 0 || makeHandle(ae, ents.gen[ae]!) !== this.occupancy.occupantHandle(pid, seat.id)) continue;
      mass += bodyMass(world.reg, occupant.kind);
      if (occupant.inv) mass += items.inv(occupant).weight(items.table);
    }
    return Math.max(0, Math.min(1e6, mass));
  }

  /** A server contact may move the chassis after creature motion; publish the same final frame for every occupant. */
  syncAfterContact(e: number): void {
    const { world } = this.ctx, ents = world.ents, host = this.hosts.get(ents.pid[e]!);
    if (!host || host.handle !== makeHandle(e, ents.gen[e]!)) return;
    this.touch(host);
    this.note(host);
    if (host.haulDoor && this.haulMoved(host)) this.struckDuringHaul(host);
    for (const seat of host.definition.seats) {
      const pid = this.occupancy.occupant(ents.pid[e]!, seat.id), actor = this.entity(pid);
      if (actor >= 0 && makeHandle(actor, ents.gen[actor]!) === this.occupancy.occupantHandle(ents.pid[e]!, seat.id)) this.pin(actor, e, seat);
    }
    if (host.doorBody !== undefined) this.pinDoor(host);
    ents.pose(e, world.tick); this.save(e);
  }

  private impactReport(pid: number) {
    let report = this.impacts.get(pid);
    if (!report) {
      report = { skateHurt: 0, speed: 0, rotor: false, prop: false, water: false, landing: 0 };
      this.impacts.set(pid, report);
    }
    return report;
  }

  lastStaticCrash(pid: number): Readonly<RoadImpact> | undefined {
    return this.hosts.get(pid)?.lastStaticCrash;
  }

  /** Capture the shared solver's one-tick report before another vehicle overwrites it.
   * Damage is applied in step(), after all driving inputs, so a fatal impact cannot recycle a body under game.take. */
  impact(e: number): void {
    const { world } = this.ctx, ents = world.ents, def = world.reg.vehicle[ents.kind[e]!];
    if (!def) return;
    if (!(vehicleStep.skateHurt || vehicleStep.impactSpeed > 0 || vehicleStep.landSpeed > 0 || vehicleStep.rotorHit || vehicleStep.propHit || vehicleStep.water)) return;
    const pid = ents.pid[e]!, report = this.impactReport(pid), host = this.hosts.get(pid);
    const hit = vehicleStep.crash;
    if (hit && host && isWheelVehicle(def) && !isSkateboard(def) && world.tick - (host.lastStaticCrash?.tick ?? -Infinity) >= CRASH_REARM) {
      host.lastStaticCrash = { ...hit, car: host.handle, other: 0, kind: ents.kind[e]!, tick: world.tick };
      tellCarCrash(this.ctx.game, host.lastStaticCrash);
    }
    if (host?.asleep) this.touch(host);
    if (host?.haulDoor && vehicleStep.impactSpeed > .25) this.struckDuringHaul(host);
    report.skateHurt = Math.max(report.skateHurt, vehicleStep.skateHurt ?? 0);
    report.speed = Math.max(report.speed, vehicleStep.impactSpeed);
    report.landing = Math.max(report.landing, vehicleStep.landSpeed);
    report.rotor ||= vehicleStep.rotorHit;
    report.prop ||= vehicleStep.propHit;
    report.water ||= vehicleStep.water;
  }

  /** Persist refueling/repair immediately with the ordinary vehicle component. */
  changed(e: number): void {
    const pid = this.ctx.world.ents.pid[e]!, host = this.hosts.get(pid);
    if (host) { this.touch(host); this.observeHealth(host); this.note(host); }
    this.save(e, true);
  }

  /** Authored/found initial condition is a baseline, not a new damaging blow. */
  initialized(e: number): void {
    const { world, records } = this.ctx, pid = world.ents.pid[e]!;
    this.health.set(pid, records.byPid.get(pid)?.vitals?.at(V_HEALTH, world.tick) ?? 0);
    this.changed(e);
  }

  /** A local recovery shove releases only the unoccupied car's parking brake for one second. */
  push(e: number, x: number, z: number): void {
    this.touchBody(e);
    this.pushes.set(this.ctx.world.ents.pid[e]!, { until: this.ctx.world.tick + TICK_RATE, x, z });
  }

  /** Replication uses the same temporary parking-brake release as the native undriven controller. */
  recoveryCoasting(e: number): boolean {
    const { world } = this.ctx, ents = world.ents, pid = ents.pid[e]!, push = this.pushes.get(pid), host = this.hosts.get(pid);
    return !!push && !!host && world.tick < push.until && ents.vx[e]! * push.x + ents.vz[e]! * push.z > .12 && !this.occupied(pid, host);
  }

  /** Public automatic parking brake. A driven car's held controls never enter a contact snapshot. */
  parkingBrake(e: number): boolean {
    const def = this.ctx.world.reg.vehicle[this.ctx.world.ents.kind[e]!];
    return !!def && isWheelVehicle(def) && !this.drivers.has(e) && !this.recoveryCoasting(e);
  }

  /** Empty parked vehicles keep their place when a protected foreign tribe hits them. */
  parked(e: number): boolean {
    const { world } = this.ctx, a = world.ents, v = a.vrow[e]!;
    return !this.hasOccupants(e) && (a.flags[e]! & F_GROUNDED) !== 0 &&
      Math.hypot(a.vx[e]!, a.vy[e]!, a.vz[e]!) < .15 &&
      Math.hypot(a.vehicleYawRate[v]!, a.vehiclePitchRate[v]!, a.vehicleRollRate[v]!) < .12;
  }

  freeStreetCar(e: number): boolean {
    const { records, world, game } = this.ctx, { ents } = world, car = records.byPid.get(ents.pid[e]!);
    return !!car && !ents.team[e] && !car.team && !car.claim && !car.dead && !car.out && !car.stored &&
      car.extra.has(VEHICLE_ORIGIN) && !car.extra.has(COMP_CAST) && this.parked(e) &&
      !game.clients.some(c => c?.open === car.pid);
  }

  busy(e: number): boolean {
    const pid = this.ctx.world.ents.pid[e]!;
    return this.occupancy.busy(pid) || this.hosts.get(pid)?.doorBody !== undefined;
  }

  retire(pid: number): void {
    this.evict(pid);
  }

  hasOccupants(e: number): boolean {
    const pid = this.ctx.world.ents.pid[e]!, host = this.hosts.get(pid);
    return !!host && this.occupied(pid, host);
  }

  boarding(actor: number, vehicle: number): boolean {
    const { world } = this.ctx, a = world.ents, pending = this.occupancy.pending(a.pid[actor]!);
    return !!pending && pending.kind !== 'exit' && pending.host === a.pid[vehicle] &&
      pending.actorHandle === makeHandle(actor, a.gen[actor]!) && pending.hostHandle === makeHandle(vehicle, a.gen[vehicle]!) &&
      pending.expiresAt >= world.tick;
  }

  /** The producer sends this before generic ram harm can kill the opposing creature. */
  collisionPair(pair: VehicleCollisionPair): void {
    if (!pair.fresh && !pair.hazardFreshA && !pair.hazardFreshB) return;
    const { world, records } = this.ctx, ents = world.ents;
    const a = this.collisionRecord(pair.a), b = this.collisionRecord(pair.b);
    if (!a || !b) return;
    const source = (party: VehicleCollisionParty, fallback: EntityRecord): EntityRecord | null => {
      if (!party.driverPid) return fallback;
      const driver = records.byPid.get(party.driverPid), e = records.entOf.get(party.driverPid);
      return driver && !driver.dead && e !== undefined && ents.resolve(party.driverHandle) === e &&
        ents.pid[e] === driver.pid ? driver : null;
    };
    if (pair.fresh && pair.signedClosingSpeed > CRASH_SPEED && pair.impulse > 0) {
      const defA = world.reg.vehicle[a.kind], defB = world.reg.vehicle[b.kind];
      const front = defA && isWheelVehicle(defA) && !isSkateboard(defA);
      if (front || defB && isWheelVehicle(defB) && !isSkateboard(defB)) {
        const sign = front ? -1 : 1;
        tellCarCrash(this.ctx.game, { x: pair.x, y: pair.y, z: pair.z, nx: pair.nx * sign, ny: pair.ny * sign, nz: pair.nz * sign,
          speed: pair.signedClosingSpeed, car: front ? pair.a.handle : pair.b.handle, other: front ? pair.b.handle : pair.a.handle, kind: front ? a.kind : b.kind, tick: pair.tick });
      }
    }
    const byA = source(pair.b, b), byB = source(pair.a, a);
    for (const [party, victim, other, by, protectedOther, rotorHit, propHit] of [
      [pair.a, a, b, byA, pair.protectedB, pair.rotorA && pair.hazardFreshA, pair.propellerA && pair.hazardFreshA],
      [pair.b, b, a, byB, pair.protectedA, pair.rotorB && pair.hazardFreshB, pair.propellerB && pair.hazardFreshB],
    ] as const) {
      if (!party.vehicle || !by || protectedOther) continue;
      const def = world.reg.vehicle[victim.kind]!;
      if (this.finishes.size && pair.fresh && party.deltaSpeed > .25) {
        const host = this.hosts.get(victim.pid);
        if (host?.haulDoor) this.struckDuringHaul(host);
      }
      const opposing = world.reg.vehicle[other.kind];
      if (isSkateboard(opposing)) continue;
      if (isSkateboard(def)) {
        const hurt = pair.fresh && opposing ? skateBail(party.deltaSpeed, 0) : 0;
        const rider = hurt && !pair.protectedA && !pair.protectedB ? this.riderOf(party.entity) : null;
        if (rider && this.ctx.mayDisplaceRider?.(by, other, rider)) {
          // A car's blow throws the rider down as a crash does.
          const report = this.impactReport(party.pid);
          report.skateHurt = Math.max(report.skateHurt, hurt);
          report.speed = Math.max(report.speed, party.deltaSpeed);
          const actor = this.entity(rider.pid);
          if (actor >= 0) this.contacts?.continueContact(party === pair.a ? pair.b.handle : pair.a.handle, ents.handleOf(actor));
        }
        continue;
      }
      const speed = Math.max(0, party.deltaSpeed - (isBoatVehicle(def) ? 3 : 5));
      let damage = (pair.fresh ? speed * speed * (isWheelVehicle(def) ? .8 : 7) : 0) +
        (isRotorVehicle(def) && rotorHit ? 45 + speed * 8 : 0) + (isBoatVehicle(def) && propHit ? 20 + speed * 6 : 0);
      if (pair.fresh && opposing && isJetVehicle(def)) {
        const strike = (ents.flags[party.entity]! & F_GROUNDED) === 0 ? pair.relativeSpeed : pair.signedClosingSpeed;
        damage = Math.max(damage, jetCrashDamage(victim, strike, world.tick));
      }
      if (damage > 0) this.collisionCharges.push({ party, by, damage, rotor: rotorHit, propeller: propHit });
    }
  }

  /** A breaching creature transfers a share of its closing speed to the hull's damage model. */
  strikeHull(e: number, mass: number, closing: number, by: EntityRecord): void {
    const { world, records } = this.ctx, ents = world.ents, kind = ents.kind[e]!;
    const boat = world.reg.vehicle[kind], rec = records.byPid.get(ents.pid[e]!);
    if (!boat || !isBoatVehicle(boat) || !rec || rec.dead) return;
    const v = ents.vrow[e]!, hull = vehicleMassProperties(boat.spec, {
      payloadMass: ents.vehiclePayloadMass[v]!, flooding: ents.vehicleFlooding[v]!,
    }).mass;
    const speed = Math.max(0, closing * mass / (mass + hull) - 3);
    if (speed > 0) this.ctx.collisionDamage?.(rec, speed * speed * 7, by);
  }

  private collisionRecord(party: VehicleCollisionParty): EntityRecord | null {
    const { world, records } = this.ctx, rec = records.byPid.get(party.pid);
    return rec && !rec.dead && world.ents.resolve(party.handle) === party.entity &&
      records.entOf.get(party.pid) === party.entity && world.ents.pid[party.entity] === party.pid ? rec : null;
  }

  private applyCollisionPairs(): void {
    const ents = this.ctx.world.ents;
    for (const { party, by, damage, rotor, propeller } of this.collisionCharges) {
      const victim = this.collisionRecord(party);
      if (!victim) continue;
      // Source identity was qualified at contact time, like a projectile's provenance. Its death cannot erase the hit.
      const taken = this.ctx.collisionDamage?.(victim, damage, by) ?? 0;
      if (!(taken > 0) || !this.collisionRecord(party)) continue;
      const v = ents.vrow[party.entity]!;
      ents.vehicleEngineCondition[v] = Math.fround(Math.max(0, ents.vehicleEngineCondition[v]! - taken / 7000));
      if (rotor) ents.vehicleRotorCondition[v] = Math.fround(Math.max(0, ents.vehicleRotorCondition[v]! - .2));
      if (propeller) ents.vehicleEngineCondition[v] = Math.fround(Math.max(0, ents.vehicleEngineCondition[v]! - .12));
      this.changed(party.entity);
    }
    this.collisionCharges.length = 0;
  }

  private observeHealth(host: HostSeat): void {
    const { world, records } = this.ctx, ents = world.ents, pid = ents.pid[host.entity]!, v = ents.vrow[host.entity]!;
    this.observed++;
    const rec = records.byPid.get(pid), hp = rec?.vitals?.at(V_HEALTH, world.tick) ?? 0;
    const before = this.health.get(pid), maximum = rec?.vitals?.max[V_HEALTH] ?? 1;
    if (before !== undefined && hp < before) {
      const lost = (before - hp) / Math.max(1, maximum);
      ents.vehicleEngineCondition[v] = Math.fround(Math.max(0, ents.vehicleEngineCondition[v]! - lost * .45));
      if (isRotorVehicle(host.definition)) ents.vehicleRotorCondition[v] = Math.fround(Math.max(0, ents.vehicleRotorCondition[v]! - lost * .2));
      else if (!isJetVehicle(host.definition)) ents.vehicleHullCondition[v] = Math.fround(Math.max(0, ents.vehicleHullCondition[v]! - lost));
    }
    if (before !== hp) host.busyAt = world.tick;
    this.health.set(pid, hp);
  }

  private applyImpact(host: HostSeat): boolean {
    const { world, records } = this.ctx, ents = world.ents, e = host.entity, pid = ents.pid[e]!, v = ents.vrow[e]!;
    const report = this.impacts.get(pid);
    this.impacts.delete(pid);
    if (!report) return true;
    const rec = records.byPid.get(pid);
    if (!rec || rec.dead) return false;
    if (isSkateboard(host.definition)) {
      // A crash or a big drop throws the rider down; a missed trick only knocks them off their feet a moment.
      const fall = skateBail(report.speed, report.landing), hurt = Math.max(report.skateHurt, fall), rider = this.riderOf(e);
      if ((hurt || report.water) && rider) {
        const actor = this.entity(rider.pid), hard = fall > 0;
        if (actor >= 0 && hurt) {
          const frame = this.state(e);
          frame.skateMove = BAIL; frame.wheelAngle = 0;
          this.poseOn(actor, e, host.definition.seats[0]!, frame);
        }
        for (const effect of this.occupancy.remove(rider.pid, world.tick)) this.apply(effect);
        if (actor >= 0) {
          if (hurt) {
            ents.setPosition(actor, this.seatOrigin[0]!, this.seatOrigin[1]!, this.seatOrigin[2]!);
            ents.stance[actor] = STANCE_STAND;
          } else if (!this.standBeside(actor, host)) this.recover(actor);
          ents.vx[actor] = ents.vy[actor] = ents.vz[actor] = 0;
          ents.pose(actor, world.tick); records.dirty.add(rider.pid);
          world.history.seatExit(actor);
          if (hurt) this.onSkateFall?.(actor, ents.vehicleYaw[v]!, hard, !!ents.skate.get(v)?.switched, this.solved, this.seatRotation);
        }
        const client = this.client(rider.pid);
        if (client) { client.ownDirty = true; this.ctx.game.sendText(client, TEXT_NOTICE, hurt ? `Bail · ${hurt} damage` : "Stepped off in water"); }
        if (hurt) this.ctx.damage?.(rider, hurt, 0);
      }
      return true;
    }
    const boat = isBoatVehicle(host.definition), rotor = isRotorVehicle(host.definition);
    const speed = Math.max(0, report.speed - (boat ? 3 : HURT_IMPACT), report.landing - (isWheelVehicle(host.definition) ? 12 : isJetVehicle(host.definition) ? JET_GEAR_SINK : HURT_LANDING));
    const fresh = world.tick - (this.hurtAt.get(pid) ?? -1000) >= 12;
    let damage = fresh ? speed * speed * (isWheelVehicle(host.definition) ? .8 : 7) : 0;
    if (isJetVehicle(host.definition)) damage = Math.max(damage, jetCrashDamage(rec, Math.max(report.speed, report.landing), world.tick));
    if (rotor && report.rotor && fresh && ents.vehicleRotorRpm[v]! > 30) {
      ents.vehicleRotorCondition[v] = Math.fround(Math.max(0, ents.vehicleRotorCondition[v]! - .2 - speed * .025));
      damage += 45 + speed * 8;
    }
    if (boat && report.prop && fresh) {
      ents.vehicleEngineCondition[v] = Math.fround(Math.max(0, ents.vehicleEngineCondition[v]! - .12 - speed * .025));
      damage += 20 + speed * 6;
    }
    if (isAircraft(host.definition) && report.water) {
      ents.vehicleEngineOn[v] = 0;
      ents.vehicleEngineCondition[v] = 0;
      if (fresh) damage += 110;
    }
    if (damage > 0) {
      this.hurtAt.set(pid, world.tick);
      const taken = this.ctx.damage?.(rec, damage, this.riderOf(e)?.pid ?? 0) ?? 0;
      if (this.entity(pid) !== e) { this.evict(pid); return false; }
      ents.vehicleEngineCondition[v] = Math.fround(Math.max(0, ents.vehicleEngineCondition[v]! - taken / 7000));
      this.note(host);
    }
    return true;
  }

  jacking(pid: number): boolean { return this.jacks.has(pid); }

  riding(c: Client): boolean { return this.occupancy.seatOf(c.pid) !== null || (c.ent >= 0 && atDoor(this.ctx.world.ents.seatSlot[c.ent]!)); }

  /** Takes the session off the board it rides at once, standing beside it. False when it rides none. */
  standOff(c: Client): boolean {
    const seat = this.occupancy.seatOf(c.pid), host = seat ? this.hosts.get(seat.host) : undefined;
    if (!host || !isSkateboard(host.definition)) return false;
    const { world, records } = this.ctx, ents = world.ents, actor = this.entity(c.pid);
    for (const effect of this.occupancy.remove(c.pid, world.tick)) this.apply(effect);
    if (actor >= 0) {
      if (!this.standBeside(actor, host)) this.recover(actor);
      ents.vx[actor] = ents.vy[actor] = ents.vz[actor] = 0;
      ents.pose(actor, world.tick); records.dirty.add(c.pid);
    }
    c.ownDirty = true;
    return true;
  }

  /** The use key aimed at nothing steps onto the nearest free board of the session's tribe in reach. -1 if none. */
  nearbyBoard(c: Client): number {
    const { world, records } = this.ctx, ents = world.ents, me = records.byPid.get(c.pid);
    if (c.ent < 0 || !me || c.drive >= 0 || ents.seat[c.ent] !== 0) return -1;
    let best = BOARD_REACH, found = -1;
    for (const [pid, host] of this.hosts) {
      const e = host.entity, seat = host.definition.seats[0];
      if (!isSkateboard(host.definition) || !seat || ents.resolve(host.handle) !== e) continue;
      const team = records.byPid.get(pid)?.team;
      if (team === undefined || !world.trust.sameOwner(team, me.team)) continue;
      if (this.occupancy.occupant(pid, seat.id) || Math.abs(ents.y[e]! - ents.y[c.ent]!) > 1.2 || reachBarred(world, c.ent, e)) continue;
      const d = Math.hypot(ents.x[e]! - ents.x[c.ent]!, ents.z[e]! - ents.z[c.ent]!);
      if (d < best) { best = d; found = e; }
    }
    return found >= 0 ? this.mount(c, found) : -1;
  }
  riderOf(e: number): EntityRecord | null {
    const { world, records } = this.ctx, ents = world.ents, pid = ents.pid[e]!;
    const host = this.hosts.get(pid), control = this.occupancy.control(pid);
    if (!host || host.handle !== makeHandle(e, ents.gen[e]!) || !control?.actor) return null;
    const c = this.client(control.actor);
    if (c && (!c.active || c.closed || c.state !== SESSION_ALIVE || c.drive !== e || c.driveGen !== ents.gen[e])) return null;
    return records.byPid.get(control.actor) ?? null;
  }

  /** Visits each vehicle a player or a civilian drove this tick. */
  eachDriven(visit: (e: number) => void): void {
    for (const e of this.drivers) visit(e);
    for (const e of this.npcDrive.keys()) if (!this.drivers.has(e)) visit(e);
  }

  /** Existing use/mount dispatch calls this first. -1 means the target is not a vehicle. */
  mount(c: Client, target: number): number {
    const { world, records } = this.ctx, ents = world.ents;
    let e = target;
    if (!world.reg.vehicle[ents.kind[e]!] && ents.seat[e]! > 0) e = ents.seat[e]! - 1;
    if (!world.reg.vehicle[ents.kind[e]!]) return -1;
    if (c.ent < 0 || !c.active || c.closed || c.state !== SESSION_ALIVE || c.drive >= 0 ||
      ents.seat[c.ent] !== 0 || (ents.mflags[c.ent]! & MF_DOWN) || records.byPid.get(c.pid)?.out) return RESULT_DENIED;
    if (!this.register(e)) return RESULT_INVALID;
    const pid = ents.pid[e]!, host = this.hosts.get(pid)!;
    const car = records.byPid.get(pid);
    if (!car) return RESULT_INVALID;
    this.ctx.settleClaim(car);
    if (this.ctx.disabled?.(car)) {
      this.ctx.game.sendText(c, TEXT_NOTICE, "This vehicle is ball sick.");
      return RESULT_DENIED;
    }
    const state = this.state(e);
    if (isBoatVehicle(host.definition)) {
      const x = ents.x[c.ent]!, y = ents.y[c.ent]!, z = ents.z[c.ent]!;
      const reach = boatBoarding(host.definition, state, x, y, z, world.hf.waterTop(x, y, z), ents.mode[c.ent] === MODE_SWIM, this.footing(c.ent), this.board);
      if (reach !== BOARD_OK) return reach === BOARD_HIGH ? RESULT_TOO_HIGH : RESULT_FAR;
      const access = this.access(c.pid, pid, 0);
      if (access !== RESULT_OK) return access;
      // Every way aboard serves the whole crew. A second press must find a free passenger seat, not displace the pilot.
      for (const seat of host.definition.seats) {
        if (this.occupancy.occupant(pid, seat.id)) continue;
        const result = this.begin(c.pid, pid, seat.id, 'enter');
        if (result !== RESULT_BUSY) return result;
      }
      return RESULT_BUSY;
    }
    if (!host.definition.seats.length) return RESULT_INVALID;
    let nearest = host.definition.seats[0]!, best = Infinity;
    for (const seat of host.definition.seats) {
      const entry = [0, 0, 0]; vehiclePoint(state, seat.entry, entry);
      const d = Math.hypot(ents.x[c.ent]! - entry[0]!, ents.z[c.ent]! - entry[2]!);
      if (d < best) { best = d; nearest = seat; }
    }
    if (isSkateboard(host.definition)) best = Math.hypot(ents.x[c.ent]! - state.x, ents.z[c.ent]! - state.z);
    if (best > (isSkateboard(host.definition) ? BOARD_REACH : 2)) return RESULT_FAR;
    const occupant = this.occupancy.occupant(pid, nearest.id);
    if (c.led && (!nearest.driver || occupant || this.busy(e))) return RESULT_BUSY;
    if (isSkateboard(host.definition) && occupant) return RESULT_BUSY;
    if (!nearest.driver) {
      const access = this.access(c.pid, pid, 0);
      if (access !== RESULT_OK) return access;
      // Passenger benches may share one boarding door. Try the available seats at
      // that entrance in cabin order, including when another rider is boarding.
      for (const seat of host.definition.seats) {
        if (seat.driver || seat.door !== nearest.door || !seat.entry.every((n, i) => n === nearest.entry[i])) continue;
        if (this.occupancy.occupant(pid, seat.id)) continue;
        const result = this.begin(c.pid, pid, seat.id, 'enter');
        if (result !== RESULT_BUSY) return result;
      }
      return RESULT_BUSY;
    }
    // Refused before the door/landing sweeps, so a press on someone else's car costs nothing.
    const access = this.access(c.pid, pid, occupant);
    if (access !== RESULT_OK) return access;
    if (occupant && world.tick < (this.jackAfter.get(c.pid) ?? 0)) return RESULT_COOLDOWN;
    return this.begin(c.pid, pid, nearest.id, occupant ? 'carjack' : 'enter');
  }

  dismount(c: Client, fromUse = false): void {
    const move = this.finishes.get(c.pid)?.move;
    if (move === JACK_HAUL || move === JACKED_OUT) return;
    const pending = this.occupancy.pending(c.pid);
    if (pending && (pending.actor !== c.pid || pending.kind === 'exit')) return;
    // A press sent before the client saw its seat cannot start an exit.
    if (fromUse && pending?.kind !== 'carjack' &&
      (c.vehicleSeatSnapshot <= 0 || c.inputAcks[c.inputAt & c.inputs.mask]! < c.vehicleSeatSnapshot)) return;
    if (pending) {
      for (const effect of this.occupancy.cancel(c.pid, this.ctx.world.tick)) this.apply(effect);
      return;
    }
    const seat = this.occupancy.seatOf(c.pid);
    if (!seat) return;
    const result = this.begin(c.pid, seat.host, seat.seat, 'exit');
    if (result !== RESULT_OK) this.ctx.game.notify(c, result);
  }

  /**
   * Where a body of `radius` stands to take `seat`: at its door, outside the chassis for a survivor's capsule or a
   * civilian's, by the named door and seat anchors.
   */
  door(vehicle: number, seat: VehicleSeat, radius: number, out: number[]): void {
    const definition = this.ctx.world.reg.vehicle[this.ctx.world.ents.kind[vehicle]!]!;
    const state = this.state(vehicle);
    vehiclePoint(state, doorStand(definition, seat, radius, undefined, state), out);
  }

  /** For authored NPC setup/schedules: a real humanoid record takes a seat without a fake Client. */
  seatNpc(actor: number, vehicle: number, seat = 'driver'): number {
    const { world, records } = this.ctx, ents = world.ents;
    const rec = records.byPid.get(ents.pid[actor]!);
    const definition = world.reg.defs[ents.kind[actor]!];
    if (!rec || rec.keyHash !== null || definition?.type !== 'species' || definition.skeleton !== 'human' || !this.register(vehicle)) return RESULT_INVALID;
    return this.begin(rec.pid, ents.pid[vehicle]!, seat, 'enter');
  }

  jackNpc(thief: number, vehicle: number): number {
    const { world, records } = this.ctx, ents = world.ents;
    const rec = records.byPid.get(ents.pid[thief]!), kind = world.reg.defs[ents.kind[thief]!];
    const seat = world.reg.vehicle[ents.kind[vehicle]!]?.seats.find(s => s.driver);
    if (!rec || rec.keyHash !== null || kind?.type !== 'species' || kind.skeleton !== 'human' || !seat || ents.seat[thief] || !this.register(vehicle)) return RESULT_INVALID;
    if (world.tick < (this.jackAfter.get(rec.pid) ?? 0)) return RESULT_COOLDOWN;
    return this.begin(rec.pid, ents.pid[vehicle]!, seat.id, 'carjack');
  }

  /** A person who is not a survivor, seated, gets out by its door (Cast's driver at the end of a drive). */
  alightNpc(actor: number): number {
    const { world } = this.ctx, pid = world.ents.pid[actor]!;
    const place = this.occupancy.seatOf(pid);
    if (!place || (world.ents.flags[actor]! & F_PLAYER) !== 0) return RESULT_INVALID;
    return this.begin(pid, place.host, place.seat, 'exit');
  }

  /** Whether a body of `kind` set down on the ground at (x, z) would stand clear of the world, every body and every car. */
  roomFor(kind: number, x: number, z: number): boolean {
    const { world } = this.ctx, move = world.reg.move[kind];
    if (!move) return false;
    const y = groundUnder(world.hf, x, z, move.radius);
    return Number.isFinite(y) && this.seating.free({ x, y, z }, 0, [], 0, undefined, kind);
  }

  /** Whether `actor` is getting in or out of a seat now. */
  boardingNpc(actor: number): boolean {
    return !!this.occupancy.pending(this.ctx.world.ents.pid[actor]!);
  }

  /** Whether `actor` sits in a seat now (not getting in or out). */
  seatedNpc(actor: number): boolean {
    const pid = this.ctx.world.ents.pid[actor]!;
    return !!this.occupancy.seatOf(pid) && !this.occupancy.pending(pid);
  }

  /**
   * Keys for a vehicle this tick from the person at its wheel who is not a survivor, as a player's would come: steer
   * (moveX) and throttle (moveZ), -127 to 127, and buttons (BTN_JUMP the handbrake). Ignored unless such a one holds its
   * wheel; held for half a second, then the car stops.
   */
  drive(vehicle: number, moveX: number, moveZ: number, buttons: number): void {
    if (this.dozing[vehicle] !== 0) this.touchBody(vehicle);
    const last = this.npcDrive.get(vehicle), t = this.ctx.world.tick;
    if (last && last.x === moveX && last.z === moveZ && last.buttons === buttons) last.t = t;
    else this.npcDrive.set(vehicle, { x: moveX, z: moveZ, buttons, t, since: t });
  }

  /**
   * A rotorcraft flown by the person at its controls who is not a survivor: `pilot` gives its commands each tick, or null
   * takes the pilot's hands off (it comes down unpowered). Kept awake while flown.
   */
  fly(vehicle: number, pilot: ((b: Body) => HelicopterInput | null) | null): void {
    if (!pilot) return void this.pilots.delete(vehicle);
    if (this.dozing[vehicle] !== 0) this.touchBody(vehicle);
    this.pilots.set(vehicle, pilot);
  }

  /** The commands of the pilot flying `e` this tick: none unless one of the world's people holds its controls. */
  private flownBy(pid: number, e: number): ((b: Body) => HelicopterInput | null) | null {
    const pilot = this.pilots.get(e);
    if (!pilot) return null;
    const control = this.occupancy.control(pid), driver = control ? this.entity(control.actor) : -1;
    if (driver < 0 || (this.ctx.world.ents.flags[driver]! & F_PLAYER) !== 0) return null;
    return pilot;
  }

  private npcIntent(pid: number, e: number) {
    const i = this.npcDrive.get(e);
    if (!i) return null;
    const control = this.occupancy.control(pid), ents = this.ctx.world.ents;
    const driver = control ? this.entity(control.actor) : -1;
    if (this.ctx.world.tick - i.t > 15 || driver < 0 || (ents.flags[driver]! & F_PLAYER) !== 0) {
      this.npcDrive.delete(e);
      return null;
    }
    return i;
  }

  harmed(pid: number, damage = 0): void {
    if (damage > 0 && this.finishes.size) {
      const finish = this.finishes.get(pid), host = this.hosts.get(pid);
      if (host?.haulDoor) this.struckDuringHaul(host);
      if (finish?.move === JACKED_OUT && !finish.stumble) this.releaseDriver(pid, finish, this.hosts.get(finish.action.host), true);
      if (damage >= 15 && finish?.move === JACK_HAUL) this.settleHaul(pid);
    }
    const jack = this.jacks.get(pid);
    if (jack && this.occupancy.pending(pid)?.id === jack.id) {
      for (const effect of this.occupancy.cancel(pid, this.ctx.world.tick, 'harmed')) this.apply(effect);
    }
  }

  /** Falls and ongoing health loss can reach the thief without a combat hit. */
  checkJackHealth(rec: EntityRecord): void {
    const jack = this.jacks.get(rec.pid);
    if (!jack || !rec.vitals) return;
    const health = rec.vitals.at(V_HEALTH, this.ctx.world.tick);
    if (health < jack.health) this.harmed(rec.pid);
    jack.health = health;
  }

  private word(e: number, word: number): void {
    const { world } = this.ctx, ents = world.ents;
    if (!word) this.ctx.game.replication.seatOrigin(e, -1);
    ents.react[e] = word;
    ents.reactTicks[e] = reactFrames(word);
    world.history.reacted(e);
    const c = this.client(ents.pid[e]!);
    if (c) c.ownDirty = true;
  }

  private startPull(action: Readonly<OccupancyAction>, host: HostSeat, seat: VehicleSeat, slot: number, ticks: number): void {
    const { world } = this.ctx, ents = world.ents;
    const thief = ents.resolve(action.actorHandle), driver = ents.resolve(action.victimHandle);
    const state = this.state(host.entity), stand = [0, 0, 0], delta = [0, 0, 0];
    this.door(host.entity, seat, .4, stand);
    vehicleRotation(state, this.seatRotation);
    quatUnrotate(this.seatRotation, 0, ents.x[thief]! - stand[0]!, ents.y[thief]! - stand[1]!, ents.z[thief]! - stand[2]!, delta, 0);
    const approach = [0, 0, 0];
    quatUnrotate(this.seatRotation, 0, ents.x[thief]! - state.x, ents.y[thief]! - state.y, ents.z[thief]! - state.z, approach, 0);
    this.jacks.get(action.actor)!.approach = approach;
    const recoil = seatRecoil(ents.react[driver]!, world.tick);
    this.ctx.game.replication.seatOrigin(thief, host.entity);
    this.ctx.game.replication.seatOrigin(driver, host.entity);
    this.onSeatMove?.(thief);
    this.onSeatMove?.(driver);
    this.finishes.delete(action.victim);
    host.doorBody = action.actorHandle;
    ents.act[thief] = ACT_NONE; ents.actTicks[thief] = 0;
    ents.setSeat(thief, host.entity, DOOR_SLOT + slot);
    if ((ents.flags[thief]! & F_PLAYER) === 0) ents.driven[thief] = 3;
    const c = this.client(action.actor);
    if (c) { c.vehicleSeatSnapshot = -1; c.open = 0; }
    this.word(thief, packSeatMove(JACK_WIND, world.tick, ticks, delta[0], delta[2]));
    this.word(driver, packJackHeld(world.tick, ticks, recoil));
    this.pin(thief, host.entity, seat);
    this.pin(driver, host.entity, seat);
  }

  private cancelPull(action: Readonly<OccupancyAction>): void {
    const { world } = this.ctx, ents = world.ents, host = this.hosts.get(action.host);
    const thief = ents.resolve(action.actorHandle), driver = ents.resolve(action.victimHandle);
    const seat = host?.definition.seats.find(s => s.id === action.seat);
    if (host?.doorBody === action.actorHandle) delete host.doorBody;
    if (thief >= 0 && atDoor(ents.seatSlot[thief]!) && ents.seat[thief]! > 0 && makeHandle(ents.seat[thief]! - 1, ents.seatGen[thief]!) === action.hostHandle) {
      const x = ents.x[thief]!, y = ents.y[thief]!, z = ents.z[thief]!, wind = ents.react[thief]!;
      const stand = [x, y, z], rec = this.ctx.records.byPid.get(action.actor);
      const live = host && seat && ents.resolve(action.hostHandle) === host.entity;
      if (live) this.door(host.entity, seat, .4, stand);
      ents.setSeat(thief, -1); ents.driven[thief] = 0; ents.stance[thief] = STANCE_STAND;
      if (seatMoveOf(wind) === JACK_WIND) this.word(thief, 0);
      ents.setPosition(thief, x, stand[1]!, z);
      ents.vx[thief] = ents.vy[thief] = ents.vz[thief] = 0;
      world.history.seatExit(thief);
      if (live && rec && !rec.dead && !rec.out && !(ents.mflags[thief]! & (MF_DOWN | MF_OUT)) && seatMoveOf(wind) === JACK_WIND) {
        const side = Math.sign(seat.entry[0]), yaw = this.state(host.entity).yaw;
        const phase = seatMovePhase(wind, world.tick, host.definition.doors[seat.door!]!.openTicks);
        if (rec.keyHash === null) {
          const facing = Math.round(yaw * 65536 / TAU - side * 16384) & 65535;
          ents.yaw[thief] = this.ctx.creatures.mind.look[thief] = facing;
        }
        this.onJackShake?.(thief, side * detCos(yaw), -side * detSin(yaw), doorRecoil(phase, side, yaw, stand[1]! - y));
      }
      ents.pose(thief, world.tick);
    }
    if (driver >= 0 && seatMoveOf(ents.react[driver]!) === JACK_HELD) {
      if (seat && ents.seat[driver]! > 0 && makeHandle(ents.seat[driver]! - 1, ents.seatGen[driver]!) === action.hostHandle && !this.ctx.records.byPid.get(action.victim)?.out) {
        const recoil = seatRecoil(ents.react[driver]!, world.tick);
        this.word(driver, packSeatMove(JACK_FREE, world.tick, 8, recoil));
        this.finishes.set(action.victim, { action, seat, move: JACK_FREE, until: world.tick + 8 });
      } else this.word(driver, 0);
    }
  }

  private pinDoor(host: HostSeat): void {
    const ents = this.ctx.world.ents, e = ents.resolve(host.doorBody!);
    if (e < 0 || ents.seat[e] !== host.entity + 1 || ents.seatGen[e] !== ents.gen[host.entity] || !atDoor(ents.seatSlot[e]!)) {
      delete host.doorBody;
      return;
    }
    const seat = host.definition.seats[seatIndexOf(ents.seatSlot[e]!)];
    if (seat) {
      const frame = this.pin(e, host.entity, seat);
      if (host.haulDoor && host.haulDoor.action.victimHandle === host.doorBody) host.haulDoor.pinned = frame;
    }
  }

  /** A hit on the car affects both bodies. A hit on a body affects that body alone. */
  private struckDuringHaul(host: HostSeat): void {
    const action = host.haulDoor?.action;
    if (!action) return;
    this.settleHaul(action.actor);
    const exit = this.finishes.get(action.victim);
    if (exit?.move === JACKED_OUT && !exit.stumble) this.releaseDriver(action.victim, exit, host, true);
  }

  private settleHaul(pid: number): void {
    const finish = this.finishes.get(pid);
    if (finish?.move !== JACK_HAUL) return;
    const { world } = this.ctx, e = world.ents.resolve(finish.action.actorHandle);
    if (e < 0 || finish.until - world.tick <= JACK_SETTLE_TICKS) return;
    const age = world.tick - finish.action.dueAt;
    this.word(e, packJackSettle(world.tick, age));
    finish.until = world.tick + JACK_SETTLE_TICKS;
  }

  /** Only an active haul watches the chassis. Small settling motions leave the hands in place. */
  private haulMoved(host: HostSeat): boolean {
    const from = host.haulDoor!.committed, e = host.entity, ents = this.ctx.world.ents, v = ents.vrow[e]!;
    const alignment = ents.vehicleQx[v]! * from.qx! + ents.vehicleQy[v]! * from.qy! +
      ents.vehicleQz[v]! * from.qz! + ents.vehicleQw[v]! * from.qw!;
    return Math.hypot(ents.x[e]! - from.x, ents.z[e]! - from.z, ents.y[e]! - from.y) > .08 ||
      Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!) > .25 || Math.abs(alignment) < .99985 ||
      Math.hypot(ents.vehicleYawRate[v]!, ents.vehiclePitchRate[v]!, ents.vehicleRollRate[v]!) > .12;
  }

  private wayOut(finish: Finish, host: HostSeat): boolean {
    const { world } = this.ctx, ents = world.ents, action = finish.action, car = host.entity;
    const door = finish.seat.door!, v = ents.vrow[car]!;
    if (!missingDoor(host.definition, door, ents.vehicleMissingPanels[v]!) && vehicleDoor(ents.vehicleDoors[v]!, door) < .12) return false;
    const end = finish.landing!, driver = ents.resolve(action.victimHandle), move = world.reg.move[ents.kind[driver]!]!;
    let check = finish.exitCheck;
    if (!check || check.reg !== world.reg || check.terrain !== world.hf.changes.length ||
        check.state.x !== ents.x[car] || check.state.y !== ents.y[car] || check.state.z !== ents.z[car] ||
        check.state.qx !== ents.vehicleQx[v] || check.state.qy !== ents.vehicleQy[v] || check.state.qz !== ents.vehicleQz[v] || check.state.qw !== ents.vehicleQw[v]) {
      const state = this.state(car), route = jackRoute(host.definition, finish.seat, state);
      finish.exitCheck = check = { reg: world.reg, state, terrain: world.hf.changes.length, route, inputs: [] };
    }
    if (this.exitUnchanged(check, action, car, driver, end, move.radius, move.height)) return true;
    return this.jackRouteClear(check.route, end, action, move);
  }

  /** Only the nine ticks at a door use this record of the last clear sweep. */
  private exitUnchanged(check: ExitCheck, action: Readonly<OccupancyAction>, car: number, driver: number, end: Point, radius: number, height: number): boolean {
    const { world, records } = this.ctx, ents = world.ents, { reg } = check, { caught, sill, release } = check.route;
    if (world.shells?.rows) {
      const reach = Math.max(Math.hypot(sill.x - caught.x, sill.y - caught.y, sill.z - caught.z),
        Math.hypot(release.x - caught.x, release.y - caught.y, release.z - caught.z),
        Math.hypot(end.x - caught.x, end.y - caught.y, end.z - caught.z),
        Math.hypot(ents.x[driver]! - caught.x, ents.y[driver]! - caught.y, ents.z[driver]! - caught.z)) + height + radius + 1;
      if (world.shells.gather(caught.x, caught.y, caught.z, reach, world.tick, ents.team[driver]!, world.standingOf?.(driver) ?? null)) {
        check.inputs.length = 0;
        return false;
      }
    }
    const inputs = this.exitInputs;
    inputs.length = 0;
    inputs.push(world.structs.shapes, world.nodes?.shapes ?? 0);
    const pad = radius * CAPSULE_EXTENT;
    const x0 = Math.min(caught.x, sill.x, release.x, end.x) - pad, x1 = Math.max(caught.x, sill.x, release.x, end.x) + pad;
    const z0 = Math.min(caught.z, sill.z, release.z, end.z) - pad, z1 = Math.max(caught.z, sill.z, release.z, end.z) + pad;
    const reach = this.seating.reach, cols = world.dims.chunksX;
    const cx0 = Math.max(0, Math.floor((x0 - reach) / CHUNK_SIZE)), cx1 = Math.min(cols - 1, Math.floor((x1 + reach) / CHUNK_SIZE));
    const cz0 = Math.max(0, Math.floor((z0 - reach) / CHUNK_SIZE)), cz1 = Math.min(world.dims.chunksZ - 1, Math.floor((z1 + reach) / CHUNK_SIZE));
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) for (let e = ents.chunkHead[cz * cols + cx]!; e >= 0; e = ents.next[e]!) {
      if (e === driver) continue;
      const kind = ents.kind[e]!, vehicle = reg.vehicle[kind], x = ents.x[e]!, z = ents.z[e]!;
      const r = vehicle ? seatObstacleRadius(vehicle) : reg.bodyRadius[kind]!;
      if (x < x0 - r || x > x1 + r || z < z0 - r || z > z1 + r) continue;
      const pid = ents.pid[e]!;
      if (!pid || records.entOf.get(pid) !== e || (ents.flags[e]! & F_ALIVE) === 0) continue;
      if (pid === action.actor && (Math.abs(x - end.x) > r + pad || Math.abs(z - end.z) > r + pad)) continue;
      const aboard = ents.seat[e] === car + 1;
      if (aboard && (x < Math.min(release.x, end.x) - pad - r || x > Math.max(release.x, end.x) + pad + r ||
          z < Math.min(release.z, end.z) - pad - r || z > Math.max(release.z, end.z) + pad + r)) continue;
      inputs.push(e, kind, x, ents.y[e]!, z, Number(aboard));
      if (vehicle) {
        const v = ents.vrow[e]!;
        inputs.push(ents.vehicleYaw[v]!, ents.vehiclePitch[v]!, ents.vehicleRoll[v]!, ents.vehicleQx[v]!, ents.vehicleQy[v]!,
          ents.vehicleQz[v]!, ents.vehicleQw[v]!, ents.steering[v]!);
      }
    }
    if (inputs.length === check.inputs.length && inputs.every((value, i) => value === check.inputs[i])) return true;
    this.exitInputs = check.inputs;
    check.inputs = inputs;
    return false;
  }

  private releaseDriver(pid: number, finish: Finish, host: HostSeat | undefined, interrupted: boolean): void {
    const { world, records } = this.ctx, ents = world.ents, { action, seat } = finish;
    const e = ents.resolve(action.victimHandle), rec = records.byPid.get(pid);
    this.finishes.delete(pid);
    if (host?.doorBody === action.victimHandle) delete host.doorBody;
    if (e < 0 || !rec || seatMoveOf(ents.react[e]!) !== JACKED_OUT) return;
    const attached = host && ents.resolve(action.hostHandle) === host.entity && ents.seat[e] === host.entity + 1 && ents.seatGen[e] === ents.gen[host.entity];
    const word = ents.react[e]!, moved = attached && host.haulDoor && this.haulMoved(host);
    const frame = attached ? (moved ? host.haulDoor!.pinned : this.state(host.entity)) : null;
    if (frame && host) {
      this.poseOn(e, host.entity, seat, frame);
      ents.setPosition(e, this.seatOrigin[0]!, this.seatOrigin[1]!, this.seatOrigin[2]!);
    }
    ents.setSeat(e, -1); ents.driven[e] = 0; ents.stance[e] = STANCE_STAND;
    this.word(e, 0);
    world.history.seatExit(e);
    ents.pose(e, world.tick);
    records.dirty.add(pid);
    if (!host || !frame || rec.out || rec.dead) return;
    const launch = [0, 0, 0];
    if (interrupted) {
      const older = [0, 0, 0], now = [0, 0, 0];
      seatMovePlace(host.definition, seat, word, world.tick - 1, older, frame);
      seatMovePlace(host.definition, seat, word, world.tick, now, frame);
      const dx = (now[0]! - older[0]!) * TICK_RATE, dy = (now[1]! - older[1]!) * TICK_RATE, dz = (now[2]! - older[2]!) * TICK_RATE;
      const scale = Math.min(1, 2.8 / (Math.hypot(dx, dy, dz) || 1));
      quatRotate(this.seatRotation, 0, dx * scale, dy * scale, dz * scale, launch, 0);
    } else {
      const end = finish.landing!, x = end.x - ents.x[e]!, z = end.z - ents.z[e]!;
      // The driver carries the release speed for about a third of a second before settling on level ground.
      const scale = Math.min(1 / .34, 2.8 / (Math.hypot(x, z) || 1));
      launch[0] = x * scale; launch[2] = z * scale;
    }
    const car = host.entity;
    ents.vx[e] = launch[0]! + ents.vx[car]!; ents.vy[e] = launch[1]! + ents.vy[car]!; ents.vz[e] = launch[2]! + ents.vz[car]!;
    if (!this.onJackOut?.(e, action.actor, this.solved, this.seatRotation)) {
      if (!(ents.flags[e]! & F_PLAYER)) ents.driven[e] = 3;
      finish.stumble = { x: ents.x[e]!, y: ents.y[e]!, z: ents.z[e]! };
      finish.until = world.tick + 20;
      this.finishes.set(pid, finish);
    }
  }

  private finishMoves(): void {
    const { world, records, creatures } = this.ctx, ents = world.ents;
    for (const [pid, finish] of this.finishes) {
      const { action, until, move, landing } = finish;
      const e = ents.resolve(move === JACK_HAUL ? action.actorHandle : action.victimHandle), rec = records.byPid.get(pid);
      const host = this.hosts.get(action.host);
      if (e < 0 || !rec || rec.dead) {
        if (host?.doorBody === action.victimHandle && move === JACKED_OUT) delete host.doorBody;
        if (e >= 0 && atDoor(ents.seatSlot[e]!) && seatMoveOf(ents.react[e]!) === move) {
          ents.setSeat(e, -1); ents.driven[e] = 0; this.word(e, 0);
        }
        this.finishes.delete(pid);
        continue;
      }
      if (finish.stumble && landing) {
        const civilian = (ents.flags[e]! & F_PLAYER) === 0;
        const free = ents.seat[e] === 0 && !rec.out && !(ents.mflags[e]! & MF_DOWN);
        const at = { x: ents.x[e]!, y: ents.y[e]!, z: ents.z[e]! };
        const start = finish.stumble, t = Math.min(1, 1 - (until - world.tick) / 20);
        const next = { x: start.x + (landing.x - start.x) * t, y: start.y + (landing.y - start.y) * t, z: start.z + (landing.z - start.z) * t };
        if (free && this.seating.corridor(at, next, pid, [pid, action.actor])) {
          ents.setPosition(e, next.x, next.y, next.z);
          ents.vx[e] = ents.vy[e] = ents.vz[e] = 0;
          if (world.tick < until) continue;
        }
        if (civilian && ents.seat[e] === 0 && ents.driven[e] === 3) {
          ents.driven[e] = 0;
          if (free) creatures.provoke(e, start.x, start.z, ents.resolve(action.actorHandle));
        }
        this.finishes.delete(pid);
        continue;
      }
      const attached = host && ents.resolve(action.hostHandle) === host.entity && ents.seat[e] === host.entity + 1 && ents.seatGen[e] === ents.gen[host.entity];
      if (move === JACKED_OUT && attached) {
        const disturbed = !!host.haulDoor && this.haulMoved(host) || !this.wayOut(finish, host);
        if (disturbed || world.tick >= until) this.releaseDriver(pid, finish, host, disturbed);
        continue;
      }
      if (move === JACK_HAUL && attached && host.haulDoor && this.haulMoved(host)) this.settleHaul(pid);
      if (attached && world.tick < finish.until) continue;
      this.finishes.delete(pid);
      if (seatMoveOf(ents.react[e]!) === move) {
        if (move === JACKED_OUT) { ents.setSeat(e, -1); ents.driven[e] = 0; world.history.seatExit(e); }
        this.word(e, 0);
      }
    }
  }

  private checkJacks(): void {
    const { world, records } = this.ctx, ents = world.ents;
    for (const [pid, jack] of this.jacks) {
      const action = this.occupancy.pending(pid);
      if (action?.id !== jack.id) {
        this.jacks.delete(pid);
        continue;
      }
      const e = ents.resolve(action.hostHandle);
      if (e >= 0 && Math.hypot(ents.x[e]! - jack.x, ents.y[e]! - jack.y, ents.z[e]! - jack.z) > jack.slip) {
        for (const effect of this.occupancy.cancel(pid, world.tick, 'rolled')) this.apply(effect);
        continue;
      }
      if (jack.posed && action.dueAt - action.startedAt > 126 && world.tick - action.startedAt >= 126) {
        const actor = ents.resolve(action.actorHandle), driver = ents.resolve(action.victimHandle);
        if (actor >= 0 && seatMoveOf(ents.react[actor]!) === JACK_WIND && reactFrames(ents.react[actor]!) > 0) {
          this.word(actor, packSeatMove(JACK_WIND, world.tick, 0));
          if (driver >= 0 && seatMoveOf(ents.react[driver]!) === JACK_HELD) this.word(driver, packJackHeld(world.tick, action.dueAt - action.startedAt, 1, true));
        }
      }
      const thief = records.byPid.get(pid);
      if (thief) this.checkJackHealth(thief);
    }
  }

  /** Commits seat transitions before the real player-input loop can drive any body. */
  beforeStep(): void {
    const { world, game } = this.ctx, ents = world.ents;
    this.applyCollisionPairs();
    this.ground();
    const active = this.active;
    for (this.cursor = 0; this.cursor < active.length; this.cursor++) {
      const host = active[this.cursor]!, pid = host.pid;
      // Destroyed, removed or recycled: nobody may stay seated in a slot that is no longer this car.
      if (this.entity(pid) !== host.entity || makeHandle(host.entity, ents.gen[host.entity]!) !== host.handle) { this.evict(pid); continue; }
      this.observeHealth(host);
      // One that left its pose last tick may be turning where it stands, beside sleepers: they are met awake.
      if (this.asleepCount > 0 && host.movedAt >= world.tick - 1 && this.nearAsleep[ents.chunk[host.entity]!] !== 0) this.stir(ents.chunk[host.entity]!);
    }
    this.cursor = -1;
    for (const [pid] of this.scopes) {
      const rec = this.ctx.records.byPid.get(pid), e = this.entity(pid);
      if (!rec || rec.dead || e < 0) {
        for (const effect of this.occupancy.invalidateActor(pid, world.tick)) this.apply(effect);
        continue;
      }
      // One knocked out falls from a seat as a rider falls from a mount: it lies beside the car (server/riding.ts).
      if (rec.out) {
        for (const effect of this.occupancy.cancel(pid, world.tick, 'unconscious')) this.apply(effect);
        if (this.occupancy.seatOf(pid)) this.standDown(pid);
        continue;
      }
      const c = this.client(pid);
      if (c) this.scope(pid);
      const place = this.occupancy.seatOf(pid);
      if (place && !this.occupancy.pending(pid) && (c?.closed || this.access(pid, place.host, 0) !== RESULT_OK)) {
        // Retry quietly while moving or obstructed; a revoked seat cannot generate
        // a refusal notification on every server tick.
        this.begin(pid, place.host, place.seat, 'exit');
      }
    }
    if (this.jacks.size) this.checkJacks();
    for (const effect of this.occupancy.step(world.tick)) this.apply(effect);
    if (this.finishes.size) this.finishMoves();
    // Scopes exist only while an actor is seated or has a pending action, so the table and the
    // per-tick work over it stay proportional to vehicle use, not to everyone who ever used one.
    const pids = this.walkPids;
    pids.length = 0;
    for (const pid of this.scopes.keys()) pids.push(pid);
    for (let i = 0, n = pids.length; i < n; i++) {
      const pid = pids[i]!;
      if (!this.occupancy.idle(pid)) continue;
      const e = this.entity(pid);
      if (e >= 0 && (ents.flags[e]! & F_PLAYER) === 0 && ents.driven[e] === 3 && !atDoor(ents.seatSlot[e]!)) ents.driven[e] = 0;
      this.occupancy.retireActor(pid, world.tick);
      this.scopes.delete(pid);
    }
    // Readiness can suspend control without removing a living occupant. Reconcile both
    // directions, so recovering from a bola/knockout does not strand a valid driver.
    for (const c of game.clients) {
      if (!c) continue;
      const place = this.occupancy.seatOf(c.pid), host = place ? this.hosts.get(place.host) : undefined;
      const control = host ? this.occupancy.control(place!.host) : null;
      const ready = c.active && !c.closed && c.state === SESSION_ALIVE && c.ent >= 0 && control?.actor === c.pid;
      if (c.drive >= 0 && world.reg.vehicle[ents.kind[c.drive]!] && (!ready || c.drive !== host?.entity || c.driveGen !== ents.gen[c.drive])) game.release(c);
      if (ready && c.drive < 0 && host) game.take(c, host.entity);
    }
    for (let i = 0; i < active.length; i++) {
      const host = active[i]!;
      if (makeHandle(host.entity, ents.gen[host.entity]!) === host.handle) this.contacts?.capture(host.entity);
    }
    this.capturedAt = world.tick;
  }

  /** The ground itself changed somewhere, which is rare and is not said where: every sleeper wakes to take its heartbeats again. */
  private ground(): void {
    const changes = this.ctx.world.hf.changes.length;
    if (changes === this.terrainSeen) return;
    this.terrainSeen = changes;
    if (this.asleepCount > 0) for (const host of this.hosts.values()) if (host.asleep) this.touch(host);
  }

  /** After player bodies move, before combat/history. Unpiloted cars brake and creature AI
   * is suppressed while vehicle/seat authority owns those real entities.
   */
  step(): void {
    const { world, game } = this.ctx, ents = world.ents;
    // Asked again here, so ground changed by this tick's commands is under the heartbeats of this tick.
    this.ground();
    // A scheduled civilian performing a seat action stays at its validated door.
    // Existing creature AI resumes if the action cancels or the occupant is displaced.
    for (const pid of this.scopes.keys()) {
      const e = this.entity(pid);
      if (e < 0 || (ents.flags[e]! & F_PLAYER) !== 0) continue;
      if (this.occupancy.pending(pid) || this.occupancy.seatOf(pid)) {
        ents.driven[e] = 3;
        if (!this.occupancy.seatOf(pid)) ents.vx[e] = ents.vy[e] = ents.vz[e] = 0;
      } else if (ents.driven[e] === 3) ents.driven[e] = 0;
    }
    this.opening.clear();
    // Doors held open by their own occupants, while each still sits in a seat by that door.
    for (const [hostPid, byActor] of this.held) {
      for (const [actor, door] of byActor) {
        if (this.occupancy.seatOf(actor)?.host !== hostPid) byActor.delete(actor);
        else this.opening.set(hostPid, (this.opening.get(hostPid) ?? 0) | (1 << door));
      }
      if (byActor.size === 0) this.held.delete(hostPid);
    }
    for (const actor of this.scopes.keys()) {
      const action = this.occupancy.pending(actor), host = action ? this.hosts.get(action.host) : undefined;
      const door = host?.definition.seats.find(seat => seat.id === action!.seat)?.door;
      if (door !== undefined) this.opening.set(action!.host, (this.opening.get(action!.host) ?? 0) | (1 << door));
    }
    // Doors another system holds open: a drone rack's panels and legs, a carrier's clamps (server/air-support.ts).
    if (this.doorsHeld) for (const [pid, mask] of this.doorsHeld()) this.opening.set(pid, (this.opening.get(pid) ?? 0) | mask);
    this.drivers.clear();
    for (const c of game.clients) {
      if (!c?.active) continue;
      if (c.drive >= 0) this.drivers.add(c.drive);
      const cargoDoor = c.open ? this.hosts.get(c.open)?.definition.cargoDoor : undefined;
      if (cargoDoor !== undefined) this.opening.set(c.open, (this.opening.get(c.open) ?? 0) | (1 << cargoDoor));
    }
    const active = this.active;
    for (this.cursor = 0; this.cursor < active.length; this.cursor++) {
      const host = active[this.cursor]!, pid = host.pid;
      const e = this.entity(pid);
      if (e !== host.entity || makeHandle(e, ents.gen[e]!) !== host.handle) continue;
      // A car nobody drives stops on its handbrake, and once at rest is looked at again only once a REST_TICKS, each on
      // its own tick of them, to see whether the ground under it went.
      const driven = this.drivers.has(e);
      // Catch the car on its brake as the shove dies out, before gravity rolls it back downhill.
      const pushed = this.recoveryCoasting(e);
      if (!pushed) this.pushes.delete(pid);
      const resting = this.resting(e);
      // One of the world's people at the wheel drives it with keys as a player's (Cast); otherwise it rests on its brake.
      let npc = driven ? null : this.npcIntent(pid, e);
      // A stopped driver waiting on the brake can use the parked heartbeat until the next input.
      if (npc && !pushed && !npc.z && npc.buttons === BTN_JUMP && isWheelVehicle(host.definition) &&
        (!npc.x || world.tick - npc.since >= REST_TICKS) &&
        (resting || (still(ents.vx[e]!) && still(ents.vz[e]!) && (ents.flags[e]! & F_GROUNDED)))) npc = null;
      const pilot = driven || !isRotorVehicle(host.definition) ? null : this.flownBy(pid, e);
      // Whether it has nothing to do this tick: at rest on its brake, and below with its doors shut and nobody in it.
      let idle = !driven && !npc && !pilot && resting && !pushed;
      if (driven) host.movedAt = world.tick;
      // A trailer on a fifth wheel is stepped with its tractor.
      const towed = (this.towedBy?.(e) ?? -1) >= 0 || (this.external?.(e) ?? false);
      if (!driven && !towed && (npc || pilot || !resting || (world.tick + e) % REST_TICKS === 0)) {
        ents.loadBody(e, this.body);
        const b = this.body, x = b.x, y = b.y, z = b.z, qx = b.vehicleQx, qy = b.vehicleQy, qz = b.vehicleQz, qw = b.vehicleQw, steering = b.steering;
        // Nobody steers it, but its team and everyone in it are still held to the shells.
        world.fields = this.fieldsFor?.(e, b) ?? null;
        this.stepped++;
        const beat = resting && !pushed && !npc && !pilot ? (host.beat ??= new RestingBeat()) : null;
        if (beat?.holds(world, this.body)) this.restingKept++;
        else {
          beat?.begin(this.body);
          const flown = isRotorVehicle(host.definition) ? pilot?.(this.body) ?? this.autopilot?.(e, this.body) ?? null : null;
          if (flown) { stepRotorBody(world, this.body, flown, host.definition as RotorVehicleDefinition); this.autopiloted?.(e, this.body); }
          else if (npc) {
            if (!this.pairStep?.(e, this.body, npc.x, npc.z, npc.buttons, host.definition, true)) (this.ctx.vehicleStep ?? stepVehicleBody)(world, this.body, npc.x, npc.z, npc.buttons, host.definition, TICK_DT, this.body.yaw, true);
          } else {
            const brake = isWheelVehicle(host.definition) && !pushed ? BTN_JUMP : 0;
            if (!this.pairStep?.(e, this.body, 0, 0, brake, host.definition, false)) {
              (this.ctx.vehicleStep ?? stepVehicleBody)(world, this.body, 0, 0, brake, host.definition, TICK_DT, this.body.yaw, false);
              if (brake && vehicleStep.blocked) this.settleTraffic(host, b);
            }
          }
          beat?.end(world, this.body);
        }
        world.fields = null;
        if (beat?.kept) host.beatAt = world.tick;
        else idle = false;
        ents.storeBody(e, this.body);
        // The pose contacts go by (VehicleContacts.posed): one at rest keeps it through a heartbeat's hair of movement.
        const off = this.resting(e) ? STILL : 0;
        if (Math.abs(b.x - x) > off || Math.abs(b.y - y) > off || Math.abs(b.z - z) > off || Math.abs(b.vehicleQx - qx) > off || Math.abs(b.vehicleQy - qy) > off ||
          Math.abs(b.vehicleQz - qz) > off || Math.abs(b.vehicleQw - qw) > off || b.steering !== steering) host.movedAt = world.tick;
        this.impact(e);
        ents.pose(e, world.tick);
      } else if (!driven && ents.vehicleDoors[ents.vrow[e]!] === 0 && !this.opening.has(pid) && !this.occupied(pid, host) && !this.impacts.has(pid)) {
        if (idle) this.rested(host);
        else host.busyAt = world.tick;
        continue;
      }
      if (ents.vehicleDoors[ents.vrow[e]!] !== 0 || this.opening.has(pid) || this.impacts.has(pid) || this.occupied(pid, host)) idle = false;
      if (!this.applyImpact(host)) continue;
      this.note(host);
      this.save(e);
      // A seat's door swings open while someone is getting in or out by it, and shut after.
      if (host.haulDoor) {
        if (world.tick > host.haulDoor.until && !this.finishes.has(host.haulDoor.action.actor)) delete host.haulDoor;
        else if (this.haulMoved(host)) this.struckDuringHaul(host);
      }
      const opening = (this.opening.get(pid) ?? 0) | (host.haulDoor && world.tick <= host.haulDoor.until ? 1 << host.haulDoor.door : 0);
      let doors = ents.vehicleDoors[ents.vrow[e]!]!;
      for (let d = 0; d < host.definition.doors.length; d++) {
        if (missingDoor(host.definition, d, ents.vehicleMissingPanels[ents.vrow[e]!]!)) continue;
        const door = host.definition.doors[d]!, was = vehicleDoor(doors, d);
        doors = withVehicleDoor(doors, d, (opening & (1 << d)) !== 0 ? Math.min(1, was + 1 / door.openTicks) : Math.max(0, was - 1 / door.closeTicks));
      }
      ents.vehicleDoors[ents.vrow[e]!] = doors;
      if (doors !== 0) this.doorStrikes(pid, e, host.definition);
      for (let slot = 0; slot < host.definition.seats.length; slot++) {
        const seat = host.definition.seats[slot]!, actor = this.occupancy.occupant(pid, seat.id);
        const ae = this.entity(actor);
        if (!actor || ae < 0 || makeHandle(ae, ents.gen[ae]!) !== this.occupancy.occupantHandle(pid, seat.id)) continue;
        ents.setSeat(ae, e, slot + 1);
        if ((ents.flags[ae]! & F_PLAYER) === 0) ents.driven[ae] = 3;
        this.pin(ae, e, seat);
      }
      if (host.doorBody !== undefined) this.pinDoor(host);
      if (idle) this.rested(host);
      else host.busyAt = world.tick;
    }
    this.cursor = -1;
  }

  /**
   * VEHICLE_DOOR: the occupant `actor` swings the door of its seat open, or shut again. Any seat with a door may; the door
   * stays open while it sits there, whatever the car does.
   */
  toggleDoor(actor: number): boolean {
    const place = this.occupancy.seatOf(actor), host = place ? this.hosts.get(place.host) : undefined;
    const door = host?.definition.seats.find((seat) => seat.id === place!.seat)?.door;
    if (!place || !host || door === undefined) return false;
    const ents = this.ctx.world.ents;
    if (missingDoor(host.definition, door, ents.vehicleMissingPanels[ents.vrow[host.entity]!]!)) return false;
    let byActor = this.held.get(place.host);
    if (byActor?.has(actor)) {
      byActor.delete(actor);
      if (byActor.size === 0) this.held.delete(place.host);
    } else {
      if (!byActor) this.held.set(place.host, (byActor = new Map()));
      byActor.set(actor, door);
    }
    return true;
  }

  /**
   * A door standing open on vehicle `e` going DOOR_STRIKE_SPEED or more strikes each body standing where it swings, just
   * outside its seat's door: once a second each, and the door is knocked shut by the blow.
   */
  private doorStrikes(hostPid: number, e: number, def: VehicleDefinition): void {
    const { world } = this.ctx, ents = world.ents, reg = world.reg;
    const speed = Math.hypot(ents.vx[e]!, ents.vz[e]!);
    if (speed < DOOR_STRIKE_SPEED) return;
    const at = this.doorAt, dims = world.dims;
    for (const seat of def.seats) {
      const d = seat.door;
      if (d === undefined || vehicleDoor(ents.vehicleDoors[ents.vrow[e]!]!, d) < DOOR_STRIKE_OPEN) continue;
      this.door(e, seat, 0, at);
      // Out from the car's middle to the door, level: the way the door stands open, and the way it throws what it strikes.
      let nx = at[0]! - ents.x[e]!, nz = at[2]! - ents.z[e]!;
      const nl = Math.hypot(nx, nz);
      if (!(nl > 1e-6)) continue;
      nx /= nl; nz /= nl;
      const px = at[0]! + nx * DOOR_SWING, pz = at[2]! + nz * DOOR_SWING, py = ents.y[e]!;
      const cx0 = Math.max(0, Math.floor((px - 2) / CHUNK_SIZE)), cx1 = Math.min(dims.chunksX - 1, Math.floor((px + 2) / CHUNK_SIZE));
      const cz0 = Math.max(0, Math.floor((pz - 2) / CHUNK_SIZE)), cz1 = Math.min(dims.chunksZ - 1, Math.floor((pz + 2) / CHUNK_SIZE));
      let struck = false;
      for (let cz = cz0; cz <= cz1 && !struck; cz++) for (let cx = cx0; cx <= cx1 && !struck; cx++) {
        for (let j = ents.chunkHead[cz * dims.chunksX + cx]!; j >= 0 && !struck; j = ents.next[j]!) {
          const k = ents.kind[j]!, r = reg.bodyRadius[k]!;
          if (j === e || reg.vehicle[k] || !reg.move[k] || (ents.flags[j]! & (F_ALIVE | F_PROP)) !== F_ALIVE || ents.seat[j] !== 0) continue;
          if (ents.y[j]! + reg.bodyHeight[k]! < py - 0.5 || ents.y[j]! > py + DOOR_HEIGHT) continue;
          if (Math.hypot(ents.x[j]! - px, ents.z[j]! - pz) > DOOR_REACH + r) continue;
          const key = e * 1048576 + j;
          if (world.tick - (this.struckAt.get(key) ?? -TICK_RATE) < TICK_RATE) continue;
          this.struckAt.set(key, world.tick);
          if (this.struckAt.size > 4096) this.struckAt.clear();
          // Thrown out the way the door stands and on with the car, the lighter the farther.
          const share = DOOR_MASS / (DOOR_MASS + bodyMass(reg, k));
          ents.vx[j] = ents.vx[j]! + (ents.vx[e]! * 0.6 + nx * speed * DOOR_OUT) * share;
          ents.vz[j] = ents.vz[j]! + (ents.vz[e]! * 0.6 + nz * speed * DOOR_OUT) * share;
          ents.vy[j] = Math.max(ents.vy[j]!, speed * DOOR_UP * share);
          ents.flags[j] = ents.flags[j]! & ~F_GROUNDED;
          this.doorStruck++;
          const bx = ents.vx[e]! * 0.6 + nx * speed * DOOR_OUT, bz = ents.vz[e]! * 0.6 + nz * speed * DOOR_OUT, bl = Math.hypot(bx, bz);
          this.onDoorStrike?.(e, j, speed, bl > 0 ? bx / bl : nx, bl > 0 ? bz / bl : nz);
          struck = true;
        }
      }
      if (!struck) continue;
      // The blow knocks the door shut, and whoever held it open lets go.
      ents.vehicleDoors[ents.vrow[e]!] = withVehicleDoor(ents.vehicleDoors[ents.vrow[e]!]!, d, 0);
      const byActor = this.held.get(hostPid);
      if (byActor) for (const [actor, door] of byActor) if (door === d) byActor.delete(actor);
    }
  }
  private readonly doorAt = [0, 0, 0];

  private entity(pid: number): number { return this.seating.entity(pid); }
  private client(pid: number): Client | null {
    const clients = this.ctx.game.clients;
    for (let i = 0; i < clients.length; i++) {
      const c = clients[i];
      if (c && c.pid === pid && c.ent >= 0) return c;
    }
    return null;
  }
  private scope(pid: number): Scope {
    const connection = this.client(pid)?.conn ?? null;
    let scope = this.scopes.get(pid);
    // Epochs come from one process-wide counter, so a retired and re-created scope never reuses one.
    if (!scope) {
      scope = { epoch: ++this.epochs, request: 1, connection };
      this.scopes.set(pid, scope);
      for (const effect of this.occupancy.bindActor(pid, scope.epoch, this.ctx.world.tick)) this.apply(effect);
    } else if (scope.connection !== connection) {
      scope.connection = connection; scope.epoch = ++this.epochs; scope.request = 1;
      for (const effect of this.occupancy.bindActor(pid, scope.epoch, this.ctx.world.tick)) this.apply(effect);
    }
    return scope;
  }
  private begin(actor: number, host: number, seat: string, kind: 'enter' | 'exit' | 'carjack'): number {
    const vehicle = this.hosts.get(host);
    if (!vehicle) return RESULT_INVALID;
    const moving = this.finishes.size && this.finishes.get(actor);
    if (moving && moving.move !== JACK_FREE) return RESULT_BUSY;
    if (kind === 'carjack' && this.finishes.size && this.finishes.get(this.occupancy.occupant(host, seat))?.move === JACK_HAUL) return RESULT_BUSY;
    const scope = this.scope(actor);
    this.touch(vehicle);
    const { rules, world, records, game } = this.ctx;
    const boardExit = kind === 'exit' && isSkateboard(vehicle.definition);
    const { ents } = world, e = vehicle.entity;
    const brake = boardExit ? Math.min(127, Math.ceil(Math.hypot(ents.vx[e]!, ents.vz[e]!) / BOARD_BRAKE)) : 0;
    const ticks = boardExit ? BOARD_OFF_TICKS + brake : kind === 'carjack' ? Math.round(rules.num("CarjackSeconds") * TICK_RATE) : vehicle.definition.actionTicks;
    const result = this.occupancy.begin({ actor, actorEpoch: scope.epoch, requestId: scope.request++, host, seat, kind }, world.tick, ticks);
    if (result.ok) {
      if (boardExit && result.landing) {
        const state = this.state(e), v = ents.vrow[e]!, sk = ents.skate.get(v) ?? new SkateState();
        const p = result.landing;
        vehicleRotation(state, this.seatRotation);
        quatUnrotate(this.seatRotation, 0, p.x-state.x, p.y-state.y, p.z-state.z, this.seatAt, 0);
        sk.boardFrom = (boardFrom(this.seatAt[0]!, this.seatAt[1]!, this.seatAt[2]!, 0) | brake << 25) >>> 0;
        sk.move = BOARD_OFF; sk.trick = sk.ticks = sk.motion = sk.charge = sk.queueTicks = sk.buffer = 0;
        ents.skate.set(v, sk); ents.wheelAngle[v] = 0;
        const c = this.client(actor);
        if (c) c.ownDirty = true;
      }
      if (kind === 'carjack') {
        const e = vehicle.entity, ents = world.ents;
        const slip = isBoatVehicle(vehicle.definition) ? Infinity : rules.num("CarjackSlipMetres");
        const health = records.byPid.get(actor)?.vitals?.at(V_HEALTH, world.tick) ?? 0;
        const def = vehicle.definition, slot = def.seats.findIndex(s => s.id === seat), driver = def.seats[slot]!;
        const posed = jackStyle(def, driver);
        const body = ents.resolve(result.action.actorHandle);
        this.jacks.set(actor, { id: result.action.id, x: ents.x[e]!, y: ents.y[e]!, z: ents.z[e]!, slip, health, posed, yaw: ents.yaw[body]!, anim: ents.anim[body]! });
        if (posed) this.startPull(result.action, vehicle, driver, slot, ticks);
        const victim = this.client(result.action.victim);
        if (victim && !victim.closed) game.sendText(victim, TEXT_NOTICE, 'Someone is pulling you out. Drive off to shake them.');
      }
      return RESULT_OK;
    }
    if (result.reason === 'too-far') return RESULT_FAR;
    if (result.reason === 'too-high') return RESULT_TOO_HIGH;
    if (result.reason === 'not-yours') return RESULT_NOT_YOURS;
    if (result.reason === 'claimed' || result.reason === 'occupied' || result.reason === 'victim-claimed') return RESULT_BUSY;
    if (result.reason.includes('blocked') || result.reason === 'landing-required') return RESULT_OBSTRUCTED;
    // It moves or flies: not now, but once it has stopped or landed.
    if (result.reason === 'host-moving' || result.reason === 'boat-moving' || result.reason === 'airborne') return RESULT_WAIT;
    return RESULT_DENIED;
  }
  private state(e: number): VehicleState & { qx?: number; qy?: number; qz?: number; qw?: number } {
    const ents = this.ctx.world.ents, v = ents.vrow[e]!, skate = ents.skate.get(v);
    const state = { qx: ents.vehicleQx[v]!, qy: ents.vehicleQy[v]!, qz: ents.vehicleQz[v]!, qw: ents.vehicleQw[v]!, x: ents.x[e]!, y: ents.y[e]!, z: ents.z[e]!, yaw: ents.vehicleYaw[v]!, pitch: ents.vehiclePitch[v]!, roll: ents.vehicleRoll[v]!,
      vx: ents.vx[e]!, vy: ents.vy[e]!, vz: ents.vz[e]!, grounded: (ents.flags[e]! & F_GROUNDED) !== 0, yawRate: ents.vehicleYawRate[v]!, pitchRate: ents.vehiclePitchRate[v]!, rollRate: ents.vehicleRollRate[v]!, groundPitch: ents.vehicleGroundPitch[v]!, groundRoll: ents.vehicleGroundRoll[v]!, rideOffset: ents.vehicleRideOffset[v]!, rideVelocity: ents.vehicleRideVelocity[v]!, steering: ents.steering[v]!, skateMove: skate?.move, skateTrick: skate?.trick, crouch: skate ? skate.charge / CHARGE_TICKS : 0, skateBalance: skate ? skate.balance / 1000 : 0, boardFrom: skate?.boardFrom, skateSpeed: skate ? Math.hypot(ents.vx[e]!, ents.vz[e]!) : undefined, switched: skate?.switched, wheelAngle: ents.wheelAngle[v]!, fuel: ents.fuel[v]!, gear: ents.vehicleGear[v]!, engineRpm: ents.vehicleRpm[v]!, shiftTime: ents.vehicleShiftTime[v]!, payloadMass: ents.vehiclePayloadMass[v]! };
    if (skate) readSkateMotion(state, skate.motion);
    return state;
  }
  /** An action's check, and at its commit the place it sets a body down taken for the rest of the tick. */
  private checked(action: Readonly<OccupancyAction>, phase: 'begin' | 'commit'): OccupancyApproval {
    const approval = this.check(action);
    if (approval.ok && approval.landing && phase === 'commit') {
      if (this.grantedAt !== this.ctx.world.tick) { this.granted.length = 0; this.grantedAt = this.ctx.world.tick; }
      this.granted.push({ x: approval.landing.x, y: approval.landing.y, z: approval.landing.z });
    }
    return approval;
  }

  /** Whether a body of `radius` and `height` set down at `p` keeps clear of every body set down this tick. */
  private spare(p: Point, radius: number, height: number): boolean {
    if (this.grantedAt !== this.ctx.world.tick) return true;
    return this.granted.every(q => Math.hypot(q.x - p.x, q.z - p.z) >= radius * 2 || Math.abs(q.y - p.y) >= height);
  }

  /** A lower slab can support the step while a blocked upper capsule stops it. */
  private seatFloor(p: Point, move: MoveParams): Point | null {
    const { world } = this.ctx;
    const low = p.y - move.stepDown, ground = groundUnder(world.hf, p.x, p.z, move.radius);
    if (ground > p.y + move.stepUp) return null;
    let high = Math.max(p.y, ground);
    const wasFree = capsuleFree(world, p.x, high, p.z, move.radius, move.height);
    if (!wasFree) {
      high += move.stepUp;
      if (!capsuleFree(world, p.x, high, p.z, move.radius, move.height)) return null;
    }
    const on = stepOnto(world, p.x, p.z, low, high, move.radius, move.height, move.slopeCos);
    if (!wasFree && Number.isNaN(on)) return null;
    return { x: p.x, y: Number.isNaN(on) ? high : on, z: p.z };
  }

  private seatCorridor(from: Point, to: Point, move: MoveParams, actor: number, ignoreBodies: readonly number[], ignoredHost: number, maxLength = 6.4): boolean {
    const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) / .1));
    if (n > Math.ceil(maxLength * 10)) return false;
    let previous = from;
    for (let i = 1; i <= n; i++) {
      const next = this.seatFloor({ x: from.x + (to.x - from.x) * i / n, y: from.y + (to.y - from.y) * i / n, z: from.z + (to.z - from.z) * i / n }, move);
      if (!next || !this.seating.corridor(previous, next, actor, ignoreBodies, ignoredHost)) return false;
      previous = next;
    }
    return true;
  }

  /** The back shoe reaches a clear strip of street; the front foot follows once the board stops. */
  private skateExit(pid: number, host: HostSeat): OccupancyApproval {
    const { world } = this.ctx, ents = world.ents, actor = this.entity(pid), state = this.state(host.entity);
    if (!state.grounded) return { ok: false, reason: 'airborne' };
    const move = world.reg.move[ents.kind[actor]!]!, sk = ents.skate.get(ents.vrow[host.entity]!);
    if (sk?.move === BOARD_ON) return { ok: false, reason: 'host-moving' };
    const sides = sk?.move === BOARD_OFF ? [boardFromX(sk.boardFrom)] : [-.55, .55];
    const start = { x: state.x, y: state.y, z: state.z }, ignored = [pid], out = this.seatAt;
    const hostPid = ents.pid[host.entity]!;
    for (const side of sides) {
      vehiclePoint(state, [side, 0, 0], out);
      const ground = groundUnder(world.hf, out[0]!, out[2]!, move.radius);
      const probe = { x: out[0]!, y: Math.max(ground, out[1]! - move.stepDown), z: out[2]! };
      const landing = this.seatFloor(probe, move);
      if (!landing || Math.abs(landing.y - start.y) > move.stepUp || !this.spare(landing, move.radius, move.height) ||
        !this.seating.free(landing, pid, ignored, hostPid) || !this.seatCorridor(start, landing, move, pid, ignored, hostPid)) continue;
      return { ok: true, landing: { ...landing, yaw: state.yaw } };
    }
    return { ok: false, reason: 'landing-blocked' };
  }

  private jackRouteClear(route: ReturnType<typeof jackRoute>, landing: Point, action: Readonly<OccupancyAction>, move: MoveParams): boolean {
    const victim = action.victim, ignored = [victim, action.actor];
    const caught = this.seatFloor(route.caught, move), sill = this.seatFloor(route.sill, move), release = this.seatFloor(route.release, move);
    return !!caught && !!sill && !!release && this.seating.free(landing, victim, [victim]) &&
      this.seatCorridor(caught, sill, move, victim, ignored, action.host) &&
      this.seatCorridor(sill, release, move, victim, ignored, action.host) &&
      this.seatCorridor(release, landing, move, victim, ignored, 0);
  }

  private check(action: Readonly<OccupancyAction>): OccupancyApproval {
    const { world, game } = this.ctx, ents = world.ents;
    const host = this.hosts.get(action.host), ae = this.entity(action.actor);
    if (!host || ae < 0) return { ok: false, reason: 'missing' };
    const seat = host.definition.seats.find(s => s.id === action.seat);
    if (!seat) return { ok: false, reason: 'missing-seat' };
    const actorClient = this.client(action.actor);
    if (actorClient?.led && (!(ents.flags[host.entity]! & F_GROUNDED) ||
        Math.hypot(ents.vx[host.entity]!, ents.vy[host.entity]!, ents.vz[host.entity]!) >= .45)) return { ok: false, reason: 'host-moving' };
    if (action.kind !== 'exit' && actorClient && (actorClient.drive >= 0 || actorClient.state !== SESSION_ALIVE || actorClient.closed)) return { ok: false, reason: 'actor-busy' };
    // Re-checked at commit: a tribe change during the door action still refuses it.
    if (action.kind !== 'exit') {
      if (actorClient?.led) {
        const car = this.ctx.records.byPid.get(action.host);
        if (!car || !seat.driver || action.kind !== 'enter') return { ok: false, reason: 'not-yours' };
        if (actorClient.led.collect === action.host) {
          if (actorClient.open || !this.freeStreetCar(host.entity)) return { ok: false, reason: 'not-yours' };
        } else {
          this.ctx.settleClaim(car);
          if (!world.trust.sameTribe(ents.team[ae]!, car.team)) return { ok: false, reason: 'not-yours' };
        }
      }
      const access = this.access(action.actor, action.host, action.victim);
      if (access !== RESULT_OK) return { ok: false, reason: access === RESULT_BUSY ? 'occupied' : 'not-yours' };
    }
    if (seat.driver && action.kind !== 'exit') {
      const driver = game.clients.find(c => c?.drive === host.entity);
      if (driver && driver.pid !== action.victim) return { ok: false, reason: 'driver-changed' };
    }
    const state = this.state(host.entity), out = [0, 0, 0];
    if (isBoatVehicle(host.definition)) return this.boatAction(action, host, ae);
    if (isSkateboard(host.definition) && action.kind === "exit") return this.skateExit(action.actor, host);
    if (isSkateboard(host.definition) && action.kind === "enter") {
      const start = { x: ents.x[ae]!, y: ents.y[ae]!, z: ents.z[ae]! };
      const deck = { x: state.x, y: state.y + host.definition.spec.height, z: state.z };
      if (Math.hypot(deck.x-start.x, deck.z-start.z) > BOARD_REACH || Math.abs(deck.y-start.y) > 1.2) return { ok: false, reason: "too-far" };
      const over = { ...start, y: Math.max(deck.y, start.y) };
      const clear = (a: Point, b: Point) => this.seating.corridor(a, b, action.actor, [action.actor], action.host);
      return clear(start, over) && clear(over, deck) ? { ok: true } : { ok: false, reason: "corridor-blocked" };
    }
    const rolledCar = isWheelVehicle(host.definition) && 1 - 2 * ((state.qx ?? 0) ** 2 + (state.qz ?? 0) ** 2) < .7;
    if (action.kind === 'exit' && (rolledCar || state.y + host.definition.spec.clearance < world.hf.waterTop(state.x, state.y + host.definition.spec.clearance, state.z))) return this.vehicleEscape(action, host, ae);
    // Ordinary door actions are grounded. Forced loss of a seat uses standDown/evict and inherits aircraft velocity.
    if (isAircraft(host.definition) && !state.grounded) return { ok: false, reason: 'airborne' };
    const move = world.reg.move[ents.kind[ae]!]!;
    this.door(host.entity, seat, move.radius, out);
    const entry = this.seatFloor({ x: out[0]!, y: out[1]!, z: out[2]! }, move);
    if (!entry) return { ok: false, reason: 'door-blocked' };
    const ignored = action.victim ? [action.actor, action.victim] : [action.actor];
    const start = { x: ents.x[ae]!, y: ents.y[ae]!, z: ents.z[ae]! };
    const approach = action.kind === 'carjack' && this.jacks.get(action.actor)?.approach;
    if (approach) {
      // The thief leans inside the cabin. The outside approach still starts where they took hold of this car.
      vehiclePoint(state, approach, out);
      start.x = out[0]!; start.y = out[1]!; start.z = out[2]!;
    }
    if (action.kind === 'exit') {
      vehiclePoint(state, [seat.anchor[0], 0, seat.anchor[2]], out);
      const floor = this.seatFloor({ x: out[0]!, y: out[1]!, z: out[2]! }, move);
      if (!floor) return { ok: false, reason: 'seat-blocked' };
      start.x = floor.x; start.y = floor.y; start.z = floor.z;
    }
    // Within reach of the door: 2 m across the ground, and no more than a step above or below it.
    if (action.kind !== 'exit' && (Math.hypot(start.x - entry.x, start.z - entry.z) > 2 || Math.abs(start.y - entry.y) > 1.2)) return { ok: false, reason: 'too-far' };
    const seating = this.seating;
    const corridor = (from: Point, to: Point, actor: number, ignoredHost = 0, ignoreBodies = ignored, maxLength = 6.4): boolean =>
      this.seatCorridor(from, to, move, actor, ignoreBodies, ignoredHost, maxLength);
    if (!seating.free(entry, action.actor, ignored)) return { ok: false, reason: 'door-blocked' };
    const aisle = isWheelVehicle(host.definition) && !seat.driver ? host.definition.passengerAisle : undefined;
    // Exit checks the same interior route in reverse. The door and exterior landing
    // still check every live body. Inside the cabin the seated crew occupy benches.
    if ((action.kind !== 'exit' || aisle === undefined) && !corridor(start, entry, action.actor, action.kind === 'exit' ? action.host : 0))
      return { ok: false, reason: 'corridor-blocked' };
    const floorAt = (x: number, z: number): Point => {
      vehiclePoint(state, [x, 0, z], out);
      return { x: out[0]!, y: out[1]!, z: out[2]! };
    };
    const foot = floorAt(seat.anchor[0], seat.anchor[2]);
    if (aisle !== undefined) {
      const front = floorAt(aisle, seat.entry[2]), row = floorAt(aisle, seat.anchor[2]);
      const inside = [...ignored, ...host.definition.seats.map(s => this.occupancy.occupant(action.host, s.id))];
      if (!corridor(entry, front, action.actor, action.host, inside) ||
          !corridor(front, row, action.actor, action.host, inside, host.definition.spec.halfLength * 2) ||
          !corridor(row, foot, action.actor, action.host, inside)) return { ok: false, reason: 'seat-blocked' };
    } else if (!corridor(entry, foot, action.actor, action.host)) return { ok: false, reason: 'seat-blocked' };
    if (action.kind === 'enter') return { ok: true };
    const landed = action.victim || action.actor;
    if (action.kind === 'carjack' && jackStyle(host.definition, seat)) {
      const victim = this.entity(landed);
      if (victim < 0) return { ok: false, reason: 'victim-invalid' };
      const body = world.reg.move[ents.kind[victim]!]!, route = jackRoute(host.definition, seat, state);
      const landing = this.seatFloor(route.landing, body);
      if (!landing || !this.spare(landing, body.radius, body.height) || !this.jackRouteClear(route, landing, action, body))
        return { ok: false, reason: 'landing-blocked' };
      const jack = this.jacks.get(action.actor);
      if (jack?.id === action.id) {
        // The first haul tick can reuse the commit sweep while its obstacles stay put.
        const check = { reg: world.reg, state, terrain: world.hf.changes.length, route, inputs: [] };
        this.exitUnchanged(check, action, host.entity, victim, landing, body.radius, body.height);
        jack.exitCheck = check;
      }
      return { ok: true, landing: { ...landing, yaw: state.yaw } };
    }
    // Out by the door, then further out: a crowd leaving by one door at once is set down beside each other.
    for (const out1 of [1.1, 1.9, 2.7]) for (const offset of [0, 0.8, -0.8, 1.6, -1.6]) {
      vehiclePoint(state, [seat.entry[0] + (seat.entry[0] >= 0 ? out1 : -out1), 0, seat.entry[2] + offset], out);
      const landing = this.seatFloor({ x: out[0]!, y: out[1]!, z: out[2]! }, move);
      if (landing && this.spare(landing, move.radius, move.height) && seating.free(landing, landed, [landed]) && corridor(entry, landing, landed, action.host)) return { ok: true, landing: { ...landing, yaw: state.yaw } };
    }
    return { ok: false, reason: 'landing-blocked' };
  }

  /** Resolve the swimmer's approach at the hull's stern. Terrain still wins in shallow water. */
  private boatPoint(e: number, host: HostSeat, local: readonly number[]): Point {
    const { world } = this.ctx, ents = world.ents, move = world.reg.move[ents.kind[e]!]!, out = [0, 0, 0];
    vehiclePoint(this.state(host.entity), local, out);
    const ground = groundUnder(world.hf, out[0]!, out[2]!, move.radius), water = world.hf.waterTop(out[0]!, out[1]!, out[2]!);
    return { x: out[0]!, y: Math.max(ground, Number.isFinite(water) ? water - move.height * .75 : out[1]!), z: out[2]! };
  }

  /** Whether body `e` has its feet on something of the world: a dock, a shore, a floor. */
  private footing(e: number): boolean {
    const { world } = this.ctx, ents = world.ents, move = world.reg.move[ents.kind[e]!]!;
    return !capsuleFree(world, ents.x[e]!, ents.y[e]! - .08, ents.z[e]!, move.radius, move.height);
  }

  /**
   * Getting aboard a boat or off it. Aboard: from wherever along the hull the body can climb over (shared/sim/boat-boarding.ts),
   * across to the hull's side, onto it and on to the seat. Off: over the side by the seat, onto a dock or a shore where
   * one is beside the hull, else into the water, keeping the hull's speed. A tilted or flooded boat is escaped instead.
   */
  private boatAction(action: Readonly<OccupancyAction>, host: HostSeat, ae: number): OccupancyApproval {
    const { world } = this.ctx, ents = world.ents, state = this.state(host.entity), def = host.definition;
    if (!isBoatVehicle(def)) return { ok: false, reason: 'missing' };
    const tilted = Math.abs(state.pitch) > .35 || Math.abs(state.roll) > .45 ||
      1 - 2 * ((state.qx ?? 0) ** 2 + (state.qz ?? 0) ** 2) < .7;
    const flooded = ents.vehicleFlooding[ents.vrow[host.entity]!]! >= .5;
    // An overturned or sinking open boat must not hold its crew underwater until the hull dies.
    // The ordinary action still commits against a fresh, bounded route and a clear exterior landing.
    if (action.kind === 'exit' && (tilted || flooded)) return this.boatEscape(action, host, ae);
    // Nobody climbs aboard a boat under way. Anyone may leave one, as a car is left.
    if (action.kind !== 'exit' && (Math.hypot(state.vx, state.vy, state.vz) > .55 || Math.hypot(state.yawRate, state.pitchRate, state.rollRate) > .2 ||
      tilted || flooded)) return { ok: false, reason: 'boat-moving' };
    const seat = def.seats.find(s => s.id === action.seat)!, route = def.boarding ?? LAUNCH_BOARDING, point = [0, 0, 0], move = world.reg.move[ents.kind[ae]!]!;
    const at = (anchor: readonly number[]): Point => { vehiclePoint(state, anchor, point); return { x: point[0]!, y: point[1]!, z: point[2]! }; };
    const ignored = [action.actor, ...def.seats.map(s => this.occupancy.occupant(action.host, s.id))];
    const seatFoot = at([seat.anchor[0], def.boarding ? seat.anchor[1] - .55 : route.deck[1], seat.anchor[2]]);
    const length = boatRouteLength(def);
    // A route of straight runs, each clear of everything but the boat itself and its crew.
    const clear = (who: number, ...points: Point[]): boolean => points.every((p, i) => i === 0 ||
      this.seating.corridor(points[i - 1]!, p, who, ignored, action.host, undefined, length));
    if (action.kind !== 'exit') {
      const start = { x: ents.x[ae]!, y: ents.y[ae]!, z: ents.z[ae]! }, board = this.board;
      const reach = boatBoarding(def, state, start.x, start.y, start.z, world.hf.waterTop(start.x, start.y, start.z), ents.mode[ae] === MODE_SWIM, this.footing(ae), board);
      if (reach !== BOARD_OK) return { ok: false, reason: reach === BOARD_HIGH ? 'too-high' : 'too-far' };
      const over = Math.max(start.y, board.y);
      return clear(action.actor, start, { x: board.x, y: start.y, z: board.z }, { x: board.x, y: over, z: board.z }, seatFoot)
        ? { ok: true } : { ok: false, reason: 'corridor-blocked' };
    }
    const landed = action.victim || action.actor;
    for (const landing of this.boatLandings(ae, host, seat.anchor, route.water)) {
      // Over the hull's side where the landing is, at the higher of the deck and the landing.
      const edge = at([landing.edge[0], 0, landing.edge[1]]), over = Math.max(seatFoot.y, landing.y) + .02;
      if (this.spare(landing, move.radius, move.height) && this.seating.free(landing, landed, [landed]) && clear(landed, seatFoot, { ...edge, y: over }, { ...landing, y: over }, landing)) {
        return { ok: true, landing: { x: landing.x, y: landing.y, z: landing.z, yaw: state.yaw } };
      }
    }
    return { ok: false, reason: 'landing-blocked' };
  }

  /**
   * Where the crew of a boat may be set down off it, nearest its seat at `anchor` first: beside the hull on the seat's
   * side, then the other side, then astern by `stern`; first every one with a dock or a shore there, then every one in
   * the water. `edge` is where in the hull's frame (x, z) each is left over the side, just inside it.
   */
  private boatLandings(e: number, host: HostSeat, anchor: readonly number[], stern: readonly number[]): (Point & { edge: [number, number] })[] {
    const { world } = this.ctx, ents = world.ents, move = world.reg.move[ents.kind[e]!]!, spec = host.definition.spec, out = [0, 0, 0];
    const state = this.state(host.entity), seatSide = anchor[0]! >= 0 ? 1 : -1, w = spec.halfWidth + move.radius + .25, inside = spec.halfWidth - .3;
    const places: { at: [number, number]; edge: [number, number] }[] = [];
    for (const side of [seatSide, -seatSide]) for (const along of [anchor[2]!, anchor[2]! - 1.2, anchor[2]! + 1.2, 0]) places.push({ at: [side * w, along], edge: [side * inside, along] });
    for (const offset of [0, .8, -.8, 1.4, -1.4]) {
      const x = stern[0]! + offset;
      places.push({ at: [x, stern[2]! - .25], edge: [Math.max(-inside, Math.min(inside, x)), -spec.halfLength + .3] });
    }
    const dry: (Point & { edge: [number, number] })[] = [], wet: (Point & { edge: [number, number] })[] = [];
    for (const { at: [x, z], edge } of places) {
      vehiclePoint(state, [x, 0, z], out);
      const water = world.hf.waterTop(out[0]!, state.y, out[2]!), ground = groundUnder(world.hf, out[0]!, out[2]!, move.radius);
      // A dock or a floor there, between the water and the top of the hull.
      const floor = stepOnto(world, out[0]!, out[2]!, Number.isFinite(water) ? water - .05 : ground, state.y + spec.height, move.radius, move.height, move.slopeCos);
      const top = Math.max(ground, Number.isNaN(floor) ? -Infinity : floor);
      if (!Number.isFinite(water) || top >= water - .05) dry.push({ x: out[0]!, y: top, z: out[2]!, edge });
      else wet.push({ x: out[0]!, y: Math.max(ground, water - move.height * .75), z: out[2]!, edge });
    }
    return [...dry, ...wet];
  }

  /** A ditched or rolled crew leaves through a freshly checked local route, retaining its current depth/height. */
  private vehicleEscape(action: Readonly<OccupancyAction>, host: HostSeat, ae: number): OccupancyApproval {
    if (isBoatVehicle(host.definition)) return { ok: false, reason: 'missing' };
    const { world } = this.ctx, ents = world.ents, state = this.state(host.entity), spec = host.definition.spec;
    const move = world.reg.move[ents.kind[ae]!]!, seat = host.definition.seats.find(s => s.id === action.seat)!;
    const ignored = [action.actor, ...host.definition.seats.map(s => this.occupancy.occupant(action.host, s.id))];
    // Seated animation origins may sit just below the ground when the hull rests on its belly.
    // Begin the exit at local standing support; every horizontal sample still checks terrain and overhead solids.
    const start = { x: ents.x[ae]!, y: Math.max(ents.y[ae]!, groundUnder(world.hf, ents.x[ae]!, ents.z[ae]!, move.radius) + .05), z: ents.z[ae]! }, out = [0, 0, 0];
    if (!capsuleFree(world, start.x, start.y, start.z, move.radius, move.height)) {
      // A clipped seated body can straddle a deck's side. Existing horizontal ceiling/floor penetration is not
      // permission to pass through that surface: only side contacts may raise the start to their nearby top.
      let side = false, vertical = false;
      for (const store of [world.structs, world.nodes]) {
        if (!store) continue;
        const count = store.query(start.x - move.radius, start.z - move.radius, start.x + move.radius, start.z + move.radius,
          this.exitFound, start.y, start.y + move.height);
        for (let i = 0; i < count; i++) if (capsuleBox(store, this.exitFound.refs[i]!, start.x, start.y, start.z, move.radius, move.height, .002)) {
          side = true; vertical ||= Math.abs(push.y) > push.depth * .2;
        }
      }
      if (side && !vertical) {
        const floor = stepOnto(world, start.x, start.z, start.y, start.y + move.height - .1, move.radius, move.height, move.slopeCos);
        if (!Number.isNaN(floor)) start.y = floor + .05;
      }
    }
    const w = spec.halfWidth + move.radius + .3, l = spec.halfLength + move.radius + .3;
    const locals = [[w, 0, seat.anchor[2]], [-w, 0, seat.anchor[2]], [w, 0, 0], [-w, 0, 0], [w, 0, l], [-w, 0, l], [w, 0, -l], [-w, 0, -l]];
    for (let i = 0; i < locals.length + 8; i++) {
      if (i < locals.length) vehiclePoint(state, locals[i]!, out);
      else {
        // A near-vertical chassis collapses its local door plane. Ground-plane candidates still leave through
        // a checked local corridor, and cannot cross another vehicle, wall or the opposite side of a sealed room.
        const angle = (i - locals.length) * Math.PI / 4;
        out[0] = state.x + Math.cos(angle) * l; out[1] = start.y; out[2] = state.z + Math.sin(angle) * l;
      }
      const ground = groundUnder(world.hf, out[0]!, out[2]!, move.radius), water = world.hf.waterTop(out[0]!, state.y + spec.clearance, out[2]!);
      // Never lift a deeply submerged crew to the surface. The corridor also bounds distance and checks overhead solids.
      const wet = Number.isFinite(water) && state.y + spec.clearance < water;
      const landing = { x: out[0]!, y: Math.max(ground + .05, wet ? Math.min(start.y, water - move.height * .75) : start.y), z: out[2]! };
      const meets = familyOf(host.definition)!.meetsCapsule(host.definition, state, landing.x, landing.y, landing.z, move.radius, move.height);
      if (!this.spare(landing, move.radius, move.height) || !this.seating.free(landing, action.actor, ignored, action.host) || meets ||
        !this.seating.corridor(start, landing, action.actor, ignored, action.host)) continue;
      return { ok: true, landing: { ...landing, yaw: state.yaw } };
    }
    return { ok: false, reason: 'landing-blocked' };
  }

  private boatEscape(action: Readonly<OccupancyAction>, host: HostSeat, ae: number): OccupancyApproval {
    if (!isBoatVehicle(host.definition)) return { ok: false, reason: 'missing' };
    const { world } = this.ctx, ents = world.ents, state = this.state(host.entity), spec = host.definition.spec;
    const move = world.reg.move[ents.kind[ae]!]!, seat = host.definition.seats.find(s => s.id === action.seat)!;
    const ignored = [action.actor, ...host.definition.seats.map(s => this.occupancy.occupant(action.host, s.id))];
    const start = { x: ents.x[ae]!, y: ents.y[ae]!, z: ents.z[ae]! };
    const w = spec.halfWidth + move.radius + .2, l = spec.halfLength + move.radius + .4;
    const spots = [[w, 0, seat.anchor[2]], [-w, 0, seat.anchor[2]], [0, spec.height + move.radius + .2, seat.anchor[2]],
      [w, 0, 0], [-w, 0, 0], [w, 0, l], [-w, 0, l], [w, 0, -l], [-w, 0, -l]]
      .map(local => this.boatPoint(ae, host, local))
      .sort((a, b) => Math.hypot(a.x - start.x, a.y - start.y, a.z - start.z) - Math.hypot(b.x - start.x, b.y - start.y, b.z - start.z));
    for (const landing of spots) {
      const water = world.hf.waterTop(landing.x, landing.y, landing.z);
      if (!Number.isFinite(water) || water - groundUnder(world.hf, landing.x, landing.z, move.radius) < move.height * .25) continue;
      // Seating's ordinary chassis envelope is upright. Check this tilted boat's actual hull and steered motor instead.
      if (!this.spare(landing, move.radius, move.height) || !this.seating.free(landing, action.actor, ignored, action.host) ||
        boatMeetsCapsule(host.definition, state, landing.x, landing.y, landing.z, move.radius, move.height) ||
        !this.seating.corridor(start, landing, action.actor, ignored, action.host, undefined, boatRouteLength(host.definition))) continue;
      return { ok: true, landing: { ...landing, yaw: state.yaw } };
    }
    return { ok: false, reason: 'landing-blocked' };
  }

  private apply(effect: OccupancyEffect): void {
    const { world, game, records } = this.ctx, ents = world.ents;
    const jack = effect.type !== 'detach' && effect.action.kind === 'carjack' ? this.jacks.get(effect.action.actor) : undefined;
    if (jack && effect.type !== 'detach') this.jacks.delete(effect.action.actor);
    if (effect.type === 'cancel') {
      const { action, reason, tick } = effect, c = this.client(action.actor);
      if (action.kind === 'exit') {
        const host = this.hosts.get(action.host);
        if (host && host.handle === action.hostHandle && isSkateboard(host.definition)) {
          const v = ents.vrow[host.entity]!, sk = ents.skate.get(v);
          if (sk?.move === BOARD_OFF) {
            sk.move = ROLL; sk.ticks = sk.boardFrom = 0; ents.wheelAngle[v] = 0;
            if (c) c.ownDirty = true;
          }
        }
      }
      if (jack?.posed) this.cancelPull(action);
      else if (jack && (reason === 'rolled' || reason === 'host-moving')) {
        const body = ents.resolve(action.actorHandle), car = ents.resolve(action.hostHandle);
        if (body >= 0 && car >= 0 && !records.byPid.get(action.actor)?.out && !(ents.mflags[body]! & (MF_DOWN | MF_OUT))) {
          const dx = ents.x[body]! - ents.x[car]!, dz = ents.z[body]! - ents.z[car]!, length = Math.hypot(dx, dz) || 1;
          this.onJackShake?.(body, dx / length, dz / length, 0);
        }
      }
      let text = 'Vehicle action cancelled: ' + reason;
      const failure = action.kind === 'carjack' ? JACK_FAILURE.get(reason) : undefined;
      if (failure) {
        const seconds = this.ctx.rules.num("CarjackCooldownSeconds");
        for (const [pid, until] of this.jackAfter) if (until <= tick) this.jackAfter.delete(pid);
        if (seconds > 0) this.jackAfter.set(action.actor, tick + Math.ceil(seconds * TICK_RATE));
        text = failure + (seconds > 0 ? ` Try again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.` : ' You can try again now.');
      } else if (action.kind === 'carjack' && reason === 'cancelled') {
        text = 'You let go of the driver.';
      }
      if (c && !c.closed) game.sendText(c, TEXT_NOTICE, text);
      return;
    }
    if (effect.type === 'detach') {
      const c = this.client(effect.actor);
      if (c) { c.vehicleSeatSnapshot = 0; game.release(c); }
      const e = this.entity(effect.actor);
      if (e >= 0 && makeHandle(e, ents.gen[e]!) === effect.actorHandle) {
        ents.setSeat(e, -1); ents.driven[e] = 0;
        if (seatMoveOf(ents.react[e]!)) this.word(e, 0);
        this.finishes.delete(effect.actor);
      }
      const host = this.hosts.get(effect.host), rec = records.byPid.get(effect.host);
      if (host && rec && host.handle === effect.hostHandle && makeHandle(host.entity, ents.gen[host.entity]!) === host.handle) this.ctx.refresh(rec);
      return;
    }
    const action = effect.action, host = this.hosts.get(action.host)!;
    this.touch(host);
    const removed = action.kind === 'exit' ? action.actor : action.victim;
    if (removed) {
      const c = this.client(removed);
      if (c) { c.vehicleSeatSnapshot = 0; game.release(c); c.ownDirty = true; }
      const e = this.entity(removed), expected = action.kind === 'exit' ? action.actorHandle : action.victimHandle;
      if (e >= 0 && makeHandle(e, ents.gen[e]!) === expected && effect.landing && jack?.posed) {
        const slot = host.definition.seats.findIndex(s => s.id === action.seat), seat = host.definition.seats[slot]!;
        host.doorBody = expected;
        ents.setSeat(e, host.entity, DOOR_SLOT + slot);
        this.word(e, packSeatMove(JACKED_OUT, effect.tick, 9));
        const frame = this.pin(e, host.entity, seat);
        host.haulDoor = { door: seat.door!, until: effect.tick + 16, action, committed: frame, pinned: frame };
        this.finishes.set(removed, { action, seat, move: JACKED_OUT, until: effect.tick + 9, landing: effect.landing, exitCheck: jack.exitCheck });
      } else if (e >= 0 && makeHandle(e, ents.gen[e]!) === expected && effect.landing) {
        ents.setSeat(e, -1); ents.driven[e] = 0; ents.stance[e] = STANCE_STAND;
        ents.setPosition(e, effect.landing.x, effect.landing.y, effect.landing.z);
        world.history.seatExit(e);
        ents.vx[e] = ents.vy[e] = ents.vz[e] = 0;
        if (isBoatVehicle(host.definition) || effect.landing.y + world.reg.move[ents.kind[e]!]!.height * .75 < world.hf.waterTop(effect.landing.x, effect.landing.y + world.reg.move[ents.kind[e]!]!.height * .75, effect.landing.z) + .01) {
          const inherit = (v: number): number => Number.isFinite(v) ? v : 0;
          ents.vx[e] = inherit(ents.vx[host.entity]!); ents.vy[e] = inherit(ents.vy[host.entity]!); ents.vz[e] = inherit(ents.vz[host.entity]!);
          this.waterExit(e);
        }
        ents.pose(e, world.tick);
        records.dirty.add(removed);
        if (action.victim) this.ctx.creatures.provoke(e, effect.landing.x - 1, effect.landing.z, this.entity(action.actor));
      }
    }
    const rec = records.byPid.get(action.host);
    if (action.kind !== 'exit') {
      const e = this.entity(action.actor), c = this.client(action.actor);
      const slot = host.definition.seats.findIndex(s => s.id === action.seat);
      const seat = host.definition.seats[slot]!;
      // Never throw inside the tick: a refused takeover leaves the actor seated without control,
      // and the ordinary use button still exits.
      if (jack?.posed) {
        this.finishes.set(action.actor, { action, seat, move: JACK_HAUL, until: effect.tick + 22 });
        this.word(e, packSeatMove(JACK_HAUL, effect.tick, 22));
      }
      if (isSkateboard(host.definition) && action.kind === 'enter') {
        const board = host.entity, v = ents.vrow[board]!, frame = this.state(board);
        vehicleRotation(frame, this.seatRotation);
        quatUnrotate(this.seatRotation, 0, ents.x[e]! - frame.x, ents.y[e]! - frame.y, ents.z[e]! - frame.z, this.seatAt, 0);
        const sk = new SkateState();
        sk.move = BOARD_ON;
        sk.boardFrom = boardFrom(this.seatAt[0]!, this.seatAt[1]!, this.seatAt[2]!, ents.yaw[e]! * TAU / 65536 - frame.yaw);
        ents.skate.set(v, sk);
        ents.wheelAngle[v] = 0;
      }
      if (!jack?.posed && c && seat.driver && !game.take(c, host.entity)) console.error(`vehicle ${action.host}: validated takeover by ${action.actor} was refused`);
      ents.setSeat(e, host.entity, slot + 1); ents.stance[e] = STANCE_CROUCH;
      ents.vx[e] = ents.vy[e] = ents.vz[e] = 0;
      if (!c) ents.driven[e] = 3;
      if (c) { c.vehicleSeatSnapshot = -1; c.open = 0; c.ownDirty = true; }
      this.pin(e, host.entity, seat);
      if (seat.driver && rec) this.ctx.claim?.(records.byPid.get(action.actor)!, rec, records.byPid.get(action.victim) ?? null);
    }
    if (action.kind === 'carjack') {
      this.incidents.push({ action: action.id, tick: world.tick, offender: action.actor, victim: action.victim, vehicle: action.host });
      if (this.incidents.length > 32) this.incidents.shift();
    }
    if (rec) { records.dirty.add(rec.pid); this.ctx.refresh(rec); }
  }
  private save(e: number, exact = false): void {
    const { world, records } = this.ctx, ents = world.ents;
    const rec = records.byPid.get(ents.pid[e]!);
    if (!rec) return;
    ents.loadBody(e, this.saved);
    // One at rest is stepped once a REST_TICKS, and many shift by a hair each time for as long as they stand.
    if (this.saver.write(rec, this.saved, world.reg.vehicle[rec.kind]?.movement, !exact && this.resting(e) ? REST_HAIR : 0)) records.dirty.add(rec.pid);
  }

  /**
   * A car on its wheels that has stopped: no speed, and its springs and turn as good as settled. A boat that floats or
   * lies still, its engine stopped, its wheel centred and no water to take in or bail, whose step would move nothing.
   */
  resting(e: number): boolean {
    const ents = this.ctx.world.ents, v = ents.vrow[e]!;
    const movement = this.ctx.world.reg.vehicle[ents.kind[e]!]?.movement;
    if (movement === 'boat') {
      return ents.vehicleEngineOn[v] === 0 && ents.vehicleRpm[v] === 0 && ents.steering[v] === 0 && ents.vehicleShiftTime[v] === 0 && ents.vehicleFlooding[v] === 0 && ents.vehicleHullCondition[v]! >= .5 &&
        still(ents.vx[e]!) && still(ents.vy[e]!) && still(ents.vz[e]!) && still(ents.vehicleYawRate[v]!) && still(ents.vehiclePitchRate[v]!) && still(ents.vehicleRollRate[v]!);
    }
    if (movement === 'rotor' && (ents.vehicleEngineOn[v] !== 0 || ents.vehicleRotorRpm[v]! > 0 || this.autopiloting?.(e))) return false;
    if (movement === 'jet' && (ents.vehicleEngineOn[v] !== 0 || jetSpoolAt(ents, v) > 0)) return false;
    return (ents.flags[e]! & F_GROUNDED) !== 0 && ents.vx[e] === 0 && ents.vz[e] === 0 && still(ents.vy[e]!) &&
      still(ents.vehicleYawRate[v]!) && still(ents.vehiclePitchRate[v]!) && still(ents.vehicleRollRate[v]!) && still(ents.vehicleRideVelocity[v]!);
  }

  /** A braked traffic car wedged at an angle can creep sideways a millimetre every tick. */
  private settleTraffic(host: HostSeat, b: Body): void {
    if (!b.grounded || b.vehicleEngineOn || vehicleStep.water || vehicleStep.impactSpeed > .1 ||
      Math.hypot(b.vx, b.vz) > .08 || Math.abs(b.vy) > .01 || Math.abs(b.vehicleRideVelocity) > .01 ||
      Math.hypot(b.vehiclePitchRate, b.vehicleYawRate, b.vehicleRollRate) > .16) return;
    const rec = this.ctx.records.byPid.get(host.pid);
    if (!rec || rec.team || !rec.extra.has(COMP_CAST)) return;
    b.vx = b.vy = b.vz = b.vehiclePitchRate = b.vehicleYawRate = b.vehicleRollRate = b.vehicleRideVelocity = 0;
  }

  /** Whether anyone sits in the vehicle: an asleep car with nobody in it and its doors shut has nothing to do this tick. */
  /** The pids of the bodies seated in vehicle `e`, its driver among them. */
  riders(e: number): number[] {
    const pid = this.ctx.world.ents.pid[e]!, host = this.hosts.get(pid);
    const out: number[] = [];
    if (host) for (const seat of host.definition.seats) {
      const actor = this.occupancy.occupant(pid, seat.id);
      if (actor !== 0) out.push(actor);
    }
    return out;
  }

  private occupied(pid: number, host: HostSeat): boolean {
    for (const seat of host.definition.seats) if (this.occupancy.occupant(pid, seat.id) !== 0) return true;
    return false;
  }

  /** Posed head before vital deadlines, independent of the last time the occupant's proxy body was pinned. */
  eye(actor: number, out: Float64Array): boolean {
    const { world } = this.ctx, ents = world.ents, vehicle = ents.seat[actor]! - 1;
    if (vehicle < 0 || ents.seatGen[actor] !== ents.gen[vehicle]) return false;
    const pid = ents.pid[vehicle]!, host = this.hosts.get(pid), seat = host?.definition.seats[seatIndexOf(ents.seatSlot[actor]!)];
    if (!host || !seat || this.entity(pid) !== vehicle || host.handle !== makeHandle(vehicle, ents.gen[vehicle]!)) return false;
    const handle = ents.handleOf(actor);
    if (atDoor(ents.seatSlot[actor]!) ? host.doorBody !== handle : this.occupancy.occupantHandle(pid, seat.id) !== handle) return false;
    this.poseOn(actor, vehicle, seat);
    boneToModel(this.solved, SOCKET_EYE.bone, SOCKET_EYE.x, SOCKET_EYE.y, SOCKET_EYE.z, out);
    quatRotate(this.seatRotation, 0, out[0]!, out[1]!, out[2]!, out, 0);
    out[0] += this.seatOrigin[0]!; out[1] += this.seatOrigin[1]!; out[2] += this.seatOrigin[2]!;
    return true;
  }

  /** Physical seat pose uses the common survivor proportions (D54). */
  private poseOn(actor: number, vehicle: number, seatDefinition: VehicleSeat, state = this.state(vehicle), pinOnly = false): VehicleState & { qx?: number; qy?: number; qz?: number; qw?: number } {
    const { world } = this.ctx, ents = world.ents;
    const rotation = this.seatRotation, origin = this.seatOrigin;
    const def = world.reg.vehicle[ents.kind[vehicle]!]!;
    const st = this.occupantState, word = ents.react[actor]!, anim = ents.anim[actor]!;
    if (word && seatMoveOf(word) === JACK_WIND && seatApproach(word, world.tick) > 0) {
      st.unpack(anim, ents.cue[actor]!, ents.emote[actor]!, word, world.history.strideOf(actor, world.tick, world));
      wield(st, world.reg, ents.gears.get(actor)?.[GEAR_HELD] ?? 0);
      st.seed = bodySeed(actor);
    } else if (seatDefinition.driver) {
      st.pitch = animPitch(anim);
      st.react = word;
    } else {
      st.unpack(anim, ents.cue[actor]!, 0, word);
      st.seed = bodySeed(actor);
    }
    occupantSeat(def, seatDefinition, state, ents.yaw[actor]! * TAU / 65536, this.occupantSeat);
    const kind = ents.kind[actor]!;
    let rest = this.seatRest[kind];
    if (!rest) {
      const definition = world.reg.defs[kind];
      const mesh = definition?.type === 'species' ? definition.mesh.replace(/^[^:]*:/, '') : 'human';
      this.seatRest[kind] = rest = this.rests.get(mesh + '_m') ?? HUMAN.rest;
    }
    seatBody(world.anim, st, world.tick, this.occupantSeat, rest, null, this.pose, this.solved, rotation, origin, this.motion, pinOnly);
    return state;
  }

  private pin(actor: number, vehicle: number, seatDefinition: VehicleSeat): VehicleState {
    const { world } = this.ctx, ents = world.ents, def = world.reg.vehicle[ents.kind[vehicle]!]!;
    const word = ents.react[actor]!;
    const wind = word && seatMoveOf(word) === JACK_WIND && atDoor(ents.seatSlot[actor]!) ? this.jacks.get(ents.pid[actor]!) : undefined;
    if (wind) { ents.yaw[actor] = wind.yaw; ents.anim[actor] = wind.anim; }
    const state = this.poseOn(actor, vehicle, seatDefinition, this.state(vehicle), true), seat = this.seatAt, rotation = this.seatRotation, origin = this.seatOrigin;
    ents.loadBody(actor, this.body);
    this.body.x = origin[0]!; this.body.y = origin[1]!; this.body.z = origin[2]!;
    if (isSkateboard(def)) {
      const root = this.pose.root;
      quatRotate(rotation, 0, root[0]!, root[1]!, root[2]!, seat, 0);
      this.body.x += seat[0]!; this.body.y += seat[1]!; this.body.z += seat[2]!;
    }
    const client = this.client(ents.pid[actor]!);
    if (!isWheelVehicle(def)) {
      // The cabin owns the seated body's orientation; yaw/pitch carry the occupant's world gaze.
      if (client) { this.body.yaw = client.heldYaw; ents.pitch[actor] = client.heldPitch; }
      else {
        quatRotate(rotation, 0, 0, 0, 1, seat, 0);
        this.body.yaw = Math.round(detAtan2(seat[0]!, seat[2]!) * 65536 / TAU) & 65535;
        ents.pitch[actor] = Math.round(detAtan2(seat[1]!, Math.sqrt(seat[0]! * seat[0]! + seat[2]! * seat[2]!)) * 65536 / TAU);
      }
    } else if (!wind && (seatDefinition.driver || !client)) this.body.yaw = ents.yaw[vehicle]!;
    vehiclePointVelocity(state, def.spec, this.body.x, this.body.y, this.body.z, origin);
    this.body.vx = origin[0]!; this.body.vy = origin[1]!; this.body.vz = origin[2]!;
    this.body.stance = STANCE_CROUCH;
    ents.storeBody(actor, this.body);
    if (wind) ents.anim[actor] = wind.anim;
    else ents.pose(actor, world.tick);
    return state;
  }
}
