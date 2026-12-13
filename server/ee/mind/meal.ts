import { safeFood } from "../senses.ts";
import type { Assignment } from "../work.ts";
import { carried, type Facts } from "./facts.ts";
import type { MindContext } from "./mind.ts";

/** A single urgent meal uses the normal station job, including its hunt for missing meat. */
export function emergencyMeal(ctx: MindContext, f: Facts): Assignment | undefined {
  const { ee, items, world, jobs, tune } = ctx, { reg } = world;
  const { me, c, x, z, policy } = f;
  const cook = ee.work?.production;
  if (!policy.process || !cook) return;
  const bag = items.inv(me);
  let raw = 0;
  for (const { item } of carried(world, bag)) {
    const cooked = reg.defs[reg.cooksInto[item]!];
    if (cooked?.type === "item" && safeFood(cooked)) { raw = item; break; }
  }
  if (!raw && f.auto && policy.hunt) raw = reg.index.get("core:meat") ?? 0;
  const item = reg.cooksInto[raw]!, def = reg.defs[item];
  if (def?.type !== "item" || !safeFood(def)) return;
  const fire = cook.stationFor(c, f, item);
  if (!fire || Math.hypot(fire.x - x, fire.z - z) > tune.OrderRangeMetres || !ee.safeTrip(c, fire.x, fire.z)) return;
  if (fire.jobs.length || fire.fire && fire.inv?.total(raw)) return;
  const fuel = cook.fuelFor(me, fire, reg.cookTicks[raw]!);
  if (fuel) {
    if (fuel.item <= 0) return;
    let need = fuel.count - bag.total(fuel.item);
    if (need > 0 && policy.stores) for (const box of jobs.stores.list(c, f)) {
      if (ee.safeTrip(c, box.x, box.z)) need -= box.inv?.total(fuel.item) ?? 0;
    }
    if (need > 0) return;
  }
  return { auto: "pantry", mode: "make", x, z, item: reg.ids[item]!, amount: 1, label: "Cooking a meal" };
}
