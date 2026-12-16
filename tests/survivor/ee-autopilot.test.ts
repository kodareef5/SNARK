import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import { stowable } from "../../server/ee/foraging.ts";
import { JOB_KINDS } from "../../server/ee/jobs.ts";
import { found, landLeg, legOver, looked, newSearch, resting } from "../../server/ee/mind/search.ts";
import { tuneOf } from "../../server/ee/mind/tune.ts";
import { unfinished } from "../../server/ee/stage.ts";
import { Progress } from "../../shared/autopilot/index.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { EE_DEFAULTS } from "../../shared/net/ee.ts";
import { stackOf } from "../../shared/sim/items.ts";
import { homeBox, woods } from "../fixtures/wood-run.ts";
import { camp, creature, id, pos, until } from "../kit/kit.ts";
import { pond } from "../kit/places.ts";

function loaded() {
  const { h, ada, me } = camp({ items: { pick: 1, hatchet: 1, stone: 250 } });
  const c = h.client(ada)!, st = me.own(EE), { pilot } = h.host.ee.work!;
  const next = () => {
    const order = pilot.next(c, st);
    if (!order || order === "thinking") throw new Error("No starter job");
    expect(order.auto).toBe("wood");
    return order;
  };
  return { h, c, st, pilot, next };
}

test("A full pack without storage retries the first house at bounded intervals", () => {
  const { h, c, st, pilot, next } = loaded();
  try {
    for (const seconds of [4, 8, 16, 16, 16, 16, 16, 16, 16]) {
      const order = next();
      pilot.finish(c, st, order, "No legal floor here");
      expect(pilot.next(c, st)).toBeUndefined();
      h.world.tick += seconds * TICK_RATE - 1;
      expect(pilot.next(c, st)).toBeUndefined();
      h.world.tick++;
    }
    expect(next().mode).toBe("settle");
  } finally {
    h.host.shutdown();
  }
});

test("An idle retry respects changed permissions and an outstanding proposal", () => {
  const { h, c, st, pilot, next } = loaded();
  try {
    const order = next();
    pilot.finish(c, st, order);
    h.world.tick += 5 * TICK_RATE;
    st.policy = { ...EE_DEFAULTS, build: false };
    expect(pilot.next(c, st)).toBeUndefined();
    st.policy.build = true;
    st.proposal = { order, add: false, ids: [], words: "Approve", resume: true };
    expect(pilot.next(c, st)).toBeUndefined();
    delete st.proposal;
    expect(next().mode).toBe("settle");
  } finally {
    h.host.shutdown();
  }
});

test("An open supply run beats an early retry of the first house", () => {
  const { h, c, st, box } = woods({ off: 8, items: { pick: 1, hatchet: 1 }, rules: { ItemStackSizeMultiplier: 10 } });
  try {
    const { pilot } = h.host.ee.work!;
    for (const name of ["wood", "thatch", "stone", "flint"]) h.host.items.mint(box, id(name), 1000);
    const first = pilot.next(c, st);
    if (!first || first === "thinking") throw new Error("No starter job");
    expect(first.auto).toBe("wood");
    pilot.finish(c, st, first, "No legal floor here");
    h.world.tick += 10 * TICK_RATE;
    expect(pilot.next(c, st)).toMatchObject({ auto: "stock-fiber" });
  } finally {
    h.host.shutdown();
  }
});

test("After a harvest that found no room he unloads, though the pack is under the loaded mark", () => {
  const { h, c, st, me, box } = woods({ off: 8, items: { pick: 1, hatchet: 1 }, rules: { ItemStackSizeMultiplier: 10 } });
  try {
    const { pilot } = h.host.ee.work!, { items } = h.host;
    for (const name of ["wood", "thatch", "stone", "flint"]) items.mint(box, id(name), 1000);
    // Three quarters of his limit in stone: too heavy for one more swing, not yet called loaded.
    const limit = me.carryWeight![1], each = items.table.weight[id("stone")]!;
    items.mint(me, id("stone"), Math.floor((limit * .75 - items.inv(me).weight(items.table)) / each));
    const first = pilot.next(c, st);
    if (!first || first === "thinking") throw new Error("No job");
    expect(first.mode).not.toBe("empty");
    pilot.finish(c, st, first, "Next harvest exceeds safe carry weight");
    expect(pilot.next(c, st)).toMatchObject({ auto: "empty", mode: "empty" });
  } finally {
    h.host.shutdown();
  }
});

test("A pack with few free slots is emptied before anything else, however light it is, and its keratin goes home too", () => {
  const { h, c, st, me } = woods({ off: 8, items: { pick: 1, hatchet: 1 } });
  try {
    const { pilot } = h.host.ee.work!, { items } = h.host, bag = items.inv(me);
    // What a few hunts left him with once, at a tenth of the weight he could carry: he went out for rocks he had no room
    // for, came home and went out again, for three hours.
    const free = () => bag.item.subarray(0, bag.bag).reduce((n, item) => n + Number(!item), 0);
    items.mint(me, id("keratin"), 5);
    items.mint(me, id("hide"), (free() - 4) * stackOf(id("hide"), 0, items.table));
    expect([free(), bag.weight(items.table) / me.carryWeight![1] < .85]).toEqual([4, true]);
    const order = pilot.next(c, st);
    if (!order || order === "thinking") throw new Error("No job");
    expect(order).toMatchObject({ auto: "empty", mode: "empty" });
    expect(stowable(h.reg, JOB_KINDS)).toContain(id("keratin"));
  } finally {
    h.host.shutdown();
  }
});

test("A spare trip credits only the units gathered after departure and unloads even a light harvest", () => {
  const { h, c, st, me } = woods({ off: 8, items: { pick: 1, hatchet: 1, ore: 1 } });
  try {
    const { pilot, production } = h.host.ee.work!, { items } = h.host;
    const trip = { mode: "pack", auto: "away", item: "core:ore", x: 8, z: 8, label: "Gathering metal" } as const;
    const ore = id("ore");
    production.projects.depart(c, { x: trip.x, z: trip.z, resource: trip.item }, items.inv(me).total(ore));
    expect(items.mint(me, ore, 2)).toBe(2);
    pilot.unload(st);
    pilot.finish(c, st, { ...trip, done: 2 });
    expect(st.note).toBe("");
    expect(pilot.next(c, st)).toMatchObject({ auto: "empty", mode: "empty" });
    pilot.finish(c, st, { ...trip, done: 0 });
    expect(st.note).toBe("No measurable gain");
  } finally {
    h.host.shutdown();
  }
});

test("A hunt that went on after the server stopped is judged by what it brought home", () => {
  const { h, c, st } = woods({ off: 8, items: { pick: 1, hatchet: 1 } });
  try {
    // Read back from a save: nobody knows any more what was left of it when he set out.
    const { pilot } = h.host.ee.work!, trip = (made: number) => ({
      mode: "make", auto: "trap", item: "core:keratin", amount: 1000, x: 8, z: 8, label: "Trapping for keratin",
      task: { mode: "works", item: id("keratin"), amount: 1000, made, plan: 0, autopilot: true, home: 0, stores: [], anchor: { x: 8, z: 8 } },
    }) as const;
    pilot.finish(c, st, trip(200) as never);
    expect(st.note).toBe("");
    pilot.finish(c, st, trip(0) as never);
    expect(st.note).toBe("No measurable gain");
  } finally {
    h.host.shutdown();
  }
});

test("Walks between the same few places with nothing done at the end of them are no work, and the job ends", () => {
  const { h, c, st } = woods({ off: 8, items: { pick: 1, hatchet: 1 } });
  try {
    const work = h.host.ee.work!, { x: ents, z: entz } = h.world.ents, x = ents[c.ent]!, z = entz[c.ent]!;
    const run = { st, phase: "ready", wake: 0, last: h.world.tick, attempts: 0 }, trip = { mode: "make", auto: "trap", x, z, label: "Trapping for keratin" };
    const act = (step: object): string => (work as unknown as { act(...a: unknown[]): string }).act(c, run, trip, step);
    const go = (dx: number) => act({ kind: "go", x: x + dx, y: NaN, z, reach: 1, words: "Going to a box" });
    const walks = (n: number, at: (i: number) => number) => Array.from({ length: n }, (_, i) => go(at(i))).findIndex(why => why.startsWith("No progress"));
    expect(walks(40, i => 2 + 4 * (i % 2))).toBe(30);
    // A pen's pieces stand in more places than that, and a window he opens on the way is work.
    expect(walks(60, i => i % 9)).toBe(-1);
    for (let i = 0; i < 4; i++) {
      expect(walks(20, i => 2 + 4 * (i % 2))).toBe(-1);
      act({ kind: "wait", words: "Opening a box" });
    }
  } finally {
    h.host.shutdown();
  }
});

test("An early retry shares a cooldown and keeps the ordinary bar until a gain", () => {
  const log = new Progress();
  log.strike("wood", 0, "blocked");
  log.strike("stone", 0, "blocked");
  expect(log.start("wood", 4000, 1)).toBe(false);
  expect(log.start("wood", 4000, 1, true)).toBe(true);
  expect(log.start("stone", 4000, 1, true)).toBe(false);
  log.strike("wood", 4000, "blocked");
  expect(log.retryWeight("wood", 12000)).toBeLessThan(log.retryWeight("stone", 12000));
  expect(log.start("wood", 12000, 1, true)).toBe(true);
  expect(log.barred("wood", 12000)).toBe(true);
  expect(log.settle("wood", 13000, 1, 0, "")).toBe(true);
  expect(log.start("wood", 13000, 1)).toBe(true);
});

test("A job a threat stopped is asked again in seconds and takes no strike", () => {
  const log = new Progress();
  log.defer("stone", 0, 15000, "the route is unsafe");
  expect(log.barred("stone", 14000)).toBe(true);
  // With nothing else to do he tries it after four seconds.
  expect(log.retryWeight("stone", 3000)).toBe(0);
  expect(log.retryWeight("stone", 4000)).toBeGreaterThan(0);
  expect(log.barred("stone", 15000)).toBe(false);
  // Its first real failure is still its first strike: a minute, not four.
  log.strike("stone", 15000, "blocked");
  expect(log.barred("stone", 74000)).toBe(true);
  expect(log.barred("stone", 75000)).toBe(false);
  // A longer bar already in force is kept.
  log.strike("wood", 0, "blocked");
  log.defer("wood", 1000, 15000, "Destination unsafe");
  expect(log.barred("wood", 59000)).toBe(true);
  expect(log.failure("wood")).toBe("blocked");
});

test("Repeated starts still throttle a job without locking out a later retry", () => {
  const log = new Progress();
  for (let start = 0; start < 8; start++) expect(log.start("empty", 0, 1)).toBe(true);
  expect(log.start("empty", 0, 1)).toBe(false);
  expect(log.start("empty", 0, 1, true)).toBe(false);
  expect(log.start("empty", 4000, 1, true)).toBe(true);
  expect(log.start("empty", 4000, 1, true)).toBe(false);
});

/** Ada with her tools and a home box, and a first house that is short of `lack` hide, or of `item`. Legs are 25 m, 50 m and 75 m. */
function short(o: { grove?: boolean; pond?: boolean; lack?: number; item?: string } = {}) {
  const items = { pick: 1, hatchet: 1 };
  const grove = o.grove ? woods({ items }) : undefined;
  const { h, ada, me } = grove ?? camp({ items, ...(o.pond && { place: pond() }) }), at = pos(h, ada);
  const box = grove?.box ?? homeBox(h, ada, { x: at.x, z: at.z + 4 }).box;
  h.host.tune.read("ScoutMetres=25\nScoutFarMetres=75\n");
  const c = h.client(ada)!, st = me.own(EE), work = h.host.ee.work!, { pilot } = work;
  const job = () => {
    const a = pilot.next(c, st);
    return a && a !== "thinking" ? a : undefined;
  };
  const stage = job()!;
  expect(stage.auto).toBe("wood");
  pilot.shortage(st, stage, id(o.item ?? "hide"), o.lack ?? 20);
  pilot.finish(c, st, stage, "Looking for 20 more hide");
  /** Metres from home to where a trip ends, and its heading in eighths of a turn. */
  const far = (a: { x: number; z: number }) => Math.round(Math.hypot(a.x - st.homeX, a.z - st.homeZ));
  const heading = (a: { x: number; z: number }) => (Math.round(Math.atan2(a.z - st.homeZ, a.x - st.homeX) * 4 / Math.PI) + 8) % 8;
  return { h, ada, c, st, work, pilot, box, job, far, heading };
}

test("With hide short and no prey in sight each leg ends farther from home", () => {
  const { h, c, st, pilot, job, far, heading } = short({ grove: true });
  try {
    const legs = [0, 1, 2].map(() => {
      const leg = job()!;
      expect(leg).toMatchObject({ auto: "scout", mode: "trip", fly: false });
      pilot.finish(c, st, leg);
      return leg;
    });
    expect(legs.map(far)).toEqual([25, 50, 75]);
    const tried = legs.map(heading);
    expect(new Set(tried).size).toBe(3);
    // The round found nothing: other work goes first, and then he looks where he has not been.
    expect(job()!.auto).toStartWith("stock-");
    h.world.tick += 239 * TICK_RATE;
    expect(job()!.auto).not.toBe("scout");
    h.world.tick += TICK_RATE;
    const next = job()!;
    expect([next.auto, far(next)]).toEqual(["scout", 25]);
    expect(tried).not.toContain(heading(next));
  } finally {
    h.host.shutdown();
  }
});

test("A leg that fails gives its place to the next heading at the same range", () => {
  const { h, c, st, pilot, job, far, heading } = short({ grove: true });
  try {
    const first = job()!;
    pilot.finish(c, st, first, "Route blocked");
    const second = job()!;
    expect([second.auto, far(second)]).toEqual(["scout", far(first)]);
    expect(heading(second)).not.toBe(heading(first));
    // With every heading refused the search is struck, and other work goes on.
    for (let leg: ReturnType<typeof job> = second; leg?.auto === "scout"; leg = job()) pilot.finish(c, st, leg, "Route blocked");
    expect(job()!.auto).toStartWith("stock-");
  } finally {
    h.host.shutdown();
  }
});

test("With hunting off, or the hide found, he does not go looking", () => {
  const { h, c, st, pilot, box, job } = short({ grove: true, lack: 8 });
  try {
    st.policy = { ...EE_DEFAULTS, hunt: false };
    expect(job()!.auto).toStartWith("stock-");
    st.policy.hunt = true;
    expect(job()!.auto).toBe("scout");
    // Less than he lacks leaves the shortage open. All of it sends him back to the house.
    h.host.items.mint(box, id("hide"), 7);
    expect(job()!.auto).toBe("scout");
    h.host.items.mint(box, id("hide"), 1);
    expect(job()).toMatchObject({ auto: "wood", mode: "settle" });
    expect(pilot.canCollect(st, { auto: "wood" } as never)).toBe(true);
    expect(c.closed).toBe(false);
  } finally {
    h.host.shutdown();
  }
});

test("A heading he cannot walk is passed over, and a round ends at the farthest leg", () => {
  const s = newSearch(), t = tuneOf("ScoutMetres=100\nScoutFarMetres=250\n"), home = { x: 0, z: 0 };
  const far: number[] = [];
  // The east is water.
  for (let to = landLeg(s, t, home, x => x < 50); to; to = landLeg(s, t, home, x => x < 50)) {
    expect(to.x).toBeLessThan(50);
    far.push(Math.round(Math.hypot(to.x, to.z)));
    legOver(s, true, undefined, 0);
  }
  expect(far).toEqual([100, 200, 250]);
  expect([resting(s, t, 1000), s.leg, s.rest]).toEqual([true, 0, 241_000]);
});

test("Each round that finds nothing makes the next rest longer, and a find makes rests short again", () => {
  // One leg is a round here.
  const s = newSearch(), t = tuneOf("ScoutMetres=100\nScoutFarMetres=100\n");
  const rest = (now: number) => {
    legOver(s, true, undefined, now);
    return resting(s, t, now) ? (s.rest - now) / 60_000 : 0;
  };
  // Four minutes, then four times as long after each dry round, up to four hours and a quarter.
  expect([rest(0), rest(1e6), rest(3e6), rest(9e6), rest(3e7)]).toEqual([4, 16, 64, 256, 256]);
  // The rest is kept while it lasts, and over when it is.
  expect([resting(s, t, 3e7 + 255 * 60_000), resting(s, t, 3e7 + 256 * 60_000)]).toEqual([true, false]);
  found(s);
  expect(rest(6e7)).toBe(4);
});

test("A place he has looked at is left alone for two hours, and is then his to look at again", () => {
  const s = newSearch(), t = tuneOf("ScoutMetres=100\n"), hour = 3_600_000;
  legOver(s, true, { x: 500, z: 500 }, 1000);
  expect([looked(s, t, 560, 500, 2000), looked(s, t, 700, 500, 2000)]).toEqual([true, false]);
  expect([looked(s, t, 500, 500, 1000 + 2 * hour - 1), looked(s, t, 500, 500, 1000 + 2 * hour)]).toEqual([true, false]);
  // The spot of prey he went to rules out that spot, and not the next of the herd along the beach.
  legOver(s, true, { x: 0, z: 0 }, 1000, 25);
  expect([looked(s, t, 20, 0, 2000), looked(s, t, 60, 0, 2000)]).toEqual([true, false]);
});

test("An upgrade a player began on a house of the older kind is his to finish, and nothing else about that house is", () => {
  const house = { x: 0, z: 0, boxes: [], fr: 7, parts: [1, 2] };
  // Stone stands and metal was asked for: that is the upgrade.
  expect(unfinished({ ...house, tier: "metal", finished: "stone" })).toBe("metal");
  expect(unfinished({ ...house, tier: "stone", finished: "wood" })).toBe("stone");
  // A finished house, one not begun, a starter floor and a house on the ladder have none.
  expect(unfinished({ ...house, tier: "metal", finished: "metal" })).toBeUndefined();
  expect(unfinished({ ...house, tier: "stone" })).toBeUndefined();
  expect(unfinished({ ...house, tier: "metal", finished: "stone", starter: true })).toBeUndefined();
  expect(unfinished({ ...house, tier: "metal", finished: "stone", progressive: true })).toBeUndefined();
  expect(unfinished({ ...house, tier: "stone", finished: "metal" })).toBeUndefined();
  expect(unfinished(undefined)).toBeUndefined();
});

test("Short of chitin he walks to a shore he has not looked along", () => {
  const { h, c, st, pilot, job } = short({ pond: true, item: "chitin" });
  try {
    const { hf } = h.world;
    const first = job()!;
    expect(first).toMatchObject({ auto: "scout", mode: "trip", label: "Shore for chitin" });
    expect(hf.waterAt(first.x, first.z)).toBeGreaterThan(hf.heightAt(first.x, first.z));
    pilot.finish(c, st, first);
    const second = job()!;
    expect(second.label).toBe("Shore for chitin");
    expect(Math.hypot(second.x - first.x, second.z - first.z)).toBeGreaterThanOrEqual(25);
  } finally {
    h.host.shutdown();
  }
});

test("He looks at once, replaces a blocked leg, and hunts prey that comes in sight", () => {
  const { h, ada, c, st, work, far, heading } = short();
  try {
    h.say(ada, "ee auto");
    expect(until(h, () => st.queue[0]?.auto === "scout", 1)).toBe(true);
    const first = st.queue[0]!, from = pos(h, ada);
    expect(until(h, () => Math.hypot(pos(h, ada).x - from.x, pos(h, ada).z - from.z) > 3, 3)).toBe(true);
    work.tripped(c, false, "Route blocked");
    expect(until(h, () => !!st.queue[0] && st.queue[0] !== first, 0.2)).toBe(true);
    const second = st.queue[0]!;
    expect([second.auto, far(second), heading(second) === heading(first)]).toEqual(["scout", far(first), false]);
    expect(st.doing).toBe("To Scout for hide");
    const at = pos(h, ada);
    creature(h, "dodo", { x: at.x + 6, z: at.z + 6 });
    expect(until(h, () => st.doing.startsWith("Hunting a dodo for hide"), 3)).toBe(true);
    expect(st.queue[0]).toMatchObject({ auto: "hunt-hide", mode: "empty" });
  } finally {
    h.host.shutdown();
  }
});
