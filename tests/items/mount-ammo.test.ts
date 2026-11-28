// A turret's ammunition is audited like any item's: what its inventory holds, what its magazine holds and what it fired
// add up to what it was given, through firing, a pickup, its destruction, the fall of what it stood on and a restart.
import { expect, test } from "bun:test";
import { CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { STRUCT_PICKUP } from "../../shared/world/upkeep.ts";
import type { Harness } from "../fixtures/net.ts";
import { creature, id, look, record, restart, send, until } from "../kit/kit.ts";
import { setDown } from "../fixtures/device-kinds.ts";
import { held, turret, turretCamp, type Turret } from "../fixtures/turrets.ts";

const ROUND = id("round_advanced_rifle");

/** Rounds in every inventory and every magazine, and whether the ledger's minted less burned is the inventories'. */
function audit(h: Harness): { rounds: number; ledger: boolean } {
  let stacks = 0, magazines = 0;
  for (const rec of h.host.records.byPid.values()) {
    if (rec.inv) stacks += h.host.items.inv(rec).total(ROUND);
    magazines += h.host.mounts.api().get(rec.pid)?.ammo ?? 0;
  }
  const items = h.host.items;
  return { rounds: stacks + magazines, ledger: items.minted[ROUND]! - items.burned[ROUND]! === stacks };
}

/** A turret with 150 rounds that fires at a trike until it has fired some. */
function firing(save = false) {
  const c = turretCamp({ tribe: "Reds", save, items: { piece_turret_auto: 2, piece_foundation_wood: 1 }, rules: { DinoTurretDamageMultiplier: 0.01 } });
  const t = turret(c.h, c.ada, 0, 2.5, 150);
  const start = audit(c.h).rounds;
  const trike = creature(c.h, "trike", { x: c.at.x + 16, z: c.at.z + 2.5 });
  expect(until(c.h, () => c.h.host.mounts.shots >= 20, 20)).toBe(true);
  return { ...c, t, start, trike };
}

const fired = (h: Harness): number => h.host.mounts.shots;

test("firing spends from the magazine, and the magazine is pulled a stack at a time", () => {
  const { h, t, start } = firing();
  const now = audit(h);
  expect(now.ledger).toBe(true);
  expect(now.rounds + fired(h)).toBe(start);
  // A stack of 100 came out of the inventory into the magazine at the first shot.
  expect(held(h, t).stored).toBe(50);
});

test("a turret picked up gives back its magazine with its inventory", () => {
  const { h, ada, at, t, start } = firing();
  look(h, ada, { x: at.x, y: h.world.hf.heightAt(at.x, at.z + 2.5) + 0.5, z: at.z + 2.5 });
  const shots = fired(h);
  // A piece is picked up empty: the stack it holds goes to the survivor first. The magazine is no stack.
  const left = h.host.items.inv(t.rec).total(ROUND);
  h.host.items.burnItem(t.rec, ROUND, left);
  h.host.items.mint(record(h, ada), ROUND, left);
  expect(held(h, t).magazine).toBeGreaterThan(0);
  expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(t.ref), w.u8(STRUCT_PICKUP)))).toBe(RESULT_OK);
  h.run(300);
  expect(h.host.mounts.api().get(t.id)).toBeNull();
  const now = audit(h);
  expect(now.ledger).toBe(true);
  expect(now.rounds + shots).toBe(start);
});

test("a turret destroyed leaves its magazine and inventory in a cache", () => {
  const { h, t, start } = firing();
  const shots = fired(h);
  h.world.structs.damage(t.ref, 1e9);
  h.run(300);
  expect(h.host.mounts.api().get(t.id)).toBeNull();
  const now = audit(h);
  expect(now.ledger).toBe(true);
  expect(now.rounds + shots).toBe(start);
});

test("a turret whose floor goes falls with its rounds kept", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", items: { piece_turret_auto: 1, piece_foundation_wood: 1 }, rules: { DinoTurretDamageMultiplier: 0.01 } });
  const floor = setDown(h, ada, "core:piece_foundation_wood", 0, 4);
  const t: Turret = (() => {
    const ref = setDown(h, ada, "core:piece_turret_auto", 0, 4, floor);
    const rec = h.host.fixtures.find(ref)!;
    h.host.items.mint(rec, ROUND, 120);
    h.run(100);
    return { ref, id: rec.pid, rec };
  })();
  creature(h, "trike", { x: at.x + 15, z: at.z + 4 });
  expect(until(h, () => h.host.mounts.shots >= 10, 20)).toBe(true);
  const start = audit(h).rounds + fired(h);
  h.world.structs.damage(floor, 1e9);
  h.run(2000);
  const now = audit(h);
  expect(now.ledger).toBe(true);
  expect(now.rounds + fired(h)).toBe(start);
  void t;
});

test("a restart keeps the magazine and the inventory as they were", () => {
  const c = firing(true);
  let h = c.h;
  // Told to fire on survivors only, it lets the trike go.
  h.host.mounts.set(c.t.id, { mode: "survivors" });
  h.run(1000);
  const before = held(h, c.t);
  c.ada.close();
  h.run(200);
  h = restart(h);
  h.run(500);
  const after = held(h, c.t);
  expect(after.magazine + after.stored).toBe(before.magazine + before.stored);
  expect(audit(h).ledger).toBe(true);
});
