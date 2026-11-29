// The [Teleporters] rules: caps, cooldowns, the combat clock, enemy range, wild creatures, vehicles, denied species, the
// most bodies, power, and a server that leaves the module out.

import { expect, test } from "bun:test";
import { loadModules } from "../../server/events/load.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { CMD_STRUCT, RESULT_INVALID, RESULT_OK } from "../../shared/net/protocol.ts";
import { STRUCT_LIGHT } from "../../shared/world/upkeep.ts";
import { setDown, useDevice } from "../fixtures/device-kinds.ts";
import { ACT_PUBLIC, PIECE, destinations, goTo, onPad, pad, padCamp, panelOf, stand } from "../fixtures/teleport.ts";
import { takeTeleports } from "../../client/core/teleport/told.ts";
import { TP_BEGIN } from "../../shared/net/teleport.ts";
import { OPERATOR } from "../../server/acts.ts";
import type { Harness } from "../fixtures/net.ts";
import { camp, creature, look, pos, press, put, send, survivor, tame, until, vehicle } from "../kit/kit.ts";

const moved = (h: Harness): number => h.host.teleports.moved;

test("a tribe has at most MaxTeleportersPerTribe pads, one survivor MaxTeleportersPerPlayer", () => {
  const { h, ada, at } = padCamp({ rules: { MaxTeleportersPerTribe: 2 } });
  pad(h, ada, at);
  pad(h, ada, { x: at.x + 30, z: at.z });
  expect(() => pad(h, ada, { x: at.x + 60, z: at.z })).toThrow("code 3");
  expect(ada.log.at(-1)?.text).toBe("Your tribe has 2 teleporters, the most it may have.");
  const b = padCamp({ rules: { MaxTeleportersPerPlayer: 1 } });
  pad(b.h, b.ada, b.at);
  expect(() => pad(b.h, b.ada, { x: b.at.x + 30, z: b.at.z })).toThrow("code 3");
  expect(b.ada.log.at(-1)?.text).toBe("You have set down 1 teleporters, the most you may.");
});

test("no pad within EnemyFoundationPreventionRange of another tribe's foundation", () => {
  const { h, ada, at } = padCamp({ tribe: "Reds" });
  // Past the 50 m any piece keeps from an enemy's foundation, within the pad's 60.
  const bob = survivor(h, "bob", { at: { x: at.x + 55, z: at.z }, tribe: "Blues", items: { piece_foundation_wood: 1 } });
  setDown(h, bob, "core:piece_foundation_wood", 0, 3);
  expect(() => pad(h, ada, at)).toThrow("code 3");
  expect(ada.log.at(-1)?.text).toBe("Another tribe's foundation is within 60 m.");
  put(h, ada, { x: at.x - 60, z: at.z });
  expect(pad(h, ada, { x: at.x - 60, z: at.z + 14 })).toBeGreaterThanOrEqual(0);
});

test("both pads rest TeleportCooldown seconds after a trip", () => {
  const { h, ada, at } = padCamp();
  const a = pad(h, ada, at);
  const b = pad(h, ada, { x: at.x + 60, z: at.z });
  stand(h, ada, a);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(4500);
  expect(moved(h)).toBe(1);
  expect(goTo(h, ada, b)).toBe(RESULT_OK);
  h.run(500);
  expect(ada.log.at(-1)?.text).toMatch(/^The pads rest 1[0-5] s more\.$/);
  h.run(15_000);
  expect(goTo(h, ada, b)).toBe(RESULT_OK);
  h.run(4500);
  expect(moved(h)).toBe(2);
});

test("a fight with another tribe keeps a survivor off the pads for TeleportCombatCooldown", () => {
  const { h, ada, at } = padCamp({ tribe: "Reds" });
  const a = pad(h, ada, at);
  pad(h, ada, { x: at.x + 60, z: at.z });
  stand(h, ada, a);
  const bob = survivor(h, "bob", { tribe: "Blues" });
  stand(h, bob, a, 0, -1);
  look(h, bob, h.ent(ada));
  expect(until(h, () => (press(h, bob, BTN_PRIMARY), h.host.fought.ago(h.client(ada)!.pid) < 30), 5)).toBe(true);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(500);
  expect(ada.log.at(-1)?.text).toMatch(/^You fought \d+ s ago: wait \d+ s more\.$/);
  expect(h.host.teleports.begun).toBe(0);
});

test("wild creatures and denied species stay unless the rules say", () => {
  for (const wild of [false, true]) {
    const { h, ada, at } = padCamp({ rules: { AllowTeleportingWildDinos: wild, DisableTeleportingDinoClasses: "raptor" } });
    const a = pad(h, ada, at);
    pad(h, ada, { x: at.x + 60, z: at.z });
    stand(h, ada, a, 0, -6);
    const dodo = creature(h, "dodo", onPad(h, a, 4, 0));
    const raptor = tame(h, ada, "raptor", { at: onPad(h, a, -4, 2) });
    expect(goTo(h, ada, a)).toBe(RESULT_OK);
    h.run(4500);
    expect(moved(h)).toBe(1);
    expect([pos(h, dodo.e).x > at.x + 50, pos(h, raptor.e).x > at.x + 50], String(wild)).toEqual([wild, false]);
  }
});

test("a vehicle on a pad stays", () => {
  const { h, ada, at } = padCamp();
  const a = pad(h, ada, at);
  pad(h, ada, { x: at.x + 60, z: at.z });
  stand(h, ada, a, 0, -8);
  const car = vehicle(h, ada, "compact", { at: onPad(h, a, 4, 2), yaw: 0 });
  h.run(1000);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(4500);
  expect(moved(h)).toBe(1);
  expect(pos(h, car.e).x).toBeLessThan(at.x + 20);
});

test("TeleportMaxBodies caps one trip; the starter always goes", () => {
  const { h, ada, at } = padCamp({ rules: { TeleportMaxBodies: 2 } });
  const a = pad(h, ada, at);
  pad(h, ada, { x: at.x + 60, z: at.z });
  stand(h, ada, a, 0, -6);
  for (const dx of [-4, 0, 4]) tame(h, ada, "dodo", { at: onPad(h, a, dx, 3) });
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(4500);
  expect(h.host.teleports.last.went).toBe(2);
  expect(pos(h, ada).x).toBeGreaterThan(at.x + 50);
});

test("pads need a lit generator's power, and losing it mid-charge calls the trip off", () => {
  const { h, ada, at } = padCamp({ rules: { TeleportersRequirePower: true }, items: { piece_tek_generator: 1 } });
  const a = pad(h, ada, at);
  const b = pad(h, ada, { x: at.x + 40, z: at.z });
  stand(h, ada, a);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(300);
  expect(ada.log.at(-1)?.text).toBe("This pad has no power.");
  put(h, ada, { x: at.x, z: at.z - 18 });
  const gen = setDown(h, ada, "core:piece_tek_generator", 0, 3);
  h.host.items.mint(h.host.fixtures.ensure(gen), h.reg.index.get("core:element")!, 1);
  const light = (): number => send(h, ada, CMD_STRUCT, (w) => (w.u32(gen), w.u8(STRUCT_LIGHT)));
  expect(light()).toBe(RESULT_OK);
  h.run(300);
  expect([h.host.devices.at(a)!.powered, h.host.devices.at(b)!.powered, h.host.devices.at(a)!.kind]).toEqual([true, true, "core:teleporter_large_on"]);
  stand(h, ada, a, 0, -10);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  h.run(1000);
  expect(h.host.teleports.size).toBe(1);
  // Put out, the generator powers nothing, and the charge stops.
  expect(light()).toBe(RESULT_OK);
  h.run(4000);
  expect([h.host.devices.at(a)!.powered, h.host.teleports.size, moved(h), h.host.teleports.cancelled]).toEqual([false, 0, 0, 1]);
});

test("with ModulesOff=teleporter a pad is a plain piece that keeps its cylinder clear", async () => {
  const modules = await loadModules([], "", "teleporter");
  expect(modules.map((m) => m.name)).not.toContain("teleporter");
  const { h, ada, at } = camp({ items: { [PIECE]: 1, piece_foundation_wood: 1 }, host: { modules } });
  put(h, ada, { x: at.x, z: at.z - 16 });
  const a = setDown(h, ada, PIECE, 0, 16);
  expect(h.host.devices.at(a)).toBeNull();
  stand(h, ada, a);
  expect(useDevice(h, ada, a, 0)).toBe(RESULT_INVALID);
  put(h, ada, { x: at.x, z: at.z - 16 });
  expect(() => setDown(h, ada, "core:piece_foundation_wood", 0, 3, -1, 8)).toThrow("code 3");
});

test("BubbleDuration sets the charge; a vehicle stays even with AllowTeleportingVehicles", () => {
  const { h, ada, at } = padCamp({ rules: { BubbleDuration: 2, AllowTeleportingVehicles: true } });
  const a = pad(h, ada, at);
  pad(h, ada, { x: at.x + 60, z: at.z });
  stand(h, ada, a, 0, -8);
  const car = vehicle(h, ada, "compact", { at: onPad(h, a, 4, 2), yaw: 0 });
  takeTeleports(ada);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  expect(takeTeleports(ada).find((m) => m.op === TP_BEGIN)!.charge).toBe(60);
  h.run(2500);
  expect(moved(h)).toBe(1);
  expect(pos(h, car.e).x).toBeLessThan(at.x + 20);
});

test("a public pad takes strangers only with TeleportOthersOnPublicPads; AllowPublicTeleporters off makes none", () => {
  for (const others of [false, true]) {
    const { h, ada, at } = padCamp({ tribe: "Reds", rules: { TeleportOthersOnPublicPads: others } });
    const a = pad(h, ada, at);
    pad(h, ada, { x: at.x + 60, z: at.z });
    stand(h, ada, a, 0, -6);
    expect(useDevice(h, ada, a, ACT_PUBLIC, 1)).toBe(RESULT_OK);
    const bob = survivor(h, "bob", { tribe: "Blues" });
    stand(h, bob, a, 4, 4);
    expect(goTo(h, ada, a)).toBe(RESULT_OK);
    h.run(4500);
    expect(pos(h, bob).x > at.x + 50, String(others)).toBe(others);
  }
  const { h, ada, at } = padCamp({ rules: { AllowPublicTeleporters: false } });
  const a = pad(h, ada, at);
  stand(h, ada, a);
  useDevice(h, ada, a, ACT_PUBLIC, 1);
  h.run(100);
  expect(ada.log.at(-1)?.text).toBe("This server has no public pads.");
});

test("Teleporter.admin.seeall lists every pad only while AdminsSeeAllTeleporters is on", () => {
  for (const all of [true, false]) {
    const { h, ada, at } = padCamp({ tribe: "Reds", rules: { AdminsSeeAllTeleporters: all } });
    const a = pad(h, ada, at);
    stand(h, ada, a, 0, -6);
    expect(useDevice(h, ada, a, ACT_PUBLIC, 1)).toBe(RESULT_OK);
    pad(h, ada, { x: at.x + 60, z: at.z });
    expect(h.host.changePermissions(OPERATOR, { op: "grant", group: "Default", permission: "Teleporter.admin.seeall" })).toBe("");
    const bob = survivor(h, "bob", { tribe: "Blues" });
    stand(h, bob, a);
    useDevice(h, bob, a, 0);
    h.run(200);
    expect(destinations(panelOf(bob)).length, String(all)).toBe(all ? 1 : 0);
  }
});
