// A sports ball's centre meets the offset faces and the rounded edges of solid geometry.
import { rayCapsule } from "../anim/skeleton.ts";
import { FIELD_BAR_IN, FIELD_BAR_OUT } from "../sim/field-flags.ts";
import type { FieldSet } from "../sim/field-set.ts";
import type { CollisionWorld } from "./collide.ts";
import { boxSolid, partSolid, Solid } from "./convex.ts";
import { frame, frameOf } from "./frame.ts";
import { Found, type StructureStore } from "./structures.ts";

interface Point { x: number; y: number; z: number }
export interface SportWorldHit { fraction: number; nx: number; ny: number; nz: number }
const BOX_FACES = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 2, 6, 4], [1, 5, 7, 3], [0, 4, 5, 1], [2, 3, 7, 6]];
const grid = new Float64Array(12);
const EPS = 1e-8;
function length3(x: number, y: number, z: number): number { return Math.sqrt(x * x + y * y + z * z); }

class SphereSweep {
  private readonly found = new Found();
  private readonly solid = new Solid();
  private readonly hit = { fraction: 0, nx: 0, ny: 1, nz: 0 };
  private origin!: Point;
  private dx = 0;
  private dy = 0;
  private dz = 0;
  private radius = 0;
  private length = 0;
  private best = Infinity;

  cast(world: CollisionWorld, a: Point, b: Point, radius: number, fields: FieldSet | null): SportWorldHit | null {
    this.origin = a;
    this.length = length3(b.x - a.x, b.y - a.y, b.z - a.z);
    if (this.length < EPS) return null;
    this.dx = (b.x - a.x) / this.length; this.dy = (b.y - a.y) / this.length; this.dz = (b.z - a.z) / this.length;
    this.radius = radius; this.best = Infinity;
    const hf = world.hf, cell = hf.cell;
    const minX = Math.min(a.x, b.x) - radius, maxX = Math.max(a.x, b.x) + radius;
    const minY = Math.min(a.y, b.y) - radius, maxY = Math.max(a.y, b.y) + radius;
    const minZ = Math.min(a.z, b.z) - radius, maxZ = Math.max(a.z, b.z) + radius;
    const x0 = Math.max(0, Math.floor(minX / cell)), x1 = Math.min(hf.nx - 2, Math.floor(maxX / cell));
    const z0 = Math.max(0, Math.floor(minZ / cell)), z1 = Math.min(hf.nz - 2, Math.floor(maxZ / cell));
    if (x0 <= x1 && z0 <= z1) {
      const v = hf.view(x0, z0, x1 + 1, z1 + 1);
      for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
        const k = v.off + j * v.stride + i, h = v.heights;
        const h0 = h[k]!, h1 = h[k + 1]!, h2 = h[k + v.stride]!, h3 = h[k + v.stride + 1]!;
        if (hf.minY + Math.max(h0, h1, h2, h3) * hf.stepY < minY) continue;
        for (let n = 0; n < 4; n++) {
          grid[3 * n] = (i + (n & 1)) * cell;
          grid[3 * n + 1] = hf.minY + h[k + (n & 1) + (n >> 1) * v.stride]! * hf.stepY;
          grid[3 * n + 2] = (j + (n >> 1)) * cell;
        }
        this.triangle(grid, 0, 3, 1); this.triangle(grid, 0, 2, 3);
      }
    }
    this.parts(world.structs, minX, maxX, minY, maxY, minZ, maxZ);
    if (world.nodes) this.parts(world.nodes, minX, maxX, minY, maxY, minZ, maxZ);
    if (fields) this.shells(fields);
    if (this.dx < 0) this.accept((radius - a.x) / this.dx, 1, 0, 0);
    if (this.dx > 0) this.accept((hf.sizeX - radius - a.x) / this.dx, -1, 0, 0);
    if (this.dz < 0) this.accept((radius - a.z) / this.dz, 0, 0, 1);
    if (this.dz > 0) this.accept((hf.sizeZ - radius - a.z) / this.dz, 0, 0, -1);
    return this.best === Infinity ? null : this.hit;
  }

  private accept(t: number, nx: number, ny: number, nz: number): void {
    if (t < -EPS || t > this.length + EPS || t >= this.best || this.dx * nx + this.dy * ny + this.dz * nz >= -EPS) return;
    this.best = Math.max(0, t);
    this.hit.fraction = Math.min(1, this.best / this.length);
    this.hit.nx = nx; this.hit.ny = ny; this.hit.nz = nz;
  }

  private parts(store: StructureStore, minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number): void {
    const count = store.query(minX, minZ, maxX, maxZ, this.found, minY, maxY);
    const parts = store.parts;
    for (let i = 0; i < count; i++) {
      const ref = this.found.refs[i]!, table = store.chunks[Math.floor(ref / 65536)]!, slot = ref & 65535;
      const kind = table.kind[slot]!;
      if (store.isSoft(kind)) continue;
      const x = table.x[slot]!, y = table.y[slot]!, z = table.z[slot]!, yaw = table.yaw[slot]!, tw = table.twAt(slot);
      frameOf(yaw, tw);
      const c = frame.cos, s = frame.sin, w = frame.stretch, q = parts.box;
      for (let j = parts.start[kind]! * 6, end = parts.start[kind + 1]! * 6; j < end; j += 6) {
        const lx = q[j]! * w, lz = q[j + 2]! * w;
        boxSolid(x + c * lx + s * lz, y + q[j + 1]!, z - s * lx + c * lz, c, s, q[j + 3]! * w, q[j + 4]!, q[j + 5]! * w, this.solid);
        for (const corners of BOX_FACES) {
          this.triangle(this.solid.at, corners[0]!, corners[1]!, corners[2]!);
          this.triangle(this.solid.at, corners[0]!, corners[2]!, corners[3]!);
        }
      }
      const h = parts.hulls;
      if (!h) continue;
      for (let p = h.start[kind]!, end = h.start[kind + 1]!; p < end; p++) {
        partSolid(h, p, yaw, tw, x, y, z, this.solid);
        for (let face = h.face[p]!; face < h.face[p + 1]!; face++) {
          const start = h.ring[face]!, finish = h.ring[face + 1]!;
          for (let j = start + 1; j + 1 < finish; j++) this.triangle(this.solid.at, h.ringCorners[start]!, h.ringCorners[j]!, h.ringCorners[j + 1]!);
        }
      }
    }
  }

  private triangle(at: Float64Array, a: number, b: number, c: number): void {
    a *= 3; b *= 3; c *= 3;
    const ax = at[a]!, ay = at[a + 1]!, az = at[a + 2]!;
    const ux = at[b]! - ax, uy = at[b + 1]! - ay, uz = at[b + 2]! - az;
    const vx = at[c]! - ax, vy = at[c + 1]! - ay, vz = at[c + 2]! - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const area = length3(nx, ny, nz);
    if (area < EPS) return;
    nx /= area; ny /= area; nz /= area;
    const o = this.origin, signed = (o.x - ax) * nx + (o.y - ay) * ny + (o.z - az) * nz;
    const side = signed < 0 ? -1 : 1, normalSpeed = (this.dx * nx + this.dy * ny + this.dz * nz) * side;
    if (Math.abs(signed) > this.radius && normalSpeed >= 0) return;
    if (normalSpeed < -EPS) {
      const t = Math.max(0, (this.radius - Math.abs(signed)) / normalSpeed);
      if (t > this.length || t >= this.best) return;
      const px = o.x + this.dx * t - ax, py = o.y + this.dy * t - ay, pz = o.z + this.dz * t - az;
      const dotUU = ux * ux + uy * uy + uz * uz, dotVV = vx * vx + vy * vy + vz * vz, dotUV = ux * vx + uy * vy + uz * vz;
      const pu = px * ux + py * uy + pz * uz, pv = px * vx + py * vy + pz * vz;
      const den = area * area, u = (dotVV * pu - dotUV * pv) / den, v = (dotUU * pv - dotUV * pu) / den;
      if (u >= -EPS && v >= -EPS && u + v <= 1 + EPS) { this.accept(t, side * nx, side * ny, side * nz); return; }
    }
    this.edge(at, a, b); this.edge(at, b, c); this.edge(at, c, a);
  }

  private edge(at: Float64Array, a: number, b: number): void {
    const o = this.origin, ax = at[a]!, ay = at[a + 1]!, az = at[a + 2]!, bx = at[b]!, by = at[b + 1]!, bz = at[b + 2]!;
    const t = rayCapsule(o.x, o.y, o.z, this.dx, this.dy, this.dz, ax, ay, az, bx, by, bz, this.radius);
    if (t < 0 || t > this.length || t >= this.best) return;
    const x = o.x + this.dx * t - ax, y = o.y + this.dy * t - ay, z = o.z + this.dz * t - az;
    const ex = bx - ax, ey = by - ay, ez = bz - az, along = Math.min(1, Math.max(0, (x * ex + y * ey + z * ez) / (ex * ex + ey * ey + ez * ez)));
    const nx = x - along * ex, ny = y - along * ey, nz = z - along * ez, n = length3(nx, ny, nz);
    if (n > EPS) this.accept(t, nx / n, ny / n, nz / n);
  }

  private shells(fields: FieldSet): void {
    for (let i = 0; i < fields.n; i++) {
      const x = this.origin.x - fields.x[i]!, y = this.origin.y - fields.y[i]!, z = this.origin.z - fields.z[i]!;
      const length = length3(x, y, z), shell = fields.r[i]!, inside = length < shell;
      if (!(fields.flags[i]! & (inside ? FIELD_BAR_OUT : FIELD_BAR_IN))) continue;
      const r = Math.max(EPS, shell + (inside ? -this.radius : this.radius));
      const dot = x * this.dx + y * this.dy + z * this.dz, disc = dot * dot - (length * length - r * r);
      if (disc <= 0) continue;
      const t = Math.max(0, -dot + (inside ? 1 : -1) * Math.sqrt(disc));
      const nx = x + this.dx * t, ny = y + this.dy * t, nz = z + this.dz * t;
      const n = length3(nx, ny, nz) * (inside ? -1 : 1);
      if (Math.abs(n) > EPS) this.accept(t, nx / n, ny / n, nz / n);
    }
  }
}
const sweep = new SphereSweep();

/** The first contact on this straight segment. Its result is reused by the next call. */
export function sportWorldHit(world: CollisionWorld, start: Point, end: Point, radius: number, fields: FieldSet | null = null): SportWorldHit | null {
  return sweep.cast(world, start, end, radius, fields);
}
