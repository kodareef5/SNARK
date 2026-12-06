import { expect, test } from "bun:test";
import { RoadActor, readRoadActor } from "../../shared/driving/road-actor.ts";
import { carHeightVisible } from "../../shared/driving/road-sight.ts";
import { RoadObstacles } from "../../shared/driving/road-obstacles.ts";
import type { DrivingWorld, Mover } from "../../shared/driving/world.ts";
import { layoutHash } from "../../shared/learn/net.ts";
import { flatWorld } from "../fixtures/world.ts";
import { aim, Driver, route as findRoute, type Route } from "../../shared/driving/drive.ts";
import { TrainedRoadDriver, trainedDrivers } from "../../shared/driving/trained-driver.ts";
import { advanceRoadWaypoint, ROAD_ACTOR_LAYOUT, RoadSkillSense } from "../../shared/driving/road-skill-sense.ts";
import { StreetSectors } from "../../shared/world/streets.ts";
import { ASPHALT, GRAVEL, GROUND_CLASS } from "../../shared/world/vehicle-surface.ts";

const route: Route = {
  x: [0, 0, 3, 10, 10, 12, 20], z: [0, 2, 8, 8, 14, 18, 22],
  pace: [2, 4, 6, 8, 6, 4, 2], surf: [ASPHALT, GRAVEL, ASPHALT, GRAVEL, ASPHALT, GRAVEL, ASPHALT],
};
const style = { intent: "hurry", wish: 30 } as const;
const car = { x: 0, z: 0, speed: 2, along: -1, yaw: 0 };
const f32 = (a: number[]) => Array.from(Float32Array.from(a));
const WIDTH = 179, ground = flatWorld(), open = { builtAt: () => false, blockedAt: () => false };
const still: DrivingWorld = { rate: 30, sizeX: 128, sizeZ: 128, ground: () => 1, water: () => 0, blocked: () => false };

/** One layer read from the world-view inputs, with both corrections idle unless `extra` sets them. */
function actorFile(weights: number[], biases: number[], extra: Record<string, unknown> = {}) {
  return {
    layout: ROAD_ACTOR_LAYOUT.name, hash: layoutHash(ROAD_ACTOR_LAYOUT), sizes: [WIDTH, 4], weights: [weights],
    biases: [biases], mean: Array(WIDTH).fill(0), scale: Array(WIDTH).fill(1),
    staticRecovery: Array(8).fill(0), footMovement: Array(8).fill(0), physicalFootSight: true, ...extra,
  };
}

function actorNet(weights: number[], biases: number[], extra?: Record<string, unknown>) {
  const net = readRoadActor(actorFile(weights, biases, extra));
  if (typeof net === "string") throw Error(net);
  return net;
}

test("a route keeps each upcoming bend, pace and grip in the car's own frame", () => {
  const sense = new RoadSkillSense(ground), input = sense.read(30, 6, car, route, 1, style, still, open);
  expect(Array.from(input.slice(0, 5))).toEqual([0, 1, 0, 0, 0.75]);
  expect(Array.from(input.slice(5, 9))).toEqual(f32([-1 / 30, 0, 0, 2 / 30]));
  expect(input[11]).toBe(2.5 / 8);
  expect(Array.from(input.slice(73, 81))).toEqual(f32([0, .05, .1, .5, -.075, .2, .15, 1]));
  expect(input[105]).toBe(Math.fround((2 + Math.hypot(3, 6) + 7 + 6 + Math.hypot(2, 4) + Math.hypot(8, 4)) / 100));
  expect(advanceRoadWaypoint(car, route, 1)).toBe(2);
  const goal = sense.read(30, 9, { ...car, x: 21, z: 23, yaw: Math.PI / 2 }, route, 6, style, still, open);
  expect(Array.from(goal.slice(101, 105))).toEqual(Array.from(goal.slice(73, 77)));
  expect(Array.from(goal.slice(105, 108))).toEqual(f32([Math.SQRT2 / 100, 1, 1]));
});

test("motion follows the last decision and forgets a gap or replacement route", () => {
  const sense = new RoadSkillSense(ground), previous = { ...car, yaw: Math.PI - 0.03 };
  sense.read(30, 12, previous, route, 1, style, still, open);
  sense.remember(-1.2, 0.45, 1);
  const current = { ...car, x: .5, yaw: -Math.PI + 0.03 };
  const second = sense.read(30, 15, current, route, 1, style, still, open);
  expect(second[6]).toBe(Math.fround(-0.5 * Math.cos(current.yaw)));
  expect(second[7]).toBeCloseTo(0.3);
  expect(Array.from(second.slice(70, 73))).toEqual(f32([-1, .45, 1]));
  expect(sense.read(30, 27, car, route, 1, style, still, open).slice(6, 8)).toEqual(new Float32Array(2));
  sense.remember(1, 1, 1);
  const another = sense.read(30, 30, current, { ...route }, 1, style, still, open);
  expect(Array.from(another.slice(70, 73))).toEqual([0, 0, 0]);
  expect(another[7]).toBe(0);
});

test("twelve motion and route inputs keep their trained values", () => {
  const bends = {
    x: [-5, 0, 4, 14, 15, 18, 17, 17, 9, 4], z: [-5, -1, 3, 8, 8, 13, 34, 54, 54, 61],
    pace: [9, 11, 12, 9, 6, 6, 5, 4, 4, 3],
  };
  const first = { x: 3.2, z: 1.4, yaw: Math.PI - .4, speed: 12, along: 11.5 };
  const sense = new RoadSkillSense(ground), columns = [5, 6, 7, 11, 73, 75, 77, 81, 89, 105, 106, 107];
  sense.read(30, 30, first, bends, 2, style, still, open);
  const out = sense.read(30, 33, { ...first, x: 2.1, z: .3, yaw: -Math.PI + .11 }, bends, 2, style, still, open);
  expect(columns.map(c => out[c])).toEqual([
    0.38333332538604736, -0.9725955724716187, 1, 0.3125, 0.039802879095077515, 0.30000001192092896,
    0.27456963062286377, 0.29941850900650024, 0.27776041626930237, 0.7893892526626587, 0, 0,
  ]);
});

test("the actor sees movers two decisions late and brakes for current clearance", () => {
  const weights = new Array<number>(4 * WIDTH).fill(0);
  weights[23] = 0.5;
  weights[WIDTH + 69] = 1;
  weights[3 * WIDTH + 50] = 1;
  const actor = new RoadActor(actorNet(weights, [0, -0.5, 0.5, 0]), ground);
  const ego = { x: 10, z: 10, yaw: 0, speed: 3, self: 17 };
  const vehicle: Mover = { x: 10, z: 18, r: 1, halfLength: 2, vx: 0, vz: 0, yaw: 0, car: true };
  const w: DrivingWorld = { ...still, movers: () => [{ ...vehicle, x: 11, z: 8, car: false }, vehicle] };
  const straight = {x: [10, 10], z: [10, 90]};
  const press = (tick: number) => ({...actor.keys(w, tick, ego, straight, 1, style, open)});
  const first = press(3), second = press(6), seen = press(9);
  expect([first.moveX, second.moveX, seen.moveX]).toEqual([-0, -0, -63]);
  expect([first.handbrake, second.handbrake, seen.handbrake]).toEqual([false, false, true]);
  expect(first.moveZ).toBeLessThan(0);
  expect(press(18).handbrake).toBe(false);
  const arrived = actor.keys(w, 21, { ...ego, z: 89, speed: 0 }, straight, 1, style, open);
  expect(arrived).toEqual({ moveX: 0, moveZ: 0, handbrake: true, next: 1, done: true, want: 0 });
});

test("the reader takes only the world-view driver with both corrections", () => {
  const file = actorFile(Array(4 * WIDTH).fill(0), [0, 0, 1, 0]);
  expect(readRoadActor(file)).toMatchObject({ layout: ROAD_ACTOR_LAYOUT.name, staticRecovery: Array(8).fill(0) });
  expect(typeof readRoadActor({ ...file, layout: "car-road-skill-v1" })).toBe("string");
  expect(typeof readRoadActor({ ...file, staticRecovery: [1, 2] })).toBe("string");
  expect(typeof readRoadActor({ ...file, footMovement: Array(8).fill(NaN) })).toBe("string");
  expect(typeof readRoadActor({ ...file, footMovement: undefined })).toBe("string");
  expect(typeof readRoadActor({ ...file, physicalFootSight: 1 })).toBe("string");
  expect(typeof readRoadActor({ ...file, physicalFootSight: undefined })).toBe("string");
});

test("packed recovery weights can reverse a car after its own fixed impact", () => {
  const net = actorNet(Array(4 * WIDTH).fill(0), [0, 0.6, 1, 0], { staticRecovery: [0, 0, 0, 0, 1.4, 1.8, 0, 0.1] });
  const world = flatWorld(2), actor = new RoadActor(net, world);
  const grid = new RoadObstacles(world), path = { x: [16, 16], z: [16, 50] };
  const ego = { x: 16, z: 16, yaw: 0, speed: 0, vx: 0, vz: 0 };
  const hit = { tick: 18, x: 16, z: 18, nx: 0, nz: -1 };
  expect(actor.keys(still, 18, ego, path, 1, style, grid).moveZ).toBe(76);
  const struck = { ...ego, lastStaticCrash: hit };
  expect(actor.keys(still, 21, struck, path, 1, style, grid).moveZ).toBeLessThan(0);
  expect(actor.keys(still, 141, struck, path, 1, style, grid).moveZ).toBe(76);
});

test("a fallen lamp stops a wheel while the driver can still see beyond it", () => {
  const w = flatWorld(2), grid = new RoadObstacles(w);
  expect(grid.blockedAt(39, 61)).toBe(false);
  const ref = w.structs.add(w.kind("core:zzstreet_lamp_fallen"), 40, 0, 58, 16384, 0, 10000);
  expect(grid.builtAt(39, 61)).toBe(false);
  expect(grid.blockedAt(39, 61)).toBe(true);
  expect(grid.stepInCell(40, 60, 4)).toBe(true);
  expect(grid.builtAt(39, 61)).toBe(false);
  w.structs.remove(ref);
  expect(grid.stepInCell(40, 60, 4)).toBe(false);
  expect(grid.blockedAt(39, 61)).toBe(false);
  expect(grid.blockedAt(Infinity, 61)).toBe(true);
});

test("only the trained route steers around a step that its wheels cannot climb", () => {
  const world: DrivingWorld = {
    rate: 30, sizeX: 80, sizeZ: 80, ground: () => GROUND_CLASS.ASPHALT,
    water: () => 0, blocked: () => false,
  };
  const grid = {
    stepInCell: (x: number, z: number) => x >= 32 && x <= 48 && z >= 32 && z <= 48,
    streetCost: () => 0,
  };
  const ordinary = () => findRoute(world, 8, 40, 72, 40);
  const first = ordinary()!;
  const trained = findRoute(world, 8, 40, 72, 40, [], undefined, undefined, undefined, undefined, grid)!;
  expect(trained.z.some(z => z < 32 || z > 48)).toBe(true);
  expect(first.z.every(z => z >= 32 && z <= 48)).toBe(true);
  expect(ordinary()).toEqual(first);
});

test("a trained route prices streets and lots only while the sector is held", () => {
  const world = flatWorld(2), grid = new RoadObstacles(world);
  const side = {kerb: 4, verge: 1, walk: 2, kinds: 1};
  const streets = world.hf.streets = new StreetSectors();
  const fee = (x: number, z: number) => grid.streetCost(x, z, 3, 7);
  expect(fee(30, 40)).toBe(0);
  streets.put(0, {
    x0: 0, z0: 0, corners: [],
    stretches: [{type: 1, flags: 0, seed: 4, sides: [side, side], xz: Float64Array.of(0, 32, 60, 32)}],
  }, 0, 0, 2, 2);
  expect(fee(30, 32)).toBe(0);
  expect(fee(30, 36)).toBe(7);
  expect(fee(30, 38)).toBe(3);
  expect(fee(30, 60)).toBe(7);
  expect(fee(90, 90)).toBe(0);
  streets.drop(0);
  expect(fee(30, 38)).toBe(0);
});

test("the mover view remembers all six slots and each observed heading", () => {
  const sense = new RoadSkillSense(ground), ego = { x: 20, z: 20, yaw: 0, speed: 3, self: 17 };
  const road = { x: [20, 20], z: [20, 100] }, grid = open;
  const movers: Mover[] = Array.from({length: 6}, (_, i) => ({
    x: 20 + i % 3, z: 25 + i, r: i < 3 ? .35 : 1, halfLength: i < 3 ? 0 : 2, car: i >= 3,
    vx: 0, vz: 0, yaw: i < 3 ? 0 : Math.PI / 2,
  }));
  const w = { rate: 30, sizeX: 128, sizeZ: 128, ground: () => 1, water: () => 0, blocked: () => false, movers: () => movers };
  const observe = (t: number) => sense.read(30, t, ego, road, 1, style, w, grid);
  const first = observe(3);
  expect(first[68]).toBe(0);
  movers[5]!.yaw = -Math.PI / 2;
  observe(6);
  const seen = observe(9);
  expect([0, 1, 2, 3, 4, 5].map(i => seen[15 + i * 9 + 8])).toEqual([1, 1, 1, 1, 1, 1]);
  expect([seen[65], seen[118], seen[119]]).toEqual(f32([1, -2 / 6, 10 / 30]));
  expect(observe(12)[65]).toBe(-1);
  movers.length = 0;
  observe(15); observe(18);
  const hidden = observe(21);
  expect(hidden[67]).toBe(Math.fround(3 / 90));
  expect(hidden[68]).toBe(1);
});

test("the driver sees a new wheel obstacle on the current turn", () => {
  const full = new RoadSkillSense(ground);
  const mover = { x: 20, z: 38, yaw: 0, r: 1, halfLength: 1.5, vx: 0, vz: 0, car: true };
  const w = { rate: 30, sizeX: 128, sizeZ: 128, ground: () => 1, water: () => 0, blocked: () => false, movers: () => [mover] };
  let blocked = false;
  const grid = { builtAt: () => false, blockedAt: (_x: number, z: number) => blocked && z > 25 };
  const ego = { x: 20, z: 20, yaw: 0, speed: 4 }, road = {x: [20, 20], z: [20, 80]};
  const seen = (tick: number) => full.read(30, tick, ego, road, 1, style, w, grid);
  const initial = seen(3);
  expect(initial[69]).toBe(Math.fround(16 / 30));
  expect(initial[50]).toBe(0);
  seen(6);
  blocked = true;
  const current = seen(9);
  expect(current[69]).toBe(Math.fround(6 / 30));
  expect(current[50]).toBe(1);
  expect(current[115]).toBe(Math.fround(18 / 30));
});

test("car sight uses the sampled mover and keeps the original route clearance", () => {
  const candidate = {x: 20, z: 34, vx: 0, vz: 0, r: 1, halfLength: 2, yaw: Math.PI, car: true};
  const body = {...candidate, car: false, x: 19}, remote = {...candidate, z: 118};
  const ego = {...car, x: 20, z: 20, speed: 4, self: 17};
  const road = {x: [20, 20], z: [20, 110]};
  const w: DrivingWorld = {rate: 30, sizeX: 128, sizeZ: 128, ground: () => 1, water: () => 0,
    blocked: () => false, movers: () => [body, candidate, remote]};
  const grid = {builtAt: () => true, blockedAt: () => false};
  const stock = new RoadSkillSense(ground);
  let calls = 0;
  const active = new RoadSkillSense(ground, (x, z, m) => {
    expect([x,z]).toEqual([ego.x,ego.z]);
    expect(m).toBe(candidate);
    calls++;
    return true;
  });
  for (const tick of [3,6,9]) {
    const base = stock.read(30,tick,ego,road,1,style,w,grid);
    const seen = active.read(30,tick,ego,road,1,style,w,grid);
    expect(seen.slice(0,42)).toEqual(base.slice(0,42));
    expect(seen.slice(69,114)).toEqual(base.slice(69,114));
    expect(seen[69]).toBe(1);
    expect(base[50]).toBe(0);
    expect(seen[50]).toBe(Number(tick===9));
  }
  expect(calls).toBe(3);
  expect(active.read(30,12,ego,{...road},1,style,w,grid)[50]).toBe(0);
  expect(active.read(30,24,ego,road,1,style,w,grid)[50]).toBe(0);
});

test("a bounded car-height ray stops at solid walls", () => {
  const world = flatWorld(4);
  world.structs.add(world.kind("core:wall"),100,1.5,110,0,0,1);
  expect(carHeightVisible(world,100,100,{x:100,z:116})).toBe(false);
  expect(carHeightVisible(world,103,100,{x:103,z:116})).toBe(true);
  expect(carHeightVisible(world,103,100,{x:103,z:100})).toBe(true);
  expect(carHeightVisible(world,20,20,{x:20,z:111})).toBe(false);
  expect(carHeightVisible(world,NaN,100,{x:103,z:116})).toBe(false);
  expect(carHeightVisible(world,103,100,{x:103,z:Infinity})).toBe(false);
});

test("the surrounding map reaches the network", () => {
  const world = flatWorld(), grid = new RoadObstacles(world);
  const weights = Array(4 * WIDTH).fill(0);
  weights.fill(.5, 120, WIDTH - 3);
  const actor = new RoadActor(actorNet(weights, [0, .6, 1, 0]), world);
  const sense = new RoadSkillSense(world);
  const ego = { x: 32, z: 32, yaw: 0, speed: 6, self: 1 };
  const road = { x: [32, 32], z: [32, 70] };
  const mover = { x: 32, z: 55, r: 1, halfLength: 2, yaw: 0, vx: 0, vz: 1, car: true };
  const view: DrivingWorld = { ...still, movers: () => [mover] };
  expect(Math.abs(actor.keys(view, 3, ego, road, 1, style, grid).moveX)).toBe(0);
  expect(sense.read(30, 3, ego, road, 1, style, view, grid).subarray(120, WIDTH)).toEqual(new Float32Array(59));
  world.structs.add(world.kind("core:wall"), 37, 1.5, 28, 0, 0, 1);
  expect(sense.read(30, 6, ego, road, 1, style, view, grid).subarray(120, WIDTH - 3).some(v => v === 1)).toBe(true);
  const nearWall = actor.keys(view, 6, ego, road, 1, style, grid);
  expect(nearWall.moveX).toBeLessThan(0);
  expect(nearWall.moveZ).toBe(76);
});

test("the actor gives the arc decider its next route point, not another car's aim", () => {
  const actor = new RoadActor(actorNet(new Array<number>(4 * WIDTH).fill(0), [0, 0, 0, 0]), ground);
  [aim.x, aim.z] = [500, 500];
  const k = actor.keys(still, 3, { x: 10, z: 10, yaw: 0, speed: 3 }, { x: [10, 10, 30], z: [10, 40, 60] }, 1, style, open);
  expect([aim.x, aim.z]).toEqual([10, 40]);
  expect(k.next).toBe(1);
});

test("weights that cannot be read give the hand driver, read and told once", () => {
  let reads = 0;
  const said: string[] = [], tell = (why: string) => void said.push(why);
  const gone = trainedDrivers(ground, () => (reads++, JSON.parse("{")), tell);
  const refused = trainedDrivers(ground, () => ({ layout: "car-road-skill-v1" }), tell);
  const drivers = [gone(), gone(), refused()];
  expect(drivers.map((d) => d instanceof Driver && !(d instanceof TrainedRoadDriver))).toEqual([true, true, true]);
  expect([reads, said.length]).toEqual([1, 2]);
});

test("a stalled network hands over after six seconds of asking, counted again after a gap or a reset", () => {
  const net = actorNet(new Array<number>(4 * WIDTH).fill(0), [0, 0, 0, 0]);
  const w: DrivingWorld = { ...still, movers: () => [] };
  const fresh = (): TrainedRoadDriver => {
    const d = new TrainedRoadDriver(net, new RoadObstacles(ground), ground);
    d.style = { ...d.style, intent: "cruise" };
    return d;
  };
  const at = { x: 40, z: 40, yaw: 0, speed: 0, along: 0 };
  const ask = (d: TrainedRoadDriver, from: number, to: number): boolean => {
    for (let tick = from; tick <= to; tick += 3) d.turn(w, tick, at, 40, 90, () => false);
    return d.policy === null;
  };
  // Asked without a break, a network that never pedals gives the wheel to the hand driver.
  expect(ask(fresh(), 3, 240)).toBe(true);
  // Two seconds unasked start the clock again: 150 ticks either side is short of six seconds.
  const gap = fresh();
  expect([ask(gap, 3, 150), ask(gap, 211, 360)]).toEqual([false, false]);
  // A new trip after a hand-over starts with the network at the wheel.
  const handed = fresh();
  ask(handed, 3, 240);
  handed.reset();
  expect(ask(handed, 243, 246)).toBe(false);
});
