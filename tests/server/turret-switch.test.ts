import { expect, test } from "bun:test";
import { takePanel } from "../../client/core/device-panel-load.ts";
import { openMount } from "../../client/core/mounts-told.ts";
import { BitReader } from "../../shared/net/codec.ts";
import { ROW_SWITCH, readPanel } from "../../shared/net/panel.ts";
import { CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { STRUCT_LIGHT } from "../../shared/world/upkeep.ts";
import type { StructureStore } from "../../shared/world/structures.ts";
import { setDown, useDevice } from "../fixtures/device-kinds.ts";
import { turret, turretCamp } from "../fixtures/turrets.ts";
import { put, restart, send, survivor, until } from "../kit/kit.ts";

const KINDS = ["piece_turret_auto", "piece_turret_heavy", "piece_turret_tek"];

function online(store: StructureStore, ref: number): boolean {
  return store.chunks[ref >>> 16]?.mountOnline?.has(ref & 65535) === true;
}

test("the owner switch and generator supply reach nearby and arriving players", () => {
  const { h, ada, at } = turretCamp({
    save: true, tribe: "Reds", rules: { TurretsRequirePower: true, TurretTargetClasses: "wild" },
    items: { piece_tek_generator: 1, piece_turret_heavy: 1, piece_turret_tek: 1 },
  });
  const gen = setDown(h, ada, "core:piece_tek_generator", 0, -4);
  const places = [[-3, 0], [0, 3], [3, 0]] as const;
  const turrets = KINDS.map((kind, i) => turret(h, ada, places[i]![0], places[i]![1], 0, kind));
  const local = (s: typeof ada): boolean[] => turrets.map((t) => online(s.world!.structs, t.ref));
  const read = (yes: boolean[], who: typeof ada = ada): void => {
    expect(until(h, () => local(who).every((on, i) => on === yes[i]), 4)).toBe(true);
    expect(turrets.map((t) => online(h.world.structs, t.ref))).toEqual(yes);
  };
  const power = (): void => {
    expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(gen), w.u8(STRUCT_LIGHT)))).toBe(RESULT_OK);
    h.run(150);
  };
  read([false, false, false]);
  h.host.items.mint(h.host.fixtures.ensure(gen), h.reg.index.get("core:element")!, 10);
  power();
  read([true, true, true]);
  const bob = survivor(h, "bob", { at: { x: at.x - 0.5, z: at.z - 0.5 }, tribe: "Blues" });
  read([true, true, true], bob);

  const heavy = turrets[1]!;
  expect(useDevice(h, ada, heavy.ref, 0)).toBe(RESULT_OK);
  h.run(400);
  const panel = readPanel(new BitReader(takePanel(ada)!))!;
  const toggle = panel.rows.find((row) => row.type === ROW_SWITCH)!;
  if (toggle.type !== ROW_SWITCH) throw new Error("turret panel has no switch");
  expect(toggle.on).toBe(true);
  expect(useDevice(h, bob, heavy.ref, toggle.action, 0)).toBe(RESULT_OK);
  h.run(300);
  expect(h.host.mounts.view(heavy.id)!.enabled).toBe(true);
  expect(useDevice(h, ada, heavy.ref, toggle.action, 0)).toBe(RESULT_OK);
  read([true, false, true], bob);
  expect(until(h, () => openMount(ada)?.enabled === false, 2)).toBe(true);
  power();
  read([false, false, false]);
  expect(h.host.setSetting("TurretsRequirePower", "False")).toBe("");
  read([true, false, true], bob);
  expect(h.host.setSetting("TurretsRequirePower", "True")).toBe("");
  read([false, false, false]);
  power();
  read([true, false, true]);

  const next = restart(h);
  const again = survivor(next, "ada");
  expect(until(next, () => local(again)[0] === true && local(again)[2] === true, 4)).toBe(true);
  expect(local(again)).toEqual([true, false, true]);
  expect(next.host.mounts.view(heavy.id)?.enabled).toBe(false);
  put(next, again, at);
  expect(useDevice(next, again, heavy.ref, toggle.action, 1)).toBe(RESULT_OK);
  expect(until(next, () => online(again.world!.structs, heavy.ref), 4)).toBe(true);
  next.host.shutdown();
});
