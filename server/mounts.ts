// Mounts: structures that acquire and fire (server/api/mounts.ts), a turret's engine. A module arms a device as a mount;
// what it does each tick is here, in typed columns by slot.
//
// Targets wake mounts, not the other way round. A grid of 32 m cells lists the mounts whose reach touches each cell, with
// the one team they all belong to and the classes any of them fires on. Each tick a sixth of the awake bodies and survivors
// read their own cell: an empty cell, a cell of their own team's or of classes nobody wants ends it there. Otherwise the
// body offers itself to the mounts there. A mount offered something is hot for 30 ticks and picks a target every 6; a mount
// nobody came near costs nothing. A shot is the sight test: it is cast and spent, and two that end short drop the target.
// At most `castsPerTick` casts a tick are made, from a turning start; a shot that does not fit waits a tick.
//
// Clients are told rows ("mount M fires at E since T") on change, never a shot: each side finds the shot ticks from the
// row (shared/sim/mount.ts). The magazine is one count, pulled a stack at a time from the mount's inventory.

import { concealed } from "./basilisk.ts";
import type { MountSettings, MountState, MountTuning, MountView, MountsApi, TargetMode } from "./api/mounts.ts";
import { TARGET_MODES, TARGET_RIDDEN, TARGET_SURVIVOR, TARGET_TAME, TARGET_WILD } from "./api/mounts.ts";
import type { StructureDef } from "../shared/content/defs.ts";
import { handleIndex } from "../shared/ids.ts";
import type { MountFacet } from "../shared/content/kinds/structures.ts";
import { HUMAN } from "../shared/anim/human.ts";
import { MOUNT_RANGES, MOUNT_EMPTY, MOUNT_FIRING, MOUNT_HOLDING, MOUNT_IDLE, SHOT_UNITS, aimMount, lead, periodUnits, rateUnits, shotAt, shotTick } from "../shared/sim/mount.ts";
import { MOUNT_ROWS, writeMountRow, writeMountsHead, writeOwnMount } from "../shared/net/mounts.ts";
import { OWN_MOUNT, S_MOUNTS, RESULT_DENIED, RESULT_OK, RESULT_WAIT, TEXT_NOTICE } from "../shared/net/protocol.ts";
import { TICK_RATE, YAW_UNITS } from "../shared/coords.ts";
import { F_ALIVE, F_GROUNDED } from "../shared/sim/entities.ts";
import { MF_DOWN, MODE_WALK, stanceEye } from "../shared/sim/character.ts";
import { AIM_SHARE, aimPoint } from "../shared/anim/aim-point.ts";
import { AnimState, bodySeed } from "../shared/anim/pose.ts";
import { youngScale } from "../shared/sim/breeding.ts";
import { HIT_NONE, castWorld, rayHit } from "../shared/world/ray.ts";
import type { Combat } from "./combat.ts";
import type { Devices } from "./devices.ts";
import { event, type Bus } from "./events/bus.ts";
import type { Client, GameServer } from "./game.ts";
import type { Items } from "./items.ts";
import type { Projectiles } from "./projectiles.ts";
import { part, type EntityRecord, type Records } from "./records.ts";
import { saved } from "./saved.ts";
import { rowOf } from "./settings/catalog.ts";
import type { Rules } from "./settings/rules.ts";
import type { ServerWorld } from "./world.ts";

/** Metres a grid cell is across. */
export const MOUNT_CELL = 32;
/** Sight probes for proposed routes have their own budget per tick. Unchecked approaches stay suspect. */
const ROUTE_SIGHTS = 48;
/** A route can reuse its sight probes for a second while the same cover stands. */
const ROUTE_MEMORY = 30;
/** One route leg checks the terrain and cover along runs no longer than these metres. */
const ROUTE_STEP = 8;

/** The target rules and aim height a traveler would have at a proposed point. */
export interface MountTraveler {
  kind: number;
  team: number;
  cls: number;
  low: number;
  high: number;
  height: number;
}

interface RoutePoint { x: number; z: number; y?: number }

/** Ticks between a hot mount's picks, and the share of bodies that offer themselves each tick (one in this many). */
export const ACQUIRE_TICKS = 6;
/** Ticks a mount stays hot after it was last offered something. */
export const HOT_TICKS = 30;
/** Offers all bodies may make in a tick. */
export const OFFERS_MOST = 4096;
/** A challenger must score this many times the held target's. */
const CHALLENGE = 1.25;
/** Targets a mount remembers it could not see, and for how many ticks. */
const BLIND = 4;
const BLIND_TICKS = 90;
/** Rounds in flight a mount remembers it could not see, for how many ticks, and the looks for them a tick allows. */
const HIDDEN_ROUNDS = 2;
const HIDDEN_TICKS = 6;
const INTERCEPT_LOOKS = 4;
/** Mounts judged again against the hard limit in a tick, after a removal; the rest wait for the next. */
const JUDGED_MOST = 64;
/** Ticks within which taking up again the target let go keeps the shots' times and tells no new row. */
const REPICK_TICKS = 12;
/** Metres a target unseen moves before it is looked at again. */
const BLIND_MOVE = 1;
/** Candidates a mount keeps between picks. */
const CANDIDATES = 4;
/** Shots in a row that end this short of the target drop it. */
const SHORT_MOST = 2;
const SHORT_BY = 1;
/** Metres within which a session is told a mount's rows. */
export const MOUNT_TOLD = 260;
/** Ticks between a mount's rows: at most five a second. */
const ROW_TICKS = 6;
/** Ticks between the late looks a session takes for mounts it came near. */
const LATE_TICKS = 16;
/** Ticks between the open panel's magazine sends: four a second. */
const OWN_TICKS = 8;
/** Ticks between tries of an empty mount's inventory while bodies come near it. */
const EMPTY_RETRY = 30;
/** Bodies whose aim point a tick remembers, by entity index: a power of two. */
const AIMED = 64;
/** Metres a placement's rays look out for a field of fire. */
const SEE_OUT = 4;
const MODE_NAMES = Object.keys(TARGET_MODES) as TargetMode[];
/** A rocket or grenade in the air outranks every body. */
const CLASS_EXPLOSIVE = 16;

const F_ENABLED = 1;
const F_POWERED = 2;
const F_LIMITED = 4;
const F_AWAY = 8;
const F_BOLT = 16;
const F_INTERCEPTS = 32;

const ITEM_MOVE = event("item.move");
/** Metres and sight checks a manual inventory transfer can ask for. */
const STOCK_REACH = 30, STOCK_CHECKS = 128;
const MOUNT_KILL = event("mount.kill");
const MOUNT_EMPTIED = event("mount.empty");
const MOUNT_DESTROYED = event("mount.destroyed");

/** What a mount keeps on its fixture record: its settings and its magazine. */
export const MOUNT = part(() => ({ armed: false, enabled: true, range: 1, mode: 0, warning: 0, include: [] as string[], exclude: [] as string[], lo: 0, hi: 0, magazine: 0 }));

saved({
  name: "mount",
  has: (rec) => rec.part(MOUNT)?.armed === true,
  write(rec, w) {
    const m = rec.part(MOUNT)!;
    w.u8(m.range);
    w.u8(m.mode);
    w.u8(m.warning);
    w.u16(m.lo);
    w.u16(m.hi);
    w.u32(m.magazine);
    for (const list of [m.include, m.exclude]) {
      w.u8(list.length);
      for (const s of list) w.string(s);
    }
    w.bool(m.enabled);
  },
  read(rec, r) {
    const m = rec.own(MOUNT);
    m.armed = true;
    m.range = Math.min(2, r.u8());
    m.mode = Math.min(MODE_NAMES.length - 1, r.u8());
    m.warning = r.u8();
    m.lo = r.u16();
    m.hi = r.u16();
    m.magazine = r.u32();
    const lists: string[][] = [];
    for (let k = 0; k < 2; k++) {
      const n = r.u8(), list: string[] = [];
      for (let i = 0; i < n; i++) list.push(r.string(64));
      lists.push(list);
    }
    [m.include, m.exclude] = [lists[0]!, lists[1]!];
    m.enabled = r.remainingBits === 0 || r.bool();
  },
});

type MountPart = ReturnType<typeof MOUNT.make>;

export interface MountsContext {
  readonly world: ServerWorld;
  readonly game: GameServer;
  readonly records: Records;
  readonly items: Items;
  readonly projectiles: Projectiles;
  readonly combat: Combat;
  readonly devices: Devices;
  readonly rules: Rules;
  readonly bus: Bus;
  /** Indices of the awake bodies, in the first `count()` entries. */
  awake(): Int32Array;
  awakeCount(): number;
  /** Whether a creature has a rider. */
  ridden(e: number): boolean;
  tribeName(team: number): string;
  /** A cache dropped at a place, for what a magazine gives back that its inventory cannot hold. */
  spill(x: number, y: number, z: number, name: string): EntityRecord;
}

/** What one session was told: the row number each mount was last told it at. */
interface Told {
  rows: Map<number, number>;
}

const DEFAULT_TUNING: MountTuning = {
  damage: 1, rate: 1, range: 1, ammoPerShot: 1, castsPerTick: 16, perTarget: 0, intercepts: true, harmsStructures: false, requirePower: true,
  classes: TARGET_SURVIVOR | TARGET_RIDDEN | TARGET_TAME | TARGET_WILD, limit: 100, limitRange: 100, hardLimit: false, pve: false,
};

export class Mounts {
  /** Counters for tests and benches: offers made, casts made, shots fired, shots that waited a tick. */
  offers = 0;
  casts = 0;
  shots = 0;
  slipped = 0;
  intercepted = 0;
  /** Shots that struck a body. */
  hits = 0;
  tuning: MountTuning = { ...DEFAULT_TUNING };
  private readonly ctx: MountsContext;
  private cap = 0;
  private top = 0;
  private readonly free: number[] = [];
  readonly bySlot = new Map<number, number>();
  /** By device id, the slot. */
  readonly byId = new Map<number, number>();
  private recs: (EntityRecord | null)[] = [];
  private facets: (MountFacet | null)[] = [];
  private include: (Set<number> | null)[] = [];
  private exclude: (Set<number> | null)[] = [];
  private ref = new Int32Array(0);
  private kind = new Uint16Array(0);
  private team = new Uint32Array(0);
  private px = new Float32Array(0);
  private py = new Float32Array(0);
  private pz = new Float32Array(0);
  private reach = new Float32Array(0);
  private mask = new Uint8Array(0);
  private flags = new Uint8Array(0);
  private warn = new Uint16Array(0);
  private lo = new Uint16Array(0);
  private hi = new Uint16Array(0);
  private ammo = new Uint32Array(0);
  private rounds = new Uint16Array(0);
  private weapon = new Uint16Array(0);
  private round = new Uint16Array(0);
  private magItem = new Uint16Array(0);
  private period = new Uint32Array(0);
  private fwd = new Float32Array(0);
  private up = new Float32Array(0);
  private turn = new Float32Array(0);
  private speed = new Float32Array(0);
  private target = new Int32Array(0);
  private targetGen = new Uint16Array(0);
  private targetClass = new Uint8Array(0);
  private targetScore = new Float32Array(0);
  private state = new Uint8Array(0);
  private began = new Float64Array(0);
  private shotK = new Uint32Array(0);
  private due = new Int32Array(0);
  private firedAt = new Int32Array(0);
  private fireAt = new Int32Array(0);
  private short = new Uint8Array(0);
  private cand = new Int32Array(0);
  private candGen = new Uint16Array(0);
  private candScore = new Float32Array(0);
  private candClass = new Uint8Array(0);
  private candN = new Uint8Array(0);
  private hotUntil = new Int32Array(0);
  private inHot = new Uint8Array(0);
  private emptyAt = new Int32Array(0);
  private savedAt = new Int32Array(0);
  /** What clients were last told of each mount: its state, target handle and start, with the row's number. */
  private toldState = new Uint8Array(0);
  private toldTarget = new Uint32Array(0);
  private toldBegan = new Float64Array(0);
  private row = new Float64Array(0);
  private rowAt = new Int32Array(0);
  private pending = new Uint8Array(0);
  private ownStamp = new Uint32Array(0);
  private ownDirty = new Uint8Array(0);
  private rowNumber = 0;
  private readonly owned: number[] = [];
  private readonly stockAt = new WeakMap<Client, number>();
  /** Rows told and not yet taken back, over every session: none, and a quiet tick tells nobody anything. */
  private toldRows = 0;
  /** Hot mounts: offered something lately, or holding or firing. */
  private hot: number[] = [];
  /** Mounts whose row waits for its turn, and those told this tick. */
  private waiting: number[] = [];
  private toldNow: number[] = [];
  /** Mounts not idle as last told: what a session that comes near is told. */
  private live = new Set<number>();
  /** Mounts firing on each target, for `perTarget`. */
  private onTarget = new Map<number, number>();
  // The grid.
  private cellsX = 0;
  private cellsZ = 0;
  private cellCount = new Uint16Array(0);
  private cellTeam = new Int32Array(0);
  private cellMask = new Uint8Array(0);
  private cellList: (number[] | undefined)[] = [];
  /** Per cell: the team counted, how many of it, how many of others, and how many want each class. */
  private cellLead = new Int32Array(0);
  private cellLeadN = new Uint16Array(0);
  private cellOther = new Uint16Array(0);
  private cellBits = new Uint16Array(0);
  /** Per slot: the cells it is filed in and its place in each. */
  private slotCells: (number[] | undefined)[] = [];
  private slotAt: (number[] | undefined)[] = [];
  /** Mounts by the cell they stand in, for what is near a place, and where each is filed. */
  private standList: (number[] | undefined)[] = [];
  private standCell = new Int32Array(0);
  private standAt = new Int32Array(0);
  private filedTeam = new Uint32Array(0);
  private filedMask = new Uint8Array(0);
  private castsLeft = 0;
  /** Sight checks picks may make this tick: a budget apart from the shots'. */
  private sightsLeft = 0;
  private interceptsLeft = 0;
  private turnAt = 0;
  private offersLeft = 0;
  private rate256 = 256;
  private readonly told = new Map<Client, Told>();
  private readonly creature: Uint8Array;
  private readonly human: Uint8Array;
  private readonly aim = new Float64Array(3);
  private readonly dir = [0, 0, 1];
  private readonly o3 = new Float64Array(3);
  private readonly p3 = new Float64Array(3);
  private readonly v3 = new Float64Array(3);

  constructor(ctx: MountsContext) {
    this.ctx = ctx;
    const reg = ctx.world.reg;
    this.creature = Uint8Array.from(reg.defs, (d, k) => (d?.type === "species" && d.skeleton !== HUMAN.id && !reg.vehicle[k] ? 1 : 0));
    this.human = Uint8Array.from(reg.defs, (d, k) => (d?.type === "species" && d.skeleton === HUMAN.id && !reg.vehicle[k] ? 1 : 0));
    this.cellsX = Math.max(1, Math.ceil(ctx.world.hf.sizeX / MOUNT_CELL));
    this.cellsZ = Math.max(1, Math.ceil(ctx.world.hf.sizeZ / MOUNT_CELL));
    const cells = this.cellsX * this.cellsZ;
    this.cellCount = new Uint16Array(cells);
    this.cellTeam = new Int32Array(cells);
    this.cellMask = new Uint8Array(cells);
    this.cellList = new Array<number[] | undefined>(cells);
    this.cellLead = new Int32Array(cells);
    this.cellLeadN = new Uint16Array(cells);
    this.cellOther = new Uint16Array(cells);
    this.cellBits = new Uint16Array(cells * 4);
    this.standList = new Array<number[] | undefined>(cells);
    this.grow(64);
    ctx.world.structs.onFrameMoved.on((_gid, refs) => {
      const moved = new Map<number, number>();
      for (const [from, to] of refs) {
        const s = this.bySlot.get(from);
        if (s === undefined) continue;
        this.leaveSlot(s);
        moved.set(s, to);
      }
      for (const [s, ref] of moved) this.takeSlot(s, ref);
    });
    ctx.combat.onMountKill.on((killer, victim) => {
      const s = this.byId.get(killer.pid);
      if (s === undefined) return;
      ctx.bus.after(MOUNT_KILL, { mount: killer.pid, kind: reg.ids[this.kind[s]!]!, team: this.team[s]!, victim: victim.pid, victimKind: reg.ids[victim.kind] ?? "", victimTeam: victim.team });
    });
    ctx.combat.nameOf = (by) => {
      const s = this.byId.get(by.pid);
      const label = s === undefined ? by.name : (by.name || "turret");
      const tribe = this.ctx.tribeName(by.team);
      return tribe !== "" ? `${tribe}'s ${label}` : label;
    };
    ctx.game.own.add<number>({
      kind: OWN_MOUNT,
      unsent: 0,
      version: (_c, rec) => {
        const s = this.byId.get(ctx.devices.openFor(rec.pid));
        return s === undefined ? 0 : (s + 1) * 65536 + (this.ownStamp[s]! & 65535);
      },
      write: (w, _c, rec) => {
        const s = this.byId.get(ctx.devices.openFor(rec.pid));
        if (s === undefined) return writeOwnMount(w, false);
        writeOwnMount(w, true, this.ref[s]!, this.state[s]!, (this.flags[s]! & F_POWERED) !== 0 || !this.tuning.requirePower, (this.flags[s]! & F_LIMITED) !== 0, this.ammo[s]!, this.stored(s), (this.flags[s]! & F_ENABLED) !== 0, this.recs[s]!.own(MOUNT).range);
      },
    });
  }

  /** How many mounts there are. */
  get count(): number {
    return this.byId.size;
  }

  private coverageCount = 0;
  private readonly defenseTiles = new Map<number, number>();
  private routeStamp = 0;
  private routeSeen = new Uint32Array(0);
  private routeTick = -1;
  private routeSights = 0;
  private routeShape = -1;
  private readonly routeCover = new Map<string, boolean>();

  get defended(): boolean {
    return this.coverageCount !== 0;
  }

  /** Whether a ready gun could reach the area that Cast searches for entrances. */
  defendedNear(x: number, z: number, radius: number): boolean {
    if (!this.defended) return false;
    const reach = radius + MOUNT_RANGES[2] * this.tuning.range;
    const tile = 8 * MOUNT_CELL, cols = Math.ceil(this.cellsX / 8), rows = Math.ceil(this.cellsZ / 8);
    for (let j = Math.max(0, Math.floor((z - reach) / tile)); j <= Math.min(rows - 1, Math.floor((z + reach) / tile)); j++) {
      for (let i = Math.max(0, Math.floor((x - reach) / tile)); i <= Math.min(cols - 1, Math.floor((x + reach) / tile)); i++) {
        if (this.defenseTiles.has(j * cols + i)) return true;
      }
    }
    return false;
  }

  private tallyDefense(s: number, by: number): void {
    const cell = this.cellOf(this.px[s]!, this.pz[s]!);
    const tile = Math.floor(Math.floor(cell / this.cellsX) / 8) * Math.ceil(this.cellsX / 8) + Math.floor(cell % this.cellsX / 8);
    const n = (this.defenseTiles.get(tile) ?? 0) + by;
    if (n) this.defenseTiles.set(tile, n);
    else this.defenseTiles.delete(tile);
    this.coverageCount += by;
  }

  /** The same body class and centre used when the firing pass offers this kind. */
  traveler(kind: number, team: number, low: number, high = low, e = -1, ridden = false): MountTraveler | null {
    const world = this.ctx.world, human = this.human[kind] === 1;
    if (!human && this.creature[kind] !== 1) return null;
    const cls = human ? TARGET_SURVIVOR : team === 0 ? TARGET_WILD : ridden ? TARGET_RIDDEN : TARGET_TAME;
    const move = world.reg.move[kind];
    const height = e >= 0 ? this.middle(e) - world.ents.y[e]! : human && move ? move.eyeHeight * AIM_SHARE
      : world.anims[kind]?.rig.mid ?? world.reg.bodyHeight[kind]! * AIM_SHARE;
    return { kind, team, cls, low, high, height };
  }

  /** The greatest depth of exposed travel. A dry gun still has a field of fire if someone reloads it. */
  exposure(from: RoutePoint, to: RoutePoint, who: MountTraveler): number {
    if (!this.defended) return 0;
    const world = this.ctx.world, dx = to.x - from.x, dz = to.z - from.z;
    const length2 = dx * dx + dz * dz;
    if (!Number.isFinite(length2) || !Number.isFinite(from.y ?? 0) || !Number.isFinite(to.y ?? 0)) return Infinity;
    const crossings = Math.ceil(Math.max(Math.abs(dx), Math.abs(dz)) / MOUNT_CELL);
    const steps = Math.max(1, Math.min(crossings, Math.max(this.cellsX, this.cellsZ)));
    const surface = (x: number, z: number) => Math.max(world.hf.heightAt(x, z), world.hf.waterAt(x, z));
    const flying = from.y !== undefined && to.y !== undefined;
    const ay = (from.y ?? 0) - (!flying && from.y !== undefined ? surface(from.x, from.z) : 0);
    const by = (to.y ?? 0) - (!flying && to.y !== undefined ? surface(to.x, to.z) : 0);
    const heightAt = (t: number) => who.height + ay + (by - ay) * t + (flying ? 0 : surface(from.x + dx * t, from.z + dz * t));
    if (this.routeStamp === 0xffffffff) {
      this.routeSeen.fill(0);
      this.routeStamp = 0;
    }
    const stamp = ++this.routeStamp, point = length2 === 0 && from.y === to.y;
    let pointY: number | undefined;
    let best = 0, x = from.x, z = from.z;
    for (let i = 1; i <= steps; i++) {
      const u = i / steps, nx = from.x + dx * u, nz = from.z + dz * u;
      const first = this.cellOf(Math.min(x, nx), Math.min(z, nz)), last = this.cellOf(Math.max(x, nx), Math.max(z, nz));
      const columns = last % this.cellsX - first % this.cellsX;
      for (let row = first; row <= last; row += this.cellsX) {
        for (let cell = row; cell <= row + columns; cell++) {
          if (!(this.cellMask[cell]! & who.cls) || !world.trust.isTarget(this.cellTeam[cell]!, who.team)) continue;
          for (const s of this.cellList[cell]!) {
            if (this.routeSeen[s] === stamp) continue;
            this.routeSeen[s] = stamp;
            if (!(this.mask[s]! & who.cls) || !world.trust.isTarget(this.team[s]!, who.team)) continue;
            if (this.picky[s] && !this.wants(s, who.kind, who.low, who.high)) continue;
            best = point ? this.depthAt(s, x, pointY ??= heightAt(0), z, best) : this.legExposure(s, from, dx, dz, length2, heightAt, best);
          }
        }
      }
      x = nx;
      z = nz;
    }
    return best;
  }

  /** Only the part of the leg that could exceed the depth already found needs sight checks. */
  private legExposure(s: number, from: RoutePoint, dx: number, dz: number, length2: number, heightAt: (t: number) => number, best: number): number {
    const mx = this.px[s]! - from.x, mz = this.pz[s]! - from.z, reach = this.reach[s]!;
    const along = length2 ? (mx * dx + mz * dz) / length2 : 0;
    const nearest = Math.max(0, Math.min(1, along));
    const hx = mx - dx * nearest, hz = mz - dz * nearest, horizontal2 = hx * hx + hz * hz;
    const radius = reach - best;
    if (radius <= 0 || horizontal2 > radius * radius) return best;
    const consider = (t: number, y: number) => { best = this.depthAt(s, from.x + t * dx, y, from.z + t * dz, best); };
    consider(nearest, heightAt(nearest));
    if (best >= reach - Math.sqrt(horizontal2)) return best;
    const offsetX = mx - along * dx, offsetZ = mz - along * dz;
    const span = length2 ? Math.sqrt(Math.max(0, radius * radius - offsetX * offsetX - offsetZ * offsetZ) / length2) : 1;
    const start = Math.max(0, along - span), end = Math.min(1, along + span);
    let t = start, y = heightAt(start);
    const n = Math.max(1, Math.ceil((end - start) * Math.sqrt(length2) / ROUTE_STEP));
    for (let i = 1; i <= n; i++) {
      const next = start + (end - start) * (i / n), ny = heightAt(next);
      const vx = (next - t) * dx, vy = ny - y, vz = (next - t) * dz, run2 = vx * vx + vy * vy + vz * vz;
      if (run2 > 0) {
        const u = Math.max(0, Math.min(1, ((mx - dx * t) * vx + (this.py[s]! - y) * vy + (mz - dz * t) * vz) / run2));
        consider(t + (next - t) * u, y + vy * u);
        // A corner can hide the closest point and leave the approach on either side in sight.
        consider(t, y);
        consider((t + next) * 0.5, (y + ny) * 0.5);
        consider(next, ny);
      }
      t = next;
      y = ny;
    }
    return best;
  }

  private depthAt(s: number, x: number, y: number, z: number, best: number): number {
    const reach = this.reach[s]!, radius = reach - best;
    const dx = this.px[s]! - x, dy = this.py[s]! - y, dz = this.pz[s]! - z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (radius <= 0 || d2 > radius * radius) return best;
    const depth = Math.max(0.001, reach - Math.sqrt(d2));
    return depth > best && this.exposed(s, x, y, z) ? depth : best;
  }

  /** A route's sight starts at the same pivot as a firing check and uses its own allowance. */
  private exposed(s: number, x: number, y: number, z: number): boolean {
    const { world, combat } = this.ctx, fields = combat.fields.table;
    if (this.safe(s) || (fields.safe > 0 && fields.safeAt(x, y, z, world.tick))) return false;
    const ox = this.px[s]!, oy = this.py[s]! + this.up[s]!, oz = this.pz[s]!;
    const dx = x - ox, dy = y - oy, dz = z - oz, d = Math.hypot(dx, dy, dz);
    if (d <= this.fwd[s]!) return true;
    if (fields.rows && fields.ray(combat.passOf(this.recs[s]!), ox, oy, oz, dx / d, dy / d, dz / d, d, world.tick) < d) return false;
    if (this.routeTick !== world.tick) {
      if (Math.floor(this.routeTick / ROUTE_MEMORY) !== Math.floor(world.tick / ROUTE_MEMORY)) this.routeCover.clear();
      this.routeSights = ROUTE_SIGHTS;
      this.routeTick = world.tick;
    }
    const shape = world.structs.shapes + (world.nodes?.shapes ?? 0);
    if (this.routeShape !== shape) {
      this.routeCover.clear();
      this.routeShape = shape;
    }
    const key = `${this.recs[s]!.pid}/${x}/${y}/${z}`, known = this.routeCover.get(key);
    if (known !== undefined) return known;
    if (!this.routeSights) return true;
    this.routeSights--;
    const clear = castWorld(world, ox, oy, oz, dx / d, dy / d, dz / d, d, false, this.ref[s]!) === HIT_NONE || rayHit.t >= d;
    this.routeCover.set(key, clear);
    return clear;
  }

  /** The number of hot mounts, for tests. */
  get hotCount(): number {
    return this.hot.length;
  }

  /** The module's face of the engine (server/api/mounts.ts). */
  api(): MountsApi {
    return {
      arm: (device, settings) => this.arm(device, settings),
      disarm: (id) => this.disarm(id),
      set: (id, settings) => this.set(id, settings),
      get: (id) => this.view(id),
      power: (id, on) => this.power(id, on),
      enable: (id, on) => this.enable(id, on),
      near: (x, z, r) => this.near(x, z, r),
      count: (x, z, r) => this.countNear(x, z, r),
      tune: (values) => this.tune(values),
      refill: (box, r, most) => this.refill(box, r, most),
      sees: (kind, x, y, z) => this.sees(kind, x, y, z),
    };
  }

  /** Takes each mount's facet from the registry now in force, as a change of the content settings makes it. */
  retable(): void {
    const reg = this.ctx.world.reg;
    for (const [, s] of this.byId) {
      const def = reg.defs[this.kind[s]!] as StructureDef | null;
      if (def?.mount) this.facets[s] = def.mount;
      // Its ammunition's slots too: never fewer than reach what it holds.
      if (def?.slots !== undefined) this.ctx.items.resize(this.recs[s]!, def.slots);
      this.settle(s);
    }
  }

  /** Arms a device as a mount, with its saved settings if it has them. "" or why not. */
  arm(device: number, settings: MountSettings): string {
    const d = this.ctx.devices.byId.get(device);
    if (!d || d.ref < 0) return "There is no such device standing.";
    const def = this.ctx.world.reg.defs[d.k] as StructureDef;
    if (!def.mount) return `${def.id} has no mount.`;
    if (this.byId.has(device)) return "";
    const rec = d.rec, m = rec.own(MOUNT);
    if (!m.armed) {
      m.armed = true;
      this.write(m, settings);
      this.ctx.records.dirty.add(rec.pid);
    }
    const s = this.take();
    this.byId.set(device, s);
    this.recs[s] = rec;
    this.facets[s] = def.mount;
    this.kind[s] = d.k;
    this.team[s] = d.team;
    this.ammo[s] = m.magazine;
    this.flags[s] = (m.enabled ? F_ENABLED : 0) | (d.powered ? F_POWERED : 0);
    this.target[s] = -1;
    this.state[s] = MOUNT_IDLE;
    this.toldState[s] = MOUNT_IDLE;
    this.candN[s] = 0;
    this.short[s] = 0;
    this.pickLate[s] = 0;
    this.lastE[s] = -1;
    this.due[s] = 0;
    this.blinds[s] = 0;
    this.blindUntil.fill(0, s * BLIND, s * BLIND + BLIND);
    this.row[s] = 0;
    this.rowAt[s] = -ROW_TICKS;
    this.stand(s, d.ref);
    this.file(s);
    this.settle(s);
    this.limitArrived(s);
    return "";
  }

  /** Takes a device off the mounts. What its magazine holds stays on its record. */
  disarm(id: number): void {
    const s = this.byId.get(id);
    if (s === undefined) return;
    const rec = this.recs[s]!;
    rec.own(MOUNT).magazine = this.ammo[s]!;
    rec.own(MOUNT).armed = false;
    this.ctx.records.dirty.add(rec.pid);
    if ((this.flags[s]! & F_AWAY) === 0) this.ctx.world.structs.setMountOnline(this.ref[s]!, false);
    this.drop(s);
  }

  /** A structure with a record is going (Build's leaving signal). `how` "" for one falling whole, which lands again. */
  leaving(ref: number, rec: EntityRecord, how: string, byPid: number): void {
    const s = this.byId.get(rec.pid);
    if (s === undefined) return;
    const m = rec.own(MOUNT);
    if (how === "") {
      m.magazine = this.ammo[s]!;
      this.leaveSlot(s);
      this.idle(s);
      this.flags[s] = this.flags[s]! | F_AWAY;
      return;
    }
    const kind = this.ctx.world.reg.ids[this.kind[s]!]!, team = this.team[s]!;
    this.giveBack(s, rec);
    m.magazine = 0;
    this.drop(s);
    if (how === "destroyed") this.ctx.bus.after(MOUNT_DESTROYED, { mount: rec.pid, kind, team, byPid });
    void ref;
  }

  /** A mount that fell whole was set down again with its record. */
  landed(rec: EntityRecord): void {
    const s = this.byId.get(rec.pid);
    if (s === undefined || rec.at < 0) return;
    this.flags[s] = this.flags[s]! & ~F_AWAY;
    this.takeSlot(s, rec.at);
  }

  private takeSlot(s: number, ref: number): void {
    if (this.ref[s] !== ref) {
      this.row[s] = ++this.rowNumber;
      this.touchOwn(s);
    }
    this.stand(s, ref);
    this.ctx.world.structs.setMountOnline(ref, this.online(s));
    this.file(s);
    this.place(s);
    this.limitArrived(s);
  }

  private leaveSlot(s: number): void {
    this.limitLeft(s);
    this.unfile(s);
    this.unplace(s);
    if (this.bySlot.get(this.ref[s]!) === s) this.bySlot.delete(this.ref[s]!);
  }

  /** Everything of team `from` became `to`'s. */
  merged(from: number, to: number): void {
    for (const [, s] of this.byId) {
      if (this.team[s] !== from) continue;
      this.unplace(s);
      this.team[s] = to;
      this.place(s);
    }
  }

  set(id: number, settings: Partial<MountSettings>): void {
    const s = this.byId.get(id);
    if (s === undefined) return;
    const rec = this.recs[s]!, m = rec.own(MOUNT);
    const previous = m.range;
    this.write(m, { ...this.settingsOf(m), ...settings });
    if (m.range !== previous) this.touchOwn(s);
    this.ctx.records.dirty.add(rec.pid);
    this.settle(s);
  }

  enable(id: number, on: boolean): void {
    const s = this.byId.get(id);
    if (s === undefined || ((this.flags[s]! & F_ENABLED) !== 0) === on) return;
    const rec = this.recs[s]!;
    rec.own(MOUNT).enabled = on;
    this.ctx.records.dirty.add(rec.pid);
    this.flags[s] = on ? this.flags[s]! | F_ENABLED : this.flags[s]! & ~F_ENABLED;
    this.settle(s);
    this.touchOwn(s);
  }

  power(id: number, on: boolean): void {
    const s = this.byId.get(id);
    if (s === undefined) return;
    if (((this.flags[s]! & F_POWERED) !== 0) === on) return;
    this.flags[s] = on ? this.flags[s]! | F_POWERED : this.flags[s]! & ~F_POWERED;
    this.settle(s);
    this.touchOwn(s);
  }

  view(id: number): MountView | null {
    const s = this.byId.get(id);
    if (s === undefined) return null;
    const rec = this.recs[s]!;
    const STATES: MountState[] = ["idle", "holding", "firing", "empty"];
    return {
      id, kind: this.ctx.world.reg.ids[this.kind[s]!]!, team: this.team[s]!, x: this.px[s]!, y: this.py[s]!, z: this.pz[s]!,
      settings: this.settingsOf(rec.own(MOUNT)), state: STATES[this.state[s]!]!, ammo: this.ammo[s]!, powered: (this.flags[s]! & F_POWERED) !== 0,
      enabled: (this.flags[s]! & F_ENABLED) !== 0, limited: (this.flags[s]! & F_LIMITED) !== 0, target: this.target[s]!,
    };
  }

  near(x: number, z: number, r: number): MountView[] {
    const out: MountView[] = [];
    this.within(x, z, r, (s) => void out.push(this.view(this.recs[s]!.pid)!));
    return out;
  }

  countNear(x: number, z: number, r: number): number {
    let n = 0;
    this.within(x, z, r, () => void n++);
    return n;
  }

  tune(values: Partial<MountTuning>): void {
    const was = this.tuning;
    this.tuning = { ...was, ...values };
    const t = this.tuning;
    this.ctx.combat.mountScale = t.damage;
    this.ctx.combat.mountsHarmStructures = t.harmsStructures;
    this.rate256 = rateUnits(t.rate);
    for (const [, s] of this.byId) {
      this.settle(s);
      if (t.requirePower !== was.requirePower) this.touchOwn(s);
    }
    if (t.limit !== was.limit || t.limitRange !== was.limitRange || t.hardLimit !== was.hardLimit) {
      for (const [, s] of this.byId) this.limitDirty.add(s);
      this.relimit();
    }
  }

  /** Only stored stacks move. A loaded magazine belongs to its turret. */
  stock(c: Client, open: EntityRecord, split: boolean, access: (other: EntityRecord) => boolean): number {
    const { world, rules, game, items, records, bus } = this.ctx;
    const here = this.byId.get(open.pid), team = records.byPid.get(c.pid)?.team;
    if (!team || here === undefined || this.ref[here] !== open.at || this.team[here] !== team) return RESULT_DENIED;
    if ((this.stockAt.get(c) ?? 0) > world.tick) return RESULT_WAIT;
    this.stockAt.set(c, world.tick + Math.ceil(TICK_RATE / 3));
    const item = this.magItem[here]!, x = this.px[here]!, y = this.py[here]!, z = this.pz[here]!;
    const reach = rowOf("TurretAmmoBoxRange") ? Math.min(STOCK_REACH, rules.num("TurretAmmoBoxRange")) : STOCK_REACH;
    const picks: { s: number; d: number }[] = [];
    this.within(x, z, reach, s => {
      if (s === here || this.magItem[s] !== item || this.team[s] !== team) return;
      if (!split && !this.recs[s]?.inv?.total(item)) return;
      const d = (this.px[s]! - x) ** 2 + (this.py[s]! - y) ** 2 + (this.pz[s]! - z) ** 2;
      if (d <= reach * reach) picks.push({ s, d });
    });
    picks.sort((a, b) => a.d - b.d || this.ref[a.s]! - this.ref[b.s]!);
    const row = (s: number) => {
      const rec = this.recs[s]!, inv = items.inv(rec), held = inv.total(item);
      return { s, rec, held, room: inv.room(item, 0, items.table), change: -held };
    };
    const current = row(here), rows = [current];
    for (let i = 0; i < Math.min(picks.length, STOCK_CHECKS); i++) {
      const { s } = picks[i]!, rec = this.recs[s]!;
      if (rec.at === this.ref[s] && access(rec)) rows.push(row(s));
    }
    if (!split) current.change = current.room;
    else {
      // Fill small inventories first. Every remaining share differs by at most one.
      rows.sort((a, b) => a.held + a.room - b.held - b.room || a.rec.pid - b.rec.pid);
      let total = rows.reduce((n, r) => n + r.held, 0);
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i]!, want = Math.min(r.held + r.room, Math.floor(total / (rows.length - i)));
        r.change = want - r.held;
        total -= want;
      }
    }
    // Ask about the entire transfer before changing any inventory.
    const plan: { from: typeof current; to: typeof current; n: number }[] = [];
    let donor = 0;
    for (const to of rows) {
      while (to.change > 0) {
        while (donor < rows.length && rows[donor]!.change >= 0) donor++;
        if (donor === rows.length) break;
        const from = rows[donor]!, n = Math.min(-from.change, to.change);
        const refusal = bus.before(ITEM_MOVE, { byPid: c.pid, from: from.rec.pid, to: to.rec.pid, item: world.reg.ids[item]!, n });
        if (refusal) {
          game.sendText(c, TEXT_NOTICE, refusal);
          return RESULT_DENIED;
        }
        plan.push({ from, to, n });
        from.change += n;
        to.change -= n;
      }
    }
    let moved = 0;
    for (const { from, to, n } of plan) {
      if (!items.give(from.rec, to.rec, item, n)) continue;
      moved += n;
      this.touchOwn(from.s);
      this.touchOwn(to.s);
      if (this.state[to.s] === MOUNT_EMPTY) this.emptyAt[to.s] = 0;
    }
    const none = !split && !current.room ? "This turret is full." : "No compatible stored ammo to move.";
    game.sendText(c, TEXT_NOTICE, moved ? `Moved ${moved} between turrets.` : none);
    return RESULT_OK;
  }

  /** Moves ammunition from box `box` into its tribe's mounts within `r` metres, the emptiest first. Returns items moved. */
  refill(box: number, r: number, most: number): number {
    const { devices, items, world } = this.ctx;
    const d = devices.byId.get(box);
    if (!d || d.ref < 0 || !(most > 0)) return 0;
    const inv = items.inv(d.rec);
    const mine: number[] = [];
    this.within(d.x, d.z, r, (s) => {
      if (world.trust.sameOwner(this.team[s]!, d.team) && inv.total(this.magItem[s]!) > 0) mine.push(s);
    });
    if (mine.length === 0) return 0;
    mine.sort((a, b) => this.stored(a) + this.ammo[a]! - (this.stored(b) + this.ammo[b]!));
    let moved = 0;
    for (const s of mine) {
      const item = this.magItem[s]!, to = this.recs[s]!, them = items.inv(to);
      const n = Math.min(most - moved, inv.total(item), them.room(item, 0, items.table));
      if (n <= 0) continue;
      if (!items.burnItem(d.rec, item, n)) continue;
      const made = items.mint(to, item, n);
      if (made < n) items.mint(d.rec, item, n - made);
      moved += made;
      this.touchOwn(s);
      if (this.state[s] === MOUNT_EMPTY) this.emptyAt[s] = 0;
      if (moved >= most) break;
    }
    return moved;
  }

  /** Whether a mount of `kind` set down at (x, y, z) sees out: one of six rays of SEE_OUT metres from its pivot is clear. */
  sees(kind: string, x: number, y: number, z: number): boolean {
    const reg = this.ctx.world.reg, k = reg.index.get(kind);
    const f = k === undefined ? undefined : (reg.defs[k] as StructureDef).mount;
    if (!f) return true;
    const oy = y + f.pivot[1] + (f.muzzle[1] - f.pivot[1]);
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      if (castWorld(this.ctx.world, x + Math.sin(a) * 0.9, oy, z + Math.cos(a) * 0.9, Math.sin(a), 0, Math.cos(a), SEE_OUT) === HIT_NONE) return true;
    }
    return false;
  }

  /** Runs the offers, picks and shots of one tick. */
  step(tick: number): void {
    this.toldNow.length = 0;
    if ((tick & 63) === 0 && this.told.size > 0) this.forget();
    this.castsLeft = Math.max(0, Math.floor(this.tuning.castsPerTick));
    this.sightsLeft = this.castsLeft;
    this.interceptsLeft = INTERCEPT_LOOKS;
    this.offersLeft = OFFERS_MOST;
    if (this.byId.size === 0) return;
    if (this.tuning.intercepts) this.ctx.projectiles.eachExplosive(this.explosive);
    if (this.limitDirty.size > 0) this.relimit();
    this.offer(tick);
    if (this.hot.length > 0) this.work(tick);
    if (this.waiting.length > 0) this.publish(tick);
    if ((tick & (OWN_TICKS - 1)) === 0 && this.owned.length > 0) this.stamps();
  }

  /** Whether the turret at `ref` is to be kept from session `c`; the host sets it. */
  hidden: ((c: Client, ref: number) => boolean) | null = null;
  /** Whether session `c` is not to be told a turret aims at entity `e`, which it then hears as no target; the host sets it. */
  targetHidden: ((c: Client, e: number) => boolean) | null = null;

  /** Tells one session the rows it is owed. */
  sync(c: Client): void {
    if (this.live.size === 0 && this.toldNow.length === 0 && this.toldRows === 0) return;
    const late = ((this.ctx.world.tick + c.pid) & (LATE_TICKS - 1)) === 0;
    if (!late && this.toldNow.length === 0) return;
    const e = c.ent;
    if (e < 0 || !c.active || c.closed) return;
    let t = this.told.get(c);
    if (!t) this.told.set(c, (t = { rows: new Map() }));
    const ents = this.ctx.world.ents, x = ents.x[e]!, z = ents.z[e]!;
    const out = this.out;
    out.length = 0;
    this.mark++;
    // Rows made this tick: to whoever is near, and an idle one only to whoever was told it was not.
    for (let i = 0; i < this.toldNow.length; i++) {
      const s = this.toldNow[i]!;
      if (this.reaches(s, x, z) && t.rows.get(s) !== this.row[s] && (this.toldState[s] !== MOUNT_IDLE || t.rows.has(s))) this.add(s);
    }
    if (late) {
      for (const s of this.live) if (this.reaches(s, x, z) && t.rows.get(s) !== this.row[s]) this.add(s);
      for (const [s, row] of t.rows) {
        // Out of reach or gone, the client forgets it too. Gone quiet while it was out of reach, it is told so.
        if (!this.reaches(s, x, z) || this.recs[s] === null) {
          t.rows.delete(s);
          this.toldRows--;
        } else if (row !== this.row[s] && this.toldState[s] === MOUNT_IDLE) this.add(s);
      }
    }
    // A turret in a room of another tribe's base the session does not see into is not told it (server/sight-feed.ts).
    const hide = this.hidden;
    if (hide) {
      let m = 0;
      for (const s of out) if (!hide(c, this.ref[s]!)) out[m++] = s;
      out.length = m;
    }
    if (out.length === 0) return;
    const tick = this.ctx.world.tick, game = this.ctx.game;
    for (let at = 0; at < out.length; at += MOUNT_ROWS) {
      const n = Math.min(MOUNT_ROWS, out.length - at);
      const w = game.begin(S_MOUNTS);
      writeMountsHead(w, tick, this.rate256, n);
      for (let k = 0; k < n; k++) {
        const s = out[at + k]!, state = this.toldState[s]!;
        let target = this.toldTarget[s]!;
        const masked = target !== 0 && !!this.targetHidden?.(c, handleIndex(target));
        if (masked) target = 0;
        writeMountRow(w, this.ref[s]!, state, target, Math.round(tick * SHOT_UNITS - this.toldBegan[s]!));
        const had = t.rows.has(s);
        if (state === MOUNT_IDLE) {
          if (had) this.toldRows--;
          t.rows.delete(s);
        } else {
          if (!had) this.toldRows++;
          // A target left out is asked of again at the next late look.
          t.rows.set(s, masked ? -this.row[s]! : this.row[s]!);
        }
      }
      game.endOwn(c);
    }
  }

  private readonly out: number[] = [];
  private mark = 0;
  private marks = new Uint32Array(0);

  private reaches(s: number, x: number, z: number): boolean {
    const dx = this.px[s]! - x, dz = this.pz[s]! - z;
    return dx * dx + dz * dz <= MOUNT_TOLD * MOUNT_TOLD;
  }

  /** Puts a mount in this sync's rows once. */
  private add(s: number): void {
    if (this.marks[s] === this.mark) return;
    this.marks[s] = this.mark;
    this.out.push(s);
  }

  // ---- The offer pass.

  private offer(tick: number): void {
    const { world, game } = this.ctx;
    const ents = world.ents, phase = tick % ACQUIRE_TICKS;
    const clients = game.clients;
    // Survivors' bodies are offered from the sessions, a body that lingers after its connection closed among them;
    // any other body of a survivor's shape (one of Cast's people) from the awake.
    this.runMark++;
    for (let i = 0; i < clients.length; i++) {
      const c = clients[i];
      if (c && c.ent >= 0) this.running(c.ent);
    }
    for (let i = phase; i < clients.length; i += ACQUIRE_TICKS) {
      const c = clients[i];
      const e = c ? c.ent : -1;
      if (e < 0 || (ents.flags[e]! & F_ALIVE) === 0) continue;
      this.body(e, TARGET_SURVIVOR, tick);
      const on = ents.seat[e]! - 1;
      if (on >= 0 && this.creature[ents.kind[on]!] === 1 && (ents.flags[on]! & F_ALIVE) !== 0) this.body(on, TARGET_RIDDEN, tick);
    }
    const awake = this.ctx.awake(), n = this.ctx.awakeCount();
    for (let k = phase; k < n; k += ACQUIRE_TICKS) {
      const e = awake[k]!, kind = ents.kind[e]!;
      if ((ents.flags[e]! & F_ALIVE) === 0) continue;
      if (this.creature[kind] === 1) {
        if (this.cellCount[this.cellOf(ents.x[e]!, ents.z[e]!)] === 0) continue;
        const team = ents.team[e]!;
        this.body(e, team === 0 ? TARGET_WILD : this.ctx.ridden(e) ? TARGET_RIDDEN : TARGET_TAME, tick);
      } else if (this.human[kind] === 1 && ents.pid[e]! !== 0 && this.run[e] !== this.runMark) this.body(e, TARGET_SURVIVOR, tick);
    }
  }

  /** Marks body `e` as one a connection runs this tick. */
  private running(e: number): void {
    if (e >= this.run.length) {
      const wider = new Uint32Array(Math.max(e + 1, this.run.length * 2));
      wider.set(this.run);
      this.run = wider;
    }
    this.run[e] = this.runMark;
  }

  private run = new Uint32Array(1024);
  private runMark = 0;

  /** Body `e` of class `cls` offers itself to the mounts that cover its cell. */
  private body(e: number, cls: number, tick: number): void {
    const ents = this.ctx.world.ents;
    const x = ents.x[e]!, z = ents.z[e]!, cell = this.cellOf(x, z);
    if (this.cellCount[cell] === 0 || concealed(this.ctx.world, e)) return;
    const team = ents.team[e]!;
    if (!this.ctx.world.trust.isTarget(this.cellTeam[cell]!, team)) return;
    if ((this.cellMask[cell]! & cls) === 0) return;
    if (this.offersLeft <= 0) return;
    this.offersLeft--;
    this.offers++;
    const y = this.middle(e);
    const list = this.cellList[cell]!;
    const handle = ents.gen[e]!;
    const teams = this.team, masks = this.mask, px = this.px, py = this.py, pz = this.pz, reach = this.reach, held = this.target, until = tick + HOT_TICKS;
    for (let i = 0; i < list.length; i++) {
      const s = list[i]!;
      if (!this.ctx.world.trust.isTarget(teams[s]!, team) || (masks[s]! & cls) === 0) continue;
      const dx = x - px[s]!, dy = y - py[s]!, dz = z - pz[s]!, r = reach[s]!;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r * r) continue;
      if (this.picky[s] === 1 && !this.wants(s, ents.kind[e]!, ents.level[e]!, ents.level[e]!)) continue;
      if (this.blinds[s] === 1 && this.unseen(s, e, handle, tick)) continue;
      const score = this.weigh(cls, Math.sqrt(d2), r);
      // The target it holds is only kept warm; anything else may challenge it at the next pick.
      if (held[s] === e && this.targetGen[s] === handle) this.targetScore[s] = score;
      else this.candidate(s, e, handle, score, cls);
      if (this.inHot[s] === 0) this.heat(s, tick);
      else this.hotUntil[s] = until;
    }
  }

  /** Species and level rules a Tek mount may have. */
  private wants(s: number, kind: number, low: number, high: number): boolean {
    const inc = this.include[s], exc = this.exclude[s];
    if (inc && !inc.has(kind)) return false;
    if (exc && exc.has(kind)) return false;
    return this.hi[s] === 0 || (high >= this.lo[s]! && low <= this.hi[s]!);
  }

  /** Class first, then nearness: a class outweighs any distance in the one below it, and a quarter more. */
  private weigh(cls: number, d: number, r: number): number {
    const rank = cls === CLASS_EXPLOSIVE ? 5 : cls === TARGET_SURVIVOR ? 4 : cls === TARGET_RIDDEN ? 3 : cls === TARGET_TAME ? 2 : 1;
    return (1 << (rank * 2)) * (2 - d / r);
  }

  private candidate(s: number, e: number, gen: number, score: number, cls: number): void {
    const base = s * CANDIDATES, n = this.candN[s]!;
    let at = -1, low = 0;
    for (let k = 0; k < n; k++) {
      if (this.cand[base + k] === e) {
        at = k;
        break;
      }
      if (this.candScore[base + k]! < this.candScore[base + low]!) low = k;
    }
    if (at < 0) {
      if (n < CANDIDATES) {
        at = n;
        this.candN[s] = n + 1;
      } else if (this.candScore[base + low]! < score) at = low;
      else return;
    }
    this.cand[base + at] = e;
    this.candGen[base + at] = gen;
    this.candScore[base + at] = score;
    this.candClass[base + at] = cls;
  }

  private heat(s: number, tick: number): void {
    this.hotUntil[s] = tick + HOT_TICKS;
    if (this.inHot[s] === 0) {
      this.inHot[s] = 1;
      this.hot.push(s);
    }
  }

  // ---- Picks and shots.

  private work(tick: number): void {
    const hot = this.hot;
    // Picks, on a budget of sight checks of their own: over it, those offered survivors and riders go first, and the
    // rest wait for the next tick with their candidates kept.
    const picks = this.picks;
    picks.length = 0;
    for (let i = 0; i < hot.length; i++) {
      const s = hot[i]!;
      if ((s + tick) % ACQUIRE_TICKS === 0 || this.pickLate[s] === 1) picks.push(s);
    }
    if (picks.length > this.sightsLeft) picks.sort(this.byOffer);
    for (let i = 0; i < picks.length; i++) this.acquire(picks[i]!, tick);
    // Shots due, from a start that turns. Over the cap, survivors' and riders' go first, then whoever fired least lately.
    const n = hot.length, due = this.dueNow;
    due.length = 0;
    this.turnAt = n > 0 ? (this.turnAt + 1) % n : 0;
    for (let k = 0; k < n; k++) {
      const s = hot[(this.turnAt + k) % n]!;
      if (this.state[s] === MOUNT_HOLDING && this.fireAt[s]! <= tick) this.begin(s, tick);
      if (this.state[s] === MOUNT_FIRING && this.due[s]! <= tick) due.push(s);
    }
    if (due.length > this.castsLeft) due.sort(this.byTurn);
    for (let i = 0; i < due.length; i++) {
      if (this.castsLeft <= 0) {
        this.slipped += due.length - i;
        break;
      }
      this.fire(due[i]!, tick);
    }
    // A long firing is told again before its start is too old to say.
    for (let i = 0; i < hot.length; i++) {
      const s = hot[i]!;
      if (this.state[s] === MOUNT_FIRING && tick * SHOT_UNITS - this.toldBegan[s]! > 50000) this.changed(s);
    }
    // Cold mounts leave the list.
    for (let i = hot.length - 1; i >= 0; i--) {
      const s = hot[i]!;
      if (this.hotUntil[s]! >= tick || this.target[s]! >= 0) continue;
      this.inHot[s] = 0;
      hot[i] = hot[hot.length - 1]!;
      hot.pop();
    }
  }

  private readonly dueNow: number[] = [];
  private readonly byTurn = (a: number, b: number): number => this.first(b) - this.first(a) || this.firedAt[a]! - this.firedAt[b]!;

  private first(s: number): number {
    const c = this.targetClass[s];
    return c === TARGET_SURVIVOR || c === TARGET_RIDDEN ? 1 : 0;
  }

  private online(s: number): boolean {
    const f = this.flags[s]!;
    return (f & F_ENABLED) !== 0 && ((f & F_POWERED) !== 0 || !this.tuning.requirePower);
  }

  private ready(s: number): boolean {
    return this.online(s) && (this.flags[s]! & (F_LIMITED | F_AWAY)) === 0;
  }

  private acquire(s: number, tick: number): void {
    if (!this.ready(s)) {
      this.idle(s);
      this.candN[s] = 0;
      return;
    }
    const ents = this.ctx.world.ents;
    let held = this.target[s]!;
    if (held >= 0 && !this.inReach(s, held, this.targetGen[s]!)) {
      this.idle(s);
      held = -1;
    }
    if (this.state[s] === MOUNT_EMPTY && !this.load(s, tick)) {
      this.candN[s] = 0;
      return;
    }
    if (this.safe(s)) {
      this.idle(s);
      this.candN[s] = 0;
      return;
    }
    const base = s * CANDIDATES;
    for (let tries = 0; tries < CANDIDATES && this.candN[s]! > 0; tries++) {
      let best = 0;
      for (let k = 1; k < this.candN[s]!; k++) if (this.candScore[base + k]! > this.candScore[base + best]!) best = k;
      const e = this.cand[base + best]!, gen = this.candGen[base + best]!, score = this.candScore[base + best]!, cls = this.candClass[base + best]!;
      this.dropCandidate(s, best);
      if (e === held || (this.mask[s]! & cls) === 0) continue;
      if (held >= 0 && !(score > this.targetScore[s]! * CHALLENGE)) break;
      if (!this.inReach(s, e, gen)) continue;
      const limit = this.tuning.perTarget;
      if (limit > 0 && (this.onTarget.get(e) ?? 0) >= limit) continue;
      if (this.sightsLeft <= 0) {
        // Put back for the next tick.
        this.candidate(s, e, gen, score, cls);
        this.pickLate[s] = 1;
        return;
      }
      if (!this.sight(s, e)) {
        this.blind(s, e, gen, tick);
        continue;
      }
      this.hold(s, e, gen, cls, score, tick);
      break;
    }
    this.pickLate[s] = 0;
    this.candN[s] = 0;
    void ents;
  }

  /** Remembers that `s` could not see `e`, so it is not offered again for a while, or until it moves. */
  private blind(s: number, e: number, gen: number, tick: number): void {
    const base = s * BLIND;
    let at = 0;
    for (let k = 0; k < BLIND; k++) {
      if (this.blindUntil[base + k]! < tick) {
        at = k;
        break;
      }
      if (this.blindUntil[base + k]! < this.blindUntil[base + at]!) at = k;
    }
    const ents = this.ctx.world.ents;
    this.blindE[base + at] = e;
    this.blindGen[base + at] = gen;
    this.blindUntil[base + at] = tick + BLIND_TICKS;
    this.blindShape[base + at] = this.ctx.world.structs.shapes;
    this.blindX[base + at] = ents.x[e]!;
    this.blindY[base + at] = ents.y[e]!;
    this.blindZ[base + at] = ents.z[e]!;
    this.blinds[s] = 1;
  }

  /** Whether `s` failed to see `e` lately. */
  private unseen(s: number, e: number, gen: number, tick: number): boolean {
    const base = s * BLIND;
    let any = false;
    for (let k = 0; k < BLIND; k++) {
      if (this.blindUntil[base + k]! < tick) continue;
      any = true;
      if (this.blindE[base + k] !== e || this.blindGen[base + k] !== gen) continue;
      // Moved, it may be in the open: looked at again.
      const ents = this.ctx.world.ents, dx = ents.x[e]! - this.blindX[base + k]!, dz = ents.z[e]! - this.blindZ[base + k]!;
      const dy = ents.y[e]! - this.blindY[base + k]!;
      if (this.blindShape[base + k] === this.ctx.world.structs.shapes && dx * dx + dy * dy + dz * dz <= BLIND_MOVE * BLIND_MOVE) return true;
      this.blindUntil[base + k] = 0;
    }
    if (!any) this.blinds[s] = 0;
    return false;
  }

  private readonly picks: number[] = [];
  private readonly byOffer = (a: number, b: number): number => this.offered(b) - this.offered(a);

  /** 1 where a survivor or a rider is among a mount's candidates. */
  private offered(s: number): number {
    const base = s * CANDIDATES;
    for (let k = 0; k < this.candN[s]!; k++) {
      const c = this.candClass[base + k];
      if (c === TARGET_SURVIVOR || c === TARGET_RIDDEN) return 1;
    }
    return 0;
  }

  private dropCandidate(s: number, k: number): void {
    const base = s * CANDIDATES, last = this.candN[s]! - 1;
    this.cand[base + k] = this.cand[base + last]!;
    this.candGen[base + k] = this.candGen[base + last]!;
    this.candScore[base + k] = this.candScore[base + last]!;
    this.candClass[base + k] = this.candClass[base + last]!;
    this.candN[s] = last;
  }

  private inReach(s: number, e: number, gen: number): boolean {
    const ents = this.ctx.world.ents;
    if (e < 0 || ents.gen[e] !== gen || (ents.flags[e]! & F_ALIVE) === 0 || concealed(this.ctx.world, e)) return false;
    const team = ents.team[e]!;
    if (!this.ctx.world.trust.isTarget(this.team[s]!, team)) return false;
    const y = this.middle(e);
    const dx = ents.x[e]! - this.px[s]!, dy = y - this.py[s]!, dz = ents.z[e]! - this.pz[s]!, r = this.reach[s]!;
    return dx * dx + dy * dy + dz * dz <= r * r;
  }

  /** Checks a candidate against cover and shields before holding it. */
  private sight(s: number, e: number): boolean {
    this.sightsLeft--;
    const t = this.aimAt(s, e, false);
    // A body no round of its can harm, behind a shell it does not pass or in a safe field, is as good as unseen.
    if (this.shielded(s, t)) return false;
    this.casts++;
    return this.clearReach(s, t) >= t && t > 0;
  }

  /** Checks the whole barrel and its line of fire, including cover between the pitch joint and the muzzle. */
  private clearReach(s: number, reach: number): number {
    const d = this.dir, ahead = this.fwd[s]!, total = reach + ahead;
    const hit = castWorld(this.ctx.world, this.px[s]!, this.py[s]! + this.up[s]!, this.pz[s]!, d[0]!, d[1]!, d[2]!, total, false, this.recs[s]!.at);
    return hit === HIT_NONE ? reach : rayHit.t - ahead;
  }

  /** Whether the aim just taken (`o3`, `dir`, `p3`, `t` metres) meets a shell `s` does not pass, or ends in a safe field. */
  private shielded(s: number, t: number): boolean {
    const { combat, world } = this.ctx, table = combat.fields.table, d = this.dir, p = this.p3;
    if (table.rows === 0) return false;
    if (table.safe > 0 && table.safeAt(p[0]!, p[1]!, p[2]!, world.tick)) return true;
    return table.ray(combat.passOf(this.recs[s]!), this.px[s]!, this.py[s]! + this.up[s]!, this.pz[s]!, d[0]!, d[1]!, d[2]!, t + this.fwd[s]!, world.tick) < t + this.fwd[s]!;
  }

  /** Whether a mount stands in a safe field: nothing in one harms what is outside it, so it does not fire. */
  private safe(s: number): boolean {
    const table = this.ctx.combat.fields.table;
    return table.safe > 0 && table.safeAt(this.px[s]!, this.py[s]!, this.pz[s]!, this.ctx.world.tick);
  }

  /** The height a body is judged in reach at: cheap, by its eye as posed or its rig's middle. */
  private middle(e: number): number {
    const { world } = this.ctx, ents = world.ents, kind = ents.kind[e]!, move = world.reg.move[kind], y = ents.y[e]!;
    if (this.human[kind] === 1 && move) return y + stanceEye(move, ents.stance[e]!) * AIM_SHARE;
    const rig = world.anims[kind]?.rig;
    return y + (rig ? rig.mid : world.reg.bodyHeight[kind]! * AIM_SHARE);
  }

  /** Where a round is aimed at body `e` as posed now (shared/anim/aim-point.ts), into `p3`, once a tick a body. */
  private aimPointOf(e: number): void {
    const { world } = this.ctx, ents = world.ents, tick = world.tick, p = this.p3, slot = e & (AIMED - 1);
    if (this.aimedE[slot] === e && this.aimedTick[slot] === tick && this.aimedGen[slot] === ents.gen[e]) {
      p[0] = this.aimed[slot * 3]!;
      p[1] = this.aimed[slot * 3 + 1]!;
      p[2] = this.aimed[slot * 3 + 2]!;
      return;
    }
    const kind = ents.kind[e]!, st = this.st, x = ents.x[e]!, z = ents.z[e]!;
    st.unpack(ents.anim[e]!, ents.cue[e]!);
    st.seed = bodySeed(e);
    const size = ents.grown[e] !== 0 ? youngScale(world.reg.birthScale[kind]!, ents.span[e]!, ents.grown[e]!, tick) : 1;
    aimPoint(world.reg, world.anims[kind] ?? null, kind, st, tick, world, x, ents.y[e]!, z, ents.yaw[e]!, size, world.hf.waterTop(x, ents.y[e]!, z), p);
    this.aimedE[slot] = e;
    this.aimedTick[slot] = tick;
    this.aimedGen[slot] = ents.gen[e]!;
    this.aimed[slot * 3] = p[0]!;
    this.aimed[slot * 3 + 1] = p[1]!;
    this.aimed[slot * 3 + 2] = p[2]!;
  }

  private readonly st = new AnimState();
  private readonly aimed = new Float64Array(AIMED * 3);
  private readonly aimedE = new Int32Array(AIMED).fill(-1);
  private readonly aimedTick = new Int32Array(AIMED);
  private readonly aimedGen = new Uint16Array(AIMED);

  /** Sets `o3` to the muzzle and `dir` to the unit way to the target's middle (led, for a bolt). Returns the metres. */
  private aimAt(s: number, e: number, led: boolean): number {
    const ents = this.ctx.world.ents;
    const p = this.p3, o = this.o3, d = this.dir;
    this.aimPointOf(e);
    o[0] = this.px[s]!;
    o[1] = this.py[s]! + this.up[s]!;
    o[2] = this.pz[s]!;
    if (led && this.speed[s]! > 0) {
      this.v3[0] = ents.vx[e]!;
      this.v3[1] = ents.vy[e]!;
      this.v3[2] = ents.vz[e]!;
      const time = lead(o, p, this.v3, this.speed[s]!, this.aim);
      const breach = this.ctx.world.reg.tamedMove[ents.kind[e]!]?.breach;
      if (breach && ents.mode[e] === MODE_WALK && !(ents.flags[e]! & F_GROUNDED) && !(ents.mflags[e]! & MF_DOWN)) {
        this.aim[1]! -= .5 * breach.raw.gravity * time * time;
      }
      p[0] = this.aim[0]!;
      p[1] = this.aim[1]!;
      p[2] = this.aim[2]!;
    }
    return aimMount(o[0]!, o[1]!, o[2]!, this.fwd[s]!, p, o, d);
  }

  private hold(s: number, e: number, gen: number, cls: number, score: number, tick: number): void {
    if (this.target[s]! >= 0) this.untarget(s);
    this.target[s] = e;
    this.targetGen[s] = gen;
    this.targetClass[s] = cls;
    this.targetScore[s] = score;
    this.short[s] = 0;
    this.onTarget.set(e, (this.onTarget.get(e) ?? 0) + 1);
    const first = Math.max(tick + this.warn[s]!, this.due[s]!);
    if (first === tick) this.begin(s, tick);
    else {
      this.state[s] = MOUNT_HOLDING;
      this.fireAt[s] = first;
      this.changed(s);
    }
  }

  /**
   * Starts firing at the held target: the first shot is this tick, or, taking up again the target it let go lately, the
   * next of the shots it was firing, so a re-pick neither fires early nor tells clients a new start.
   */
  private begin(s: number, tick: number): void {
    this.state[s] = MOUNT_FIRING;
    const e = this.target[s]!;
    if (e === this.lastE[s] && this.targetGen[s] === this.lastGen[s] && tick - this.lastAt[s]! <= REPICK_TICKS) {
      this.shotK[s] = Math.max(this.shotK[s]!, shotAt(this.began[s]!, tick, this.period[s]!));
      this.due[s] = shotTick(this.began[s]!, this.shotK[s]!, this.period[s]!);
    } else {
      this.began[s] = tick * SHOT_UNITS;
      this.shotK[s] = 0;
      this.due[s] = tick;
    }
    this.changed(s);
  }

  private fire(s: number, tick: number): void {
    const e = this.target[s]!;
    if (!this.inReach(s, e, this.targetGen[s]!) || this.safe(s)) {
      this.idle(s);
      return;
    }
    const need = this.rounds[s]!;
    if (this.ammo[s]! < need && !this.pull(s)) {
      this.empty(s, tick);
      return;
    }
    this.castsLeft--;
    this.casts++;
    const rec = this.recs[s]!, team = this.team[s]!, p = this.ctx.projectiles;
    const bolt = (this.flags[s]! & F_BOLT) !== 0;
    const dist = this.aimAt(s, e, bolt);
    const o = this.o3, d = this.dir;
    const reach = this.clearReach(s, dist + SHORT_BY);
    if (dist <= 0 || reach < dist || this.shielded(s, dist)) {
      // A round could not harm it now: none is spent, and the target is let go as unseen.
      this.blind(s, e, this.targetGen[s]!, tick);
      this.idle(s);
      this.lastE[s] = -1;
      return;
    }
    this.shots++;
    this.ammo[s] = this.ammo[s]! - need;
    this.touchOwn(s);
    this.recs[s]!.own(MOUNT).magazine = this.ammo[s]!;
    // The saved magazine is always what is left: a shot marks the record, at most once a tick.
    if (this.savedAt[s] !== tick) this.keep(s, tick);
    if (bolt) {
      p.mountBolt(rec, team, this.weapon[s]!, this.round[s]!, o[0]!, o[1]!, o[2]!, d);
    } else {
      p.mountRound(rec, team, this.weapon[s]!, this.round[s]!, o[0]!, o[1]!, o[2]!, d, reach, true);
      // A round that struck a body struck what it may; one that struck none missed, short or clear past.
      this.short[s] = p.lastShot.hits === 0 ? this.short[s]! + 1 : 0;
      if (p.lastShot.hits > 0) this.hits++;
    }
    this.firedAt[s] = tick;
    this.shotK[s] = this.shotK[s]! + 1;
    this.due[s] = shotTick(this.began[s]!, this.shotK[s]!, this.period[s]!);
    if (this.short[s]! >= SHORT_MOST) this.idle(s);
  }

  /** Pulls a stack of ammunition from the mount's inventory into its magazine. False if there was too little. */
  private pull(s: number): boolean {
    const { items, world } = this.ctx;
    const rec = this.recs[s]!, item = this.magItem[s]!, inv = items.inv(rec);
    const have = inv.total(item);
    const need = this.rounds[s]! - this.ammo[s]!;
    if (have < need) return false;
    const n = Math.min(have, Math.max(need, world.reg.stack[item]!));
    if (!items.burnItem(rec, item, n)) return false;
    this.ammo[s] = this.ammo[s]! + n;
    rec.own(MOUNT).magazine = this.ammo[s]!;
    return true;
  }

  /** An empty mount tries its inventory again, at most once each EMPTY_RETRY ticks. */
  private load(s: number, tick: number): boolean {
    if (tick < this.emptyAt[s]!) return false;
    this.emptyAt[s] = tick + EMPTY_RETRY;
    if (this.ammo[s]! < this.rounds[s]! && !this.pull(s)) return false;
    this.state[s] = MOUNT_IDLE;
    this.changed(s);
    return true;
  }

  private empty(s: number, tick: number): void {
    if (this.target[s]! >= 0) this.untarget(s);
    this.target[s] = -1;
    if (this.state[s] === MOUNT_EMPTY) return;
    this.keep(s, tick);
    this.state[s] = MOUNT_EMPTY;
    this.emptyAt[s] = tick + EMPTY_RETRY;
    this.changed(s);
    const rec = this.recs[s]!;
    this.ctx.bus.after(MOUNT_EMPTIED, { mount: rec.pid, kind: this.ctx.world.reg.ids[this.kind[s]!]!, team: this.team[s]! });
  }

  /** Marks the record to be saved with its magazine as it is. */
  private keep(s: number, tick: number): void {
    const rec = this.recs[s]!;
    this.savedAt[s] = tick;
    rec.own(MOUNT).magazine = this.ammo[s]!;
    this.ctx.records.dirty.add(rec.pid);
  }

  /** Lets go of its target. */
  private idle(s: number): void {
    if (this.target[s]! >= 0) this.untarget(s);
    if (this.state[s] === MOUNT_FIRING) {
      this.keep(s, this.ctx.world.tick);
      [this.lastE[s], this.lastGen[s], this.lastAt[s]] = [this.target[s]!, this.targetGen[s]!, this.ctx.world.tick];
    }
    this.target[s] = -1;
    if (this.state[s] === MOUNT_HOLDING || this.state[s] === MOUNT_FIRING) {
      this.state[s] = MOUNT_IDLE;
      this.changed(s);
    }
  }

  private untarget(s: number): void {
    const e = this.target[s]!, n = (this.onTarget.get(e) ?? 1) - 1;
    if (n <= 0) this.onTarget.delete(e);
    else this.onTarget.set(e, n);
  }

  // ---- Rockets and grenades.

  private readonly explosive = (handle: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, team: number): void => {
    if (this.castsLeft <= 0 || this.interceptsLeft <= 0) return;
    const cell = this.cellOf(x, z);
    if (this.cellCount[cell] === 0 || !this.ctx.world.trust.isTarget(this.cellTeam[cell]!, team)) return;
    // As with bodies: on PvE no tribe's round is any other tribe's to shoot down.
    if (team !== 0 && this.tuning.pve) return;
    const list = this.cellList[cell]!;
    for (let i = 0; i < list.length; i++) {
      const s = list[i]!;
      if ((this.flags[s]! & F_INTERCEPTS) === 0 || !this.ctx.world.trust.isTarget(this.team[s]!, team) || !this.ready(s) || this.state[s] === MOUNT_EMPTY) continue;
      const dx = x - this.px[s]!, dy = y - (this.py[s]! + this.up[s]!), dz = z - this.pz[s]!, r = this.reach[s]!;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r * r || d2 < 1) continue;
      // The head must turn as fast as the round crosses its sight.
      const cx = vy * dz - vz * dy, cy = vz * dx - vx * dz, cz = vx * dy - vy * dx;
      if (Math.sqrt(cx * cx + cy * cy + cz * cz) / d2 > this.turn[s]!) continue;
      if (this.ammo[s]! < this.rounds[s]! && !this.pull(s)) continue;
      const tick = this.ctx.world.tick;
      if (this.rocketHidden(s, handle, tick)) continue;
      const d = Math.sqrt(d2);
      // Looking for a round is on a small budget of its own; only a round shot down is a shot.
      this.interceptsLeft--;
      this.casts++;
      const ox = this.px[s]!, oy = this.py[s]! + this.up[s]!, oz = this.pz[s]!;
      if (castWorld(this.ctx.world, ox, oy, oz, dx / d, dy / d, dz / d, d, false, this.recs[s]!.at) !== HIT_NONE) {
        this.hideRocket(s, handle, tick);
        if (this.interceptsLeft <= 0) return;
        continue;
      }
      this.castsLeft--;
      this.ammo[s] = this.ammo[s]! - this.rounds[s]!;
      this.keep(s, this.ctx.world.tick);
      this.touchOwn(s);
      this.shots++;
      if (this.ctx.projectiles.intercept(handle)) this.intercepted++;
      this.heat(s, this.ctx.world.tick);
      return;
    }
  };

  /** Whether `s` found round `handle` hidden lately. */
  private rocketHidden(s: number, handle: number, tick: number): boolean {
    for (let k = 0; k < HIDDEN_ROUNDS; k++) if (this.hiddenRound[s * HIDDEN_ROUNDS + k] === handle && this.hiddenUntil[s * HIDDEN_ROUNDS + k]! >= tick) return true;
    return false;
  }

  private hideRocket(s: number, handle: number, tick: number): void {
    let at = 0;
    for (let k = 1; k < HIDDEN_ROUNDS; k++) if (this.hiddenUntil[s * HIDDEN_ROUNDS + k]! < this.hiddenUntil[s * HIDDEN_ROUNDS + at]!) at = k;
    this.hiddenRound[s * HIDDEN_ROUNDS + at] = handle;
    this.hiddenUntil[s * HIDDEN_ROUNDS + at] = tick + HIDDEN_TICKS;
  }

  // ---- Rows.

  private changed(s: number): void {
    if (this.pending[s] === 1) return;
    this.pending[s] = 1;
    this.waiting.push(s);
  }

  /** Sessions gone take what they were told with them. */
  private forget(): void {
    for (const [c, t] of this.told) {
      if (c.active && !c.closed) continue;
      this.toldRows -= t.rows.size;
      this.told.delete(c);
    }
  }

  /** Rows whose turn has come are made the told state. */
  private publish(tick: number): void {
    const w = this.waiting;
    for (let i = w.length - 1; i >= 0; i--) {
      const s = w[i]!;
      if (tick - this.rowAt[s]! < ROW_TICKS) continue;
      // Let go while firing, it may take the same target up again: its idle row waits a little before it is told.
      if (this.state[s] === MOUNT_IDLE && this.toldState[s] === MOUNT_FIRING && this.online(s) && this.lastE[s]! >= 0 && tick - this.lastAt[s]! < REPICK_TICKS) continue;
      w[i] = w[w.length - 1]!;
      w.pop();
      this.pending[s] = 0;
      const state = this.state[s]!, e = this.target[s]!;
      const target = (state === MOUNT_HOLDING || state === MOUNT_FIRING) && e >= 0 ? this.ctx.world.ents.handleOf(e) : 0;
      let began = this.began[s]!;
      // A start told is at most MOUNT_SINCE_MOST before the message: moved on by whole periods, the shots stay where they were.
      const most = tick * SHOT_UNITS - 60000;
      if (state === MOUNT_FIRING && began < most) {
        const p = this.period[s]!, k = Math.ceil((most - began) / p);
        began += k * p;
        this.began[s] = began;
        this.shotK[s] = this.shotK[s]! - Math.min(this.shotK[s]!, k);
      }
      if (state === this.toldState[s] && target === this.toldTarget[s] && (state !== MOUNT_FIRING || began === this.toldBegan[s])) continue;
      this.toldState[s] = state;
      this.toldTarget[s] = target;
      this.toldBegan[s] = began;
      this.row[s] = ++this.rowNumber;
      this.rowAt[s] = tick;
      if (state === MOUNT_IDLE) this.live.delete(s);
      else this.live.add(s);
      this.toldNow.push(s);
    }
  }

  /** The open panel's line of this mount is due again, at its next send. */
  private touchOwn(s: number): void {
    if (this.ownDirty[s] === 1) return;
    this.ownDirty[s] = 1;
    this.owned.push(s);
  }

  private stamps(): void {
    for (const s of this.owned) {
      this.ownDirty[s] = 0;
      this.ownStamp[s] = this.ownStamp[s]! + 1;
    }
    this.owned.length = 0;
  }

  // ---- The grid and the columns.

  private cellOf(x: number, z: number): number {
    const cx = Math.min(this.cellsX - 1, Math.max(0, Math.floor(x / MOUNT_CELL)));
    const cz = Math.min(this.cellsZ - 1, Math.max(0, Math.floor(z / MOUNT_CELL)));
    return cz * this.cellsX + cx;
  }

  /** Visits each mount standing within `r` metres of (x, z) across the ground, once. */
  private within(x: number, z: number, r: number, visit: (s: number) => void): void {
    const x0 = Math.max(0, Math.floor((x - r) / MOUNT_CELL)), x1 = Math.min(this.cellsX - 1, Math.floor((x + r) / MOUNT_CELL));
    const z0 = Math.max(0, Math.floor((z - r) / MOUNT_CELL)), z1 = Math.min(this.cellsZ - 1, Math.floor((z + r) / MOUNT_CELL));
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        const list = this.standList[cz * this.cellsX + cx];
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const s = list[i]!, dx = this.px[s]! - x, dz = this.pz[s]! - z;
          if (dx * dx + dz * dz <= r * r) visit(s);
        }
      }
    }
  }

  /** Files a mount where it stands, for `within`. */
  private file(s: number): void {
    if (this.standCell[s]! >= 0) this.unfile(s);
    const cell = this.cellOf(this.px[s]!, this.pz[s]!);
    const list = this.standList[cell] ?? (this.standList[cell] = []);
    this.standCell[s] = cell;
    this.standAt[s] = list.length;
    list.push(s);
  }

  private unfile(s: number): void {
    const cell = this.standCell[s]!;
    if (cell < 0) return;
    const list = this.standList[cell]!, at = this.standAt[s]!, last = list.pop()!;
    if (last !== s) {
      list[at] = last;
      this.standAt[last] = at;
    }
    if (list.length === 0) this.standList[cell] = undefined;
    this.standCell[s] = -1;
  }

  /** Where a mount stands, from its piece at `ref`. */
  private stand(s: number, ref: number): void {
    const { world } = this.ctx;
    const t = world.structs.chunks[ref >>> 16]!, slot = ref & 65535;
    const f = this.facets[s]!;
    const yaw = (t.yaw[slot]! / YAW_UNITS) * Math.PI * 2, c = Math.cos(yaw), n = Math.sin(yaw);
    this.ref[s] = ref;
    this.bySlot.set(ref, s);
    this.px[s] = t.x[slot]! + f.pivot[0] * c + f.pivot[2] * n;
    this.py[s] = t.y[slot]! + f.pivot[1];
    this.pz[s] = t.z[slot]! - f.pivot[0] * n + f.pivot[2] * c;
    this.fwd[s] = Math.sqrt((f.muzzle[0] - f.pivot[0]) ** 2 + (f.muzzle[2] - f.pivot[2]) ** 2);
    this.up[s] = f.muzzle[1] - f.pivot[1];
  }

  /** Works out a mount's numbers from its facet, its settings and the tuning, and puts it in the grid as they say. */
  private settle(s: number): void {
    const reg = this.ctx.world.reg, f = this.facets[s]!, m = this.recs[s]!.own(MOUNT), t = this.tuning;
    if ((this.flags[s]! & F_AWAY) === 0) this.ctx.world.structs.setMountOnline(this.ref[s]!, this.online(s));
    const [wasReach, wasMask] = [this.reach[s]!, this.mask[s]!];
    this.weapon[s] = reg.index.get(f.weapon)!;
    this.magItem[s] = reg.index.get(f.ammo)!;
    const weapon = reg.defs[this.weapon[s]!] as { weapon?: { ammo?: readonly string[] } };
    this.round[s] = reg.index.get(weapon.weapon?.ammo?.[0] ?? f.ammo)!;
    this.speed[s] = reg.ammoSpeed[this.round[s]!]!;
    this.flags[s] = (this.flags[s]! & ~(F_BOLT | F_INTERCEPTS)) | (this.speed[s]! > 0 ? F_BOLT : 0) | (f.intercepts ? F_INTERCEPTS : 0);
    this.rounds[s] = Math.max(1, Math.round(f.rounds * t.ammoPerShot));
    const period = this.period[s]!;
    this.period[s] = periodUnits(f.period, this.rate256);
    this.turn[s] = f.turn;
    this.reach[s] = Math.fround(MOUNT_RANGES[m.range]! * t.range);
    this.warn[s] = Math.round(m.warning * 30);
    this.lo[s] = m.lo;
    this.hi[s] = m.hi;
    const ids = (list: readonly string[]): Set<number> | null => {
      if (list.length === 0) return null;
      const out = new Set<number>();
      for (const id of list) {
        const k = reg.index.get(id);
        if (k !== undefined) out.add(k);
      }
      return out;
    };
    this.include[s] = ids(m.include);
    this.exclude[s] = ids(m.exclude);
    this.picky[s] = this.include[s] || this.exclude[s] || m.hi > 0 ? 1 : 0;
    let mask = TARGET_MODES[MODE_NAMES[m.mode] ?? "all"] & t.classes;
    if (t.pve) mask &= TARGET_WILD;
    this.mask[s] = mask;
    if (this.target[s]! >= 0 && (mask & this.targetClass[s]!) === 0) this.idle(s);
    // What was offered under other rules is offered again under these.
    if (mask !== wasMask) this.candN[s] = 0;
    if (this.state[s] === MOUNT_FIRING && this.period[s] !== period) {
      // A new rate keeps the shot under way where it was.
      const tick = this.ctx.world.tick;
      this.began[s] = tick * SHOT_UNITS;
      this.shotK[s] = shotAt(this.began[s]!, tick, this.period[s]!);
      this.changed(s);
    }
    if (!this.ready(s) || mask === 0) {
      this.unplace(s);
      this.idle(s);
      return;
    }
    // Filed again only where what it covers or wants changed.
    if (this.placed[s] === 1 && (this.reach[s] !== wasReach || mask !== wasMask)) this.unplace(s);
    this.place(s);
  }

  private placed = new Uint8Array(0);
  private pickLate = new Uint8Array(0);
  private blinds = new Uint8Array(0);
  private blindE = new Int32Array(0);
  private blindGen = new Uint16Array(0);
  private blindShape = new Uint32Array(0);
  private blindUntil = new Int32Array(0);
  private blindX = new Float32Array(0);
  private hiddenRound = new Int32Array(0);
  private lastE = new Int32Array(0);
  private lastGen = new Uint16Array(0);
  private lastAt = new Int32Array(0);
  private hiddenUntil = new Int32Array(0);
  private blindY = new Float32Array(0);
  private blindZ = new Float32Array(0);
  /** 1 for a mount with species or level rules. */
  private picky = new Uint8Array(0);

  private place(s: number): void {
    if (this.placed[s] === 1 || !this.ready(s) || this.mask[s] === 0) return;
    this.placed[s] = 1;
    this.tallyDefense(s, 1);
    const cells = (this.slotCells[s] ??= []), at = (this.slotAt[s] ??= []);
    cells.length = 0;
    at.length = 0;
    const r = this.reach[s]!, x = this.px[s]!, z = this.pz[s]!, team = this.team[s]!, mask = this.mask[s]!;
    // What it was filed with is what it is taken out with, whatever has changed since.
    this.filedTeam[s] = team;
    this.filedMask[s] = mask;
    const x0 = Math.max(0, Math.floor((x - r) / MOUNT_CELL)), x1 = Math.min(this.cellsX - 1, Math.floor((x + r) / MOUNT_CELL));
    const z0 = Math.max(0, Math.floor((z - r) / MOUNT_CELL)), z1 = Math.min(this.cellsZ - 1, Math.floor((z + r) / MOUNT_CELL));
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        const cell = cz * this.cellsX + cx;
        const list = this.cellList[cell] ?? (this.cellList[cell] = []);
        cells.push(cell);
        at.push(list.length);
        list.push(s);
        this.tally(cell, team, mask, 1);
      }
    }
  }

  private unplace(s: number): void {
    if (this.placed[s] !== 1) return;
    this.placed[s] = 0;
    this.tallyDefense(s, -1);
    const cells = this.slotCells[s]!, at = this.slotAt[s]!, team = this.filedTeam[s]!, mask = this.filedMask[s]!;
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i]!, list = this.cellList[cell]!, last = list.pop()!;
      if (last !== s) {
        // The last of the list takes its place: tell the last where it now is.
        const pos = at[i]!;
        list[pos] = last;
        this.slotAt[last]![this.slotCells[last]!.indexOf(cell)] = pos;
      }
      if (list.length === 0) this.cellList[cell] = undefined;
      this.tally(cell, team, mask, -1);
    }
    cells.length = 0;
    at.length = 0;
  }

  /** Counts a mount of `team` wanting `mask` into a cell (`by` 1) or out of it (-1): its sole team and its classes. */
  private tally(cell: number, team: number, mask: number, by: 1 | -1): void {
    const n = this.cellCount[cell]! + by;
    this.cellCount[cell] = n;
    for (let b = 0; b < 4; b++) if ((mask & (1 << b)) !== 0) this.cellBits[cell * 4 + b] = this.cellBits[cell * 4 + b]! + by;
    if (by === 1) {
      if (n === 1) {
        this.cellLead[cell] = team;
        this.cellLeadN[cell] = 1;
      } else if (this.cellLead[cell] === team) this.cellLeadN[cell] = this.cellLeadN[cell]! + 1;
      else this.cellOther[cell] = this.cellOther[cell]! + 1;
    } else if (this.cellLead[cell] === team) this.cellLeadN[cell] = this.cellLeadN[cell]! - 1;
    else this.cellOther[cell] = this.cellOther[cell]! - 1;
    if (n > 0 && this.cellLeadN[cell] === 0) this.relead(cell);
    let bits = 0;
    for (let b = 0; b < 4; b++) if (this.cellBits[cell * 4 + b]! > 0) bits |= 1 << b;
    this.cellMask[cell] = bits;
    this.cellTeam[cell] = n === 0 ? 0 : this.cellOther[cell]! > 0 ? -1 : this.cellLead[cell]!;
  }

  /** The counted team of a cell went: another of its mounts' teams is counted, from its list. */
  private relead(cell: number): void {
    const list = this.cellList[cell]!, lead = this.filedTeam[list[0]!]!;
    let n = 0;
    for (const s of list) if (this.filedTeam[s] === lead) n++;
    this.cellLead[cell] = lead;
    this.cellLeadN[cell] = n;
    this.cellOther[cell] = list.length - n;
  }

  /**
   * With the hard limit, a mount holds fire where `limit` older ones that fire stand within `limitRange` of it. Only the
   * mounts asked about and those newer near any that changed are judged again, oldest first: each depends on the older.
   */
  private relimit(): void {
    const t = this.tuning, on = t.hardLimit && t.limit > 0, range = t.limitRange;
    const work = [...this.limitDirty].filter((s) => this.recs[s] !== null).sort(this.byAge);
    const seeds = this.limitSeeds;
    this.limitDirty.clear();
    const queued = new Set(work);
    let judged = 0;
    for (let i = 0; i < work.length; i++) {
      const s = work[i]!, pid = this.recs[s]!.pid, seed = seeds.has(s);
      // A long cascade is spread over ticks, oldest first; a mount just come is judged at once.
      if (!seed && judged >= JUDGED_MOST) {
        for (let k = i; k < work.length; k++) this.limitDirty.add(work[k]!);
        return;
      }
      if (!seed) judged++;
      seeds.delete(s);
      let over = false;
      if (on) {
        over = this.olderFiring(s, pid, range, t.limit) >= t.limit;
      }
      const was = (this.flags[s]! & F_LIMITED) !== 0;
      if (over !== was) {
        this.flags[s] = over ? this.flags[s]! | F_LIMITED : this.flags[s]! & ~F_LIMITED;
        this.touchOwn(s);
        if (over) {
          this.unplace(s);
          this.idle(s);
        } else this.place(s);
      }
      if (!on || (over === was && !(seed && !over))) continue;
      // The newer near it count one more that fires, or one fewer: only those whose state that could turn are judged.
      const fewer = over;
      this.within(this.px[s]!, this.pz[s]!, range, (k) => {
        if (queued.has(k) || this.recs[k]!.pid < pid || ((this.flags[k]! & F_LIMITED) !== 0) !== fewer) return;
        queued.add(k);
        let at = work.length;
        while (at > i + 1 && this.recs[work[at - 1]!]!.pid > this.recs[k]!.pid) at--;
        work.splice(at, 0, k);
      });
    }
  }

  /** Mounts older than `pid` that fire within `range` of `s`, counted up to `most`. */
  private olderFiring(s: number, pid: number, range: number, most: number): number {
    const x = this.px[s]!, z = this.pz[s]!, r2 = range * range;
    const x0 = Math.max(0, Math.floor((x - range) / MOUNT_CELL)), x1 = Math.min(this.cellsX - 1, Math.floor((x + range) / MOUNT_CELL));
    const z0 = Math.max(0, Math.floor((z - range) / MOUNT_CELL)), z1 = Math.min(this.cellsZ - 1, Math.floor((z + range) / MOUNT_CELL));
    let n = 0;
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        const list = this.standList[cz * this.cellsX + cx];
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const k = list[i]!;
          if (k === s || (this.flags[k]! & F_LIMITED) !== 0 || this.recs[k]!.pid >= pid) continue;
          const dx = this.px[k]! - x, dz = this.pz[k]! - z;
          if (dx * dx + dz * dz <= r2 && ++n >= most) return n;
        }
      }
    }
    return n;
  }

  private readonly byAge = (a: number, b: number): number => this.recs[a]!.pid - this.recs[b]!.pid;
  /** Mounts to judge again against the hard limit, and those newly come or gone whose newer neighbours are judged too. */
  private readonly limitDirty = new Set<number>();
  private readonly limitSeeds = new Set<number>();

  /** A mount came: it and, if it fires, the newer near it are judged at the tick's end. */
  private limitArrived(s: number): void {
    if (!(this.tuning.hardLimit && this.tuning.limit > 0)) return;
    this.limitDirty.add(s);
    this.limitSeeds.add(s);
  }

  /** A mount goes: the newer held near it are judged again. */
  private limitLeft(s: number): void {
    if (!(this.tuning.hardLimit && this.tuning.limit > 0) || (this.flags[s]! & F_LIMITED) !== 0) return;
    // The newer near it count one fewer that fires: only those held may now fire.
    const pid = this.recs[s]!.pid;
    this.within(this.px[s]!, this.pz[s]!, this.tuning.limitRange, (k) => {
      if (k !== s && this.recs[k]!.pid > pid && (this.flags[k]! & F_LIMITED) !== 0) this.limitDirty.add(k);
    });
  }

  /** Mints what the magazine holds back into the mount's inventory, and what will not fit into a cache beside it. */
  private giveBack(s: number, rec: EntityRecord): void {
    const n = this.ammo[s]!;
    this.ammo[s] = 0;
    if (n <= 0) return;
    const { items } = this.ctx, item = this.magItem[s]!;
    const made = items.mint(rec, item, n);
    if (made >= n) return;
    const cache = this.ctx.spill(this.px[s]!, this.py[s]!, this.pz[s]!, rec.name);
    items.mint(cache, item, n - made);
  }

  private drop(s: number): void {
    const rec = this.recs[s]!;
    this.leaveSlot(s);
    this.limitDirty.delete(s);
    this.limitSeeds.delete(s);
    this.idle(s);
    this.byId.delete(rec.pid);
    if (this.inHot[s] === 1) {
      this.inHot[s] = 0;
      const at = this.hot.indexOf(s);
      if (at >= 0) this.hot.splice(at, 1);
    }
    if (this.pending[s] === 1) {
      this.pending[s] = 0;
      const at = this.waiting.indexOf(s);
      if (at >= 0) this.waiting.splice(at, 1);
    }
    this.live.delete(s);
    this.row[s] = ++this.rowNumber;
    this.toldState[s] = MOUNT_IDLE;
    this.recs[s] = null;
    this.facets[s] = null;
    this.flags[s] = 0;
    this.free.push(s);
  }

  private stored(s: number): number {
    const rec = this.recs[s];
    return rec ? this.ctx.items.inv(rec).total(this.magItem[s]!) : 0;
  }

  private settingsOf(m: MountPart): MountSettings {
    return {
      range: m.range as 0 | 1 | 2, mode: MODE_NAMES[m.mode] ?? "all", warning: m.warning as 0 | 2 | 4,
      ...(m.include.length > 0 ? { include: [...m.include] } : {}), ...(m.exclude.length > 0 ? { exclude: [...m.exclude] } : {}),
      ...(m.hi > 0 ? { levels: [m.lo, m.hi] as const } : {}),
    };
  }

  private write(m: MountPart, v: MountSettings): void {
    m.range = Math.max(0, Math.min(2, Math.round(v.range)));
    m.mode = Math.max(0, MODE_NAMES.indexOf(v.mode));
    m.warning = Math.max(0, Math.min(60, Math.round(v.warning)));
    m.include = (v.include ?? []).slice(0, 32);
    m.exclude = (v.exclude ?? []).slice(0, 32);
    const [lo, hi] = v.levels ?? [0, 0];
    m.lo = Math.max(0, Math.min(65535, Math.round(lo)));
    m.hi = Math.max(0, Math.min(65535, Math.round(hi)));
  }

  private take(): number {
    const s = this.free.pop();
    if (s !== undefined) return s;
    if (this.top === this.cap) this.grow(this.cap * 2);
    return this.top++;
  }

  private grow(cap: number): void {
    const wide = <T extends Float32Array | Float64Array | Int32Array | Uint32Array | Uint16Array | Uint8Array>(a: T, per = 1): T => {
      const b = new (a.constructor as new (n: number) => T)(cap * per);
      b.set(a);
      return b;
    };
    this.ref = wide(this.ref);
    this.kind = wide(this.kind);
    this.team = wide(this.team);
    this.px = wide(this.px);
    this.py = wide(this.py);
    this.pz = wide(this.pz);
    this.reach = wide(this.reach);
    this.mask = wide(this.mask);
    this.flags = wide(this.flags);
    this.warn = wide(this.warn);
    this.lo = wide(this.lo);
    this.hi = wide(this.hi);
    this.ammo = wide(this.ammo);
    this.rounds = wide(this.rounds);
    this.weapon = wide(this.weapon);
    this.round = wide(this.round);
    this.magItem = wide(this.magItem);
    this.period = wide(this.period);
    this.fwd = wide(this.fwd);
    this.up = wide(this.up);
    this.turn = wide(this.turn);
    this.speed = wide(this.speed);
    this.target = wide(this.target);
    this.targetGen = wide(this.targetGen);
    this.targetClass = wide(this.targetClass);
    this.targetScore = wide(this.targetScore);
    this.state = wide(this.state);
    this.began = wide(this.began);
    this.shotK = wide(this.shotK);
    this.due = wide(this.due);
    this.firedAt = wide(this.firedAt);
    this.fireAt = wide(this.fireAt);
    this.short = wide(this.short);
    this.cand = wide(this.cand, CANDIDATES);
    this.candGen = wide(this.candGen, CANDIDATES);
    this.candScore = wide(this.candScore, CANDIDATES);
    this.candClass = wide(this.candClass, CANDIDATES);
    this.candN = wide(this.candN);
    this.hotUntil = wide(this.hotUntil);
    this.inHot = wide(this.inHot);
    this.emptyAt = wide(this.emptyAt);
    this.savedAt = wide(this.savedAt);
    this.toldState = wide(this.toldState);
    this.toldTarget = wide(this.toldTarget);
    this.toldBegan = wide(this.toldBegan);
    this.row = wide(this.row);
    this.rowAt = wide(this.rowAt);
    this.pending = wide(this.pending);
    this.ownStamp = wide(this.ownStamp);
    this.ownDirty = wide(this.ownDirty);
    this.placed = wide(this.placed);
    this.pickLate = wide(this.pickLate);
    this.blinds = wide(this.blinds);
    this.blindE = wide(this.blindE, BLIND);
    this.blindGen = wide(this.blindGen, BLIND);
    this.blindShape = wide(this.blindShape, BLIND);
    this.blindUntil = wide(this.blindUntil, BLIND);
    this.blindX = wide(this.blindX, BLIND);
    this.hiddenRound = wide(this.hiddenRound, HIDDEN_ROUNDS);
    this.lastE = wide(this.lastE);
    this.lastGen = wide(this.lastGen);
    this.lastAt = wide(this.lastAt);
    this.hiddenUntil = wide(this.hiddenUntil, HIDDEN_ROUNDS);
    this.blindY = wide(this.blindY, BLIND);
    this.blindZ = wide(this.blindZ, BLIND);
    this.picky = wide(this.picky);
    this.marks = wide(this.marks);
    this.routeSeen = wide(this.routeSeen);
    const was = this.cap;
    this.standCell = wide(this.standCell);
    this.standCell.fill(-1, was);
    this.standAt = wide(this.standAt);
    this.filedTeam = wide(this.filedTeam);
    this.filedMask = wide(this.filedMask);
    this.cap = cap;
  }
}
