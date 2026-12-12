// What each session may be sent of other tribes' bases: a piece in a closed room goes to a stranger only once they can
// see into that room (server/sight.ts); until then its rows are owed, and the room's slots are sent when it comes into
// sight. What a session was sent stays with it: a room it saw and that shut again keeps what it held then, and what
// changes inside while it cannot see is owed. Members, allies and admins are sent the whole base. A session whose eye is
// away from its body (server/remote-eye.ts) is sent no closed room of a stranger's base, and nothing its body saw is used.
// An eye looking down also sees into a room through a hole in its roof, and is not sent a stranger's furnishing (a box, a
// bed, a turret) with anything built over it.

import type { Trust } from "./trust.ts";
import type { Registry } from "../shared/content/registry.ts";
import { chunkAt, type MapDims } from "../shared/coords.ts";
import { SentView } from "../shared/net/view.ts";
import type { EntityStore } from "../shared/sim/entities.ts";
import { STRUCT_UNITS } from "../shared/coords.ts";
import type { CollisionWorld } from "../shared/world/collide.ts";
import type { BaseRegions } from "../shared/world/lattice/regions.ts";
import type { StructureStore } from "../shared/world/structures.ts";
import { inBase, type BaseRooms } from "./base-rooms.ts";
import type { Client } from "./game.ts";
import { SIGHT_REACH, Sight, sightStats, type Eye } from "./sight.ts";

/**
 * Metres an eye moves before what it sees is asked again; how many bases' sight a session asks again a tick at most;
 * and the lines all sessions together draw a tick at most. Past them a session keeps its last answer a tick or two.
 */
export const SIGHT_MOVE = 2;
export const SIGHT_BASES = 24;
export const SIGHT_LINES = 256;
/** Metres over a body its eyes stand: its own, and a camera's over its shoulder, which sees over what the eye does not. */
const EYE_UP = 1.6;
const CAMERA_UP = 3.5;
/** Ticks between an eye looking down asking again of what it is owed near pieces that changed shape, and how far back a change counts. */
const SKY_RECHECK = 15;
const SKY_SHAPED = 45;
/** Metres over a furnishing's top the sky is asked from: clear of its own top. */
const OVER_TOP = 0.05;

interface Seen {
  pose: number;
  version: number;
  x: number;
  y: number;
  z: number;
  rooms: Uint8Array;
}

/** `a` as long as `n`, the rest unseen: a base flooded again has more rooms than an answer of before. */
function grownTo(a: Uint8Array, n: number): Uint8Array {
  const b = new Uint8Array(n);
  b.set(a.subarray(0, Math.min(a.length, n)));
  return b;
}

/** A session's sight: what it sees into each base near it, and the rows it is owed by chunk. */
interface Watch {
  readonly bases: Map<number, Seen>;
  readonly owed: Map<number, Set<number>>;
  /** A bit per built slot. Only rows actually sent to a stranger may be withdrawn. */
  readonly shown: Map<number, Uint32Array>;
  /** A parked chunk takes no part in sight until the server accepts its version. */
  readonly parked: Map<number, { shown: Uint32Array | undefined; owed: Set<number> | undefined }>;
  readonly check: Set<number>;
  version: number;
  /** Chunks with owed rows it may now be sent. */
  readonly reveal: Set<number>;
  /** Its eye was away when last synced: what it was owed then is looked at again once its eye is home. */
  away: boolean;
  /** The tick an eye looking down last asked again of what it is owed. */
  skyAt: number;
}

/** Whether a floor of base `b` could reach a chunk of `owed`. */
function holdsAny(rooms: BaseRooms, b: BaseRegions, owed: Map<number, Set<number>>): boolean {
  for (const chunk of owed.keys()) if (rooms.reaches(b, chunk)) return true;
  return false;
}

export class SightFeed {
  private readonly structs: StructureStore;
  private readonly rooms: BaseRooms;
  private readonly sight: Sight;
  private readonly teamOf: (c: Client) => number;
  private readonly trust: Trust;
  // A reconnect can keep the survivor and the Client, but starts with an empty store.
  private readonly watches = new WeakMap<Client["conn"], Watch>();
  private readonly where = inBase();
  private readonly eyes: Eye[] = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }];
  /** Last tick's work, for the bench. */
  readonly stats = { asked: 0, withheld: 0, revealed: 0, hiddenBodies: 0 };
  private readonly ents: EntityStore;
  private readonly dims: MapDims;
  /** Per entity in some view this tick: the base gid it stands in a room of and the room, or 0 for none. */
  private readonly bodyIn = new Map<number, number>();
  private bodyTick = -1;
  private readonly masked = new SentView();
  private readonly tick: () => number;
  private linesTick = -1;
  private linesFrom = 0;
  /** Whether a session's eye is away from its body; the host sets it from the eye registry. */
  away: (c: Client) => boolean = () => false;
  /** Whether a session's eye away looks straight down (EyeSource.sky); the host sets it. */
  fromSky: (c: Client) => boolean = () => false;
  /** Whether something built or the ground stands over (x, y, z) (SkySight.skyOpenAt); the host sets it. */
  covered: (x: number, y: number, z: number) => boolean = () => false;
  /** Per chunk, the tick its pieces last changed shape. */
  private readonly shapedAt: Uint32Array;
  private readonly halfY: ArrayLike<number>;

  constructor(world: CollisionWorld & { readonly structs: StructureStore; readonly reg: Registry; readonly ents: EntityStore; readonly dims: MapDims; readonly trust: Trust }, rooms: BaseRooms, teamOf: (c: Client) => number) {
    this.structs = world.structs;
    this.structs.onFrameMoved.on(() => this.bodyIn.clear());
    this.shapedAt = new Uint32Array(world.dims.chunksX * world.dims.chunksZ);
    this.halfY = world.reg.halfY;
    this.structs.onShape.push((chunk) => void (this.shapedAt[chunk] = (world as unknown as { tick: number }).tick));
    this.tick = () => (world as unknown as { tick: number }).tick;
    this.ents = world.ents;
    this.dims = world.dims;
    this.rooms = rooms;
    this.teamOf = teamOf;
    this.trust = world.trust;
    const forms = world.reg.forms;
    // A line sees through a door's leaf, open or shut: a shut one's portal is never looked through.
    this.sight = new Sight(world, (ref) => {
      const t = this.structs.chunks[Math.floor(ref / 65536)];
      return !!t && forms?.def[t.kind[ref & 0xffff]!]?.layer === "leaf";
    });
  }

  private watch(c: Client): Watch {
    let w = this.watches.get(c.conn);
    if (!w) this.watches.set(c.conn, (w = {
      bases: new Map(), owed: new Map(), reveal: new Set(), away: false, skyAt: 0,
      shown: new Map(), parked: new Map(), check: new Set(), version: this.rooms.version,
    }));
    return w;
  }

  /** Whether `c` sees everything of a base its tribe `team` owns. */
  private trusts(c: Client, team: number): boolean {
    return (c.admin && !c.strangerSight) || this.trust.maySeeInside(this.teamOf(c), team);
  }

  /** Whether what `c` saw of `b` was asked where it stands now, of the base as it is. */
  private fresh(c: Client, b: BaseRegions, s: Seen | undefined): boolean {
    const body = c.body;
    return !!s && s.pose === b.frame.poseVersion && s.version === b.version && Math.hypot(body.x - s.x, body.y - s.y, body.z - s.z) < SIGHT_MOVE;
  }

  /** Whether the tick's lines are not yet all drawn. */
  private linesLeft(): boolean {
    const tick = this.tick();
    if (tick !== this.linesTick) {
      this.linesTick = tick;
      this.linesFrom = sightStats.lines;
    }
    return sightStats.lines - this.linesFrom < SIGHT_LINES;
  }

  /**
   * The rooms of `b` session `c` sees into. With `ask`, asked again where its eye moved or the base changed; without,
   * its last answer, of a base as it was flooded then, and asked only where it has none.
   */
  private seen(c: Client, b: BaseRegions, w: Watch, ask = false): Uint8Array {
    const body = c.body;
    let s = w.bases.get(b.frame.gid);
    // An answer of another flood numbers other rooms: it is asked again.
    if (s !== undefined && s.pose === b.frame.poseVersion && s.version === b.version && (!ask || this.fresh(c, b, s))) return s.rooms.length >= b.rooms ? s.rooms : grownTo(s.rooms, b.rooms);
    const [eye, camera] = this.eyes as [Eye, Eye];
    [eye.x, eye.y, eye.z] = [body.x, body.y + EYE_UP, body.z];
    [camera.x, camera.y, camera.z] = [body.x, body.y + CAMERA_UP, body.z];
    const was = s?.version === b.version ? s.rooms : null;
    const rooms = this.sight.rooms(eye, b, new Uint8Array(b.rooms), camera).subarray(0, b.rooms);
    this.stats.asked++;
    if (!s) w.bases.set(b.frame.gid, (s = { pose: 0, version: 0, x: 0, y: 0, z: 0, rooms }));
    s.pose = b.frame.poseVersion;
    [s.version, s.x, s.y, s.z, s.rooms] = [b.version, body.x, body.y, body.z, rooms];
    // A room come into sight, or a base flooded again, may free rows it is owed.
    if (!was || rooms.some((v, k) => v === 1 && was[k] !== 1)) for (const chunk of w.owed.keys()) if (this.rooms.reaches(b, chunk)) w.reveal.add(chunk);
    if (was?.some((v, k) => v === 1 && rooms[k] !== 1)) for (const chunk of w.shown.keys()) if (this.rooms.reaches(b, chunk)) w.check.add(chunk);
    return rooms;
  }

  /**
   * Whether the row of `slot` in `chunk` is not to be sent `c` now: a piece of another tribe's base in a room it does not
   * see, or, to an eye looking down, a furnishing of another tribe with something built over it.
   */
  withhold(c: Client, chunk: number, slot: number): boolean {
    const t = this.structs.chunks[chunk];
    if (!t || t.kind[slot] === 0 || this.trusts(c, t.owner[slot]!)) return false;
    const at = this.rooms.pieceIn(chunk * 65536 + slot, this.where);
    const away = this.away(c), sky = away && this.fromSky(c);
    if (at.base && at.rooms.length > 0 && !this.trusts(c, at.base.frame.team)) {
      if (!away) {
        const rooms = this.seen(c, at.base, this.watch(c), c.claimed.includes(chunk));
        for (const r of at.rooms) if (rooms[r] === 1) return false;
        return true;
      }
      if (!sky) return true;
      const open = at.base.openToSky();
      if (!at.rooms.some((r) => open[r] === 1)) return true;
    }
    return sky && this.furnishing(t, slot) && this.covered(t.x[slot]!, t.y[slot]! + this.halfY[t.kind[slot]!]! + OVER_TOP, t.z[slot]!);
  }

  /** Whether the piece in `slot` is set down freely by a tribe, as a box, a bed or a turret is: no key in a base, no map's. */
  private furnishing(t: { readonly owner: ArrayLike<number>; readonly fr: ArrayLike<number> | null; readonly mapped: number }, slot: number): boolean {
    return slot >= t.mapped && t.owner[slot] !== 0 && (t.fr?.[slot] ?? 0) === 0;
  }

  /**
   * The view as `c` may be sent it: a body (a survivor, a tame, a thing dropped) standing in a room of another tribe's
   * base that `c` does not see into is left out. Returns `cur` itself where none is.
   */
  view(c: Client, cur: SentView, tick: number): SentView {
    if (c.admin && !c.strangerSight) return cur;
    const team = this.teamOf(c);
    let k = 0;
    while (k < cur.count && !this.hidesBody(c, cur.id[k]!, tick, team)) k++;
    if (k === cur.count) return cur;
    const out = this.masked;
    out.count = 0;
    out.tick = cur.tick;
    for (let i = 0; i < cur.count; i++) {
      if (i >= k && this.hidesBody(c, cur.id[i]!, tick, team)) {
        this.stats.hiddenBodies++;
        continue;
      }
      out.copyFrom(cur, i);
      out.urgent[out.count - 1] = cur.urgent[i]!;
    }
    return out;
  }

  /** A body inside a hidden room gets neither a snapshot row nor distant lights. */
  hidesBody(c: Client, id: number, tick: number, team = this.teamOf(c)): boolean {
    const at = this.strangeRoom(c, id, tick, team);
    if (at === 0) return false;
    return !this.roomVisible(c, this.rooms.of(Math.floor(at / 65536))!, (at % 65536) - 1);
  }

  private roomVisible(c: Client, base: BaseRegions, room: number): boolean {
    if (this.away(c)) return this.fromSky(c) && base.openToSky()[room] === 1;
    return this.seen(c, base, this.watch(c))[room] === 1;
  }

  /** Locate an event point once for all recipients. Outdoors there is no room test. */
  pointView(x: number, y: number, z: number): ((c: Client) => boolean) | null {
    const { base, rooms } = this.rooms.pointIn(chunkAt(this.dims, x, z), x, y, z, this.where);
    const room = rooms[0];
    if (!base || room === undefined) return null;
    return c => this.trusts(c, base.frame.team) || this.roomVisible(c, base, room);
  }

  /**
   * Whether body `id` stands in a room of a base `c` does not trust, whatever `c` sees: the rule for an eye away. For an eye
   * looking down (`sky`), a room the sky looks into through its roof does not count.
   */
  inStrangeRoom(c: Client, id: number, tick: number, team = this.teamOf(c), sky = false): boolean {
    const at = this.strangeRoom(c, id, tick, team);
    return at !== 0 && (!sky || !this.skyOpen(at));
  }

  /** Whether the room `at` names (strangeRoom's answer) is one the sky looks into. */
  private skyOpen(at: number): boolean {
    return this.rooms.of(Math.floor(at / 65536))?.openToSky()[(at % 65536) - 1] === 1;
  }

  /** The base gid times 65536 plus the room and 1 that body `id` stands in, where `c` does not trust that base; else 0. */
  private strangeRoom(c: Client, id: number, tick: number, team: number): number {
    const ents = this.ents;
    if (id === c.ent || (c.admin && !c.strangerSight) || this.trust.maySeeInside(team, ents.team[id]!)) return 0;
    if (tick !== this.bodyTick) {
      this.bodyIn.clear();
      this.bodyTick = tick;
    }
    let at = this.bodyIn.get(id);
    if (at === undefined) {
      const x = ents.x[id]!, y = ents.y[id]!, z = ents.z[id]!;
      const where = this.rooms.pointIn(chunkAt(this.dims, x, z), x, y + .3, z, this.where);
      at = where.base && where.rooms.length > 0 ? where.base.frame.gid * 65536 + where.rooms[0]! + 1 : 0;
      this.bodyIn.set(id, at);
    }
    if (at === 0) return 0;
    const b = this.rooms.of(Math.floor(at / 65536));
    return !b || this.trusts(c, b.frame.team) ? 0 : at;
  }

  /** Notes that `c` was not sent the row of `slot` in `chunk`. */
  owe(c: Client, chunk: number, slot: number, retry = false): void {
    const w = this.watch(c), owed = w.owed;
    let set = owed.get(chunk);
    if (!set) owed.set(chunk, (set = new Set()));
    set.add(slot);
    if (retry) w.reveal.add(chunk);
    this.stats.withheld++;
  }

  /** An outdoor piece can become an interior one when the last wall goes up. */
  sent(c: Client, chunk: number, slot: number): void {
    const t = this.structs.chunks[chunk]!;
    if (slot < t.mapped) return;
    const index = slot - t.mapped, word = index >>> 5, bit = 1 << (index & 31);
    if (!t.kind[slot] || this.trusts(c, t.owner[slot]!)) {
      const bits = this.watches.get(c.conn)?.shown.get(chunk);
      if (bits && word < bits.length) bits[word]! &= ~bit;
      return;
    }
    const w = this.watch(c);
    let bits = w.shown.get(chunk);
    if (!bits || word >= bits.length) {
      const next = new Uint32Array(Math.max((bits?.length ?? 0) * 2, Math.ceil((t.high - t.mapped) / 32)));
      if (bits) next.set(bits);
      w.shown.set(chunk, (bits = next));
    }
    bits[word]! |= bit;
  }

  park(c: Client, chunk: number): void {
    const w = this.watches.get(c.conn);
    if (!w) return;
    const shown = w.shown.get(chunk), owed = w.owed.get(chunk);
    this.dropped(c, chunk);
    if (shown || owed) w.parked.set(chunk, { shown, owed });
  }

  /** Recheck a returning chunk even if neither its rows nor the base have changed. */
  unpark(c: Client, chunk: number): void {
    const w = this.watches.get(c.conn), kept = w?.parked.get(chunk);
    if (!w || !kept) return;
    w.parked.delete(chunk);
    if (kept.shown) {
      w.shown.set(chunk, kept.shown);
      w.check.add(chunk);
    }
    if (kept.owed) {
      w.owed.set(chunk, kept.owed);
      w.reveal.add(chunk);
    }
  }

  checking(c: Client): boolean {
    return !!this.watches.get(c.conn)?.check.size;
  }

  /** Withdraw what has left sight, making its next appearance a full reveal. */
  withdrawn(c: Client, budget: number, out: Map<number, number[]>): Map<number, number[]> {
    out.clear();
    const w = this.watches.get(c.conn);
    if (!w || !w.check.size || budget <= 0) return out;
    for (const chunk of w.check) {
      const t = this.structs.chunks[chunk], shown = w.shown.get(chunk);
      if (t && shown) for (let k = 0; k < shown.length; k++) {
        for (let bits = shown[k]!; bits; bits &= bits - 1) {
          const bit = bits & -bits, slot = t.mapped + k * 32 + 31 - Math.clz32(bit);
          if (t.kind[slot] && !this.withhold(c, chunk, slot)) continue;
          shown[k]! &= ~bit;
          if (!t.kind[slot] && !c.claimed.includes(chunk)) continue;
          let slots = out.get(chunk);
          if (!slots) out.set(chunk, (slots = []));
          slots.push(slot);
          if (t.kind[slot]) this.owe(c, chunk, slot);
          if (--budget === 0) return out;
        }
      }
      w.check.delete(chunk);
    }
    return out;
  }

  /** Whether `slot` of `chunk` was owed `c`; it is not from now. */
  paid(c: Client, chunk: number, slot: number): boolean {
    const set = this.watches.get(c.conn)?.owed.get(chunk);
    if (!set?.delete(slot)) return false;
    if (set.size === 0) this.watches.get(c.conn)!.owed.delete(chunk);
    return true;
  }

  /** `c` let go of `chunk`: what it is owed there it will be sent with the chunk, or not, when it takes it again. */
  dropped(c: Client, chunk: number): void {
    const w = this.watches.get(c.conn);
    w?.parked.delete(chunk);
    w?.owed.delete(chunk);
    w?.reveal.delete(chunk);
    w?.shown.delete(chunk);
    w?.check.delete(chunk);
  }

  /** A new tribe may see into rooms even when neither the base nor the eye moved. */
  recheck(c: Client): void {
    const w = this.watches.get(c.conn);
    if (w) for (const chunk of w.owed.keys()) w.reveal.add(chunk);
  }

  /**
   * Before `c`'s chunks are sent: asks again what it sees of the bases it has asked of or is owed rows of, a few a tick,
   * and forgets the bases its body went out of reach of. Nothing is asked while its eye is away.
   */
  sync(c: Client): void {
    const w = this.watches.get(c.conn);
    if (!w) return;
    const away = this.away(c);
    if (w.version !== this.rooms.version || away !== w.away) {
      for (const chunk of w.shown.keys()) if (away !== w.away || this.rooms.changedAt[chunk]! > w.version) w.check.add(chunk);
      for (const chunk of w.owed.keys()) if (this.rooms.changedAt[chunk]! > w.version) w.reveal.add(chunk);
      w.version = this.rooms.version;
    }
    if (away) {
      w.away = true;
      if (this.fromSky(c)) this.skyRecheck(w);
      return;
    }
    if (w.away) {
      w.away = false;
      this.recheck(c);
    }
    if (w.owed.size === 0 && w.bases.size === 0) return;
    const body = c.body;
    const reach = SIGHT_REACH * 2;
    for (const [gid, s] of w.bases) {
      const b = this.rooms.of(gid);
      if (b && Math.hypot(b.frame.ox / STRUCT_UNITS - body.x, b.frame.oz / STRUCT_UNITS - body.z) <= reach) continue;
      // The scope may keep the chunk longer than we keep a room's sight.
      if (b && s.rooms.includes(1)) for (const chunk of w.shown.keys()) if (this.rooms.reaches(b, chunk)) w.check.add(chunk);
      w.bases.delete(gid);
    }
    let asked = 0;
    const owed = w.owed.size > 0;
    for (const b of this.rooms.all()) {
      if (asked >= SIGHT_BASES || !this.linesLeft()) break;
      const s = w.bases.get(b.frame.gid);
      if (s === undefined && !owed) continue;
      if (s !== undefined && this.fresh(c, b, s)) continue;
      const f = b.frame;
      if (Math.hypot(f.ox / STRUCT_UNITS - body.x, f.oz / STRUCT_UNITS - body.z) > reach) continue;
      if (s === undefined && !holdsAny(this.rooms, b, w.owed)) continue;
      this.seen(c, b, w, true);
      asked++;
    }
  }

  /**
   * For an eye looking down, now and then: the chunks it is owed rows of beside pieces that changed shape lately are looked
   * at again, so a furnishing whose roof went, or a room whose roof was blown open, is sent.
   */
  private skyRecheck(w: Watch): void {
    const tick = this.tick();
    if (w.owed.size === 0 || tick - w.skyAt < SKY_RECHECK) return;
    w.skyAt = tick;
    const { chunksX, chunksZ } = this.dims, since = tick - SKY_SHAPED;
    for (const chunk of w.owed.keys()) {
      const cx = chunk % chunksX, cz = Math.floor(chunk / chunksX);
      let changed = false;
      for (let z = Math.max(0, cz - 1); z <= Math.min(chunksZ - 1, cz + 1) && !changed; z++) {
        for (let x = Math.max(0, cx - 1); x <= Math.min(chunksX - 1, cx + 1); x++) {
          const at = this.shapedAt[z * chunksX + x]!;
          if (at !== 0 && at >= since) changed = true;
        }
      }
      if (changed) w.reveal.add(chunk);
    }
  }

  /**
   * The owed slots of chunks that may be sent `c` now, by chunk, each taken from what it is owed. A slot still out of
   * sight stays owed.
   */
  revealed(c: Client, out: Map<number, number[]>): Map<number, number[]> {
    out.clear();
    const w = this.watches.get(c.conn);
    if (!w || w.reveal.size === 0) return out;
    for (const chunk of w.reveal) {
      const set = w.owed.get(chunk);
      if (!set) continue;
      const slots: number[] = [];
      for (const slot of set) if (!this.withhold(c, chunk, slot)) slots.push(slot);
      for (const slot of slots) set.delete(slot);
      if (set.size === 0) w.owed.delete(chunk);
      if (slots.length > 0) out.set(chunk, slots.sort((a, b) => a - b));
      this.stats.revealed += slots.length;
    }
    w.reveal.clear();
    return out;
  }
}
