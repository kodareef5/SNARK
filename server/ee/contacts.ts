import { moved } from "../saved.ts";
import { memory, point, whole } from "./memory.ts";
import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { F_ALIVE, F_HELD, F_PLAYER, F_PROP } from "../../shared/sim/entities.ts";
import { MF_DOWN, MF_OUT } from "../../shared/sim/character.ts";
import type { Client } from "../game.ts";
import type { EntityRecord } from "../records.ts";
import type { DangerContext } from "./mind/danger.ts";
import { preference } from "./guide.ts";

// Entries are populated from a player's own instructions or a witnessed encounter.

export interface Contact {
  map: number;
  pid: number;
  name?: string;
  standing: "trust" | "avoid" | "watching" | "hostile";
  x: number;
  z: number;
  seen: number;
  until: number;
}
export const contacts = memory<Contact>("contacts", 8192, 48, c => point(c) && whole(c.map) && whole(c.pid) && c.pid > 0 && (c.name === undefined || typeof c.name === "string" && c.name.length <= 36) &&
  ["trust", "avoid", "watching", "hostile"].includes(c.standing) && whole(c.seen) && whole(c.until),
  (c, d) => { c.seen = moved(c.seen, d); c.until = moved(c.until, d); });

// Ordinary encounters are short-lived. Only an explicit choice, persistent following or a witnessed
// incident earns an entry in the save. Coordinates are the last observation, never a live tracker.

interface Sighting {
  pid: number;
  name: string;
  x: number;
  z: number;
  seen: number;
  since: number;
  startX: number;
  startZ: number;
  fromX: number;
  fromZ: number;
  close: boolean;
}
type Place = { x: number; z: number };
const SIGHT = 96, LINGER = 30 * TICK_RATE, RECENT = 5 * 60 * TICK_RATE;
const range = (row: Contact) => row.standing === "watching" ? 60 : 150;
const current = (row: Contact, map: number, tick: number) => row.map === map && (!row.until || tick < row.until);
export function places(me: EntityRecord, map: number, tick: number): (Place & { radius: number })[] {
  if (!contacts.list(me).length) return [];
  const pass = preference(me, map).visitors === "pass";
  return contacts.list(me).filter(row => current(row, map, tick) && row.standing !== "trust" && (!pass || row.standing !== "watching") &&
    tick - row.seen <= (row.standing === "avoid" ? RECENT : 3 * 3600 * TICK_RATE))
    .map(row => ({ x: row.x, z: row.z, radius: range(row) }));
}

export class Neighbours {
  private readonly recent = new WeakMap<Client, Map<number, Sighting>>();
  private readonly last = new WeakMap<Client, number>();
  private readonly ctx: DangerContext;
  constructor(ctx: DangerContext) { this.ctx = ctx; }

  private put(me: EntityRecord, row: Contact): boolean {
    const { records, world } = this.ctx;
    const rows = contacts.list(me).filter(r => !(r.map === row.map && r.pid === row.pid) && (!r.until || r.until > world.tick));
    rows.unshift(row);
    while (!contacts.replace(me, rows)) {
      const n = rows.findLastIndex((r, i) => i > 0 && r.until > 0);
      if (n < 0) return false;
      rows.splice(n, 1);
    }
    records.dirty.add(me.pid);
    return true;
  }

  private sees(c: Client, e: number): boolean {
    const { world: { ents, trust }, behavior, visible } = this.ctx, body = c.ent;
    if (body < 0 || body === e || (ents.flags[e]! & (F_ALIVE | F_PLAYER | F_HELD | F_PROP)) !== (F_ALIVE | F_PLAYER)
      || (ents.mflags[e]! & (MF_DOWN | MF_OUT))) return false;
    const a = ents.team[body]!, b = ents.team[e]!;
    return !trust.sameTribe(a, b) && !trust.alliances.allied(a, b) &&
      Math.hypot(ents.x[e]! - ents.x[body]!, ents.y[e]! - ents.y[body]!, ents.z[e]! - ents.z[body]!) <= SIGHT &&
      visible(c, e) && behavior.sees(body, e);
  }

  hurt(c: Client, e: number): boolean {
    const { records, world: { ents, mapHash, tick } } = this.ctx, me = records.byPid.get(c.pid);
    if (!me || !this.sees(c, e)) return false;
    const pid = ents.pid[e]!;
    return this.put(me, { map: mapHash, pid, name: records.byPid.get(pid)?.name.slice(0, 36), x: ents.x[e]!, z: ents.z[e]!,
      standing: "hostile", seen: tick, until: tick + 3 * 3600 * TICK_RATE });
  }

  look(c: Client): Contact | undefined {
    const { records, world: { ents, dims, mapHash, tick } } = this.ctx;
    const me = records.byPid.get(c.pid);
    if (!me || c.ent < 0 || tick < (this.last.get(c) ?? -Infinity) + TICK_RATE) return;
    this.last.set(c, tick);
    const seen = this.recent.get(c) ?? new Map<number, Sighting>();
    this.recent.set(c, seen);
    for (const [pid, r] of seen) if (tick - r.seen > RECENT) seen.delete(pid);
    const x = ents.x[c.ent]!, z = ents.z[c.ent]!;
    const lo = (v: number) => Math.max(0, Math.floor((v - SIGHT) / CHUNK_SIZE));
    const hi = (v: number, size: number) => Math.min(size - 1, Math.floor((v + SIGHT) / CHUNK_SIZE));
    for (let j = lo(z); j <= hi(z, dims.chunksZ); j++) for (let i = lo(x); i <= hi(x, dims.chunksX); i++) {
      for (let e = ents.chunkHead[j * dims.chunksX + i]!; e >= 0; e = ents.next[e]!) {
        if (!(ents.flags[e]! & F_PLAYER) || !this.sees(c, e)) continue;
        const pid = ents.pid[e]!, px = ents.x[e]!, pz = ents.z[e]!, next = Math.hypot(px - x, pz - z) < 32;
        const name = records.byPid.get(pid)?.name.slice(0, 36) ?? "Visitor";
        let row = seen.get(pid);
        if (!row || tick - row.seen > 2 * TICK_RATE || row.close !== next) {
          row = { pid, name, x: px, z: pz, seen: tick, since: tick, startX: px, startZ: pz, fromX: x, fromZ: z, close: next };
          if (seen.size >= 64) seen.delete(seen.keys().next().value!);
          seen.set(pid, row);
        }
        row.seen = tick;
        row.x = px;
        row.z = pz;
        const known = contacts.list(me).find(r => r.pid === pid && current(r, mapHash, tick));
        if (known?.standing === "trust" ||
            (!known || known.standing === "watching") && preference(me, mapHash).visitors === "pass") continue;
        if (known) {
          if (tick - known.seen >= 5 * TICK_RATE && Math.hypot(px - known.x, pz - known.z) > 10)
            this.put(me, { ...known, name, x: px, z: pz, seen: tick });
          return { ...known, x: px, z: pz };
        }
        const dx = x - row.fromX, dz = z - row.fromZ;
        const followed = tick - row.since >= 12 * TICK_RATE && Math.hypot(dx, dz) > 45 &&
          Math.hypot(dx - (px - row.startX), dz - (pz - row.startZ)) < 18;
        if (!next || !followed && tick - row.since < LINGER) continue;
        const watching: Contact = { map: mapHash, pid, name, x: px, z: pz, standing: "watching", seen: tick, until: tick + RECENT };
        if (this.put(me, watching)) return watching;
      }
    }
  }

  order(c: Client, me: EntityRecord, mode: string, who: string): string {
    const { world: { mapHash, tick }, records } = this.ctx;
    this.look(c);
    const list = contacts.list(me).filter(r => current(r, mapHash, tick));
    const rows = new Map<number, Place & { pid: number; name: string; seen: number; standing: string }>(list.map(r => [r.pid, { ...r, name: r.name ?? "Visitor" }]));
    for (const [pid, s] of this.recent.get(c) ?? []) if (tick - s.seen <= RECENT && !rows.has(pid))
      rows.set(pid, { ...s, standing: "passing" });
    const people = [...rows.values()];
    if (mode === "contacts") return people.map((p, i) => "#" + (i + 1) + " " + p.name + " · " + p.standing).join(" / ") || "No recent visitors";
    const match = people.filter((r, i) => who === "#" + (i + 1) || r.name.toLowerCase() === who);
    if (match.length !== 1) return "Choose one person from ee contacts";
    const p = match[0]!;
    if (mode === "neutral") {
      if (!contacts.replace(me, contacts.list(me).filter(r => r.map !== mapHash || r.pid !== p.pid))) return "Contact list full";
      this.recent.get(c)?.delete(p.pid);
      records.dirty.add(me.pid);
      return "Cleared instructions for " + p.name;
    }
    if (!this.put(me, { map: mapHash, pid: p.pid, name: p.name, x: p.x, z: p.z, seen: p.seen,
      standing: mode === "trust" ? "trust" : "avoid", until: 0 })) return "Contact list full";
    return (mode === "trust" ? "Trusting " : "Keeping away from ") + p.name;
  }
}