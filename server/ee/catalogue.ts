// The collection records firsts, never the contents of another player's boxes.
import type { EeGuide } from "../../shared/net/ee.ts";
import { isSkateboard, isWheelVehicle } from "../../shared/sim/vehicle.ts";
import type { EntityRecord } from "../records.ts";
import type { ServerWorld } from "../world.ts";
import type { HomeSite } from "./homestead.ts";
import { identifier, memory, whole } from "./memory.ts";

interface First { kind: string; best: number }
export const firsts = memory<First>("collection", 16384, 192, r => !!r && identifier(r.kind) && whole(r.best));
const target = memory<string>("wish", 128, 1, identifier);

export function recordKind(me: EntityRecord, kind: string, level: number): void {
  const rows = firsts.list(me);
  if ((rows.find(r => r.kind === kind)?.best ?? -1) < level)
    firsts.replace(me, [{ kind, best: level }, ...rows.filter(r => r.kind !== kind)]);
  if (wish(me) === kind) target.replace(me, []);
}

export function wish(me: EntityRecord): string | undefined {
  return target.list(me)[0];
}

const kinds = new WeakMap<ServerWorld["reg"], string[]>();
export function carKinds({ reg }: ServerWorld): string[] {
  if (!kinds.has(reg)) kinds.set(reg, reg.ids.filter((k,i) => {
    const v = reg.vehicle[i];
    return v && identifier(k) && isWheelVehicle(v) && !isSkateboard(v) && !v.noBall && !v.spec.kingpin && v.seats.some(s => s.driver);
  }).sort());
  return kinds.get(reg)!;
}

/** The kind of car he was asked for, if what he was asked for is a car. */
export function carWish(w: ServerWorld, me: EntityRecord): string | undefined {
  const kind = wish(me);
  return kind && carKinds(w).includes(kind) ? kind : undefined;
}

export function requestKind(w: ServerWorld, me: EntityRecord, animals: readonly string[], id: string): boolean {
  if (id === "cancel") return target.replace(me, []);
  if (!id.includes(":")) id = "core:" + id;
  return (carKinds(w).includes(id) || animals.includes(id)) && target.replace(me, [id]);
}

const pages = new WeakMap<EntityRecord, number>();
export function collection(w: ServerWorld, me: EntityRecord, site: HomeSite | undefined, animals: readonly string[], page?: number): EeGuide["collection"] {
  const cars = carKinds(w), best = new Map(firsts.list(me).map(f => [f.kind, f.best]));
  for (const t of site?.tames ?? []) best.set(t.species, Math.max(t.level, best.get(t.species) ?? 0));
  const keys = [...new Set([...animals, ...cars, ...best.keys()])];
  const count = Math.ceil(keys.length / 6);
  if (!count) return;
  const at = Math.max(0, Math.min(count - 1, page ?? pages.get(me) ?? 0));
  if (page !== undefined) pages.set(me, at);
  return { page: at, pages: count, wish: wish(me) ?? "", rows: keys.slice(at * 6, at * 6 + 6).map(kind => ({
    kind, car: cars.includes(kind), level: best.get(kind) ?? 0,
    seen: site?.finds?.some(f => f.species === kind) ?? false,
  })) };
}
