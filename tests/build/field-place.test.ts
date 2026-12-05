// Building in a field: a piece is refused in or across a shell that bars its builder, on the server and in the ghost by
// the same test (shared/world/lattice/place.ts Site.shell); a tribe builds in its own, and through its own dry shell into
// the water outside.

import { expect, test } from "bun:test";
import { STRUCT_UNITS as U } from "../../shared/coords.ts";
import { CMD_DROP, CMD_PLACE, CMD_TAKE, RESULT_ENEMY_NEAR, RESULT_OK } from "../../shared/net/protocol.ts";
import { writeNew } from "../../shared/net/place.ts";
import { FIELD_BAR_IN, FIELD_DRY, FIELD_STOP_IN } from "../../shared/sim/field-flags.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { camp, id, pos, put, record, send, survivor, walk } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";
import { pond } from "../kit/places.ts";

function site(own: boolean) {
  const mod = fieldsModule();
  const c = camp({ items: { piece_foundation_wood: 3 }, host: { modules: [mod.def] } });
  const centre = { x: c.at.x + 10, y: c.at.y, z: c.at.z };
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, 8, own ? { owner: record(c.h, c.ada).team } : {}));
  c.h.run(1000);
  takeInHand(c.h, c.ada, id("piece_foundation_wood"));
  const place = (x: number, z: number): number => send(c.h, c.ada, CMD_PLACE, (w) => writeNew(w, 0, Math.round(x * U), Math.round(z * U), 0));
  return { ...c, centre, place };
}

test("a foundation inside or across a stranger's shell is refused, and the ghost says so", () => {
  const t = site(false);
  expect(t.place(t.centre.x - 4, t.centre.z)).toBe(RESULT_ENEMY_NEAR);
  // Across the shell: its middle just outside, its edge in.
  expect(t.place(t.centre.x - 9, t.centre.z + 3)).toBe(RESULT_ENEMY_NEAR);
  expect(t.ada.fields!.holds(t.centre.x - 4, t.centre.y + 0.5, t.centre.z, 2)).toBe(true);
  expect(t.ada.fields!.holds(t.centre.x - 14, t.centre.y + 0.5, t.centre.z, 2)).toBe(false);
  expect(t.place(t.centre.x - 13, t.centre.z + 3)).toBe(RESULT_OK);
});

test("a tribe builds inside its own shell", () => {
  const t = site(true);
  put(t.h, t.ada, { x: t.centre.x - 6, z: t.centre.z });
  expect(t.ada.fields!.holds(t.centre.x - 3, t.centre.y + 0.5, t.centre.z, 2)).toBe(false);
  expect(t.place(t.centre.x - 3, t.centre.z)).toBe(RESULT_OK);
});

test("a player is refused building in a safe zone; an admin builds there", () => {
  const c = camp({ items: { piece_foundation_wood: 2 } });
  c.h.say(c.ada, "field here 40 safe");
  c.h.run(1000);
  // Bob, a plain player with no cheats, takes up a foundation ada drops by him.
  const bob = survivor(c.h, "bob", { cheats: false });
  const near = pos(c.h, bob);
  put(c.h, c.ada, { x: near.x + 2, z: near.z });
  const slot = c.ada.inventory!.item.indexOf(id("piece_foundation_wood"));
  expect(send(c.h, c.ada, CMD_DROP, (w) => (w.varint(slot), w.u16(1), w.u16(id("piece_foundation_wood"))))).toBe(RESULT_OK);
  c.h.run(500);
  const bag = [...c.h.host.records.byPid.values()].find((r) => r.kind === c.h.reg.index.get("core:bag"))!;
  const e = c.h.host.records.entOf.get(bag.pid)!;
  const b = pos(c.h, e);
  walk(c.h, bob, { x: b.x + 0.4, z: b.z }, 5);
  expect(send(c.h, bob, CMD_TAKE, (w) => w.u32(e))).toBe(RESULT_OK);
  takeInHand(c.h, bob, id("piece_foundation_wood"));
  const at = pos(c.h, bob);
  expect(send(c.h, bob, CMD_PLACE, (w) => writeNew(w, 0, Math.round((at.x + 4) * U), Math.round(at.z * U), 0))).toBe(RESULT_ENEMY_NEAR);
  takeInHand(c.h, c.ada, id("piece_foundation_wood"));
  const me = pos(c.h, c.ada);
  expect(send(c.h, c.ada, CMD_PLACE, (w) => writeNew(w, 0, Math.round(me.x * U), Math.round((me.z - 4) * U), 0))).toBe(RESULT_OK);
});

test("a tribe builds across its own dry shell, from the air inside into the water", () => {
  const mod = fieldsModule();
  const place = pond();
  const c = camp({ place, items: { piece_foundation_wood: 3 }, host: { modules: [mod.def] } });
  const hf = c.h.world.hf, centre = { x: place.water.x, y: hf.heightAt(place.water.x, place.water.z), z: place.water.z };
  mod.heard.m!.fields.raise(strangerShell(centre.x, centre.y, centre.z, 8, { owner: record(c.h, c.ada).team, flags: FIELD_BAR_IN | FIELD_STOP_IN | FIELD_DRY }));
  c.h.run(1000);
  put(c.h, c.ada, { x: centre.x, z: centre.z - 6 });
  takeInHand(c.h, c.ada, id("piece_foundation_wood"));
  // Its north edge in the dome's air, its middle and south edge in the sea under the surface.
  const at = { x: centre.x, z: centre.z - 8.5 };
  const t = c.h.host.combat.fields.table, now = c.h.world.tick;
  expect([t.dryAt(at.x, centre.y + 0.5, at.z + 1.4, now), centre.y + 0.5 < hf.waterTop(at.x, centre.y + 0.5, at.z - 1.4)]).toEqual([true, true]);
  expect(send(c.h, c.ada, CMD_PLACE, (w) => writeNew(w, 0, Math.round(at.x * U), Math.round(at.z * U), 0))).toBe(RESULT_OK);
});
