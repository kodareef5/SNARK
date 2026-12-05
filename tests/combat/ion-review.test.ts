// A second look at the ion cannon (server/ion.ts): ways round its wait, what a strike from the sky tells its victims of
// who fired and from where, and the edges of its money.

import { expect, test } from "bun:test";
import { OPERATOR } from "../../server/acts.ts";
import { STANCE_NEUTRAL } from "../../server/behavior.ts";
import { CMD_ION, CMD_STRUCT, EVENT_DEATH, RESULT_OK, RESULT_WAIT } from "../../shared/net/protocol.ts";
import { STRUCT_PICKUP } from "../../shared/world/upkeep.ts";
import type { ClientSession } from "../../client/core/session.ts";
import type { Harness } from "../fixtures/net.ts";
import { eyeCamp, stand, type EyeCamp } from "../fixtures/sky-eye.ts";
import { id, send, tame, until } from "../kit/kit.ts";

const FIELD = { x: 600, z: 600 };

function ionCamp(rules: Record<string, string | number | boolean> = {}): EyeCamp & { device: number } {
  const c = eyeCamp({ rules: { UplinkIonCannonEnabled: true, UplinkIonCannonWarning: 1, ...rules } });
  if (!c.h.host.permissions.group("Default")!.permissions.includes("Uplink.ion")) expect(c.h.host.changePermissions(OPERATOR, { op: "grant", group: "Default", permission: "Uplink.ion" })).toBe("");
  c.h.host.ion.operating = c.h.host.skyEye.operating;
  const device = c.h.host.fixtures.find(c.dish)!.pid;
  expect(c.h.host.items.mint(c.h.host.devices.byId.get(device)!.rec, id("ion_charge"), 1)).toBe(1);
  return { ...c, device };
}

const fire = (h: Harness, s: ClientSession, x: number, z: number): number => send(h, s, CMD_ION, (w) => (w.uint53(0), w.f32(x), w.f32(z)));

function landed(h: Harness): void {
  expect(until(h, () => h.host.ion.warning === 0, 30)).toBe(true);
  h.run(60);
}

test("a dish that waits after a strike is not picked up, to set down ready again", () => {
  const c = ionCamp({ AlwaysAllowStructurePickup: true });
  const { h, ada, device } = c;
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  landed(h);
  expect(h.host.ion.readyOf(device)).toBeGreaterThan(h.world.tick);
  // Emptied, as a pickup asks.
  h.host.items.burnAll(h.host.devices.byId.get(device)!.rec);
  expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(c.dish), w.u8(STRUCT_PICKUP)))).toBe(RESULT_WAIT);
});

test("a tame struck from the sky does not set off after the caller at her desk", () => {
  const c = ionCamp({ UplinkIonCannonDamage: 40 });
  const { h, ada } = c;
  const { bob } = c;
  stand(h, h.ent(bob), FIELD.x - 20, FIELD.z);
  h.run(100);
  const beast = tame(h, bob, "raptor", { at: { x: FIELD.x + 2, z: FIELD.z }, level: 30 });
  expect(h.host.creatures.mind.stance[beast.e]).toBe(STANCE_NEUTRAL);
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  expect(until(h, () => h.host.ion.warning === 0, 30)).toBe(true);
  expect(h.host.combat.last.victim).toBe(beast.rec.pid);
  expect(h.host.creatures.mind.targetOf(beast.e)).not.toBe(h.ent(ada));
});

test("one killed by a strike is not told the caller's name", () => {
  const c = ionCamp();
  const { h, ada, bob } = c;
  stand(h, h.ent(bob), FIELD.x + 1, FIELD.z);
  h.run(100);
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  landed(h);
  const death = bob.events.find((ev) => ev.kind === EVENT_DEATH);
  expect(death).toBeDefined();
  expect(death!.name).toBe("someone");
});

test("the strike's blast names nobody to those who hear it", () => {
  const c = ionCamp();
  const { h, ada } = c;
  const heard: (string | null)[] = [];
  h.host.projectiles.heard.push((kind, _x, _z, by) => void (kind === "blast" && heard.push(by)));
  expect(fire(h, ada, FIELD.x, FIELD.z)).toBe(RESULT_OK);
  landed(h);
  expect(heard).toEqual([null]);
});
