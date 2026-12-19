// Turns the settings that change content into a Tuning (shared/content/tuning.ts). Names are content ids (DEV81). An entry that names
// something this build does not have, or that makes no sense, is skipped and reported. It never stops the server.

import { ANKYLO_WALK } from "../../content/creatures/ankylo.ts";
import { TEK_ANKY_HEALTH } from "../../content/creatures/tek_anky.ts";
import { TYRE_RANGES, type VehicleTyreSpec } from "../../shared/sim/vehicle-tyre.ts";
import { TURRET_MODELS, type TurretTier } from "../../shared/content/turret-models.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { TURN_AT_ONCE, type Tuning, type VehicleTuning, type WeaponTuning } from "../../shared/content/tuning.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { field, isList, toNumber, toSwitch, unquote, type IniList, type IniNode } from "./ini.ts";
import type { Lists } from "./lists.ts";
import type { Rules } from "./rules.ts";
import { rowOf } from "./catalog.ts";
import type { StatName } from "../../shared/sim/genome.ts";
import { difficulty } from "../../shared/content/wild.ts";
import { SKATE_ROWS } from "../../shared/sim/skate-params.ts";
import { BREACH_ROWS } from "../../shared/sim/breach-params.ts";
import { SUIT_ROWS } from "../../shared/sim/suit-params.ts";

/** The setting that gives each of the ground's surfaces its grip, by the surface's id (shared/world/vehicle-surface.ts). */
export const SURFACE_GRIPS: Readonly<Record<string, string>> = { asphalt: "SurfaceGripAsphalt", paving: "SurfaceGripPaving", ground: "SurfaceGripGround", gravel: "SurfaceGripGravel", sand: "SurfaceGripSand", mud: "SurfaceGripMud" };
/** The same for rolling resistance and drag. */
export const SURFACE_ROLLING: Readonly<Record<string, string>> = { asphalt: "SurfaceRollingAsphalt", paving: "SurfaceRollingPaving", ground: "SurfaceRollingGround", gravel: "SurfaceRollingGravel", sand: "SurfaceRollingSand", mud: "SurfaceRollingMud" };
export const SURFACE_DRAG: Readonly<Record<string, string>> = { asphalt: "SurfaceDragAsphalt", paving: "SurfaceDragPaving", ground: "SurfaceDragGround", gravel: "SurfaceDragGravel", sand: "SurfaceDragSand", mud: "SurfaceDragMud" };

/** The hand weapons' settings, by the item each tunes and what of it. */
export const WEAPON_SETTINGS: readonly (readonly [setting: string, item: string, what: keyof WeaponTuning])[] = [
  ["RocketSpeed", "core:rocket", "speed"], ["RocketDamage", "core:rocket", "damage"], ["RocketBlast", "core:rocket", "blast"],
  ["RocketSpreadHip", "core:rocket_launcher", "spreadHip"], ["RocketSpreadAim", "core:rocket_launcher", "spreadAim"],
  ["PlasmaRifleBoltSpeed", "core:plasma_cell", "speed"], ["PlasmaRifleBoltDamage", "core:plasma_cell", "damage"],
  ["PlasmaRifleSpreadHip", "core:rifle_plasma", "spreadHip"], ["PlasmaRifleSpreadAim", "core:rifle_plasma", "spreadAim"],
  ["PlasmaPistolBoltSpeed", "core:plasma_charge", "speed"], ["PlasmaPistolBoltDamage", "core:plasma_charge", "damage"],
  ["PlasmaPistolSpreadHip", "core:pistol_plasma", "spreadHip"], ["PlasmaPistolSpreadAim", "core:pistol_plasma", "spreadAim"],
];

/** The turrets' rows, by the prefix each of their names takes and the structure each tunes (modules/turrets.ts). */
export interface TurretRows { readonly damage: string; readonly rate: string; readonly rounds: string; readonly slots: string; readonly hp: string; readonly turn: string }
/** Each tier's rows by name, written out: a setting that takes effect is found by its name where it is read. */
const TIER_ROWS: Readonly<Record<TurretTier, TurretRows>> = {
  auto: { damage: "AutoTurretDamage", rate: "AutoTurretShotsPerSecond", rounds: "AutoTurretAmmoPerShot", slots: "AutoTurretAmmoSlots", hp: "AutoTurretHealth", turn: "AutoTurretTurnDegreesPerSecond" },
  heavy: { damage: "HeavyTurretDamage", rate: "HeavyTurretShotsPerSecond", rounds: "HeavyTurretAmmoPerShot", slots: "HeavyTurretAmmoSlots", hp: "HeavyTurretHealth", turn: "HeavyTurretTurnDegreesPerSecond" },
  tek: { damage: "TekTurretDamage", rate: "TekTurretShotsPerSecond", rounds: "TekTurretAmmoPerShot", slots: "TekTurretAmmoSlots", hp: "TekTurretHealth", turn: "TekTurretTurnDegreesPerSecond" },
};
/** Every turret of the three styles takes its tier's rows. */
export const TURRET_KINDS: readonly (readonly [id: string, rows: TurretRows])[] = TURRET_MODELS.map((m) => [m.id, TIER_ROWS[m.tier]]);
/** The round a tek turret fires, and the shield generator in both its forms (modules/tekshield.ts). */
const TEK_BOLT = "core:bolt_tek_turret";
const SHIELD_GENERATORS = ["core:tek_shield", "core:tek_shield_on"];

export const STORAGE_ROWS = {
  "core:storage_box": "StorageBoxSlots",
  "core:storage_large": "LargeStorageBoxSlots",
  "core:vault": "VaultSlots",
  "core:tek_vault": "TekVaultSlots",
  "core:forge_tek": "TekForgeSlots",
  "core:forge_tek_lit": "TekForgeSlots",
} as const;

/** ConfigOverrideVehicle's fields and what each tunes. */
const VEHICLE_FIELDS: readonly (readonly [field: string, what: keyof VehicleTuning])[] = [
  ["TopSpeed", "top"], ["ReverseSpeed", "reverse"], ["Power", "power"], ["Brake", "brake"], ["Steer", "steer"], ["SteerRate", "steerRate"],
  ...Object.keys(TYRE_RANGES).map(k => [k[0]!.toUpperCase() + k.slice(1), k as keyof VehicleTyreSpec] as const),
  ["FrontGrip", "frontGrip"], ["RearGrip", "rearGrip"], ["HandbrakeGrip", "handbrakeGrip"], ["Mass", "mass"],
];
const BOAT_FIELDS = new Set(["TopSpeed", "ReverseSpeed", "Power", "Steer", "SteerRate"]);

/** ARK's player settings apply to this species, and its creature settings to every other. */
const SURVIVOR = "core:survivor";
/** The station and the fuel whose burn time TekGeneratorElementHours sets. */
const TEK_GENERATOR = "core:tek_generator";
const ELEMENT = "core:element";
/** The dish whose burn time UplinkElementHours sets. */
const UPLINK = "core:uplink";

const words = (n: IniNode | undefined): string => (typeof n === "string" ? unquote(n) : "");
const number = (n: IniNode | undefined): number => (typeof n === "string" ? toNumber(n) : NaN);
const flag = (n: IniNode | undefined): boolean => typeof n === "string" && toSwitch(n) === true;

/** ARK's index order for stats, under this engine's names. */
export const ARK_STATS: readonly StatName[] = ["health", "stamina", "torpidity", "oxygen", "food", "water", "temperature", "weight", "melee", "speed", "fortitude", "crafting"];

/**
 * Each factor is the value over ARK's default, so a server at ARK's defaults changes nothing. With `zeroIsOne` a 0 is read
 * as 1, as ARK does for the per-level multipliers. A stat whose default is 0, or that is left at its default, is skipped.
 */
function factors(rules: Rules, name: string, zeroIsOne: boolean): Record<string, number> {
  const defaults = rowOf(name)!.def as readonly number[];
  const values = rules.indexed(name);
  const out: Record<string, number> = {};
  ARK_STATS.forEach((stat, i) => {
    const d = defaults[i]!;
    const v = values[i] === 0 && zeroIsOne ? 1 : values[i]!;
    if (d > 0 && v > 0 && v !== d) out[stat] = v / d;
  });
  return out;
}

/** Returns the level table, or a string saying why the line is not one. `[0]` is what level 2 takes, since level 1 takes nothing. */
function ramp(entry: IniList): number[] | string {
  const xp = [0];
  for (const item of entry.items) {
    const at = /^ExperiencePointsForLevel\[(\d+)\]$/i.exec(item.key);
    const v = number(item.value);
    if (!at) return `"${item.key}" is not ExperiencePointsForLevel[n]`;
    if (Number(at[1]) !== xp.length - 1) return `its levels are not in order at [${at[1]}]`;
    if (!(v > xp[xp.length - 1]!)) return `[${at[1]}] does not take more than the level before it`;
    xp.push(v);
  }
  return xp.length < 2 ? "it names no level" : xp;
}

/** `passed` lists what was skipped, in words. `lists` counts the names of content this build does not have. */
export function tuningOf(rules: Rules, lists: Lists, reg: Registry): { tuning: Tuning; passed: string[] } {
  const passed: string[] = [];
  const stacks: Record<string, { n: number; plain?: boolean }> = {};
  for (const entry of rules.list("ConfigOverrideItemMaxQuantity")) {
    if (!isList(entry)) continue;
    const name = words(field(entry, "ItemClassString"));
    const q = field(entry, "Quantity");
    const n = isList(q) ? number(field(q, "MaxItemQuantity")) : NaN;
    const ids = lists.ids("ConfigOverrideItemMaxQuantity", name, "item");
    if (ids.length > 0 && !(n >= 1)) passed.push(`ConfigOverrideItemMaxQuantity: ${name} wants a MaxItemQuantity of at least 1`);
    else for (const id of ids) stacks[id] = isList(q) && flag(field(q, "bIgnoreMultiplier")) ? { n, plain: true } : { n };
  }

  const costs: Record<string, { item: string; count: number }[]> = {};
  for (const entry of rules.list("ConfigOverrideItemCraftingCosts")) {
    if (!isList(entry)) continue;
    const name = words(field(entry, "ItemClassString"));
    const of = field(entry, "BaseCraftingResourceRequirements");
    const [id] = lists.ids("ConfigOverrideItemCraftingCosts", name, "item");
    if (id === undefined) continue;
    const needs: { item: string; count: number }[] = [];
    for (const one of isList(of) ? of.items : []) {
      if (!isList(one.value)) continue;
      const item = words(field(one.value, "ResourceItemTypeString"));
      const count = number(field(one.value, "BaseResourceRequirement"));
      const [made] = lists.ids("ConfigOverrideItemCraftingCosts", item, "item");
      if (made === undefined) continue;
      if (!(count > 0)) passed.push(`ConfigOverrideItemCraftingCosts: ${name} wants more than none of ${item}`);
      else needs.push({ item: made, count });
    }
    if (reg.recipeOf[reg.index.get(id)!] === null) passed.push(`ConfigOverrideItemCraftingCosts: nothing here makes ${name}`);
    else if (needs.length === 0) passed.push(`ConfigOverrideItemCraftingCosts: ${name} must be made of something`);
    else costs[id] = needs;
  }

  const engrams: Record<string, { level?: number; cost?: number; hidden?: boolean; auto?: number }> = {};
  for (const entry of rules.list("OverrideNamedEngramEntries")) {
    if (!isList(entry)) continue;
    const name = words(field(entry, "EngramClassName"));
    const level = number(field(entry, "EngramLevelRequirement"));
    const cost = number(field(entry, "EngramPointsCost"));
    for (const id of lists.ids("OverrideNamedEngramEntries", name, "engram")) engrams[id] = { ...(level >= 0 ? { level } : {}), ...(cost >= 0 ? { cost } : {}), ...(flag(field(entry, "EngramHidden")) ? { hidden: true } : {}) };
  }
  for (const entry of rules.list("EngramEntryAutoUnlocks")) {
    if (!isList(entry)) continue;
    const name = words(field(entry, "EngramClassName"));
    const level = number(field(entry, "LevelToAutoUnlock"));
    const ids = lists.ids("EngramEntryAutoUnlocks", name, "engram");
    if (ids.length === 0) continue;
    if (!(level >= 0)) passed.push(`EngramEntryAutoUnlocks: ${name} wants a LevelToAutoUnlock`);
    else for (const id of ids) engrams[id] = { ...engrams[id], auto: level };
  }

  // The first line is survivors', the second tames'.
  const tables: (number[] | undefined)[] = [];
  rules.list("LevelExperienceRampOverrides").forEach((entry, k) => {
    if (k > 1 || !isList(entry)) return;
    const made = ramp(entry);
    if (typeof made === "string") passed.push(`LevelExperienceRampOverrides, line ${k + 1}: ${made}`);
    else tables[k] = made;
  });

  // The creature stamina drain is the general case. Survivors are the one species with a separate setting.
  const stamina = rules.num("DinoCharacterStaminaDrainMultiplier");
  const own = rules.num("PlayerCharacterStaminaDrainMultiplier");
  const points = rules.numbers("OverridePlayerLevelEngramPoints");
  // Creatures are the general case. The survivor settings replace the creatures' for survivors, even when left at their defaults.
  const wild = factors(rules, "PerLevelStatsMultiplier_DinoWild", true);
  const tamed = factors(rules, "PerLevelStatsMultiplier_DinoTamed", true);
  const add = factors(rules, "PerLevelStatsMultiplier_DinoTamed_Add", true);
  const affinity = factors(rules, "PerLevelStatsMultiplier_DinoTamed_Affinity", true);
  const spent = factors(rules, "PerLevelStatsMultiplier_Player", true);
  const base = factors(rules, "PlayerBaseStatMultipliers", false);
  const some = (o: Record<string, number>): boolean => Object.keys(o).length > 0;
  const creatures = { ...(some(wild) ? { wild } : {}), ...(some(tamed) ? { tamed } : {}), ...(some(add) ? { add } : {}), ...(some(affinity) ? { affinity } : {}) };
  const people = { ...(some(spent) ? { tamed: spent } : {}), ...(some(base) ? { base } : {}) };
  const thrusterBoost = rules.num("ThrusterBoostCooldown"), thrusterFlip = rules.num("ThrusterFlipCooldown");
  // The jet's numbers, sent only where one differs from the content, so a server at the defaults changes nothing.
  const jetSet = (name: string): number | undefined => (rules.num(name) !== rowOf(name)!.def ? rules.num(name) : undefined);
  const jet: VehicleTuning = {
    health: jetSet("JetHealth"), cruise: jetSet("JetCruiseSpeed"), top: jetSet("JetTopSpeed"), stall: jetSet("JetStallSpeed"), gLimit: jetSet("JetGLimit"),
    cannon: { rounds: jetSet("JetCannonRounds"), damage: jetSet("JetCannonDamage"), interval: jetSet("JetCannonInterval") },
    missiles: { count: jetSet("JetMissiles"), damage: jetSet("JetMissileDamage"), blast: jetSet("JetMissileBlast"), lock: jetSet("JetMissileLockSeconds"), range: jetSet("JetMissileRange"), speed: jetSet("JetMissileSpeed"), reload: jetSet("JetMissileReloadSeconds") },
  };
  const jetTuned = JSON.stringify(jet) !== JSON.stringify({ cannon: {}, missiles: {} });
  // A car's or boat's own handling, a line each; a later line for the same vehicle adds to an earlier one.
  const handled: Record<string, Record<string, number>> = {};
  for (const entry of rules.list("ConfigOverrideVehicle")) {
    if (!isList(entry)) continue;
    const name = words(field(entry, "VehicleClass"));
    for (const id of lists.ids("ConfigOverrideVehicle", name, "species")) {
      const v = reg.vehicle[reg.index.get(id)!];
      if (!v || v.movement === "jet" || v.movement === "rotor") {
        passed.push(`ConfigOverrideVehicle: ${name} is no car or boat`);
        continue;
      }
      const own: Record<string, number> = (handled[id] ??= {});
      for (const item of entry.items) {
        if (item.key.toLowerCase() === "vehicleclass") continue;
        const known = VEHICLE_FIELDS.find(([f]) => f.toLowerCase() === item.key.toLowerCase());
        const n = number(item.value);
        if (!known) passed.push(`ConfigOverrideVehicle: ${name} has no field ${item.key}`);
        else if (v.movement === "boat" && !BOAT_FIELDS.has(known[0])) passed.push(`ConfigOverrideVehicle: ${name} is a boat, which takes no ${known[0]}`);
        else if (Object.hasOwn(TYRE_RANGES, known[1])) {
          const [min, max] = TYRE_RANGES[known[1] as keyof VehicleTyreSpec];
          if (v.movement === "boat" || !v.spec.tyre) passed.push(`ConfigOverrideVehicle: ${name} has no road tyre tuning`);
          else if (!(n >= min && n <= max)) passed.push(`ConfigOverrideVehicle: ${known[0]} must be between ${min} and ${max}`);
          else own[known[1]] = n;
        }
        else if (!(n > 0)) passed.push(`ConfigOverrideVehicle: ${name} wants ${known[0]} above 0`);
        else own[known[1]] = n;
      }
    }
  }
  const vehicles: Record<string, VehicleTuning> = {};
  for (const [id, own] of Object.entries(handled)) if (Object.keys(own).length > 0) vehicles[id] = own;
  if (jetTuned) vehicles["core:jet"] = JSON.parse(JSON.stringify(jet)) as VehicleTuning;
  // The hand weapons' numbers, sent only where one differs from the content.
  const arms: Record<string, Record<string, number>> = {};
  for (const [name, item, what] of WEAPON_SETTINGS) if (rules.num(name) !== rowOf(name)!.def) (arms[item] ??= {})[what] = rules.num(name);
  // Structure overrides include the turret and shield settings when their modules are loaded.
  const pieces: Record<string, Record<string, number>> = {};
  const changed = (name: string): number | undefined => {
    const row = rowOf(name);
    return row && rules.num(name) !== row.def ? rules.num(name) : undefined;
  };
  for (const [id, name] of Object.entries(STORAGE_ROWS)) {
    const slots = changed(name);
    if (slots !== undefined) pieces[id] = { slots };
  }
  for (const [id, rows] of TURRET_KINDS) {
    const own: Record<string, number> = {};
    const damage = changed(rows.damage), rate = changed(rows.rate), rounds = changed(rows.rounds);
    const slots = changed(rows.slots), hp = changed(rows.hp), turn = changed(rows.turn);
    if (damage !== undefined) own.damage = damage;
    if (rate !== undefined) own.period = TICK_RATE / rate;
    if (rounds !== undefined) own.rounds = rounds;
    if (slots !== undefined) own.slots = slots;
    if (hp !== undefined) own.hp = hp;
    if (turn !== undefined) own.turn = turn === 0 ? TURN_AT_ONCE : (turn * Math.PI) / 180;
    if (Object.keys(own).length > 0) pieces[id] = own;
  }
  const speed = changed("TekForgeSpeedMultiplier"), output = changed("TekForgeYieldMultiplier"), forgeHp = changed("TekForgeHealth");
  if (speed !== undefined || output !== undefined || forgeHp !== undefined) {
    for (const id of ["core:forge_tek", "core:forge_tek_lit"]) {
      const own = pieces[id] ??= {};
      if (speed !== undefined) own.refiningSpeed = speed / Number(rowOf("TekForgeSpeedMultiplier")!.def);
      if (output !== undefined) own.refiningYield = output / Number(rowOf("TekForgeYieldMultiplier")!.def);
      if (forgeHp !== undefined) own.hp = forgeHp;
    }
  }
  const emitter = changed("TekShieldGeneratorHealth");
  if (emitter !== undefined) for (const id of SHIELD_GENERATORS) pieces[id] = { hp: emitter };
  const generator = changed("TekGeneratorHealth");
  if (generator !== undefined) pieces[TEK_GENERATOR] = pieces[`${TEK_GENERATOR}_lit`] = { hp: generator };
  const boltSpeed = changed("TekTurretBoltSpeed"), boltBlast = changed("TekTurretBlastRadius");
  if (boltSpeed !== undefined) (arms[TEK_BOLT] ??= {}).speed = boltSpeed;
  if (boltBlast !== undefined) (arms[TEK_BOLT] ??= {}).blast = boltBlast;
  const surfaceNumbers = (names: Readonly<Record<string, string>>): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const [surface, name] of Object.entries(names)) if (rules.num(name) !== rowOf(name)!.def) out[surface] = rules.num(name);
    return out;
  };
  const surfaceRolling = surfaceNumbers(SURFACE_ROLLING), surfaceDrag = surfaceNumbers(SURFACE_DRAG);
  // Riders receive only movement settings that differ from their defaults.
  const skate: Record<string, number> = {};
  for (const r of SKATE_ROWS) if (rules.num(r.name) !== r.def) skate[r.key] = rules.num(r.name);
  const breach: Record<string, number> = {};
  for (const row of BREACH_ROWS) if (rules.num(row.name) !== row.def) breach[row.key] = rules.num(row.name);
  const suit: Record<string, number> = {};
  for (const r of SUIT_ROWS) if (rules.num(r.name) !== r.def) suit[r.key] = rules.num(r.name);
  // Only the surfaces whose grip is set, so a server at the defaults keeps the tuning that changes nothing.
  const surfaces: Record<string, number> = {};
  for (const [surface, name] of Object.entries(SURFACE_GRIPS)) if (rules.num(name) !== rowOf(name)!.def) surfaces[surface] = rules.num(name);
  // Both kinds of the lit pair, so the burning one takes it too.
  const elementHours = rules.num("TekGeneratorElementHours");
  const element = { [ELEMENT]: elementHours * 3600 };
  const burns: Record<string, Record<string, number>> = elementHours !== rowOf("TekGeneratorElementHours")!.def ? { [TEK_GENERATOR]: element, [`${TEK_GENERATOR}_lit`]: element } : {};
  const uplinkHours = rules.num("UplinkElementHours");
  if (uplinkHours !== rowOf("UplinkElementHours")!.def) burns[UPLINK] = burns[`${UPLINK}_lit`] = { [ELEMENT]: uplinkHours * 3600 };
  const weight = rules.num("CastoroidesWoodWeightMultiplier"), wood = rules.num("CastoroidesWoodHarvestMultiplier");
  const changeWood = weight !== rowOf("CastoroidesWoodWeightMultiplier")!.def || wood !== rowOf("CastoroidesWoodHarvestMultiplier")!.def;
  const changeRock = ["AnkylosaurusMetalWeightMultiplier", "AnkylosaurusMetalHarvestMultiplier",
    "AnkylosaurusRockWeightMultiplier", "AnkylosaurusRockHarvestMultiplier"].some(name => changed(name) !== undefined);
  const changeTek = changeRock || changed("TekAnkyWeightMultiplier") !== undefined || changed("TekAnkyHarvestMultiplier") !== undefined;
  const mining = (weight: number, amount: number) => ({
    item: "core:ore", weight: weight * rules.num("AnkylosaurusMetalWeightMultiplier"), yield: amount * rules.num("AnkylosaurusMetalHarvestMultiplier"),
    others: { weight: weight * rules.num("AnkylosaurusRockWeightMultiplier"), yield: amount * rules.num("AnkylosaurusRockHarvestMultiplier") },
  });
  const tekSpeed = changed("TekAnkySpeedMultiplier"), tekHp = changed("TekAnkyHealth");
  const gainsOf = {
    ...(some(wild) || some(tamed) || some(spent) || some(base) ? { [SURVIVOR]: people } : {}),
    ...(tekHp !== undefined ? { "core:tek_anky": { ...creatures, base: { health: tekHp / TEK_ANKY_HEALTH } } } : {}),
  };
  const spin = rules.num("BaryonyxSpinCooldown");
  const tuning: Tuning = {
    ...(spin !== rowOf("BaryonyxSpinCooldown")!.def ? { secondaryCooldown: { "core:baryonyx": spin } } : {}),
    ...(tekSpeed !== undefined ? { walkSpeed: { "core:tek_anky": ANKYLO_WALK * tekSpeed } } : {}),
    ...(changeWood || changeTek ? { gathering: {
      ...(changeWood ? { "core:castoroides": { item: "core:wood", weight, yield: wood } } : {}),
      ...(changeRock ? { "core:ankylo": mining(1, 1) } : {}),
      ...(changeTek ? { "core:tek_anky": mining(rules.num("TekAnkyWeightMultiplier"), rules.num("TekAnkyHarvestMultiplier")) } : {}),
    } } : {}),
    stack: rules.num("ItemStackSizeMultiplier"),
    stacks,
    costs,
    engrams,
    autoAll: rules.on("bAutoUnlockAllEngrams"),
    onlyNamed: rules.on("bOnlyAllowSpecifiedEngrams"),
    ...(tables[0] ? { xp: tables[0] } : {}),
    ...(tables[1] ? { tameXp: tables[1] } : {}),
    most: rules.num("OverrideMaxExperiencePointsPlayer"),
    tameMost: rules.num("OverrideMaxExperiencePointsDino"),
    ...(points.length > 0 ? { points: [...points] } : {}),
    stamina,
    ...(own !== stamina ? { staminaOf: { [SURVIVOR]: own } } : {}),
    ...(Object.keys(creatures).length > 0 ? { gains: creatures } : {}),
    imprint: rules.num("BabyImprintingStatScaleMultiplier"),
    ...(Object.keys(gainsOf).length ? { gainsOf } : {}),
    spoil: rules.num("GlobalSpoilingTimeMultiplier"),
    fuel: rules.num("FuelConsumptionIntervalMultiplier"),
    burns,
    nodeHits: rules.num("HarvestHealthMultiplier"),
    surfaces,
    // Sent only when set, so a server at the defaults keeps the tuning that changes nothing.
    ...(thrusterBoost !== rowOf("ThrusterBoostCooldown")!.def || thrusterFlip !== rowOf("ThrusterFlipCooldown")!.def ? { thrusters: { boost: thrusterBoost, flip: thrusterFlip } } : {}),
    ...(Object.keys(vehicles).length > 0 ? { vehicles } : {}),
    ...(Object.keys(surfaceRolling).length > 0 ? { surfaceRolling } : {}),
    ...(Object.keys(surfaceDrag).length > 0 ? { surfaceDrag } : {}),
    vehicleSpeed: rules.num("VehicleSpeedMultiplier"),
    vehicleGrip: rules.num("VehicleGripMultiplier"),
    vehicleSteer: rules.num("VehicleSteerMultiplier"),
    ...(Object.keys(arms).length > 0 ? { arms } : {}),
    ...(Object.keys(pieces).length > 0 ? { pieces } : {}),
    ...(Object.keys(skate).length > 0 ? { skate } : {}),
    ...(Object.keys(breach).length ? { breach } : {}),
    ...(Object.keys(suit).length > 0 ? { suit } : {}),
  };
  return { tuning, passed };
}

export { MAP_DIFFICULTY, wildLevel } from "../../shared/content/wild.ts";

/** The offset goes through ARK's formula for the map unless OverrideOfficialDifficulty is above 0. */
export function difficultyOf(rules: Rules): number {
  return difficulty(rules.num("DifficultyOffset"), rules.num("OverrideOfficialDifficulty"));
}
