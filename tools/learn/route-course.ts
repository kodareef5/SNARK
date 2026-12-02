// City routes as the game draws them (server/flight-city.ts), flown as practice: a stretch of two to five gates or six
// to ten from a gate partway along, on a partial reserve, or a whole route whose landing moves past the middle. Gates
// are passed by the game's own rule (Course.passed) and told by the game's own function (playerTold). Like the courses
// under the game's rules, a flight ends only at arrival or its time limit.
import { existsSync, readFileSync } from "node:fs";
import { TICK_RATE, YAW_UNITS } from "../../shared/coords.ts";
import type { BodyKeys } from "../../shared/flight/body.ts";
import { Course, GATE_LAND } from "../../shared/flight/course.ts";
import { newTold, playerTold, type CityTold } from "../../shared/flight/suit-city-player.ts";
import { SOFT_LANDING } from "../../shared/flight/suit.ts";
import { Rng } from "../../shared/rng.ts";
import { Body, JET_BOOST, JET_CAPACITY, JET_FULL_SUIT, stepOut } from "../../shared/sim/character.ts";
import { capsuleFree, groundUnder, type CollisionWorld } from "../../shared/world/collide.ts";
import { mapHeightfield, mapNodes, placeStatics, type MapData } from "../../shared/world/mapfile.ts";
import { NodeField } from "../../shared/world/nodes.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import type { CityRoute } from "../../server/flight-city.ts";
import { mapOf } from "../flight/lab.ts";
import { CourseControls } from "./native-course.ts";
import { emptyTouch, MISTAKES, touchdownCost } from "./rules-course.ts";
import { Meeting, mistakes } from "./meeting.ts";

export const ROUTE_FAMILIES = ["route-short", "route-mid", "route-whole"] as const;
export type RouteFamily = typeof ROUTE_FAMILIES[number];
/** Routes drawn once per training window and for Las Vegas development (tools/learn/route-pool.ts). */
export const ROUTE_POOL = "var/learn/starts/rung2-routes.json";
export const ROUTE_DEV = "las-vegas-86-102";

const reg = coreRegistry(), survivor = reg.move[reg.index.get("core:survivor")!]!;
const empty = new Body();
const TIME = .051, ARRIVE = 9, TIMEOUT = -7, GROUND_FAR = 25, SAFE_GATE = 2;
type Pooled = Pick<CityRoute, "seed" | "start" | "gates" | "half" | "delay" | "latest" | "change">;
let pool: Record<string, Pooled[]> | null = null;
const worlds = new Map<string, { world: CollisionWorld; map: MapData }>();

export function routePool(): Record<string, Pooled[]> {
  if (!pool) {
    const file = new URL("../../" + ROUTE_POOL, import.meta.url);
    if (!existsSync(file)) throw Error("Draw the route pool first: bun tools/learn/route-pool.ts");
    pool = JSON.parse(readFileSync(file, "utf8")) as Record<string, Pooled[]>;
  }
  return pool;
}

/** A training window's world as the lab builds a scene's: terrain, the map's pieces and its trees. */
export function routeWorld(slice: string): { world: CollisionWorld; map: MapData } {
  let w = worlds.get(slice);
  if (w) return w;
  const map = mapOf({ map: { kind: "slice", chunks: 9, slice } } as Parameters<typeof mapOf>[0]), hf = mapHeightfield(map);
  const structs = new StructureStore(map.dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  placeStatics(map, structs, reg);
  const source = mapNodes(map, hf, reg), field = source ? new NodeField(map.dims, reg, source) : null;
  if (field) for (let c = 0; c < map.dims.chunksX * map.dims.chunksZ; c++) field.retain(c, 0, 1, () => false);
  w = { world: { hf, structs, ...(field ? { nodes: field.store } : {}) }, map };
  worlds.set(slice, w);
  return w;
}

export class RouteCourse {
  readonly body = new Body();
  readonly course = new Course();
  readonly told: CityTold = newTold();
  readonly start = { x: 0, y: 0, z: 0 };
  readonly goal = { x: 0, y: 0, z: 0 };
  family: RouteFamily = "route-short";
  slice = "";
  mapId = "";
  map!: MapData;
  world!: CollisionWorld;
  seed = 0;
  gate = 0;
  goalKind: "land" | "fly" = "fly";
  radius = 0;
  limit = 0;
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
  passed = 0;
  legCount = 0;
  moved = false;
  private readonly controls = new CourseControls();
  private route!: Pooled;
  touching = false;
  readonly meeting = new Meeting();
  /** A dinosaur is being met: the change of a whole route that is not a moved landing. */
  meet = false;
  outcome = "";
  private rng = new Rng(1);
  private halfAt = -1;
  private edge = 0;

  get secondsLeft(): number { return (this.limit - this.ticks) / TICK_RATE; }
  get completedLegs(): number { return this.passed; }

  reset(family: RouteFamily | number, seed: number, split: "train" | "dev" = "train"): void {
    const index = typeof family === "number" ? family : ROUTE_FAMILIES.indexOf(family), name = ROUTE_FAMILIES[index];
    if (!name || !Number.isInteger(seed)) throw Error("Unknown route course or seed");
    this.family = name;
    this.seed = seed;
    const r = this.rng = new Rng(seed ^ Math.imul(index + 1, 0x2545f491)), all = routePool();
    const slices = split === "dev" ? [ROUTE_DEV] : Object.keys(all).filter(s => s !== ROUTE_DEV).sort();
    this.slice = slices[r.int(slices.length)]!;
    const { world, map } = routeWorld(this.slice);
    this.world = world;
    this.map = map;
    this.mapId = map.id;
    this.edge = map.dims.chunksX * 64 - 1;
    const list = all[this.slice]!, whole = name === "route-whole";
    const candidates = list;
    const b = this.body, c = this.course;
    for (let draw = 0; ; draw++) {
      if (draw > 2000) throw Error(`No ${name} start in ${this.slice}`);
      const route = this.route = candidates[r.int(candidates.length)]!, gates = route.gates, n = gates.length;
      c.clear();
      c.r = survivor.radius;
      c.h = survivor.height;
      let from = 0, to = n;
      if (!whole) {
        const span = name === "route-short" ? 2 + r.int(4) : 6 + r.int(5);
        if (n < span + 1) continue;
        from = r.int(n - span);
        to = from + 1 + span;
      }
      // A stretch begins at gate `from` already passed and makes for the next ones; a whole route from its start.
      const at = whole ? route.start : gates[from]!;
      const toG = gates.slice(whole ? 0 : from + 1, to);
      for (const g of toG) c.add(g.kind, g.x, g.y, g.z, 0, 1, g.hw, g.hh, g.radius || 1.5);
      c.faceAlong(at.x, at.z);
      const ground = groundUnder(world.hf, at.x, at.z, survivor.radius);
      const aloft = whole || r.float() < .8, feet = whole ? route.start.y : at.y - (gates[from]!.kind === GATE_LAND ? 0 : survivor.height / 2);
      const y = aloft ? Math.max(ground + 1, feet) : ground;
      if (!capsuleFree(world, at.x, y + .05, at.z, survivor.radius + .2, survivor.height)) continue;
      const first = toG[0]!, heading = Math.atan2(first.x - at.x, first.z - at.z);
      b.copy(empty);
      b.x = at.x; b.y = y; b.z = at.z;
      b.jetGear = JET_FULL_SUIT;
      b.grounded = !aloft;
      // A whole route starts full as the test does; a stretch on 10% to a full reserve, often short of it.
      const left = whole ? 1 : r.float() < .7 ? r.range(.1, .6) : r.range(.6, 1);
      b.jetSpent = Math.round((1 - left) * JET_CAPACITY);
      b.yaw = Math.round((heading + (aloft ? r.range(-.4, .4) : r.range(-Math.PI, Math.PI))) * YAW_UNITS / (2 * Math.PI)) & 0xffff;
      if (aloft && !whole && r.float() < .6) {
        const v = r.range(4, 18);
        b.vx = Math.sin(heading) * v;
        b.vz = Math.cos(heading) * v;
      }
      this.start.x = b.x; this.start.y = b.y; this.start.z = b.z;
      let way = 0, px = at.x, pz = at.z;
      for (const g of toG) {
        way += Math.hypot(g.x - px, g.z - pz);
        px = g.x;
        pz = g.z;
      }
      this.limit = Math.round(TICK_RATE * (whole ? route.latest + 60 : way / 6 + 10));
      this.legCount = toG.length;
      break;
    }
    this.controls.reset();
    this.gate = this.passed = this.ticks = this.contacts = this.hardLandings = this.unsafeLandings = this.touchdowns = 0;
    this.airborneTicks = this.groundTicks = this.emptyTicks = this.boostTicks = 0;
    this.done = this.success = this.moved = this.touching = this.meet = false;
    this.outcome = "";
    this.reason = "";
    this.halfAt = -1;
    this.tell();
  }

  /** The goal as the game tells it, and the distance progress is paid on. */
  private tell(): void {
    const b = this.body, t = this.told;
    const land = playerTold(this.world, this.course, this.gate, b, t, 0);
    this.goal.x = t.x; this.goal.y = t.y; this.goal.z = t.z;
    this.goalKind = land ? "land" : "fly";
    this.radius = land ? this.course.radius[Math.min(this.gate, this.course.n - 1)]! : this.course.hw[this.gate] ?? 2;
    this.distance = Math.hypot(b.x - t.x, b.y - t.y, b.z - t.z);
  }

  private tellMeeting(): void {
    const t = this.told, b = this.body;
    playerTold(this.world, this.meeting.course, 0, b, t, 0);
    this.goal.x = t.x; this.goal.y = t.y; this.goal.z = t.z;
    this.goalKind = "fly";
    this.radius = this.meeting.radius;
    this.distance = this.meeting.gap;
  }

  private meetStep(b: Body, wasGrounded: boolean): number {
    let reward = mistakes(this, b, wasGrounded) - TIME + this.meeting.step(this.world, b);
    this.tellMeeting();
    const end = this.meeting.end;
    if (end) {
      this.done = true;
      this.reason = this.outcome = end;
      this.success = end === "away" || end === "catch";
      if (this.success) this.passed++;
    } else if (this.ticks >= this.limit) reward += this.finish("timeout");
    return reward;
  }

  private finish(reason: string): number {
    this.reason = reason;
    this.done = true;
    this.success = reason === "arrived";
    return this.success ? ARRIVE : TIMEOUT;
  }

  step(keys: BodyKeys): number {
    if (this.done) return 0;
    const b = this.body, c = this.course, wasGrounded = b.grounded, x0 = b.x, y0 = b.y, z0 = b.z;
    this.controls.step(this.world, b, keys);
    this.ticks++;
    if (this.meet) return this.meetStep(b, wasGrounded);
    const g = this.goal, distance = Math.hypot(b.x - g.x, b.y - g.y, b.z - g.z), gain = this.distance - distance;
    let reward = (b.grounded && distance > GROUND_FAR && gain > 0 ? .14 : .35) * gain - TIME;
    this.distance = distance;
    if (b.grounded) this.groundTicks++;
    else {
      this.airborneTicks++;
      if (b.jetSpent >= JET_CAPACITY * .98) this.emptyTicks++;
      if (b.jetThrust >= JET_BOOST) this.boostTicks++;
    }
    const touching = stepOut.wallInto > .25;
    if (touching && !this.touching) {
      this.contacts++;
      reward -= MISTAKES.scale * MISTAKES.wall * (2 + .4 * stepOut.wallInto);
    } else if (touching) reward -= .05;
    this.touching = touching;
    if (!wasGrounded && b.grounded) {
      const speed = stepOut.landSpeed;
      this.touchdowns++;
      if (speed > SOFT_LANDING) this.hardLandings++;
      if (speed > 12) this.unsafeLandings++;
      reward -= MISTAKES.scale * MISTAKES.touch * touchdownCost(speed) + emptyTouch(b);
    }
    let changed = false;
    while (c.passed(this.gate, x0, y0, z0, b, 0)) {
      this.gate++;
      this.passed++;
      changed = true;
      if (c.done(this.gate)) return reward + this.finish("arrived");
      reward += SAFE_GATE;
    }
    const route = this.route;
    if (this.family === "route-whole" && !this.moved) {
      if (this.halfAt < 0 && this.gate > route.half) this.halfAt = this.ticks;
      if ((this.halfAt >= 0 && this.ticks >= this.halfAt + Math.round(route.delay * TICK_RATE)) || this.ticks >= Math.round(route.latest * TICK_RATE)) {
        const ch = route.change;
        if (ch.kind !== "move") {
          // A dinosaur, set down as the game sets one by the way to the gate after the middle.
          const toward = route.gates[Math.min(route.half + 1, route.gates.length - 1)]!;
          this.moved = true;
          if (!this.meeting.begin(this.world, b, ch, toward, this.rng, 3 + this.rng.int(7))) return reward + this.finish("timeout");
          this.meet = true;
          this.legCount = this.passed + 1;
          this.tellMeeting();
          return reward;
        }
        c.clear().add(GATE_LAND, ch.x, ch.y, ch.z, 0, 1, 2, 2, ch.roof ? 2 : 3);
        c.faceAlong(b.x, b.z);
        this.gate = 0;
        this.moved = true;
        this.legCount = this.passed + 1;
        changed = true;
      }
    }
    if (changed) this.tell();
    if (this.ticks >= this.limit || b.x < 1 || b.z < 1 || b.x > this.edge || b.z > this.edge) return reward + this.finish("timeout");
    return reward;
  }
}
