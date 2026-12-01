// A nearby impact carries the struck car and the other body, or zero for the world.
import type { CarCrash } from "../sim/car-crash.ts";
import type { BitReader, BitWriter } from "./codec.ts";

export interface RoadImpact extends CarCrash {
  car: number; other: number; kind: number; tick: number;
}

export function writeCrash(w: BitWriter, hit: RoadImpact): void {
  w.u32(hit.tick); w.u32(hit.car); w.u32(hit.other); w.u16(hit.kind);
  w.f32(hit.x); w.f32(hit.y); w.f32(hit.z);
  for (const axis of [hit.nx, hit.ny, hit.nz]) w.u8(Math.round((Math.max(-1, Math.min(1, axis)) + 1) * 127));
  w.u16(Math.min(65535, Math.round(hit.speed * 32)));
}

export function readCrash(r: BitReader): RoadImpact {
  const tick = r.u32(), car = r.u32(), other = r.u32(), kind = r.u16();
  const x = r.f32(), y = r.f32(), z = r.f32();
  const nx = r.u8() / 127 - 1, ny = r.u8() / 127 - 1, nz = r.u8() / 127 - 1;
  return { tick, car, other, kind, x, y, z, nx, ny, nz, speed: r.u16() / 32 };
}
