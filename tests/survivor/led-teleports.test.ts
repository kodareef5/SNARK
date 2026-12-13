import { expect, test } from "bun:test";
import { OPERATOR } from "../../server/acts.ts";
import { EE_PAD_MARKS } from "../../server/ee/ee.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { useDevice } from "../fixtures/device-kinds.ts";
import { ACT_PUBLIC, PIECE, device, pad, padCamp, stand } from "../fixtures/teleport.ts";
import { pilot, pos, put, record, ride, survivor, tame, until, type Place } from "../kit/kit.ts";

function crossing(place?: Place) {
  const { h, ada } = padCamp({ place, tribe: "Reds", items: { [PIECE]: 2 }, rules: { BubbleDuration: 1, TeleportOthersOnPublicPads: true } });
  const from = pad(h, ada, { x: 64, z: 128 }), to = pad(h, ada, { x: 192, z: 128 });
  const c = h.client(ada)!, { led, teleports } = h.host;
  return { h, ada, c, from, to, led, teleports };
}

test("A led trip needs two safe pads, waits for the charge and walks on", () => {
  const { h, ada, c, from, to, led, teleports } = crossing();
  try {
    stand(h, ada, to);
    expect(h.say(ada, "ee pad safe")[0]).toContain("marked safe");
    stand(h, ada, from);
    expect(led.safeByPad(c, 218, 128)).toBe(false);
    expect(h.say(ada, "ee pad safe")[0]).toContain("marked safe");
    expect(led.safeByPad(c, 218, 128, 1)).toBe(false);
    expect(led.safeByPad(c, 218, 128, 30)).toBe(true);
    put(h, ada, { x: 38, z: 128 });
    const bob = survivor(h, "bob", { tribe: "Reds", at: { x: 39, z: 128 } });
    stand(h, bob, from, 5);
    expect(h.say(ada, "ee go 218 128")[0]).toContain("teleporting");
    expect(led.transport(c)).toBe("teleporting");
    expect(until(h, () => !!teleports.travelling(c.pid), 8)).toBe(true);
    expect([teleports.moved, c.drive]).toEqual([0, -1]);
    expect(until(h, () => !led.has(c), 9)).toBe(true);
    expect([teleports.moved, teleports.bodies]).toEqual([1, 1]);
    expect(pos(h, bob).x).toBeLessThan(80);
    expect(pos(h, ada).x).toBeGreaterThan(216);
    expect(led.pads(c).every(d => !d.ready)).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("A full list reuses the oldest unreachable pad mark and keeps visible marks", () => {
  const { h, ada, c, from, to } = crossing();
  try {
    stand(h, ada, to);
    expect(h.say(ada, "ee pad avoid")[0]).toContain("marked avoid");
    const st = h.host.ee.state(c)!, keep = st.pads![0]!;
    const lost = Array.from({ length: EE_PAD_MARKS - 1 }, (_, i) => ({ ...keep, pid: 100000 + i }));
    st.pads = [keep, ...lost];
    stand(h, ada, from);
    expect(h.say(ada, "ee pad safe")[0]).toContain("marked safe");
    expect(st.pads).toEqual([keep, ...lost.slice(1), { pid: device(h, from).id, team: keep.team, safe: true }]);
  } finally {
    h.host.shutdown();
  }
});

test("A pad marked avoid during charging stops the move and leaves a walk", () => {
  const { h, ada, c, from, to, led, teleports } = crossing();
  try {
    stand(h, ada, to);
    h.say(ada, "ee pad safe");
    stand(h, ada, from);
    h.say(ada, "ee pad safe");
    h.say(ada, "ee auto teleport off");
    expect(led.safeByPad(c, 192, 128)).toBe(false);
    h.say(ada, "ee auto teleport on");
    expect(h.say(ada, "ee go 192 128")[0]).toContain("teleporting");
    expect(until(h, () => !!teleports.travelling(c.pid), 2)).toBe(true);
    h.say(ada, "ee pad avoid");
    h.run(1500);
    expect([teleports.size, teleports.moved, led.transport(c)]).toEqual([0, 0, "walking"]);
    expect(pos(h, ada).x).toBeLessThan(90);
  } finally {
    h.host.shutdown();
  }
});

function publicPads() {
  const trip = crossing(), { h, ada, from, to, led } = trip;
  const bob = survivor(h, "bob", { tribe: "Blues" }), c = h.client(bob)!;
  expect(led.pads(c)).toHaveLength(0);
  stand(h, ada, to, 5);
  expect(useDevice(h, ada, to, ACT_PUBLIC, 1)).toBe(RESULT_OK);
  stand(h, ada, from, 5);
  expect(useDevice(h, ada, from, ACT_PUBLIC, 1)).toBe(RESULT_OK);
  stand(h, bob, to);
  h.say(bob, "ee pad safe");
  stand(h, bob, from);
  return { ...trip, bob, c };
}

test("An accessible public pad still needs a mark and movement cancels", () => {
  const { h, bob, c, to, led, teleports } = publicPads();
  try {
    expect(led.pads(c).find(p => p.pid === device(h, to).id)).toMatchObject({ tribe: false, ready: true, here: false, metres: 128 });
    expect(led.safeByPad(c, 192, 128)).toBe(false);
    h.say(bob, "ee pad safe");
    h.say(bob, "ee go 192 128");
    expect(until(h, () => !!teleports.travelling(c.pid), 2)).toBe(true);
    pilot(h, bob).moveZ = 1;
    h.run(1700);
    expect([led.has(c), teleports.size, teleports.moved]).toEqual([false, 0, 0]);
    expect(pos(h, bob).x).toBeLessThan(90);
  } finally {
    h.host.shutdown();
  }
});

test("Public trips take no bystanders even when the pad offers group travel", () => {
  const { h, ada, bob, teleports } = publicPads();
  try {
    h.say(bob, "ee pad safe");
    h.say(bob, "ee go 192 128");
    expect(until(h, () => !!teleports.moved, 3)).toBe(true);
    expect(teleports.bodies).toBe(1);
    expect(pos(h, bob).x).toBeGreaterThan(178);
    expect(pos(h, ada).x).toBeLessThan(80);
  } finally {
    h.host.shutdown();
  }
});

test("A public pad that goes private mid-charge stops a trusted trip", () => {
  const { h, ada, bob, c, from, led, teleports } = publicPads();
  try {
    h.say(bob, "ee pad safe");
    h.say(bob, "ee go 192 128");
    expect(until(h, () => !!teleports.travelling(c.pid), 2)).toBe(true);
    expect(useDevice(h, ada, from, ACT_PUBLIC, 0)).toBe(RESULT_OK);
    h.run(1600);
    expect(led.pads(c)).toHaveLength(1);
    expect([teleports.moved, led.transport(c)]).toEqual([0, "walking"]);
  } finally {
    h.host.shutdown();
  }
});

test("A loaded trip can take a longer way around a channel to a nearby goal", () => {
  const data = flatMap(4, { seaLevel: -1 }), cols = Math.sqrt(data.heights.length);
  for (let i = 0; i < data.heights.length; i++) {
    const x = (i % cols) * TERRAIN_CELL;
    if (x > 96 && x < 114) data.heights[i] = 24 * 256;
  }
  const { h, ada, c, from, to, led, teleports } = crossing({ map: writeMap(data), at: () => ({ x: 128, z: 128 }) });
  try {
    stand(h, ada, to);
    h.say(ada, "ee pad safe");
    stand(h, ada, from);
    h.say(ada, "ee pad safe");
    expect(led.take(c)).toBe("");
    expect(led.go(c, 124, NaN, 128, { fly: false })).toBe("");
    expect(led.transport(c)).toBe("walking");
    expect(led.go(c, 124, NaN, 128, { fly: false, pad: true })).toBe("");
    expect(led.transport(c)).toBe("teleporting");
    expect(until(h, () => !!teleports.moved, 3)).toBe(true);
    expect(pos(h, ada).x).toBeGreaterThan(178);
  } finally {
    h.host.shutdown();
  }
});

test("Losing the only safe detour never resumes through a remembered threat", () => {
  const { h, ada, c, from, to, led, teleports } = crossing();
  try {
    stand(h, ada, to);
    h.say(ada, "ee pad safe");
    stand(h, ada, from);
    h.say(ada, "ee pad safe");
    h.say(ada, "ee go 64 100");
    h.host.combat.onHarm.emit(record(h, ada), 3, null, 92, 128);
    led.release(c, "new order");
    // A threat on the straight line is walked round, so the pad is not needed: the trip is refused only into its range.
    expect(h.host.care.unsafe(c, 124, 128)).toBe(false);
    expect(h.host.care.unsafe(c, 96, 128)).toBe(true);
    h.say(ada, "ee pad avoid");
    expect(h.say(ada, "ee go 124 128")[0]).not.toContain("teleporting");
    let nearest = Infinity;
    const look = (): boolean => {
      nearest = Math.min(nearest, Math.hypot(pos(h, ada).x - 92, pos(h, ada).z - 128));
      return false;
    };
    until(h, look, 6);
    expect(teleports.moved).toBe(0);
    expect(nearest).toBeGreaterThan(13);
  } finally {
    h.host.shutdown();
  }
});

test("A visible pad without power stays unavailable even to staff", () => {
  const { h, ada } = padCamp({ tribe: "Reds", items: { [PIECE]: 2 }, rules: { TeleportersRequirePower: true } });
  try {
    const c = h.client(ada)!, { led } = h.host;
    expect(h.host.changePermissions(OPERATOR, { op: "grant", group: "Default", permission: "Teleporter.admin.nopower" })).toBe("");
    const from = pad(h, ada, { x: 64, z: 128 }), to = pad(h, ada, { x: 192, z: 128 });
    stand(h, ada, to);
    h.say(ada, "ee pad safe");
    stand(h, ada, from);
    h.say(ada, "ee pad safe");
    expect(led.pads(c).map(d => d.ready)).toEqual([false, false]);
    expect(led.safeByPad(c, 192, 128)).toBe(false);
    expect(h.say(ada, "ee go 192 128")[0]).toContain("walking");
  } finally {
    h.host.shutdown();
  }
});

test("A mounted survivor cannot start a pad route", () => {
  const { h, ada, c, from, to, led, teleports } = crossing();
  try {
    stand(h, ada, to);
    h.say(ada, "ee pad safe");
    stand(h, ada, from);
    h.say(ada, "ee pad safe");
    put(h, ada, { x: 38, z: 128 });
    expect(led.safeByPad(c, 192, 128)).toBe(true);
    ride(h, ada, tame(h, ada, "raptor", { saddled: true }).e);
    expect(led.safeByPad(c, 192, 128)).toBe(false);
    expect(led.take(c)).toContain("riding");
    expect(teleports.begun).toBe(0);
  } finally {
    h.host.shutdown();
  }
});

test("A withdrawn exit on the way to a pad redirects to a trusted backup", () => {
  const { h, ada } = padCamp({ tribe: "Reds", items: { [PIECE]: 3 }, rules: { BubbleDuration: 1 } });
  try {
    const from = pad(h, ada, { x: 64, z: 128 }), to = pad(h, ada, { x: 192, z: 128 });
    const backup = pad(h, ada, { x: 150, z: 128 });
    for (const ref of [backup, to, from]) {
      stand(h, ada, ref);
      h.say(ada, "ee pad safe");
    }
    put(h, ada, { x: 32, z: 128 });
    expect(h.say(ada, "ee go 218 128")[0]).toContain("teleporting");
    h.say(ada, "ee pads");
    expect(h.say(ada, "ee pad " + device(h, to).id + " avoid")[0]).toContain("marked avoid");
    expect(until(h, () => !!h.host.teleports.moved, 9)).toBe(true);
    expect(Math.abs(pos(h, ada).x - 150)).toBeLessThan(13);
    expect(device(h, to).readyAt).toBe(0);
  } finally {
    h.host.shutdown();
  }
});
