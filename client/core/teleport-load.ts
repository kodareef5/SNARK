// Teleports as the first frame knows them: the reader of S_TELEPORT and the cut. The show's code comes in a file of its own
// (teleport-late.ts), fetched the first time a session is told of a teleport. Until it has come, what was told is queued
// here for it. The cut is kept here: a body a lock lists is not blended across the tick of its move (session.cuts).

import { S_TELEPORT } from "../../shared/net/protocol.ts";
import { TP_BEGIN, TP_LOCK, readTeleport, teleportMessage, type TeleportMessage } from "../../shared/net/teleport.ts";
import { messages } from "./readers.ts";
import type { ClientSession } from "./session.ts";

/** Messages kept for the late file at most, and ticks a cut is kept after its move. */
const QUEUED = 64;
const CUT_KEPT = 300;

interface Told {
  /** By teleport id, the tick of its move, from its begin. */
  readonly at: Map<number, number>;
  readonly queue: TeleportMessage[];
}

const told = new WeakMap<ClientSession, Told>();

/** What `s` was told since it was last asked, oldest first, which is then the taker's; empty where nothing came. */
const NONE: TeleportMessage[] = [];

export function takeTeleports(s: ClientSession): TeleportMessage[] {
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
    const m = teleportMessage();
    if (!readTeleport(r, m)) return;
    let t = told.get(s);
    if (!t) told.set(s, (t = { at: new Map(), queue: [] }));
    if (m.op === TP_BEGIN) {
      t.at.set(m.id, m.at);
      if (t.at.size > QUEUED) t.at.delete(t.at.keys().next().value!);
    } else if (m.op === TP_LOCK) {
      const at = t.at.get(m.id);
      if (at !== undefined) {
        for (const [id, tick] of s.cuts) if (tick + CUT_KEPT < s.latestSnapshot) s.cuts.delete(id);
        for (const id of m.ids) s.cuts.set(id, at);
      }
    }
    if (t.queue.length >= QUEUED) t.queue.shift();
    t.queue.push(m);
  },
});
