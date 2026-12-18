// Stations: structures things are made or changed at, and the fires among them. A station is a structure, so its
// definition is a StructureDef and its class a row of structures.ts. What is here is what only a station has: its fuel,
// what it does while lit, and the columns for them.

import { TICK_RATE } from "../../coords.ts";
import { f, f32, list, u16, u8, type Checking, type Fields, type Kind } from "../kind.ts";
import type { Registry } from "../registry.ts";
import { stationFaults } from "./station-faults.ts";
import type { StructureDef } from "./structures.ts";

/** The longest one piece of fuel may burn or one item take to cook. Thirty days. */
export const MAX_BURN_SECONDS = 30 * 86400;

/** A station's fuel, fire and power (planning/reference/stations-plan.md). Both kinds of a lit pair say the same. */
export interface StationFields {
  /**
   * The only fuel this station burns, and the seconds one piece lasts in it (the fabricator's gasoline, the preserving bin's
   * sparkpowder). Omitted, it burns every item by the item's own `fuel`, as a campfire does.
   */
  readonly burns?: readonly { readonly item: string; readonly seconds: number }[];
  /** Extra automatic recipes. Repeat an existing fired recipe up to `batches` times per cycle, or convert one
   * piece of `from` into what burning it normally leaves, without using it as fuel. */
  readonly refines?: readonly { readonly item: string; readonly seconds: number; readonly batches: number; readonly makes?: number; readonly from?: string }[];
  /** False for a fire that does not cook what has `cooks` (M1), as the forge and the preserving bin do not. Omitted, it cooks. */
  readonly cooks?: boolean;
  /**
   * How many times as long things keep in it, as a species' `keeps` (M6): a feeding trough's 4 always, a preserving bin's
   * 10 on its lit kind only. A station whose two kinds keep differently has every spoil clock rescaled at the tick it swaps
   * (server/preserve.ts).
   */
  readonly keeps?: number;
  /**
   * It holds a charge full while this is its kind (ItemDef.charge): a soul vault's lit kind only, so a full soul ball in
   * it loses nothing while it burns, and runs down from full from the tick it goes out (Items.rekeep).
   */
  readonly charges?: boolean;
  /**
   * Its jobs run only while it burns (M5): no job is taken while it is out, and a unit under way when it goes out waits with
   * its ticks left (Job.rest) until it is lit again. Both kinds of a lit pair say it.
   */
  readonly powered?: boolean;
  /** A generator in range runs the station automatically without consuming fuel in its slots. */
  readonly grid?: boolean;
  /** It is not lit while its foot is below the map's sea level (M8). */
  readonly dry?: boolean;
  /** It lights and burns under water, as the Tek generator does. Any other is not lit there, and goes out when flooded. */
  readonly wet?: boolean;
  /** Other stations whose recipes it makes too, as the tek workstation makes the smithy's. Never a fire. */
  readonly makesAs?: readonly string[];
}

// The stations wave's (planning/reference/stations-plan.md, S0). `burns` is read (Registry.stationFuel), `powered`
// (Progression, server/power.ts, S2), `cooks` (the hearth, S1 and S3), `keeps` (server/preserve.ts, S3) and `dry`
// (S1); the rest are stubs, each read once its project builds it.
export const STATION_FIELDS = {
  burns: f("list", "the fuel a station takes and how long each piece burns in it", { refs: { "[].item": "item" } }),
  refines: f("list", "automatic recipes and their batch limits at this station", { refs: { "[].item": "item", "[].from": "item" } }),
  cooks: f("switch", "whether a lit station cooks raw meat, as a campfire does and a forge does not"),
  keeps: f("number", "GetSpoilingTimeMultiplier of its inventory"),
  charges: f("switch", "a powered cryofridge holding its cryopods' charge"),
  grid: f("switch", "runs on nearby Tek Generator power"),
  powered: f("switch", "bRequiresPower: its crafting runs only while it is on"),
  dry: f("switch", "not lit, or not working, under water"),
  wet: f("switch", "lit and burning under water, as a Tek generator on the seabed"),
  makesAs: f("list", "the Tek Replicator's crafting of other stations' engrams", { refs: { "[]": "structure" } }),
} satisfies Fields<StationFields>;

/** One automatic recipe at a particular station. Needs is a flat list of item/count pairs for one batch. */
export interface RefiningRecipe {
  readonly item: number;
  readonly needs: Uint16Array;
  readonly seconds: number;
  readonly makes: number;
  readonly batches: number;
}

export function stationRecipe(reg: Registry, kind: number, item: number): RefiningRecipe | undefined {
  return reg.stationRefines[reg.stationBase[kind]!]?.find((r) => r.item === item);
}

/** Whether a station makes an item, including its automatic recipes. */
export function stationMakes(reg: Registry, station: number, item: number): boolean {
  const base = reg.stationBase[station] ?? 0, at = reg.craftAt[item] ?? 0;
  return base !== 0 && (at === base || !!reg.stationAlso[base]?.includes(at) || !!stationRecipe(reg, base, item));
}

/** The stations item `item` is made at, by base kind: the one its recipe names, then each that makes as it. None for the hands. */
export function stationsMaking(reg: Registry, item: number): number[] {
  const at = reg.craftAt[item] ?? 0;
  const out = at ? [at] : [];
  for (let k = 1; k < reg.defs.length; k++) if (k !== at && reg.stationBase[k] === k && stationMakes(reg, k, item)) out.push(k);
  return out;
}

/** What is wrong with the fuel a station names. */
export function fuelFaults(d: StructureDef, { errors, positive }: Checking): void {
  if (d.burns === undefined) return;
  if (!Array.isArray(d.burns) || d.burns.length === 0) errors.push(`${d.id}: burns names at least one fuel`);
  for (const b of Array.isArray(d.burns) ? d.burns : []) positive(d, "a fuel's seconds", b?.seconds, MAX_BURN_SECONDS);
  if (Array.isArray(d.burns) && new Set(d.burns.map((b) => b?.item)).size !== d.burns.length) errors.push(`${d.id}: burns names each fuel once`);
}


const columns = (n: number) => ({
  /** Per structure: 1 where it holds a charge full (ItemDef.charge). */
  charges: u8(n),
  // The stations wave's columns (planning/reference/stations-plan.md, S0). `stationBase`, `stationFuel` and `powered` (S2)
  // are read; the rest are compiled and read by nothing until the project named builds them.
  /**
   * Per structure: the one station it is to what is made at it, the unlit kind of a lit pair and the kind itself otherwise
   * (0 for everything else). `craftAt` holds base kinds, so a fire lit and out is one crafting station (M2).
   */
  stationBase: u16(n),
  /** Per structure that names its own fuel (`burns`): the ticks one of each item burns in it, 0 for what it does not take. Null where it burns every item's own fuel (fuelTicks). */
  stationFuel: list<Uint32Array>(n),
  /** Per structure: 0 for a fire that does not cook (`cooks: false`), else 1. */
  stationCooks: u8(n),
  /** Per structure: how many times as long things keep in it, 1 where not given (M6). Registry.keeps holds the same. */
  structKeeps: f32(n, 1),
  /** Per station that makes as others (`makesAs`): their base kinds. Null where it makes only its own recipes. */
  stationAlso: list<Uint16Array>(n),
  /** Per item made by a fire by itself (`craft.fired`): the station's base kind, else 0. */
  firedAt: u16(n),
  /** Per station base kind, the recipes its fire runs concurrently. */
  stationRefines: list<RefiningRecipe[]>(n),
  /** A nearby generator starts and stops this station. */
  stationGrid: u8(n),
  /** S2 and S1, per structure: 1 if its jobs run only while it burns, and 1 if it is not lit below sea level. */
  powered: u8(n),
  dry: u8(n),
  /** Per structure: 1 where it lights and burns under water (`wet`). */
  stationWet: u8(n),
});

export const stations: Kind<StructureDef, ReturnType<typeof columns>> = {
  type: "structure",
  survey({ errors, input }) {
    // A station's recipes take from its slots and put the product there, so a station something is made at must have some.
    const stationSlots = new Map(input.flatMap((d) => (d.type === "structure" && d.class === "station" ? [[d.id, d.slots ?? 0] as const] : [])));
    for (const d of input) if (d.type === "item" && d.craft?.at !== undefined && stationSlots.get(d.craft.at) === 0) errors.push(`${d.id}: it is made at "${d.craft.at}", which has no slots to make it from`);
    errors.push(...stationFaults(input));
  },
  columns,
  fill(d, i, reg) {
    if (d.cooks !== false) reg.stationCooks[i] = 1;
    reg.structKeeps[i] = d.keeps ?? 1;
    reg.keeps[i] = reg.structKeeps[i]!;
    if (d.charges) reg.charges[i] = 1;
    if (d.grid) reg.stationGrid[i] = 1;
    if (d.powered) reg.powered[i] = 1;
    if (d.dry) reg.dry[i] = 1;
    if (d.wet) reg.stationWet[i] = 1;
  },
  link(d, i, reg) {
    if (!d.burns && !d.grid) return;
    const table = (reg.stationFuel[i] = new Uint32Array(reg.defs.length));
    // At least 1 tick, because 0 means it takes no such fuel.
    for (const b of d.burns ?? []) table[reg.index.get(b.item)!] = Math.max(1, Math.round(b.seconds * TICK_RATE));
  },
  finish(reg) {
    const n = reg.defs.length;
    // A lit station is its unlit kind to what is made at it, so an item made `at` either is made at both.
    for (let i = 1; i < n; i++) if (reg.defs[i]!.type === "structure") reg.stationBase[i] = reg.burning[i] === 1 && reg.lights[i] !== 0 ? reg.lights[i]! : i;
    for (let i = 1; i < n; i++) {
      const d = reg.defs[i]!;
      if (d.type === "structure" && d.makesAs?.length) reg.stationAlso[i] = Uint16Array.from(d.makesAs, (id) => reg.stationBase[reg.index.get(id)!]!);
    }
    for (let i = 1; i < n; i++) {
      if (reg.craftAt[i] !== 0) reg.craftAt[i] = reg.stationBase[reg.craftAt[i]!]!;
      const d = reg.defs[i]!;
      if (d.type === "item" && d.craft?.fired) {
        const base = reg.firedAt[i] = reg.craftAt[i]!;
        (reg.stationRefines[base] ??= []).push({ item: i, needs: reg.recipeOf[i]!, seconds: d.craft.seconds, makes: d.craft.count ?? 1, batches: 1 });
      }
    }
    for (let i = 1; i < n; i++) {
      const d = reg.defs[i]!;
      if (d.type !== "structure" || !d.refines || reg.stationBase[i] !== i) continue;
      for (const r of d.refines) {
        const item = reg.index.get(r.item)!, product = reg.defs[item]!;
        const needs = r.from ? Uint16Array.of(reg.index.get(r.from)!, 1) : reg.recipeOf[item]!;
        const makes = r.makes ?? (product.type === "item" && !r.from ? product.craft?.count ?? 1 : 1);
        (reg.stationRefines[i] ??= []).push({ item, needs, seconds: r.seconds, makes, batches: r.batches });
      }
    }
  },
};
