// A car's and boat's handling as settings (ConfigOverrideVehicle and the Vehicle*Multiplier rows), and each surface's
// rolling resistance and drag beside its grip: carried in the tuning, taken by a car driving at once.

import { expect, test } from "bun:test";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { deriveRegistry, tuningText } from "../../shared/content/tuning.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { boatRestY, createBoat, stepBoat, type BoatWorld } from "../../shared/sim/boat.ts";
import type { BoatSpec, BoatVehicleDefinition, VehicleSpec } from "../../shared/sim/vehicle.ts";
import { HIT_TERRAIN } from "../../shared/world/ray.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import { ASPHALT, GROUND_CLASS, MUD, vehicleSurfaceAt } from "../../shared/world/vehicle-surface.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { loadConfig } from "../../server/settings/config.ts";
import { Lists } from "../../server/settings/lists.ts";
import { SURFACE_DRAG, SURFACE_ROLLING, tuningOf } from "../../server/settings/tune.ts";
import { rowOf } from "../../server/settings/catalog.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";
import { coreRegistry } from "../fixtures/world.ts";

const base = coreRegistry();
const car = (reg: Registry, id: string): VehicleSpec => reg.vehicle[reg.index.get(id)!]!.spec as VehicleSpec;
const boat = (reg: Registry, id: string): BoatSpec => reg.vehicle[reg.index.get(id)!]!.spec as BoatSpec;
const tuned = (gus: string) => {
  const { rules } = loadConfig({ gus: `[SnarkSettings]\n${gus}` });
  const lists = new Lists(rules, base);
  const made = tuningOf(rules, lists, base);
  return { ...made, lists, reg: deriveRegistry(base, made.tuning) };
};

test("a server at the defaults tunes no car, boat or surface", () => {
  const { tuning } = tuned("");
  expect(tuningText(tuning)).toBe("");
  for (const names of [SURFACE_ROLLING, SURFACE_DRAG]) for (const name of Object.values(names)) expect([name, rowOf(name)!.live]).toEqual([name, true]);
});

test("ConfigOverrideVehicle sets one car's handling, and a boat's speed and steering", () => {
  const { reg, passed, lists } = tuned([
    'ConfigOverrideVehicle=(VehicleClass="core:compact",TopSpeed=20,ReverseSpeed=3,Power=2,Brake=20,Steer=0.7,SteerRate=3,FrontGrip=1.5,RearGrip=1.6,HandbrakeGrip=0.3,Mass=1300)',
    'ConfigOverrideVehicle=(VehicleClass="core:boat",TopSpeed=30,Steer=0.6,Brake=4)',
    'ConfigOverrideVehicle=(VehicleClass="core:jet",TopSpeed=100)',
    'ConfigOverrideVehicle=(VehicleClass="core:hovercraft",TopSpeed=10)',
  ].join("\n"));
  const c = car(reg, "core:compact"), was = car(base, "core:compact");
  expect([c.maxForward, c.maxReverse, c.brake, c.maxSteer, c.steerRate, c.frontGrip, c.rearGrip, c.handbrakeGrip, c.mass]).toEqual([20, 3, 20, 0.7, 3, 1.5, 1.6, 0.3, 1300]);
  expect(c.drivetrain!.torqueCurve.map(([, nm]) => nm)).toEqual(was.drivetrain!.torqueCurve.map(([, nm]) => nm * 2));
  // Every other car is as it was.
  expect(car(reg, "core:taxi")).toBe(car(base, "core:taxi"));
  const b = boat(reg, "core:boat");
  // Made faster, it is given the thrust to reach the speed against drag that grows with its square.
  expect([b.maxForward, b.maxSteer]).toEqual([30, 0.6]);
  expect(b.thrust).toBeCloseTo(boat(base, "core:boat").thrust * (30 / 24) ** 2, 3);
  expect(passed).toEqual(["ConfigOverrideVehicle: core:boat is a boat, which takes no Brake", "ConfigOverrideVehicle: core:jet is no car or boat"]);
  expect(lists.missing).toEqual([{ setting: "ConfigOverrideVehicle", name: "core:hovercraft" }]);
});

test("the vehicle multipliers scale every car and boat, and a vehicle's own setting wins", () => {
  const { reg } = tuned('VehicleSpeedMultiplier=1.5\nVehicleGripMultiplier=2\nVehicleSteerMultiplier=0.5\nConfigOverrideVehicle=(VehicleClass="core:compact",TopSpeed=20)');
  const taxi = car(reg, "core:taxi"), was = car(base, "core:taxi");
  expect([taxi.maxForward, taxi.frontGrip, taxi.rearGrip, taxi.maxSteer]).toEqual([was.maxForward * 1.5, was.frontGrip! * 2, was.rearGrip! * 2, was.maxSteer * 0.5]);
  expect(car(reg, "core:compact").maxForward).toBe(20);
  expect(boat(reg, "core:boat").maxForward).toBe(boat(base, "core:boat").maxForward * 1.5);
  // A boat is kept to the 70 m/s its check allows.
  expect(boat(reg, "core:needle").maxForward).toBe(70);
  // The jet flies as it did.
  expect(reg.vehicle[reg.index.get("core:jet")!]!.spec).toBe(base.vehicle[base.index.get("core:jet")!]!.spec);
});

test("a surface's rolling and drag settings reach the ground and the road pieces, and the hash", () => {
  const { reg, tuning } = tuned("SurfaceRollingAsphalt=2\nSurfaceDragMud=0.2");
  expect([tuning.surfaceRolling, tuning.surfaceDrag]).toEqual([{ asphalt: 2 }, { mud: 0.2 }]);
  expect(reg.hash === base.hash).toBe(false);
  const dims = { chunksX: 1, chunksZ: 1 };
  const world = (cls: number): CollisionWorld => ({ hf: { groundClassAt: () => cls }, structs: new StructureStore(dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts) }) as unknown as CollisionWorld;
  expect(vehicleSurfaceAt(world(GROUND_CLASS.ASPHALT), HIT_TERRAIN, 0, 1, 1)).toEqual({ ...ASPHALT, rolling: 2 });
  expect(vehicleSurfaceAt(world(GROUND_CLASS.MUD), HIT_TERRAIN, 0, 1, 1)).toEqual({ ...MUD, drag: 0.2 });
  for (const [k, s] of reg.parts.vehicleSurface!.entries()) if (s?.id === "asphalt") expect([reg.ids[k], s.rolling]).toEqual([reg.ids[k], 2]);
});

test("each surface's own rolling and drag setting reaches that ground and no other", () => {
  const rolling = { SurfaceRollingAsphalt: 0.11, SurfaceRollingPaving: 0.12, SurfaceRollingGround: 0.13, SurfaceRollingGravel: 0.14, SurfaceRollingSand: 0.15, SurfaceRollingMud: 0.16 };
  const drag = { SurfaceDragAsphalt: 0.021, SurfaceDragPaving: 0.022, SurfaceDragGround: 0.023, SurfaceDragGravel: 0.024, SurfaceDragSand: 0.025, SurfaceDragMud: 0.026 };
  const { reg } = tuned(Object.entries({ ...rolling, ...drag }).map(([name, n]) => `${name}=${n}`).join("\n"));
  const dims = { chunksX: 1, chunksZ: 1 };
  const world = (cls: number): CollisionWorld => ({ hf: { groundClassAt: () => cls }, structs: new StructureStore(dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts) }) as unknown as CollisionWorld;
  const on = (cls: number) => vehicleSurfaceAt(world(cls), HIT_TERRAIN, 0, 1, 1);
  const seen = [GROUND_CLASS.ASPHALT, GROUND_CLASS.PAVING, GROUND_CLASS.GROUND, GROUND_CLASS.GRAVEL, GROUND_CLASS.SAND, GROUND_CLASS.MUD].map((cls) => [on(cls).id, on(cls).rolling, on(cls).drag]);
  expect(seen).toEqual([["asphalt", 0.11, 0.021], ["paving", 0.12, 0.022], ["ground", 0.13, 0.023], ["gravel", 0.14, 0.024], ["sand", 0.15, 0.025], ["mud", 0.16, 0.026]]);
  // Every name here is a row, and the tables that carry them name the same rows.
  expect(Object.keys(rolling).sort()).toEqual(Object.values(SURFACE_ROLLING).sort());
  expect(Object.keys(drag).sort()).toEqual(Object.values(SURFACE_DRAG).sort());
});

test("a car driving takes its new top speed and its ground's new rolling at once, its page without a correction", () => {
  const map = flatMap(4);
  const h = new Harness({}, 1, 60, { dev: true, clips: NO_CLIPS, rigs: [], map: writeMap(map) });
  try {
    const s = h.join("driver");
    h.run(400);
    const c = h.client(s)!, a = h.world.ents, actor = h.host.records.byPid.get(c.pid)!;
    const [x0, z0] = [h.world.hf.sizeX / 2, 24];
    const e = h.host.spawnVehicle("core:compact", x0, z0, actor.team);
    a.setPosition(c.ent, x0 + 1.8, h.world.hf.heightAt(x0 + 1.8, z0) + 0.05, z0 + 0.1);
    h.world.history.discontinuity(c.ent);
    expect(h.host.urban.mount(c, e)).toBe(RESULT_OK);
    h.run(1500);
    expect(s.driving).toBe(e);
    const pilot = h.pilots[0]!;
    const speed = (): number => Math.hypot(a.vx[e]!, a.vz[e]!);

    // A list is set from the admin page, as from its file.
    expect(h.host.pageSetting("ConfigOverrideVehicle", '(VehicleClass="core:compact",TopSpeed=6)').why).toBe("");
    h.run(500);
    expect(car(s.registry, "core:compact").maxForward).toBe(6);
    const before = s.stats.corrections;
    pilot.moveZ = 127;
    h.run(5000);
    expect(speed()).toBeGreaterThan(5);
    expect(speed()).toBeLessThan(6.3);
    expect(s.stats.corrections - before).toBe(0);

    // Let go at that speed: on ground that rolls ten times as hard it stops far sooner.
    const coast = (): number => {
      pilot.moveZ = 127;
      h.run(3000);
      pilot.moveZ = 0;
      h.run(1000);
      return speed();
    };
    const free = coast();
    expect(h.host.setSetting("SurfaceRollingGround", "4.5")).toBe("");
    h.run(300);
    const held = coast();
    expect(held).toBeLessThan(free * 0.5);
  } finally {
    h.host.shutdown();
  }
});

test("a boat no setting names runs as its hull and engine make it, and the multiplier scales that", () => {
  const top = (gus: string): number => {
    const reg = tuned(gus).reg, d = reg.vehicle[reg.index.get("core:jon_boat")!] as BoatVehicleDefinition;
    const s = createBoat(d.spec, 96, boatRestY(d.spec, 0), 96);
    const sea: BoatWorld = { waterTop: () => 0, groundAt: () => -20, blocked: () => null, penetration: () => null };
    for (let t = 0; t < 1200; t++) stepBoat(s, { throttle: 1, steer: 0, neutral: false, pilot: true }, d, sea);
    return Math.hypot(s.vx, s.vz);
  };
  // The jon boat's drive takes it well past the speed its table sets, as it always has: nothing holds it there.
  const own = top("");
  expect(boat(base, "core:jon_boat").maxForward).toBe(11);
  expect(own).toBeGreaterThan(17);
  expect(boat(tuned("").reg, "core:jon_boat").governed).toBeUndefined();
  // Every vehicle faster or slower moves it with them.
  expect(top("VehicleSpeedMultiplier=1.5")).toBeGreaterThan(own * 1.25);
  expect(top("VehicleSpeedMultiplier=0.5")).toBeLessThan(own * 0.75);
  // A top speed of its own is held to.
  expect(top('ConfigOverrideVehicle=(VehicleClass="core:jon_boat",TopSpeed=12)')).toBeLessThan(12.7);
  expect(boat(tuned('ConfigOverrideVehicle=(VehicleClass="core:jon_boat",TopSpeed=12)').reg, "core:jon_boat").governed).toBe(true);
});

test("a boat's TopSpeed holds it there at full throttle, and a higher one gives it the thrust to reach it", () => {
  const top = (gus: string): number => {
    const reg = tuned(gus).reg, k = reg.index.get("core:boat")!, d = reg.vehicle[k] as BoatVehicleDefinition;
    const s = createBoat(d.spec, 96, boatRestY(d.spec, 0), 96);
    const sea: BoatWorld = { waterTop: () => 0, groundAt: () => -20, blocked: () => null, penetration: () => null };
    for (let t = 0; t < 600; t++) stepBoat(s, { throttle: 1, steer: 0, neutral: false, pilot: true }, d, sea);
    return Math.hypot(s.vx, s.vz);
  };
  const own = top("");
  expect(own).toBeGreaterThan(20);
  expect(top('ConfigOverrideVehicle=(VehicleClass="core:boat",TopSpeed=5)')).toBeLessThan(5.5);
  expect(top('ConfigOverrideVehicle=(VehicleClass="core:boat",TopSpeed=34)')).toBeGreaterThan(own + 5);
});

test("road tyre overrides accept zero assist and reject an invalid slip peak", () => {
  const value = tuned('ConfigOverrideVehicle=(VehicleClass="core:veloce",FrontAntiLock=0,RearTraction=0.64,PeakSlip=0.6,SteerTime=0.21)');
  const tyre = car(value.reg, "core:veloce").tyre!;
  expect([tyre.frontAntiLock, tyre.rearTraction, tyre.steerTime, tyre.peakSlip]).toEqual([0, .64, .21, 0]);
  expect(value.passed.join(" ")).toContain("PeakSlip");
});
