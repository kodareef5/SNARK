// Server settings that change content become one piece of data, the tuning. applyTuning applies it to the definitions,
// which then compile as usual (D90). The server sends its tuning in the welcome and the client derives the same registry.

import type { CraftFacet, Def, EngramDef, ItemDef, LevelsDef, NodeDef, SpeciesDef, StructureDef } from "./defs.ts";
import { TYRE_RANGES, type VehicleTyreSpec } from "../sim/vehicle-tyre.ts";
import { skateParams, type SkateParams } from "../sim/skate-params.ts";
import type { BreachTuning } from "../sim/breach-params.ts";
import { SUIT_ROWS, suitTuning, type SuitTuning } from "../sim/suit-params.ts";
import { MAX_BURN_SECONDS, MAX_LEVELS, MAX_NODE_HITS, MAX_SPOIL_HOURS, STAMINA_DEFAULT, compileContent, type Registry } from "./registry.ts";
import { cooldownTicks, isSkateboard, JET_SPEED_CAP, type JetSpec, type VehicleDefinition, type VehicleWeapons } from "../sim/vehicle.ts";
import { hashString } from "../hash.ts";
import { TICK_RATE } from "../coords.ts";
import { MAX_CONE } from "../sim/aim.ts";
import { FLIGHT_TICKS } from "../sim/projectiles.ts";

interface GatheringRate {
  readonly weight: number;
  readonly yield: number;
}

interface Gathering extends GatheringRate {
  readonly item: string;
  readonly others?: GatheringRate;
}

export interface Tuning {
  /** Multiplies every stack larger than one. */
  readonly stack?: number;
  /** One item's stack. `plain` leaves the multiplier out. */
  readonly stacks?: Readonly<Record<string, { readonly n: number; readonly plain?: boolean }>>;
  /** Seconds between secondary attacks by species. */
  readonly secondaryCooldown?: Readonly<Record<string, number>>;
  /** Weight and yield for a species' main resource and optionally its other listed resources. */
  readonly gathering?: Readonly<Record<string, Gathering>>;
  /** Base walking speed in metres per second by species. */
  readonly walkSpeed?: Readonly<Record<string, number>>;
  /** Ingredients by the item made, in place of its own. */
  readonly costs?: Readonly<Record<string, readonly { readonly item: string; readonly count: number }[]>>;
  /** Per engram: its level and cost, whether it is hidden, and the level at which it is learned automatically. */
  readonly engrams?: Readonly<Record<string, { readonly level?: number; readonly cost?: number; readonly hidden?: boolean; readonly auto?: number }>>;
  /** Every engram is learned when its level is reached, regardless of `engrams`. */
  readonly autoAll?: boolean;
  /** Only the engrams named in `engrams` are offered. */
  readonly onlyNamed?: boolean;
  /** Survivors: the experience each level takes (the first is level 1, at 0), the most they may have, and the engram points each level gives. */
  readonly xp?: readonly number[];
  readonly most?: number;
  readonly points?: readonly number[];
  /** Tames: the experience each level takes, and the most they may have. */
  readonly tameXp?: readonly number[];
  readonly tameMost?: number;
  /** Multiplies the stamina cost of sprinting and jumping. `staminaOf` gives one species its own multiplier instead. */
  readonly stamina?: number;
  readonly staminaOf?: Readonly<Record<string, number>>;
  /**
   * Multipliers on a species' stat curves, by stat name: the base, the worth of a wild level, the worth of a level given by
   * its owner (or, for a survivor, by itself), and its taming bonuses. `gains` is for every species and `gainsOf` replaces
   * it for one.
   */
  readonly gains?: Gains;
  readonly gainsOf?: Readonly<Record<string, Gains>>;
  /** Multiplies what imprinting adds to a tame's stats (BabyImprintingStatScaleMultiplier). */
  readonly imprint?: number;
  /** Multipliers on spoil time and on fuel burn time. */
  readonly spoil?: number;
  readonly fuel?: number;
  /** A station's own fuels' seconds, by the station's id and the fuel's id, before `fuel` multiplies them. */
  readonly burns?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** Multiplies the hits a node takes. */
  readonly nodeHits?: number;
  /** Seconds between a thruster car's boosts and between its flips (shared/sim/vehicle-thrusters.ts); 0 is none. */
  readonly thrusters?: { readonly boost?: number; readonly flip?: number };
  /**
   * The grip a wheel finds on a surface, by the surface's id ("asphalt", "mud"): the ground's own surfaces
   * (shared/world/vehicle-surface.ts) and every road piece of that surface.
   */
  readonly surfaces?: Readonly<Record<string, number>>;
  /** The same surfaces' rolling resistance (a share of weight) and air-like drag (per (m/s)²), by the surface's id. */
  readonly surfaceRolling?: Readonly<Record<string, number>>;
  readonly surfaceDrag?: Readonly<Record<string, number>>;
  readonly skate?: Readonly<Partial<SkateParams>>;
  readonly breach?: Readonly<Partial<BreachTuning>>;
  /** Values that override the flight suit defaults for every survivor. */
  readonly suit?: Readonly<Partial<Record<keyof SuitTuning, number>>>;
  /** A vehicle's health, flight, handling and fitted weapons, by its content id, where the server's settings change them. */
  readonly vehicles?: Readonly<Record<string, VehicleTuning>>;
  /** Multipliers for every car and boat: top and reverse speed, tyre grip, and steering lock. A vehicle's own tuning wins. */
  readonly vehicleSpeed?: number;
  readonly vehicleGrip?: number;
  readonly vehicleSteer?: number;
  /** A hand weapon's or its round's flight, harm and cone, by the item's id. */
  readonly arms?: Readonly<Record<string, WeaponTuning>>;
  /** A built piece's health and slots, and a turret's shots, by the structure's id. */
  readonly pieces?: Readonly<Record<string, PieceTuning>>;
}

/**
 * What may be tuned of a built piece. A turret's `damage` is what one of its rounds does, before the turret settings'
 * multiplier; `period` is in ticks between shots, `rounds` the ammunition a shot spends, `turn` radians a second.
 */
export interface PieceTuning {
  readonly refiningSpeed?: number;
  readonly refiningYield?: number;
  readonly hp?: number;
  readonly slots?: number;
  readonly damage?: number;
  readonly period?: number;
  readonly rounds?: number;
  readonly turn?: number;
}

/** What may be tuned of a vehicle. Each is left as the content has it where not given. */
export interface VehicleTuning extends Partial<VehicleTyreSpec> {
  readonly health?: number;
  /** A jet's speeds, metres a second: on military thrust, on its burner, and where it stalls. A car's or boat's top speed is `top`. */
  readonly cruise?: number;
  readonly top?: number;
  readonly stall?: number;
  readonly gLimit?: number;
  readonly cannon?: { readonly rounds?: number; readonly damage?: number; readonly interval?: number };
  readonly missiles?: { readonly count?: number; readonly damage?: number; readonly blast?: number; readonly lock?: number; readonly range?: number; readonly speed?: number; readonly reload?: number };
  /** A car or boat: metres a second backwards, and a multiplier on its engine's torque or its boat's thrust. */
  readonly reverse?: number;
  readonly power?: number;
  /** A car: braking, steering lock in radians and how fast it turns to it, tyre grip front and rear, handbrake grip, kilograms. */
  readonly brake?: number;
  readonly steer?: number;
  readonly steerRate?: number;
  readonly frontGrip?: number;
  readonly rearGrip?: number;
  readonly handbrakeGrip?: number;
  readonly mass?: number;
}

/** What may be tuned of a hand weapon (its cone, in degrees) or of its round (metres a second, damage, blast metres). */
export interface WeaponTuning {
  readonly speed?: number;
  readonly damage?: number;
  readonly blast?: number;
  readonly spreadHip?: number;
  readonly spreadAim?: number;
}

/** What a vehicle's tuning makes of the items it fires, by the item's id. */
interface ArmTuning {
  damage?: number;
  blast?: number;
  speed?: number;
  clip?: number;
  interval?: number;
  reload?: number;
}

/** A vehicle species as tuned, and what it makes of its weapons' items into `arms`. Speeds keep stall < cruise < top. */
function tunedVehicle(d: SpeciesDef, vt: VehicleTuning, arms: Map<string, ArmTuning>): SpeciesDef {
  const vehicle = d.vehicle;
  if (!vehicle) return d;
  let stats = d.stats;
  if (isNumber(vt.health) && stats?.health) stats = { ...stats, health: [within(vt.health, 1, 1e7), stats.health[1], stats.health[2]] };
  let next: VehicleDefinition = vehicle;
  if (vehicle.movement === "jet" && (isNumber(vt.top) || isNumber(vt.cruise) || isNumber(vt.stall) || isNumber(vt.gLimit))) {
    const spec: JetSpec = vehicle.spec;
    const topSpeed = isNumber(vt.top) ? within(vt.top, spec.rotateSpeed + 2, JET_SPEED_CAP) : spec.topSpeed;
    const cruiseSpeed = within(isNumber(vt.cruise) ? vt.cruise : spec.cruiseSpeed, spec.rotateSpeed + 1, topSpeed - 1);
    const stallSpeed = within(isNumber(vt.stall) ? vt.stall : spec.stallSpeed, spec.vtolSpeed, cruiseSpeed - 1);
    const gLimit = isNumber(vt.gLimit) ? within(vt.gLimit, 1, 12) : spec.gLimit;
    next = { ...vehicle, spec: { ...spec, topSpeed, maxForward: topSpeed, cruiseSpeed, stallSpeed, gLimit } };
  }
  const weapons: VehicleWeapons | undefined = next.weapons;
  const c = vt.cannon, m = vt.missiles;
  if (weapons?.cannon && c) {
    const cannon = { ...weapons.cannon };
    if (isNumber(c.rounds)) cannon.rounds = whole(c.rounds, 1, 65535);
    if (isNumber(c.interval)) cannon.interval = within(c.interval, 0.02, 10);
    next = { ...next, weapons: { ...next.weapons, cannon } };
    // The item's clip says at most 255: the drum itself holds what the tuning says.
    arms.set(cannon.weapon, { clip: Math.min(255, cannon.rounds), interval: cannon.interval });
    if (isNumber(c.damage)) arms.set(cannon.ammo, { damage: within(c.damage, 0, 100000) });
  }
  if (weapons?.missiles && m) {
    const missiles = { ...weapons.missiles };
    if (isNumber(m.count)) missiles.count = whole(m.count, 1, 255);
    if (isNumber(m.reload)) missiles.reload = within(m.reload, 0.1, 3600);
    if (isNumber(m.lock)) missiles.lock = within(m.lock, 0.1, 30);
    if (isNumber(m.range)) missiles.range = within(m.range, 50, 3000);
    if (isNumber(m.speed)) missiles.speed = within(m.speed, 20, 400);
    next = { ...next, weapons: { ...next.weapons, missiles } };
    arms.set(missiles.weapon, { clip: missiles.count, reload: missiles.reload });
    arms.set(missiles.ammo, { ...(isNumber(m.damage) ? { damage: within(m.damage, 0, 100000) } : {}), ...(isNumber(m.blast) ? { blast: within(m.blast, 0.5, 60) } : {}), speed: missiles.speed });
  }
  if (next === vehicle && stats === d.stats) return d;
  return { ...d, ...(stats ? { stats } : {}), vehicle: next };
}

/** The every-vehicle multipliers, each 1 where not given. */
interface Handling { speed: number; grip: number; steer: number }

/**
 * A car's or boat's handling: the every-vehicle multipliers, then its own tuning, which is taken as it is. Kept within what
 * validateVehicleSpec and validateBoatSpec accept. A jet, a rotor, or a vehicle nothing tunes is returned as it was.
 */
function tunedHandling(d: SpeciesDef, vt: VehicleTuning | undefined, all: Handling): SpeciesDef {
  const vehicle = d.vehicle;
  if (!vehicle || vehicle.movement === "jet" || vehicle.movement === "rotor") return d;
  const plain = all.speed === 1 && all.grip === 1 && all.steer === 1;
  const own = vt ?? {};
  const has = (k: keyof VehicleTuning): boolean => isNumber(own[k]);
  if (plain && !["top", "reverse", "power", "brake", "steer", "steerRate", "frontGrip", "rearGrip", "handbrakeGrip", "mass", ...Object.keys(TYRE_RANGES)].some((k) => has(k as keyof VehicleTuning))) return d;
  const pick = (k: keyof VehicleTuning, scaled: number, least: number, most: number): number => within(has(k) ? (own[k] as number) : scaled, least, most);
  if (vehicle.movement === "boat") {
    const s = vehicle.spec;
    const top = pick("top", s.maxForward * all.speed, 1, 70);
    // Drag grows with the square of speed. A boat given a faster top speed of its own is given the thrust to reach
    // it; the every-vehicle multiplier scales the thrust both ways, and with it the speed the boat settles at.
    const faster = has("top") ? (top > s.maxForward ? (top / s.maxForward) ** 2 : 1) : all.speed ** 2;
    const power = (has("power") ? within(own.power!, 0.1, 10) : 1) * faster;
    const spec = {
      ...s,
      maxForward: top,
      // Only a top speed set for this boat is held to. The every-vehicle multiplier scales its thrust, and so its speed.
      ...(has("top") ? { governed: true } : {}),
      maxReverse: pick("reverse", s.maxReverse * all.speed, 0.5, 15),
      maxSteer: pick("steer", s.maxSteer * all.steer, 0.05, 0.95),
      steerRate: pick("steerRate", s.steerRate, 0.1, 20),
      ...(power !== 1 ? { thrust: s.thrust * power, reverseThrust: s.reverseThrust * power } : {}),
    };
    return { ...d, vehicle: { ...vehicle, spec } };
  }
  const s = vehicle.spec;
  let tyre = s.tyre;
  if (tyre) {
    const next = { ...tyre };
    for (const k of Object.keys(TYRE_RANGES) as (keyof VehicleTyreSpec)[]) {
      const [lo, hi] = TYRE_RANGES[k];
      next[k] = pick(k, tyre[k], lo, hi);
    }
    tyre = next;
  }
  const skateboard = vehicle.frame === "skateboard";
  const power = has("power") ? within(own.power!, 0.1, 10) : 1;
  const drivetrain = s.drivetrain && power !== 1 ? { ...s.drivetrain, torqueCurve: s.drivetrain.torqueCurve.map(([rpm, nm]) => [rpm, Math.min(10000, nm * power)] as const) } : s.drivetrain;
  const spec = {
    ...s,
    ...(tyre && { tyre }),
    maxForward: pick("top", s.maxForward * all.speed, 1, 90),
    maxReverse: skateboard && s.maxReverse === 0 ? 0 : pick("reverse", s.maxReverse * all.speed, 0.5, 30),
    // A car without a drivetrain takes its push from `acceleration`.
    ...(s.drivetrain ? {} : { acceleration: within(s.acceleration * power, 0.1, 100) }),
    ...(drivetrain ? { drivetrain } : {}),
    brake: pick("brake", s.brake, 0.5, 100),
    maxSteer: pick("steer", s.maxSteer * all.steer, 0.05, 1.15),
    steerRate: pick("steerRate", s.steerRate, 0.1, 20),
    frontGrip: pick("frontGrip", (s.frontGrip ?? 1.08) * all.grip, 0.05, 10),
    rearGrip: pick("rearGrip", (s.rearGrip ?? 1.05) * all.grip, 0.05, 10),
    ...(has("handbrakeGrip") ? { handbrakeGrip: within(own.handbrakeGrip!, 0.01, 1) } : {}),
    ...(has("mass") && s.mass !== undefined ? { mass: within(own.mass!, skateboard ? 1 : 50, 1000000) } : {}),
  };
  return { ...d, vehicle: { ...vehicle, spec } };
}

/** An item as the hand weapons' tuning makes it: its round's flight and harm, or its own cone. */
function tunedArm(d: ItemDef, a: WeaponTuning): ItemDef {
  const out: { -readonly [K in keyof ItemDef]: ItemDef[K] } = { ...d };
  if (d.ammo) {
    const am = d.ammo;
    out.ammo = {
      ...am,
      ...(isNumber(a.damage) ? { damage: within(a.damage, 0, 100000) } : {}),
      // A round with no speed lands the tick it is fired, and one with no blast has none: neither is given one here.
      // Never so slow its flight's time runs out short of its reach.
      ...(isNumber(a.speed) && am.speed !== undefined ? { speed: within(a.speed, Math.max(1, (am.reach ?? 0) / (FLIGHT_TICKS / TICK_RATE)), 1000) } : {}),
      ...(isNumber(a.blast) && am.blast !== undefined ? { blast: within(a.blast, 0.5, 60) } : {}),
    };
  }
  if (d.weapon && (d.weapon.kind === "gun" || d.weapon.kind === "bow") && (isNumber(a.spreadHip) || isNumber(a.spreadAim))) {
    const sp = d.weapon.spread ?? { hip: 0, aim: 0 };
    out.weapon = { ...d.weapon, spread: { ...sp, ...(isNumber(a.spreadHip) ? { hip: within(a.spreadHip, 0, MAX_CONE) } : {}), ...(isNumber(a.spreadAim) ? { aim: within(a.spreadAim, 0, MAX_CONE) } : {}) } };
  }
  return out;
}

/** The least and the most grip a surface may be tuned to, as a surface's own check has them (validVehicleSurface). */
export const GRIP_LEAST = 0.05, GRIP_MOST = 30;

/** The grips of a tuning's surfaces that are numbers, each within its range. Null if there are none. */
function surfaceGrips(t: Tuning): Record<string, number> | null {
  return surfaceTable(t.surfaces, GRIP_LEAST, GRIP_MOST);
}

/** The most rolling resistance and drag a surface may be tuned to, as validVehicleSurface has them. */
export const ROLLING_MOST = 10, DRAG_MOST = 1;

/** A tuning's numbers by surface id, each within its range. Null if there are none. */
function surfaceTable(of: unknown, least: number, most: number): Record<string, number> | null {
  if (of === null || typeof of !== "object" || Array.isArray(of)) return null;
  const given = of as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const id of Object.keys(given).sort()) if (isNumber(given[id])) out[id] = within(given[id], least, most);
  return Object.keys(out).length > 0 ? out : null;
}

export interface Gains {
  readonly base?: Readonly<Record<string, number>>;
  readonly wild?: Readonly<Record<string, number>>;
  readonly tamed?: Readonly<Record<string, number>>;
  /** Multipliers on a species' taming bonuses, Ta and Tm (SpeciesDef.tameBonus). */
  readonly add?: Readonly<Record<string, number>>;
  readonly affinity?: Readonly<Record<string, number>>;
}

const MULTIPLIERS: readonly (keyof Tuning)[] = ["stack", "stamina", "spoil", "fuel", "nodeHits", "vehicleSpeed", "vehicleGrip", "vehicleSteer", "imprint"];

/** Key-sorted JSON, so the same tuning gives the same text regardless of property order. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v !== null && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return "{" + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canonical(o[k])).join(",") + "}";
  }
  return JSON.stringify(v);
}

/**
 * The text sent to a client, which also identifies a tuning. Entries that change nothing (a multiplier of 1, an empty
 * table, a switch that is off) are left out, and a tuning that changes nothing is "".
 */
export function tuningText(t: Tuning): string {
  const kept: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(t)) {
    if (v === undefined || v === null || v === false) continue;
    if ((MULTIPLIERS as readonly string[]).includes(k) && v === 1) continue;
    if ((k === "most" || k === "tameMost") && !(v > 0)) continue;
    if (typeof v === "object" && Object.keys(v).length === 0) continue;
    // Gains with no stat in any part change nothing.
    if (k === "gains" && Object.values(v as Gains).every((of) => of === undefined || Object.keys(of).length === 0)) continue;
    kept[k] = v;
  }
  return Object.keys(kept).length === 0 ? "" : canonical(kept);
}

/** Returns null if the text is not a tuning. "" is the tuning that changes nothing. */
export function parseTuning(text: string): Tuning | null {
  if (text === "") return {};
  try {
    const v: unknown = JSON.parse(text);
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Tuning) : null;
  } catch {
    return null;
  }
}

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** A multiplier. Anything but a number of 0 or more becomes 1. */
const factor = (v: unknown): number => (isNumber(v) && v >= 0 ? v : 1);
const whole = (v: number, least: number, most: number): number => Math.min(most, Math.max(least, Math.round(v)));
const within = (v: number, least: number, most: number): number => Math.min(most, Math.max(least, v));

/** A level table begins at 0, rises, and has 2 to MAX_LEVELS entries. Returns null for anything else. */
function levelTable(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length < 2 || v.length > MAX_LEVELS || v[0] !== 0) return null;
  for (let i = 1; i < v.length; i++) if (!isNumber(v[i]) || !(v[i] > v[i - 1])) return null;
  return v as number[];
}

/**
 * A survivor wears the suit, and so may a civilian (one the server flies): each takes the tuning's numbers, held to their
 * ranges. Any other species is returned as it was.
 */
function tunedSuit(d: SpeciesDef, t: Tuning["suit"]): SpeciesDef {
  if ((d.class !== "survivor" && d.class !== "civilian") || t === null || typeof t !== "object") return d;
  const given = suitTuning(t);
  const changed: Partial<Record<keyof SuitTuning, number>> = {};
  for (const r of SUIT_ROWS) if (given[r.key] !== r.def) changed[r.key] = given[r.key];
  return Object.keys(changed).length === 0 ? d : { ...d, suit: changed };
}

/** A thruster car's two cooldowns from the tuning's seconds; any other species, or a tuning without them, is returned as it was. */
function tunedThrusters(d: SpeciesDef, t: Tuning["thrusters"]): SpeciesDef {
  const vehicle = d.vehicle, spec = vehicle && "spec" in vehicle ? vehicle.spec : undefined;
  const thrusters = spec && "thrusters" in spec ? spec.thrusters : undefined;
  if (!vehicle || !spec || !thrusters || t === null || typeof t !== "object") return d;
  const boostCooldownTicks = isNumber(t.boost) && t.boost >= 0 ? cooldownTicks(t.boost) : thrusters.boostCooldownTicks;
  const flipCooldownTicks = isNumber(t.flip) && t.flip >= 0 ? cooldownTicks(t.flip) : thrusters.flipCooldownTicks;
  if (boostCooldownTicks === thrusters.boostCooldownTicks && flipCooldownTicks === thrusters.flipCooldownTicks) return d;
  return { ...d, vehicle: { ...vehicle, spec: { ...spec, thrusters: { ...thrusters, boostCooldownTicks, flipCooldownTicks } } } as typeof vehicle };
}

/**
 * Never fails. It clamps a number out of range and skips an unknown name (server/settings/tune.ts reports those).
 * Definitions it leaves alone are returned as the same objects.
 */
export function applyTuning(defs: readonly Def[], t: Tuning): Def[] {
  const items = new Set(defs.flatMap((d) => (d.type === "item" ? [d.id] : [])));
  const stack = factor(t.stack);
  const spoil = factor(t.spoil);
  const fuel = factor(t.fuel);
  const nodeHits = factor(t.nodeHits);
  const stamina = factor(t.stamina);
  const record = <T>(v: unknown): Readonly<Record<string, T>> => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, T>) : {});
  const stacks = record<{ n?: unknown; plain?: unknown }>(t.stacks);
  const secondaryCooldown = record<number>(t.secondaryCooldown);
  const gathering = record<Gathering>(t.gathering);
  const walkSpeed = record<number>(t.walkSpeed);
  const costs = record<unknown>(t.costs);
  const engrams = record<{ level?: unknown; cost?: unknown; hidden?: unknown; auto?: unknown }>(t.engrams);
  const staminaOf = record<unknown>(t.staminaOf);
  const gains = record<unknown>(t.gains);
  const gainsOf = record<unknown>(t.gainsOf);
  const burns = record<unknown>(t.burns);
  const gain = (g: Readonly<Record<string, unknown>>, part: string, stat: string, least: number): number => {
    const v = record<unknown>(g[part])[stat];
    return isNumber(v) && v >= least ? v : 1;
  };
  /** A base multiplier below 1e-6 is ignored, because no body can have a stat base of 0. */
  const curved = (curve: readonly [number, number, number], stat: string, g: Readonly<Record<string, unknown>>): readonly [number, number, number] => {
    const base = gain(g, "base", stat, 1e-6);
    const wild = gain(g, "wild", stat, 0);
    const tamed = gain(g, "tamed", stat, 0);
    return base === 1 && wild === 1 && tamed === 1 ? curve : [curve[0] * base, curve[1] * wild, curve[2] * tamed];
  };
  const bonused = (pair: readonly [number, number], stat: string, g: Readonly<Record<string, unknown>>): readonly [number, number] => {
    const add = gain(g, "add", stat, 0);
    const affinity = gain(g, "affinity", stat, 0);
    return add === 1 && affinity === 1 ? pair : [pair[0] * add, pair[1] * affinity];
  };
  const xp = levelTable(t.xp);
  const tameXp = levelTable(t.tameXp);
  const grips = surfaceGrips(t);
  const rolling = surfaceTable(t.surfaceRolling, 0, ROLLING_MOST);
  const drag = surfaceTable(t.surfaceDrag, 0, DRAG_MOST);
  const handling: Handling = { speed: factor(t.vehicleSpeed), grip: factor(t.vehicleGrip), steer: factor(t.vehicleSteer) };
  const weapons = record<WeaponTuning>(t.arms);
  const pieces = record<PieceTuning>(t.pieces);
  // A turret's damage is its gun's power over the round it fires.
  const byId = new Map(defs.map((d) => [d.id, d] as const));
  const gunPower = new Map<string, number>();
  for (const d of defs) {
    const own = d.type === "structure" && d.mount && Object.hasOwn(pieces, d.id) ? pieces[d.id]! : undefined;
    if (!own || !isNumber(own.damage) || d.type !== "structure") continue;
    const gun = byId.get(d.mount!.weapon) as ItemDef | undefined;
    const round = gun?.weapon?.ammo?.[0] ? (byId.get(gun.weapon.ammo[0]) as ItemDef | undefined) : undefined;
    const base = round?.ammo?.damage ?? 0;
    if (base > 0) gunPower.set(d.mount!.weapon, within(own.damage, 0, 100000) / base);
  }
  // Vehicles first: what their tuning makes of the items they fire is applied to those items below.
  const vehicles = record<VehicleTuning>(t.vehicles);
  const arms = new Map<string, ArmTuning>();
  const tunedVehicles = new Map<string, SpeciesDef>();
  for (const d of defs) if (d.type === "species" && d.vehicle && Object.hasOwn(vehicles, d.id)) tunedVehicles.set(d.id, tunedVehicle(d, vehicles[d.id]!, arms));

  /** An item as a vehicle's tuning makes it, before what tunes every item. */
  const armed = (d: ItemDef): ItemDef => {
    const a = arms.get(d.id);
    if (!a) return d;
    const out: { -readonly [K in keyof ItemDef]: ItemDef[K] } = { ...d };
    if (d.weapon && (a.clip !== undefined || a.interval !== undefined || a.reload !== undefined)) out.weapon = { ...d.weapon, ...(a.clip !== undefined ? { clip: a.clip } : {}), ...(a.interval !== undefined ? { interval: a.interval } : {}), ...(a.reload !== undefined ? { reload: a.reload } : {}) };
    if (d.ammo && (a.damage !== undefined || a.blast !== undefined || a.speed !== undefined)) out.ammo = { ...d.ammo, ...(a.damage !== undefined ? { damage: a.damage } : {}), ...(a.blast !== undefined ? { blast: a.blast } : {}), ...(a.speed !== undefined && d.ammo.speed !== undefined ? { speed: a.speed } : {}) };
    return out;
  };

  return defs.map((given): Def => {
    const vehicleArmed = given.type === "item" ? armed(given) : given;
    const handArmed = vehicleArmed.type === "item" && Object.hasOwn(weapons, vehicleArmed.id) ? tunedArm(vehicleArmed, weapons[vehicleArmed.id]!) : vehicleArmed;
    const power = handArmed.type === "item" && handArmed.weapon ? gunPower.get(handArmed.id) : undefined;
    const d = power !== undefined && handArmed.type === "item" ? { ...handArmed, weapon: { ...handArmed.weapon!, power } } : handArmed;
    if (d.type === "item") {
      // An item that cannot stack because it wears out or holds rounds stays so. A stack above 1 never tunes down to 1.
      const single = (d.weapon !== undefined || d.wear !== undefined || d.tool !== undefined) && d.weapon?.kind !== "thrown";
      const own = Object.hasOwn(stacks, d.id) ? stacks[d.id] : undefined;
      let n = d.stack;
      if (single) n = d.stack;
      else if (own && isNumber(own.n) && own.n >= 1) n = whole(own.n * (own.plain === true ? 1 : stack), d.stack > 1 ? 2 : 1, 65535);
      else if (d.stack > 1) n = whole(d.stack * stack, 2, 65535);
      const out: { -readonly [K in keyof ItemDef]: ItemDef[K] } = { ...d, stack: n };
      // The floors keep the tuned values above 0, which compileContent requires.
      if (d.spoilHours !== undefined) out.spoilHours = within(d.spoilHours * spoil, 1e-4, MAX_SPOIL_HOURS);
      if (d.fuel !== undefined) out.fuel = within(d.fuel * fuel, 0.05, MAX_BURN_SECONDS);
      // What it is made of, where the server says otherwise.
      const list = d.craft && Object.hasOwn(costs, d.id) ? costs[d.id] : undefined;
      if (Array.isArray(list)) {
        const needs: CraftFacet["needs"][number][] = [];
        for (const need of list as { item?: unknown; count?: unknown }[]) {
          if (need === null || typeof need !== "object" || typeof need.item !== "string" || !items.has(need.item) || !isNumber(need.count) || !(need.count > 0)) continue;
          if (!needs.some((have) => have.item === need.item)) needs.push({ item: need.item, count: whole(need.count, 1, 65535) });
        }
        if (needs.length > 0) out.craft = { ...d.craft!, needs };
      }
      return out.stack === d.stack && out.spoilHours === d.spoilHours && out.fuel === d.fuel && out.craft === d.craft ? d : out;
    }
    if (d.type === "engram") {
      const out: { -readonly [K in keyof EngramDef]: EngramDef[K] } = { ...d };
      if (t.autoAll === true) out.auto = d.level;
      else {
        const own = Object.hasOwn(engrams, d.id) ? engrams[d.id] : undefined;
        if (own && isNumber(own.level)) out.level = whole(own.level, 1, 1000);
        if (own && isNumber(own.cost)) out.cost = whole(own.cost, 0, 65535);
        if (own?.hidden === true || (t.onlyNamed === true && !own)) out.hidden = true;
        if (own && isNumber(own.auto)) out.auto = whole(own.auto, 0, 1000);
      }
      return out.level === d.level && out.cost === d.cost && out.hidden === d.hidden && out.auto === d.auto ? d : out;
    }
    if (d.type === "levels") {
      if (!xp && !tameXp && !(isNumber(t.most) && t.most > 0) && !(isNumber(t.tameMost) && t.tameMost > 0) && !Array.isArray(t.points)) return d;
      const table = xp ?? d.xp;
      const points = Array.isArray(t.points) ? t.points : [];
      const out: { -readonly [K in keyof LevelsDef]: LevelsDef[K] } = {
        ...d,
        xp: table,
        // A level beyond the content's table gives what its last level gives.
        engramPoints: table.map((_, i) => (isNumber(points[i]) && points[i] >= 0 ? whole(points[i], 0, 65535) : (d.engramPoints[i] ?? d.engramPoints[d.engramPoints.length - 1] ?? 0))),
      };
      if (isNumber(t.most) && t.most > 0) out.most = t.most;
      // Once either table is set, tames get their own, so a survivors' table does not change tame levels.
      const tameMost = isNumber(t.tameMost) && t.tameMost > 0 ? t.tameMost : d.tame?.most;
      if (tameXp || xp || tameMost !== undefined) out.tame = { xp: tameXp ?? d.tame?.xp ?? d.xp, ...(tameMost !== undefined ? { most: tameMost } : {}) };
      return out;
    }
    if (d.type === "species") {
      const tuned = tunedSuit(tunedHandling(tunedThrusters(tunedVehicles.get(d.id) ?? d, t.thrusters), Object.hasOwn(vehicles, d.id) ? vehicles[d.id] : undefined, handling), t.suit);
      const mobile = tuned.breach && t.breach ? { ...tuned, breach: { ...tuned.breach, ...t.breach } } : tuned;
      let sp = isSkateboard(mobile.vehicle) && t.skate && typeof t.skate === "object"
        ? { ...mobile, vehicle: { ...mobile.vehicle, skate: skateParams(t.skate) } } : mobile;
      const seconds = Object.hasOwn(secondaryCooldown, sp.id) ? secondaryCooldown[sp.id] : undefined;
      if (sp.combat?.secondary && isNumber(seconds)) {
        const secondary = { ...sp.combat.secondary, cooldown: whole(seconds * TICK_RATE, 1, 1023) };
        sp = { ...sp, combat: { ...sp.combat, secondary } };
      }
      const speed = Object.hasOwn(walkSpeed, sp.id) ? walkSpeed[sp.id] : undefined;
      if (isNumber(speed)) sp = { ...sp, walkSpeed: within(speed, .01, 40) };
      const rate = Object.hasOwn(gathering, sp.id) ? gathering[sp.id] : undefined;
      if (rate && sp.combat) {
        const primary = sp.combat.primary, harvest = primary?.harvest;
        const scale = (row: { item: string; mult: number }, key: keyof GatheringRate, max: number) => {
          const mult = (row.item === rate.item ? rate : rate.others)?.[key];
          return isNumber(mult) ? { ...row, mult: within(mult, 0, max) } : row;
        };
        const weight = sp.combat.weight?.map(w => scale(w, "weight", 1));
        const yields = harvest?.yields?.map(y => scale(y, "yield", 1000));
        sp = { ...sp, combat: { ...sp.combat, ...(weight ? { weight } : {}),
          ...(primary && harvest && yields ? { primary: { ...primary, harvest: { ...harvest, yields } } } : {}) } };
      }
      const own = Object.hasOwn(staminaOf, sp.id) ? staminaOf[sp.id] : undefined;
      const m = isNumber(own) && own >= 0 ? own : stamina;
      const g = record<unknown>(Object.hasOwn(gainsOf, sp.id) ? gainsOf[sp.id] : gains);
      let stats = sp.stats;
      if (stats) {
        const next: Record<string, readonly [number, number, number]> = {};
        let changed = false;
        for (const [stat, curve] of Object.entries(stats)) {
          next[stat] = curved(curve, stat, g);
          if (next[stat] !== curve) changed = true;
        }
        if (changed) stats = next as NonNullable<SpeciesDef["stats"]>;
      }
      let bonus = sp.tameBonus;
      if (bonus) {
        const next: Record<string, readonly [number, number]> = {};
        let changed = false;
        for (const [stat, pair] of Object.entries(bonus)) {
          next[stat] = bonused(pair, stat, g);
          if (next[stat] !== pair) changed = true;
        }
        if (changed) bonus = next as NonNullable<SpeciesDef["tameBonus"]>;
      }
      if (m === 1 && stats === sp.stats && bonus === sp.tameBonus) return sp;
      const s = sp.stamina ?? STAMINA_DEFAULT;
      const out: SpeciesDef = { ...sp, ...(stats ? { stats } : {}), ...(bonus ? { tameBonus: bonus } : {}), ...(m !== 1 ? { stamina: { ...s, sprint: s.sprint * m, jump: s.jump * m } } : {}) };
      return out;
    }
    if (d.type === "structure") {
      const piece = Object.hasOwn(pieces, d.id) ? tunedPiece(d, pieces[d.id]!) : d;
      return tunedStructure(piece);
    }
    if (d.type === "node") {
      const hits = whole(d.hits * nodeHits, 1, MAX_NODE_HITS);
      const out: NodeDef = hits === d.hits ? d : { ...d, hits };
      return out;
    }
    return d;
  });

  function tunedStructure(d: StructureDef): StructureDef {
    // A road piece grips, rolls and drags as its surface is tuned to.
    const vs = d.vehicleSurface;
    const grip = vs && grips ? grips[vs.id] : undefined, roll = vs && rolling ? rolling[vs.id] : undefined, dr = vs && drag ? drag[vs.id] : undefined;
    const surfaced: StructureDef = vs && ((grip !== undefined && grip !== vs.grip) || (roll !== undefined && roll !== vs.rolling) || (dr !== undefined && dr !== vs.drag))
      ? { ...d, vehicleSurface: { ...vs, ...(grip !== undefined ? { grip } : {}), ...(roll !== undefined ? { rolling: roll } : {}), ...(dr !== undefined ? { drag: dr } : {}) } }
      : d;
    const own = record<unknown>(Object.hasOwn(burns, d.id) ? burns[d.id] : undefined);
    const timed = surfaced.burns?.some((b) => isNumber(own[b.item]));
    if (!surfaced.burns || (fuel === 1 && !timed)) return surfaced;
    // A station's own fuel burns as much longer as every item's fuel does.
    const seconds = (b: { item: string; seconds: number }): number => (isNumber(own[b.item]) ? (own[b.item] as number) : b.seconds);
    const out: StructureDef = { ...surfaced, burns: surfaced.burns.map((b) => ({ ...b, seconds: within(seconds(b) * fuel, 0.05, MAX_BURN_SECONDS) })) };
    return out;
  }
}

/** The most ammunition a turret's shot may spend, and the turn that is as good as at once. */
export const ROUNDS_MOST = 100, TURN_AT_ONCE = 100;

export const STORAGE_SLOTS_MAX = 512;
export const TEK_VAULT_SLOTS_MAX = 3500;

/** A built piece as its tuning makes it: health, slots, and a turret's rate, spending and turn. */
function tunedPiece(d: StructureDef, p: PieceTuning): StructureDef {
  const out: { -readonly [K in keyof StructureDef]: StructureDef[K] } = { ...d };
  if (isNumber(p.hp) && d.hp !== undefined) out.hp = within(p.hp, 1, 1e9);
  if (isNumber(p.slots) && d.slots !== undefined) {
    const limit = d.id === "core:tek_vault" ? TEK_VAULT_SLOTS_MAX : d.class === "container" ? STORAGE_SLOTS_MAX : 300;
    out.slots = whole(p.slots, 1, limit);
  }
  if (d.refines && (isNumber(p.refiningSpeed) || isNumber(p.refiningYield))) {
    const speed = isNumber(p.refiningSpeed) ? within(p.refiningSpeed, 0.05, 15) : 1;
    const output = isNumber(p.refiningYield) ? within(p.refiningYield, 0.5, 50) : 1;
    out.refines = d.refines.map(r => ({
      ...r,
      seconds: Math.max(1, Math.round(r.seconds * TICK_RATE / speed)) / TICK_RATE,
      ...(r.makes ? { makes: Math.max(1, Math.round(r.makes * output * 1000) / 1000) } : {}),
    }));
  }
  if (d.mount && (isNumber(p.period) || isNumber(p.rounds) || isNumber(p.turn))) {
    out.mount = {
      ...d.mount,
      ...(isNumber(p.period) ? { period: Math.round(within(p.period, 1, 3600) * 16) / 16 } : {}),
      ...(isNumber(p.rounds) ? { rounds: whole(p.rounds, 1, ROUNDS_MOST) } : {}),
      ...(isNumber(p.turn) ? { turn: within(p.turn, 0.01, TURN_AT_ONCE) } : {}),
    };
  }
  return out;
}

/**
 * Tunes the untuned definitions `reg` came from, so a derived registry is never tuned twice. The tuning `reg` already has
 * returns `reg` itself, and an empty tuning returns the untuned registry.
 */
export function deriveRegistry(reg: Registry, tuning: Tuning): Registry {
  const base = reg.source ?? reg;
  const text = tuningText(tuning);
  if (text === reg.tuning) return reg;
  if (text === "") return base;
  const made = compileContent([...applyTuning(base.defs.filter((d): d is Def => d !== null), tuning), ...base.renames]);
  if (!made.registry) throw new Error("content does not compile as tuned:\n" + made.errors.join("\n"));
  // The ground's surfaces are no definitions, so their grips ride in the parts a wheel's ray reads, and in the hash.
  const grips = surfaceGrips(tuning);
  const rolling = surfaceTable(tuning.surfaceRolling, 0, ROLLING_MOST), drag = surfaceTable(tuning.surfaceDrag, 0, DRAG_MOST);
  const ground = { ...(grips ? { surfaceGrip: grips } : {}), ...(rolling ? { surfaceRolling: rolling } : {}), ...(drag ? { surfaceDrag: drag } : {}) };
  // The grips alone hash as they always have, so a tuning of grip alone keeps its hash.
  const hashed = grips && !rolling && !drag ? JSON.stringify(grips) : JSON.stringify(ground);
  const tuned = Object.keys(ground).length > 0 ? { parts: { ...made.registry.parts, ...ground }, hash: hashString(hashed, made.registry.hash) } : {};
  // What imprinting adds is no definition's either, so it scales the compiled terms.
  const ib = factor(tuning.imprint);
  const imprinted = ib === 1 ? {} : { tameTerms: made.registry.tameTerms.map((t) => (t ? { ...t, imprint: t.imprint.map((v) => v * ib) } : null)) };
  return { ...made.registry, ...tuned, ...imprinted, baseHash: base.hash, coreHash: base.coreHash, own: base.own, tuning: text, source: base };
}
