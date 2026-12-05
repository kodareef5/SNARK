// Ion strikes in the first frame. Their code comes in a file of its own (ion-late.ts), fetched the first time a session
// is told of one (S_ION). Until it has come each message is kept here as its bytes, which ion.ts reads.

import { S_ION } from "../../shared/net/protocol.ts";
import type { AppFrame, FramePart } from "./frame.ts";
import { messages } from "./readers.ts";
import type { ClientSession } from "./session.ts";
import type { Sounds } from "./sound/sounds.ts";

const held = new WeakMap<ClientSession, Uint8Array[]>();

/** The messages `s` was told that ion.ts has not read, oldest first. */
export function ionHeld(s: ClientSession): Uint8Array[] {
  let h = held.get(s);
  if (!h) held.set(s, (h = []));
  return h;
}

messages.add({
  kind: S_ION,
  read(s, r) {
    const h = ionHeld(s);
    if (h.push(r.rest()) > 64) h.shift();
  },
});

/** Makes one app's part for the strikes once ion-late.ts has come. */
export const ION_CODE: { make: ((sounds: () => Sounds | null) => FramePart) | null } = { make: null };

let asked: Promise<unknown> | null = null;

/** The strikes' code, fetched once. A fetch that fails may be asked again. */
export function askIon(): Promise<unknown> {
  return (asked ??= import("./ion-late.ts").catch((e: unknown) => {
    asked = null;
    throw e;
  }));
}

/** The strikes in the frame: their code asked for once the session is told of one, then its part's turn each frame. */
export class IonPart implements FramePart {
  asked = false;
  late: FramePart | null = null;
  private readonly sounds: () => Sounds | null;

  /** `sounds` gives the app's sounds, or null while it has none. */
  constructor(sounds: () => Sounds | null) {
    this.sounds = sounds;
  }

  step(f: AppFrame): void {
    if (this.late) return this.late.step(f);
    if (ION_CODE.make) return (this.late = ION_CODE.make(this.sounds)).step(f);
    if (this.asked || ionHeld(f.session).length === 0) return;
    this.asked = true;
    askIon().catch(() => (this.asked = false));
  }
}
