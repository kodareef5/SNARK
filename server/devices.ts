// Devices: kinds of structure a module binds behaviour to (server/api/device.ts). A device is its piece's fixture record,
// made as the piece is set down, so its id is the record's pid and lasts through a restart and a fall.
//
// Nothing here runs per device per tick. The index is kept by Build's placed, leaving and landed signals and by tribe
// merges. A module's handlers are queued and run from this system's row, never inside a build request or a shot. The one
// thing looked at each tick is the panels open, which close when their survivor walks out of reach, dies or loses access.

import { wireRow, type DeviceDef, type DeviceGone, type DeviceSky, type DeviceIndex, type DeviceLock, type DeviceUser, type DeviceView, type Panel, type PanelRow } from "./api/device.ts";
import type { Plain } from "./api/event.ts";
import { BitWriter, utf8Length, fitBytes } from "../shared/net/codec.ts";
import { PANEL_BYTES, writePanel, type WireRow } from "../shared/net/panel.ts";
import { MAX_NAME_BYTES, OWN_PANEL, RESULT_INVALID, RESULT_OK, SESSION_ALIVE } from "../shared/net/protocol.ts";
import { stanceEye } from "../shared/sim/character.ts";
import { ACT_REACH } from "../shared/world/upkeep.ts";
import { GONE_TAKEN } from "../shared/world/structures.ts";
import type { Build } from "./build.ts";
import type { Fixtures } from "./fixtures.ts";
import type { Client, GameServer } from "./game.ts";
import { part, type EntityRecord, type Records } from "./records.ts";
import { saved } from "./saved.ts";
import { Signal } from "./signal.ts";
import type { ServerWorld } from "./world.ts";

/** The most bytes a device's bag takes as JSON. */
export const DEVICE_BAG_BYTES = 2048;

/** What a device keeps on its fixture record: its module's bag, the bag as last accepted, and the name its owners gave it. */
export const DEVICE = part(() => ({ bag: {} as Record<string, Plain>, json: "{}", name: "" }));

saved({
  name: "device",
  has: (rec) => {
    const d = rec.part(DEVICE);
    return d !== undefined && (d.json !== "{}" || d.name !== "");
  },
  write(rec, w) {
    const d = rec.part(DEVICE)!;
    w.string(d.json);
    w.string(d.name);
  },
  read(rec, r) {
    const d = rec.own(DEVICE);
    d.json = r.string(DEVICE_BAG_BYTES);
    d.name = r.string(MAX_NAME_BYTES);
    try {
      d.bag = JSON.parse(d.json) as Record<string, Plain>;
    } catch {
      [d.bag, d.json] = [{}, "{}"];
    }
  },
});

export interface PadTrip {
  from: number;
  to: number;
  valid(): boolean;
}

export interface DevicesContext {
  readonly world: ServerWorld;
  readonly game: GameServer;
  readonly records: Records;
  readonly fixtures: Fixtures;
  readonly build: Build;
  /** A survivor's 17-digit ID, or "" for none. */
  idOf(pid: number): string;
  tell(pid: number, text: string): void;
  log(line: string): void;
}

const EMPTY: readonly Device[] = Object.freeze([]);

/** One module's def: its kinds, its actions, and its devices by tribe and by kind. */
class Bound implements DeviceIndex {
  readonly all: Device[] = [];
  readonly byTeam = new Map<number, Device[]>();
  readonly byTeamKind = new Map<number, Map<number, Device[]>>();
  readonly kinds: ReadonlySet<number>;
  readonly actions: readonly string[];
  readonly module: string;
  readonly def: DeviceDef;
  private readonly host: Devices;

  constructor(module: string, def: DeviceDef, kinds: Set<number>, host: Devices) {
    this.module = module;
    this.def = def;
    this.kinds = kinds;
    this.actions = def.actions ?? [];
    this.host = host;
  }

  get(id: number): DeviceView | null {
    const d = this.host.byId.get(id);
    return d && d.bound === this ? d : null;
  }

  atRef(ref: number): DeviceView | null {
    const d = this.host.at(ref) as Device | null;
    return d && d.bound === this ? d : null;
  }

  of(team: number, kind?: string): readonly DeviceView[] {
    if (kind === undefined) return this.byTeam.get(team) ?? EMPTY;
    const k = this.host.kindOf(kind);
    return (k >= 0 && this.byTeamKind.get(team)?.get(k)) || EMPTY;
  }

  count(team: number, kind?: string): number {
    return this.of(team, kind).length;
  }

  near(x: number, z: number, r: number): readonly DeviceView[] {
    const out: Device[] = [];
    const r2 = r * r;
    for (const d of this.all) {
      const dx = d.x - x, dz = d.z - z;
      if (dx * dx + dz * dz <= r2) out.push(d);
    }
    return out;
  }

  put(d: Device): void {
    this.all.push(d);
    add(this.byTeam, d.held, d);
    let kinds = this.byTeamKind.get(d.held);
    if (!kinds) this.byTeamKind.set(d.held, (kinds = new Map()));
    add(kinds, d.k, d);
  }

  take(d: Device): void {
    cut(this.all, d);
    cut(this.byTeam.get(d.held), d);
    cut(this.byTeamKind.get(d.held)?.get(d.k), d);
  }
}

function add<K>(m: Map<K, Device[]>, key: K, d: Device): void {
  const list = m.get(key);
  if (list) list.push(d);
  else m.set(key, [d]);
}

function cut(list: Device[] | undefined, d: Device): void {
  const at = list ? list.indexOf(d) : -1;
  if (at >= 0) list!.splice(at, 1);
}

/** A device. Its place, kind and tribe are its piece's while it stands, and as it last stood once it has gone or while it falls. */
class Device implements DeviceView {
  readonly id: number;
  /** Its kind and tribe as the index holds them. */
  k: number;
  held: number;
  powered: boolean;
  /** Whether its piece is gone or in the air, when its place is the one kept below. */
  away = false;
  viewers = 0;
  /** What it last saw of the sky, for a def that looks. */
  sky: DeviceSky | null = null;
  private sx = 0;
  private sy = 0;
  private sz = 0;
  private syaw = 0;
  readonly bound: Bound;
  readonly rec: EntityRecord;
  private readonly host: Devices;

  constructor(bound: Bound, rec: EntityRecord, host: Devices) {
    this.bound = bound;
    this.rec = rec;
    this.host = host;
    this.id = rec.pid;
    this.k = host.kindAt(rec.at);
    this.held = host.ownerAt(rec.at);
    this.powered = host.isTwin(this.k);
  }

  /** Its piece's ref, or -1 while it has none. */
  get ref(): number {
    return this.away ? -1 : this.rec.at;
  }

  get kind(): string {
    return this.host.world.reg.ids[this.k]!;
  }

  get team(): number {
    return this.held;
  }

  get x(): number {
    const at = this.ref;
    return at < 0 ? this.sx : this.host.world.structs.chunks[at >>> 16]!.x[at & 65535]!;
  }

  get y(): number {
    const at = this.ref;
    return at < 0 ? this.sy : this.host.world.structs.chunks[at >>> 16]!.y[at & 65535]!;
  }

  get z(): number {
    const at = this.ref;
    return at < 0 ? this.sz : this.host.world.structs.chunks[at >>> 16]!.z[at & 65535]!;
  }

  get yaw(): number {
    const at = this.ref;
    return at < 0 ? this.syaw : this.host.world.structs.chunks[at >>> 16]!.yaw[at & 65535]!;
  }

  get hp(): number {
    const at = this.ref;
    return at < 0 ? 0 : this.host.world.structs.chunks[at >>> 16]!.hp[at & 65535]!;
  }

  get name(): string {
    return this.rec.part(DEVICE)?.name ?? "";
  }

  get bag(): Record<string, Plain> {
    return this.rec.own(DEVICE).bag;
  }

  get lock(): DeviceLock {
    const at = this.ref;
    if (at < 0 || !this.host.fixtures.locked(at)) return "open";
    return this.rec.pin >= 0 ? "pin" : "tribe";
  }

  get readyAt(): number {
    return this.rec.readyAt;
  }

  count(item: string): number {
    const k = this.host.kindOf(item);
    return k > 0 ? (this.rec.inv?.total(k) ?? 0) : 0;
  }

  touch(): void {
    this.host.touched(this);
  }

  swap(kind: string): boolean {
    const to = this.host.kindOf(kind);
    if (to < 0 || !this.bound.kinds.has(to)) return false;
    return to === this.k || this.host.swapTo(this, to);
  }

  setReady(tick: number): void {
    this.rec.readyAt = Math.max(0, Math.floor(tick));
    this.host.records.dirty.add(this.rec.pid);
  }

  rename(name: string): void {
    if (!this.away) this.host.rename(this.rec.at, name);
  }

  remove(): boolean {
    const at = this.ref;
    if (at < 0) return false;
    this.host.world.structs.remove(at, GONE_TAKEN, this.host.world.tick);
    return true;
  }

  /** Keeps where it stands, for the reads made after its piece goes. */
  leave(): void {
    if (this.away) return;
    [this.sx, this.sy, this.sz, this.syaw] = [this.x, this.y, this.z, this.yaw];
    this.away = true;
  }
}

/** A panel a survivor has open: its device and the bytes last sent, or null once it shut. */
interface Open {
  c: Client;
  device: Device | null;
  bytes: Uint8Array | null;
  serial: number;
}

export class Devices {
  readonly world: ServerWorld;
  readonly records: Records;
  readonly fixtures: Fixtures;
  readonly byId = new Map<number, Device>();
  /** A device came, or went: its id and where it stands. For systems that keep something by device (power). */
  readonly onAdded = new Signal<[id: number, ref: number, team: number]>();
  readonly onGone = new Signal<[id: number]>();
  /** Counters: handlers run, and those that threw. */
  ran = 0;
  threw = 0;
  private readonly ctx: DevicesContext;
  /** By structure kind, the def that binds it. */
  private readonly byKind: (Bound | null)[];
  private readonly bounds: Bound[] = [];
  private readonly queue: (() => void)[] = [];
  private readonly panels = new Map<number, Open>();
  private serial = 0;
  private readonly scratch = new BitWriter(PANEL_BYTES * 4);

  constructor(ctx: DevicesContext) {
    this.ctx = ctx;
    this.world = ctx.world;
    this.records = ctx.records;
    this.fixtures = ctx.fixtures;
    this.byKind = new Array<Bound | null>(ctx.world.reg.ids.length).fill(null);
    ctx.game.own.add<number>({
      kind: OWN_PANEL,
      unsent: 0,
      version: (_c, rec) => this.panels.get(rec.pid)?.serial ?? 0,
      write: (w, _c, rec) => w.blob(this.panels.get(rec.pid)?.bytes ?? new Uint8Array(0)),
    });
  }

  /** Binds a module's def. Throws, naming the fault, for a kind that is no device or is bound already. */
  define(module: string, def: DeviceDef): DeviceIndex {
    const reg = this.world.reg;
    const kinds = new Set<number>();
    if (def.kinds.length === 0) throw new Error(`${module}: a device def names at least one kind`);
    if ((def.actions?.length ?? 0) > 255) throw new Error(`${module}: a device def has at most 255 actions`);
    for (const id of def.kinds) {
      const k = reg.index.get(id);
      if (k === undefined || reg.device[k] == null) throw new Error(`${module}: ${id} is no structure with the device facet`);
      const other = this.byKind[k];
      if (other) throw new Error(`${module}: ${id} is bound already, by ${other.module}`);
      kinds.add(k);
    }
    const b = new Bound(module, def, kinds, this);
    for (const k of kinds) this.byKind[k] = b;
    this.bounds.push(b);
    return b;
  }

  /** Once every module is set up: indexes the devices the world holds, and asks each def to resume them. */
  begin(): void {
    this.fixtures.each((ref, rec) => {
      const b = this.byKind[this.kindAt(ref)];
      if (!b || this.byId.has(rec.pid)) return;
      const d = this.adopt(b, rec);
      this.later(b, () => b.def.on.resume?.(d));
    });
  }

  /** A piece set down (Build's placed signal, or an admin's place). */
  placed(byPid: number, ref: number): void {
    const b = this.byKind[this.kindAt(ref)];
    if (!b) return;
    const rec = this.fixtures.ensure(ref);
    if (this.byId.has(rec.pid)) return;
    const d = this.adopt(b, rec);
    this.later(b, () => b.def.on.placed?.(d, byPid));
  }

  /** A piece with a record is going (Build's leaving signal): `how` "" for one falling whole, which lands again. */
  leaving(ref: number, rec: EntityRecord, how: DeviceGone | "", byPid: number): void {
    const d = this.byId.get(rec.pid);
    if (!d) return;
    if (ref >= 0) d.leave();
    if (how !== "") this.drop(d, how, byPid);
  }

  /** A piece that fell whole was set down again with its record. */
  landed(rec: EntityRecord): void {
    const d = this.byId.get(rec.pid);
    if (d) d.away = false;
  }

  /** Everything of team `from` became `to`'s. */
  merged(from: number, to: number): void {
    if (from === to) return;
    for (const b of this.bounds) {
      const list = b.byTeam.get(from);
      if (!list) continue;
      for (const d of [...list]) {
        b.take(d);
        d.held = to;
        b.put(d);
      }
    }
  }

  /** STRUCT_DEVICE, or a use of a device kind, from a survivor already judged in reach, in sight and let in. A RESULT code. */
  act(by: EntityRecord, ref: number, action: number, arg: number, text: string): number {
    const rec = this.fixtures.find(ref);
    const d = rec ? this.byId.get(rec.pid) : undefined;
    if (!d || !(action < d.bound.actions.length)) return RESULT_INVALID;
    const word = d.bound.actions[action]!;
    const user = this.user(by);
    this.later(d.bound, () => {
      if (d.away) return;
      const line = d.bound.def.on.used?.(d, user, word, arg, text) ?? "";
      if (line !== "") this.ctx.tell(user.pid, line);
    });
    return RESULT_OK;
  }

  /** A module can offer pad routes without giving out locked or staff-only destinations. */
  pad(by: EntityRecord, id: number) {
    const d = this.byId.get(id);
    if (!d || d.ref < 0 || !d.bound.def.on.pad) return null;
    try {
      const status = d.bound.def.on.pad(d, this.user(by));
      return status && { ...status, pid: id, team: d.team, name: d.name, x: d.x, z: d.z, ref: d.ref };
    } catch (err) {
      this.threw++;
      this.ctx.log(`module ${d.bound.module} threw in a pad lookup: ${err}`);
      return null;
    }
  }

  *pads(by: EntityRecord) {
    for (const b of this.bounds) if (b.def.on.pad) for (const d of b.all) {
      const pad = this.pad(by, d.id);
      if (pad) yield pad;
    }
  }

  /** The ordinary structure action already checked the survivor's sight, lock and reach. */
  depart(by: EntityRecord, ref: number, trip: PadTrip): number {
    const d = this.byId.get(trip.from), to = this.byId.get(trip.to);
    if (!d || d.ref !== ref || d.bound !== to?.bound || !d.bound.def.on.depart) return RESULT_INVALID;
    this.later(d.bound, () => {
      if (d.ref !== ref || !trip.valid()) return;
      const why = d.bound.def.on.depart!(d, this.user(by), trip.to, () => trip.valid());
      if (why) this.ctx.tell(by.pid, why);
    });
    return RESULT_OK;
  }

  /** Names a device as its owners asked (STRUCT_NAME). A RESULT code. */
  rename(ref: number, name: string): number {
    const rec = this.fixtures.find(ref);
    const d = rec ? this.byId.get(rec.pid) : undefined;
    if (!d) return RESULT_INVALID;
    d.rec.own(DEVICE).name = fitBytes(name.trim(), MAX_NAME_BYTES);
    this.records.dirty.add(d.rec.pid);
    if (d.viewers > 0) this.touched(d);
    return RESULT_OK;
  }

  /** The survivor shut the panel of the device at `ref` itself. */
  shut(pid: number, ref: number): void {
    const open = this.panels.get(pid);
    if (open?.device && open.device.ref === ref) this.close(pid, open);
  }

  /** A device's power came or went. A kind with an `_on` twin of the same def turns into it, and back. False for a ref that is no device. */
  setPower(ref: number, on: boolean): boolean {
    const rec = ref >= 0 ? this.fixtures.find(ref) : null;
    const d = rec ? this.byId.get(rec.pid) : undefined;
    if (!d) return false;
    if (d.powered === on) return true;
    d.powered = on;
    const twin = this.twinOf(d.k, on);
    if (twin >= 0 && d.bound.kinds.has(twin)) this.swapTo(d, twin);
    this.later(d.bound, () => d.bound.def.on.power?.(d, on));
    return true;
  }

  /** The id of the device whose panel a survivor has open, or 0. */
  openFor(pid: number): number {
    return this.panels.get(pid)?.device?.id ?? 0;
  }

  /** The device of a ref, or null. */
  at(ref: number): DeviceView | null {
    const rec = ref >= 0 ? this.fixtures.find(ref) : null;
    return (rec && this.byId.get(rec.pid)) ?? null;
  }

  /** Opens a panel for a survivor, sends it again, or with null shuts it. Throws for a device not the module's or a panel over its bytes. */
  panel(module: string, pid: number, id: number, panel: Panel | null): void {
    const d = this.byId.get(id);
    if (!d || d.bound.module !== module) throw new Error(`${module}: device ${id} is none of its own`);
    const open = this.panels.get(pid);
    if (panel === null) {
      if (open?.device === d) this.close(pid, open);
      return;
    }
    const bytes = this.encode(d, panel);
    const c = this.ctx.game.clients.find((s) => s?.active && !s.closed && s.pid === pid);
    if (!c || d.away) return;
    if (open?.device && open.device !== d) open.device.viewers--;
    if (open?.device !== d) d.viewers++;
    this.panels.set(pid, { c, device: d, bytes, serial: ++this.serial });
  }

  /** Runs the handlers queued, and shuts the panels whose survivor walked off, died or lost access. Call once a tick. */
  step(): void {
    for (let i = 0; i < this.queue.length; i++) this.queue[i]!();
    this.queue.length = 0;
    if (this.panels.size > 0) this.watch();
  }

  /** The content index of a kind's id, or -1. */
  kindOf(id: string): number {
    return this.world.reg.index.get(id) ?? -1;
  }

  kindAt(ref: number): number {
    const t = ref >= 0 ? this.world.structs.chunks[ref >>> 16] : undefined;
    const slot = ref & 65535;
    return t && slot < t.high ? t.kind[slot]! : 0;
  }

  ownerAt(ref: number): number {
    const t = ref >= 0 ? this.world.structs.chunks[ref >>> 16] : undefined;
    return t ? t.owner[ref & 65535]! : 0;
  }

  /** Whether a kind is an `_on` twin: a device made in one is taken as powered until told otherwise. */
  isTwin(k: number): boolean {
    const id = this.world.reg.ids[k] ?? "";
    return id.endsWith("_on") && this.world.reg.index.has(id.slice(0, -3));
  }

  /** Turns a device into another kind of its def. False where the piece would not take it. */
  swapTo(d: Device, to: number): boolean {
    const from = d.k;
    if (d.away || !this.ctx.build.swapKind(d.rec.at, to)) return false;
    d.bound.take(d);
    d.k = to;
    d.bound.put(d);
    const [was, now] = [this.world.reg.ids[from]!, this.world.reg.ids[to]!];
    this.later(d.bound, () => d.bound.def.on.swapped?.(d, was, now));
    if (d.viewers > 0) this.touched(d);
    return true;
  }

  /** What a device that looks at the sky sees changed (server/open-sky.ts). */
  skyChanged(id: number, sky: DeviceSky): void {
    const d = this.byId.get(id);
    if (!d) return;
    d.sky = { open: sky.open, clear: sky.clear, sides: sky.sides, trees: sky.trees };
    this.later(d.bound, () => {
      if (!d.away) d.bound.def.on.sky?.(d, sky.open, sky.clear, sky.sides);
    });
    if (d.viewers > 0) this.touched(d);
  }

  /** Something else changed a device's kind in place (a station lit or put out): its index follows, and its def hears `swapped`. */
  rekinded(rec: EntityRecord, from: number, to: number): void {
    const d = this.byId.get(rec.pid);
    if (!d || d.k === to) return;
    d.bound.take(d);
    d.k = to;
    d.bound.put(d);
    const [was, now] = [this.world.reg.ids[from]!, this.world.reg.ids[to]!];
    this.later(d.bound, () => d.bound.def.on.swapped?.(d, was, now));
    if (d.viewers > 0) this.touched(d);
  }

  /** A device's bag changed: it is checked, kept and saved, and its open panels are made again. A bag over its bytes is put back. */
  touched(d: Device): void {
    const state = d.rec.own(DEVICE);
    let json: string;
    try {
      json = JSON.stringify(state.bag);
    } catch (err) {
      json = "";
      this.ctx.log(`[${d.bound.module}] device ${d.id}: its bag is not plain values (${err instanceof Error ? err.message : String(err)}), so the change was not kept`);
    }
    if (json !== "" && utf8Length(json) > DEVICE_BAG_BYTES) {
      this.ctx.log(`[${d.bound.module}] device ${d.id}: its bag would be ${utf8Length(json)} bytes, over ${DEVICE_BAG_BYTES}, so the change was not kept`);
      json = "";
    }
    if (json === "") state.bag = JSON.parse(state.json) as Record<string, Plain>;
    else if (json !== state.json) {
      state.json = json;
      this.records.dirty.add(d.rec.pid);
    }
    const remake = d.bound.def.on.panel;
    if (d.viewers === 0 || !remake) return;
    this.later(d.bound, () => {
      for (const [pid, open] of this.panels) {
        if (open.device !== d) continue;
        const rec = this.records.byPid.get(pid);
        const p = rec ? remake(d, this.user(rec)) : null;
        if (p === null) this.close(pid, open);
        else this.panel(d.bound.module, pid, d.id, p);
      }
    });
  }

  private adopt(b: Bound, rec: EntityRecord): Device {
    const d = new Device(b, rec, this);
    this.byId.set(d.id, d);
    b.put(d);
    this.onAdded.emit(d.id, rec.at, d.held);
    return d;
  }

  private drop(d: Device, how: DeviceGone, byPid: number): void {
    if (!this.byId.delete(d.id)) return;
    d.leave();
    d.bound.take(d);
    for (const [pid, open] of this.panels) if (open.device === d) this.close(pid, open);
    this.onGone.emit(d.id);
    this.later(d.bound, () => d.bound.def.on.removed?.(d, how, byPid));
  }

  private twinOf(k: number, on: boolean): number {
    const id = this.world.reg.ids[k]!;
    if (on) return this.kindOf(`${id}_on`);
    return id.endsWith("_on") ? this.kindOf(id.slice(0, -3)) : -1;
  }

  private user(rec: EntityRecord): DeviceUser {
    return { pid: rec.pid, id: this.ctx.idOf(rec.pid), name: rec.name, team: rec.team };
  }

  private later(b: Bound, fn: () => void): void {
    this.queue.push(() => {
      this.ran++;
      try {
        fn();
      } catch (err) {
        this.threw++;
        this.ctx.log(`module ${b.module} threw in a device handler: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
  }

  private close(pid: number, open: Open): void {
    if (open.device) open.device.viewers--;
    open.device = null;
    open.bytes = null;
    open.serial = ++this.serial;
  }

  private watch(): void {
    const { world, build } = this.ctx;
    const { ents, reg } = world;
    for (const [pid, open] of this.panels) {
      const d = open.device;
      if (!d) continue;
      const c = open.c, rec = this.records.byPid.get(pid), ref = d.ref;
      const e = c.ent;
      let keep = !!rec && c.active && !c.closed && c.pid === pid && c.state === SESSION_ALIVE && e >= 0 && !rec.dead && !rec.out && ref >= 0;
      if (keep) {
        const k = d.k;
        const far = Math.hypot(ents.x[e]! - d.x, ents.y[e]! + stanceEye(reg.move[ents.kind[e]!]!, ents.stance[e]!) - d.y, ents.z[e]! - d.z);
        keep = far <= ACT_REACH + Math.hypot(reg.halfX[k]!, reg.halfY[k]!, reg.halfZ[k]!) && build.keeps(c, ref);
      }
      if (!keep) this.close(pid, open);
    }
  }

  private encode(d: Device, p: Panel): Uint8Array {
    const rows = p.rows.map((row) => this.wire(d.bound, row));
    const w = this.scratch;
    w.reset();
    writePanel(w, { device: d.id, ref: d.rec.at, title: p.title, rows });
    const bytes = w.bytes();
    if (bytes.length > PANEL_BYTES) throw new Error(`${d.bound.module}: a panel is ${bytes.length} bytes, over ${PANEL_BYTES}`);
    return bytes.slice();
  }

  private wire(b: Bound, row: PanelRow): WireRow {
    if (row.type === "text") return wireRow(row, 0);
    const action = b.actions.indexOf(row.action);
    if (action < 0) throw new Error(`${b.module}: a panel row names "${row.action}", which is no action of its def`);
    return wireRow(row, action);
  }
}
