// Which water skins and jars he makes. The mind fills them when he stands in water, and drinks from them (mind/side.ts).
import { FLAG_BLUEPRINT, HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import type { EntityRecord } from "../records.ts";
import type { ServerWorld } from "../world.ts";
import { EE } from "./ee.ts";
import type { Learning } from "./learning.ts";

interface Vessel {
  owner: EntityRecord;
  slot: number;
  item: number;
  full: boolean;
  empty: boolean;
  hot: boolean;
}

/** The skins he keeps between his pack and his boxes. */
const BATCH = 3;

function vessels(world: ServerWorld, owner: EntityRecord): Vessel[] {
  const inv = owner.inv, rows: Vessel[] = [];
  if (!inv) return rows;
  const slots = inv.bag + (inv.hotbar >= 0 ? HOTBAR_SLOTS : 0);
  for (let i = 0; i < slots; i++) {
    const slot = i < inv.bag ? i : inv.hotbar + i - inv.bag;
    const item = inv.item[slot]!;
    if (!item || inv.flags[slot]! & FLAG_BLUEPRINT) continue;
    const def = world.reg.defs[item];
    if (def?.type !== "item" || !def.use?.holds) continue;
    rows.push({ owner, slot, item, full: inv.dur[slot]! >= def.use.holds.water, empty: !inv.dur[slot], hot: i >= inv.bag });
  }
  return rows.sort((a, b) => Number(b.hot) - Number(a.hot) || world.reg.weight[a.item]! - world.reg.weight[b.item]!);
}

type Recipe = "core:waterskin" | "core:water_jar";

/** Ordinary production handles the order. Do not start a hunt or a training run just for a spare. */
export function vesselBatch(world: ServerWorld, me: EntityRecord, boxes: EntityRecord[], learning: Learning):
    { item: Recipe; amount: number } | undefined {
  const { reg, hf } = world, stock = [me, ...boxes];
  if (hf.seaLevel === -Infinity && !hf.water) return;
  const free = boxes.reduce((n, b) => n + (b.inv ? b.inv.bag - b.inv.used() : 1), 0);
  if (!free) return;
  const held = vessels(world, me), all = held.concat(boxes.flatMap(b => vessels(world, b))), count = all.length;
  const skin = reg.index.get("core:waterskin");
  const target = all.some(v => v.item !== skin) || count >= 2 && all.some(v => v.full) ? 2 : BATCH;
  const room = Math.min(target - count, free + 1 - held.length);
  if (room <= 0) return;
  const st = me.part(EE), policy = st?.engram ?? "auto";
  const available = (name: Recipe): number => {
    const item = reg.index.get(name) ?? 0, def = reg.defs[item];
    if (def?.type !== "item" || !def.craft) return 0;
    let amount = room;
    for (const n of def.craft.needs) {
      const id = reg.index.get(n.item)!;
      const have = stock.reduce((sum, rec) => sum + (rec.inv?.total(id) ?? 0), 0);
      const enough = Math.floor(have / n.count);
      amount = Math.min(amount, enough);
      // Leave a recipe's worth of materials for the first house before adding a second spare.
      if (st?.site?.progressive && !st.site.finished && enough + count === BATCH) amount = Math.min(amount, enough - 1);
    }
    if (amount < 1) return 0;
    const quote = learning.quote(me, [item], policy);
    return !quote.why && (!quote.ask || policy === "auto") ? amount : 0;
  };
  if (count === 1 && available("core:water_jar")) return { item: "core:water_jar", amount: 1 };
  const amount = available("core:waterskin");
  if (amount) return { item: "core:waterskin", amount };
  if (!count && available("core:water_jar")) return { item: "core:water_jar", amount: 1 };
}
