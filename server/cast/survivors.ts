// Cast's memory of each survivor, kept on the survivor's record (a saved component), and the outcomes situations give
// it: items made or taken through the ledger, a pin for its team, a notice. A new survivor is a new record, so it starts
// clean; one that dies and rises keeps it, as it keeps its level.

import { TEXT_NOTICE } from "../../shared/net/protocol.ts";
import type { Client, GameServer } from "../game.ts";
import type { Items } from "../items.ts";
import type { Pins } from "../pins.ts";
import { part, type EntityRecord, type Records } from "../records.ts";
import { moved, saved } from "../saved.ts";
import type { ServerWorld } from "../world.ts";
import { DUE_MOST, FACTIONS_MOST, freshMemory, MENACE_MOST, SEEN_MOST, STANDING_MOST, VARS_MOST, type CastMemory, type CastSurvivors, type FollowUp } from "./memory.ts";

export const CAST_MEMORY = part<CastMemory>(freshMemory);
/** Bytes of one survivor's memory a save holds at most, and characters of a follow-up's slot. */
const MEMORY_BYTES = 1 << 16, SLOT_MOST = 80;
/** A pin of the meet kind (server/pins.ts PIN_KINDS). */
const PIN_MEET = 4;

saved({
  name: "cast_memory",
  has: (rec) => {
    const m = rec.part(CAST_MEMORY);
    return !!m && (m.due.length > 0 || m.luck.by !== 0 || m.menace.v > 0 || Object.keys(m.vars).length > 0 || Object.keys(m.seen).length > 0 || Object.keys(m.standing).length > 0);
  },
  write(rec, w) {
    w.string(JSON.stringify(rec.part(CAST_MEMORY)));
  },
  read(rec, r) {
    const text = r.string(MEMORY_BYTES);
    let raw: unknown = null;
    try {
      raw = JSON.parse(text);
    } catch {
      // A memory that does not read is a fresh one.
    }
    Object.assign(rec.own(CAST_MEMORY), memoryOf(raw));
  },
  rebase(rec, delta) {
    const m = rec.part(CAST_MEMORY);
    if (!m) return;
    for (const s of Object.values(m.seen)) s.t = moved(s.t, delta);
    for (const f of m.due) f.at = moved(f.at, delta);
    m.luck.until = moved(m.luck.until, delta);
    m.menace.t = moved(m.menace.t, delta);
  },
});

/** A saved memory as kept: what is of the right shape, within the limits; the rest left out. */
export function memoryOf(raw: unknown): CastMemory {
  const out = freshMemory();
  const o = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof CastMemory, unknown>>;
  const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  for (const [k, v] of Object.entries(obj(o.vars)).slice(0, VARS_MOST)) if (typeof v === "string" || (typeof v === "number" && Number.isFinite(v))) out.vars[k] = v;
  for (const [k, v] of Object.entries(obj(o.seen)).slice(0, SEEN_MOST)) {
    const s = obj(v);
    if (typeof s.t === "number" && typeof s.depth === "number") out.seen[k] = { t: s.t, depth: s.depth };
  }
  for (const v of Array.isArray(o.due) ? o.due.slice(0, DUE_MOST) : []) {
    const f = obj(v);
    if (typeof f.scene !== "string" || typeof f.at !== "number") continue;
    const due: FollowUp = { scene: f.scene, at: f.at };
    const same = Object.entries(obj(f.same)).filter(([, c]) => typeof c === "string");
    if (same.length) due.same = Object.fromEntries(same) as Record<string, string>;
    const slots = Object.entries(obj(f.slots)).filter(([, v]) => typeof v === "string" && v.length <= SLOT_MOST).slice(0, 8);
    if (slots.length) due.slots = Object.fromEntries(slots) as Record<string, string>;
    out.due.push(due);
  }
  const l = obj(o.luck);
  if (typeof l.by === "number" && typeof l.until === "number") out.luck = { by: l.by, until: l.until };
  const mn = obj(o.menace);
  if (typeof mn.v === "number" && Number.isFinite(mn.v) && typeof mn.t === "number") out.menace = { v: Math.min(MENACE_MOST, Math.max(0, mn.v)), t: mn.t };
  for (const [k, v] of Object.entries(obj(o.standing)).slice(0, FACTIONS_MOST)) if (typeof v === "number" && Number.isFinite(v) && v !== 0) out.standing[k] = Math.min(STANDING_MOST, Math.max(-STANDING_MOST, v));
  return out;
}

export interface SurvivorsContext {
  world: ServerWorld;
  game: GameServer;
  records: Records;
  items: Items;
}

/** The survivors in the world as Cast reaches them, by name. */
export class RecordSurvivors implements CastSurvivors {
  private readonly ctx: SurvivorsContext;
  /** The team pins, once the host has made them. */
  pins: Pins | null = null;

  constructor(ctx: SurvivorsContext) {
    this.ctx = ctx;
  }

  private client(name: string): Client | null {
    for (const c of this.ctx.game.clients) if (c?.active && !c.closed && c.name === name) return c;
    return null;
  }

  /** The record of the survivor in the world by that name, or null. */
  rec(name: string): EntityRecord | null {
    const c = this.client(name);
    return (c && this.ctx.records.byPid.get(c.pid)) || null;
  }

  memory(name: string): CastMemory | null {
    return this.rec(name)?.own(CAST_MEMORY) ?? null;
  }

  changed(name: string): void {
    const rec = this.rec(name);
    if (rec) this.ctx.records.dirty.add(rec.pid);
  }

  count(name: string, item: string): number {
    const rec = this.rec(name), id = this.ctx.world.reg.index.get(item);
    return rec && id !== undefined ? this.ctx.items.inv(rec).total(id) : 0;
  }

  give(name: string, item: string, n: number): number {
    const rec = this.rec(name), id = this.ctx.world.reg.index.get(item);
    return rec && id !== undefined ? this.ctx.items.mint(rec, id, n, 0, 0, -1, "cast") : 0;
  }

  take(name: string, item: string, n: number): boolean {
    const rec = this.rec(name), id = this.ctx.world.reg.index.get(item);
    return !!rec && id !== undefined && this.ctx.items.burnItem(rec, id, n);
  }

  trade(name: string, cost: Readonly<Record<string, number>>, gives: Readonly<Record<string, number>>): string {
    const rec = this.rec(name), { items, world } = this.ctx;
    if (!rec || rec.dead) return "gone";
    const inv = items.inv(rec), id = (item: string) => world.reg.index.get(item) ?? -1;
    for (const [item, n] of Object.entries(cost)) if (id(item) < 0 || inv.total(id(item)) < n) return `short:${item}`;
    // Room is judged before anything is paid, so a stack paid away does not count as room.
    for (const [item, n] of Object.entries(gives)) if (id(item) < 0 || inv.room(id(item), 0, items.table) < n) return "full";
    for (const [item, n] of Object.entries(cost)) items.burnItem(rec, id(item), n);
    for (const [item, n] of Object.entries(gives)) items.mint(rec, id(item), n, 0, 0, -1, "cast");
    return "";
  }

  pin(name: string, x: number, z: number, label: string): void {
    const rec = this.rec(name);
    if (!rec) return;
    // A survivor in no tribe has no pins: it is told instead.
    if (this.pins && rec.team !== 0) this.pins.place(rec.team, rec.pid, x, z, PIN_MEET, true, label);
    else this.notice(name, label);
  }

  notice(name: string, text: string): void {
    const c = this.client(name);
    if (c) this.ctx.game.sendText(c, TEXT_NOTICE, text);
  }
}
