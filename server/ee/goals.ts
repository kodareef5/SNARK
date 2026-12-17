// Remember the actual production walk. A change of queue or a death does not change a project's identity.
import { TICK_RATE } from "../../shared/coords.ts";
import type { EntityRecord, Records } from "../records.ts";
import { moved } from "../saved.ts";
import type { ServerWorld } from "../world.ts";
import { identifier, memory, whole } from "./memory.ts";

const horizons = ["now", "session", "later"] as const;
export interface Goal {
  key: string;
  map: number;
  item: string;
  horizon: typeof horizons[number];
  missing: [string, number][];
  reserved: [string, number][];
  started: number;
  updated: number;
  progress: number;
  blocked: boolean;
  review: number;
  why?: string;
  milestone?: string;
  completed?: number;
  /** Confirmed against possessions or the actual building. */
  verified?: boolean;
  priority?: "first" | "paused";
}

const counts = (a: Goal["missing"]) => Array.isArray(a) && a.length <= 16 &&
  a.every(v => Array.isArray(v) && identifier(v[0]) && whole(v[1]));
export const goals = memory<Goal>("goals", 16384, 24, g => !!g && identifier(g.key) && whole(g.map) && identifier(g.item) &&
  horizons.includes(g.horizon) && counts(g.missing) && counts(g.reserved) && whole(g.started) && whole(g.updated) &&
  whole(g.progress) && whole(g.review) && typeof g.blocked === "boolean" &&
  (g.verified === undefined || typeof g.verified === "boolean") && (g.completed === undefined || whole(g.completed)) && (!g.why || identifier(g.why)) && (!g.milestone || identifier(g.milestone)) &&
  (g.priority === undefined || g.priority === "first" || g.priority === "paused"),
  (g, delta) => {
    if (g.completed) g.completed = moved(g.completed, delta);
    g.started = moved(g.started, delta);
    g.updated = moved(g.updated, delta);
    g.progress = moved(g.progress, delta);
    g.review = moved(g.review, delta);
  });

interface Want { reserve?: [number, number][]; key: string; item: number; lacks?: ReadonlyMap<number, number>; away?: number }

export function observeGoals(w: ServerWorld, records: Records, me: EntityRecord, wants: readonly Want[], finished: ReadonlySet<string> = new Set()): void {
  const before = goals.list(me);
  if ((!wants.length && !finished.size) || before[0]?.map === w.mapHash && w.tick - before[0].updated < 15 * TICK_RATE &&
    before[0].key === wants[0]?.key && before[0].item === w.reg.ids[wants[0]!.item]) return;
  const next: Goal[] = [];
  for (const want of wants) {
    const { key } = want, item = w.reg.ids[want.item]!;
    if (!identifier(key) || !identifier(item) || next.some(g => g.key === key)) continue;
    const old = before.find(g => g.map === w.mapHash && g.key === key);
    const missing: Goal["missing"] = [];
    for (const [k, n] of want.lacks ?? []) {
      const name = w.reg.ids[k];
      if (identifier(name) && n > 0) missing.push([name, Math.ceil(n)]);
      if (missing.length === 16) break;
    }
    const progress = old?.item === item && old.missing.some(([id, n]) => (missing.find(([k]) => id === k)?.[1] ?? 0) < n);
    const blocked = !Number.isFinite(want.away);
    next.push({ key, item, map: w.mapHash, missing, reserved: want.reserve?.map(([k,n]) => [w.reg.ids[k]!, n]) ?? [],
      why: key === "upgrade" ? "capacity" : key === "pad" ? "expansion" : "production",
      milestone: blocked ? "prerequisite" : missing.length ? "supply" : "assemble",
      horizon: ["upgrade", "pad", "link"].includes(key) ? "later" : !next.length ? "now" : "session",
      started: old?.completed ? w.tick : old?.started ?? w.tick, progress: progress ? w.tick : old?.completed ? 0 : old?.progress ?? 0, updated: w.tick,
      blocked, review: blocked ? old?.review || w.tick + 300 * TICK_RATE : 0, priority: old?.priority });
  }
  // Keep a paused or out-of-scope job for when its prerequisites return.
  const kept = before.filter(old => old.map !== w.mapHash || !next.some(g => g.key === old.key))
    .flatMap(old => {
      if (old.map !== w.mapHash || old.completed && old.verified) return [old];
      if (finished.has(old.key)) return [{ ...old, completed: w.tick, verified: true, reserved: [], missing: [], blocked: false }];
      // Leaving the scope of a bill (access, policy, or a missing site) is
      // not a completion. Keep explicit orders until the player clears them.
      if (!old.priority) return [];
      return old.blocked && !old.completed && !old.reserved.length ? [old] :
        [{ ...old, completed: undefined, blocked: true, reserved: [] }];
    });
  if (!next.length && kept.length === before.length && kept.every((row, i) => row === before[i])) return;
  const rows = [...next, ...kept];
  while (!goals.replace(me, rows)) {
    const i = rows.findLastIndex(g => !g.priority && !g.reserved.length && !next.includes(g));
    if (i < 0) return;
    rows.splice(i, 1);
  }
  records.dirty.add(me.pid);
}

/** Recompute the hold against actual stock. A finished income upgrade may borrow it.
 * No goods move and a shortage of another ingredient releases the budget. */
export function reserveFor(want: { away?: number; lacks?: ReadonlyMap<number, number> }, stock: ReadonlyMap<number, number>,
  released: boolean, scarce: ReadonlySet<number>): [number, number][] {
  if (released || !Number.isFinite(want.away) || want.lacks?.size !== 1) return [];
  const [item, need] = want.lacks.entries().next().value!;
  if (!scarce.has(item) || need < 1) return [];
  const hold = Math.floor((stock.get(item) ?? 0) * .3);
  return hold > 0 ? [[item, hold]] : [];
}
