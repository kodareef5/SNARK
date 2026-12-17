// Observation history is personal. A resource's known location is not evidence that a particular trip paid.
import { TICK_RATE } from "../../shared/coords.ts";
import type { EntityRecord, Records } from "../records.ts";
import { moved } from "../saved.ts";
import type { ServerWorld } from "../world.ts";
import { identifier, memory, whole } from "./memory.ts";

export const REGION = 512;
export interface Attempt {
  source: string;
  item: string;
  trips: number;
  amount: number;
  seconds: number;
  misses: number;
  tick: number;
  state: "success" | "empty" | "access";
}
export interface Visit {
  attempts?: Attempt[];
  map: number;
  x: number;
  z: number;
  seen: number;
  yields: [string, number, number][];
}
export const atlas = memory<Visit>("atlas", 24576, 160, a => !!a && whole(a.map) && whole(a.x) && whole(a.z) &&
  (a.attempts === undefined || Array.isArray(a.attempts) && a.attempts.length <= 4 && a.attempts.every(r =>
    !!r && identifier(r.source) && identifier(r.item) && whole(r.tick) && whole(r.trips) && r.trips > 0 &&
    whole(r.amount) && whole(r.seconds) && r.seconds > 0 && whole(r.misses) && ["success", "empty", "access"].includes(r.state))) &&
  whole(a.seen) && Array.isArray(a.yields) && a.yields.length <= 8 &&
  a.yields.every(v => Array.isArray(v) && identifier(v[0]) && whole(v[1]) && whole(v[2])),
  (a, d) => { a.seen = moved(a.seen, d); for (const r of a.attempts ?? []) r.tick = moved(r.tick, d); });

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
  const rows = [{ map, x, z, yields, attempts: was?.attempts, seen: w.tick }, ...list.filter(a => a !== was)].slice(0, atlas.limit);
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

/** Scout one new district during a genuine gap in work. No visits are recorded here.
 * A flight can be interrupted, so only the survivor's position counts in the atlas. */
export function surveyNearby(w: ServerWorld, me: EntityRecord, home: { x: number; z: number },
  safe: (x: number, z: number) => boolean, mailboxes: readonly { x: number; z: number }[] = []) {
  const seen = atlas.list(me).filter(r => r.map === w.mapHash);
  const x0 = Math.floor(home.x / REGION), z0 = Math.floor(home.z / REGION);
  let best: { x: number; z: number } | undefined, least = REGION * 6;
  const consider = (x: number, z: number) => {
    if (x < 3 || z < 3 || x > w.hf.sizeX - 12 || z > w.hf.sizeZ - 12) return;
    const distance = Math.hypot(home.x - x, home.z - z);
    if (distance >= least || distance < 150) return;
    const i = Math.floor(x / REGION), j = Math.floor(z / REGION);
    if (i === x0 && j === z0 || seen.some(r => r.x === i && r.z === j)) return;
    const y = w.hf.heightAt(x, z);
    if (w.hf.waterTop(x, y, z) > y || !safe(x, z)) return;
    best = { x, z };
    least = distance;
  };
  // Only make a longer trip for a mapped supply stop. A bare survey stays close to home.
  // Street.plan still checks access on arrival and searches the post by hand.
  for (const { x, z } of mailboxes) consider(x, z);
  if (best && least < REGION * 3) return best;
  least = REGION * 3;
  for (let i = x0 - 3; i <= x0 + 3; i++) for (let j = z0 - 3; j <= z0 + 3; j++)
    consider((i + .5) * REGION, (j + .5) * REGION);
  return best;
}

/** Where an automatic expedition had to turn back. No inference about what lies ahead.
 * A failed approach rests for an hour, leaving the same job available from other sources. */
type Turn = { map: number; x: number; z: number; until: number };
const turns = memory<Turn>("turns", 2048, 16, a => !!a && whole(a.map) && whole(a.until) &&
  Number.isFinite(a.x) && Number.isFinite(a.z), (a, d) => { a.until = moved(a.until, d); });

export function turnedBack(w: ServerWorld, records: Records, me: EntityRecord, x: number, z: number,
  home: { x: number; z: number }): void {
  if (Math.hypot(x - home.x, z - home.z) < 300) return;
  const map = w.mapHash, until = w.tick + 3600 * TICK_RATE;
  const old = turns.list(me).filter(a => a.until > w.tick && (a.map !== map || Math.hypot(x - a.x, z - a.z) > 120));
  if (turns.replace(me, [{ map, x, z, until }, ...old].slice(0, turns.limit))) records.dirty.add(me.pid);
}

export function retracing(w: ServerWorld, me: EntityRecord, home: { x: number; z: number }, x: number, z: number): boolean {
  const dx = x - home.x, dz = z - home.z, d2 = dx * dx + dz * dz;
  if (d2 < 150 * 150) return false;
  for (const a of turns.list(me)) {
    if (a.map !== w.mapHash || a.until <= w.tick) continue;
    const ax = a.x - home.x, az = a.z - home.z;
    if (ax * ax + az * az < 300 * 300) continue;
    const t = Math.min(1, (dx * ax + dz * az) / d2);
    if (t > 0 && Math.hypot(ax - dx * t, az - dz * t) < 150) return true;
  }
  return false;
}
