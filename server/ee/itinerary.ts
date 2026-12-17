// A station round, an errand and a supply drop compete for the same minutes.
// Survival, player permissions and recovery have already been decided when a bid gets here.
import type { Purpose } from "./agenda.ts";
import { connect } from "./agenda.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { recent } from "./voyage.ts";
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
  purpose: Purpose;
  override?: number;
  retry?: number;
  first?: boolean;
  shortage?: number;
  shared?: number;
  distance?: number;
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

const source = new Map([["street", "core:silica_pearls"], ["clams", "core:silica_pearls"], ["trap", "core:chitin"]]);
const tripKeys = new Set(["street", "clams", "trap", "salvage", "drops", "tame", "relay", "scout", "away", "survey", "gather"]);
export const trip = (key: string) => tripKeys.has(key) || key.startsWith("stock-") || key.startsWith("hunt-");
const distance = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z);

export function estimate(me: EntityRecord, world: ServerWorld, here: Spot, home: Spot, bid: Candidate,
  open: readonly Goal[], flying: boolean, pads: readonly Spot[] = []): Estimate {
  const a = bid.action, route = a.voyage, item = route?.want[0]?.[0] ?? source.get(bid.key) ?? a.item ?? (a.material ? "core:" + a.material : undefined);
  const where = route?.where ?? a.destination ?? a, metres = distance(here, where) + distance(where, home);
  const past = item && recent(world, me, where, bid.key, item);
  const speed = flying && metres > 100 ? 12 : 4;
  const travel = (from: Spot, to: Spot) => {
    let time = distance(from, to) / speed;
    for (const start of pads) for (const end of pads) if (start !== end) {
      time = Math.min(time, 15 + (distance(from, start) + distance(end, to)) / speed);
    }
    return time;
  };
  const seconds = (route?.work ?? 20) + (route?.unload ?? 0) + travel(here, where) + travel(where, home) + Math.max(0, a.packing ?? 0);
  const minutes = (past ? (seconds + past.seconds) / (1 + past.trips) : seconds) / 60;
  const history = atlas.list(me).find(r => r.map === world.mapHash && r.x === Math.floor(where.x / REGION) && r.z === Math.floor(where.z / REGION));
  const income = history?.yields.find(row => row[0] === item);
  const expected = route?.expected.find(([k]) => k === item)?.[1] ?? (income?.[2] ? income[1] / income[2] : Math.max(1, a.amount ?? 1));
  const amount = past ? (expected + past.amount) / (1 + past.trips) : expected;
  const risk = Math.min(.8, (a.risk ?? 0) + metres / 100000);
  const chances = open.filter(g => g.missing.some(([k]) => k === item || route?.expected.some(([name, gain]) => name === k && gain > 0)));
  const closest = Math.min(...chances.map(g => g.missing.find(([k]) => k === item)?.[1] ?? Infinity));
  const chance = (1 - risk) * (Number.isFinite(closest) ? Math.min(1, amount / closest) : .5);
  return { item, amount, minutes, risk, chance, projects: chances.length, first: chances.some(g => g.priority === "first") };
}

export function rankTrips(world: ServerWorld, me: EntityRecord, here: Spot, home: Spot, bids: Candidate[], flying: boolean, works?: import("./industry.ts").Look, pads?: readonly Spot[]): void {
  const open = goals.list(me).filter(g => g.map === world.mapHash && !g.completed && g.priority !== "paused" && world.tick - g.updated <= 60 * TICK_RATE);
  for (const bid of bids) {
    if (trip(bid.key)) bid.estimate = estimate(me, world, here, home, bid, open, flying, pads);
  }
  connect(bids, open, works);
}
