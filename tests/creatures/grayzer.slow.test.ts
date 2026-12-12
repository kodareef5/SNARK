import "../../client/core/render/collector.ts";
import { expect } from "bun:test";
import { test } from "../fixtures/needs-art.ts";
import { COMPACT } from "../../content/vehicles/compact.ts";
import { STRUCT_UNITS as U } from "../../shared/coords.ts";
import { DECK_COST, DECK_TOP, DRIVE_BACK, DRIVE_RUN } from "../../shared/grayzer.ts";
import { writeJoin, writeRest } from "../../shared/net/place.ts";
import { CMD_PLACE, RESULT_OK } from "../../shared/net/protocol.ts";
import { BTN_CROUCH, BTN_MOD, BTN_PRONE, BTN_USE } from "../../shared/sim/character.ts";
import { createVehicle, stepVehicle } from "../../shared/sim/vehicle-chassis.ts";
import { poseOf } from "../../shared/world/lattice/frames.ts";
import { castWorld, HIT_NODE, HIT_STRUCTURE, rayHit } from "../../shared/world/ray.ts";
import { StaticVehicleWorld } from "../../shared/world/vehicle.ts";
import { vehicleSurfaceAt } from "../../shared/world/vehicle-surface.ts";
import { takeInHand, wood, WOOD_SPAWN } from "../fixtures/gather.ts";
import { keyOf } from "../fixtures/house.ts";
import { camp, id, look, pilot, press, restart, ride, screen, survivor, tame, tap, type CampOptions } from "../kit/kit.ts";

function garage(options: CampOptions = {}) {
  const { h, ada, me } = camp({ tribe: "Survey", place: { map: wood([]), at: () => WOOD_SPAWN }, ...options });
  const { rec, e } = tame(h, ada, "grayzer");
  ride(h, ada, e);
  const p = pilot(h, ada);
  const { structs } = h.world;
  h.world.ents.yaw[e] = p.yaw = 0;
  h.run(600);
  h.host.items.mint(rec, id("piece_foundation_metal"), DECK_COST);
  press(h, ada, BTN_CROUCH);
  h.run(1200);
  const f = [...structs.frames.carried][0]!;
  expect(f.live).toBe(DECK_COST);
  function fit(part: string, i: number, j: number, level: number, turn = 0) {
    const kind = id(part), [k0, k1] = keyOf(part, i, j, level, turn);
    const pt = { x: 0, y: 0, z: 0, yaw: 0, tw: 0 };
    poseOf(f, k0, k1, h.reg.forms, kind, pt);
    expect(h.host.build.limits.words(kind, pt.x / U, pt.y / U, pt.z / U, f, rec.team)).toBeFalsy();
    const support = h.host.build.support.stabilityAt(kind, f.gid, k0, k1);
    expect(support).toBeGreaterThanOrEqual(h.reg.forms.def[kind]!.need ?? 0);
    const ref = structs.place(kind, f.gid, k0, k1, rec.team, h.reg.maxHp[kind]!);
    expect(ref).toBeGreaterThanOrEqual(0);
    return ref;
  }
  return { h, ada, me, rec, e, p, structs, f, fit };
}

test("a compact drives up the continuous two-lane ramp and parks on deck", () => {
  const { h, ada, structs, f } = garage();
  press(h, ada, BTN_PRONE);
  h.run(1200);
  const ramp = [...structs.deck.of(f.gid).keys()][0]!;
  const ground = f.oy / U - DECK_TOP;
  for (const world of [h.world, ada.world!]) {
    for (const lane of [-2.6, -1.5, 0, 1.5, 2.6]) {
      for (let n = 1; n < 84; n++) {
        const u = n / 84;
        const z = f.oz / U - DRIVE_BACK + (.5 - u) * DRIVE_RUN;
        const hit = castWorld(world, f.ox / U + lane, ground + 12, z, 0, -1, 0, 14);
        expect(hit).toBe(HIT_STRUCTURE);
        expect(rayHit.ref).toBe(ramp);
        expect(vehicleSurfaceAt(world, hit, rayHit.ref).id).toBe("grayzer_tread");
        expect(rayHit.t).toBeCloseTo(12 - DECK_TOP * (1 - u), 2);
      }
    }
  }

  const car = createVehicle(COMPACT, f.ox / U - 1.5, ground, f.oz / U - 49);
  const road = new StaticVehicleWorld(h.world);
  for (let i = 0; i < 360; i++) {
    const stop = car.z >= f.oz / U - 8;
    stepVehicle(car, { throttle: !stop && car.vz < 6 ? 1 : 0, steer: 0, brake: stop ? 1 : 0, handbrake: stop }, COMPACT, road);
  }
  expect(car.z - f.oz / U).toBeGreaterThan(-8);
  expect(car.z - f.oz / U).toBeLessThan(0);
  expect(Math.abs(car.vz)).toBeLessThan(.1);
  expect(Math.abs(car.pitch)).toBeLessThan(.12);
  expect(car.y - ground).toBeCloseTo(DECK_TOP, 1);
  h.host.shutdown();
});

test("a compact climbs both slopes and clears the head post at speed", () => {
  const { h, ada, rec, structs, f, fit } = garage({ rules: { bAllowPlatformSaddleMultiFloors: true, GrayzerMaxFloors: 10 } });
  h.host.items.mint(rec, id("piece_pillar_metal"), 1);
  press(h, ada, BTN_MOD);
  h.run(1200);
  // The sloping roof replaces the forward foundations where their edges meet.
  for (const i of [-1, 1]) {
    for (const j of [-3, -1, 1]) structs.remove(structs.refAt(f.gid, ...keyOf("foundation_metal", i, j, 0, 0)));
    fit("ceiling_metal", i, 9, 12);
    for (const step of [0, 1, 2, 3, 5, 4]) fit("roof_metal", i, 2 * step - 3, 2 * step);
  }
  h.run(1100);
  expect(f.live).toBe(19);
  press(h, ada, BTN_PRONE);
  h.run(1200);
  expect(f.mount & 1).toBe(1);
  const car = createVehicle(COMPACT, f.ox / U - 1.5, f.oy / U - DECK_TOP, f.oz / U - 52);
  const road = new StaticVehicleWorld(h.world);
  for (let i = 0; i < 420 && car.z < f.oz / U + 16; i++) {
    stepVehicle(car, { throttle: 1, steer: 0, brake: 0, handbrake: false }, COMPACT, road);
  }
  expect(car.z - f.oz / U).toBeGreaterThan(15);
  expect(car.y - f.oy / U).toBeGreaterThan(9.5);
  expect(car.grounded).toBe(false);
  h.host.shutdown();
});

test("two players follow all 512 frame pieces through turns and a chunk change", () => {
  const { h, ada, me } = camp({ tribe: "Survey", place: { map: wood([]), at: () => WOOD_SPAWN } });
  const bob = survivor(h, "bob", { tribe: "Survey", at: { x: 162, z: 161 } });
  const store = h.world.structs;
  // This synthetic frame isolates replication from platform limits and support.
  const f = store.frames.make(160 * U, 11 * U, 160 * U, 0, me.team);
  const kind = id("ceiling_metal");
  const keys: [number, number][] = [];
  for (let i = 0; i < 512; i++) {
    const key = keyOf("ceiling_metal", i % 8 * 2 - 7, Math.floor(i / 8) % 8 * 2 - 7, 4 * Math.floor(i / 64), 0);
    expect(store.place(kind, f.gid, ...key, me.team, 500)).toBeGreaterThanOrEqual(0);
    keys.push(key);
  }
  function check() {
    const refs = keys.map(key => store.refAt(f.gid, ...key));
    expect(new Set(refs).size).toBe(keys.length);
    expect(Math.min(...refs)).toBeGreaterThanOrEqual(0);
    for (const session of [ada, bob]) {
      const peer = session.world!.structs, remote = peer.frames.get(f.gid)!;
      expect([remote.live, remote.ox, remote.oy, remote.oz, remote.yaw]).toEqual([keys.length, f.ox, f.oy, f.oz, f.yaw]);
      expect(keys.map(key => peer.refAt(f.gid, ...key))).toEqual(refs);
    }
  }
  h.run(2500);
  check();
  const original = f.chunks.slice();
  for (let t = 0; t < 60; t++) {
    expect(store.slideFrame(f.gid, 160 * U + t * 25, 11 * U + t, 160 * U + t * 22, t * 76)).toBe(true);
    h.run(35);
  }
  h.run(550);
  check();
  expect(store.moveFrame(f.gid, 211 * U, f.oy, f.oz, 8192)).toBe(true);
  h.run(2400);
  expect(original.some(chunk => f.chunks.includes(chunk))).toBe(false);
  check();
  h.host.shutdown();
});

test("a ten-storey tower moves and reloads after a lower build cap", () => {
  const { h, ada, rec, p, f, fit } = garage({ save: true, rules: { bAllowPlatformSaddleMultiFloors: true, GrayzerMaxFloors: 10 } });
  const rows: number[] = [];
  for (let level = 0; level < 40; level += 4) {
    for (let z = -7; z <= 1; z += 2) {
      for (const sign of [-1, 1]) {
        rows.push(fit("wall_metal", sign * 2, z, level, 3));
        rows.push(fit("ceiling_metal", sign, z, level + 4));
      }
    }
  }
  h.run(1300);
  expect(f.live).toBe(210);
  for (const ref of rows) expect(h.host.build.support.stability(ref)).toBeGreaterThanOrEqual(0);
  expect(h.host.setSetting("GrayzerMaxFloors", "5")).toBe("");
  const oz = f.oz;
  p.moveZ = 1;
  h.run(3000);
  p.moveZ = 0;
  h.run(1000);
  expect(f.oz - oz).toBeGreaterThan(U);
  const peer = ada.world!.structs.frames.get(f.gid)!;
  expect([peer.oz, peer.mount, peer.live]).toEqual([f.oz, f.mount, 210]);
  const next = restart(h);
  expect(next.host.rules.num("GrayzerMaxFloors")).toBe(5);
  const loaded = next.world.structs.frames.get(f.gid)!;
  expect([loaded.oz, loaded.carrier, loaded.live]).toEqual([f.oz, rec.pid, 210]);
  next.host.shutdown();
});

test("normal building and cargo survive a chunk change and restart", () => {
  const { h, ada, me, rec, e, p, structs, f } = garage({
    save: true, items: { piece_wall_metal: 1, piece_storage_box: 1 },
  });
  press(h, ada, BTN_USE);
  h.run(700);
  expect(h.host.balls.refusal(me, e, 0)).toContain("deck");
  const placed: number[] = [];
  ada.onPlaced = a => { placed.push(a.code); };
  const [k0, k1] = keyOf("wall_metal", 1, 0, 0, 0);
  takeInHand(h, ada, id("piece_wall_metal"));
  ada.command(CMD_PLACE, w => writeJoin(w, 0, f.gid, k0, k1));
  h.run(300);
  expect(placed).toEqual([RESULT_OK]);
  expect(f.live).toBe(DECK_COST + 1);

  const floor = structs.refAt(f.gid, ...keyOf("foundation_metal", -1, 1, 0, 0));
  takeInHand(h, ada, id("piece_storage_box"));
  ada.command(CMD_PLACE, w => writeRest(w, 0, floor, f.ox - 1.5 * U, f.oz + 1.5 * U, 0));
  h.run(400);
  expect(placed).toEqual([RESULT_OK, RESULT_OK]);
  const ref = [...structs.deck.of(f.gid).keys()][0]!;
  expect(ref).toBeGreaterThan(0);
  const box = h.host.fixtures.ensure(ref);
  h.host.items.mint(box, id("wood"), 5);

  p.pitch = .35;
  press(h, ada, BTN_USE);
  h.run(900);
  expect(ada.driving).toBe(e);
  p.moveZ = 1;
  h.run(17600);
  p.moveZ = 0;
  h.run(800);
  expect(f.oz / U).toBeGreaterThan(193);
  expect(ref >>> 16).not.toBe(box.at >>> 16);
  expect(structs.deck.at(box.at)?.fr).toBe(f.gid);
  const remote = ada.world!.structs;
  expect(remote.frames.get(f.gid)?.oz).toBe(f.oz);
  expect(remote.refAt(f.gid, k0, k1)).toBe(structs.refAt(f.gid, k0, k1));
  expect(remote.chunks[box.at >>> 16]!.z[box.at & 65535]).toBeCloseTo(f.oz / U + 1.5, 1);

  const next = restart(h);
  const loaded = next.world.structs.frames.get(f.gid)!;
  expect([loaded.oz, loaded.carrier, loaded.live]).toEqual([f.oz, rec.pid, DECK_COST + 1]);
  const kept = next.host.fixtures.find(box.at)!;
  expect(kept.pid).toBe(box.pid);
  expect(next.host.items.inv(kept).total(id("wood"))).toBe(5);
  next.host.shutdown();
});

test("the app draws the powered collector and removes the deck on death", () => {
  const map = wood([{ kind: "core:metal_rock", x: 160, z: 190, variant: 0 }]);
  const { h, ada } = camp({ tribe: "Survey", screen: true, place: { map, at: () => WOOD_SPAWN } });
  const { rec, e } = tame(h, ada, "grayzer");
  const view = screen(h, ada), { app } = view;
  tap(h, view, "Escape");
  look(h, ada, e);
  tap(h, view, "KeyE");
  h.run(650);
  expect(ada.driving).toBe(e);
  const p = pilot(h, ada);
  h.world.ents.yaw[e] = p.yaw = 0;
  p.pitch = -.38;
  h.host.items.mint(rec, id("element_shard"), 4);
  h.host.items.mint(rec, id("piece_foundation_metal"), DECK_COST);
  h.run(600);
  expect(app.hud.prompt).toContain("C fit deck");
  tap(h, view, "KeyC");
  expect(h.world.structs.frames.carried.size).toBe(1);
  h.run(450);
  const cam = app.cam, target = [0, 0, 0];
  expect(cam.y).toBeGreaterThan(h.world.ents.y[e]! + DECK_TOP);
  expect(cam.project(160, .8, 190, target)).toBe(true);
  expect(Math.hypot(target[0]! - .5, target[1]! - .5)).toBeLessThan(.07);
  const x = 160 - cam.x, y = .8 - cam.y, z = 190 - cam.z, range = Math.hypot(x, y, z);
  expect(castWorld(h.world, cam.x, cam.y, cam.z, x / range, y / range, z / range, range)).toBe(HIT_NODE);
  let peak = 0, motion = 0;
  app.mouseButton(2, true);
  h.run(1200, () => {
    peak = Math.max(peak, app.scene!.collector?.count ?? 0);
    for (const m of app.scene!.packet.deckPose.values()) {
      motion = Math.max(motion, Math.abs(m[13]!), Math.abs(m[1]!), Math.abs(m[9]!));
    }
  });
  app.mouseButton(2, false);
  expect(motion).toBeGreaterThan(.001);
  expect(peak).toBeGreaterThan(2);
  expect(h.host.items.inv(rec).total(id("ore"))).toBeGreaterThan(0);
  h.run(700);
  expect(app.scene!.collector?.count ?? 0).toBe(0);
  h.host.survival.hurt(rec, 1e7, 0);
  h.run(300);
  expect(h.world.structs.frames.carried.size).toBe(0);
  expect(ada.world!.structs.count).toBe(0);
  h.host.shutdown();
});

test("an empty compact on the garage floor keeps Grayzer parked", () => {
  const { h, rec, p, f } = garage();
  const car = h.host.spawnVehicle("core:compact", f.ox / U - 1.5, f.oz / U - 5, rec.team, 0, { y: f.oy / U + .02 });
  expect(car).toBeGreaterThanOrEqual(0);
  h.run(700);
  expect(h.world.ents.y[car]).toBeCloseTo(f.oy / U, 1);
  const old = f.oz;
  p.moveZ = 1;
  h.run(1500);
  expect(f.oz).toBe(old);
  expect(h.world.ents.y[car]).toBeCloseTo(f.oy / U, 1);
  h.host.shutdown();
});
