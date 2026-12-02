// Districts use the built map's collision pieces and terrain. Only geometry determines which missions can be drawn.
import { existsSync, readdirSync } from "node:fs";
import { CHUNK_SIZE, TICK_RATE, YAW_UNITS } from "../../shared/coords.ts";
import type { BodyKeys } from "../../shared/flight/body.ts";
import { nativeSurface } from "../../shared/flight/suit-native.ts";
import { SOFT_LANDING } from "../../shared/flight/suit.ts";
import { Rng } from "../../shared/rng.ts";
import { Body, BTN_JUMP, JET_FULL_SUIT, stepOut } from "../../shared/sim/character.ts";
import { capsuleFree, groundStands, groundUnder, restingAt, type CollisionWorld } from "../../shared/world/collide.ts";
import { mapHeightfield, placeStatics, type MapData } from "../../shared/world/mapfile.ts";
import { castWorld, HIT_NONE, HIT_STRUCTURE, rayHit } from "../../shared/world/ray.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import { mapOf } from "../flight/lab.ts";
import { CourseControls } from "./native-course.ts";

export const DISTRICT_FAMILIES = ["district-air", "district-roof", "district-street"] as const;
export type DistrictFamily = typeof DISTRICT_FAMILIES[number];
export type DistrictSplit = "train" | "expanded" | "wide" | "dev" | "final";
export const DISTRICT_TRAIN = ["miami-slice", "tampa-106-90", "tampa-105-81"] as const;
export const DISTRICT_EXPANDED = [...DISTRICT_TRAIN, "miami-112-54", "miami-115-86",
  "los-angeles-60-61", "los-angeles-57-52", "los-angeles-69-60"] as const;
export const DISTRICT_WIDE = [...DISTRICT_EXPANDED,
  "miami-106-103", "miami-108-64", "miami-186-0", "miami-5-149", "miami-106-119",
  "tampa-116-91", "tampa-200-72", "tampa-128-65", "tampa-159-10", "tampa-92-79", "tampa-106-67",
  "los-angeles-51-61", "los-angeles-52-70", "los-angeles-66-51", "los-angeles-236-104", "los-angeles-116-82",
] as const;
const vegas = "las-vegas-86-102";
const reg = coreRegistry(), survivor = reg.move[reg.index.get("core:survivor")!]!;
const empty = new Body();
export const margin = 12, spacing = 5;
interface Point { x: number; y: number; z: number }
export interface Site extends Point { roof: boolean }
interface Crossing { x: number; z: number; dx: number; dz: number; ceiling: number }
interface Mission { a: Point; b: Point; sourceRoof: boolean; targetRoof: boolean; cross: Crossing | null; draws: number }
let finalSlice = "";
function geography(split: DistrictSplit, r: Rng): string {
  if (split === "train") return DISTRICT_TRAIN[r.int(DISTRICT_TRAIN.length)]!;
  if (split === "expanded") return DISTRICT_EXPANDED[r.int(DISTRICT_EXPANDED.length)]!;
  if (split === "wide") return DISTRICT_WIDE[r.int(DISTRICT_WIDE.length)]!;
  if (split === "dev") return vegas;
  if (split !== "final") throw Error("Unknown district split");
  if (!finalSlice) {
    for (const location of ["../../tests/fixtures/", "../../var/learn/slices/"]) {
      const dir = new URL(location, import.meta.url);
      if (!existsSync(dir)) continue;
      const owned = readdirSync(dir).filter(f => /^san-francisco-\d+-\d+\.gz$/.test(f));
      if (owned.length > 1) throw Error("The final district needs a single San Francisco window");
      if (owned.length === 1) {
        finalSlice = owned[0]!.slice(0, -3);
        break;
      }
    }
    if (!finalSlice) throw Error("Prepare one San Francisco window with tools/learn/slices.ts for the final district");
  }
  return finalSlice;
}

function site(w: CollisionWorld, x: number, z: number): Site | null {
  const terrain = groundUnder(w.hf, x, z, survivor.radius), stands = groundStands(survivor.slopeCos);
  const top = nativeSurface(w, x, z), roof = top > terrain + 2;
  if (!roof && (!stands || top < w.hf.seaLevel + .1 || Math.abs(top - terrain) > .45)) return null;
  if (!capsuleFree(w, x, top + .08, z, survivor.radius, survivor.height)) return null;
  const y = roof ? restingAt(w, x, top + .05, z, survivor.radius, survivor.height, .25, survivor.slopeCos) : terrain;
  if (!Number.isFinite(y) || Math.abs(y - top) > .22) return null;
  for (let i = 0; i < 4; i++) {
    const ox = i === 0 ? 1.4 : i === 1 ? -1.4 : 0;
    const oz = i === 2 ? 1.4 : i === 3 ? -1.4 : 0;
    if (Math.abs(nativeSurface(w, x + ox, z + oz) - y) > (roof ? .2 : .45)) return null;
  }
  return { x, y, z, roof };
}

export function visible(w: CollisionWorld, a: Point, b: Point): boolean {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, length = Math.hypot(dx, dy, dz), flat = Math.hypot(dx, dz);
  if (length < .01 || flat < .01) return true;
  const near = survivor.radius * 1.4;
  for (let i = 0; i < 4; i++) {
    const side = i % 2 ? near : -near, y = i < 2 ? .15 : survivor.height - .1;
    if (castWorld(w, a.x - side * dz / flat, a.y + y, a.z + side * dx / flat,
      dx / length, dy / length, dz / length, length, true) !== HIT_NONE) return false;
  }
  return true;
}

function landingClear(w: CollisionWorld, a: Site, b: Site, vertical: number): boolean {
  if (a.roof && b.roof && vertical < 2) {
    let gap = false;
    for (let f = .2; f < .9; f += .15) {
      const y = nativeSurface(w, a.x + (b.x - a.x) * f, a.z + (b.z - a.z) * f);
      if (y < Math.min(a.y, b.y) - 1.8) { gap = true; break; }
    }
    if (!gap) return false;
  }
  const high = Math.max(a.y, b.y) + 1.5;
  return visible(w, { ...a, y: high }, { ...b, y: high });
}

/** The direct flight hits a real facade, and a low, capsule-wide flight around it has room. */
function street(w: CollisionWorld, a: Point, b: Point): Crossing | null {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, flat = Math.hypot(dx, dz), length = Math.hypot(flat, dy);
  if (castWorld(w, a.x, a.y + .8, a.z, dx / length, dy / length, dz / length, length, true) !== HIT_STRUCTURE) return null;
  const t = (rayHit.t + .5) / length;
  if (t < .15 || t > .85) return null;
  const x = a.x + t * dx, z = a.z + t * dz, top = nativeSurface(w, x, z);
  if (top < a.y + t * dy + survivor.height + .6) return null;
  const ux = dx / flat, uz = dz / flat;
  for (const width of [5, 10, 17, 25]) for (const sign of [-1, 1]) {
    const side = sign * width, x1 = a.x + dx * .23 - uz * side, x2 = a.x + dx * .77 - uz * side;
    const z1 = a.z + dz * .23 + ux * side, z2 = a.z + dz * .77 + ux * side;
    const p = { x: x1, y: a.y + dy * .23, z: z1 }, q = { x: x2, y: a.y + dy * .77, z: z2 };
    if (visible(w, a, p) && visible(w, p, q) && visible(w, q, b)) {
      return { x, z, dx: ux, dz: uz, ceiling: Math.min(top - .15, Math.max(a.y, b.y) + 3.5) };
    }
  }
  return null;
}

export class District {
  readonly map: MapData;
  readonly world: CollisionWorld;
  readonly width: number;
  readonly stride: number;
  readonly sites: (Site | null)[];
  readonly roofs: Site[] = [];
  readonly ground: Site[] = [];
  private readonly spares = new Map<DistrictFamily, Mission>();
  private spareRelay?: readonly Site[];

  constructor(name: string) {
    const map = this.map = mapOf({ map: name === "miami-slice" ? { kind: "miami", chunks: 9 } : { kind: "slice", chunks: 9, slice: name } });
    const structs = new StructureStore(map.dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
    placeStatics(map, structs, reg);
    this.world = { hf: mapHeightfield(map), structs };
    this.width = map.dims.chunksX * CHUNK_SIZE;
    this.stride = Math.ceil((this.width - 2 * margin) / spacing);
    this.sites = [];
    for (let j = 0; j < this.stride; j++) for (let i = 0; i < this.stride; i++) {
      const p = site(this.world, margin + i * spacing, margin + j * spacing);
      this.sites.push(p);
      if (p) (p.roof ? this.roofs : this.ground).push(p);
    }
    if (!this.roofs.length || !this.ground.length) throw Error("The district needs dry ground and broad roofs");
    const r = new Rng(0xa1e253d3);
    for (const family of DISTRICT_FAMILIES) {
      let spare: Mission | null = null;
      for (let i = 0; !spare && i < 8; i++) spare = this.draw(family, 0, r);
      if (!spare) throw Error(`District ${name} has no admissible ${family} mission`);
      this.spares.set(family, { ...spare, draws: 8193 });
    }
  }

  mission(family: DistrictFamily, d: number, r: Rng): Mission {
    return this.draw(family, d, r) ?? this.spares.get(family)!;
  }

  relay(d: number, r: Rng, legs: number): { route: readonly Site[]; draws: number } {
    if (!this.spareRelay) {
      const spare = this.drawRelay(0, new Rng(0xa1e253d3), 4);
      if (!spare) throw Error("The district needs a connected low-difficulty relay");
      this.spareRelay = spare.route;
    }
    return this.drawRelay(d, r, legs) ?? { route: this.spareRelay.slice(0, legs + 1), draws: 65_537 };
  }

  private drawRelay(d: number, r: Rng, legs: number): { route: Site[]; draws: number } | null {
    let draws = 0;
    const max = 34 + 16 * d;
    while (draws < 65_536) {
      const pool = r.int(2) ? this.roofs : this.ground;
      const route = [pool[r.int(pool.length)]!];
      while (route.length <= legs) {
        const a = route[route.length - 1]!, prev = route[route.length - 2];
        const incoming = prev ? Math.atan2(a.x - prev.x, a.z - prev.z) : 0;
        let next: Site | undefined;
        for (let attempt = 0; attempt < 96; attempt++) {
          draws++;
          const bearing = prev ? incoming + (r.int(2) ? 1 : -1) * r.range(.63, 2.56) : r.range(0, 2 * Math.PI);
          const len = r.range(15, max);
          const i = Math.round((a.x + Math.sin(bearing) * len - margin) / spacing);
          const j = Math.round((a.z + Math.cos(bearing) * len - margin) / spacing);
          if (i < 0 || i >= this.stride || j < 0 || j >= this.stride) continue;
          const b = this.sites[j * this.stride + i];
          if (!b || (!a.roof && !b.roof) || route.some(p => Math.hypot(b.x - p.x, b.z - p.z) < 10)) continue;
          const dx = b.x - a.x, dz = b.z - a.z, flat = Math.hypot(dx, dz), vertical = Math.abs(b.y - a.y);
          if (flat < 15 || flat > max || vertical > 7 + 7 * d) continue;
          if (prev && Math.abs((Math.sin(incoming) * dx + Math.cos(incoming) * dz) / flat) > .88) continue;
          if (!landingClear(this.world, a, b, vertical)) continue;
          next = b;
          break;
        }
        if (!next) break;
        route.push(next);
      }
      if (route.length === legs + 1) return { route, draws };
    }
    return null;
  }

  private draw(family: DistrictFamily, d: number, r: Rng): Mission | null {
    const landing = family === "district-roof", obstructed = family === "district-street";
    const variant = landing ? r.int(3) : 0;
    const pool = landing ? (variant === 0 ? this.ground : this.roofs) :
      (!obstructed && r.int(2) ? this.roofs : this.ground);
    for (let draws = 1; draws <= 8192; draws++) {
      const start = pool[r.int(pool.length)]!;
      const yaw = r.range(0, 2 * Math.PI), length = r.range(15, 31 + 32 * d);
      const i = Math.round((start.x + Math.sin(yaw) * length - margin) / spacing);
      const j = Math.round((start.z + Math.cos(yaw) * length - margin) / spacing);
      if (i < 0 || j < 0 || i >= this.stride || j >= this.stride) continue;
      const end = this.sites[j * this.stride + i];
      if (!end || (landing && end.roof !== (variant !== 1)) || (obstructed && end.roof)) continue;
      const vertical = Math.abs(end.y - start.y), maxRise = landing ? 6 + 8 * d : obstructed ? 2 : 3 + 6 * d;
      if (vertical > maxRise) continue;
      const a = { ...start }, b = { ...end };
      const flat = Math.hypot(a.x - b.x, a.z - b.z);
      if (flat < 15 || flat > 65) continue;
      if (landing) {
        if (!landingClear(this.world, start, end, vertical)) continue;
      } else {
        const altitude = r.range(3.2, 4.5 + 2.5 * d);
        a.y += altitude;
        b.y += altitude + r.range(-.5 - d, .5 + d);
      }
      const cross = obstructed ? street(this.world, a, b) : null;
      if (obstructed ? !cross : !landing && !visible(this.world, a, b)) continue;
      return { a, b, sourceRoof: start.roof, targetRoof: end.roof, cross, draws };
    }
    return null;
  }
}

const districts = new Map<string, District>();
export function districtFor(slice: string): District {
  let district = districts.get(slice);
  if (!district) { district = new District(slice); districts.set(slice, district); }
  return district;
}

class DistrictFlight<F extends string> {
  family: F;

  protected constructor(family: F) { this.family = family; }
  readonly body = new Body();
  readonly start: Point = { x: 0, y: 0, z: 0 };
  readonly goal: Point = { x: 0, y: 0, z: 0 };
  difficulty = 0;
  slice = "";
  mapId = "";
  map!: MapData;
  world!: CollisionWorld;
  sourceRoof = false;
  targetRoof = false;
  draws = 0;
  leg = 0;
  legCount = 1;
  completedLegs = 0;
  goalKind: "land" | "fly" = "fly";
  ticks = 0;
  done = false;
  success = false;
  reason = "";
  radius = 0;
  contacts = 0;
  hardLandings = 0;
  airborneTicks = 0;
  clearances = 0;
  distance = 0;
  bestDistance = 0;
  private readonly controls = new CourseControls();
  private crossing: Crossing | null = null;
  private settled = 0;
  private jumped = false;
  private legAirborne = false;
  private route: readonly Site[] = [];
  private limit = 0;
  private edge = 0;

  get secondsLeft(): number { return (this.limit - this.ticks) / TICK_RATE; }
  /** The stop after this one on a relay, where there is one. */
  nextStop(): { x: number; y: number; z: number; land: boolean } | null {
    const q = this.route[this.leg + 2];
    return q ? { x: q.x, y: q.y, z: q.z, land: true } : null;
  }

  protected begin(district: District, m: Mission, landing: boolean, r: Rng, route: readonly Site[] = []): void {
    this.leg = 0;
    this.legCount = route.length ? route.length - 1 : 1;
    this.route = route;
    this.legAirborne = false;
    const b = this.body;
    this.map = district.map;
    this.mapId = this.map.id;
    this.world = district.world;
    this.edge = district.width - 1;
    this.sourceRoof = m.sourceRoof; this.targetRoof = m.targetRoof;
    this.draws = m.draws;
    this.start.x = m.a.x; this.start.y = m.a.y; this.start.z = m.a.z;
    this.goal.x = m.b.x; this.goal.y = m.b.y; this.goal.z = m.b.z;
    this.crossing = m.cross;
    this.goalKind = landing ? "land" : "fly";
    this.radius = this.goalKind === "land" ? 3 - .4 * this.difficulty : 2.75 - .3 * this.difficulty;
    b.copy(empty);
    Object.assign(b, this.start);
    b.jetGear = JET_FULL_SUIT;
    b.grounded = this.goalKind === "land";
    const yaw = Math.atan2(this.goal.x - b.x, this.goal.z - b.z);
    const angle = .65 + 2 * this.difficulty, speed = (b.grounded ? 2 : 4.5) * this.difficulty;
    b.yaw = Math.round((yaw + r.range(-angle, angle)) * YAW_UNITS / (2 * Math.PI)) & 0xffff;
    b.vx = r.range(-speed, speed); b.vz = r.range(-speed, speed);
    b.vy = b.grounded ? 0 : r.range(-1.1, 1.1) * this.difficulty;
    this.controls.reset();
    this.ticks = this.contacts = this.hardLandings = this.airborneTicks = this.completedLegs = this.clearances = this.settled = 0;
    this.jumped = this.done = this.success = false;
    this.reason = "";
    this.distance = this.bestDistance = Math.hypot(b.x - this.goal.x, b.y - this.goal.y, b.z - this.goal.z);
    this.limit = TICK_RATE * (12 + this.distance / 10);
  }

  private finish(reason: string): number {
    this.reason = reason;
    this.done = true;
    this.success = reason === "arrived";
    if (this.success) this.completedLegs = this.legCount;
    return this.success ? 9 : -3;
  }

  step(keys: BodyKeys): number {
    if (this.done) return 0;
    const b = this.body, g = this.goal, wasGrounded = b.grounded;
    const oldX = b.x, oldY = b.y, oldZ = b.z;
    this.controls.step(this.world, b, keys);
    this.ticks++;
    const horizontal = Math.hypot(b.x - g.x, b.z - g.z), distance = Math.hypot(horizontal, b.y - g.y);
    let reward = .35 * (this.distance - distance) - .015;
    this.distance = distance;
    this.bestDistance = Math.min(this.bestDistance, distance);
    if (!b.grounded) {
      this.airborneTicks++;
      this.legAirborne = true;
      if (wasGrounded && (keys.buttons & BTN_JUMP)) this.jumped = true;
    }
    if (stepOut.wallInto > .25) {
      this.contacts++;
      return reward + this.finish("wall");
    }
    if (!wasGrounded && b.grounded && stepOut.landSpeed > SOFT_LANDING) {
      this.hardLandings++;
      return reward + this.finish("hard landing");
    }
    const plane = this.crossing;
    if (plane && !this.clearances) {
      const past = (b.x - plane.x) * plane.dx + (b.z - plane.z) * plane.dz;
      if (past >= 0) {
        const before = (oldX - plane.x) * plane.dx + (oldZ - plane.z) * plane.dz;
        const t = Math.max(0, Math.min(1, -before / Math.max(1e-6, past - before)));
        const x = oldX + t * (b.x - oldX), z = oldZ + t * (b.z - oldZ), y = oldY + t * (b.y - oldY);
        const side = Math.abs((x - plane.x) * plane.dz - (z - plane.z) * plane.dx);
        if (y >= plane.ceiling || side < survivor.radius) return reward + this.finish("over building");
        this.clearances++;
        reward += .8;
      }
    }
    if (this.goalKind === "fly") {
      if (b.grounded) return reward + this.finish("grounded");
      if (distance <= this.radius && (!plane || this.clearances)) return reward + this.finish("arrived");
    } else if (b.grounded && this.legAirborne) {
      const onRoof = b.y > this.world.hf.heightAt(b.x, b.z) + 2;
      if (!this.jumped || onRoof !== this.targetRoof || horizontal > this.radius || Math.abs(b.y - g.y) > (onRoof ? .3 : .65)) {
        return reward + this.finish("missed landing");
      }
      if (onRoof && this.settled === 0) {
        const middle = nativeSurface(this.world, (b.x + g.x) / 2, (b.z + g.z) / 2);
        if (Math.abs(middle - g.y) > .35) return reward + this.finish("missed landing");
      }
      if (Math.hypot(b.vx, b.vz) <= 4 - this.difficulty) this.settled++;
      else this.settled = 0;
      if (this.settled >= 4) {
        if (this.leg + 1 >= this.legCount) return reward + this.finish("arrived");
        this.leg++;
        this.completedLegs = this.leg;
        const next = this.route[this.leg + 1]!;
        this.sourceRoof = this.targetRoof;
        this.targetRoof = next.roof;
        g.x = next.x; g.y = next.y; g.z = next.z;
        this.jumped = this.legAirborne = false;
        this.settled = 0;
        this.distance = this.bestDistance = Math.hypot(b.x - g.x, b.y - g.y, b.z - g.z);
        this.limit = this.ticks + TICK_RATE * (12 + this.distance / 10);
        return reward + 9;
      }
    } else this.settled = 0;
    if (this.ticks >= this.limit || b.x < 1 || b.z < 1 || b.x > this.edge || b.z > this.edge) reward += this.finish("timeout");
    return reward;
  }
}

export class DistrictCourse extends DistrictFlight<DistrictFamily> {
  constructor() { super("district-air"); }

  reset(family: DistrictFamily | number, seed: number, difficulty = 1, split: DistrictSplit = "train"): void {
    const index = typeof family === "number" ? family : DISTRICT_FAMILIES.indexOf(family), name = DISTRICT_FAMILIES[index];
    if (!name || !Number.isInteger(seed) || !Number.isFinite(difficulty)) throw Error("Unknown district course or seed");
    this.family = name;
    this.difficulty = Math.max(0, Math.min(1, difficulty));
    const r = new Rng(seed ^ Math.imul(index + 1, 0x85ebca6b));
    this.slice = geography(split, r);
    const district = districtFor(this.slice);
    this.begin(district, district.mission(name, this.difficulty, r), name === "district-roof", r);
  }
}

export const DISTRICT_RELAY_HOST_SEED = 2_187_401;

export class DistrictRelay extends DistrictFlight<"district-relay"> {
  constructor() { super("district-relay"); }

  reset(seed: number, difficulty = 1, split: "expanded" | "wide" = "wide", legs = 4): void {
    if (!Number.isInteger(seed) || seed < 1_000_000 || seed > 49_999_999) throw Error("Relay needs a training seed");
    if (seed === DISTRICT_RELAY_HOST_SEED) throw Error("Reserved host relay seed");
    if (split !== "expanded" && split !== "wide") throw Error("Relay needs training geography");
    this.resetRoute(seed, difficulty, split, legs);
  }

  resetDevelopment(seed: number, difficulty = 1, legs = 4): void {
    if (!Number.isInteger(seed) || seed < 55_000_001 || seed > 55_000_256) throw Error("Relay needs a development seed");
    this.resetRoute(seed, difficulty, "dev", legs);
  }

  private resetRoute(seed: number, difficulty: number, split: "expanded" | "wide" | "dev", legs: number): void {
    if (!Number.isFinite(difficulty) || !Number.isInteger(legs) || legs < 2 || legs > 4) throw Error("Invalid relay");
    this.difficulty = Math.max(0, Math.min(1, difficulty));
    const r = new Rng(seed ^ 0x347abdef);
    this.slice = geography(split, r);
    const district = districtFor(this.slice), { route, draws } = district.relay(this.difficulty, r, legs);
    const a = route[0]!, b = route[1]!;
    this.begin(district, { a, b, sourceRoof: a.roof, targetRoof: b.roof, cross: null, draws }, true, r, route);
  }
}
