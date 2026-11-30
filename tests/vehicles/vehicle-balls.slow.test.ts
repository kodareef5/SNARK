import { expect, test } from "bun:test";
import { BOARD_ID } from "../../content/vehicles/skateboard.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { boatRestY } from "../../shared/sim/boat.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { isBoatVehicle } from "../../shared/sim/vehicle.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { vehicleSolidRadius } from "../../shared/world/vehicle-shapes.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const seaLevel = 8;
const land = writeMap(flatMap(2)), sea = writeMap(flatMap(2, { seaLevel }));
const excluded = new Set([BOARD_ID, "core:jet", "core:air_carrier", "core:air_trailer", "core:survey_drone"]);

for (const [kind, def] of reg.vehicle.entries()) {
  if (!def) continue;
  const blocked = excluded.has(def.id);
  test(blocked ? `${def.id} stays outside a soul ball` : `${def.id} returns from a soul ball`, () => {
    const boat = isBoatVehicle(def);
    const h = new Harness({}, 1, 30, { dev: true, clips: NO_CLIPS, rigs: [], map: boat ? sea : land }, reg);
    try {
      const ada = h.join("Ada");
      h.run(400);
      const c = h.client(ada)!, me = h.host.records.byPid.get(c.pid)!;
      const ents = h.world.ents, inv = h.host.items.inv(me);
      const empty = reg.index.get("core:soul_ball")!;
      h.host.items.mint(me, empty, 1);
      const slot = inv.item.indexOf(empty);
      // The survivor stands clear of the whole vehicle, a helicopter's rotor disc too, or it may not be set down.
      const z = 64, feet = boat ? seaLevel : 0, near = z - vehicleSolidRadius(def) - 4;
      ents.setPosition(c.ent, 40, feet, near);
      const e = h.host.spawnVehicle(def.id, 40, z, me.team);
      expect(e).toBeGreaterThanOrEqual(0);
      const pid = ents.pid[e]!;
      const why = h.host.balls.keepIn(me, slot, e);
      if (blocked) {
        expect(why).toBe("This vehicle cannot go into a soul ball.");
        expect([h.host.records.entOf.get(pid), inv.item[slot], inv.refOf(slot)]).toEqual([e, empty, 0]);
        return;
      }
      expect(why).toBe("");
      expect(h.host.records.entOf.has(pid)).toBe(false);
      expect(inv.refOf(slot)).toBe(pid);
      ents.setPosition(c.ent, 80, feet, near);
      expect(h.host.balls.looseAt(me, slot, 80, feet, z, 0)).toBe("");
      const live = h.host.records.entOf.get(pid)!;
      expect([ents.kind[live], ents.team[live], inv.item[slot], inv.refOf(slot)]).toEqual([kind, me.team, empty, 0]);
      if (boat) {
        expect(ents.flags[live]! & F_GROUNDED).toBe(0);
        expect(ents.y[live]).toBeCloseTo(boatRestY(def.spec, seaLevel), 4);
      }
    } finally { h.host.shutdown(); }
  });
}
