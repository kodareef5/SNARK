// Cast's pilots in the real server: a helicopter comes in unseen, takes off, flies over everything, lands within a few
// metres of its place and leaves unseen; two fly at once; it never sets down on a survivor; a pilot shot in the air leaves
// it to come down unpowered; and the sightseeing flight takes a survivor's fare and carries them round the bay.

import { expect, test } from "bun:test";
import type { Body } from "../../server/cast/verbs/api.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import type { Scene, Step } from "../../shared/cast/catalogue.ts";
import type { CastSettings, Story } from "../../shared/cast/state.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { vehiclePoint } from "../../shared/sim/vehicle-frame.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { COAST, coastMap } from "../fixtures/coast.ts";
import { Harness } from "../fixtures/net.ts";

function coast(cast: Partial<CastSettings> = {}) {
  const h = new Harness({ entityRadius: 1 }, 5, 30, { dev: true, cast: { hostility: 1, model: "", activity: 0, prey: false, ...cast }, wakeRadius: 1, map: writeMap(coastMap()) });
  const ana = h.join("Ana");
  h.run(1500);
  h.say(ana, "enablecheats");
  const ch = h.host.cast, ents = h.world.ents;
  ch.stage.logging = true;
  const ent = (pid: number) => h.host.records.entOf.get(pid) ?? -1;
  const at = (pid: number) => {
    const e = ent(pid);
    return e < 0 ? null : { x: ents.x[e]!, y: ents.y[e]!, z: ents.z[e]!, grounded: (ents.flags[e]! & F_GROUNDED) !== 0, speed: Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!) };
  };
  const bodies = (ch.stage as unknown as { byPid: Map<number, Body> }).byPid;
  const body = (s: Story, role: string) => [...bodies.values()].find((b) => b.part?.role === role && b.storyId === s.id);
  const client = h.server.clients.find((c) => c?.name === "Ana")!;
  return { h, ana, ch, ents, ent, at, body, client };
}

/** A pilot who flies to its place and lands there, stays a while at the controls, and flies off. */
function landing(ch: ReturnType<typeof coast>["ch"], id: string, then: Step[] = [{ do: "wait", s: [6, 6] }]): void {
  const sc: Scene = {
    id, name: id, about: "", roles: [{ role: "pilot", archetypes: ["cast:pilot"], count: [1, 1] }], place: { tags: ["park"] },
    script: { pilot: [{ do: "fly", to: "place", land: true, stay: true }, ...then, { do: "leave", pace: "drive" }] },
    tags: ["calm", "vehicle"], needs: ["fly"], weight: 0, cooldown: 0, most: 900, vehicles: ["core:helicopter"],
  };
  ch.cast.scenes.set(id, sc);
}

test("a helicopter comes in unseen, takes off, lands within a few metres of its place, and leaves unseen", () => {
  const { h, ch, at, body } = coast();
  landing(ch, "test:landing");
  const place = { x: 120, z: 380 };
  const s = ch.cast.play("test:landing", place)!;
  let car = -1, startY = NaN, highest = -Infinity, down: { x: number; z: number } | null = null;
  for (let t = 0; t < 240 && !down; t++) {
    h.run(1000);
    const b = body(s, "pilot");
    if (!b || b.car < 0) continue;
    car = b.car;
    const p = at(car)!;
    if (Number.isNaN(startY)) startY = p.y;
    highest = Math.max(highest, p.y);
    if (p.grounded && highest > startY + 20 && Math.hypot(p.x - s.x, p.z - s.z) < 30) down = p;
  }
  expect(ch.stage.counts.flights).toBe(1);
  // It rose from the ground where it came in, well up over everything, and set down by its place.
  expect(startY).toBeLessThan(COAST.land + 1);
  expect(highest).toBeGreaterThan(COAST.land + 30);
  expect(Math.hypot(down!.x - s.x, down!.z - s.z)).toBeLessThan(4);
  for (let t = 0; t < 240 && h.host.records.byPid.has(car); t++) h.run(1000);
  expect(h.host.records.byPid.has(car)).toBe(false);
  expect(ch.stage.log.filter((l) => l.what === "in").length).toBe(1);
  expect(ch.stage.log.filter((l) => l.what === "out").length).toBe(1);
  expect(ch.stage.log.filter((l) => l.seen)).toEqual([]);
  h.host.shutdown();
});

test("two pilots fly at once, each to its own place", () => {
  const { h, ch, at, body } = coast();
  landing(ch, "test:landing", [{ do: "wait", s: [60, 60] }]);
  const a = ch.cast.play("test:landing", { x: 120, z: 380 })!, b = ch.cast.play("test:landing", { x: 60, z: 240 })!;
  let both = false;
  for (let t = 0; t < 240 && ch.stage.counts.landed < 2; t++) {
    h.run(1000);
    const pa = body(a, "pilot"), pb = body(b, "pilot");
    const ya = pa && pa.car >= 0 ? at(pa.car) : null, yb = pb && pb.car >= 0 ? at(pb.car) : null;
    if (ya && yb && !ya.grounded && !yb.grounded) both = true;
  }
  expect(both).toBe(true);
  expect(ch.stage.counts.landed).toBeGreaterThanOrEqual(2);
  for (const s of [a, b]) {
    const heli = at(body(s, "pilot")!.car)!;
    expect(Math.hypot(heli.x - s.x, heli.z - s.z)).toBeLessThan(4);
  }
  h.host.shutdown();
});

test("a helicopter never sets down on a survivor: it comes down clear of one standing on its place", () => {
  const { h, ana, ch, at, body, client } = coast();
  landing(ch, "test:landing", [{ do: "wait", s: [30, 30] }]);
  const place = { x: client.body.x + 10, z: client.body.z };
  h.say(ana, `tp ${place.x} ${place.z}`);
  h.run(500);
  const s = ch.cast.play("test:landing", place)!;
  let down: { x: number; z: number } | null = null;
  for (let t = 0; t < 240 && !down; t++) {
    h.run(1000);
    const b = body(s, "pilot");
    const p = b && b.car >= 0 ? at(b.car) : null;
    if (p?.grounded && ch.stage.counts.landed > 0) down = p;
  }
  expect(down).not.toBeNull();
  expect(Math.hypot(down!.x - client.body.x, down!.z - client.body.z)).toBeGreaterThan(9);
  h.host.shutdown();
});

test("a pilot shot dead in the air leaves the helicopter to come down unpowered, where it stays while seen", () => {
  const { h, ch, at, body } = coast();
  landing(ch, "test:hover");
  const sc = ch.cast.scenes.get("test:hover")!;
  sc.script = { pilot: [{ do: "fly", to: "place", hover: [300, 300] }, { do: "leave", pace: "drive" }] };
  const s = ch.cast.play("test:hover", { x: 120, z: 380 })!;
  let b: Body | undefined;
  for (let t = 0; t < 200; t++) {
    h.run(1000);
    b = body(s, "pilot");
    const p = b && b.car >= 0 ? at(b.car) : null;
    if (p && p.y > COAST.land + 15 && Math.hypot(p.x - 120, p.z - 380) < 10) break;
  }
  const car = b!.car, high = at(car)!;
  expect(high.y).toBeGreaterThan(COAST.land + 15);
  h.host.survival.hurt(h.host.records.byPid.get(b!.pid)!, 1e9, 0);
  h.run(3000);
  const falling = at(car)!;
  expect(falling.y).toBeLessThan(high.y);
  for (let t = 0; t < 60 && !at(car)!.grounded; t++) h.run(1000);
  const down = at(car)!;
  expect(down.grounded).toBe(true);
  expect(down.y).toBeLessThan(COAST.land + 1);
  // Left for whoever finds it: still there while Ana can see it.
  h.run(5000);
  expect(h.host.records.byPid.has(car)).toBe(true);
  h.host.shutdown();
});

test("the sightseeing flight takes the fare, carries the survivor round the bay and sets them down", () => {
  const { h, ana, ch, ents, ent, at, body, client } = coast();
  const me = h.host.records.byPid.get(client.pid)!, ingot = h.reg.index.get("core:ingot")!;
  h.host.items.mint(me, ingot, 5);
  const beach = { x: 180, z: 330 };
  const s = ch.cast.play("vessels:sightseeing_flight", beach)!;
  let pilot: Body | undefined;
  for (let t = 0; t < 240; t++) {
    h.run(1000);
    pilot = body(s, "pilot");
    if (pilot && pilot.car >= 0 && !h.host.urban.seatedNpc(ent(pilot.pid)) && !h.host.urban.boardingNpc(ent(pilot.pid))) break;
  }
  expect(s.beat).toBe("touchdown");
  const p = at(pilot!.pid)!;
  h.say(ana, `tp ${p.x + 1.5} ${p.z}`);
  h.run(1000);
  expect(ch.talk.use({ name: "Ana", x: client.body.x, z: client.body.z }, pilot!.pid)).toBe("");
  const panel = ch.talk.panel("Ana")!;
  expect(ch.talk.pick("Ana", panel.serial, 0).code).toBe(RESULT_OK);
  expect(h.host.items.inv(me).total(ingot)).toBe(3);
  expect(s.beat).toBe("boarding");
  // The pilot back at the controls, Ana climbs in at the front passenger's door.
  for (let t = 0; t < 30 && !h.host.urban.seatedNpc(ent(pilot!.pid)); t++) h.run(1000);
  const heli = ent(pilot!.car), def = h.reg.vehicle[ents.kind[heli]!]!, seat = def.seats.find((x) => x.id === "front")!;
  const door = [0, 0, 0], v = ents.vrow[heli]!;
  vehiclePoint({ x: ents.x[heli]!, y: ents.y[heli]!, z: ents.z[heli]!, yaw: 0, pitch: 0, roll: 0, qx: ents.vehicleQx[v]!, qy: ents.vehicleQy[v]!, qz: ents.vehicleQz[v]!, qw: ents.vehicleQw[v]! }, seat.entry, door);
  h.say(ana, `tp ${door[0]} ${door[2]}`);
  h.run(1000);
  expect(h.host.urban.mount(client, heli)).toBe(RESULT_OK);
  let highest = -Infinity;
  for (let t = 0; t < 200 && s.phase !== "done"; t++) {
    h.run(1000);
    highest = Math.max(highest, ents.y[client.ent]!);
  }
  expect(highest).toBeGreaterThan(COAST.land + 25);
  // Set down where it began, Ana still in her seat until she gets out.
  const end = at(pilot!.car)!;
  expect(end.grounded).toBe(true);
  expect(Math.hypot(end.x - beach.x, end.z - beach.z)).toBeLessThan(30);
  expect(ents.seat[client.ent]).toBe(heli + 1);
  h.host.shutdown();
});

test("a beast going for someone on a beach calls the rescue helicopter, which comes and sets down", () => {
  const { h, ch } = coast();
  const sand = { x: 180, z: 360 };
  ch.stage.incident(sand.x, sand.z, "beast", null);
  const s = [...ch.cast.stories.values()].find((x) => x.scene === "vessels:rescue_call")!;
  expect(s).toBeDefined();
  for (let t = 0; t < 240 && ch.stage.counts.landed === 0; t++) h.run(1000);
  expect(ch.stage.counts.flights).toBe(1);
  expect(ch.stage.counts.landed).toBe(1);
  h.host.shutdown();
});
