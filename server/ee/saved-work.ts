// The server may read a queue from an older release. Reject incomplete jobs before they can take control.
import { order } from "./agenda.ts";
import { identifier } from "./memory.ts";
import type { EeState } from "./ee.ts";
import { validSweep } from "./foraging.ts";
import type { ProductionTask } from "./production.ts";
import type { Assignment } from "./work.ts";

const interruptions = new Set(["flee", "drink", "pantry", "forage", "loot"]);

export function interrupts(a: Assignment | undefined): boolean {
  return !!a?.auto && interruptions.has(a.auto);
}

function durable(a: Assignment): boolean {
  return !interrupts(a) && a.auto !== "away" && a.auto !== "recover";
}

// The mind decides urgent needs again on return. The interrupted work keeps its place.
export function resumable(st: EeState): Assignment | undefined {
  if (st.active) return st.queue.find(durable);
  return st.paused && durable(st.paused) ? st.paused : undefined;
}

export function playerOrders(st: EeState): Assignment[] {
  const queue = st.manual ?? st.queue;
  return queue.every(durable) ? queue : queue.filter(durable);
}

// Older saves included acts whose shapes are never valid as player orders.
export function savedInterruption(value: unknown): boolean {
  const a = value as Assignment;
  if (!a || durable(a)) return false;
  if (a.auto === "pantry" && a.mode === "take") return !!a.target && validOrder({ ...a, mode: "stock" });
  if (a.auto === "away" && a.mode === "pack" && a.amount === undefined) {
    return !!a.material && ["wood", "thatch", "stone"].includes(a.material) && a.item === "core:" + a.material && validOrder({ ...a, amount: 1 });
  }
  return validOrder(a);
}

const modes = new Set(["trip", "gather", "pack", "clear", "make", "build", "stock", "keep", "haul", "repair", "settle", "empty", "sort", "storage"]);
const amount = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const point = (v: { x: number; z: number }) => !!v && Number.isFinite(v.x) && Number.isFinite(v.z);
const stacks = (v: unknown) => Array.isArray(v) && v.every(row =>
  Array.isArray(row) && row.length === 2 && amount(row[0]) && row[0] > 0 && amount(row[1]));

function task(t: ProductionTask): boolean {
  if (!t || !["make", "build", "repair", "works", "project"].includes(t.mode) || !amount(t.item) || !amount(t.plan) || !amount(t.amount)) return false;
  if (t.link !== undefined && (typeof t.link !== "string" || !/^[a-z0-9_-]{1,64}$/.test(t.link) || !t.autopilot || t.mode !== "project" || t.field)) return false;
  if (t.field !== undefined && (typeof t.field !== "string" || !/^[a-z0-9_-]{1,64}$/.test(t.field) || !t.autopilot || t.mode !== "project")) return false;
  if (t.anchor !== undefined && !point(t.anchor)) return false;
  if ([t.made, t.home, t.slot, t.cursor, t.retry, t.deferred, t.fire].some(n => n !== undefined && !amount(n))) return false;
  if ([t.retried, t.autopilot, t.noBuild, t.noProcess, t.noStores].some(v => v !== undefined && typeof v !== "boolean")) return false;
  const p = t.pending;
  return p === undefined || !!p && amount(p.pid) && p.pid > 0 && amount(p.item) && p.item > 0 && amount(p.count)
    && p.count > 0 && amount(p.total) && p.count <= p.total && amount(p.before) && amount(p.until)
    && typeof p.fired === "boolean" && typeof p.lit === "boolean" && !!p.prior && typeof p.prior === "object"
    && !Array.isArray(p.prior) && Object.values(p.prior).every(amount);
}

/** Analytics and itinerary hints are optional. Preserve an otherwise valid
 * saved job, without using malformed destinations or untrusted receipt rows. */
export function readHints(a: Assignment): Assignment {
  const { intent, voyage, destination } = a;
  const positive = (n: number) => Number.isFinite(n) && n > 0;
  const rows = (list: [string, number][]) => Array.isArray(list) && list.length <= 32 &&
    list.every(p => Array.isArray(p) && p.length === 2 && identifier(p[0]) && positive(p[1]));
  if (intent !== undefined && (!intent || !identifier(intent.project) || !order.includes(intent.purpose) ||
      !["deliver", "build", "produce", "reach", "restore"].includes(intent.result) || !amount(intent.amount) ||
      intent.item !== undefined && !identifier(intent.item) || intent.via !== undefined && !identifier(intent.via) ||
      intent.minutes !== undefined && (!Number.isFinite(intent.minutes) || intent.minutes < 0))) delete a.intent;
  if (voyage !== undefined && (!voyage || !point(voyage.where) || !rows(voyage.want) || !voyage.want.length ||
      !rows(voyage.expected) || !amount(voyage.work) || !amount(voyage.unload) ||
      voyage.ref !== undefined && !amount(voyage.ref))) delete a.voyage;
  if (destination !== undefined && !point(destination)) delete a.destination;
  return a;
}

export function validOrder(value: unknown): value is Assignment {
  const a = value as Assignment;
  if (a?.auto !== undefined && (typeof a.auto !== "string" || !a.auto || a.auto.length > 40)) return false;
  if (a?.mode === "take" && a.auto === "relay") return !!a.target && validOrder({ ...a, mode: "stock" });
  if (a?.project === "outpost") {
    if (a.mode !== "settle" || a.tier !== "stone" && a.tier !== "metal") return false;
  } else if (a?.project !== undefined && (a.tier !== "metal" || !["vault", "compound", "tek"].includes(a.project))) return false;
  if (!point(a) || !modes.has(a.mode) || typeof a.label !== "string") return false;
  if (a.y != null && !Number.isFinite(a.y) || a.reach !== undefined && (!Number.isFinite(a.reach) || a.reach <= 0)) return false;
  if ([a.amount, a.done, a.plan, a.carrier, a.deposit, a.trips, a.stored, a.target].some(n => n !== undefined && !amount(n))) return false;
  if ([a.fly, a.known, a.landmark, a.started, a.preparing, a.failed, a.starter, a.menu].some(b => b !== undefined && typeof b !== "boolean")) return false;
  if (a.amount !== undefined && (!a.amount || a.amount > 10000 && a.mode !== "build")) return false;
  if (a.material !== undefined && typeof a.material !== "string" || a.item !== undefined && typeof a.item !== "string") return false;
  if (["gather", "pack", "clear"].includes(a.mode) && !a.material) return false;
  if (["make", "stock", "keep", "haul"].includes(a.mode) && (!a.item || !a.amount)) return false;
  if (a.deposit && (!a.item || a.mode === "sort" && !a.target)) return false;
  if (a.mode === "build" && !a.plan || a.mode === "pack" && !a.amount) return false;
  if (a.starter && a.mode !== "storage") return false;
  if (a.mode === "settle" && a.tier !== "wood" && a.tier !== "stone" && a.tier !== "metal") return false;
  if (a.task !== undefined && !task(a.task) || a.house !== undefined && (!task(a.house) || a.house.mode !== "build")) return false;
  if (a.tools !== undefined && (!Array.isArray(a.tools) || a.tools.length > 2 || !a.tools.every(t => task(t) && t.mode === "make"))) return false;
  if (a.material === "all" && a.mode !== "gather") return false;
  if (a.sweep !== undefined && (a.material !== "all" || !validSweep(a.sweep))) return false;
  if (a.cargo !== undefined && !stacks(a.cargo)) return false;
  const relay = a.relay;
  return relay === undefined || !!relay && amount(relay.pid) && stacks(relay.stacks) &&
    (relay.reserve === undefined || Array.isArray(relay.reserve) && relay.reserve.length === relay.stacks.length && relay.reserve.every(amount));
}
