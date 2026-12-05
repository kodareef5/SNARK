// The cylinder over a device that keeps one clear (a teleporter's pad, DeviceFacet.clear): no piece of anyone's may be
// set in it, and such a device may not be set where a piece already stands in its own. One query per piece placed.

import { TAU } from "../shared/math/scalar.ts";
import { Found } from "../shared/world/structures.ts";
import type { ServerWorld } from "./world.ts";

const found = new Found(256);

/** Whether a box centred at (bx, bz), turned `yaw` radians, of half extents hx and hz in plan, meets a disc. */
export function boxMeetsDisc(bx: number, bz: number, yaw: number, hx: number, hz: number, cx: number, cz: number, r: number): boolean {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const dx = cx - bx, dz = cz - bz;
  // Into the box's frame: its +X is (cos, -sin), its +Z (sin, cos).
  const lx = dx * c - dz * s, lz = dx * s + dz * c;
  const qx = lx < -hx ? -hx : lx > hx ? hx : lx, qz = lz < -hz ? -hz : lz > hz ? hz : lz;
  return (lx - qx) * (lx - qx) + (lz - qz) * (lz - qz) < r * r;
}

/** Metres over its origin where the cylinder of a structure of kind `k` stands: its pad's floor, else its top. */
export function floorOf(world: ServerWorld, k: number): number {
  return world.reg.device[k]?.clear?.floor ?? world.structs.top[k]!;
}

/** The widest and tallest cylinder any kind keeps clear, per registry. */
const most = new WeakMap<object, { r: number; h: number }>();

function mostOf(world: ServerWorld): { r: number; h: number } {
  let m = most.get(world.reg);
  if (m) return m;
  m = { r: 0, h: 0 };
  for (const d of world.reg.device) if (d?.clear) [m.r, m.h] = [Math.max(m.r, d.clear.radius), Math.max(m.h, d.clear.height)];
  most.set(world.reg, m);
  return m;
}

/** Whether a node at (x, z) whose boxes reach `reach` from it would stand in a kept-clear cylinder: it does not grow back there. */
export function keptClear(world: ServerWorld, x: number, z: number, reach: number): boolean {
  const { reg, structs } = world;
  const m = mostOf(world);
  if (m.r === 0) return false;
  const far = m.r + reach;
  const n = structs.query(x - far, z - far, x + far, z + far, found);
  for (let i = 0; i < n; i++) {
    const ref = found.refs[i]!;
    const t = structs.chunks[Math.floor(ref / 65536)]!, s = ref & 0xffff;
    const clear = reg.device[t.kind[s]!]?.clear;
    if (!clear) continue;
    const dx = t.x[s]! - x, dz = t.z[s]! - z, d = clear.radius + reach;
    if (dx * dx + dz * dz < d * d) return true;
  }
  return false;
}

/** Why a piece of `kind` at (x, y, z) turned `yaw` (65536ths) may not be set for a kept cylinder, or "". */
export function clearFault(world: ServerWorld, kind: number, x: number, y: number, z: number, yaw: number): string {
  const { reg, structs } = world;
  const m = mostOf(world);
  if (m.r === 0) return "";
  const own = reg.device[kind]?.clear;
  const low = y + structs.low[kind]!, top = y + structs.top[kind]!, floor = own ? y + floorOf(world, kind) : top;
  const a = (yaw * TAU) / 65536, hx = reg.halfX[kind]!, hz = reg.halfZ[kind]!;
  if (own && top < world.hf.waterTop(x, top, z)) return "A teleporter cannot be set under water.";
  const reach = Math.max(m.r, own ? own.radius : 0) + Math.hypot(hx, hz);
  const n = structs.query(x - reach, z - reach, x + reach, z + reach, found, low - m.h, own ? Math.max(top, floor + own.height) : top);
  for (let i = 0; i < n; i++) {
    const ref = found.refs[i]!;
    const t = structs.chunks[Math.floor(ref / 65536)]!, s = ref & 0xffff, k = t.kind[s]!;
    const px = t.x[s]!, py = t.y[s]!, pz = t.z[s]!, b = (t.yaw[s]! * TAU) / 65536;
    const clear = reg.device[k]?.clear;
    // A piece in a pad's cylinder, above its top.
    if (clear) {
      const padTop = py + floorOf(world, k);
      if (top > padTop + 0.02 && low < padTop + clear.height && boxMeetsDisc(x, z, a, hx, hz, px, pz, clear.radius)) return "Nothing may be built on a teleporter's pad.";
    }
    // A pad set where a piece stands in its own cylinder.
    if (own && py + structs.top[k]! > floor + 0.02 && py + structs.low[k]! < floor + own.height && boxMeetsDisc(px, pz, b, reg.halfX[k]!, reg.halfZ[k]!, x, z, own.radius)) return "A teleporter needs its space clear above it.";
  }
  return "";
}
