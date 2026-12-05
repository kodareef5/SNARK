// What a session was told of its tribe's uplinks and its own signal (OWN_UPLINK, server/coverage.ts), for the view from
// the sky and the desk; the sky eye it holds at a desk (OWN_EYE, server/sky-eye.ts), and the command that moves it
// (CMD_EYE). This file comes late: it reads whole the bytes the first frame kept (uplink-load.ts).

import { CMD_EYE } from "../../shared/net/protocol.ts";
import { BitReader, type BitWriter } from "../../shared/net/codec.ts";
import { EYE_ASKED, EYE_CLOSED, readEye, type EyeState } from "../../shared/net/eye.ts";
import { readUplinks, type UplinkState } from "../../shared/net/uplink.ts";
import type { ClientSession } from "./session.ts";
import { linkOf } from "./uplink-load.ts";

const eyes = new WeakMap<ClientSession, EyeState>();
const r = new BitReader();

/** The session's uplinks and signal as last told: none and no signal before the first word, and a helmet not yet refused. */
export function uplinkOf(s: ClientSession): UplinkState {
  const t = linkOf(s);
  if (t.bytes) {
    r.reset(t.bytes);
    t.bytes = null;
    readUplinks(r, t);
  }
  return t;
}

/** The session's sky eye as last told: closed before the first word. */
export function eyeOf(s: ClientSession): EyeState {
  let e = eyes.get(s);
  if (!e) eyes.set(s, (e = { state: EYE_CLOSED, x: 0, z: 0, f: 0, why: EYE_ASKED }));
  const t = linkOf(s);
  if (t.eye) {
    r.reset(t.eye);
    t.eye = null;
    readEye(r, e);
  }
  return e;
}

/** What sends a command: the session. */
export interface EyeSender {
  command(op: number, args?: (w: BitWriter) => void): number;
}

/** Asks for the sky eye over (x, z) with a picture `f` metres high on the ground; 0 closes it. Returns the command's sequence number. */
export function eyeAt(s: EyeSender, x: number, z: number, f: number): number {
  return s.command(CMD_EYE, (w) => {
    w.f32(x);
    w.f32(z);
    w.u16(Math.min(65535, Math.max(0, Math.round(f))));
  });
}
