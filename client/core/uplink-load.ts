// What the first frame keeps of the uplink: OWN_UPLINK's first three bits (signal, a helmet let look, the HUD's mark
// shown) and its bytes, and OWN_EYE's bytes. The rest is read late, by uplink.ts, into the same object.

import type { UplinkState } from "../../shared/net/uplink.ts";
import { OWN_EYE, OWN_UPLINK } from "../../shared/net/protocol.ts";
import { ownKinds } from "./readers.ts";
import type { ClientSession } from "./session.ts";

export interface LinkTold extends UplinkState {
  /** The signal mark shows: signal, or a dish of the tribe links. */
  shown: boolean;
  /** The newest OWN_UPLINK and OWN_EYE not yet read whole, or null. */
  bytes: Uint8Array | null;
  eye: Uint8Array | null;
}

const told = new WeakMap<ClientSession, LinkTold>();

/** What `s` was told: no signal before the first word, and a helmet not yet refused. */
export function linkOf(s: ClientSession): LinkTold {
  let t = told.get(s);
  if (!t) told.set(s, (t = { signal: false, helmet: true, ion: false, dishes: [], shown: false, bytes: null, eye: null }));
  return t;
}

ownKinds.add({
  kind: OWN_UPLINK,
  read(s, r) {
    const t = linkOf(s), bytes = r.rest();
    [t.signal, t.helmet, t.shown] = [r.bool(), r.bool(), r.bool()];
    t.bytes = bytes;
  },
});
ownKinds.add({ kind: OWN_EYE, read: (s, r) => void (linkOf(s).eye = r.rest()) });
