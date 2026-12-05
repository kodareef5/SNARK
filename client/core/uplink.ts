// What a session was told of its tribe's uplinks and its own signal (OWN_UPLINK, server/coverage.ts), for the signal
// mark on the HUD and the view from the sky.

import { OWN_UPLINK } from "../../shared/net/protocol.ts";
import { readUplinks, type UplinkState } from "../../shared/net/uplink.ts";
import { ownKinds } from "./readers.ts";
import type { ClientSession } from "./session.ts";

const told = new WeakMap<ClientSession, UplinkState>();

/** The session's uplinks and signal as last told: none and no signal before the first word. */
export function uplinkOf(s: ClientSession): UplinkState {
  let u = told.get(s);
  if (!u) told.set(s, (u = { signal: false, dishes: [] }));
  return u;
}

ownKinds.add({ kind: OWN_UPLINK, read: (s, r) => readUplinks(r, uplinkOf(s)) });
