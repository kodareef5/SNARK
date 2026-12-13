// Who may use a pad and send to which: its lock and PIN, the public switch, the rank its tribe asks, the permissions an
// admin may require, and the staff strings.

import { expect, test } from "bun:test";
import { travelPolicy } from "../../server/ee/settings.ts";
import { OPERATOR } from "../../server/acts.ts";
import type { BitWriter } from "../../shared/net/codec.ts";
import { CMD_STRUCT, RESULT_LOCKED, RESULT_OK } from "../../shared/net/protocol.ts";
import { STRUCT_LOCK, STRUCT_PIN, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { useDevice } from "../fixtures/device-kinds.ts";
import { ACT_PUBLIC, ACT_RANK, destinations, goTo, name, pad, padCamp, panelOf, stand } from "../fixtures/teleport.ts";
import type { Harness } from "../fixtures/net.ts";
import { pos, record, restart, send, survivor } from "../kit/kit.ts";

const struct = (ref: number, action: number, more?: (w: BitWriter) => void) => (w: BitWriter) => (w.u32(ref), w.u8(action), more?.(w));
const grant = (h: Harness, permission: string): void => void expect(h.host.changePermissions(OPERATOR, { op: "grant", group: "Default", permission })).toBe("");

/** Ada's tribe with two pads, Home and Away, 60 m apart, and bob of another tribe beside the first. */
function two(rules: Record<string, string | number | boolean> = {}, grants: string[] = []) {
  const c = padCamp({ tribe: "Reds", rules });
  const { h, ada, at } = c;
  for (const g of grants) grant(h, g);
  const home = pad(h, ada, at);
  name(h, ada, home, "Home");
  const away = pad(h, ada, { x: at.x + 60, z: at.z });
  name(h, ada, away, "Away");
  const bob = survivor(h, "bob", { at: { x: at.x, z: at.z - 14 }, tribe: "Blues" });
  return { ...c, home, away, bob };
}

const went = (h: Harness): number => h.host.teleports.moved;

test("a tribe-locked pad turns a stranger away; its PIN lets him in as a guest", () => {
  const { h, ada, home, away, bob } = two();
  stand(h, ada, home, 0, 8);
  expect(send(h, ada, CMD_STRUCT, struct(home, STRUCT_LOCK))).toBe(RESULT_OK);
  stand(h, bob, home);
  expect(useDevice(h, bob, home, 0)).toBe(RESULT_LOCKED);
  expect(send(h, ada, CMD_STRUCT, struct(home, STRUCT_PIN, (w) => w.u16(1234)))).toBe(RESULT_OK);
  expect(send(h, bob, CMD_STRUCT, struct(home, STRUCT_USE, (w) => w.u16(1234)))).toBe(RESULT_OK);
  h.run(200);
  // A guest sees only public pads, and Away is not public.
  expect(destinations(panelOf(bob))).toEqual([]);
  stand(h, ada, away, 0, 8);
  expect(useDevice(h, ada, away, ACT_PUBLIC, 1)).toBe(RESULT_OK);
  h.run(100);
  expect(goTo(h, bob, home, "Away")).toBe(RESULT_OK);
  h.run(4500);
  expect(went(h)).toBe(1);
  expect(pos(h, bob).x).toBeGreaterThan(pos(h, ada).x - 20);
});

test("an open pad that is not public is no use to a stranger, and a public one is", () => {
  const { h, ada, home, away, bob } = two();
  stand(h, ada, away, 0, 8);
  expect(useDevice(h, ada, away, ACT_PUBLIC, 1)).toBe(RESULT_OK);
  stand(h, bob, home);
  expect(goTo(h, bob, home, "Away")).toBe(RESULT_OK);
  h.run(4500);
  expect([went(h), bob.log.at(-1)?.text]).toEqual([0, "This pad is not public."]);
  stand(h, ada, home, 0, 8);
  expect(useDevice(h, ada, home, ACT_PUBLIC, 1)).toBe(RESULT_OK);
  h.run(100);
  expect(useDevice(h, bob, home, ACT_PUBLIC, 0)).toBe(RESULT_OK);
  h.run(100);
  expect(bob.log.at(-1)?.text).toBe("Only its tribe may change this pad.");
  expect(goTo(h, bob, home, "Away")).toBe(RESULT_OK);
  h.run(4500);
  expect(went(h)).toBe(1);
  expect(h.host.tribes.logOf(record(h, ada).team).some((l) => l.text.includes("of another tribe, used the public pad Home"))).toBe(true);
});

test("a pad for its tribe's owner alone turns a tribemate away", () => {
  const { h, ada, at, home } = two();
  const cara = survivor(h, "cara", { at: { x: at.x + 61, z: at.z - 14 }, tribe: "Reds" });
  stand(h, ada, home, 0, 8);
  stand(h, cara, home, 0, -8);
  expect(useDevice(h, ada, home, ACT_RANK, 1)).toBe(RESULT_OK);
  h.run(100);
  expect(useDevice(h, cara, home, ACT_RANK, 0)).toBe(RESULT_OK);
  h.run(100);
  expect(cara.log.at(-1)?.text).toBe("Only its tribe may change this pad.");
  stand(h, cara, home);
  stand(h, ada, home, 0, -14);
  expect(goTo(h, cara, home, "Away")).toBe(RESULT_OK);
  h.run(4500);
  expect([went(h), cara.log.at(-1)?.text]).toEqual([0, "Only its tribe's owner may use this pad."]);
});

test("with TeleportersRequirePermission a survivor needs Teleporter.use; without, nobody does", () => {
  for (const required of [true, false]) {
    const { h, ada, home } = two({ TeleportersRequirePermission: required }, ["Teleporter.place"]);
    stand(h, ada, home);
    expect(goTo(h, ada, home, "Away")).toBe(RESULT_OK);
    h.run(4500);
    expect(went(h), String(required)).toBe(required ? 0 : 1);
    if (required) expect(ada.log.at(-1)?.text).toBe("You may not use teleporters here.");
  }
});

test("Teleporter.use granted lets a survivor use pads where permission is required", () => {
  const { h, ada, home } = two({ TeleportersRequirePermission: true }, ["Teleporter.place", "Teleporter.use"]);
  stand(h, ada, home);
  expect(goTo(h, ada, home, "Away")).toBe(RESULT_OK);
  h.run(4500);
  expect(went(h)).toBe(1);
});

test("staff strings: seeall lists every pad, useany sends to a private one, nocooldown skips the rest", () => {
  const { h, ada, home, away, bob } = two();
  stand(h, bob, home);
  // Bob's own tribe has no pad; Ada's are private.
  stand(h, ada, away, 0, 8);
  useDevice(h, ada, away, ACT_PUBLIC, 1);
  stand(h, ada, home, 0, 8);
  useDevice(h, ada, home, ACT_PUBLIC, 1);
  h.run(100);
  useDevice(h, bob, home, 0);
  h.run(200);
  expect(destinations(panelOf(bob))).toEqual(["Away"]);
  stand(h, ada, away, 0, 8);
  useDevice(h, ada, away, ACT_PUBLIC, 0);
  h.run(100);
  useDevice(h, bob, home, 0);
  h.run(200);
  expect(destinations(panelOf(bob))).toEqual([]);
  grant(h, "Teleporter.admin.seeall");
  grant(h, "Teleporter.admin.useany");
  grant(h, "Teleporter.admin.nocooldown");
  expect(goTo(h, bob, home, "Away")).toBe(RESULT_OK);
  h.run(4500);
  expect(went(h)).toBe(1);
  // No rest after the trip, for him.
  const back = pos(h, bob);
  expect(goTo(h, bob, away, "Home")).toBe(RESULT_OK);
  h.run(4500);
  expect(went(h)).toBe(2);
  expect(pos(h, bob).x).toBeLessThan(back.x - 50);
});

test("a survivor rates only listed pads and remembers safe stops after restart", () => {
  const { h, ada, at, me } = padCamp({ save: true, tribe: "Reds" });
  const ref = pad(h, ada, at);
  name(h, ada, ref, "Home");
  const pid = h.host.devices.at(ref)!.id;
  expect(h.say(ada, "ee pad " + pid + " safe")[0]).toContain("refresh");
  expect(h.say(ada, "ee pads")[0]).toContain("Home");
  expect(h.say(ada, "ee pad " + pid + " avoid")[0]).toContain("avoid");
  expect(travelPolicy(me).pads).toHaveLength(0);
  expect(h.say(ada, "ee pad " + pid + " safe")[0]).toContain("safe");
  expect(travelPolicy(me).pads[0]?.pid).toBe(pid);
  const again = restart(h);
  try {
    const back = survivor(again, "ada", { cheats: false });
    const survivorRec = record(again, back);
    expect(travelPolicy(survivorRec).pads[0]).toMatchObject({ pid, team: survivorRec.team });
    again.say(back, "ee pads");
    expect(again.say(back, "ee pad " + pid + " clear")[0]).toContain("cleared");
    expect(travelPolicy(survivorRec).pads).toHaveLength(0);
  } finally {
    again.host.shutdown();
  }
});
