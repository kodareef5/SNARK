import { BodyBrake } from "./body-brake.ts";
import { CarCollisionBrake } from "./collision-brake.ts";
import { Driver, NOTHING, sight, type CarState, type Keys, type Turn } from "./drive.ts";
import { readRoadActor, RoadActor, type RoadNet } from "./road-actor.ts";
import { RoadObstacles } from "./road-obstacles.ts";
import type { DrivingWorld } from "./world.ts";
import type { CollisionWorld } from "../world/collide.ts";

/** Trained road drivers for one world, sharing one network and one obstacle grid; the file is read on the first car. */
export function trainedDrivers(world: CollisionWorld, read: () => unknown): () => Driver {
  let net: RoadNet | undefined, obstacles: RoadObstacles | undefined;
  return () => {
    if (!net) {
      const parsed = readRoadActor(read());
      if (typeof parsed === "string") throw new Error(parsed);
      net = parsed;
    }
    obstacles ??= new RoadObstacles(world);
    return new TrainedRoadDriver(net, obstacles, world);
  };
}

export class TrainedRoadDriver extends Driver {
  private readonly actor: RoadActor;
  private readonly traffic = new CarCollisionBrake();
  private readonly people = new BodyBrake();
  private readonly obstacles: RoadObstacles;
  private readonly command: Keys = {moveX:0, moveZ:0, handbrake:false, done:false, want:0, next:0};
  /** Where the car last moved from, and until when the hand driver has the wheel after a stall. */
  private stillX = NaN;
  private stillZ = NaN;
  private stillTick = 0;
  private handUntil = -1;

  constructor(net: RoadNet, obstacles: RoadObstacles, world: CollisionWorld) {
    super();
    this.actor = new RoadActor(net, world);
    this.obstacles = obstacles;
  }

  private readonly roadKeys: NonNullable<Driver["policy"]> = (w,tick,car,route,next) => {
    sight.what = NOTHING;
    return this.actor.keys(w,tick,car,route,next,this.style,this.obstacles);
  };

  override turn(w: DrivingWorld, tick: number, car: CarState, tx: number, tz: number,
    ahead: (car: CarState) => boolean, cruise?: number): Turn {
    const ordinary = this.style.intent === "cruise" || this.style.intent === "hurry";
    if (ordinary) this.watchStall(tick, w.rate, car);
    this.policy = ordinary && tick >= this.handUntil ? this.roadKeys : null;
    this.routeGrid = ordinary ? this.obstacles : undefined;
    const turn = super.turn(w,tick,car,tx,tz,ahead,cruise);
    if (!ordinary) {
      this.actor.reset();
      return turn;
    }
    const k = this.command;
    // A network pressing on (or held by a brake) is not stalled; one that rests or barely pedals is.
    if (this.policy && Math.abs(this.moveZ) >= TRYING && !this.handbrake) this.stillTick = tick;
    k.moveX = this.moveX;
    k.moveZ = turn === "none" ? 0 : this.moveZ;
    k.handbrake = turn === "none" || this.handbrake;
    k.done = turn === "done";
    k.next = this.next;
    if (turn === "drive") this.traffic.apply(w,tick,car,k,this.obstacles);
    this.people.apply(w,this.obstacles,car,k);
    return this.press(k.moveX,k.moveZ,k.handbrake,turn);
  }

  /** A car that has not moved STALL_M in STALL_S, its network not pedalling, gives the hand driver HAND_S at the wheel. */
  private watchStall(tick: number, rate: number, car: CarState): void {
    if (!(Math.hypot(car.x - this.stillX, car.z - this.stillZ) < STALL_M)) {
      [this.stillX, this.stillZ, this.stillTick] = [car.x, car.z, tick];
    } else if (tick - this.stillTick > STALL_S * rate) {
      this.handUntil = tick + HAND_S * rate;
      this.stillTick = tick;
    }
  }
}

const STALL_M = 1.5, STALL_S = 6, HAND_S = 5, TRYING = 40;
