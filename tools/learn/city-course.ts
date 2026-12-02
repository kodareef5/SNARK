import { STRUCT_UNITS, TICK_RATE, YAW_UNITS } from "../../shared/coords.ts";
import type { BodyKeys } from "../../shared/flight/body.ts";
import { SOFT_LANDING } from "../../shared/flight/suit.ts";
import { Rng } from "../../shared/rng.ts";
import { Body, BTN_JUMP, JET_FULL_SUIT, stepOut } from "../../shared/sim/character.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { flatWorld } from "../../tests/fixtures/world.ts";
import { CourseControls, type NativeBuilding } from "./native-course.ts";

export const CITY_FAMILIES = ["approach", "rooftops", "streets", "courier"] as const;
export type CityFamily = typeof CITY_FAMILIES[number];
export const CITY_SEEDS = { trainFirst: 1_000_000, trainLast: 49_999_999, devFirst: 51_000_001, devLast: 51_001_024 } as const;
type GoalKind = "land" | "fly";
interface Point { x: number; y: number; z: number }
interface Stop extends Point { kind: GoalKind; support: NativeBuilding | null }
interface Block { along: number; top: number; buildings: NativeBuilding[] }

const ground = flatWorld(4), empty = new Body();
const radius = ground.reg.move[ground.kind("core:survivor")]!.radius;
const widths = [3.5, 4.5, 6, 7.5];
const tops = [2.5, 4, 5.5, 7.5, 10, 12, 15, 19];
const kindOf = (wide: number, deep: number, high: number): number => 1 + high + tops.length * (deep + widths.length * wide);
const kinds = 1 + widths.length ** 2 * tops.length;
const hx = new Float32Array(kinds), hy = new Float32Array(kinds), hz = new Float32Array(kinds);
for (let x = 0; x < widths.length; x++) for (let z = 0; z < widths.length; z++) for (let y = 0; y < tops.length; y++) {
  const k = kindOf(x, z, y);
  hx[k] = widths[x]!; hy[k] = tops[y]! / 2; hz[k] = widths[z]!;
}
const parts = new StructureStore(ground.dims, hx, hy, hz).parts;
const snap = (v: number): number => Math.round(v * STRUCT_UNITS) / STRUCT_UNITS;
const dx = [0, 1, 0, -1], dz = [1, 0, -1, 0];

export class CityCourse {
  readonly body = new Body();
  private readonly structs = new StructureStore(ground.dims, hx, hy, hz, null, parts);
  readonly world: CollisionWorld = { hf: ground.hf, structs: this.structs };
  readonly buildings: NativeBuilding[] = [];
  readonly start: Point = { x: 0, y: 0, z: 0 };
  readonly goal: Point = { x: 0, y: 0, z: 0 };
  private readonly refs: number[] = [];
  private readonly controls = new CourseControls();
  private readonly stops: Stop[] = [];
  private readonly blocks: Block[] = [];
  family: CityFamily = "approach";
  difficulty = 0;
  leg = 0;
  completedLegs = 0;
  goalKind: GoalKind = "fly";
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
  private legTicks = 0;
  private legAir = 0;
  private tookOff = false;
  private settled = 0;
  private limit = 0;
  private originX = 0;
  private originZ = 0;
  private fx = 0;
  private fz = 1;

  get legCount(): number { return this.stops.length; }
  get secondsLeft(): number { return (this.limit - this.legTicks) / TICK_RATE; }
  /** The stop after this one, where there is one. */
  nextStop(): { x: number; y: number; z: number; land: boolean } | null {
    const q = this.stops[this.leg + 1];
    return q ? { x: q.x, y: q.y, z: q.z, land: q.kind === "land" } : null;
  }

  private point(side: number, along: number, y: number): Point {
    return { x: this.originX + this.fx * along - this.fz * side, y, z: this.originZ + this.fz * along + this.fx * side };
  }

  private along(x: number, z: number): number {
    return (x - this.originX) * this.fx + (z - this.originZ) * this.fz;
  }

  private building(side: number, along: number, wide: number, deep: number, high: number): NativeBuilding {
    const p = this.point(side, along, 0);
    const k = this.fx ? kindOf(deep, wide, high) : kindOf(wide, deep, high);
    const box = { x: snap(p.x), z: snap(p.z), halfX: hx[k]!, halfZ: hz[k]!, top: tops[high]! };
    const ref = this.structs.add(k, box.x, box.top / 2, box.z, 0, 0, 1000);
    if (ref < 0) throw Error("City building does not fit");
    this.refs.push(ref);
    this.buildings.push(box);
    return box;
  }

  private roof(r: Rng, side: number, along: number): NativeBuilding {
    const d = this.difficulty;
    return this.building(side, along, r.int(4), r.int(4), r.int(3 + Math.round(3 * d)));
  }

  private stop(side: number, along: number, y: number, kind: GoalKind, support: NativeBuilding | null = null): void {
    this.stops.push({ ...this.point(side, along, y), kind, support });
  }

  private approach(r: Rng): void {
    const d = this.difficulty, length = r.range(14, 20 + 19 * d), side = r.range(-2 - 7 * d, 2 + 7 * d);
    this.start.y = r.range(3.5, 5.5 + 2 * d);
    this.stop(side, length, Math.max(2, this.start.y + r.range(-.5 - 2 * d, .5 + 4 * d)), "fly");
    if (d > .25) {
      const sign = r.int(2) ? 1 : -1;
      this.building(side / 2 + sign * r.range(9, 13), length * .55, r.int(2), r.int(3), 4 + r.int(4));
      if (d > .7) this.building(side * .8 - sign * r.range(10, 14), length * .8, r.int(2), r.int(3), 3 + r.int(5));
    }
  }

  private rooftops(r: Rng): void {
    const d = this.difficulty, variant = r.int(3);
    const source = variant === 0 ? null : this.roof(r, 0, 0);
    this.start.y = source?.top ?? 0;
    const length = r.range(source && variant === 2 ? 18 : 14, 23 + 17 * d);
    const side = r.range(-2 - 7 * d, 2 + 7 * d);
    const target = variant === 1 ? null : this.roof(r, side, length);
    const offset = target ? r.range(-1.4, 1.4) * d : 0;
    this.stop(side + offset, length, target?.top ?? 0, "land", target);
    if (d > .35) {
      const sign = r.int(2) ? 1 : -1;
      this.building(side / 2 + sign * r.range(11, 16), length * .53, r.int(3), r.int(3), 2 + r.int(6));
    }
  }

  private streets(r: Rng): void {
    const d = this.difficulty;
    this.start.y = r.range(3.5, 5.5 + d);
    let along = r.range(12, 16), sign = r.int(2) ? 1 : -1;
    const count = 1 + Number(d > .35) + Number(d > .75);
    for (let i = 0; i < count; i++) {
      const offset = r.range(-1 - d, 1 + d), wide = r.int(2), deep = r.int(2);
      const high = 5 + r.int(3), main = this.building(offset, along, wide, deep, high);
      const buildings = [main];
      if (i || r.float() < .45 + .5 * d) {
        const flank = r.int(3);
        buildings.push(this.building(offset + sign * (widths[wide]! + widths[flank]!), along, flank, deep, high));
      }
      if (d > .5 && r.float() < .65) {
        const outer = r.int(2), gap = r.range(5, 9);
        buildings.push(this.building(offset - sign * (widths[wide]! + gap + widths[outer]!), along, outer, deep, high));
      }
      this.blocks.push({ along, top: main.top, buildings });
      along += i + 1 === count ? r.range(12, 16) : r.range(19, 23 + d * 3);
      if (r.float() < .75) sign = -sign;
    }
    this.stop(r.range(-1 - 3 * d, 1 + 3 * d), along, this.start.y + r.range(-.5 - d, .5 + d), "fly");
  }

  private courier(r: Rng): void {
    const d = this.difficulty;
    this.start.y = r.int(2) ? this.roof(r, 0, 0).top : 0;
    const count = 2 + Number(d > .35) + Number(d > .75);
    let along = 0, side = 0, sign = r.int(2) ? 1 : -1;
    for (let i = 0; i < count; i++) {
      along += r.range(17, 21 + 9 * d);
      side += sign * r.range(3, 6 + 8 * d);
      sign = -sign;
      if (i === 1 && count > 2) this.stop(side, along, r.range(4, 7), "fly");
      else {
        const target = i === count - 1 && r.int(3) === 0 ? null : this.roof(r, side, along);
        this.stop(side, along, target?.top ?? 0, "land", target);
      }
      if (d > .35) this.building(side + sign * r.range(14, 18), along - 7, r.int(2), r.int(3), 3 + r.int(5));
    }
  }

  reset(family: CityFamily | number, seed: number, difficulty = 1): void {
    const index = typeof family === "number" ? family : CITY_FAMILIES.indexOf(family);
    const name = CITY_FAMILIES[index];
    if (!name || !Number.isInteger(seed) || !Number.isFinite(difficulty)) throw Error("Unknown city course or seed");
    this.family = name;
    this.difficulty = Math.max(0, Math.min(1, difficulty));
    const r = new Rng(seed ^ Math.imul(index + 1, 0x9e3779b1));
    for (const ref of this.refs) this.structs.remove(ref);
    this.refs.length = this.buildings.length = this.stops.length = this.blocks.length = 0;
    this.controls.reset();
    this.ticks = this.leg = this.completedLegs = this.clearances = this.contacts = this.hardLandings = this.airborneTicks = 0;
    this.done = this.success = false;
    this.reason = "";
    const orientation = r.int(4);
    this.fx = dx[orientation]!; this.fz = dz[orientation]!;
    this.originX = r.range(120, 136) - this.fx * 47;
    this.originZ = r.range(120, 136) - this.fz * 47;
    Object.assign(this.start, this.point(0, 0, 0));
    this[name](r);
    const g = this.stops[0]!, b = this.body, d = this.difficulty;
    b.copy(empty);
    Object.assign(b, this.start);
    b.jetGear = JET_FULL_SUIT;
    b.grounded = name === "rooftops" || name === "courier";
    const bearing = Math.atan2(g.x - b.x, g.z - b.z);
    b.yaw = Math.round((bearing + r.range(-.6 - 2.5 * d, .6 + 2.5 * d)) * YAW_UNITS / (2 * Math.PI)) & 0xffff;
    const initial = d * (b.grounded ? 2.4 : 7);
    b.vx = r.range(-initial, initial);
    b.vz = r.range(-initial, initial);
    if (!b.grounded) b.vy = r.range(-1.8, 1.8) * d;
    this.beginLeg();
  }

  private beginLeg(): void {
    const g = this.stops[this.leg]!;
    this.goal.x = g.x; this.goal.y = g.y; this.goal.z = g.z;
    this.goalKind = g.kind;
    this.radius = g.kind === "land" ? 3 - .4 * this.difficulty : 2.65 - .35 * this.difficulty;
    this.legTicks = this.legAir = this.settled = 0;
    this.tookOff = !this.body.grounded;
    this.limit = TICK_RATE * (this.family === "streets" ? 11 + 5 * this.blocks.length : 15);
    this.distance = this.bestDistance = Math.hypot(this.body.x - g.x, this.body.y - g.y, this.body.z - g.z);
  }

  private finish(reason: string): number {
    this.reason = reason;
    this.done = true;
    this.success = reason === "arrived";
    return this.success ? 9 : -3;
  }

  private arrive(): number {
    this.completedLegs++;
    if (this.completedLegs === this.legCount) return this.finish("arrived");
    this.leg++;
    this.beginLeg();
    return 7;
  }

  step(keys: BodyKeys): number {
    if (this.done) return 0;
    const b = this.body, g = this.goal, wasGrounded = b.grounded;
    const oldX = b.x, oldY = b.y, oldZ = b.z;
    this.controls.step(this.world, b, keys);
    this.ticks++; this.legTicks++;
    const horizontal = Math.hypot(b.x - g.x, b.z - g.z);
    const distance = Math.hypot(horizontal, b.y - g.y);
    let reward = .35 * (this.distance - distance) - .015;
    this.distance = distance;
    this.bestDistance = Math.min(this.bestDistance, distance);
    if (!b.grounded) {
      this.airborneTicks++;
      this.legAir++;
      if (wasGrounded && (keys.buttons & BTN_JUMP)) this.tookOff = true;
    }
    if (stepOut.wallInto > .25) {
      this.contacts++;
      return reward + this.finish("wall");
    }
    if (!wasGrounded && b.grounded && stepOut.landSpeed > SOFT_LANDING) {
      this.hardLandings++;
      return reward + this.finish("hard landing");
    }
    const block = this.blocks[this.clearances];
    if (block) {
      const after = this.along(b.x, b.z);
      if (after >= block.along) {
        const before = this.along(oldX, oldZ), t = Math.max(0, Math.min(1, (block.along - before) / Math.max(1e-6, after - before)));
        const x = oldX + t * (b.x - oldX), z = oldZ + t * (b.z - oldZ), y = oldY + t * (b.y - oldY);
        if (y >= block.top || block.buildings.some(box => Math.abs(x - box.x) < box.halfX + radius && Math.abs(z - box.z) < box.halfZ + radius)) {
          return reward + this.finish("over building");
        }
        this.clearances++;
        reward += .8;
      }
    }
    if (this.goalKind === "land" && b.grounded && this.legAir) {
      const support = this.stops[this.leg]!.support;
      const onSurface = !support || (Math.abs(b.x - support.x) < support.halfX && Math.abs(b.z - support.z) < support.halfZ);
      if (!this.tookOff || !onSurface || Math.abs(b.y - g.y) > .12 || horizontal > this.radius) return reward + this.finish("missed landing");
      if (Math.hypot(b.vx, b.vz) <= 4 - this.difficulty) this.settled++;
      else this.settled = 0;
      if (this.settled >= 4) return reward + this.arrive();
    } else if (this.goalKind === "fly") {
      if (b.grounded && this.legAir) return reward + this.finish("grounded");
      if (!b.grounded && this.tookOff && distance <= this.radius && this.clearances === this.blocks.length) return reward + this.arrive();
    } else this.settled = 0;
    if (this.legTicks >= this.limit || b.x < 1 || b.z < 1 || b.x > 255 || b.z > 255) reward += this.finish("timeout");
    return reward;
  }
}
