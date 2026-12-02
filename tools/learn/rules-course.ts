// Practice under the game's rules: a flight goes on after a wall, a hard touchdown or a rest, and ends only at arrival
// or its time limit. Three skills the short courses never asked for: taking off to a point above, a far goal on a
// partial reserve, and going on after a mistake.
import { TICK_RATE, YAW_UNITS } from "../../shared/coords.ts";
import type { BodyKeys } from "../../shared/flight/body.ts";
import { nativeSurface } from "../../shared/flight/suit-native.ts";
import { SOFT_LANDING } from "../../shared/flight/suit.ts";
import { Rng } from "../../shared/rng.ts";
import { Body, JET_BOOST, JET_CAPACITY, JET_FULL_SUIT, stepOut } from "../../shared/sim/character.ts";
import { capsuleFree, type CollisionWorld } from "../../shared/world/collide.ts";
import type { MapData } from "../../shared/world/mapfile.ts";
import { castWorld, HIT_NONE, rayHit } from "../../shared/world/ray.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import { District, districtFor, DISTRICT_WIDE, margin, spacing, visible, type Site } from "./district-course.ts";
import { CourseControls } from "./native-course.ts";

export const RULES_FAMILIES = ["up", "far", "recover"] as const;
/** Where walls are met in the game: on foot or low beside a building, and landing in a street beside one. */
export const WALL_FAMILIES = ["foot-wall", "land-wall", "behind", "hidden-up"] as const;
const ALL_RULES = [...RULES_FAMILIES, ...WALL_FAMILIES] as const;
export type RulesFamily = typeof ALL_RULES[number];
/** The wide training windows less the Miami window the city test flies. */
export const RULES_TRAIN: readonly string[] = DISTRICT_WIDE.filter(name => name !== "miami-slice");
export const RULES_DEV = "las-vegas-86-102";
export const RULES_DEV_FIRST = 56_000_001;
/** Development seeds of a family: a block of ten thousand each. */
export const rulesDevSeed = (family: number, i: number): number => RULES_DEV_FIRST + family * 10_000 + i;

/** The kinds of start, by number in the episode log. */
export const RULES_VARIANTS = ["ground-near", "ground", "air-near", "air", "air-land", "air-fly", "ground-land", "ground-fly",
  "wall", "under", "past", "empty", "foot", "low", "by-wall", "behind-air", "behind-foot", "hidden-land", "hidden-fly"] as const;
const reg = coreRegistry(), survivor = reg.move[reg.index.get("core:survivor")!]!;
const empty = new Body();
const TIME = .051, ARRIVE = 9, TIMEOUT = -7, GROUND_FAR = 25, SAFE = 12;
interface Point { x: number; y: number; z: number }

/** A factor on the cost of a wall or a touchdown in the courses that go on after one (the learner's say). */
export const MISTAKES = { scale: 1, wall: 1, touch: 1, empty: 0 };

/** The further cost of a touchdown made with the reserve run empty, in the courses that go on after one. */
export const emptyTouch = (b: Body): number => b.jetSpent >= JET_CAPACITY * .95 ? MISTAKES.scale * MISTAKES.empty : 0;

/** The cost of a touchdown at `speed` m/s: free to a soft landing, then rising to the game's safe limit and past it. */
export function touchdownCost(speed: number): number {
  if (speed <= SOFT_LANDING) return 0;
  if (speed <= SAFE) return .5 * (speed - SOFT_LANDING);
  return .5 * (SAFE - SOFT_LANDING) + speed - SAFE;
}

export class RulesCourse {
  readonly body = new Body();
  readonly start: Point = { x: 0, y: 0, z: 0 };
  readonly goal: Point = { x: 0, y: 0, z: 0 };
  family: RulesFamily = "up";
  variant: typeof RULES_VARIANTS[number] = "ground";
  difficulty = 1;
  slice = "";
  mapId = "";
  map!: MapData;
  world!: CollisionWorld;
  goalKind: "land" | "fly" = "fly";
  targetRoof = false;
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
  startDistance = 0;
  bestDistance = 0;
  readonly completedLegs = 0;
  private readonly controls = new CourseControls();
  private district!: District;
  private edge = 0;
  private touching = false;
  private soft = true;
  private settled = 0;

  get secondsLeft(): number { return (this.limit - this.ticks) / TICK_RATE; }

  reset(family: RulesFamily | number, seed: number, difficulty = 1, split: "train" | "dev" = "train"): void {
    const index = typeof family === "number" ? family : ALL_RULES.indexOf(family), name = ALL_RULES[index];
    if (!name || !Number.isInteger(seed) || !Number.isFinite(difficulty)) throw Error("Unknown rules course or seed");
    this.family = name;
    this.difficulty = Math.max(0, Math.min(1, difficulty));
    const r = new Rng(seed ^ Math.imul(index + 1, 0x27d4eb2f));
    this.slice = split === "dev" ? RULES_DEV : RULES_TRAIN[r.int(RULES_TRAIN.length)]!;
    const d = this.district = districtFor(this.slice);
    this.map = d.map;
    this.mapId = d.map.id;
    this.world = d.world;
    this.edge = d.width - 1;
    // The kind of start is drawn once, so starts that are harder to place are not drawn less often.
    const k = [r.float(), r.float(), r.float()];
    for (let draw = 0; ; draw++) {
      if (draw > 20_000) throw Error(`No ${name} start in ${this.slice}`);
      this.touching = false;
      if (name === "up" ? this.up(r, k) : name === "far" ? this.far(r, k) : name === "recover" ? this.recover(r, k)
        : name === "foot-wall" ? this.footWall(r, k) : name === "land-wall" ? this.landWall(r, k) : name === "behind" ? this.behind(r, k) : this.hiddenUp(r, k)) break;
    }
    this.controls.reset();
    this.ticks = this.contacts = this.hardLandings = this.unsafeLandings = this.touchdowns = this.settled = 0;
    this.airborneTicks = this.groundTicks = this.emptyTicks = this.boostTicks = 0;
    this.done = this.success = false;
    this.reason = "";
    this.soft = true;
    this.radius = this.goalKind === "land" ? 3 - .4 * this.difficulty : 2.65 - .35 * this.difficulty;
    const b = this.body;
    this.distance = this.startDistance = this.bestDistance = Math.hypot(b.x - this.goal.x, b.y - this.goal.y, b.z - this.goal.z);
    const metres = Math.hypot(this.goal.x - b.x, this.goal.z - b.z);
    this.limit = Math.round(TICK_RATE * (name === "up" ? 12 : name === "far" || name === "hidden-up" ? 20 + metres / 6 : name === "foot-wall" ? 12 + metres / 6 : 15 + metres / 6));
  }

  private pick(r: Rng, roofShare: number): Site {
    const d = this.district, pool = r.float() < roofShare ? d.roofs : d.ground;
    return pool[r.int(pool.length)]!;
  }

  /** The site nearest a map point, if there is one there. */
  private siteAt(x: number, z: number): Site | null {
    const d = this.district, i = Math.round((x - margin) / spacing), j = Math.round((z - margin) / spacing);
    return i < 0 || j < 0 || i >= d.stride || j >= d.stride ? null : d.sites[j * d.stride + i]!;
  }

  private free(x: number, y: number, z: number, room = 0): boolean {
    return x > margin && z > margin && x < this.edge - margin && z < this.edge - margin &&
      capsuleFree(this.world, x, y, z, survivor.radius + room, survivor.height);
  }

  /** Sets the body down: standing on its surface or aloft, with the reserve left and a heading. */
  private place(p: Point, grounded: boolean, left: number, yaw: number, vx = 0, vy = 0, vz = 0): void {
    const b = this.body;
    b.copy(empty);
    b.x = p.x; b.y = p.y; b.z = p.z;
    b.jetGear = JET_FULL_SUIT;
    b.grounded = grounded;
    b.jetSpent = Math.round((1 - left) * JET_CAPACITY);
    b.yaw = Math.round(yaw * YAW_UNITS / (2 * Math.PI)) & 0xffff;
    b.vx = vx; b.vy = vy; b.vz = vz;
    this.start.x = p.x; this.start.y = p.y; this.start.z = p.z;
  }

  /**
   * A goal `min` to `max` metres from `from` along `bearing` (any when null) give or take `spread`: a site to land on or
   * a point to fly through 3 to 8 m over one, no more than `rise` above `from`.
   */
  private aimFrom(r: Rng, from: Point, min: number, max: number, rise: number, land: boolean, bearing: number | null, spread = Math.PI): boolean {
    for (let draw = 0; draw < 64; draw++) {
      const yaw = bearing === null ? r.range(0, 2 * Math.PI) : bearing + r.range(-spread, spread), length = r.range(min, max);
      const s = this.siteAt(from.x + Math.sin(yaw) * length, from.z + Math.cos(yaw) * length);
      if (!s) continue;
      const flat = Math.hypot(s.x - from.x, s.z - from.z);
      if (flat < min * .9 || flat > max * 1.1) continue;
      const y = land ? s.y : s.y + r.range(3, 8);
      if (y - from.y > rise || (!land && !this.free(s.x, y, s.z, .3))) continue;
      this.goal.x = s.x; this.goal.y = y; this.goal.z = s.z;
      this.goalKind = land ? "land" : "fly";
      this.targetRoof = s.roof;
      return true;
    }
    return false;
  }

  /** On the ground 70%, just off it 30%; a point 4 to 12 m over the surface, near or up to 40 m on, to fly through. */
  private up(r: Rng, k: number[]): boolean {
    const s = this.pick(r, .4), grounded = k[0]! < .7, near = k[1]! < .4;
    const y = grounded ? s.y : s.y + r.range(.3, 2.5);
    if (!grounded && !this.free(s.x, y, s.z, .2)) return false;
    const yaw = r.range(0, 2 * Math.PI), length = near ? r.range(0, 6) : r.range(6, 40);
    const gx = s.x + Math.sin(yaw) * length, gz = s.z + Math.cos(yaw) * length;
    const gy = nativeSurface(this.world, gx, gz) + r.range(4, 12);
    if (gy < s.y + 2.5 || !this.free(gx, gy, gz, .3)) return false;
    const climb = { x: s.x, y: gy, z: s.z };
    if (!this.free(s.x, gy, s.z) || !visible(this.world, { x: s.x, y: y + .1, z: s.z }, climb) || !visible(this.world, climb, { x: gx, y: gy, z: gz })) return false;
    const speed = grounded ? 0 : r.range(0, 3), heading = r.range(0, 2 * Math.PI);
    this.place({ x: s.x, y, z: s.z }, grounded, r.range(.3, 1), r.range(0, 2 * Math.PI),
      Math.sin(heading) * speed, grounded ? 0 : r.range(-1, 3), Math.cos(heading) * speed);
    this.goal.x = gx; this.goal.y = gy; this.goal.z = gz;
    this.goalKind = "fly";
    this.variant = grounded ? (near ? "ground-near" : "ground") : near ? "air-near" : "air";
    return true;
  }

  /** Aloft or standing, half each, on 5% to a full reserve at up to 20 m/s; a landing or a point 60 to 300 m on. */
  private far(r: Rng, k: number[]): boolean {
    const s = this.pick(r, .45), aloft = k[0]! < .5, d = this.difficulty;
    const y = aloft ? s.y + r.range(2, 12) : s.y;
    if (aloft && !this.free(s.x, y, s.z, .3)) return false;
    const from = { x: s.x, y, z: s.z };
    if (!this.aimFrom(r, from, 60, 60 + 240 * d, 30, k[1]! < .6, null)) return false;
    const bearing = Math.atan2(this.goal.x - s.x, this.goal.z - s.z), heading = bearing + r.range(-1.2, 1.2);
    const speed = aloft ? r.range(0, 20) : 0;
    this.place(from, !aloft, r.range(.05, 1), bearing + r.range(-1.5, 1.5), Math.sin(heading) * speed, aloft ? r.range(-2, 2) : 0, Math.cos(heading) * speed);
    this.variant = aloft ? (this.goalKind === "land" ? "air-land" : "air-fly") : this.goalKind === "land" ? "ground-land" : "ground-fly";
    return true;
  }

  /** A building's face within `reach` metres of (x, y + 1, z) along some heading: the heading and the metres to it. */
  private facade(r: Rng, x: number, y: number, z: number, reach: number): { yaw: number; t: number } | null {
    const first = r.range(0, 2 * Math.PI);
    for (let i = 0; i < 8; i++) {
      const yaw = first + i * Math.PI / 4;
      if (castWorld(this.world, x, y + 1, z, Math.sin(yaw), 0, Math.cos(yaw), reach, true) !== HIT_NONE) return { yaw, t: rayHit.t };
    }
    return null;
  }

  /** On foot or a little off the ground, beside a building's face; a goal 15 to 60 m away, a landing or a point. */
  private footWall(r: Rng, k: number[]): boolean {
    const s = this.pick(r, .15), grounded = k[0]! < .6, f = this.facade(r, s.x, s.y, s.z, 6);
    if (!f) return false;
    const back = f.t - survivor.radius - r.range(.05, 1.5);
    if (back < 0) return false;
    const x = s.x + Math.sin(f.yaw) * back, z = s.z + Math.cos(f.yaw) * back, y = grounded ? s.y : s.y + r.range(.5, 2.5);
    if (!this.free(x, grounded ? y + .05 : y, z)) return false;
    if (grounded && Math.abs(nativeSurface(this.world, x, z) - y) > .3) return false;
    if (!this.aimFrom(r, { x, y, z }, 15, 60, 25, k[1]! < .5, null)) return false;
    const heading = r.range(0, 2 * Math.PI), v = grounded ? r.range(0, 3) : r.range(0, 6);
    this.place({ x, y, z }, grounded, r.range(.2, 1), r.range(0, 2 * Math.PI), Math.sin(heading) * v, grounded ? 0 : r.range(-1, 1), Math.cos(heading) * v);
    this.variant = grounded ? "foot" : "low";
    return true;
  }

  /** Pressed against a building's face, in the air or on foot, with the goal behind the building 20 to 80 m on. */
  private behind(r: Rng, k: number[]): boolean {
    const s = this.pick(r, .2), grounded = k[0]! < .4, y = grounded ? s.y : s.y + r.range(1, 12), f = this.facade(r, s.x, y, s.z, 8);
    if (!f) return false;
    const back = f.t - survivor.radius - r.range(.05, .3);
    if (back < 0) return false;
    const x = s.x + Math.sin(f.yaw) * back, z = s.z + Math.cos(f.yaw) * back;
    if (!this.free(x, grounded ? y + .05 : y, z)) return false;
    if (grounded && Math.abs(nativeSurface(this.world, x, z) - y) > .3) return false;
    if (!this.aimFrom(r, { x, y, z }, 20, 80, 25, k[1]! < .5, f.yaw, .5)) return false;
    const v = r.range(0, 6);
    this.place({ x, y, z }, grounded, r.range(.2, 1), f.yaw + r.range(-.6, .6), Math.sin(f.yaw) * v, grounded ? 0 : r.range(-2, 1), Math.cos(f.yaw) * v);
    this.touching = true;
    this.variant = grounded ? "behind-foot" : "behind-air";
    return true;
  }

  /**
   * In a street, on foot or low, with the goal 30 to 170 m on and 2 to 20 m higher, out of sight behind something built:
   * a roof to land on, or a point over one. The way there climbs before a face or goes round it.
   */
  private hiddenUp(r: Rng, k: number[]): boolean {
    const s = this.pick(r, 0), grounded = k[0]! < .5, y = grounded ? s.y : s.y + r.range(1, 4), land = k[1]! < .6;
    if (!grounded && !this.free(s.x, y, s.z, .2)) return false;
    for (let draw = 0; draw < 32; draw++) {
      const yaw = r.range(0, 2 * Math.PI), length = r.range(30, 170);
      const g = this.siteAt(s.x + Math.sin(yaw) * length, s.z + Math.cos(yaw) * length);
      if (!g || !g.roof) continue;
      const gy = land ? g.y : g.y + r.range(2, 6), rise = gy - y;
      if (rise < 2 || rise > 20 || (!land && !this.free(g.x, gy, g.z, .3))) continue;
      const dx = g.x - s.x, dy = gy - y, dz = g.z - s.z, d = Math.hypot(dx, dy, dz);
      if (castWorld(this.world, s.x, y + 1, s.z, dx / d, dy / d, dz / d, d - 1, true) === HIT_NONE) continue;
      this.goal.x = g.x; this.goal.y = gy; this.goal.z = g.z;
      this.goalKind = land ? "land" : "fly";
      this.targetRoof = true;
      const heading = Math.atan2(dx, dz), v = grounded ? 0 : r.range(0, 6);
      this.place({ x: s.x, y, z: s.z }, grounded, r.range(.3, 1), heading + r.range(-1, 1), Math.sin(heading) * v, 0, Math.cos(heading) * v);
      this.variant = land ? "hidden-land" : "hidden-fly";
      return true;
    }
    return false;
  }

  /** A landing in a street within 3 m of a building's face, from 25 to 80 m off in the air. */
  private landWall(r: Rng, k: number[]): boolean {
    const g = this.pick(r, 0);
    if (!this.facade(r, g.x, g.y, g.z, 3)) return false;
    const yaw = r.range(0, 2 * Math.PI), length = r.range(25, 80);
    const s = this.siteAt(g.x + Math.sin(yaw) * length, g.z + Math.cos(yaw) * length);
    if (!s) return false;
    const y = s.y + r.range(3, 12);
    if (!this.free(s.x, y, s.z, .3)) return false;
    this.goal.x = g.x; this.goal.y = g.y; this.goal.z = g.z;
    this.goalKind = "land";
    this.targetRoof = false;
    const bearing = Math.atan2(g.x - s.x, g.z - s.z), heading = bearing + r.range(-.8, .8), v = r.range(0, 15);
    this.place({ x: s.x, y, z: s.z }, false, k[0]! < .5 ? r.range(.2, .6) : r.range(.6, 1), bearing + r.range(-.6, .6), Math.sin(heading) * v, r.range(-1.5, 1.5), Math.cos(heading) * v);
    this.variant = "by-wall";
    return true;
  }

  /** Just after a mistake: against a wall, under or just past a point it was making for, or nearly empty and fast. */
  private recover(r: Rng, k: number[]): boolean {
    const kind = k[0]!, left = r.range(.15, 1);
    if (kind < .4) {
      const s = this.pick(r, .25), grounded = k[1]! < .4, y = grounded ? s.y : s.y + r.range(1.5, 10);
      const yaw = r.range(0, 2 * Math.PI), dx = Math.sin(yaw), dz = Math.cos(yaw);
      if (castWorld(this.world, s.x, y + 1, s.z, dx, 0, dz, 8, true) === HIT_NONE) return false;
      const back = rayHit.t - survivor.radius - .08;
      if (back < 0) return false;
      const x = s.x + dx * back, z = s.z + dz * back;
      if (!this.free(x, grounded ? y + .05 : y, z)) return false;
      if (grounded && Math.abs(nativeSurface(this.world, x, z) - y) > .3) return false;
      const behind = k[2]! < .5;
      if (!this.aimFrom(r, { x, y, z }, 20, 80, 25, r.float() < .5, behind ? yaw : null, behind ? .8 : Math.PI)) return false;
      const speed = r.range(0, 8);
      this.place({ x, y, z }, grounded, left, yaw + r.range(-.6, .6), dx * speed, grounded ? 0 : r.range(-3, 1), dz * speed);
      this.touching = true;
      this.variant = "wall";
      return true;
    }
    if (kind < .7) {
      const s = this.pick(r, .35), point = { x: s.x, y: s.y + r.range(4, 12), z: s.z };
      if (!this.free(point.x, point.y, point.z, .3)) return false;
      const under = k[1]! < .5, u = r.range(0, 2 * Math.PI);
      let p: Point = { x: s.x, y: s.y, z: s.z }, v = 0;
      if (!under) {
        const past = r.range(2, 8);
        p = { x: point.x + Math.sin(u) * past, y: point.y + r.range(-1.5, 1.5), z: point.z + Math.cos(u) * past };
        if (!this.free(p.x, p.y, p.z, .2) || !visible(this.world, point, p)) return false;
        v = r.range(4, 14);
      }
      if (!this.aimFrom(r, point, 20, 80, 20, k[2]! < .4, u + (r.int(2) ? 1 : -1) * r.range(.5, 2.5), .3)) return false;
      this.place(p, under, left, u + r.range(-.4, .4), Math.sin(u) * v, under ? 0 : r.range(-2, 2), Math.cos(u) * v);
      this.variant = under ? "under" : "past";
      return true;
    }
    const s = this.pick(r, .3), y = s.y + r.range(3, 15);
    if (!this.free(s.x, y, s.z, .5)) return false;
    if (!this.aimFrom(r, { x: s.x, y, z: s.z }, 20, 80, 20, k[1]! < .5, null)) return false;
    const bearing = Math.atan2(this.goal.x - s.x, this.goal.z - s.z), heading = bearing + r.range(-1.5, 1.5), speed = r.range(10, 22);
    const dx = Math.sin(heading), dz = Math.cos(heading);
    if (castWorld(this.world, s.x, y + 1, s.z, dx, 0, dz, Math.min(12, speed * .5), true) !== HIT_NONE) return false;
    this.place({ x: s.x, y, z: s.z }, false, r.range(.02, .15), heading + r.range(-.3, .3), dx * speed, r.range(-3, 1), dz * speed);
    this.variant = "empty";
    return true;
  }

  private finish(reason: string): number {
    this.reason = reason;
    this.done = true;
    this.success = reason === "arrived";
    return this.success ? ARRIVE : TIMEOUT;
  }

  step(keys: BodyKeys): number {
    if (this.done) return 0;
    const b = this.body, g = this.goal, wasGrounded = b.grounded;
    this.controls.step(this.world, b, keys);
    this.ticks++;
    const horizontal = Math.hypot(b.x - g.x, b.z - g.z), distance = Math.hypot(horizontal, b.y - g.y);
    const gain = this.distance - distance;
    // On foot far from the goal, a metre gained is worth less than in the air; a metre lost costs the same.
    let reward = (b.grounded && distance > GROUND_FAR && gain > 0 ? .14 : .35) * gain - TIME;
    this.distance = distance;
    this.bestDistance = Math.min(this.bestDistance, distance);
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
      if (speed > SAFE) this.unsafeLandings++;
      reward -= MISTAKES.scale * MISTAKES.touch * touchdownCost(speed) + emptyTouch(b);
      this.soft = speed <= SOFT_LANDING;
    }
    if (this.goalKind === "fly") {
      if (!b.grounded && distance <= this.radius) return reward + this.finish("arrived");
    } else if (b.grounded && this.soft && horizontal <= this.radius && Math.abs(b.y - g.y) <= (this.targetRoof ? .3 : .65)) {
      if (Math.hypot(b.vx, b.vz) <= 3) {
        if (++this.settled >= 4) return reward + this.finish("arrived");
      } else this.settled = 0;
    } else this.settled = 0;
    if (this.ticks >= this.limit || b.x < 1 || b.z < 1 || b.x > this.edge || b.z > this.edge) return reward + this.finish("timeout");
    return reward;
  }
}
