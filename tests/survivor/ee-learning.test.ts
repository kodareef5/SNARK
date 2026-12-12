import { expect, test } from "bun:test";
import { Learning } from "../../server/ee/learning.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { STAT_NAMES } from "../../shared/sim/genome.ts";
import { FLAG_BLUEPRINT } from "../../shared/sim/items.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { camp, id, restart } from "../kit/kit.ts";

const hatchet = id("hatchet"), box = id("piece_storage_box"), pick = id("pick");

test("Sir. EE charges each approved engram once and reports it", () => {
  const { h, me } = camp({ level: 10 });
  const { progression: p } = h.host, learning = new Learning(h.host);
  const points = p.engramPoints(me), notices: string[] = [];
  p.onNotice = (_, text) => notices.push(text);
  const bill = learning.quote(me, [hatchet, hatchet]);
  expect(bill).toMatchObject({ cost: 3, names: ["Stone hatchet"], ask: true, why: "" });
  expect(learning.learn(me, hatchet)).toContain("Approve");
  expect(learning.learn(me, box, "ask", bill.ids)).toContain("Approve");
  expect(p.engramPoints(me)).toBe(points);
  expect(learning.learn(me, hatchet, "ask", bill.ids)).toBe("");
  expect(learning.learn(me, hatchet)).toBe("");
  expect(p.engramPoints(me)).toBe(points - bill.cost);
  expect(notices).toHaveLength(1);
  expect(notices[0]).toContain("Stone hatchet");
});

test("automatic spending covers harvest tools, storage and house pieces", () => {
  const { h, me } = camp({ level: 20 });
  const learning = new Learning(h.host), wall = id("piece_wall_wood");
  const bill = learning.quote(me, [hatchet, wall, box], "auto");
  expect(bill).toMatchObject({ why: "", ask: false });
  expect(bill.ids).toHaveLength(3);
  expect(learning.learn(me, hatchet, "auto")).toBe("");
  expect(learning.learn(me, id("waterskin"), "auto")).toContain("Approve");
  expect(learning.learn(me, box, "never", bill.ids)).toContain("engram");
  expect(learning.learn(me, pick, "never")).toBe("");
  expect(h.host.progression.knowsRecipe(me, pick)).toBe(true);
});

test("live level, server offers and remaining points constrain a quote", () => {
  const { h, me } = camp({ rules: {
    bOnlyAllowSpecifiedEngrams: true,
    OverrideNamedEngramEntries: '(EngramClassName="core:engram-hatchet",EngramPointsCost=9)',
  } });
  const learning = new Learning(h.host), p = h.host.progression;
  expect(learning.learn(me, hatchet, "auto")).toContain("level 2");
  expect(learning.learn(me, pick, "auto")).toContain("blueprint");
  p.addXp(me, p.xpFor(me, 2));
  expect(learning.learn(me, hatchet, "auto")).toContain("points");
  expect(learning.quote(me, [hatchet], "ask", undefined, true)).toMatchObject({ train: 3, cost: 9, ask: true });
  expect(learning.quote(me, [pick], "auto", undefined, true).why).toContain("blueprint");
  expect(learning.learn(me, hatchet, "never", "menu")).toContain("engram");
  expect(me.engrams).toEqual([]);
});

test("a usable blueprint leaves points unspent even below the recipe level", () => {
  const { h, me, at } = camp();
  const learning = new Learning(h.host), { items, fixtures } = h.host;
  const metal = id("pick_metal"), smithy = id("smithy");
  const station = fixtures.ensure(h.world.structs.add(smithy, at.x + 2, at.y, at.z, 0, me.team, 2000));
  items.mint(me, hatchet, 1, 0, 0, -1, "", FLAG_BLUEPRINT);
  expect(learning.learn(me, hatchet, "auto")).toBe("");
  items.mint(me, metal, 1, 0, 0, -1, "", FLAG_BLUEPRINT);
  expect(learning.quote(me, [metal], "ask", me).why).toContain("level");
  items.mint(station, metal, 1, 0, 0, -1, "", FLAG_BLUEPRINT);
  expect(learning.quote(me, [metal], "ask", station)).toMatchObject({ cost: 0, ids: [], why: "" });
  expect(me.engrams).toEqual([]);
});

test("mind wipe refunds points without healing or changing level and survives save", () => {
  const { h, me, ada } = camp({ level: 10, save: true, rules: {
    EngramEntryAutoUnlocks: '(EngramClassName="core:engram-waterskin",LevelToAutoUnlock=2)',
  } });
  const learning = new Learning(h.host), p = h.host.progression;
  const points = p.engramPoints(me), stats = p.statPoints(me), xp = me.xp;
  const health = STAT_NAMES.indexOf("health"), v = me.vitals!, max = v.max[V_HEALTH]!;
  expect(p.spend(me, health)).toBe(RESULT_OK);
  expect(v.max[V_HEALTH]!).toBeGreaterThan(max);
  v.value[V_HEALTH] = max / 2;
  expect(learning.learn(me, hatchet, "auto")).toBe("");
  const request = (words: string) => h.host.eeOrders.request(h.client(ada)!, words);
  expect(request("wipe").ok).toBe(false);
  expect(p.knowsRecipe(me, hatchet)).toBe(true);
  expect(request("wipe confirm").ok).toBe(true);
  expect(me.xp).toBe(xp);
  expect([v.max[V_HEALTH], v.value[V_HEALTH]]).toEqual([max, max / 2]);
  expect([p.statPoints(me), p.engramPoints(me)]).toEqual([stats, points]);
  h.run(500);
  expect([ada.progress.level, ada.progress.statPoints, ada.progress.engramPoints]).toEqual([10, stats, points]);
  expect(ada.progress.engrams).not.toContain(id("engram-hatchet"));
  expect(ada.progress.engrams).toContain(id("engram-waterskin"));
  expect(p.spend(me, health)).toBe(RESULT_OK);
  const loaded = restart(h);
  try {
    const back = loaded.host.records.byPid.get(me.pid)!, again = new Learning(loaded.host);
    expect(again.wipe(back)).toContain("ready in");
    loaded.world.tick += 24 * 3600 * TICK_RATE;
    expect(again.wipe(back)).toBe("");
    expect(loaded.host.progression.statPoints(back)).toBe(stats);
  } finally {
    loaded.host.shutdown();
  }
});

test("mind wipe leaves paid work intact until its crafter finishes", () => {
  const { h, me, at } = camp({ level: 20, items: { wood: 1, stone: 1, thatch: 10 } });
  const learning = new Learning(h.host), { items, progression, fixtures } = h.host;
  expect(learning.learn(me, pick)).toBe("");
  expect(progression.craft(me, pick, 1)).toBe(RESULT_OK);
  expect(learning.wipe(me)).toContain("Finish crafting");
  expect(progression.knowsRecipe(me, pick)).toBe(true);
  const metal = id("pick_metal");
  const station = fixtures.ensure(h.world.structs.add(id("smithy"), at.x + 2, at.y, at.z, 0, me.team, 2000));
  items.mint(station, id("ingot"), 1);
  items.mint(station, id("wood"), 1);
  items.mint(station, id("hide"), 10);
  expect(learning.learn(me, metal, "auto", undefined, station)).toBe("");
  expect(progression.craftAt(me, station, metal, 1)).toBe(RESULT_OK);
  h.world.tick = me.jobs[0]!.doneAt;
  progression.due(me.pid, h.world.tick);
  expect(learning.wipe(me)).toContain("station crafting");
  h.world.tick = station.jobs[0]!.doneAt;
  progression.due(station.pid, h.world.tick);
  expect(learning.wipe(me)).toBe("");
  expect(items.inv(me).total(pick)).toBe(1);
  expect(items.inv(station).total(metal)).toBe(1);
  expect(items.audit()).toEqual([]);
});
