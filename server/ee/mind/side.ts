// What he does without stopping: eat, drink, fill a skin, spend a stat point. A player does these from the pack mid-stride.

import { RESULT_OK } from "../../../shared/net/protocol.ts";
import type { Client } from "../../game.ts";
import type { Items } from "../../items.ts";
import type { Progression } from "../../progression.ts";
import type { ServerWorld } from "../../world.ts";
import { safeFood } from "../senses.ts";
import { carried, foodRoom, type Facts } from "./facts.ts";

export interface SideContext {
  readonly world: ServerWorld;
  readonly items: Items;
  readonly progression: Progression;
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

/** He eats below this share of food, up to the second; a hurt body eats what heals while it has room. */
export const EAT_BELOW = 0.6, EAT_TO = 0.85;
/** He drinks from a skin below this, and from water he stands in up to the second. */
export const SIP_BELOW = 0.55, DRINK_TO = 0.95;
/** With a need set to critical only, he waits for this. */
export const CRITICAL = 0.1;
const HURT = 0.8;
/** Servings in one turn, at the most: a quarter second of a player's key. */
const SERVINGS = 40;

/** Stat points go where the share of points spent is furthest under these weights. */
const STATS: readonly [stat: number, share: number][] = [[5, 0.5], [0, 0.3], [1, 0.2]];

function below(mode: "off" | "critical" | "auto", value: number, auto: number): boolean {
  return mode === "auto" ? value < auto : mode === "critical" && value <= CRITICAL;
}

/** Eats from the pack: to the mark when hungry, and what heals while hurt. */
function eat(ctx: SideContext, f: Facts, refused: Refused): void {
  const mode = f.policy.food, hungry = below(mode, f.food, EAT_BELOW), hurt = mode === "auto" && f.health < HURT && f.food < DRINK_TO;
  if (!hungry && !hurt || !f.policy.inventory) return;
  const inv = ctx.items.inv(f.me), max = foodRoom(f.me);
  let food = f.food * max;
  for (const pass of hurt ? [true, false] : [false]) {
    for (const { slot, item, def } of carried(ctx.world, inv)) {
      if (!safeFood(def) || refused.has(item) || pass && !((def.eat?.health ?? 0) > 0)) continue;
      // Healing food is worth eating while it fits; plain food up to the mark; with food set to critical, one serving.
      const to = (pass ? DRINK_TO : mode === "critical" ? CRITICAL : EAT_TO) * max, each = def.eat!.food ?? 1;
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
  const inv = ctx.items.inv(f.me);
  if (f.depth > 0) {
    if (f.water < DRINK_TO) ctx.drink(f.c);
    if (!f.swimming && f.policy.inventory) for (const { slot, item, def } of carried(ctx.world, inv)) {
      const holds = def.use?.holds;
      if (holds && inv.dur[slot]! < holds.water && !refused.has(item) && ctx.use(f.c, slot, item) === RESULT_OK) break;
    }
    return;
  }
  if (!below(f.policy.water, f.water, SIP_BELOW) || !f.policy.inventory) return;
  for (const { slot, item, def } of carried(ctx.world, inv)) {
    if (!def.use?.holds || !inv.dur[slot] || refused.has(item)) continue;
    if (ctx.use(f.c, slot, item) === RESULT_OK) return;
    refused.add(item);
  }
}

/** Spends each stat point as it comes: an unspent point carries nothing and heals nothing. */
function grow(ctx: SideContext, f: Facts): void {
  const g = f.me.genome;
  if (!f.auto || !g) return;
  for (let left = ctx.progression.statPoints(f.me); left > 0; left--) {
    let pick = -1, least = Infinity;
    for (const [stat, share] of STATS) {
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
