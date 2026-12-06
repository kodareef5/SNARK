// The tribe roster a cluster shares (server/tribe-store.ts): MaxNumberOfPlayersInTribe counts a tribe on every world, and
// the count and the joiner's place are one write.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PermissionStore } from "../../server/permissions/store.ts";
import { TribeStore } from "../../server/tribe-store.ts";
import { idOf } from "../../shared/ids.ts";

const dir = mkdtempSync(join(tmpdir(), "snark-tribe-store-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let files = 0;
const TEAM = (1 << 20) + 7;

/** Two worlds' rosters on one file, as a cluster's worlds share permissions.sqlite. */
function pair(): { one: TribeStore; two: TribeStore; stores: PermissionStore[] } {
  const path = join(dir, `${files++}.sqlite`);
  const stores = [new PermissionStore(path), new PermissionStore(path)];
  return { one: new TribeStore(stores[0]!, 1, () => 1), two: new TribeStore(stores[1]!, 2, () => 1), stores };
}

test("two worlds on one file: the join that would pass the cap is refused", () => {
  const { one, two, stores } = pair();
  expect(one.join(idOf(1, 1), "ada", TEAM, 3, 0)).toBe(0);
  expect(two.join(idOf(2, 1), "bob", TEAM, 3, 0)).toBe(1);
  expect(one.join(idOf(1, 2), "cy", TEAM, 3, 0)).toBe(2);
  expect([two.join(idOf(2, 2), "dee", TEAM, 3, 0), one.count(TEAM, 0), two.count(TEAM, 0)]).toEqual([-1, 3, 3]);
  // No cap takes anyone, and a world never counts fewer than it holds itself.
  expect([two.join(idOf(2, 2), "dee", TEAM, 0, 0), one.count(TEAM, 9)]).toEqual([3, 9]);
  for (const s of stores) s.close();
});

test("a member who leaves is counted out at once, and a lowered cap keeps everyone but takes no one", () => {
  const { one, two, stores } = pair();
  for (const n of [1, 2, 3]) one.join(idOf(1, n), `m${n}`, TEAM, 0, 0);
  one.setTeam(idOf(1, 3), "m3", TEAM + 1);
  expect(two.count(TEAM, 0)).toBe(2);
  expect(two.join(idOf(2, 1), "bob", TEAM, 3, 0)).toBe(2);
  // The cap is lowered below the tribe: its members stay, and the next is refused.
  expect([two.count(TEAM, 0), one.join(idOf(1, 4), "m4", TEAM, 2, 0), one.count(TEAM, 0)]).toEqual([3, -1, 3]);
  for (const s of stores) s.close();
});

test("rows a world put back from a backup no longer holds stop counting; those sent away by a transfer still count", () => {
  const { one, two, stores } = pair();
  one.join(idOf(1, 1), "ada", TEAM, 0, 0);
  one.join(idOf(1, 2), "gone", TEAM, 0, 0);
  one.join(idOf(1, 3), "away", TEAM, 0, 0);
  two.join(idOf(2, 1), "bob", TEAM, 0, 0);
  const swept = one.sweep((id, name) => id === idOf(1, 1) || name === "away");
  expect([swept, two.count(TEAM, 0)]).toEqual([1, 3]);
  for (const s of stores) s.close();
});
