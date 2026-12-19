// Expansion follows the physical structures and transfers. Work that leaves the
// recipe walk is not evidence that a building went up.
import type { Project } from "../../shared/autopilot/projects.ts";
import type { EntityRecord } from "../records.ts";
import type { ServerWorld } from "../world.ts";
import type { EeState } from "./ee.ts";
import { firsts } from "./catalogue.ts";
import { localPlaces } from "./settlement.ts";
import type { Goal } from "./goals.ts";

export const programme: Record<string, readonly [string, string]> = Object.assign(Object.create(null), {
  upgrade: ["Industrial workshop", "Process more ore on each visit"],
  foundry: ["Industrial workshop", "Process more ore on each visit"],
  warehouse: ["Warehouse", "Make room in the working boxes"],
  "second-vault": ["Second vault", "Make room to clear out the chests"],
  "tek-vault": ["Tek vault", "Hold seven vaults' worth in one"],
  "tek-store": ["Tek dedicated storage", "One box for each bulk resource"],
  spares: ["Spare metal tools", "Leave a second set at home"],
  keep: ["Roof and landing deck", "Provide a clear place to land"],
  camp: ["Field settlement", "Store goods where they are gathered"],
  pad: ["Collection outpost", "Shorten the next supply run"],
  funding: ["Teleporter pair", "Save for a pad and power at both ends"],
  link: ["Teleporter pair", "Move loads between powered bases"],
  collection: ["Transport collection", "Bring home a new animal or car"],
  tame: ["Animal supplies", "Prepare for the next tame"],
  plate: ["Metal cladding", "Reinforce existing buildings"],
  house: ["Home extension", "Complete the next home stage"],
} satisfies Record<string, readonly [string, string]>);

/** Start the landing deck before spare waystations once there is regular
 * traffic. Further identical outbuildings need evidence of a growing route. */
export function nextBuilding(available: readonly Project[], flights: boolean, deliveries: number, busy: boolean) {
  if (flights && (deliveries >= 2 || busy)) {
    const first = available.find(p => p.key === "warehouse" || p.key === "keep");
    if (first) return first;
  }
  return available.find(p => {
    if (p.key.startsWith("waystation-")) return +p.key.slice("waystation-".length) <= 2 + Math.floor(deliveries / 3);
    return true;
  });
}

export type Supply = { item: string; required: number; available: number; reserved: number; incoming: number };
export interface Detail {
  key: string;
  stage: string;
  supplies: Supply[];
  where?: { x: number; z: number };
  blocker?: string;
}
// The UI shows the latest physical count. Persisted stock promises are never
// used as permission to take an item after a restart.
const details = new WeakMap<EntityRecord, { map: number; rows: Map<string, Detail> }>();
export function publish(me: EntityRecord, map: number, rows: Detail[]): void {
  details.set(me, { map, rows: new Map(rows.map(row => [row.key, row])) });
}
export function detail(me: EntityRecord, map: number, key: string) {
  const book = details.get(me);
  return book?.map === map ? book.rows.get(key) : undefined;
}

export function improvements(w: ServerWorld, me: EntityRecord, st: EeState, powered: (pid: number) => boolean): Set<string> {
  const built = new Set((st.site?.works ?? []).filter(b => b.done && !b.left).map(b => b.key));
  const fields = localPlaces(me, w);
  if (fields.some(s => s.camp?.done && !s.camp.left)) built.add("camp");
  if (fields.filter(s => s.link?.reviewed && s.link.generator && s.link.pad && powered(s.link.generator)).length >= 2) built.add("link");
  for (const entry of firsts.list(me)) built.add("collection-" + entry.kind);
  return built;
}

export function ordered(active: string | undefined, list: readonly Goal[]): Goal[] {
  // Keep both a short job and the large investment visible, even in a long
  // list of recurring stock orders. Never displace a player's paused project.
  const ready = list.find(g => !g.completed && !g.blocked && g.priority !== "paused" && !g.missing.length);
  const stage = (g: Goal) => g.key === active ? 0 : g.priority === "first" ? 1 : g === ready ? 2 :
    g.priority || g.horizon === "later" ? 3 : programme[g.key] || g.key === "project" ? 4 : 5;
  return [...list].sort((a, b) => stage(a) - stage(b));
}
