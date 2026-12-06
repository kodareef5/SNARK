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

test("the first save supplies the tribe and both worlds see a committed change", () => {
  const { one, two, stores } = pair();
  const ada = idOf(1, 1), bob = idOf(2, 1);
  const first = one.revision();
  expect(two.revision()).toEqual(first);
  one.seed(TEAM, "Raptors", ada, 101);
  const seeded = two.revision();
  expect(seeded.id).toBe(first.id);
  expect(seeded.revision).toBeGreaterThan(first.revision);
  two.seed(TEAM, "Cats", bob, 202);
  expect(two.revision()).toEqual(seeded);
  expect(two.row(TEAM)).toMatchObject({ name: "Raptors", owner_id: ada, owner_pid: 101 });
  expect(() => one.transaction(() => {
    one.rename(TEAM, "Foxes");
    one.owner(TEAM, bob, 202);
    throw new Error("undo");
  })).toThrow("undo");
  expect(two.revision()).toEqual(seeded);
  expect(two.row(TEAM)?.name).toBe("Raptors");
  one.rename(TEAM, "Herons");
  one.owner(TEAM, bob, 202);
  one.seed(TEAM + 1, "Cats", ada, 101);
  expect(two.rows([TEAM, TEAM + 2])).toEqual([{ team: TEAM, name: "Herons", owner_id: bob, owner_pid: 202, made: 1, renamed: 1 }]);
  for (const s of stores) s.close();
});

test("an old tribe keeps its owner and starts with its webhook off", () => {
  const store = new PermissionStore(":memory:");
  try {
    const db = store.open();
    db.exec("CREATE TABLE tribes (team INTEGER PRIMARY KEY, name TEXT NOT NULL, " +
      "owner_id TEXT NOT NULL, owner_pid INTEGER NOT NULL, made INTEGER NOT NULL, renamed INTEGER NOT NULL)");
    const ada = idOf(1, 1);
    db.query("INSERT INTO tribes VALUES (?, 'Owls', ?, 101, 1, 0)").run(TEAM, ada);
    const book = new TribeStore(store, 1, () => 2);
    expect(book.hook(TEAM)).toEqual({ name: "Owls", webhook: "" });
    expect(book.row(TEAM)?.owner_id).toBe(ada);
  } finally { store.close(); }
});

test("worlds share the owner's webhook and keep it out of ordinary tribe rows", () => {
  const { one, two, stores } = pair();
  try {
    const ada = idOf(1, 1), bob = idOf(2, 1);
    const first = "https://discord.com/api/webhooks/1234/first";
    const next = "https://discord.com/api/webhooks/5678/second";
    one.seed(TEAM, "Owls", ada, 101);
    const before = one.revision().revision;
    expect(one.setHook(TEAM, ada, first)).toBe(true);
    expect(two.hook(TEAM)).toEqual({ name: "Owls", webhook: first });
    expect(two.revision().revision).toBeGreaterThan(before);
    for (const row of [two.row(TEAM), ...two.rows([TEAM]), ...two.named("Owls"), ...two.named("owls")]) {
      expect(row).not.toHaveProperty("webhook");
    }
    two.owner(TEAM, bob, 202);
    expect(one.setHook(TEAM, ada, "")).toBe(false);
    expect(two.setHook(TEAM, bob, next)).toBe(true);
    const changed = one.revision();
    expect(one.clearHook(TEAM, first)).toBe(false);
    expect(one.revision()).toEqual(changed);
    expect(one.hook(TEAM)?.webhook).toBe(next);
    expect(one.clearHook(TEAM, next)).toBe(true);
    expect(two.clearHook(TEAM, next)).toBe(false);
    expect(two.hook(TEAM)?.webhook).toBe("");
  } finally { for (const store of stores) store.close(); }
});

test("worlds share each webhook's send interval and Discord's longer wait", () => {
  const { one, two, stores } = pair();
  try {
    const before = one.revision();
    expect(one.reservePost("1234", 1000, 3000)).toBe(0);
    expect(two.reservePost("1234", 1000, 3000)).toBe(4000);
    expect(two.reservePost("5678", 1000, 3000)).toBe(0);
    two.delayPost("1234", 9500);
    one.delayPost("1234", 5000);
    expect(one.reservePost("1234", 9499, 3000)).toBe(9500);
    expect(two.reservePost("1234", 9500, 3000)).toBe(0);
    expect(one.reservePost("1234", 9500, 3000)).toBe(12500);
    expect(stores[0]!.open().query("SELECT id FROM tribe_discord_posts").all()).toEqual([{ id: "1234" }]);
    expect(two.revision()).toEqual(before);
  } finally { for (const store of stores) store.close(); }
});

test("a kick survives a stale register write until the survivor joins again", () => {
  const { one, two, stores } = pair();
  const ada = idOf(1, 1), bob = idOf(2, 1);
  one.seed(TEAM, "Raptors", ada, 101);
  one.setTeam(ada, "ada", TEAM, 101);
  const original = { id: bob, name: "bob", world: 2, at: 94, team: TEAM, pid: 202 };
  stores[1]!.putKnown(original);
  expect(one.kick(ada, TEAM, bob)).toBe(false);
  expect(one.kick(bob, TEAM, ada)).toBe(true);
  expect(two.count(TEAM, 0)).toBe(1);
  stores[1]!.putKnown(original);
  expect(stores[1]!.issued(bob)?.team).toBe(0);
  expect(two.pending()).toEqual([{ id: bob, team: TEAM, at: 1, by: ada }]);
  expect(one.pending()).toEqual([]);
  expect(one.pending([TEAM])).toEqual(two.pending());
  expect(two.pending([TEAM + 1])).toEqual([]);
  two.setTeam(bob, "bob", TEAM + 1);
  stores[1]!.putKnown(original);
  expect(stores[1]!.issued(bob)?.team).toBe(TEAM + 1);
  expect(two.join(bob, "bob", TEAM, 1, 0)).toBe(-1);
  expect(one.out(bob, TEAM)).not.toBeNull();
  expect(two.join(bob, "bob", TEAM, 0, 0)).toBe(1);
  expect(one.out(bob, TEAM)).toBeNull();
  expect(two.members(TEAM)).toEqual([
    { id: ada, name: "ada", world: 1, at: 1, team: TEAM, pid: 101 },
    original,
  ]);
  for (const s of stores) s.close();
});

test("an old save and a stale invitation cannot bring back a tribe that ended", () => {
  const { one, two, stores } = pair();
  const ada = idOf(1, 1);
  one.seed(TEAM, "Raptors", ada, 101);
  const before = two.revision().revision;
  one.drop(TEAM);
  const after = two.revision().revision;
  expect(two.endedSince(before)).toEqual([TEAM]);
  expect(two.endedSince(after)).toEqual([]);
  two.seed(TEAM, "Raptors", ada, 101);
  expect(two.join(ada, "ada", TEAM, 0, 0)).toBe(-2);
  two.setTeam(ada, "ada", TEAM);
  expect([one.row(TEAM), one.count(TEAM, 0)]).toEqual([null, 0]);
  for (const s of stores) s.close();
});

test("two worlds cannot accept the same last place in an alliance", () => {
  const { one, two, stores } = pair();
  const here = one.alliances, away = two.alliances;
  for (const [i, name] of ["Herons", "Cats", "Foxes", "Owls"].entries()) {
    one.seed(TEAM + i, name, idOf(1, i + 1), i + 1);
  }
  expect(here.offer(TEAM, TEAM + 1, idOf(1, 1))).toBe("");
  expect(away.accept(TEAM + 1, TEAM, idOf(1, 2), 1, 2)).toEqual([
    { teams: [TEAM, TEAM + 1], text: "Herons and Cats formed the alliance Herons." },
  ]);
  const group = here.of(TEAM)[0]!.id;
  expect(here.offer(TEAM, TEAM + 2, idOf(1, 1), group)).toBe("");
  expect(here.offer(TEAM, TEAM + 3, idOf(1, 1), group)).toBe("");
  expect(away.accept(TEAM + 2, TEAM, idOf(1, 3), 1, 3)).toEqual([
    { teams: [TEAM, TEAM + 1, TEAM + 2], text: "Foxes joined Herons." },
  ]);
  const before = two.revision();
  expect(typeof here.accept(TEAM + 3, TEAM, idOf(1, 4), 1, 3)).toBe("string");
  expect(two.revision()).toEqual(before);
  expect(away.memberships([TEAM + 2]).map((row) => row.team)).toEqual([TEAM, TEAM + 1, TEAM + 2]);
  expect(away.memberships([TEAM + 3])).toEqual([]);
  for (const s of stores) s.close();
});

test("only current owners can answer, and a tribe takes its offers when it leaves", () => {
  const { one, two, stores } = pair();
  const here = one.alliances, away = two.alliances;
  const a = TEAM, b = TEAM + 1, c = TEAM + 2, d = TEAM + 3;
  for (const [team, name] of [[a, "Herons"], [b, "Cats"], [c, "Bees"], [d, "Reds"]] as const) {
    one.seed(team, name, name, team);
  }
  here.importSave("start", [[7, [a, b, c]]]);
  const group = here.of(a)[0]!.id;
  expect(here.offer(a, d, "Cats", group)).not.toBe("");
  expect(here.offer(a, d, "Herons", group)).toBe("");
  two.owner(d, "Heir", 212);
  expect(away.decline(d, a, "Reds")).not.toBe("");
  expect(typeof away.accept(d, a, "Reds", 0, 0)).toBe("string");
  expect(away.offers(d)).toHaveLength(1);
  expect(here.leave(a, group, "Herons")).toEqual([{ teams: [a, b, c], text: "Herons left Alliance 7." }]);
  expect(away.offers(d)).toEqual([]);
  expect(typeof away.accept(d, a, "Heir", 0, 0)).toBe("string");
  expect(away.offer(d, b, "Heir")).toBe("");
  expect(here.offer(b, a, "Cats")).toBe("");
  expect(one.drop(b)).toEqual([
    { teams: [b, c], text: "Cats left Alliance 7." },
    { teams: [b, c], text: "Alliance 7 ended." },
  ]);
  expect(away.offers(d)).toEqual([]);
  expect(away.offers(a)).toEqual([]);
  expect(away.of(c)).toEqual([]);
  for (const s of stores) s.close();
});

test("each save imports once and local alliance numbers stay separate", () => {
  const { one, two, stores } = pair();
  const old = [[8, [TEAM, TEAM + 1]], [9, [TEAM + 2, TEAM + 3]]] as const;
  one.drop(TEAM + 3);
  one.alliances.importSave("first", old);
  two.alliances.importSave("second", [[8, [TEAM + 1, TEAM + 4]]]);
  expect(two.alliances.of(TEAM + 1)).toHaveLength(2);
  expect(two.alliances.of(TEAM + 2)).toEqual([]);
  expect(two.alliances.memberships([TEAM]).map((row) => row.team)).toEqual([TEAM, TEAM + 1]);
  two.drop(TEAM);
  const after = one.revision();
  one.alliances.importSave("first", old);
  expect(two.revision()).toEqual(after);
  expect(two.alliances.of(TEAM + 1)).toHaveLength(1);
  for (const s of stores) s.close();
});
