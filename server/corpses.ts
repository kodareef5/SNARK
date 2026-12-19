// A creature's body lies where it fell until it is used up or decays, and holds what the creature carried and its saddle
// (D201) for anyone to take. A blow from a tool, a weapon or bare hands harvests it as ARK's does: each roll's worth of
// harvest damage gives one of its drops, picked by weight, and a tool favours the drop its kind of work favours. A young
// body gives prime meat in place of raw meat. What does not fit the harvester is left in a bag at its feet. Its ragdoll is
// worked out here as each client works it out (shared/anim/corpse.ts), so a blow lands on the body as it is drawn.
//
// One that died in the air or in the water falls or sinks first, as its kind's capsule with nothing steering it, until
// that rests on the ground, on something built or on the bottom. In water it weighs and slows as a ragdoll does there, so
// it sinks. It lies, and its ragdoll is laid, only where it came to rest.

import { wildLevels } from "./survival.ts";
import type { Loot } from "./loot.ts";
import type { Mover as RagdollMover } from "../shared/anim/ragdoll.ts";
import { CUE_DEAD, CUE_DECAY_SHIFT, CUE_OUT, hurtStage } from "../shared/anim/pose.ts";
import { FALLING, FELL, Fall, corpseSize, layCorpse, sizeSpan, wireX, wireY, yawOf16, type CorpseImpact, type FallenState } from "../shared/anim/corpse.ts";
import { WET_DAMP, WET_GRAVITY, type Ragdoll, type RagdollDef } from "../shared/anim/ragdoll.ts";
import { HUMAN, HUMAN_RAGDOLL } from "../shared/anim/human.ts";
import { layHuman } from "../shared/anim/human-fall.ts";
import { Solved, rayZones, zoneHit, type Skeleton } from "../shared/anim/skeleton.ts";
import type { ItemDef, SpeciesDef } from "../shared/content/defs.ts";
import { CHUNK_SIZE, TICK_DT, TICK_RATE } from "../shared/coords.ts";
import { POS_UNITS } from "../shared/net/view.ts";
import { CORPSE_BODIES_MAX, CORPSE_MOTION_COMPONENT, decodeCorpseCheckpoint, encodeCorpseCheckpoint, packCorpseCheckpoint, type CorpseMotion } from "../shared/net/corpse.ts";
import { makeHandle } from "../shared/ids.ts";
import { detCos, detSin } from "../shared/math/scalar.ts";
import { quatNormalize } from "../shared/math/quat.ts";
import { Rng } from "../shared/rng.ts";
import { GROWN, growthStep, leftAtPeriod, youngScale } from "../shared/sim/breeding.ts";
import { Body as Mover, MF_OUT, MF_ROOTED, MODE_FLYER, MODE_WALK, STANCE_PRONE, STANCE_STAND, stepBody, type MoveParams } from "../shared/sim/character.ts";
import { copyMoveSize } from "../shared/sim/move-size.ts";
import { F_GROUNDED, F_PROP, GEAR_COUNT, GEAR_WORN } from "../shared/sim/entities.ts";
import { ARMOR_SLOTS, Inventory, QUALITY_MUL, WARDROBE_SLOTS } from "../shared/sim/items.ts";
import { createBoat, type BoatState } from "../shared/sim/boat.ts";
import { stepBoatWreck } from "../shared/sim/boat-wreck.ts";
import { boatWorld } from "../shared/world/boat.ts";
import { createHelicopter, type HelicopterState } from "../shared/sim/helicopter.ts";
import { helicopterWreckDefinition, stepHelicopterWreck } from "../shared/sim/helicopter-wreck.ts";
import { createJet, type JetState } from "../shared/sim/jet.ts";
import { clampJetWreck, stepJetWreck } from "../shared/sim/jet-wreck.ts";
import { jetWorld } from "../shared/world/jet.ts";
import { rayVehicle, vehiclePoint } from "../shared/sim/vehicle-frame.ts";
import type { DeadlineHeap } from "../shared/sim/schedule.ts";
import { groundUnder, restingAt, type CollisionWorld } from "../shared/world/collide.ts";
import { rayBox } from "../shared/world/ray.ts";
import { helicopterWorld } from "../shared/world/helicopter.ts";
import type { Containers } from "./containers.ts";
import type { Death } from "./death.ts";
import { event } from "./events/bus.ts";
import type { GameServer } from "./game.ts";
import type { Items } from "./items.ts";
import { XP_HARVEST, type Progression } from "./progression.ts";
import { part, type EntityRecord, type Records } from "./records.ts";
import { grownLook } from "./people/look.ts";
import { saved } from "./saved.ts";
import type { Lists } from "./settings/lists.ts";
import type { Rules } from "./settings/rules.ts";
import type { ServerWorld } from "./world.ts";
import { RagdollMovers } from "./ragdoll-movers.ts";
import { solidOf } from "../shared/sim/vehicle-movers.ts";

/** Ticks a body lies at 1x. ARK publishes none: fifteen minutes, as a cache lies (D244). */
export const CORPSE_TICKS = 15 * 60 * TICK_RATE;
/** A drop a tool favours is picked this many times as often: 60 rolls in 100 of two drops alike, as ARK's hatchet and pick. */
export const FAVOUR = 1.5;
/** For a creature whose content gives no `corpse`. Chosen. */
const HEALTH = 100;
const ROLL = 10;
/** Experience for a blow that gave something, as a rock gives for each hit. Chosen. */
const XP = 1;
/** Ticks between looks at whether something was built or taken where a body sleeps. Chosen. */
const SHAKE_TICKS = TICK_RATE;
/** Metres a ray is searched for bodies beyond its length, for one that rolled from where it fell. */
const PAD = 4;
/**
 * Ticks a body falls or sinks at most before it lies wherever it is. A fall from the top of the world to its floor at the
 * step's terminal speed takes 68 s; in five minutes a body sinks about 160 m, at 0.55 m/s.
 */
export const DROP_TICKS = 5 * 60 * TICK_RATE;
/**
 * Metres a falling body's limp pose may lie in the world before it goes limp there. On flat ground a pose laid where
 * its capsule lands lies up to 9 cm deep (the trike), and those bodies go limp as they land, with nothing sent.
 */
const TOUCH = 0.12;
/**
 * Metres a capsule must still have to fall, past where its limp pose first touched, for the body to go limp there:
 * less is the ground it is about to land on, as a slope's uphill side or the bed under a swimmer, whose pose hangs
 * 0.7 m below its place. LOOK_TICKS is how far ahead its fall is tried.
 */
const FALL_ON = 1;
const LOOK_TICKS = 3 * TICK_RATE;
/** Metres under a body within which the ground, or something it could stand on, holds it where it is: the step's own probe. */
const PROBE = 0.02;
/** Of its speed, what a body sinking keeps each tick, as a ragdoll's bodies under water do. */
const WET_KEEP = 1 - WET_DAMP * TICK_DT;

const HARVEST = event("harvest");
/** Namespaced rigid salvage state, preserved by the record codec in builds without aircraft. */
const WRECK_COMPONENT = 0x687772;
const WRECK_FIELDS = ["qx", "qy", "qz", "qw", "vx", "vy", "vz", "pitchRate", "yawRate", "rollRate"] as const;
const BOAT_WRECK_FIELDS = ["flooding", "steering", "payloadMass"] as const;
const wreckRotation = new Float64Array(4), wreckPoint = new Float64Array(3);
const corpseRoot = new Float64Array(3);

/** Ticks between the checkpoints of a body a vehicle is pushing. */
const DISTURBED_TICKS = 6;

export interface CorpsesContext {
  readonly world: ServerWorld;
  readonly game: GameServer;
  readonly records: Records;
  readonly items: Items;
  readonly deadlines: DeadlineHeap;
  readonly rules: Rules;
  readonly lists?: Lists;
  readonly progression?: Progression;
  readonly death?: Death;
  readonly containers?: Containers;
  /** The vehicles and heavy creatures that moved this tick, whose bodies near them wake to meet them. */
  readonly moved?: () => readonly number[];
}

/** One body. Its place, facing and size are as the wire carries them. */
export interface Body {
  readonly rec: EntityRecord;
  /** The species it was. */
  readonly kind: number;
  /** Its entity, or -1 while it has none. */
  e: number;
  /** Harvest damage it takes in all, and what is left of that. */
  readonly max: number;
  left: number;
  readonly young: boolean;
  readonly size: number;
  /** Movement capsule at its frozen, replicated size at death. */
  readonly move: MoveParams;
  /** It died knocked out. */
  readonly out: boolean;
  /** It died in its own flight, and goes limp from its death in the air. */
  readonly air: boolean;
  /** Ticks its whole time lasts under the rules now. It ends at rec.expiresAt. */
  life: number;
  /** The tick of its next deadline. */
  next: number;
  stage: number;
  /** Where it lies, as the wire has it, or while it falls where it is now. */
  x: number;
  y: number;
  z: number;
  /** Radians. */
  readonly yaw: number;
  /** Its ragdoll, null for a kind without one or while it falls, and its pose as the model's about (x, y, z). */
  fall: Fall | null;
  readonly pose: Solved | null;
  /** In the list of bodies stepped each tick. */
  moving: boolean;
  /** While it falls or sinks to where it will lie: its capsule, and the ticks it has fallen. */
  drop: Mover | null;
  dropped: number;
  /** Rigid rotorcraft salvage, carrying its complete crash orientation independently of creature ragdolls. */
  readonly wreck: HelicopterState | BoatState | JetState | null;
  /**
   * While it falls: its limp pose carried along where its capsule is, to find where that pose first meets the world,
   * and whether the pose was clear of it the tick before. One that died already touching goes limp where it lands.
   */
  probe: { doll: Ragdoll; x: number; y: number; z: number } | null;
  clear: boolean;
  /** Its pose has met the world once: it is not looked at again. */
  probed: boolean;
  /** How fast its capsule fell when its limp pose first touched: its ragdoll goes on from there at that speed. */
  thrown: { vx: number; vy: number; vz: number } | null;
  /** A physical death starts directly in the replicated ragdoll; the capsule never also owns its motion. */
  launch: CorpseImpact | null;
  /** A survivor's fall it died in (server/falls.ts take), which its ragdoll goes on from instead of being laid anew. */
  handed: FallenState | null;
  motionRevision: number;
  motionStanding: boolean;
  motionWorld: number;
  motion: CorpseMotion | null;
  published: CorpseMotion | null;
  reach: number;
  /** The tick its checkpoint last changed, and whether a vehicle touched it last tick. */
  sent: number;
  touched: boolean;
  carrier?: number;
}

/** What one blow gave, for tests and the console. */
export interface Take {
  rolls: number;
  /** Per drop, in the order of the species' drops: what it gave, the item it was, and what was left in a bag. */
  readonly got: number[];
  readonly items: number[];
  readonly bagged: number[];
}

const HUMAN_SHAPE = { skel: HUMAN, ragdoll: HUMAN_RAGDOLL };

/** The gear a survivor's body is drawn in: what it wore as it died, with nothing in hand, as the entity's gear lays it out. */
const WORN = part(() => new Uint16Array(GEAR_COUNT));
/** What a survivor's body wore in its wardrobe as it died: per wardrobe slot, the item, its edition and its dye. */
const WARDROBE = part(() => new Uint32Array(WARDROBE_SLOTS * 3));

/** The wardrobe a survivor's body was left wearing (WARDROBE), or undefined for one that wore none. */
export function corpseWardrobe(rec: EntityRecord): Uint32Array | undefined {
  return rec.part(WARDROBE);
}

const NO_MOVERS: readonly RagdollMover[] = [];
export class Corpses {
  readonly ctx: CorpsesContext;
  onScavenge?: (eater: EntityRecord) => void;
  readonly seed: number;
  /** By record id, and by entity. */
  readonly bodies = new Map<number, Body>();
  private readonly byEnt = new Map<number, Body>();
  private readonly cars: RagdollMovers;
  /** Bodies whose ragdolls are still moving. */
  private readonly moving: Body[] = [];
  /** Bodies falling or sinking to where they will lie. */
  private readonly dropping: Body[] = [];
  /** Loaded from a save, to be asked once the world is whole whether anything holds them up. */
  private readonly loaded: Body[] = [];
  /** A submerged body keeps its own dimensions and sinks under ragdoll gravity. */
  private readonly sunk = new WeakMap<MoveParams, MoveParams>();
  /** Made by `fell`, waiting for the creature's entity to go. */
  private readonly laid = new Map<number, Body>();
  /** Blows that landed on a body, and the last one's yield. */
  blows = 0;
  readonly last: Take = { rolls: 0, got: [], items: [], bagged: [] };
  /** The distance along the ray of the body `cast` last found. */
  t = 0;
  private readonly rng: Rng;
  private readonly corpse: number;
  /** The survivor's kind, whose body lies as HUMAN_RAGDOLL. */
  private readonly survivor: number;
  private reach = PAD;
  /** Its kind in the deadline heap. */
  private readonly deadline: number;

  constructor(ctx: CorpsesContext, seed: number) {
    this.ctx = ctx;
    this.cars = new RagdollMovers(ctx.world);
    this.deadline = ctx.deadlines.kind("corpse", (a, stamp) => this.due(a, stamp));
    this.seed = seed;
    this.rng = new Rng(seed);
    ctx.containers?.onOpened.on((c, box) => this.unseal(box, c.pid));
    this.corpse = ctx.world.reg.index.get("core:corpse") ?? 0;
    this.survivor = ctx.world.reg.index.get("core:survivor") ?? -1;
  }

  get count(): number {
    return this.bodies.size;
  }

  /** The body whose entity is `e`, or undefined. */
  at(e: number): Body | undefined {
    return this.byEnt.get(e);
  }

  /** A survivor's fall that entity `e` dies in, taken from server/falls.ts. The host sets it. */
  handOff: (e: number) => FallenState | null = () => null;

  /** World loot, which seals a wild creature's body and rolls what it holds when it is first opened. The host sets it. */
  loot: Loot | null = null;

  /** Rolls a body's loot if it is still sealed: at its first opening, or when it is used up unopened. */
  private unseal(rec: EntityRecord, by: number): void {
    const b = this.bodies.get(rec.pid);
    if (b && this.loot?.sealed(rec)) this.loot.body(rec, b.kind, by);
  }

  /** Whether the body that is entity `e` is opened by the use key: every one but a survivor's, which carries nothing. */
  opens(e: number): boolean {
    return this.byEnt.get(e)?.kind !== this.survivor;
  }

  /** In ticks, under the rules now. */
  lifetime(): number {
    const rules = this.ctx.rules;
    return Math.max(1, Math.round(CORPSE_TICKS * rules.num("GlobalCorpseDecompositionTimeMultiplier") * rules.num("UseCorpseLifeSpanMultiplier")));
  }

  /**
   * `rec` died of `cause` (a CAUSE_ of server/survival.ts), struck last by `by` (a pid, or 0). Its body is still in the
   * world. A creature's becomes a body whatever killed it, and takes what it carried and its saddle; Death raises it once
   * the creature's entity is gone.
   */
  fell(rec: EntityRecord, cause: number, by: number, impact?: CorpseImpact): void {
    const { world, records, items, rules } = this.ctx;
    const reg = world.reg;
    const def = reg.defs[rec.kind];
    const e = records.entOf.get(rec.pid);
    if (this.corpse === 0 || def?.type !== "species" || (def.class !== "creature" && def.class !== "survivor" && !(def.class === "vehicle" && def.corpse)) || e === undefined) return;
    const ents = world.ents;
    const tick = world.tick;
    const young = rec.grown !== 0 && growthStep(rec.span, rec.grown, tick) < GROWN;
    const handed = this.handOff(e);
    const span = sizeSpan(ents.grown[e] !== 0 ? youngScale(reg.birthScale[rec.kind]!, ents.span[e]!, ents.grown[e]!, tick) : 1);
    const size = handed?.size ?? corpseSize(span);
    const name = rec.name !== "" ? rec.name : reg.ids[rec.kind]!.slice(reg.ids[rec.kind]!.indexOf(":") + 1);
    const body = records.create(this.corpse, name);
    body.x = wireX(ents.x[e]!);
    body.y = wireY(ents.y[e]!);
    body.z = wireX(ents.z[e]!);
    body.yaw = ents.yaw[e]! & 0xffc0;
    body.genome = rec.genome;
    // A survivor's body keeps its face and what it wore, though its things go to the cache. What it held falls with them.
    if (def.class === "survivor") {
      // Its hair as grown when it fell, which grows no more.
      const look = grownLook(rec, tick, world.hairRate) ?? ents.looks.get(e)?.slice();
      if (look) body.look = look;
      const worn = rec.inv && rec.inv.armor >= 0 ? rec.inv.item.subarray(rec.inv.armor, rec.inv.armor + ARMOR_SLOTS) : null;
      if (worn?.some((id) => id !== 0)) body.own(WORN).set(worn, GEAR_WORN);
      const inv = rec.inv, at = inv ? inv.wardrobe : -1;
      for (let k = 0; inv && at >= 0 && k < WARDROBE_SLOTS; k++) {
        if (inv.item[at + k] === 0) continue;
        const kept = body.own(WARDROBE);
        kept[k * 3] = inv.item[at + k]!;
        kept[k * 3 + 1] = inv.editionOf(at + k);
        kept[k * 3 + 2] = inv.dyeOf(at + k);
      }
    }
    // A slot for each of the creature's and one for its saddle. Items.move sets each stack's spoil clock for where it now lies.
    // A survivor's things go to the cache Death leaves (server/death.ts), so its body carries none.
    const inv = rec.inv && def.class !== "survivor" ? items.inv(rec) : null;
    if ((inv && inv.used() > 0) || (rec.saddle !== 0 && def.class !== "survivor")) {
      body.inv = new Inventory((inv ? inv.cap : 0) + 1);
      for (let s = 0; inv && s < inv.cap; s++) if (inv.item[s] !== 0) items.move(rec, s, body, s, 0);
      // A saddle was taken out of the ledger when it was put on, and comes back as it does when it is taken off.
      if (rec.saddle !== 0 && items.mint(body, rec.saddle, 1, rec.saddleQuality) === 1) rec.saddle = rec.saddleQuality = 0;
    }
    // A wild creature's body may hold loot. A tame's holds what it carried.
    if (def.class === "creature" && rec.team === 0) this.loot?.seal(body, wildLevels(rec.genome) + 1);
    const life = this.lifetime();
    body.expiresAt = tick + life;
    const of = def as SpeciesDef;
    const max = (of.corpse?.health ?? HEALTH) * size * rules.num("HarvestHealthMultiplier");
    // Survival clears rec.out as health runs out, so the body asks what the entity still shows.
    const survivor = rec.kind === this.survivor;
    // A body already in a fall keeps that pose and momentum when it dies.
    const out = handed ? false : rec.out || (ents.mflags[e]! & MF_OUT) !== 0 || (ents.cue[e]! & CUE_OUT) !== 0 || (survivor && ents.stance[e] === STANCE_PRONE);
    const b = this.make(body, rec.kind, max, max, young, size, out, !out && ents.mode[e] === MODE_FLYER, life);
    b.handed = handed;
    const rig = this.rigOf(rec.kind, size);
    if (!handed && impact && impact.victimPid === rec.pid && impact.victimHandle === makeHandle(e, ents.gen[e]!) && rig && rig.ragdoll.bone.length <= CORPSE_BODIES_MAX) {
      b.launch = impact;
      b.motionRevision = 1;
    }
    // A survivor has no death clip a client could lay it by, so its body is always sent as its ragdoll lies.
    if (survivor || handed) b.motionRevision = 1;
    if (b.wreck) {
      const v = ents.vrow[e]!;
      Object.assign(b.wreck, { qx: ents.vehicleQx[v]!, qy: ents.vehicleQy[v]!, qz: ents.vehicleQz[v]!, qw: ents.vehicleQw[v]!,
        vx: ents.vx[e]!, vy: ents.vy[e]!, vz: ents.vz[e]!,
        pitchRate: ents.vehiclePitchRate[v]!, yawRate: ents.vehicleYawRate[v]!, rollRate: ents.vehicleRollRate[v]! });
      if ("flooding" in b.wreck) {
        b.wreck.flooding = ents.vehicleFlooding[v]!; b.wreck.steering = ents.steering[v]!;
        b.wreck.payloadMass = body.inv ? items.inv(body).weight(items.table) : 0;
      }
    }
    // Off the ground with nothing under it, it falls on as it was going.
    if (!handed && !b.launch && (ents.flags[e]! & F_GROUNDED) === 0 && !this.held(b)) this.fallFrom(b, ents.vx[e]!, ents.vy[e]!, ents.vz[e]!, ents.yaw[e]!);
    this.save(b);
    this.laid.set(rec.pid, b);
  }

  /** How many bodies are falling or sinking now. */
  get falling(): number {
    return this.dropping.length;
  }

  /** Cheap send decision for an already-visible corpse. Zero means the ordinary stationary/falling path. */
  motionCarrier(e: number): number { return this.byEnt.get(e)?.carrier ?? 0; }

  motionRevision(e: number): number { return this.byEnt.get(e)?.motionRevision ?? 0; }

  /** Current whole-tick checkpoint, including one first seen long after its original impact. */
  motion(e: number, delivery?: "first" | "correction"): CorpseMotion | null {
    const b = this.byEnt.get(e), motion = b?.motion;
    // A recent keyframe costs less to send. Older arrivals start from the current tick.
    if (delivery && b?.published && b.moving && this.ctx.world.tick - b.published.tick < DISTURBED_TICKS) return b.published;
    return motion ? { revision: motion.revision, tick: this.ctx.world.tick, data: motion.data } : null;
  }

  /** An Ichthyornis can retrieve a fresh kill only before it enters the world as a corpse. */
  takeCatch(bird: EntityRecord, pid: number): void {
    const body = this.laid.get(pid);
    if (!body || body.left !== body.max || !body.left) return;
    this.laid.delete(pid);
    this.take(bird, body, body.left, 0, 1, true);
  }

  /** Death took the creature `pid`'s entity away: its body takes its place. */
  raise(pid: number): void {
    const b = this.laid.get(pid);
    if (!b) return;
    this.laid.delete(pid);
    this.place(b);
  }

  /** A body's record, loaded from a save. */
  restore(rec: EntityRecord): void {
    const s = rec.corpse;
    if (!s || this.ctx.world.reg.defs[s.species]?.type !== "species" || !(s.life > 0)) {
      // A body of a kind this build lacks goes with what it held.
      this.drop(rec);
      return;
    }
    rec.x = wireX(rec.x);
    rec.y = wireY(rec.y);
    rec.z = wireX(rec.z);
    rec.yaw &= 0xffc0;
    const b = this.make(rec, s.species, s.max, s.left, s.young, corpseSize(s.span), s.out, s.air, s.life);
    this.place(b);
    // A body saved while it fell lies where it was in the air until it is found to hang there, when the world is whole.
    if (!b.motionRevision) this.loaded.push(b);
  }

  /** The skeleton and ragdoll a body of `kind` lies as: its rig's, or a survivor's (shared/anim/human.ts); null for none. */
  private rigOf(kind: number, size: number): { readonly skel: Skeleton; readonly ragdoll: RagdollDef } | null {
    if (kind === this.survivor) return HUMAN_SHAPE;
    const rig = this.ctx.world.anims[kind]?.atSize(size).rig;
    return rig?.ragdoll ? { skel: rig, ragdoll: rig.ragdoll } : null;
  }

  private make(rec: EntityRecord, kind: number, max: number, left: number, young: boolean, size: number, out: boolean, air: boolean, life: number): Body {
    const rig = this.rigOf(kind, size);
    const def = this.ctx.world.reg.vehicle[kind];
    const wreck = def?.movement === "rotor" ? createHelicopter(def.spec, rec.x, rec.y, rec.z, yawOf16(rec.yaw), 0) : def?.movement === "boat" ? createBoat(def.spec, rec.x, rec.y, rec.z, yawOf16(rec.yaw), 0)
      : def?.movement === "jet" ? createJet(def.spec, rec.x, rec.y, rec.z, yawOf16(rec.yaw), 0) : null;
    if (wreck && "flooding" in wreck) { wreck.hullCondition = 0; wreck.engineCondition = 0; }
    const saved = rec.extra.get(WRECK_COMPONENT);
    if (wreck && saved) {
      const marine = "flooding" in wreck, version = marine ? 2 : 1, size = 1 + (WRECK_FIELDS.length + (marine ? BOAT_WRECK_FIELDS.length : 0)) * 4;
      if (saved[0] !== version || saved.length !== size) throw new Error(`wreck ${rec.pid}: its saved state is version ${saved[0]} in ${saved.length} bytes, and this build reads version ${version} in ${size}`);
      const view = new DataView(saved.buffer, saved.byteOffset, saved.byteLength);
      const values = Array.from({ length: (size - 1) / 4 }, (_, i) => view.getFloat32(1 + i * 4, true));
      if (!values.every(Number.isFinite)) throw new Error(`wreck ${rec.pid}: its saved state is unreadable`);
      for (let i = 0; i < WRECK_FIELDS.length; i++) wreck[WRECK_FIELDS[i]!] = values[i]!;
      wreckRotation.set([wreck.qx, wreck.qy, wreck.qz, wreck.qw]); quatNormalize(wreckRotation, 0);
      [wreck.qx, wreck.qy, wreck.qz, wreck.qw] = Array.from(wreckRotation) as [number, number, number, number];
      // A jet's wreck keeps up to the jet's own cap; a helicopter's or a boat's 120.
      if ("throttle" in wreck) clampJetWreck(wreck);
      else for (const field of ["vx", "vy", "vz"] as const) wreck[field] = Math.max(-120, Math.min(120, wreck[field]));
      for (const field of ["pitchRate", "yawRate", "rollRate"] as const) wreck[field] = Math.max(-5, Math.min(5, wreck[field]));
      if ("flooding" in wreck) {
        const fields = values.slice(WRECK_FIELDS.length);
        wreck.flooding = Math.max(0, Math.min(1, fields[0]!));
        wreck.steering = Math.max(-1, Math.min(1, fields[1]!));
        wreck.payloadMass = Math.max(0, Math.min(1e6, fields[2]!));
      }
    }
    let move = this.ctx.world.reg.move[kind]!;
    if (size !== 1 || move.aquatic) {
      const sized = { ...move, aquatic: false };
      copyMoveSize(sized, move, size);
      move = sized;
    }
    const b: Body = {
      rec, kind, e: -1, max, left, young, size, move, out, air, life, next: 0, stage: 0,
      x: rec.x, y: rec.y, z: rec.z, yaw: yawOf16(rec.yaw),
      fall: null, pose: !wreck && rig ? new Solved(rig.skel.bones) : null, moving: false, drop: null, dropped: 0, wreck,
      probe: null, clear: false, probed: false, thrown: null,
      launch: null, handed: null, motionRevision: rec.extra.has(CORPSE_MOTION_COMPONENT) ? 1 : 0, motionStanding: false, motionWorld: 0, motion: null, published: null, reach: PAD, sent: 0, touched: false,
    };
    this.bodies.set(rec.pid, b);
    return b;
  }

  /** Whether the ground, or something its kind's capsule could stand on, holds a body up where it is. */
  private held(b: Body): boolean {
    const world = this.ctx.world;
    if (b.wreck) {
      const def = world.reg.vehicle[b.kind]!;
      const hit = def.movement === "boat" && "flooding" in b.wreck
        ? boatWorld(world).blocked(b.wreck, { ...b.wreck, y: b.wreck.y - .035 }, def)
        : def.movement === "rotor" && "rotorRpm" in b.wreck
          ? helicopterWorld(world).blocked(b.wreck, { ...b.wreck, y: b.wreck.y - .035 }, helicopterWreckDefinition(def))
          : def.movement === "jet" && "throttle" in b.wreck ? jetWorld(world).blocked(b.wreck, { ...b.wreck, y: b.wreck.y - .035 }, def) : null;
      return !!hit && (hit.ny ?? 0) > .45;
    }
    return rests(world, b.x, b.y, b.z, b.move);
  }

  /** Sets body `b` falling from where it is, at the velocity given, facing `yaw` in 65536ths of a turn. */
  private fallFrom(b: Body, vx: number, vy: number, vz: number, yaw: number): void {
    const m = new Mover();
    m.kind = b.kind;
    m.x = b.x;
    m.y = b.y;
    m.z = b.z;
    m.vx = vx;
    m.vy = vy;
    m.vz = vz;
    m.yaw = yaw;
    b.drop = m;
    if (b.wreck) { b.wreck.vx = vx; b.wreck.vy = vy; b.wreck.vz = vz; }
    b.dropped = 0;
    b.fall = null;
  }

  /**
   * Gives a body its entity, its deadline, and its fall to where it will lie or, lying, its ragdoll. Its time runs and it
   * falls whether or not the store has room for it.
   */
  private place(b: Body): void {
    const { world, records } = this.ctx;
    const ents = world.ents;
    const rec = b.rec;
    this.schedule(b);
    if (b.drop) this.dropping.push(b);
    const e = ents.create(b.kind, b.x, b.y, b.z, F_PROP);
    if (e < 0) return;
    b.e = e;
    ents.yaw[e] = rec.yaw;
    ents.pid[e] = rec.pid;
    ents.setLook(e, rec.genome ? rec.genome.level : 1, rec.genome ? rec.genome.colors : null, rec.name);
    if (rec.look) ents.setBodyLook(e, rec.look);
    const worn = rec.part(WORN);
    if (worn) ents.setGear(e, worn);
    ents.setWardrobe(e, rec.part(WARDROBE) ?? null);
    ents.setYoung(e, sizeSpan(b.size), 0);
    records.entOf.set(rec.pid, e);
    this.byEnt.set(e, b);
    this.cue(b);
    this.wreckPose(b);
    if (b.drop) ents.anim[e] = FALLING;
    else this.lay(b);
  }

  /** Lays a body's ragdoll where it lies. */
  private lay(b: Body): void {
    if (b.wreck) return;
    const anim = this.ctx.world.anims[b.kind]?.atSize(b.size);
    const saved = b.rec.extra.get(CORPSE_MOTION_COMPONENT), checkpoint = saved ? decodeCorpseCheckpoint(saved) : null;
    const human = b.kind === this.survivor;
    // A survivor has no death clip: it goes limp standing, as one knocked down does (shared/anim/human-fall.ts).
    b.motionStanding = human || !!b.handed || !!b.launch || checkpoint?.standing === true;
    b.probe = null;
    const r = human && b.pose ? layHuman(b.x, b.y, b.z, b.yaw, b.out) : anim && b.pose ? layCorpse(anim, b.out, b.air, b.x, b.y, b.z, b.yaw, b.size, b.pose, b.motionStanding) : null;
    if (r) {
      b.fall = new Fall(r);
      if (saved && (!checkpoint || checkpoint.x !== b.x || checkpoint.y !== b.y || checkpoint.z !== b.z || checkpoint.yaw !== b.yaw || checkpoint.size !== b.size || checkpoint.out !== b.out || checkpoint.air !== b.air || !r.restore(checkpoint.state, checkpoint.awake))) {
        throw new Error(`corpse ${b.rec.pid}: invalid physical checkpoint`);
      }
      const continuing = !!checkpoint || !!b.handed;
      if (checkpoint) {
        b.fall.ticks = checkpoint.ticks;
        // Runtime vehicle handles can change across a save. Discover support again at the saved world pose.
        if (checkpoint.carrier) r.awake = true;
      }
      if (b.handed) {
        r.restore(b.handed.state, b.handed.awake);
        r.carrier = b.handed.carrier;
        b.fall.ticks = b.handed.ticks;
        b.handed = null;
      }
      if (b.launch) {
        const launch = b.launch;
        r.launch(launch.vx, launch.vy, launch.vz, launch.wx, launch.wy, launch.wz);
        b.launch = null;
      }
      if (b.thrown) {
        r.launch(b.thrown.vx, b.thrown.vy, b.thrown.vz, 0, 0, 0);
        b.thrown = null;
      }
      if (b.motionRevision) { this.updateMotion(b, false, continuing); r.pose(b.pose!); this.save(b); }
      if (!b.fall.still) this.wake(b);
    }
  }

  /** Move spatial interest and harvesting with the simulated root; publish topology/sleep transitions once. */
  private updateMotion(b: Body, wasMoving: boolean, continuing = false): void {
    const fall = b.fall!, r = fall.ragdoll, world = this.ctx.world;
    r.rootPosition(corpseRoot);
    b.x = b.rec.x = wireX(corpseRoot[0]!); b.y = b.rec.y = wireY(corpseRoot[1]!); b.z = b.rec.z = wireX(corpseRoot[2]!);
    r.rebase(b.x, b.y, b.z);
    b.reach = Math.max(PAD, r.reach(b.x, b.y, b.z));
    this.reach = Math.max(this.reach, b.reach);
    const revision = r.worldRevision(world), before = b.motionRevision;
    if (b.motion && (revision !== b.motionWorld || wasMoving === fall.still)) b.motionRevision++;
    // A vehicle pushing it is outside what a client can step alike: it is told again while that lasts, and as it ends.
    else if (b.motion && (r.carrier?.handle !== b.carrier || (r.touched && world.tick - b.sent >= DISTURBED_TICKS) || (b.touched && !r.touched))) b.motionRevision++;
    if (b.motionRevision !== before) b.sent = world.tick;
    b.carrier = r.carrier?.handle;
    b.touched = r.touched;
    b.motionWorld = revision;
    if (b.e >= 0) world.ents.setPosition(b.e, b.x, b.y, b.z);
    const publish = b.motion?.revision !== b.motionRevision;
    const checkpoint = { x: b.x, y: b.y, z: b.z, yaw: b.yaw, size: b.size, out: b.out, air: b.air,
      awake: r.awake, standing: b.motionStanding, carrier: r.carrier, ticks: fall.ticks, state: r.checkpoint() };
    // Unobserved terrain and sleep transitions must still replay exactly from an earlier revision.
    const round = publish && !continuing && (!b.motion || r.touched);
    const data = round ? packCorpseCheckpoint(checkpoint) : encodeCorpseCheckpoint(checkpoint);
    if (round) r.restore(checkpoint.state, r.awake);
    b.motion = { revision: b.motionRevision, tick: world.tick, data };
    if (publish) b.published = b.motion;
    b.rec.extra.set(CORPSE_MOTION_COMPONENT, data);
  }

  /**
   * One tick of a body's fall: its kind's capsule as the step moves a creature with nothing steering it and no way to jump,
   * in water weighing a quarter and slowed as a ragdoll's bodies are, so that it sinks. It lies where something holds it
   * up, where it can go no further, or after DROP_TICKS.
   */
  private descend(b: Body): void {
    const world = this.ctx.world;
    const m = b.drop!;
    const def = world.reg.vehicle[b.kind];
    if (b.wreck && (def?.movement === "rotor" || def?.movement === "boat" || def?.movement === "jet")) {
      if ("flooding" in b.wreck) b.wreck.payloadMass = b.rec.inv ? this.ctx.items.inv(b.rec).weight(this.ctx.items.table) : 0;
      const stopped = def.movement === "boat" && "flooding" in b.wreck
        ? stepBoatWreck(b.wreck, def, boatWorld(world))
        : def.movement === "jet" && "throttle" in b.wreck ? stepJetWreck(b.wreck, def, jetWorld(world))
        : def.movement === "rotor" && "rotorRpm" in b.wreck && stepHelicopterWreck(b.wreck, def, helicopterWorld(world));
      m.x = b.wreck.x; m.y = b.wreck.y; m.z = b.wreck.z;
      b.x = b.rec.x = m.x; b.y = b.rec.y = m.y; b.z = b.rec.z = m.z; b.dropped++;
      if (b.e >= 0) world.ents.setPosition(b.e, b.x, b.y, b.z);
      this.wreckPose(b);
      if (stopped || b.dropped >= DROP_TICKS) this.land(b);
      else this.save(b);
      return;
    }
    const [x, y, z] = [m.x, m.y, m.z];
    const landed = this.capsuleStep(m, b.move);
    b.dropped++;
    if (!landed && b.dropped < DROP_TICKS) {
      // Where its limp pose first meets the world, with its capsule still to fall well past it, it goes limp a tick
      // back, where the pose was clear, and falls on as its ragdoll: a capsule can drop into a place its limbs do
      // not fit. Where the pose only meets what the capsule is about to land on, it goes limp as it lands.
      if (!b.probed) {
        if (!this.touches(b, m)) b.clear = true;
        else {
          b.probed = true;
          b.probe = null;
          if (b.clear && this.fallsOn(m, b.move)) {
            b.thrown = { vx: m.vx, vy: m.vy, vz: m.vz };
            m.x = x; m.y = y; m.z = z;
            b.motionRevision = 1;
            this.land(b);
            return;
          }
        }
      }
      b.x = m.x;
      b.y = m.y;
      b.z = m.z;
      if (b.e >= 0) world.ents.setPosition(b.e, m.x, m.y, m.z);
      return;
    }
    this.land(b);
  }

  /** One tick of a capsule's fall or sinking, with nothing steering it. Returns whether it came to rest. */
  private capsuleStep(m: Mover, p: MoveParams): boolean {
    const world = this.ctx.world;
    let movement = p;
    const wet = m.y + p.height * 0.5 < world.hf.waterTop(m.x, m.y + p.height * 0.5, m.z);
    if (wet) {
      const cached = this.sunk.get(p);
      if (cached) movement = cached;
      else {
        movement = { ...p, gravity: WET_GRAVITY };
        this.sunk.set(p, movement);
      }
      m.vx = Math.fround(m.vx * WET_KEEP);
      m.vy = Math.fround(m.vy * WET_KEEP);
      m.vz = Math.fround(m.vz * WET_KEEP);
    }
    // Each tick it is a walker in the air, whatever the step made it the tick before.
    m.mode = MODE_WALK;
    m.stance = STANCE_STAND;
    m.grounded = false;
    m.mflags = MF_ROOTED;
    const [x, y, z] = [m.x, m.y, m.z];
    stepBody(world, m, 0, 0, m.yaw, 0, 0, movement, TICK_DT);
    return (m.x === x && m.y === y && m.z === z) || (m.vy <= 0 && rests(world, m.x, m.y, m.z, p));
  }

  /** Whether a capsule at `m` would fall more than FALL_ON further before it rests, looking LOOK_TICKS ahead. */
  private fallsOn(m: Mover, p: MoveParams): boolean {
    const ahead = Object.assign(new Mover(), m);
    for (let t = 0; t < LOOK_TICKS; t++) if (this.capsuleStep(ahead, p)) break;
    return m.y - ahead.y > FALL_ON;
  }

  /** Whether a falling body's limp pose, where its capsule `m` now is, lies more than TOUCH deep in the world. */
  private touches(b: Body, m: Mover): boolean {
    if (b.wreck || !b.pose) return false;
    let probe = b.probe;
    if (!probe) {
      const human = b.kind === this.survivor, anim = this.ctx.world.anims[b.kind]?.atSize(b.size);
      const rig = this.rigOf(b.kind, b.size);
      if (!rig || rig.ragdoll.bone.length > CORPSE_BODIES_MAX) return false;
      const scratch = new Solved(rig.skel.bones);
      const doll = human ? layHuman(m.x, m.y, m.z, b.yaw, b.out) : anim ? layCorpse(anim, b.out, b.air, m.x, m.y, m.z, b.yaw, b.size, scratch, false) : null;
      if (!doll) return false;
      probe = b.probe = { doll, x: m.x, y: m.y, z: m.z };
    } else {
      probe.doll.shift(m.x - probe.x, m.y - probe.y, m.z - probe.z);
      probe.x = m.x; probe.y = m.y; probe.z = m.z;
    }
    return probe.doll.deepest(this.ctx.world) > TOUCH;
  }

  /** A body that fell comes to rest: where it lies is what the wire carries, and its ragdoll is laid there. */
  private land(b: Body): void {
    const m = b.drop!;
    const rec = b.rec;
    b.drop = null;
    b.x = rec.x = wireX(m.x);
    // A rigid fin may be thinner than the view's position grid: round up beyond the native 8 mm contact tolerance,
    // so a sleeping wreck is not quantized into terrain and repeatedly woken by a sideways contact normal.
    b.y = rec.y = b.wreck ? Math.ceil((m.y + .008) * POS_UNITS) / POS_UNITS : wireY(m.y);
    b.z = rec.z = wireX(m.z);
    if (b.wreck) { b.wreck.x = b.x; b.wreck.y = b.y; b.wreck.z = b.z; b.wreck.vx = b.wreck.vy = b.wreck.vz = 0; }
    const ents = this.ctx.world.ents;
    if (b.e >= 0) {
      ents.setPosition(b.e, b.x, b.y, b.z);
      ents.anim[b.e] = 0;
    }
    this.save(b);
    this.lay(b);
  }

  private wreckPose(b: Body): void {
    if (!b.wreck || b.e < 0) return;
    const s = b.wreck, ents = this.ctx.world.ents, v = ents.vrow[b.e]!;
    ents.vehicleQx[v] = s.qx; ents.vehicleQy[v] = s.qy; ents.vehicleQz[v] = s.qz; ents.vehicleQw[v] = s.qw;
    ents.steering[v] = s.steering;
    ents.vehicleRotorRpm[v] = ents.vehicleEngineOn[v] = ents.vehicleRpm[v] = ents.vehicleCollective[v] = 0;
    ents.vehicleEngineCondition[v] = ents.vehicleRotorCondition[v] = 0;
    if ("flooding" in s) { ents.vehicleHullCondition[v] = 0; ents.vehicleFlooding[v] = s.flooding; }
  }

  private wake(b: Body): void {
    if (!b.moving) this.moving.push(b);
    b.moving = true;
  }

  /** Wakes the bodies lying within reach of vehicle `e`, so their next step meets it. */
  private wakeNear(e: number): void {
    const { ents, reg, dims } = this.ctx.world;
    const solid = solidOf(reg, ents.kind[e]!);
    if (!solid) return;
    const x = ents.x[e]!, z = ents.z[e]!, cx = Math.floor(x / CHUNK_SIZE), cz = Math.floor(z / CHUNK_SIZE), reach = solid.reach + PAD;
    for (let oz = -1; oz <= 1; oz++) for (let ox = -1; ox <= 1; ox++) {
      const kx = cx + ox, kz = cz + oz;
      if (kx < 0 || kz < 0 || kx >= dims.chunksX || kz >= dims.chunksZ) continue;
      for (let t = ents.chunkHead[kz * dims.chunksX + kx]!; t >= 0; t = ents.next[t]!) {
        const b = this.byEnt.get(t);
        if (!b || b.moving || !b.fall) continue;
        const dx = b.x - x, dz = b.z - z, far = reach + b.reach;
        if (dx * dx + dz * dz <= far * far) this.wake(b);
      }
    }
  }

  /** The decay stage: by what time has left of it or what harvesting has, whichever is further gone. */
  private cue(b: Body): void {
    const tick = this.ctx.world.tick;
    b.stage = Math.max(hurtStage(b.rec.expiresAt - tick, b.life), hurtStage(b.left, b.max));
    if (b.e < 0) return;
    const ents = this.ctx.world.ents;
    const cue = (CUE_DEAD | (b.stage << CUE_DECAY_SHIFT) | (b.out ? CUE_OUT : 0) | (b.air ? FELL : 0)) >>> 0;
    if (ents.cue[b.e] === cue) return;
    ents.cue[b.e] = cue;
    this.ctx.world.history.cued(b.e);
  }

  /** Its next deadline: the first tick a quarter more of its time has gone, or its end. */
  private schedule(b: Body): void {
    const tick = this.ctx.world.tick;
    const end = b.rec.expiresAt;
    let next = end;
    for (let k = 1; k <= 3; k++) {
      const at = Math.floor(end - (k * b.life) / 4) + 1;
      if (at > tick && at < next) next = at;
    }
    b.next = Math.max(next, tick + 1);
    this.ctx.deadlines.push(b.next, this.deadline, b.rec.pid, b.next);
  }

  /** A deadline of its kind came due. */
  due(pid: number, stamp: number): void {
    const b = this.bodies.get(pid);
    if (!b || b.next !== stamp) return;
    if (this.ctx.world.tick >= b.rec.expiresAt) {
      this.remove(b, false);
      return;
    }
    this.cue(b);
    this.schedule(b);
  }

  /** The two lifetime rules multiplied were `was` and are `is`. Rescales the time each body has left. */
  retime(was: number, is: number): void {
    if (was === is || !(was > 0)) return;
    const tick = this.ctx.world.tick;
    for (const b of this.bodies.values()) {
      if (b.rec.expiresAt <= tick) continue;
      b.rec.expiresAt = tick + leftAtPeriod(b.rec.expiresAt - tick, was, is);
      b.life = Math.max(1, Math.round((b.life * is) / was));
      this.save(b);
      this.cue(b);
      this.schedule(b);
    }
  }

  step(tick: number): void {
    if (this.laid.size > 0) for (const pid of [...this.laid.keys()]) this.raise(pid);
    const world = this.ctx.world;
    for (const b of this.loaded) {
      if (this.bodies.get(b.rec.pid) !== b || this.held(b)) continue;
      this.fallFrom(b, b.wreck?.vx ?? 0, b.wreck?.vy ?? 0, b.wreck?.vz ?? 0, b.rec.yaw);
      this.dropping.push(b);
      if (b.e >= 0) world.ents.anim[b.e] = FALLING;
    }
    this.loaded.length = 0;
    const dropping = this.dropping;
    let still = 0;
    for (const b of dropping) {
      if (!b.drop || this.bodies.get(b.rec.pid) !== b) continue;
      this.descend(b);
      if (b.drop) dropping[still++] = b;
    }
    dropping.length = still;
    // Bodies a vehicle drives at wake to meet it.
    for (const e of this.ctx.moved?.() ?? []) this.wakeNear(e);
    const moving = this.moving;
    let kept = 0;
    for (const b of moving) {
      const fall = b.fall;
      if (!fall || this.bodies.get(b.rec.pid) !== b) {
        b.moving = false;
        continue;
      }
      fall.ragdoll.movers = this.cars.near(fall.ragdoll);
      if (fall.tick(world)) {
        // A vehicle or a creature moving it is outside what clients lay alike: from now its checkpoint is sent.
        if (!b.motionRevision && fall.ragdoll.touched) b.motionRevision = 1;
        if (b.motionRevision) { this.updateMotion(b, true); this.save(b); }
        fall.ragdoll.pose(b.pose!);
      }
      if (!fall.still) moving[kept++] = b;
      else b.moving = false;
    }
    moving.length = kept;
    // One that sleeps wakes when something is built or taken where it lies.
    if (tick % SHAKE_TICKS !== 0) return;
    for (const b of this.bodies.values()) {
      if (b.wreck && !b.drop && !this.held(b)) {
        this.fallFrom(b, 0, 0, 0, b.rec.yaw); this.dropping.push(b);
        if (b.e >= 0) world.ents.anim[b.e] = FALLING;
        continue;
      }
      if (b.moving || !b.fall || b.fall.ragdoll.awake) continue;
      // A parked support may have disappeared without moving.
      b.fall.ragdoll.movers = b.fall.ragdoll.carrier ? this.cars.near(b.fall.ragdoll) : NO_MOVERS;
      if (b.fall.tick(world)) {
        if (b.motionRevision) { this.updateMotion(b, false); this.save(b); }
        b.fall.ragdoll.pose(b.pose!);
        this.wake(b);
      }
    }
  }

  /**
   * The body nearest along a ray, within `maxT`, as an entity index, or -1. `t` says how far along. A body with a rig is met
   * on its capsules as its ragdoll lays them, and one without on its box.
   */
  cast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): number {
    const world = this.ctx.world;
    const ents = world.ents;
    const dims = world.dims;
    this.t = maxT;
    if (this.byEnt.size === 0) return -1;
    const pad = this.reach;
    const x0 = Math.max(0, Math.floor((Math.min(ox, ox + dx * maxT) - pad) / 64));
    const x1 = Math.min(dims.chunksX - 1, Math.floor((Math.max(ox, ox + dx * maxT) + pad) / 64));
    const z0 = Math.max(0, Math.floor((Math.min(oz, oz + dz * maxT) - pad) / 64));
    const z1 = Math.min(dims.chunksZ - 1, Math.floor((Math.max(oz, oz + dz * maxT) + pad) / 64));
    let best = -1;
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        for (let i = ents.chunkHead[cz * dims.chunksX + cx]!; i >= 0; i = ents.next[i]!) {
          const b = this.byEnt.get(i);
          if (!b) continue;
          const fx = b.x - ox;
          const fy = b.y - oy;
          const fz = b.z - oz;
          if (fx * fx + fy * fy + fz * fz > (maxT + b.reach) * (maxT + b.reach)) continue;
          const t = this.ray(b, ox, oy, oz, dx, dy, dz, this.t);
          if (t < this.t) {
            this.t = t;
            best = i;
          }
        }
      }
    }
    return best;
  }

  /** Where a body's middle lies now: its ragdoll's first body, or a third of the way up its box. For aiming at it. */
  middle(b: Body): { x: number; y: number; z: number } {
    if (b.wreck) {
      vehiclePoint(b.wreck, [0, this.ctx.world.reg.bodyHeight[b.kind]! / 2, 0], wreckPoint);
      return { x: wreckPoint[0]!, y: wreckPoint[1]!, z: wreckPoint[2]! };
    }
    const bone = this.rigOf(b.kind, b.size)?.ragdoll.bone[0];
    if (!b.pose || !b.fall || bone === undefined) return { x: b.x, y: b.y + this.ctx.world.reg.bodyHeight[b.kind]! * b.size * 0.33, z: b.z };
    const s = detSin(b.yaw);
    const c = detCos(b.yaw);
    const px = b.pose.pos[bone * 3]! * b.size;
    const pz = b.pose.pos[bone * 3 + 2]! * b.size;
    return { x: b.x + c * px + s * pz, y: b.y + b.pose.pos[bone * 3 + 1]! * b.size, z: b.z + c * pz - s * px };
  }

  /** Where a ray meets the body that is entity `e` within `maxT`, or `maxT` if it misses or `e` is no body. */
  hit(e: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): number {
    const b = this.byEnt.get(e);
    return b ? this.ray(b, ox, oy, oz, dx, dy, dz, maxT) : maxT;
  }

  /** Where a ray meets body `b` within `maxT`, or `maxT`. */
  private ray(b: Body, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): number {
    const reg = this.ctx.world.reg;
    if (b.wreck) {
      const def = reg.vehicle[b.kind]!;
      return Math.min(maxT, rayVehicle(def, b.x, b.y, b.z, b.wreck.yaw, ox, oy, oz, dx, dy, dz, def.spec.height, b.wreck));
    }
    const rig = this.rigOf(b.kind, b.size);
    if (!rig || !b.pose || !b.fall) {
      const r = reg.bodyRadius[b.kind]! * b.size;
      const t = rayBox(ox, oy, oz, dx, dy, dz, b.x - r, b.y, b.z - r, b.x + r, b.y + reg.bodyHeight[b.kind]! * b.size, b.z + r);
      return t < maxT ? t : maxT;
    }
    // Into the body's space: its place undone, then its yaw (x' = c x + s z, z' = c z - s x), then its size.
    const s = detSin(b.yaw);
    const c = detCos(b.yaw);
    const rx = ox - b.x;
    const rz = oz - b.z;
    const k = 1 / b.size;
    const zone = rayZones(rig.skel, b.pose, (c * rx - s * rz) * k, (oy - b.y) * k, (s * rx + c * rz) * k, c * dx - s * dz, dy, s * dx + c * dz, maxT * k);
    return zone !== 0 && zoneHit.t * b.size < maxT ? zoneHit.t * b.size : maxT;
  }

  /**
   * `by` struck the body that is entity `e` for `damage` of harvest damage, with `tool` in hand (a content index, or 0 for
   * bare hands). Each roll's worth of damage gives one of its drops. The last blow counts whole, not cut to what is left, as
   * wikily.gg's harvest calculator counts ASA's. Returns false if `e` is no body.
   */
  struck(by: EntityRecord, e: number, damage: number, tool: number): boolean {
    const b = this.byEnt.get(e);
    if (!b || !(damage > 0)) return false;
    if (this.ctx.world.reg.ids[tool] === "core:tek_chainsaw") {
      const { items } = this.ctx, inv = items.inv(by);
      const slot = inv.hotbar + by.held;
      if (inv.hotbar < 0 || by.held < 0 || !items.cut(by, slot)) return false;
      this.take(by, b, damage, tool, 2 * (QUALITY_MUL[inv.quality[slot]!] ?? 1));
      items.wear(by, slot, 1);
      return true;
    }
    this.take(by, b, damage, tool);
    return true;
  }

  /** The yield of one blow on `b`, as `struck` gives it. Exposed for the tests that run it without a swing. */
  take(by: EntityRecord, b: Body, damage: number, tool: number, yieldScale = 1, catchOfBird = false): Take {
    const { world, items, rules, lists, progression } = this.ctx;
    const reg = world.reg;
    const def = reg.defs[b.kind] as SpeciesDef;
    const drops = def.drops ?? [];
    const last = this.last;
    last.rolls = 0;
    last.got.length = last.items.length = last.bagged.length = 0;
    if (drops.length === 0 || b.left <= 0) return last;
    this.blows++;
    const roll = def.corpse?.roll ?? ROLL;
    // A fractional roll lands by chance, so 1.6 rolls a blow is two in three blows of five.
    const exact = damage / roll;
    let rolls = Math.floor(exact);
    if (this.rng.float() < exact - rolls) rolls++;
    b.left -= damage;
    last.rolls = rolls;
    // Which drops this tool favours, and the weights it picks by.
    const on = tool !== 0 ? (reg.defs[tool] as ItemDef | undefined)?.tool?.on : undefined;
    let sum = 0;
    const weights: number[] = [];
    for (const d of drops) {
      const w = (d.weight ?? 1) * (on !== undefined && d.favoured === on ? FAVOUR : 1);
      weights.push(w);
      sum += w;
    }
    const counts = drops.map(() => 0);
    for (let n = 0; n < rolls; n++) {
      let pick = this.rng.float() * sum;
      let k = 0;
      while (k < drops.length - 1 && pick >= weights[k]!) pick -= weights[k++]!;
      const d = drops[k]!;
      counts[k] = counts[k]! + d.min + this.rng.int(d.max - d.min + 1);
    }
    const amount = rules.num("HarvestAmountMultiplier") * yieldScale;
    const each = lists?.multipliers("HarvestResourceItemAmountClassMultipliers");
    let gave = 0;
    for (let k = 0; k < drops.length; k++) {
      let item = reg.index.get(drops[k]!.item) ?? 0;
      if ((b.young || catchOfBird) && reg.youngItem[item]! !== 0) item = reg.youngItem[item]!;
      if (catchOfBird && reg.ids[item] === "core:meat_fish") item = reg.index.get("core:meat_fish_prime") ?? item;
      // A fraction of a piece is a chance of one.
      const exactN = counts[k]! * amount * (each?.get(item) ?? 1);
      let n = Math.floor(exactN);
      if (exactN > n && this.rng.float() < exactN - n) n++;
      let got = 0;
      let bagged = 0;
      if (n > 0 && item !== 0) {
        ({ got, bagged } = items.harvest(by, item, n));
        if (got + bagged > 0) items.bus.after(HARVEST, { pid: by.pid, node: reg.ids[b.kind]!, item: reg.ids[item]!, n: got + bagged });
      }
      last.got.push(got);
      last.items.push(item);
      last.bagged.push(bagged);
      gave += got + bagged;
    }
    if (gave > 0) progression?.addXp(by, XP, XP_HARVEST);
    if (gave > 0 && b.left <= 0 && reg.ids[by.kind] === "core:hyaenodon" && drops.some(d => d.item.startsWith("core:meat"))) this.onScavenge?.(by);
    if (b.left <= 0) this.remove(b, true);
    else {
      this.save(b);
      this.cue(b);
    }
    return last;
  }

  /** Writes a body's own state into its record, for the store. */
  private save(b: Body): void {
    b.rec.corpse = { species: b.kind, max: b.max, left: b.left, span: sizeSpan(b.size), young: b.young, out: b.out, air: b.air, life: b.life };
    if (b.wreck) {
      const marine = "flooding" in b.wreck;
      const bytes = new Uint8Array(1 + (WRECK_FIELDS.length + (marine ? BOAT_WRECK_FIELDS.length : 0)) * 4), view = new DataView(bytes.buffer); bytes[0] = marine ? 2 : 1;
      for (let i = 0; i < WRECK_FIELDS.length; i++) view.setFloat32(1 + i * 4, b.wreck[WRECK_FIELDS[i]!], true);
      if ("flooding" in b.wreck) for (let i = 0; i < BOAT_WRECK_FIELDS.length; i++) view.setFloat32(1 + (WRECK_FIELDS.length + i) * 4, b.wreck[BOAT_WRECK_FIELDS[i]!], true);
      b.rec.extra.set(WRECK_COMPONENT, bytes);
    }
    this.ctx.records.dirty.add(b.rec.pid);
  }

  /**
   * Takes a body out of the world. One used up leaves what it held in a cache where it lay. One that decayed takes what it
   * held with it, through the ledger, as a cache does.
   */
  remove(b: Body, usedUp: boolean): void {
    const { world, records, items, game, death, containers } = this.ctx;
    const rec = b.rec;
    for (const c of game.clients) {
      if (c?.open !== rec.pid) continue;
      if (containers) containers.close(c);
      else c.open = 0;
    }
    if (usedUp) this.unseal(rec, 0);
    // Its entity goes first, so the cache has its place in a full store.
    if (b.e >= 0) {
      this.byEnt.delete(b.e);
      world.ents.destroy(b.e);
      records.entOf.delete(rec.pid);
      b.e = -1;
    }
    if (usedUp && rec.inv && items.inv(rec).used() > 0 && death) {
      const inv = items.inv(rec);
      const cache = death.spill(b.x, b.y, b.z, `${rec.name}'s cache`);
      cache.inv = new Inventory(inv.cap);
      for (let s = 0; s < inv.cap; s++) if (inv.item[s] !== 0) items.move(rec, s, cache, s, 0);
    }
    if (rec.inv) items.burnAll(rec);
    b.fall = null;
    this.bodies.delete(rec.pid);
    records.delete(rec.pid);
  }

  /** A record that cannot be a body: what it held is burned through the ledger, and it goes. */
  private drop(rec: EntityRecord): void {
    if (rec.inv) this.ctx.items.burnAll(rec);
    this.ctx.records.delete(rec.pid);
  }
}

/** Whether the ground, or something a capsule of `p` could stand on, is within PROBE under it at (x, y, z). */
function rests(w: CollisionWorld, x: number, y: number, z: number, p: MoveParams): boolean {
  return y - groundUnder(w.hf, x, z, p.radius) <= PROBE || !Number.isNaN(restingAt(w, x, y, z, p.radius, p.height, PROBE, p.slopeCos));
}

/** What a survivor's body wore (WORN): one content id per armor slot. Its look is saved as every record's is. */
saved({
  name: "corpse-worn",
  has: (rec) => rec.part(WORN) !== undefined,
  write(rec, w, to) {
    const worn = rec.part(WORN)!;
    for (let k = GEAR_WORN; k < GEAR_COUNT; k++) w.varint(worn[k] === 0 ? 0 : to.toSaved[worn[k]!]!);
  },
  read(rec, r, from) {
    const worn = rec.own(WORN);
    // A piece this build lacks is not drawn.
    for (let k = GEAR_WORN; k < GEAR_COUNT; k++) {
      const v = r.varint();
      worn[k] = v === 0 ? 0 : (from.toRuntime[v] ?? 0);
    }
  },
});

/** What a survivor's body wore in its wardrobe (WARDROBE): each slot's item, edition and dye. */
saved({
  name: "corpse-wardrobe",
  has: (rec) => rec.part(WARDROBE) !== undefined,
  write(rec, w, to) {
    const kept = rec.part(WARDROBE)!;
    for (let k = 0; k < WARDROBE_SLOTS; k++) {
      const item = kept[k * 3]!;
      w.varint(item === 0 ? 0 : to.toSaved[item]!);
      w.varint(item === 0 ? 0 : kept[k * 3 + 1]!);
      w.varint(item === 0 ? 0 : kept[k * 3 + 2]!);
    }
  },
  read(rec, r, from) {
    const kept = rec.own(WARDROBE);
    for (let k = 0; k < WARDROBE_SLOTS; k++) {
      const v = r.varint();
      // A garment this build lacks is not drawn.
      const item = v === 0 ? 0 : (from.toRuntime[v] ?? 0);
      const edition = r.varint();
      const dye = r.varint();
      kept[k * 3] = item;
      kept[k * 3 + 1] = item === 0 ? 0 : edition;
      kept[k * 3 + 2] = item === 0 ? 0 : dye;
    }
  },
});

/** A creature's body (EntityRecord.corpse). A build without bodies has no core:corpse either, so it never passes over one. */
saved({
  name: "corpse",
  has: (rec) => rec.corpse !== null,
  write(rec, w, to) {
    const b = rec.corpse!;
    w.varint(to.toSaved[b.species]!);
    w.f64(b.max);
    w.f64(b.left);
    w.varint(b.span);
    w.bool(b.young);
    w.bool(b.out);
    w.uint53(b.life);
    w.bool(b.air);
  },
  read(rec, r, from) {
    // A body of a species this build lacks keeps 0, and Corpses lets it go with what it held.
    rec.corpse = { species: from.toRuntime[r.varint()] ?? 0, max: r.f64(), left: r.f64(), span: r.varint(), young: r.bool(), out: r.bool(), life: r.uint53(), air: r.bool() };
  },
});
