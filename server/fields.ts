// Fields: team-filtered spheres that bar bodies, stop shots and soak damage (server/api/fields.ts). Combat stops shots at
// the shells and asks the pool here what it took; the engine keeps each field's pool, life and fuel, tells sessions, and
// runs a module's handlers from its own row of the tick.
//
// Nothing here runs per field per tick. A field's life (charging, standing, falling, rising again) and the fuel it burns
// are deadlines; its pool regrows lazily, worked out when read. The feed costs one compare a session while nothing changes.

import { RANK_ADMIN } from "../shared/ranks.ts";
import type { FieldDef, FieldHandlers, FieldPatch, FieldSpec, FieldState, FieldsApi, FieldView } from "./api/fields.ts";
import { FIELD_BAR_IN, FIELD_BAR_OUT, FIELD_DRY, FIELD_FAR, FIELD_FLAGS_ALL, FIELD_HIDDEN, FIELD_RULES, FIELD_SAFE, FIELD_STOP_IN, FIELD_STOP_OUT, OWNER_WORLD, type FieldRule } from "../shared/sim/field-flags.ts";
import type { OrbSite } from "../shared/world/orb.ts";
import { FIELD_CHARGING, FIELD_DOWN, FIELD_LEAD, FIELD_MOST, FIELD_OFF, FIELD_STEP, FIELD_TAKES, FIELD_UP, FieldStanding, Fields, RULE_ALL, RULE_NONE, RULE_PERMISSION, RULE_TEAM } from "../shared/sim/fields.ts";
import { TICK_RATE } from "../shared/coords.ts";
import { BitWriter } from "../shared/net/codec.ts";
import { writeFieldGone, writeFieldRow, writeFieldsHead, writeStanding } from "../shared/net/fields.ts";
import { S_FIELDS } from "../shared/net/protocol.ts";
import type { DeadlineHeap } from "../shared/sim/schedule.ts";
import type { Source } from "./combat.ts";
import type { SkyTaken } from "./sky.ts";
import type { Client, GameServer } from "./game.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { ServerWorld } from "./world.ts";
import type { Items } from "./items.ts";
import { placeFree } from "./place.ts";
import { MODE_GHOST } from "../shared/sim/character.ts";
import { groundUnder } from "../shared/world/collide.ts";

/** What a field's pool took of a blow on row `id` at `share` of its strength; `heavy` is a blast or a missile. */
export type FieldStrike = (id: number, src: Source, share: number, heavy: boolean, x: number, y: number, z: number) => SkyTaken;

const STOPPED: SkyTaken = { taken: 0, blocked: true, killed: false };

/** The table combat stops shots by, and the hook a stopped blow strikes a pool through. */
export class ServerFields {
  readonly table: Fields;
  /** Unset, a shell stops what meets it and its pool takes nothing. */
  strike: FieldStrike = () => STOPPED;

  constructor(cellsX: number, cellsZ: number, mayPass: (team: number, owner: number) => boolean) {
    this.table = new Fields(cellsX, cellsZ, mayPass);
  }
}

/** Metres from a session's body within which it is told of a field that is not FIELD_FAR. */
export const FIELD_TOLD_RANGE = 2000;
/** Metres past its reach a told row is kept before the session is told to forget it, so a row at the edge does not flicker. */
export const FIELD_KEEP_SLACK = 256;
/** Ticks between the looks at which rows a session should be told or forget, for one walking into or out of their range. */
const RANGE_EVERY = 32;
/** Metres a body may move between range looks before it is looked round at once. */
const FIELD_JUMP = 256;
const NO_RIDERS: readonly number[] = [];
/** Ticks between looks at a field out of fuel, for fuel put in its device. */
const STARVED_EVERY = 300;
/** Ticks between saves of the fields sidecar while pools change. */
export const FIELD_SAVE_EVERY = 150;

/** What an orb's field does, by OrbShieldMode. */
export const ORB_MODES = ["shots", "sealed", "safe", "off"] as const;
/** How a field is drawn, by OrbShieldVisible. */
export const FIELD_LOOKS = ["rim", "hidden", "shell"] as const;
/** The permission that passes a sealed orb's field. */
export const ORB_ENTER = "Fields.Orb.Enter";
/** Ticks between looks at the orb rows for a change. */
const ORB_EVERY = 30;

/** What a field of one mode is, as the orb's and an admin's are: its rule, its flags, the permission that passes it. */
export function modeOf(mode: string, perm: string): { rule: FieldRule; flags: number; perm?: string } | null {
  if (mode === "shots") return { rule: "none", flags: FIELD_STOP_IN };
  if (mode === "sealed") return { rule: "permission", flags: FIELD_BAR_IN | FIELD_STOP_IN, perm };
  if (mode === "safe") return { rule: "none", flags: FIELD_SAFE | FIELD_STOP_IN };
  if (mode === "wall") return { rule: "none", flags: FIELD_BAR_IN | FIELD_STOP_IN };
  if (mode === "arena") return { rule: "none", flags: FIELD_BAR_IN | FIELD_BAR_OUT | FIELD_STOP_IN | FIELD_STOP_OUT };
  return null;
}

export interface FieldsContext {
  readonly world: ServerWorld;
  readonly game: GameServer;
  readonly records: Records;
  readonly items: Items;
  readonly deadlines: DeadlineHeap;
  readonly fields: ServerFields;
  /** Whether survivor `pid` holds `permission`. */
  has(pid: number, permission: string): boolean;
  /** Counts every change to the permission groups. */
  permsVersion(): number;
  /** The fixture record of the device of pid `id`, which holds its fuel; null for none. */
  deviceRec(id: number): EntityRecord | null;
  /** The pids of the bodies a session's body takes with it: the riders of what it drives, or what it carries. */
  riders(c: Client): readonly number[];
  /** Leaves the device of fixture pid `id` with `keep` of its health; 0 destroys it. */
  wound(id: number, keep: number): void;
  /** The map's orbs, and the settings their fields follow. */
  readonly orbs: readonly OrbSite[];
  readonly rules: { on(k: string): boolean; num(k: string): number; text(k: string): string };
  log(line: string): void;
}

/** What the engine keeps of a row besides the table: what it was raised with, and its clocks. */
interface Life {
  spec: FieldSpec;
  module: string;
  /** Seconds it charges before it stands, each time it rises. */
  charge: number;
  /** Seconds after a blow before the pool regrows. */
  regenDelay: number;
  /** The tick its life next changes (charged, risen again), 0 for none. */
  lifeAt: number;
  /** Fuel: the item, ticks a piece lasts, the share of the piece burning left at `burnAt`, and whether it burns now. */
  fuel: number;
  perPiece: number;
  piece: number;
  burnAt: number;
  burning: boolean;
  /** Down for want of fuel: looked at again now and then. */
  starved: boolean;
  /** Bumped by each reschedule, so a stale deadline is known. */
  serial: number;
  struck: number;
  struckBy: number;
  /** The tick a removed dry row can be freed, or zero for a live row. */
  drainUntil: number;
}

/** What a session was told: each row's rev, the table's version, and the standing it was sent. */
interface Told {
  version: number;
  readonly rev: Uint32Array;
  readonly standing: FieldStanding;
  /** What the standing was worked out from: the body, its team, the survivor's team, the permissions. */
  body: number;
  /** Whether that body was a ghost, so its coming back into the world is seen. */
  ghost: boolean;
  team: number;
  own: number;
  perms: number;
  alliances: number;
  /** The riders of the body it drives, as a key. */
  ridden: string;
  standingSent: boolean;
  rangeAt: number;
  /** Where the body stood at the last range look. */
  lookX: number;
  lookZ: number;
  /** Feed bytes sent it, kind and length bytes counted. */
  bytes: number;
}

const ROW_OF: Record<FieldRule, number> = { team: RULE_TEAM, all: RULE_ALL, none: RULE_NONE, permission: RULE_PERMISSION };
const STATE_WORD: readonly FieldState[] = ["off", "charging", "up", "down"];

interface SavedRow {
  i: number;
  module: string;
  spec: Omit<FieldSpec, "pool"> & { pool: number | null };
  charge: number;
  chargeTicks?: number;
  regenDelay: number;
  r: number;
  state: number;
  pool: number | null;
  most: number | null;
  hurtAt: number;
  lifeIn: number;
  fuel: string;
  perPiece: number;
  piece: number;
  burning: boolean;
}

export class FieldEngine {
  readonly table: Fields;
  /** Counters for the bench and tests: handlers run, and those that threw. */
  ran = 0;
  threw = 0;
  readonly saved = { dirty: false, serialize: (): string => this.serialize() };
  private readonly ctx: FieldsContext;
  private readonly life: (Life | null)[] = new Array<Life | null>(FIELD_MOST).fill(null);
  private readonly defs = new Map<string, { module: string; on: FieldHandlers }>();
  private readonly queue: (() => void)[] = [];
  private readonly struckRows: number[] = [];
  /** Sync's rows to write. */
  private readonly list: number[] = [];
  private readonly told = new WeakMap<object, Told>();
  private readonly due: number;
  private readonly w = new BitWriter(16 * 1024);
  private readonly want = new Uint32Array(FieldStanding.WORDS);
  private readonly apartStanding = new FieldStanding();
  private readonly riddenScratch = new FieldStanding();
  /** Rows with rule "permission", whose standing follows the groups. */
  private permRows = 0;
  /** The orb settings the orb rows were last laid by. */
  private orbKey = "";
  /** Stations check for flooding when a dry field drops, changes type or finishes resizing. */
  onEbb: ((x: number, y: number, z: number, r: number) => void) | null = null;
  private readonly ebbing = new Map<number, readonly [number, number, number, number]>();
  private ebbKey = 0;
  private readonly ebbDue: number;
  /** Removed dry rows can still take damage and change their revision before the water returns. */
  private readonly drainDue: number;

  constructor(ctx: FieldsContext) {
    this.ctx = ctx;
    this.table = ctx.fields.table;
    this.due = ctx.deadlines.kind("field", (i, serial, tick) => this.fire(i, serial, tick));
    this.ebbDue = ctx.deadlines.kind("field-ebb", (key) => {
      const at = this.ebbing.get(key);
      this.ebbing.delete(key);
      if (at) this.onEbb?.(at[0], at[1], at[2], at[3]);
    });
    this.drainDue = ctx.deadlines.kind("field-drain", (i, until) => {
      if (this.life[i]?.drainUntil !== until) return;
      this.life[i] = null;
      this.table.free(i);
    });
    ctx.fields.strike = (id, src, share, heavy, x, y, z) => this.strike(id, src, share, heavy, x, y, z);
  }

  private get now(): number {
    return this.ctx.world.tick;
  }

  // ---- What a module calls (server/api/fields.ts).

  /** Hears the fields of one tag. Throws for a tag heard already. */
  define(module: string, def: FieldDef): void {
    if (!/^[a-z0-9_:.-]{1,40}$/.test(def.tag)) throw new Error(`${module}: a field tag is 1 to 40 of a-z, 0-9 and _:.-`);
    const other = this.defs.get(def.tag);
    if (other) throw new Error(`${module}: field tag "${def.tag}" is heard already, by ${other.module}`);
    this.defs.set(def.tag, { module, on: def.on });
  }

  api(module: string): FieldsApi {
    return {
      raise: (spec) => this.raise(module, spec),
      lower: (id, seconds) => this.lower(id, seconds),
      resize: (id, radius, rate) => this.resize(id, radius, rate),
      hit: (id, points, by) => this.hit(id, points, by),
      break: (id, by) => this.breakRow(id, by),
      respawn: (id, seconds) => this.respawn(id, seconds),
      set: (id, patch) => this.set(id, patch),
      remove: (id) => this.remove(id),
      view: (id) => this.view(id),
      at: (x, y, z) => this.at(x, y, z),
      near: (x, z, r) => this.near(x, z, r),
    };
  }

  /** Raises a field: its id, or why it cannot be. It stands FIELD_LEAD ticks on, or charges first. */
  raise(module: string, spec: FieldSpec, at = -1, lead = FIELD_LEAD): number | string {
    const why = this.fault(spec);
    if (why) return why;
    const t = this.table;
    const rule = ROW_OF[spec.rule];
    // A dry dome raised again where its own drains is taken back up, so the water never comes in and it needs no charge.
    const back = at < 0 && lead === FIELD_LEAD ? this.draining(spec) : -1;
    const charge = Math.max(0, spec.charge ?? 0);
    const i = back >= 0 ? back : t.add(spec.x, spec.y, spec.z, spec.radius, spec.owner, rule, spec.flags & FIELD_FLAGS_ALL, this.now - FIELD_LEAD + lead, charge > 0 ? FIELD_CHARGING : FIELD_UP, at);
    if (i < 0) return "There are as many fields as the map holds.";
    const old = this.life[i];
    if (old) {
      this.burn(i, this.now, false);
      t.setState(i, FIELD_UP, this.now);
      if (t.rule[i] !== rule) t.setRule(i, rule, spec.owner, this.now);
      t.setFlags(i, spec.flags & FIELD_FLAGS_ALL, this.now);
      if (t.r1[i] !== Math.fround(spec.radius)) t.resize(i, spec.radius, 0, this.now);
      this.ebb(i);
    }
    const life: Life = { spec, module, charge, regenDelay: Math.max(0, spec.regenDelay ?? 0), lifeAt: 0, fuel: 0, perPiece: 0, piece: 0, burnAt: this.now, burning: false, starved: false, serial: old?.serial ?? 0, struck: 0, struckBy: 0, drainUntil: 0 };
    this.life[i] = life;
    t.look[i] = spec.look ?? 0;
    t.perm[i] = spec.perm ?? "";
    t.tag[i] = spec.tag;
    t.device[i] = spec.device ?? -1;
    if (old) this.scalePool(i, spec.pool);
    else this.setPool(i, spec.pool, spec.pool);
    this.setTakes(i, spec.takes);
    t.regen[i] = spec.regen;
    if (spec.rule === "permission") this.permRows++;
    if (spec.burn) this.fuelOf(i, spec.burn.item, spec.burn.perHour);
    if (old && old.fuel === life.fuel) life.piece = old.piece;
    if (!old && charge > 0) this.startCharge(i, life, this.now + lead);
    else this.later(i, (f, on) => on.raised?.(f));
    this.burn(i, this.now, true);
    if (life.fuel !== 0 && !life.burning) this.starve(i);
    this.schedule(i);
    this.saved.dirty = true;
    return i;
  }

  private startCharge(i: number, life: Life, start: number): void {
    const ticks = Math.round(life.charge * TICK_RATE);
    this.table.chargeTicks[i] = ticks;
    this.table.chargeUntil[i] = life.lifeAt = start + ticks;
  }

  /** A removed dry row still standing at (x, y, z) for the same owner, draining before it is freed; -1 for none. */
  private draining(spec: FieldSpec): number {
    if ((spec.flags & FIELD_DRY) === 0) return -1;
    const t = this.table;
    for (let i = 0; i < FIELD_MOST; i++) {
      const old = this.life[i];
      if (!old?.drainUntil || old.spec.device !== spec.device || old.spec.tag !== spec.tag || t.owner[i] !== spec.owner) continue;
      if (t.stateAt(i, this.now) !== FIELD_UP || (t.flagsAt(i, this.now) & FIELD_DRY) === 0 || t.pool[i]! <= 0) continue;
      if (Math.abs(t.x[i]! - spec.x) <= FIELD_STEP && Math.abs(t.y[i]! - spec.y) <= FIELD_STEP && Math.abs(t.z[i]! - spec.z) <= FIELD_STEP) return i;
    }
    return -1;
  }

  private fault(spec: FieldSpec): string {
    if (![spec.x, spec.y, spec.z, spec.radius].every(Number.isFinite)) return "A field's place and radius are numbers.";
    if (!(spec.radius > 0) || spec.radius > 4096) return "A field's radius is above 0 and at most 4096 metres.";
    if (!FIELD_RULES.includes(spec.rule)) return `A field's rule is one of ${FIELD_RULES.join(", ")}.`;
    if (spec.rule === "permission" && !spec.perm) return "A field passing a permission names it.";
    if (!(spec.pool > 0)) return "A field's pool is above 0.";
    if (spec.takes.length !== FIELD_TAKES || !spec.takes.every((v) => v >= 0)) return `A field takes ${FIELD_TAKES} shares, none below 0.`;
    if (!(spec.regen >= 0)) return "A field's regrowth is 0 or more.";
    if (spec.burn && !(spec.burn.perHour > 0 && this.ctx.world.reg.index.has(spec.burn.item))) return "A field burns an item that is, at a rate above 0.";
    if (spec.burn && !(spec.device !== undefined && this.ctx.deviceRec(spec.device))) return "A field that burns fuel stands for a device.";
    return "";
  }

  lower(id: number, seconds: number): void {
    const life = this.row(id);
    if (!life) return;
    void seconds;
    this.burn(id, this.now, false);
    life.lifeAt = 0;
    if (this.table.state[id] !== FIELD_DOWN) {
      this.table.setState(id, FIELD_DOWN, this.now);
      this.ebb(id);
    }
    this.schedule(id);
    this.later(id, (f, on) => on.lowered?.(f));
    this.saved.dirty = true;
  }

  /** Down for want of fuel, and looked at again now and then for fuel put in. */
  private starve(i: number): void {
    const life = this.life[i]!;
    const was = life.starved;
    life.starved = true;
    life.burning = false;
    life.lifeAt = this.now + STARVED_EVERY;
    if (this.table.state[i] !== FIELD_DOWN) {
      this.table.setState(i, FIELD_DOWN, this.now);
      this.ebb(i);
      if (!was) this.later(i, (f, on) => on.lowered?.(f));
    }
    this.schedule(i);
    this.saved.dirty = true;
  }

  // Edits to a falling field must take effect with the drop, or they can keep a broken shell standing.
  private editTick(id: number): number {
    const t = this.table;
    return t.state[id] === FIELD_DOWN && this.now < t.since[id]! ? t.since[id]! - FIELD_LEAD : this.now;
  }

  resize(id: number, radius: number, metresPerSecond: number): void {
    if (!this.row(id) || !(radius > 0) || !Number.isFinite(radius)) return;
    this.table.resize(id, radius, metresPerSecond, this.editTick(id));
    if (this.table.state[id] !== FIELD_DOWN) this.ebb(id);
    this.saved.dirty = true;
  }

  hit(id: number, points: number, by: number): void {
    if (!this.row(id) || !(points > 0) || this.table.state[id] !== FIELD_UP) return;
    this.take(id, points, by);
  }

  breakRow(id: number, by: number): void {
    const life = this.row(id);
    if (!life || this.table.state[id] === FIELD_DOWN) return;
    this.broke(id, life, by);
  }

  private broke(id: number, life: Life, by: number): void {
    this.setPool(id, 0, this.table.most[id]!);
    this.burn(id, this.now, false);
    life.lifeAt = 0;
    if (!life.drainUntil) {
      this.table.setState(id, FIELD_DOWN, this.now);
      this.ebb(id);
    }
    const keep = life.spec.wound;
    if (keep !== undefined && this.table.device[id]! >= 0) {
      // Its device loses the fuel it holds, and most of its health.
      const rec = this.deviceRec(id);
      if (rec && life.fuel !== 0) this.ctx.items.burnItem(rec, life.fuel, this.ctx.items.inv(rec).total(life.fuel));
      life.piece = 0;
    }
    // A broken generator may switch off or disappear before its handler runs.
    this.later(id, (f, on) => on.broke?.(f, by), this.describe(id, life));
    if (keep !== undefined && this.table.device[id]! >= 0) this.ctx.wound(this.table.device[id]!, keep);
    this.schedule(id);
    this.saved.dirty = true;
  }

  respawn(id: number, seconds: number): void {
    const life = this.row(id);
    if (!life || this.table.state[id] !== FIELD_DOWN) return;
    life.lifeAt = this.now + Math.max(1, Math.round(seconds * TICK_RATE));
    this.schedule(id);
    this.saved.dirty = true;
  }

  set(id: number, patch: FieldPatch): void {
    const life = this.row(id);
    if (!life) return;
    const t = this.table;
    if (patch.rule !== undefined || patch.owner !== undefined) {
      const rule = patch.rule ?? life.spec.rule;
      if (!FIELD_RULES.includes(rule)) return;
      if (life.spec.rule === "permission") this.permRows--;
      if (rule === "permission") this.permRows++;
      t.setRule(id, ROW_OF[rule], patch.owner ?? life.spec.owner, this.editTick(id));
    }
    if (patch.flags !== undefined) t.setFlags(id, patch.flags & FIELD_FLAGS_ALL, this.editTick(id));
    const edited = patch.rule !== undefined || patch.owner !== undefined || patch.flags !== undefined;
    if (edited && t.state[id] !== FIELD_DOWN && ((t.wasFlags[id]! ^ t.flags[id]!) & FIELD_DRY) !== 0) this.ebb(id);
    // What its break does to its device, and whether it sets strangers out, are read when they happen.
    if (patch.wound !== undefined || patch.eject !== undefined) life.spec = { ...life.spec, ...(patch.wound !== undefined ? { wound: patch.wound } : {}), ...(patch.eject !== undefined ? { eject: patch.eject } : {}) };
    if (patch.perm !== undefined) {
      t.perm[id] = patch.perm;
      t.restyle(id);
    }
    if (patch.takes !== undefined && patch.takes.length === FIELD_TAKES) this.setTakes(id, patch.takes);
    const regrowth = patch.regen !== undefined || patch.regenDelay !== undefined;
    if (regrowth) {
      this.settlePool(id);
      if (patch.regen !== undefined && patch.regen >= 0) t.regen[id] = patch.regen;
      if (patch.regenDelay !== undefined && patch.regenDelay >= 0) life.regenDelay = patch.regenDelay;
    }
    if (patch.pool !== undefined && patch.pool > 0) this.scalePool(id, patch.pool);
    if (patch.burn !== undefined) {
      if (patch.burn === null) {
        this.burn(id, this.now, false);
        life.fuel = 0;
      } else this.fuelOf(id, patch.burn.item, patch.burn.perHour);
      this.burn(id, this.now, t.state[id] === FIELD_UP || t.state[id] === FIELD_CHARGING);
    }
    if (regrowth || patch.pool !== undefined || patch.burn !== undefined) this.schedule(id);
    if (patch.charge !== undefined) life.charge = Math.max(0, patch.charge);
    if (patch.look !== undefined) {
      t.look[id] = patch.look;
      t.restyle(id);
    }
    life.spec = { ...life.spec, ...withoutNulls(patch) };
    this.saved.dirty = true;
  }

  /** Everything of team `from` became `to`'s: each field it owned is now `to`'s, from FIELD_LEAD on. */
  merged(from: number, to: number): void {
    if (from === to || from <= 0) return;
    for (let i = 0; i < FIELD_MOST; i++) if (this.life[i] && this.table.owner[i] === from) this.set(i, { owner: to });
  }

  /** A removed dry field still stops shots and takes damage until its water returns. */
  remove(id: number): void {
    const life = this.row(id);
    if (!life) return;
    if (life.spec.rule === "permission") this.permRows--;
    life.serial++;
    this.saved.dirty = true;
    const t = this.table;
    if (((t.flags[id]! | t.wasFlags[id]!) & FIELD_DRY) !== 0 && (t.state[id] === FIELD_UP || t.stateAt(id, this.now) === FIELD_UP)) {
      this.settlePool(id);
      if (t.state[id] !== FIELD_DOWN) {
        t.setState(id, FIELD_DOWN, this.now);
        this.ebb(id);
      }
      life.drainUntil = t.since[id]! + FIELD_LEAD;
      this.ctx.deadlines.push(life.drainUntil, this.drainDue, id, life.drainUntil);
      return;
    }
    this.life[id] = null;
    t.free(id);
  }

  /** Tells onEbb where dry row `i` stood once its change has taken effect, and its radius has eased to the end. */
  private ebb(i: number): void {
    const t = this.table;
    if (this.onEbb === null || ((t.flags[i]! | t.wasFlags[i]!) & FIELD_DRY) === 0) return;
    const key = ++this.ebbKey;
    this.ebbing.set(key, [t.x[i]!, t.y[i]!, t.z[i]!, Math.max(t.r0[i]!, t.r1[i]!, t.wasR0[i]!, t.wasR1[i]!)]);
    const resizing = t.state[i] === FIELD_UP && (t.flags[i]! & FIELD_DRY) !== 0;
    const at = resizing ? Math.max(t.since[i]!, t.t1[i]!) : t.since[i]!;
    this.ctx.deadlines.push(Math.max(at, this.now + 1), this.ebbDue, key, 0);
  }

  view(id: number): FieldView | null {
    const life = this.row(id);
    return life ? this.describe(id, life) : null;
  }

  private describe(id: number, life: Life): FieldView {
    const t = this.table;
    return {
      ...life.spec,
      owner: t.owner[id]!,
      rule: FIELD_RULES[t.rule[id]!]!,
      flags: t.flags[id]!,
      radius: t.r1[id]!,
      pool: t.most[id]!,
      takes: Array.from(t.takes.subarray(id * FIELD_TAKES, (id + 1) * FIELD_TAKES)),
      regen: t.regen[id]!,
      regenDelay: life.regenDelay,
      charge: life.charge,
      look: t.look[id]!,
      id,
      state: STATE_WORD[t.state[id]!]!,
      now: t.radiusAt(id, this.now),
      left: this.poolNow(id),
      fuel: this.fuelLeft(id),
    };
  }

  at(x: number, y: number, z: number): FieldView[] {
    const ids: number[] = [];
    this.table.at(x, y, z, this.now, ids);
    return ids.map((i) => this.view(i)!).filter((v) => v !== null);
  }

  near(x: number, z: number, r: number): FieldView[] {
    const out: FieldView[] = [];
    const t = this.table;
    for (let i = 0; i < FIELD_MOST; i++) {
      if (t.used[i] === 0 || !this.row(i)) continue;
      const dx = t.x[i]! - x, dz = t.z[i]! - z;
      if (dx * dx + dz * dz <= r * r) out.push(this.view(i)!);
    }
    return out;
  }

  /** Rows of a module's tag, or every row. */
  rows(): number[] {
    const out: number[] = [];
    for (let i = 0; i < FIELD_MOST; i++) if (this.row(i)) out.push(i);
    return out;
  }

  // ---- Pool.

  /** What a shot or blast that met row `id`'s shell took from its pool, by the blow's damage type. */
  strike(id: number, src: Source, share: number, _heavy: boolean, _x: number, _y: number, _z: number): SkyTaken {
    const t = this.table;
    const life = this.life[id];
    if (!life) return STOPPED;
    if (t.state[id] !== FIELD_UP) {
      if (!life.drainUntil || !t.solid(id, this.now) || t.pool[id]! <= 0) return STOPPED;
      if (t.device[id]! >= 0 && !this.deviceRec(id)) return STOPPED;
    }
    const takes = t.takes[id * FIELD_TAKES + (src.type < FIELD_TAKES ? src.type : 0)]!;
    const points = src.base * share * (src.far ?? 1) * takes;
    if (!(points > 0)) return STOPPED;
    const broke = this.take(id, points, src.by?.pid ?? 0);
    return { taken: points, blocked: true, killed: broke };
  }

  /** Takes points from a standing row's pool; true where that broke it. */
  private take(id: number, points: number, by: number): boolean {
    const t = this.table;
    const life = this.life[id]!;
    const left = this.poolNow(id) - points;
    if (life.struck === 0) this.struckRows.push(id);
    life.struck += points;
    if (by !== 0) life.struckBy = by;
    if (left <= 0) {
      this.broke(id, life, by);
      return true;
    }
    t.pool[id] = left;
    t.poolAt[id] = t.hurtAt[id] = this.now;
    this.restage(id);
    if (t.regen[id]! > 0) this.schedule(id);
    this.saved.dirty = true;
    return false;
  }

  /** Points left in row `i`'s pool now, with what it regrew since. */
  poolNow(i: number): number {
    const t = this.table;
    const pool = t.pool[i]!, most = t.most[i]!;
    const regen = t.regen[i]!;
    if (!(regen > 0) || pool >= most || t.state[i] !== FIELD_UP) return pool;
    const from = Math.max(t.poolAt[i]!, t.hurtAt[i]! + Math.round(this.life[i]!.regenDelay * TICK_RATE));
    const grown = this.now > from ? ((this.now - from) / TICK_RATE) * regen : 0;
    return Math.min(most, pool + grown);
  }

  private settlePool(i: number): void {
    const t = this.table;
    t.pool[i] = this.poolNow(i);
    t.poolAt[i] = this.now;
  }

  /** Keep the share left when a setting changes, even during a brief outage. */
  private scalePool(i: number, most: number): void {
    const was = this.table.most[i]!, left = this.poolNow(i);
    const pool = was === most ? left : Number.isFinite(was) && Number.isFinite(most) ? (left / was) * most : most;
    this.setPool(i, pool, most);
  }

  private setPool(i: number, pool: number, most: number): void {
    const t = this.table;
    t.most[i] = most;
    t.pool[i] = pool;
    t.poolAt[i] = this.now;
    this.restage(i);
  }

  private setTakes(i: number, takes: readonly number[]): void {
    for (let k = 0; k < FIELD_TAKES; k++) this.table.takes[i * FIELD_TAKES + k] = takes[k]!;
  }

  /** The pool in eighths, told only when it crosses one. */
  private restage(i: number): void {
    const t = this.table;
    const most = t.most[i]!;
    const left = this.poolNow(i);
    const stage = most === Infinity || !(most > 0) ? 8 : Math.max(0, Math.min(8, Math.ceil((left / most) * 8)));
    if (stage === t.stage[i]) return;
    t.stage[i] = stage;
    t.restyle(i);
  }

  // ---- Fuel: one piece burns at a time, from the device's own slots, and the next is taken as it burns out.

  private fuelOf(i: number, item: string, perHour: number): void {
    const life = this.life[i]!;
    const k = this.ctx.world.reg.index.get(item) ?? 0;
    const per = Math.max(1, Math.round((3600 * TICK_RATE) / perHour));
    if (life.fuel === k && life.perPiece === per) return;
    // The piece burning keeps the share of it left; it burns on at the new rate.
    this.burn(i, this.now, life.burning);
    life.fuel = k;
    life.perPiece = per;
    this.schedule(i);
  }

  /** Works the fuel out to `tick` and sets it burning or not from then. */
  private burn(i: number, tick: number, on: boolean): void {
    const life = this.life[i]!;
    if (life.fuel === 0) {
      life.burning = false;
      return;
    }
    if (life.burning) {
      life.piece -= (tick - life.burnAt) / life.perPiece;
      if (life.piece < 0) life.piece = 0;
    }
    life.burnAt = tick;
    life.burning = on;
    if (on && life.piece <= 0 && !this.takePiece(i)) life.burning = false;
  }

  private takePiece(i: number): boolean {
    const life = this.life[i]!;
    const rec = this.deviceRec(i);
    if (!rec || !this.ctx.items.burnItem(rec, life.fuel, 1)) return false;
    life.piece = 1;
    return true;
  }

  private deviceRec(i: number): EntityRecord | null {
    const id = this.table.device[i]!;
    return id >= 0 ? this.ctx.deviceRec(id) : null;
  }

  /** Seconds of fuel left, the pieces in its device counted; Infinity for a field that burns none. */
  fuelLeft(i: number): number {
    const life = this.life[i];
    if (!life || life.fuel === 0) return Infinity;
    const rec = this.deviceRec(i);
    const held = rec ? this.ctx.items.inv(rec).total(life.fuel) : 0;
    const piece = life.burning ? life.piece - (this.now - life.burnAt) / life.perPiece : life.piece;
    return ((Math.max(0, piece) + held) * life.perPiece) / TICK_RATE;
  }

  // ---- Life, by deadline.

  private schedule(i: number): void {
    const life = this.life[i];
    if (!life || life.drainUntil) return;
    life.serial++;
    let at = life.lifeAt > 0 ? life.lifeAt : Infinity;
    if (life.burning) at = Math.min(at, life.burnAt + Math.ceil(life.piece * life.perPiece));
    const t = this.table;
    // A pool regrowing is looked at again as it crosses its next eighth.
    if (t.regen[i]! > 0 && t.state[i] === FIELD_UP && Number.isFinite(t.most[i]!) && this.poolNow(i) < t.most[i]!) {
      const from = Math.max(this.now, t.hurtAt[i]! + Math.round(life.regenDelay * TICK_RATE));
      const next = (Math.floor((this.poolNow(i) / t.most[i]!) * 8) + 1) * (t.most[i]! / 8);
      at = Math.min(at, from + Math.max(1, Math.ceil(((next - this.poolNow(i)) / t.regen[i]!) * TICK_RATE)));
    }
    if (at < Infinity) this.ctx.deadlines.push(Math.max(at, this.now + 1), this.due, i, life.serial);
  }

  private fire(i: number, serial: number, tick: number): void {
    const life = this.life[i];
    if (!life || life.drainUntil || life.serial !== serial) return;
    const t = this.table;
    if (life.burning && life.burnAt + Math.ceil(life.piece * life.perPiece) <= tick) {
      life.piece = 0;
      life.burnAt = tick;
      if (!this.takePiece(i)) {
        this.saved.dirty = true;
        this.starve(i);
        return;
      }
      this.saved.dirty = true;
    }
    if (life.lifeAt > 0 && life.lifeAt <= tick) {
      life.lifeAt = 0;
      if (t.state[i] === FIELD_CHARGING) {
        t.setState(i, FIELD_UP, tick - FIELD_LEAD);
        this.later(i, (f, on) => on.raised?.(f));
      } else if (t.state[i] === FIELD_DOWN) {
        // Rising again: full, and charging first if it charges.
        this.setPool(i, t.most[i]!, t.most[i]!);
        this.burn(i, tick, true);
        if (life.fuel !== 0 && !life.burning) {
          this.starve(i);
          return;
        }
        life.starved = false;
        if (life.charge > 0) {
          t.setState(i, FIELD_CHARGING, tick);
          this.startCharge(i, life, tick + FIELD_LEAD);
        } else t.setState(i, FIELD_UP, tick);
        this.later(i, (f, on) => on.respawned?.(f));
      }
      this.saved.dirty = true;
    }
    this.restage(i);
    this.schedule(i);
  }

  // ---- The row of the tick: handlers, then the save.

  step(): void {
    if (this.now % ORB_EVERY === 0 && this.ctx.orbs.length > 0) this.layOrbs();
    for (const i of this.struckRows) {
      const life = this.life[i];
      if (!life || life.struck === 0) continue;
      const [points, by] = [life.struck, life.struckBy];
      life.struck = life.struckBy = 0;
      this.later(i, (f, on) => on.struck?.(f, points, by));
    }
    this.struckRows.length = 0;
    for (let k = 0; k < this.queue.length; k++) this.queue[k]!();
    this.queue.length = 0;
  }

  private later(i: number, fn: (f: FieldView, on: FieldHandlers) => void, saved?: FieldView): void {
    const tag = saved?.tag ?? this.table.tag[i]!;
    const def = this.defs.get(tag);
    if (!def) return;
    this.queue.push(() => {
      const f = saved ?? this.view(i);
      if (!f || f.tag !== tag) return;
      this.ran++;
      try {
        fn(f, def.on);
      } catch (err) {
        this.threw++;
        this.ctx.log(`module ${def.module} threw in a field handler: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
  }

  private row(id: number): Life | null {
    const life = id >= 0 && id < FIELD_MOST && Number.isInteger(id) ? this.life[id] : null;
    return life && !life.drainUntil ? life : null;
  }

  // ---- The orbs': one world-owned row an orb, laid as the settings say.

  /** Lays each orb's row again if the orb settings changed since: raised, set or taken away. */
  layOrbs(): void {
    const rules = this.ctx.rules;
    const on = rules.on("OrbShield");
    const mode = on ? rules.text("OrbShieldMode") : "off";
    const gap = rules.num("OrbShieldGap");
    const visible = rules.text("OrbShieldVisible");
    const key = `${mode}|${gap}|${visible}`;
    if (key === this.orbKey) return;
    this.orbKey = key;
    const kind = modeOf(mode, ORB_ENTER);
    const look = visible === "shell" ? 2 : 1;
    const hidden = visible === "hidden" ? FIELD_HIDDEN : 0;
    this.ctx.orbs.forEach((site, k) => {
      const tag = `orb:${k}`;
      const at = this.rows().find((i) => this.table.tag[i] === tag);
      if (!kind) {
        if (at !== undefined) this.remove(at);
        return;
      }
      const radius = site.radius + gap;
      if (at === undefined) {
        const spec: FieldSpec = { x: site.x, y: site.y + site.centre, z: site.z, radius, owner: OWNER_WORLD, ...kind, flags: kind.flags | hidden | FIELD_FAR, pool: Infinity, takes: [0, 0, 0, 0, 0, 0], regen: 0, tag, look };
        const id = this.raise("engine", spec);
        if (typeof id === "string") this.ctx.log(`The field of orb ${site.name} could not be raised: ${id}`);
        return;
      }
      this.set(at, { rule: kind.rule, perm: kind.perm ?? "", flags: kind.flags | hidden | FIELD_FAR, look });
      if (this.table.r1[at] !== Math.fround(radius)) this.resize(at, radius, 0);
    });
  }

  // ---- The feed.

  /** The standing the session's body steps with, as last told it; one of no bits for a session not yet told. */
  standingOf(c: Client): FieldStanding {
    return this.toldOf(c).standing;
  }

  /** What a session's body standing apart (server/play.ts) passes: its own tribe's rows, whoever rides what it drives. */
  bodyStanding(c: Client): FieldStanding {
    const s = this.apartStanding, own = c.ent >= 0 ? this.ctx.world.ents.team[c.ent]! : 0;
    if (this.table.rows > 0) this.passBits(own, c.pid, own, NO_RIDERS, this.want);
    else this.want.fill(0);
    s.bits.set(this.want);
    s.was.set(this.want);
    s.since = 0;
    return s;
  }

  private toldOf(c: Client): Told {
    let told = this.told.get(c.conn);
    if (!told) {
      told = { version: -1, rev: new Uint32Array(FIELD_MOST), standing: new FieldStanding(), body: -2, ghost: false, ridden: "", team: -1, own: -1, perms: -1, alliances: -1, standingSent: true, rangeAt: 0, lookX: 0, lookZ: 0, bytes: 0 };
      this.told.set(c.conn, told);
    }
    return told;
  }

  /** The feed bytes a session has been sent. */
  toldBytes(c: Client): number {
    return this.toldOf(c).bytes;
  }

  /**
   * Tells a session the rows within its reach it has not been told as they stand, and its standing if it changed; and
   * tells it to forget a row it was told once that row is FIELD_KEEP_SLACK past its reach. Its reach is FIELD_TOLD_RANGE
   * round its body and, where an eye away leads the feeds, the square the eye looks at. One compare idle.
   */
  sync(c: Client): void {
    const t = this.table;
    const told = this.toldOf(c);
    const now = this.now;
    this.restand(c, told, now);
    // A body that jumped (a teleport, a respawn) is looked round at once, not at the next range look.
    if (now < told.rangeAt && t.rows > 0) {
      const ents = this.ctx.world.ents, e = c.drive >= 0 ? c.drive : c.ent;
      if (e >= 0 && (ents.x[e]! - told.lookX) ** 2 + (ents.z[e]! - told.lookZ) ** 2 > FIELD_JUMP * FIELD_JUMP) told.rangeAt = now;
    }
    if (told.version === t.version && told.standingSent && (now < told.rangeAt || t.rows === 0)) return;
    // A session's first look is told even when it holds no row, where a dry field makes it wait for the feed (welcome).
    const first = told.version === -1 && t.dry > 0;
    const w = this.w;
    w.reset();
    const ents = this.ctx.world.ents;
    const e = c.drive >= 0 ? c.drive : c.ent;
    const has = e >= 0;
    const bx = has ? ents.x[e]! : 0, bz = has ? ents.z[e]! : 0;
    const source = this.ctx.game.eyes.holder(c);
    const eye = source?.feeds ? this.ctx.game.eyes.feedAt(c) : null;
    // Half the side of the eye's square; one that names none takes a body's reach round it.
    const square = eye ? (source!.reach?.(c) ?? -1) : -1;
    const list = this.list;
    list.length = 0;
    // A change alone looks at the rows that changed; the range look, at every row.
    const look = now >= told.rangeAt;
    for (let i = 0; i < FIELD_MOST; i++) {
      const toldIt = told.rev[i] !== 0, changed = told.rev[i] !== t.rev[i];
      if (!changed && !look) continue;
      if (t.used[i] === 0) {
        if (toldIt) list.push(~i);
        continue;
      }
      if ((t.flags[i]! & FIELD_FAR) === 0) {
        // With neither a body nor an eye, it is told nothing new and keeps what it was told.
        let seen = toldIt;
        if (has || eye) {
          const r = t.r1[i]! + (toldIt ? FIELD_KEEP_SLACK : 0), reach = FIELD_TOLD_RANGE + r;
          const x = t.x[i]!, z = t.z[i]!;
          seen = has && (x - bx) * (x - bx) + (z - bz) * (z - bz) <= reach * reach;
          if (!seen && eye) {
            const dx = x - eye.x, dz = z - eye.z;
            seen = square >= 0 ? Math.abs(dx) <= square + r && Math.abs(dz) <= square + r : dx * dx + dz * dz <= reach * reach;
          }
        }
        if (!seen) {
          if (toldIt) list.push(~i);
          continue;
        }
      }
      if (changed) list.push(i);
    }
    told.version = t.version;
    told.rangeAt = now + RANGE_EVERY;
    if (look) {
      told.lookX = bx;
      told.lookZ = bz;
    }
    if (list.length === 0 && told.standingSent && !first) return;
    writeFieldsHead(w, now, list.length);
    for (const i of list) {
      if (i < 0) {
        writeFieldGone(w, ~i);
        told.rev[~i] = 0;
        continue;
      }
      writeFieldRow(w, t, i, now);
      told.rev[i] = t.rev[i]!;
    }
    writeStanding(w, told.standingSent ? null : told.standing, now);
    told.standingSent = true;
    told.bytes += w.bytes().length + 3;
    this.ctx.game.begin(S_FIELDS).blobOf(w);
    this.ctx.game.endOwn(c);
  }

  /** Works out which rows the session's body passes when what that rests on changed, and sets it from FIELD_LEAD on. */
  private restand(c: Client, told: Told, now: number): void {
    const t = this.table;
    const ents = this.ctx.world.ents;
    const e = c.drive >= 0 ? c.drive : c.ent;
    const own = c.ent >= 0 ? ents.team[c.ent]! : this.ctx.records.byPid.get(c.pid)?.team ?? 0;
    const team = e >= 0 ? ents.team[e]! : own;
    const perms = this.permRows > 0 ? this.ctx.permsVersion() : 0;
    // Whether its session may build in a safe field, which its ghost is told.
    const safeBuild = t.rows > 0 ? c.passwordCheats || c.rank >= RANK_ADMIN : told.standing.safeBuild;
    const ghost = e >= 0 && ents.mode[e] === MODE_GHOST;
    // A body come into the world (a login, a ghost ending) inside a shell it does not pass is set outside, where asked.
    if (t.rows > 0 && e >= 0 && !ghost && (told.body !== e || told.ghost) && c.drive < 0) this.eject(e, own);
    told.ghost = ghost;
    const riders = e >= 0 ? this.ctx.riders(c) : NO_RIDERS;
    // Who rides, and each one's tribe: a rider leaving its tribe changes what the body passes.
    let ridden = "";
    for (let k = 0; k < riders.length; k++) ridden += `${riders[k]}:${this.ctx.records.byPid.get(riders[k]!)?.team ?? 0},`;
    const alliances = this.ctx.world.trust.alliances.version;
    if (told.alliances === alliances && told.version === t.version && told.body === e && told.team === team && told.own === own && told.perms === perms && told.ridden === ridden && told.standing.safeBuild === safeBuild) return;
    if (told.standing.safeBuild !== safeBuild) {
      told.standing.safeBuild = safeBuild;
      told.standingSent = false;
    }
    told.alliances = alliances;
    [told.body, told.team, told.own, told.perms, told.ridden] = [e, team, own, perms, ridden];
    const want = this.want;
    // The body passes where it, its driver and every other rider all do.
    this.passBits(team, c.pid, own, riders, want);
    if (told.standing.same(want)) return;
    told.standing.set(want, now);
    told.standingSent = false;
  }

  /**
   * Into `out`, the rows a body of `team` passes now, driven by survivor `pid` of team `own` (0 for none) and carrying
   * `riders`: a row passes it only where each of them passes.
   */
  private passBits(team: number, pid: number, own: number, riders: readonly number[], out: Uint32Array): void {
    const t = this.table;
    out.fill(0);
    for (let i = 0; i < FIELD_MOST; i++) {
      if (t.used[i] === 0) continue;
      const rule = t.rule[i]!, owner = t.owner[i]!;
      let pass: boolean;
      if (rule === RULE_ALL) pass = true;
      else if (rule === RULE_NONE) pass = false;
      else if (rule === RULE_PERMISSION) {
        pass = (pid !== 0 || riders.length > 0) && (pid === 0 || this.ctx.has(pid, t.perm[i]!));
        for (let k = 0; k < riders.length && pass; k++) pass = this.ctx.has(riders[k]!, t.perm[i]!);
      } else {
        const { trust } = this.ctx.world;
        pass = owner > 0 && trust.mayUse(team, owner) && (pid === 0 || trust.mayUse(own, owner));
        for (let k = 0; k < riders.length && pass; k++) pass = trust.mayUse(this.ctx.records.byPid.get(riders[k]!)?.team ?? 0, owner);
      }
      if (pass) out[i >>> 5]! |= 1 << (i & 31);
    }
  }

  /** What a body nobody steers passes, of `team` and carrying `riders`, from now: for a car left to coast, a boat adrift. */
  riddenStanding(team: number, riders: readonly number[]): FieldStanding {
    const s = this.riddenScratch;
    this.passBits(team, 0, 0, riders, s.bits);
    s.was.set(s.bits);
    s.since = 0;
    return s;
  }

  /** Sets body `e` of team `team` outside each standing shell that ejects, holds it, and that it does not pass. */
  private eject(e: number, team: number): void {
    const t = this.table;
    const world = this.ctx.world;
    const ents = world.ents;
    const reg = world.reg;
    const kind = ents.kind[e]!;
    const r = reg.bodyRadius[kind]!, h = reg.bodyHeight[kind]!;
    const ids: number[] = [];
    t.at(ents.x[e]!, ents.y[e]! + h * 0.5, ents.z[e]!, this.now, ids);
    for (const i of ids) {
      const life = this.row(i);
      if (!life?.spec.eject || (t.flagsAt(i, this.now) & FIELD_BAR_IN) === 0 || !t.solid(i, this.now) || t.passes(i, team, this.now)) continue;
      const cx = t.x[i]!, cz = t.z[i]!;
      const R = t.radiusAt(i, this.now) + r + 0.5;
      const bx = ents.x[e]!, bz = ents.z[e]!;
      const base = Math.atan2(bx - cx, bz - cz);
      // Straight out from the middle first, then round it either way.
      for (let k = 0; k < 16; k++) {
        const a = base + (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 8);
        const x = cx + Math.sin(a) * R, z = cz + Math.cos(a) * R;
        if (x < r || z < r || x > world.hf.sizeX - r || z > world.hf.sizeZ - r) continue;
        const y = groundUnder(world.hf, x, z, r);
        if (!placeFree(world, x, y, z, r, h) || t.holds(x, y + h * 0.5, z, 0, this.now, team)) continue;
        ents.setPosition(e, x, y, z);
        ents.vx[e] = ents.vy[e] = ents.vz[e] = 0;
        world.history.discontinuity(e);
        break;
      }
    }
  }

  // ---- The save: every row, at the same place in the table.

  private serialize(): string {
    this.saved.dirty = false;
    const rows: SavedRow[] = [];
    const t = this.table;
    for (let i = 0; i < FIELD_MOST; i++) {
      const life = this.row(i);
      if (!life) continue;
      this.burn(i, this.now, life.burning);
      const spec = { ...life.spec, owner: t.owner[i]!, rule: FIELD_RULES[t.rule[i]!]!, flags: t.flags[i]!, look: t.look[i]!, pool: finite(t.most[i]!), takes: Array.from(t.takes.subarray(i * FIELD_TAKES, (i + 1) * FIELD_TAKES)), regen: t.regen[i]! };
      rows.push({
        i, module: life.module, spec, charge: life.charge, regenDelay: life.regenDelay, r: t.r1[i]!, state: t.state[i]!, pool: finite(this.poolNow(i)), most: finite(t.most[i]!), hurtAt: t.hurtAt[i]!,
        chargeTicks: t.state[i] === FIELD_CHARGING ? t.chargeTicks[i] : undefined,
        lifeIn: life.lifeAt > 0 ? life.lifeAt - this.now : 0, fuel: life.fuel ? this.ctx.world.reg.ids[life.fuel]! : "", perPiece: life.perPiece, piece: life.piece, burning: life.burning,
      });
    }
    return JSON.stringify({ rows });
  }

  /** Puts back the rows a save held, at once and in their places; rows for a device that is gone are dropped. */
  load(text: string | null, deviceLives: (id: number) => boolean): void {
    if (!text) return;
    let rows: SavedRow[];
    try {
      rows = (JSON.parse(text) as { rows: SavedRow[] }).rows ?? [];
    } catch {
      this.ctx.log("The saved fields could not be read, so the map has none.");
      return;
    }
    const t = this.table;
    const before = this.queue.length;
    for (const s of rows) {
      if (s.spec.device !== undefined && s.spec.device >= 0 && !deviceLives(s.spec.device)) continue;
      const spec: FieldSpec = { ...s.spec, radius: s.r, pool: s.most ?? Infinity, burn: undefined };
      const i = this.raise(s.module, spec, s.i, 0);
      if (typeof i === "string") {
        this.ctx.log(`A saved field was not put back: ${i}`);
        continue;
      }
      const life = this.life[i]!;
      life.charge = s.charge;
      life.regenDelay = s.regenDelay;
      t.state[i] = t.wasState[i] = s.state === FIELD_OFF ? FIELD_DOWN : s.state;
      t.changed();
      t.hurtAt[i] = s.hurtAt ?? 0;
      this.setPool(i, s.pool ?? Infinity, s.most ?? Infinity);
      life.lifeAt = s.lifeIn > 0 ? this.now + s.lifeIn : 0;
      t.chargeUntil[i] = s.state === FIELD_CHARGING ? life.lifeAt : 0;
      t.chargeTicks[i] = s.state === FIELD_CHARGING ? s.chargeTicks ?? Math.round(s.charge * TICK_RATE) : 0;
      if (s.fuel) {
        life.fuel = this.ctx.world.reg.index.get(s.fuel) ?? 0;
        life.perPiece = s.perPiece;
        life.piece = s.piece;
        life.burnAt = this.now;
        life.burning = s.burning && life.fuel !== 0;
      }
      life.spec = { ...s.spec, pool: s.most ?? Infinity };
      this.schedule(i);
    }
    // Nothing is raised by a restart: the handlers hear only what happens from now.
    this.queue.length = before;
    this.saved.dirty = false;
  }
}

function finite(v: number): number | null {
  return Number.isFinite(v) ? v : null;
}

function withoutNulls(patch: FieldPatch): Partial<FieldSpec> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) if (v !== null && v !== undefined) out[k] = v;
  return out as Partial<FieldSpec>;
}
