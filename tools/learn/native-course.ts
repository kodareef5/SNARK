import { TICK_DT, TICK_RATE, STRUCT_UNITS } from "../../shared/coords.ts";
import type { BodyKeys } from "../../shared/flight/body.ts";
import { NATIVE_TICKS, nativeKeys } from "../../shared/flight/suit-native.ts";
import { SOFT_LANDING } from "../../shared/flight/suit.ts";
import { Rng } from "../../shared/rng.ts";
import { BTN_JUMP, BTN_SPRINT, Body, JET_FULL_SUIT, stepBody, stepOut } from "../../shared/sim/character.ts";
import { FISTS, stepAction, suitButtons } from "../../shared/sim/weapon.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { flatWorld } from "../../tests/fixtures/world.ts";
import { stored } from "./stored.ts";

interface Point { x: number; y: number; z: number }
export interface NativeBuilding { x: number; z: number; halfX: number; halfZ: number; top: number }

const ground = flatWorld();
const survivor = ground.reg.move[ground.kind("core:survivor")]!;
const empty = new Body();
const halfX = new Float32Array([0, 4, 5, 5.5, 4.5, 3, 4, 4.5]);
const halfZ = new Float32Array([0, 5, 4, 4.5, 5.5, 4, 3, 3.5]);
const halfY = new Float32Array([0, 1.5, 2, 2.5, 3, 8, 9, 7]);
const yawUnits = 65536 / (2 * Math.PI);
const turnPerTick = Math.round(2 * 65536 / TICK_RATE);
const settleTicks = 4;
const stoppingSpeed = 4;
const snap = (v: number): number => Math.round(v * STRUCT_UNITS) / STRUCT_UNITS;

/** Advances the same suited survivor and hand controls in each flight course. */
export class CourseControls {
  private prevButtons = 0;
  private pitch = 0;

  reset(): void {
    this.prevButtons = this.pitch = 0;
  }

  step(world: CollisionWorld, b: Body, keys: BodyKeys): void {
    const turn = ((keys.yaw - b.yaw + 32768) & 0xffff) - 32768;
    const yaw = (b.yaw + Math.max(-turnPerTick, Math.min(turnPerTick, turn))) & 0xffff;
    this.pitch += Math.max(-turnPerTick, Math.min(turnPerTick, keys.pitch - this.pitch));
    stepBody(world, b, keys.moveX, keys.moveZ, yaw, this.pitch, keys.buttons, survivor, TICK_DT);
    const acts = suitButtons(b, keys.buttons, stepOut.punch);
    stepAction(b, acts, (keys.buttons & ~this.prevButtons) & acts, FISTS);
    this.prevButtons = keys.buttons;
    stored(b);
  }
}

export class NativeCourse {
  readonly body = new Body();
  private readonly structures = new StructureStore(ground.dims, halfX, halfY, halfZ);
  readonly world: CollisionWorld = { hf: ground.hf, structs: this.structures };
  readonly start: Point = { x: 0, y: 0, z: 0 };
  readonly goal: Point = { x: 0, y: 0, z: 0 };
  readonly buildings: NativeBuilding[] = [];
  private readonly refs: number[] = [];
  stage = 0;
  radius = 0;
  lane: "open" | "left" | "right" = "open";
  crossedSide: "left" | "right" | null = null;
  ticks = 0;
  done = false;
  success = false;
  reason = "";
  contacts = 0;
  hardLandings = 0;
  airborneTicks = 0;
  distance = 0;
  bestDistance = 0;
  private jumped = false;
  private hold = 0;
  private readonly controls = new CourseControls();
  private crossX = false;
  private forward = 1;

  get secondsLeft(): number { return 10 - this.ticks / TICK_RATE; }

  private add(kind: number, x: number, z: number): NativeBuilding {
    const top = halfY[kind]! * 2;
    const box = { x: snap(x), z: snap(z), halfX: halfX[kind]!, halfZ: halfZ[kind]!, top };
    const ref = this.structures.add(kind, box.x, top / 2, box.z, 0, 0, 1000);
    if (ref < 0) throw new Error("Course structure did not fit");
    this.refs.push(ref);
    this.buildings.push(box);
    return box;
  }

  reset(stage: number, seed: number, streets = false): void {
    if (!Number.isInteger(stage) || stage < 0 || stage > 4) throw new Error("Unknown native flight stage");
    for (const ref of this.refs) this.structures.remove(ref);
    this.refs.length = this.buildings.length = 0;
    this.stage = stage;
    this.lane = "open";
    this.crossedSide = null;
    this.ticks = this.contacts = this.hardLandings = this.airborneTicks = this.hold = 0;
    this.controls.reset();
    this.done = this.success = this.jumped = false;
    this.reason = "";
    const rng = new Rng(seed ^ Math.imul(stage + 1, 0x9e3779b1));
    const axis = rng.int(4), cx = rng.range(52, 76), cz = rng.range(52, 76);
    this.crossX = axis < 2;
    this.forward = axis % 2 ? -1 : 1;
    const bearing = stage === 4 ? (this.crossX ? Math.PI / 2 : 0) + (this.forward < 0 ? Math.PI : 0) : rng.range(-Math.PI, Math.PI);
    const dx = Math.sin(bearing), dz = Math.cos(bearing);
    const length = stage === 3 ? rng.range(20, 26) : stage === 4 ? rng.range(22, 30) : rng.range(14, 21);
    const s = this.start, g = this.goal, b = this.body;
    s.x = cx - dx * length / 2; s.z = cz - dz * length / 2;
    g.x = cx + dx * length / 2; g.z = cz + dz * length / 2;
    s.y = g.y = 0;
    if (stage === 1 || stage === 3) s.y = this.add(1 + rng.int(4), s.x, s.z).top;
    if (stage === 2 || stage === 3) g.y = this.add(1 + rng.int(4), g.x, g.z).top;
    const flyThrough = stage === 0 || stage === 4;
    if (flyThrough) {
      s.y = rng.range(3, 5.5);
      g.y = s.y + rng.range(-0.6, 0.6);
    }
    let towerKind = 0;
    if (stage === 4) {
      const offset = rng.range(-1.7, 1.7);
      towerKind = 5 + rng.int(3);
      this.add(towerKind, cx - dz * offset, cz + dx * offset);
    }
    b.copy(empty);
    b.x = s.x; b.y = s.y; b.z = s.z; b.grounded = !flyThrough;
    b.yaw = Math.round((bearing + rng.range(-0.65, 0.65)) * yawUnits) & 0xffff;
    if (towerKind && streets) {
      const variant = rng.int(3);
      if (variant !== 0) {
        const tower = this.buildings[0]!;
        this.lane = variant === 1 ? "left" : "right";
        const span = 2 * (this.crossX ? tower.halfZ : tower.halfX);
        const offset = this.lane === "left" ? span : -span;
        this.add(towerKind, tower.x - dz * offset, tower.z + dx * offset);
      }
    }
    b.jetGear = JET_FULL_SUIT;
    this.radius = flyThrough ? 2.4 : 2.75;
    this.distance = this.bestDistance = Math.hypot(g.x - s.x, g.y - s.y, g.z - s.z);
  }

  private finish(reason: string): number {
    this.done = true;
    this.reason = reason;
    this.success = reason === "arrived";
    return this.success ? 8 : -2;
  }

  step(keys: BodyKeys): number {
    if (this.done) return 0;
    const b = this.body, g = this.goal, wasGrounded = b.grounded;
    this.controls.step(this.world, b, keys);
    this.ticks++;
    const horizontal = Math.hypot(b.x - g.x, b.z - g.z);
    const distance = Math.hypot(horizontal, b.y - g.y);
    let reward = (this.distance - distance) * 0.35 - 0.005;
    this.distance = distance;
    this.bestDistance = Math.min(this.bestDistance, distance);
    if (!b.grounded) {
      this.airborneTicks++;
      if (wasGrounded && (keys.buttons & BTN_JUMP) !== 0) this.jumped = true;
    }
    if (stepOut.wallInto > 0.25) {
      this.contacts++;
      return reward + this.finish("wall");
    }
    if (!wasGrounded && b.grounded && stepOut.landSpeed > SOFT_LANDING) {
      this.hardLandings++;
      return reward + this.finish("hard landing");
    }
    if (this.stage === 4 && !this.crossedSide) {
      const box = this.buildings[0]!;
      const beyond = this.crossX ? b.x - box.x : b.z - box.z;
      if (beyond * this.forward >= 0) {
        const side = this.crossX ? Math.abs(b.z - box.z) - box.halfZ : Math.abs(b.x - box.x) - box.halfX;
        if (side < survivor.radius || b.y >= box.top) return reward + this.finish("over building");
        const right = this.crossX ? b.z - box.z : box.x - b.x;
        this.crossedSide = right * this.forward > 0 ? "right" : "left";
      }
    }
    if (this.stage === 0 || this.stage === 4) {
      if (b.grounded) return reward + this.finish("grounded");
      if (distance <= this.radius && (this.stage !== 4 || this.crossedSide)) return reward + this.finish("arrived");
    } else if (b.grounded && this.airborneTicks > 0) {
      if (!this.jumped || Math.abs(b.y - g.y) > 0.12 || horizontal > this.radius) return reward + this.finish("missed landing");
      if (Math.hypot(b.vx, b.vz) <= stoppingSpeed) {
        if (++this.hold >= settleTicks) return reward + this.finish("arrived");
      } else this.hold = 0;
    } else this.hold = 0;
    if (this.ticks >= TICK_RATE * 10 || distance > 60) reward += this.finish("timeout");
    return reward;
  }
}

function aimBaseline(c: NativeCourse, out: BodyKeys): void {
  const b = c.body, g = c.goal;
  const flyThrough = c.stage === 0 || c.stage === 4;
  let x = g.x, z = g.z;
  if (c.stage === 4) {
    const box = c.buildings[0]!;
    const alongX = Math.abs(g.x - c.start.x) > Math.abs(g.z - c.start.z);
    const flank = c.buildings[1];
    const side = flank ? (alongX ? box.z - flank.z : box.x - flank.x) :
      (alongX ? c.start.z - box.z : c.start.x - box.x);
    const forward = Math.sign(alongX ? g.x - c.start.x : g.z - c.start.z);
    const front = forward * (alongX ? b.x - box.x : b.z - box.z);
    const halfFront = alongX ? box.halfX : box.halfZ;
    if (front < halfFront + 1.4) {
      const sideAim = (side < 0 ? -1 : 1) * ((alongX ? box.halfZ : box.halfX) + 2);
      const far = front < -halfFront - 1.8 ? -halfFront - 2 : halfFront + 3;
      x = box.x + (alongX ? forward * far : sideAim);
      z = box.z + (alongX ? sideAim : forward * far);
    }
  }
  const dx = x - b.x, dz = z - b.z, horizontal = Math.hypot(dx, dz);
  out.yaw = Math.round(Math.atan2(dx, dz) * yawUnits) & 0xffff;
  out.pitch = 0; out.moveX = 0;
  out.moveZ = Math.min(127, Math.round(horizontal * (flyThrough ? 75 : 30)));
  if (flyThrough) {
    out.buttons = BTN_JUMP | BTN_SPRINT;
    return;
  }
  if (b.grounded && c.airborneTicks) {
    out.buttons = out.moveZ = 0;
    return;
  }
  if (b.grounded || (g.y > c.start.y && horizontal > c.radius && b.y + Math.max(0, b.vy) * 0.12 < g.y + 1)) {
    out.buttons = BTN_JUMP;
    if (g.y > c.start.y && b.y < g.y + 0.3) out.moveZ = 0;
  } else if (horizontal > 1.4 || b.vy < -2.6) {
    out.buttons = BTN_JUMP | BTN_SPRINT;
  } else out.buttons = 0;
}

const reference = new WeakMap<NativeCourse, { cont: Float32Array; buttons: number }>();

/** Evaluation uses the same stick travel, view rates, buttons and decision period as the network. */
export function nativeBaseline(c: NativeCourse, out: BodyKeys): void {
  let state = reference.get(c);
  if (!state) {
    state = { cont: new Float32Array(4), buttons: 0 };
    reference.set(c, state);
  }
  if (c.ticks % NATIVE_TICKS === 0) {
    aimBaseline(c, out);
    const turn = ((out.yaw - c.body.yaw + 32768) & 0xffff) - 32768;
    state.cont[0] = out.moveX / 127;
    state.cont[1] = out.moveZ / 127;
    state.cont[2] = turn / (65536 / 12);
    state.buttons = (out.buttons & BTN_JUMP ? 1 : 0) + (out.buttons & BTN_SPRINT ? 2 : 0);
  }
  nativeKeys(c.body, 0, state.cont, state.buttons, out);
}
