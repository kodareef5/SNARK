// Sword play's guard on the server (planning/workstreams/greatsword.md, second pass): what a raised guard stops and
// what it parries, a blow kept until its rider has seen it, and the events that tell clients of a block, a parry and a
// crescent thrown. The guard's own ticks and its stamina by the second are the shared step's (shared/sim/wield-late.ts).

import { CUE_STARTLE } from "../shared/anim/pose.ts";
import type { CreatureAttackDef, CreatureModeDef } from "../shared/content/defs.ts";
import { TAU } from "../shared/math/scalar.ts";
import { EVENT_CRESCENT, EVENT_GUARD, S_EVENT } from "../shared/net/protocol.ts";
import type { BitWriter } from "../shared/net/codec.ts";
import { STAMINA_UNITS } from "../shared/sim/character.ts";
import { actionsOf } from "../shared/sim/creature-actions.ts";
import { F_ALIVE, F_HELD, F_PLAYER, F_PROP } from "../shared/sim/entities.ts";
import { ACT_HOLD, ACT_NONE } from "../shared/sim/weapon.ts";
import { GUARD_BLOCKED, GUARD_BROKEN, GUARD_PARRIED, POWER_HEIGHT_SHIFT, POWER_STEP, RECOVER_THROWN } from "../shared/sim/wield.ts";
import type { Combat, Source } from "./combat.ts";
import { recover } from "./creature-combat.ts";
import type { Creatures } from "./creatures.ts";
import type { Client, GameServer } from "./game.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { ServerWorld } from "./world.ts";

type Point = readonly [number, number, number];

/** Metres from a block, a parry or a crescent's start within which clients are told of it. */
const TOLD = 120;
/** The most ticks a blow on a ridden guard is kept for its rider's lag. */
export const KEPT_MOST = 6;

/** A creature's blow that met a ridden wielder, kept until the tick its rider has seen it. */
interface Kept {
  due: number;
  by: EntityRecord;
  target: number;
  gen: number;
  attack: CreatureAttackDef;
  mode: CreatureModeDef | undefined;
  point: Point;
  zone: number;
  power: number;
  flown: boolean;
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

  constructor(ctx: GuardContext) {
    this.ctx = ctx;
  }

  /**
   * A creature's blow met `target`: a blade, a crescent (`flown`) or a tail. It lands now, unless a rider steers
   * `target` and its moves have a guard. Then it lands when that rider has seen it: their view's lag later, KEPT_MOST
   * ticks at most. The guard is judged as it is then, so a guard raised at the sight of the blow still stops it.
   */
  contact(by: EntityRecord, target: number, attack: CreatureAttackDef, mode: CreatureModeDef | undefined, point: Point, zone: number, power: number, flown: boolean): void {
    const { world, combat } = this.ctx, ents = world.ents;
    const rider = actionsOf(world.reg, ents.kind[target]!, ents.hold[target]!)?.wield?.guard ? this.riderOf(target) : null;
    const lag = rider ? Math.min(KEPT_MOST, Math.ceil(world.tick - combat.viewTick(rider))) : 0;
    if (lag <= 0) {
      this.land(by, target, attack, mode, point, zone, power, flown);
      return;
    }
    this.kept.push({ due: world.tick + lag, by, target, gen: ents.gen[target]!, attack, mode, point, zone, power, flown });
    this.stats.kept++;
  }

  /** Lands the kept blows that have come due, on what is still there to take them. */
  step(): void {
    const kept = this.kept, ents = this.ctx.world.ents, tick = this.ctx.world.tick;
    let left = 0;
    for (const k of kept) {
      if (k.due > tick) kept[left++] = k;
      else if (ents.gen[k.target] === k.gen && (ents.flags[k.target]! & F_ALIVE) !== 0) this.land(k.by, k.target, k.attack, k.mode, k.point, k.zone, k.power, k.flown);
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
   * points from it at (x, y, z). It is all of it unless `target` holds its guard up and the blow's source is inside
   * the guard's arc of its facing.
   *
   * - In the parry's ticks of a guard that has taken no blow yet, with the parry's wait over: none lands. The body
   *   whose blade, jaws or tail it was is thrown or stopped (`interrupt`); a crescent's thrower is not.
   * - Otherwise the guard's share lands, and a ridden guard pays stamina for each point stopped. Without that much
   *   stamina the blow lands whole and the guard is thrown.
   */
  judge(src: Source, target: number, full: number, x: number, y: number, z: number): number {
    const { world, records } = this.ctx, ents = world.ents;
    const m = ents.act[target] === ACT_HOLD ? actionsOf(world.reg, ents.kind[target]!, ents.hold[target]!)?.wield : undefined, guard = m?.guard;
    if (!m || !guard) return 1;
    const bearing = Math.round((Math.atan2(src.x - ents.x[target]!, src.z - ents.z[target]!) / TAU) * 65536);
    if (Math.abs(((bearing - ents.yaw[target]! + 32768) & 65535) - 32768) > (guard.arc / 360) * 65536) return 1;
    const by = (src.by && records.entOf.get(src.by.pid)) ?? -1, parry = guard.parry;
    const age = ents.actTicks[target]!, power = ents.creaturePower[target]!, took = (power >> POWER_HEIGHT_SHIFT) & 3;
    // The ticks it has been coming up: since it began, and before a blow began it again.
    const up = age + (took ? power & POWER_STEP : 0);
    if (parry && took === 0 && age < parry.ticks && ents.creaturePrimaryCooldown[target] === 0) {
      this.struck(target, GUARD_PARRIED, up);
      if (!this.flown && by >= 0) this.interrupt(by, m.recover[RECOVER_THROWN].ticks);
      this.stats.parried++;
      this.tell(GUARD_PARRIED, x, y, z, target, by);
      return 0;
    }
    // A tame's guard, which nobody steers, pays nothing, as its other moves pay nothing.
    const cost = this.riderOf(target) ? Math.round(full * (1 - guard.through) * guard.staminaPerDamage * STAMINA_UNITS) : 0;
    if (ents.stamina[target]! < cost) {
      ents.creaturePrimaryCooldown[target] = parry?.cooldown ?? 0;
      recover(world, target, RECOVER_THROWN);
      this.stats.broken++;
      this.tell(GUARD_BROKEN, x, y, z, target, by);
      return 1;
    }
    ents.stamina[target] = ents.stamina[target]! - cost;
    // A blow in the middle of its parry's clip leaves the guard playing that.
    if (!(took === GUARD_PARRIED && parry && age < parry.timing.frames)) this.struck(target, GUARD_BLOCKED, up);
    this.stats.blocked++;
    this.tell(GUARD_BLOCKED, x, y, z, target, by);
    return guard.through;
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

  /** Tells each session near (x, y, z) that guard `target` blocked or parried there, or was thrown: a GUARD_, and the body whose blow it was. */
  private tell(what: number, x: number, y: number, z: number, target: number, by: number): void {
    const ents = this.ctx.world.ents;
    tellNear(this.ctx.game, x, y, z, (w) => {
      w.u8(EVENT_GUARD);
      w.f32(x);
      w.f32(y);
      w.f32(z);
      w.bits(what, 2);
      w.u32(ents.handleOf(target));
      w.u32(by >= 0 ? ents.handleOf(by) : 0);
    });
  }
}

/** Sends one event, written by `write`, to each session within TOLD metres of (x, y, z). */
function tellNear(game: GameServer, x: number, y: number, z: number, write: (w: BitWriter) => void): void {
  for (const c of game.clients) {
    if (!c?.active || c.closed || c.ent < 0 || Math.hypot(c.body.x - x, c.body.y - y, c.body.z - z) > TOLD) continue;
    write(game.begin(S_EVENT));
    game.endOwn(c);
  }
}

/**
 * Tells each session near that creature `e` threw a crescent this tick: its middle, the tick, its facing (65536 to a
 * turn), the metres it flies, its thrower and the thrower's kind. A client flies it from that by
 * shared/sim/wield-late.ts. The thrower's own client is told too, and may know it already.
 */
export function tellCrescent(game: GameServer, world: ServerWorld, e: number, centre: Point, yaw: number, reach: number): void {
  const ents = world.ents;
  tellNear(game, centre[0], centre[1], centre[2], (w) => {
    w.u8(EVENT_CRESCENT);
    w.f32(centre[0]);
    w.f32(centre[1]);
    w.f32(centre[2]);
    w.u32(world.tick);
    w.u16(yaw);
    w.f32(reach);
    w.u32(ents.handleOf(e));
    w.u16(ents.kind[e]!);
  });
}
