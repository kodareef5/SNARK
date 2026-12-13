// The fields' code, fetched the first time a session is told of one (fields-load.ts); tests and tools that need it import
// it up front. A session's table is the server's to the bit, so its own body is moved against the shells as the server
// moves it.

import { projectileBarriers } from "../../shared/sim/field-flags.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BitReader } from "../../shared/net/codec.ts";
import { readFields } from "../../shared/net/fields.ts";
import { fieldRadiusOf, type FieldSet } from "../../shared/sim/field-set.ts";
import { FieldStanding, Fields, bodyFields } from "../../shared/sim/fields.ts";
import { FIELDS_CODE, type SessionFields } from "./fields-load.ts";
import type { ClientSession } from "./session.ts";
// What the client sees of its fields comes with their code: the shots' stop, the scene's pass and the shell program.
import "./render/field-sight.ts";

/** A session's fields: the table and its own standing, as the feed told them. */
export class ClientFields implements SessionFields {
  table: Fields | null = null;
  readonly standing = new FieldStanding();
  /** The tick of the newest message read. */
  told = 0;
  private readonly s: ClientSession;
  private readonly r = new BitReader();
  private readonly out = { changesAt: Infinity };

  constructor(s: ClientSession) {
    this.s = s;
  }

  read(bytes: Uint8Array): void {
    const t = this.tableFor();
    if (!t) return;
    this.r.reset(bytes);
    const base = readFields(this.r, t, this.standing, this.out);
    if (base < 0) return;
    this.told = base;
    this.s.fieldNews(this.out.changesAt);
  }

  near(tick: number): FieldSet | null {
    const t = this.table;
    if (!t || t.rows === 0) return null;
    const b = this.s.own, reg = this.s.registry;
    return bodyFields(t, b.x, b.y, b.z, reg.bodyHeight[b.kind]!, fieldRadiusOf(reg, b.kind), b.vx, b.vy, b.vz, tick, 0, this.standing);
  }

  /** The panel clock follows the same deadline as the emitter, without polling the server. */
  chargeLeft(x: number, y: number, z: number): number {
    const t = this.table;
    if (t?.rows) for (let i = 0; i < t.chargeUntil.length; i++) {
      const left = t.chargeUntil[i]! - this.s.shown;
      if (left > 0 && t.x[i] === x && t.y[i] === y && t.z[i] === z) return Math.ceil(left / TICK_RATE);
    }
    return 0;
  }

  projectileShells(x: number, y: number, z: number, reach: number): FieldSet | null {
    const set = this.table?.gather(x, y, z, reach, this.s.simTick, 0, this.standing) ?? null;
    if (set) for (let k = 0; k < set.n; k++) set.flags[k] = projectileBarriers(set.flags[k]!);
    return set;
  }

  holds(x: number, y: number, z: number, reach: number): boolean {
    const t = this.table;
    if (t === null || t.rows === 0) return false;
    // A safe field takes no piece but an admin's, as the server judges.
    return t.holds(x, y, z, reach, this.s.simTick, 0, this.standing) || (!this.standing.safeBuild && t.safeHolds(x, y, z, reach, this.s.simTick));
  }

  /** The table, made for the map the session is on, as the server's is: a cell a chunk. */
  private tableFor(): Fields | null {
    const dims = this.s.world?.dims;
    if (!dims) return this.table;
    if (!this.table || this.table.cellsX !== dims.chunksX || this.table.cellsZ !== dims.chunksZ) this.table = new Fields(dims.chunksX, dims.chunksZ);
    this.s.world!.hf.dry = this.table;
    return this.table;
  }
}

FIELDS_CODE.make = (s) => new ClientFields(s);
