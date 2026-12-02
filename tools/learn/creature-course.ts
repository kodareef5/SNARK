// A dinosaur met in mid-flight, as the game sets one down (server/flight-spot.ts): a threat to get 40 m from, or a
// quarry to come within 2 m of, moved by a script (opponents.ts). Each sees the other a reaction late: the dinosaur sees
// the suit as a pursuer would, and the player is told the dinosaur through the same gate the game follows it by.
// Practice flies these alone, in the open or among buildings, and as the change of objective on whole routes.
import { TICK_RATE } from "../../shared/coords.ts";
import type { BodyKeys } from "../../shared/flight/body.ts";
import { newTold, playerTold, type CityTold } from "../../shared/flight/suit-city-player.ts";
import { Rng } from "../../shared/rng.ts";
import { Body, JET_CAPACITY, JET_FULL_SUIT } from "../../shared/sim/character.ts";
import { capsuleFree, groundUnder, type CollisionWorld } from "../../shared/world/collide.ts";
import { castWorld, HIT_NONE, rayHit } from "../../shared/world/ray.ts";
import type { MapData } from "../../shared/world/mapfile.ts";
import { drawSpot } from "../../server/flight-spot.ts";
import { coreRegistry, flatWorld } from "../../tests/fixtures/world.ts";
import { MEET_SECONDS, Meeting, mistakes } from "./meeting.ts";
import { CourseControls } from "./native-course.ts";
import { ROUTE_DEV, routeWorld, routePool } from "./route-course.ts";

export const CREATURE_FAMILIES = ["flee-open", "flee-city", "catch", "meet-close"] as const;
export type CreatureFamily = typeof CREATURE_FAMILIES[number];

const reg = coreRegistry(), survivor = reg.move[reg.index.get("core:survivor")!]!;
const empty = new Body();
const TIME = .051;
const flat = flatWorld(9);
const flatField: CollisionWorld = { hf: flat.hf, structs: flat.structs };

/** A meeting flown alone: a threat in the open or among buildings, or a quarry; the suit aloft and moving, on part of a reserve. */
export class CreatureCourse {
  readonly body = new Body();
  readonly meeting = new Meeting();
  readonly told: CityTold = newTold();
  readonly goal = { x: 0, y: 0, z: 0 };
  family: CreatureFamily = "flee-open";
  slice = "";
  mapId = "";
  map: MapData | null = null;
  world!: CollisionWorld;
  goalKind: "land" | "fly" = "fly";
  ticks = 0;
  done = false;
  success = false;
  reason = "";
  contacts = 0;
  hardLandings = 0;
  unsafeLandings = 0;
  touchdowns = 0;
  airborneTicks = 0;
  groundTicks = 0;
  emptyTicks = 0;
  boostTicks = 0;
  distance = 0;
  radius = 0;
  readonly completedLegs = 0;
  private readonly controls = new CourseControls();
  touching = false;

  get secondsLeft(): number { return MEET_SECONDS - this.meeting.ticks / TICK_RATE; }

  reset(family: CreatureFamily | number, seed: number, split: "train" | "dev" = "train"): void {
    const index = typeof family === "number" ? family : CREATURE_FAMILIES.indexOf(family), name = CREATURE_FAMILIES[index];
    if (!name || !Number.isInteger(seed)) throw Error("Unknown creature course or seed");
    this.family = name;
    const r = new Rng(seed ^ Math.imul(index + 1, 0x61c88647)), close = name === "meet-close";
    // A close meeting among buildings is a threat or a quarry, half each, set down near.
    const threat = close ? r.float() < .5 : name !== "catch";
    // In the open on a flat world; among buildings on a training window (Las Vegas for development); a quarry in either.
    const open = name === "flee-open" || (name === "catch" && r.float() < .3);
    if (open) {
      this.world = flatField;
      this.slice = "flat";
      this.mapId = "";
      this.map = null;
    } else {
      const pool = routePool(), slices = split === "dev" ? [ROUTE_DEV] : Object.keys(pool).filter(s => s !== ROUTE_DEV).sort();
      this.slice = slices[r.int(slices.length)]!;
      const { world, map } = routeWorld(this.slice);
      this.world = world;
      this.map = map;
      this.mapId = map.id;
    }
    const w = this.world, b = this.body;
    for (let draw = 0; ; draw++) {
      if (draw > 500) throw Error(`No ${name} start in ${this.slice}`);
      let x: number, y: number, z: number, heading: number, onFoot = false;
      if (open) {
        x = r.range(150, 426); z = r.range(150, 426); y = groundUnder(w.hf, x, z, survivor.radius) + r.range(2, 15);
        heading = r.range(0, 2 * Math.PI);
      } else if (close) {
        // Low over a street or on foot, beside a building.
        const routes = routePool()[this.slice]!, route = routes[r.int(routes.length)]!, g = route.gates[r.int(route.gates.length)]!;
        const ground = groundUnder(w.hf, g.x, g.z, survivor.radius), first = r.range(0, 2 * Math.PI);
        let near = -1;
        for (let i = 0; i < 8 && near < 0; i++) {
          const a = first + i * Math.PI / 4;
          if (castWorld(w, g.x, ground + 1, g.z, Math.sin(a), 0, Math.cos(a), 8, true) !== HIT_NONE && rayHit.t > survivor.radius + .5) near = a;
        }
        if (near < 0) continue;
        const back = rayHit.t - survivor.radius - r.range(.3, 2);
        onFoot = r.float() < .4;
        x = g.x + Math.sin(near) * back; z = g.z + Math.cos(near) * back; y = ground + (onFoot ? 0 : r.range(.5, 4));
        heading = near + Math.PI + r.range(-1.5, 1.5);
      } else {
        const routes = routePool()[this.slice]!, route = routes[r.int(routes.length)]!, k = r.int(route.gates.length - 1);
        const g = route.gates[k]!, nx = route.gates[k + 1]!;
        x = g.x; z = g.z; y = Math.max(groundUnder(w.hf, x, z, survivor.radius) + 1, g.y - survivor.height / 2);
        heading = Math.atan2(nx.x - g.x, nx.z - g.z);
      }
      if (!capsuleFree(w, x, y + .05, z, survivor.radius + .3, survivor.height)) continue;
      b.copy(empty);
      b.x = x; b.y = y; b.z = z;
      b.jetGear = JET_FULL_SUIT;
      b.grounded = onFoot;
      b.jetSpent = Math.round((1 - r.range(.25, 1)) * JET_CAPACITY);
      const v = onFoot ? r.range(0, 3) : r.range(0, close ? 8 : 16);
      b.vx = Math.sin(heading) * v; b.vz = Math.cos(heading) * v; b.vy = onFoot ? 0 : r.range(-1.5, 1.5);
      b.yaw = Math.round((heading + r.range(-.3, .3)) * 65536 / (2 * Math.PI)) & 0xffff;
      const spot = drawSpot(r, threat ? "threat" : "quarry", threat ? (name === "flee-open" ? r.float() < .7 : r.float() < .6) : r.float() < .7);
      if (close) spot.dist = threat ? r.range(8, 20) : r.range(12, 40);
      if (this.meeting.begin(w, b, spot, { x: x + Math.sin(heading) * 10, z: z + Math.cos(heading) * 10 }, r, 3 + r.int(7))) break;
    }
    this.controls.reset();
    this.ticks = this.contacts = this.hardLandings = this.unsafeLandings = this.touchdowns = 0;
    this.airborneTicks = this.groundTicks = this.emptyTicks = this.boostTicks = 0;
    this.done = this.success = this.touching = false;
    this.reason = "";
    this.radius = this.meeting.radius;
    this.tell();
  }

  private tell(): void {
    playerTold(this.world, this.meeting.course, 0, this.body, this.told, 0);
    this.goal.x = this.told.x; this.goal.y = this.told.y; this.goal.z = this.told.z;
    this.distance = this.meeting.gap;
  }

  step(keys: BodyKeys): number {
    if (this.done) return 0;
    const b = this.body, wasGrounded = b.grounded;
    this.controls.step(this.world, b, keys);
    this.ticks++;
    let reward = -TIME + mistakes(this, b, wasGrounded);
    reward += this.meeting.step(this.world, b);
    this.tell();
    const end = this.meeting.end;
    if (end) {
      this.done = true;
      this.reason = end;
      this.success = end === "away" || end === "catch";
    }
    return reward;
  }
}

