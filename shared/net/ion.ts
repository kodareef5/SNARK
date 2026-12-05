// S_ION, the ion cannon's words to a client (server/ion.ts), and CMD_ION, the strike a seated survivor asks for. Reliable.
//
// CMD_ION: the dish's id uint53 (0 for the nearest that serves the desk), then the place x f32, z f32.
//
// S_ION starts with a form, 2 bits. ION_WARN, to those near and to sky eyes over it: the strike's id u16, where the beam
// will meet the world x, y, z f32, the tick the warning began u32, its length in ticks u16 and the strike's radius u16 in
// tenths of a metre. ION_STRIKE, to the same: the id, where it met x, y, z f32, the tick u32, the radius, and whether a
// shield took it 1 bit. ION_OFF carries the id and the server tick of cancellation u32. ION_ANSWER carries the dish's id uint53, the
// RESULT_ code u8, the tick the dish may fire again u32 (0 for now), and why string.

import type { BitReader, BitWriter } from "./codec.ts";
import { fitBytes } from "./codec.ts";

export const ION_WARN = 0, ION_STRIKE = 1, ION_OFF = 2, ION_ANSWER = 3;
/** Bytes of an answer's reason. */
export const ION_WHY_BYTES = 120;

/** A strike as a client is told it. */
export interface IonStrike {
  id: number;
  x: number;
  y: number;
  z: number;
  /** The tick the warning began, its length in ticks, and the radius in metres. */
  from: number;
  warning: number;
  radius: number;
  /** The tick it struck, or -1 before; and whether a shield took it. */
  struck: number;
  shield: boolean;
  /** Called off: nothing comes down. */
  off: boolean;
  /** The server tick when the strike was called off, or -1. */
  offAt: number;
}

/** What the asker was last told of a strike asked for. */
export interface IonAnswer {
  dish: number;
  code: number;
  ready: number;
  why: string;
}

/** One message read: its form and its fields. A strike's fields are in `strike`, an answer's in `answer`. */
export interface IonMessage {
  form: number;
  strike: IonStrike;
  answer: IonAnswer;
}

const tenths = (r: number): number => Math.max(0, Math.min(65535, Math.round(r * 10)));

export function writeWarn(w: BitWriter, id: number, x: number, y: number, z: number, from: number, warning: number, radius: number): void {
  w.bits(ION_WARN, 2);
  w.u16(id & 0xffff);
  w.f32(x);
  w.f32(y);
  w.f32(z);
  w.u32(from);
  w.u16(Math.max(0, Math.min(65535, warning)));
  w.u16(tenths(radius));
}

export function writeStrike(w: BitWriter, id: number, x: number, y: number, z: number, tick: number, radius: number, shield: boolean): void {
  w.bits(ION_STRIKE, 2);
  w.u16(id & 0xffff);
  w.f32(x);
  w.f32(y);
  w.f32(z);
  w.u32(tick);
  w.u16(tenths(radius));
  w.bool(shield);
}

export function writeOff(w: BitWriter, id: number, tick: number): void {
  w.bits(ION_OFF, 2);
  w.u16(id & 0xffff);
  w.u32(tick);
}

export function writeAnswer(w: BitWriter, dish: number, code: number, ready: number, why: string): void {
  w.bits(ION_ANSWER, 2);
  w.uint53(dish);
  w.u8(code);
  w.u32(ready);
  w.string(fitBytes(why, ION_WHY_BYTES));
}

export function newIonMessage(): IonMessage {
  return {
    form: 0,
    strike: { id: 0, x: 0, y: 0, z: 0, from: 0, warning: 0, radius: 0, struck: -1, shield: false, off: false, offAt: -1 },
    answer: { dish: 0, code: 0, ready: 0, why: "" },
  };
}

/** Reads one message into `m`. False where it ran short. */
export function readIon(r: BitReader, m: IonMessage): boolean {
  m.form = r.bits(2);
  const s = m.strike;
  if (m.form === ION_ANSWER) {
    const a = m.answer;
    a.dish = r.uint53();
    a.code = r.u8();
    a.ready = r.u32();
    a.why = r.string(ION_WHY_BYTES);
    return !r.overflow;
  }
  s.id = r.u16();
  if (m.form === ION_OFF) {
    s.offAt = r.u32();
    return !r.overflow;
  }
  s.x = r.f32();
  s.y = r.f32();
  s.z = r.f32();
  if (m.form === ION_WARN) {
    s.from = r.u32();
    s.warning = r.u16();
    s.radius = r.u16() / 10;
  } else {
    s.struck = r.u32();
    s.radius = r.u16() / 10;
    s.shield = r.bool();
  }
  return !r.overflow && Number.isFinite(s.x + s.y + s.z);
}
