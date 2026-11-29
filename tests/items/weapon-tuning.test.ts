// The rocket's and the plasma guns' numbers as settings (server/settings/rows-server.ts, the Weapons sheet): each changes
// the round or the gun on the server and in every client's content while the server runs.

import { expect, test } from "bun:test";
import type { Registry } from "../../shared/content/registry.ts";
import { rowOf } from "../../server/settings/catalog.ts";
import { WEAPON_SETTINGS } from "../../server/settings/tune.ts";
import { Harness } from "../fixtures/net.ts";

function served() {
  const h = new Harness({}, 1, 60, { dev: true });
  const ada = h.join("ada");
  h.run(500);
  const set = (name: string, words: string): string => {
    const why = h.host.setSetting(name, words);
    h.run(300);
    return why;
  };
  return { h, ada, set };
}

const at = (reg: Registry, id: string): number => reg.index.get(id)!;
const round = (reg: Registry, id: string) => ({ speed: reg.ammoSpeed[at(reg, id)], damage: reg.damage[at(reg, id)], blast: reg.ammoBlast[at(reg, id)] });
const cone = (reg: Registry, id: string) => [reg.weapon[at(reg, id)]!.coneHip, reg.weapon[at(reg, id)]!.coneAim];

test("each weapon setting defaults to the content's own number, and a server at the defaults tunes no weapon", () => {
  const { h } = served();
  const reg = h.world.reg;
  for (const [name, item, what] of WEAPON_SETTINGS) {
    const k = at(reg, item);
    const own = what === "speed" ? reg.ammoSpeed[k] : what === "damage" ? reg.damage[k] : what === "blast" ? reg.ammoBlast[k] : what === "spreadHip" ? reg.weapon[k]!.coneHip : reg.weapon[k]!.coneAim;
    expect([name, rowOf(name)!.def, rowOf(name)!.live]).toEqual([name, own!, true]);
  }
  expect(reg.tuning).not.toContain("arms");
  expect(round(reg, "core:rocket")).toEqual({ speed: 60, damage: 250, blast: 7.5 });
  h.host.shutdown();
});

test("rocket and plasma speed, damage, blast and cone follow their settings on the server and in a client", () => {
  const { h, ada, set } = served();
  for (const [name, words] of [["RocketSpeed", "30"], ["RocketDamage", "400"], ["RocketBlast", "10"], ["RocketSpreadHip", "6"], ["RocketSpreadAim", "1"], ["PlasmaRifleBoltSpeed", "500"], ["PlasmaRifleBoltDamage", "90"], ["PlasmaRifleSpreadHip", "4"], ["PlasmaRifleSpreadAim", "0.5"], ["PlasmaPistolBoltSpeed", "120"], ["PlasmaPistolSpreadAim", "0"]] as const) expect([name, set(name, words)]).toEqual([name, ""]);
  for (const reg of [h.world.reg, ada.registry]) {
    expect(round(reg, "core:rocket")).toEqual({ speed: 30, damage: 400, blast: 10 });
    expect(round(reg, "core:plasma_cell")).toEqual({ speed: 500, damage: 90, blast: 0 });
    expect(round(reg, "core:plasma_charge").speed).toBe(120);
    expect(cone(reg, "core:rocket_launcher")).toEqual([6, 1]);
    expect(cone(reg, "core:rifle_plasma")).toEqual([4, 0.5]);
    expect(cone(reg, "core:pistol_plasma")).toEqual([1.2, 0]);
  }
  // The rifle's cone still blooms as the content has it.
  expect(h.world.reg.weapon[at(h.world.reg, "core:rifle_plasma")]!.coneBloom).toBe(0.3);
  h.host.shutdown();
});

test("the plasma pistol's bolt damage and its hip cone follow their settings", () => {
  const { h, ada, set } = served();
  const was = round(h.world.reg, "core:plasma_charge");
  expect([set("PlasmaPistolBoltDamage", "75"), set("PlasmaPistolSpreadHip", "3")]).toEqual(["", ""]);
  for (const reg of [h.world.reg, ada.registry]) {
    expect(round(reg, "core:plasma_charge")).toEqual({ ...was, damage: 75 });
    expect(cone(reg, "core:pistol_plasma")[0]).toBe(3);
  }
  h.host.shutdown();
});

test("a weapon setting past its range is refused and the content's number kept", () => {
  const { h, set } = served();
  expect(set("RocketSpeed", "5000")).not.toBe("");
  expect(set("PlasmaRifleSpreadHip", "120")).not.toBe("");
  expect([round(h.world.reg, "core:rocket").speed, cone(h.world.reg, "core:rifle_plasma")[0]]).toEqual([60, 2]);
  h.host.shutdown();
});
