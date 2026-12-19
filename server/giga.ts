import { CUE_RIVALRY, CUE_ROAR } from "../shared/anim/pose.ts";
import { TICK_RATE } from "../shared/coords.ts";
import { V_HEALTH } from "../shared/sim/vitals.ts";
import { MICRO } from "../shared/sim/lazy.ts";
import type { Buffs } from "./buffs.ts";
import type { Combat } from "./combat.ts";
import type { Creatures } from "./creatures.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { Riding } from "./riding.ts";
import type { ServerWorld } from "./world.ts";

interface Context {
  world: ServerWorld;
  records: Records;
  creatures: Creatures;
  riding: Riding;
  buffs: Buffs;
  combat: Combat;
  notice(pid: number, text: string): void;
}

// The burst decays between hits. Only a Giga that has taken a hit needs a history.
export function gigaRage({ world, records, creatures, riding, buffs, combat, notice }: Context) {
  const heat = new Map<EntityRecord, { tick: number; level: number }>();
  const { reg, ents } = world;
  const kind = reg.index.get("core:giga"), rage = reg.index.get("core:giga_rage") ?? -1;
  const angry = (rec: EntityRecord) => rec.kind === kind && buffs.has(rec, rage);
  combat.raging = angry;
  creatures.mind.berserk = e => {
    if (ents.kind[e] !== kind) return false;
    const rec = records.byPid.get(ents.pid[e]!);
    return !!rec && angry(rec);
  };
  combat.onHarm.on((rec, damage) => {
    if (!rec.team || rec.kind !== kind || !rec.vitals || rec.out || angry(rec)) return;
    const e = records.entOf.get(rec.pid);
    if (e === undefined) return;
    const tick = world.tick;
    const state = heat.get(rec) ?? { tick, level: 0 };
    const was = Math.max(0, state.level - (tick - state.tick) / (10 * TICK_RATE));
    state.level = was + damage * MICRO / rec.vitals.max[V_HEALTH]!;
    state.tick = tick;
    heat.set(rec, state);
    if (state.level < .2) return;
    ents.cue[e] = ents.cue[e]! | CUE_RIVALRY;
    const rider = riding.riderOf(e);
    if (state.level < .4) {
      if (rider && was < .2) notice(rider.pid, "The Giga is close to rage. Break off the fight.");
      return;
    }
    buffs.give(rec, rage, rec.pid);
    if (rider) {
      notice(rider.pid, "The Giga has thrown you. Stay clear until it calms.");
      riding.standDown(rider.pid);
    }
    creatures.cue(e, CUE_ROAR, false);
  });
  return { step() {
    if (!heat.size || world.tick % 3) return;
    for (const [rec, state] of heat) {
      const e = records.entOf.get(rec.pid);
      if (e === undefined || rec.dead || records.byPid.get(rec.pid) !== rec) { heat.delete(rec); continue; }
      const left = state.level - (world.tick - state.tick) / (10 * TICK_RATE);
      if (angry(rec) || (left >= .2 && !rec.out)) ents.cue[e] = ents.cue[e]! | CUE_RIVALRY;
      else ents.cue[e] = ents.cue[e]! & ~CUE_RIVALRY;
      if (left <= 0 && !angry(rec)) heat.delete(rec);
    }
  } };
}
