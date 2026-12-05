// bun tools/vehicles/lab.ts [--base <git ref>] [--car <id> | --fleet] [--set tyre.frontAntiLock=.8]
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { ROAD_FLEET } from "../../content/vehicles/road-fleet.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { isWheelVehicle, type VehicleSpec, type VehicleState } from "../../shared/sim/vehicle.ts";
import { createVehicle, stepVehicle } from "../../shared/sim/vehicle-chassis.ts";
import { ASPHALT } from "../../shared/world/vehicle-surface.ts";
import { vehiclePlane } from "../../tests/fixtures/vehicle-plane.ts";

const road = vehiclePlane(ASPHALT), deg = 180 / Math.PI;
const speed = (s: VehicleState) => Math.hypot(s.vx, s.vz);
const along = (s: VehicleState) => s.vz * Math.cos(s.yaw) + s.vx * Math.sin(s.yaw);
const slip = (s: VehicleState) => Math.atan2(s.vx * Math.cos(s.yaw) - s.vz * Math.sin(s.yaw), Math.abs(along(s))) * deg;
const key = (s: VehicleState, p: VehicleSpec, throttle: number, steer: number, handbrake = false) =>
  stepVehicle(s, { throttle, steer, handbrake, brake: 0 }, p, road);

// Each run starts in a coupled gear at its stated speed, including the van's downhill entry into a stop.
function rolling(p: VehicleSpec, v: number) {
  const car = createVehicle(p, 0, 0, 0);
  car.payloadMass = 80;
  car.vz = v;
  const box = p.drivetrain!;
  const shaft = Math.abs(v) * 60 / (2 * Math.PI * p.wheelRadius) * box.finalDrive;
  let gear = 0;
  while (gear < box.forwardRatios.length - 1 && shaft * box.forwardRatios[gear]! > box.upshiftRpm) gear++;
  car.gear = v < 0 ? -1 : gear + 1;
  car.engineRpm = Math.max(box.idleRpm, shaft * (v < 0 ? box.reverseRatio : box.forwardRatios[gear]!));
  return car;
}

function stop(p: VehicleSpec, steer: number) {
  const car = rolling(p, 25);
  for (let tick = 0; tick < 300; tick++) {
    key(car, p, -1, steer);
    if (speed(car) < .12 || car.gear === -1) return car;
  }
  throw new Error("Brake course ran past its stop");
}

function slalom(p: VehicleSpec, entry: number): boolean {
  const car = rolling(p, entry);
  let gate = 0;
  for (let tick = 0; tick < 1200; tick++) {
    const z = 12 + 18 * gate, x = gate % 2 ? -1.5 : 1.5;
    const heading = Math.atan2(x - car.x, Math.max(1, z - car.z)) - car.yaw;
    key(car, p, along(car) < entry ? 1 : 0, Math.abs(heading) < .03 ? 0 : Math.sign(heading));
    if (Math.abs(slip(car)) > 40 || along(car) < entry * .8) return false;
    if (car.z >= z) {
      if (Math.abs(car.x - x) > 1.5) return false;
      if (++gate === 8) return true;
    }
  }
  return false;
}

// Compare the first upshift with the same corner held in first for six more ticks.
function shiftStep(p: VehicleSpec): number | null {
  const box = p.drivetrain!;
  const shiftSpeed = box.upshiftRpm * 2 * Math.PI * p.wheelRadius / (60 * box.finalDrive * box.forwardRatios[0]!);
  const car = rolling(p, Math.max(.1, shiftSpeed - 1));
  for (let tick = 0; tick < 120; tick++) {
    const held = { ...car };
    key(car, p, 1, 1);
    if (held.gear !== 1 || car.gear !== 2) continue;
    let peak = 0;
    for (let i = 0; i < 6; i++) {
      held.shiftTime = box.shiftCooldown - box.shiftDuration;
      key(held, p, 1, 1);
      if (i) key(car, p, 1, 1);
      peak = Math.max(peak, Math.abs(speed(car) * car.yawRate - speed(held) * held.yawRate));
    }
    return peak;
  }
  return null;
}

export function handlingRow(p: VehicleSpec) {
  const power = rolling(p, 10), tap = rolling(p, 30), hand = rolling(p, 20), coast = rolling(p, 15);
  const reverse = rolling(p, -p.maxReverse), turn = rolling(p, 25), recover = rolling(p, 20);
  recover.vx = 7; recover.yawRate = .8;
  const yawRates: number[] = [];
  let jTurnTime = 0, reverseYaw = 0, righting = false;
  let peakSlip = 0, handTurn = 0, handSeconds = 0, recoverSeconds = 0;
  for (let tick = 0; tick < 180; tick++) {
    if (tick < 90) {
      key(power, p, 1, 1);
      peakSlip = Math.max(peakSlip, Math.abs(slip(power)));
    }
    if (!jTurnTime) {
      const before = reverse.yaw, turn = -reverseYaw * deg;
      righting ||= turn >= 90;
      key(reverse, p, righting ? 1 : -1, righting ? turn < 175 ? -1 : 0 : 1);
      const delta = reverse.yaw - before;
      reverseYaw += delta - Math.round(delta / (2 * Math.PI)) * 2 * Math.PI;
      if (-reverseYaw * deg >= 170 && reverse.gear > 0 && along(reverse) > 3) jTurnTime = (tick + 1) * TICK_DT;
    }
    if (tick < 30) key(tap, p, 1, tick === 0 ? 1 : 0);
    if (tick < 60) {
      key(coast, p, 0, 1);
      key(turn, p, 0, 1);
      yawRates.push(turn.yawRate);
    }
    if (handSeconds === 0 && speed(hand) > .1) {
      const last = hand.yaw;
      key(hand, p, 0, 1, true);
      const delta = hand.yaw - last;
      handTurn += delta - Math.round(delta / (2 * Math.PI)) * 2 * Math.PI;
      if (Math.abs(handTurn) >= Math.PI) handSeconds = (tick + 1) * TICK_DT;
    }
    if (recoverSeconds === 0) {
      key(recover, p, 0, 0);
      if (Math.abs(slip(recover)) < 3 && Math.abs(recover.yawRate) < .08) recoverSeconds = (tick + 1) * TICK_DT;
    }
  }
  let slalomSpeed = 0;
  for (let v = 6; v <= Math.min(36, p.maxForward - 1); v++) {
    if (slalom(p, v)) slalomSpeed = v;
    if (v > Math.max(slalomSpeed, 6) + 3) break;
  }
  const finalRate = yawRates.at(-1)!, brake = stop(p, 1);
  return {
    powerSlip: peakSlip, brakeSide: brake.x, brakeYaw: brake.yaw * deg, stop: stop(p, 0).z,
    tap: tap.yaw * deg, scrub: 15 - speed(coast), responseMs: (yawRates.findIndex(rate => rate >= finalRate * .9) + 1) * TICK_DT * 1000,
    shiftStep: shiftStep(p), handDegrees: Math.abs(handTurn) * deg, handSeconds, jTurnSeconds: jTurnTime, slalom: slalomSpeed, recoverSeconds,
  };
}

const sample = ["compact", "veloce", "berlinetta", "panel_van", "muscle_car", "taxi"];

function print(car: string | undefined, fleet: boolean, patches: readonly string[]) {
  const ids = car ? [car.replace(/^core:/, "")] : sample;
  let count = 0;
  for (const species of ROAD_FLEET) {
    const vehicle = species.vehicle, id = species.id.split(":")[1]!;
    if (!vehicle || !isWheelVehicle(vehicle) || !vehicle.spec.drivetrain || !(ids.includes(id) || fleet)) continue;
    let spec = vehicle.spec;
    for (const patch of fleet && !spec.tyre ? [] : patches) {
      const match = /^tyre\.(\w+)=(.+)$/.exec(patch);
      if (!match || !spec.tyre || !Object.hasOwn(spec.tyre, match[1]!)) throw new Error("Unknown tyre override for " + id + ": " + patch);
      spec = { ...spec, tyre: { ...spec.tyre, [match[1]!]: Number(match[2]) } };
    }
    const row = handlingRow(spec);
    if (!count++) {
      const headings = { powerSlip: "power slip °", brakeSide: "brake side m", brakeYaw: "brake yaw °", stop: "stop m", tap: "tap °", scrub: "coast loss m/s", responseMs: "yaw t90 ms",
        shiftStep: "shift Δ m/s²", handDegrees: "handbrake °", handSeconds: "180 s", jTurnSeconds: "J-turn s", slalom: "slalom m/s", recoverSeconds: "recovery s" } satisfies Record<keyof typeof row, string>;
      console.log(["car", ...Object.values(headings)].join("\t"));
    }
    console.log([id, ...Object.values(row).map(v => v === null ? "no shift" : v.toFixed(2))].join("\t"));
  }
  if (!count) throw new Error("No matching road car");
}

if (import.meta.main) {
  const { values } = parseArgs({ args: process.argv.slice(2), options: {
    base: { type: "string" }, car: { type: "string" }, fleet: { type: "boolean" }, set: { type: "string", multiple: true },
  } });
  if (values.car && values.fleet) throw new Error("Choose --car or --fleet");
  if (values.base) {
    const ref = values.base;
    const rev = execFileSync("git", ["rev-parse", "--verify", "--end-of-options", ref + "^{commit}"], { encoding: "utf8" }).trim();
    const dir = mkdtempSync(join(tmpdir(), "car-lab-"));
    try {
      const tar = join(dir, "source.tar");
      execFileSync("git", ["archive", "--output", tar, rev, "shared", "content", "tests/fixtures"]);
      execFileSync("tar", ["-xf", tar, "-C", dir]);
      mkdirSync(join(dir, "tools/vehicles"), { recursive: true });
      copyFileSync(import.meta.path, join(dir, "tools/vehicles/lab.ts"));
      const args = values.car ? ["--car", values.car] : values.fleet ? ["--fleet"] : [];
      console.log(ref, rev);
      execFileSync(process.execPath, ["tools/vehicles/lab.ts", ...args], { cwd: dir, stdio: "inherit" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    console.log("Working tree");
  }
  print(values.car, !!values.fleet, values.set ?? []);
}
