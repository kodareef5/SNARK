import { expect, test } from "bun:test";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { CarCrashes } from "../../client/core/car-crashes.ts";
import { Details } from "../../client/core/details/details.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { FramePacket } from "../../client/core/render/packet.ts";
import { SkidMarks } from "../../client/core/render/skid-marks.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { VehicleSounds } from "../../client/core/sound/vehicles.ts";
import type { RoadImpact } from "../../shared/net/car-crash.ts";
import { effectOf, type PackDetails } from "../../shared/pack/details.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { KEYS } from "../../shared/sound/cues.ts";
import { flatWorld } from "../fixtures/world.ts";

const hit: RoadImpact = { x: 31, y: 1, z: 36, nx: 0, ny: 0, nz: -1, speed: 30, tick: 183, kind: 0, car: 42, other: 0 };

test("a crash echo across a seat change and a replay gives one impact", () => {
  const crashes = new CarCrashes();
  crashes.add({ ...hit, other: 75 });
  crashes.pending.length = 0;
  crashes.add({ ...hit, tick: hit.tick + 2, car: 75, other: 42 });
  expect(crashes.pending).toHaveLength(0);
  crashes.add({ ...hit, car: 42 + 1048576, other: 75 });
  expect(crashes.pending).toHaveLength(1);
  crashes.add({ ...hit, tick: hit.tick + 40, other: 75 });
  expect(crashes.pending).toHaveLength(2);
});

test("speed sets a spatial crash sound and glass only at a hard hit", () => {
  const world = flatWorld(), kind = world.kind("core:compact");
  const sounds = new VehicleSounds(world.reg, () => 4);
  const heard: string[] = [];
  for (const speed of [7, 19, 30]) sounds.crash({ ...hit, kind, speed }, (_, key, id, x, y, z, _lift, _level, flat) => {
    expect([id, x, y, z, flat]).toEqual([-1, 31, 1, 36, false]);
    heard.push(KEYS[key]!.key);
  });
  expect(heard).toEqual(["vehicle/crash/light", "vehicle/crash/heavy", "vehicle/crash/heavy", "vehicle/glass/break"]);
});

test("a wreck smokes with the engine off and a hit throws sparks and debris", () => {
  const world = flatWorld(), kind = world.kind("core:compact");
  const art: PackDetails = {
    atlas: { offset: 0, side: 128 }, inputs: "test", pictures: [{ id: "test:chip", cell: 0, regions: [-1, -1], grey: 1, flat: 1 }],
    effects: ["blast_smoke", "blast_sparks", "blast_debris"].map(name => effectOf(`core:details/${name}`, {
      pictures: ["chip"], count: 1, life: 1, size: .2, colour: [200, 200, 200], speed: 0, gravity: 0, reach: 90,
    }, () => 0)), sheets: [],
  };
  const details = new Details(world.reg, art, defaultPalette(), () => null), remote = new RemoteSample();
  remote.count = 1; remote.kind[0] = kind; remote.id[0] = 42; remote.x[0] = remote.z[0] = 32; remote.y[0] = 1;
  remote.vehicleQw[0] = 1; remote.vehicleEngineCondition[0] = remote.vehicleHullCondition[0] = 1;
  const cam = new Camera(); cam.x = 32; cam.z = 22; cam.y = 5; cam.update();
  const p = new FramePacket(), tier = tierOf("high");
  const frame = () => details.frame(p, cam, remote, [], [], null, world.hf, tier, 0, world);
  frame(); expect(details.pool.count).toBe(0);
  remote.vehicleEngineCondition[0] = remote.vehicleHullCondition[0] = 0;
  frame(); frame(); expect(details.pool.count).toBe(1);
  expect(details.pool.z[0]).toBeGreaterThan(remote.z[0]!);
  details.carCrash({ ...hit, kind });
  expect([...details.pool.effect.slice(0, details.pool.count)]).toContain(1);
  expect([...details.pool.effect.slice(0, details.pool.count)]).toContain(2);
});

test("a loaded tyre leaves a fading trail only while sliding sideways", () => {
  const marks = new SkidMarks(), cam = new Camera();
  const foot = (key: number, now: number, x: number, z: number) => {
    marks.begin(); marks.touch(key, now, x, 0, z, 1, 0, 0, 0, 1, 0, .12); marks.build(cam, now);
  };
  foot(1, 0, 0, 0); foot(1, 50, 0, .6); expect(marks.count).toBe(0);
  foot(1, 100, .5, .7); expect(marks.count).toBe(1);
  foot(2, 150, 4, .7); expect(marks.count).toBe(1);
  marks.begin(); marks.build(cam, 6500); expect(marks.count).toBe(0);
});
