// The creature search's words on the wire (server/search.ts): what CMD_SEARCH asks, and OWN_FOUND, its answer.
//
// CMD_SEARCH starts with an op, 2 bits. SEARCH_FIND: species u16 (0 for any), least and most level u16, sex 2 bits
// (SEX_), whose 4 bits (a mask of 1 << WHOSE_, 0 for any it may), near x f32, z f32. SEARCH_TAMES: nothing more.
// SEARCH_SPOT: a found creature's handle u32.
//
// OWN_FOUND starts with a form, 2 bits. FOUND_STATE: the RESULT_ code u8, the place in line u8 (0 scanning, NOT_WAITING
// for none), the tick the serving dish may search again u32 (0 for now), and why string. FOUND_SCAN: the scan's tick u32,
// the dish's ready tick u32, the place searched round x f32 and z f32, count u8, then per creature its row. FOUND_TAMES, a
// page of the tame list: the tick u32, the page u8, last 1 bit, count u8, then per tame its row, its state 2 bits (TAME_)
// and its name string.
// A row: handle u32, species u16, level u16, female 1 bit, whose 2 bits, x f32, z f32.

import type { BitReader, BitWriter } from "./codec.ts";
import { fitBytes } from "./codec.ts";

export const SEARCH_FIND = 0, SEARCH_TAMES = 1, SEARCH_SPOT = 2;
export const SEX_ANY = 0, SEX_MALE = 1, SEX_FEMALE = 2;
/** Whose a creature is to the asker: nobody's, the asker's tribe's, an ally's, another tribe's. */
export const WHOSE_WILD = 0, WHOSE_OWN = 1, WHOSE_ALLY = 2, WHOSE_ENEMY = 3;
export const FOUND_STATE = 0, FOUND_SCAN = 1, FOUND_TAMES = 2;
/** What a tame does: stays, follows someone, wanders, or runs a course of pins. */
export const TAME_STAYING = 0, TAME_FOLLOWING = 1, TAME_WANDERING = 2, TAME_COURSE = 3;
export const NOT_WAITING = 255;
/** The most results a search may send, and bytes of a reason and of a tame's name. */
export const FOUND_MOST = 32;
export const WHY_BYTES = 120;
export const TAME_NAME_BYTES = 72;
/** Bytes of a tame list's page before its message is full: a message is 4,096 at most. */
export const TAMES_PAGE_BYTES = 3600;

export interface FindAsk {
  species: number;
  least: number;
  most: number;
  sex: number;
  whose: number;
  x: number;
  z: number;
}

export interface FoundRow {
  handle: number;
  species: number;
  level: number;
  female: boolean;
  whose: number;
  x: number;
  z: number;
}

export interface FoundTame extends FoundRow {
  state: number;
  name: string;
}

export function writeFind(w: BitWriter, a: FindAsk): void {
  w.bits(SEARCH_FIND, 2);
  w.u16(a.species);
  w.u16(a.least);
  w.u16(a.most);
  w.bits(a.sex, 2);
  w.bits(a.whose, 4);
  w.f32(a.x);
  w.f32(a.z);
}

/** Reads what follows SEARCH_FIND. `r.overflow` says it ran short. */
export function readFind(r: BitReader, out: FindAsk): void {
  out.species = r.u16();
  out.least = r.u16();
  out.most = r.u16();
  out.sex = r.bits(2);
  out.whose = r.bits(4);
  out.x = r.f32();
  out.z = r.f32();
}

export function writeRow(w: BitWriter, handle: number, species: number, level: number, female: boolean, whose: number, x: number, z: number): void {
  w.u32(handle);
  w.u16(species);
  w.u16(Math.min(65535, Math.max(0, level)));
  w.bool(female);
  w.bits(whose, 2);
  w.f32(x);
  w.f32(z);
}

function readRow(r: BitReader): FoundRow {
  return { handle: r.u32(), species: r.u16(), level: r.u16(), female: r.bool(), whose: r.bits(2), x: r.f32(), z: r.f32() };
}

export function writeState(w: BitWriter, code: number, place: number, ready: number, why: string): void {
  w.bits(FOUND_STATE, 2);
  w.u8(code);
  w.u8(Math.min(NOT_WAITING, place));
  w.u32(ready);
  w.string(fitBytes(why, WHY_BYTES));
}

export function writeScanHead(w: BitWriter, tick: number, ready: number, x: number, z: number, count: number): void {
  w.bits(FOUND_SCAN, 2);
  w.u32(tick);
  w.u32(ready);
  w.f32(x);
  w.f32(z);
  w.u8(count);
}

export function writeTamesHead(w: BitWriter, tick: number, page: number, last: boolean, count: number): void {
  w.bits(FOUND_TAMES, 2);
  w.u32(tick);
  w.u8(page);
  w.bool(last);
  w.u8(count);
}

export function writeTameTail(w: BitWriter, state: number, name: string): void {
  w.bits(state, 2);
  w.string(fitBytes(name, TAME_NAME_BYTES));
}

/** One OWN_FOUND as read: null where it ran short. */
export type FoundMessage =
  | { form: typeof FOUND_STATE; code: number; place: number; ready: number; why: string }
  | { form: typeof FOUND_SCAN; tick: number; ready: number; x: number; z: number; rows: FoundRow[] }
  | { form: typeof FOUND_TAMES; tick: number; page: number; last: boolean; rows: FoundTame[] };

export function readFound(r: BitReader): FoundMessage | null {
  const form = r.bits(2);
  let m: FoundMessage | null = null;
  if (form === FOUND_STATE) m = { form, code: r.u8(), place: r.u8(), ready: r.u32(), why: r.string(WHY_BYTES) };
  else if (form === FOUND_SCAN) {
    const tick = r.u32(), ready = r.u32(), x = r.f32(), z = r.f32(), rows: FoundRow[] = [];
    for (let n = r.u8(); n > 0 && !r.overflow; n--) rows.push(readRow(r));
    m = { form, tick, ready, x, z, rows };
  } else if (form === FOUND_TAMES) {
    const tick = r.u32(), page = r.u8(), last = r.bool(), rows: FoundTame[] = [];
    for (let n = r.u8(); n > 0 && !r.overflow; n--) {
      const row = readRow(r);
      rows.push({ ...row, state: r.bits(2), name: r.string(TAME_NAME_BYTES) });
    }
    m = { form, tick, page, last, rows };
  }
  return r.overflow ? null : m;
}
