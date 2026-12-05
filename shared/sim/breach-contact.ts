import { TAU, detCos, detSin, len3 } from "../math/scalar.ts";
import { sortU32 } from "../sort.ts";
import { capsuleBox, capsuleFree, ground, groundUnder, nothingBuilt, push, SKIN, type CollisionWorld } from "../world/collide.ts";
import { Found } from "../world/structures.ts";
import type { Body, MoveParams } from "./character.ts";

const ANGLE = TAU / 65536;
const found = new Found();
const start = new Float64Array(4), end = new Float64Array(4);

export function breachLimbCount(p: MoveParams): number {
  return p.breachShape?.spheres.length ?? 0;
}

function offset(p: MoveParams, index: number, yaw: number, tilt: number, out: Float64Array): void {
  const shape = p.breachShape!, size = p.height / shape.height;
  const [pivotY, pivotZ] = shape.pivot, sphere = shape.spheres[index]!;
  const up = sphere[0] - pivotY, ahead = sphere[1] - pivotZ;
  const cp = detCos(tilt * ANGLE), sp = detSin(tilt * ANGLE);
  const forward = (pivotZ + ahead * cp - up * sp) * size;
  out[0] = detSin(yaw * ANGLE) * forward;
  out[1] = (pivotY + up * cp + ahead * sp) * size;
  out[2] = detCos(yaw * ANGLE) * forward;
  out[3] = sphere[2] * size;
}

export function breachLimb(b: Body, p: MoveParams, index: number, out: Float64Array): void {
  offset(p, index, b.yaw, b.tilt, out);
  out[0]! += b.x; out[1]! += b.y; out[2]! += b.z;
}

const face = { nx: 0, ny: 0, nz: 0, ref: -1 };
function inward(nx: number, ny: number, nz: number, dx: number, dy: number, dz: number, ref: number): boolean {
  if (dx * nx + dy * ny + dz * nz >= -1e-7) return false;
  face.nx = nx; face.ny = ny; face.nz = nz; face.ref = ref;
  return true;
}

function touches(w: CollisionWorld, x: number, y: number, z: number, r: number,
    dx: number, dy: number, dz: number, t: number): boolean {
  const cx = x + dx * t, cy = y + dy * t, cz = z + dz * t;
  const fields = w.fields;
  if (fields?.push(x, y - r, z, cx, cy - r, cz, r, 2 * r) &&
      inward(fields.out.nx, fields.out.ny, fields.out.nz, dx, dy, dz, -1)) return true;
  if (cy - r < groundUnder(w.hf, cx, cz, r) &&
      inward(ground.nx, ground.ny, ground.nz, dx, dy, dz, -1)) return true;
  for (let pass = 0; pass < 2; pass++) {
    const store = pass === 0 ? w.structs : w.nodes;
    if (!store) continue;
    const count = store.query(cx - r, cz - r, cx + r, cz + r, found, cy - r, cy + r);
    sortU32(found.refs, count);
    for (let i = 0; i < count; i++) {
      const ref = found.refs[i]!;
      if (capsuleBox(store, ref, cx, cy - r, cz, r, 2 * r, 0) && push.depth > 0 &&
          inward(push.x / push.depth, push.y / push.depth, push.z / push.depth, dx, dy, dz, pass === 0 ? ref : -1)) return true;
    }
  }
  return false;
}

const contact = { t: 1, nx: 0, ny: 0, nz: 0, x: 0, y: 0, z: 0, ref: -1 };
function sweep(w: CollisionWorld, p: MoveParams, x: number, y: number, z: number,
    dx: number, dy: number, dz: number, yaw: number, tilt: number, turn: number, pitch: number): boolean {
  contact.t = 1;
  for (let limb = 0; limb < breachLimbCount(p); limb++) {
    offset(p, limb, yaw, tilt, start);
    offset(p, limb, yaw + turn, tilt + pitch, end);
    const ax = x + start[0]!, ay = y + start[1]!, az = z + start[2]!;
    const ex = dx + end[0]! - start[0]!, ey = dy + end[1]! - start[1]!, ez = dz + end[2]! - start[2]!;
    const r = end[3]!, count = Math.max(1, Math.ceil(len3(ex, ey, ez) / r));
    for (let i = 1; i <= count; i++) {
      let lo = (i - 1) / count, hi = Math.min(i / count, contact.t);
      if (lo >= hi) break;
      if (!touches(w, ax, ay, az, r, ex, ey, ez, hi)) continue;
      for (let j = 0; j < 8; j++) {
        const mid = (lo + hi) * .5;
        if (touches(w, ax, ay, az, r, ex, ey, ez, mid)) hi = mid;
        else lo = mid;
      }
      contact.t = lo;
      contact.nx = face.nx; contact.ny = face.ny; contact.nz = face.nz; contact.ref = face.ref;
      contact.x = ax + ex * hi - face.nx * r;
      contact.y = ay + ey * hi - face.ny * r;
      contact.z = az + ez * hi - face.nz * r;
      break;
    }
  }
  return contact.t < 1;
}

const slide = { x: 0, y: 0, z: 0, yaw: 0, tilt: 0, vx: 0, vy: 0, vz: 0, time: 1,
  speed: 0, nx: 0, ny: 0, nz: 0, atX: 0, atY: 0, atZ: 0, ref: -1 };

function nearSurface(w: CollisionWorld, p: MoveParams, x: number, y: number, z: number,
    toX: number, toY: number, toZ: number): boolean {
  const shape = p.breachShape!, size = p.height / shape.height, reach = shape.reach * size;
  const low = Math.min(y, toY) + shape.pivot[0] * size - reach;
  const high = Math.max(y, toY) + shape.pivot[0] * size + reach;
  const radius = reach + .5 * Math.max(Math.abs(toX - x), Math.abs(toZ - z));
  const cx = .5 * (x + toX), cz = .5 * (z + toZ);
  if (w.fields?.n || !nothingBuilt(w, cx, cz, radius, low, high)) return true;
  const hf = w.hf, left = Math.max(0, Math.floor((cx - radius) / hf.cell));
  const right = Math.min(hf.nx - 1, Math.ceil((cx + radius) / hf.cell));
  const back = Math.max(0, Math.floor((cz - radius) / hf.cell));
  const front = Math.min(hf.nz - 1, Math.ceil((cz + radius) / hf.cell));
  for (let j = back; j <= front; j++) for (let i = left; i <= right; i++) {
    if (hf.sample(i, j) >= low) return true;
  }
  return false;
}

/** An off-centre support lets the free end drop and the body slide away. */
export function breachSlip(p: MoveParams, arm: number, dt: number): number {
  return arm > p.radius ? p.gravity * dt * Math.min(1, (arm - p.radius) / p.radius) / arm : 0;
}

/** How much of a deflected path the trunk can take without crossing a solid. */
export function freeBreachTravel(w: CollisionWorld, p: MoveParams, x: number, y: number, z: number,
    dx: number, dy: number, dz: number): number {
  const parts = Math.max(1, Math.ceil(len3(dx, dy, dz) / (.5 * p.radius)));
  let ox = x, oy = y, oz = z;
  for (let j = 1; j <= parts; j++) {
    const u = j / parts, px = x + dx * u, py = y + dy * u, pz = z + dz * u;
    if (!capsuleFree(w, px, py, pz, p.radius, p.height) || w.fields?.bars(ox, oy, oz, px, py, pz, p.radius, p.height)) return (j - 1) / parts;
    ox = px; oy = py; oz = pz;
  }
  return 1;
}

/** Advance to contact, then spend the rest of the tick moving along the surface. */
export function slideBreach(w: CollisionWorld, b: Body, p: MoveParams, yaw: number, tilt: number,
    toX: number, toY: number, toZ: number, vx: number, vy: number, vz: number): typeof slide | null {
  if (!p.breachShape || !nearSurface(w, p, b.x, b.y, b.z, toX, toY, toZ)) return null;
  let x = b.x, y = b.y, z = b.z, dx = toX - x, dy = toY - y, dz = toZ - z;
  let turn = ((b.yaw - yaw + 32768) & 65535) - 32768, pitch = b.tilt - tilt;
  slide.speed = 0;
  for (let i = 0; i < 3; i++) {
    const hit = sweep(w, p, x, y, z, dx, dy, dz, yaw, tilt, turn, pitch);
    if (!hit && i === 0) return null;
    const t = contact.t, nx = x + dx * t, ny = y + dy * t, nz = z + dz * t;
    // The walker checked the original path. A deflected path must also clear its trunk.
    if (i > 0) {
      const clear = freeBreachTravel(w, p, x, y, z, dx * t, dy * t, dz * t);
      if (clear < 1) {
        x += dx * t * clear; y += dy * t * clear; z += dz * t * clear;
        vx = vy = vz = 0;
        break;
      }
    }
    x = nx; y = ny; z = nz;
    yaw = (yaw + Math.round(turn * t)) & 65535;
    tilt += Math.round(pitch * t);
    if (!hit) break;
    if (i === 0) slide.time = t;
    const into = Math.min(0, vx * contact.nx + vy * contact.ny + vz * contact.nz);
    if (-into > slide.speed) {
      slide.speed = -into;
      slide.nx = contact.nx; slide.ny = contact.ny; slide.nz = contact.nz; slide.ref = contact.ref;
      slide.atX = contact.x; slide.atY = contact.y; slide.atZ = contact.z;
    }
    vx -= into * contact.nx; vy -= into * contact.ny; vz -= into * contact.nz;
    const rest = 1 - t, normal = Math.min(0, dx * contact.nx + dy * contact.ny + dz * contact.nz);
    dx = rest * (dx - normal * contact.nx);
    dy = rest * (dy - normal * contact.ny);
    dz = rest * (dz - normal * contact.nz);
    turn = pitch = 0;
    if (len3(dx, dy, dz) < SKIN * .01) break;
  }
  slide.x = x; slide.y = y; slide.z = z; slide.yaw = yaw; slide.tilt = tilt;
  slide.vx = vx; slide.vy = vy; slide.vz = vz;
  return slide;
}
