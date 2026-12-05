// What playing a tame from its soul ball (server/play.ts) costs on the wire: nothing to a bystander beyond what possessing
// it does, nothing more up, and OWN_PLAY to the player alone, five a second at most.

import { expect, test } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { C_INPUT, OWN_PLAY, S_OWN, S_SNAPSHOT } from "../../shared/net/protocol.ts";
import { BTN_SPRINT } from "../../shared/sim/character.ts";
import { flatGround } from "../fixtures/arena.ts";
import { Harness } from "../fixtures/net.ts";

interface Counts { snapshots: number; received: number; plays: number; inputs: number }

function count(s: ClientSession): Counts {
  const n: Counts = { snapshots: 0, received: 0, plays: 0, inputs: 0 };
  s.tap = {
    received(kind, sub, bytes) {
      n.received += bytes;
      if (kind === S_SNAPSHOT) n.snapshots += bytes;
      if (kind === S_OWN && sub === OWN_PLAY) n.plays++;
    },
    sent(kind, _sub, bytes) { if (kind === C_INPUT) n.inputs += bytes; },
    snapshot() {},
  };
  return n;
}

/** Ada drives a raptor of hers, possessed or played, along the same path with bob looking on; their counts over it. */
function drive(played: boolean): { ada: Counts; bob: Counts; h: Harness; e: number } {
  const h = new Harness({}, 1, 60, { dev: true });
  const ada = h.join("ada"), bob = h.join("bob");
  h.run(500);
  const g = flatGround(h, 60, 40);
  h.say(ada, "enablecheats");
  h.say(bob, "enablecheats");
  h.say(ada, `tp ${(g.x + 20).toFixed(3)} ${(g.z + 5).toFixed(3)}`);
  h.say(bob, `tp ${(g.x + 30).toFixed(3)} ${(g.z + 5).toFixed(3)}`);
  h.run(500);
  const c = h.client(ada)!, me = h.host.records.byPid.get(c.pid)!;
  const e = h.host.spawnCreature("core:raptor", g.x + 20, g.z + 9, 12);
  h.host.taming.give(h.host.records.byPid.get(h.world.ents.pid[e]!)!, me, 0.75);
  h.run(300);
  expect(h.server.take(c, e, played)).toBe(true);
  if (played) h.host.play.adopt(c, e);
  h.run(600);
  const counts = { ada: count(ada), bob: count(bob) };
  const pilot = h.pilots[0]!;
  pilot.yaw = 0.4;
  pilot.moveZ = 1;
  h.run(2000);
  pilot.buttons = BTN_SPRINT;
  pilot.yaw = -0.6;
  h.run(2000);
  pilot.moveZ = pilot.buttons = 0;
  h.run(500);
  return { ...counts, h, e };
}

test("a bystander and the player's input cost the same played as possessed", () => {
  const possessed = drive(false), played = drive(true);
  expect(played.bob.received).toBe(possessed.bob.received);
  expect(played.bob.plays).toBe(0);
  expect(played.ada.inputs).toBe(possessed.ada.inputs);
  // The player's own snapshots stay within 2% of a possessor's.
  expect(Math.abs(played.ada.snapshots - possessed.ada.snapshots) / possessed.ada.snapshots).toBeLessThan(0.02);
});

test("OWN_PLAY goes as the tame's shares change, five a second at most", () => {
  const { h, ada, e } = drive(true);
  const rec = h.host.records.byPid.get(h.world.ents.pid[e]!)!;
  const before = ada.plays, from = h.world.tick;
  // A wound every tick or so; what is sent is held to the rate however often the shares change.
  for (let i = 0; i < 60; i++) {
    h.host.survival.hurt(rec, 1, 0);
    h.run(1000 / 30);
  }
  const sent = ada.plays - before, seconds = (h.world.tick - from) / 30;
  expect(sent).toBeGreaterThanOrEqual(seconds * 5 - 2);
  expect(sent).toBeLessThanOrEqual(seconds * 5 + 2);
});
