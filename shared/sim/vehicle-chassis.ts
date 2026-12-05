// Four fixed substeps, unilateral wheel springs, and one freely rotating rigid chassis.
import { TICK_DT } from "../coords.ts";
import { quatRotate } from "../math/quat.ts";
import { approach, clamp, detAtan2, detCos, detSin, len3, wrapAngle } from "../math/scalar.ts";
import { resolveVehicleContacts, separateVehicleOverlap, type VehicleContactQueries } from "./vehicle-contact.ts";
import { DEFAULT_DRIVETRAIN, stepDrivetrain } from "./vehicle-drivetrain.ts";
import { vehicleRotation } from "./vehicle-frame.ts";
import { vehicleWouldRun } from "./vehicle-presentation.ts";
import { applyVehicleImpulse, integrateVehiclePose, vehicleMassProperties, vehiclePointInverseMass, vehiclePointVelocity } from "./vehicle-rigid.ts";
import { cornerForce, pedalGrip, steerLock } from "./vehicle-tyre.ts";
import { hullAtRest } from "./vehicle-hull-rest.ts";
import { holdParkedTyres } from "./vehicle-tyre-static.ts";
import { applyCarWater, dragCarInWater } from "./vehicle-water.ts";
import { applyThrusters, beginThrusterTick, endThrusterTick, thrustActive } from "./vehicle-thrusters.ts";
import type { CarState, VehicleInput, VehicleSpec, VehicleState, VehicleStep, VehicleSurface, VehicleWorld } from "./vehicle.ts";
import { validateVehicleSpec } from "./vehicle-checks.ts";

const q = new Float64Array(4), up = new Float64Array(3), ahead = new Float64Array(3), local = new Float64Array(3), pointV = new Float64Array(3);
interface Wheel { x: number; y: number; z: number; nx: number; ny: number; nz: number; load: number; offset: number; closing: number; front: boolean; surface: VehicleSurface }
const command = (n: number, lo: number, hi: number): number => Number.isFinite(n) ? clamp(n, lo, hi) : 0;


function wheelSupports(s: VehicleState, p: VehicleSpec, w: VehicleWorld, mass: number, wheels: Wheel[]): void {
  wheels.length = 0;
  if (up[1]! < .15) return;
  const travel = p.suspensionTravel ?? .18, mount = p.wheelRadius + travel, gravity = p.gravity ?? 18;
  const frequency = (p.suspensionFrequency ?? 10) * Math.sqrt((p.mass ?? 1100) / mass), damping = p.suspensionDamping ?? .85;
  const axleCount = p.axles?.length ?? 2;
  for (let i = 0; i < axleCount; i++) for (let side = -1; side <= 1; side += 2) {
    const axle = p.axles?.[i], z = axle?.z ?? (i === 0 ? .5 : -.5) * p.wheelbase;
    const x = side * (axle?.track ?? p.track) / 2;
    quatRotate(q, 0, x, mount, z, local, 0);
    const ox = s.x + local[0]!, oy = s.y + local[1]!, oz = s.z + local[2]!;
    let hit = w.wheelRay(ox, oy, oz, -up[0]!, -up[1]!, -up[2]!, mount + travel, p);
    let sample = 0, distance = hit?.distance ?? Infinity;
    // The leading tyre arc reaches a kerb before the axle ray; its rise follows the wheel circle.
    const lead = p.wheelRadius * .7 * (s.gear < 0 ? -1 : 1), lift = p.wheelRadius - Math.sqrt(p.wheelRadius * p.wheelRadius - lead * lead);
    const edge = w.wheelRay(ox + ahead[0]! * lead, oy + ahead[1]! * lead, oz + ahead[2]! * lead, -up[0]!, -up[1]!, -up[2]!, mount + travel, p);
    if (edge && edge.distance + lift < distance) { hit = edge; distance = edge.distance + lift; sample = lead; }
    if (!hit || hit.ny < .25 || hit.surface.grip < 0) continue;
    const alignment = hit.nx * up[0]! + hit.ny * up[1]! + hit.nz * up[2]!;
    if (alignment <= .25) continue;
    const px = ox + ahead[0]! * sample - up[0]! * hit.distance, py = oy + ahead[1]! * sample - up[1]! * hit.distance, pz = oz + ahead[2]! * sample - up[2]! * hit.distance;
    vehiclePointVelocity(s, p, px, py, pz, pointV);
    const compression = mount - distance, speed = pointV[0]! * hit.nx + pointV[1]! * hit.ny + pointV[2]! * hit.nz;
    // Preload holds the authored resting wheel height; neither springs nor dampers may pull on the road.
    const stop = Math.max(0, compression - Math.min(travel * .65, p.clearance * .65));
    // A grazing ray carries only the part of the spring load the tilted tyre can transmit.
    const load = Math.min(1, (alignment - .25) * 4) * mass * (axle?.loadShare ?? .5) / 2 * clamp(gravity + frequency * frequency * compression - 2 * damping * frequency * speed + stop * 2400, 0, gravity * 16);
    wheels.push({ x: px, y: py, z: pz, nx: hit.nx, ny: hit.ny, nz: hit.nz, load, offset: -compression,
      closing: Math.max(0, -speed), front: i === 0, surface: hit.surface });
  }
}


type ChassisState = VehicleState & Partial<Pick<CarState, "engineCondition" | "engineOn" | "hullCondition" | "flooding">>;

type TickState = VehicleState & Required<Pick<CarState, "engineCondition" | "engineOn" | "hullCondition" | "flooding">>;

/** One body's tick, split so a tractor and its trailer can take their substeps in turn (vehicle-hitch.ts). */
export interface VehicleTick {
  s: TickState; input: VehicleInput; p: VehicleSpec; w: VehicleWorld; result: VehicleStep; contacts: VehicleContactQueries<VehicleState>;
  throttle: number; steer: number; brake: number; gravity: number; mass: number; ix: number; iy: number; iz: number; massRatio: number;
  drivetrain: NonNullable<VehicleSpec["drivetrain"]>; thrusters: VehicleSpec["thrusters"]; restingContact: boolean; parkedTyres: boolean; quietStart: boolean; beforeFuel: number;
  startX: number; startY: number; startZ: number; startQx: number; startQy: number; startQz: number; startQw: number;
  /** The tyres on the ground this substep: this tick's own, so a pair stepped together never reads the other's. */
  wheels: Wheel[];
}

export function beginVehicleTick(s: ChassisState, input: VehicleInput, p: VehicleSpec, w: VehicleWorld): VehicleTick {
  const result: VehicleStep = { blocked: null, impactSpeed: 0, landSpeed: 0, fuelUsed: 0, surface: "air", water: false, immersion: 0 };
  const contacts: VehicleContactQueries<VehicleState> = {
    contact: (from, to) => w.contact(from, to, p),
    hullSlide: (from, to) => !w.contact(from, to, p, .025),
    penetration: at => w.penetration(at, p),
    breakContact: w.breakContact ? (state, hit) => w.breakContact!(state, p, hit) : undefined,
  };
  const throttle = command(input.throttle, -1, 1), steer = command(input.steer, -1, 1), brake = command(input.brake, 0, 1);
  const beforeFuel = s.fuel, gravity = p.gravity ?? 18;
  const { mass, ix, iy, iz } = vehicleMassProperties(p, s), massRatio = (p.mass ?? 1100) / mass;
  const drivetrain = p.drivetrain ?? DEFAULT_DRIVETRAIN;
  s.engineCondition ??= 1; s.hullCondition ??= 1; s.flooding ??= 0; s.engineOn ??= s.fuel > 0;
  if (!vehicleWouldRun(s.fuel, s.engineCondition, s.hullCondition, 0) || input.pilot === false) s.engineOn = false;
  else if (Math.abs(throttle) > .01) s.engineOn = true;
  const thrusters = p.thrusters;
  if (thrusters) beginThrusterTick(s, input.pilot === false ? { throttle: 0, steer: 0 } : { boost: input.boost, burst: input.burst, throttle, steer }, thrusters);
  vehicleRotation(s, q);
  return { s: s as TickState, input, p, w, result, contacts, throttle, steer, brake, gravity, mass, ix, iy, iz, massRatio, drivetrain, thrusters, restingContact: false, parkedTyres: false, quietStart: s.grounded && !s.vx && !s.vy && !s.vz && !s.pitchRate && !s.yawRate && !s.rollRate, beforeFuel,
    startX: s.x, startY: s.y, startZ: s.z, startQx: q[0]!, startQy: q[1]!, startQz: q[2]!, startQw: q[3]!, wheels: [] };
}

/** Substep `substep` of four. */
export function vehicleSubstep(t: VehicleTick, substep: number): void {
  const { s, input, p, w, result, contacts, throttle, steer, brake, gravity, mass, ix, iy, iz, massRatio, drivetrain, thrusters, wheels } = t, dt = TICK_DT / 4;
  integrateVehiclePose(s, p, 0); vehicleRotation(s, q);
  if (substep === 0) separateVehicleOverlap(s, contacts);
  quatRotate(q, 0, 0, 1, 0, up, 0); quatRotate(q, 0, 0, 0, 1, ahead, 0);
  const prior = { ...s }, wasGrounded = s.grounded;
  const water = applyCarWater(s, p, w, dt);
  result.water ||= water.immersion > .001; result.immersion = Math.max(result.immersion ?? 0, water.immersion);
  const forward = s.vx * ahead[0]! + s.vy * ahead[1]! + s.vz * ahead[2]!;
  wheelSupports(s, p, w, mass, wheels);
  const limit = steerLock(p, forward, wheels[0]?.surface.grip, input.handbrake);
  const slew = p.tyre && !input.handbrake ? Math.min(p.steerRate, limit / p.tyre.steerTime) : p.steerRate;
  let wanted = steer * limit;
  if (p.tyre?.steerAlign && !input.handbrake && forward > 18 && wheels.length) {
    const side = (up[1]! * ahead[2]! - up[2]! * ahead[1]!) * s.vx + (up[2]! * ahead[0]! - up[0]! * ahead[2]!) * s.vy + (up[0]! * ahead[1]! - up[1]! * ahead[0]!) * s.vz;
    wanted += p.tyre.steerAlign * detAtan2(side + s.yawRate * p.wheelbase / 2, forward) * Math.min(1, (forward - 18) / 7);
    wanted = clamp(wanted, -p.maxSteer, p.maxSteer);
  }
  s.steering = approach(s.steering, wanted, slew * (steer === 0 ? 1.35 : 1) * dt);
  s.grounded = wheels.some(wheel => wheel.load > mass * gravity * .01);
  const mechanical = stepDrivetrain(s, { throttle, forward, wheelRadius: p.wheelRadius, running: s.engineOn, kickDown: !!p.tyre,
    disengaged: brake > 0 || input.handbrake || !s.grounded || water.immersion > .75, neutral: input.neutral === true }, drivetrain, dt);
  const spent = Math.min(s.fuel, s.engineOn ? Math.abs(throttle) * p.fuelPerSecond * dt : 0); s.fuel -= spent;
  if (!(thrusters && thrustActive(s.thrust ?? 0)) && wheels.length === 0 && prior.grounded && (water.immersion === 0 || s.flooding >= .999) && len3(s.vx, s.vy, s.vz) < .001 && len3(s.pitchRate, s.yawRate, s.rollRate) < .001) {
    if (t.restingContact || hullAtRest(s, p, w, true, false)) {
      t.restingContact = true;
      s.grounded = true; result.surface = "ground";
      s.vx = s.vy = s.vz = s.pitchRate = s.yawRate = s.rollRate = s.rideVelocity = 0; return;
    }
  }
  s.vy -= gravity * dt;
  if (thrusters) applyThrusters(s, p, thrusters, ahead, w, dt);
  if (p.downforce && forward > 0 && water.immersion === 0) {
    // Acting at the centre of mass loads the suspension naturally. Do not create a levelling torque in flight.
    const impulse = p.downforce * forward * forward * dt / mass;
    s.vx -= up[0]! * impulse; s.vy -= up[1]! * impulse; s.vz -= up[2]! * impulse;
  }
  let totalLoad = 0, averageOffset = 0, normalX = 0, normalY = 0, normalZ = 0;
  for (const wheel of wheels) {
    totalLoad += wheel.load; averageOffset += wheel.offset;
    normalX += wheel.nx; normalY += wheel.ny; normalZ += wheel.nz;
    applyVehicleImpulse(s, p, wheel.x, wheel.y, wheel.z, wheel.nx * wheel.load * dt, wheel.ny * wheel.load * dt, wheel.nz * wheel.load * dt);
    if (!wasGrounded) result.landSpeed = Math.max(result.landSpeed, wheel.closing);
  }
  const previousOffset = s.rideOffset;
  s.rideOffset = wheels.length ? clamp(averageOffset / wheels.length, -(p.suspensionTravel ?? .18), p.suspensionTravel ?? .18) : p.suspensionTravel ?? .18;
  s.rideVelocity = (s.rideOffset - previousOffset) / dt;
  if (wheels.length) {
    const sn = detSin(s.yaw), cs = detCos(s.yaw);
    s.groundPitch = detAtan2(-(normalX * sn + normalZ * cs), normalY);
    s.groundRoll = detAtan2(normalX * cs - normalZ * sn, normalY);
    result.surface = wheels.reduce((least, wheel) => wheel.surface.grip < least.grip ? wheel.surface : least, wheels[0]!.surface).id;
  }
  const pedal = brake * (.25 + .75 * brake);
  const serviceBrake = p.brake * massRatio * Math.max(pedal, mechanical.opposingBrake);
  const tyreState = { ...s };
  const speed = len3(s.vx, s.vy, s.vz);
  const rollingHold = p.tyre ? speed < 1.5 : Math.abs(forward) < 4;
  const staticParking = serviceBrake > 0 && speed < (p.tyre?.brakeHold ?? 8) || input.handbrake && (input.pilot === false || rollingHold) ||
    Math.abs(mechanical.drive) < .01 && speed < .01;
  if (!staticParking) for (const wheel of wheels) {
    if (wheel.load <= 0) continue;
    const steering = wheel.front ? s.steering : 0;
    quatRotate(q, 0, detSin(steering), 0, detCos(steering), local, 0);
    const dot = local[0]! * wheel.nx + local[1]! * wheel.ny + local[2]! * wheel.nz;
    let fx = local[0]! - dot * wheel.nx, fy = local[1]! - dot * wheel.ny, fz = local[2]! - dot * wheel.nz;
    const length = len3(fx, fy, fz); if (length < .01) continue;
    fx /= length; fy /= length; fz /= length;
    const sx = wheel.ny * fz - wheel.nz * fy, sy = wheel.nz * fx - wheel.nx * fz, sz = wheel.nx * fy - wheel.ny * fx;
    vehiclePointVelocity(tyreState, p, wheel.x, wheel.y, wheel.z, pointV);
    let along = pointV[0]! * fx + pointV[1]! * fy + pointV[2]! * fz;
    const side = pointV[0]! * sx + pointV[1]! * sy + pointV[2]! * sz;
    const share = wheel.load / Math.max(totalLoad, 1), grip = wheel.load / gravity * wheel.surface.grip * (wheel.front ? p.frontGrip ?? 1.08 : p.rearGrip ?? 1.05);
    const resistance = wheel.surface.rolling * mass + wheel.surface.drag * along * along * mass * (p.dragScale ?? 1) + mechanical.engineDrag;
    let torqueShare = share;
    if (p.frontDriveShare !== undefined) {
      const rearWheels = 2 * ((p.axles?.length ?? 2) - 1);
      torqueShare = wheel.front ? p.frontDriveShare / 2 : (1 - p.frontDriveShare) / rearWheels;
    }
    let drive = s.engineOn ? mechanical.drive * (p.drivetrain ? 1 : p.acceleration / 8) * torqueShare : 0;
    drive = clamp(drive, -grip * .95, grip * .95);
    if (drive > 0) drive = Math.min(drive, Math.max(0, resistance * share + (p.maxForward - forward) / dt * mass * share));
    else if (drive < 0) drive = Math.max(drive, Math.min(0, -resistance * share + (-p.maxReverse - forward) / dt * mass * share));
    const braking = Math.max(serviceBrake, input.handbrake && !wheel.front ? p.brake * massRatio * 1.6 : 0);
    let stoppingMass = mass * share;
    if (braking > 0 && Math.abs(along) < .5) {
      vehiclePointVelocity(s, p, wheel.x, wheel.y, wheel.z, pointV);
      along = pointV[0]! * fx + pointV[1]! * fy + pointV[2]! * fz;
      stoppingMass = 1 / vehiclePointInverseMass(s, p, wheel.x, wheel.y, wheel.z, fx, fy, fz);
    }
    const slowing = Math.min(Math.abs(along) * stoppingMass / dt, (braking * mass + resistance) * share);
    const longBudget = input.handbrake && Math.abs(along) < .5 ? Math.max(grip, wheel.load * 1.3 * clamp(wheel.surface.grip / 7, 0, 1)) : grip * (braking > 0 ? 1.6 : 1);
    let lateralDemand = -side * (p.corneringStiffness ?? 7) * mass * share;
    if (p.tyre?.peakSlip && !input.handbrake && Math.abs(along) > 18) {
      const blend = Math.min(1, (Math.abs(along) - 18) / 7);
      const linear = clamp(lateralDemand, -grip, grip);
      lateralDemand = linear + blend * (cornerForce(lateralDemand, side, along, grip, p.tyre) - linear);
    }
    let cap = longBudget;
    if (p.tyre && !(input.handbrake && !wheel.front)) {
      const reserve = braking > 0 ? (wheel.front ? p.tyre.frontAntiLock : p.tyre.rearAntiLock) : (wheel.front ? p.tyre.frontTraction : p.tyre.rearTraction);
      cap *= pedalGrip(lateralDemand / Math.max(grip, 1), reserve);
    }
    const longitudinal = clamp(drive - Math.sign(along) * slowing, -cap, cap);
    const use = Math.min(.98, Math.abs(longitudinal) / Math.max(longBudget, 1));
    const lateralBudget = grip * Math.sqrt(1 - use * use) * (!wheel.front && input.handbrake ? p.handbrakeGrip ?? .18 : 1);
    const sideForce = clamp(lateralDemand, -lateralBudget, lateralBudget);
    applyVehicleImpulse(s, p, wheel.x, wheel.y, wheel.z, (fx * longitudinal + sx * sideForce) * dt, (fy * longitudinal + sy * sideForce) * dt, (fz * longitudinal + sz * sideForce) * dt);
  }
  const supportedRest = staticParking && holdParkedTyres(s, p, wheels, serviceBrake > 0, input.handbrake, dt);
  t.parkedTyres = supportedRest || staticParking && input.handbrake && wheels.length === 2 * (p.axles?.length ?? 2) && wheels.every(wheel => wheel.load > mass * gravity * .01 && wheel.surface.grip > 0);
  // Body-axis angular momentum transport, plus finite damping; no target upright attitude or air control.
  const wx = -s.pitchRate, wy = s.yawRate, wz = s.rollRate;
  s.pitchRate += (iz - iy) * wy * wz / ix * dt;
  s.yawRate += (iz - ix) * wz * wx / iy * dt;
  s.rollRate += (ix - iy) * wx * wy / iz * dt;
  s.yawRate *= Math.max(0, 1 - (s.grounded ? p.yawDamping ?? .8 : .08) * dt);
  const air = Math.max(0, 1 - (p.airDrag ?? .04) * dt);
  if (!s.grounded) { s.vx *= air; s.vz *= air; }
  dragCarInWater(s, water.immersion, dt);
  if (supportedRest && water.immersion === 0 && len3(s.vx, s.vy, s.vz) < .002 && len3(s.pitchRate, s.yawRate, s.rollRate) < .002 && Math.abs(s.rideVelocity) < .002) {
    s.vx = s.vy = s.vz = s.pitchRate = s.yawRate = s.rollRate = s.rideVelocity = 0;
  }
  s.vx = clamp(s.vx, -120, 120); s.vy = clamp(s.vy, -100, 100); s.vz = clamp(s.vz, -120, 120);
  s.pitchRate = clamp(s.pitchRate, -12, 12); s.yawRate = clamp(s.yawRate, -12, 12); s.rollRate = clamp(s.rollRate, -12, 12);
  integrateVehiclePose(s, p, dt);
  if (resolveVehicleContacts(s, prior, p, contacts, dt, result)) s.vx = s.vy = s.vz = 0;
  integrateVehiclePose(s, p, 0);
  s.vx = clamp(s.vx, -120, 120); s.vy = clamp(s.vy, -100, 100); s.vz = clamp(s.vz, -120, 120);
  s.pitchRate = clamp(s.pitchRate, -12, 12); s.yawRate = clamp(s.yawRate, -12, 12); s.rollRate = clamp(s.rollRate, -12, 12);
  s.wheelAngle = wrapAngle(s.wheelAngle + forward * dt / p.wheelRadius);
}

export function endVehicleTick(t: VehicleTick): VehicleStep {
  const { s, p, w, result, contacts, thrusters, beforeFuel, startX, startY, startZ, startQx, startQy, startQz, startQw, wheels } = t;
  if (thrusters) endThrusterTick(s, thrusters);
  const speed = len3(s.vx, s.vy, s.vz), rate = len3(s.pitchRate, s.yawRate, s.rollRate);
  vehicleRotation(s, q);
  const turned = 1 - Math.abs(startQx * q[0]! + startQy * q[1]! + startQz * q[2]! + startQw * q[3]!);
  const still = turned < 1e-6 && len3(s.x - startX, s.y - startY, s.z - startZ) < .008;
  const onHull = !wheels.length || still && (!!result.blocked || t.parkedTyres && speed > .04);
  if (!t.restingContact && onHull && (speed < .4 && rate < .4 || still && speed < 1 && rate < 1.5)) {
    separateVehicleOverlap(s, contacts);
    if ((!result.water || s.flooding >= .999) && hullAtRest(s, p, w, still, t.parkedTyres)) {
      if (still && t.quietStart) {
        s.x = startX; s.y = startY; s.z = startZ;
        s.qx = startQx; s.qy = startQy; s.qz = startQz; s.qw = startQw;
      }
      s.grounded = true; s.vx = s.vy = s.vz = s.pitchRate = s.yawRate = s.rollRate = s.rideVelocity = 0;
    }
  }
  result.fuelUsed = beforeFuel - s.fuel;
  if (result.water) result.surface = "water";
  if (!s.engineOn && s.engineRpm < .01) s.engineRpm = 0;
  return result;
}

export function stepVehicle(s: ChassisState, input: VehicleInput, p: VehicleSpec, w: VehicleWorld): VehicleStep {
  const t = beginVehicleTick(s, input, p, w);
  for (let substep = 0; substep < 4; substep++) vehicleSubstep(t, substep);
  return endVehicleTick(t);
}

export function createVehicle(s: VehicleSpec, x: number, y: number, z: number, yaw = 0, fuel = s.fuelCapacity): CarState {
  validateVehicleSpec(s);
  if (![x, y, z, yaw, fuel].every(Number.isFinite) || fuel < 0 || fuel > s.fuelCapacity) throw new Error("invalid vehicle state");
  return { x, y, z, yaw, pitch: 0, roll: 0, qx: 0, qy: detSin(yaw / 2), qz: 0, qw: detCos(yaw / 2),
    engineCondition: 1, engineOn: fuel > 0, hullCondition: 1, flooding: 0, vx: 0, vy: 0, vz: 0, grounded: true,
    yawRate: 0, pitchRate: 0, rollRate: 0, groundPitch: 0, groundRoll: 0,
    rideOffset: 0, rideVelocity: 0, steering: 0, wheelAngle: 0, fuel,
    gear: 0, engineRpm: fuel > 0 ? (s.drivetrain ?? DEFAULT_DRIVETRAIN).idleRpm : 0, shiftTime: 0, payloadMass: 0 };
}
