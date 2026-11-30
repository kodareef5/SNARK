// A car's lenses follow its displayed chassis. Only the few beams reaching the viewer's street light surfaces.
import { ROAD_LAMPS, type RoadLampLayout } from "../../../../content/vehicles/road-lamps.ts";
import { CUE_DEAD } from "../../../../shared/anim/pose.ts";
import type { Registry } from "../../../../shared/content/registry.ts";
import { makeHandle } from "../../../../shared/ids.ts";
import { F_PROP } from "../../../../shared/sim/entities.ts";
import { vehicleRotation, type VehicleFrame } from "../../../../shared/sim/vehicle-frame.ts";
import type { ClientSession } from "../../session.ts";
import { remoteVehiclePose } from "../../vehicle-view.ts";
import { writeRigid, type VehicleRenderPose } from "../characters.ts";
import type { Camera } from "../camera.ts";
import type { Frame } from "../pass.ts";
import { FRONT_SPREAD, HEADLIGHT_RANGE, REAR_SPREAD, REVERSE_RANGE, RoadBeams } from "../road-beams.ts";
import { RoadLenses } from "../road-lenses.ts";
import { indexOfId } from "../scene.ts";
import { sunDirection } from "../sky.ts";
import { lampsOn, lampPower } from "../surface.ts";

class LampCar {
  handle = -1;
  score = 0;
  fade = 0;
  front = 0;
  back = 0;
  layout!: RoadLampLayout;
  readonly matrix = new Float64Array(12);

  take(handle: number, score: number, layout: RoadLampLayout, matrix: Float64Array, front: number, back: number): void {
    this.handle = handle;
    this.score = score;
    this.layout = layout;
    this.matrix.set(matrix);
    this.front = front;
    this.back = back;
  }
}

function holds(cars: readonly LampCar[], handle: number): boolean {
  for (const car of cars) if (car.handle === handle) return true;
  return false;
}

/** Prefer the beam whose footprint comes closest to the eye, including one entering view from behind. */
function contribution(cam: Camera, m: Float64Array, lens: readonly number[], reach: number, gain: number): number {
  if (gain <= 0) return 0;
  const x = m[3]! + lens[1]! * m[1]! + lens[2]! * m[2]!;
  const y = m[7]! + lens[1]! * m[5]! + lens[2]! * m[6]!;
  const z = m[11]! + lens[1]! * m[9]! + lens[2]! * m[10]!;
  const ex = x + reach * m[2]!, ey = y + reach * m[6]!, ez = z + reach * m[10]!;
  const rim = lens[0]! + lens[3]!, width = Math.abs(reach) * (reach < 0 ? REAR_SPREAD : FRONT_SPREAD) + rim;
  const drop = .9 + .7 * Math.abs(reach);
  const dx = width * Math.abs(m[0]!) + drop * Math.abs(m[1]!);
  const dy = width * Math.abs(m[4]!) + drop * Math.abs(m[5]!);
  const dz = width * Math.abs(m[8]!) + drop * Math.abs(m[9]!);
  if (!cam.boxVisible(Math.min(x - rim, ex - dx), Math.min(y - rim, ey - dy), Math.min(z - rim, ez - dz),
    Math.max(x + rim, ex + dx), Math.max(y + rim, ey + dy), Math.max(z + rim, ez + dz))) return 0;
  const along = -(x * m[2]! + y * m[6]! + z * m[10]!);
  const t = Math.min(Math.max(0, reach), Math.max(Math.min(0, reach), along));
  return gain / (16 + (x + t * m[2]!) ** 2 + (y + t * m[6]!) ** 2 + (z + t * m[10]!) ** 2);
}

export class RoadLighting {
  on = true;
  hour = 12;
  rows = 720;
  clock = 0;
  distant: Pick<ClientSession["roadLights"], "sample"> | null = null;
  readonly lenses = new RoadLenses();
  private readonly beams = new RoadBeams();
  private readonly layouts: readonly (RoadLampLayout | undefined)[];
  private readonly hidden: (id: number) => boolean;
  private readonly best = [new LampCar(), new LampCar(), new LampCar()];
  private readonly held = [new LampCar(), new LampCar(), new LampCar()];
  private readonly pose: VehicleRenderPose = { pitch: 0, roll: 0, steering: 0, wheelAngle: 0 };
  private readonly chassis: VehicleFrame = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
  private readonly matrix = new Float64Array(12);
  private readonly turn = new Float64Array(4);
  private readonly sun = new Float64Array(3);
  private frame!: Frame;
  private night = 0;
  private last = -Infinity;

  constructor(reg: Registry, hidden: (id: number) => boolean) {
    this.hidden = hidden;
    this.layouts = reg.defs.map(def => def ? ROAD_LAMPS[def.id] : undefined);
  }

  update(f: Frame): void {
    this.frame = f;
    this.beams.begin(f.packet);
    this.lenses.begin();
    if (!this.on || f.tier.roadLightCars === 0) return;
    if (f.packet.lit) this.night = lampsOn(f.packet.frame);
    else {
      sunDirection(this.hour, this.sun);
      this.night = lampPower(this.sun[1]!);
    }
    for (const c of this.best) c.handle = -1;
    for (const c of this.held) c.score = 0;
    const own = f.own, r = f.remote;
    if (own?.vehicle) {
      const fit = this.layouts[own.kind];
      if (fit && own.vehicle.engineOn && !this.hidden(own.id)) {
        this.offer(own.id, own.generation ?? 0, fit, own.x, own.y, own.z, own.yaw, own.vehicle, own.vehicle.gear === -1, true);
      }
    }
    if (r) for (let i = 0; i < r.count; i++) {
      const fit = this.layouts[r.kind[i]!];
      if (!fit) continue;
      const id = r.id[i]!;
      if (id === f.skip || own?.id === id || (r.flags[i]! & (F_PROP >>> 1)) || (r.cue[i]! & CUE_DEAD) || !r.vehicleEngineOn[i]) continue;
      const reverse = r.vehicleGear[i] === -1;
      if ((!reverse && this.night === 0) || this.hidden(id)) continue;
      const passenger = own?.attachment;
      this.offer(id, r.gen[i]!, fit, r.x[i]!, r.y[i]!, r.z[i]!, r.yaw[i]!, remoteVehiclePose(r, i, this.pose),
        reverse, passenger?.host === id && passenger.generation === r.gen[i]);
    }
    this.distant?.sample(this.clock, this.farCar);
    this.lenses.finish();
    this.light(f);
  }

  private readonly farCar = (id: number, gen: number, kind: number, x: number, y: number, z: number, yaw: number, pitch: number, roll: number, reverse: boolean): void => {
    const fit = this.layouts[kind];
    const { own, remote } = this.frame;
    if (!fit || (!reverse && this.night === 0) || own?.id === id || (remote && (indexOfId(remote, id) >= 0 || remote.died.has(id))) || this.hidden(id)) return;
    this.place(x, y, z, yaw, pitch, roll);
    this.lenses.add(this.frame.cam, this.rows, this.matrix, fit, this.night, reverse, false, makeHandle(id, gen));
  };

  private place(x: number, y: number, z: number, yaw: number, pitch: number, roll: number, pose?: VehicleRenderPose): void {
    const c = this.chassis, cam = this.frame.cam;
    c.yaw = yaw; c.pitch = pitch; c.roll = roll;
    c.qx = pose?.qx; c.qy = pose?.qy; c.qz = pose?.qz; c.qw = pose?.qw;
    vehicleRotation(c, this.turn);
    writeRigid(this.matrix, 0, x - cam.x, y - cam.y, z - cam.z, yaw, 1, this.turn);
  }

  private offer(id: number, gen: number, fit: RoadLampLayout, x: number, y: number, z: number, yaw: number, pose: VehicleRenderPose, reverse: boolean, priority: boolean): void {
    if (this.night === 0 && !reverse) return;
    const f = this.frame, cam = f.cam, m = this.matrix, handle = makeHandle(id, gen);
    this.place(x, y, z, yaw, pose.pitch, pose.roll, pose);
    this.lenses.add(cam, this.rows, m, fit, this.night, reverse, priority, handle);
    const distance = Math.hypot(m[3]!, m[7]!, m[11]!);
    const near = Math.min(1, Math.max(0, (160 - distance) / 30));
    if (near <= 0) return;
    const front = near * this.night, back = reverse ? near * (.04 + .96 * this.night) : 0;
    let score = priority ? 1 : Math.max(contribution(cam, m, fit.head, HEADLIGHT_RANGE, front), contribution(cam, m, fit.reverse, -REVERSE_RANGE, back));
    if (score <= 0) return;
    for (const c of this.held) if (c.handle === handle) {
      score *= 1.25;
      c.take(handle, score, fit, m, front, back);
      break;
    }
    let weakest = this.best[0]!;
    for (let i = 0; i < f.tier.roadLightCars; i++) {
      const b = this.best[i]!;
      if (b.handle < 0) { weakest = b; break; }
      if (b.score < weakest.score || (b.score === weakest.score && b.handle > weakest.handle)) weakest = b;
    }
    if (weakest.handle < 0 || score > weakest.score || (score === weakest.score && handle < weakest.handle)) weakest.take(handle, score, fit, m, front, back);
  }

  private light(f: Frame): void {
    const dt = f.now - this.last;
    const step = dt < 0 || dt > 500 ? 1 : dt / 180;
    this.last = f.now;
    const cap = f.tier.roadLightCars;
    for (let i = 0; i < this.held.length; i++) {
      const c = this.held[i]!;
      if (i >= cap || c.score <= 0) { c.handle = -1; continue; }
      const won = holds(this.best, c.handle);
      c.fade = Math.min(1, c.fade + (won ? step : -step));
      if (c.fade <= 0) c.handle = -1;
    }
    for (const b of this.best) {
      if (b.handle < 0 || holds(this.held, b.handle)) continue;
      let slot = -1;
      for (let i = 0; i < cap; i++) if (this.held[i]!.handle < 0) { slot = i; break; }
      if (slot < 0 && b.score >= 1) {
        for (let i = 0; i < cap; i++) if (!holds(this.best, this.held[i]!.handle)) { slot = i; break; }
      }
      if (slot < 0) continue;
      const c = this.held[slot]!;
      c.take(b.handle, b.score, b.layout, b.matrix, b.front, b.back);
      c.fade = b.score >= 1 ? 1 : Math.min(1, step);
    }
    for (let i = 0; i < cap; i++) {
      const c = this.held[i]!;
      if (c.handle >= 0) this.beams.write(f.packet, i, c.handle, c.matrix, c.layout.head, c.layout.reverse, c.front * c.fade, c.back * c.fade, f.cam, f.world, f.now);
    }
  }
}
