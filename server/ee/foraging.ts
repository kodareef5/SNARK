import { rare } from "./pack.ts";
// Mixed gathering expands around one fixed point. Finish a sample of each resource before repeating one.

import type { Registry } from "../../shared/content/registry.ts";
import { CHUNK_SIZE, chunkAt, chunkCx, chunkCz } from "../../shared/coords.ts";
import { EE_JOB_METAL } from "../../shared/net/ee.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import type { EntityRecord } from "../records.ts";
import type { Job, JobKind, JobsContext } from "./jobs.ts";

const WIDTH = CHUNK_SIZE / 4;
const LAST_RING = 2 * CHUNK_SIZE / WIDTH - 1;

export interface Sweep {
  ring: number;
  /** One bit for each ordinary material already sampled. */
  mask: number;
}

export function validSweep(value: unknown): value is Sweep {
  const s = value as Sweep;
  return !!s && Number.isInteger(s.ring) && s.ring >= 0 && s.ring <= LAST_RING &&
    Number.isInteger(s.mask) && s.mask >= 0 && s.mask < (1 << EE_JOB_METAL);
}

export function ringRadius(s: Sweep): number {
  return (s.ring + 1) * WIDTH;
}

export function safeHands(rec: EntityRecord): boolean {
  const v = rec.vitals;
  return !!v && v.value[V_HEALTH]! >= v.max[V_HEALTH]! / 2 && v.rate[V_HEALTH]! >= 0;
}

interface Choice {
  key: number;
  kind: JobKind;
  covered: number;
  missing: boolean;
}

const bit = (kind: JobKind) => 1 << (kind.id - 1);

interface Resources {
  items: number[];
  hand: Uint8Array;
  equipped: Uint8Array;
}

const resources = new WeakMap<Registry, Resources>();

/** Record the materials a node satisfies and all of its side products once per registry. */
/** What unloading puts away: all that a node gives, and what wildlife gives. */
export function stowable(reg: Registry, kinds: readonly JobKind[]): number[] {
  const game = ["meat", "spoiled_meat", "hide", "chitin", "keratin", "oil", "silica_pearls"].map(name => reg.index.get("core:" + name) ?? 0).filter(Boolean);
  return [...new Set([...sweepResources(reg, kinds).items, ...game, ...[...rare].map(k => reg.index.get(k) ?? 0).filter(Boolean)])];
}

export function sweepResources(reg: Registry, kinds: readonly JobKind[]): Resources {
  const cached = resources.get(reg);
  if (cached) return cached;
  const primary = new Map(kinds.map(k => [k.keeps[0]!, k]));
  const items = new Set(primary.keys());
  const hand = new Uint8Array(reg.defs.length), equipped = new Uint8Array(reg.defs.length);
  for (let i = 0; i < reg.defs.length; i++) {
    const def = reg.defs[i];
    if (def?.type !== "node" || !def.yields.some(y => primary.has(y.item))) continue;
    for (const y of def.yields) {
      items.add(y.item);
      const kind = primary.get(y.item);
      // A rock with a chance of ore still leaves the rich ore deposits a turn.
      if (!kind || y.max <= 0 || kind.id === EE_JOB_METAL && !y.min) continue;
      equipped[i]! |= bit(kind);
      if (!y.tool) hand[i]! |= bit(kind);
    }
  }
  const found = { hand, equipped, items: [...items].map(id => reg.index.get(id) ?? 0).filter(Boolean) };
  resources.set(reg, found);
  return found;
}

/** Search from the worker, but constrain every candidate to the original circle. */
export function findInSweep(ctx: JobsContext, job: Job, kinds: readonly JobKind[], equipped: (kind: JobKind) => boolean,
  skip: (key: number) => boolean): Choice | undefined {
  const sweep = job.options.sweep!, harvest = ctx.harvest!, { ents } = ctx.world;
  const x = ents.x[job.c.ent]!, z = ents.z[job.c.ent]!, offset = Math.hypot(x - job.x, z - job.z);
  const families = kinds.filter(k => k.name === "wood" || k.name === "stone" || k.name === "fiber");
  const missing = new Set(families.filter(k => k.tool && !equipped(k)));
  const hands = safeHands(job.rec), yields = sweepResources(ctx.world.reg, kinds);
  let widened = false;
  for (;;) {
    const radius = ringRadius(sweep);
    let picked: Choice | undefined, best = Infinity;
    for (const family of families) {
      const need = missing.has(family);
      if (picked && !picked.missing && need) continue;
      const mask = need && hands ? yields.hand : yields.equipped;
      const key = harvest.nearest(x, z, radius + offset + 0.01, family.gathers, key => {
        const t = harvest.field.store.chunks[key >> 8]!, slot = key & 255;
        if ((t.x[slot]! - job.x) ** 2 + (t.z[slot]! - job.z) ** 2 > radius ** 2) return true;
        return !(mask[harvest.field.standing(key >> 8, slot)]! & ~sweep.mask) || skip(key);
      });
      if (key < 0) continue;
      const t = harvest.field.store.chunks[key >> 8]!, slot = key & 255;
      const d = (t.x[slot]! - x) ** 2 + (t.z[slot]! - z) ** 2;
      if (picked && picked.missing === need && d >= best) continue;
      const covered = mask[harvest.field.standing(key >> 8, slot)]!, fresh = covered & ~sweep.mask;
      const kind = kinds.find(k => (k.name === "metal" || k.name === "berries") && (bit(k) & fresh)) ?? kinds.find(k => bit(k) & fresh)!;
      picked = { key, kind, covered, missing: need };
      best = d;
    }
    if (picked && (!picked.missing || hands)) return picked;
    if (!sweep.mask && sweep.ring === LAST_RING) return picked;
    if (sweep.mask && (widened || sweep.ring >= LAST_RING)) sweep.mask = 0;
    else {
      sweep.ring++;
      widened = true;
    }
  }
}

// Sample the original landscape, never distant player structures. Local harvest rechecks the living trees.
export function* starterGrove(world: JobsContext["world"], x: number, z: number) {
  const { nodeField, dims, hf, reg } = world;
  if (!nodeField) return;
  const { source } = nodeField, size = CHUNK_SIZE;
  const queue = [chunkAt(dims, x, z)], seen = new Set(queue);
  const spot = { x: 0, y: 0, z: 0, yaw: 0, kind: 0, form: 0 };
  const walk = (x: number, z: number) => {
    const y = hf.heightAt(x, z);
    return hf.waterTop(x, y, z) - y <= .7;
  };
  for (let i = 0; i < queue.length && i < 1200; i++) {
    if (i && i % 48 === 0) yield;
    const q = queue[i]!, cx = (chunkCx(dims, q) + .5) * size, cz = (chunkCz(dims, q) + .5) * size;
    if (Math.hypot(cx - x, cz - z) > 2 * size) {
      for (let slot = 0; slot < source.perChunk; slot += 4) {
        source.at(q, slot, spot);
        const def = reg.defs[spot.kind];
        if (def?.type !== "node" || def.material !== "wood" || !def.yields.some(y => y.item === "core:wood" && y.max)) continue;
        if (hf.waterTop(spot.x, spot.y, spot.z) > spot.y || Math.hypot(spot.x - x, spot.z - z) <= 2 * size) continue;
        yield { x: spot.x, z: spot.z };
        break;
      }
    }
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const px = cx + dx * size, pz = cz + dz * size;
      if (px < 0 || pz < 0 || px >= hf.sizeX || pz >= hf.sizeZ) continue;
      const next = q + dx + dz * dims.chunksX;
      if (seen.has(next) || !walk(px, pz) || !walk((cx + px) / 2, (cz + pz) / 2)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
}
