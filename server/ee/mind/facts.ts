// One reading of the survivor, taken before each decision.

import type { ItemDef } from "../../../shared/content/defs.ts";
import { EE_DEFAULTS, type EePolicy } from "../../../shared/net/ee.ts";
import { MODE_SWIM } from "../../../shared/sim/character.ts";
import { F_GROUNDED } from "../../../shared/sim/entities.ts";
import { FLAG_BLUEPRINT, HOTBAR_SLOTS, type Inventory } from "../../../shared/sim/items.ts";
import { V_FOOD, V_HEALTH, V_WATER } from "../../../shared/sim/vitals.ts";
import type { Client } from "../../game.ts";
import type { EntityRecord } from "../../records.ts";
import type { ServerWorld } from "../../world.ts";
import type { EeState } from "../ee.ts";
import { safeFood } from "../senses.ts";

export interface Facts {
  c: Client;
  st: EeState;
  me: EntityRecord;
  tick: number;
  x: number;
  y: number;
  z: number;
  /** Shares of the full bar, 0 to 1. */
  health: number;
  food: number;
  water: number;
  /** Metres of water over his feet, below zero on dry ground. */
  depth: number;
  swimming: boolean;
  grounded: boolean;
  /** The switches as they apply now: all on while a player's own order runs. */
  policy: EePolicy;
  /** Whether the autopilot runs him, and not one order of the player's. */
  auto: boolean;
}

const ALL_ON: EePolicy = { ...EE_DEFAULTS, car: true, ride: true, fly: true };

/** The most food his body holds, in the points a meal's food is counted in. */
export function foodRoom(me: EntityRecord): number {
  return (me.vitals?.max[V_FOOD] ?? 100e6) / 1e6;
}

export function read(world: ServerWorld, c: Client, st: EeState, me: EntityRecord): Facts {
  const { ents, hf, tick } = world, e = c.ent;
  const x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!;
  const share = (vital: number): number => {
    const v = me.vitals, max = v?.max[vital] ?? 0;
    return v && max > 0 ? v.at(vital, tick) / max : 1;
  };
  return {
    c, st, me, tick, x, y, z,
    health: share(V_HEALTH), food: share(V_FOOD), water: share(V_WATER),
    depth: hf.waterTop(x, y, z) - y,
    swimming: ents.mode[e] === MODE_SWIM,
    grounded: (ents.flags[e]! & F_GROUNDED) !== 0,
    policy: st.active ? st.policy ?? EE_DEFAULTS : ALL_ON,
    auto: !!st.active,
  };
}

/** Each bag and hotbar slot that holds a real item, with its definition. */
export function* carried(world: ServerWorld, inv: Inventory): Generator<{ slot: number; item: number; def: ItemDef }> {
  const slots = inv.bag + (inv.hotbar >= 0 ? HOTBAR_SLOTS : 0);
  for (let k = 0; k < slots; k++) {
    const slot = k < inv.bag ? k : inv.hotbar + k - inv.bag, item = inv.item[slot]!;
    if (!item || (inv.flags[slot]! & FLAG_BLUEPRINT) !== 0) continue;
    const def = world.reg.defs[item];
    if (def?.type === "item") yield { slot, item, def };
  }
}

/** Servings of safe food he carries. */
export function meals(world: ServerWorld, inv: Inventory): number {
  let n = 0;
  for (const { slot, def } of carried(world, inv)) if (safeFood(def)) n += inv.count[slot]!;
  return n;
}

/** Water vessels he carries: how many, and how many hold water. */
export function vessels(world: ServerWorld, inv: Inventory): { all: number; wet: number; full: number } {
  const out = { all: 0, wet: 0, full: 0 };
  for (const { slot, def } of carried(world, inv)) {
    const holds = def.use?.holds;
    if (!holds) continue;
    out.all++;
    if (inv.dur[slot]! > 0) out.wet++;
    if (inv.dur[slot]! >= holds.water) out.full++;
  }
  return out;
}
