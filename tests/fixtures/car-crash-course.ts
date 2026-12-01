import { COMPACT, COMPACT_VEHICLE } from "../../content/vehicles/compact.ts";
import { quatRotate } from "../../shared/math/quat.ts";
import { Body, BTN_JUMP } from "../../shared/sim/character.ts";
import { stepVehicleBody, vehicleStep } from "../../shared/sim/vehicle-body.ts";
import { vehicleRotation } from "../../shared/sim/vehicle-frame.ts";
import { Heightfield } from "../../shared/world/heightfield.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { carShapes } from "../../shared/world/vehicle-shapes.ts";

type Box = [number, number, number, number, number, number];
function world(boxes: Box[]) {
  const dims = { chunksX: 4, chunksZ: 4 }, hf = new Heightfield(dims, 1, -64, 1 / 256);
  hf.heights.fill(64 * 256);
  const halves = (axis: number) => new Float32Array([0, ...boxes.map(b => b[axis]!)]);
  const structs = new StructureStore(dims, halves(3), halves(4), halves(5));
  const walls = boxes.map(([x, y, z], i) => structs.add(i + 1, x, y, z, 0, 0, 1e6));
  return { hf, structs, walls };
}
function car(yaw = 0, pitch = 0, roll = 0) {
  const b = new Body(), q = new Float64Array(4);
  b.x = b.z = 64; b.y = 0; b.vehicle = true; b.fuel = COMPACT.fuelCapacity;
  const rad = Math.PI / 180;
  vehicleRotation({ x: 0, y: 0, z: 0, yaw: yaw * rad, pitch: pitch * rad, roll: roll * rad }, q);
  b.vehicleQx = q[0]!; b.vehicleQy = q[1]!; b.vehicleQz = q[2]!; b.vehicleQw = q[3]!;
  const point = new Float64Array(3), vertices: number[][] = [], hull = carShapes(COMPACT)[0]!.solid;
  for (let i = 0; i < hull.corners * 3; i += 3) {
    quatRotate(q, 0, hull.at[i]!, hull.at[i + 1]!, hull.at[i + 2]!, point, 0);
    vertices.push(Array.from(point));
  }
  b.y = -Math.min(...vertices.map(p => p[1]!));
  return { b, vertices, q };
}

export function leaning(pitch: number, roll: number) {
  const { b, vertices, q } = car(0, pitch, roll), axis = roll ? 0 : 2;
  const foot = vertices.filter(p => p[1]! < -b.y + .01);
  const com = new Float64Array(3);
  quatRotate(q, 0, 0, COMPACT.height * .35, 0, com, 0);
  const sign = Math.sign(com[axis]! - foot.reduce((sum, p) => sum + p[axis]!, 0) / foot.length);
  const wall = 64 + sign * (Math.max(...vertices.map(p => sign * p[axis]!)) + .26);
  b.y += .02; b.grounded = false;
  return { b, world: world([roll ? [wall, 4, 64, .25, 4, 6] : [64, 4, wall, 6, 4, .25]]) };
}
export function gap(pitch: number, drop = pitch ? 1.5 : .4) {
  const { b } = car(0, pitch);
  b.y += 3 + drop; b.grounded = false;
  return { b, world: world([[64, 1.5, 62.25, 6, 1.5, .25], [64, 1.5, 65.75, 6, 1.5, .25]]) };
}
export function perched(onAxle: boolean) {
  const { b } = car(); b.y += 1.3; b.grounded = false;
  return { b, world: world([[64, .5, onAxle ? 65 : 64, 6, .5, .15]]) };
}
export function kerb() {
  const { b } = car(0, 0, 180); b.y += .6; b.grounded = false;
  return { b, world: world([[67.3, .15, 64, 3, .15, 6]]) };
}
export function crash(speed: number, height: number, yaw = 0, heading = yaw) {
  const { b } = car(yaw); b.y = 0; b.z = 80; b.grounded = true;
  b.vx = speed * Math.sin(heading * Math.PI / 180); b.vz = speed * Math.cos(heading * Math.PI / 180);
  return { b, world: world([[64, height / 2, 90.5, 12, height / 2, .5]]), powered: true };
}
export function follow({ b, world, powered }: ReturnType<typeof leaning> & { powered?: boolean }, limit: number) {
  let settled = 0, restTick = -1, peak = b.y, peakSpeed = 0, impact = 0, rebound = 0, stuck = 0, longest = 0, farthest = b.z;
  for (let tick = 0; tick < limit; tick++) {
    const x = b.x, y = b.y, z = b.z, qx = b.vehicleQx, qy = b.vehicleQy, qz = b.vehicleQz, qw = b.vehicleQw;
    const drive = !!powered && tick < 20;
    stepVehicleBody(world, b, 0, drive ? 127 : 0, drive ? 0 : BTN_JUMP, COMPACT_VEHICLE, undefined, undefined, drive);
    const speed = Math.hypot(b.vx, b.vy, b.vz), rate = Math.hypot(b.vehiclePitchRate, b.vehicleYawRate, b.vehicleRollRate);
    const still = Math.hypot(b.x - x, b.y - y, b.z - z) < .001 && Math.abs(qx*b.vehicleQx + qy*b.vehicleQy + qz*b.vehicleQz + qw*b.vehicleQw) > .999999;
    stuck = still && speed > 2 ? stuck + 1 : 0; longest = Math.max(longest, stuck);
    settled = still && b.grounded && speed === 0 && rate === 0 && Math.abs(b.vehicleRideVelocity) < .001 && !drive ? settled + 1 : 0;
    peak = Math.max(peak, b.y); peakSpeed = Math.max(peakSpeed, speed); farthest = Math.max(farthest, b.z);
    impact = Math.max(impact, vehicleStep.impactSpeed); rebound = Math.max(rebound, -b.vz);
    if (settled === 10) { restTick = tick - 9; break; }
  }
  const up = 1 - 2 * (b.vehicleQx ** 2 + b.vehicleQz ** 2), forward = 2 * (b.vehicleQy * b.vehicleQz - b.vehicleQw * b.vehicleQx);
  const face = Math.abs(up) > .97 || Math.abs(up) < .08 && Math.abs(forward) < .08;
  return { restTick, face, peak, peakSpeed, impact, rebound, longest, farthest };
}
