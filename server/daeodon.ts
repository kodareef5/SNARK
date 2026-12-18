import { CHUNK_SIZE, TICK_RATE } from "../shared/coords.ts";
import { EVENT_HEAL, HEAL_TARGETS, S_EVENT, TEXT_NOTICE } from "../shared/net/protocol.ts";
import { F_ALIVE, F_AWAKE, F_HELD, F_PLAYER, F_PROP } from "../shared/sim/entities.ts";
import { V_FOOD, V_HEALTH } from "../shared/sim/vitals.ts";
import type { Client, GameServer } from "./game.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { Rules } from "./settings/rules.ts";
import type { Survival } from "./survival.ts";
import type { Taming } from "./taming.ts";
import type { ServerWorld } from "./world.ts";

interface HealingContext {
  world: ServerWorld;
  records: Records;
  rules: Rules;
  game: GameServer;
  survival: Survival;
  taming: Taming;
  visible(c: Client, e: number): boolean;
}

interface Patient {
  e: number;
  rec: EntityRecord;
  healthShare: number;
  microHP: number;
}

export class DaeodonHealing {
  private readonly ctx: HealingContext;
  private readonly active = new Map<number, { team: number; due: number }>();
  private readonly nextHeal = new WeakMap<EntityRecord, number>();
  private readonly shown = new Uint32Array(HEAL_TARGETS);

  constructor(ctx: HealingContext) {
    this.ctx = ctx;
    ctx.game.players.onMountSecondary.on((e, c) => this.toggle(e, c));
  }

  private toggle(e: number, c: Client): void {
    const { world, game, records } = this.ctx, { ents, reg } = world;
    if (reg.ids[ents.kind[e]!] !== "core:daeodon" || !ents.driven[e]) return;
    const handle = ents.handleOf(e), rec = records.byPid.get(ents.pid[e]!);
    if (!rec?.team || rec.dead || rec.out) return;
    if (this.active.delete(handle)) {
      game.sendText(c, TEXT_NOTICE, "Healing stopped.");
      return;
    }
    const stopped = this.pulse(e, rec, true);
    if (stopped) game.sendText(c, TEXT_NOTICE, stopped);
    else this.active.set(handle, { team: rec.team, due: world.tick + TICK_RATE });
  }

  step(): void {
    if (!this.active.size) return;
    const { world, records, game } = this.ctx, { tick, ents } = world;
    for (const [handle, state] of this.active) {
      if (tick < state.due) continue;
      const e = ents.resolve(handle), rec = e < 0 ? undefined : records.byPid.get(ents.pid[e]!);
      if (!rec || rec.dead || rec.out || rec.team !== state.team || (ents.flags[e]! & (F_AWAKE | F_HELD)) !== F_AWAKE) {
        this.active.delete(handle);
        continue;
      }
      const stopped = this.pulse(e, rec, false);
      if (!stopped) state.due = tick + TICK_RATE;
      else {
        this.active.delete(handle);
        for (const c of game.clients) if (c?.active && !c.closed && c.drive === e && c.driveGen === ents.gen[e]) game.sendText(c, TEXT_NOTICE, stopped);
      }
    }
  }

  private patients(healer: number, team: number, radius: number, fraction: number): Patient[] {
    const { world, records, rules } = this.ctx, { ents, dims, reg, tick } = world;
    const x = ents.x[healer]!, y = ents.y[healer]!, z = ents.z[healer]!;
    const low = rules.num("DaeodonHealingMin"), high = rules.num("DaeodonHealingCap");
    const x0 = Math.max(0, Math.floor((x - radius) / CHUNK_SIZE)), x1 = Math.min(dims.chunksX - 1, Math.floor((x + radius) / CHUNK_SIZE));
    const z0 = Math.max(0, Math.floor((z - radius) / CHUNK_SIZE)), z1 = Math.min(dims.chunksZ - 1, Math.floor((z + radius) / CHUNK_SIZE));
    const found: Patient[] = [];
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      for (let e = ents.chunkHead[cz * dims.chunksX + cx]!; e >= 0; e = ents.next[e]!) {
        const flags = ents.flags[e]!;
        if ((flags & (F_ALIVE | F_PROP)) !== F_ALIVE || !(flags & (F_AWAKE | F_PLAYER))) continue;
        if ((ents.x[e]! - x) ** 2 + (ents.y[e]! - y) ** 2 + (ents.z[e]! - z) ** 2 > radius * radius) continue;
        const def = reg.defs[ents.kind[e]!];
        if (def?.type !== "species" || (def.class !== "creature" && def.class !== "survivor")) continue;
        const rec = records.byPid.get(ents.pid[e]!);
        if (!rec?.vitals || rec.dead || world.trust.isTarget(team, rec.team) || tick < (this.nextHeal.get(rec) ?? 0)) continue;
        const hp = rec.vitals.at(V_HEALTH, tick), max = rec.vitals.max[V_HEALTH]!;
        if (hp <= 0 || hp >= max) continue;
        const player = def.class === "survivor";
        const floor = player ? low / 2 : low, cap = player ? high * .75 : e === healer ? high / 4 : high;
        const microHP = Math.min(max - hp, Math.round(Math.min(cap * 1e6, Math.max(floor * 1e6, max * fraction))));
        if (microHP > 0) found.push({ e, rec, healthShare: hp / max, microHP });
      }
    }
    return found;
  }

  private pulse(e: number, rec: EntityRecord, first: boolean): string {
    const { rules, survival, taming, world } = this.ctx;
    const radius = rules.num("DaeodonHealingRadius"), rate = rules.num("DaeodonHealingPercent") / 100;
    if (!rate || !rules.num("DaeodonHealingCap")) return "Healing is disabled.";
    const fixed = rules.num("DaeodonHealingFoodPerSecond") + (first ? rules.num("DaeodonHealingStartFood") : 0);
    const food = survival.value(rec, V_FOOD), perPoint = rules.num("DaeodonHealingFoodPerHP");
    const hungry = "Daeodon needs food to heal.";
    if (food <= 0 || food < fixed) return hungry;
    const patients = this.patients(e, rec.team, radius, rate);
    if (!patients.length) return "No nearby allies need healing.";
    let more = patients.length > HEAL_TARGETS;
    if (more) {
      patients.sort((a, b) => a.healthShare - b.healthShare || a.rec.pid - b.rec.pid);
      patients.length = HEAL_TARGETS;
    }
    const cost = patients.reduce((sum, p) => sum + p.microHP, 0) / 1e6 * perPoint;
    // Split the last of the food proportionally so entity order cannot decide who survives.
    const share = cost > 0 ? Math.min(1, (food - fixed) / cost) : 1;
    if (share <= 0) return hungry;
    let restored = 0, count = 0;
    for (const p of patients) {
      const points = Math.floor(p.microHP * share) / 1e6;
      if (points <= 0) continue;
      survival.add(p.rec, V_HEALTH, points);
      this.nextHeal.set(p.rec, world.tick + TICK_RATE);
      const v = p.rec.vitals!;
      if (v.value[V_HEALTH]! < v.max[V_HEALTH]!) more = true;
      restored += points;
      patients[count++] = p;
    }
    if (!count) return hungry;
    patients.length = count;
    survival.add(rec, V_FOOD, -(fixed + perPoint * restored));
    taming.meal(rec);
    this.tell(e, radius, patients);
    if (share < 1 || survival.value(rec, V_FOOD) <= 0) return hungry;
    return more ? "" : "Healing complete.";
  }

  private tell(healer: number, radius: number, patients: Patient[]): void {
    const { game, world, visible } = this.ctx, { ents } = world;
    for (const c of game.clients) {
      if (!c?.active || c.closed || c.ent < 0 || Math.hypot(c.body.x - ents.x[healer]!, c.body.y - ents.y[healer]!, c.body.z - ents.z[healer]!) > 115) continue;
      if (!visible(c, healer)) continue;
      let count = 0;
      for (const { e } of patients) if (visible(c, e)) this.shown[count++] = ents.handleOf(e);
      const w = game.begin(S_EVENT);
      w.u8(EVENT_HEAL); w.u32(ents.handleOf(healer)); w.f32(radius); w.u8(count);
      for (let i = 0; i < count; i++) w.u32(this.shown[i]!);
      game.endOwn(c);
    }
  }
}
