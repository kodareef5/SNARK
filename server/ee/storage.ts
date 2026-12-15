// The survivor's open inventory belongs to the player. A reach transfer never opens one on their behalf.
import { PAR } from "../../shared/autopilot/index.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { MOVE_AUTO, RESULT_DENIED, RESULT_FAR, RESULT_OK, SESSION_ALIVE } from "../../shared/net/protocol.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { stanceEye } from "../../shared/sim/character.ts";
import { FLAG_BLUEPRINT, stackOf } from "../../shared/sim/items.ts";
import { capsuleFree } from "../../shared/world/collide.ts";
import { Found } from "../../shared/world/structures.ts";
import { NO_PIN, STRUCT_USE } from "../../shared/world/upkeep.ts";
import type { Build } from "../build.ts";
import type { Containers } from "../containers.ts";
import type { Fixtures } from "../fixtures.ts";
import type { Client } from "../game.ts";
import type { Led } from "../led.ts";
import { moveBetween, type OwnContext } from "../own.ts";
import type { EntityRecord } from "../records.ts";
import type { Ee } from "./ee.ts";

export const STORAGE_NEAR = 32;
export const TOUCH = 1.5;
type Point = { x: number; z: number };
interface StoreContext {
  own: OwnContext;
  containers: Containers;
  fixtures: Fixtures;
  build: Build;
  ee: Ee;
  led: Led;
}

type Approach = { kind: "go"; x: number; y: number; z: number; reach: number; words: string } | { kind: "blocked"; words: string };

/**
 * How long a window he opened stands before he moves anything, so that whoever watches sees what he came for; and how
 * long after it he may come back to the same box without another wait, as he does between two stacks of one load.
 */
const OPEN_TICKS = Math.round(0.8 * TICK_RATE), AGAIN_TICKS = 6 * TICK_RATE;
/** How long he does without a box he found no way to. */
const SHUT_TICKS = 1800 * TICK_RATE;

export class Stores {
  private readonly ctx: StoreContext;
  private readonly found = new Found();
  private readonly sides = new WeakMap<object, { pid: number; from: number; turn: number }>();
  private readonly shown = new WeakMap<Client, { pid: number; since: number; tick: number }>();
  /** The box each is on his way to and how many walks to it have failed; and the boxes none could get to, with the tick they are tried again. */
  private readonly walks = new WeakMap<Client, { pid: number; x: number; z: number; failed: number }>();
  private readonly shut = new Map<number, number>();

  constructor(ctx: StoreContext) {
    this.ctx = ctx;
  }

  isBox(kind: number): boolean {
    const { reg } = this.ctx.own.world, def = reg.defs[kind];
    return def?.type === "structure" && def.class === "container" && !!def.slots && !def.device && !reg.takeOnly[kind] && !reg.holds[kind];
  }

  private allowed(c: Client, ref: number): boolean {
    const { own, build } = this.ctx, me = own.records.byPid.get(c.pid);
    const t = own.world.structs.chunks[ref >>> 16], s = ref & 0xffff;
    return !!me && !!t && this.isBox(t.kind[s]!) && own.world.trust.sameTribe(me.team, t.owner[s]!) && build.keeps(c, ref);
  }

  at(c: Client, ref: number): EntityRecord | undefined {
    if (this.allowed(c, ref)) return this.ctx.fixtures.ensure(ref);
  }

  box(c: Client, pid: number): EntityRecord | undefined {
    const box = this.ctx.own.records.byPid.get(pid);
    if (box && box.at >= 0 && this.allowed(c, box.at) && this.ctx.fixtures.find(box.at) === box) return box;
  }

  /** Only nearby structures are queried. A marked home and the stores in a built house survive a long trip. */
  list(c: Client, anchor?: Point, item = 0, known: (number | undefined)[] = []): EntityRecord[] {
    const { own, ee } = this.ctx, { world, items } = own, { ents, structs } = world;
    if (c.ent < 0) return [];
    const st = ee.state(c), x = ents.x[c.ent]!, z = ents.z[c.ent]!;
    const boxes = new Map<number, EntityRecord>();
    for (const pid of [st?.home, ...st?.boxes ?? [], ...known]) {
      const box = pid && this.box(c, pid);
      if (box) boxes.set(box.at, box);
    }
    const near = (x: number, z: number) => {
      const n = structs.query(x - STORAGE_NEAR, z - STORAGE_NEAR, x + STORAGE_NEAR, z + STORAGE_NEAR, this.found);
      for (let i = 0; i < n; i++) {
        const ref = this.found.refs[i]!, t = structs.chunks[ref >>> 16]!, s = ref & 0xffff;
        if (boxes.has(ref) || Math.hypot(t.x[s]! - x, t.z[s]! - z) > STORAGE_NEAR) continue;
        const box = this.at(c, ref);
        if (box) boxes.set(ref, box);
      }
    };
    near(x, z);
    if (st && (st.anchored || st.home) && (st.homeX !== x || st.homeZ !== z) &&
        (st.homeX !== anchor?.x || st.homeZ !== anchor?.z)) near(st.homeX, st.homeZ);
    if (anchor && (anchor.x !== x || anchor.z !== z)) near(anchor.x, anchor.z);
    if (boxes.size < 2) return [...boxes.values()];
    // One he found no way to, as a shed with a rock in its door, is left out while there are others: every job that
    // wanted wood set out for it again, with twenty boxes of wood beside it.
    const open = [...boxes.values()].filter(box => !this.isShut(box));
    const rank = (box: EntityRecord) => {
      if (!item) return 0;
      const inv = items.inv(box);
      if (!inv.room(item, 0, items.table)) return -1;
      let best = 0;
      const max = stackOf(item, 0, items.table);
      for (let i = 0; i < inv.bag; i++) {
        if (inv.item[i] !== item || inv.flags[i]! & FLAG_BLUEPRINT) continue;
        best = Math.max(best, inv.count[i]! < max ? inv.count[i]! + 1 : 1);
      }
      return best;
    };
    return (open.length ? open : [...boxes.values()]).map(box => ({ box, rank: rank(box), d: Math.hypot(box.x - x, box.z - z) }))
      .sort((a, b) => b.rank - a.rank || a.d - b.d || a.box.pid - b.box.pid).map(r => r.box);
  }

  /** Remote caches have their own resupply orders. Leave their goods and free slots out of automatic work at home. */
  forHome(c: Client, boxes: EntityRecord[]): EntityRecord[] {
    const works = this.ctx.ee.state(c)?.site?.works;
    return works?.some(w => w.depot) ? boxes.filter(box => !works.some(w => w.depot === box.pid)) : boxes;
  }

  private workingStock(name: string): number {
    return name === "core:ore" ? 6000 : name === "core:stone" ? 4000 : 2 * (PAR[name.replace(/^core:/, "")] ?? 0);
  }

  /** Clear a crowded working box into the completed warehouse. Leave the player's home box,
   * the workshop, field caches and every unassigned tribe container alone. */
  overflow(c: Client, boxes: EntityRecord[], loose: Map<EntityRecord, Map<number, number>>,
      allowed: (from: number, to: number, item: number) => boolean) {
    const st = this.ctx.ee.state(c), site = st?.site;
    const warehouse = site?.works?.find(w => w.done && w.key === "warehouse")?.fr;
    if (!warehouse || !site) return;
    const foundry = site.works?.find(w => w.done && w.key === "foundry")?.fr;
    const { world: { structs, reg }, items } = this.ctx.own;
    const managed = this.forHome(c, boxes).filter(b => b.pid !== st.home && site.boxes.includes(b.pid));
    const shelves = managed.filter(b => structs.deck.at(b.at)?.fr === warehouse);
    const me = this.ctx.own.records.byPid.get(c.pid);
    if (!shelves.length || !me) return;
    const bag = items.inv(me), free = .8 * (me.carryWeight?.[1] ?? Infinity) - bag.weight(items.table);
    for (const from of managed) {
      const frame = structs.deck.at(from.at)?.fr, inv = items.inv(from);
      if (frame === warehouse || foundry && frame === foundry || inv.bag - inv.used() >= 2) continue;
      for (const [item, n] of loose.get(from) ?? []) {
        const keep = this.workingStock(reg.ids[item]!);
        if (!keep) continue;
        const stack = stackOf(item, 0, items.table), count = Math.min(4, Math.floor((n - keep) / stack)) * stack;
        if (count < 2 * stack) continue;
        // A full stack should take at most one trip. Two boxes both in reach can transfer directly.
        const fits = bag.room(item, 0, items.table) >= stack && free >= stack * items.table.weight[item]!;
        const to = shelves.find(box => (fits || this.serves(c, from) && this.serves(c, box)) &&
          items.inv(box).room(item, 0, items.table) >= count && allowed(from.pid, box.pid, item));
        if (to) return { from, to, item, count };
      }
    }
  }

  /** Rank new automatic deliveries only. Keep working stock by the workshops, with excess bulky loads in the warehouse.
   * Never send him across the compound for a handful of leftovers, or split a load just to use the preferred building. */
  delivery(c: Client, boxes: EntityRecord[], item: number, amount: number): EntityRecord[] {
    boxes = this.forHome(c, boxes);
    const site = this.ctx.ee.state(c)?.site;
    if (boxes.length < 2 || !site?.works?.length || !amount) return boxes;
    const warehouse = site.works.find(w => w.done && w.key === "warehouse")?.fr;
    const foundry = site.works.find(w => w.done && w.key === "foundry")?.fr;
    if (!warehouse && !foundry) return boxes;
    const { world: { structs, reg, ents }, items } = this.ctx.own;
    const name = reg.ids[item]!, workshop = name === "core:ore" || name === "core:gasoline";
    // Match the industrial stock targets. Gasoline is for the machines even in small batches.
    const keep = this.workingStock(name);
    const small = amount < 100 && name !== "core:gasoline";
    let local = 0;
    const rows = boxes.map(box => {
      const frame = structs.deck.at(box.at)?.fr;
      const inv = items.inv(box), room = inv.room(item, 0, items.table);
      const bulk = !!warehouse && frame === warehouse;
      if (!bulk) local += inv.total(item);
      const distance = small ? Math.hypot(box.x - ents.x[c.ent]!, box.z - ents.z[c.ent]!) : 0;
      return { box, bulk, shop: !!foundry && frame === foundry, fit: Math.min(amount, room), distance };
    });
    const excess = keep > 0 && local >= keep;
    const rank = (r: typeof rows[number]) => r.bulk ? (excess ? 3 : 0) : r.shop ? (workshop ? 2 : 0) : 1;
    return rows.sort((a, b) => b.fit - a.fit || a.distance - b.distance || rank(b) - rank(a)).map(r => r.box);
  }

  remember(c: Client, box: EntityRecord): void {
    const st = this.ctx.ee.state(c);
    if (!st || st.home || st.anchored || !this.box(c, box.pid)) return;
    st.home = box.pid;
    st.homeX = box.x;
    st.homeZ = box.z;
    this.ctx.ee.touch(c);
  }

  free(c: Client, anchor: Point, slots: number): boolean {
    for (const box of this.list(c, anchor)) {
      const inv = this.ctx.own.items.inv(box);
      for (let i = 0; i < inv.bag; i++) if (!inv.item[i] && --slots <= 0) return true;
    }
    return false;
  }

  private radius(c: Client): number {
    const { led, own, ee } = this.ctx;
    return led.has(c) && ee.state(c)?.leading && own.rules.on("SirEEJobs") ? own.rules.num("SirEEStorageReach") : 0;
  }

  reach(c: Client, box?: EntityRecord): number {
    const height = box ? box.y - this.ctx.own.world.ents.y[c.ent]! : 0;
    return Math.max(TOUCH, Math.sqrt(Math.max(0, this.radius(c) ** 2 - height * height)) - .6);
  }

  private remote(c: Client, box: EntityRecord): boolean {
    const { ents } = this.ctx.own.world, radius = this.radius(c);
    return radius > 0 && Math.hypot(box.x - ents.x[c.ent]!, box.z - ents.z[c.ent]!, box.y - ents.y[c.ent]!) <= radius;
  }

  reached(c: Client, box: EntityRecord): boolean {
    const { own, containers } = this.ctx, { ents, reg } = own.world, e = c.ent;
    if (e < 0 || c.state !== SESSION_ALIVE || own.records.byPid.get(c.pid)?.out || this.box(c, box.pid) !== box) return false;
    if (this.remote(c, box)) return true;
    const dx = box.x - ents.x[e]!, dz = box.z - ents.z[e]!;
    const dy = box.y - ents.y[e]! - stanceEye(reg.move[ents.kind[e]!]!, ents.stance[e]!);
    const yaw = Math.round(Math.atan2(dx, dz) * 32768 / Math.PI) & 0xffff;
    const pitch = Math.round(Math.atan2(dy, Math.hypot(dx, dz)) * 32768 / Math.PI);
    return containers.builtAhead(c, yaw, pitch) === box.at;
  }

  /** A null result means the caller may try to transfer now. A wall at touch range calls for another approach. */
  open(c: Client, owner: object, box: EntityRecord): Approach | null {
    const { own, led, containers, build } = this.ctx, { ents, reg } = own.world;
    if (this.box(c, box.pid) !== box) return { kind: "blocked", words: "I lost access to storage" };
    if (c.open && c.open !== box.pid) {
      // One he opened himself a moment ago, for work that ended while it stood open, he closes. His player's he leaves.
      const last = this.shown.get(c);
      if (!led.has(c) || last?.pid !== c.open || own.world.tick - last.tick > AGAIN_TICKS) return { kind: "blocked", words: "Close the other inventory first" };
      containers.close(c);
    }
    const x = box.x, y = box.y - reg.halfY[box.kind]!, z = box.z;
    const dx = ents.x[c.ent]! - x, dz = ents.z[c.ent]! - z;
    if (this.remote(c, box)) {
      this.sides.delete(owner);
      return null;
    }
    const words = `Going to ${box.name || "storage"}`;
    if (Math.hypot(dx, dz) > 2.8) {
      const last = this.walks.get(c);
      if (last?.pid !== box.pid) this.walks.set(c, { pid: box.pid, x, z, failed: 0 });
      const reach = Math.min(this.reach(c, box), Math.hypot(dx, dz) - .6);
      return { kind: "go", x, y, z, reach, words };
    }
    this.walks.delete(c);
    if (this.reached(c, box)) {
      this.sides.delete(owner);
      if (c.open === box.pid && containers.openOf(c) === box) return null;
      led.face(c, x, box.y, z);
      const w = new BitWriter(8);
      w.u32(box.at);
      w.u8(STRUCT_USE);
      w.u16(NO_PIN);
      const code = build.act(c, new BitReader(w.bytes()));
      if (code === RESULT_OK && containers.openOf(c) === box) return null;
      if (code !== RESULT_FAR) return { kind: "blocked", words: "I cannot open storage" };
    }
    let side = this.sides.get(owner);
    if (side?.pid !== box.pid) {
      side = { pid: box.pid, from: Math.atan2(dz, dx), turn: 0 };
      this.sides.set(owner, side);
    }
    const p = reg.tamedMove[ents.kind[c.ent]!]!;
    while (side.turn < 3) {
      const turn = side.from + [Math.PI, Math.PI / 2, -Math.PI / 2][side.turn++]!;
      const tx = x + Math.cos(turn) * TOUCH, tz = z + Math.sin(turn) * TOUCH;
      if (!capsuleFree(own.world, tx, y, tz, p.radius, p.height)) continue;
      return { kind: "go", x: tx, y, z: tz, reach: 1, words };
    }
    return { kind: "blocked", words: "I can't reach storage from this side" };
  }

  /** He sets out for a place. Where it is not the box he last made for, that one is off his mind. */
  walking(c: Client, x: number, z: number): void {
    const walk = this.walks.get(c);
    if (walk && (walk.x !== x || walk.z !== z)) this.walks.delete(c);
  }

  /**
   * The walk he was on failed: he was stopped, or found no way. Where it was to a box, and the second in a row to that
   * one, his goods come from the others for a while. Once may be an animal in the door.
   */
  walkFailed(c: Client): void {
    const walk = this.walks.get(c);
    if (!walk || ++walk.failed < 2) return;
    this.shut.set(walk.pid, this.ctx.own.world.tick + SHUT_TICKS);
    this.walks.delete(c);
  }

  /** Whether he has lately found no way to a box. */
  isShut(box: EntityRecord): boolean {
    const until = this.shut.get(box.pid);
    if (until === undefined) return false;
    if (until > this.ctx.own.world.tick) return true;
    this.shut.delete(box.pid);
    return false;
  }

  /**
   * The wait while the window he just opened is looked at. Null once it has been, where he works with no window, and
   * before he leads: one too laden to be led puts his load down first, in the turn the order is given.
   */
  settle(c: Client, box: EntityRecord): { kind: "wait"; words: string; wake: number } | null {
    if (c.open !== box.pid || !this.ctx.led.has(c)) return null;
    const { tick } = this.ctx.own.world;
    let last = this.shown.get(c);
    if (last?.pid !== box.pid || tick - last.tick > AGAIN_TICKS) this.shown.set(c, last = { pid: box.pid, since: tick, tick });
    last.tick = tick;
    const wake = last.since + OPEN_TICKS;
    return tick < wake ? { kind: "wait", words: `Opening ${box.name || "storage"}`, wake } : null;
  }

  move(c: Client, box: EntityRecord, slot: number, item: number, count: number, take = false): number {
    const { own } = this.ctx, me = own.records.byPid.get(c.pid);
    if (!me || !this.reached(c, box)) return RESULT_DENIED;
    if (c.open !== box.pid && (c.open || !this.remote(c, box) || !own.game.mayOpen(c, box.pid))) return RESULT_DENIED;
    const code = moveBetween(own, c, take ? box : me, slot, take ? me : box, MOVE_AUTO, count, item);
    if (!take && code === RESULT_OK) {
      this.remember(c, box);
      if (me.carryWeight && me.carryWeight[0] >= me.carryWeight[1]) own.refresh(me);
    }
    return code;
  }

  /**
   * Whether he works a station from here, as he takes from a box: inside his reach, through walls, with no window opened.
   * A player's own open window comes first.
   */
  works(c: Client, station: EntityRecord): boolean {
    const { own, build } = this.ctx, me = own.records.byPid.get(c.pid);
    const t = station.at < 0 ? undefined : own.world.structs.chunks[station.at >>> 16], s = station.at & 0xffff;
    return !!me && !me.out && c.ent >= 0 && c.state === SESSION_ALIVE && !c.open && !!t && t.kind[s] === station.kind &&
      this.remote(c, station) && own.world.trust.sameTribe(me.team, t.owner[s]!) && build.keeps(c, station.at);
  }

  /** Moves a stack between him and a station he works from here. */
  serve(c: Client, station: EntityRecord, slot: number, item: number, count: number, take: boolean): number {
    const { own } = this.ctx, me = own.records.byPid.get(c.pid);
    if (!me || !this.works(c, station) || !own.game.mayOpen(c, station.pid)) return RESULT_DENIED;
    return moveBetween(own, c, take ? station : me, slot, take ? me : station, MOVE_AUTO, count, item);
  }

  /** Whether he works at a distance at all on this server. */
  remotely(c: Client): boolean {
    return this.radius(c) > 0;
  }

  /** Whether a box or a station is in his reach from here, through walls and with no window open. */
  serves(c: Client, it: EntityRecord): boolean {
    return this.isBox(it.kind) ? !c.open && c.ent >= 0 && this.remote(c, it) && this.reached(c, it) : this.works(c, it);
  }

  /** Moves a stack straight between two of his boxes and stations, with both in his reach and nothing through his pack. */
  pass(c: Client, from: EntityRecord, slot: number, item: number, count: number, to: EntityRecord): number {
    const { own } = this.ctx;
    if (!this.serves(c, from) || !this.serves(c, to) || !own.game.mayOpen(c, from.pid) || !own.game.mayOpen(c, to.pid)) return RESULT_DENIED;
    return moveBetween(own, c, from, slot, to, MOVE_AUTO, count, item);
  }

  /** Lights or puts out a station he works from here. */
  light(c: Client, station: EntityRecord): number {
    return this.works(c, station) ? this.ctx.build.light(c, station.at, this.radius(c)) : RESULT_DENIED;
  }

  /**
   * Puts out a fire he lit himself, from where he worked it. His player may have taken over since: he works no station
   * then (works), and without this the fire he left went on burning its wood.
   */
  quench(c: Client, station: EntityRecord): number {
    if (!station.fire) return RESULT_OK;
    return this.ctx.build.light(c, station.at, Math.max(TOUCH, this.ctx.own.rules.num("SirEEStorageReach")));
  }

  between(c: Client, from: EntityRecord, slot: number, to: EntityRecord, count: number, toSlot = MOVE_AUTO): number {
    const { own, led } = this.ctx;
    if (!led.has(c) || !this.reached(c, from) || !this.reached(c, to)) return 0;
    if (!own.game.mayOpen(c, from.pid) || from !== to && !own.game.mayOpen(c, to.pid)) return 0;
    const inv = own.items.inv(from), item = inv.item[slot]!, had = inv.count[slot]!;
    if (!item || count < 1 || moveBetween(own, c, from, slot, to, toSlot, count, item) !== RESULT_OK) return 0;
    return had - (inv.item[slot] === item ? inv.count[slot]! : 0);
  }
}
