// What the wiki says of each thing a player meets, from the compiled content and the landmarks alone: creatures, characters,
// vehicles, the things a player makes or finds (each made thing one entry with its engram and the structure it places),
// the trees, rocks and plants they gather from, the statuses that act on a body, and the landmarks maps place.
// Everything is derived, so a definition added to the content has its entry, and its links both ways, with no edit here.

import { handPickable } from "../../shared/world/nodes.ts";
import type { ManifestMesh } from "../../shared/pack/manifest.ts";
import { CORE_CONTENT } from "../../content/core.ts";
import { LANDMARKS } from "../../content/landmarks/index.ts";
import { rated, tamingRows, type TamingInput } from "../../client/core/wiki/rates.ts";
import { num, time } from "../../client/core/wiki/format.ts";
import { SLOT_NAMES } from "../../shared/anim/human.ts";
import { HAIR_STYLES, LOOK_HAIR, LOOK_SEX, SEX_IDS, defaultLook, lookColors } from "../../shared/anim/look.ts";
import type { Def, EngramDef, ItemDef, NodeDef, ShapeDef, SpeciesDef, StructureDef } from "../../shared/content/defs.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { withEverySpecial } from "../../content/loot/maps.ts";
import { starterBook } from "../../content/supply/starter.ts";
import { catalogOf } from "../../shared/supply/catalog.ts";
import { reachOf } from "../../shared/supply/reach.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { COLLECT_POWER, COLLECT_REACH, DECK_COST, DECK_FLOOR, DRIVE_RUN, GRAYZER_ID } from "../../shared/grayzer.ts";
import { STAT_NAMES, type StatName } from "../../shared/sim/genome.ts";
import { fireball } from "../../shared/sim/wyvern.ts";
import { GAME_HOUR_TICKS } from "../../shared/sim/lazy.ts";
import type { Landmark } from "../../shared/world/landmark.ts";
import { iconSubjects, type IconFraming } from "../pack/icons.ts";
import { drivingTable, topSpeed } from "./driving.ts";
import { driven, handlingOf, type Handling } from "./handling.ts";
import { isWheelVehicle } from "../../shared/sim/vehicle.ts";
import type { Subject } from "./posters.ts";

export { num, time };

const marineGroups = { offshore: "Offshore speedboat", jon: "Jon boat", pwc: "Personal watercraft", yacht: "Motor yacht", catamaran: "Power catamaran" };

export type Kind = "creatures" | "characters" | "vehicles" | "items" | "resources" | "statuses" | "landmarks";
export const KINDS: readonly Kind[] = ["creatures", "items", "resources", "vehicles", "landmarks", "statuses", "characters"];

/** Another entry by its id, shown as a link where the wiki has it, with words after it. */
export interface Ref {
  id: string;
  note?: string;
}
/** A figure a server's settings change: its kind and inputs (client/core/wiki/rates.ts), and what it is at their defaults. */
export interface Rated {
  rate: string;
  v: string;
  text: string;
}
export type Cell = string | Ref | Rated;
export interface Table {
  title: string;
  head: Cell[];
  /** A cell of several parts, such as names that each link, is a list of them. */
  rows: (Cell | Cell[])[][];
  note?: Cell[];
  /** A taming table, worked out again on the page for the server's taming speed and difficulty. */
  taming?: TamingInput;
}
export interface Fact {
  label: string;
  value: Cell[];
}

export interface Entry {
  id: string;
  kind: Kind;
  label: string;
  group: string;
  facts: Fact[];
  tables: Table[];
  related: { relation: string; refs: Ref[] }[];
  /** The console line that makes one, from the command it names. */
  console: string | null;
  /** The owners whose sounds the entry plays. */
  owners: string[];
  picture: Omit<Subject, "key"> | null;
  /** What it is in a line, under its name on its card, where its group says too little. */
  line?: string;
  /** How a vehicle drives, as measured (handling.ts). */
  handling?: Handling;
}

const GAME_HOUR = GAME_HOUR_TICKS / TICK_RATE;

export const sentence = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
export const words = (id: string): string => sentence(id.slice(id.indexOf(":") + 1).replace(/[_/-]+/g, " "));
const labelOf = (d: Def): string => sentence(("label" in d && d.label) || words(d.id));
/** A figure as it reads at the defaults, with what the page needs to work it out for another server. */
const rate = (kind: string, v: number | string): Rated => ({ rate: kind, v: String(v), text: rated(kind, String(v)) });

const pct = (share: number): string => `${num(share * 100, 1)}%`;
const per = (n: number, unit = ""): string => `+${num(n, 2)}${unit}`;
/** Seconds as the wiki writes a short time: tenths below a minute. */
const brief = (s: number): string => (s < 60 ? `${num(s, 1)} s` : time(s));

const STAT_LABELS: Readonly<Record<StatName, string>> = {
  health: "Health", stamina: "Stamina", oxygen: "Oxygen", food: "Food", water: "Water", weight: "Weight",
  melee: "Melee damage", speed: "Movement speed", torpidity: "Torpidity", fortitude: "Fortitude",
  crafting: "Crafting skill", temperature: "Temperature",
};
/** Stats given as a share of the base: 1 is 100%. */
const SHARE_STATS: ReadonlySet<StatName> = new Set(["melee", "speed", "crafting"]);
const TEMPER = { hunts: "Aggressive", defends: "Neutral", flees: "Passive" } as const;
const ITEM_GROUPS: Readonly<Record<string, string>> = {
  resource: "Resource", consumable: "Consumable", weapon: "Weapon", ammo: "Ammunition", attachment: "Attachment",
  armor: "Armor", saddle: "Saddle", vehicle: "Vehicle", egg: "Egg", feces: "Feces", structure: "Structure",
};
const PLACEMENT: Readonly<Record<ShapeDef["role"], string>> = {
  foundation: "Place on the ground or snap to a foundation.",
  wall: "Snap to the edge of a foundation or ceiling, or stack on a wall.",
  ceiling: "Snap to a wall, pillar, foundation, or ceiling.",
  pillar: "Place on the ground or snap to a supporting piece.",
  door: "Snap into a doorway.",
  stairs: "Snap to a foundation or ceiling.",
  thing: "Place on the ground or on a level floor.",
};
const STRUCTURE_GROUPS: Readonly<Record<string, string>> = { piece: "Building", container: "Storage", station: "Crafting station", bed: "Bed" };
/** A node is grouped by what works it; one with no material is picked by hand. */
const NODE_GROUPS: Readonly<Record<string, string>> = { wood: "Tree", stone: "Rock" };

function statTable(d: SpeciesDef, survivor: boolean): Table | null {
  const rows: Cell[][] = [];
  for (const stat of STAT_NAMES) {
    const curve = d.stats?.[stat];
    if (!curve) continue;
    const [base, wildGain, tamedGain] = curve;
    const share = SHARE_STATS.has(stat);
    const shown = (n: number): string => (share ? pct(n) : num(n, 1));
    const gain = (g: number): string => (g === 0 ? "" : share ? per(base * g * 100, "%") : `${per(base * g)} (${pct(g)})`);
    const row = [STAT_LABELS[stat], shown(base), gain(survivor ? tamedGain : wildGain)];
    if (!survivor && !d.wildOnly) row.push(tamedGain === 0 ? "" : `+${pct(tamedGain)}`);
    rows.push(row);
  }
  if (rows.length === 0) return null;
  if (d.wildOnly) return { title: "Stats", head: ["Stat", "Base", "Wild level"], rows, note: ["This creature stays wild."] };
  const note = survivor ? "A point spent on a stat at a level-up adds what its row says." : "A wild level adds to the base; a level gained when tamed adds to what the wild levels made.";
  return { title: "Stats", head: survivor ? ["Stat", "Base", "A point"] : ["Stat", "Base", "Wild level", "Tamed level"], rows, note: [note] };
}

function tamingTable(d: SpeciesDef, defs: readonly Def[]): Table | null {
  if (!d.taming || !d.eats?.length || !d.stats?.torpidity) return null;
  const doses = defs.filter((x): x is ItemDef => x.type === "item" && x.dose !== undefined);
  const head: Cell[] = ["Level", "Torpor", "Wakes after", ...d.eats.map((f) => ({ id: f.item })), ...doses.map((x) => ({ id: x.id }))];
  const taming: TamingInput = {
    p: d.taming,
    ...(d.family ? { levelScale: d.family.levelScale } : {}),
    torpor: [d.stats.torpidity[0], d.stats.torpidity[1], d.torporDrain ?? 1],
    eats: d.eats.map((f) => [f.affinity, f.food] as const),
    doses: doses.map((x) => [x.dose!.torpor, x.dose!.seconds] as const),
  };
  if (d.taming.handSeconds) {
    const head = ["Level", ...d.eats.map(f => ({ id: f.item }))];
    return { title: "Taming", head, rows: tamingRows(taming), note: [`Offer one piece by hand every ${d.taming.handSeconds} seconds.`], taming };
  }
  const note = "Knocked out, then fed one food alone: how many, and how long. The doses keep it down through the slowest.";
  return { title: "Taming", head, rows: tamingRows(taming), note: [note], taming };
}

function dropTable(d: SpeciesDef, tools: readonly ItemDef[]): Table | null {
  if (!d.drops?.length) return null;
  const total = d.drops.reduce((n, x) => n + (x.weight ?? 1), 0);
  const rows = d.drops.map((x): (Cell | Cell[])[] => {
    const favoured = tools.filter((t) => t.tool!.on === x.favoured);
    // One cell, whichever tools favour it: two that work the same thing (a stone hatchet and a metal one) are a list in it.
    const by: Cell | Cell[] = favoured.length === 0 ? "" : favoured.length === 1 ? { id: favoured[0]!.id } : favoured.map((t): Cell => ({ id: t.id }));
    return [{ id: x.item }, rate("body", `${x.min} ${x.max}`), pct((x.weight ?? 1) / total), by];
  });
  const note: Cell[] = d.corpse
    ? ["A grown body takes ", rate("health", d.corpse.health), ` harvest damage before it is used up, a roll for every ${num(d.corpse.roll)}. A favoured tool picks its drop half as often again.`]
    : [];
  return { title: "Harvesting", head: ["Gives", "A roll", "Share", "More with"], rows, ...(note.length ? { note } : {}) };
}

/** What one hit on a node gives of each item, by hand and with each tool that works it. */
function yieldTable(d: NodeDef, tools: readonly ItemDef[]): Table {
  const working = tools.filter((t) => t.tool!.on === d.material);
  const ways: [Cell, number][] = [[handPickable(d.material) ? "A pick" : "By hand", 0], ...working.map((t): [Cell, number] => [{ id: t.id }, t.tool!.power])];
  const items = [...new Set(d.yields.map((y) => y.item))];
  const rows = items.map((item): Cell[] => [
    { id: item },
    ...ways.map(([, power]): Cell => {
      const got = d.yields.filter((y) => y.item === item && (power > 0 || !y.tool));
      const by = (y: NodeDef["yields"][number]): number => (power === 0 || y.flat ? 1 : power);
      return got.length ? rate("node", got.map((y) => `${y.min * by(y)} ${y.max * by(y)}`).join(",")) : "";
    }),
  ]);
  const note = d.material === undefined ? "What one pick gives." : "What one hit gives. The columns show each tool’s yield.";
  return { title: handPickable(d.material) ? "Picking" : "Gathering", head: ["Gives", ...ways.map(([h]) => h)], rows, note: [note] };
}

/** The console line that makes one of `id` with the command `name`, which must be registered. */
export type ConsoleLine = (name: string, id: string) => string;

export interface CatalogueInput {
  defs?: readonly Def[];
  landmarks?: readonly Landmark[];
  console?: ConsoleLine;
  /** Authored views of pieces' pictures, by mesh id. */
  framing?: ReadonlyMap<string, IconFraming>;
  /** Meshes the game's build has. */
  meshes?: ReadonlySet<string>;
}

/** The wiki's entries, in label order within each kind. */
export function buildCatalogue(input: CatalogueInput = {}): Entry[] {
  const defs = input.defs ?? CORE_CONTENT;
  const compiled = compileContent(defs);
  if (!compiled.registry) throw new Error(`the content does not compile: ${compiled.errors.join("; ")}`);
  const reg = compiled.registry;
  const line = input.console ?? ((name: string, id: string) => `${name} ${id}`);
  const has = (mesh: string): boolean => (input.meshes ? input.meshes.has(mesh) : mesh !== "box" && mesh !== "shape" && mesh !== "none");
  const byId = new Map(defs.map((d) => [d.id, d]));
  const of = <T extends Def["type"]>(type: T): Extract<Def, { type: T }>[] => defs.filter((d): d is Extract<Def, { type: T }> => d.type === type);
  const items = of("item");
  // The weakest first, so a table's columns read from bare hands up.
  const tools = items.filter((d) => d.tool).sort((a, b) => a.tool!.power - b.tool!.power);
  const engramOf = new Map(of("engram").map((e: EngramDef) => [e.item, e]));
  const placer = new Map<string, ItemDef>();
  for (const d of items) for (const s of d.places ?? []) if (!placer.has(s)) placer.set(s, d);
  // A station is named by the structure it is: the wiki has the item that places it.
  const made = (id: string): string => placer.get(id)?.id ?? id;
  const icons = new Map(iconSubjects(reg.defs, has).map((s) => [s.owner, s]));
  // A seat's occupant weighs its species' mass, or 80 kg where it gives none (server/urban.ts, payloadMass).
  const survivor = defs.find((d): d is SpeciesDef => d.type === "species" && d.class === "survivor");
  const driver = survivor?.mass || 80;
  const entries = new Map<string, Entry>();
  const add = (e: Entry): Entry => (entries.set(e.id, e), e);
  const entry = (id: string, kind: Kind, label: string, group: string, picture: Entry["picture"] = null, owners: string[] = []): Entry =>
    add({ id, kind, label, group, facts: [], tables: [], related: [], console: null, owners, picture });
  const facts = (e: Entry) => (label: string, ...value: Cell[]): void => void e.facts.push({ label, value });

  for (const d of of("species")) {
    const creature = d.class === "creature";
    if (!["creature", "survivor", "civilian", "vehicle"].includes(d.class)) continue;
    const kind: Kind = creature ? "creatures" : d.class === "vehicle" ? "vehicles" : "characters";
    let picture: NonNullable<Entry["picture"]>;
    if (d.skeleton === "human") {
      // A new survivor as the game makes one: its body's parts and its hair.
      const look = defaultLook();
      const colors = new Uint8Array(6);
      lookColors(look, colors);
      const body = `${d.mesh}_${SEX_IDS[look[LOOK_SEX]!]}`;
      const parts = SLOT_NAMES.map((p) => [`${body}/${p}`, `${d.mesh}/${p}`, `core:mannequin/${p}`].find(has) ?? "");
      const hair = `${body}/hair/${HAIR_STYLES[look[LOOK_HAIR]!]!.id}`;
      picture = { meshes: has(hair) ? [...parts, hair] : parts, colors: [...colors], body: true };
    } else picture = { meshes: [d.mesh], colors: d.regions?.map((r) => r?.colors[0]?.[0] ?? 0) ?? [], body: true };
    // A species with no art of its own is a stand-in, and not in the wiki (coverage.ts).
    if (!picture.meshes.every(has)) continue;
    // The hidden jet is left out, whatever art it has: finding it is the point.
    if (d.vehicle?.movement === "jet") continue;
    const vehicle = d.vehicle;
    // A road vehicle nobody drives is towed, whatever chassis it borrows.
    const group = vehicle?.movement === "boat" && vehicle.family ? marineGroups[vehicle.family]
      : vehicle && isWheelVehicle(vehicle) && !driven(vehicle) ? "Trailer"
      : vehicle && isWheelVehicle(vehicle) ? sentence((vehicle.frame ?? "car").replace("_", " ")) : vehicle ? sentence(vehicle.movement ?? "car")
      : creature ? (d.fly ? "Flyer" : "Creature") : "Human";
    const e = entry(d.id, kind, group === "Skateboard" ? "Street skateboard" : labelOf(d), group, picture, [d.id]);
    const fact = facts(e);
    if (kind === "vehicles") {
      const v = d.vehicle!;
      if (!driven(v)) {
        // Nobody sits in it to drive it: it is towed, or flies itself. Its tank, hold and health are what its kind needs,
        // and a server's settings give it its health, so its page says only what a player meets of it.
        fact("Driven", "By nobody aboard");
        if (v.doors.length) fact("Doors", String(v.doors.length));
        fact("Mass", `${num(v.spec.mass ?? d.mass ?? 0)} kg`);
        e.console = line("spawn", d.id);
        continue;
      }
      const handling = handlingOf(v, driver);
      e.handling = handling;
      fact("Top speed", topSpeed(handling));
      if (v.movement === "boat") {
        fact("Length", `${num(v.spec.halfLength * 2, 1)} m`);
        fact("Beam", `${num(v.spec.halfWidth * 2, 2)} m`);
      }
      fact("Seats", String(v.seats.length));
      if (v.doors.length) fact("Doors", String(v.doors.length));
      if (v.spec.fuelCapacity > 0) fact("Fuel tank", `${num(v.spec.fuelCapacity)} units`);
      fact("Health", num(d.stats?.health?.[0] ?? 0));
      if (d.slots) fact("Inventory", `${d.slots} slots`);
      if (d.stats?.weight) fact("Carries", `${num(d.stats.weight[0])} kg`);
      fact("Mass", `${num(v.spec.mass ?? d.mass ?? 0)} kg`);
      e.tables.push(drivingTable(handling));
      e.console = line("spawn", d.id);
    } else {
      if (creature) {
        fact("Temperament", TEMPER[d.temper ?? "flees"]);
        fact("Tameable", d.taming?.handSeconds ? "By hand" : d.taming && d.stats?.torpidity ? "By knockout" : "No");
        if (d.family) fact("Wild variant", pct(d.family.chance) + " of ", { id: d.family.base }, ` spawns, at ${num(d.family.levelScale)}× wild level`);
        const saddles = items.filter((s) => s.saddle?.fits === (d.family?.base ?? d.id));
        const rides: Cell[] = [];
        if (d.seats?.length) rides.push(`Without a saddle (${d.seats.length} ${d.seats.length === 1 ? "seat" : "seats"})`);
        for (const s of saddles) rides.push(rides.length ? " or a " : "With a ", { id: s.id });
        fact("Rideable", ...(rides.length ? rides : ["No"]));
        for (const { item, mult } of d.combat?.weight ?? []) fact("Carried weight", { id: item }, " weighs ", pct(mult), " of normal in its inventory.");
        if (d.id === "core:basilisk") {
          fact("Venom", "A bite adds torpor over ten seconds. Biting again before the dose wears off adds no extra venom.");
          fact("Burrow", "Use secondary attack on dry earth. Turrets lose track once you are under. The mound gives you away and a hit forces you up. Watch your oxygen and the Basilisk’s stamina.");
          fact("Ambush", "Equip a loaded ", { id: "core:rocket_launcher" }, " before mounting. Use secondary attack again to surface, then press crouch to fire. Dismount to reload.");
    }
        if (d.id === "core:basilosaurus") {
          fact("Feeding", "Approach the flank of a calm whale. Put meat in the last hotbar slot and press Use. It prefers ", { id: "core:meat_prime" }, ".");
          fact("Depth", "Swim in the upper 6 m for rapid healing. Pressure hurts at 19 m and deeper. Watch your own oxygen.");
          fact("Oil", "An active adult tame makes one ", { id: "core:oil" }, " per minute. Collect it before the inventory holds 20 to keep production going.");
        }
        if (d.id === "core:arthropluera") {
          fact("Feeding", "Crouch before it spots you, or lure it into deep water to break pursuit. Put ", { id: "core:spoiled_meat" }, " in the last hotbar slot and press Use near the awake animal.");
          fact("Water", "It can breathe underwater. Watch your own oxygen.");
          fact("Raiding", "Bite to chew through buildings, including metal. Use secondary attack on land to spit armour-eating acid.");
        }
        if (d.id === "core:allosaur") {
          fact("Hunting", "Wild trios share a target. Separate one or knock it out to break the pack.");
          fact("Pack leader", "Keep three conscious adults of your tribe within 20 m. The highest level glows orange, deals 50% more damage and takes 25% less. Press crouch to call the pack.");
          fact("Gash", "The leader’s secondary bite halves the target’s speed and drains 5% of its maximum health over 10 seconds. Bosses resist the wound. A second gash cannot extend it.");
        }
        if (d.id === "core:baryonyx") {
          fact("Swimming", "Aim down to dive, up to surface. The Baryonyx can stay underwater. Watch your own oxygen.");
          fact("Tailspin", "Use secondary attack while swimming to sweep the tail around you. It stuns smaller hostile swimmers.");
          fact("Fishing", "Fish kills heal your mount. Bite the carcass for ", { id: "core:meat_fish" }, ". It also heals when it eats raw or cooked fish.");
        }
        if (d.id === "core:yutyrannus") {
          fact("Fear", "Use secondary attack on land to weaken nearby enemies. Smaller creatures without riders flee. Apex creatures resist fear.");
          fact("Courage", "Press crouch on land to rally nearby allied tames. They resist fear, deal more damage and take less. Both roars share a cooldown.");
        }
        if (d.id === "core:daeodon") {
          fact("Healing", "Use secondary attack while riding to heal nearby allied survivors and tames. The Daeodon keeps healing after dismount until everyone is healthy or food runs low.");
          fact("Fuel", "Stock its inventory with ", { id: "core:meat_cooked" }, ". A tamed Daeodon gets twice as much food from cooked meat as raw meat.");
          fact("Manure", "On land, select a ", { id: "core:stimberry" }, " in the Daeodon’s inventory and choose Feed Stimberry. It spends food to leave ", { id: "core:feces_medium" }, ".");
        }
        if (d.id === "core:ammonite") {
          fact("Scent", "A hit marks the attacker for a minute and draws wild attackers within 28 metres. Harvest ", { id: "core:ammonite_bile" }, " to make ", { id: "core:dart_pheromone" }, " for the long rifle.");
        }
        if (d.id === "core:archaeopteryx") {
          fact("Diving strike", "A lone hunter leaps at close range. Step aside as its wings open. A hit unseats exposed riders and stuns for 2.5 seconds. The next 15 seconds protect you against another stun.");
        }
        if (d.id === "core:tek_anky") {
          fact("Siege cannons", "Load ", { id: "core:element" }, " into the mount. Secondary attack braces and fires both barrels for one Element every eight seconds.");
          fact("Cockpit", "The blue shield absorbs 80% of incoming combat damage to the seated rider. The tank walks on the seabed. The rider still needs air.");
        }
        if (d.id === "core:ankylo" || d.id === "core:tek_anky") {
          fact("Unattended mining", "Leave an adult facing a rock within club reach. It swings while below half its carrying capacity.");
          fact("Mining", "Face a rock and use primary attack. By default one swing gathers the whole rock. The Anky gathers extra ", { id: "core:ore" }, " and other minerals and carries them at reduced weight.", d.id === "core:ankylo" ? " Secondary attack bites." : " The Tek Anky gathers 20% more than a regular Anky.");
        }
        if (d.id === "core:castoroides") {
          fact("Gathering", "Ride up to a tree and hold the primary attack. Each bite puts wood in the beaver’s bag.");
          fact("Dams", "Look for stick dams near wild beavers on the beach. Opening a dam alerts nearby wild beavers.");
        }
        if (d.id === GRAYZER_ID) {
          fact("Availability", "Admin summon or shop where offered. No wild spawns.");
          fact("Collector", "One ", { id: COLLECT_POWER }, " per successful pulse");
          e.tables.push({
            title: "Riding Grayzer", head: ["Control", "Action"],
            rows: [
              ["F", "Open cargo to load shards and building materials."],
              ["Left click", "Stomp with the front leg."],
              ["Hold right mouse", `Gather stone, wood and plants up to ${COLLECT_REACH} m from the jaw.`],
              ["C", [`Fit the deck using ${DECK_COST} × `, { id: made(DECK_FLOOR) }, " from cargo."]],
              ["X", `Extend or retract the driveway. Leave ${DRIVE_RUN} m clear behind the deck. Grayzer stays parked while it is down.`],
              ["N", ["Fit one ", { id: made("core:pillar_metal") }, " from cargo on the head. The server must allow head support and at least three floors."]],
              ["E", "Step onto the deck if clear. Hold Shift to get off on the ground."],
            ],
            note: ["Park on dry ground before using C, X or N. Fit the deck first, then dismount to build."],
          });
        }
        const breath = d.fly?.soar?.breath;
        if (breath) {
          const modes = breath.element === "fire" ? [fireball(breath), breath] : [breath];
          fact("Breath", modes.map((b) => `${b.name} (${num(b.reach)} m)`).join(", "));
          fact("Breath immunity", `${sentence(breath.element)} breath`);
        }
        if (d.breeds) {
          const egg = d.breeds.egg ? byId.get(d.breeds.egg) : undefined;
          fact("Breeds", ...(egg?.type === "prop" && egg.item ? ["Lays a ", { id: egg.item }] : ["Bears live young"]));
          fact(d.breeds.egg ? "Incubation" : "Gestation", rate("hatch", d.breeds.incubate));
          fact("Maturation", rate("mature", d.breeds.mature));
        }
      }
      fact("Speed", `${num(d.walkSpeed, 1)} m/s walking, ${num(d.walkSpeed * d.sprintMul, 1)} sprinting`);
      if (d.fly) fact("Flies", "Yes");
      const takes = Object.entries(d.takes ?? {}).map(([type, x]) => `${sentence(type)} ×${num(x)}`);
      const zones = Object.entries(d.zones ?? {}).map(([zone, x]) => `${sentence(zone)} hits ×${num(x)}`);
      if (takes.length || zones.length) fact("Damage taken", [...takes, ...zones].join(", "));
      if (d.killXp) fact("Experience for a kill", rate("killxp", d.killXp), " at level 1, a tenth more a level");
      const stats = statTable(d, d.class === "survivor");
      if (stats) e.tables.push(stats);
      const taming = creature ? tamingTable(d, defs) : null;
      if (taming) e.tables.push(taming);
      const drops = dropTable(d, tools);
      if (drops) e.tables.push(drops);
      if (creature) e.console = line(d.id === GRAYZER_ID ? "gmsummon" : "spawn", d.id);
    }
  }

  for (const d of items) {
    const engram = engramOf.get(d.id);
    const placed = (d.places ?? []).map((s) => byId.get(s)).filter((s): s is StructureDef => s?.type === "structure");
    const first = placed[0];
    const group = first ? (STRUCTURE_GROUPS[first.class] ?? "Structure") : (ITEM_GROUPS[d.class] ?? sentence(d.class));
    const icon = icons.get(d.id);
    const picture = icon ? { meshes: [icon.mesh], colors: icon.colors, body: false, framing: input.framing?.get(icon.mesh) ?? input.framing?.get(icon.mesh.replace(/\/dropped$/, "")) ?? null } : null;
    const e = entry(d.id, "items", labelOf(engram ?? d), group, picture, [d.id, ...placed.map((s) => s.id)]);
    e.console = line("give", d.id);
    const fact = facts(e);
    fact("Weight", `${num(d.weight ?? 0.1)} kg`);
    // A thing that wears out or holds rounds keeps its stack of one (shared/content/tuning.ts).
    const single = (d.weapon !== undefined || d.wear !== undefined || d.tool !== undefined) && d.weapon?.kind !== "thrown";
    fact("Stack", d.stack > 1 && !single ? rate("stack", d.stack) : String(d.stack));
    if (d.spoilHours !== undefined) fact("Spoils in", rate("spoil", d.spoilHours * GAME_HOUR));
    if (d.eat) fact("Eaten", [d.eat.food && `${num(d.eat.food)} food`, d.eat.water && `${num(d.eat.water)} water`, d.eat.health && `${num(d.eat.health)} health`].filter(Boolean).join(", "));
    if (d.dose) fact("Fed to a creature", `${num(d.dose.torpor)} torpor over ${time(d.dose.seconds)}`);
    if (d.fuel) fact("Burns for", time(d.fuel));
    if (d.tool) fact("Tool", `Works ${d.tool.on} at ${num(d.tool.power)}× bare hands, ${d.tool.uses} uses`);
    if (d.wear) fact("Armor", `${num(d.wear.armor)} on the ${d.wear.slot}, ${d.wear.uses} durability`);
    if (d.saddle) fact("Saddle", `${num(d.saddle.armor)} armor, ${d.saddle.seats.length} ${d.saddle.seats.length === 1 ? "seat" : "seats"} on a `, { id: d.saddle.fits });
    const pulse = d.saddle?.pulse;
    if (pulse) fact("Mounted pulse", `Press ${pulse.trigger === "special" ? "G" : "RMB"} to fire. Each shot uses one `, { id: pulse.fuel }, " from the mount’s inventory.");
    if (d.deploys) fact("Deploys a", { id: d.deploys });
    const gives = [d.ammo?.buff, d.weapon?.cloud?.buff, ...(d.use?.buffs ?? [])].filter((b): b is string => b !== undefined);
    if (gives.length) fact("Gives", ...gives.flatMap((id, k): Cell[] => [...(k ? [", "] : []), { id }]));
    const w = d.weapon;
    if (w) {
      if (w.damage) fact("Damage", `${num(w.damage)}${w.type ? ` ${w.type}` : ""}`);
      if (w.reach) fact("Reach", `${num(w.reach)} m`);
      if (w.clip) fact("Magazine", `${w.clip}, ${num(w.reload ?? 0)} s to reload`);
      if (w.interval) fact("Rate of fire", `${num(1 / w.interval, 1)} a second`);
      fact("Durability", `${w.uses} uses`);
      if (w.melee) fact("Strikes for", `${num(w.melee.damage)} damage`);
      const ammo = (w.ammo ?? []).map((a) => byId.get(a)).filter((a): a is ItemDef => a?.type === "item" && a.ammo !== undefined);
      const hit = (a: ItemDef): string => `${num(a.ammo!.damage * (w.power ?? 1))}${a.ammo!.pellets ? ` × ${a.ammo!.pellets} pellets` : ""} ${a.ammo!.type}`;
      if (ammo.length) e.tables.push({ title: "Ammunition", head: ["Fires", "Damage"], rows: ammo.map((a): Cell[] => [{ id: a.id }, hit(a)]) });
      if (w.fits?.length) e.related.push({ relation: "Takes", refs: w.fits.map((id) => ({ id })) });
    }
    if (d.ammo && !w) fact("Damage", `${num(d.ammo.damage)}${d.ammo.pellets ? ` × ${d.ammo.pellets} pellets` : ""} ${d.ammo.type}`);
    if (first) {
      const shape = first.shape ? byId.get(first.shape) : undefined;
      if (first.floor) fact("Placement", "Place on a level foundation or ceiling.");
      else if (shape?.type === "shape") fact("Placement", PLACEMENT[shape.role]);
      else fact("Placement", PLACEMENT.thing);
      fact("Health", num(first.hp));
      const size = first.half.map((h) => num(h * 2, 1)).join(" × ");
      fact("Size", `${size} m`);
      const material = first.material ? byId.get(first.material) : undefined;
      if (material?.type === "material") {
        const takes = Object.entries(material.takes ?? {}).map(([type, x]) => `${type} ×${num(x)}`);
        if (takes.length) fact("Harmed by", takes.join(", "));
        const days = first.decayDays ?? material.decayDays;
        if (days) fact("Decays", `after ${num(days)} days unvisited`);
      }
      if (first.slots) fact("Holds", `${first.slots} stacks`);
      if (first.keeps) fact("Keeps food", `${num(first.keeps)}× as long`);
      if (first.makesAs?.length) fact("Also makes", "what is made at ", ...first.makesAs.flatMap((s, k): Cell[] => [...(k ? [k === first.makesAs!.length - 1 ? " and " : ", "] : []), { id: made(s) }]));
      if (first.burns?.length) fact("Burns", ...first.burns.flatMap((b, k): Cell[] => [...(k ? [", "] : []), { id: b.item }, ` for ${time(b.seconds)}`]));
      if (first.bed) fact("Respawn", first.once ? "Once, for whoever set it down" : `Every ${time(first.wait ?? 0)}`);
      if (placed.length > 1) e.related.push({ relation: "Also set as", refs: placed.slice(1).map((s) => ({ id: s.id, note: labelOf(s) })) });
    }
    if (d.craft) {
      const c = d.craft;
      e.tables.push({
        title: "Crafting",
        head: ["Ingredient", "Count"],
        rows: c.needs.map((n): Cell[] => [{ id: n.item }, String(n.count)]),
        note: [`${c.count && c.count > 1 ? `Makes ${c.count} in` : "Takes"} ${time(c.seconds)}`, ...(c.xp ? [" and gives ", rate("craftxp", c.xp), " experience"] : []), "."],
      });
      if (c.at) fact(c.fired ? "Made in" : "Crafted at", { id: made(c.at) });
      else fact("Crafted", "In the hands");
      if (c.level) fact("Needs level", String(c.level));
    }
    if (engram) {
      fact("Engram", `Level ${engram.level}, ${engram.cost} ${engram.cost === 1 ? "point" : "points"}${engram.auto !== undefined ? `, learnt at level ${engram.auto}` : ""}`);
    }
    if (d.cooks) fact("Cooks into", { id: d.cooks.into }, ` over ${time(d.cooks.seconds)}`);
    if (d.spoilsInto) fact("Spoils into", { id: d.spoilsInto });
    if (d.burnsInto) fact("Leaves", { id: d.burnsInto }, " when burnt");
  }

  for (const d of of("node")) {
    // The first individual a node names is its usual one.
    const variant = d.variants?.[0]?.mesh;
    const mesh = variant && has(variant) ? variant : d.mesh === "box" ? d.id : d.mesh;
    const e = entry(d.id, "resources", labelOf(d), d.material === undefined ? "Picked by hand" : (NODE_GROUPS[d.material] ?? sentence(d.material)), has(mesh) ? { meshes: [mesh], colors: [d.color], body: true, sides: 1 } : null);
    const fact = facts(e);
    const working = tools.filter((t) => t.tool!.on === d.material);
    if (handPickable(d.material)) fact("Gathered", "By hand, with the use key");
    if (d.material !== undefined) fact("Worked with", ...(working.length ? working.flatMap((t, k): Cell[] => [...(k ? [", "] : []), { id: t.id }]) : ["Bare hands"]));
    fact("Used up after", rate("hits", d.hits), d.material === undefined ? " picks" : " hits");
    fact("Grows back", rate("respawn", d.respawnHours * GAME_HOUR), " after it is used up");
    fact("Experience", rate("harvestxp", d.xp), d.material === undefined ? " a pick" : " a hit");
    if (d.sea) fact("Grows", d.sea === "under" ? "Under the sea" : "On land or under the sea");
    if (d.soft) fact("Walked through", "Yes");
    e.tables.push(yieldTable(d, tools));
  }

  for (const d of of("buff")) {
    const e = entry(d.id, "statuses", labelOf(d), d.good ? "Helps" : "Harms");
    const fact = facts(e);
    const lasts = d.seconds === undefined ? "Until it is taken away" : brief(d.seconds);
    fact("Lasts", lasts, d.survivorSeconds !== undefined ? `, ${brief(d.survivorSeconds)} on a survivor` : "");
    if (d.again === "stack") fact("Given again", "Each lasts its own time, one on another");
    if (d.health) fact("Health", `${d.health > 0 ? "+" : ""}${num(d.health, 2)} a second${d.damage ? `, as ${d.damage} damage` : ""}`);
    if (d.torpor) fact("Torpor", `${d.torpor > 0 ? "+" : ""}${num(d.torpor, 2)} a second`);
    if (d.speed !== undefined) fact("Speed", pct(d.speed));
    if (d.dealt !== undefined) fact("Damage dealt", pct(d.dealt));
    if (d.taken !== undefined) fact("Damage taken", pct(d.taken));
    if (d.root) fact("Moves", "Not at all");
    if (d.immune) fact("Harmed", "By nothing");
    if (d.only?.length) fact("Only on", ...d.only.flatMap((id, k): Cell[] => [...(k ? [", "] : []), { id }]));
    if (d.after) fact("Afterwards", { id: d.after });
  }

  for (const l of input.landmarks ?? LANDMARKS) landmarkEntry(l, entry, facts, has);

  // The other way round: what uses each thing, and where it is found.
  const back = (id: string, relation: string, ref: Ref): void => {
    const e = entries.get(id);
    if (!e) return;
    let group = e.related.find((r) => r.relation === relation);
    if (!group) e.related.push((group = { relation, refs: [] }));
    if (!group.refs.some((r) => r.id === ref.id && r.note === ref.note)) group.refs.push(ref);
  };
  for (const d of items) {
    for (const n of d.craft?.needs ?? []) back(n.item, "Used to craft", { id: d.id });
    if (d.craft?.at) back(made(d.craft.at), "Crafts", { id: d.id });
    for (const a of d.weapon?.ammo ?? []) back(a, "Fired by", { id: d.id });
    for (const f of d.weapon?.fits ?? []) back(f, "Fits", { id: d.id });
    if (d.cooks) back(d.cooks.into, "Cooked from", { id: d.id });
    if (d.spoilsInto) back(d.spoilsInto, "Spoiled from", { id: d.id });
    if (d.deploys) back(d.deploys, "Built from", { id: d.id });
    if (d.saddle) {
      back(d.saddle.fits, "Ridden with", { id: d.id });
      for (const s of of("species")) if (s.family?.base === d.saddle.fits) {
        back(s.id, "Ridden with", { id: d.id });
        back(d.id, "Also fits", { id: s.id });
      }
    }
    for (const b of [d.ammo?.buff, d.weapon?.cloud?.buff, ...(d.use?.buffs ?? [])]) if (b) back(b, "Given by", { id: d.id });
  }
  for (const s of of("species")) {
    for (const x of s.drops ?? []) back(x.item, "Harvested from", { id: s.id });
    for (const f of s.eats ?? []) back(f.item, "Tames", { id: s.id });
    if (s.feces) back(s.feces, "Left by", { id: s.id });
    for (const b of s.buffs ?? []) back(b, "Always on", { id: s.id });
  }
  for (const n of of("node")) {
    for (const item of new Set(n.yields.map((y) => y.item))) {
      const [bare, tool] = [n.yields.some((y) => y.item === item && !y.tool), n.yields.some((y) => y.item === item && y.tool)];
      back(item, "Gathered from", bare && tool ? { id: n.id, note: "more with a tool" } : tool ? { id: n.id, note: "with a tool" } : { id: n.id });
    }
    for (const t of tools) if (t.tool!.on === n.material) back(t.id, "Works", { id: n.id });
  }
  for (const b of of("buff")) {
    for (const s of b.only ?? []) back(s, "Can be", { id: b.id });
    if (b.after) back(b.after, "Follows", { id: b.id });
  }
  for (const l of input.landmarks ?? LANDMARKS) for (const v of l.vehicles) back(v.kind, "Moored at", { id: l.name });
  // What content alone does not link: the starter book's drops, the street's wrecks and the rubble of what is broken.
  const book = withEverySpecial(starterBook());
  const loot = catalogOf(reg);
  for (const [item, ways] of reachOf(defs, book, (id) => !loot.byId.get(id)?.never).ways) {
    const e = entries.get(item);
    if (!e) continue;
    const tiers = book.tiers.filter((t) => ways.some((w) => w.how === "dropped" && book.tables[w.from]?.tier === t.key)).map((t) => t.name);
    if (tiers.length) e.facts.push({ label: "Supply drops", value: [tiers.join(", ")] });
    // World loot, by each source's name: a body, a hold, a street thing, a room, one city's special.
    const found = [...new Set(ways.filter((w) => w.how === "found").map((w) => book.sources?.find((src) => src.key === w.from)?.name ?? w.from))];
    if (found.length) e.facts.push({ label: "Found in", value: [found.join(", ")] });
    if (ways.some((w) => w.how === "salvaged")) e.facts.push({ label: "Salvaged from", value: ["Street wrecks"] });
    const rubble = ways.filter((w) => w.how === "mined").map((w) => w.from.slice(w.from.indexOf(":") + 1).replace(/^z*mat_/, "").replace(/_/g, " "));
    if (rubble.length) e.facts.push({ label: "Mined from", value: [`Rubble of ${rubble.join(", ")}`] });
  }
  return KINDS.flatMap((k) => [...entries.values()].filter((e) => e.kind === k).sort((a, b) => a.label.localeCompare(b.label)));
}

/**
 * A landmark's entry, by its name: its doors and what moves when used, the vehicles it brings, and its picture drawn from its
 * own meshes where its pieces stand. No size: what is walked of it takes in its gangway and masts, and the content does not
 * say which pieces are the thing itself.
 */
function landmarkEntry(l: Landmark, entry: (id: string, kind: Kind, label: string, group: string, picture?: Entry["picture"]) => Entry, facts: (e: Entry) => (label: string, ...value: Cell[]) => void, has: (mesh: string) => boolean): void {
  const defs = new Map(l.defs.map((d) => [d.id, d]));
  const placed = l.pieces.map((p) => ({ p, d: defs.get(p.kind) as StructureDef }));
  const meshes = [...new Set(placed.map(({ d }) => d.mesh).filter((m) => m !== "none"))];
  const places = placed.filter(({ d }) => d.mesh !== "none").map(({ p, d }) => [meshes.indexOf(d.mesh), ...p.at, p.yaw] as [number, number, number, number, number]);
  const e = entry(l.name, "landmarks", sentence(l.name), "Landmark", meshes.length && meshes.every(has) ? { meshes, colors: [], body: true, places } : null);
  const fact = facts(e);
  const doors = placed.filter(({ d }) => d.opens && d.shape && (defs.get(d.shape) as ShapeDef | undefined)?.role === "door").length;
  if (doors) fact("Doors", `${doors} that open and close`);
  const moving = placed.filter(({ d }) => d.motion);
  for (const { d } of moving) fact(words(d.id), `${sentence(d.motion!.say[0])} or ${d.motion!.say[1]}, over ${time(d.motion!.seconds)}`);
  if (placed.every(({ d }) => d.material === undefined)) fact("Harmed by", "Nothing");
  if (l.vehicles.length) fact("Brings", ...l.vehicles.flatMap((v, k): Cell[] => [...(k ? [", "] : []), { id: v.kind }]));
  const parts = [...moving.map(({ d }) => words(d.id)), ...(doors ? [`${doors} doors`] : []), ...l.vehicles.map((v) => `a ${words(v.kind).toLowerCase()}`)];
  e.line = parts.length ? parts.join(" · ") : "Landmark";
}

/** What each entry and node is called, for words beside a link. */
export function namesOf(entries: readonly Entry[], defs: readonly Def[] = CORE_CONTENT): Map<string, string> {
  const out = new Map(defs.filter((d) => d.type === "node" || d.type === "structure").map((d) => [d.id, labelOf(d)]));
  for (const e of entries) out.set(e.id, e.label);
  return out;
}

/** Use a placed model where it has detail, including the lit form of a station. */
export function itemPortraitEntries(entries: readonly Entry[], defs: readonly Def[], meshes: readonly ManifestMesh[]): Entry[] {
  const definitions = new Map(defs.map((d) => [d.id, d]));
  const built = new Map(meshes.map((mesh) => [mesh.id, mesh]));
  const meshOf = (structure: StructureDef): string => structure.mesh === "shape" || structure.mesh === "box" ? structure.id : structure.mesh;
  const hasDetail = (structure: StructureDef, mesh: string): boolean => {
    const level = built.get(mesh)?.levels[0];
    return !!level && (structure.class === "piece" || level.tris > 12 || !!level.sections?.length);
  };
  return entries.map((entry) => {
    if (entry.kind !== "items" || !entry.picture) return entry;
    const item = definitions.get(entry.id);
    if (item?.type !== "item" || !item.places?.length) return entry;
    const mesh = entry.picture.meshes[0]!;
    const places = item.places.map((id) => definitions.get(id)).filter((d): d is StructureDef => d?.type === "structure");
    const shown = places.find((d) => meshOf(d) === mesh);
    if (!shown || hasDetail(shown, mesh)) return entry;
    const variants = places.flatMap((d) => [d, d.lights ? definitions.get(d.lights) : undefined]);
    for (const d of variants) {
      if (d?.type !== "structure") continue;
      const other = meshOf(d);
      if (hasDetail(d, other)) return { ...entry, picture: { meshes: [other], colors: [d.color], body: false } };
    }
    return { ...entry, picture: null };
  });
}
