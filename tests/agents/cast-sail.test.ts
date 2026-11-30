// Cast's people at sea in the real server: a route over the water goes round a headland and never over land; a fisherman
// brings his boat in from out of sight to the quay, steps ashore and later takes it back out unseen; a police launch
// pulls a jet ski over; and no more vehicles than CastVehiclesMost come into one survivor's view.

import { expect, test } from "bun:test";
import { seaRoute, type PassLeg } from "../../server/cast/drive.ts";
import type { Body } from "../../server/cast/verbs/api.ts";
import type { CastSettings, Story } from "../../shared/cast/state.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { COAST, coastGround, coastMap } from "../fixtures/coast.ts";
import { Harness } from "../fixtures/net.ts";

/** The coast with Ana on the land by the quay; Cast on, but filling nothing by itself. */
function coast(cast: Partial<CastSettings> = {}) {
  const h = new Harness({ entityRadius: 1 }, 5, 30, { dev: true, cast: { hostility: 1, model: "", activity: 0, prey: false, ...cast }, wakeRadius: 1, map: writeMap(coastMap()) });
  const ana = h.join("Ana");
  h.run(1500);
  const ch = h.host.cast;
  ch.stage.logging = true;
  const ent = (pid: number) => h.host.records.entOf.get(pid) ?? -1;
  const at = (pid: number) => {
    const e = ent(pid);
    return e < 0 ? null : { x: h.world.ents.x[e]!, y: h.world.ents.y[e]!, z: h.world.ents.z[e]! };
  };
  const bodies = (ch.stage as unknown as { byPid: Map<number, Body> }).byPid;
  const body = (s: Story, role: string) => [...bodies.values()].find((b) => b.part?.role === role && b.storyId === s.id);
  return { h, ana, ch, ent, at, body };
}

/** Metres of water over the coast's bed at (x, z). */
const depth = (x: number, z: number) => -coastGround(x, z);

test("a boat's route from south of the headland to the quay goes round its tip over water", () => {
  const { h, ch } = coast();
  const r = seaRoute(ch.cast.world, 300, 120, COAST.quay.x, COAST.quay.z)!;
  expect(r).not.toBeNull();
  // Every leg over water a boat floats in, the last few metres by the quay wall among them.
  for (let k = 1; k < r.x.length; k++) {
    for (let f = 0; f <= 1; f += 0.25) {
      const x = r.x[k - 1]! + (r.x[k]! - r.x[k - 1]!) * f, z = r.z[k - 1]! + (r.z[k]! - r.z[k - 1]!) * f;
      expect([Math.round(x), Math.round(z), depth(x, z) > 0.8]).toEqual([Math.round(x), Math.round(z), true]);
    }
  }
  expect(Math.max(...r.x)).toBeGreaterThan(COAST.headland.tip);
  expect(Math.hypot(r.x.at(-1)! - COAST.quay.x, r.z.at(-1)! - COAST.quay.z)).toBeLessThan(10);
  h.host.shutdown();
});

test("a fisherman's boat comes in unseen, along water to the quay, he steps ashore, and it leaves unseen", () => {
  const { h, ch, at, body } = coast();
  const s = ch.cast.play("vessels:fisherman_catch", COAST.quay)!;
  expect(s).not.toBeNull();
  let car = -1, shallowest = Infinity, ashore = false, sold = 0;
  for (let t = 0; t < 180 && !ashore; t++) {
    h.run(1000);
    sold = ch.stage.counts.boats;
    const b = body(s, "fisherman");
    if (!b) continue;
    if (b.car >= 0) car = b.car;
    const boat = car >= 0 ? at(car) : null;
    if (boat) shallowest = Math.min(shallowest, depth(boat.x, boat.z));
    const me = at(b.pid);
    ashore = !!me && !h.host.urban.seatedNpc(h.host.records.entOf.get(b.pid)!) && h.world.hf.heightAt(me.x, me.z) > 0.3 && Math.hypot(me.x - COAST.quay.x, me.z - COAST.quay.z) < 12;  }
  expect(sold).toBe(1);
  expect(ashore).toBe(true);
  // The boat was never over land: there was always water under it.
  expect(shallowest).toBeGreaterThan(0.5);
  // Shoved, he casts off: back aboard and out of sight with his boat.
  ch.stage.signal(s, "harassed", "Ana");
  for (let t = 0; t < 240 && h.host.records.byPid.has(car); t++) h.run(1000);
  expect(h.host.records.byPid.has(car)).toBe(false);
  const log = ch.stage.log;
  expect(log.filter((l) => l.what === "in").length).toBe(1);
  expect(log.filter((l) => l.what === "out").length).toBe(1);
  expect(log.filter((l) => l.seen)).toEqual([]);
  h.host.shutdown();
});

test("a police launch comes alongside a jet ski at sea, and both go their ways", () => {
  const { h, ch, at, body } = coast();
  const spot = { x: 230, z: 380 };
  const s = ch.cast.play("vessels:jet_ski_check", spot)!;
  let closest = Infinity, said = 0;
  const lines: string[] = [];
  const say = h.host.chat.npcSay.bind(h.host.chat);
  h.host.chat.npcSay = (n, px, py, pz, t, r) => (lines.push(t), say(n, px, py, pz, t, r));
  for (let t = 0; t < 200 && s.phase !== "done"; t++) {
    h.run(1000);
    const rider = body(s, "rider"), cop = body(s, "officer");
    const a = rider && rider.car >= 0 ? at(rider.car) : null, b = cop && cop.car >= 0 ? at(cop.car) : null;
    if (a && b) closest = Math.min(closest, Math.hypot(a.x - b.x, a.z - b.z));
    said = lines.length;  }
  expect(ch.stage.counts.boats).toBe(2);
  // Alongside, a boat's length or so off, and never on top of it.
  expect(closest).toBeLessThan(20);
  expect(closest).toBeGreaterThan(2);
  expect(said).toBeGreaterThan(1);
  for (let t = 0; t < 200 && ch.stage.count > 0; t++) h.run(1000);
  expect(ch.stage.count).toBe(0);
  expect(ch.stage.log.filter((l) => l.seen)).toEqual([]);
  h.host.shutdown();
});

test("no more than CastVehiclesMost of Cast's vehicles come into a survivor's view; the rest wait unseen", () => {
  const { h, ch } = coast({ vehiclesMost: 2 });
  const ana = h.server.clients.find((c) => c?.name === "Ana")!;
  // Three stories in Ana's view, which would bring five vehicles.
  ch.cast.play("vessels:jet_ski_check", { x: 215, z: ana.body.z });
  ch.cast.play("vessels:jet_ski_check", { x: 215, z: ana.body.z + 60 });
  ch.cast.play("vessels:fisherman_catch", COAST.quay);
  let most = 0;
  for (let t = 0; t < 60; t++) {
    h.run(1000);
    most = Math.max(most, ch.stage.vehiclesNear(ana.body.x, ana.body.z, 150));
  }
  expect(most).toBe(2);
  expect(ch.stage.counts.capped).toBeGreaterThan(0);
  // Each counts as a body toward CastMaxBodies too.
  expect(ch.stage.vehicles).toBeGreaterThan(0);
  expect(ch.cast.bodies()).toBeGreaterThanOrEqual(ch.stage.count + ch.stage.vehicles);
  h.host.shutdown();
});

test("a boat takes safe water around a defended crossing", () => {
  const { h, ch } = coast();
  const block: PassLeg = (ax, az, bx, bz) => {
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((350 - ax) * dx + (355 - az) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(ax + dx * t - 350, az + dz * t - 355) >= 30;
  };
  const r = seaRoute(ch.cast.world, 350, 295, 350, 450, block);
  expect(r).not.toBeNull();
  let ax = 350, az = 295;
  for (let k = 0; k < r!.x.length; k++) {
    const bx = r!.x[k]!, bz = r!.z[k]!;
    expect(block(ax, az, bx, bz)).toBe(true);
    ax = bx;
    az = bz;
  }
  expect(seaRoute(ch.cast.world, 350, 295, 350, 355, block)).toBeNull();
  h.host.shutdown();
});
