// What a session was told of teleports, read from the bytes the first frame queued (teleport-load.ts).

import { readTeleport, teleportMessage, type TeleportMessage } from "../../../shared/net/teleport.ts";
import { BitReader } from "../../../shared/net/codec.ts";
import type { ClientSession } from "../session.ts";
import { takeTeleportBytes } from "../teleport-load.ts";

const r = new BitReader();

/** What `s` was told since it was last asked, oldest first, which is then the taker's; empty where nothing came. */
export function takeTeleports(s: ClientSession): TeleportMessage[] {
  const out: TeleportMessage[] = [];
  for (const bytes of takeTeleportBytes(s)) {
    const m = teleportMessage();
    r.reset(bytes);
    if (readTeleport(r, m)) out.push(m);
  }
  return out;
}
