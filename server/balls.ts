// A soul ball holds one creature or vehicle by its record. Its clocks stop until a survivor lets it out.

import { rebaseTicks } from "./persist/codec.ts";
import { TICK_RATE } from "../shared/coords.ts";
import { TAU } from "../shared/math/scalar.ts";
import { CUE_LAND } from "../shared/anim/pose.ts";
import { EVENT_BALL, OWN_KEPT, S_EVENT } from "../shared/net/protocol.ts";
import { BALL_RELEASE, BALL_SHUT, KEEP_REACH, LOOSE_REACH } from "../shared/sim/balls.ts";
import { MF_DOWN, MF_OUT, STAMINA_UNITS, stanceEye } from "../shared/sim/character.ts";
import { F_ALIVE, F_GROUNDED, F_PROP } from "../shared/sim/entities.ts";
import type { Inventory } from "../shared/sim/items.ts";
import { V_TORPOR } from "../shared/sim/vitals.ts";
import { groundUnder } from "../shared/world/collide.ts";
import { HIT_NONE, castWorld, lookDirection, rayHit } from "../shared/world/ray.ts";
import type { Breeding } from "./breeding.ts";
import type { Buffs } from "./buffs.ts";
import type { Carry } from "./carry.ts";
import type { Creatures } from "./creatures.ts";
import type { Containers } from "./containers.ts";
import type { DeviceView } from "./api/device.ts";
import type { Devices } from "./devices.ts";
import type { Death } from "./death.ts";
import type { Client, GameServer } from "./game.ts";
import type { Items } from "./items.ts";
import { freeAt, freePlace, reachBarredTo } from "./place.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { Riding } from "./riding.ts";
import { Signal } from "./signal.ts";
import { moved, saved } from "./saved.ts";
import type { Rules } from "./settings/rules.ts";
import type { Survival } from "./survival.ts";
import type { Taming } from "./taming.ts";
import type { Tribes } from "./tribes.ts";
import type { Hitches } from "./hitches.ts";
import type { Urban } from "./urban.ts";
import { vehicleBallAim, vehicleBallPlace, type VehicleRestFrame } from "./vehicle-ball-place.ts";
import type { VehicleClaims } from "./vehicle-claims.ts";
import type { VehicleService } from "./vehicle-service.ts";
import type { ServerWorld } from "./world.ts";


export { KEEP_REACH, LOOSE_REACH };
/** Metres from where the survivor looked that a loosed tame may be set, where its body does not fit there. */
const LOOSE_NEAR = 5;
/** Metres within which a session is told of a tame going into a ball or coming out, to see its flash and hear it. Chosen. */
const BALL_SEEN = 120;
/** Places in the entity store a loosed tame may not take: a dropped bag's, and a survivor's (server/death.ts). */
const STORE_RESERVE = 256;
/** Ticks after a loose that its tame lands, as the thrower's show finishes forming its body. */
export const BALL_LANDS = BALL_SHUT - 2 - BALL_RELEASE;

/** Why a ball did nothing, told to the survivor who clicked. */
const NOT_A_TAME = "Only your tribe's tamed creatures and vehicles go into a soul ball.";
const NOT_YOURS = "That creature is not your tribe's.";
const NOT_AWAKE = "It must be awake to go into a soul ball.";
const RIDDEN = "Nobody may be on it.";
const IN_ARMS = "Set it down first.";
const SICK = "It is ball sick, and cannot be kept again until that has passed.";
const NOTHING = "Look at one of your tribe's creatures or vehicles, close by.";
const NO_ROOM = "There is no room for it there.";
const NO_BODY = "The world has no room for another creature now.";
const NO_VEHICLE_BODY = "The world has no room for another vehicle now.";
const NO_BALL = "This vehicle cannot go into a soul ball.";
/** A vehicle cannot be knocked out as a tame is, so it is not let out sick: it waits for the chill to pass. */
const chilledCar = (seconds: number): string => `You are ball chilled: a vehicle comes out of its ball only once that has passed, in ${seconds} s.`;
const UNCLAIMED = "Drive it first so it belongs to your tribe.";
const OTHER_VEHICLE = "That vehicle is not your tribe's.";
const HOT = "This vehicle is still hot.";
const BUSY = "Someone is in the vehicle or using its door.";
const MOVING = "Stop the vehicle first.";
const HITCHED = "Unhitch the trailer first.";
const FREIGHT = "Finish the freight operation first.";
const SEATED = "Get out of your seat first.";
const CARGO = "What it carried lies in a bag where it stood.";
const NOT_A_BALL = "That is not a soul ball to do that with.";

/** OWN_KEPT follows the inventory slots and clears the last list when the final full ball leaves. */
export function sendKept(game: GameServer, records: Records, c: Client, box: number, inv: Inventory, told: boolean): boolean {
  const reg = game.world.reg;
  const slots: number[] = [];
  for (let s = 0; s < inv.cap; s++) if (inv.item[s] !== 0 && reg.ballEmpty[inv.item[s]!] !== 0 && records.byPid.get(inv.refOf(s))?.stored) slots.push(s);
  if (slots.length === 0 && !told) return false;
  // Each name can take 72 bytes. Send the empty first page too when the last ball leaves.
  const page = 192;
  for (let first = 0; first === 0 || first < slots.length; first += page) {
    const end = Math.min(first + page, slots.length);
    const w = game.beginOwn(OWN_KEPT);
    w.bits(box, 1);
    w.bool(first === 0);
    w.varint(end - first);
    for (let i = first; i < end; i++) {
      const s = slots[i]!, kept = records.byPid.get(inv.refOf(s))!;
      w.varint(s);
      w.u16(kept.kind);
      w.u16(kept.genome?.level ?? 1);
      w.string(kept.name);
    }
    game.endOwn(c);
  }
  return slots.length > 0;
}

export interface BallsContext {
  readonly world: ServerWorld;
  readonly game: GameServer;
  readonly records: Records;
  readonly items: Items;
  readonly rules: Rules;
  readonly creatures: Creatures;
  readonly survival: Survival;
  readonly buffs: Buffs;
  readonly taming: Taming;
  readonly breeding: Breeding;
  readonly tribes: Tribes;
  readonly riding: Riding;
  readonly carry: Carry;
  readonly death: Death;
  readonly containers: Containers;
  readonly claims: VehicleClaims;
  readonly urban: Urban;
  readonly vehicles: VehicleService;
  readonly hitches: Hitches;
  freight(pid: number): boolean;
  park(e: number, frame: VehicleRestFrame): void;
  /** The record takes its body's place and facing, and is parted from it (Persistence.detach, or the same without a save). */
  detach(rec: EntityRecord, e: number): void;
  /** The record is told its new body (Persistence.attach). */
  attach(rec: EntityRecord, e: number): void;
  /** Every hold on a body that is about to leave the world is let go: arms, jaws, a bola. */
  release(rec: EntityRecord, e: number): void;
  /** What a body's stats and load make of it is worked out again (the host's refreshBody). */
  refresh(rec: EntityRecord): void;
  log(text: string): void;
  notice(pid: number, text: string): void;
  /** Tells every survivor of `team` who is here. */
  tell(team: number, text: string): void;
}

export class Balls {
  /** Counters. */
  kept = 0;
  loosed = 0;
  lost = 0;
  sickened = 0;
  /** Things a load found that did not agree, and put right: a full ball that named no kept tame, or a kept tame no ball named. */
  mended = 0;
  private readonly ctx: BallsContext;
  /** Who plays as the driven body `e` (server/play.ts), in words, or null. */
  playedBy: ((e: number) => string | null) | null = null;
  /** Why `c` may not loose the tame of record `rec` as its throw stands (server/play.ts), or "". */
  looseCheck: ((c: Client, me: EntityRecord, rec: EntityRecord) => string) | null = null;
  /** A tame came out of the ball in `slot` of `me`'s hands, as body `e`. */
  readonly onLoosed = new Signal<[me: EntityRecord, rec: EntityRecord, e: number]>();
  /** The buffs of content: a survivor's wait after loosing, and a tame's sickness at being loosed within it. 0 where content has none. */
  private readonly chill: number;
  private readonly sick: number;
  private readonly dir = [0, 0, 0];
  /** Tames loosed whose landing is still to come: the record, its body, and the tick it lands. */
  private readonly landing: { pid: number; e: number; at: number }[] = [];
  /** Kept tames whose ball was missing from the save and whose tribe still needs room. */
  private readonly missingBall = new Set<number>();

  constructor(ctx: BallsContext) {
    this.ctx = ctx;
    const index = ctx.world.reg.index;
    this.chill = index.get("core:ball_chill") ?? 0;
    this.sick = index.get("core:ball_sick") ?? 0;
  }

  /** The grid supplies the fridge on placement and after loading a save. */
  bindFridge(devices: Devices): void {
    const off = "core:soul_vault_tek", lit = "core:soul_vault_tek_lit";
    if (!this.ctx.world.reg.index.has(off)) return;
    const sync = (d: DeviceView) => d.swap(d.powered ? lit : off);
    devices.define("soul-fridge", {
      kinds: [off, lit],
      actions: ["status"],
      on: {
        power: sync, resume: sync, placed: sync,
        used: d => d.powered ? "The fridge keeps soul balls fully charged." : "The fridge needs a nearby Tek Generator.",
      },
    });
  }

  /** Whether `item` is a soul ball, empty or full. */
  is(item: number): boolean {
    const reg = this.ctx.world.reg;
    return reg.ballFull[item] !== 0 || reg.ballEmpty[item] !== 0;
  }

  /** The strike of a click with the ball in `slot` of `me` in hand: an empty one keeps, a full one looses. */
  click(c: Client, me: EntityRecord, slot: number): void {
    const reg = this.ctx.world.reg;
    const item = this.ctx.items.inv(me).item[slot]!;
    if (c.ent < 0 || me.dead || me.out) return;
    if (reg.ballFull[item] !== 0) this.keep(c, me, slot);
    else if (reg.ballEmpty[item] !== 0) this.loose(c, me, slot);
  }

  /** An empty refusal admits the body to the ball. `driver` may keep the tame it plays itself (server/play.ts). */
  refusal(me: EntityRecord, e: number, slot: number, driver?: Client): string {
    const { world, records, tribes, riding, carry, buffs } = this.ctx;
    const ents = world.ents;
    const reg = world.reg;
    if (e < 0 || (ents.flags[e]! & (F_ALIVE | F_PROP)) !== F_ALIVE) return NOTHING;
    const rec = records.byPid.get(ents.pid[e]!);
    if (!rec || records.entOf.get(rec.pid) !== e || rec.dead) return NOT_A_TAME;
    const vehicle = reg.vehicle[rec.kind];
    if (vehicle) {
      const { claims, urban, vehicles, hitches } = this.ctx;
      if (vehicle.noBall) return NO_BALL;
      claims.settle(rec);
      if (rec.team === 0) return UNCLAIMED;
      if (!tribes.may(me, rec.team)) return OTHER_VEHICLE;
      if (this.sick && buffs.has(rec, this.sick)) return SICK;
      if (claims.hot(rec)) return HOT;
      if (urban.busy(e)) return BUSY;
      if (!vehicles.stopped(e)) return MOVING;
      if (hitches.tractorPid(rec.pid) || hitches.trailerPid(rec.pid)) return HITCHED;
      if (this.ctx.freight(rec.pid)) return FREIGHT;
      const actor = records.entOf.get(me.pid);
      if (actor !== undefined && ents.seat[actor] !== 0) return SEATED;
      return "";
    }
    if (rec.keyHash !== null || rec.egg !== null || reg.defs[rec.kind]?.type !== "species") return NOT_A_TAME;
    if (rec.team === 0) return NOT_A_TAME;
    if (!tribes.may(me, rec.team)) return NOT_YOURS;
    // The sickness knocks it out, and is the reason to give of the two.
    if (this.sick !== 0 && buffs.has(rec, this.sick)) return SICK;
    if (rec.out || rec.tame || (ents.mflags[e]! & MF_DOWN) !== 0) return NOT_AWAKE;
    if (riding.occupied(e)) return RIDDEN;
    if (rec.jobs.length) return "Finish crafting before storing it in a soul ball.";
    if (reg.ids[rec.kind] === "core:grayzer" || reg.ids[rec.saddle] === "core:saddle_bronto_platform") {
      for (const f of world.structs.frames.carried) if (f.carrier === rec.pid) return "Remove the deck before storing it in a soul ball.";
    }
    if (ents.driven[e] !== 0 && driver?.drive !== e) return this.playedBy?.(e) ?? RIDDEN;
    if (carry.held(e)) return IN_ARMS;
    return "";
  }

  /** Whether the next tame `me` looses would come out ball sick. */
  chilled(me: EntityRecord): boolean {
    return this.sickens() && this.ctx.buffs.has(me, this.chill);
  }

  /** Whether loosing a body chills the survivor, and loosing another while chilled sickens it, on this server. */
  private sickens(): boolean {
    const rules = this.ctx.rules;
    return this.chill !== 0 && this.sick !== 0 && this.chillSeconds() > 0 && (!rules.on("serverPVE") || rules.on("EnableCryoSicknessPVE"));
  }

  /** How long the chill lasts on this server (SoulBallChillSeconds); 0 is no chill. */
  private chillSeconds(): number {
    return this.ctx.rules.num("SoulBallChillSeconds");
  }

  /** The empty ball in `slot` of `me` takes in the tame `me` looks at. */
  private keep(c: Client, me: EntityRecord, slot: number): void {
    const why = this.keepIn(me, slot, this.ctx.containers.target(c, KEEP_REACH));
    if (why !== "") this.ctx.notice(me.pid, why);
  }

  /**
   * The empty ball in `slot` of `me` takes in the creature with body `e`, all within one tick: its body leaves the world,
   * its record stays with its time stood still, and the ball is a full one that stands for it. Returns why not, having
   * changed nothing, or "".
   */
  keepIn(me: EntityRecord, slot: number, e: number, driver?: Client, letGo?: () => void): string {
    const { world, records, items } = this.ctx;
    const reg = world.reg;
    const full = reg.ballFull[items.inv(me).item[slot]!] ?? 0;
    if (full === 0) return NOT_A_BALL;
    const why = this.refusal(me, e, slot, driver);
    if (why !== "") return why;
    const rec = records.byPid.get(world.ents.pid[e]!)!;
    // The ball is made full first: if it cannot be, nothing has changed.
    if (!items.turn(me, slot, full, rec.pid)) return NOT_A_BALL;
    letGo?.();
    if (this.stow(rec, e, this.handle(me))) this.ctx.notice(me.pid, CARGO);
    this.kept++;
    return "";
  }

  /** The caller keeps the record. A true result means its cargo dropped in a bag. */
  stow(rec: EntityRecord, e: number, by = 0): boolean {
    const { world, game, survival, breeding, death, containers } = this.ctx;
    const ents = world.ents;
    const body = ents.handleOf(e);
    const x = ents.x[e]!;
    const y = ents.y[e]!;
    const z = ents.z[e]!;
    this.ctx.release(rec, e);
    for (const other of game.clients) if (other?.active && other.open === rec.pid) containers.close(other);
    const cargo = death.dropAll(rec, x, y, z) !== null;
    // Its time stops here: every clock it has is as of this tick, and nothing of it is due while it is kept.
    const tick = Math.max(1, world.tick);
    rec.vitals?.rebase(tick);
    rec.vitalsDue = 0;
    const vehicle = world.reg.vehicle[rec.kind];
    if (!vehicle) {
      rec.mealDue = 0;
      rec.growDue = 0;
      breeding.kept(rec);
    }
    this.ctx.detach(rec, e);
    this.ctx.creatures.remove(e);
    survival.forget(rec.pid);
    if (!vehicle) rec.flying = false;
    rec.stored = tick;
    this.ctx.taming.limits.clearMark(rec);
    this.ctx.records.dirty.add(rec.pid);
    this.show(true, false, by, body, rec.kind, x, y, z);
    return cargo;
  }

  /** The full ball in `slot` of `me` lets its tame out where `me` looks. */
  private loose(c: Client, me: EntityRecord, slot: number): void {
    const world = this.ctx.world;
    const ents = world.ents;
    const reg = world.reg;
    const rec = this.ctx.records.byPid.get(this.ctx.items.inv(me).refOf(slot));
    const p = rec ? (reg.tamedMove[rec.kind] ?? reg.move[rec.kind]) : undefined;
    // On what the survivor looks at within LOOSE_REACH, or on the ground under the end of that reach.
    const e = c.ent;
    const ox = ents.x[e]!;
    const oy = ents.y[e]! + stanceEye(reg.move[ents.kind[e]!]!, ents.stance[e]!);
    const oz = ents.z[e]!;
    lookDirection(c.heldYaw, c.heldPitch, this.dir);
    const [dx, dy, dz] = this.dir as [number, number, number];
    const vehicle = rec && reg.vehicle[rec.kind];
    const barred = rec && !vehicle ? (this.looseCheck?.(c, me, rec) ?? "") : "";
    if (barred !== "") {
      this.ctx.notice(me.pid, barred);
      return;
    }
    if (vehicle) {
      const yaw = c.heldYaw & 0xffff;
      const at = vehicleBallAim(world, vehicle, ox, oy, oz, dx, dy, dz, yaw * TAU / 65536);
      const why = at ? this.looseAt(me, slot, at.x, at.y, at.z, yaw) : NO_ROOM;
      if (why) this.ctx.notice(me.pid, why);
      return;
    }
    const r = p ? p.radius : 0.5;
    const hit = castWorld(world, ox, oy, oz, dx, dy, dz, LOOSE_REACH);
    // Short of what the look meets by the body's radius, so it does not start inside a wall.
    const t = hit !== HIT_NONE ? Math.max(0, rayHit.t - r - 0.2) : LOOSE_REACH;
    const x = Math.min(world.hf.sizeX - r, Math.max(r, ox + dx * t));
    const z = Math.min(world.hf.sizeZ - r, Math.max(r, oz + dz * t));
    const ground = groundUnder(world.hf, x, z, r);
    // On a floor or a deck it looked down at, else on the ground under the place.
    const y = hit !== HIT_NONE && rayHit.ny > 0.5 && oy + dy * rayHit.t > ground ? oy + dy * rayHit.t : ground;
    const why = this.looseAt(me, slot, x, y, z, c.heldYaw & 0xffff);
    if (why !== "") this.ctx.notice(me.pid, why);
  }

  /**
   * The full ball in `slot` of `me` lets its tame out at the place nearest (x, y, z) that its body fits, within
   * LOOSE_NEAR of it, facing `yaw`: the same record has a body again, its clocks go on from where they stopped, it is of
   * `me`'s tribe, and the ball is an empty one. Returns why not, the ball and the tame as they were, or "". A ball that
   * names no kept tame becomes an empty one, and that is no refusal.
   */
  looseAt(me: EntityRecord, slot: number, x: number, y: number, z: number, yaw: number): string {
    const { world, records, items, taming, breeding, buffs, survival, creatures } = this.ctx;
    const ents = world.ents;
    const reg = world.reg;
    const inv = items.inv(me);
    const empty = reg.ballEmpty[inv.item[slot]!] ?? 0;
    if (empty === 0) return NOT_A_BALL;
    const rec = records.byPid.get(inv.refOf(slot));
    if (!rec || rec.stored === 0 || records.entOf.has(rec.pid)) {
      // It named nothing kept: it is an empty ball.
      inv.setRef(slot, 0);
      items.turn(me, slot, empty);
      this.mended++;
      return "";
    }
    // A vehicle is no tame: the tame limits do not count it.
    const vehicle = reg.vehicle[rec.kind];
    if (vehicle && this.sickens()) {
      const chill = me.buffs.find((b) => b.buff === this.chill);
      if (chill) return chilledCar(Math.max(1, Math.ceil(chill.until > 0 ? (chill.until - world.tick) / TICK_RATE : 0)));
    }
    if (!vehicle) {
      const limit = taming.full(me.team, rec);
      if (limit) return limit;
    }
    if (ents.room < STORE_RESERVE) return vehicle ? NO_VEHICLE_BODY : NO_BODY;
    const body = records.entOf.get(me.pid) ?? -1;
    if (vehicle && !this.ctx.urban.canRegister(rec.pid)) return NO_VEHICLE_BODY;
    const frame = vehicle ? vehicleBallPlace(world, body, vehicle, x, y, z, yaw * TAU / 65536) : null;
    if (vehicle && !frame) return NO_ROOM;
    if (!vehicle) {
      const p = reg.tamedMove[rec.kind] ?? reg.move[rec.kind];
      if (!p || !freePlace(world, x, y, z, p.radius, p.height, me.team, p.stepUp, p.slopeCos) || Math.hypot(freeAt.x - x, freeAt.z - z) > LOOSE_NEAR) return NO_ROOM;
      if (body >= 0 && reachBarredTo(world, body, ents.x[body]!, ents.y[body]! + 1, ents.z[body]!, freeAt.x, freeAt.y + p.height * 0.5, freeAt.z)) return NO_ROOM;
    }
    const at = frame ?? freeAt;
    // Its clocks go on from where they stopped.
    const tick = world.tick;
    const away = tick - rec.stored;
    const was = { x: rec.x, y: rec.y, z: rec.z, yaw: rec.yaw };
    rebaseTicks(rec, away);
    rec.stored = 0;
    rec.x = at.x;
    rec.y = at.y;
    rec.z = at.z;
    rec.yaw = yaw;
    // One with no vitals has never had a body: it was made kept (server/loadout/tame.ts).
    const unborn = !rec.vitals;
    const e = creatures.adopt(rec);
    if (e < 0) {
      // No body after all: it stays kept, as it was.
      rebaseTicks(rec, -away);
      rec.stored = tick - away;
      rec.x = was.x;
      rec.y = was.y;
      rec.z = was.z;
      rec.yaw = was.yaw;
      return vehicle ? NO_VEHICLE_BODY : NO_BODY;
    }
    this.ctx.attach(rec, e);
    if (frame) this.ctx.park(e, frame);
    world.history.appeared(e, tick);
    // The ball is empty again, and stands for nothing.
    inv.setRef(slot, 0);
    items.turn(me, slot, empty);
    // Whoever looses it has it, as ARK gives a released creature to its releaser.
    if (vehicle) this.ctx.claims.release(rec, me.team);
    else if (rec.team !== me.team) {
      taming.sentry?.end(rec);
      rec.team = me.team;
      rec.follow = 0;
      ents.setTeam(e, rec.team);
    }
    taming.limits.admitted(rec);
    buffs.restore(rec, false);
    if (!vehicle) {
      breeding.loosed(rec);
      taming.meal(rec);
    }
    this.ctx.refresh(rec);
    // Its first body comes out rested: a new body has 100 stamina whatever its most.
    if (!vehicle && unborn) ents.stamina[e] = ents.staminaMax[e]! * STAMINA_UNITS;
    this.loosed++;
    // A chilled survivor passes sickness to the next body released; a vehicle is never let out chilled (above).
    let sick = false;
    if (this.sickens()) {
      if (!vehicle && buffs.has(me, this.chill)) {
        buffs.give(rec, this.sick, me.pid);
        if (!vehicle) survival.add(rec, V_TORPOR, 1e9);
        this.sickened++;
        sick = true;
      }
      buffs.give(me, this.chill, me.pid, this.chillSeconds());
    }
    this.show(false, sick, this.handle(me), ents.handleOf(e), rec.kind, rec.x, rec.y, rec.z);
    if (!vehicle && !sick && world.anims[rec.kind]?.land) this.landing.push({ pid: rec.pid, e, at: tick + BALL_LANDS });
    if (!vehicle) this.onLoosed.emit(me, rec, e);
    return "";
  }

  /** Each tick: a loosed tame whose landing is due plays it, if its body is still there, awake and on the ground. */
  step(tick: number): void {
    const { world, records, creatures, buffs } = this.ctx;
    if (this.missingBall.size && tick % (60 * TICK_RATE) === 0) {
      for (const pid of this.missingBall) {
        const rec = records.byPid.get(pid);
        if (rec?.stored) {
          if (!this.recover(rec)) continue;
          buffs.restore(rec, false);
          this.ctx.breeding.loosed(rec);
          this.ctx.taming.meal(rec);
        }
        this.missingBall.delete(pid);
      }
    }
    const ents = world.ents;
    for (let i = this.landing.length - 1; i >= 0; i--) {
      const l = this.landing[i]!;
      if (tick < l.at) continue;
      this.landing.splice(i, 1);
      const rec = records.byPid.get(l.pid);
      if (!rec || rec.dead || records.entOf.get(l.pid) !== l.e || (ents.flags[l.e]! & (F_ALIVE | F_GROUNDED)) !== (F_ALIVE | F_GROUNDED)) continue;
      if ((ents.mflags[l.e]! & MF_OUT) !== 0 || rec.out || (this.sick !== 0 && buffs.has(rec, this.sick))) continue;
      if (world.anims[rec.kind]?.land) creatures.cue(l.e, CUE_LAND, false);
    }
  }

  /** The handle of `rec`'s body, 0 for none. */
  private handle(rec: EntityRecord): number {
    const e = this.ctx.records.entOf.get(rec.pid);
    return e === undefined ? 0 : this.ctx.world.ents.handleOf(e);
  }

  /**
   * Tells those within BALL_SEEN metres that the body `tame` of `kind` went into the ball `by` threw (`kept`) or came out of
   * one at (x, y, z), ball sick or not: EVENT_BALL.
   */
  private show(kept: boolean, sick: boolean, by: number, tame: number, kind: number, x: number, y: number, z: number): void {
    const { world, game } = this.ctx;
    const ents = world.ents;
    for (const other of game.clients) {
      if (!other?.active || other.closed) continue;
      const bx = other.ent >= 0 ? ents.x[other.ent]! : other.body.x;
      const bz = other.ent >= 0 ? ents.z[other.ent]! : other.body.z;
      if ((bx - x) * (bx - x) + (bz - z) * (bz - z) > BALL_SEEN * BALL_SEEN && !game.eyes.shows(other, x, y, z)) continue;
      const w = game.begin(S_EVENT);
      w.u8(EVENT_BALL);
      w.bool(kept);
      w.bool(sick);
      w.u32(by);
      w.u32(tame);
      w.u16(kind);
      w.f32(x);
      w.f32(y);
      w.f32(z);
      game.endOwn(other);
    }
  }

  /**
   * The item that stood for record `ref` is gone: spoiled at the end of its charge, burned, or lost with what held it. If
   * that record is a kept tame it is lost with its ball, and its tribe is told.
   */
  gone(ref: number): void {
    const { world, records, items, survival, buffs } = this.ctx;
    const rec = records.byPid.get(ref);
    if (!rec || rec.stored === 0) return;
    const def = world.reg.defs[rec.kind];
    const kind = def?.id.split(":").pop()?.replaceAll("_", " ");
    const what = rec.name || (def as { label?: string } | undefined)?.label || kind || "The creature";
    if (rec.inv) items.burnAll(rec);
    buffs.died(rec);
    survival.forget(rec.pid);
    const team = rec.team;
    records.delete(rec.pid);
    this.lost++;
    if (team !== 0) this.ctx.tell(team, `${what} was lost with the soul ball that held it.`);
  }

  /** Each full ball must name one kept record. An orphan returns where it was kept, a tame once it fits the limits. */
  resume(): void {
    const { world, records, items } = this.ctx;
    const reg = world.reg;
    const named = new Set<number>();
    for (const rec of [...records.byPid.values()]) {
      const inv = rec.inv;
      if (!inv) continue;
      for (let s = 0; s < inv.cap; s++) {
        const item = inv.item[s]!;
        if (item === 0 || reg.ballEmpty[item] === 0) continue;
        const ref = inv.refOf(s);
        const tame = ref !== 0 ? records.byPid.get(ref) : undefined;
        if (tame && tame.stored !== 0 && !records.entOf.has(ref) && !named.has(ref)) {
          named.add(ref);
          continue;
        }
        inv.setRef(s, 0);
        if (!items.turn(rec, s, reg.ballEmpty[item]!)) items.burn(rec, s, inv.count[s]!, true);
        this.mended++;
      }
    }
    for (const rec of [...records.byPid.values()]) {
      if (rec.stored === 0 || named.has(rec.pid)) continue;
      if (!this.recover(rec)) this.missingBall.add(rec.pid);
    }
  }

  /**
   * Brings back a kept record no ball names, where it was kept: a vehicle, or a tame once the tame limits allow it.
   * False while the limits or the room refuse it, to be asked again.
   */
  private recover(rec: EntityRecord): boolean {
    const { world, records, creatures, taming } = this.ctx;
    const reg = world.reg;
    const vehicle = reg.vehicle[rec.kind];
    if (!vehicle && taming.full(rec.team, rec)) return false;
    const live = records.entOf.get(rec.pid);
    const saved = rec.stored, away = Math.max(0, world.tick - saved);
    const before = { x: rec.x, y: rec.y, z: rec.z };
    let frame: VehicleRestFrame | null = null;
    if (vehicle) {
      if (live === undefined) frame = vehicleBallPlace(world, -1, vehicle, rec.x, rec.y, rec.z, rec.yaw * TAU / 65536, rec.team);
      if (!this.ctx.urban.canRegister(rec.pid) || (live === undefined && (!frame || world.ents.room === 0))) {
        this.ctx.log(`Kept vehicle ${rec.pid} has no room to return at (${rec.x}, ${rec.y}, ${rec.z}).`);
        return false;
      }
    }
    const p = reg.tamedMove[rec.kind] ?? reg.move[rec.kind];
    rebaseTicks(rec, away);
    rec.stored = 0;
    if (live !== undefined) {
      if (vehicle) this.ctx.attach(rec, live);
    } else if (vehicle || p) {
      const at = frame ?? (p && freePlace(world, rec.x, rec.y, rec.z, p.radius, p.height, rec.team, p.stepUp, p.slopeCos) ? freeAt : before);
      rec.x = at.x; rec.y = at.y; rec.z = at.z;
      const e = creatures.adopt(rec);
      if (e < 0) {
        rebaseTicks(rec, -away);
        Object.assign(rec, before);
        rec.stored = saved;
        this.ctx.log(`Kept body ${rec.pid} has no room to return.`);
        return false;
      }
      this.ctx.attach(rec, e);
      if (frame) this.ctx.park(e, frame);
      world.history.appeared(e, world.tick);
    }
    if (!vehicle) taming.limits.admitted(rec);
    records.dirty.add(rec.pid);
    this.mended++;
    return true;
  }
}

/** The tick a tame was kept (EntityRecord.stored). Only a kept one has it. */
saved({
  name: "stored",
  has: (rec) => rec.stored !== 0,
  write: (rec, w) => w.uint53(rec.stored),
  read(rec, r, from) {
    rec.stored = r.uint53();
    if (rec.stored === 0) from.refused = true;
  },
  // A kept tame stays as long kept by the new clock.
  rebase: (rec, delta) => void (rec.stored = moved(rec.stored, delta)),
});
