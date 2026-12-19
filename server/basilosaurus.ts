import { TICK_RATE } from "../shared/coords.ts";
import { PRESSURE, SHALLOWS } from "../shared/sim/basilosaurus.ts";
import { MODE_SWIM } from "../shared/sim/character.ts";
import { V_FOOD, V_HEALTH } from "../shared/sim/vitals.ts";
import type { Creatures } from "./creatures.ts";
import type { Items } from "./items.ts";
import type { Records } from "./records.ts";
import type { Survival } from "./survival.ts";
import type { ServerWorld } from "./world.ts";

/** Sleeping and stored whales neither take pressure damage nor make oil. */
export function basilosaurus(world: ServerWorld, creatures: Creatures, records: Records, survival: Survival, items: Items) {
  const kind = world.reg.index.get("core:basilosaurus"), oil = world.reg.index.get("core:oil");
  return { step(tick: number) {
    if (!kind || tick % TICK_RATE) return;
    const { ents, hf } = world;
    for (let i = creatures.awakeCount - 1; i >= 0; i--) {
      const e = creatures.awake[i]!;
      if (ents.kind[e] !== kind || ents.mode[e] !== MODE_SWIM) continue;
      const rec = records.byPid.get(ents.pid[e]!);
      if (!rec?.vitals || rec.dead) continue;
      const y = ents.y[e]!, depth = hf.waterTop(ents.x[e]!, y, ents.z[e]!) - y;
      if (depth <= 0) continue;
      if (depth >= PRESSURE) survival.hurt(rec, 6, 0);
      else if (depth <= SHALLOWS && rec.vitals.at(V_HEALTH, world.tick) < rec.vitals.max[V_HEALTH]! && rec.vitals.at(V_FOOD, world.tick) > 0) {
        survival.add(rec, V_HEALTH, 15);
      }
      if (!oil || rec.out || rec.dead || !rec.team || rec.grown || (tick / TICK_RATE + rec.pid) % 60) continue;
      if (items.inv(rec).total(oil) < 20) items.mint(rec, oil, 1, 0, 0, -1, "basilosaurus", 0, 1);
    }
  } };
}
