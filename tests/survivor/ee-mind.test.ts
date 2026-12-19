import { expect, test } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEV_CONFIG, liveFilesOf } from "../../server/main.ts";
import { read as facts } from "../../server/ee/mind/facts.ts";
import { EE } from "../../server/ee/ee.ts";
import { tuneOf, tuneText } from "../../server/ee/mind/tune.ts";
import type { Assignment } from "../../server/ee/work.ts";
import { vesselBatch } from "../../server/ee/provisions.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { V_FOOD, V_WATER } from "../../shared/sim/vitals.ts";
import type { Harness } from "../fixtures/net.ts";
import { homeBox, woods } from "../fixtures/wood-run.ts";
import { camp, count, creature, id, pond, pos, record, until, type CampOptions } from "../kit/kit.ts";

/** The share of a vital a survivor has, and that share set. */
const share = (h: Harness, s: ClientSession, vital: number): number => h.host.survival.value(record(h, s), vital) / (record(h, s).vitals!.max[vital]! / 1e6);
const setShare = (h: Harness, s: ClientSession, vital: number, to: number): void => h.host.survival.add(record(h, s), vital, (to - share(h, s, vital)) * (record(h, s).vitals!.max[vital]! / 1e6));

/** A survivor walking on a player's order, far enough to last the test. `auto` makes it the autopilot's walk. */
function walking(o: CampOptions & { auto?: boolean; dz?: number } = {}) {
  const made = camp(o), { h, ada, me, at } = made;
  const c = h.client(ada)!, st = me.own(EE);
  h.say(ada, `ee go ${at.x} ${at.z + (o.dz ?? 70)}`);
  h.run(300);
  if (o.auto) st.active = true;
  return { ...made, c, st, head: () => st.queue[0]?.auto ?? st.queue[0]?.mode };
}

const skin = id("waterskin"), jar = id("water_jar");

test("He eats carried food up to the mark in one turn and walks on", () => {
  const { h, ada, c } = walking({ items: { meat_cooked: 6 } });
  try {
    setShare(h, ada, V_FOOD, 0.3);
    const from = pos(h, ada).z;
    h.run(1000);
    expect(share(h, ada, V_FOOD)).toBeGreaterThan(0.8);
    // He stops at the mark: the rest of the meat is kept.
    expect(count(h, ada, "meat_cooked")).toBe(3);
    expect(h.host.led.has(c)).toBe(true);
    expect(pos(h, ada).z - from).toBeGreaterThan(2);
  } finally {
    h.host.shutdown();
  }
});

test("He drinks from a carried skin before he is thirsty", () => {
  const { h, ada, me, c } = walking({ items: { waterskin: 1 } });
  try {
    const inv = me.inv!, slot = inv.item.indexOf(skin), holds = (h.world.reg.defs[skin] as { use: { holds: { water: number } } }).use.holds.water;
    inv.dur[slot] = holds;
    setShare(h, ada, V_WATER, 0.5);
    h.run(1000);
    expect(share(h, ada, V_WATER)).toBeGreaterThan(0.5);
    expect(inv.dur[slot]!).toBeLessThan(holds);
    expect(h.host.led.has(c)).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("On a player's order he leaves for water only when it is critical", () => {
  const { h, ada, c, head } = walking({ place: pond(), dz: -60 });
  try {
    setShare(h, ada, V_WATER, 0.3);
    h.run(1500);
    expect(head()).toBe("trip");
    setShare(h, ada, V_WATER, 0.05);
    expect(until(h, () => head() === "drink", 2)).toBe(true);
    expect(until(h, () => share(h, ada, V_WATER) > 0.9, 60)).toBe(true);
    // The order he was on goes on after.
    expect(until(h, () => head() === "trip", 3)).toBe(true);
    expect(h.host.led.has(c)).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("On autopilot he leaves for water at two fifths and fills his skins there", () => {
  const { h, ada, me, head } = walking({ place: pond(), dz: -60, auto: true, items: { waterskin: 2 } });
  try {
    setShare(h, ada, V_WATER, 0.5);
    h.run(1500);
    expect(head()).not.toBe("drink");
    setShare(h, ada, V_WATER, 0.38);
    expect(until(h, () => head() === "drink", 2)).toBe(true);
    expect(until(h, () => share(h, ada, V_WATER) > 0.9, 60)).toBe(true);
    const inv = me.inv!, holds = (h.world.reg.defs[skin] as { use: { holds: { water: number } } }).use.holds.water;
    const full = () => [...inv.item.keys()].filter(s => inv.item[s] === skin && inv.dur[s]! >= holds).length;
    expect(until(h, () => full() === 2, 5)).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("Only long automatic supply trips pack a meal in advance from a nearby box", () => {
  const { h, ada, me, at } = camp({ host: { wild: false } });
  try {
    const { box } = homeBox(h, ada, { x: at.x + 3, z: at.z });
    h.host.items.mint(box, id("meat_cooked"), 10);
    const st = me.own(EE);
    h.say(ada, `ee go ${at.x} ${at.z + 70}`);
    st.active = true;
    setShare(h, ada, V_FOOD, 0.62);
    const order = st.queue[0]!;
    order.auto = "salvage";
    order.voyage = { where: { x: at.x, z: at.z + 1200 }, want: [["core:oil", 90]], expected: [], work: 60, unload: 10 };
    order.intent = { purpose: "supply", project: "upgrade", result: "deliver", amount: 90, minutes: 2 };
    expect(until(h, () => st.queue[0]?.auto === "pantry", 1)).toBeFalse();
    order.intent.minutes = 6;
    expect(until(h, () => st.queue[0]?.auto === "pantry", 2)).toBeTrue();
    expect(st.queue[1]).toBe(order);
    // Even if the trip emptied its food again, a lunch stop cannot keep
    // delaying that same departure. Actual hunger may still interrupt it.
    const mind = h.host.ee.work!.mind, c = h.client(ada)!;
    const f = facts(h.world, c, st, me), head = mind["head"](c);
    f.st = { ...st, queue: [order] };
    expect(mind["hunger"](f, head)).toBeUndefined();
    expect(mind["hunger"]({ ...f, food: 0.1 }, head)?.auto).toBe("pantry");
  } finally { h.host.shutdown(); }
});

test("With no food carried he takes a meal from his box", () => {
  const made = camp({ host: { wild: false } }), { h, ada, me, at } = made;
  try {
    const { box } = homeBox(h, ada, { x: at.x + 3, z: at.z });
    h.host.items.mint(box, id("meat_cooked"), 10);
    const st = me.own(EE);
    h.say(ada, `ee go ${at.x} ${at.z + 30}`);
    h.run(300);
    st.active = true;
    setShare(h, ada, V_FOOD, 0.3);
    expect(until(h, () => st.queue[0]?.auto === "pantry", 2)).toBe(true);
    expect(until(h, () => share(h, ada, V_FOOD) > 0.6, 40)).toBe(true);
    // He takes meals for now and for the road, not the whole shelf.
    expect(h.host.items.inv(box).total(id("meat_cooked"))).toBeGreaterThan(0);
  } finally {
    h.host.shutdown();
  }
});

test("He eats useful food from a box first and leaves unsuitable meals alone", () => {
  for (const edible of [true, false]) {
    const { h, ada, me, at } = camp({ host: { wild: false } });
    try {
      const { box } = homeBox(h, ada, { x: at.x + 3, z: at.z }), meat = id("meat_cooked"), { mind } = h.host.ee.work!;
      h.host.items.mint(box, meat, 10);
      const st = me.own(EE);
      h.say(ada, `ee go ${at.x} ${at.z + 30}`);
      h.run(300);
      st.active = true;
      if (!edible) (mind["ctx"] as { use: (...a: unknown[]) => number }).use = () => -1;
      setShare(h, ada, V_FOOD, 0.3);
      let trips = 0, was = false, fed = 0;
      for (let i = 0; i < 20 * 30; i++) {
        h.run(1000 / 30);
        const eating = st.queue[0]?.auto === "pantry";
        if (eating && !was) trips++;
        // The other work of that very moment: it puts away all the food it finds on him.
        if (was && !eating) {
          fed ||= share(h, ada, V_FOOD);
          const bag = h.host.items.inv(me);
          h.host.items.mint(box, meat, h.host.items.burnItem(me, meat, bag.total(meat)) ? 1 : 0);
        }
        was = eating;
      }
      expect(trips).toBe(1);
      if (edible) expect(fed).toBeGreaterThan(0.6);
      else expect(fed).toBeLessThan(0.31);
    } finally { h.host.shutdown(); }
  }
});

test("On autopilot stat points are spent as they come, most on weight", () => {
  const { h, me } = walking({ level: 30, auto: true });
  try {
    h.run(1000);
    const spent = me.genome!.tamed;
    expect(h.host.progression.statPoints(me)).toBe(0);
    expect(spent[5]!).toBeGreaterThan(spent[0]!);
    expect(spent[0]!).toBeGreaterThan(spent[1]!);
    expect(spent[1]!).toBeGreaterThan(0);
  } finally {
    h.host.shutdown();
  }
});

test("A hunter in sight makes him run, and he walks on when it is gone", () => {
  const { h, ada, c, head } = walking({ dz: 120 });
  try {
    const at = pos(h, ada), raptor = creature(h, "raptor", { x: at.x + 10, z: at.z + 4 });
    h.host.creatures.mind.stay(raptor.e, h.world.tick + 12_000);
    const gap = () => Math.hypot(pos(h, ada).x - raptor.rec.x, pos(h, ada).z - raptor.rec.z);
    expect(until(h, () => head() === "flee", 2)).toBe(true);
    const near = gap();
    h.run(3000);
    expect(gap()).toBeGreaterThan(near + 6);
    h.host.discardCreature(raptor.rec);
    // No waiting it out: the order is his again within two seconds.
    expect(until(h, () => head() === "trip", 2)).toBe(true);
    expect(h.host.led.has(c)).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("On his own work an escape lasts until he is out of the hunter's range, not only out of its sight", () => {
  const { h, ada, c, st, head } = walking({ dz: 120, auto: true });
  try {
    const { mind } = h.host.ee.work!, at = pos(h, ada), raptor = creature(h, "raptor", { x: at.x + 10, z: at.z + 4 });
    h.host.creatures.mind.stay(raptor.e, h.world.tick + 12_000);
    expect(until(h, () => head() === "flee", 2)).toBe(true);
    const now = (mind as unknown as { head(c: unknown): { threatAt: number } }).head(c), flee = st.queue[0]!;
    // It is behind a wall for him now, six metres off. Every way from there leads by it, and he once stood so for a
    // quarter of an hour.
    now.threatAt = h.world.tick - 3 * TICK_RATE;
    expect(mind.danger.inside(c, pos(h, ada).x, pos(h, ada).z)).toBe(true);
    expect(mind.dwell(c, st, flee)).toBe("go");
    // Not for ever: what he has not seen for long is gone.
    now.threatAt = h.world.tick - 30 * TICK_RATE;
    expect(mind.dwell(c, st, flee)).toBe("done");
  } finally {
    h.host.shutdown();
  }
});

test("A blow from an unseen attacker sends him away from where it came", () => {
  const { h, ada, me, st, head } = walking({ dz: 120 });
  try {
    const at = pos(h, ada);
    h.host.combat.onHarm.emit(me, 2, null, at.x - 5, at.z);
    expect(until(h, () => head() === "flee", 1)).toBe(true);
    expect(st.queue[0]!.x).toBeGreaterThan(at.x);
  } finally {
    h.host.shutdown();
  }
});

test("With a threat on his work he gathers on the far side of it, or only goes there when laden", () => {
  const { h, ada, me, c, st } = woods();
  try {
    const mind = h.host.ee.work!.mind;
    h.host.tune.read("AwayMetres=30\n");
    h.say(ada, "ee wood");
    h.run(500);
    st.active = true;
    // Something hit him from the east.
    const at = pos(h, ada);
    h.host.combat.onHarm.emit(me, 2, null, at.x + 20, at.z);
    const act = mind.away(c, st)!;
    expect(act).toMatchObject({ auto: "away", mode: "pack" });
    expect(act.x).toBeLessThan(at.x - 15);
    expect(mind.danger.unsafe(c, at.x, at.z, act.x, act.z)).toBe(false);
    h.host.items.mint(me, id("stone"), 2000);
    const clear = mind.away(c, st)!;
    expect(clear).toMatchObject({ auto: "away", mode: "trip" });
    expect(clear.x).toBeLessThan(at.x - 15);
  } finally {
    h.host.shutdown();
  }
});

test("Clear of a threat he gathers only what the home has room to use", () => {
  const { h, ada, me, c, st, box } = woods();
  try {
    const mind = h.host.ee.work!.mind, { items } = h.host;
    h.host.tune.read("AwayMetres=30\nStockCeiling=300\n");
    h.say(ada, "ee wood");
    h.run(500);
    st.active = true;
    const at = pos(h, ada);
    h.host.combat.onHarm.emit(me, 2, null, at.x + 20, at.z);
    expect(mind.away(c, st)).toMatchObject({ auto: "away", mode: "pack", material: "wood" });
    // With the home's wood at its mark he takes thatch from the same trees.
    items.mint(box, id("wood"), 300);
    expect(mind.away(c, st)).toMatchObject({ auto: "away", mode: "pack", material: "thatch" });
    // With all three at their marks he only gets clear of it.
    items.mint(box, id("thatch"), 300);
    items.mint(box, id("stone"), 300);
    const clear = mind.away(c, st)!;
    expect(clear).toMatchObject({ auto: "away", mode: "trip" });
    expect(clear.x).toBeLessThan(at.x - 15);
  } finally {
    h.host.shutdown();
  }
});

test("With no job open he goes to one good place near home until it is used up, and rests after a failure", () => {
  const { h, ada, c, st } = woods();
  try {
    const mind = h.host.ee.work!.mind;
    h.say(ada, "ee wood");
    h.run(500);
    st.active = true;
    const first = mind.spare(c, st) as Assignment, second = mind.spare(c, st) as Assignment;
    expect(first).toMatchObject({ auto: "away", mode: "pack" });
    expect([second.x, second.z, second.material]).toEqual([first.x, first.z, first.material]);
    // A place that gave nothing is left for another, and after three of them he rests.
    mind.gathered(c, first, false);
    const other = mind.spare(c, st) as Assignment | undefined;
    if (other) expect(Math.hypot(other.x - first.x, other.z - first.z)).toBeGreaterThan(20);
    mind.gathered(c, first, false);
    mind.gathered(c, first, false);
    expect(mind.spare(c, st)).toBeUndefined();
    // Stopped, so the wait does not fill his pack.
    h.say(ada, "ee stop");
    until(h, () => false, 21);
    mind.gathered(c, first, true);
    h.world.tick += 1800 * TICK_RATE;
    st.active = true;
    expect(mind.spare(c, st)).toBeDefined();
  } finally {
    h.host.shutdown();
  }
});

test("His numbers change while he walks, and a bad line is refused by name", () => {
  const { h, ada } = walking({ items: { meat_cooked: 6 } });
  try {
    const tune = h.host.tune;
    // Built to eat under three fifths; the file says a fifth.
    expect(tune.read("EatBelow=0.2\nEatTo=2\nNoSuch=1\n[Expect]\nDeaths=1\n")).toEqual(["SirEE.ini:2 EatTo must be from 0 to 1", "SirEE.ini:3 NoSuch is not one of his numbers"]);
    setShare(h, ada, V_FOOD, 0.3);
    h.run(1000);
    expect([count(h, ada, "meat_cooked"), tune.marks.Deaths]).toEqual([6, 1]);
    // With no file he is as he was built.
    tune.read(null);
    h.run(1000);
    expect([count(h, ada, "meat_cooked"), tune.marks.Deaths]).toEqual([3, 0]);
  } finally {
    h.host.shutdown();
  }
});

test("A live Sir. EE file survives a failed read and resets on removal", () => {
  expect(liveFilesOf("")).toEqual({});
  const folder = mkdtempSync(join(tmpdir(), "snark-tune-"));
  const path = join(folder, "SirEE.ini"), log: string[] = [];
  writeFileSync(path, "[Numbers]\nEatBelow=0.3\n");
  const { h } = camp({ host: { ...liveFilesOf(folder), log: line => log.push(line) } });
  try {
    const tune = h.host.tune;
    expect(tune.EatBelow).toBe(0.3);
    writeFileSync(path, "[Numbers]\nEatBelow=0.4\n[Jobs]\nstock-wood=12\n");
    h.run(1100);
    expect([tune.EatBelow, tune.score("stock-wood", 40)]).toEqual([0.4, 12]);
    const version = tune.version;
    rmSync(path);
    mkdirSync(path);
    h.run(3100);
    expect([tune.version, tune.EatBelow, tune.score("stock-wood", 40)]).toEqual([version, 0.4, 12]);
    expect(log.filter(line => line.includes("Cannot read SirEE.ini"))).toHaveLength(1);
    rmSync(path, { recursive: true });
    writeFileSync(path, "[Numbers]\nEatBelow=0.5\n");
    h.run(1100);
    expect([tune.EatBelow, tune.score("stock-wood", 40)]).toEqual([0.5, 40]);
    rmSync(path);
    h.run(1100);
    expect(tune.EatBelow).toBe(tuneOf().EatBelow);
  } finally {
    h.host.shutdown();
    rmSync(folder, { recursive: true, force: true });
  }
});

test("The file scores a job by its key, or by the part before a dash", () => {
  const tune = tuneOf("[Jobs]\nstock=99\nstock-wood=12\n");
  expect([tune.score("stock-wood", 40), tune.score("stock-stone", 40), tune.score("meals", 86)]).toEqual([12, 99, 86]);
  expect(tune.read("[Jobs]\nstock=1e400\n[Expect]\nDeaths=Infinity")).toHaveLength(2);
  expect(tune.score("stock-wood", 40)).toBe(40);
});

test("The example file holds every number at its built-in value", () => {
  expect(liveFilesOf(DEV_CONFIG).eeTune?.()).toBe(tuneText());
});

function stocked(level = 30) {
  const made = camp({ level, place: pond(), host: { wild: false } });
  const { h, ada, me, at } = made;
  const { box } = homeBox(h, ada, { x: at.x + 3, z: at.z });
  const batch = () => vesselBatch(h.world, me, [box], h.host.ee.work!.production.learning);
  return { ...made, st: me.own(EE), box, batch };
}

test("The skin order fits existing stock and affordable hand recipes", () => {
  const { h, me, box, st, batch } = stocked();
  try {
    const { items } = h.host;
    items.mint(box, id("hide"), 12);
    items.mint(me, id("fiber"), 24);
    expect(batch()).toEqual({ item: "core:waterskin", amount: 2 });
    items.mint(me, id("fiber"), 24);
    expect(batch()).toEqual({ item: "core:waterskin", amount: 3 });
    st.site = { tier: "wood", progressive: true, x: box.x, z: box.z, boxes: [box.pid] };
    expect(batch()?.amount).toBe(2);
    st.site.finished = "wood";
    items.mint(box, skin, 1);
    expect(batch()?.amount).toBe(2);
    items.mint(me, skin, 2);
    expect(batch()).toBeUndefined();
  } finally {
    h.host.shutdown();
  }
});

test("A skin comes first and a jar waits for materials and a level", () => {
  const { h, me, box, batch } = stocked();
  try {
    const { items } = h.host;
    expect(batch()).toBeUndefined();
    items.mint(box, id("hide"), 8);
    items.mint(me, id("fiber"), 12);
    expect(batch()?.item).toBe("core:waterskin");
    items.mint(me, skin, 1);
    expect(batch()?.item).toBe("core:waterskin");
    items.mint(box, id("crystal"), 2);
    items.mint(box, id("paste"), 7);
    expect(batch()?.item).toBe("core:water_jar");
    items.mint(box, jar, 1);
    expect(batch()).toBeUndefined();
  } finally {
    h.host.shutdown();
  }
});

test("A new survivor waits for the waterskin engram level", () => {
  const { h, me, batch } = stocked(1);
  try {
    h.host.items.mint(me, id("fiber"), 12);
    h.host.items.mint(me, id("hide"), 4);
    expect(batch()).toBeUndefined();
  } finally {
    h.host.shutdown();
  }
});
