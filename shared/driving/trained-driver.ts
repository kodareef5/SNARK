import { BodyBrake } from "./body-brake.ts";
import { CarCollisionBrake } from "./collision-brake.ts";
import { Driver, NOTHING, sight, type CarState, type Keys, type Turn } from "./drive.ts";
import { readRoadActor, RoadActor, type RoadNet } from "./road-actor.ts";
import { RoadObstacles } from "./road-obstacles.ts";
import type { DrivingWorld } from "./world.ts";
import type { CollisionWorld } from "../world/collide.ts";

/**
 * Trained road drivers for one world, sharing one network and one obstacle grid; the file is read on the first car.
 * Weights that cannot be read or are refused give the hand driver, as the flight code's hand pilot flies without its,
 * and `refused` is told why once.
 */
export function trainedDrivers(world: CollisionWorld, read: () => unknown, refused: (why: string) => void = () => {}): () => Driver {
  let net: RoadNet | null | undefined, obstacles: RoadObstacles | undefined;
  return () => {
    if (net === undefined) {
      let parsed: RoadNet | string;
      try {
        parsed = readRoadActor(read());
      } catch (e) {
        parsed = e instanceof Error ? e.message : String(e);
      }
      if (typeof parsed === "string") refused(parsed);
      net = typeof parsed === "string" ? null : parsed;
    }
    if (net === null) return new Driver();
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
  /** The tick of the last ordinary turn: a gap of more than a second starts the stall clock again. */
  private lastTurn = -Infinity;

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
    if (ordinary) {
      if (tick - this.lastTurn > w.rate) this.stillX = NaN;
      this.lastTurn = tick;
      this.watchStall(tick, w.rate, car);
    }
    this.policy = ordinary && tick >= this.handUntil ? this.roadKeys : null;
    this.routeGrid = ordinary ? this.obstacles : undefined;
    const turn = super.turn(w,tick,car,tx,tz,ahead,cruise);
    if (!ordinary) {
      this.actor.reset();
      return turn;
    }
    const k = this.command;
    // A network pressing on (or held by a brake) is not stalled; one that rests or barely pedals is. A car at its goal,
    // or told to wait, is not stalled either.
    if ((this.policy && Math.abs(this.moveZ) >= TRYING && !this.handbrake) || turn === "done" || turn === "none") this.stillTick = tick;
    k.moveX = this.moveX;
    k.moveZ = turn === "none" ? 0 : this.moveZ;
    k.handbrake = turn === "none" || this.handbrake;
    k.done = turn === "done";
    k.next = this.next;
    if (turn === "drive") this.traffic.apply(w,tick,car,k,this.obstacles);
    this.people.apply(w,this.obstacles,car,k);
    return this.press(k.moveX,k.moveZ,k.handbrake,turn);
  }

  override reset(): void {
    super.reset();
    this.handUntil = -1;
    this.stillX = NaN;
    this.lastTurn = -Infinity;
    this.actor.reset();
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
