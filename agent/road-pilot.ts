import { readFileSync } from "node:fs";
import { ownIndex, type ClientSession, type RemoteSample } from "../client/core/session.ts";
import { CUE_DEAD, CUE_HELD } from "../shared/anim/pose.ts";
import { TICK_RATE } from "../shared/coords.ts";
import { decide } from "../shared/decide/forward.ts";
import { ARC } from "../shared/decide/profiles.ts";
import { RULE_ARC } from "../shared/decide/rules.ts";
import { DrivingArcs } from "../shared/driving/arc.ts";
import { Driver, inCone, type CarState } from "../shared/driving/drive.ts";
import { roadTerrain } from "../shared/driving/terrain.ts";
import { trainedDrivers } from "../shared/driving/trained-driver.ts";
import type { DrivingWorld, Mover } from "../shared/driving/world.ts";
import { isWheelVehicle } from "../shared/sim/vehicle.ts";
import { capsuleFree } from "../shared/world/collide.ts";
import { VIEW_PROP } from "./observe.ts";

interface SeenMover extends Mover {
  gen: number;
  tick: number;
}

/** The trained road driver's weights, the ones Cast's cars drive by. */
const DRIVE_WEIGHTS = new URL("../server/drive-weights/ordinary.json", import.meta.url);
/** One network and one obstacle grid for every pilot on a world. */
const fleets = new WeakMap<object, () => Driver>();

/** A wheel driver's controls for one go_to. Its map and traffic come from the player's session. */
export class RoadPilot {
  moveX = 0;
  moveZ = 0;
  handbrake = false;
  private readonly driver: Driver;
  private readonly road: DrivingWorld;
  private readonly traffic = new Map<number, SeenMover>();
  private readonly nearby: Mover[] = [];
  private previousArc = -1;
  private tick = -1;
  private sampled = -Infinity;
  private goalX = NaN;
  private goalZ = NaN;
  private legX = NaN;
  private legZ = NaN;

  private readonly session: ClientSession;
  private readonly remote: RemoteSample;

  constructor(session: ClientSession, remote: RemoteSample) {
    this.session = session;
    this.remote = remote;
    const w = session.world!;
    let fleet = fleets.get(w);
    if (!fleet) fleets.set(w, (fleet = trainedDrivers(w, () => JSON.parse(readFileSync(DRIVE_WEIGHTS, "utf8")))));
    this.driver = fleet();
    this.road = {
      ...roadTerrain(w, (x, y, z, r, h) => capsuleFree(w, x, y, z, r, h)),
      rate: TICK_RATE,
      movers: (x, z, r) => {
        this.nearby.length = 0;
        for (const m of this.traffic.values()) {
          if (Math.abs(m.x - x) <= r && Math.abs(m.z - z) <= r) this.nearby.push(m);
        }
        return this.nearby;
      },
    };
    const arcs = new DrivingArcs(this.road);
    this.road.arc = {
      on: () => true,
      acts: () => true,
      ask: (q) => {
        arcs.candidates(q, this.previousArc);
        const pick = decide(RULE_ARC, ARC, arcs.table);
        arcs.apply(q, pick);
        if (pick >= 0) this.previousArc = pick;
      },
    };
  }

  step(x: number, z: number, stop: number): "drive" | "done" | "blocked" {
    const s = this.session, b = s.own, def = s.registry.vehicle[s.bodyKind];
    if (!def || !isWheelVehicle(def)) return "blocked";
    const yaw = b.vehicleYaw;
    const along = b.vx * Math.sin(yaw) + b.vz * Math.cos(yaw);
    const speed = Math.hypot(b.vx, b.vz), far = Math.hypot(x - b.x, z - b.z);
    if (far <= Math.max(3, stop)) {
      this.moveX = 0;
      this.moveZ = Math.abs(along) > 0.4 ? -Math.sign(along) : 0;
      this.handbrake = true;
      return speed <= 0.4 ? "done" : "drive";
    }

    const tick = Math.floor(s.tickClock);
    if (tick === this.tick) return "drive";
    this.tick = tick;
    this.observe();
    if (Number.isNaN(this.goalX) || Math.hypot(x - this.goalX, z - this.goalZ) > 3) {
      this.driver.reset();
      this.goalX = x;
      this.goalZ = z;
      // A long trip uses successive legs within the driver's search area.
      const share = Math.min(1, 600 / far);
      this.legX = share === 1 ? x : b.x + (x - b.x) * share;
      this.legZ = share === 1 ? z : b.z + (z - b.z) * share;
    }
    const car: CarState = { x: b.x, z: b.z, yaw, along, speed, self: s.driving, size: def.spec };
    const turn = this.driver.turn(this.road, tick, car, this.legX, this.legZ, this.personAhead);
    this.moveX = this.driver.moveX / 127;
    this.moveZ = this.driver.moveZ / 127;
    this.handbrake = this.driver.handbrake;
    if (turn === "none" || turn === "done") {
      this.moveX = this.moveZ = 0;
      this.handbrake = true;
      // A leg can end beside a wall or at the old position of a moving destination.
      if (turn === "none" || (this.legX === x && this.legZ === z)) return "blocked";
      this.goalX = NaN;
    }
    return "drive";
  }

  private readonly personAhead = (car: CarState): boolean => {
    for (const m of this.traffic.values()) if (!m.car && inCone(car, m.x, m.z)) return true;
    return false;
  };

  private observe(): void {
    const r = this.remote, s = this.session, own = ownIndex(s), tick = r.tick;
    if (tick === this.sampled) return;
    this.sampled = tick;
    const hf = s.world!.hf, ownHeight = s.registry.vehicle[s.bodyKind]!.spec.height;
    const aboveGround = s.own.y - hf.heightAt(s.own.x, s.own.z);
    for (let i = 0; i < r.count; i++) {
      const id = r.id[i]!, kind = r.kind[i]!, gen = r.gen[i]!, move = s.registry.move[kind];
      if (id === own || id === s.driving || r.seat[i] || (r.flags[i]! & VIEW_PROP) || (r.cue[i]! & (CUE_HELD | CUE_DEAD)) || !move) continue;
      const x = r.x[i]!, z = r.z[i]!, y = r.y[i]!;
      const floor = hf.heightAt(x, z) + aboveGround;
      const def = s.registry.vehicle[kind];
      if (y > floor + ownHeight + 0.5 || y + (def?.spec.height ?? move.height) < floor - 0.5) continue;
      let m = this.traffic.get(id);
      if (!m || m.gen !== gen) {
        m = { gen, tick, x, z, vx: 0, vz: 0, car: !!def, r: def?.spec.halfWidth ?? move.radius, halfLength: def?.spec.halfLength ?? 0, yaw: 0 };
        this.traffic.set(id, m);
      }
      const dt = (tick - m.tick) / TICK_RATE;
      m.vx = dt > 0 && dt <= 0.5 ? (x - m.x) / dt : 0;
      m.vz = dt > 0 && dt <= 0.5 ? (z - m.z) / dt : 0;
      m.x = x;
      m.z = z;
      m.yaw = r.yaw[i]!;
      m.tick = tick;
    }
    for (const [id, m] of this.traffic) if (m.tick !== tick) this.traffic.delete(id);
  }
}
