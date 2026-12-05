// OWN_EYE: the sky eye of one seated at a desk as the server holds it (server/sky-eye.ts), sent whole when it changes: its
// state 2 bits; open, the centre x and z f32 and the picture's height on the ground in metres u16; closed, why u8.
// CMD_EYE asks for it (shared/net/protocol.ts).

import type { BitReader, BitWriter } from "./codec.ts";

/** Closed; open and coming in (bodies not yet at the eye); open with bodies at the eye; open wide, far cells only. */
export const EYE_CLOSED = 0, EYE_ACQUIRING = 1, EYE_LIVE = 2, EYE_WIDE = 3;
/** Why an eye closed: asked to, or never open; the seat left or the body down; harmed; signal lost; the dish refused; tribe changed; a limit lowered. */
export const EYE_ASKED = 0, EYE_SEAT = 1, EYE_HARMED = 2, EYE_SIGNAL = 3, EYE_REFUSED = 4, EYE_TRIBE = 5, EYE_LIMIT = 6;
/** Picture heights in metres: the least a client may ask, and where bodies at the eye come on and go. */
export const EYE_LEAST = 40, EYE_BODIES_ON = 400, EYE_BODIES_OFF = 448;

export interface EyeState {
  state: number;
  x: number;
  z: number;
  /** The picture's height on the ground, in metres. */
  f: number;
  /** While closed: why (EYE_ASKED ...). */
  why: number;
}

export function writeEye(w: BitWriter, e: Readonly<EyeState>): void {
  w.bits(e.state, 2);
  if (e.state === EYE_CLOSED) {
    w.u8(e.why);
    return;
  }
  w.f32(e.x);
  w.f32(e.z);
  w.u16(Math.min(65535, Math.max(0, Math.round(e.f))));
}

/** Reads into `out`, or leaves it as it was where the message runs short. */
export function readEye(r: BitReader, out: EyeState): void {
  const state = r.bits(2);
  const closed = state === EYE_CLOSED;
  const why = closed ? r.u8() : out.why;
  const x = closed ? out.x : r.f32(), z = closed ? out.z : r.f32(), f = closed ? out.f : r.u16();
  if (r.overflow) return;
  [out.state, out.x, out.z, out.f, out.why] = [state, x, z, f, why];
}
