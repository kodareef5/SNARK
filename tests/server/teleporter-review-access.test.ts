// Adversarial review of the teleporter: who may go, judged again at the go, and the combat clock for those who go with the
// starter. These are meant to fail on the code under review.

import { expect, test } from "bun:test";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { useDevice } from "../fixtures/device-kinds.ts";
import { ACT_PUBLIC, goTo, name, pad, padCamp, stand } from "../fixtures/teleport.ts";
import type { Harness } from "../fixtures/net.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { look, pos, press, put, record, survivor, until } from "../kit/kit.ts";

/** Ada's tribe with Home and Away 60 m apart. */
function two(rules: Record<string, string | number | boolean> = {}) {
  const c = padCamp({ tribe: "Reds", rules });
  const { h, ada, at } = c;
  const home = pad(h, ada, at);
  name(h, ada, home, "Home");
  const away = pad(h, ada, { x: at.x + 60, z: at.z });
  name(h, ada, away, "Away");
  put(h, ada, { x: at.x, z: at.z - 14 });
  return { ...c, home, away };
}

/** `by` punches `victim` until the server has them fighting. */
function fight(h: Harness, by: ClientSession, victim: ClientSession): void {
  look(h, by, h.ent(victim));
  const pid = h.client(victim)!.pid;
  expect(until(h, () => (press(h, by, BTN_PRIMARY), h.host.fought.ago(pid) < 30), 5)).toBe(true);
}

test("a tribemate who fought just before the charge stays behind", () => {
  const { h, ada, at, home } = two();
  const cara = survivor(h, "cara", { at: { x: at.x + 2, z: at.z - 14 }, tribe: "Reds" });
  const bob = survivor(h, "bob", { at: { x: at.x, z: at.z - 14 }, tribe: "Blues" });
  stand(h, cara, home, 4, 0);
  stand(h, bob, home, 4, -1.2);
  fight(h, bob, cara);
  // Ada never fought; cara did a moment ago, well within the 30 s TeleportCombatCooldown.
  stand(h, ada, home, -6, 0);
  expect(goTo(h, ada, home, "Away")).toBe(RESULT_OK);
  h.run(4500);
  expect(h.host.teleports.moved).toBe(1);
  expect(pos(h, ada).x).toBeGreaterThan(at.x + 40);
  expect(pos(h, cara).x).toBeLessThan(at.x + 20);
});

test("a far pad made private during the charge takes no stranger", () => {
  const { h, ada, at, home, away } = two();
  stand(h, ada, home, 0, 8);
  expect(useDevice(h, ada, home, ACT_PUBLIC, 1)).toBe(RESULT_OK);
  stand(h, ada, away, 0, 8);
  expect(useDevice(h, ada, away, ACT_PUBLIC, 1)).toBe(RESULT_OK);
  h.run(100);
  const bob = survivor(h, "bob", { at: { x: at.x, z: at.z - 14 }, tribe: "Blues" });
  stand(h, bob, home);
  expect(goTo(h, bob, home, "Away")).toBe(RESULT_OK);
  expect(h.host.teleports.size).toBe(1);
  // Ada sees the bubble at Away and shuts her pad to strangers a second into the four-second charge.
  h.run(1000);
  expect(useDevice(h, ada, away, ACT_PUBLIC, 0)).toBe(RESULT_OK);
  h.run(4000);
  expect(pos(h, bob).x).toBeLessThan(at.x + 20);
});

test("a survivor put out of the tribe during the charge does not land on its private pad", () => {
  const { h, ada, at, home } = two();
  const cara = survivor(h, "cara", { at: { x: at.x + 2, z: at.z - 14 }, tribe: "Reds" });
  stand(h, cara, home);
  expect(goTo(h, cara, home, "Away")).toBe(RESULT_OK);
  expect(h.host.teleports.size).toBe(1);
  h.run(1000);
  expect(h.say(ada, "tribe kick cara")[0]).toContain("out of the tribe");
  expect(record(h, cara).team).not.toBe(record(h, ada).team);
  h.run(4000);
  expect(pos(h, cara).x).toBeLessThan(at.x + 20);
});
