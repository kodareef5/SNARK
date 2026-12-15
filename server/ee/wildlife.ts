// A short outing for a missing supply follows one visible wild animal.
import { CHUNK_SIZE } from "../../shared/coords.ts";
import { BOX_SELF, RESULT_OK } from "../../shared/net/protocol.ts";
import { MF_DOWN, MF_OUT } from "../../shared/sim/character.ts";
import { F_ALIVE, F_HELD, F_PLAYER, F_PROP } from "../../shared/sim/entities.ts";
import { FLAG_BLUEPRINT, HOTBAR_SLOTS, QUALITY_MUL, type Inventory } from "../../shared/sim/items.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { W_MELEE } from "../../shared/sim/weapon.ts";
import { TEMPER_FLEES } from "../behavior.ts";
import { COMP_CAST } from "../cast/mark.ts";
import type { Client } from "../game.ts";
import type { EntityRecord, Records } from "../records.ts";
import { STAT_MELEE, statOf } from "../survival.ts";
import type { ServerWorld } from "../world.ts";
import type { CareContext } from "./care.ts";
import type { Spot } from "./senses.ts";

export interface WildSource extends Spot {
  y: number;
  pid: number;
  left: number;
  animal: EntityRecord;
}

function tool(world: ServerWorld, inv: Inventory, s: number) {
  const item = inv.item[s]!, def = world.reg.defs[item];
  if (!item || !inv.dur[s] || inv.flags[s]! & FLAG_BLUEPRINT || world.reg.weapon[item]?.kind !== W_MELEE) return;
  const on = def?.type === "item" && def.tool?.on;
  if (on === "stone" || on === "wood") return on;
}

/** Recheck the hotbar at impact in case the selected slot changed. */
export function wildTool(world: ServerWorld, rec: EntityRecord): boolean {
  const inv = rec.inv;
  return !!inv && inv.hotbar >= 0 && rec.held >= 0 && rec.held < HOTBAR_SLOTS && !!tool(world, inv, inv.hotbar + rec.held);
}

function place(inv: Inventory, item: number): number {
  let broken = -1;
  for (let s = inv.hotbar; s < inv.hotbar + HOTBAR_SLOTS; s++) {
    if (!inv.item[s]) return s;
    if (inv.item[s] === item && !inv.dur[s] && !(inv.flags[s]! & FLAG_BLUEPRINT)) broken = s;
  }
  return broken;
}

function* tools(world: ServerWorld, inv: Inventory) {
  if (inv.hotbar < 0) return;
  for (let k = 0; k < inv.hotbar + HOTBAR_SLOTS; k++) {
    const s = k < HOTBAR_SLOTS ? inv.hotbar + k : k - HOTBAR_SLOTS;
    if (!inv.item[s]) continue;
    const on = tool(world, inv, s), id = inv.item[s]!;
    if (!on || s < inv.hotbar && place(inv, id) < 0) continue;
    yield { s, on, power: world.reg.damage[id]! * (QUALITY_MUL[inv.quality[s]!] ?? 1) };
  }
}

/** Reserve one use for rounding when switching from a live animal to its body. */
export function wildBudget(ctx: CareContext, rec: EntityRecord) {
  const { world, rules } = ctx, inv = ctx.items.inv(rec);
  let total = 0, spare = 0;
  for (const { s, power } of tools(world, inv)) {
    total += power * inv.dur[s]!;
    spare = Math.max(spare, power);
  }
  return {
    available: (total - spare) * statOf(world.reg, rec, STAT_MELEE, 1),
    live: rules.num("PlayerDamageMultiplier") * rules.num("DinoResistanceMultiplier"),
    harvest: rules.num("PlayerHarvestingDamageMultiplier") / rules.num("HarvestHealthMultiplier"),
  };
}

/** Prefer the species' favoured tool for the requested drop once the body is down. */
export function wildSlot(world: ServerWorld, inv: Inventory, p: WildSource, item: number): number {
  const { reg } = world, def = reg.defs[p.animal.kind];
  const favoured = p.pid !== p.animal.pid && def?.type === "species" && def.drops?.find(d => d.item === reg.ids[item])?.favoured;
  let best = -1, score = 0, fav = false;
  for (const { s, on, power } of tools(world, inv)) {
    const match = on === favoured;
    if (best < 0 || (match !== fav ? match : power > score || power === score && inv.dur[s]! > inv.dur[best]!)) {
      best = s;
      fav = match;
      score = power;
    }
  }
  return best;
}

export function takeTool(ctx: CareContext, c: Client, rec: EntityRecord, slot: number): boolean {
  const inv = ctx.items.inv(rec);
  if (slot < inv.hotbar) {
    const item = inv.item[slot]!, to = place(inv, item);
    if (to < 0 || ctx.move(c, BOX_SELF, slot, BOX_SELF, to, 0, item) !== RESULT_OK) return false;
    slot = to;
  }
  const held = slot - inv.hotbar;
  return (rec.held === held || ctx.select(c, held) === RESULT_OK) && wildTool(ctx.world, rec);
}

/**
 * What he hunts with a pen or a gun (trap.ts): it fights back, so he never walks up to a living one as he does to a
 * dodo. Its body, once it lies there, is taken apart as any other.
 */
export const PENNED: ReadonlySet<string> = new Set(["core:trike", "core:carbonemys", "core:stego"]);

/**
 * Check the server's current record again when the game resolves a pending action. With `penned`, a living animal of
 * the kinds he traps is one too: only the trap asks so.
 */
export function wildSource(world: ServerWorld, records: Records, e: number, following = false, penned = false): EntityRecord | undefined {
  const { ents, reg } = world;
  if (e < 0) return;
  const kind = reg.ids[ents.kind[e]!]!;
  const trapped = PENNED.has(kind);
  if (kind !== "core:dodo" && kind !== "core:parasaur" && kind !== "core:trilobite" && !trapped) return;
  const rec = wildOne(world, records, e, following);
  return trapped && !penned && !rec?.corpse ? undefined : rec;
}

/** An animal of any kind that is wild and nobody's, alive or a body with something left on it. */
export function wildOne(world: ServerWorld, records: Records, e: number, following = false): EntityRecord | undefined {
  const { ents } = world;
  if (e < 0 || !(ents.flags[e]! & F_ALIVE) || ents.flags[e]! & (F_PLAYER | F_HELD) || ents.team[e]) return;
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
  unsafe: (x: number, z: number) => boolean, animal?: EntityRecord, budget?: ReturnType<typeof wildBudget>): WildSource | undefined {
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
        if (budget && left / 1e6 / budget.live + (def.corpse?.health ?? 0) / budget.harvest > budget.available) continue;
        best = { ...p, animal: animal ?? rec, pid: rec.pid, left };
        distance = d;
      }
    }
  }
  return best;
}
