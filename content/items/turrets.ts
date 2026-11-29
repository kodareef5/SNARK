import type { Def, StructureDef } from "../../shared/content/defs.ts";
import { COLLECTION_SCALE, TURRET_MODELS } from "../../shared/content/turret-models.ts";
import { TURN_AT_ONCE } from "../../shared/content/tuning.ts";
import { crafted, crafting, making } from "../craft.ts";

// ARK's three powered turrets and the ammo box (ark.wiki.gg Auto_Turret, Heavy_Auto_Turret, Tek_Turret, Ammo_Box, read
// 2026-11-28). Each mount has a fixed base, an articulated head and a parked head.
// What they do is the mounts engine's (server/mounts.ts) and the turrets module's (modules/turrets.ts).

const engram = (name: string): string => `core:engram-${name}`;
type Needs = readonly (readonly [item: string, count: number])[];
const made = (name: string, label: string, level: number, cost: number, seconds: number, needs: Needs, after: readonly string[], at: string, xp?: number): Def[] =>
  making(name, label, level, cost, 1, seconds, needs, xp, at).map((d) => (d.type === "engram" ? { ...d, requires: after.map(engram) } : d));

/** ARK's advanced rifle bullet does 47; a turret's gun multiplies it to the turret's damage. */
const BULLET = 47;
/** 2.86 shots a second: 10.5 ticks. */
const PERIOD = 10.5;

const shape = (id: string, half: readonly [number, number, number], neck: number): Def =>
  ({ type: "shape", id, role: "thing", boxes: [{ at: [0, -half[1] * 0.5, 0], half: [half[0], half[1] * 0.5, half[2]] }, { at: [0, half[1] * 0.5, 0], half: [neck, half[1] * 0.5, neck] }] }) as Def;

/** A turret's gun: never held, so it has no model of its own. */
const gun = (id: string, label: string, ammo: string, power: number): Def =>
  ({ type: "item", class: "weapon", id, label, stack: 1, weight: 0, color: 11, weapon: { kind: "gun", ammo: [ammo], power, clip: 1, uses: 1, mesh: "core:blockout", hold: "rifle" } }) as Def;

const turret = (id: string, half: readonly [number, number, number], more: Partial<StructureDef>): StructureDef =>
  ({ type: "structure", class: "defence", id, mesh: `${id}_base`, shape: `core:shape_${id.slice(5)}`, half, decayDays: 12, device: { use: "Turret" }, ...more }) as StructureDef;

/** The parked heads tip below their trunnions and slide back along their housings. */
export const TURRET_PARK = {
  auto: { pitch: -0.52, retract: 0.03 },
  heavy: { pitch: -0.13, retract: 0.20 },
  tek: { pitch: -0.25, retract: 0.105 },
} as const;

const AUTO_HALF = [0.45, 0.45, 0.45] as const;
const HEAVY_HALF = [0.6, 0.6, 0.6] as const;
const TEK_HALF = [0.5, 0.55, 0.5] as const;

/** The guns fitted to turrets, which no hand holds. */
export const TURRET_GUNS: readonly string[] = ["core:turret_auto_gun", "core:turret_heavy_gun", "core:turret_tek_gun"];

const dockyard: readonly Def[] = [
  gun("core:turret_auto_gun", "auto turret gun", "core:round_advanced_rifle", 77 / BULLET),
  gun("core:turret_heavy_gun", "heavy turret gun", "core:round_advanced_rifle", 300 / BULLET),
  // ARK's bolt does 500 to what it strikes and 400 about it. Ours is one round with a blast, 500 where it lands.
  { type: "item", class: "ammo", id: "core:bolt_tek_turret", label: "tek turret bolt", stack: 1, weight: 0, color: 14, ammo: { damage: 500, type: "energy", speed: 120, gravity: 0, blast: 3, burst: "energy", reach: 160, mesh: "core:plasma_bolt", bolt: { flash: "core:plasma_flash", burst: "core:plasma_burst", size: 2 } } },
  gun("core:turret_tek_gun", "tek turret gun", "core:bolt_tek_turret", 1),
  // One block: a base of two steps would be walked up.
  shape("core:shape_turret_auto", AUTO_HALF, AUTO_HALF[0]),
  shape("core:shape_turret_heavy", HEAVY_HALF, 0.4),
  shape("core:shape_turret_tek", TEK_HALF, 0.32),
  // Turrets take damage as stone, though they look like metal (Auto Turret). The Tek turret is of the Tek tier, metal's.
  turret("core:turret_auto", AUTO_HALF, {
    color: 7, hp: 3000, material: "core:mat_stone", slots: 24,
    mount: { weapon: "core:turret_auto_gun", ammo: "core:round_advanced_rifle", period: PERIOD, rounds: 1, pivot: [0, 0.45, 0], muzzle: [0, 0.55, 0.55], head: "core:turret_auto_head", parked: "core:turret_auto_head_off", light: "core:turret_auto_light", parkMotion: TURRET_PARK.auto, turn: TURN_AT_ONCE, intercepts: true },
  }),
  turret("core:turret_heavy", HEAVY_HALF, {
    color: 6, hp: 20000, material: "core:mat_stone", slots: 58,
    mount: { weapon: "core:turret_heavy_gun", ammo: "core:round_advanced_rifle", period: PERIOD, rounds: 4, pivot: [0, 0.6, 0], muzzle: [0, 0.75, 0.8], head: "core:turret_heavy_head", parked: "core:turret_heavy_head_off", light: "core:turret_heavy_light", parkMotion: TURRET_PARK.heavy, turn: TURN_AT_ONCE, intercepts: true },
  }),
  // Its head snaps to what it fires on: 100 rad/s is the most a mount may turn, drawn as at once.
  turret("core:turret_tek", TEK_HALF, {
    color: 9, hp: 9000, material: "core:mat_metal", slots: 5,
    mount: { weapon: "core:turret_tek_gun", ammo: "core:element_shard", period: 30, rounds: 2, pivot: [0, 0.55, 0], muzzle: [0, 0.65, 0.6], head: "core:turret_tek_head", parked: "core:turret_tek_head_off", light: "core:turret_tek_light", parkMotion: TURRET_PARK.tek, turn: TURN_AT_ONCE, intercepts: false, blast: { radius: 3, damage: 400 } },
  }),
  { type: "item", class: "structure", id: "core:piece_turret_auto", stack: 1, weight: 4, label: "auto turret", color: 7, places: ["core:turret_auto"] },
  { type: "item", class: "structure", id: "core:piece_turret_heavy", stack: 1, weight: 16, label: "heavy auto turret", color: 6, places: ["core:turret_heavy"] },
  { type: "item", class: "structure", id: "core:piece_turret_tek", stack: 1, weight: 4, label: "tek turret", color: 9, places: ["core:turret_tek"] },
  ...made("piece_turret_auto", "Auto turret", 68, 40, 5, [["electronics", 70], ["ingot", 210], ["silica_pearls", 210], ["paste", 50], ["polymer", 20]], ["piece_fabricator", "rifle_assault"], "fabricator", 280),
  ...made("piece_turret_heavy", "Heavy auto turret", 100, 100, 5, [["piece_turret_auto", 1], ["stone", 720], ["keratin", 360], ["silica_pearls", 810], ["polymer", 50], ["obsidian", 40], ["paste", 150], ["ingot", 810]], ["piece_turret_auto"], "fabricator", 280),
  // ARK's is a tekgram, no points, made at the Tek Replicator after a boss. Ours is made at the Fabricator, as Tek pieces are.
  ...made("piece_turret_tek", "Tek turret", 90, 0, 5, [["electronics", 100], ["ingot", 200], ["silica_pearls", 300], ["paste", 50], ["polymer", 50], ["element", 3]], ["piece_turret_auto", "element"], "fabricator", 464),
  // The ammo box: 300 slots of ammunition that tops up the turrets near it. ARK's 100 metal is 50 ingots here.
  { type: "shape", id: "core:shape_ammo_box", role: "thing", boxes: [{ at: [0, 0, 0], half: [0.7, 0.4, 0.45] }] },
  { type: "structure", class: "container", id: "core:ammo_box", mesh: "shape", shape: "core:shape_ammo_box", half: [0.7, 0.4, 0.45], color: 4, hp: 12000, material: "core:mat_metal", decayDays: 16, slots: 300, device: { use: "Open" } },
  { type: "item", class: "structure", id: "core:piece_ammo_box", stack: 1, weight: 10, label: "ammo box", color: 4, places: ["core:ammo_box"] },
  ...made("piece_ammo_box", "Ammo box", 29, 24, 5, [["wood", 250], ["fiber", 500], ["ingot", 50]], ["piece_storage_large"], "smithy", 4),
];

// A collection shares the original tier's engram requirements, ammunition and station.
const footprints = {
  transit: { auto: [0.36, 0.37], heavy: [1.09, 0.61], tek: [0.66, 0.66] },
  architect: { auto: [0.33, 0.38], heavy: [1.03, 0.67], tek: [0.50, 0.58] },
} as const;
const originals = new Map(crafted(dockyard).map(d => [d.id, d]));
export const TURRETS: readonly Def[] = [...dockyard, ...TURRET_MODELS.flatMap(model => {
  if (model.collection === "dockyard") return [];
  const base = originals.get(`core:turret_${model.tier}`)!;
  const kit = originals.get(`core:piece_turret_${model.tier}`)!;
  const unlock = originals.get(`core:engram-piece_turret_${model.tier}`)!;
  if (base.type !== "structure" || !base.mount || kit.type !== "item" || !kit.craft || unlock.type !== "engram") {
    throw new Error(`The ${model.label} lacks its tier's crafting or mount definition`);
  }
  const [width, depth] = footprints[model.collection][model.tier];
  const scale = COLLECTION_SCALE[model.tier];
  const fit = ([x, y, z]: readonly [number, number, number]) => [x * scale, y * scale, z * scale] as const;
  const half = fit([width, base.half[1], depth]);
  const shapeId = "core:shape_" + model.id.slice(5);
  const park = base.mount.parkMotion!;
  const mount = { ...base.mount, pivot: fit(base.mount.pivot), muzzle: fit(base.mount.muzzle),
    parkMotion: { pitch: park.pitch, retract: park.retract * scale }, head: model.id + "_head", parked: model.id + "_head_off", light: model.id + "_light" };
  const needs = kit.craft.needs.map(n => n.item === "core:piece_turret_auto" ? { ...n, item: `core:piece_turret_${model.collection}_auto` } : n);
  return [
    shape(shapeId, half, scale * Math.min(width, depth, 0.4)),
    { ...base, id: model.id, mesh: model.id + "_base", shape: shapeId, half, mount },
    { ...kit, id: model.item, label: model.label, places: [model.id] },
    { ...unlock, id: "core:engram-" + model.item.slice(5), label: model.label, item: model.item, cost: 0, requires: [unlock.id] },
    ...crafting(model.item, { ...kit.craft, needs }),
  ];
})];
