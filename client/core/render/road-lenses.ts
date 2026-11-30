import type { RoadLampLayout, RoadLampPair } from "../../../content/vehicles/road-lamps.ts";
import { ROAD_LIGHTS_REACH } from "../../../shared/net/road-lights.ts";
import type { Camera } from "./camera.ts";
import { DETAIL, DETAIL_LAMP } from "./packet.ts";
import { VehicleCards } from "./vehicle-cards.ts";

export const ROAD_LENS_CARS = 64;
const HEAD = 0xffd6e8ff, HEAD_CORE = 0xfff7ffff;
const TAIL = 0xff1325d4, TAIL_CORE = 0xff3649ff;
const WHITE = 0xffffece0, WHITE_CORE = 0xfffffaf8;

function ease(value: number): number {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

/** The closest visible cars share one batch of depth-tested strips. */
export class RoadLenses extends VehicleCards {
  private readonly transforms = new Float64Array(ROAD_LENS_CARS * 12);
  private readonly layout: (RoadLampLayout | undefined)[] = new Array(ROAD_LENS_CARS);
  private readonly night = new Float64Array(ROAD_LENS_CARS);
  private readonly reversing = new Uint8Array(ROAD_LENS_CARS);
  private readonly ranks = new Float64Array(ROAD_LENS_CARS);
  private readonly ids = new Uint32Array(ROAD_LENS_CARS);
  private held = 0;
  private last = 0;
  private edge = Infinity;
  private camera: Camera | null = null;
  private pixel = 0;

  constructor() { super(4 * ROAD_LENS_CARS); }

  override begin(): void {
    super.begin();
    this.held = 0;
    this.edge = Infinity;
    this.camera = null;
  }

  /** Matrix is the unit chassis transform relative to this camera, in three rows of four. */
  add(cam: Camera, rows: number, matrix: Float64Array, layout: RoadLampLayout, nightGain: number, reverse: boolean, priority: boolean, id: number): void {
    if (!(nightGain > 0 || reverse)) return;
    const x = matrix[3]!, y = matrix[7]!, z = matrix[11]!, d2 = x*x + y*y + z*z;
    if (d2 >= ROAD_LIGHTS_REACH * ROAD_LIGHTS_REACH) return;
    const eyeZ = -(x*matrix[2]! + y*matrix[6]! + z*matrix[10]!);
    if (!(nightGain > 0 && (eyeZ > layout.head[2] || eyeZ < layout.tail[2])) && !(reverse && eyeZ < layout.reverse[2])) return;
    if (!this.camera) { this.camera = cam; this.pixel = rows > 0 ? 2 * Math.tan(cam.fovY / 2) / rows : 0; }
    const r = Math.max(layout.head[2], -layout.tail[2], -layout.reverse[2]) + 3 + 2 * this.pixel * Math.sqrt(d2);
    if (!cam.boxVisible(x - r, y - r, z - r, x + r, y + r, z + r)) return;
    const rank = priority ? d2 - ROAD_LIGHTS_REACH * ROAD_LIGHTS_REACH : d2;
    let slot = this.held;
    if (slot === ROAD_LENS_CARS) {
      slot = this.last;
      const worst = this.ranks[slot]!;
      if (rank > worst || (rank === worst && id >= this.ids[slot]!)) {
        this.edge = Math.min(this.edge, d2);
        return;
      }
      this.edge = Math.min(this.edge, worst);
    } else this.held++;
    this.transforms.set(matrix, slot * 12);
    this.layout[slot] = layout;
    this.night[slot] = Math.min(1, Math.max(0, nightGain));
    this.reversing[slot] = +reverse;
    this.ranks[slot] = rank;
    this.ids[slot] = id;
    if (this.held === ROAD_LENS_CARS) {
      let last = 0;
      for (let i = 1; i < this.held; i++) {
        if (this.ranks[i]! > this.ranks[last]! || (this.ranks[i] === this.ranks[last] && this.ids[i]! > this.ids[last]!)) last = i;
      }
      this.last = last;
    }
  }

  /** Call after offering all cars, before reserving this batch's card slots. */
  finish(): void {
    const cam = this.camera;
    if (!cam) return;
    const edge = Math.sqrt(Math.max(0, this.edge));
    for (let i = 0; i < this.held; i++) {
      const m = this.transforms, at = i * 12, layout = this.layout[i]!;
      const distance = Math.hypot(m[at + 3]!, m[at + 7]!, m[at + 11]!);
      const crowd = Number.isFinite(edge) && this.ranks[i]! >= 0
        ? .30 + .70 * ease((edge - distance) / Math.max(1, .1 * edge)) : 1;
      const dim = crowd * ease((ROAD_LIGHTS_REACH - distance) / 100) / (1 + (distance / 340) ** 2);
      const running = dim * this.night[i]!;
      if (running > 0) {
        this.pair(cam, at, layout.head, 1, running, HEAD, HEAD_CORE);
        this.pair(cam, at, layout.tail, -1, running * .78, TAIL, TAIL_CORE);
      }
      if (this.reversing[i]) this.pair(cam, at, layout.reverse, -1, dim * (.78 + .22 * this.night[i]!), WHITE, WHITE_CORE);
    }
    this.camera = null;
  }

  private pair(cam: Camera, at: number, pair: RoadLampPair, face: number, gain: number, colour: number, core: number): void {
    const m = this.transforms, [span, h, z, width] = pair;
    const xx = m[at]!, xy = m[at + 4]!, xz = m[at + 8]!;
    const zx = m[at + 2]!, zy = m[at + 6]!, zz = m[at + 10]!;
    const cx = m[at + 3]! + h*m[at + 1]! + z*zx;
    const cy = m[at + 7]! + h*m[at + 5]! + z*zy;
    const cz = m[at + 11]! + h*m[at + 9]! + z*zz;
    const distance = Math.hypot(cx, cy, cz);
    if (distance < .15) return;
    const nx = -cx / distance, ny = -cy / distance, nz = -cz / distance;
    const facing = face * (nx*zx + ny*zy + nz*zz);
    const power = gain * ease(facing / .40);
    if (power < .5 / 255) return;
    const side = nx*xx + ny*xy + nz*xz;
    const ax = xx - nx*side, ay = xy - ny*side, az = xz - nz*side;
    const projected = Math.hypot(ax, ay, az);
    if (projected < .0001) return;
    const rx = ax / projected, ry = ay / projected, rz = az / projected;
    const pixel = Math.max(.00001, this.pixel * cam.depth(cx, cy, cz));
    const spread = ease((2 * span * projected / pixel - 1.4) / 1.8);
    const across = Math.max(width * (.42 + .58 * projected), 2 * pixel);
    const along = Math.max(width * .36, 2 * pixel);
    // As the two spots meet, one brightens by the other's coverage and the other fades out.
    for (let n = 0; n < 2; n++) {
      const alpha = n === 0 ? power * (1 + (1 - power) * (1 - spread)) : power * spread;
      const shows = Math.round(255 * alpha);
      if (!shows) continue;
      const offset = (n ? 1 : -1) * span * spread;
      const bias = .012 + .25 * (1 - spread);
      const i = this.next(), f = this.cards;
      f[i] = cx + offset*xx + nx*bias;
      f[i + 1] = cy + offset*xy + ny*bias;
      f[i + 2] = cz + offset*xz + nz*bias;
      f[i + DETAIL.across] = rx*across;
      f[i + DETAIL.across + 1] = ry*across;
      f[i + DETAIL.across + 2] = rz*across;
      f[i + DETAIL.along] = (ny*rz - nz*ry)*along;
      f[i + DETAIL.along + 1] = (nz*rx - nx*rz)*along;
      f[i + DETAIL.along + 2] = (nx*ry - ny*rx)*along;
      this.words[i + DETAIL.colourA] = colour;
      this.words[i + DETAIL.colourB] = core;
      this.words[i + DETAIL.misc] = (255 << 24) | (shows << 16) | (DETAIL_LAMP << 8);
    }
  }
}
