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
  priority?: "first" | "paused";
}

const counts = (a: Goal["missing"]) => Array.isArray(a) && a.length <= 16 &&
  a.every(v => Array.isArray(v) && identifier(v[0]) && whole(v[1]));
export const goals = memory<Goal>("goals", 16384, 24, g => !!g && identifier(g.key) && whole(g.map) && identifier(g.item) &&
  horizons.includes(g.horizon) && counts(g.missing) && counts(g.reserved) && whole(g.started) && whole(g.updated) &&
  whole(g.progress) && whole(g.review) && typeof g.blocked === "boolean" &&
  (g.priority === undefined || g.priority === "first" || g.priority === "paused"),
  (g, delta) => {
    g.started = moved(g.started, delta);
    g.updated = moved(g.updated, delta);
    g.progress = moved(g.progress, delta);
    g.review = moved(g.review, delta);
  });

interface Want { key: string; item: number; lacks?: ReadonlyMap<number, number>; away?: number }

export function observeGoals(w: ServerWorld, records: Records, me: EntityRecord, wants: readonly Want[]): void {
  const before = goals.list(me);
  if (!wants.length || before[0]?.map === w.mapHash && w.tick - before[0].updated < 15 * TICK_RATE) return;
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
    next.push({ key, item, map: w.mapHash, missing, reserved: old?.reserved ?? [],
      horizon: key === "pad" ? "later" : !next.length ? "now" : "session",
      started: old?.started ?? w.tick, progress: progress ? w.tick : old?.progress ?? 0, updated: w.tick,
      blocked, review: blocked ? old?.review || w.tick + 300 * TICK_RATE : 0, priority: old?.priority });
  }
  // Keep a paused or out-of-scope job for when its prerequisites return.
  const kept = before.filter(old => old.map !== w.mapHash || !next.some(g => g.key === old.key));
  const rows = [...next, ...kept];
  while (!goals.replace(me, rows)) {
    const i = rows.findLastIndex(g => !g.priority && !g.reserved.length && !next.includes(g));
    if (i < 0) return;
    rows.splice(i, 1);
  }
  records.dirty.add(me.pid);
}
