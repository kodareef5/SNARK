import { CUE_ROAR } from "../shared/anim/pose.ts";
import { TICK_RATE } from "../shared/coords.ts";
import { BTN_CROUCH, MF_DOWN, MF_OUT, MF_ROOTED, MODE_WALK } from "../shared/sim/character.ts";
import { F_ALIVE, F_AWAKE, F_GROUNDED, F_HELD } from "../shared/sim/entities.ts";
import { V_HEALTH } from "../shared/sim/vitals.ts";
import { ACT_NONE } from "../shared/sim/weapon.ts";
import { BodyGrid } from "./bodies.ts";
import type { Buffs } from "./buffs.ts";
import type { Combat } from "./combat.ts";
import type { Creatures } from "./creatures.ts";
import type { GameServer } from "./game.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { ServerWorld } from "./world.ts";

interface Context {
  world: ServerWorld;
  records: Records;
  creatures: Creatures;
  game: GameServer;
  combat: Combat;
  buffs: Buffs;
}

interface Hunter {
  e: number;
  rec: EntityRecord;
  level: number;
  leader: number;
  allies: number;
}

const RANGE = 20, AWAKE = F_ALIVE | F_AWAKE;
const rank = (a: Hunter, b: Hunter) => b.level - a.level || a.rec.pid - b.rec.pid;

/** A pack shares one hunt. Each adult can support only one leader, even where two packs meet. */
export class AllosaurPacks {
  private readonly ctx: Context;
  private readonly kind: Uint8Array;
  private readonly gashed: number;
  private grid?: BodyGrid;
  private readonly hunters = new Map<number, Hunter>();
  private readonly order: Hunter[] = [];
  private readonly nextCall = new WeakMap<EntityRecord, number>();

  constructor(ctx: Context) {
    this.ctx = ctx;
    const { world, game } = ctx;
    this.kind = Uint8Array.from(world.reg.combat, c => c?.pack ? 1 : 0);
    this.gashed = world.reg.index.get("core:gashed") ?? -1;
    game.players.onMountInput.on((e, rider) => {
      if (this.kind[world.ents.kind[e]!] && (rider.pressed & BTN_CROUCH)) this.call(e);
    });
  }

  private ready(e: number): boolean {
    const { ents } = this.ctx.world;
    return !!this.kind[ents.kind[e]!] && !ents.grown[e] && (ents.flags[e]! & (AWAKE | F_HELD)) === AWAKE &&
      !(ents.mflags[e]! & (MF_DOWN | MF_OUT)) && !ents.seat[e];
  }

  leads(rec: EntityRecord): boolean {
    if (!this.kind[rec.kind] || rec.out || rec.dead) return false;
    const e = this.ctx.records.entOf.get(rec.pid);
    return e !== undefined && this.ctx.world.ents.creatureMode[e] === 1 && this.ready(e);
  }

  private allies(rec: EntityRecord): number {
    if (!this.kind[rec.kind] || rec.out || rec.dead) return 0;
    const e = this.ctx.records.entOf.get(rec.pid);
    return e !== undefined && this.ready(e) ? this.hunters.get(e)?.allies ?? 0 : 0;
  }

  dealt(rec: EntityRecord): number {
    const id = this.ctx.world.reg.ids[rec.kind];
    if (id === "core:hyaenodon") return (1 + .1 * this.allies(rec)) * (this.leads(rec) ? 1.25 : 1);
    if (id === "core:kentrosaurus") return 1 + .05 * this.allies(rec);
    return this.leads(rec) ? 1.5 : 1;
  }

  taken(rec: EntityRecord): number {
    const id = this.ctx.world.reg.ids[rec.kind];
    if (id === "core:hyaenodon") return (1 - .055 * this.allies(rec)) * (this.leads(rec) ? .875 : 1);
    return id !== "core:kentrosaurus" && this.leads(rec) ? .75 : 1;
  }

  gash(by: EntityRecord, victim: EntityRecord, leaderOnly = true): void {
    const { world, buffs, combat } = this.ctx, def = world.reg.defs[victim.kind];
    if (!victim.vitals || victim.out || victim.dead || def?.type !== "species" || def.boss || def.still ||
      (def.class !== "creature" && def.class !== "survivor") || (leaderOnly && !this.leads(by)) || !combat.creatureHostile(by, victim) ||
      buffs.has(victim, this.gashed)) return;
    const wound = world.reg.defs[this.gashed];
    if (wound?.type !== "buff" || !wound.seconds) return;
    const bleed = .05 * victim.vitals.max[V_HEALTH]! / 1e6 / wound.seconds;
    buffs.give(victim, this.gashed, by.pid, wound.seconds, 0, -bleed);
  }

  private call(e: number): void {
    const { creatures, world } = this.ctx, { ents, tick } = world;
    const alpha = this.hunters.get(e);
    if (!alpha || !this.leads(alpha.rec) || !alpha.rec.team || !(ents.flags[e]! & F_GROUNDED) ||
      (ents.mflags[e]! & MF_ROOTED) || ents.mode[e] !== MODE_WALK || ents.act[e] !== ACT_NONE ||
      tick < (this.nextCall.get(alpha.rec) ?? 0)) return;
    this.nextCall.set(alpha.rec, tick + 5 * TICK_RATE);
    for (const { e: other, leader, rec } of this.order) {
      if (leader === e && rec.team === alpha.rec.team && ents.pid[other] === rec.pid && this.ready(other) &&
        ents.act[other] === ACT_NONE && (other === e || !ents.driven[other])) creatures.cue(other, CUE_ROAR, false);
    }
  }

  step(): void {
    const { world, records, creatures } = this.ctx, { tick, ents } = world;
    if (tick % (TICK_RATE / 2)) return;
    const { order, hunters } = this;
    this.grid?.clear();
    order.length = 0;
    for (const [e, hunter] of hunters) {
      if (ents.pid[e] !== hunter.rec.pid || !this.ready(e) || hunter.rec.out || hunter.rec.dead) {
        if (ents.pid[e] === hunter.rec.pid && !hunter.rec.dead) this.role(e, -1);
        hunters.delete(e);
      }
    }
    for (let i = 0; i < creatures.awakeCount; i++) {
      const e = creatures.awake[i]!;
      if (!this.ready(e)) continue;
      let hunter = hunters.get(e);
      if (!hunter) {
        const rec = records.byPid.get(ents.pid[e]!);
        if (!rec?.genome || rec.dead || rec.out) continue;
        hunters.set(e, hunter = { e, rec, level: 0, leader: -1, allies: 0 });
      }
      hunter.level = hunter.rec.genome!.level;
      hunter.leader = -1;
      hunter.allies = 0;
      order.push(hunter);
      this.grid ??= new BodyGrid(world.dims);
      this.grid.add(e, ents.x[e]!, ents.z[e]!);
    }
    if (order.length >= 2) {
      order.sort(rank);
      for (const hunter of order) if (hunter.leader < 0) this.recruit(hunter);
    }
    for (const { e, leader } of order) this.role(e, leader);
  }

  private role(e: number, leader: number): void {
    const { world, creatures } = this.ctx, { ents } = world;
    // The rider predicts with this mode and everyone else sees it in the same pose's hold.
    const mode = leader < 0 ? 0 : leader === e ? 1 : 2;
    if (ents.creatureMode[e] !== mode) {
      ents.creatureMode[e] = mode;
      ents.hold[e] = mode << 1;
      ents.pose(e, world.tick);
    }
    const follow = mode === 2 ? leader : -1;
    if (!ents.team[e] && !ents.grown[e] && creatures.mind.leader[e] !== follow) creatures.mind.follow(e, follow);
  }

  private recruit(alpha: Hunter): void {
    const { world, creatures } = this.ctx, { ents } = world;
    const e = alpha.e, x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!, grid = this.grid!;
    const n = grid.near(x, z, RANGE);
    const id = world.reg.ids[alpha.rec.kind];
    if (id === "core:hyaenodon" || id === "core:kentrosaurus") {
      const pack = [alpha], limit = id === "core:hyaenodon" ? 7 : 5;
      for (let i = 0; i < n; i++) {
        const other = grid.found[i]!, mate = this.hunters.get(other)!;
        if (other === e || mate.leader >= 0 || mate.rec.kind !== alpha.rec.kind || mate.rec.team !== alpha.rec.team || rank(alpha, mate) > 0) continue;
        if ((x - ents.x[other]!) ** 2 + (y - ents.y[other]!) ** 2 + (z - ents.z[other]!) ** 2 <= RANGE * RANGE) pack.push(mate);
      }
      if (pack.length < 2) return;
      pack.sort(rank);
      pack.length = Math.min(limit, pack.length);
      const prey = pack.find(h => creatures.mind.targetOf(h.e) >= 0);
      for (const h of pack) {
        h.allies = pack.length - 1;
        h.leader = e;
        if (prey && !alpha.rec.team && creatures.mind.targetOf(h.e) < 0) creatures.mind.defend(h.e, creatures.mind.targetOf(prey.e));
      }
      return;
    }
    let a: Hunter | undefined, b: Hunter | undefined, da = Infinity, db = Infinity;
    for (let i = 0; i < n; i++) {
      const other = grid.found[i]!, mate = this.hunters.get(other)!;
      if (other === e || alpha.rec.kind !== mate.rec.kind || mate.leader >= 0 || alpha.rec.team !== mate.rec.team || rank(alpha, mate) > 0) continue;
      const d = (x - ents.x[other]!) ** 2 + (y - ents.y[other]!) ** 2 + (z - ents.z[other]!) ** 2;
      if (d > RANGE * RANGE) continue;
      if (d < da || (d === da && mate.rec.pid < a!.rec.pid)) {
        b = a; db = da;
        a = mate; da = d;
      } else if (d < db || (d === db && mate.rec.pid < b!.rec.pid)) {
        b = mate; db = d;
      }
    }
    if (!a || !b) return;
    alpha.leader = a.leader = b.leader = e;
    if (alpha.rec.team) return;
    const mind = creatures.mind;
    const first = mind.targetOf(e), left = mind.targetOf(a.e);
    const prey = first >= 0 ? first : left >= 0 ? left : mind.targetOf(b.e);
    if (prey < 0) return;
    for (const hunter of [e, a.e, b.e]) if (mind.targetOf(hunter) !== prey) mind.defend(hunter, prey);
  }
}
