// Observation history is personal. A resource's known location is not evidence that a particular trip paid.
import { TICK_RATE } from "../../shared/coords.ts";
import type { EntityRecord, Records } from "../records.ts";
import { moved } from "../saved.ts";
import type { ServerWorld } from "../world.ts";
import { identifier, memory, whole } from "./memory.ts";

export const REGION = 512;
export interface Visit {
  map: number;
  x: number;
  z: number;
  seen: number;
  yields: [string, number, number][];
}
export const atlas = memory<Visit>("atlas", 24576, 160, a => !!a && whole(a.map) && whole(a.x) && whole(a.z) &&
  whole(a.seen) && Array.isArray(a.yields) && a.yields.length <= 8 &&
  a.yields.every(v => Array.isArray(v) && identifier(v[0]) && whole(v[1]) && whole(v[2])),
  (a, d) => { a.seen = moved(a.seen, d); });

export function visited(w: ServerWorld, records: Records, me: EntityRecord, px: number, pz: number,
  reward?: { item: string; amount: number }): void {
  const map = w.mapHash, x = Math.floor(px / REGION), z = Math.floor(pz / REGION);
  const list = atlas.list(me), was = list.find(a => a.map === map && a.x === x && a.z === z);
  if (!reward && was && w.tick - was.seen < 60 * TICK_RATE) return;
  const yields = [...was?.yields ?? []];
  if (reward) {
    const i = yields.findIndex(([item]) => item === reward.item), last = i < 0 ? undefined : yields.splice(i, 1)[0];
    yields.unshift([reward.item, reward.amount + (last?.[1] ?? 0), 1 + (last?.[2] ?? 0)]);
    if (yields.length > 8) yields.pop();
  }
  const rows = [{ map, x, z, yields, seen: w.tick }, ...list.filter(a => a !== was)].slice(0, atlas.limit);
  while (rows.length && !atlas.replace(me, rows)) rows.pop();
  if (rows.length) records.dirty.add(me.pid);
}

/** A new district on the way home. Keep the roundabout route under ten per cent longer
 * and never turn back to reach one. A visit still requires actually travelling there. */
export function surveyOnReturn(w: ServerWorld, me: EntityRecord, here: { x: number; z: number },
  home: { x: number; z: number }, safe: (x: number,z: number) => boolean) {
  const dx = home.x - here.x, dz = home.z - here.z, d = Math.hypot(dx,dz);
  if (d < REGION) return;
  const visited = atlas.list(me).filter(r => r.map === w.mapHash);
  for (const t of [.4,.6]) for (const side of [0,1,-1]) {
    const off = side * Math.min(230,d*.18);
    const x = here.x + dx*t - dz*off/d, z = here.z + dz*t + dx*off/d;
    if (x < 12 || z < 12 || x > w.hf.sizeX-12 || z > w.hf.sizeZ-12) continue;
    const i = Math.floor(x/REGION), j = Math.floor(z/REGION);
    if (visited.some(a => a.x === i && a.z === j)) continue;
    const height = w.hf.heightAt(x,z);
    if (w.hf.waterTop(x,height,z) <= height && safe(x,z)) return { x,z };
  }
}
