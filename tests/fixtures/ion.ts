// The tests and pictures tell a session the same ion messages as the server.

import "../../client/core/ion-late.ts";
import { readIonBytes } from "../../client/core/ion.ts";
import { messages } from "../../client/core/readers.ts";
import { BitReader } from "../../shared/net/codec.ts";
import { S_ION } from "../../shared/net/protocol.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { BitWriter } from "../../shared/net/codec.ts";
import { writeAnswer, writeOff, writeStrike, writeWarn } from "../../shared/net/ion.ts";

const w = new BitWriter(256);
/** Tells `s` a message as the server writes it: read at once, or with `read` false only kept as the first frame keeps it. */
const told = (s: ClientSession, write: (w: BitWriter) => void, read = true): void => {
  w.reset();
  write(w);
  if (read) readIonBytes(s, w.bytes().slice());
  else messages.read(S_ION, s, new BitReader(w.bytes().slice()));
};

export const tellWarn = (s: ClientSession, id: number, x: number, y: number, z: number, from: number, warning: number, radius: number, read = true): void => told(s, (w) => writeWarn(w, id, x, y, z, from, warning, radius), read);
export const tellStrike = (s: ClientSession, id: number, x: number, y: number, z: number, tick: number, radius: number, shield = false): void => told(s, (w) => writeStrike(w, id, x, y, z, tick, radius, shield));
export const tellOff = (s: ClientSession, id: number, tick = Math.floor(s.renderClock)): void => told(s, (w) => writeOff(w, id, tick));
export const tellAnswer = (s: ClientSession, dish: number, code: number, ready: number, why: string): void => told(s, (w) => writeAnswer(w, dish, code, ready, why));
