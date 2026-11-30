import { expect, test } from "bun:test";
import { DOG_BOND } from "../../server/pitbull-bond.ts";
import { CMD_COMPANION, CMD_NAME, CMD_ORDER, ORDER_ATTACK, ORDER_STAY, RESULT_BUSY, RESULT_DENIED, RESULT_NOT_YOURS, RESULT_OK } from "../../shared/net/protocol.ts";
import { DOG_RECALL, DOG_STATUS } from "../../shared/pitbull.ts";
import { actionsOf } from "../../client/core/ui/structure.ts";
import { STRUCT_DOG_HOME } from "../../shared/world/upkeep.ts";
import { camp, clearing, count, creature, id, restart, send, survivor, use } from "../kit/kit.ts";

test("a stray bonds over a meal and a pet, then answers its owner's whistle", () => {
  const { h, ada, me, at } = camp({ place: clearing(), items: { meat: 2 }, tribe: "Gables", god: true });
  const { e, rec } = creature(h, "pitbull", { x: at.x, z: at.z + 1.6 });
  expect(rec.grown).toBeGreaterThan(h.world.tick);
  expect(ada.hasCompanion).toBe(false);
  use(h, ada, e);
  expect([rec.team, count(h, ada, "meat")]).toEqual([0, 1]);
  h.run(1100);
  use(h, ada, e);
  expect([rec.team, rec.follow, rec.part(DOG_BOND)?.owner, ada.hasCompanion]).toEqual([me.team, me.pid, me.pid, true]);
  expect(count(h, ada, "meat")).toBe(1);
  expect(send(h, ada, CMD_NAME, w => { w.u32(h.world.ents.handleOf(e)); w.string("Churro"); })).toBe(RESULT_OK);
  const duck = creature(h, "dodo", { x: at.x + 3, z: at.z + 2 });
  expect(send(h, ada, CMD_ORDER, w => { w.u32(e); w.u8(ORDER_ATTACK); w.u32(duck.e); })).toBe(RESULT_BUSY);
  const bob = survivor(h, "bob", { tribe: "Gables", at: { x: at.x + 2, z: at.z } });
  expect(bob.hasCompanion).toBe(false);
  expect(send(h, bob, CMD_ORDER, w => { w.u32(e); w.u8(ORDER_STAY); })).toBe(RESULT_NOT_YOURS);
  expect(send(h, ada, CMD_ORDER, w => { w.u32(e); w.u8(ORDER_STAY); })).toBe(RESULT_OK);
  expect(rec.follow).toBe(0);
  expect(send(h, ada, CMD_COMPANION, w => w.u8(DOG_STATUS))).toBe(RESULT_OK);
  expect(ada.log.some(line => line.text.includes("Churro") && line.text.includes("staying") && line.text.includes("lon"))).toBe(true);
  expect(send(h, ada, CMD_COMPANION, w => w.u8(DOG_RECALL))).toBe(RESULT_OK);
  expect(rec.follow).toBe(me.pid);
  expect(h.host.breeding.growNow(rec)).toBe(true);
  expect(rec.grown).toBe(0);
  const second = creature(h, "pitbull", { x: at.x - 0.3, z: at.z - 1.65 });
  expect(use(h, ada, second.e)).toBe(RESULT_BUSY);
  expect(count(h, ada, "meat")).toBe(1);
});

test("staying and the dog's name survive a restart and reunion", () => {
  const { h, ada, at, me } = camp({ place: clearing(), save: true, items: { meat_cooked: 1 } });
  const { e, rec } = creature(h, "pitbull", { x: at.x, z: at.z + 1.6 });
  use(h, ada, e);
  h.run(1100);
  use(h, ada, e);
  expect(send(h, ada, CMD_NAME, w => { w.u32(h.world.ents.handleOf(e)); w.string("Biscuit"); })).toBe(RESULT_OK);
  expect(send(h, ada, CMD_ORDER, w => { w.u32(e); w.u8(ORDER_STAY); })).toBe(RESULT_OK);
  const next = restart(h);
  next.run(900);
  const kept = next.host.pitbull.dogOf(me.pid);
  expect([kept?.pid, kept?.name, kept?.follow]).toEqual([rec.pid, "Biscuit", 0]);
  const back = survivor(next, "ada");
  expect(back.hasCompanion).toBe(true);
  expect(kept?.follow).toBe(0);
  expect(send(next, back, CMD_COMPANION, w => w.u8(DOG_RECALL))).toBe(RESULT_OK);
  expect(kept?.follow).toBe(me.pid);
  next.host.shutdown();
});

test("a stranger needs meat and only a permanent bed offers to take the kit", () => {
  const { h, ada, at } = camp({ place: clearing() });
  const { e, rec } = creature(h, "pitbull", { x: at.x, z: at.z + 1.6 });
  expect(use(h, ada, e)).toBe(RESULT_DENIED);
  expect(rec.team).toBe(0);
  expect(actionsOf(h.reg, id("bed"), true)).toContain(STRUCT_DOG_HOME);
  expect(actionsOf(h.reg, id("sleeping_bag"), true)).not.toContain(STRUCT_DOG_HOME);
  expect(actionsOf(h.reg, id("bed"), false)).not.toContain(STRUCT_DOG_HOME);
});

test("a puppy at heel points its owner to a hunter without starting a fight", () => {
  const { h, ada, me, at } = camp({ place: clearing(), god: true });
  const { rec: dog, e } = creature(h, "pitbull", { x: at.x, z: at.z + 2 });
  expect(h.host.taming.give(dog, me, 1)).toBe(true);
  const raptor = creature(h, "raptor", { x: at.x, z: at.z + 11 });
  h.host.creatures.mind.stay(raptor.e, h.world.tick + 1000);
  h.run(1500);
  const barks = ada.log.filter(line => line.text.includes("barks to the"));
  expect(barks.map(line => line.text)).toEqual(["Your dog barks to the north."]);
  expect(h.host.creatures.mind.targetOf(e)).toBe(-1);
});
