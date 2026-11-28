// Cast's people who ride: a rider gets on an animal of its scene, rides it to a spot and gets off; the animal stays
// nobody's to ride, tame, claim or open, ridden or not; a rider shot off leaves it to its temper; a mounted officer holds
// fire as one on foot does and its aim takes its mount's speed; and the courier talks from the saddle and on foot.

import { expect, test } from "bun:test";
import { castBeast } from "../../server/cast/mark.ts";
import type { CastBodies } from "../../server/cast/stage.ts";
import { validateCatalogue, type Role, type Scene, type Step } from "../../shared/cast/catalogue.ts";
import type { Story } from "../../shared/cast/state.ts";
import { CMD_OPEN, RESULT_NOT_YOURS } from "../../shared/net/protocol.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { dryWorld } from "../../tools/cast/dry.ts";
import { flatMap } from "../fixtures/map.ts";
import * as kit from "../kit/kit.ts";

const CHUNKS = 8, MIDDLE = { x: 256, z: 256 };

function server(cast: Record<string, unknown> = {}) {
  const { h, ada } = kit.camp({ place: { map: writeMap(flatMap(CHUNKS)), at: () => MIDDLE }, host: { cast: { hostility: 1, model: "", activity: 0, prey: false, ...cast }, wakeRadius: 1 }, god: true, items: { "core:berry": 20, "core:ingot": 4 } });
  h.run(1000);
  const ch = h.host.cast, records = h.host.records, ents = h.world.ents;
  const bodies = (ch.stage as unknown as { bodies: CastBodies }).bodies;
  const play = (sc: Scene, at: { x: number; z: number }): Story => {
    ch.cast.scenes.set(sc.id, sc);
    const s = ch.cast.play(sc.id, at, { now: true })!;
    h.run(200);
    return s;
  };
  const pidOf = (s: Story, role: string) => s.parts.find((p) => p.role === role)!.pid!;
  const ent = (pid: number) => records.entOf.get(pid) ?? -1;
  /** The pid of the animal a body sits on, or -1. */
  const on = (pid: number) => bodies.mount!.on(pid);
  return { h, ada, ch, records, ents, bodies, play, pidOf, ent, on };
}

const RIDER: Role = { role: "rider", archetypes: ["cast:pedestrian"], count: [1, 1] };
const STEED: Role = { role: "steed", archetypes: [], creature: { species: ["core:raptor"], level: [10, 10], owner: "rider", name: "Comet" }, count: [1, 1] };
const STEED_STEPS: Step[] = [{ do: "follow", whom: { role: "rider" }, keep: 2, until: [600, 600] }, { do: "leave" }];

function scene(id: string, rider: Step[], more: Partial<Scene> = {}): Scene {
  return {
    id, name: id, about: "", roles: [RIDER, STEED], place: { tags: ["plaza"] }, script: { rider, steed: STEED_STEPS }, tags: ["calm"],
    needs: ["walk", "follow", "creature", "mount"], weight: 0, cooldown: 0, most: 900, props: { rider: { "core:saddle_raptor": 1 } }, ...more,
  };
}

test("a mount step names a creature role, and the rider brings a saddle", () => {
  const known = dryWorld().known;
  const bad = { ...scene("test:bad", [{ do: "mount", on: "rider" }, { do: "leave" }]), props: undefined };
  const out = validateCatalogue({ ...CAST_CATALOGUE, scenes: [bad, scene("test:good", [{ do: "mount", on: "steed" }, { do: "dismount" }, { do: "leave" }])] }, known);
  expect(out.filter((l) => l.includes("test:"))).toEqual(["scene test:bad: role rider: mount: gets on rider, which is not a creature role of the scene"]);
  const bare = { ...scene("test:bare", [{ do: "mount", on: "steed" }, { do: "leave" }]), props: undefined };
  expect(validateCatalogue({ ...CAST_CATALOGUE, scenes: [bare] }, known).filter((l) => l.includes("test:"))).toEqual(["scene test:bare: role rider: mount: nothing gives role rider a saddle for steed: a prop or its archetypes' items"]);
});

test("a Cast rider saddles its scene's raptor, rides it to a spot and gets off", () => {
  const t = server();
  // In the place's own region, where a step looks for its spots.
  const spot = { x: MIDDLE.x + 50, z: MIDDLE.z + 36 };
  t.ch.cast.spots.add({ ...spot, tags: ["bench"], cap: 4 });
  const s = t.play(scene("test:ride", [{ do: "mount", on: "steed" }, { do: "goto", to: { spot: "bench" }, pace: "run" }, { do: "dismount" }, { do: "wait", s: [100, 100] }, { do: "leave" }]), { x: MIDDLE.x + 10, z: MIDDLE.z + 6 });
  const rider = t.pidOf(s, "rider"), steed = t.pidOf(s, "steed"), horse = t.records.byPid.get(steed)!;
  expect(kit.until(t.h, () => t.on(rider) === steed, 20)).toBe(true);
  // The saddle came out of the rider's props and is worn now; the rider is still, stepped by nothing but its seat.
  expect(horse.saddle).toBe(t.h.reg.index.get("core:saddle_raptor")!);
  expect(t.ents.seat[t.ent(rider)]).toBe(t.ent(steed) + 1);
  expect(t.ents.driven[t.ent(rider)]).toBe(3);
  let fastest = 0;
  const off = () => {
    fastest = Math.max(fastest, t.bodies.gun!.mark({ pid: rider })!.speed);
    return t.on(rider) < 0 && t.ents.seat[t.ent(rider)] === 0;
  };
  expect(kit.until(t.h, off, 40)).toBe(true);
  // It ran there on the raptor: the rider moved at the raptor's pace, and got off by the bench.
  expect(fastest).toBeGreaterThan(4);
  const at = t.bodies.at(rider)!;
  expect(Math.hypot(at.x - spot.x, at.z - spot.z)).toBeLessThan(5);
  expect(t.ents.driven[t.ent(rider)]).toBe(0);
  t.h.run(500);
  expect(t.ch.stage.doing(rider)?.step).toBe("wait");
  t.h.run(3000);
  // Off its back, the raptor goes back to its own steps: at its rider's heel.
  expect(Math.hypot(t.bodies.at(steed)!.x - at.x, t.bodies.at(steed)!.z - at.z)).toBeLessThan(5);
  expect(t.h.host.items.audit()).toEqual([]);
});

test("a Cast mount is nobody's to ride, tame, claim or open, ridden or not", () => {
  const t = server();
  const s = t.play(scene("test:guards", [{ do: "mount", on: "steed" }, { do: "wait", s: [20, 20] }, { do: "dismount" }, { do: "wait", s: [100, 100] }, { do: "leave" }]), { x: MIDDLE.x + 4, z: MIDDLE.z + 2 });
  const rider = t.pidOf(s, "rider"), steed = t.pidOf(s, "steed"), rec = t.records.byPid.get(steed)!;
  const c = t.h.client(t.ada)!, me = kit.record(t.h, t.ada);
  const guarded = () => {
    const e = t.ent(steed);
    expect([castBeast(rec), rec.team, rec.tame]).toEqual([true, 0, null]);
    expect(t.h.host.riding.mount(c, e)).toBe(RESULT_NOT_YOURS);
    t.h.host.taming.out(rec, true);
    expect(t.h.host.taming.give(rec, me, 1, "forced")).toBe(false);
    expect(t.h.host.breeding.unclaimed(rec)).toBe(false);
    expect(kit.send(t.h, t.ada, CMD_OPEN, (w) => w.u32(e))).toBe(RESULT_NOT_YOURS);
    expect([rec.team, c.open, t.h.world.ents.seat[c.ent]]).toEqual([0, 0, 0]);
  };
  expect(kit.until(t.h, () => t.on(rider) === steed, 20)).toBe(true);
  guarded();
  // Off its back, saddled still, it is no more anyone's.
  expect(kit.until(t.h, () => t.on(rider) < 0 && t.ents.seat[t.ent(rider)] === 0, 40)).toBe(true);
  expect(rec.saddle).not.toBe(0);
  guarded();
});

test("a rider shot off leaves its raptor to its temper, and its saddle burns with it", () => {
  const t = server();
  const s = t.play(scene("test:shot", [{ do: "mount", on: "steed" }, { do: "wait", s: [100, 100] }, { do: "leave" }]), { x: MIDDLE.x + 8, z: MIDDLE.z + 2 });
  const rider = t.pidOf(s, "rider"), steed = t.pidOf(s, "steed"), rec = t.records.byPid.get(steed)!;
  expect(kit.until(t.h, () => t.on(rider) === steed, 20)).toBe(true);
  const c = t.h.client(t.ada)!, me = kit.record(t.h, t.ada);
  t.h.host.survival.hurt(t.records.byPid.get(rider)!, 1e6, me.pid);
  t.h.run(1500);
  // With nobody of its owner's role left it runs, nobody's still: no player takes it.
  expect(t.ch.stage.doing(steed)?.step).toBe("running from trouble");
  expect([rec.team, rec.tame, t.h.host.riding.mount(c, t.ent(steed))]).toEqual([0, null, RESULT_NOT_YOURS]);
  // Killed, it leaves no saddle for anyone.
  t.h.host.survival.hurt(rec, 1e6, me.pid);
  t.h.run(500);
  expect(rec.saddle).toBe(0);
  expect(t.h.host.items.audit()).toEqual([]);
});

test("a mounted officer holds fire as on foot: never at hostility 0, never past a survivor in the line", () => {
  const shots = (hostility: number, inLine: boolean) => {
    const t = server({ hostility });
    const mark = { x: MIDDLE.x + 30, z: MIDDLE.z };
    const officer: Role = { role: "rider", archetypes: ["cast:cop"], count: [1, 1] };
    const s = t.play({ ...scene("test:fire", [{ do: "mount", on: "steed" }, { do: "hold", item: "core:pistol" }, { do: "shoot", target: "place", s: [12, 12] }, { do: "wait", s: [100, 100] }, { do: "leave" }]), roles: [officer, STEED], needs: ["walk", "follow", "creature", "mount", "weapon", "shoot"] }, mark);
    const rider = t.pidOf(s, "rider");
    expect(kit.until(t.h, () => t.on(rider) >= 0, 20)).toBe(true);
    // The officer is set 15 m off its mark; a survivor stands in the line or well off it.
    const steed = t.ent(t.on(rider));
    t.ents.setPosition(steed, mark.x - 15, t.ents.y[steed]!, mark.z);
    kit.put(t.h, t.ada, inLine ? { x: mark.x - 7, z: mark.z } : { x: mark.x - 12, z: mark.z + 14 });
    let n = 0, seated = true;
    const fire = t.ch.shots!;
    t.ch.shots = (e, ...rest) => {
      n++;
      seated &&= t.ents.seat[e] !== 0;
      fire(e, ...rest);
    };
    t.h.run(10_000);
    return { n, seated };
  };
  expect(shots(0, false).n).toBe(0);
  expect(shots(1, true).n).toBe(0);
  const fired = shots(1, false);
  expect(fired.n).toBeGreaterThan(0);
  expect(fired.seated).toBe(true);
});

test("each of the library's riders gets on its trike or raptor", () => {
  for (const [id, role, animal] of [["riders:mounted_patrol", "officer", "trike"], ["riders:rancher_roundup", "rancher", "raptor"], ["riders:race_jockey", "jockey", "pip"]] as const) {
    const t = server();
    const s = t.ch.cast.play(id, { x: MIDDLE.x + 20, z: MIDDLE.z + 10 }, { now: true })!;
    t.h.run(200);
    const rider = t.pidOf(s, role), steed = t.pidOf(s, animal);
    expect([id, kit.until(t.h, () => t.on(rider) === steed, 25)]).toEqual([id, true]);
    t.h.host.shutdown();
  }
});

test("the courier talks from the saddle and on foot", () => {
  const t = server();
  const s = t.ch.cast.play("riders:raptor_courier", { x: MIDDLE.x + 24, z: MIDDLE.z + 10 }, { now: true })!;
  t.h.run(200);
  const courier = t.pidOf(s, "courier"), dash = t.pidOf(s, "dash"), c = t.h.client(t.ada)!;
  const near = () => Math.hypot(t.bodies.at(courier)!.x - kit.pos(t.h, t.ada).x, t.bodies.at(courier)!.z - kit.pos(t.h, t.ada).z) < 4.5;
  expect(kit.until(t.h, () => t.on(courier) === dash, 20)).toBe(true);
  // From the saddle, as she rides by: the talk opens on the rider, and the answers are hers.
  kit.put(t.h, t.ada, { x: t.bodies.at(courier)!.x - 3, z: t.bodies.at(courier)!.z });
  expect(t.on(courier)).toBe(dash);
  expect(t.ch.use(c, t.ent(courier))).toBe(0);
  const panel = t.ch.talk.panel(t.ada.name);
  expect(panel?.options.map((o) => o.label)).toContain("What's in the parcel? (1 ingot)");
  t.ch.talk.close(t.ada.name);
  // On foot at the door, the same: the parcel's secret for an ingot.
  expect(kit.until(t.h, () => t.on(courier) < 0 && t.ents.seat[t.ent(courier)] === 0, 60)).toBe(true);
  kit.put(t.h, t.ada, { x: t.bodies.at(courier)!.x - 3, z: t.bodies.at(courier)!.z });
  expect(near()).toBe(true);
  expect(t.ch.use(c, t.ent(courier))).toBe(0);
  const serial = t.ch.talk.panel(t.ada.name)!.serial;
  expect(t.ch.talk.pick(t.ada.name, serial, 0).code).toBe(0);
  expect([s.beat, kit.count(t.h, t.ada, "core:ingot")]).toEqual(["peeked", 3]);
  expect(t.h.host.items.audit()).toEqual([]);
});
