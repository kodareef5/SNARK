// Turrets' code comes in a file of its own (mounts-late.ts), fetched the first time a session is told of a mount, a turret
// stands within MOUNTS_NEAR of its body, or one is held to be set down. Until then the messages each session is told
// (S_MOUNTS) are kept here as their bytes, and its open turret's (OWN_MOUNT) for the device panel; mounts-told.ts reads them.

import { CHUNK_SIZE } from "../../shared/coords.ts";
import { OWN_MOUNT, S_MOUNTS } from "../../shared/net/protocol.ts";
import type { AppFrame, FramePart } from "./frame.ts";
import { messages, ownKinds } from "./readers.ts";
import type { ClientSession } from "./session.ts";
import type { Sounds } from "./sound/sounds.ts";

/** Messages kept for the late code at most, 64 rows each; past them the oldest go. */
const KEPT = 16;
/** Metres from the body within which a turret standing asks for the code: the server tells rows this far (MOUNT_TOLD). */
export const MOUNTS_NEAR = 260;

/**
 * What a session was told of mounts: the messages not yet read, whether any came (the server tells a session of a mount
 * first when it is not idle), and the newest word of its open turret.
 */
export interface MountsTold {
  readonly told: Uint8Array[];
  live: boolean;
  own: Uint8Array | null;
}

const told = new WeakMap<ClientSession, MountsTold>();

export function mountsTold(s: ClientSession): MountsTold {
  let t = told.get(s);
  if (!t) told.set(s, (t = { told: [], live: false, own: null }));
  return t;
}

messages.add({
  kind: S_MOUNTS,
  read(s, r) {
    const t = mountsTold(s);
    t.live = true;
    if (t.told.push(r.rest()) > KEPT) t.told.shift();
  },
});

ownKinds.add({
  kind: OWN_MOUNT,
  read(s, r) {
    mountsTold(s).own = r.rest();
  },
});

/** What the turrets' code reads of the app. */
export interface MountsApp {
  readonly sounds: Sounds | null;
  readonly prompts: { readonly aimed: number };
}

/** What the late file gives: the part that does the turrets' frame. */
export const MOUNTS_CODE: { part: ((app: MountsApp) => FramePart) | null } = { part: null };

let asked: Promise<unknown> | null = null;

/** The turrets' code, fetched once. A fetch that fails may be asked again. */
export function askMounts(): Promise<unknown> {
  return (asked ??= import("./mounts-late.ts").catch((e: unknown) => {
    asked = null;
    throw e;
  }));
}

/** The turrets in the frame: their code asked for when it is wanted, then its part's turn each frame. */
export class MountsPart implements FramePart {
  private late: FramePart | null = null;
  private asked = false;
  private frame = 0;
  private readonly app: MountsApp;
  private readonly failed = (): void => {
    this.asked = false;
  };

  constructor(app: MountsApp) {
    this.app = app;
  }

  step(f: AppFrame): void {
    if (this.late) return this.late.step(f);
    const make = MOUNTS_CODE.part;
    if (make) return (this.late = make(this.app)).step(f);
    if (this.asked || (this.frame++ & 3) !== 0 || !this.wanted(f)) return;
    this.asked = true;
    askMounts().catch(this.failed);
  }

  /** Whether a mount was told not idle, one is held to be set down, or one stands in this turn's row of chunks near the body. */
  private wanted(f: AppFrame): boolean {
    const defs = f.reg.defs as readonly ({ mount?: unknown } | null)[];
    if (mountsTold(f.session).live || defs[f.scene.ghost.kind]?.mount) return true;
    const structs = f.world.structs, dims = structs.dims, b = f.session.own;
    const c0 = Math.max(0, Math.floor((b.x - MOUNTS_NEAR) / CHUNK_SIZE)), c1 = Math.min(dims.chunksX - 1, Math.floor((b.x + MOUNTS_NEAR) / CHUNK_SIZE));
    const r0 = Math.max(0, Math.floor((b.z - MOUNTS_NEAR) / CHUNK_SIZE)), r1 = Math.min(dims.chunksZ - 1, Math.floor((b.z + MOUNTS_NEAR) / CHUNK_SIZE));
    const r = r0 + ((this.frame >> 2) % (r1 - r0 + 1));
    for (let c = c0; c <= c1; c++) {
      const t = structs.chunks[r * dims.chunksX + c];
      for (let s = 0; t && s < t.high; s++) if (defs[t.kind[s]!]?.mount) return true;
    }
    return false;
  }
}
