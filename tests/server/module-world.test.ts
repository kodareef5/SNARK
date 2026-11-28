// What a module reads of the world: a survivor, a tribe, whether two teams are friends, and enemy foundations near.

import { expect, test } from "bun:test";
import { friendly } from "../../server/tribes.ts";
import { STRUCT_UNITS as U } from "../../shared/coords.ts";
import { CMD_PLACE, RESULT_OK } from "../../shared/net/protocol.ts";
import { writeNew } from "../../shared/net/place.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { camp, id, pos, record, send, survivor } from "../kit/kit.ts";
import { listener } from "../fixtures/module.ts";

test("friends are one tribe now, and team 0 is nobody's friend", () => {
  expect([friendly(5, 5), friendly(5, 6), friendly(0, 0), friendly(0, 5)]).toEqual([true, false, false, false]);
});

test("a module reads a survivor and a tribe as they are now", () => {
  const ears = listener("ears", []);
  const { h, ada, me } = camp({ host: { modules: [ears.def] } });
  const m = ears.heard.context!;
  const at = pos(h, ada);
  expect(m.world.survivor(me.pid)).toMatchObject({ pid: me.pid, name: "ada", team: me.team, online: true, alive: true, x: at.x, y: at.y, z: at.z });
  expect(m.world.survivor(me.pid)!.id).toMatch(/^[0-9]{17}$/);
  expect([m.world.survivor(0), m.world.survivor(999999)]).toEqual([null, null]);
  expect(m.world.tribe(me.team)).toBeNull();
  expect(h.host.tribes.create(me, "Larks")).toBe("");
  const bo = survivor(h, "bo");
  const bob = record(h, bo);
  expect(m.world.tribe(me.team)).toEqual({ team: me.team, name: "Larks", owner: me.pid, members: [me.pid] });
  expect([m.world.friendly(me.team, me.team), m.world.friendly(me.team, bob.team), m.world.friendly(me.team, 0)]).toEqual([true, false, false]);
  bo.close();
  h.run(120);
  expect(m.world.survivor(bob.pid)).toMatchObject({ name: "bo", online: false });
  h.host.shutdown();
});

test("a module asks whether another team's foundation is near", () => {
  const ears = listener("ears", []);
  const { h, ada, me, at } = camp({ host: { modules: [ears.def] }, items: { piece_foundation_wood: 1 } });
  const m = ears.heard.context!;
  const bo = record(h, survivor(h, "bo", { at: { x: at.x + 2, z: at.z } }));
  expect(m.world.enemyNear(bo.team, at.x, at.z + 4, 60)).toBe(false);
  takeInHand(h, ada, id("piece_foundation_wood"));
  expect(send(h, ada, CMD_PLACE, (w) => writeNew(w, 0, Math.round(at.x * U), Math.round((at.z + 4) * U), 0))).toBe(RESULT_OK);
  expect([m.world.enemyNear(bo.team, at.x, at.z + 4, 60), m.world.enemyNear(bo.team, at.x + 70, at.z + 4, 60), m.world.enemyNear(me.team, at.x, at.z + 4, 60)]).toEqual([true, false, false]);
  h.host.shutdown();
});
