// Judges every build request. The client names a frame and a slot's key, and the server works out the pose and every check from its own rows (shared/world/lattice/place.ts).
// A door opens by becoming another kind in the same place. Locks, PINs and box contents are a record beside the row (server/fixtures.ts).

import { RANK_ADMIN } from "../shared/ranks.ts";
import { reachBarredTo, shellBetween } from "./place.ts";
import type { Holders } from "./holders.ts";
import { STRUCT_UNITS } from "../shared/coords.ts";
import type { StructureDef } from "../shared/content/defs.ts";
import type { BitReader } from "../shared/net/codec.ts";
import { limitWords } from "../shared/net/limit-words.ts";
import { MAX_NAME_BYTES, TEXT_NOTICE, PLACED_METRES, PLACED_NONE, S_PLACED, RESULT_DAMAGED, RESULT_DENIED, RESULT_ENEMY_NEAR, RESULT_FAR, RESULT_FULL, RESULT_INVALID, RESULT_LIMIT, RESULT_LOCKED, RESULT_NOT_EMPTY, RESULT_NOT_YOURS, RESULT_NO_SNAP, RESULT_NO_SUPPORT, RESULT_OBSTRUCTED, RESULT_OK, RESULT_PIN, RESULT_RATE, RESULT_SHORT, RESULT_WAIT, SESSION_ALIVE } from "../shared/net/protocol.ts";
import { stanceEye, stanceHeight } from "../shared/sim/character.ts";
import { HIT_NONE, HIT_STRUCTURE, castWorld, lookDirection, rayHit } from "../shared/world/ray.ts";
import { F_ALIVE, F_PROP } from "../shared/sim/entities.ts";
import { SKIN, capsuleFree, capsuleKind, groundUnder, push } from "../shared/world/collide.ts";
import { PLACE_HANG, PLACE_JOIN, PLACE_NEW, PLACE_PLAN, PLACE_REST, makePlaceRequest, readPlace, type PlaceRequest } from "../shared/net/place.ts";
import { PLACED_MOST, makePlaced, writePlaced } from "../shared/net/placed.ts";
import { PLACE_REACH, makeVerdict, runKey, startBase, validate, validateFree, validatePlan, type Site, type Verdict } from "../shared/world/lattice/place.ts";
import { PLAN_FILL_REACH, pieceBook } from "../shared/world/plan.ts";
import type { Plans } from "./plans.ts";
import { ROLE_FOUNDATION, ROLE_PILLAR, enemyGap, enemyGapFound, floorTop, freePose, restPose, wallPose, units, type Pose } from "../shared/world/snap.ts";
import { Collapse } from "../shared/world/collapse.ts";
import { Found, GONE_FELL, GONE_TAKEN, moveRowTimers, toldHealth, type PartTable } from "../shared/world/structures.ts";
import { Support } from "../shared/world/support.ts";
import { ACT_REACH, DEVICE_TEXT_BYTES, NO_PIN, PIN_TRIES, PIN_WAIT_TICKS, STRUCT_DEMOLISH, STRUCT_DEVICE, STRUCT_LIGHT, STRUCT_LOCK, STRUCT_NAME, STRUCT_PICKUP, STRUCT_PIN, STRUCT_REPAIR, STRUCT_REST, STRUCT_SIT, STRUCT_TRAVEL, STRUCT_TEK_DOOR, STRUCT_SEARCH, STRUCT_TEK_SOLID, STRUCT_UNLOCK, STRUCT_USE, cost, refundOf, repairCostOf, STRUCT_DOG_HOME, STRUCT_PULL_AMMO, STRUCT_SPLIT_AMMO } from "../shared/world/upkeep.ts";
import { TekPhaseWalls } from "./tek-phase-walls.ts";
import { TekDoors } from "./tek-doors.ts";
import type { Fixtures } from "./fixtures.ts";
import { TICK_RATE } from "../shared/coords.ts";
import { Decay } from "./decay.ts";
import { BuildLimits } from "./limits.ts";
import { registerBuildPreview } from "./build-preview.ts";
import { Guesses } from "./guesses.ts";
import type { Rules } from "./settings/rules.ts";
import type { Client, GameServer } from "./game.ts";
import type { Items } from "./items.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { Tribes } from "./tribes.ts";
import type { ServerWorld } from "./world.ts";
import { event, type Bus } from "./events/bus.ts";
import { familyOf } from "../shared/sim/families.ts";
import { Signal, Veto } from "./signal.ts";
import { clearFault } from "./keep-clear.ts";
import type { DeviceGone } from "./api/device.ts";
import type { Devices, PadTrip } from "./devices.ts";
import { DEVICE_CLOSE } from "../shared/net/panel.ts";
import { ION_WAIT } from "./ion.ts";

/** In a `build.place` event, the target of a piece that rests on nothing built. */
export const NO_TARGET = 0xffffffff;
/** Pieces a session may set down in a second, and at once. */
export const PLACE_RATE = 64;
/** Metres. A body this far into a piece's place is in its way. */
const BODY_SLACK = 0.1;
/** Metres. Nothing is built this near another tribe's foundation, or this near its pillar. */
export const ENEMY_FOUNDATION = 50;
export const ENEMY_PILLAR = 10;
/** Work a collapse may do in one tick, in the units shared/world/collapse.ts counts. About a millisecond. A larger collapse takes more ticks. */
export const COLLAPSE_WORK = 16000;
/** Ticks from one removal of a collapse to its next. Fewer, larger removals tell a house's fall in under 2 bytes a piece. */
export const WAVE_TICKS = 2;
/** Pieces a collapse's first removal takes, and how many more each next one may: a front moving out, a house down in 0.7 s. */
export const FALL_FIRST = 32;
export const FALL_GAIN = 20;
/** The most one removal takes. Judging finds 165 to 350 a tick; each removed costs the tick 1.5 µs more, a box's contents 3. */
export const FALL_MOST = 256;

/** The most pieces a collapse's next removal may take, after `made` removals. */
export function fallMost(made: number): number {
  return Math.min(FALL_MOST, FALL_FIRST + FALL_GAIN * made);
}

export interface BuildContext {
  readonly world: ServerWorld;
  readonly game: GameServer;
  readonly records: Records;
  readonly items: Items;
  readonly tribes: Tribes;
  readonly rules: Rules;
  readonly fixtures: Fixtures;
  /** Throws the moving static at a ref (server/motion.ts). Returns a RESULT code. */
  motion(ref: number): number;
  /** Lights the fire at a ref, or puts it out. Returns a RESULT code. */
  light(ref: number): number;
  hammer(e: number): void;
  /** Names the bed at a ref, or travels from it (STRUCT_NAME, STRUCT_TRAVEL; server/beds.ts). Returns a RESULT code. */
  bed(c: Client, ref: number, action: number, name: string): number;
  /** Sits `c` at the chair of the desk at a ref, its box `box` open to them (server/rest.ts). Returns a RESULT code. */
  sit(c: Client, ref: number, box: EntityRecord): number;
  /** Returns a new empty cache at that place. */
  /** `owner` is the survivor a refund is for, so that its refunds share a cache and are counted as its own. */
  spill(x: number, y: number, z: number, name: string, owner?: number): EntityRecord;
  readonly bus: Bus;
}

const BUILD_PLACE = event("build.place");
const BUILD_PLACED = event("build.placed");
const STRUCTURE_ACT = event("structure.act");
const CONTAINER_OPEN = event("container.open");
const STRUCTURE_GONE = event("structure.gone");
/** What is done to a piece, as a module is told it, by STRUCT_ action. And why one is gone, by GONE_ cause. */
const ACT_WORDS: readonly string[] = ["pickup", "demolish", "repair", "lock", "unlock", "pin", "use", "light", "name", "travel", "tekDoor", "tekSolid", "search", "device", "rest", "sit", "dogHome", "pullAmmo", "splitAmmo"];
const GONE_WORDS: readonly string[] = ["taken", "destroyed", "fell"];

/** A survivor who picked up or demolished a piece is owed what stood on it. `action` says which. `cache` takes what does not fit. */
interface Claim {
  pid: number;
  action: number;
  cache: EntityRecord | null;
}

/** Harmed pieces `hurtAt` holds before it drops those past their repair wait. */
const HURT_KEPT = 8192;

export class Build {
  /** Counters. `fallen` counts pieces that fell when their support went. */
  placed = 0;
  refused = 0;
  /** Why nothing may be built at a place for a reason of the game's own, or "": a supply drop's site on a PvE server (server/supply.ts). */
  readonly keepClear = new Veto<[x: number, z: number], string>("");
  fallen = 0;
  /** `returned` counts pieces that came down with a picked-up or demolished one and were given back. */
  pickedUp = 0;
  demolished = 0;
  repaired = 0;
  returned = 0;
  /** `used` counts uses of doors and boxes, `spilled` boxes emptied into a cache, `landed` pieces that fell whole and were set down again. */
  used = 0;
  spilled = 0;
  landed = 0;
  readonly decay: Decay;
  readonly limits: BuildLimits;
  /** Ref of the last piece set down, or -1. */
  last = -1;
  /** What a device kind's use and STRUCT_DEVICE go to (server/devices.ts). The host sets it. */
  devices: Devices | null = null;
  stock: ((c: Client, ref: number, split: boolean, access: (other: EntityRecord) => boolean) => number) | null = null;
  /**
   * A piece with a fixture record is going, while its row can still be read: how, and who took it (0 for nobody). `how` is
   * "" for a piece that falls whole, whose record lands with it (onLanded), or goes after it with `ref` -1 where it cannot.
   */
  readonly onLeaving = new Signal<[ref: number, rec: EntityRecord, how: DeviceGone | "", byPid: number]>();
  readonly onLanded = new Signal<[rec: EntityRecord, ref: number]>();
  /** The plans, whose pieces a PLACE_PLAN request sets down and which are told of every piece set down. The host sets it. */
  plans: Plans | null = null;
  /** Checks whether a piece about to be built would stand. */
  readonly support: Support;
  readonly collapse: Collapse;
  private readonly ctx: BuildContext;
  private readonly pose: Pose = { x: 0, y: 0, z: 0, yaw: 0 };
  /** Ticks, by ref. Entries are dropped once they no longer matter. */
  private readonly hurtAt = new Map<number, number>();
  /** The size of `hurtAt` past which its old entries are dropped next: twice what a drop left, so a raid's hits do not each walk it. */
  private hurtCap = HURT_KEPT;
  private readonly placedAt = new Map<number, number>();
  /** The tick this server began at. A harmed piece with no entry in `hurtAt` counts as harmed then, so a restart ends no cooldown. */
  private readonly bootAt: number;
  /** Claims on the running collapse, numbered from 1. `claim` is the number the removal in progress is under, or 0. */
  private readonly claims: Claim[] = [];
  private claim = 0;
  /** The tick of the collapse's last removal. */
  private fellAt = -WAVE_TICKS;
  /** Where a running collapse has lost pieces, kept by a save so that a server stopped midway goes on with it (`resume`). */
  readonly unsettled = { dirty: false, serialize: (): string => JSON.stringify(this.collapse.busy ? { at: this.collapse.origin, chunks: [...this.collapse.chunks] } : null) };
  private listed = 0;
  /** Pieces that fell whole and are not yet set down where they land. */
  private readonly landing: { rec: EntityRecord | null; kind: number; x: number; y: number; z: number; yaw: number; owner: number; hp: number }[] = [];
  /**
   * Wrong PINs, counted against the survivor who gave them. Counted against the session's slot, a count went to whoever had
   * the slot next, and it began again after every wait, so a PIN was three guesses every half minute for as long as it took.
   */
  private readonly guesses = new Guesses(PIN_TRIES, PIN_WAIT_TICKS);
  /** By survivor pid: the box it last opened with a PIN, and the PIN it gave. */
  private readonly entered = new Map<number, { box: number; pin: number }>();
  private readonly tekDoors: TekDoors;
  private readonly phaseWalls: TekPhaseWalls;
  private readonly near = new Found();
  private readonly look = [0, 0, 0];
  private readonly inWay: number[] = [];
  /** What `set` last decided, as its session is told (S_PLACED): the piece placed, or what stood in the way. */
  private readonly answer = makePlaced();
  private readonly request = makePlaceRequest();
  private readonly verdict = makeVerdict();
  private readonly slot = { fr: 0, k0: 0, k1: 0 };
  /** What the shared checks ask of this server about a place. `team` is the builder's while a request is judged. */
  private readonly site: Site;
  private team = 0;
  /** The session whose piece is being judged, for the fields it may build in. */
  private builder: Client | null = null;
  /** Per session, the pieces it may still set down and the tick that was counted at. */
  private readonly budget = new WeakMap<Client, { left: number; tick: number }>();

  constructor(ctx: BuildContext) {
    this.ctx = ctx;
    const world = ctx.world;
    this.bootAt = world.tick;
    this.limits = new BuildLimits(world, ctx.rules, ctx.records);
    const structs = world.structs;
    const heightAt = (x: number, z: number): number => world.hf.heightAt(x, z);
    this.support = new Support(structs, world.reg, heightAt);
    this.collapse = new Collapse(structs, world.reg, heightAt);
    this.decay = new Decay(world, ctx.rules);
    this.tekDoors = new TekDoors(ctx, (e, ref, x, y, z) => this.inSight(e, ref, x, y, z, true), (ref, sweep) => this.heldBy(ref, 0, sweep, 0), (ref, to, byPid, sweep) => {
      if (ctx.bus.before(STRUCTURE_ACT, { byPid, ref, action: "use" }) !== "" || !this.swing(ref, to, sweep)) return false;
      this.used++;
      return true;
    });
    this.phaseWalls = new TekPhaseWalls(ctx, (e, ref, x, y, z) => this.inSight(e, ref, x, y, z, true), (ref, kind, entity) => {
      const row = structs.chunks[ref >>> 16]!, i = ref & 65535;
      const x = row.x[i]!, y = row.y[i]!, z = row.z[i]!, yaw = row.yaw[i]!, tw = row.twAt(i);
      return entity === undefined ? this.bodyIn(kind, x, y, z, yaw, tw, world.reg.parts, 0) >= 0
        : this.bodyMeets(entity, kind, x, y, z, yaw, tw, world.reg.parts, 0);
    }, (ref, kind) => this.changeKind(ref, kind), (ref, byPid) => ctx.bus.before(STRUCTURE_ACT, { byPid, ref, action: "use" }) !== "", (ref, kind, entity) => {
      const row = structs.chunks[ref >>> 16]!, i = ref & 65535;
      return this.shove(entity, kind, row.x[i]!, row.y[i]!, row.z[i]!, row.yaw[i]!, row.twAt(i), world.reg.parts, 0, structs.spread[kind]!);
    });
    this.site = {
      structs,
      tables: world.reg,
      heightAt,
      body: (kind, x, y, z, yaw, tw) => this.bodyIn(kind, x, y, z, yaw, tw),
      enemy: (x, z, out) => this.enemyNear(this.team, x, z) && (this.enemyGap(this.team, x, z, out), true),
      // A shell that bars the builder, by its session's standing as its ghost judges; and a safe field, but for an admin.
      shell: (x, y, z, reach) => {
        const t = world.shells, c = this.builder;
        if (!t || t.rows === 0) return false;
        if (t.holds(x, y, z, reach, world.tick, this.team, c && c.ent >= 0 ? (world.standingOf?.(c.ent) ?? null) : null)) return true;
        return !(c && (c.passwordCheats || c.rank >= RANK_ADMIN)) && t.safeHolds(x, y, z, reach, world.tick);
      },
      full: (kind, x, y, z, frame, out) => this.limits.full(kind, x, y, z, frame, this.team, out),
      stands: (kind, x, y, z) => this.support.stands(kind, x, y, z),
      // A frame not made yet has no piece to stand on: its first is one that stands anywhere.
      standsAt: (kind, fr, k0, k1) => {
        const form = world.reg.forms.def[kind]!;
        if (!structs.frames.get(fr)) return form.root === "always";
        const stability = this.support.stabilityAt(kind, fr, k0, k1);
        return stability >= 0 && stability >= (form.need ?? 0);
      },
    };
    registerBuildPreview(ctx, this.limits);
    structs.onFrameMoved.on((_gid, refs) => {
      moveRowTimers(this.hurtAt, refs);
      moveRowTimers(this.placedAt, refs);
      this.last = refs.get(this.last) ?? this.last;
      this.support.forget();
      for (const ref of refs.keys()) this.phaseWalls.removed(ref);
    });
    this.decay.lone = (ref) => {
      this.support.forget();
      const node = this.support.node(ref);
      if (node === null || !node.root || (node.role !== ROLE_FOUNDATION && node.role !== ROLE_PILLAR)) return false;
      // A base of one row has nothing joined to it, and its cells need not be read.
      return structs.frames.get(node.fr)?.live === 1 || node.links.length === 0;
    };
    // Any removal may leave what the piece held unsupported. The collapse already knows about the pieces it fells itself.
    structs.onRemove.on((ref, cause) => {
      this.tekDoors.removed(ref);
      this.phaseWalls.removed(ref);
      this.hurtAt.delete(ref);
      this.placedAt.delete(ref);
      this.leaving(ref, cause);
      if (cause !== GONE_FELL) this.collapse.gone(ref, this.claim);
    });
    this.collapse.onClaim = (ref, claim) => {
      const of = this.claims[claim - 1];
      const t = structs.chunks[Math.floor(ref / 65536)]!;
      // The claimant gets back only its own tribe's pieces. Anything else that comes down falls.
      if (!of || !ctx.tribes.may(ctx.records.byPid.get(of.pid), t.owner[ref & 0xffff]!)) return false;
      const slot = ref & 65535, kind = t.kind[slot]!;
      const asItem = (of.action === STRUCT_PICKUP || world.reg.hangs[kind] !== 0) && this.whole(ref);
      this.giveBack(of, kind, t.x[slot]!, t.y[slot]!, t.z[slot]!, asItem);
      this.returned++;
      this.claimed.set(ref, of);
      return true;
    };
  }

  /** The survivor taking a piece up or down, while it does, and the STRUCT_ action. 0 for a piece that goes any other way. */
  private taker = 0;
  private taking = -1;
  /** Pieces a running collapse is about to take for a claimant, which comes back to it. */
  private readonly claimed = new Map<number, Claim>();

  /** How a piece going by `cause` went, as a device is told, and who did it. */
  private how(ref: number, cause: number): [DeviceGone, number] {
    const of = this.claimed.get(ref);
    if (of) this.claimed.delete(ref);
    if (cause !== GONE_TAKEN) return ["destroyed", 0];
    const action = of ? of.action : this.taking, by = of ? of.pid : this.taker;
    if (action === STRUCT_PICKUP) return ["picked", by];
    if (action === STRUCT_DEMOLISH) return ["demolished", by];
    return [this.decay.removing ? "decayed" : "admin", 0];
  }

  /** A structure is about to go. One that falls whole is queued to land. Otherwise its fixture record goes too, and its contents go to a cache. */
  private leaving(ref: number, cause: number): void {
    const { world, fixtures } = this.ctx;
    const t = world.structs.chunks[Math.floor(ref / 65536)]!;
    const slot = ref & 0xffff;
    const kind = t.kind[slot]!;
    this.ctx.bus.after(STRUCTURE_GONE, { ref, kind: world.reg.ids[kind]!, team: t.owner[slot]!, cause: GONE_WORDS[cause] ?? "", byPid: this.taker });
    const whole = cause === GONE_FELL && world.reg.fallsWhole[kind] === 1;
    const held = fixtures.find(ref);
    if (held && this.onLeaving.size > 0) {
      const [how, by] = whole ? ["" as const, 0] : this.how(ref, cause);
      this.onLeaving.emit(ref, held, how, by);
    } else this.claimed.delete(ref);
    const rec = fixtures.release(ref);
    if (whole) {
      this.landing.push({ rec, kind, x: t.x[slot]!, y: t.y[slot]!, z: t.z[slot]!, yaw: t.yaw[slot]!, owner: t.owner[slot]!, hp: t.hp[slot]! });
      return;
    }
    if (rec) this.empty(rec, t.x[slot]!, t.y[slot]!, t.z[slot]!);
  }

  /** Deletes the record of a removed fixture. Sessions that had it open no longer do, and its contents go to a cache. */
  private empty(rec: EntityRecord, x: number, y: number, z: number): void {
    const { game, records, spill } = this.ctx;
    for (const c of game.clients) if (c?.open === rec.pid) c.open = 0;
    // Finish lazy cooking and spoilage before the cache takes the contents and the station's clock is discarded.
    if (rec.inv) this.ctx.items.inv(rec);
    if (rec.inv && rec.inv.used() > 0) {
      // The cache takes the same inventory object, so nothing is copied or lost.
      const cache = spill(x, y, z, rec.name);
      cache.inv = rec.inv;
      rec.inv = null;
      // A lit preserving bin's clocks run at 10 times; in the cache they run as the cache keeps things (Items.rekeep).
      this.ctx.items.rekeep(cache, this.ctx.world.tick, rec.kind, cache.kind);
      records.dirty.add(cache.pid);
      this.spilled++;
    }
    records.delete(rec.pid);
  }

  /** Whether nothing stands between the eye of body `e` and piece `ref`, along the line to the piece's middle or along where the body looks. */
  private inSight(e: number, ref: number, x: number, y: number, z: number, centreOnly = false, skip = -1): boolean {
    const world = this.ctx.world;
    const ents = world.ents;
    const ex = ents.x[e]!;
    const ey = ents.y[e]! + stanceEye(world.reg.move[ents.kind[e]!]!, ents.stance[e]!);
    const ez = ents.z[e]!;
    const far = Math.hypot(x - ex, y - ey, z - ez);
    if (far < 1e-6) return true;
    if (reachBarredTo(world, e, ex, ey, ez, x, y, z)) return false;
    const hit = castWorld(world, ex, ey, ez, (x - ex) / far, (y - ey) / far, (z - ez) / far, far, false, skip);
    if (hit === HIT_NONE || (hit === HIT_STRUCTURE && rayHit.ref === ref)) return true;
    if (centreOnly) return false;
    const d = this.look;
    lookDirection(ents.yaw[e]!, ents.pitch[e]!, d);
    return castWorld(world, ex, ey, ez, d[0]!, d[1]!, d[2]!, far + 2) === HIT_STRUCTURE && rayHit.ref === ref;
  }

  /**
   * Where a thing falling at (x, z) from height `below` lands: the top of the highest floor under its middle, sloped or not, or
   * the ground. It stands there (Support), and so is not dropped again.
   */
  private floorUnder(x: number, z: number, below: number): number {
    const { world } = this.ctx;
    const structs = world.structs;
    let top = Math.ceil(world.hf.heightAt(x, z) * STRUCT_UNITS) / STRUCT_UNITS;
    const n = structs.query(x - 2.2, z - 2.2, x + 2.2, z + 2.2, this.near);
    const near = this.near.refs;
    for (let i = 0; i < n; i++) {
      const at = floorTop(structs, world.reg, near[i]!, units(x), units(z)) / STRUCT_UNITS;
      if (at > top && at <= below + 1e-6) top = at;
    }
    return top;
  }

  /**
   * Moves every living body out of the place a piece of `kind` is about to be set down in. A body goes aside by the shortest
   * way that is clear all along, so never through a wall, or else up onto the piece. One with no such place stays where it is.
   */
  private makeWay(kind: number, x: number, y: number, z: number, yaw: number, tw: number): void {
    const world = this.ctx.world;
    const ents = world.ents;
    const reg = world.reg;
    const dims = world.dims;
    // Found first and moved after, because a move may take a body from one chunk's list to another's.
    const found = this.inWay;
    found.length = 0;
    const cx = Math.floor(x / 64);
    const cz = Math.floor(z / 64);
    for (let oz = -1; oz <= 1; oz++) {
      for (let ox = -1; ox <= 1; ox++) {
        if (cx + ox < 0 || cz + oz < 0 || cx + ox >= dims.chunksX || cz + oz >= dims.chunksZ) continue;
        for (let i = ents.chunkHead[(cz + oz) * dims.chunksX + cx + ox]!; i >= 0; i = ents.next[i]!) {
          // A rider goes where its mount goes, and a vehicle is not shoved aside: the piece was refused if it met one.
          if ((ents.flags[i]! & (F_ALIVE | F_PROP)) !== F_ALIVE || ents.seat[i] !== 0) continue;
          const k = ents.kind[i]!;
          if (reg.vehicle[k]) continue;
          if (capsuleKind(reg.parts, kind, x, y, z, yaw, tw, ents.x[i]!, ents.y[i]!, ents.z[i]!, reg.bodyRadius[k]!, reg.bodyHeight[k]!, SKIN)) found.push(i);
        }
      }
    }
    const top = y + reg.halfY[kind]!;
    for (const i of found) {
      const k = ents.kind[i]!;
      const move = reg.move[k];
      const r = reg.bodyRadius[k]!;
      const h = move ? stanceHeight(move, ents.stance[i]!) : reg.bodyHeight[k]!;
      const bx = ents.x[i]!;
      const by = ents.y[i]!;
      const bz = ents.z[i]!;
      let ux = bx - x;
      let uz = bz - z;
      const off = Math.hypot(ux, uz);
      ux = off > 1e-3 ? ux / off : 1;
      uz = off > 1e-3 ? uz / off : 0;
      const step = r * 0.5;
      const most = Math.ceil((2 * (world.structs.spread[kind]! + r)) / step);
      let moved = false;
      // Away from the piece's middle first, then to either side, then back across it.
      for (let turn = 0; turn < 4 && !moved; turn++) {
        const dx = turn === 0 ? ux : turn === 1 ? -uz : turn === 2 ? uz : -ux;
        const dz = turn === 0 ? uz : turn === 1 ? ux : turn === 2 ? -ux : -uz;
        for (let n = 1; n <= most && !moved; n++) {
          const px = bx + dx * step * n;
          const pz = bz + dz * step * n;
          const py = Math.max(groundUnder(world.hf, px, pz, r), by);
          // The piece is not built yet, so this asks only about what stands there already.
          if (!capsuleFree(world, px, py, pz, r, h) || shellBetween(world, bx, by, bz, px, py, pz, r, h, ents.team[i]!)) break;
          if (capsuleKind(reg.parts, kind, x, y, z, yaw, tw, px, py, pz, r, h, SKIN)) continue;
          ents.setPosition(i, px, py, pz);
          moved = true;
        }
      }
      if (!moved && capsuleFree(world, bx, top, bz, r, h) && !shellBetween(world, bx, by, bz, bx, top, bz, r, h, ents.team[i]!)) {
        ents.setPosition(i, bx, top, bz);
        moved = true;
      }
      if (moved) ents.vx[i] = ents.vy[i] = ents.vz[i] = 0;
    }
  }

  /** Sets down what fell whole where it lands. Its fixture record, if any, is bound to the new ref. */
  private land(): void {
    const { world, fixtures, game, records, tribes } = this.ctx;
    const limit = { detail: PLACED_NONE, a: 0, b: 0 };
    for (const l of this.landing) {
      const half = world.reg.halfY[l.kind]!;
      const y = this.floorUnder(l.x, l.z, l.y - half) + half;
      let ref = -1;
      if (this.limits.chunk(l.x, l.z, limit)) {
        const message = `A falling piece broke on landing. ${limitWords(limit)}.`;
        tribes.writeLog(l.owner, message);
        for (const c of game.clients) {
          if (!c?.active || c.closed) continue;
          const rec = records.byPid.get(c.pid);
          if (rec && world.trust.sameOwner(rec.team, l.owner)) game.sendText(c, TEXT_NOTICE, message);
        }
      } else {
        this.makeWay(l.kind, l.x, y, l.z, l.yaw, 0);
        ref = world.structs.add(l.kind, l.x, y, l.z, l.yaw, l.owner, l.hp);
      }
      if (ref >= 0) {
        if (l.rec) {
          fixtures.bind(l.rec, ref);
          this.onLanded.emit(l.rec, ref);
        }
        this.landed++;
      } else if (l.rec) {
        this.onLeaving.emit(-1, l.rec, "destroyed", 0);
        this.empty(l.rec, l.x, l.y, l.z);
      }
    }
    this.landing.length = 0;
    this.collapse.built();
  }

  /** The map's things that hold loot, which a use of one goes to. The host sets it. */
  holders: Holders | null = null;

  /**
   * `pin` is NO_PIN for the use button. A door opens or shuts. A box opens, or shuts if this session had it open. A box
   * with a chair (a desk) is sat at as it opens; to `sit` keeps it open and answers how the sitting went.
   * Returns a RESULT code, or -1 if the thing cannot be used.
   */
  use(c: Client, ref: number, pin = NO_PIN, sit = false): number {
    const { world, records, fixtures } = this.ctx;
    const reg = world.reg;
    const structs = world.structs;
    const t = structs.chunks[Math.floor(ref / 65536)];
    const slot = ref & 0xffff;
    if (!t || slot >= t.high || t.kind[slot] === 0) return -1;
    const kind = t.kind[slot]!;
    // A piece of the map that holds loot is searched, not opened as a box is.
    if (reg.holds[kind] != null && t.owner[slot] === 0) return this.holders ? this.holders.use(c, ref) : -1;
    const opens = reg.opens[kind]!;
    // A device that is no door or box is used by its def's first action.
    const device = opens === 0 && reg.structSlots[kind] === 0 && reg.device[kind] != null && this.devices !== null;
    if (opens === 0 && reg.structSlots[kind] === 0 && !reg.motion[kind] && !device) return -1;
    const rec = records.byPid.get(c.pid);
    if (!rec || c.state !== SESSION_ALIVE || c.ent < 0 || rec.out) return RESULT_DENIED;
    if (reg.motion[kind]) {
      const done = this.ctx.motion(ref);
      if (done === RESULT_OK) this.used++;
      return done;
    }
    const state = fixtures.find(ref);
    // Allies may open doors without a PIN. The owner can use every lock.
    const owner = t.owner[slot]!;
    const allowed = opens !== 0 ? world.trust.mayUse(rec.team, owner, (state?.pin ?? -1) >= 0) : world.trust.sameTribe(rec.team, owner);
    const byPin = !allowed && fixtures.locked(ref);
    if (byPin) {
      const need = state && !this.ctx.rules.on("PreventOutOfTribePinCodeUse") ? state.pin : -1;
      if (need < 0) return RESULT_LOCKED;
      const who = String(rec.pid);
      if (this.guesses.wait(who, world.tick) > 0) return RESULT_WAIT;
      if (pin === NO_PIN) return RESULT_PIN;
      if (pin !== need) {
        this.guesses.wrong(who, world.tick);
        return RESULT_DENIED;
      }
      this.guesses.right(who);
    }
    if (device) {
      if (byPin) this.entered.set(rec.pid, { box: state!.pid, pin });
      return this.devices!.act(rec, ref, 0, 0, "");
    }
    if (opens !== 0) {
      if (!this.swing(ref, opens)) return RESULT_OBSTRUCTED;
      this.tekDoors.manual(ref, opens);
    } else {
      const box = fixtures.ensure(ref);
      if (c.open !== box.pid && !this.ctx.game.mayOpen(c, box.pid)) return RESULT_DENIED;
      c.open = c.open === box.pid && !sit ? 0 : box.pid;
      if (byPin && c.open !== 0) this.entered.set(rec.pid, { box: box.pid, pin });
      else this.entered.delete(rec.pid);
      // Taken or out of reach, the chair is no matter: the box is open all the same. A led body (Sir. EE) is not sat
      // down by opening it: led, a sitter's next walk is refused ("you are sitting"), and the autopilot stayed paused
      // at the Tek workstation for 7 h of an 8 h replay (2026-12-18). To `sit` is still his to ask.
      if (c.open === box.pid && reg.seat[kind] != null && (sit || !c.led)) {
        const seated = this.ctx.sit(c, ref, box);
        if (sit) {
          this.used++;
          return seated;
        }
      }
    }
    this.used++;
    return RESULT_OK;
  }

  /** The use key can open this door without a PIN. */
  mayPass(c: Client, ref: number): boolean {
    const { world, records, fixtures } = this.ctx;
    const t = world.structs.chunks[Math.floor(ref / 65536)], slot = ref & 0xffff, rec = records.byPid.get(c.pid);
    if (!t || slot >= t.high || !rec || world.reg.opens[t.kind[slot]!] === 0) return false;
    return world.trust.mayUse(rec.team, t.owner[slot]!, (fixtures.find(ref)?.pin ?? -1) >= 0) || !fixtures.locked(ref);
  }

  /** Tribe members, allies and vehicles can hold a door open. */
  private heldBy(ref: number, kind: number, parts: PartTable, slack: number): boolean {
    const { ents, reg, structs, dims, trust } = this.ctx.world;
    const t = structs.chunks[ref >>> 16]!, slot = ref & 65535, owner = t.owner[slot]!;
    const x = t.x[slot]!, y = t.y[slot]!, z = t.z[slot]!, yaw = t.yaw[slot]!, tw = t.twAt(slot);
    const cx = Math.floor(x / 64), cz = Math.floor(z / 64);
    for (let oz = -1; oz <= 1; oz++) for (let ox = -1; ox <= 1; ox++) {
      if (cx + ox < 0 || cz + oz < 0 || cx + ox >= dims.chunksX || cz + oz >= dims.chunksZ) continue;
      for (let i = ents.chunkHead[(cz + oz) * dims.chunksX + cx + ox]!; i >= 0; i = ents.next[i]!) {
        if ((ents.flags[i]! & (F_ALIVE | F_PROP)) !== F_ALIVE || !(reg.vehicle[ents.kind[i]!] || trust.mayUse(ents.team[i]!, owner))) continue;
        if (this.bodyMeets(i, kind, x, y, z, yaw, tw, parts, slack)) return true;
      }
    }
    return false;
  }

  /**
   * Moves body `i` out of the place `kind` of `parts` would have at this pose: by the shortest way out of it, then the other
   * ways, each clear all along. False where it stands there still: a vehicle, a rider, or a body with no clear place within `reach`.
   */
  private shove(i: number, kind: number, x: number, y: number, z: number, yaw: number, tw: number, parts: PartTable, slack: number, reach: number): boolean {
    const world = this.ctx.world, { ents, reg } = world, k = ents.kind[i]!;
    const move = reg.move[k], r = reg.bodyRadius[k]!, h = move ? stanceHeight(move, ents.stance[i]!) : reg.bodyHeight[k]!;
    const bx = ents.x[i]!, by = ents.y[i]!, bz = ents.z[i]!;
    if (!capsuleKind(parts, kind, x, y, z, yaw, tw, bx, by, bz, r, h, slack)) return true;
    if (reg.vehicle[k] || ents.seat[i] !== 0) return false;
    let ux = push.x, uz = push.z, off = Math.hypot(ux, uz);
    if (off < 1e-3) [ux, uz, off] = [bx - x, bz - z, Math.hypot(bx - x, bz - z)];
    ux = off > 1e-3 ? ux / off : 1;
    uz = off > 1e-3 ? uz / off : 0;
    const step = r * 0.5, most = Math.ceil((2 * (reach + r)) / step);
    for (let turn = 0; turn < 4; turn++) {
      const dx = turn === 0 ? ux : turn === 1 ? -ux : turn === 2 ? -uz : uz;
      const dz = turn === 0 ? uz : turn === 1 ? -uz : turn === 2 ? ux : -ux;
      for (let n = 1; n <= most; n++) {
        const px = bx + dx * step * n, pz = bz + dz * step * n;
        const py = Math.max(groundUnder(world.hf, px, pz, r), by);
        if (!capsuleFree(world, px, py, pz, r, h) || shellBetween(world, bx, by, bz, px, py, pz, r, h, ents.team[i]!)) break;
        if (capsuleKind(parts, kind, x, y, z, yaw, tw, px, py, pz, r, h, slack)) continue;
        ents.setPosition(i, px, py, pz);
        ents.vx[i] = ents.vy[i] = ents.vz[i] = 0;
        return true;
      }
    }
    return false;
  }

  /** An owned door moves strangers aside when they stand in its way. */
  private shoveStrangers(ref: number, kind: number, parts: PartTable, slack: number, reach: number): void {
    const { ents, reg, structs, dims, trust } = this.ctx.world;
    const t = structs.chunks[ref >>> 16]!, slot = ref & 65535, owner = t.owner[slot]!;
    if (owner === 0) return;
    const x = t.x[slot]!, y = t.y[slot]!, z = t.z[slot]!, yaw = t.yaw[slot]!, tw = t.twAt(slot);
    // Found first and moved after, because a move may take a body from one chunk's list to another's.
    const found = this.inWay;
    found.length = 0;
    const cx = Math.floor(x / 64), cz = Math.floor(z / 64);
    for (let oz = -1; oz <= 1; oz++) for (let ox = -1; ox <= 1; ox++) {
      if (cx + ox < 0 || cz + oz < 0 || cx + ox >= dims.chunksX || cz + oz >= dims.chunksZ) continue;
      for (let i = ents.chunkHead[(cz + oz) * dims.chunksX + cx + ox]!; i >= 0; i = ents.next[i]!) {
        if ((ents.flags[i]! & (F_ALIVE | F_PROP)) !== F_ALIVE || !this.bodyMeets(i, kind, x, y, z, yaw, tw, parts, slack)) continue;
        if (trust.mayUse(ents.team[i]!, owner) || reg.vehicle[ents.kind[i]!] || ents.seat[i] !== 0) return;
        found.push(i);
      }
    }
    for (const i of found) this.shove(i, kind, x, y, z, yaw, tw, parts, slack, reach);
  }

  /** A swing keeps the door row, lock and PIN. */
  private swing(ref: number, to: number, sweep?: PartTable): boolean {
    const { world } = this.ctx;
    const t = world.structs.chunks[ref >>> 16], slot = ref & 65535;
    if (!t || world.reg.opens[t.kind[slot]!] !== to) return false;
    const kind = sweep ? 0 : to, parts = sweep ?? world.reg.parts, slack = sweep ? 0 : BODY_SLACK;
    this.shoveStrangers(ref, kind, parts, slack, Math.max(world.structs.spread[t.kind[slot]!]!, world.structs.spread[to]!));
    if (this.bodyIn(kind, t.x[slot]!, t.y[slot]!, t.z[slot]!, t.yaw[slot]!, t.twAt(slot), parts, slack) >= 0) return false;
    return this.changeKind(ref, to);
  }

  /** Turns the piece at `ref` into another kind where it stands, keeping its record. False where it cannot be. */
  swapKind(ref: number, to: number): boolean {
    return this.changeKind(ref, to);
  }

  private changeKind(ref: number, to: number, hp = -1): boolean {
    const { world, fixtures, records } = this.ctx;
    const table = world.structs.chunks[ref >>> 16], slot = ref & 65535;
    if (!table) return false;
    const from = table.kind[slot]!;
    const lastPhase = table.phaseTick?.get(slot);
    if (!world.structs.swap(ref, to, hp)) return false;
    if (this.phaseWalls.crosses(from, to)) table.setPhaseTick(slot, world.tick);
    else if (lastPhase !== undefined && this.phaseWalls.accepts(to)) table.setPhaseTick(slot, lastPhase);
    const state = fixtures.find(ref);
    if (state) {
      if (world.reg.charges[from] !== world.reg.charges[to]) this.ctx.items.rekeep(state, world.tick, from, to);
      state.kind = to;
      records.dirty.add(state.pid);
    }
    if (this.collapse.busy) this.collapse.built();
    return true;
  }

  /**
   * Whether a session that has the box at `ref` open may go on using it: it is its tribe's, or unlocked, or it opened it with
   * the PIN the box still has. Asked at every use, so a member put out, a lock set and a PIN changed all shut it.
   */
  keeps(c: Client, ref: number): boolean {
    const { world, records, tribes, fixtures, rules } = this.ctx;
    const t = world.structs.chunks[Math.floor(ref / 65536)];
    const slot = ref & 0xffff;
    if (!t || slot >= t.high || t.kind[slot] === 0) return false;
    // What the map holds for anyone is nobody's to lock.
    if (t.owner[slot] === 0 && world.reg.holds[t.kind[slot]!] != null) return true;
    if (tribes.may(records.byPid.get(c.pid), t.owner[slot]!) || !fixtures.locked(ref)) return true;
    const state = fixtures.find(ref);
    const gave = this.entered.get(c.pid);
    return !!state && !!gave && gave.box === state.pid && state.pin >= 0 && gave.pin === state.pin && !rules.on("PreventOutOfTribePinCodeUse");
  }

  /**
   * Whether a survivor of another tribe may use the device at `ref`: it is unlocked, or it gave the PIN it still has. A
   * RESULT code: RESULT_PIN asks for the PIN, which STRUCT_USE gives as it does for a box.
   */
  private admits(c: Client, rec: EntityRecord, ref: number): number {
    if (this.keeps(c, ref)) return RESULT_OK;
    const state = this.ctx.fixtures.find(ref);
    if (!state || state.pin < 0 || this.ctx.rules.on("PreventOutOfTribePinCodeUse")) return RESULT_LOCKED;
    return this.guesses.wait(String(rec.pid), this.ctx.world.tick) > 0 ? RESULT_WAIT : RESULT_PIN;
  }

  /** Records harm at tick `at`, which starts the repair cooldown. */
  hurt(ref: number, at = this.ctx.world.tick): void {
    this.hurtAt.set(ref, at);
    if (this.hurtAt.size > this.hurtCap) {
      this.forget(this.hurtAt, this.repairWait());
      this.hurtCap = Math.max(HURT_KEPT, this.hurtAt.size * 2);
    }
  }

  /** In ticks. */
  private repairWait(): number {
    return Math.round(this.ctx.rules.num("StructureDamageRepairCooldown") * TICK_RATE);
  }

  private forget(times: Map<number, number>, after: number): void {
    const tick = this.ctx.world.tick;
    for (const [ref, at] of times) if (tick - at >= after) times.delete(ref);
  }

  /** Goes on with the collapse a save caught midway, from what `unsettled` wrote. */
  resume(saved: string | number | null): void {
    this.tekDoors.restore();
    this.phaseWalls.restore();
    const was = typeof saved === "string" ? (JSON.parse(saved) as { at: [number, number, number]; chunks: number[] } | null) : null;
    if (was) this.collapse.resume(was.chunks, was.at[0], was.at[1], was.at[2]);
  }

  /** Pieces whose support is still to be checked. */
  get pending(): number {
    return this.collapse.pending;
  }

  /** Call once a tick. */
  step(): void {
    const { world } = this.ctx;
    const collapse = this.collapse;
    if (!collapse.busy) this.claims.length = 0;
    else if (world.tick - this.fellAt >= WAVE_TICKS) {
      const before = collapse.fallen;
      if (collapse.step(COLLAPSE_WORK, world.tick, fallMost(collapse.made)) > 0) this.fellAt = world.tick;
      this.fallen += collapse.fallen - before;
      if (this.landing.length > 0) this.land();
    }
    if (collapse.listed !== this.listed) {
      this.listed = collapse.listed;
      this.unsettled.dirty = true;
    }
    this.tekDoors.step();
    this.phaseWalls.step();
    this.decay.step(world.tick, this.visitors);
  }

  /** Tells decay which tribe stands in which chunk: every survivor in the world. Made once, not at each step. */
  private readonly visitors = (visit: (team: number, chunk: number) => void): void => {
    const { game, records } = this.ctx;
    for (const c of game.clients) {
      // The lingering body of a session that has gone visits nothing.
      if (!c?.active || c.closed || c.ent < 0 || c.state !== SESSION_ALIVE) continue;
      const rec = records.byPid.get(c.pid);
      if (rec) visit(rec.team, c.chunk);
    }
  };

  /** Runs a STRUCT_ action on a built piece. Returns a RESULT code. */
  act(c: Client, r: BitReader): number {
    const ref = r.u32();
    const action = r.u8();
    const code = action === STRUCT_PIN || action === STRUCT_USE ? r.u16() : NO_PIN;
    const name = action === STRUCT_NAME ? r.string(MAX_NAME_BYTES) : "";
    const device = action === STRUCT_DEVICE ? r.u8() : 0;
    const arg = action === STRUCT_DEVICE ? r.svarint() : 0;
    const text = action === STRUCT_DEVICE ? r.string(DEVICE_TEXT_BYTES) : "";
    if (r.overflow) return RESULT_INVALID;
    return this.action(c, ref, action, code, name, device, arg, text);
  }

  padTrip(c: Client, ref: number, trip: PadTrip): number {
    return this.action(c, ref, STRUCT_DEVICE, NO_PIN, "", 0, 0, "", trip);
  }

  /** Lights or puts out the fire of a piece no more than `reach` metres off. Sir. EE works a station of his tribe from there. */
  light(c: Client, ref: number, reach: number): number {
    return this.action(c, ref, STRUCT_LIGHT, NO_PIN, "", 0, 0, "", undefined, reach);
  }

  private action(c: Client, ref: number, action: number, code: number, name: string, device: number, arg: number, text: string, trip?: PadTrip, reach = ACT_REACH): number {
    const { world, records, items, tribes, rules, fixtures } = this.ctx;
    const reg = world.reg;
    const structs = world.structs;
    const rec = records.byPid.get(c.pid);
    if (!rec || c.state !== SESSION_ALIVE || c.ent < 0 || rec.out) return RESULT_DENIED;
    const t = structs.chunks[Math.floor(ref / 65536)];
    const slot = ref & 0xffff;
    if (!t || slot >= t.high || t.kind[slot] === 0) return RESULT_INVALID;
    const kind = t.kind[slot]!;
    // Shutting a panel asks nothing of reach or access: it only forgets what this survivor had open.
    if (action === STRUCT_DEVICE && device === DEVICE_CLOSE) {
      this.devices?.shut(rec.pid, ref);
      return RESULT_OK;
    }
    const x = t.x[slot]!;
    const y = t.y[slot]!;
    const z = t.z[slot]!;
    // Reach is from the server's eye position for this survivor to the piece's middle, less the piece's size.
    const e = c.ent;
    const ents = world.ents;
    const far = Math.hypot(ents.x[e]! - x, ents.y[e]! + stanceEye(reg.move[ents.kind[e]!]!, ents.stance[e]!) - y, ents.z[e]! - z);
    if (far > Math.max(ACT_REACH, reach) + Math.hypot(reg.halfX[kind]!, reg.halfY[kind]!, reg.halfZ[kind]!)) return RESULT_FAR;
    const refused = this.ctx.bus.before(STRUCTURE_ACT, { byPid: rec.pid, ref, action: ACT_WORDS[action] ?? "" });
    if (refused !== "") {
      this.ctx.game.sendText(c, TEXT_NOTICE, refused);
      return RESULT_DENIED;
    }
    const mine = tribes.may(rec, t.owner[slot]!);
    const item = reg.pieceItem[kind]!;
    const tick = world.tick;
    if (action === STRUCT_TEK_DOOR || action === STRUCT_TEK_SOLID) {
      if (!this.phaseWalls.accepts(kind)) return RESULT_INVALID;
      if (!mine) return RESULT_NOT_YOURS;
      if (!this.inSight(e, ref, x, y, z)) return RESULT_FAR;
      return this.phaseWalls.configure(ref, action === STRUCT_TEK_DOOR);
    }
    if (action === STRUCT_SEARCH) {
      if (!this.holders) return RESULT_INVALID;
      return this.inSight(e, ref, x, y, z) ? this.holders.start(c, ref) : RESULT_FAR;
    }
    if (action === STRUCT_USE) {
      // Every client is sent the ref and place of every piece near it, so reach alone would open a box through a wall.
      if (!this.inSight(e, ref, x, y, z)) return RESULT_FAR;
      const done = this.use(c, ref, code);
      return done < 0 ? RESULT_INVALID : done;
    }
    if (action === STRUCT_PULL_AMMO || action === STRUCT_SPLIT_AMMO) {
      if (!this.stock || reg.device[kind]?.use !== "Turret") return RESULT_INVALID;
      if (!mine) return RESULT_NOT_YOURS;
      if (!this.inSight(e, ref, x, y, z)) return RESULT_FAR;
      return this.stock(c, ref, action === STRUCT_SPLIT_AMMO, other => {
        const at = other.at, u = structs.chunks[Math.floor(at / 65536)], k = at & 65535;
        if (!u || u.kind[k] !== other.kind || !tribes.may(rec, u.owner[k]!) || fixtures.find(at) !== other) return false;
        if (!this.keeps(c, at) || !this.inSight(e, at, u.x[k]!, u.y[k]!, u.z[k]!, true, ref)) return false;
        return this.ctx.bus.before(STRUCTURE_ACT, { byPid: rec.pid, ref: at, action: "use" }) === ""
          && this.ctx.bus.before(CONTAINER_OPEN, { byPid: rec.pid, pid: other.pid }) === "";
      });
    }
    if (action === STRUCT_LIGHT) {
      if (reg.lights[kind] === 0) return RESULT_INVALID;
      return mine ? this.ctx.light(ref) : RESULT_NOT_YOURS;
    }
    if (action === STRUCT_DEVICE) {
      if (reg.device[kind] == null || !this.devices) return RESULT_INVALID;
      if (!this.inSight(e, ref, x, y, z)) return RESULT_FAR;
      const shut = mine ? RESULT_OK : this.admits(c, rec, ref);
      if (shut !== RESULT_OK) return shut;
      return trip ? this.devices.depart(rec, ref, trip) : this.devices.act(rec, ref, device, arg, text);
    }
    if (action === STRUCT_NAME && reg.device[kind] != null && reg.isBed[kind] !== 1) {
      if (!mine || !this.devices) return mine ? RESULT_INVALID : RESULT_NOT_YOURS;
      return this.inSight(e, ref, x, y, z) ? this.devices.rename(ref, name) : RESULT_FAR;
    }
    if (action === STRUCT_SIT && reg.seat[kind] != null) {
      if (!this.inSight(e, ref, x, y, z)) return RESULT_FAR;
      const done = this.use(c, ref, code, true);
      return done < 0 ? RESULT_INVALID : done;
    }
    if (action === STRUCT_NAME || action === STRUCT_TRAVEL || action === STRUCT_REST || action === STRUCT_SIT || action === STRUCT_DOG_HOME) {
      if (reg.isBed[kind] !== 1) return RESULT_INVALID;
      if (!mine) return RESULT_NOT_YOURS;
      return this.inSight(e, ref, x, y, z) ? this.ctx.bed(c, ref, action, name) : RESULT_FAR;
    }
    if (action === STRUCT_LOCK || action === STRUCT_UNLOCK || action === STRUCT_PIN) {
      if (reg.opens[kind] === 0 && reg.structSlots[kind] === 0 && reg.device[kind] == null) return RESULT_INVALID;
      if (!mine) return RESULT_NOT_YOURS;
      if (action === STRUCT_PIN && code !== NO_PIN && code > 9999) return RESULT_INVALID;
      const state = fixtures.ensure(ref);
      // Setting a PIN locks the thing. Removing the PIN leaves the lock unchanged.
      const was = fixtures.locked(ref);
      if (action === STRUCT_UNLOCK) state.lock = 2;
      else if (action === STRUCT_PIN && code === NO_PIN) state.lock = was ? 1 : 2;
      else state.lock = 1;
      if (action === STRUCT_PIN) state.pin = code === NO_PIN ? -1 : code;
      records.dirty.add(state.pid);
      return RESULT_OK;
    }
    if (action === STRUCT_PICKUP) {
      if (!mine) return RESULT_NOT_YOURS;
      if (item === 0) return RESULT_INVALID;
      if (t.hp[slot]! < reg.maxHp[kind]!) return RESULT_DAMAGED;
      if ((fixtures.find(ref)?.inv?.used() ?? 0) > 0) return RESULT_NOT_EMPTY;
      // Ascended's fix (36.8): a bed is not picked up while it waits, which would set it down again ready.
      if (reg.isBed[kind] === 1 && (fixtures.find(ref)?.readyAt ?? 0) > tick) return RESULT_WAIT;
      if (this.ionWaits(ref)) return RESULT_WAIT;
      const window = rules.on("AlwaysAllowStructurePickup") ? 0 : rules.num("StructurePickupTimeAfterPlacement") * TICK_RATE;
      if (window > 0 && !(tick - (this.placedAt.get(ref) ?? -Infinity) <= window)) return RESULT_WAIT;
      const gained = items.mint(rec, item, 1);
      if (!gained) return RESULT_FULL;
      c.gain(item, gained);
      this.take(ref, rec, STRUCT_PICKUP);
      this.pickedUp++;
      return RESULT_OK;
    }
    if (action === STRUCT_DEMOLISH) {
      // Anyone may demolish a piece that has decayed.
      if (!mine && !this.decay.expired(ref, tick)) return RESULT_NOT_YOURS;
      const of = this.take(ref, rec, STRUCT_DEMOLISH);
      this.giveBack(of, kind, x, y, z);
      this.demolished++;
      return RESULT_OK;
    }
    if (action === STRUCT_REPAIR) {
      if (!mine) return RESULT_NOT_YOURS;
      if (!repairCostOf(reg, kind, toldHealth(t.hp[slot]!, reg.maxHp[kind]!))) return RESULT_INVALID;
      if (tick - (this.hurtAt.get(ref) ?? this.bootAt) < this.repairWait()) return RESULT_WAIT;
      // A repair is paid as the making was: what stands for an ingredient pays for it (shared/sim/alike.ts).
      for (let k = 0; k < cost.n; k++) if (items.holds(rec, cost.item[k]!) < cost.count[k]!) return RESULT_SHORT;
      for (let k = 0; k < cost.n; k++) if (!items.pay(rec, cost.item[k]!, cost.count[k]!)) throw new Error("the ingredients were counted");
      structs.mend(ref, reg.maxHp[kind]!);
      this.hurtAt.delete(ref);
      this.repaired++;
      this.ctx.hammer(e);
      return RESULT_OK;
    }
    return RESULT_INVALID;
  }

  /** Removes a piece for `rec`, who is then owed what comes down because of it. Returns the claim. */
  private take(ref: number, rec: EntityRecord, action: number): Claim {
    let n = this.claims.findIndex((q) => q.pid === rec.pid && q.action === action);
    if (n < 0 && this.claims.length < 65535) n = this.claims.push({ pid: rec.pid, action, cache: null }) - 1;
    this.claim = n + 1;
    [this.taker, this.taking] = [rec.pid, action];
    this.ctx.world.structs.remove(ref, GONE_TAKEN, this.ctx.world.tick);
    [this.taker, this.taking] = [0, -1];
    this.claim = 0;
    return this.claims[n] ?? { pid: rec.pid, action, cache: null };
  }

  /** Whether the uplink at `ref` waits after an ion strike: taken up and set down again, it would be ready (server/ion.ts). */
  private ionWaits(ref: number): boolean {
    return (this.ctx.fixtures.find(ref)?.part(ION_WAIT)?.ready ?? 0) > this.ctx.world.tick;
  }

  /** Automatic packing leaves a station alone while someone is using it. */
  inUse(ref: number): boolean {
    const rec = this.ctx.fixtures.find(ref);
    return !!rec && (!!rec.fire || !!rec.jobs.length || rec.readyAt > this.ctx.world.tick || this.ionWaits(ref)
      || !!this.ctx.world.reg.structSlots[rec.kind] && this.ctx.game.clients.some(c => c?.open === rec.pid));
  }

  /** Whether a piece could be picked up as it stands: undamaged, empty, and inside its window. One that could not comes back as materials. */
  private whole(ref: number): boolean {
    const { world, rules, fixtures } = this.ctx;
    const t = world.structs.chunks[Math.floor(ref / 65536)]!;
    const slot = ref & 0xffff;
    if (t.hp[slot]! < world.reg.maxHp[t.kind[slot]!]! || (fixtures.find(ref)?.inv?.used() ?? 0) > 0 || this.ionWaits(ref)) return false;
    const window = rules.on("AlwaysAllowStructurePickup") ? 0 : rules.num("StructurePickupTimeAfterPlacement") * TICK_RATE;
    return !(window > 0 && !(world.tick - (this.placedAt.get(ref) ?? -Infinity) <= window));
  }

  /** A whole piece or half its materials go to the claimant. Overflow goes into a cache where it stood. */
  private giveBack(of: Claim, kind: number, x: number, y: number, z: number, asItem = false): void {
    const reg = this.ctx.world.reg;
    const item = reg.pieceItem[kind]!;
    if (item === 0) return;
    if (asItem) this.hand(of, item, 1, x, y, z);
    else if (refundOf(reg, kind)) {
      // `hand` may compute another cost before this one is used up, so the loop works on a copy.
      const n = cost.n;
      const items = Array.from(cost.item.subarray(0, n));
      const counts = Array.from(cost.count.subarray(0, n));
      for (let k = 0; k < n; k++) this.hand(of, items[k]!, counts[k]!, x, y, z);
    }
  }

  private hand(of: Claim, item: number, n: number, x: number, y: number, z: number): void {
    const { records, items, spill } = this.ctx;
    const rec = records.byPid.get(of.pid);
    let left = n;
    if (rec && !rec.dead && !rec.out && records.entOf.has(rec.pid)) left -= items.mint(rec, item, left);
    // The rest goes into the claim's cache, and into a new one when that is full.
    for (let tries = 0; left > 0 && tries < 4; tries++) {
      if (!of.cache || records.byPid.get(of.cache.pid) !== of.cache) of.cache = spill(x, y, z, "building materials", of.pid);
      left -= items.mint(of.cache, item, left);
      if (left > 0) of.cache = null;
    }
  }

  private enemyNear(team: number, x: number, z: number): boolean {
    return this.ctx.world.claims.enemyNear(team, x, z, ENEMY_FOUNDATION, ENEMY_PILLAR);
  }

  /**
   * The nearest of another tribe's foundations or pillars that `enemyNear` refuses a piece at (x, z) for, into `out`:
   * whole metres to it and the metres its kind needs. A scan of its own, made only for a refusal, so `enemyNear` may be
   * answered any other way.
   */
  private enemyGap(team: number, x: number, z: number, out: Verdict): void {
    const world = this.ctx.world;
    if (!enemyGap(world.structs, world.reg.role, team, x, z, ENEMY_FOUNDATION, ENEMY_PILLAR, (a, b) => world.trust.mayBuildNear(a, b))) return;
    [out.detail, out.a, out.b] = [PLACED_METRES, Math.floor(enemyGapFound.metres), enemyGapFound.needs];
  }

  /** Whether the session may set one more piece down now: PLACE_RATE a second, and as many saved up. */
  private spend(c: Client): boolean {
    const tick = this.ctx.world.tick;
    let b = this.budget.get(c);
    if (!b) this.budget.set(c, (b = { left: PLACE_RATE, tick }));
    b.left = Math.min(PLACE_RATE, b.left + ((tick - b.tick) * PLACE_RATE) / TICK_RATE);
    b.tick = tick;
    if (b.left < 1) return false;
    b.left--;
    return true;
  }

  /**
   * Returns a RESULT code. With the command's `seq`, its session is first told what was placed and what stopped it
   * (S_PLACED). A row's pieces are judged in order, each as though sent alone, and the row stops at the first refused.
   */
  place(c: Client, r: BitReader, seq = 0): number {
    const req = this.request;
    const answer = this.answer;
    const sound = readPlace(r, req);
    answer.refs.length = 0;
    answer.detail = PLACED_NONE;
    [answer.next, answer.skipped] = [-1, 0];
    let code = sound ? RESULT_OK : RESULT_INVALID;
    if (sound && req.mode === PLACE_PLAN) code = this.fill(c, req);
    for (let i = 0; sound && req.mode !== PLACE_PLAN && i < req.count && code === RESULT_OK; i++) {
      if (!this.spend(c)) code = RESULT_RATE;
      else if (i > 0 && !runKey(req.k0, req.k1, req.step, i, this.slot)) code = RESULT_NO_SNAP;
      else code = i === 0 ? this.set(c, req) : this.set(c, req, this.slot.k0, this.slot.k1);
      if (code === RESULT_OK) {
        this.placed++;
        if (answer.refs.length < PLACED_MOST) answer.refs.push(this.last);
      } else this.refused++;
    }
    if (seq !== 0) {
      answer.seq = seq;
      answer.code = code;
      writePlaced(this.ctx.game.begin(S_PLACED), answer);
      this.ctx.game.endOwn(c);
    }
    return code;
  }

  /**
   * A plan's pieces, each through `set`: the one the request names, or up to its count of the next in the plan's order
   * that the builder carries. A piece something is in the way of is passed over; the fill stops at the first that
   * nothing would hold up. The answer says where in the order to go on from.
   */
  private fill(c: Client, req: PlaceRequest): number {
    const plans = this.plans;
    const rec = this.ctx.records.byPid.get(c.pid);
    const answer = this.answer;
    if (!plans || !rec || c.state !== SESSION_ALIVE || c.ent < 0 || rec.out) return RESULT_DENIED;
    const inv = this.ctx.items.inv(rec);
    const hand = req.index >= 0;
    let at = hand ? 0 : req.from;
    let code = RESULT_OK;
    for (let i = 0; i < req.count; i++) {
      if (!this.spend(c)) {
        code = RESULT_RATE;
        break;
      }
      code = plans.pick(rec, req, at, inv);
      if (code !== RESULT_OK || !plans.picked) {
        at = plans.cursor;
        break;
      }
      code = this.set(c, req);
      if (code === RESULT_OK) {
        this.placed++;
        if (answer.refs.length < PLACED_MOST) answer.refs.push(this.last);
        at = plans.cursor;
        // Its last piece took the plan with it.
        if (!plans.byId.has(req.plan)) break;
        continue;
      }
      this.refused++;
      // What a later piece cannot mend stops the fill at this piece.
      if (hand || code === RESULT_NO_SUPPORT || code === RESULT_LIMIT || code === RESULT_FULL || code === RESULT_DENIED || code === RESULT_INVALID || code === RESULT_NOT_YOURS || code === RESULT_SHORT) {
        at = plans.cursor - 1;
        break;
      }
      at = plans.cursor;
      answer.skipped++;
      answer.detail = PLACED_NONE;
      code = RESULT_OK;
    }
    if (!hand) answer.next = at;
    return code;
  }

  /**
   * Checks a decoded place request, its key (k0, k1) if it joins a base. If it passes, builds the piece and takes one of its
   * item from the builder (Items.burnOne). Returns a RESULT code, and leaves what stood in the way in the answer.
   */
  set(c: Client, req: PlaceRequest, k0 = req.k0, k1 = req.k1): number {
    const { world, records, items, tribes } = this.ctx;
    const reg = world.reg;
    const ents = world.ents;
    const answer = this.answer;
    const verdict = this.verdict;
    answer.detail = PLACED_NONE;
    const rec = records.byPid.get(c.pid);
    if (!rec || c.state !== SESSION_ALIVE || c.ent < 0 || rec.out) return RESULT_DENIED;
    const inv = items.inv(rec);
    const slot = rec.held >= 0 ? inv.hotbar + rec.held : -1;
    // A plan's piece is the plan's to name, and is paid for from wherever the builder carries it.
    const planned = req.mode === PLACE_PLAN ? (this.plans?.picked ?? null) : null;
    // A request that names no item names the one in hand, for the rest of its row too.
    if (!planned && req.item === 0 && slot >= 0) req.item = inv.item[slot]!;
    const forms = planned ? null : (reg.places[req.item] ?? null);
    if (!planned && (req.mode === PLACE_PLAN || !forms || req.variant >= forms.length)) return RESULT_INVALID;
    const kind = planned ? planned.kind : forms![req.variant]!;
    if ((req.mode === PLACE_HANG) !== (reg.hangs[kind] === 1)) return RESULT_NO_SNAP;
    if (inv.total(planned ? reg.pieceItem[kind]! : req.item) < 1) return RESULT_SHORT;
    const structs = world.structs;
    const pose = this.pose;
    // Reach is measured from the server's eye position, not the client's.
    const e = c.ent;
    const ex = ents.x[e]!;
    const ey = ents.y[e]! + stanceEye(reg.move[ents.kind[e]!]!, ents.stance[e]!);
    const ez = ents.z[e]!;
    this.team = rec.team;
    this.builder = c;
    const onHost = req.mode === PLACE_REST || req.mode === PLACE_HANG;
    const frame = planned?.frame ?? (req.mode === PLACE_JOIN ? structs.frames.get(req.fr)
      : onHost ? structs.frames.get(structs.frameAt(req.floor)) : null) ?? null;
    let code: number;
    // A row is reached by its first piece.
    if (planned) code = validatePlan(this.site, kind, rec.team, planned.frame, planned.k0, planned.k1, ex, ey, ez, verdict, PLAN_FILL_REACH);
    else if (req.mode === PLACE_JOIN) code = validate(this.site, kind, rec.team, req.fr, k0, k1, k0 === req.k0 && k1 === req.k1 ? ex : NaN, ey, ez, verdict);
    else {
      if (req.mode === PLACE_NEW) {
        // Open ground takes only a piece that stands on the ground by itself, and only inside the map.
        const px = req.x / STRUCT_UNITS;
        const pz = req.z / STRUCT_UNITS;
        if (!(px > 2 && pz > 2 && px < world.hf.sizeX - 2 && pz < world.hf.sizeZ - 2)) return RESULT_INVALID;
        // A bed is set on a foundation or a ceiling, as in ARK. A sleeping bag goes where a campfire does.
        if ((reg.defs[kind] as StructureDef).floor === true) return RESULT_NO_SNAP;
        if (!freePose((gx, gz) => world.hf.heightAt(gx, gz), reg, kind, px, pz, req.yaw, req.lift, pose)) return RESULT_NO_SNAP;
      } else {
        const t = structs.chunks[Math.floor(req.floor / 65536)];
        const ts = req.floor & 0xffff;
        if (!t || ts >= t.high || t.kind[ts] === 0) return RESULT_NO_SNAP;
        // A thing rests on only what the builder's tribe built.
        if (!tribes.may(rec, t.owner[ts]!)) return RESULT_NOT_YOURS;
        const x = req.x / STRUCT_UNITS, z = req.z / STRUCT_UNITS;
        if (req.mode === PLACE_HANG) {
          if (!wallPose(structs, reg, req.floor, kind, x, req.y / STRUCT_UNITS, z, pose)) return RESULT_NO_SNAP;
        } else if (!restPose(structs, reg, req.floor, kind, x, z, req.yaw, pose)) return RESULT_NO_SNAP;
      }
      code = validateFree(this.site, kind, pose, ex, ey, ez, verdict, frame);
    }
    const at = verdict.pose;
    const px = at.x / STRUCT_UNITS;
    const py = at.y / STRUCT_UNITS;
    const pz = at.z / STRUCT_UNITS;
    // ARK's beds cannot be placed under water (Swimming): the sea's or a lake's.
    if (code !== RESULT_FAR && code !== RESULT_INVALID && code !== RESULT_NO_SNAP && code !== RESULT_NOT_YOURS && reg.isBed[kind] === 1 && py < world.hf.waterTop(px, py, pz)) {
      this.ctx.game.sendText(c, TEXT_NOTICE, "A bed cannot be placed under water.");
      return RESULT_DENIED;
    }
    if (code !== RESULT_OK) {
      [answer.detail, answer.a, answer.b, answer.radius] = [verdict.detail, verdict.a, verdict.b, verdict.radius];
      return code;
    }
    if (req.mode === PLACE_HANG) {
      const x = req.x / STRUCT_UNITS, y = req.y / STRUCT_UNITS, z = req.z / STRUCT_UNITS;
      lookDirection(at.yaw, 0, this.look);
      if ((ex - x) * this.look[0]! + (ez - z) * this.look[2]! <= 0 || !this.inSight(e, req.floor, x, y, z, true)) return RESULT_NO_SNAP;
    }
    const target = onHost ? req.floor : NO_TARGET;
    if (!this.permitted(c, rec, kind, px, py, pz, at.yaw, target)) return RESULT_DENIED;
    const def = reg.defs[kind] as StructureDef;
    // Furniture keeps its place on the floor without taking a lattice slot.
    const ref = planned ? this.plans!.setDown(planned, def.hp)
      : req.mode === PLACE_JOIN ? structs.place(kind, req.fr, k0, k1, rec.team, def.hp)
      : reg.forms.cls[kind]! >= 0 ? startBase(structs, kind, at, rec.team, def.hp)
      : structs.add(kind, px, py, pz, at.yaw, rec.team, def.hp);
    if (ref < 0) {
      // A build hook may have filled the last slot since the site was checked.
      return this.limits.full(kind, px, py, pz, frame, rec.team, answer) ? RESULT_LIMIT : RESULT_NO_SNAP;
    }
    if (onHost && frame) structs.putOnDeck(ref, frame, req.mode === PLACE_HANG ? req.floor : -1);
    if (planned) items.burnItem(rec, reg.pieceItem[kind]!, 1);
    else items.burnOne(rec, req.item, slot);
    return this.finishPlacement(rec, ref, kind);
  }

  // A paid tier change leaves the same shape, support, door swing and occupants in the same cells.
  upgrade(c: Client, pid: number, kind: number): number {
    const ref = this.ctx.records.byPid.get(pid)?.at;
    if (ref === undefined || ref < 0 || this.ctx.fixtures.find(ref)?.pid !== pid) return RESULT_INVALID;
    return this.upgradeAt(c, ref, kind);
  }

  upgradeAt(c: Client, ref: number, kind: number): number {
    const { world, records, fixtures, items, tribes } = this.ctx, { structs, reg, ents } = world;
    const rec = records.byPid.get(c.pid);
    if (!rec || c.state !== SESSION_ALIVE || c.ent < 0 || rec.out || c.drive >= 0) return RESULT_DENIED;
    if (!kind || !reg.defs[kind] || !structs.chunks[ref >>> 16]?.kind[ref & 65535]) return RESULT_INVALID;
    const t = structs.chunks[ref >>> 16], s = ref & 65535, frame = structs.frames.get(structs.frameAt(ref));
    if (!t || !frame || frame.carrier || frame.team !== rec.team || !tribes.may(rec, t.owner[s]!)) return RESULT_NOT_YOURS;
    const book = pieceBook(reg), from = t.kind[s]!, form = book.name[from], tier = book.tier[kind]!;
    if (!form || book.name[kind] !== form || book.copied[kind] !== kind || tier <= book.tier[from]! || tier > 3) return RESULT_INVALID;
    const to = book.copied[from] === from ? kind : reg.opens[kind]!;
    if (!to || book.copied[to] !== kind) return RESULT_INVALID;
    if (t.hp[s] !== reg.maxHp[from]) return RESULT_DAMAGED;
    const x = t.x[s]!, y = t.y[s]!, z = t.z[s]!, e = c.ent;
    const ey = ents.y[e]! + stanceEye(reg.move[ents.kind[e]!]!, ents.stance[e]!);
    if (Math.hypot(x - ents.x[e]!, y - ey, z - ents.z[e]!) > PLACE_REACH) return RESULT_FAR;
    this.team = rec.team;
    this.builder = c;
    if (this.enemyNear(rec.team, x, z) || this.site.shell?.(x, y, z, structs.spread[to]!)) return RESULT_ENEMY_NEAR;
    const item = reg.pieceItem[kind]!;
    if (!items.inv(rec).total(item)) return RESULT_SHORT;
    if (!this.spend(c)) return RESULT_RATE;
    const pid = fixtures.ensure(ref).pid;
    if (!this.permitted(c, rec, kind, x, y, z, t.yaw[s]!, ref)) return RESULT_DENIED;
    if (fixtures.find(ref)?.pid !== pid || t.kind[s] !== from || t.hp[s] !== reg.maxHp[from] || t.owner[s] !== rec.team) return RESULT_INVALID;
    if (!items.burnOne(rec, item, -1)) return RESULT_SHORT;
    if (!this.changeKind(ref, to, reg.maxHp[to]!)) throw new Error("The paid piece must still occupy its cell");
    this.placed++;
    return this.finishPlacement(rec, ref, to);
  }

  private permitted(c: Client, rec: EntityRecord, kind: number, x: number, y: number, z: number, yaw: number, target: number): boolean {
    const { world, bus, game } = this.ctx;
    const why = clearFault(world, kind, x, y, z, yaw) || this.keepClear.ask(x, z)
      || bus.before(BUILD_PLACE, { byPid: rec.pid, team: rec.team, kind: world.reg.ids[kind]!, x, y, z, yaw, target });
    if (why) game.sendText(c, TEXT_NOTICE, why);
    return !why;
  }

  private finishPlacement(rec: EntityRecord, ref: number, kind: number): number {
    const { world } = this.ctx, { reg } = world;
    this.last = ref;
    this.plans?.landed(ref);
    // A bed or a device gets its fixture record at once, so it is found among the fixtures.
    if (reg.isBed[kind] === 1 || reg.device[kind] != null) this.ctx.fixtures.ensure(ref);
    // Placing counts as a visit for decay. placedAt matters only when pickup is time-limited.
    this.decay.visit(rec.team, Math.floor(ref / 65536), world.tick);
    if (!this.ctx.rules.on("AlwaysAllowStructurePickup")) {
      this.placedAt.set(ref, world.tick);
      if (this.placedAt.size > 8192) this.forget(this.placedAt, 100 * TICK_RATE);
    }
    this.collapse.built();
    this.onPlaced.emit(rec, ref);
    this.ctx.bus.after(BUILD_PLACED, { byPid: rec.pid, ref, kind: reg.ids[kind]! });
    return RESULT_OK;
  }

  /** A survivor set a piece down, as `set` has just built it. */
  readonly onPlaced = new Signal<[by: EntityRecord, ref: number]>();

  /** The entity index of something alive that stands where a piece of `kind` at this pose would be, or -1. */
  private bodyIn(kind: number, x: number, y: number, z: number, yaw: number, tw: number, parts = this.ctx.world.reg.parts, slack = BODY_SLACK): number {
    const world = this.ctx.world;
    const ents = world.ents;
    const dims = world.dims;
    const cx = Math.floor(x / 64);
    const cz = Math.floor(z / 64);
    for (let oz = -1; oz <= 1; oz++) {
      for (let ox = -1; ox <= 1; ox++) {
        if (cx + ox < 0 || cz + oz < 0 || cx + ox >= dims.chunksX || cz + oz >= dims.chunksZ) continue;
        for (let i = ents.chunkHead[(cz + oz) * dims.chunksX + cx + ox]!; i >= 0; i = ents.next[i]!) {
          if ((ents.flags[i]! & (F_ALIVE | F_PROP)) !== F_ALIVE) continue;
          if (this.bodyMeets(i, kind, x, y, z, yaw, tw, parts, slack)) return i;
        }
      }
    }
    return -1;
  }

  private bodyMeets(i: number, kind: number, x: number, y: number, z: number, yaw: number, tw: number, parts: PartTable, slack: number): boolean {
    const { ents, reg } = this.ctx.world;
    const k = ents.kind[i]!, car = reg.vehicle[k], v = ents.vrow[i]!;
    // A vehicle is its whole hull, nose to boot, not a body of its half width.
    if (car) {
      const frame = {
        x: ents.x[i]!, y: ents.y[i]!, z: ents.z[i]!, yaw: ents.vehicleYaw[v]!, pitch: ents.vehiclePitch[v]!, roll: ents.vehicleRoll[v]!,
        qx: ents.vehicleQx[v]!, qy: ents.vehicleQy[v]!, qz: ents.vehicleQz[v]!, qw: ents.vehicleQw[v]!, steering: ents.steering[v]!,
      };
      return !!familyOf(car)!.meetsKind(car, parts, kind, x, y, z, yaw, tw, frame, slack);
    }
    return capsuleKind(parts, kind, x, y, z, yaw, tw, ents.x[i]!, ents.y[i]!, ents.z[i]!, reg.bodyRadius[k]!, reg.bodyHeight[k]!, slack);
  }
}
