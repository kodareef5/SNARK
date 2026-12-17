// The old HomeSite remains the construction plan. This is a survivor's book of places, including field stores.
// Inventories and access rights are always resolved again at use. A stock observation cannot authorise a transfer.
import { TICK_RATE } from "../../shared/coords.ts";
import type { EntityRecord, Records } from "../records.ts";
import { validWorks, type Works } from "./projects.ts";
import { moved } from "../saved.ts";
import type { ServerWorld } from "../world.ts";
import type { EeState } from "./ee.ts";
import { migrateCatches } from "./ownership.ts";
import { identifier, memory, point, whole } from "./memory.ts";

export const STAGES = ["found", "surveyed", "delivered", "camp", "outpost", "settlement"] as const;
const PURPOSES = ["home", "resource", "safety", "reach"] as const;
export interface Settlement {
  id: string;
  map: number;
  purpose: typeof PURPOSES[number];
  stage: typeof STAGES[number];
  ground: { x: number; z: number; y: number };
  boxes: number[];
  stations: number[];
  stock: [string, number][];
  deliveries: number;
  units: number;
  seen: number;
  resource?: string;
  camp?: Works;
  bed?: number;
  link?: { x: number; z: number; pad?: number; generator?: number; reviewed?: boolean };
}

const ids = (a: number[], max: number) => Array.isArray(a) && a.length <= max && a.every(n => whole(n) && n > 0);
export const settlements = memory<Settlement>("settlements", 32768, 12, s =>
  !!s && identifier(s.id) && whole(s.map) && PURPOSES.includes(s.purpose) && STAGES.includes(s.stage) &&
  (s.camp === undefined || validWorks([s.camp]) && s.camp.key === "field-camp") &&
  (s.bed === undefined || whole(s.bed)) &&
  (s.link === undefined || point(s.link) && (s.link.pad === undefined || whole(s.link.pad)) &&
    (s.link.generator === undefined || whole(s.link.generator)) && (s.link.reviewed === undefined || typeof s.link.reviewed === "boolean")) &&
  point(s.ground) && Number.isFinite(s.ground.y) && ids(s.boxes, 80) && ids(s.stations, 64) &&
  Array.isArray(s.stock) && s.stock.length <= 64 && s.stock.every(a => Array.isArray(a) && identifier(a[0]) && whole(a[1])) &&
  whole(s.deliveries) && whole(s.units) && whole(s.seen) && (s.resource === undefined || identifier(s.resource)),
  (s, delta) => { s.seen = moved(s.seen, delta); });

export function place(w: ServerWorld, id: string, purpose: Settlement["purpose"], x: number, z: number): Settlement {
  return { id, map: w.mapHash, purpose, stage: "found", ground: { x, z, y: w.hf.heightAt(x, z) },
    boxes: [], stations: [], stock: [], deliveries: 0, units: 0, seen: w.tick };
}

export function localPlaces(me: EntityRecord, w: ServerWorld): Settlement[] {
  return settlements.list(me).filter(s => s.map === w.mapHash);
}

/** Refresh a home from the same authorised survey that Industry already made. No extra inventory reads. */
export function surveyHome(w: ServerWorld, records: Records, me: EntityRecord, st: EeState, anchor: { x: number; z: number },
  boxes: readonly EntityRecord[], stations: ReadonlyMap<number, readonly EntityRecord[]>,
  loose: ReadonlyMap<EntityRecord, ReadonlyMap<number, number>>): void {
  const site = st.site, home = site ?? (st.home || st.anchored ? { x: st.homeX, z: st.homeZ } : undefined);
  if (!home || Math.hypot(anchor.x - home.x, anchor.z - home.z) > 70) return;
  const list = settlements.list(me), old = list.find(s => s.map === w.mapHash && s.purpose === "home");
  if (old && old.ground.x === home.x && old.ground.z === home.z && w.tick - old.seen < 30 * TICK_RATE) return;
  if (site) migrateCatches(records, me, site, w.reg.ids);
  const here = place(w, "home", "home", home.x, home.z);
  here.boxes = [...new Set(boxes.map(b => b.pid))].slice(0, 80);
  here.stations = [...new Set([...stations.values()].flatMap(a => a.map(r => r.pid)))].slice(0, 64);
  here.stage = site?.finished ? "settlement" : here.stations.length ? "outpost" : here.boxes.length ? "camp" : "surveyed";
  const held = new Map<string, number>();
  for (const [holder, goods] of loose) {
    if (holder === me) continue;
    for (const [item, count] of goods) {
      const id = w.reg.ids[item];
      if (identifier(id) && count > 0) held.set(id, (held.get(id) ?? 0) + count);
    }
  }
  here.stock = [...held].slice(0, 64);
  here.deliveries = old?.deliveries ?? 0;
  here.units = old?.units ?? 0;
  if (old?.link) here.link = old.link;
  const next = [here, ...list.filter(s => s !== old)];
  for (const job of site?.works ?? []) {
    if (!job.depot || !job.done) continue;
    const id = "depot-" + job.depot;
    const prior = next.find(s => s.map === w.mapHash && s.id === id);
    if (prior && prior.units === (job.delivered ?? 0)) continue;
    if (!prior && next.length >= settlements.limit) continue;
    const field = prior ? { ...prior } : place(w, id, "resource", job.x, job.z);
    field.boxes = [...new Set([job.depot, ...field.boxes])];
    field.resource = job.resource;
    field.units = job.delivered ?? 0;
    if (!prior?.camp) field.stage = field.units ? "delivered" : "surveyed";
    field.seen = w.tick;
    if (prior) next[next.indexOf(prior)] = field;
    else next.push(field);
  }
  if (settlements.replace(me, next)) records.dirty.add(me.pid);
}

/** Count a trip only once its load has actually entered home storage. */
export function bookDelivery(w: ServerWorld, records: Records, pid: number, depot: number, units: number): void {
  const me = records.byPid.get(pid);
  if (!me || !(units > 0)) return;
  let found = false;
  const places = settlements.list(me).map(s => {
    if (s.map !== w.mapHash || s.id !== "depot-" + depot) return s;
    found = true;
    const next = { ...s, deliveries: s.deliveries + 1, units: s.units + units, seen: w.tick };
    if (!s.camp) next.stage = "delivered";
    else if (s.camp.done && next.deliveries >= 2) next.stage = "settlement";
    return next;
  });
  if (found && settlements.replace(me, places)) records.dirty.add(me.pid);
}

/** One remote landing per map. A whole circuit counts once, only after its proceeds are
 * put away at home. Two paying voyages through the same stretch justify extending our reach. */
export function shoreDelivery(w: ServerWorld, records: Records, me: EntityRecord,
  home: { x: number; z: number }, bank: { x: number; z: number }, units: number): void {
  fieldDelivery(w, records, me, home, bank, units, "shore");
}

// Bulk crystal earns a depot on a shorter route than lightweight pearls.
// A single exploratory stop must not crowd out a productive coast.
export function fieldDelivery(w: ServerWorld, records: Records, me: EntityRecord,
  home: { x: number; z: number }, bank: { x: number; z: number }, units: number, id: "shore" | "salvage"): void {
  if (units < (id === "shore" ? 1 : 100) || Math.hypot(bank.x - home.x, bank.z - home.z) < (id === "shore" ? 2000 : 500)) return;
  const sites = localPlaces(me, w), old = sites.find(s => s.id === id);
  if (old && Math.hypot(old.ground.x - bank.x, old.ground.z - bank.z) > 800) return;
  if (sites.some(s => s !== old && s.purpose !== "home" && (s.camp || s.purpose === "reach" ||
      (s.id === "salvage" || s.id === "shore" ? s.deliveries >= 2 : s.units)))) return;
  const site = old ? { ...old } : place(w, id, "resource", bank.x, bank.z);
  if (w.hf.waterTop(site.ground.x, site.ground.y, site.ground.z) > site.ground.y) return;
  site.deliveries++;
  site.units += units;
  site.seen = w.tick;
  site.resource = id === "shore" ? "core:silica_pearls" : "core:crystal";
  if (!site.camp) site.stage = "delivered";
  const all = settlements.list(me);
  if (settlements.replace(me, old ? all.map(row => row === old ? site : row) : [...all, site])) records.dirty.add(me.pid);
}
