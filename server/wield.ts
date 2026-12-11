// Sword play's guard on the server (planning/workstreams/greatsword.md): what a raised guard stops and what it parries,
// a blow kept until its rider has seen it, and the events that tell clients of a block, a parry and a crescent thrown. The guard's own ticks and its stamina by the second are the shared step's (shared/sim/wield-late.ts).

import { CUE_STARTLE } from "../shared/anim/pose.ts";
import type { CreatureAttackDef, CreatureModeDef } from "../shared/content/defs.ts";
import { TAU } from "../shared/math/scalar.ts";
import { EVENT_CRESCENT, EVENT_FELL, EVENT_GUARD, S_EVENT } from "../shared/net/protocol.ts";
import { STAMINA_UNITS } from "../shared/sim/character.ts";
import { actionsOf } from "../shared/sim/creature-actions.ts";
import { F_ALIVE, F_HELD, F_PLAYER, F_PROP } from "../shared/sim/entities.ts";
import { ACT_HOLD, ACT_NONE } from "../shared/sim/weapon.ts";
import { GUARD_BLOCKED, GUARD_BROKEN, GUARD_PARRIED, LOWER_GUARD, POWER_HEIGHT_SHIFT, POWER_STEP, RECOVER_THROWN } from "../shared/sim/wield.ts";
import type { Combat, Source } from "./combat.ts";
import { recover } from "./creature-combat.ts";
import type { Creatures } from "./creatures.ts";
import type { Client, GameServer } from "./game.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { ServerWorld } from "./world.ts";

type Point = readonly [number, number, number];

/** Metres from a block, a parry, a crescent's start or a tree's cutter within which clients are told of it. */
const TOLD = 120;
/** The most ticks a blow on a ridden guard is kept for its rider's lag. */
export const KEPT_MOST = 6;
/** Ticks within which one body's blows on one guard are told once: a blade meets a guard and its rider a tick or two apart. */
export const TOLD_ONCE = 6;

/** A blow that met a ridden wielder, kept until the tick its rider has seen it, and what lands it then. */
interface Kept {
  due: number;
  target: number;
  gen: number;
  land: () => void;
}

export interface GuardContext {
  world: ServerWorld;
  game: GameServer;
  records: Records;
  combat: Combat;
  creatures: Creatures;
}

export class Guards {
  /** Blows a guard stopped its share of, blows parried, guards thrown for want of stamina, and blows kept for a rider's lag. */
  readonly stats = { blocked: 0, parried: 0, broken: 0, kept: 0 };
  private readonly ctx: GuardContext;
  private readonly kept: Kept[] = [];
  /** The blow being landed is a crescent's: a parry of it does not reach its thrower. */
  private flown = false;
  /** The last event told, so one blow is not told twice. */
  private readonly last = { tick: -TOLD_ONCE, what: 0, target: -1, by: -1 };

  constructor(ctx: GuardContext) {
    this.ctx = ctx;
  }

  /**
   * A creature's blow met `target`: a blade, a crescent (`flown`) or a tail. It lands now, unless a rider steers
   * `target`, or the creature it sits on, and that one's moves have a guard. Then it lands when that rider has seen it:
   * their view's lag later, KEPT_MOST ticks at most. The guard is judged as it is then, so a guard raised at the sight
   * of the blow still stops it.
   */
  contact(by: EntityRecord, target: number, attack: CreatureAttackDef, mode: CreatureModeDef | undefined, point: Point, zone: number, power: number, flown: boolean): void {
    const land = (): void => this.land(by, target, attack, mode, point, zone, power, flown);
    if (!this.keeps(target, land)) land();
  }

  /**
   * Keeps a blow on `target`, which `land` lands, until a rider who steers `target`, or the creature it sits on, has
   * seen it, where that one's moves have a guard: their view's lag later, KEPT_MOST ticks at most. False where it is
   * not kept, for its caller to land it now. A hand's blow and a bite come here from Combat, a creature's from `contact`.
   */
  keeps(target: number, land: () => void): boolean {
    const { world, combat } = this.ctx, ents = world.ents, g = this.before(target);
    const rider = actionsOf(world.reg, ents.kind[g]!, ents.hold[g]!)?.wield?.guard ? this.riderOf(g) : null;
    const lag = rider ? Math.min(KEPT_MOST, Math.ceil(world.tick - combat.viewTick(rider))) : 0;
    if (lag <= 0) return false;
    this.kept.push({ due: world.tick + lag, target, gen: ents.gen[target]!, land });
    this.stats.kept++;
    return true;
  }

  /** Lands the kept blows that have come due, on what is still there to take them. */
  step(): void {
    const kept = this.kept, ents = this.ctx.world.ents, tick = this.ctx.world.tick;
    let left = 0;
    for (const k of kept) {
      if (k.due > tick) kept[left++] = k;
      else if (ents.gen[k.target] === k.gen && (ents.flags[k.target]! & F_ALIVE) !== 0) k.land();
    }
    kept.length = left;
  }

  private land(by: EntityRecord, target: number, attack: CreatureAttackDef, mode: CreatureModeDef | undefined, point: Point, zone: number, power: number, flown: boolean): void {
    this.flown = flown;
    this.ctx.combat.creatureContact(by, target, attack, mode, point, zone, power);
    this.flown = false;
  }

  /**
   * Combat.land's guard: the share that lands of a hand's or a creature's blow on `target`, which would take `full`
   * points from it at (x, y, z). It is all of it unless the body before `target`, itself or the creature it sits on,
   * holds its guard up and the blow's source is inside the guard's arc of that body's facing.
   *
   * - In the parry's ticks of a guard that has taken no blow yet, with the parry's wait over: none lands. The body
   *   whose blade, jaws or tail it was is thrown or stopped (`interrupt`); a crescent's thrower is not.
   * - While the parry's clip plays: none lands, and nothing more comes of it.
   * - Otherwise the guard's share lands, and a ridden guard pays stamina for each point stopped of a blow on itself.
   *   Without that much stamina the blow lands whole and the guard is thrown.
   */
  judge(src: Source, target: number, full: number, x: number, y: number, z: number): number {
    const { world, records } = this.ctx, ents = world.ents, g = this.before(target);
    const m = ents.act[g] === ACT_HOLD ? actionsOf(world.reg, ents.kind[g]!, ents.hold[g]!)?.wield : undefined, guard = m?.guard;
    if (!m || !guard) return 1;
    const bearing = Math.round((Math.atan2(src.x - ents.x[g]!, src.z - ents.z[g]!) / TAU) * 65536);
    if (Math.abs(((bearing - ents.yaw[g]! + 32768) & 65535) - 32768) > (guard.arc / 360) * 65536) return 1;
    const by = (src.by && records.entOf.get(src.by.pid)) ?? -1, parry = guard.parry;
    const age = ents.actTicks[g]!, power = ents.creaturePower[g]!, took = (power >> POWER_HEIGHT_SHIFT) & 3;
    // The ticks it has been coming up: since it began, and before a blow began it again.
    const up = age + (took ? power & POWER_STEP : 0);
    if (parry && took === 0 && age < parry.ticks && ents.creaturePrimaryCooldown[g] === 0) {
      this.struck(g, GUARD_PARRIED, up);
      if (!this.flown && by >= 0) this.interrupt(by, m.recover[RECOVER_THROWN].ticks);
      this.stats.parried++;
      this.tell(GUARD_PARRIED, x, y, z, g, by);
      return 0;
    }
    if (parry && took === GUARD_PARRIED && age < parry.timing.frames) return 0;
    // It pays for the points it stops of a blow on itself: none for its rider's. A tame's guard, which nobody steers,
    // pays nothing, as its other moves pay nothing.
    const cost = g === target && this.riderOf(g) ? Math.round(full * (1 - guard.through) * guard.staminaPerDamage * STAMINA_UNITS) : 0;
    if (ents.stamina[g]! < cost) {
      ents.creaturePrimaryCooldown[g] = parry?.cooldown ?? 0;
      recover(world, g, RECOVER_THROWN);
      // The throw says it is a guard's, for whoever words it.
      ents.creaturePower[g] = RECOVER_THROWN | (LOWER_GUARD << POWER_HEIGHT_SHIFT);
      ents.pose(g, world.tick);
      this.stats.broken++;
      this.tell(GUARD_BROKEN, x, y, z, g, by);
      return 1;
    }
    ents.stamina[g] = ents.stamina[g]! - cost;
    this.struck(g, GUARD_BLOCKED, up);
    this.stats.blocked++;
    this.tell(GUARD_BLOCKED, x, y, z, g, by);
    return guard.through;
  }

  /** The body whose guard stands before `e`: the creature `e` sits on, or `e` itself. */
  private before(e: number): number {
    const ents = this.ctx.world.ents, host = ents.seat[e]! - 1;
    return host >= 0 && ents.gen[host] === ents.seatGen[e] && !this.ctx.world.reg.vehicle[ents.kind[host]!] ? host : e;
  }

  /**
   * Marks `target`'s guard as having taken a blow, `what` a GUARD_, and begins its ticks again, so its pose plays from
   * this tick. Its step keeps the ticks it had been coming up, `up`, for the pose to go on from there.
   */
  private struck(target: number, what: number, up: number): void {
    const world = this.ctx.world, ents = world.ents;
    ents.actTicks[target] = 0;
    ents.creaturePower[target] = (what << POWER_HEIGHT_SHIFT) | Math.min(POWER_STEP, up);
    ents.pose(target, world.tick);
  }

  /**
   * What a parry does to body `e`, whose blow it was. A wielder with moves is thrown. Any other creature that nobody
   * steers is stopped and stands startled for `ticks`, as a roar leaves it.
   */
  private interrupt(e: number, ticks: number): void {
    const { world, creatures } = this.ctx, ents = world.ents;
    if (actionsOf(world.reg, ents.kind[e]!, ents.hold[e]!)?.wield) {
      recover(world, e, RECOVER_THROWN);
      return;
    }
    if ((ents.flags[e]! & (F_ALIVE | F_PLAYER | F_PROP | F_HELD)) !== F_ALIVE || ents.driven[e] !== 0 || world.reg.vehicle[ents.kind[e]!]) return;
    creatures.mind.stay(e, world.tick + ticks);
    ents.act[e] = ACT_NONE;
    ents.actTicks[e] = 0;
    ents.pose(e, world.tick);
    creatures.cue(e, CUE_STARTLE, false);
  }

  /** The session that steers creature `e`, or null. */
  private riderOf(e: number): Client | null {
    const ents = this.ctx.world.ents;
    if (ents.driven[e] === 0) return null;
    for (const c of this.ctx.game.clients) if (c?.active && !c.closed && c.drive === e && c.driveGen === ents.gen[e]) return c;
    return null;
  }

  /**
   * Tells each session near (x, y, z) that guard `target` blocked or parried there, or was thrown: a GUARD_, and the
   * body whose blow it was. A blow that meets a guard and its rider is told once.
   */
  private tell(what: number, x: number, y: number, z: number, target: number, by: number): void {
    const ents = this.ctx.world.ents, tick = this.ctx.world.tick, last = this.last;
    if (tick - last.tick < TOLD_ONCE && last.what === what && last.target === target && last.by === by) return;
    last.tick = tick;
    last.what = what;
    last.target = target;
    last.by = by;
    tellNear(this.ctx.game, EVENT_GUARD, x, y, z, ents.handleOf(target), by >= 0 ? ents.handleOf(by) : 0, 0, what, 0);
  }
}

/**
 * Sends one of sword play's events to each session within TOLD metres of (x, y, z): the point, then its two u32, its f32
 * and its two u16, which EVENT_CRESCENT in shared/net/protocol.ts names for each kind.
 */
function tellNear(game: GameServer, kind: number, x: number, y: number, z: number, a: number, b: number, c: number, d: number, e: number): void {
  for (const s of game.clients) {
    if (!s?.active || s.closed || s.ent < 0 || Math.hypot(s.body.x - x, s.body.y - y, s.body.z - z) > TOLD) continue;
    const w = game.begin(S_EVENT);
    w.u8(kind);
    w.f32(x);
    w.f32(y);
    w.f32(z);
    w.u32(a);
    w.u32(b);
    w.f32(c);
    w.u16(d);
    w.u16(e);
    game.endOwn(s);
  }
}

/**
 * Tells each session near that creature `e` threw a crescent this tick: its middle, the tick, its thrower, the metres
 * it flies, its facing (65536 to a turn) and the thrower's kind. A client flies it from that by
 * shared/sim/wield-late.ts. The thrower's own client is told too, and may know it already.
 */
export function tellCrescent(game: GameServer, world: ServerWorld, e: number, centre: Point, yaw: number, reach: number): void {
  tellNear(game, EVENT_CRESCENT, centre[0], centre[1], centre[2], world.tick, world.ents.handleOf(e), reach, yaw, world.ents.kind[e]!);
}

/** Tells each session within TOLD metres of creature `e` that it felled `n` trees this tick (EVENT_FELL). `trees` holds a ref and a push for each. */
export function tellFell(game: GameServer, world: ServerWorld, e: number, trees: ArrayLike<number>, n: number): void {
  const ents = world.ents, x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!, cutter = ents.handleOf(e);
  for (const s of game.clients) {
    if (!s?.active || s.closed || s.ent < 0 || Math.hypot(s.body.x - x, s.body.y - y, s.body.z - z) > TOLD) continue;
    const w = game.begin(S_EVENT);
    w.u8(EVENT_FELL);
    w.u32(world.tick);
    w.u32(cutter);
    w.u8(n);
    for (let k = 0; k < n; k++) {
      const ref = trees[k * 2]!;
      w.u16(Math.floor(ref / 65536));
      w.u8(ref & 255);
      w.u8(trees[k * 2 + 1]!);
    }
    game.endOwn(s);
  }
}
