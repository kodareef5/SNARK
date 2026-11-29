// OWN_STRUCTURES carries the live limits and what the server counted at the builder's last aim.

import type { BitReader, BitWriter } from "./codec.ts";
import { PLACED_NONE } from "./protocol.ts";

export function makeBuildPreview() {
  return { seq: 0, cellX: 0, cellZ: 0, have: 0, cap: 0, smallCap: 0, radius: 0, chunkCap: 0, chunk: -1, built: 0, mapped: 0, detail: PLACED_NONE, a: 0, b: 0 };
}
export type BuildPreview = ReturnType<typeof makeBuildPreview>;

export function writeBuildPreview(w: BitWriter, p: BuildPreview): void {
  w.u16(p.seq);
  w.varint(p.cellX);
  w.varint(p.cellZ);
  w.varint(p.have);
  w.varint(p.cap);
  w.varint(p.smallCap);
  w.varint(Math.round(p.radius * 100));
  w.varint(p.chunkCap);
  w.u16(p.chunk);
  w.varint(p.built);
  w.varint(p.mapped);
  w.u8(p.detail);
  if (p.detail !== PLACED_NONE) {
    w.varint(p.a);
    w.varint(p.b);
  }
}

export function readBuildPreview(r: BitReader): BuildPreview | null {
  const p = makeBuildPreview();
  p.seq = r.u16();
  p.cellX = r.varint();
  p.cellZ = r.varint();
  p.have = r.varint();
  p.cap = r.varint();
  p.smallCap = r.varint();
  p.radius = r.varint() / 100;
  p.chunkCap = r.varint();
  p.chunk = r.u16();
  p.built = r.varint();
  p.mapped = r.varint();
  p.detail = r.u8();
  if (p.detail !== PLACED_NONE) {
    p.a = r.varint();
    p.b = r.varint();
  }
  return r.overflow ? null : p;
}
