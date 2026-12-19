import { CUE_DEAD, CUE_ROAR } from "../shared/anim/pose.ts";
import { CHUNK_SIZE, TICK_RATE } from "../shared/coords.ts";
import { fitBytes } from "../shared/net/codec.ts";
import { EVENT_SENTRY, MAX_NAME_BYTES, S_EVENT, SENSED_SURVIVOR, SENSED_TAME, SENSED_WILD, SENTRY_HEARD, SENTRY_OFF, SENTRY_TARGETS, SENTRY_WILD } from "../shared/net/protocol.ts";
import { MF_OUT } from "../shared/sim/character.ts";
import { F_ALIVE, F_AWAKE, F_HELD, F_PROP } from "../shared/sim/entities.ts";
import { writeSentryScan, type Sensed, type SentryScan } from "../shared/sim/sentry.ts";
import { latLonText, latOf, lonOf } from "../shared/world/coords.ts";
import { MARK_ALARM, MARK_THREAT } from "../shared/world/tactical.ts";
import { STANCE_PASSIVE, TEMPER_HUNTS } from "./behavior.ts";
import type { Creatures } from "./creatures.ts";
import type { GameServer } from "./game.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { Rules } from "./settings/rules.ts";
import type { Survival } from "./survival.ts";
import type { Taming } from "./taming.ts";
import { TRIBE_LINE_MOST, type Tribes } from "./tribes.ts";
import type { ServerWorld } from "./world.ts";

interface SentryContext {
  world: ServerWorld;
  records: Records;
  rules: Rules;
  game: GameServer;
  survival: Survival;
  taming: Taming;
  creatures: Creatures;
  tribes: Tribes;
  tell(team: number, text: string): void;
  mark(team: number, e: number, kind: number): void;
}

interface Alarm {
  until: number;
  honk: number;
  noticed: number;
  logged: number;
}

const SCAN_TICKS = TICK_RATE / 2;

export class ParasaurSentry {
  private readonly ctx: SentryContext;
  private readonly watching = new Set<number>();
  private readonly alarms = new WeakMap<EntityRecord, Alarm>();
  private readonly logged = new Map<number, number>();
  private readonly nearest = new Uint32Array(SENTRY_TARGETS);
  private readonly distance = new Float64Array(SENTRY_TARGETS);

  constructor(ctx: SentryContext) {
    this.ctx = ctx;
    for (const rec of ctx.records.byPid.values()) if (rec.sentry) this.watching.add(rec.pid);
    ctx.creatures.onAdopt.on((e, rec) => {
      if (rec.sentry) ctx.creatures.mind.order(e, STANCE_PASSIVE);
    });
    ctx.survival.onRated.on(rec => {
      if (rec.sentry && ctx.survival.starving.has(rec.pid)) this.end(rec, "starving");
    });
  }

  start(rec: EntityRecord, mode: number): void {
    const { records, creatures, taming, survival } = this.ctx;
    const e = records.entOf.get(rec.pid);
    if (e === undefined) return;
    // The tame remembers its stance but gives no chase while it watches.
    creatures.mind.order(e, STANCE_PASSIVE);
    taming.follow(e, rec);
    rec.sentry = mode;
    this.watching.add(rec.pid);
    survival.touch(rec);
    taming.rerate(rec);
  }

  end(rec: EntityRecord, why?: "death" | "starving"): void {
    if (!rec.sentry) return;
    const { records, creatures, taming, survival, tribes } = this.ctx;
    rec.sentry = SENTRY_OFF;
    records.dirty.add(rec.pid);
    this.watching.delete(rec.pid);
    const alarm = this.alarms.get(rec);
    if (alarm) alarm.until = 0;
    if (why === "death" || rec.stored) return;
    const e = records.entOf.get(rec.pid);
    if (e !== undefined) creatures.mind.stance[e] = rec.stance;
    survival.touch(rec);
    taming.rerate(rec);
    if (why === "starving") tribes.writeLog(rec.team, `${rec.name || this.label(rec.kind)} stopped watching: it is starving.`);
  }

  step(): void {
    if (!this.watching.size) return;
    const { world, records, rules } = this.ctx, { tick, ents, reg } = world;
    const radius = rules.num("ParasaurSentryRadius");
    for (const pid of this.watching) {
      if (radius && pid % SCAN_TICKS !== tick % SCAN_TICKS) continue;
      const rec = records.byPid.get(pid);
      if (!rec?.sentry) {
        this.watching.delete(pid);
        continue;
      }
      const def = reg.defs[rec.kind];
      if (!radius || def?.type !== "species" || !def.sentry) {
        this.end(rec);
        continue;
      }
      const e = records.entOf.get(pid);
      if (e === undefined) continue;
      if (ents.driven[e]) {
        this.end(rec);
        continue;
      }
      if ((ents.flags[e]! & (F_ALIVE | F_AWAKE | F_HELD)) !== (F_ALIVE | F_AWAKE)) continue;
      this.scan(e, rec, radius * def.sentry.reach, def.sentry.tells);
    }
  }

  /** Keep only the nearest bodies but count all the enemies in range. */
  private find(watcher: number, rec: EntityRecord, radius: number): number {
    const { world, records } = this.ctx, { ents, dims, reg } = world;
    const x = ents.x[watcher]!, y = ents.y[watcher]!, z = ents.z[watcher]!;
    const x0 = Math.max(0, Math.floor((x - radius) / CHUNK_SIZE)), x1 = Math.min(dims.chunksX - 1, Math.floor((x + radius) / CHUNK_SIZE));
    const z0 = Math.max(0, Math.floor((z - radius) / CHUNK_SIZE)), z1 = Math.min(dims.chunksZ - 1, Math.floor((z + radius) / CHUNK_SIZE));
    let count = 0;
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      for (let e = ents.chunkHead[cz * dims.chunksX + cx]!; e >= 0; e = ents.next[e]!) {
        if ((ents.flags[e]! & (F_ALIVE | F_PROP)) !== F_ALIVE || (ents.cue[e]! & CUE_DEAD) || (ents.mflags[e]! & MF_OUT)) continue;
        const d = (ents.x[e]! - x) ** 2 + (ents.y[e]! - y) ** 2 + (ents.z[e]! - z) ** 2;
        if (d > radius * radius) continue;
        const team = ents.team[e]!, species = ents.kind[e]!, def = reg.defs[species];
        if (def?.type !== "species" || (def.class !== "creature" && def.class !== "survivor")) continue;
        if (team === 0) {
          if (rec.sentry !== SENTRY_WILD || def.class !== "creature" || ents.grown[e] || reg.temper[species] !== TEMPER_HUNTS) continue;
        } else if (!world.trust.isTarget(rec.team, team)) continue;
        const target = records.byPid.get(ents.pid[e]!);
        if (target?.dead || target?.out) continue;
        let i = Math.min(count, SENTRY_TARGETS - 1);
        count++;
        if (count > SENTRY_TARGETS && d >= this.distance[i]!) continue;
        while (i > 0 && d < this.distance[i - 1]!) {
          this.distance[i] = this.distance[i - 1]!;
          this.nearest[i] = this.nearest[i - 1]!;
          i--;
        }
        this.nearest[i] = e;
        this.distance[i] = d;
      }
    }
    return count;
  }

  private scan(e: number, rec: EntityRecord, radius: number, tells: boolean): void {
    const { world, creatures, mark } = this.ctx, { tick, ents } = world;
    const count = this.find(e, rec, radius);
    let alarm = this.alarms.get(rec);
    const first = !alarm || tick >= alarm.until;
    if (!count && first) return;
    if (!alarm) {
      alarm = { until: 0, honk: 0, noticed: -Infinity, logged: -Infinity };
      this.alarms.set(rec, alarm);
    }
    if (count) alarm.until = tick + 5 * TICK_RATE;
    if (first || tick >= alarm.honk) {
      creatures.cue(e, CUE_ROAR, false);
      alarm.honk = tick + 4 * TICK_RATE;
    }
    mark(rec.team, e, MARK_ALARM);
    const targets: Sensed[] = [];
    for (let i = 0; i < Math.min(count, SENTRY_TARGETS); i++) {
      const o = this.nearest[i]!, species = ents.kind[o]!, def = world.reg.defs[species];
      const kind = !ents.team[o] ? SENSED_WILD : def?.type === "species" && def.class === "survivor" ? SENSED_SURVIVOR : SENSED_TAME;
      const name = tells && kind !== SENSED_WILD ? this.ctx.records.byPid.get(ents.pid[o]!)?.name ?? "" : "";
      targets.push({ x: ents.x[o]!, y: ents.y[o]!, z: ents.z[o]!, kind, species, level: ents.level[o]!, name: fitBytes(name, MAX_NAME_BYTES) });
      mark(rec.team, o, MARK_THREAT);
    }
    const scan = { sentry: ents.handleOf(e), mode: rec.sentry, radius, tells, targets };
    if (first) this.warn(e, rec, alarm, count, scan);
    this.send(e, rec.team, scan);
  }

  private send(e: number, team: number, scan: SentryScan): void {
    const { world, game, records } = this.ctx, { ents } = world;
    for (const c of game.clients) {
      if (!c?.active || c.closed || c.ent < 0 || records.byPid.get(c.pid)?.team !== team) continue;
      if (Math.hypot(c.body.x - ents.x[e]!, c.body.y - ents.y[e]!, c.body.z - ents.z[e]!) > SENTRY_HEARD) continue;
      const w = game.begin(S_EVENT);
      w.u8(EVENT_SENTRY);
      writeSentryScan(w, scan);
      game.endOwn(c);
    }
  }

  private label(species: number): string {
    const id = this.ctx.world.reg.ids[species]!;
    return id.slice(id.indexOf(":") + 1).replaceAll("_", " ").replace(/\b[a-z]/g, c => c.toUpperCase());
  }

  private describe(t: Sensed): string {
    if (t.kind === SENSED_SURVIVOR) return `${t.name} (survivor)`;
    const what = `level ${t.level} ${this.label(t.species)}`;
    return t.name ? `${t.name} (${what})` : `a ${what}`;
  }

  private message(e: number, rec: EntityRecord, count: number, scan: SentryScan): string {
    const { ents, hf } = this.ctx.world;
    const where = latLonText(latOf(hf.dims, ents.z[e]!), lonOf(hf.dims, ents.x[e]!)).replace("  ", " ");
    const name = rec.name || this.label(rec.kind);
    const line = (what: string) => `${name} sees ${what} near ${where}.`;
    let text = line(count === 1 ? "1 enemy" : `${count} enemies`);
    if (!scan.tells) return text;
    let names = "";
    for (let i = 0; i < scan.targets.length; i++) {
      const left = count - i - 1;
      names += (i === 0 ? "" : left ? ", " : " and ") + this.describe(scan.targets[i]!);
      const next = line(left ? `${names} and ${left} more` : names);
      if (next.length > TRIBE_LINE_MOST) break;
      text = next;
    }
    return text;
  }

  private warn(e: number, rec: EntityRecord, alarm: Alarm, count: number, scan: SentryScan): void {
    const { world, rules, tell, tribes } = this.ctx, { tick } = world;
    const notice = tick - alarm.noticed >= rules.num("ParasaurSentryNoticeSeconds") * TICK_RATE;
    const log = tick - alarm.logged >= rules.num("ParasaurSentryLogSeconds") * TICK_RATE && tick - (this.logged.get(rec.team) ?? -Infinity) >= 30 * TICK_RATE;
    if (!notice && !log) return;
    const text = this.message(e, rec, count, scan);
    if (notice) {
      tell(rec.team, text);
      alarm.noticed = tick;
    }
    if (log && tribes.writeLog(rec.team, text)) {
      this.logged.set(rec.team, tick);
      alarm.logged = tick;
    }
  }
}
