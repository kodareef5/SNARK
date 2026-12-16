// Permanent provenance lives on the animal. A full list of recent catches can expire without changing
// which balls may be moved. A player-owned ball of exactly the same species and level remains theirs.
import { part, type Records, type EntityRecord } from "../records.ts";
import { saved } from "../saved.ts";
import type { HomeSite } from "./homestead.ts";

export const caughtBy = part(() => ({ pid: 0 }));
saved({
  name: "ee_caught_by",
  has: rec => !!rec.part(caughtBy)?.pid,
  write(rec, w) { w.uint53(rec.part(caughtBy)!.pid); },
  read(rec, r) { rec.own(caughtBy).pid = r.uint53(); },
});

export function rememberCatch(records: Records, me: EntityRecord, animal: EntityRecord): void {
  if (animal.part(caughtBy)?.pid || !me.team || animal.team !== me.team) return;
  animal.own(caughtBy).pid = me.pid;
  records.dirty.add(animal.pid);
}

export function migrateCatches(records: Records, me: EntityRecord, site: HomeSite, ids: readonly string[]): void {
  for (const t of site.tames ?? []) {
    const animal = t.pid ? records.byPid.get(t.pid) : undefined;
    if (animal && ids[animal.kind] === t.species) rememberCatch(records, me, animal);
  }
}
