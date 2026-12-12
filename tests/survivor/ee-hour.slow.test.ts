import { expect, test } from "bun:test";
import "../../client/core/led-load.ts";
import { dress } from "../../server/commands/combat.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { V_FOOD, V_HEALTH, V_WATER } from "../../shared/sim/vitals.ts";
import { GROVE_CHUNK } from "../fixtures/gather.ts";
import { boxOf, hut, woods } from "../fixtures/wood-run.ts";
import { creature, id, pos } from "../kit/kit.ts";

test.each(["wood", "gather all"])("Sir. EE handles a raptor and worn tools during an hour of /ee %s", order => {
  const { h, ada, me, box, c, st } = woods({ off: 12, items: {
    hatchet: 1, waterskin: 4, meat_cooked: 12,
  } });
  const { items, survival, records } = h.host;
  for (const [name, n] of Object.entries({ piece_storage_box: 6, piece_foundation_wood: 12, piece_ceiling_wood: 12, piece_wall_wood: 24, piece_door_wood: 10 })) {
    expect(items.mint(box, id(name), n)).toBe(n);
  }
  const inv = items.inv(me);
  for (let i = 0; i < inv.cap; i++) if (inv.item[i] === id("waterskin")) items.setDur(me, i, 100);
  items.setDur(me, inv.item.indexOf(id("hatchet")), 9);
  expect(dress(h.host, me, id("meridian_pants"))).toBe(true);
  h.host.refreshBody(me);
  hut(h, me.team, box);
  const full = survival.value(me, V_HEALTH), field = h.world.nodeField!;
  const wood = () => [...new Set([box.pid, ...st.boxes])].reduce((n, pid) => n + (boxOf(h, records.byPid.get(pid)!).wood ?? 0), 0);
  h.say(ada, `ee ${order}`);
  const at = pos(h, ada);
  const raptor = creature(h, "raptor", { x: at.x + 4, z: at.z - 5 });
  let pauses = 0, minHealth = full, cleared = false, maxLoad = 0, running = true;
  const t0 = h.world.tick;
  for (let seconds = 0; seconds < 3600 && c.ent >= 0; seconds++) {
    h.run(1000);
    if (!st.leading && running) pauses++;
    running = st.leading;
    minHealth = Math.min(minHealth, survival.value(me, V_HEALTH));
    maxLoad = Math.max(maxLoad, me.carryWeight![0] / me.carryWeight![1]);
    if (!cleared) {
      let standing = 0;
      for (let k = 0; k < 22; k++) if (field.standing(GROVE_CHUNK, k)) standing++;
      if (!standing) cleared = true;
    }
  }
  expect(raptor.rec.dead).toBe(false);
  expect(st.boxes.length).toBeGreaterThan(1);
  expect(inv.total(id("pick"))).toBe(1);
  const home = records.byPid.get(st.home)!, here = pos(h, ada);
  expect(Math.hypot(here.x - home.x, here.z - home.z)).toBeLessThan(3);
  expect(h.world.tick - t0).toBeGreaterThanOrEqual(3600 * TICK_RATE - 1);
  expect(pauses).toBe(0);
  expect(c.ent).toBeGreaterThanOrEqual(0);
  expect(minHealth).toBeGreaterThan(full / 2);
  expect(maxLoad).toBeGreaterThan(1);
  expect(wood()).toBeGreaterThan(1000);
  if (order === "gather all") expect(st.stored).toBeGreaterThan(wood());
  expect(cleared).toBe(true);
  expect(survival.value(me, V_FOOD)).toBeGreaterThan(0);
  expect(survival.value(me, V_WATER)).toBeGreaterThan(0);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});
