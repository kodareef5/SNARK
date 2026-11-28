// Teleports as the first frame knows them: the reader of S_TELEPORT and the cut. The show's code comes in a file of its own
// (teleport-late.ts), fetched the first time a session is told of a teleport. Until it has come, each message's bytes are
// queued here for it (teleport/told.ts reads them). The cut is kept here, as an admin's move has no charge to wait for the
// code in: a body a lock lists is not blended across the tick of its move (session.cuts).

import { S_TELEPORT } from "../../shared/net/protocol.ts";
import { TP_BEGIN, TP_GO, TP_LOCK, readTeleportHead, teleportHead } from "../../shared/net/teleport-head.ts";
import { messages } from "./readers.ts";
import type { ClientSession } from "./session.ts";

/** Messages kept for the late file at most, and ticks a cut is kept after its move. */
const QUEUED = 64;
const CUT_KEPT = 300;

interface Told {
  /** By teleport id, the tick of its move, from its begin. */
  readonly at: Map<number, number>;
  /** By teleport id, the bodies its lock listed. */
  readonly listed: Map<number, number[]>;
  readonly queue: Uint8Array[];
}

const told = new WeakMap<ClientSession, Told>();
const head = teleportHead();

const NONE: Uint8Array[] = [];

/** The messages `s` was told since it was last asked, oldest first, which are then the taker's; empty where nothing came. */
export function takeTeleportBytes(s: ClientSession): Uint8Array[] {
  const t = told.get(s);
  if (!t || t.queue.length === 0) return NONE;
  const out = t.queue.slice();
  t.queue.length = 0;
  return out;
}

/** Whether `s` has been told of a teleport, so the late code is wanted. */
export function teleportTold(s: ClientSession): boolean {
  return told.has(s);
}

let asked: Promise<unknown> | null = null;

/** The show's code, fetched once. A fetch that fails may be asked again. */
export function askTeleports(): Promise<unknown> {
  return (asked ??= import("./teleport-late.ts").catch((e: unknown) => {
    asked = null;
    throw e;
  }));
}

messages.add({
  kind: S_TELEPORT,
  read(s, r) {
    const bytes = r.rest(), m = head;
    if (!readTeleportHead(r, m)) return;
    let t = told.get(s);
    if (!t) told.set(s, (t = { at: new Map(), listed: new Map(), queue: [] }));
    if (m.op === TP_BEGIN) {
      t.at.set(m.id, m.at);
      if (t.at.size > QUEUED) t.at.delete(t.at.keys().next().value!);
    } else if (m.op === TP_LOCK) {
      const at = t.at.get(m.id);
      if (at !== undefined) {
        for (const [id, tick] of s.cuts) if (tick + CUT_KEPT < s.latestSnapshot) s.cuts.delete(id);
        for (const id of m.ids) s.cuts.set(id, at);
        t.listed.set(m.id, m.ids.slice());
        if (t.listed.size > QUEUED) t.listed.delete(t.listed.keys().next().value!);
      }
    } else {
      // A body that did not move, or all of them when it was called off, is blended again.
      const at = t.at.get(m.id), ids = t.listed.get(m.id) ?? [];
      for (let i = 0; i < ids.length; i++) if ((m.op !== TP_GO || m.went[i] === false) && s.cuts.get(ids[i]!) === at) s.cuts.delete(ids[i]!);
      t.listed.delete(m.id);
    }
    if (t.queue.length >= QUEUED) t.queue.shift();
    t.queue.push(bytes);
  },
});
