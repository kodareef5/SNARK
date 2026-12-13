// A short outing for a missing supply follows one visible wild animal.
import { CHUNK_SIZE } from "../../shared/coords.ts";
import { MF_DOWN, MF_OUT } from "../../shared/sim/character.ts";
import { F_ALIVE, F_HELD, F_PLAYER, F_PROP } from "../../shared/sim/entities.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { TEMPER_FLEES } from "../behavior.ts";
import { COMP_CAST } from "../cast/mark.ts";
import type { Client } from "../game.ts";
import type { EntityRecord, Records } from "../records.ts";
import type { ServerWorld } from "../world.ts";
import type { CareContext } from "./care.ts";
import type { Spot } from "./senses.ts";

export interface WildSource extends Spot {
  y: number;
  pid: number;
  left: number;
  animal: EntityRecord;
}

/** Check the server's current record again when the game resolves a pending action. */
export function wildSource(world: ServerWorld, records: Records, e: number, following = false): EntityRecord | undefined {
  const { ents, reg } = world;
  if (e < 0 || !(ents.flags[e]! & F_ALIVE) || ents.flags[e]! & (F_PLAYER | F_HELD) || ents.team[e]) return;
  const kind = reg.ids[ents.kind[e]!];
  if (kind !== "core:dodo" && kind !== "core:parasaur" && kind !== "core:trilobite") return;
  const rec = records.byPid.get(ents.pid[e]!);
  if (!rec || rec.team || rec.sid || rec.keyHash || rec.extra.has(COMP_CAST) || !rec.genome || rec.grown || rec.stored || rec.te || rec.saddle) return;
  // An empty tame record is created automatically. Any tamer's interest ends this outing.
  if (rec.tame?.by || rec.tame?.affinity || rec.tame?.due || !following && (rec.out || rec.tame || ents.mflags[e]! & MF_OUT)) return;
  if (rec.corpse) {
    if (!(ents.flags[e]! & F_PROP) || rec.corpse.young || rec.corpse.left <= 0 || rec.corpse.species !== ents.kind[e]) return;
  } else if (rec.dead || ents.flags[e]! & F_PROP || ents.mflags[e]! & MF_DOWN) return;
  return rec;
}

/** Only the same animal can supply this outing, including after it falls. */
export function wildlife(ctx: CareContext, c: Client, item: number, origin: Spot, radius: number,
  unsafe: (x: number, z: number) => boolean, animal?: EntityRecord): WildSource | undefined {
  const { world, records, corpses } = ctx, { dims, ents, reg } = world;
  const key = reg.ids[item];
  if (key !== "core:hide" && key !== "core:meat" && key !== "core:chitin" && key !== "core:oil" && key !== "core:silica_pearls") return;
  const lo = (v: number) => Math.max(0, Math.floor((v - radius) / CHUNK_SIZE));
  const hi = (v: number, n: number) => Math.min(n - 1, Math.floor((v + radius) / CHUNK_SIZE));
  let best: WildSource | undefined, distance = radius;
  for (let cz = lo(origin.z); cz <= hi(origin.z, dims.chunksZ); cz++) {
    for (let cx = lo(origin.x); cx <= hi(origin.x, dims.chunksX); cx++) {
      for (let e = ents.chunkHead[cz * dims.chunksX + cx]!; e >= 0; e = ents.next[e]!) {
        const rec = wildSource(world, records, e, !!animal);
        if (!rec || animal && rec.genome !== animal.genome || !animal && rec.corpse) continue;
        const def = reg.defs[ents.kind[e]!];
        if (def?.type !== "species" || !def.drops?.some(d => d.item === key)) continue;
        if (!rec.corpse && (ctx.mind.temper(e) !== TEMPER_FLEES || ctx.mind.targetOf(e) >= 0)) continue;
        const body = corpses.at(e);
        const p = body ? corpses.middle(body) : { x: ents.x[e]!, y: ents.y[e]! + reg.bodyHeight[rec.kind]! * 0.5, z: ents.z[e]! };
        const d = Math.hypot(p.x - origin.x, p.z - origin.z, p.y - ents.y[c.ent]!);
        if (d > distance || unsafe(p.x, p.z) || !ctx.visible(c, e) || !ctx.mind.sees(c.ent, e)) continue;
        const left = body?.left ?? rec.vitals?.at(V_HEALTH, world.tick) ?? 0;
        best = { ...p, animal: animal ?? rec, pid: rec.pid, left };
        distance = d;
      }
    }
  }
  return best;
}
