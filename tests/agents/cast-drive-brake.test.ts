import { expect, test } from "bun:test";
import { CarCollisionBrake } from "../../shared/driving/collision-brake.ts";
import { BodyBrake } from "../../shared/driving/body-brake.ts";
import { RoadObstacles } from "../../shared/driving/road-obstacles.ts";
import { keys, type CarState, type Keys } from "../../shared/driving/drive.ts";
import { nodeForms } from "../../shared/world/nodes.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { flatWorld } from "../fixtures/world.ts";
import type { DrivingWorld, Mover } from "../../shared/driving/world.ts";

const ego: CarState = { x: 15, z: 15, yaw: 0, speed: 12, self: 7 };
const controls = (): Keys => ({ moveX: 17, moveZ: 107, handbrake: false, next: 1, want: 15, done: false });
const lead = (x = 15, z = 23, vx = 0, vz = 0): Mover =>
  ({ x, z, vx, vz, yaw: Math.atan2(vx, vz), r: 0.9, halfLength: 2, car: true });
function road(...nearby: Mover[]): DrivingWorld {
  return { sizeX: 256, sizeZ: 256, rate: 30, ground: () => 1, water: () => 0, blocked: () => false, movers: () => nearby };
}
function pedal(mover: Mover, car = ego, keys = controls()): number {
  new CarCollisionBrake().apply(road(mover), 10, car, keys);
  return keys.moveZ;
}

test("a crossing body stops the ordinary driver while a wall hides it", () => {
  const w = road({...lead(15,24), r:.35, halfLength:.35, car:false});
  for (const hidden of [false,true]) {
    const keys = controls();
    new BodyBrake().apply(w, {builtAt:() => hidden}, ego, keys);
    expect([keys.moveX,keys.moveZ,keys.handbrake]).toEqual([17,hidden ? 107 : -127,false]);
  }
});

test("the body brake holds a standing car before a pedestrian", () => {
  const body = {...lead(15,17.1), r:.35, halfLength:.35, car:false};
  const brake = new BodyBrake(), keys = controls();
  brake.apply(road(body),undefined,{...ego,speed:0,along:0},keys);
  expect([keys.moveX,keys.moveZ,keys.handbrake]).toEqual([17,0,true]);
  const reversing = {...controls(),moveX:0,moveZ:-100};
  brake.apply(road({...body,z:11.5}),undefined,{...ego,speed:3,along:-3},reversing);
  expect(reversing.moveZ).toBe(127);
});

test("route and network controls keep their steering and use the same service brake", () => {
  const route = keys(ego, { x: [15, 19, 21], z: [15, 83, 160] }, 1, false, 16);
  const w = road();
  w.movers = (x, z, range, self) => {
    expect([x, z, range, self]).toEqual([15, 15, 42, 7]);
    return [lead()];
  };
  for (const command of [route, controls()]) {
    const expected = { ...command, moveZ: -127 };
    expect(command.moveZ).toBeGreaterThan(-115);
    new CarCollisionBrake().apply(w, 19, ego, command);
    expect(command).toEqual(expected);
  }
});

test("cars brake for crossing or stopped vehicles inside their stopping distance", () => {
  expect(pedal(lead())).toBe(-127);
  expect(pedal(lead(8, 24, 9, 0))).toBe(-127);
  for (const miss of [lead(15, 48), lead(18, 23), lead(15, 11), lead(15, 23, 0, 14), { ...lead(), car: false }]) {
    expect(pedal(miss)).toBe(107);
  }
  expect(pedal(lead(), { ...ego, along: -12 })).toBe(107);
  expect(pedal(lead(), { ...ego, speed: 1.7 })).toBe(107);
  for (const edit of [{ done: true }, { handbrake: true }, { moveZ: -120 }]) {
    const command = { ...controls(), ...edit };
    expect(pedal(lead(), ego, { ...command })).toBe(command.moveZ);
  }
});

test("a wall hides a vehicle on the grid and with metre collision probes", () => {
  const wall = (x: number, z: number) => x === 15 && z >= 19 && z <= 20;
  const w = road(lead());
  for (const testWorld of [{ ...w, blocked: wall }, { ...w, raster: { builtAt: wall } }]) {
    const command = controls();
    new CarCollisionBrake().apply(testWorld, 1, ego, command);
    expect(command.moveZ).toBe(107);
  }
});

test("the brake uses observed sideways motion until the car or world jumps", () => {
  const w = road(lead()), brake = new CarCollisionBrake();
  const observe = (world: DrivingWorld, tick: number, x: number, z: number) => {
    const command = controls();
    brake.apply(world, tick, { ...ego, x, z }, command);
    return command.moveZ;
  };
  expect(observe(w, 0, 13, 15)).toBe(-127);
  expect(observe(w, 3, 15, 15)).toBe(107);
  expect(observe(w, 33, 15, 15)).toBe(-127);
  expect(observe(road(lead()), 36, 15, 15)).toBe(-127);
});

test("bad sensor readings leave the next visible car eligible for braking", () => {
  const w = { ...road({ ...lead(), x: NaN }, { ...lead(), z: Infinity }, { ...lead(), yaw: NaN }, lead()),
    raster: { builtAt: () => false } };
  const brake = new CarCollisionBrake(), command = controls();
  brake.apply(w, 10, { ...ego, z: NaN }, command);
  expect(command.moveZ).toBe(107);
  brake.apply(w, 11, ego, command);
  expect(command.moveZ).toBe(-127);
});

test("the obstacle view follows a structure or a mature tree when it changes", () => {
  const w = flatWorld(2), forms = nodeForms(w.reg), palm = w.kind("core:palm");
  const nodes = new StructureStore(w.dims, forms.halfX, forms.halfY, forms.halfZ, forms.soft, forms.parts);
  const sight = new RoadObstacles({ ...w, nodes });
  expect(sight.builtAt(41, 41)).toBe(false);
  const pillar = w.structs.add(w.kind("core:pillar"), 41, 3, 41, 0, 0, 1000);
  expect(sight.builtAt(40.1, 41.9)).toBe(true);
  expect(w.structs.remove(pillar)).toBe(true);
  expect(sight.builtAt(41, 41)).toBe(false);
  const mature = forms.first[palm]! + forms.steps[palm]! - 1;
  nodes.put(0, 0, mature, 41, 0, 41, 0, 0, 1, 1);
  expect(sight.builtAt(41, 41)).toBe(true);
  expect(nodes.remove(0)).toBe(true);
  expect(sight.builtAt(41, 41)).toBe(false);
  for (const [x, z] of [[NaN, 1], [1, Infinity], [-1, 0], [64, 128]]) expect(sight.builtAt(x!, z!)).toBe(true);
});
