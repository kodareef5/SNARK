import { expect, test } from "bun:test";
import { BOX_OPEN, BOX_SELF, CMD_MOVE, MOVE_AUTO, RESULT_OK } from "../../shared/net/protocol.ts";
import { TEK_STORAGE_LIMIT } from "../../shared/net/tek-storage.ts";
import { BTN_USE } from "../../shared/sim/character.ts";
import { FLAG_BLUEPRINT } from "../../shared/sim/items.ts";
import { setDown } from "../fixtures/device-kinds.ts";
import { camp, id, press, put, restart, send, survivor } from "../kit/kit.ts";

test("a full Tek Vault reaches the last slot and keeps withdrawals across restart", () => {
  const { h, ada, me } = camp({ items: { piece_tek_vault: 1 }, save: true });
  const ref = setDown(h, ada, "core:piece_tek_vault", 0, 3);
  const box = h.host.fixtures.ensure(ref), { items } = h.host;
  const stone = id("stone"), slots = items.inv(box).cap;
  expect(slots).toBe(5 * h.reg.structSlots[id("vault")]!);
  expect(items.mint(box, stone, slots * 100 + 1)).toBe(slots * 100);
  press(h, ada, BTN_USE);
  expect(ada.open?.inventory.used()).toBe(slots);
  expect(send(h, ada, CMD_MOVE, w => {
    w.bits(BOX_OPEN, 1);
    w.varint(slots - 1);
    w.bits(BOX_SELF, 1);
    w.varint(MOVE_AUTO);
    w.u16(17);
    w.u16(stone);
  })).toBe(RESULT_OK);
  expect(ada.open?.inventory.count[slots - 1]).toBe(83);
  expect(items.inv(me).total(stone)).toBe(17);
  const next = restart(h);
  const saved = next.host.items.inv(next.host.records.byPid.get(box.pid)!);
  expect([saved.count[slots - 1], saved.total(stone)]).toEqual([83, slots * 100 - 17]);
  expect(next.host.items.audit()).toEqual([]);
  next.host.shutdown();
});

test("dedicated storage accepts one stable resource until the last stack leaves", () => {
  const { h, ada, me } = camp({ items: { piece_tek_dedicated_storage: 1, stone: 40, wood: 20 } });
  const ref = setDown(h, ada, "core:piece_tek_dedicated_storage", 0, 3);
  const bin = h.host.fixtures.ensure(ref), { items } = h.host;
  const wood = id("wood"), stone = id("stone"), inv = items.inv(bin);
  expect(inv.cap).toBe(1800);
  expect(items.mint(bin, id("meat"), 1)).toBe(0);
  expect(items.mint(bin, id("pick"), 1)).toBe(0);
  expect(inv.room(wood, 0, h.reg, FLAG_BLUEPRINT)).toBe(0);
  expect(items.move(me, items.inv(me).item.indexOf(wood), bin, 1799, 0)).toBe(20);
  expect(items.mintAt(bin, 0, stone, 1)).toBe(0);
  expect(items.give(me, bin, stone, 4)).toBe(false);
  const from = items.inv(me).item.indexOf(stone);
  expect(items.move(me, from, bin, -1, 0)).toBe(0);
  expect(items.move(me, from, bin, 1799, 0)).toBe(0);
  expect(items.move(bin, 1799, me, from, 0)).toBe(0);
  expect(items.give(bin, me, wood, 19)).toBe(true);
  expect(inv.room(stone, 0, h.reg)).toBe(0);
  h.run(400);
  expect(ada.tekStorage.get(ref)).toMatchObject({ item: wood, total: 1 });
  expect(items.give(bin, me, wood, 1)).toBe(true);
  h.run(100);
  expect(ada.tekStorage.get(ref)).toMatchObject({ item: 0, total: 0, used: 0, kinds: 0 });
  expect(items.give(me, bin, stone, 4)).toBe(true);
  expect(inv.total(stone)).toBe(4);
  h.run(100);
  expect(ada.tekStorage.get(ref)).toMatchObject({ item: stone, total: 4 });
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("the workstation upgrades the two vaults and makes dedicated storage", () => {
  const { h, ada, me } = camp({ items: { piece_workstation: 1 } });
  const ref = setDown(h, ada, "core:piece_workstation", 0, 3);
  const desk = h.host.fixtures.ensure(ref);
  for (const name of ["piece_tek_vault", "piece_tek_dedicated_storage", "piece_soul_vault_tek"]) {
    const kind = id(name);
    expect(h.reg.craftAt[kind]).toBe(desk.kind);
    const recipe = h.reg.recipeOf[kind]!;
    if (name === "piece_tek_vault") expect(recipe[0]).toBe(id("piece_vault"));
    if (name === "piece_soul_vault_tek") {
      expect(recipe[0]).toBe(id("piece_soul_vault"));
      expect(h.reg.pieceItem[id("soul_vault_tek_lit")]).toBe(kind);
    }
    for (let i = 0; i < recipe.length; i += 2) expect(h.host.items.mint(desk, recipe[i]!, recipe[i + 1]!)).toBe(recipe[i + 1]!);
    me.engrams.push(id("engram-" + name));
    expect(h.host.progression.craftAt(me, desk, kind, 1)).toBe(RESULT_OK);
  }
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("Tek readouts follow sparse stacks and survive a restart without opening", () => {
  const { h, ada, me, at } = camp({ items: { piece_tek_vault: 1, piece_tek_dedicated_storage: 1 }, save: true });
  const vault = setDown(h, ada, "core:piece_tek_vault", -2, 3);
  const bin = setDown(h, ada, "core:piece_tek_dedicated_storage", 2, 3);
  h.run(400);
  const { fixtures, items } = h.host;
  expect(ada.tekStorage.get(vault)).toEqual({ kind: id("tek_vault"), used: 0, slots: 1750, kinds: 0, item: 0, total: 0 });
  expect(ada.tekStorage.get(bin)).toMatchObject({ used: 0, item: 0, total: 0 });
  const archive = fixtures.ensure(vault), cache = fixtures.ensure(bin), stone = id("stone");
  const rows = h.world.structs.chunks[bin >>> 16]!, version = rows.version;
  items.mint(archive, stone, 201);
  items.mint(archive, id("wood"), 1);
  items.mintAt(cache, 1799, stone, 11);
  items.mint(cache, stone, 70000);
  h.run(150);
  expect(ada.tekStorage.get(vault)).toMatchObject({ used: 4, kinds: 2, item: 0, total: 0 });
  expect(ada.tekStorage.get(bin)).toEqual({ kind: cache.kind, used: 701, slots: 1800, item: stone, total: 70011, kinds: 1 });
  expect(ada.open).toBeNull();
  expect(rows.version).toBe(version);
  const before = ada.tekStorageVersion;
  items.mint(archive, stone, 1);
  h.run(500);
  expect(ada.tekStorageVersion).toBe(before);
  items.give(cache, me, stone, 3);
  h.run(200);
  expect(ada.tekStorage.get(bin)?.total).toBe(70008);
  const next = restart(h);
  const back = survivor(next, "ada", { at });
  next.run(400);
  expect(back.tekStorage.get(bin)).toMatchObject({ item: stone, total: 70008 });
  expect(back.tekStorage.get(vault)).toMatchObject({ used: 4, kinds: 2 });
  next.host.shutdown();
});

test("Tek readouts withdraw when a store locks, leaves reach or disappears", () => {
  const { h, ada, at } = camp({ items: { piece_tek_dedicated_storage: 1 } });
  const ref = setDown(h, ada, "core:piece_tek_dedicated_storage", 0, 3);
  const box = h.host.fixtures.ensure(ref);
  const bob = survivor(h, "bob", { at: { x: at.x + 1, z: at.z + 1 } });
  h.client(bob)!.admin = false;
  h.host.items.mint(box, id("stone"), 91);
  h.run(400);
  expect(ada.tekStorage.get(ref)?.total).toBe(91);
  expect(bob.tekStorage.has(ref)).toBe(false);
  box.lock = 2;
  h.run(400);
  expect(bob.tekStorage.get(ref)?.total).toBe(91);
  box.lock = 1;
  h.host.items.mint(box, id("stone"), 1);
  h.run(100);
  expect(bob.tekStorage.has(ref)).toBe(false);
  expect(ada.tekStorage.get(ref)?.total).toBe(92);
  box.pin = 4827;
  expect(h.host.build.use(h.client(bob)!, ref, box.pin)).toBe(RESULT_OK);
  h.run(100);
  expect(bob.tekStorage.get(ref)?.total).toBe(92);
  box.pin = 2874;
  h.run(100);
  expect(bob.open).toBeNull();
  expect(bob.tekStorage.has(ref)).toBe(false);
  put(h, ada, { x: at.x + 20, z: at.z });
  h.run(200);
  expect(ada.tekStorage.has(ref)).toBe(false);
  put(h, ada, at);
  h.run(400);
  expect(ada.tekStorage.has(ref)).toBe(true);
  h.world.structs.remove(ref);
  h.run(100);
  expect(ada.tekStorage.has(ref)).toBe(false);
  h.host.shutdown();
});

test("only the nearest Tek screens report and empty stores need no records", () => {
  const { h, ada, me, at } = camp();
  const before = h.host.fixtures.count;
  const refs = Array.from({ length: TEK_STORAGE_LIMIT + 4 }, (_, i) => h.world.structs.add(
    id("tek_dedicated_storage"), at.x + 2 + i % 6, at.y + .5, at.z + 3 + Math.floor(i / 6), 0, me.team, 100,
  ));
  h.run(500);
  expect(ada.tekStorage.size).toBe(TEK_STORAGE_LIMIT);
  expect(ada.tekStorage.has(refs[0]!)).toBe(true);
  expect(ada.tekStorage.has(refs.at(-1)!)).toBe(false);
  expect(h.host.fixtures.count).toBe(before);
  h.world.structs.remove(refs[0]!);
  h.run(500);
  expect(ada.tekStorage.has(refs[0]!)).toBe(false);
  expect(ada.tekStorage.size).toBe(TEK_STORAGE_LIMIT);
  h.host.shutdown();
});
