// The turrets module end to end: the panel's settings, copy settings, the ammo box's top-up, who may place a turret and
// use one, the tribe log, the console, and a server with the module left out.
import { expect, test } from "bun:test";
import { turretsModule } from "../../modules/turrets.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { camp, id, record, survivor } from "../kit/kit.ts";
import { setDown, useDevice } from "../fixtures/device-kinds.ts";
import { held, turret, turretCamp } from "../fixtures/turrets.ts";

/** Actions by their place in the module's list. */
const OPEN = 0, RANGE = 1, MODE = 2, WARNING = 3, COPY = 7;

test("the panel opens to the tribe and its choices set range, mode and warning", () => {
  const { h, ada } = turretCamp({ tribe: "Reds" });
  const t = turret(h, ada, 0, 2.5, 0);
  expect(useDevice(h, ada, t.ref, OPEN)).toBe(RESULT_OK);
  h.run(100);
  expect(h.host.devices.openFor(h.client(ada)!.pid)).toBe(t.id);
  expect(useDevice(h, ada, t.ref, RANGE, 2)).toBe(RESULT_OK);
  expect(useDevice(h, ada, t.ref, MODE, 3)).toBe(RESULT_OK);
  expect(useDevice(h, ada, t.ref, WARNING, 2)).toBe(RESULT_OK);
  h.run(100);
  expect(h.host.mounts.api().get(t.id)!.settings).toEqual({ range: 2, mode: "survivors", warning: 4 });
});

test("a stranger may not open or set another tribe's turret", () => {
  const { h, ada, at } = turretCamp({ tribe: "Reds", rules: { TurretTargetClasses: "wild" } });
  const bob = survivor(h, "bob", { at: { x: at.x + 1.5, z: at.z }, tribe: "Blues" });
  const t = turret(h, ada, 0, 2.5, 0);
  expect(useDevice(h, bob, t.ref, RANGE, 0)).toBe(RESULT_OK);
  h.run(100);
  expect(bob.log.some((l) => /not your tribe's turret/.test(l.text))).toBe(true);
  expect(h.host.mounts.api().get(t.id)!.settings.range).toBe(1);
});

test("copy settings reaches the tribe's turrets of the same kind within 100 m", () => {
  const { h, ada } = turretCamp({ tribe: "Reds" });
  const a = turret(h, ada, 0, 2.5, 0), b = turret(h, ada, 3, 0, 0), c = turret(h, ada, -3, 0, 0);
  expect(useDevice(h, ada, a.ref, MODE, 5)).toBe(RESULT_OK);
  h.run(100);
  expect(useDevice(h, ada, a.ref, COPY)).toBe(RESULT_OK);
  h.run(100);
  const mounts = h.host.mounts.api();
  expect([mounts.get(b.id)!.settings.mode, mounts.get(c.id)!.settings.mode]).toEqual(["wild", "wild"]);
  expect(ada.log.some((l) => l.text === "Copied to 2 turrets.")).toBe(true);
});

test("an ammo box tops up its tribe's turrets in range every ten seconds", () => {
  const { h, ada } = turretCamp({ tribe: "Reds", items: { piece_ammo_box: 1 } });
  const t = turret(h, ada, 0, 2.5, 0);
  const box = setDown(h, ada, "core:piece_ammo_box", 3, -1);
  h.host.items.mint(h.host.fixtures.find(box)!, id("round_advanced_rifle"), 500);
  h.run(11_000);
  expect(held(h, t).stored).toBe(500);
  expect(h.host.items.inv(h.host.fixtures.find(box)!).total(id("round_advanced_rifle"))).toBe(0);
});

test("without Turret.place a survivor may not set a turret down", () => {
  const { h, ada, at } = turretCamp();
  expect(h.host.exec("Permissions.Revoke Default Turret.place")).toBe("Default no longer holds Turret.place");
  const cy = survivor(h, "cy", { at: { x: at.x + 4, z: at.z }, cheats: false });
  h.host.items.mint(record(h, cy), id("piece_turret_auto"), 1);
  h.run(100);
  expect(() => setDown(h, cy, "core:piece_turret_auto", 0, 2.5)).toThrow(/not set down/);
  expect(cy.log.some((l) => /may not set down turrets/.test(l.text))).toBe(true);
});

test("the console lists turrets, tells of one and puts its settings back", () => {
  const { h, ada } = turretCamp({ tribe: "Reds" });
  const t = turret(h, ada, 0, 2.5, 0);
  h.host.mounts.api().set(t.id, { mode: "wild", range: 0 });
  expect(h.say(ada, "turrets list")[0]).toStartWith("1 turrets, 0 ammo boxes.");
  expect(h.say(ada, `turrets info ${t.id}`)[0]).toContain("fires on Wild creatures");
  h.say(ada, `turrets clear ${t.id}`);
  expect(h.host.mounts.api().get(t.id)!.settings).toEqual({ range: 1, mode: "all", warning: 0 });
});

test("with the module left out a turret is set down and never armed", () => {
  const { h, ada } = camp({ god: true, items: { piece_turret_auto: 1 }, host: { modules: [] } });
  setDown(h, ada, "core:piece_turret_auto", 0, 2.5);
  h.run(500);
  expect(h.host.mounts.count).toBe(0);
  void turretsModule;
});
