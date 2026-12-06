import type { Layout } from "../learn/net.ts";
import { ASPHALT } from "../world/vehicle-surface.ts";
import { COMPACT_SIZE, specOf, type CarState, type Route } from "./drive.ts";
import { holds } from "./pace.ts";
import { FleetSense, type CarSight, type ObstacleView } from "./road-fleet-sense.ts";
import { ROAD_WORLD_VIEW_SIZE, RoadWorldView } from "./road-world-view.ts";
import type { CollisionWorld } from "../world/collide.ts";
import type { DrivingWorld } from "./world.ts";
import type { Style } from "./style.ts";

/** Group names and widths are the weights' lock: each index below is a trained input. */
export const ROAD_ACTOR_LAYOUT: Layout = {
  name: "car-road-world-view-v1",
  inputs: [["state", 5], ["car", 4], ["build", 6], ["movers", 54], ["clearance", 1], ["last", 3], ["route", 32],
    ["goal", 3], ["path", 12], ["solidFootprints", ROAD_WORLD_VIEW_SIZE - 3], ["recentImpact", 3]],
  outputs: [["steer", 1], ["throttle", 1], ["handbrake", 2]],
};
const WIDTH = ROAD_ACTOR_LAYOUT.inputs.reduce((width, [, count]) => width + count, 0);
const LAST_AT = 70, VIEW_AT = 120;

const clip = (v: number): number => Math.max(-1, Math.min(1, v));
const TAU = 2 * Math.PI;

/** Each turn advances the waypoint after the network reads the route. */
export function advanceRoadWaypoint(car: CarState, route: Route, next: number): number {
  const last = route.x.length - 1, look = Math.max(5, Math.min(14, car.speed + 5));
  while (next < last && Math.hypot(route.x[next]! - car.x, route.z[next]! - car.z) < look) next++;
  return next;
}

/** Motion and the previous action are measured between network decisions. */
export class RoadSkillSense {
  private readonly worldView: RoadWorldView;
  private readonly values = new Float32Array(WIDTH);
  private readonly fleet: FleetSense;
  private tick = -1;
  private route?: Route;
  private x = 0;
  private z = 0;
  private yaw = 0;
  private steer = 0;
  private throttle = 0;
  private handbrake = 0;

  constructor(world: CollisionWorld, carSight?: CarSight, footSight?: CarSight) {
    this.worldView = new RoadWorldView(world);
    this.fleet = new FleetSense(carSight, footSight);
  }

  reset(): void {
    this.fleet.reset();
    this.tick = -1;
    this.route = undefined;
    this.steer = this.throttle = this.handbrake = 0;
  }

  remember(steer: number, throttle: number, handbrake: number): void {
    this.steer = clip(steer); this.throttle = clip(throttle); this.handbrake = handbrake;
  }

  read(rate: number, tick: number, car: CarState, route: Route, next: number, style: Pick<Style, "intent" | "wish">,
    world: DrivingWorld, obstacles: ObstacleView): Float32Array {
    if (route !== this.route || tick !== this.tick + 3) this.reset();
    this.route = route;
    const out = this.values, fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
    const fast = style.intent === "hurry" || style.intent === "highway";
    out[0] = Number(!fast && style.intent !== "chase" && style.intent !== "getaway");
    out[1] = Number(fast); out[2] = Number(style.intent === "chase"); out[3] = Number(style.intent === "getaway");
    out[4] = Math.min(1, style.wish / 40);
    const dt = this.tick >= 0 && tick > this.tick ? (tick - this.tick) / rate : 0;
    const vx = dt > 0 ? (car.x - this.x) / dt : fx * car.speed;
    const vz = dt > 0 ? (car.z - this.z) / dt : fz * car.speed;
    const turn = car.yaw - this.yaw;
    out[5] = (car.along ?? car.speed) / 30;
    out[6] = clip((vz * fx - vx * fz) / 10);
    out[7] = clip((dt > 0 ? (turn - TAU * Math.round(turn / TAU)) / dt : 0) / 2);
    out[8] = car.speed / 30;
    this.tick = tick; this.x = car.x; this.z = car.z; this.yaw = car.yaw;
    const size = car.size ?? COMPACT_SIZE, spec = specOf(car.size);
    out[9] = size.halfLength / 6; out[10] = size.halfWidth / 1.6;
    out[11] = size.wheelbase / 8; out[12] = size.maxSteer;
    out[13] = (spec.mass ?? 1100) / 8000; out[14] = holds(spec, ASPHALT) / 12;
    this.fleet.write(world, obstacles, car, route, next, tick, dt, fx, fz, vx, vz, out);
    out[LAST_AT] = this.steer; out[LAST_AT + 1] = this.throttle; out[LAST_AT + 2] = this.handbrake;

    const last = route.x.length - 1, at = Math.min(next, last);
    for (let k = 0; k < 8; k++) {
      const j = Math.min(last, next + k), i = LAST_AT + 3 + k * 4;
      const dx = route.x[j]! - car.x, dz = route.z[j]! - car.z;
      out[i] = clip((dx * -fz + dz * fx) / 40);
      out[i + 1] = clip((dx * fx + dz * fz) / 40);
      out[i + 2] = (route.pace?.[j] ?? 9) / 40;
      out[i + 3] = (route.surf?.[j] ?? ASPHALT).grip / ASPHALT.grip;
    }
    let left = Math.hypot(route.x[at]! - car.x, route.z[at]! - car.z);
    for (let j = at; j < last && left < 100; j++) left += Math.hypot(route.x[j + 1]! - route.x[j]!, route.z[j + 1]! - route.z[j]!);
    out[LAST_AT + 35] = Math.min(1, left / 100);
    out[LAST_AT + 36] = next >= last ? 1 : 0;
    out[LAST_AT + 37] = left < 8 ? 1 : 0;
    this.worldView.write(out, VIEW_AT, car, tick, rate);
    return out;
  }
}
