// What he does without stopping: eat, drink, fill a skin, spend a stat point. A player does these from the pack mid-stride.

import { RESULT_OK } from "../../../shared/net/protocol.ts";
import type { Client } from "../../game.ts";
import type { Items } from "../../items.ts";
import type { Progression } from "../../progression.ts";
import type { ServerWorld } from "../../world.ts";
import { safeFood } from "../senses.ts";
import { carried, foodRoom, type Facts } from "./facts.ts";
import type { Tune } from "./tune.ts";

export interface SideContext {
  readonly world: ServerWorld;
  readonly items: Items;
  readonly progression: Progression;
  readonly tune: Tune;
  /** Food and water use the same permissions as the player's own use key. */
  use(c: Client, slot: number, expect: number): number;
  /** One drink from the water he stands in. False out of water. */
  drink(c: Client): boolean;
}

/** The items a use was refused for lately: a module or a rule said no, and asking again each turn would nag. */
export interface Refused {
  has(item: number): boolean;
  add(item: number): void;
}

/** Servings in one turn, at the most: a quarter second of a player's key. */
const SERVINGS = 40;

function below(mode: "off" | "critical" | "auto", value: number, auto: number, critical: number): boolean {
  return mode === "auto" ? value < auto : mode === "critical" && value <= critical;
}

/** Eats from the pack: to the mark when hungry, and what heals while hurt. */
export function eat(ctx: SideContext, f: Facts, refused: Refused): void {
  const t = ctx.tune, mode = f.policy.food, hungry = below(mode, f.food, t.EatBelow, t.Critical);
  // A hurt body eats what heals while it has room.
  const hurt = mode === "auto" && f.health < t.HealBelow && f.food < t.DrinkTo;
  if (!hungry && !hurt || !f.policy.inventory) return;
  const inv = ctx.items.inv(f.me), max = foodRoom(f.me);
  let food = f.food * max;
  for (const pass of hurt ? [true, false] : [false]) {
    for (const { slot, item, def } of carried(ctx.world, inv)) {
      if (!safeFood(def) || refused.has(item) || pass && !((def.eat?.health ?? 0) > 0)) continue;
      // Healing food is worth eating while it fits; plain food up to the mark; with food set to critical, one serving.
      const to = (pass ? t.DrinkTo : mode === "critical" ? t.Critical : Math.max(t.EatBelow, t.EatTo)) * max, each = def.eat!.food ?? 1;
      for (let n = 0; n < SERVINGS && food + (pass || mode === "critical" ? 0 : each / 2) < to && inv.item[slot] === item; n++) {
        if (ctx.use(f.c, slot, item) !== RESULT_OK) {
          refused.add(item);
          break;
        }
        food += each;
      }
    }
    if (!hungry) break;
  }
}

/** Drinks where he stands, or from a skin. Fills what he carries while his feet are wet. */
function drink(ctx: SideContext, f: Facts, refused: Refused): void {
  if (f.policy.water === "off") return;
  const inv = ctx.items.inv(f.me), t = ctx.tune;
  if (f.depth > 0) {
    // It costs him nothing here, so any thirst at all is quenched.
    if (f.water < .99) ctx.drink(f.c);
    if (!f.swimming && f.policy.inventory) for (const { slot, item, def } of carried(ctx.world, inv)) {
      const holds = def.use?.holds;
      if (holds && inv.dur[slot]! < holds.water && !refused.has(item) && ctx.use(f.c, slot, item) === RESULT_OK) break;
    }
    return;
  }
  if (!below(f.policy.water, f.water, t.SipBelow, t.Critical) || !f.policy.inventory) return;
  for (const { slot, item, def } of carried(ctx.world, inv)) {
    if (!def.use?.holds || !inv.dur[slot] || refused.has(item)) continue;
    if (ctx.use(f.c, slot, item) === RESULT_OK) return;
    refused.add(item);
  }
}

/** Spends each stat point as it comes, where the points spent are furthest under the stat's part. */
function grow(ctx: SideContext, f: Facts): void {
  const g = f.me.genome;
  if (!f.auto || !g) return;
  const t = ctx.tune, parts = [[5, t.StatWeight], [0, t.StatHealth], [1, t.StatStamina]] as const;
  for (let left = ctx.progression.statPoints(f.me); left > 0; left--) {
    let pick = -1, least = Infinity;
    for (const [stat, share] of parts) {
      const spent = g.tamed[stat]! / share;
      if (spent < least) (least = spent), (pick = stat);
    }
    if (pick < 0 || ctx.progression.spend(f.me, pick) !== RESULT_OK) return;
  }
}

export function sideActs(ctx: SideContext, f: Facts, refused: Refused): void {
  eat(ctx, f, refused);
  drink(ctx, f, refused);
  grow(ctx, f);
}
