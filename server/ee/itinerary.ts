// A station round, an errand and a supply drop compete for the same minutes.
// Survival, player permissions and recovery have already been decided when a bid gets here.
import { TICK_RATE } from "../../shared/coords.ts";
import { REGION, atlas } from "./atlas.ts";
import type { Goal } from "./goals.ts";
import { goals } from "./goals.ts";
import type { EntityRecord } from "../records.ts";
import type { ServerWorld } from "../world.ts";
import type { Assignment } from "./work.ts";

type Spot = { x: number; z: number };
export interface Candidate {
  key: string;
  when: string;
  score: number;
  action: Assignment;
  remaining: number;
  estimate?: Estimate;
}
export interface Estimate {
  item?: string;
  amount: number;
  minutes: number;
  risk: number;
  chance: number;
  projects: number;
  first: boolean;
}

const source = new Map([["street", "core:silica_pearls"], ["clams", "core:silica_pearls"], ["trap", "core:chitin"], ["salvage", "core:silica_pearls"]]);
const tripKeys = new Set(["street", "clams", "trap", "salvage", "drops", "tame", "relay", "scout", "away", "survey", "gather"]);
export const trip = (key: string) => tripKeys.has(key) || key.startsWith("stock-") || key.startsWith("hunt-");
const distance = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z);

export function estimate(me: EntityRecord, world: ServerWorld, here: Spot, home: Spot, bid: Candidate,
  open: readonly Goal[], flying: boolean): Estimate {
  const a = bid.action, item = source.get(bid.key) ?? a.item ?? (a.material ? "core:" + a.material : undefined);
  const where = a.destination ?? a, metres = distance(here, where) + distance(where, home);
  const minutes = (20 + metres / (flying && metres > 100 ? 12 : 4) + Math.max(0, a.packing ?? 0)) / 60;
  const history = atlas.list(me).find(r => r.map === world.mapHash && r.x === Math.floor(where.x / REGION) && r.z === Math.floor(where.z / REGION));
  const income = history?.yields.find(row => row[0] === item);
  const amount = income ? income[1] / income[2] : Math.max(1, a.amount ?? 1);
  const risk = Math.min(.8, (a.risk ?? 0) + metres / 100000);
  const chances = open.filter(g => g.missing.some(([k]) => k === item));
  const closest = Math.min(...chances.map(g => g.missing.find(([k]) => k === item)![1]));
  const chance = (1 - risk) * (Number.isFinite(closest) ? Math.min(1, amount / closest) : .5);
  return { item, amount, minutes, risk, chance, projects: chances.length, first: chances.some(g => g.priority === "first") };
}

export function rankTrips(world: ServerWorld, me: EntityRecord, here: Spot, home: Spot, bids: Candidate[], flying: boolean): void {
  const open = goals.list(me).filter(g => g.map === world.mapHash && g.priority !== "paused" && world.tick - g.updated <= 60 * TICK_RATE);
  for (const bid of bids) {
    if (!trip(bid.key) || bid.score >= 90 || bid.score <= 2) continue;
    const e = bid.estimate = estimate(me, world, here, home, bid, open, flying);
    // Leave the starter's pack and any urgent chores alone. A long, proven trip for a shared shortage can win.
    const bonus = Math.min(4, e.projects) + (e.first ? 9 : 0) + 2 * e.chance + Math.min(2, Math.log2(1 + e.amount / e.minutes) / 5);
    bid.score = Math.min(89, bid.score + bonus - 4 * e.risk - Math.min(5, e.minutes / 3));
  }
}
