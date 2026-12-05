// What a session is told of ion strikes (S_ION, server/ion.ts): each strike's warning and its fall, a strike called off,
// and the answer to its own asking. The command that asks for one (CMD_ION) is sent with `ionStrike`; the desk's
// terminal calls it. This file comes late (ion-late.ts): it reads the messages the first frame kept (ion-load.ts).

import { BitReader } from "../../shared/net/codec.ts";
import { ION_ANSWER, ION_OFF, ION_STRIKE, ION_WARN, newIonMessage, readIon, type IonAnswer, type IonStrike } from "../../shared/net/ion.ts";
import { CMD_ION } from "../../shared/net/protocol.ts";
import type { BitWriter } from "../../shared/net/codec.ts";
import { ionHeld } from "./ion-load.ts";
import type { ClientSession } from "./session.ts";

/** Strikes a session keeps at once, and ticks one is kept after it fell or was called off. */
export const ION_KEPT = 16;
export const ION_LINGER = 10 * 30;

/** A strike as the client keeps it: as told, and the render clock's tick when it was called off (-1 while it is not). */
export interface IonKept extends IonStrike {
  offAt: number;
}

/** The strikes a session was told of, newest last, the last answer to its asking, and a serial that moves with either. */
export interface IonSeen {
  readonly strikes: IonKept[];
  answer: IonAnswer | null;
  serial: number;
}

const seen = new WeakMap<ClientSession, IonSeen>();
const message = newIonMessage();
const reader = new BitReader();

function seenOf(s: ClientSession): IonSeen {
  let v = seen.get(s);
  if (!v) seen.set(s, (v = { strikes: [], answer: null, serial: 0 }));
  return v;
}

/** The strikes `s` was told of, the messages the first frame kept read first: none before the first word. */
export function ionOf(s: ClientSession): IonSeen {
  const held = ionHeld(s);
  if (held.length > 0) for (const bytes of held.splice(0)) {
    reader.reset(bytes);
    readIonInto(s, reader);
  }
  return seenOf(s);
}

/** Whether `s` has been told of a strike. */
export function ionTold(s: ClientSession): boolean {
  return ionOf(s).strikes.length > 0;
}

/** What sends a command: the session. */
export interface IonSender {
  command(op: number, args?: (w: BitWriter) => void): number;
}

/** Asks for an ion strike on (x, z) from dish `dish` (0 for the nearest that serves the desk). Returns the command's sequence number. */
export function ionStrike(s: IonSender, dish: number, x: number, z: number): number {
  return s.command(CMD_ION, (w) => {
    w.uint53(Math.max(0, Math.floor(dish)));
    w.f32(x);
    w.f32(z);
  });
}

/** Strikes past their time are let go, oldest first, keeping ION_KEPT at most. */
function trim(v: IonSeen, tick: number): void {
  const list = v.strikes;
  for (let i = list.length - 1; i >= 0; i--) {
    const k = list[i]!;
    const done = k.off || k.struck >= 0 ? Math.max(k.struck, k.from + k.warning) : Infinity;
    if (tick - done > ION_LINGER) list.splice(i, 1);
  }
  while (list.length > ION_KEPT) list.shift();
}

/** Reads one S_ION into `s`'s strikes. */
export function readIonInto(s: ClientSession, r: BitReader): void {
  const m = message;
  if (!readIon(r, m)) return;
  const v = seenOf(s);
  v.serial++;
  if (m.form === ION_ANSWER) {
    v.answer = { ...m.answer };
    return;
  }
  const at = v.strikes.findIndex((k) => k.id === m.strike.id);
  const was = at >= 0 ? v.strikes[at]! : null;
  if (m.form === ION_OFF) {
    if (was && !was.off) [was.off, was.offAt] = [true, s.renderClock];
    return;
  }
  if (m.form === ION_WARN) {
    const k = { ...m.strike, struck: -1, shield: false, off: false, offAt: -1 };
    if (was) v.strikes[at] = k;
    else v.strikes.push(k);
  } else if (m.form === ION_STRIKE) {
    // One told only of its fall, having come near late, is drawn from its fall.
    const k = was ?? { ...m.strike, from: m.strike.struck, warning: 0, off: false, offAt: -1 };
    [k.x, k.y, k.z, k.struck, k.radius, k.shield] = [m.strike.x, m.strike.y, m.strike.z, m.strike.struck, m.strike.radius, m.strike.shield];
    if (!was) v.strikes.push(k);
  }
  trim(v, Math.max(m.strike.from, m.strike.struck));
}

/** For a test: `bytes` told as the first frame keeps them, then read. */
export function readIonBytes(s: ClientSession, bytes: Uint8Array): void {
  ionHeld(s).push(bytes);
  ionOf(s);
}
