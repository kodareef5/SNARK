import { expect, test } from "bun:test";
import { keys, route, type CarState } from "../../server/cast/drive.ts";
import { legPace, planRoute } from "../../server/cast/plan.ts";
import { BASE } from "../../server/cast/style.ts";
import type { CastPlace, CastPlayer, CastWorld } from "../../server/cast/world.ts";
import { COMPACT } from "../../content/vehicles/compact.ts";
import type { VehicleSurface } from "../../shared/sim/vehicle.ts";
import { ASPHALT, GRAVEL, GROUND_CLASS, MUD, OFFROAD, PAVING, SAND } from "../../shared/world/vehicle-surface.ts";

const SURFACES: readonly VehicleSurface[] = [OFFROAD, ASPHALT, PAVING, GRAVEL, SAND, MUD];

/** A flat 256 m world whose ground class at (x, z) is `cls(x, z)`, and whose wheels meet `tuned` of each class. */
function world(cls: (x: number, z: number) => number, tuned: readonly VehicleSurface[] = SURFACES): CastWorld {
  return {
    rate: 30, sizeX: 256, sizeZ: 256,
    tick: () => 0, hour: () => 12, players: (): readonly CastPlayer[] => [], places: (): readonly CastPlace[] => [], seen: () => false,
    ground: (x, z) => (x < 0 || z < 0 || x >= 256 || z >= 256 ? -1 : cls(x, z)),
    surface: (x, z) => tuned[cls(x, z)]!,
    water: () => 0,
    blocked: () => false,
  };
}

const visits = (r: { x: number[]; z: number[] }, test: (x: number, z: number) => boolean) => r.x.some((x, i) => test(x, r.z[i]!));

test("a route keeps to a mud road rather than the walks beside it", () => {
  // A mud road 12 m wide along z 122 to 134, walks of paving either side, open ground beyond.
  const w = world((_x, z) => (z >= 122 && z < 134 ? GROUND_CLASS.MUD : z >= 116 && z < 140 ? GROUND_CLASS.PAVING : GROUND_CLASS.GROUND));
  const r = route(w, 30, 128, 220, 128)!;
  expect(r).not.toBeNull();
  expect(visits(r, (_x, z) => z < 122 || z >= 134)).toBe(false);
});

test("a route over soft ground is priced by the seconds it costs, not its class", () => {
  // Asphalt everywhere but a band of mud across the way: the way round it is longer than mud is slower.
  const band = (x: number, z: number) => (x >= 110 && x < 150 && z >= 60 && z < 200 ? GROUND_CLASS.MUD : GROUND_CLASS.ASPHALT);
  const across = route(world(band), 90, 128, 170, 128)!;
  expect(visits(across, (x, z) => band(x, z) === GROUND_CLASS.MUD)).toBe(true);
  expect(legPace(COMPACT, MUD, BASE.cruise)).toBeLessThan(legPace(COMPACT, ASPHALT, BASE.cruise) * 0.8);
});

test("a grip a setting moves moves the route's price with it", () => {
  // The same band, with mud as slippery as shipped and as grippy as asphalt: the route around costs the same either way.
  const band = (x: number, z: number) => (x >= 100 && x < 156 && z >= 116 && z < 140 ? GROUND_CLASS.MUD : GROUND_CLASS.ASPHALT);
  const grippy = SURFACES.map((s) => (s.id === "mud" ? { ...s, grip: 7 } : s));
  expect(legPace(COMPACT, grippy[GROUND_CLASS.MUD]!, BASE.cruise)).toBeGreaterThan(legPace(COMPACT, MUD, BASE.cruise));
  const shipped = route(world(band), 90, 128, 170, 128)!, tuned = route(world(band, grippy), 90, 128, 170, 128)!;
  const onMud = (r: { x: number[]; z: number[] }) => r.x.filter((x, i) => band(x, r.z[i]!) === GROUND_CLASS.MUD).length;
  expect(onMud(tuned)).toBeGreaterThanOrEqual(onMud(shipped));
});

test("a planned pace before a turn is lower on mud than on asphalt", () => {
  const x = [0, 20, 40, 40, 40], z = [0, 0, 0, 20, 40], w = world(() => GROUND_CLASS.ASPHALT);
  const plan = (s: VehicleSurface) => {
    const surf: VehicleSurface[] = [], pace: number[] = [];
    planRoute({ ...w, surface: () => s }, x, z, COMPACT, BASE.cruise, surf, pace);
    return pace;
  };
  const dry = plan(ASPHALT), wet = plan(MUD);
  expect(wet[2]!).toBeLessThan(dry[2]!);
  // Braked for back: the waypoint before the turn is no faster than it stops from for it.
  expect(wet[1]!).toBeLessThanOrEqual(Math.sqrt(wet[2]! ** 2 + 2 * 20 * 3.7 * BASE.cruise.brake) + 1e-6);
});

test("a driver slows sooner for a turn on mud than on asphalt", () => {
  const w = world(() => GROUND_CLASS.ASPHALT);
  const make = (s: VehicleSurface) => {
    const r = { x: [0, 0, 0, 0, 30], z: [0, 30, 60, 90, 90], surf: [] as VehicleSurface[], pace: [] as number[] };
    planRoute({ ...w, surface: () => s }, r.x, r.z, COMPACT, BASE.cruise, r.surf, r.pace);
    return r;
  };
  const car: CarState = { x: 0, z: 75, yaw: 0, speed: 9, size: COMPACT };
  const dry = keys(car, make(ASPHALT), 2, false, 9).want, wet = keys(car, make(MUD), 2, false, 9).want;
  expect(wet).toBeLessThan(dry);
});

test("Cast's world reads a road piece's surface and the tuned grips, as a wheel does", async () => {
  const { lab } = await import("../../tools/decide/world.ts");
  const { flatMap } = await import("../fixtures/map.ts");
  const n = 320 / 4 + 1, ground = new Uint8Array(n * n).fill(GROUND_CLASS.SAND);
  const w = lab(flatMap(5, { ground }), 1), cw = w.host.cast.cast.world, reg = w.world.reg;
  expect(cw.surface!(100, 100).id).toBe("sand");
  w.world.structs.add(reg.index.get("core:road_asphalt")!, 100.5, w.world.hf.heightAt(100.5, 100.5) + 1 / 32, 100.5, 0, 0, 1500);
  expect(cw.surface!(100.5, 100.5).id).toBe("asphalt");
  expect(cw.surface!(110, 110).id).toBe("sand");
  w.host.shutdown();
});
