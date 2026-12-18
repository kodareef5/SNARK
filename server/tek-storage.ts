import { TICK_RATE } from "../shared/coords.ts";
import { OWN_TEK_STORAGE, SESSION_ALIVE } from "../shared/net/protocol.ts";
import { TEK_STORAGE_LIMIT, writeTekStorage, type TekStorageSummary } from "../shared/net/tek-storage.ts";
import type { Inventory } from "../shared/sim/items.ts";
import { Found } from "../shared/world/structures.ts";
import type { Fixtures } from "./fixtures.ts";
import type { Client, GameServer } from "./game.ts";
import type { Items } from "./items.ts";
import type { SightFeed } from "./sight-feed.ts";

const RANGE = 12;
const EVERY = Math.round(TICK_RATE / 4);
type Rows = Map<number, TekStorageSummary>;

interface Seen {
  open: number;
  rows: Rows;
}

interface Cached {
  version: number;
  expiry: number;
  row: TekStorageSummary;
}

function same(a: TekStorageSummary | undefined, b: TekStorageSummary): boolean {
  return a === b || (a !== undefined && a.kind === b.kind && a.slots === b.slots && a.used === b.used
    && a.kinds === b.kinds && a.item === b.item && a.total === b.total);
}

/** The client sees the readouts on the nearest stores it can use. */
export function addTekStorage(game: GameServer, fixtures: Fixtures, items: Items, sight: SightFeed): void {
  const { world } = game, { structs, claims, ents } = world;
  const vault = world.reg.index.get("core:tek_vault") ?? -1;
  const dedicated = world.reg.index.get("core:tek_dedicated_storage") ?? -1;
  const cache = new WeakMap<Inventory, Cached>();
  const empty: Rows = new Map();
  const kinds = new Set<number>();

  function summary(ref: number): TekStorageSummary {
    const kind = structs.chunks[ref >>> 16]!.kind[ref & 65535]!;
    const box = fixtures.find(ref);
    if (!box?.inv || box.kind !== kind) {
      // Reading the screen must not allocate a fixture or its empty inventory.
      const slots = world.reg.structSlots[kind]!;
      if (empty.get(kind)?.slots !== slots) empty.set(kind, { kind, slots, used: 0, kinds: 0, item: 0, total: 0 });
      return empty.get(kind)!;
    }
    const cached = cache.get(box.inv);
    if (cached && cached.version === box.inv.version && cached.expiry > world.tick) return cached.row;
    const inv = items.inv(box);
    let used = 0, item = 0, total = 0, expiry = Infinity;
    kinds.clear();
    for (let i = 0; i < inv.cap; i++) {
      const id = inv.item[i]!;
      if (!id) continue;
      used++;
      kinds.add(id);
      if (kind === dedicated) {
        item = id;
        total += inv.count[i]!;
      }
      if (inv.spoilAt[i]) expiry = Math.min(expiry, inv.spoilAt[i]!);
    }
    const row = { kind, slots: inv.cap, used, kinds: kinds.size, item, total };
    cache.set(inv, { version: inv.version, expiry, row });
    return row;
  }

  function priority(c: Client, team: number, ref: number): number {
    const chunk = ref >>> 16, slot = ref & 65535, t = structs.chunks[chunk];
    if (!t || (t.kind[slot] !== vault && t.kind[slot] !== dedicated)) return Infinity;
    if (!c.known[chunk] || c.known[chunk]! < t.mod[slot]! || c.claimed.includes(chunk)) return Infinity;
    const dx = ents.x[c.ent]! - t.x[slot]!, dy = ents.y[c.ent]! - t.y[slot]!, dz = ents.z[c.ent]! - t.z[slot]!;
    let d = dx * dx + dy * dy + dz * dz;
    if (d > RANGE * RANGE) return Infinity;
    // OWN_OPEN rechecks a PIN on every tick. Closing that inventory also closes its readout.
    if (c.open && fixtures.find(ref)?.pid === c.open) d = -1;
    else if (!world.trust.sameTribe(team, t.owner[slot]!) && fixtures.locked(ref)) return Infinity;
    if (sight.withhold(c, chunk, slot)) return Infinity;
    return d;
  }

  const found = new Found();
  const nearest = new Uint32Array(TEK_STORAGE_LIMIT), distance = new Float64Array(TEK_STORAGE_LIMIT);
  let count = 0;
  function consider(ref: number, d: number): void {
    if (d === Infinity) return;
    let i = count;
    while (i > 0 && (distance[i - 1]! > d || (distance[i - 1] === d && nearest[i - 1]! > ref))) i--;
    if (i >= TEK_STORAGE_LIMIT) return;
    if (count < TEK_STORAGE_LIMIT) count++;
    if (i < count - 1) {
      nearest.copyWithin(i + 1, i, count - 1);
      distance.copyWithin(i + 1, i, count - 1);
    }
    nearest[i] = ref;
    distance[i] = d;
  }

  const changed: Rows = new Map(), removed: number[] = [];
  game.own.group(OWN_TEK_STORAGE, (c, survivor) => {
    const prev = c.sent[OWN_TEK_STORAGE] as Seen | undefined;
    const present = (claims.byKind[vault] || claims.byKind[dedicated]) && c.state === SESSION_ALIVE
      && c.ent >= 0 && !survivor.out && !c.apart && !game.eyes.away(c);
    if (!present && !prev) return;
    const seen = prev ?? { open: 0, rows: new Map<number, TekStorageSummary>() };
    count = 0;
    // Discover on a staggered clock. Check access and inventory versions every tick.
    const discover = present && (!prev || seen.open !== c.open || (world.tick + c.id) % EVERY === 0);
    if (discover) {
      const x = ents.x[c.ent]!, y = ents.y[c.ent]!, z = ents.z[c.ent]!;
      const n = structs.query(x - RANGE, z - RANGE, x + RANGE, z + RANGE, found, y - RANGE, y + RANGE);
      for (let i = 0; i < n; i++) {
        const ref = found.refs[i]!;
        consider(ref, priority(c, survivor.team, ref));
      }
    }
    seen.open = c.open;
    c.sent[OWN_TEK_STORAGE] = present ? seen : undefined;
    if (!count && !seen.rows.size) return;
    changed.clear();
    removed.length = 0;
    for (const ref of seen.rows.keys()) {
      if (discover) {
        const i = nearest.indexOf(ref);
        if (i >= 0 && i < count) continue;
      } else if (present && priority(c, survivor.team, ref) !== Infinity) {
        nearest[count++] = ref;
        continue;
      }
      removed.push(ref);
      seen.rows.delete(ref);
    }
    for (let i = 0; i < count; i++) {
      const ref = nearest[i]!, row = summary(ref);
      if (same(seen.rows.get(ref), row)) continue;
      changed.set(ref, row);
      seen.rows.set(ref, row);
    }
    if (!changed.size && !removed.length) return;
    writeTekStorage(game.beginOwn(OWN_TEK_STORAGE), removed, changed);
    game.endOwn(c);
  });
}
