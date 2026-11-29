// A tame takes one place while it lives outside a soul ball. A platform can take more.

import { TICK_RATE } from "../shared/coords.ts";
import type { Frame } from "../shared/world/lattice/frames.ts";
import { castBeast } from "./cast/mark.ts";
import { part, type EntityRecord, type Records } from "./records.ts";
import { moved, saved } from "./saved.ts";
import type { Rules } from "./settings/rules.ts";
import type { ServerWorld } from "./world.ts";

export const TAME_LIMIT = part(() => ({ order: 0, markedAt: 0, platform: false }));

interface Context {
  world: ServerWorld;
  records: Records;
  rules: Rules;
  tell(team: number, text: string): void;
  remove(rec: EntityRecord): void;
}

function newestFirst(a: EntityRecord, b: EntityRecord): number {
  // Older saves have no tame order. Among those creatures, the newest record comes first.
  return (b.part(TAME_LIMIT)?.order ?? 0) - (a.part(TAME_LIMIT)?.order ?? 0) || b.pid - a.pid;
}

export class TameLimits {
  private readonly ctx: Context;
  private lastOrder = 0;
  private nextCheck = 0;

  constructor(ctx: Context) {
    this.ctx = ctx;
  }

  private hasPlatform(rec: EntityRecord, except?: Frame): boolean {
    if (rec.part(TAME_LIMIT)?.platform) return true;
    for (const frame of this.ctx.world.structs.frames.carried) {
      if (frame !== except && frame.carrier === rec.pid && frame.live > 0) return true;
    }
    return false;
  }

  tameCost(rec: EntityRecord): number {
    const extra = this.ctx.rules.num("PersonalTamedDinosSaddleStructureCost");
    return extra && this.hasPlatform(rec) ? 1 + extra : 1;
  }

  /** Can this tame take the frame, including any places its old carrier frees? */
  carry(frame: Frame, rec: EntityRecord): string {
    const extra = this.ctx.rules.num("PersonalTamedDinosSaddleStructureCost");
    if (!extra || !this.counted(rec) || this.hasPlatform(rec)) return "";
    const old = this.ctx.records.byPid.get(frame.carrier);
    const released = old && this.counted(old) && !this.hasPlatform(old, frame) ? extra : 0;
    const { all, ours } = this.count(rec.team);
    const server = this.ctx.rules.num("MaxTamedDinos"), tribe = this.ctx.rules.num("MaxPersonalTamedDinos");
    if (extra > released && all - released + extra > server) return this.refusal("This server", all - released, server, extra, "This platform needs");
    const back = old?.team === rec.team ? released : 0;
    if (extra > back && tribe > 0 && ours - back + extra > tribe) return this.refusal("Your tribe", ours - back, tribe, extra, "This platform needs");
    return "";
  }

  private refusal(who: string, used: number, cap: number, places: number, needs = "This tame needs"): string {
    const line = this.ctx.rules.num("PersonalTamedDinosSaddleStructureCost") > 0
      ? `${who} uses ${used} of ${cap} tame places.`
      : `${who} has ${used} of ${cap} tamed creatures.`;
    return used < cap ? `${line} ${needs} ${places} places.` : line;
  }

  private counted(rec: EntityRecord): boolean {
    const def = this.ctx.world.reg.defs[rec.kind];
    return rec.team !== 0 && rec.stored === 0 && !rec.dead && rec.egg === null &&
      rec.keyHash === null && def?.type === "species" && def.class === "creature" && !this.ctx.world.reg.vehicle[rec.kind] && !castBeast(rec);
  }

  private totals(team: number, from = 0, tames?: EntityRecord[]) {
    let all = 0;
    let ours = 0;
    let joining = 0;
    for (const rec of this.ctx.records.byPid.values()) {
      if (!this.counted(rec)) {
        if (tames) this.clearMark(rec);
        continue;
      }
      const cost = this.tameCost(rec);
      all += cost;
      if (rec.team === team) ours += cost;
      if (rec.team === from) joining += cost;
      tames?.push(rec);
    }
    return { all, ours, joining };
  }

  count(team: number): { all: number; ours: number } {
    const { all, ours } = this.totals(team);
    return { all, ours };
  }

  full(team: number, rec?: EntityRecord): string {
    const { rules } = this.ctx;
    const { all, ours } = this.count(team);
    const cost = rec ? this.tameCost(rec) : 1;
    const here = rec && this.counted(rec);
    const most = rules.num("MaxTamedDinos");
    const each = rules.num("MaxPersonalTamedDinos");
    if (!here && all + cost > most) return this.refusal("This server", all, most, cost);
    if (!(here && rec.team === team) && each > 0 && ours + cost > each) return this.refusal("Your tribe", ours, each, cost);
    return "";
  }

  mergeFull(from: number, to: number): string {
    const cap = this.ctx.rules.num("MaxPersonalTamedDinos");
    if (cap === 0 || from === to) return "";
    const { ours, joining } = this.totals(to, from);
    if (joining === 0 || ours + joining <= cap) return "";
    return this.refusal("Your tribe", ours, cap, joining, "The joining tames need");
  }

  admitted(rec: EntityRecord): void {
    if (this.lastOrder === 0) {
      for (const other of this.ctx.records.byPid.values()) this.lastOrder = Math.max(this.lastOrder, other.part(TAME_LIMIT)?.order ?? 0);
    }
    const state = rec.own(TAME_LIMIT);
    state.order = ++this.lastOrder;
    state.markedAt = 0;
    this.ctx.records.dirty.add(rec.pid);
  }

  clearMark(rec: EntityRecord): void {
    const state = rec.part(TAME_LIMIT);
    if (!state?.markedAt) return;
    state.markedAt = 0;
    this.ctx.records.dirty.add(rec.pid);
  }

  step(): void {
    const { world, rules, records, tell, remove } = this.ctx;
    const tick = world.tick;
    if (tick < this.nextCheck) return;
    this.nextCheck = tick + 60 * TICK_RATE;
    const tames: EntityRecord[] = [];
    const { all } = this.totals(0, 0, tames);
    const cap = rules.num("MaxTamedDinos_SoftTameLimit");
    const seconds = rules.num("MaxTamedDinos_SoftTameLimit_CountdownForDeletionDuration");
    const destroy = rules.on("DestroyTamesOverTheSoftTameLimit");
    let excess = all - cap;
    if (excess > 0) tames.sort(newestFirst);
    let removed = 0;
    for (const rec of tames) {
      if (excess <= 0) {
        this.clearMark(rec);
        continue;
      }
      const cost = this.tameCost(rec);
      excess -= cost;
      const state = rec.own(TAME_LIMIT);
      if (state.markedAt === 0) {
        state.markedAt = Math.max(1, tick);
        records.dirty.add(rec.pid);
        const name = rec.name || world.reg.ids[rec.kind]!.split(":").pop();
        const when = destroy ? `It is due for removal in ${seconds} seconds.` : "Automatic removal is off.";
        tell(rec.team, `${name} is over the server's soft tame limit of ${cap}. ${when}`);
      }
      const due = state.markedAt + seconds * TICK_RATE;
      if (destroy && due <= tick) {
        remove(rec);
        removed += cost;
      } else if (destroy) {
        this.nextCheck = Math.min(this.nextCheck, due);
      }
    }
    // An older tame whose countdown just ended may have freed room for a younger one.
    if (removed === 0) return;
    excess = all - removed - cap;
    for (const rec of tames) {
      if (records.byPid.get(rec.pid) !== rec || !this.counted(rec)) continue;
      if (excess <= 0) this.clearMark(rec);
      excess -= this.tameCost(rec);
    }
  }
}

saved({
  name: "tame-limits",
  has: (rec) => rec.part(TAME_LIMIT) !== undefined,
  write(rec, w) {
    const state = rec.part(TAME_LIMIT)!;
    w.uint53(state.order);
    w.uint53(state.markedAt);
    w.bool(state.platform);
  },
  read(rec, r) {
    const state = rec.own(TAME_LIMIT);
    state.order = r.uint53();
    state.markedAt = r.uint53();
    state.platform = r.bool();
  },
  rebase(rec, delta) {
    const state = rec.part(TAME_LIMIT);
    if (state) state.markedAt = moved(state.markedAt, delta);
  },
});
