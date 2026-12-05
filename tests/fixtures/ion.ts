// Ion strikes for the tests and the pictures: S_ION's words as the server writes them, read into a session, and what a
// frame drew of them, read back from its packet (client/core/render/passes/ion.ts).

import "../../client/core/ion-late.ts";
import { readIonBytes } from "../../client/core/ion.ts";
import { ION_CONE, ION_RING } from "../../client/core/render/passes/ion.ts";
import type { FramePacket } from "../../client/core/render/packet.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { BitWriter } from "../../shared/net/codec.ts";
import { writeAnswer, writeOff, writeStrike, writeWarn } from "../../shared/net/ion.ts";
import { INSTANCE_BYTES, type Pack } from "../../shared/pack/pack.ts";
import { BONE_FLOATS } from "../../client/core/render/packet.ts";

const w = new BitWriter(256);
const told = (s: ClientSession, write: (w: BitWriter) => void): void => {
  w.reset();
  write(w);
  readIonBytes(s, w.bytes().slice());
};

export const tellWarn = (s: ClientSession, id: number, x: number, y: number, z: number, from: number, warning: number, radius: number): void => told(s, (w) => writeWarn(w, id, x, y, z, from, warning, radius));
export const tellStrike = (s: ClientSession, id: number, x: number, y: number, z: number, tick: number, radius: number, shield = false): void => told(s, (w) => writeStrike(w, id, x, y, z, tick, radius, shield));
export const tellOff = (s: ClientSession, id: number): void => told(s, (w) => writeOff(w, id));
export const tellAnswer = (s: ClientSession, dish: number, code: number, ready: number, why: string): void => told(s, (w) => writeAnswer(w, dish, code, ready, why));

/** A draw of the strikes' meshes: which, its scale across, along +Y (its sign turns it over) and across again, where its origin is from the eye, and its fade. */
export interface IonDraw {
  mesh: "cone" | "ring";
  sx: number;
  sy: number;
  sz: number;
  x: number;
  y: number;
  z: number;
  fade: number;
}

/** The draws of the cone and the ring in packet `p`, in its order. */
export function ionDraws(p: FramePacket, pack: Pack): IonDraw[] {
  const cone = pack.meshIndex.get(ION_CONE), ring = pack.meshIndex.get(ION_RING), out: IonDraw[] = [];
  const u16 = new Uint16Array(p.transient.buffer, p.transient.byteOffset, p.transient.byteLength >> 1);
  for (let d = 0; d < p.drawCount; d++) {
    const mesh = p.drawMesh[d];
    if (mesh !== cone && mesh !== ring) continue;
    const b = u16[(p.drawFirst[d]! * INSTANCE_BYTES) / 2 + 6]! * BONE_FLOATS, bones = p.bones;
    out.push({ mesh: mesh === cone ? "cone" : "ring", sx: bones[b]!, sy: bones[b + 5]!, sz: bones[b + 10]!, x: bones[b + 3]!, y: bones[b + 7]!, z: bones[b + 11]!, fade: p.drawTint[d * 2 + 1]! });
  }
  return out;
}
