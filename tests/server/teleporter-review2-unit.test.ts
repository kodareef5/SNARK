// Second adversarial review of the teleporter: a unit that changes after the begin, and a tame judged again at the go.
// Meant to fail on the code under review.

import { expect, test } from "bun:test";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { useDevice } from "../fixtures/device-kinds.ts";
import { ACT_PUBLIC, PIECE, goTo, name, onPad, pad, padCamp, stand } from "../fixtures/teleport.ts";
import { takeTeleports } from "../../client/core/teleport-load.ts";
import { TP_BEGIN } from "../../shared/net/teleport.ts";
import { pos, put, record, ride, survivor, tame, until } from "../kit/kit.ts";

test("a tame that fought just before the charge does not go by being mounted during it", () => {
  const { h, ada, at } = padCamp({ tribe: "Reds" });
  const a = pad(h, ada, at);
  pad(h, ada, { x: at.x + 60, z: at.z });
  stand(h, ada, a, 0, -6);
  const raptor = tame(h, ada, "raptor", { at: onPad(h, a, 0, -3), saddled: true });
  const bob = survivor(h, "bob", { at: { x: at.x - 40, z: at.z }, tribe: "Blues" });
  // Bob's blow lands on the raptor, as Combat.onFought marks it; 3 s later is well inside the 30 s cooldown.
  const rpid = h.world.ents.pid[raptor.e]!;
  h.host.fought.mark(rpid, record(h, ada).team, record(h, bob).pid, record(h, bob).team, h.world.tick);
  h.run(3000);
  expect(h.host.fought.ago(rpid)).toBeLessThan(30 * 30);
  stand(h, ada, a, 0, -6);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  expect(h.host.teleports.size).toBe(1);
  // Mounted at the start of the charge, the begin would be refused. Mounted a moment into it, nothing asks.
  ride(h, ada, raptor.e);
  h.run(5000);
  expect(pos(h, raptor.e).x).toBeLessThan(at.x + 20);
});

test("a stranger's tame stays when public pads stop taking others during the charge", () => {
  const { h, ada, at } = padCamp({ tribe: "Reds", rules: { TeleportOthersOnPublicPads: true } });
  const home = pad(h, ada, at);
  name(h, ada, home, "Home");
  stand(h, ada, home, 0, 8);
  expect(useDevice(h, ada, home, ACT_PUBLIC, 1)).toBe(RESULT_OK);
  const raptor = tame(h, ada, "raptor", { at: onPad(h, home, -5, 0) });
  // Bob's own private pad, 60 m east.
  const bob = survivor(h, "bob", { at: { x: at.x + 60, z: at.z - 14 }, tribe: "Blues", items: { [PIECE]: 1 } });
  const yard = pad(h, bob, { x: at.x + 60, z: at.z });
  name(h, bob, yard, "Yard");
  stand(h, bob, home, 4, 0);
  stand(h, ada, home, 0, 8);
  expect(goTo(h, bob, home, "Yard")).toBe(RESULT_OK);
  expect(h.host.teleports.size).toBe(1);
  // A second in, the admin stops public pads taking other tribes along.
  h.run(1000);
  expect(h.say(ada, "setting TeleportOthersOnPublicPads False")[0]).toContain("TeleportOthersOnPublicPads=");
  h.run(4000);
  expect(h.host.teleports.moved).toBe(1);
  // Ada herself is judged again and stays; her raptor is not judged and goes to Bob's yard.
  expect(pos(h, ada).x).toBeLessThan(at.x + 20);
  expect(pos(h, raptor.e).x).toBeLessThan(at.x + 20);
});

test("a tribemate who fought and mounts a listed tame after the lock stays", () => {
  const { h, ada, at } = padCamp({ tribe: "Reds" });
  const a = pad(h, ada, at);
  pad(h, ada, { x: at.x + 60, z: at.z });
  put(h, ada, { x: at.x, z: at.z - 14 });
  const cara = survivor(h, "cara", { at: { x: at.x + 2, z: at.z - 14 }, tribe: "Reds" });
  stand(h, ada, a, 0, 6);
  const raptor = tame(h, ada, "raptor", { at: onPad(h, a, 0, 9), saddled: true });
  // Cara stands just off the rim beside the raptor; she fought 3 s ago, well inside the 30 s cooldown.
  stand(h, cara, a, 0, 12.3);
  const bob = survivor(h, "bob", { at: { x: at.x - 40, z: at.z }, tribe: "Blues" });
  h.host.fought.mark(record(h, cara).pid, record(h, cara).team, record(h, bob).pid, record(h, bob).team, h.world.tick);
  h.run(3000);
  stand(h, ada, a);
  takeTeleports(ada);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  const go = takeTeleports(ada).find((m) => m.op === TP_BEGIN)!.at;
  // Past the lock, which listed the raptor alone, she gets on it.
  expect(until(h, () => h.world.tick >= go - 16, 10)).toBe(true);
  ride(h, cara, raptor.e);
  h.run(3000);
  expect(h.host.teleports.moved).toBe(1);
  expect(pos(h, cara).x).toBeLessThan(at.x + 20);
});
