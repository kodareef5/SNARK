// What the character believes: the last of each channel, things remembered by id with when they were seen, and what
// it has been told. A belief is not the game's truth. A thing out of sight is remembered, not known, and every read
// can ask how old it is.

import type { Layout } from "./layout.ts";
import { NavMap } from "./nav.ts";
import type { EmoteSpec, Assists, Building, ChatLine, EntitiesChannel, Entity, FocusChannel, GameEvent, InventoryChannel, MapMark, MapPlace, MapReference, Observation, SelfChannel, Slot, TerrainChannel, Vec3 } from "./protocol.ts";

export interface Remembered extends Entity {
  /** The game clock (ms) when it was last seen, and its position then. */
  seen: number;
}

export interface Heard {
  t: number;
  kind: string;
  what?: string;
  /** The bearing it was heard on, made a world yaw from the character's facing then. */
  yaw: number;
  loudness: number;
}

/** Distance under which anything there is perceived, whatever way the character faces. */
const NEAR_SURE = 10;

export class Belief {
  self: SelfChannel | null = null;
  selfAt = -Infinity;
  inventory: InventoryChannel | null = null;
  inventoryAt = -Infinity;
  /** Counts inventory observations, to tell one that came after a moment from one at the same game time. */
  inventorySeq = 0;
  focus: FocusChannel = { target: null };
  focusAt = -Infinity;
  /** Time of the last map observation. -Infinity if the game has no map. */
  mapAt = -Infinity;
  /** Time of the last entities observation. */
  entitiesAt = -Infinity;
  terrain: TerrainChannel | null = null;
  /** The ground as the character knows it, for finding ways: the map screen, overwritten by what it has seen. */
  readonly nav = new NavMap();
  levelStats: string[] = [];
  /** The game's build helper, if it has one: its grid, reach, pace and the pieces of each tier. */
  building: Building | null = null;
  /** What is in each container the character has had open, as it last saw it. */
  readonly stores = new Map<string, { slots: Slot[]; capacity: number; name?: string; t: number }>();
  /** Pieces of its bases it was told are damaged, and not yet repaired. */
  readonly damaged = new Map<string, { base: string; form: string; pos: Vec3; health: number; t: number }>();
  /** Events ever heard (the list keeps the last 200): what a reader that has seen so many has still to see. */
  eventCount = 0;
  /** The game's emotes (capabilities.emotes), or null where it has none. */
  emotes: EmoteSpec[] | null = null;
  /** Layouts captured from bases standing (game_do capture), to build again by name. */
  readonly layouts: Record<string, Layout> = {};
  /** The game's assists, if it has them, and their limits. */
  assists: Assists | null = null;
  readonly things = new Map<string, Remembered>();
  /** The named places the map shows (obelisks, landmarks), as last read from it. */
  places: MapPlace[] = [];
  /** The team's marks on the map, where its mates are and when that was told, and how players name places. */
  marks: MapMark[] = [];
  mates: [number, number][] = [];
  matesAt = -Infinity;
  reference: MapReference | null = null;
  /** Whose word the character follows (the runtime's owners), and the ids they have been seen by. */
  owners: string[] = [];
  readonly ownerIds = new Set<string>();
  readonly chat: { t: number; from: string; from_id?: string; text: string; channel: string; voice?: ChatLine["voice"]; read: boolean }[] = [];
  readonly heard: Heard[] = [];
  readonly events: GameEvent[] = [];
  /** Where hostile things were last seen, kept after they are out of sight: a place to keep away from. */
  readonly dangers = new Map<string, { type: string; pos: Vec3; t: number }>();
  /** The last time the whole way round was looked at (a scan), for skills that need a fresh view. */
  scannedAt = -Infinity;
  now = 0;

  observe(o: Observation): void {
    this.now = Math.max(this.now, o.t);
    const c = o.channels;
    if (c.self) (this.self = c.self), (this.selfAt = o.t);
    if (c.inventory) {
      (this.inventory = c.inventory), (this.inventoryAt = o.t), this.inventorySeq++;
      const open = c.inventory.open;
      if (open) this.stores.set(open.id, { slots: open.slots, capacity: open.capacity, ...(open.name ? { name: open.name } : {}), t: o.t });
    }
    if (c.focus) (this.focus = c.focus), (this.focusAt = o.t);
    if (c.terrain) (this.terrain = c.terrain), this.nav.fromTerrain(c.terrain);
    if (c.map) {
      this.mapAt = o.t;
      this.nav.fromMap(c.map);
      if (c.map.places) this.places = c.map.places;
      if (c.map.marks) this.marks = c.map.marks;
      if (c.map.mates) (this.mates = c.map.mates), (this.matesAt = o.t);
      if (c.map.reference) this.reference = c.map.reference;
    }
    if (c.entities) this.see(c.entities, o.t), (this.entitiesAt = o.t);
    if (c.chat) for (const l of c.chat.lines) if (!this.chat.some((x) => x.t === l.t && x.text === l.text)) this.chat.push({ t: l.t, from: l.from, ...(l.from_id ? { from_id: l.from_id } : {}), text: l.text, channel: l.channel, ...(l.voice ? { voice: l.voice } : {}), read: false });
  }

  /**
   * Where an owner is: seen, by name; or, out of sight but in the character's team, the mate the map shows nearest where
   * they were last seen (the one mate, when they are the team's only other member about). Null when it cannot tell.
   */
  owner(): { name: string; pos: Vec3; id?: string; seen: boolean } | null {
    const names = this.owners.map((o) => o.toLowerCase());
    let last: Remembered | null = null;
    for (const t of this.things.values()) {
      if (t.kind !== "player" || !t.name || !names.includes(t.name.toLowerCase())) continue;
      this.ownerIds.add(t.id);
      if (this.age(t.seen) < 3000) return { name: t.name, pos: t.pos, id: t.id, seen: true };
      if (!last || t.seen > last.seen) last = t;
    }
    const team = this.self?.team;
    const me = this.self?.name.toLowerCase();
    const member = team?.members.find((m) => m.online && m.name.toLowerCase() !== me && names.includes(m.name.toLowerCase()));
    if (!member || this.mates.length === 0 || this.age(this.matesAt) > 15_000) return last ? { name: last.name!, pos: last.pos, id: last.id, seen: false } : null;
    const others = team!.members.filter((m) => m.online && m.name.toLowerCase() !== me).length;
    if (others > 1 && !last) return null;
    const from = last?.pos ?? this.pos;
    const m = this.mates.reduce((a, b) => (Math.hypot(b[0] - from[0], b[1] - from[2]) < Math.hypot(a[0] - from[0], a[1] - from[2]) ? b : a));
    return { name: member.name, pos: [m[0], 0, m[1]], seen: false };
  }

  /** A place named as the game's players name one on its map (map.reference), as a position, or null. */
  fromMapRef(first: number, second: number): Vec3 | null {
    const r = this.reference;
    if (!r || !Number.isFinite(first) || !Number.isFinite(second)) return null;
    const along = (axis: string, n: number): [number, number] => (axis === "south" ? [0, n] : axis === "north" ? [0, -n] : axis === "east" ? [n, 0] : [-n, 0]);
    const [x1, z1] = along(r.axes[0], first * r.unit), [x2, z2] = along(r.axes[1], second * r.unit);
    return [r.origin[0] + x1 + x2, 0, r.origin[1] + z1 + z2];
  }

  private see(e: EntitiesChannel, t: number): void {
    const present = new Set<string>();
    for (const item of e.items) {
      present.add(item.id);
      this.things.set(item.id, { ...item, seen: t });
      if (item.disposition === "hostile") this.dangers.set(item.id, { type: item.type, pos: item.pos, t });
    }
    // What should have been in this view and was not is gone. Senses reach all round: anything near is sure to be
    // seen, and farther, anything with a clear line to it on the ground as known (a thing behind a wall stays
    // remembered), nearer than the farthest thing the view listed.
    if (!this.self) return;
    const farthest = e.more > 0 ? Math.max(0, ...e.items.map((i) => i.distance)) : Infinity;
    for (const [id, r] of this.things) {
      if (present.has(id)) continue;
      const d = this.distance(r.pos);
      if (d <= NEAR_SURE || (d < Math.min(farthest, 50) && this.nav.clearLine(this.pos, r.pos))) this.things.delete(id);
    }
  }

  event(e: GameEvent): void {
    this.now = Math.max(this.now, e.t);
    this.eventCount++;
    this.events.push(e);
    if (this.events.length > 200) this.events.shift();
    if (e.kind === "heard" && this.self) {
      this.heard.push({ t: e.t, kind: String(e.data.kind), ...(e.data.what ? { what: String(e.data.what) } : {}), yaw: this.self.yaw + Number(e.data.bearing), loudness: Number(e.data.loudness) });
      if (this.heard.length > 50) this.heard.shift();
    }
    if (e.kind === "damaged" && typeof e.data.id === "string") this.damaged.set(e.data.id, { base: String(e.data.base), form: String(e.data.form), pos: e.data.pos as Vec3, health: Number(e.data.health), t: e.t });
    if (e.kind === "repaired" && typeof e.data.id === "string") this.damaged.delete(e.data.id);
    // A game that says a thing is gone (used up, dead) is believed at once.
    if (e.kind === "notice" && typeof e.data.id === "string" && /used up|dead|destroyed/.test(String(e.data.text))) {
      this.things.delete(e.data.id);
      this.dangers.delete(e.data.id);
    }
  }

  // --- Reading ----------------------------------------------------------------------------------------------------

  get pos(): Vec3 {
    return this.self?.pos ?? [0, 0, 0];
  }

  distance(p: Vec3): number {
    const s = this.pos;
    return Math.hypot(p[0] - s[0], p[2] - s[2]);
  }

  /** The world yaw from the character to a point: 0 north, clockwise from above. */
  yawTo(p: Vec3): number {
    const s = this.pos;
    return Math.atan2(p[0] - s[0], -(p[2] - s[2]));
  }

  bearingTo(p: Vec3): number {
    return wrap(this.yawTo(p) - (this.self?.yaw ?? 0));
  }

  age(seen: number): number {
    return this.now - seen;
  }

  /** Remembered things, nearest first. */
  find(test: (r: Remembered) => boolean): Remembered[] {
    return [...this.things.values()].filter(test).sort((a, b) => this.distance(a.pos) - this.distance(b.pos));
  }

  count(item: string): number {
    return (this.inventory?.slots ?? []).filter((s) => s.item === item).reduce((n, s) => n + s.count, 0);
  }

  /** Item weights seen in the bag or an open box, each one's. Kept after the item is gone. */
  readonly weights = new Map<string, number>();

  /** The weight of one of an item, if seen. */
  unitWeight(item: string): number | undefined {
    for (const s of [...(this.inventory?.slots ?? []), ...(this.inventory?.open?.slots ?? [])]) if (typeof s.weight === "number") this.weights.set(s.item, s.weight);
    return this.weights.get(item);
  }

  slotOf(item: string): number | null {
    const s = this.inventory?.slots.find((x) => x.item === item);
    return s ? s.slot : null;
  }

  weightFraction(): number {
    const w = this.self?.vitals.weight;
    return w ? w[0] / w[1] : 0;
  }

  vital(name: string): number {
    const v = this.self?.vitals[name];
    return v ? v[0] / v[1] : 1;
  }

  /** The remembered danger nearest a point, seen within `maxAge` ms: how far it was from the point, and how long ago. */
  dangerNear(p: Vec3, maxAge = 90000): { id: string; type: string; distance: number; age: number } | null {
    let best: { id: string; type: string; distance: number; age: number } | null = null;
    for (const [id, d] of this.dangers) {
      if (this.now - d.t > maxAge) continue;
      const distance = Math.hypot(d.pos[0] - p[0], d.pos[2] - p[2]);
      if (!best || distance < best.distance) best = { id, type: d.type, distance, age: this.now - d.t };
    }
    return best;
  }

  /** Events since a time, of some kinds. */
  since(t: number, ...kinds: string[]): GameEvent[] {
    return this.events.filter((e) => e.t > t && (kinds.length === 0 || kinds.includes(e.kind)));
  }
}

const COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];

/** A world yaw as a compass word: 0 north, clockwise. */
export function compass(yaw: number): string {
  return COMPASS[((Math.round(yaw / (Math.PI / 4)) % 8) + 8) % 8]!;
}

/** A bearing from the character's facing as a word. */
export function side(bearing: number): string {
  const a = Math.abs(bearing);
  return a < 0.5 ? "ahead" : a > 2.6 ? "behind" : bearing > 0 ? "right" : "left";
}

export function wrap(a: number): number {
  let r = a % (2 * Math.PI);
  if (r <= -Math.PI) r += 2 * Math.PI;
  if (r > Math.PI) r -= 2 * Math.PI;
  return r;
}
