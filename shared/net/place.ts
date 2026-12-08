// CMD_PLACE: which item places a piece, and where. The client writes it and the server reads it here. A piece that joins a
// base is a frame and a key, and the server works its pose out again from them (shared/world/lattice/place.ts).

import type { BitReader, BitWriter } from "./codec.ts";

/** In a slot of a base; the first piece of a new base, or a thing, on open ground; a thing on a floor. */
export const PLACE_JOIN = 0;
export const PLACE_NEW = 1;
export const PLACE_REST = 2;
/** A piece of a plan, on its key (server/plans.ts): the one named, or the next ones in the plan's order that the builder carries. */
export const PLACE_PLAN = 3;
export const PLACE_HANG = 4;
/** Pieces one command may set down in a row: its key stepped whole sides along a direction. */
export const PLACE_RUN_MOST = 32;

export interface PlaceRequest {
  /** Which of the item's forms. */
  variant: number;
  /** The item that places it; 0 for the one in hand. */
  item: number;
  mode: number;
  /** PLACE_JOIN: the frame's gid and the key's two words, with its turn. */
  fr: number;
  k0: number;
  k1: number;
  /** PLACE_JOIN: how many pieces, and the direction (0 to 11) each is a whole side on from the last. */
  count: number;
  step: number;
  /** The floor or wall that the fixture rests on. */
  floor: number;
  /** PLACE_NEW and PLACE_REST: lattice units, a facing, and for a foundation steps up or down. */
  x: number;
  /** Height of the aim point for a wall fixture. */
  y: number;
  z: number;
  yaw: number;
  lift: number;
  /** PLACE_PLAN: the plan's id; then the piece's place in the plan, or -1 to fill `count` from place `from` of the plan's order. */
  plan: number;
  index: number;
  from: number;
}

export function makePlaceRequest(): PlaceRequest {
  return { variant: 0, item: 0, mode: PLACE_JOIN, fr: 0, k0: 0, k1: 0, count: 1, step: 0, floor: 0, x: 0, y: 0, z: 0, yaw: 0, lift: 0, plan: 0, index: -1, from: 0 };
}

/** After the command's kind. */
export function writePlace(w: BitWriter, p: PlaceRequest): void {
  w.u8(p.variant);
  w.u16(p.item);
  w.bits(p.mode, 3);
  if (p.mode === PLACE_JOIN) {
    w.varint(p.fr);
    w.u32(p.k0);
    w.u32(p.k1);
    w.bool(p.count > 1);
    if (p.count > 1) {
      w.bits(p.step, 4);
      w.bits(p.count - 1, 5);
    }
    return;
  }
  if (p.mode === PLACE_PLAN) {
    w.varint(p.plan);
    w.bool(p.index >= 0);
    if (p.index >= 0) w.varint(p.index);
    else {
      w.varint(p.from);
      w.bits(p.count - 1, 5);
    }
    return;
  }
  if (p.mode === PLACE_REST || p.mode === PLACE_HANG) w.u32(p.floor);
  w.sbits(p.x, 32);
  w.sbits(p.z, 32);
  if (p.mode === PLACE_HANG) w.sbits(p.y, 32);
  else w.u16(p.yaw);
  if (p.mode === PLACE_NEW) w.sbits(p.lift, 8);
}

/** After the command's kind, into `out`. False for one that runs past its end or names no mode. */
export function readPlace(r: BitReader, out: PlaceRequest): boolean {
  out.variant = r.u8();
  out.item = r.u16();
  out.mode = r.bits(3);
  out.count = 1;
  out.step = out.lift = out.floor = 0;
  if (out.mode === PLACE_JOIN) {
    out.fr = r.varint();
    out.k0 = r.u32();
    out.k1 = r.u32();
    if (r.bool()) {
      out.step = r.bits(4);
      out.count = r.bits(5) + 1;
    }
    return !r.overflow && out.step < 12;
  }
  if (out.mode === PLACE_PLAN) {
    out.plan = r.varint();
    out.index = -1;
    out.from = 0;
    if (r.bool()) out.index = r.varint();
    else {
      out.from = r.varint();
      out.count = r.bits(5) + 1;
    }
    return !r.overflow;
  }
  if (out.mode !== PLACE_NEW && out.mode !== PLACE_REST && out.mode !== PLACE_HANG) return false;
  if (out.mode === PLACE_REST || out.mode === PLACE_HANG) out.floor = r.u32();
  out.x = r.sbits(32);
  out.z = r.sbits(32);
  if (out.mode === PLACE_HANG) out.y = r.sbits(32);
  else out.yaw = r.u16();
  if (out.mode === PLACE_NEW) out.lift = r.sbits(8);
  return !r.overflow;
}

const one = makePlaceRequest();

/** A piece, or a row of `count`, in the slot (k0, k1) of frame `fr`. */
export function writeJoin(w: BitWriter, variant: number, fr: number, k0: number, k1: number, count = 1, step = 0, item = 0): void {
  [one.variant, one.item, one.mode, one.fr, one.k0, one.k1, one.count, one.step] = [variant, item, PLACE_JOIN, fr, k0, k1, count, step];
  writePlace(w, one);
}

/** A base's first piece, or a thing, on open ground at (x, z) lattice units. */
export function writeNew(w: BitWriter, variant: number, x: number, z: number, yaw: number, lift = 0, item = 0): void {
  [one.variant, one.item, one.mode, one.x, one.z, one.yaw, one.lift] = [variant, item, PLACE_NEW, x, z, yaw, lift];
  writePlace(w, one);
}

/** A thing on the floor `floor`, its middle over (x, z) lattice units. */
export function writeRest(w: BitWriter, variant: number, floor: number, x: number, z: number, yaw: number, item = 0): void {
  [one.variant, one.item, one.mode, one.floor, one.x, one.z, one.yaw] = [variant, item, PLACE_REST, floor, x, z, yaw];
  writePlace(w, one);
}

/** A fixture on the wall's face at the aim point, in lattice units. */
export function writeHang(w: BitWriter, variant: number, wall: number, x: number, y: number, z: number, item = 0): void {
  [one.variant, one.item, one.mode, one.floor, one.x, one.y, one.z] = [variant, item, PLACE_HANG, wall, x, y, z];
  writePlace(w, one);
}

/** The piece at `index` of plan `plan`, or with an index of -1 up to `count` of its pieces from place `from` of its order. */
export function writeFill(w: BitWriter, plan: number, index: number, from = 0, count = 1): void {
  [one.variant, one.item, one.mode, one.plan, one.index, one.from, one.count] = [0, 0, PLACE_PLAN, plan, index, from, count];
  writePlace(w, one);
}
