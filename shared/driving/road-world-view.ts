import type { CollisionWorld } from "../world/collide.ts";
import { boxSolid, partSolid, Solid, solidsCross } from "../world/convex.ts";
import { frame, frameOf } from "../world/frame.ts";
import { Found, type StructureStore } from "../world/structures.ts";
import type { CarState } from "./drive.ts";

export const ROAD_VIEW_RIGHT = [-10, -5, -2, -.85, .85, 2, 5, 10] as const;
export const ROAD_VIEW_FORWARD = [-10, -5, -2, 1, 4, 8, 14, 22, 32] as const;
const COLS = ROAD_VIEW_RIGHT.length - 1, ROWS = ROAD_VIEW_FORWARD.length - 1, CELLS = COLS * ROWS;
export const ROAD_WORLD_VIEW_SIZE = CELLS + 3;
const LOW = .22, HIGH = 1.65;
const SIDE = ROAD_VIEW_RIGHT[COLS]!;
const FRONT_MID = (ROAD_VIEW_FORWARD[ROWS]! + ROAD_VIEW_FORWARD[0]) / 2;
const FRONT_HALF = (ROAD_VIEW_FORWARD[ROWS]! - ROAD_VIEW_FORWARD[0]) / 2;
const right = new Float64Array(COLS), halfWidth = new Float64Array(COLS);
const forward = new Float64Array(ROWS), halfLength = new Float64Array(ROWS);
for (let i = 0; i < COLS; i++) {
  right[i] = (ROAD_VIEW_RIGHT[i]! + ROAD_VIEW_RIGHT[i + 1]!) / 2;
  halfWidth[i] = (ROAD_VIEW_RIGHT[i + 1]! - ROAD_VIEW_RIGHT[i]!) / 2;
}
for (let i = 0; i < ROWS; i++) {
  forward[i] = (ROAD_VIEW_FORWARD[i]! + ROAD_VIEW_FORWARD[i + 1]!) / 2;
  halfLength[i] = (ROAD_VIEW_FORWARD[i + 1]! - ROAD_VIEW_FORWARD[i]!) / 2;
}

type Pose = Pick<CarState, "x" | "z" | "yaw" | "lastStaticCrash">;

/** Solid cells run from rear to front and left to right, then come impact right, forward and freshness. */
export class RoadWorldView {
  private readonly found = new Found(256);
  private readonly obstacle = new Solid();
  private readonly cell = new Solid();
  private readonly ground = new Float64Array(CELLS);
  private readonly world: CollisionWorld;
  private low = Infinity;
  private high = -Infinity;
  private x = 0;
  private z = 0;
  private sin = 0;
  private cos = 1;

  constructor(world: CollisionWorld) { this.world = world; }

  write(out: Float32Array, offset: number, car: Pose, tick: number, rate: number): void {
    if (!Number.isInteger(offset) || offset < 0 || offset + ROAD_WORLD_VIEW_SIZE > out.length) throw RangeError("road view output");
    out.fill(0, offset, offset + ROAD_WORLD_VIEW_SIZE);
    const { x, z, yaw } = car;
    if (!Number.isFinite(x + z + yaw + tick + rate) || rate <= 0 ||
        x < 0 || z < 0 || x >= this.world.hf.sizeX || z >= this.world.hf.sizeZ) return;
    this.x = x; this.z = z; this.sin = Math.sin(yaw); this.cos = Math.cos(yaw);
    this.low = Infinity; this.high = -Infinity;
    for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
      const cx = x - this.cos * right[i]! + this.sin * forward[j]!, cz = z + this.sin * right[i]! + this.cos * forward[j]!;
      const ground = this.ground[j * COLS + i] = this.world.hf.heightAt(cx, cz);
      if (!Number.isFinite(ground)) continue;
      this.low = Math.min(this.low, ground + LOW);
      this.high = Math.max(this.high, ground + HIGH);
    }
    this.readStore(this.world.structs, out, offset);
    if (this.world.nodes) this.readStore(this.world.nodes, out, offset);

    const hit = car.lastStaticCrash;
    if (!hit || !Number.isFinite(hit.tick + hit.x + hit.z)) return;
    const age = (tick - hit.tick) / rate;
    if (age < 0 || age >= 4) return;
    const dx = hit.x - x, dz = hit.z - z;
    out[offset + CELLS] = Math.max(-1, Math.min(1, (-dx * this.cos + dz * this.sin) / 10));
    out[offset + CELLS + 1] = Math.max(-1, Math.min(1, (dx * this.sin + dz * this.cos) / 10));
    out[offset + CELLS + 2] = 1 - age / 4;
  }

  private readStore(store: StructureStore, out: Float32Array, offset: number): void {
    const cx = this.x + FRONT_MID * this.sin, cz = this.z + FRONT_MID * this.cos;
    const rx = SIDE * Math.abs(this.cos) + FRONT_HALF * Math.abs(this.sin);
    const rz = SIDE * Math.abs(this.sin) + FRONT_HALF * Math.abs(this.cos);
    const n = store.query(cx - rx, cz - rz, cx + rx, cz + rz, this.found, this.low, this.high);
    const parts = store.parts, boxes = parts.box, hulls = parts.hulls;
    for (let i = 0; i < n; i++) {
      const ref = this.found.refs[i]!, slot = ref & 65535, row = store.chunks[Math.floor(ref / 65536)]!;
      const kind = row.kind[slot]!;
      if (store.isSoft(kind)) continue;
      const x = row.x[slot]!, y = row.y[slot]!, z = row.z[slot]!, yaw = row.yaw[slot]!, turn = row.twAt(slot);
      frameOf(yaw, turn);
      const c = frame.cos, s = frame.sin, k = frame.stretch;
      const aligned = this.cos * c + this.sin * s, across = this.sin * c - this.cos * s;
      for (let b = parts.start[kind]! * 6, end = parts.start[kind + 1]! * 6; b < end; b += 6) {
        const by = y + boxes[b + 1]!, bottom = by - boxes[b + 4]!, top = by + boxes[b + 4]!;
        if (bottom >= this.high || top <= this.low) continue;
        const dx = boxes[b]! * k, dz = boxes[b + 2]! * k;
        const bx = x - this.x + c * dx + s * dz, bz = z - this.z - s * dx + c * dz;
        this.markBox(out, offset, -this.cos * bx + this.sin * bz, this.sin * bx + this.cos * bz,
          aligned, across, boxes[b + 3]! * k, boxes[b + 5]! * k, bottom, top);
      }
      if (hulls) for (let h = hulls.start[kind]!, end = hulls.start[kind + 1]!; h < end; h++) {
        partSolid(hulls, h, yaw, turn, x, y, z, this.obstacle);
        this.markHull(out, offset);
      }
    }
  }

  private markBox(out: Float32Array, offset: number, r: number, f: number, aligned: number, across: number,
    hx: number, hz: number, bottom: number, top: number): void {
    const a = Math.abs(aligned), b = Math.abs(across), width = a * hx + b * hz, length = b * hx + a * hz;
    for (let j = 0; j < ROWS; j++) {
      const df = forward[j]! - f, l = halfLength[j]!;
      if (Math.abs(df) >= length + l) continue;
      for (let i = 0; i < COLS; i++) {
        const index = j * COLS + i, dr = right[i]! - r, w = halfWidth[i]!, y = this.ground[index]!;
        if (out[offset + index] || Math.abs(dr) >= width + w || !(top > y + LOW && bottom < y + HIGH)) continue;
        // The other two separating axes are the obstacle's own horizontal edges.
        if (Math.abs(-aligned * dr + across * df) < hx + a * w + b * l &&
            Math.abs(across * dr + aligned * df) < hz + b * w + a * l) out[offset + index] = 1;
      }
    }
  }

  private markHull(out: Float32Array, offset: number): void {
    const solid = this.obstacle, s = this.sin, c = this.cos;
    let minR = Infinity, maxR = -Infinity, minF = Infinity, maxF = -Infinity, low = Infinity, high = -Infinity;
    for (let p = 0; p < solid.corners * 3; p += 3) {
      const dx = solid.at[p]! - this.x, y = solid.at[p + 1]!, dz = solid.at[p + 2]! - this.z;
      const r = -c * dx + s * dz, f = s * dx + c * dz;
      minR = Math.min(minR, r); maxR = Math.max(maxR, r);
      minF = Math.min(minF, f); maxF = Math.max(maxF, f);
      low = Math.min(low, y); high = Math.max(high, y);
    }
    for (let j = 0; j < ROWS; j++) {
      if (ROAD_VIEW_FORWARD[j]! >= maxF || ROAD_VIEW_FORWARD[j + 1]! <= minF) continue;
      for (let i = 0; i < COLS; i++) {
        const cell = j * COLS + i;
        if (out[offset + cell] || ROAD_VIEW_RIGHT[i]! >= maxR || ROAD_VIEW_RIGHT[i + 1]! <= minR) continue;
        const x = this.x - c * right[i]! + s * forward[j]!, z = this.z + s * right[i]! + c * forward[j]!;
        const y = this.ground[cell]!;
        if (!(high > y + LOW && low < y + HIGH)) continue;
        boxSolid(x, y + (LOW + HIGH) / 2, z, c, s, halfWidth[i]!, (HIGH - LOW) / 2, halfLength[j]!, this.cell);
        if (solidsCross(this.cell, 0, 0, solid, 0, 0, 0)) out[offset + cell] = 1;
      }
    }
  }
}
