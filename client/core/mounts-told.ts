// What a session was told of mounts, read from the bytes the first frame kept (mounts-load.ts).

import { BitReader } from "../../shared/net/codec.ts";
import { mountRow, mountsHead, ownMount, readMountRow, readMountsHead, readOwnMount } from "../../shared/net/mounts.ts";
import { mountsTold } from "./mounts-load.ts";
import type { ClientSession } from "./session.ts";

/** Numbers a row is read as: the message's tick, the rate in 256ths, the ref, the state, the target, the sixteenths since. */
export const ROW_NUMBERS = 6;

const r = new BitReader();

/** The rows of the messages `s` was told since the last taken, appended to `out`; nothing of a message cut short. */
export function takeRows(s: ClientSession, out: number[]): number[] {
  const t = mountsTold(s);
  for (const bytes of t.told) {
    r.reset(bytes);
    readMountsHead(r);
    const at = out.length;
    for (let k = 0; k < mountsHead.count; k++) {
      readMountRow(r);
      out.push(mountsHead.tick, mountsHead.rate, mountRow.ref, mountRow.state, mountRow.target, mountRow.since);
    }
    if (r.overflow) out.length = at;
  }
  t.told.length = 0;
  return out;
}

/** The open turret's numbers as last told, or null where none is open. */
export function openMount(s: ClientSession): typeof ownMount | null {
  const bytes = mountsTold(s).own;
  if (!bytes) return null;
  r.reset(bytes);
  readOwnMount(r);
  return r.overflow || !ownMount.open ? null : { ...ownMount };
}
