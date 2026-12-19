// Nothing steps a fire. A lit one is a record with a `fire` and one deadline, the tick its fuel runs out or its next
// lane's unit ends, and shared/sim/station.ts advances it when someone opens it or the deadline comes. Lit and out are
// the row's kind.
//
// Crafting at a station is a job on the station's record (Progression.craftAt): its ingredients come from the station's
// slots and its product lands there. A session that has a station open is told its queue (tellStation).
//
// A grid station draws generator power. Other stations burn their named fuel or use each item's own fuel.
//
// A fire also makes by itself what is `fired` at it (the refining forge's ingots and gasoline), each recipe in its own lane
// at once, while it burns and the ingredients lie in it: no job, no engram, no experience. A unit's ingredients are spent
// and its product made when it is done. The fire's deadline is then the earlier of its fuel running out and the next
// lane's unit ending. What a piece of fuel leaves when it burns out (wood's charcoal) is put in it, or lost with no room.
// A fire that does not cook (`cooks: false`) leaves raw meat raw. One that must stay dry is not lit with its foot under water.
// No station but a `wet` one is lit under water, and one the water reaches is put out: where a dry shell falls or shrinks
// (flood), and whenever it is tended. Water is the point test, so a fire inside a dry shell below the sea burns.

import { OWN_STATION, RESULT_DENIED, RESULT_INVALID, RESULT_OK, RESULT_SHORT } from "../shared/net/protocol.ts";
import { stationRecipe, type RefiningRecipe } from "../shared/content/kinds/stations.ts";
import { TICK_RATE } from "../shared/coords.ts";
import { FLAG_BLUEPRINT } from "../shared/sim/items.ts";
import { frame, frameOf } from "../shared/world/frame.ts";
import { Found, type ChunkTable } from "../shared/world/structures.ts";
import type { Client, GameServer } from "./game.ts";
import type { DeadlineHeap } from "../shared/sim/schedule.ts";
import { burn, type Hearth, type Lane } from "../shared/sim/station.ts";
import { leftAtPeriod } from "../shared/sim/breeding.ts";
import type { Fixtures } from "./fixtures.ts";
import type { Items } from "./items.ts";
import { part, type EntityRecord, type Records } from "./records.ts";
import { saved } from "./saved.ts";
import type { Devices } from "./devices.ts";
import type { DeviceView } from "./api/device.ts";
import type { Registry } from "../shared/content/registry.ts";
import type { ServerWorld } from "./world.ts";

/**
 * Told when a station is lit or goes out: its record, the tick it happened (the tick its fuel ran out, worked out by the fire,
 * or the tick it was lit or put out), and the structure kinds it was and is.
 */
export type SwapListener = (rec: EntityRecord, t: number, from: number, to: number) => void;

// Fractional yields accumulate by product, including across a power cut or restart.
const SCALE = 1000;
const REMAINDERS = part(() => new Map<number, number>());
saved({
  name: "refining",
  has: rec => !!rec.part(REMAINDERS)?.size,
  write(rec, w, to) {
    const fractions = rec.part(REMAINDERS)!;
    w.varint(fractions.size);
    for (const [item, fraction] of fractions) {
      w.varint(to.toSaved[item]!);
      w.varint(fraction);
    }
  },
  read(rec, r, from) {
    for (let i = r.varint(); i > 0 && !r.overflow; i--) {
      const item = from.toRuntime[r.varint()], fraction = r.varint();
      if (item && fraction < SCALE) rec.own(REMAINDERS).set(item, fraction);
    }
  },
});

const NONE: readonly number[] = [];
const found = new Found(64);

/** A box's middle and its four corners, in halves of its sides along the frame's axes. */
const CORNERS: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

/** A short load still runs for a cycle. Only whole batches can be made. */
function batchesOf(rec: EntityRecord, r: RefiningRecipe): number {
  const inv = rec.inv;
  if (!inv) return 0;
  let n = r.batches;
  for (let i = 0; i < r.needs.length && n; i += 2) n = Math.min(n, Math.floor(inv.total(r.needs[i]!) / r.needs[i + 1]!));
  return n;
}

function needOf(rec: EntityRecord, r: RefiningRecipe): number {
  return batchesOf(rec, r) ? Math.max(1, Math.round(r.seconds * TICK_RATE)) : 0;
}

/** The tick the unit of `lane` in the station `rec` is done, or 0 if it waits: for its ingredients, or for room. */
function laneEnd(reg: Registry, rec: EntityRecord, lane: Lane): number {
  const fire = rec.fire;
  const r = stationRecipe(reg, rec.kind, lane.item);
  if (!fire || !r) return 0;
  const need = needOf(rec, r);
  return need > 0 && lane.ticks < need ? fire.at + need - lane.ticks : 0;
}

export class Stations {
  /** Counters. `wentOut` counts only fires that ran out of fuel. */
  lit = 0;
  wentOut = 0;
  cooked = 0;
  /** Units a fire made by itself, and pieces of fuel that left something. */
  refined = 0;
  left = 0;
  private readonly world: ServerWorld;
  private readonly records: Records;
  private readonly items: Items;
  private readonly fixtures: Fixtures;
  private readonly deadlines: DeadlineHeap;
  /**
   * Ticks one of each item burns, in any fire and in a station that names its own fuel. They are the registry's tables,
   * except while refuel() runs with the old ones.
   */
  private fuelTicks: Uint32Array;
  private stationFuel: readonly (Uint32Array | null)[];
  private readonly swapped: SwapListener[] = [];
  /** The record `hearth` works on while tend() runs, else null. */
  private rec: EntityRecord | null = null;
  private readonly hearth: Hearth;
  /** Its kind in the deadline heap. */
  private readonly deadline: number;

  constructor(world: ServerWorld, records: Records, items: Items, fixtures: Fixtures, deadlines: DeadlineHeap) {
    this.world = world;
    this.records = records;
    this.items = items;
    this.fixtures = fixtures;
    this.deadlines = deadlines;
    this.deadline = deadlines.kind("fire", (a, stamp) => this.due(a, stamp));
    const reg = world.reg;
    this.fuelTicks = reg.fuelTicks;
    this.stationFuel = reg.stationFuel;
    // A blueprint is never burnt or cooked (D417): the first slot is the first of the items themselves.
    const first = (of: Uint16Array | Uint32Array): number => {
      const inv = this.rec!.inv!;
      for (let s = 0; s < inv.bag; s++) if (inv.count[s]! > 0 && of[inv.item[s]!] !== 0 && (inv.flags[s]! & FLAG_BLUEPRINT) === 0) return s;
      return -1;
    };
    let fed = 0;
    /** The fired recipes of the station `hearth` works on. */
    const lanes = (): readonly RefiningRecipe[] => this.world.reg.stationRefines[this.world.reg.stationBase[this.rec!.kind]!] ?? [];
    this.hearth = {
      settle: (t) => items.spoilTo(this.rec!, t),
      spoils: () => {
        // Settled to the fire's tick, every clock still set is after it.
        const inv = this.rec!.inv!;
        let next = 0;
        for (let s = 0; s < inv.cap; s++) {
          const at = inv.spoilAt[s]!;
          if (at !== 0 && inv.item[s] !== 0 && (next === 0 || at < next)) next = at;
        }
        return next;
      },
      feed: () => {
        const fuel = this.fuelOf(this.rec!);
        const s = first(fuel);
        fed = 0;
        if (s < 0) return 0;
        fed = this.rec!.inv!.item[s]!;
        const ticks = fuel[fed]!;
        items.burn(this.rec!, s, 1, true);
        return ticks;
      },
      fed: () => fed,
      burnt: (piece, t) => {
        const into = this.world.reg.burnsInto[piece]!;
        if (into !== 0 && items.mint(this.rec!, into, 1, 0, 0, t) > 0) this.left++;
      },
      lanes: () => {
        const list = lanes();
        return list.length === 0 ? NONE : list.map((r) => r.item);
      },
      laneNeed: (k) => needOf(this.rec!, lanes()[k]!),
      laneDone: (k, t) => {
        const r = lanes()[k]!;
        const rec = this.rec!;
        const inv = rec.inv!;
        const available = batchesOf(rec, r);
        if (!available) return true;
        // Fit complete batches before spending anything. A full station waits, done, until room opens.
        const room = inv.room(r.item, 0, items.table);
        const saved = rec.part(REMAINDERS)?.get(r.item) ?? 0, rate = Math.round(r.makes * SCALE);
        const batches = Math.min(available, Math.floor(((room + 1) * SCALE - 1 - saved) / rate));
        if (!batches) return false;
        const output = saved + rate * batches, rest = output % SCALE;
        if (rest) rec.own(REMAINDERS).set(r.item, rest);
        else if (saved) rec.part(REMAINDERS)!.delete(r.item);
        items.mint(rec, r.item, Math.floor(output / SCALE), 0, 0, t, "craft");
        for (let i = 0; i < r.needs.length; i += 2) {
          const item = r.needs[i]!;
          let want = r.needs[i + 1]! * batches;
          for (let s = inv.bag - 1; s >= 0 && want > 0; s--) {
            if (inv.item[s] !== item || (inv.flags[s]! & FLAG_BLUEPRINT) !== 0 || inv.count[s]! === 0) continue;
            const take = Math.min(want, inv.count[s]!);
            items.burn(rec, s, take, true);
            want -= take;
          }
        }
        this.refined += batches;
        return true;
      },
      waiting: () => {
        // A station that does not cook (`cooks: false`: the forge, the preserving bin) has nothing waiting over it (M1).
        if (this.world.reg.stationCooks[this.rec!.kind] === 0) return 0;
        const s = first(reg.cooksInto);
        return s < 0 ? 0 : reg.cookTicks[this.rec!.inv!.item[s]!]!;
      },
      done: (t) => {
        const s = first(reg.cooksInto);
        if (s < 0) return true;
        // Mint the cooked item first, so nothing is lost if there is no room for it.
        if (items.mint(this.rec!, reg.cooksInto[this.rec!.inv!.item[s]!]!, 1, 0, 0, t) === 0) return false;
        items.burn(this.rec!, first(reg.cooksInto), 1, true);
        this.cooked++;
        return true;
      },
    };
    items.onFire = (rec) => this.tend(rec);
    items.onFireChanged = rec => {
      if (!this.rec && rec.fire && rec.at >= 0 && this.world.reg.ids[rec.kind]!.startsWith("core:forge_")) this.schedule(rec, true);
    };
  }

  /**
   * For a save made when fuel burned `was` times its base time, where it now burns `is` times. Every fire is first
   * advanced to this tick by the old table (`old`). Then the time left on each burning piece is scaled by is / was.
   * Call it before Items.respoil.
   */
  refuel(old: Pick<Registry, "fuelTicks" | "stationFuel">, was: number, is: number): void {
    this.fuelTicks = old.fuelTicks;
    this.stationFuel = old.stationFuel;
    for (const rec of this.records.byPid.values()) if (rec.fire && rec.at >= 0) this.tend(rec);
    this.fuelTicks = this.world.reg.fuelTicks;
    this.stationFuel = this.world.reg.stationFuel;
    for (const rec of this.records.byPid.values()) {
      const fire = rec.fire;
      if (!fire || fire.fuel <= 0) continue;
      fire.fuel = leftAtPeriod(fire.fuel, was, is);
      this.records.dirty.add(rec.pid);
    }
  }

  /** Takes the fuel tables from the world's content again, which its settings may have changed. */
  retable(): void {
    this.fuelTicks = this.world.reg.fuelTicks;
    this.stationFuel = this.world.reg.stationFuel;
  }

  /** The generator supplies power on placement, on loading the save and whenever its reach changes. */
  bindGrid(devices: Devices): void {
    const reg = this.world.reg;
    const kinds = reg.ids.filter((_, k) => reg.stationGrid[k]);
    if (!kinds.length) return;
    const sync = (d: DeviceView) => {
      const rec = this.records.byPid.get(d.id);
      if (!rec || rec.at < 0 || !!rec.fire === d.powered) return;
      if (d.powered) {
        this.items.inv(rec);
        this.light(rec);
      } else {
        this.tend(rec);
        this.quench(rec, this.world.tick);
      }
    };
    devices.define("grid-stations", {
      kinds, actions: ["status"],
      on: {
        placed: sync, resume: sync, power: sync,
        used: d => d.powered ? "The forge has power." : "The forge needs a nearby Tek Generator.",
      },
    });
  }

  /** Settle the old rates before switching recipes. Each lane keeps its fraction of a cycle. */
  retimeGrid(next: Registry): void {
    const reg = this.world.reg;
    const changed = new Set<number>();
    for (const [base, recipes] of reg.stationRefines.entries()) {
      if (!recipes || !reg.stationGrid[base]) continue;
      if (recipes.some((r, i) => {
        const after = next.stationRefines[base]?.[i];
        return after && (r.seconds !== after.seconds || r.makes !== after.makes);
      })) changed.add(base);
    }
    if (!changed.size) return;
    for (const rec of this.records.byPid.values()) {
      if (!rec.fire || rec.at < 0 || !changed.has(reg.stationBase[rec.kind]!)) continue;
      this.tend(rec);
      for (const lane of rec.fire.lanes ?? []) {
        const before = stationRecipe(reg, rec.kind, lane.item)!, after = stationRecipe(next, rec.kind, lane.item)!;
        const oldTicks = Math.round(before.seconds * TICK_RATE), newTicks = Math.round(after.seconds * TICK_RATE);
        lane.ticks = Math.floor(lane.ticks * newTicks / oldTicks);
      }
      this.records.dirty.add(rec.pid);
      this.schedule(rec, true, next);
    }
  }

  /** Once fields are back, only fires still dry or allowed under water resume. */
  resume(): void {
    for (const rec of this.records.byPid.values()) {
      if (!rec.fire || rec.at < 0) continue;
      if (this.flooded(rec)) this.quench(rec, this.world.tick);
      else this.schedule(rec, true);
    }
  }

  /** Calls `fn` each time a station is lit or goes out, after its kind has changed. */
  onSwap(fn: SwapListener): void {
    this.swapped.push(fn);
  }

  /** The ticks one of each item burns in this record's station: its own fuel table, or every item's own. */
  private fuelOf(rec: EntityRecord): Uint32Array {
    return this.stationFuel[rec.kind] ?? this.fuelTicks;
  }

  /** Ticks of fuel in the fire's inventory, not counting the piece now burning nor a blueprint, which is never burnt. */
  private pile(rec: EntityRecord): number {
    const inv = rec.inv;
    const fuel = this.fuelOf(rec);
    let ticks = 0;
    for (let s = 0; inv && s < inv.bag; s++) if ((inv.flags[s]! & FLAG_BLUEPRINT) === 0) ticks += inv.count[s]! * fuel[inv.item[s]!]!;
    return ticks;
  }

  private schedule(rec: EntityRecord, changed = false, reg = this.world.reg): void {
    const fire = rec.fire!;
    const out = reg.stationGrid[rec.kind] ? 0 : fire.at + fire.fuel + this.pile(rec);
    fire.out = out;
    // A lane's unit ending first comes due first, so a fire nobody opens makes its units and goes out at the right ticks.
    let due = out, working = false;
    for (const lane of fire.lanes ?? []) {
      const end = laneEnd(reg, rec, lane);
      // A finished batch can wait for space. Retry after the transfer has completed.
      if (changed && !end && lane.ticks && (!due || due > this.world.tick + 1)) due = this.world.tick + 1;
      if (end > 0) {
        working = true;
        if (!due || end < due) due = end;
      }
    }
    if (rec.at >= 0 && this.world.reg.ids[rec.kind]!.startsWith("core:forge_")) this.world.structs.setMountOnline(rec.at, working);
    if (due === fire.due) return;
    fire.due = due;
    if (due) this.deadlines.push(due, this.deadline, rec.pid, due);
  }

  /** Advances a burning fire to now. If its fuel ran out on the way, it is out as of that tick. */
  tend(rec: EntityRecord): void {
    const fire = rec.fire;
    if (!fire || this.rec !== null || !rec.inv) return;
    const now = this.world.tick;
    const grid = !!this.world.reg.stationGrid[rec.kind];
    if (fire.at < now || (grid ? !fire.lanes : fire.fuel === 0)) {
      this.rec = rec;
      const out = burn(fire, this.hearth, now, grid);
      this.rec = null;
      this.records.dirty.add(rec.pid);
      if (out >= 0) {
        this.wentOut++;
        this.quench(rec, out);
        return;
      }
    }
    if (this.flooded(rec)) {
      this.quench(rec, now);
      return;
    }
    this.schedule(rec);
  }

  /** Whether the lit station of `rec` stands where it may not burn: under water, and it is not `wet`. */
  private flooded(rec: EntityRecord): boolean {
    const t = rec.at >= 0 ? this.world.structs.chunks[Math.floor(rec.at / 65536)] : null;
    const slot = rec.at & 0xffff;
    return !!t && slot < t.high && this.drowned(t, slot, t.kind[slot]!);
  }

  /** Puts out each lit station within `r` of (x, y, z) that the water now reaches: for a dry shell that fell or shrank there. */
  flood(x: number, y: number, z: number, r: number): void {
    const structs = this.world.structs, reg = this.world.reg;
    const n = structs.query(x - r, z - r, x + r, z + r, found, y - r, y + r);
    const lit: EntityRecord[] = [];
    for (let i = 0; i < n; i++) {
      const ref = found.refs[i]!;
      const t = structs.chunks[Math.floor(ref / 65536)];
      if (!t || reg.burning[t.kind[ref & 0xffff]!] !== 1) continue;
      const rec = this.fixtures.find(ref);
      if (rec?.fire) lit.push(rec);
    }
    for (const rec of lit) this.tend(rec);
  }

  /** Puts the fire out as of tick `at`. */
  private quench(rec: EntityRecord, at: number): void {
    rec.fire = null;
    this.records.dirty.add(rec.pid);
    const reg = this.world.reg;
    const t = this.world.structs.chunks[Math.floor(rec.at / 65536)];
    const kind = t ? t.kind[rec.at & 0xffff]! : 0;
    if (rec.at >= 0 && reg.burning[kind] === 1) {
      if (reg.ids[kind]!.startsWith("core:forge_")) this.world.structs.setMountOnline(rec.at, false);
      this.world.structs.swap(rec.at, reg.lights[kind]!);
      rec.kind = reg.lights[kind]!;
      this.swap(rec, at, kind, rec.kind);
    }
  }

  private swap(rec: EntityRecord, t: number, from: number, to: number): void {
    for (const fn of this.swapped) fn(rec, t, from, to);
  }

  /** Lighting needs fuel on the fire, and one that must stay dry needs its foot out of the water. Returns a RESULT code. */
  toggle(ref: number): number {
    const reg = this.world.reg;
    const t = this.world.structs.chunks[Math.floor(ref / 65536)];
    const kind = t ? t.kind[ref & 0xffff]! : 0;
    const other = reg.lights[kind]!;
    if (other === 0 || reg.stationGrid[kind]) return RESULT_INVALID;
    const rec = this.fixtures.ensure(ref);
    const inv = this.items.inv(rec);
    if (rec.fire) {
      // Putting it out loses the burning piece, any cooking progress and what each lane had under way.
      this.quench(rec, this.world.tick);
      return RESULT_OK;
    }
    // The forge "cannot be sitting on a foundation submerged in water" (ark.wiki.gg Refining Forge): one whose foot is below
    // the water's surface, the sea's or a lake's, is not lit.
    const wet = reg.stationWet[kind] === 1;
    if (!wet && reg.dry[kind] === 1 && this.footWet(t!, ref & 0xffff, kind)) return RESULT_DENIED;
    if (this.pile(rec) === 0) return RESULT_SHORT;
    // A fire under water cannot be lit (ARK's Campfire and Swimming), in the sea or a lake, unless it is wet.
    const slot = ref & 0xffff;
    if (!wet && t!.y[slot]! < this.world.hf.waterTop(t!.x[slot]!, t!.y[slot]!, t!.z[slot]!)) return RESULT_INVALID;
    void inv;
    this.light(rec);
    return RESULT_OK;
  }

  private light(rec: EntityRecord): void {
    const kind = rec.kind, other = this.world.reg.lights[kind]!;
    rec.fire = { at: this.world.tick, fuel: 0, cook: 0, due: 0, out: 0 };
    this.world.structs.swap(rec.at, other);
    rec.kind = other;
    this.lit++;
    this.swap(rec, this.world.tick, kind, other);
    this.tend(rec);
  }

  /** Whether the station in `slot` of `t` is under water where it burns: its middle, and the foot of one that stays dry. */
  private drowned(t: ChunkTable, slot: number, kind: number): boolean {
    const reg = this.world.reg;
    if (reg.stationWet[kind] === 1) return false;
    const y = t.y[slot]!;
    return y < this.world.hf.waterTop(t.x[slot]!, y, t.z[slot]!) || (reg.dry[kind] === 1 && this.footWet(t, slot, kind));
  }

  /**
   * Whether the foot of the structure in `slot` of `t` is below the surface of the water at its middle or at a corner of
   * its box: the sea's, or a lake's where the box reaches over the lake's squares, where no dry shell holds it out.
   */
  private footWet(t: ChunkTable, slot: number, kind: number): boolean {
    const reg = this.world.reg;
    const hf = this.world.hf;
    const foot = t.y[slot]! - reg.halfY[kind]!;
    frameOf(t.yaw[slot]!, t.twAt(slot));
    // The frame's +X is (cos, -sin) in the world and its +Z is (sin, cos).
    const hx = reg.halfX[kind]! * frame.stretch;
    const hz = reg.halfZ[kind]! * frame.stretch;
    const [x, z, c, s] = [t.x[slot]!, t.z[slot]!, frame.cos, frame.sin];
    for (const [a, b] of CORNERS) if (foot < hf.waterTop(x + a * hx * c + b * hz * s, foot, z - a * hx * s + b * hz * c)) return true;
    return false;
  }

  /** A deadline of its kind came due. */
  due(pid: number, stamp: number): void {
    const rec = this.records.byPid.get(pid);
    if (!rec?.fire || rec.fire.due !== stamp) return;
    // Items.inv() advances the fire, the same path as a player opening it.
    rec.fire.due = 0;
    this.items.inv(rec);
  }
}

export function workbench(reg: Registry, rec: EntityRecord): number {
  if (rec.at >= 0) return rec.kind;
  if (!rec.team || rec.dead || rec.out || reg.ids[rec.kind] !== "core:equus" || reg.ids[rec.saddle] !== "core:saddle_equus") return 0;
  return reg.index.get("core:mortar") ?? 0;
}

/**
 * Registers what a session is told of the station it has open (OWN_STATION). It is sent when the station, its queue, the
 * tick its fire is due to go out or what its fire makes by itself changed: the station's kind and ref, that tick (0 when it
 * does not burn), its lanes, then its jobs. Kind 0 once, with ref and tick 0 and no lanes or jobs, when what it has open is
 * no longer a station. It follows the open box's slots.
 */
export function tellStation(game: GameServer, records: Records): void {
  game.own.group(OWN_STATION, (c) => sendStation(game, c, c.open === 0 ? null : (records.byPid.get(c.open) ?? null)));
}

/** `open` is the box the session has open: the open box's kinds, sent before this one, have closed one it may not have open. */
function sendStation(game: GameServer, c: Client, open: EntityRecord | null): void {
  const kind = open ? workbench(game.world.reg, open) : 0;
  const def = game.world.reg.defs[kind];
  const station = open && def?.type === "structure" && def.class === "station" ? open : null;
  const fire = station?.fire ?? null;
  const lanes = (fire?.lanes ?? []).slice(0, 255);
  // The tick each lane's unit is done, worked out from the fire as it was last advanced; 0 says it waits, for what it needs
  // or for room.
  const ends = lanes.map((l) => laneEnd(game.world.reg, station!, l));
  // What the session was last told: the station's record id, its progVersion, its out tick and its lanes.
  const now = station ? `${station.pid}:${kind}:${station.progVersion}:${fire ? fire.out : 0}:${lanes.map((l, k) => `${l.item}/${ends[k]}`).join(",")}` : "";
  if (now === ((c.sent[OWN_STATION] as string | undefined) ?? "")) return;
  c.sent[OWN_STATION] = now;
  const w = game.beginOwn(OWN_STATION);
  w.u16(station ? kind : 0);
  w.u32(station ? (station.at < 0 ? 0x80000000 | station.pid : station.at) : 0);
  w.u32(fire ? fire.out : 0);
  w.u8(lanes.length);
  for (let k = 0; k < lanes.length; k++) {
    w.u16(lanes[k]!.item);
    w.u32(ends[k]!);
  }
  const jobs = station ? station.jobs : [];
  w.u8(jobs.length);
  for (const j of jobs) {
    w.u16(j.item);
    w.u8(j.left > 255 ? 255 : j.left);
    w.u32(j.doneAt);
    w.u32(j.rest ?? 0);
  }
  game.endOwn(c);
}
