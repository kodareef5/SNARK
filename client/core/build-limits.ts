// The ghost checks the pieces in view while it waits for the server's answer.

import { STRUCT_UNITS, chunkAt } from "../../shared/coords.ts";
import type { LimitDetail } from "../../shared/net/placed.ts";
import { CMD_BUILD_PREVIEW, PLACED_COUNTS, PLACED_NONE } from "../../shared/net/protocol.ts";
import type { Frame } from "../../shared/world/lattice/frames.ts";
import { CLAIM_CELL, chunkLimit, smallLimit } from "../../shared/world/limits.ts";
import type { Found, StructureStore } from "../../shared/world/structures.ts";
import { PROVISIONAL } from "./predict-build.ts";
import type { ClientSession } from "./session.ts";

interface Aim {
  seq: number;
  sent: number;
  at: number;
  kind: number;
  x: number;
  y: number;
  z: number;
  fr: number;
  team: number;
}

const aims = new WeakMap<ClientSession, Aim>();

/** A spot held for a tenth of a second gets an exact count. A steady aim stays current on the server. */
export function askBuildPreview(session: ClientSession, kind: number, x: number, y: number, z: number, fr: number, now: number): void {
  if (fr >= PROVISIONAL) fr = 0;
  const team = session.tribe.team;
  let aim = aims.get(session);
  if (!aim) aims.set(session, aim = { seq: 0, at: now, sent: -Infinity, kind, x, y, z, fr, team });
  if (aim.kind !== kind || aim.x !== x || aim.y !== y || aim.z !== z || aim.fr !== fr || aim.team !== team) {
    Object.assign(aim, { seq: 0, at: now, kind, x, y, z, fr, team });
  }
  if (now - aim.at < 100 || now - aim.sent < 250) return;
  if (aim.seq && (session.buildPreview.seq === aim.seq || now - aim.sent < 1500)) return;
  aim.sent = now;
  aim.seq = session.command(CMD_BUILD_PREVIEW, w => {
    w.u16(kind);
    w.sbits(x * STRUCT_UNITS, 32);
    w.sbits(y * STRUCT_UNITS, 32);
    w.sbits(z * STRUCT_UNITS, 32);
    w.varint(fr);
  });
}

export function previewLimit(session: ClientSession, structs: StructureStore, kind: number, x: number, y: number, z: number, frame: Frame | null, out: LimitDetail, found: Found): boolean {
  const p = session.buildPreview;
  const aim = aims.get(session);
  const fr = frame && frame.gid < PROVISIONAL ? frame.gid : 0;
  if (aim && aim.seq && p.seq === aim.seq && aim.team === session.tribe.team && aim.kind === kind && aim.fr === fr && aim.x === x && aim.y === y && aim.z === z && p.detail !== PLACED_NONE) {
    [out.detail, out.a, out.b, out.radius] = [p.detail, p.a, p.b, p.radius];
    return true;
  }
  if (p.cap > 0 && p.have >= p.cap && p.cellX === Math.floor(x / CLAIM_CELL) && p.cellZ === Math.floor(z / CLAIM_CELL)) {
    [out.detail, out.a, out.b] = [PLACED_COUNTS, p.have, p.cap];
    return true;
  }
  const chunk = chunkAt(structs.dims, x, z);
  if (chunk === p.chunk) {
    const predicted = (structs.chunks[chunk]?.live ?? 0) - (session.world?.structs.chunks[chunk]?.live ?? 0);
    if (chunkLimit(p.built + predicted, p.mapped, p.chunkCap, out)) return true;
  }
  return smallLimit(structs, x, y, z, session.tribe.team, p.smallCap, p.radius, out, found, session.previewMapped);
}
