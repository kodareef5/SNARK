import { forwardFast, readNet, type Net } from "../learn/net.ts";
import { advanceRoadWaypoint, ROAD_ACTOR_LAYOUT, RoadSkillSense } from "./road-skill-sense.ts";
import { aim, type CarState, type Keys, type Route } from "./drive.ts";
import type { CarSight, ObstacleView } from "./road-fleet-sense.ts";
import { carHeightVisible } from "./road-sight.ts";
import { correctFootMovement, correctRoadMovement } from "./road-recovery.ts";
import type { CollisionWorld } from "../world/collide.ts";
import type { Style } from "./style.ts";
import type { DrivingWorld } from "./world.ts";

export interface RoadNet extends Net {
  staticRecovery: readonly number[];
  footMovement: readonly number[];
}

const eight = (v: unknown): number[] | undefined =>
  Array.isArray(v) && v.length === 8 && v.every(Number.isFinite) ? v.slice() : undefined;

/** The trained driver: its network, its two movement corrections, and physical sight of people on foot. */
export function readRoadActor(file: unknown): RoadNet | string {
  const net = readNet(file, ROAD_ACTOR_LAYOUT);
  if (typeof net === "string") return net;
  const source = file as Record<string, unknown>;
  if (source.physicalFootSight !== true) return "the road actor was trained with physical foot sight";
  const staticRecovery = eight(source.staticRecovery), footMovement = eight(source.footMovement);
  if (!staticRecovery) return "invalid staticRecovery weights";
  if (!footMovement) return "invalid footMovement weights";
  return Object.assign(net, { staticRecovery, footMovement });
}

/** One per driver. Its route and traffic memory advances on each ordinary driving decision. */
export class RoadActor {
  private readonly net: RoadNet;
  private readonly world: CollisionWorld;
  private readonly sense: RoadSkillSense;
  private readonly result: Keys = { moveX: 0, moveZ: 0, handbrake: false, next: 0, done: false, want: 0 };

  constructor(net: RoadNet, world: CollisionWorld) {
    this.world = world;
    const sight: CarSight = (x, z, peer) => carHeightVisible(world, x, z, peer);
    this.sense = new RoadSkillSense(world, sight, sight);
    this.net = net;
  }

  reset(): void {
    this.sense.reset();
  }

  keys(w: DrivingWorld, tick: number, car: CarState, route: Route, next: number, style: Pick<Style, "intent" | "wish">,
    obstacles: ObstacleView): Keys {
    const k = this.result, last = route.x.length - 1;
    k.next = advanceRoadWaypoint(car, route, next);
    // The arc decider scores its arcs toward this point; the hand driver sets it in its own keys.
    aim.x = route.x[k.next]!;
    aim.z = route.z[k.next]!;
    k.done = k.next >= last && Math.hypot(route.x[last]! - car.x, route.z[last]! - car.z) < 3 && car.speed < 0.8;
    if (k.done) {
      k.moveX = k.moveZ = k.want = 0;
      k.handbrake = true;
      return k;
    }
    const observation = this.sense.read(w.rate, tick, car, route, next, style, w, obstacles);
    const y = forwardFast(this.net, observation);
    correctRoadMovement(this.world, car, tick, w.rate, observation, y, this.net.staticRecovery);
    correctFootMovement(car, observation, y, this.net.footMovement);
    const steer = Math.max(-1, Math.min(1, y[0]!)), throttle = Math.max(-1, Math.min(1, y[1]!));
    k.handbrake = y[3]! > y[2]!;
    this.sense.remember(steer, throttle, Number(k.handbrake));
    k.moveX = Math.round(-127 * steer);
    k.moveZ = Math.round(127 * throttle);
    k.want = Math.abs(throttle) > 0.1 ? Math.max(2, car.speed) : car.speed;
    return k;
  }
}
