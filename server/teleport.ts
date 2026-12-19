// Teleports: a group moved at once from one pad to another (server/api/teleport.ts). A module asks for one; the engine
// proves the far pad clear, holds its chunk awake as a player would, and runs the charge as two deadlines: the lock at
// T−18, which lists who goes, and the go at T, which proves each unit's place and moves it. Between them only the
// starter and the sessions told are looked at, once a tick, and with no teleport under way nothing runs at all.
//
// Who goes: root bodies (no seat) whose footprint ends and head lie inside the pad's disc with their feet on it, and what
// rides or is held by them, as one unit. Friendly survivors, sleepers and the knocked out among them, and friendly tames
// go; strangers, wild creatures, swimmers, ragdolls, the tangled, ghosts, corpses, props and vehicles stay. The starter's
// unit must fit at the far pad or nothing moves; any other unit that does not fit stays and is named.
//
// Clients are told by S_TELEPORT (shared/net/teleport.ts) and draw the show from the tick.

import { TICK_RATE, CHUNK_SIZE } from "../shared/coords.ts";
import { GRAYZER_ID } from "../shared/grayzer.ts";
import { TAU, detCos, detSin } from "../shared/math/scalar.ts";
import { EMOTE_NUMBER } from "../shared/anim/emotes.ts";
import { CUE_LAND, CUE_STARTLE } from "../shared/anim/pose.ts";
import { BitWriter } from "../shared/net/codec.ts";
import { S_TELEPORT } from "../shared/net/protocol.ts";
import { CH_RELIABLE } from "../shared/net/transport.ts";
import {
  TP_END_FROM,
  TP_END_TO,
  TP_LOCK_TICKS,
  TP_LOOK_ARRIVE,
  TP_LOOK_LEAVE,
  TP_LOOK_PAD,
  TP_LOOK_PLAIN,
  TP_MOST,
  TP_WHY_ASKED,
  TP_WHY_BLOCKED,
  TP_WHY_HURT,
  TP_WHY_LEFT,
  TP_WHY_PAD,
  TP_WHY_REFUSED,
  writeTeleportBegin,
  writeTeleportCancel,
  writeTeleportGo,
  writeTeleportLock,
  type TeleportEnd,
} from "../shared/net/teleport.ts";
import { MF_DOWN, MODE_GHOST, MODE_SWIM, endDepth, headClear, stanceHeight, type MoveParams } from "../shared/sim/character.ts";
import { F_ALIVE, F_PLAYER, F_PROP } from "../shared/sim/entities.ts";
import type { DeadlineHeap } from "../shared/sim/schedule.ts";
import { HIT_STRUCTURE, castWorld, rayHit } from "../shared/world/ray.ts";
import { Found, type StructureStore } from "../shared/world/structures.ts";
import type { TeleportBegin, TeleportRules, TeleportsApi } from "./api/teleport.ts";
import type { Carry } from "./carry.ts";
import type { Creatures } from "./creatures.ts";
import type { Devices } from "./devices.ts";
import type { Emotes } from "./emote.ts";
import type { Bus } from "./events/bus.ts";
import { eventIndex } from "./events/catalog.ts";
import type { Client, GameServer } from "./game.ts";
import { boxMeetsDisc, floorOf } from "./keep-clear.ts";
import { placeFree } from "./place.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { Riding } from "./riding.ts";
import type { ServerWorld } from "./world.ts";

const CHARGE = eventIndex("teleport.charge");
const GO = eventIndex("teleport.go");
const CANCEL = eventIndex("teleport.cancel");

/** Ticks the leaving half of the show plays before a survivor goes to another server. */
export const TRAVEL_SHOW_TICKS = 45;
/** Metres from either pad within which a session is told of a teleport. */
export const TELL_RANGE = 600;
/** Metres round the far pad whose chunks a traveller is sent ahead, nearest first. */
const AHEAD_RANGE = 128;
/** Ticks after the go that the far chunks are still held, until the travellers' own sessions hold them. */
const HOLD_AFTER = 30;
/** Chunks round the far pad woken a tick, and let go a tick: no tick pays for many. */
const WARM_PER_TICK = 2;
/** The longest charge a module may ask for: a minute. */
const MOST_CHARGE = 60 * TICK_RATE;
/** Feet within this band of a pad's top are on it: a little under, and up to a hop above. */
const BAND_UNDER = 0.3;
const BAND_OVER = 1.2;
/** The far pad is walled in when every one of these ways out, at chest height, meets a non-friendly piece within its radius and this. */
const WALLED_WAYS = 8;
const WALLED_PAST = 16;
const WALLED_UP = 1.2;
/** Other spots tried on the far pad for a unit whose own is taken. */
const SPOTS = 8;
/** A body higher than this above its pad keeps its height at the far pad; one lower stands on it. */
const FLOOR_SLACK = 0.05;
/** The radius sent for a look that is one body's. */
const BODY_LOOK_RADIUS = 2;

/** What a session was told of a teleport: TP_END_* bits for the ends, and KNOWS once it is told both and the name. */
const KNOWS = 4;
const BOTH = TP_END_FROM | TP_END_TO;
/** A reason a body stays that is none of the starter's to hear: a stranger, the wild, a prop. */
const SKIP = "-";
const DECK = "remove Grayzer’s deck before teleporting";

const CHARGING = 0;
const LOCKED = 1;
const DONE = 2;

/** A pad as a teleport uses it: the middle of its top, its facing, and its clear cylinder. */
interface Pad {
  device: number;
  ref: number;
  x: number;
  y: number;
  z: number;
  /** Radians. */
  yaw: number;
  r: number;
  h: number;
  team: number;
}

/** What goes as one: a root body and what rides it or is held by it. */
interface Unit {
  root: number;
  gen: number;
  members: number[];
  /** Survivors of the unit, by pid, for telling and the cut. */
  pids: number[];
  went: boolean;
}

/** A unit that stays, by its root's name, why, and its survivors. */
interface Stay {
  name: string;
  why: string;
  pids: number[];
}

interface Charge {
  id: number;
  from: Pad;
  to: Pad;
  by: number;
  at: number;
  lockAt: number;
  charge: number;
  look: number;
  rules: TeleportRules;
  deny: Set<number>;
  state: number;
  count: number;
  units: Unit[];
  /** Every body listed at the lock, ascending: roots and members; and each one's generation then. */
  listed: number[];
  listedGen: number[];
  /** The chunks round the far pad to hold awake, nearest first, and how many are held so far. */
  warm: Int32Array;
  warmed: number;
  /** The starter's unit as last found, by pid: what of it is hurt stops the charge. */
  mine: number[];
  check: TeleportBegin["check"] | null;
  /** The sum of the versions of the chunks the far pad's proof looked at, as they were at the begin. */
  farVersion: number;
  ahead: Int32Array;
  /** The sessions told, and what each was told (KNOWS and TP_END_* bits). */
  told: Map<Client, number>;
  /** What the lock left behind, named again at the go. */
  stays: Stay[];
  name: string;
}

export interface TeleportContext {
  readonly world: ServerWorld;
  readonly game: GameServer;
  readonly records: Records;
  readonly devices: Devices;
  readonly deadlines: DeadlineHeap;
  readonly bus: Bus;
  readonly riding: Riding;
  readonly carry: Carry;
  readonly creatures: Creatures;
  readonly emotes: Emotes;
  /** Whether a body is tangled in a bola or a net. */
  tangled(rec: EntityRecord): boolean;
  /** Holds one chunk awake as a player near it would (its creatures, its nodes, and bodies in it set free), or lets it go. */
  warm(chunk: number, delta: 1 | -1): void;
  /** Chunks round a player's that are held awake, each way. */
  readonly wakeRadius: number;
  /** Ticks since a survivor or creature last fought another tribe; Infinity for never. */
  foughtAgo(pid: number): number;
  /**
   * Whether setting body `e` from where it stands to (x1, y1, z1) takes it across a shell it may not cross, either way.
   * With `out`, where it does, the nearest place short of the shell goes in it, if there is one.
   */
  crosses(e: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, out?: Float64Array): boolean;
  /** A tame left behind by one it followed is told to stay where it is. */
  stay(e: number): void;
  tell(pid: number, text: string): void;
  log(line: string): void;
}

/** What one teleport moved, for the module's go and the tests. */
export interface TeleportReport {
  readonly id: number;
  readonly went: number;
  /** Names of what stayed, with why. */
  readonly stayed: string[];
}

const found = new Found(256);

export class Teleports {
  readonly ctx: TeleportContext;
  /** Counters: begun, moved, cancelled, bodies moved. */
  begun = 0;
  moved = 0;
  cancelled = 0;
  bodies = 0;
  /** The last teleport's report. */
  last: TeleportReport = { id: 0, went: 0, stayed: [] };
  private readonly charges = new Map<number, Charge>();
  /** Survivors showing the leaving half before they go to another server. */
  private readonly leaving: { c: Client; id: number; e: number; at: number; from: TeleportEnd; go: () => string }[] = [];
  /** Survivors on their way, by pid: the chunks round the far pad are sent them ahead. */
  private readonly travellers = new Map<number, Charge>();
  private nextId = 1;
  private readonly lockKind: number;
  private readonly fireKind: number;
  private readonly releaseKind: number;
  private readonly w = new BitWriter(2048);
  /** One tellNear's begins, by what they tell. */
  private readonly begins: (Uint8Array | null)[] = new Array<Uint8Array | null>(KNOWS << 1).fill(null);
  /** Bodies on the far pad at the go that do not go, as x, y, z, radius, top; vehicles there, by entity. */
  private readonly there: number[] = [];
  /** The far pad's vehicles for one go: entity, middle, reach and a frame each, kept between goes. */
  private readonly cars = { n: 0, e: new Int32Array(64), x: new Float64Array(64), z: new Float64Array(64), r: new Float64Array(64), sin: new Float64Array(64), cos: new Float64Array(64), hw: new Float64Array(64), hl: new Float64Array(64), y: new Float64Array(64), h: new Float64Array(64) };
  private stumpForms: Set<number> | null = null;
  private readonly short = new Float64Array([NaN, NaN, NaN]);
  /** The farthest any vehicle reaches from its middle. */
  private readonly carReach: number;
  /** The chunks ahead of each pad, by its device: a pad does not move. */
  private readonly aheadKept = new Map<number, Int32Array>();
  private readonly warmKept = new Map<number, Int32Array>();

  constructor(ctx: TeleportContext) {
    this.ctx = ctx;
    let most = 0;
    for (const v of ctx.world.reg.vehicle) if (v?.spec) most = Math.max(most, Math.hypot(v.spec.halfWidth, v.spec.halfLength));
    this.carReach = most;
    this.lockKind = ctx.deadlines.kind("teleport.lock", (id) => this.lock(id));
    this.fireKind = ctx.deadlines.kind("teleport.fire", (id) => this.fire(id));
    this.releaseKind = ctx.deadlines.kind("teleport.release", (chunk) => ctx.warm(chunk, -1));
    ctx.devices.onGone.on((id) => {
      for (const t of this.charges.values()) if (t.from.device === id || t.to.device === id) this.stop(t, TP_WHY_PAD, "a pad is gone");
    });
  }

  /** How many are under way. */
  get size(): number {
    return this.charges.size;
  }

  /** The API a module is given. */
  api(module: string): TeleportsApi {
    return {
      begin: (t) => this.begin(t, module),
      cancel: (id, why) => {
        const t = this.charges.get(id);
        if (!t) return "there is no such teleport under way";
        this.stop(t, TP_WHY_ASKED, why);
        return "";
      },
      send: (pid, to) => this.send1(pid, to),
    };
  }

  /** Sets one survivor, with what it rides or holds, on a pad at once: the plain look. "" or why not. */
  send1(pid: number, to: number): string {
    const { world, records } = this.ctx;
    const p = this.pad(to);
    if (!p) return "that pad is not standing";
    const rec = records.byPid.get(pid);
    const e = rec ? records.entOf.get(pid) : undefined;
    if (!rec || e === undefined || rec.dead) return "that survivor has no body here";
    const root = this.rootOf(e);
    if (this.carriesDeck(root)) return DECK;
    const near = this.warmOf(p);
    for (const chunk of near) this.ctx.warm(chunk, 1);
    try {
      const far = this.farFault(p, rec.team, rec.pid);
      if (far !== "") return far;
      const ents = world.ents;
      const u: Unit = { root, gen: ents.gen[root]!, members: [], pids: [pid], went: true };
      this.membersOf(u);
      for (const m of u.members) if (this.carriesDeck(m)) return DECK;
      const from: TeleportEnd = { x: ents.x[root]!, y: ents.y[root]!, z: ents.z[root]!, yaw: (ents.yaw[root]! * TAU) / 65536 };
      this.farBodies(p);
      // Its place is the pad's middle, facing as it faces, or one of the spots round it.
      const spots: number[] = [];
      if (!this.spot(u, { x: from.x, y: from.y, z: from.z, yaw: p.yaw }, p, spots)) return "the pad has no room";
      this.move(u, spots[0]!, spots[1]!, spots[2]!, spots[3]!);
      this.plain(root, from, { x: p.x, y: p.y, z: p.z, yaw: p.yaw });
      return "";
    } finally {
      this.release(near, near.length);
    }
  }

  /** Whether a device is either end of a teleport under way. */
  busy(device: number): boolean {
    for (const t of this.charges.values()) if (t.from.device === device || t.to.device === device) return true;
    return false;
  }

  /** The id of the teleport a survivor is on its way in, or 0. */
  travelling(pid: number): number {
    return this.travellers.get(pid)?.id ?? 0;
  }

  stands(e: number, id: number): boolean {
    const p = this.pad(id);
    return e >= 0 && !!p && this.onPad(e, p);
  }

  cancelSolo(pid: number, from: number, to: number): void {
    const t = this.travellers.get(pid);
    if (t?.by === pid && t.rules.solo && t.from.device === from && t.to.device === to) this.stop(t, TP_WHY_ASKED, "the route changed");
  }

  /** Begins one. Its id, or why not. */
  begin(t: TeleportBegin, module = ""): number | string {
    const { world, records, devices } = this.ctx;
    if (t.from === t.to) return "a pad cannot send to itself";
    const from = this.pad(t.from), to = this.pad(t.to);
    if (!from || !to) return "that pad is not standing";
    if (this.busy(t.from) || this.busy(t.to)) return "a pad is busy";
    const charge = Math.floor(t.chargeTicks);
    if (!(charge >= 0 && charge <= MOST_CHARGE)) return `a charge is 0 to ${MOST_CHARGE} ticks`;
    const rec = records.byPid.get(t.by);
    const e = rec ? records.entOf.get(rec.pid) : undefined;
    if (!rec || e === undefined || rec.dead) return "you have no body here";
    if (rec.out) return "you are unconscious";
    const root = this.rootOf(e);
    if (this.carriesDeck(root)) return DECK;
    if (!this.onPad(root, from)) return "stand wholly on the pad";
    if (t.rules.solo && root !== e) return "get off first";
    const mine = this.unitPids(root);
    const fought = Math.min(...mine.map((pid) => this.ctx.foughtAgo(pid)));
    if (fought < t.rules.combatTicks) return `you or what you ride fought ${Math.ceil(fought / TICK_RATE)} s ago`;
    const far = this.farFault(to, rec.team, rec.pid);
    if (far !== "") return far;
    const at = world.tick + Math.max(1, charge);
    const d = devices.byId.get(t.to);
    const c: Charge = {
      id: 0, from, to, by: t.by, at, lockAt: Math.max(world.tick + 1, at - TP_LOCK_TICKS), charge, look: t.look === "plain" ? TP_LOOK_PLAIN : TP_LOOK_PAD,
      rules: t.rules, deny: new Set(t.rules.deny.flatMap((s) => { const k = world.reg.index.get(s); return k === undefined ? [] : [k]; })),
      state: CHARGING, count: 0, units: [], listed: [], listedGen: [], warm: this.warmOf(to), warmed: 0, farVersion: this.versionOf(to), mine, check: t.check ?? null, ahead: this.aheadOf(to), told: new Map(), stays: [], name: d?.name || "a teleporter",
    };
    // The bodies it would take now, as many as the cap lets: what the charge announces until the lock says.
    const most = this.most(c);
    for (const u of this.gather(from, c)) {
      if (u.root !== root && (c.count + 1 + u.members.length > most || this.carriesDeck(u.root))) continue;
      c.count += 1 + u.members.length;
    }
    const data = { from: t.from, to: t.to, byPid: t.by, team: rec.team, count: c.count, charge, module };
    const refused = this.ctx.bus.before(CHARGE, data);
    if (refused !== "") return refused;
    const id = (c.id = this.nextId++);
    this.charges.set(id, c);
    this.travellers.set(t.by, c);
    this.ctx.deadlines.push(c.lockAt, this.lockKind, id, 0);
    this.ctx.deadlines.push(at, this.fireKind, id, 0);
    this.begun++;
    this.tellNear(c);
    return id;
  }

  /** Each tick while one is under way: stops one whose starter left, and tells the sessions come near. */
  step(): void {
    if (this.leaving.length > 0) this.goNow();
    if (this.charges.size === 0) return;
    for (const t of this.charges.values()) {
      if (t.state === DONE) continue;
      const why = this.starterFault(t);
      if (why !== 0) {
        this.stop(t, why, why === TP_WHY_HURT ? "you were hurt" : "you left the pad");
        continue;
      }
      // The far side wakes a little a tick: its nodes load and dormant bodies there settle before anyone arrives.
      for (let k = 0; k < WARM_PER_TICK && t.warmed < t.warm.length; k++) this.ctx.warm(t.warm[t.warmed++]!, 1);
      this.tellNear(t);
    }
  }

  /** Those whose leaving half has played go now; any that may not is told why. */
  private goNow(): void {
    const tick = this.ctx.world.tick;
    for (let i = 0; i < this.leaving.length; i++) {
      const l = this.leaving[i]!;
      if (l.at > tick) continue;
      this.leaving.splice(i--, 1);
      const why = l.c.active && !l.c.closed && l.c.ent === l.e ? l.go() : "you are no longer here";
      if (why === "") continue;
      this.ctx.tell(l.c.pid, why);
      const w = this.w;
      w.reset();
      w.u8(S_TELEPORT);
      writeTeleportCancel(w, l.id, TP_WHY_BLOCKED);
      const bytes = w.bytes();
      for (const c of this.ctx.game.clients) if (c?.active && !c.closed && this.near(c, l.from, l.from)) c.conn.send(CH_RELIABLE, bytes);
    }
  }

  /** Chunks a session is sent ahead of its body: those round the far pad while it is on its way. */
  ahead(c: Client): { readonly chunks: Int32Array; readonly count: number } | null {
    if (this.travellers.size === 0) return null;
    const t = this.travellers.get(c.pid);
    return t ? { chunks: t.ahead, count: t.ahead.length } : null;
  }

  /** An admin's move, already made: tells the sessions near either end, which draw only the cut. */
  plain(e: number, from: TeleportEnd, to: TeleportEnd): void {
    this.single(e, TP_LOOK_PLAIN, from, to);
  }

  /**
   * A survivor about to leave for another server from where it stands: the leaving half of the show plays for `ticks`,
   * then `go` runs, which answers "" once it has gone or why not. Not gone, the show is called off and the survivor told.
   */
  leave(c: Client, ticks: number, go: () => string): void {
    const ents = this.ctx.world.ents, e = c.ent;
    if (e < 0) return;
    const at: TeleportEnd = { x: ents.x[e]!, y: ents.y[e]!, z: ents.z[e]!, yaw: (ents.yaw[e]! * TAU) / 65536 };
    const id = this.single(e, TP_LOOK_LEAVE, at, at, ticks);
    this.leaving.push({ c, id, e, at: this.ctx.world.tick + ticks, from: at, go });
  }

  /** A survivor come from another server: the arriving half of the show, where it stands. */
  arrive(e: number): void {
    const ents = this.ctx.world.ents;
    const at: TeleportEnd = { x: ents.x[e]!, y: ents.y[e]!, z: ents.z[e]!, yaw: (ents.yaw[e]! * TAU) / 65536 };
    this.single(e, TP_LOOK_ARRIVE, at, at);
  }

  // --- The two deadlines -------------------------------------------------------------------------------------------

  private lock(id: number): void {
    const t = this.charges.get(id);
    if (!t || t.state !== CHARGING) return;
    if (!this.standing(t)) return this.stop(t, TP_WHY_PAD, "a pad is gone");
    const why = this.starterFault(t);
    if (why !== 0) return this.stop(t, why, "you left the pad");
    const me = this.ctx.records.entOf.get(t.by)!;
    const mine = this.rootOf(me);
    if (this.carriesDeck(mine)) return this.stop(t, TP_WHY_REFUSED, DECK);
    t.mine = this.unitPids(mine);
    // Each unit is judged now as at the go, and the cap applied: what stays is named to its starter at once.
    const most = this.most(t);
    let bodies = 0;
    t.units = [];
    for (const u of this.gather(t.from, t, t.stays)) {
      const size = 1 + u.members.length;
      let why = u.root === mine ? "" : this.judge(u, t);
      if (why === "" && u.root !== mine && bodies + size > most) why = `the pad takes ${most} at most`;
      if (why !== "") {
        t.stays.push({ name: this.nameOf(u.root), why, pids: u.pids });
        continue;
      }
      bodies += size;
      t.units.push(u);
    }
    t.count = bodies;
    this.tellStays(t, t.stays);
    const listed = t.listed;
    for (const u of t.units) {
      listed.push(u.root, ...u.members);
      for (const pid of u.pids) this.travellers.set(pid, t);
    }
    listed.sort((a, b) => a - b);
    t.listedGen = listed.map((e) => this.ctx.world.ents.gen[e]!);
    t.state = LOCKED;
    this.brace(t);
    this.send(t, (w) => writeTeleportLock(w, t.id, listed));
  }

  private fire(id: number): void {
    const t = this.charges.get(id);
    if (!t || t.state !== LOCKED) return;
    const { world, records } = this.ctx;
    if (!this.standing(t)) return this.stop(t, TP_WHY_PAD, "a pad is gone");
    const why = this.starterFault(t);
    if (why !== 0) return this.stop(t, why, why === TP_WHY_HURT ? "you were hurt" : "you left the pad");
    const refused = t.check ? t.check(t.by, records.byPid.get(t.by)!.team, "starter") : "";
    if (refused !== "") return this.stop(t, TP_WHY_REFUSED, refused.replace(/\.$/, "").toLowerCase());
    // A door shut or a piece come since the begin: where a piece round the far pad changed, it is proved again. Nodes
    // cannot grow there, and each body's own place is proved clear of them below.
    if (this.versionOf(t.to) !== t.farVersion) {
      const team = records.byPid.get(t.by)!.team;
      if (this.inCylinder(world.structs, t.to, t.to.ref)) return this.stop(t, TP_WHY_BLOCKED, "something is built on the far pad");
      if (this.walledIn(t.to, team)) return this.stop(t, TP_WHY_BLOCKED, "the far pad is walled in");
    }
    const starter = records.entOf.get(t.by)!;
    const mine = this.rootOf(starter);
    const stays: Stay[] = [];
    // Each unit is made again as it stands now, a listed body's root with all that rides or is held by it, listed or not,
    // and every member of every unit is judged by the same rules. A unit with any member refused stays whole.
    t.units = this.regroup(t, mine);
    if (t.rules.solo && (t.units.length !== 1 || t.units[0]!.members.length)) return this.stop(t, TP_WHY_REFUSED, "the survivor must travel alone");
    const most = this.most(t);
    let bodies = 0;
    for (const u of t.units) {
      let why = this.judge(u, t);
      if (why === "" && u.root !== mine && bodies + 1 + u.members.length > most) why = `the pad takes ${most} at most`;
      u.went = why === "";
      if (u.went) bodies += 1 + u.members.length;
      else if (u.root !== mine) stays.push({ name: this.nameOf(u.root), why, pids: u.pids });
      else if (why === DECK) return this.stop(t, TP_WHY_REFUSED, why);
      else if (why === "in a fight") return this.stop(t, TP_WHY_HURT, "what goes with you was in a fight");
      else if (why === "may not go there") return this.stop(t, TP_WHY_REFUSED, "what goes with you may not go there");
      else return this.stop(t, TP_WHY_LEFT, "you left the pad");
    }
    const me = t.units.find((u) => u.root === mine)!;
    // Places are proved for every unit before anyone moves: the starter's first, then the rest.
    this.farBodies(t.to);
    const spots: number[] = [];
    const order = [me, ...t.units.filter((u) => u !== me)];
    for (const u of order) {
      if (!u.went) continue;
      if (this.spot(u, t.from, t.to, spots)) continue;
      u.went = false;
      if (u === me) return this.stop(t, TP_WHY_BLOCKED, "the far pad has no room for you");
      stays.push({ name: this.nameOf(u.root), why: "no room there", pids: u.pids });
    }
    let k = 0, moved = 0;
    for (const u of order) {
      if (!u.went) continue;
      moved += this.move(u, spots[k * 5]!, spots[k * 5 + 1]!, spots[k * 5 + 2]!, spots[k * 5 + 3]!);
      k++;
    }
    for (const u of t.units) if (!u.went) for (const pid of u.pids) this.travellers.delete(pid);
    this.leftBehind(t);
    this.land(t);
    const gone = new Set<number>();
    for (const u of t.units) if (u.went) for (const e of [u.root, ...u.members]) gone.add(e);
    // A body that joined a unit since the lock is told now, so every client cuts it too.
    const all = [...new Set([...t.listed, ...gone])].sort((a, b) => a - b);
    if (all.length !== t.listed.length) {
      t.listed = all;
      this.send(t, (w) => writeTeleportLock(w, t.id, all));
    }
    const went = t.listed.map((e) => gone.has(e));
    this.send(t, (w) => writeTeleportGo(w, t.id, went));
    this.tellStays(t, stays);
    const stayed = [...t.stays, ...stays].map((s) => `${s.name} (${s.why})`);
    this.finish(t);
    this.moved++;
    this.bodies += moved;
    this.last = { id: t.id, went: moved, stayed };
    this.ctx.bus.after(GO, { id: t.id, from: t.from.device, to: t.to.device, byPid: t.by, went: moved, stayed: stayed.length, names: stayed.join(", ") });
  }

  // --- Within --------------------------------------------------------------------------------------------------------

  /** A pad as it stands, or null for a device that is no pad or not standing. */
  private pad(id: number): Pad | null {
    const { world, devices } = this.ctx;
    const d = devices.byId.get(id);
    if (!d || d.ref < 0) return null;
    const clear = world.reg.device[d.k]?.clear;
    if (!clear) return null;
    return { device: id, ref: d.ref, x: d.x, y: d.y + floorOf(world, d.k), z: d.z, yaw: (d.yaw * TAU) / 65536, r: clear.radius, h: clear.height, team: d.team };
  }

  /** Both pads still stand where they stood. */
  private standing(t: Charge): boolean {
    const a = this.ctx.devices.byId.get(t.from.device), b = this.ctx.devices.byId.get(t.to.device);
    return !!a && !!b && a.ref === t.from.ref && b.ref === t.to.ref;
  }

  /** Why the starter can no longer go: 0 for none, else a TP_WHY_. */
  private starterFault(t: Charge): number {
    const { records } = this.ctx;
    const rec = records.byPid.get(t.by);
    const e = rec ? records.entOf.get(rec.pid) : undefined;
    if (!rec || e === undefined || rec.dead || rec.out) return TP_WHY_LEFT;
    if (t.rules.solo && this.rootOf(e) !== e) return TP_WHY_LEFT;
    const since = this.ctx.world.tick - this.startOf(t);
    for (const pid of t.mine) if (this.ctx.foughtAgo(pid) < since) return TP_WHY_HURT;
    return this.onPad(this.rootOf(e), t.from) ? 0 : TP_WHY_LEFT;
  }

  private startOf(t: Charge): number {
    return t.at - Math.max(1, t.charge);
  }


  /** What the far pad's cylinder or its ways out hold that no body may arrive into. "" for none. */
  private farFault(to: Pad, team: number, pid = 0): string {
    const world = this.ctx.world;
    if (this.inCylinder(world.structs, to, to.ref)) return "something is built on the far pad";
    if (world.nodes && this.inCylinder(world.nodes, to, -1)) return "something grows on the far pad";
    if (world.unloaded?.meets(to.x, to.y + 0.05, to.z, Math.min(to.r, to.h / 2), to.h - 0.05)) return "something grows on the far pad";
    if (this.walledIn(to, team)) return "the far pad is walled in";
    // Its middle under a field the traveller may not enter: known now, not after the charge.
    const e = pid !== 0 ? this.ctx.records.entOf.get(pid) : undefined;
    if (world.shells?.holds(to.x, to.y + 1, to.z, 0, world.tick, team, e !== undefined ? (world.standingOf?.(e) ?? null) : null)) return "the far pad is under a field you may not enter";
    return "";
  }

  /** Whether a piece of `store` other than `self` reaches into a pad's cylinder above its top. */
  private inCylinder(store: StructureStore, p: Pad, self: number): boolean {
    const reg = this.ctx.world.reg, nodes = store !== this.ctx.world.structs;
    const n = store.query(p.x - p.r, p.z - p.r, p.x + p.r, p.z + p.r, found, p.y + 0.02, p.y + p.h);
    for (let i = 0; i < n; i++) {
      const ref = found.refs[i]!;
      if (ref === self) continue;
      const t = store.chunks[Math.floor(ref / 65536)]!, s = ref & 0xffff, k = t.kind[s]!;
      // A node's kind is its form, whose boxes reach `spread` from it at any yaw; a piece's is a registry kind.
      // A stump is left alone: each body's own place is proved clear of it at the move.
      if (nodes) {
        if (store.isSoft(k) || this.stumps().has(k)) continue;
        const dx = t.x[s]! - p.x, dz = t.z[s]! - p.z, d = p.r + store.spread[k]!;
        if (dx * dx + dz * dz < d * d) return true;
      } else if (boxMeetsDisc(t.x[s]!, t.z[s]!, (t.yaw[s]! * TAU) / 65536, reg.halfX[k]!, reg.halfZ[k]!, p.x, p.z, p.r)) return true;
    }
    return false;
  }

  /** The node forms that are what is left of a node once used up. */
  private stumps(): ReadonlySet<number> {
    return (this.stumpForms ??= new Set([...(this.ctx.world.nodeField?.forms.left ?? [])].filter((f) => f !== 0)));
  }

  /** Whether every way out of the far pad meets a piece of a tribe not friendly to `team`. */
  private walledIn(p: Pad, team: number): boolean {
    const world = this.ctx.world;
    for (let k = 0; k < WALLED_WAYS; k++) {
      const a = (k / WALLED_WAYS) * TAU;
      if (castWorld(world, p.x, p.y + WALLED_UP, p.z, detSin(a), 0, detCos(a), p.r + WALLED_PAST) !== HIT_STRUCTURE) return false;
      const owner = world.structs.chunks[Math.floor(rayHit.ref / 65536)]!.owner[rayHit.ref & 0xffff]!;
      if (owner === 0 || !world.trust.isTarget(owner, team)) return false;
    }
    return true;
  }

  /** The chunks round a pad within AHEAD_RANGE, nearest first. */
  private aheadOf(p: Pad): Int32Array {
    const kept = this.aheadKept.get(p.device);
    if (kept) return kept;
    const dims = this.ctx.world.dims;
    const out: [number, number][] = [];
    const reach = Math.ceil(AHEAD_RANGE / CHUNK_SIZE);
    const cx = Math.floor(p.x / CHUNK_SIZE), cz = Math.floor(p.z / CHUNK_SIZE);
    for (let z = Math.max(0, cz - reach); z <= Math.min(dims.chunksZ - 1, cz + reach); z++) {
      for (let x = Math.max(0, cx - reach); x <= Math.min(dims.chunksX - 1, cx + reach); x++) {
        const d = Math.hypot((x + 0.5) * CHUNK_SIZE - p.x, (z + 0.5) * CHUNK_SIZE - p.z);
        if (d <= AHEAD_RANGE + CHUNK_SIZE * 0.71) out.push([z * dims.chunksX + x, d]);
      }
    }
    out.sort((a, b) => a[1] - b[1]);
    const list = Int32Array.from(out.map((o) => o[0]));
    if (this.aheadKept.size > 256) this.aheadKept.clear();
    this.aheadKept.set(p.device, list);
    return list;
  }

  /** The body at the root of what `e` rides or is held by. */
  private rootOf(e: number): number {
    const ents = this.ctx.world.ents;
    for (let n = 0; n < 4 && ents.seat[e]! !== 0; n++) e = ents.seat[e]! - 1;
    return e;
  }

  /** The units as they stand now: the root of each body the lock listed that is still that body, the starter's first. */
  private regroup(t: Charge, mine: number): Unit[] {
    const ents = this.ctx.world.ents;
    const roots: number[] = [mine];
    for (let i = 0; i < t.listed.length; i++) {
      const e = t.listed[i]!;
      if (ents.gen[e] !== t.listedGen[i] || (ents.flags[e]! & F_ALIVE) === 0) continue;
      const r = this.rootOf(e);
      if (!roots.includes(r)) roots.push(r);
    }
    return roots.map((root) => {
      const u: Unit = { root, gen: ents.gen[root]!, members: [], pids: [], went: false };
      this.membersOf(u);
      u.members.sort((a, b) => a - b);
      for (const e of [root, ...u.members]) if ((ents.flags[e]! & F_PLAYER) !== 0) u.pids.push(ents.pid[e]!);
      return u;
    });
  }

  // A pad proves space for a body. Its carried frame can extend far beyond that footprint.
  private carriesDeck(e: number): boolean {
    const { ents, reg, structs } = this.ctx.world;
    if (reg.ids[ents.kind[e]!] !== GRAYZER_ID && reg.ids[ents.kind[e]!] !== "core:bronto") return false;
    for (const f of structs.frames.carried) if (f.carrier === ents.pid[e]) return true;
    return false;
  }

  /** Why a unit may not go now, or "": its root wholly on the pad, and every member by what it is, its fights and the module. */
  private judge(u: Unit, t: Charge): string {
    const { world, carry } = this.ctx;
    const ents = world.ents;
    if (!this.onPad(u.root, t.from)) return "not on the pad";
    const window = Math.max(t.rules.combatTicks, world.tick - this.startOf(t));
    for (const e of [u.root, ...u.members]) {
      if ((ents.flags[e]! & F_ALIVE) === 0) return "not on the pad";
      if (this.carriesDeck(e)) return DECK;
      // What is in arms goes with its carrier, wild or not, but no fight is forgiven it.
      if (!carry.held(e) && !this.may(e, t)) return "may not go";
      const pid = ents.pid[e]!;
      if (this.ctx.foughtAgo(pid) < window) return "in a fight";
      if (!t.check) continue;
      const survivor = (ents.flags[e]! & F_PLAYER) !== 0, team = ents.team[e]!;
      if (!survivor && team === 0) continue;
      if (t.check(pid, team, pid === t.by ? "starter" : survivor ? "survivor" : "tame") !== "") return "may not go there";
    }
    return "";
  }

  /** Fills a unit's members: what rides or is held by its root, from the chunks round it. */
  private membersOf(u: Unit): void {
    const { world } = this.ctx;
    const ents = world.ents, dims = world.dims, c = ents.chunk[u.root]!;
    const cx = c % dims.chunksX, cz = Math.floor(c / dims.chunksX);
    for (let z = Math.max(0, cz - 1); z <= Math.min(dims.chunksZ - 1, cz + 1); z++) {
      for (let x = Math.max(0, cx - 1); x <= Math.min(dims.chunksX - 1, cx + 1); x++) {
        for (let m = ents.chunkHead[z * dims.chunksX + x]!; m >= 0; m = ents.next[m]!) if (m !== u.root && ents.seat[m] !== 0 && this.rootOf(m) === u.root) u.members.push(m);
      }
    }
  }


  /** Whether a root body's footprint ends and head lie inside the pad's disc, its feet on the pad. */
  private onPad(e: number, p: Pad): boolean {
    const ents = this.ctx.world.ents;
    if ((ents.flags[e]! & F_ALIVE) === 0) return false;
    const y = ents.y[e]!;
    if (y < p.y - BAND_UNDER || y > p.y + BAND_OVER) return false;
    return this.within(ents.kind[e]!, ents.x[e]!, ents.z[e]!, ents.yaw[e]!, p);
  }

  /** Whether a body of `kind` at (x, z) facing `yaw` (65536ths) has its footprint ends, middle and head inside a pad's disc. */
  private within(kind: number, x: number, z: number, yaw: number, p: Pad): boolean {
    const reg = this.ctx.world.reg;
    const mp = reg.move[kind];
    const a = (yaw * TAU) / 65536;
    const fx = detSin(a), fz = detCos(a);
    if (!mp) return inDisc(x, z, reg.bodyRadius[kind]!, p);
    const r = reg.footRadius[kind]! > 0 ? reg.footRadius[kind]! : mp.radius;
    let s0 = reg.footBack[kind]! + r, s1 = reg.footFront[kind]! - r;
    if (s0 > s1) s0 = s1 = (s0 + s1) / 2;
    if (!inDisc(x + fx * s0, z + fz * s0, r, p) || !inDisc(x + fx * s1, z + fz * s1, r, p) || !inDisc(x, z, mp.radius, p)) return false;
    if (mp.headRadius !== undefined && !inDisc(x + fx * mp.headAhead!, z + fz * mp.headAhead!, mp.headRadius, p)) return false;
    return true;
  }

  /** Whether a body may go by what it is, its state, its tribe and the rules. */
  private may(e: number, t: Charge): boolean {
    return this.barred(e, t) === "";
  }

  /** Why a body may not go, "" where it may: SKIP for one not the starter's or its tribe's, whose reasons are not told. */
  private barred(e: number, t: Charge): string {
    const { world, records } = this.ctx;
    const ents = world.ents, reg = world.reg;
    const f = ents.flags[e]!;
    if ((f & (F_ALIVE | F_PROP)) !== F_ALIVE) return SKIP;
    const kind = ents.kind[e]!, rec = records.byPid.get(ents.pid[e]!);
    if (!rec || rec.dead) return SKIP;
    const own = rec.pid === t.by || world.trust.mayUse(rec.team, records.byPid.get(t.by)?.team ?? 0);
    const mode = ents.mode[e];
    const why = reg.vehicle[kind] ? "vehicles do not go" : t.deny.has(kind) ? "its kind may not go" : mode === MODE_GHOST ? SKIP
      : mode === MODE_SWIM ? "swimming" : (ents.mflags[e]! & MF_DOWN) !== 0 ? "fallen" : this.ctx.tangled(rec) ? "tangled" : "";
    if (why !== "") return own ? why : SKIP;
    if (own) return "";
    if (rec.team === 0) return (f & F_PLAYER) === 0 && t.rules.wild ? "" : SKIP;
    return t.rules.friendlyOnly ? SKIP : "";
  }

  /** The most bodies one teleport moves. */
  private most(t: Charge): number {
    return Math.min(TP_MOST, Math.max(1, Math.floor(t.rules.most)));
  }

  /**
   * The units on a pad whose roots may go, the starter's first, then the nearest the middle, with all that rides or is held
   * by each. A root that may not go and is the starter's tribe's is put in `stays`.
   */
  private gather(p: Pad, t: Charge, stays?: Stay[]): Unit[] {
    const { world } = this.ctx;
    const ents = world.ents, dims = world.dims;
    const out: Unit[] = [];
    const reach = p.r + 8;
    const cx0 = Math.max(0, Math.floor((p.x - reach) / CHUNK_SIZE)), cx1 = Math.min(dims.chunksX - 1, Math.floor((p.x + reach) / CHUNK_SIZE));
    const cz0 = Math.max(0, Math.floor((p.z - reach) / CHUNK_SIZE)), cz1 = Math.min(dims.chunksZ - 1, Math.floor((p.z + reach) / CHUNK_SIZE));
    const seated: number[] = [];
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let e = ents.chunkHead[cz * dims.chunksX + cx]!; e >= 0; e = ents.next[e]!) {
          if (ents.seat[e] !== 0) {
            seated.push(e);
            continue;
          }
          if (t.rules.solo && ents.pid[e] !== t.by) continue;
          if (!this.onPad(e, p)) continue;
          const why = this.barred(e, t);
          if (why === "") out.push({ root: e, gen: ents.gen[e]!, members: [], pids: [], went: false });
          else if (stays && why !== SKIP) stays.push({ name: this.nameOf(e), why, pids: (ents.flags[e]! & F_PLAYER) !== 0 ? [ents.pid[e]!] : [] });
        }
      }
    }
    // Riders and what is held join their root; judge() keeps a unit whole with a rider that may not go.
    const byRoot = new Map(out.map((u) => [u.root, u]));
    for (const m of seated) byRoot.get(this.rootOf(m))?.members.push(m);
    const starter = this.ctx.records.entOf.get(t.by);
    const mine = starter === undefined ? -1 : this.rootOf(starter);
    out.sort((a, b) => (a.root === mine ? -1 : b.root === mine ? 1 : this.dist(a.root, p) - this.dist(b.root, p)));
    for (const u of out) {
      u.members.sort((a, b) => a - b);
      for (const e of [u.root, ...u.members]) if ((ents.flags[e]! & F_PLAYER) !== 0) u.pids.push(ents.pid[e]!);
    }
    return out;
  }

  /** Tells the starter what stays and why, one line a reason, and each survivor that stays. */
  private tellStays(t: Charge, stays: readonly Stay[]): void {
    if (stays.length === 0) return;
    const by = new Map<string, string[]>();
    for (const s of stays) {
      let names = by.get(s.why);
      if (!names) by.set(s.why, (names = []));
      names.push(s.name);
      for (const pid of s.pids) if (pid !== t.by) this.ctx.tell(pid, `You stay: ${s.why}.`);
    }
    for (const [why, names] of by) this.ctx.tell(t.by, `Staying (${why}): ${names.join(", ")}.`);
  }

  private dist(e: number, p: Pad): number {
    const ents = this.ctx.world.ents;
    return Math.hypot(ents.x[e]! - p.x, ents.z[e]! - p.z);
  }

  /** The bodies on the far pad that are not on their way, to keep arrivals out of. */
  private farBodies(p: Pad): void {
    const { world } = this.ctx;
    const ents = world.ents, reg = world.reg, dims = world.dims;
    const there = this.there;
    there.length = 0;
    this.cars.n = 0;
    const reach = p.r + 8 + this.carReach;
    for (let cz = Math.max(0, Math.floor((p.z - reach) / CHUNK_SIZE)); cz <= Math.min(dims.chunksZ - 1, Math.floor((p.z + reach) / CHUNK_SIZE)); cz++) {
      for (let cx = Math.max(0, Math.floor((p.x - reach) / CHUNK_SIZE)); cx <= Math.min(dims.chunksX - 1, Math.floor((p.x + reach) / CHUNK_SIZE)); cx++) {
        for (let e = ents.chunkHead[cz * dims.chunksX + cx]!; e >= 0; e = ents.next[e]!) {
          if ((ents.flags[e]! & F_ALIVE) === 0 || ents.seat[e] !== 0) continue;
          // A vehicle is met by its own hull, not a body's capsule.
          if (reg.vehicle[ents.kind[e]!]) {
            if (Math.hypot(ents.x[e]! - p.x, ents.z[e]! - p.z) <= p.r + this.carReach) this.addCar(e);
            continue;
          }
          const mp = reg.move[ents.kind[e]!];
          const r = mp ? mp.radius : reg.bodyRadius[ents.kind[e]!]!;
          if (Math.hypot(ents.x[e]! - p.x, ents.z[e]! - p.z) > p.r + r + 4) continue;
          there.push(ents.x[e]!, ents.y[e]!, ents.z[e]!, this.reachOf(e), ents.y[e]! + (mp ? mp.height : reg.bodyHeight[ents.kind[e]!]!));
        }
      }
    }
  }

  /** How far a body reaches sideways from its middle: its footprint's ends and head included. */
  private reachOf(e: number): number {
    const reg = this.ctx.world.reg, kind = this.ctx.world.ents.kind[e]!;
    const mp = reg.move[kind];
    if (!mp) return reg.bodyRadius[kind]!;
    const r = reg.footRadius[kind]! > 0 ? reg.footRadius[kind]! : mp.radius;
    let most = Math.max(mp.radius, Math.abs(reg.footBack[kind]!), Math.abs(reg.footFront[kind]!), r);
    if (mp.headRadius !== undefined) most = Math.max(most, Math.abs(mp.headAhead!) + mp.headRadius);
    return most;
  }

  /**
   * Finds a unit's place on the far pad: where it stands on this pad, turned with the pads, else one of SPOTS others. It
   * must be free for its capsule, head and footprint ends, and clear of bodies there and of the units placed before it.
   * Appends x, y, z, yaw (65536ths) and its reach to `spots`. False where there is none.
   */
  private spot(u: Unit, from: TeleportEnd, to: Pad, spots: number[]): boolean {
    const { world } = this.ctx;
    const ents = world.ents;
    const e = u.root;
    const turn = to.yaw - from.yaw;
    const c = detCos(turn), s = detSin(turn);
    const dx = ents.x[e]! - from.x, dz = ents.z[e]! - from.z;
    const lift = ents.y[e]! - from.y;
    // A body's +Z is (sin yaw, cos yaw): an offset turns by the same rotation as its facing.
    const ox = dx * c + dz * s, oz = -dx * s + dz * c;
    const yaw = (ents.yaw[e]! + Math.round((turn / TAU) * 65536)) & 0xffff;
    const reach = this.reachOf(e);
    const tries = SPOTS + 1;
    for (let k = 0; k < tries; k++) {
      let x = to.x + ox, z = to.z + oz;
      if (k > 0) {
        // Round the middle, on two rings, away from where it would have stood.
        const ring = k <= 4 ? 0.35 : 0.7;
        const a = Math.atan2(ox, oz) + ((k - 1) % 4) * (TAU / 4) + (k > 4 ? TAU / 8 : 0) + TAU / 8;
        const d = Math.max(0, (to.r - reach - 0.3) * ring);
        x = to.x + detSin(a) * d;
        z = to.z + detCos(a) * d;
      }
      const y = to.y + (lift > FLOOR_SLACK ? lift : 0);
      // A place just past a shell it may not cross is set back to the shell's near side, as a step would be.
      this.short[0] = NaN;
      if (k === 0 && this.ctx.crosses(e, ents.x[e]!, ents.y[e]!, ents.z[e]!, x, y, z, this.short) && Number.isFinite(this.short[0]!)) {
        if (this.fits(u, this.short[0]!, y, this.short[2]!, yaw, reach, to, spots)) {
          spots.push(this.short[0]!, y, this.short[2]!, yaw, reach);
          return true;
        }
        continue;
      }
      if (this.fits(u, x, y, z, yaw, reach, to, spots)) {
        spots.push(x, y, z, yaw, reach);
        return true;
      }
    }
    return false;
  }

  private fits(u: Unit, x: number, y: number, z: number, yaw: number, reach: number, p: Pad, spots: number[]): boolean {
    const { world } = this.ctx;
    const e = u.root;
    const ents = world.ents, reg = world.reg, kind = ents.kind[e]!;
    const mp: MoveParams | null = reg.move[kind] ?? null;
    const r = mp ? mp.radius : reg.bodyRadius[kind]!;
    const h = mp ? stanceHeight(mp, ents.stance[e]!) : reg.bodyHeight[kind]!;
    if (!this.within(kind, x, z, yaw, p)) return false;
    // Bodies first, the cheapest: those there, then those placed before it in this go.
    const there = this.there;
    for (let i = 0; i < there.length; i += 5) {
      if (y + h <= there[i + 1]! || there[i + 4]! <= y) continue;
      const dx = there[i]! - x, dz = there[i + 2]! - z, d = there[i + 3]! + reach;
      if (dx * dx + dz * dz < d * d) return false;
    }
    for (let i = 0; i < spots.length; i += 5) {
      const dx = spots[i]! - x, dz = spots[i + 2]! - z, d = reach + spots[i + 4]!;
      if (dx * dx + dz * dz < d * d) return false;
    }
    const cars = this.cars;
    for (let i = 0; i < cars.n; i++) {
      const dx = x - cars.x[i]!, dz = z - cars.z[i]!, d = cars.r[i]! + reach;
      if (dx * dx + dz * dz >= d * d) continue;
      // The body's reach against the vehicle's plan box, where their heights meet: its hull's bound, and no hull test a try.
      if (y >= cars.y[i]! + cars.h[i]! || y + h <= cars.y[i]!) continue;
      const across = dx * cars.cos[i]! - dz * cars.sin[i]!, along = dx * cars.sin[i]! + dz * cars.cos[i]!;
      const hw = cars.hw[i]!, hl = cars.hl[i]!;
      const qa = across < -hw ? -hw : across > hw ? hw : across, ql = along < -hl ? -hl : along > hl ? hl : along;
      if ((across - qa) * (across - qa) + (along - ql) * (along - ql) < reach * reach) return false;
    }
    if (!placeFree(world, x, y, z, r, h)) return false;
    // No shell the body or its riders may not cross between where they stand and where they would arrive.
    const ox = x - ents.x[e]!, oy = y - ents.y[e]!, oz = z - ents.z[e]!;
    for (const m of [e, ...u.members]) if (this.ctx.crosses(m, ents.x[m]!, ents.y[m]!, ents.z[m]!, ents.x[m]! + ox, ents.y[m]! + oy, ents.z[m]! + oz)) return false;
    if (mp && mp.headRadius !== undefined && !headClear(world, mp, x, y, z, yaw)) return false;
    return !(mp && mp.endRadius !== undefined && (endDepth(world, mp, x, y, z, yaw, true) > 0 || endDepth(world, mp, x, y, z, yaw, false) > 0));
  }

  /** Notes a vehicle on the far pad once a go: its middle, reach, facing, plan box and height. */
  private addCar(e: number): void {
    const c = this.cars, { ents, reg } = this.ctx.world, spec = reg.vehicle[ents.kind[e]!]!.spec;
    if (c.n === c.e.length) return;
    const i = c.n++, yaw = ents.vehicleYaw[ents.vrow[e]!]!;
    c.e[i] = e;
    c.x[i] = ents.x[e]!;
    c.z[i] = ents.z[e]!;
    c.r[i] = Math.hypot(spec.halfWidth, spec.halfLength);
    c.sin[i] = Math.sin(yaw);
    c.cos[i] = Math.cos(yaw);
    c.hw[i] = spec.halfWidth;
    c.hl[i] = spec.halfLength;
    c.y[i] = ents.y[e]! - 0.5;
    c.h[i] = reg.bodyHeight[ents.kind[e]!]! + 1;
  }

  /** Moves a unit to its place. The bodies moved. */
  private move(u: Unit, x: number, y: number, z: number, yaw: number): number {
    const { world, riding, carry, creatures } = this.ctx;
    const ents = world.ents;
    const e = u.root;
    const turn = (yaw - ents.yaw[e]! + 65536) & 0xffff;
    ents.setPosition(e, x, y, z);
    ents.yaw[e] = yaw;
    ents.vx[e] = ents.vy[e] = ents.vz[e] = 0;
    world.history.discontinuity(e);
    if ((ents.flags[e]! & F_PLAYER) === 0) creatures.relocated(e);
    // Riders are pinned to their mount, and what is in arms to its carrier's.
    riding.syncAfterContact(e);
    for (const m of u.members) {
      const held = carry.moved(ents.seat[m]! - 1);
      if (held >= 0) creatures.relocated(held);
    }
    carry.moved(e);
    for (const m of u.members) {
      if (ents.seat[m] !== 0 && ents.seat[m]! - 1 !== e && !carry.held(m)) {
        // A rider of a rider is set with what it sits on.
        ents.yaw[m] = (ents.yaw[m]! + turn) & 0xffff;
      }
      ents.vx[m] = ents.vy[m] = ents.vz[m] = 0;
      world.history.discontinuity(m);
    }
    return 1 + u.members.length;
  }

  /** Tames that followed a survivor who went and are left behind are told to stay. */
  private leftBehind(t: Charge): void {
    const { world, records } = this.ctx;
    const ents = world.ents, dims = world.dims, p = t.from;
    const gone = new Set<number>();
    for (const u of t.units) if (u.went) for (const pid of u.pids) gone.add(pid);
    if (gone.size === 0) return;
    // Followers keep close: those within a chunk's half of the pad.
    const reach = p.r + 32;
    for (let cz = Math.max(0, Math.floor((p.z - reach) / CHUNK_SIZE)); cz <= Math.min(dims.chunksZ - 1, Math.floor((p.z + reach) / CHUNK_SIZE)); cz++) {
      for (let cx = Math.max(0, Math.floor((p.x - reach) / CHUNK_SIZE)); cx <= Math.min(dims.chunksX - 1, Math.floor((p.x + reach) / CHUNK_SIZE)); cx++) {
        for (let e = ents.chunkHead[cz * dims.chunksX + cx]!; e >= 0; e = ents.next[e]!) {
          if ((ents.flags[e]! & F_PLAYER) !== 0) continue;
          const rec = records.byPid.get(ents.pid[e]!);
          if (rec && rec.follow !== 0 && gone.has(rec.follow) && !t.units.some((u) => u.went && (u.root === e || u.members.includes(e)))) this.ctx.stay(e);
        }
      }
    }
  }

  /** At the lock: survivors brace and a third of the creatures startle, each by a seed of its own. */
  private brace(t: Charge): void {
    if (t.look !== TP_LOOK_PAD) return;
    const { world, emotes, creatures } = this.ctx;
    const ents = world.ents;
    for (const e of t.listed) {
      const seed = mix(ents.pid[e]!, t.id);
      if ((ents.flags[e]! & F_PLAYER) !== 0) {
        const n = OUT[seed % 3];
        if (n !== undefined && emotes.playingOf(e) === 0) emotes.cue(e, n);
      } else if (seed % 3 === 0) creatures.cue(e, CUE_STARTLE, false, (seed >>> 4) % 6);
    }
  }

  /** At the go: survivors that went steady themselves and creatures land, staggered. */
  private land(t: Charge): void {
    if (t.look !== TP_LOOK_PAD) return;
    const { world, emotes, creatures } = this.ctx;
    const ents = world.ents;
    for (const u of t.units) {
      if (!u.went) continue;
      for (const e of [u.root, ...u.members]) {
        const seed = mix(ents.pid[e]!, t.id + 7);
        if ((ents.flags[e]! & F_PLAYER) !== 0) {
          const playing = emotes.playingOf(e);
          if (playing !== 0 && isBrace(playing)) emotes.stop(e);
          const n = IN[seed % 3];
          if (n !== undefined && emotes.playingOf(e) === 0) emotes.cue(e, n);
        } else if (ents.seat[e] === 0) creatures.cue(e, CUE_LAND, false, (seed >>> 4) % 6);
      }
    }
  }

  /** Stops one under way, tells the sessions told, and lets its far chunk go. */
  private stop(t: Charge, why: number, line: string): void {
    if (t.state === DONE) return;
    this.send(t, (w) => writeTeleportCancel(w, t.id, why));
    if (why !== TP_WHY_ASKED && line !== "") this.ctx.tell(t.by, `The teleport stopped: ${line}.`);
    this.finish(t);
    this.cancelled++;
    this.ctx.bus.after(CANCEL, { id: t.id, from: t.from.device, to: t.to.device, byPid: t.by, why: WHY_WORDS[why] ?? "asked", text: line });
  }

  private finish(t: Charge): void {
    t.state = DONE;
    this.charges.delete(t.id);
    for (const [pid, c] of this.travellers) if (c === t) this.travellers.delete(pid);
    this.release(t.warm, t.warmed);
  }

  /** Lets the first `n` chunks of `list` go after HOLD_AFTER, a few a tick. */
  private release(list: Int32Array, n: number): void {
    const tick = this.ctx.world.tick + HOLD_AFTER;
    for (let k = 0; k < n; k++) this.ctx.deadlines.push(tick + Math.floor(k / WARM_PER_TICK), this.releaseKind, list[k]!, 0);
  }

  /** The chunks a player at a pad would hold awake, the pad's own first. */
  private warmOf(p: Pad): Int32Array {
    const kept = this.warmKept.get(p.device);
    if (kept) return kept;
    const dims = this.ctx.world.dims, r = this.ctx.wakeRadius;
    const cx = Math.floor(p.x / CHUNK_SIZE), cz = Math.floor(p.z / CHUNK_SIZE);
    const out: [number, number][] = [];
    for (let z = Math.max(0, cz - r); z <= Math.min(dims.chunksZ - 1, cz + r); z++) {
      for (let x = Math.max(0, cx - r); x <= Math.min(dims.chunksX - 1, cx + r); x++) out.push([z * dims.chunksX + x, Math.max(Math.abs(x - cx), Math.abs(z - cz))]);
    }
    out.sort((a, b) => a[1] - b[1]);
    const list = Int32Array.from(out.map((o) => o[0]));
    if (this.warmKept.size > 256) this.warmKept.clear();
    this.warmKept.set(p.device, list);
    return list;
  }

  /** A change to an alliance or a nearby piece calls for another look at the far pad. */
  private versionOf(p: Pad): number {
    const { structs, dims } = this.ctx.world;
    const reach = p.r + WALLED_PAST;
    let sum = this.ctx.world.trust.alliances.version;
    for (let cz = Math.max(0, Math.floor((p.z - reach) / CHUNK_SIZE)); cz <= Math.min(dims.chunksZ - 1, Math.floor((p.z + reach) / CHUNK_SIZE)); cz++) {
      for (let cx = Math.max(0, Math.floor((p.x - reach) / CHUNK_SIZE)); cx <= Math.min(dims.chunksX - 1, Math.floor((p.x + reach) / CHUNK_SIZE)); cx++) sum += structs.chunks[cz * dims.chunksX + cx]?.version ?? 0;
    }
    return sum;
  }

  /** The pids of a root body and what rides it or is held by it. */
  private unitPids(root: number): number[] {
    const ents = this.ctx.world.ents;
    // A survivor on foot with empty arms is a unit of one.
    if ((ents.flags[root]! & F_PLAYER) !== 0 && this.ctx.carry.heldBy(ents.pid[root]!) < 0) return [ents.pid[root]!];
    const u: Unit = { root, gen: 0, members: [], pids: [], went: false };
    this.membersOf(u);
    return [root, ...u.members].map((e) => ents.pid[e]!);
  }

  /**
   * Tells the sessions near either pad what they may know and were not told: the begin, and the lock once there is one. A
   * session told more since (come near the other pad, or now going) is sent the begin again with it.
   */
  private tellNear(t: Charge): void {
    const begins = this.begins;
    begins.fill(null);
    let lock: Uint8Array | null = null;
    for (const c of this.ctx.game.clients) {
      if (!c?.active || c.closed) continue;
      const was = t.told.get(c) ?? 0;
      if (was & KNOWS) continue;
      const near = this.nearOf(c, t.from, t.to);
      if (near === 0) continue;
      const now = was | (this.trusted(c, t.by, t) ? KNOWS | BOTH : near);
      if (now === was) continue;
      t.told.set(c, now);
      const k = now & ((KNOWS << 1) - 1);
      const begin = (begins[k] ??= this.bytes((w) => writeTeleportBegin(w, t.id, t.look, t.at, t.charge, t.count, t.look === TP_LOOK_PAD ? t.from.r : BODY_LOOK_RADIUS, now & TP_END_FROM ? t.from : null, now & TP_END_TO ? t.to : null, now & KNOWS ? t.name : "")));
      c.conn.send(CH_RELIABLE, begin);
      if (t.state !== LOCKED || was !== 0) continue;
      lock ??= this.bytes((w) => writeTeleportLock(w, t.id, t.listed));
      c.conn.send(CH_RELIABLE, lock);
    }
  }

  /**
   * Whether a session may know both ends of a teleport and its name: the starter's tribe, its allies and those going (riders too).
   * `t` null for a move of one body by `by`, or of a body that is none.
   */
  private trusted(c: Client, by: number, t: Charge | null): boolean {
    if (c.pid === by || (t !== null && this.travellers.get(c.pid) === t)) return true;
    const { records } = this.ctx;
    const a = records.byPid.get(c.pid), b = records.byPid.get(by);
    return !!a && !!b && this.ctx.world.trust.maySeeInside(a.team, b.team);
  }

  /** One message's bytes, kind first, kept for sending to many. */
  private bytes(write: (w: BitWriter) => void): Uint8Array {
    const w = this.w;
    w.reset();
    w.u8(S_TELEPORT);
    write(w);
    return w.bytes().slice();
  }

  /** Sends a message to every session told of a teleport, and to those come near since. */
  private send(t: Charge, write: (w: BitWriter) => void): void {
    this.tellNear(t);
    const w = this.w;
    w.reset();
    w.u8(S_TELEPORT);
    write(w);
    const bytes = w.bytes();
    for (const c of t.told.keys()) if (c.active && !c.closed) c.conn.send(CH_RELIABLE, bytes);
  }

  private near(c: Client, a: TeleportEnd, b: TeleportEnd): boolean {
    return this.nearOf(c, a, b) !== 0;
  }

  /** Which ends a session is within TELL_RANGE of, as TP_END_* bits. */
  private nearOf(c: Client, a: TeleportEnd, b: TeleportEnd): number {
    const ents = this.ctx.world.ents;
    const x = c.ent >= 0 ? ents.x[c.ent]! : c.body.x, z = c.ent >= 0 ? ents.z[c.ent]! : c.body.z;
    return (Math.hypot(x - a.x, z - a.z) <= TELL_RANGE ? TP_END_FROM : 0) | (Math.hypot(x - b.x, z - b.z) <= TELL_RANGE ? TP_END_TO : 0);
  }

  /** A move of one body already made, told as one teleport with its begin, lock and go at once. */
  private single(e: number, look: number, from: TeleportEnd, to: TeleportEnd, ticks = 0): number {
    const world = this.ctx.world;
    const id = this.nextId++;
    const at = world.tick + ticks;
    const w = this.w, ents = world.ents;
    const by = ents.pid[e]!;
    for (const c of this.ctx.game.clients) {
      if (!c?.active || c.closed) continue;
      const near = this.nearOf(c, from, to);
      if (near === 0) continue;
      // The body moved and what rides it know both ends, and its tribe; any other only the end it is near.
      const ends = (c.ent >= 0 && this.rootOf(c.ent) === e) || this.trusted(c, by, null) ? BOTH : near;
      writeTeleportBegin(this.ctx.game.begin(S_TELEPORT), id, look, at, ticks, 1, BODY_LOOK_RADIUS, ends & TP_END_FROM ? from : null, ends & TP_END_TO ? to : null, "");
      this.ctx.game.endOwn(c);
      w.reset();
      w.u8(S_TELEPORT);
      writeTeleportLock(w, id, [e]);
      c.conn.send(CH_RELIABLE, w.bytes());
      if (look === TP_LOOK_LEAVE) continue;
      w.reset();
      w.u8(S_TELEPORT);
      writeTeleportGo(w, id, [true]);
      c.conn.send(CH_RELIABLE, w.bytes());
    }
    return id;
  }

  private nameOf(e: number): string {
    const { world, records } = this.ctx;
    const rec = records.byPid.get(world.ents.pid[e]!);
    if (rec?.name) return rec.name;
    const def = world.reg.defs[world.ents.kind[e]!];
    return def && "label" in def && typeof def.label === "string" ? def.label : (world.reg.ids[world.ents.kind[e]!] ?? "a body").replace(/^core:/, "");
  }
}

/** The brace and the arrival emotes' numbers, three of each. */
const OUT = [0, 1, 2].map((k) => EMOTE_NUMBER.get(`teleport_out_${k}`));
const IN = [0, 1, 2].map((k) => EMOTE_NUMBER.get(`teleport_in_${k}`));

const WHY_WORDS = ["asked", "pad", "left", "hurt", "blocked", "refused"];

/** Whether a circle at (x, z) of radius r lies inside a pad's disc. */
function inDisc(x: number, z: number, r: number, p: Pad): boolean {
  const dx = x - p.x, dz = z - p.z, most = p.r - r;
  return most >= 0 && dx * dx + dz * dz <= most * most;
}

/** A seed of a body for one teleport: whole, small, and the same on every run. */
function mix(a: number, b: number): number {
  let h = (Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b, 0xc2b2ae35)) >>> 0;
  h ^= h >>> 13;
  return Math.imul(h, 0x27d4eb2f) >>> 8;
}

/** Whether an emote number is one of the teleport's brace moves. */
function isBrace(n: number): boolean {
  return OUT.includes(n);
}

