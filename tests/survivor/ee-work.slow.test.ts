import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import { EE_DEFAULTS, EE_OP_ORDER } from "../../shared/net/ee.ts";
import { STRUCT_PICKUP } from "../../shared/world/upkeep.ts";
import { CMD_EE, CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { obeliskStatics } from "../../shared/world/obelisks.ts";
import { suitedCamp } from "../fixtures/led-suit.ts";
import { flatMap } from "../fixtures/map.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { boxOf, grovePlace, woods } from "../fixtures/wood-run.ts";
import { camp, count, id, look, restart, send, survivor, tame, until, type Place } from "../kit/kit.ts";

test("stock counts the box and replenishes the missing amount only", () => {
  const { h, ada, st, box } = woods({ off: 8 });
  h.host.items.mint(box, id("wood"), 6);
  h.say(ada, "ee stock 10 wood");
  expect(until(h, () => !st.leading, 32)).toBe(true);
  expect(st.note).toContain("complete");
  expect(boxOf(h, box).wood).toBe(10);
});

test("a stock watch yields to other orders and fills a loss on its next pass", () => {
  const { h, ada, st, me, box } = woods({ off: 8 });
  h.host.items.mint(box, id("wood"), 10);
  h.host.items.mint(me, id("stone"), 1);
  h.say(ada, "ee keep 10 wood");
  expect(until(h, () => st.doing === "Watching home stock", 8)).toBe(true);
  h.say(ada, "ee queue haul stone");
  expect(until(h, () => boxOf(h, box).stone === 1, 4)).toBe(true);
  h.host.items.inv(box).remove(0, 2);
  expect(until(h, () => boxOf(h, box).wood === 10, 55)).toBe(true);
  expect(until(h, () => st.doing === "Watching home stock", 4)).toBe(true);
  h.host.items.burnItem(box, id("wood"), 1);
  expect(h.say(ada, "ee unstick")[0]).toContain("Trying");
  expect(until(h, () => boxOf(h, box).wood === 10, 20)).toBe(true);
  h.say(ada, "ee cancel");
  expect([st.leading, st.queue.length]).toEqual([false, 0]);
});

test("a make order gathers its missing ingredient under the same lead", () => {
  const { h, ada, st, me } = woods();
  me.engrams.push(id("engram-pick"));
  h.host.items.mint(me, id("stone"), 1);
  h.host.items.mint(me, id("thatch"), 5);
  h.say(ada, "ee make pick");
  expect(until(h, () => !st.leading, 28)).toBe(true);
  expect(st.note).toContain("Made 1");
  expect(count(h, ada, "pick")).toBe(1);
});

test("home stock can include crafted goods with a live ingredient count", () => {
  const { h, ada, st, me, box } = woods({ off: 6 });
  me.engrams.push(id("engram-pick"));
  h.host.items.mint(box, id("pick"), 1);
  h.host.items.mint(box, id("wood"), 2);
  h.host.items.mint(box, id("stone"), 2);
  h.host.items.mint(box, id("thatch"), 20);
  expect(h.say(ada, "ee stock 3 stone picks")[0]).toContain("Stock");
  expect(until(h, () => !st.leading, 22)).toBe(true);
  expect(st.note).toContain("complete");
  expect(boxOf(h, box)).toEqual({ pick: 3 });
  expect(h.host.items.audit()).toEqual([]);
});

test("one unattended campfire batch survives a restart during a wood run", () => {
  const { h, ada, st, me, at, box, c } = woods({ off: 8, save: true, host: { wild: false } });
  const kind = id("campfire"), items = h.host.items;
  const fire = h.host.fixtures.ensure(h.world.structs.add(kind, at.x + 2, at.y + h.reg.halfY[kind]!, at.z, 0, me.team, 2000));
  items.mint(box, id("meat"), 8);
  items.mint(box, id("wood"), 30);
  st.policy = { ...EE_DEFAULTS, build: false, hunt: false, drops: false, water: "off", tools: false, mend: false };
  h.say(ada, "ee auto");
  expect(until(h, () => !!st.cooking && !!st.job && count(h, ada, "wood") > 0, 32)).toBe(true);
  expect(st.cooking?.task?.pending).toMatchObject({ count: 8, pid: fire.pid });
  expect(fire.fire).toBeTruthy();
  expect(c.open).toBe(0);
  const again = restart(h);
  try {
    const back = survivor(again, "ada", { cheats: false });
    const state = again.host.ee.state(again.client(back)!)!;
    expect(state.policy?.drops).toBe(false);
    expect(state.cooking?.task?.pending).toMatchObject({ count: 8, pid: fire.pid });
    if (!state.active) again.say(back, "ee auto");
    const home = again.host.records.byPid.get(box.pid)!;
    expect(until(again, () => boxOf(again, home).meat_cooked === 8, 230)).toBe(true);
    expect(state.cooking).toBeUndefined();
    expect(state.active).toBe(true);
    expect(again.host.items.audit()).toEqual([]);
  } finally {
    again.host.shutdown();
  }
});

test("a restart during a return trip preserves the cargo without a new harvest", () => {
  const { h, ada, st } = woods({ off: 20, save: true });
  h.say(ada, "ee gather 6 wood");
  expect(until(h, () => count(h, ada, "wood") >= 6, 15)).toBe(true);
  const got = count(h, ada, "wood"), home = st.home;
  const again = restart(h);
  try {
    const back = survivor(again, "ada", { cheats: false }), c = again.client(back)!;
    const state = again.host.ee.state(c)!;
    expect(state.queue[0]?.cargo?.find(([k]) => k === id("wood"))?.[1]).toBe(6);
    expect(state.leading).toBe(false);
    again.say(back, "ee resume");
    expect(until(again, () => !state.leading, 18)).toBe(true);
    expect(state.note).toContain("complete");
    expect(boxOf(again, again.host.records.byPid.get(home)!).wood).toBe(6);
    expect(count(again, back, "wood")).toBe(got - 6);
  } finally {
    again.host.shutdown();
  }
});

test("Unloading walks around the carrier and takes only the requested wood home", () => {
  const { h, ada, st, box, me } = woods({ off: 10 });
  const target = tame(h, ada, "trike");
  h.host.items.mint(target.rec, id("wood"), 20);
  h.host.items.mint(me, id("wood"), 7);
  expect(h.say(ada, "ee unload 12 wood")[0]).toContain("Assign a carrier");
  look(h, ada, target.e);
  expect(h.say(ada, "ee carrier")[0]).toContain("Assigned");
  h.say(ada, "ee unload 12 wood");
  const e = h.ent(ada), ents = h.world.ents;
  let passed = false;
  const finished = () => {
    if (ents.z[e]! > ents.z[target.e]! && Math.abs(ents.x[e]! - ents.x[target.e]!) > h.reg.footRadius[target.rec.kind]!) passed = true;
    return !st.leading;
  };
  expect(until(h, finished, 14)).toBe(true);
  expect(passed).toBe(true);
  expect(st.note).toContain("complete");
  expect(boxOf(h, box).wood).toBe(12);
  expect(boxOf(h, target.rec).wood).toBe(8);
  expect(count(h, ada, "wood")).toBe(7);
  expect(h.host.items.audit()).toEqual([]);
});

test("a survivor without a home can gather straight into the pack", () => {
  const { h, ada, st } = woods();
  st.home = 0;
  expect(h.say(ada, "ee pack 8 wood")[0]).toContain("Pack");
  expect(until(h, () => !st.leading, 20)).toBe(true);
  expect(st.note).toContain("8/8 complete");
  expect(count(h, ada, "wood")).toBeGreaterThanOrEqual(8);
  expect(st.queue).toHaveLength(0);
});

test("a tool made from scratch can supply the next tool and finish the order", () => {
  const { h, ada, me, st, box } = woods({ off: 8, items: {} });
  me.engrams.push(id("engram-pick"), id("engram-hatchet"));
  h.say(ada, "ee gather 15 wood");
  expect(until(h, () => !st.leading, 240)).toBe(true);
  expect(st.queue).toEqual([]);
  expect(boxOf(h, box).wood).toBe(15);
  expect(count(h, ada, "hatchet")).toBe(1);
  expect(count(h, ada, "pick")).toBe(1);
  expect(h.host.items.audit()).toEqual([]);
});

test("a saved tool replacement resumes its original delivery", () => {
  const { h, ada, me, st } = woods({ off: 10, save: true, items: { stone: 1, wood: 1, thatch: 10 } });
  me.engrams.push(id("engram-pick"));
  h.say(ada, "ee gather 10 stone");
  expect(until(h, () => !!st.queue[0]?.tools?.[0]?.pending, 4)).toBe(true);
  const again = restart(h);
  try {
    const back = survivor(again, "ada", { cheats: false });
    const state = again.host.ee.state(again.client(back)!)!;
    expect(state.queue[0]?.tools?.[0]?.pending?.item).toBe(id("pick"));
    again.say(back, "ee resume");
    expect(until(again, () => !state.leading, 60)).toBe(true);
    expect(state.queue).toEqual([]);
    expect(count(again, back, "pick")).toBe(1);
    expect(boxOf(again, again.host.records.byPid.get(state.home)!).stone).toBe(10);
    expect(again.host.items.audit()).toEqual([]);
  } finally {
    again.host.shutdown();
  }
});

test("a pack order counts only its target after making a pick from scratch", () => {
  const { h, ada, me, st } = woods({ items: {} });
  me.engrams.push(id("engram-pick"));
  h.say(ada, "ee pack 8 flint");
  expect(until(h, () => !st.leading, 120)).toBe(true);
  expect(count(h, ada, "pick")).toBe(1);
  expect(count(h, ada, "flint")).toBeGreaterThanOrEqual(8);
  expect(st.note).toContain("8/8 complete");
  expect(h.host.items.audit()).toEqual([]);
});

test("a field repair with carried supplies keeps filling the same load", () => {
  const { h, me, st, ada, box } = woods({ items: { hatchet: 1, flint: 1, wood: 1, thatch: 5 } });
  const { items } = h.host;
  items.setDur(me, items.inv(me).item.indexOf(id("hatchet")), 2);
  h.say(ada, "ee gather 40 wood");
  expect(until(h, () => !st.leading, 60)).toBe(true);
  expect(st.queue).toEqual([]);
  expect(boxOf(h, box).wood).toBe(40);
  expect(st.trips).toBe(1);
  expect(count(h, ada, "flint")).toBe(0);
  expect(items.audit()).toEqual([]);
});

test("The next order starts after Gather all stores one complete load", () => {
  const { h, ada, c, st, box, site, me } = woods({ off: 12, items: { hatchet: 1, pick: 1 } });
  try {
    const pin = h.host.pins.place(me.team, me.pid, site.x + 18, site.z, 0, false, "Camp");
    h.say(ada, "ee gather all here");
    h.say(ada, "ee queue walk camp");
    expect(until(h, () => !st.leading, 120)).toBe(true);
    expect(st.queue).toEqual([]);
    expect(st.trips).toBe(1);
    expect(boxOf(h, box).wood).toBeGreaterThan(0);
    expect(Math.hypot(c.body.x - pin.x, c.body.z - pin.z)).toBeLessThanOrEqual(pin.radius);
    expect(h.host.items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("Walking then flying to coloured obelisks ends at the terminals", () => {
  const eyes = [
    { name: "Hidden A", color: "green" as const, radius: 28, x: 416, y: 0, z: 70, yaw: 0 },
    { name: "Hidden B", color: "blue" as const, radius: 28, x: 80, y: 0, z: 380, yaw: 0 },
  ];
  const statics = eyes.flatMap(p => obeliskStatics(coreRegistry(), p, () => 0));
  const map = writeMap(flatMap(8, { tideEyes: eyes, statics }));
  const { h, ada } = suitedCamp({ place: { map, at: () => ({ x: 60, z: 70 }) } });
  try {
    const c = h.client(ada)!, { led, ee } = h.host;
    expect(h.say(ada, "ee walk green obelisk")[0]).toContain("Green Obelisk");
    const st = ee.state(c)!;
    h.say(ada, "ee queue go blue obelisk");
    h.run(3000);
    expect(st.doing).toMatch(/^Green Obelisk · \d+ m$/);
    expect(led.flying(c)).toBe(false);
    h.say(ada, "ee stop");
    expect(st.queue).toHaveLength(2);
    h.say(ada, "ee resume");
    let flewOnWalk = false;
    const walked = () => {
      if (st.queue.length < 2) return true;
      if (led.flying(c)) flewOnWalk = true;
      return !st.leading;
    };
    expect(until(h, walked, 90)).toBe(true);
    expect(flewOnWalk).toBe(false);
    expect(Math.hypot(c.body.x - 416, c.body.z - 70)).toBeLessThan(4);
    expect(until(h, () => led.flying(c), 20)).toBe(true);
    expect(until(h, () => !st.leading, 100)).toBe(true);
    expect([st.queue, st.why]).toEqual([[], ""]);
    expect(Math.hypot(c.body.x - 80, c.body.z - 380)).toBeLessThan(3);
    expect(c.open).toBe(0);
  } finally {
    h.host.shutdown();
  }
});

test("a trip interrupts a loaded order and resumes the exact remaining count", () => {
  const { h, ada, st, box } = woods({ off: 16 });
  h.say(ada, "ee gather 25 wood here");
  expect(until(h, () => count(h, ada, "wood") > 0, 16)).toBe(true);
  h.say(ada, "ee home");
  expect(st.queue[1]?.cargo?.some(([item]) => item === id("wood"))).toBe(true);
  expect(until(h, () => !st.leading, 50)).toBe(true);
  expect(st.queue).toEqual([]);
  expect(boxOf(h, box).wood).toBe(25);
  expect(h.host.items.audit()).toEqual([]);
});

test("a counted mixed harvest stops at the requested number of stored units", () => {
  const { h, ada, st, box } = woods({ off: 12, items: { hatchet: 2, pick: 2 } });
  h.say(ada, "ee gather all 100");
  expect(until(h, () => !st.leading, 120)).toBe(true);
  expect(st.queue).toEqual([]);
  expect(Object.values(boxOf(h, box)).reduce((a, n) => a + n, 0)).toBe(100);
  expect(h.host.items.audit()).toEqual([]);
});

test("a wood run yields to the next job at the first delivery", () => {
  const { h, ada, st, me, box } = woods({ off: 12 });
  h.host.items.mint(me, id("stone"), 3);
  h.say(ada, "ee gather wood");
  h.say(ada, "ee then store stone");
  expect(until(h, () => !st.leading, 70)).toBe(true);
  expect(st.queue).toEqual([]);
  expect(boxOf(h, box).wood).toBeGreaterThan(0);
  expect(boxOf(h, box).stone).toBe(3);
});

test("sorting distant boxes walks both legs and leaves the pack untouched", () => {
  const { h, ada, st, box, me } = woods({ off: 12 });
  const { items, fixtures } = h.host;
  const other = fixtures.ensure(h.world.structs.add(box.kind, box.x + 24, box.y, box.z, 0, me.team, 500));
  items.mint(box, id("stone"), 20);
  items.mint(me, id("stone"), 4);
  items.mint(other, id("stone"), 3);
  h.say(ada, "ee sort");
  expect(until(h, () => !st.leading, 40)).toBe(true);
  expect(boxOf(h, box).stone).toBe(23);
  expect(count(h, ada, "stone")).toBe(4);
  expect(items.audit()).toEqual([]);
});

test("emptying an assigned carrier moves every gatherable and keeps tools", () => {
  const { h, ada, st, box } = woods({ off: 12 });
  const target = tame(h, ada, "trike");
  const { items } = h.host;
  items.mint(target.rec, id("wood"), 20);
  items.mint(target.rec, id("flint"), 10);
  items.mint(target.rec, id("hatchet"), 1);
  look(h, ada, target.e);
  h.say(ada, "ee carrier");
  expect(h.say(ada, "ee store carrier")[0]).toContain("Empty carrier");
  expect(until(h, () => !st.leading, 50)).toBe(true);
  expect(st.queue).toEqual([]);
  expect(boxOf(h, box)).toMatchObject({ wood: 20, flint: 10 });
  expect(boxOf(h, target.rec)).toEqual({ hatchet: 1 });
  expect(items.audit()).toEqual([]);
});

test("an unarmed wood worker asks before learning a replacement hatchet", () => {
  const { h, ada, st, me, box } = woods({ off: 8, level: 10, items: { wood: 2, flint: 2, thatch: 20 } });
  const points = h.host.progression.engramPoints(me);
  h.say(ada, "ee gather 5 wood");
  expect(until(h, () => !!st.proposal, 4)).toBe(true);
  expect(st.leading).toBe(false);
  expect(h.host.progression.engramPoints(me)).toBe(points);
  h.say(ada, "ee approve");
  expect(until(h, () => !st.leading, 45)).toBe(true);
  expect(st.queue).toEqual([]);
  expect(boxOf(h, box).wood).toBe(5);
  expect(h.host.progression.engramPoints(me)).toBe(points - 3);
});

function homestead(): Place {
  const rows = Array.from({ length: 80 }, (_, i) => i % 9 === 0 ? 2 : i % 9 === 1 ? 1 : 0);
  const map = writeMap(flatMap(4, {
    nodes: [{
      kinds: ["core:tree", "core:rock", "core:bush"],
      first: Uint32Array.from({ length: 17 }, (_, c) => c > 5 ? rows.length : 0),
      kind: Uint8Array.from(rows),
      x: Uint16Array.from(rows, (_, k) => (5 + k % 10 * 6) * 1024),
      z: Uint16Array.from(rows, (_, k) => (3 + Math.floor(k / 10) * 6) * 1024),
      yaw: Uint16Array.from(rows, (_, k) => k * 2749),
    }],
    spawns: [{ name: "Camp", x: 92, z: 120, yaw: 0 }],
  }));
  return { map, at: h => h.world.spawn };
}

const buildingRules = {
  PlayerCharacterWaterDrainMultiplier: 0, PlayerCharacterFoodDrainMultiplier: 0, ResourcesRespawnPeriodMultiplier: .02,
};

const boosted = { ...buildingRules, XPMultiplier: 50, HarvestAmountMultiplier: 50, ItemStackSizeMultiplier: 10 };

function loadedStarter(wood: number) {
  const items = { pick: 1, hatchet: 1, stone: 201, wood, flint: 299, fiber: 150, thatch: 330, narcoberry: 99, berry: 249 };
  const made = suitedCamp({ place: homestead(), rules: boosted, items });
  made.me.xp = 682;
  made.me.engrams.push(id("engram-pick"), id("engram-hatchet"));
  made.h.run(200);
  expect(made.me.carryWeight![0]).toBeGreaterThan(made.me.carryWeight![1]);
  return made;
}

test("a loaded starter walks outside an enemy claim and stores the stone", () => {
  const { h, ada, me, at } = loadedStarter(48);
  const st = me.own(EE), floor = id("foundation_thatch");
  h.world.structs.add(floor, at.x + 3, at.y + h.reg.halfY[floor]!, at.z, 0, me.team + 1, 1000);
  expect(h.world.claims.enemyNear(me.team, at.x, at.z, 50, 10)).toBe(true);
  h.say(ada, "ee auto");
  expect(until(h, () => !!st.home && me.carryWeight![0] < me.carryWeight![1], 80)).toBe(true);
  const box = h.host.records.byPid.get(st.home)!;
  expect(box.team).toBe(me.team);
  expect(Math.hypot(box.x - at.x - 3, box.z - at.z)).toBeGreaterThan(50);
  // Learning to build raises his carry limit before the first deposit.
  expect(until(h, () => !!box.inv?.total(id("stone")), 180)).toBe(true);
  expect(boxOf(h, box).stone).toBe(201);
  expect(st.active && st.leading).toBe(true);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a blocked starter leaves a home marked by the player in place", () => {
  const { h, ada, me, at } = loadedStarter(48);
  const st = me.own(EE), floor = id("foundation_thatch");
  h.world.structs.add(floor, at.x + 3, at.y + h.reg.halfY[floor]!, at.z, 0, me.team + 1, 1000);
  h.say(ada, "ee home here");
  expect(st.anchored).toBe(true);
  h.say(ada, "ee auto");
  h.run(45000);
  expect(st.site?.x).toBeCloseTo(at.x);
  expect(st.site?.z).toBeCloseTo(at.z);
  expect(st.boxes).toEqual([]);
  expect(st.note).toContain("ground");
  h.host.shutdown();
});

test("greaves let a loaded starter gather missing wood before the first box", () => {
  const { h, ada, me } = loadedStarter(2);
  const st = me.own(EE);
  h.say(ada, "ee auto");
  expect(until(h, () => !!st.home, 80)).toBe(true);
  expect(st.active && st.leading).toBe(true);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("at normal rates autopilot grows past full boxes and exits both stone doors", () => {
  const { h, ada, me } = camp({ place: homestead(), host: { startingCreatures: 0 }, rules: buildingRules });
  const st = me.own(EE);
  h.say(ada, "ee auto");
  expect(until(h, () => st.boxes.length > 1, 1200)).toBe(true);
  expect(st.site?.finished).toBeUndefined();
  const starter = st.home;
  expect(until(h, () => st.boxes.some(pid => h.host.records.byPid.get(pid)?.kind === id("storage_large")), 3300)).toBe(true);
  expect(st.site?.finished).toBe("wood");
  expect(st.boxes).toContain(starter);
  // He can run out of rock and try again before the metal upgrade needs hide.
  expect(until(h, () => !!st.failures?.some(f => f.key === "metal" && f.why.includes("hide")), 11500)).toBe(true);
  expect(st.site?.finished).toBe("stone");
  expect(h.host.progression.level(me)).toBeLessThan(45);
  expect(st.active && st.leading).toBe(true);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("default autopilot builds from an empty pack on a 50× server", () => {
  const { h, ada, me } = camp({ place: homestead(), host: { startingCreatures: 0 }, rules: boosted });
  const st = me.own(EE);
  expect(send(h, ada, CMD_EE, w => {
    w.bits(EE_OP_ORDER, 4);
    w.string("auto");
  })).toBe(RESULT_OK);
  expect(until(h, () => !!st.home, 90)).toBe(true);
  expect(count(h, ada, "pick")).toBe(1);
  expect(count(h, ada, "hatchet")).toBe(1);
  expect([...h.host.records.byPid.values()].some(r => r.kind === id("bag") && r.inv?.total(id("stone")))).toBe(true);
  expect(until(h, () => st.site?.finished === "wood" && st.boxes.length > 1, 420)).toBe(true);
  expect(st.active && st.leading).toBe(true);
  expect(st.proposal).toBeUndefined();
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a menu starter keeps its box as autopilot expands and adds large storage", () => {
  const { h, ada, me } = suitedCamp({
    place: homestead(), host: { startingCreatures: 0 }, rules: boosted,
    items: { pick: 1, wood: 49, stone: 49, thatch: 390, berry: 200, narcoberry: 50, fiber: 100 },
  });
  const st = me.own(EE);
  me.engrams.push(id("engram-pick"));
  h.say(ada, "addxp 100");
  expect(h.host.eeOrders.request(h.client(ada)!, "build box", true).ok).toBe(true);
  expect(until(h, () => !!st.home, 60)).toBe(true);
  const first = st.home, frame = st.site!.fr;
  expect(st.site?.progressive).toBeFalsy();
  h.host.items.mint(me, id("fiber"), 1925);
  h.say(ada, "ee auto");
  expect(until(h, () => st.boxes.some(pid => h.host.records.byPid.get(pid)?.kind === id("storage_large")), 420)).toBe(true);
  expect(st.site).toMatchObject({ progressive: true, fr: frame, finished: "wood" });
  expect(st.boxes).toContain(first);
  expect(st.active && st.leading).toBe(true);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a fresh survivor builds storage and a wood room at normal XP and yields", () => {
  const { h, ada, me } = camp({ place: homestead(), host: { startingCreatures: 0 }, rules: buildingRules });
  const st = me.own(EE);
  expect(send(h, ada, CMD_EE, w => {
    w.bits(EE_OP_ORDER, 4);
    w.string("build wood");
  })).toBe(RESULT_OK);
  expect(until(h, () => !!st.home, 130)).toBe(true);
  const starter = st.home, frame = st.site!.fr;
  expect(st.site!.parts).toHaveLength(1);
  expect(h.host.progression.level(me)).toBeLessThan(11);
  expect(until(h, () => st.site!.parts!.length > 1, 1600)).toBe(true);
  const second = st.site!.parts![1]!;
  expect(h.host.records.byPid.get(second)?.kind).toBe(id("foundation_thatch"));
  expect(until(h, () => !st.leading, 2000)).toBe(true);
  expect(h.host.records.byPid.get(second)?.kind).toBe(id("foundation_wood"));
  expect(st.queue).toEqual([]);
  expect(st.site).toMatchObject({ fr: frame, depth: 2, finished: "wood" });
  expect(st.site!.boxes).toContain(starter);
  expect(st.site!.boxes.length).toBeGreaterThan(1);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("one menu order earns its way from an empty pack to a metal house", () => {
  const { h, ada, me } = camp({
    place: homestead(), host: { startingCreatures: 0 }, rules: { ...buildingRules, XPMultiplier: 24, HarvestAmountMultiplier: 2 },
  });
  const { records, items } = h.host;
  const st = me.own(EE);
  expect(send(h, ada, CMD_EE, w => {
    w.bits(EE_OP_ORDER, 4);
    w.string("build metal");
  })).toBe(RESULT_OK);
  expect(until(h, () => !!st.home, 150)).toBe(true);
  const frame = st.site!.fr;
  for (const tier of ["wood", "stone", "metal"]) {
    expect(until(h, () => st.site?.finished === tier || !st.leading, 1100)).toBe(true);
    expect(st.site).toMatchObject({ finished: tier, fr: frame });
    expect(st.proposal).toBeUndefined();
    if (tier === "wood") {
      const store = records.byPid.get(st.home)!;
      // The shortfall requires real crafting at all three stations.
      const supplies = { hide: 100, ingot: 559, ore: 12, paste: 163, chitin: 4, stone: 248, flint: 5, wood: 100, fiber: 40 };
      for (const [name, n] of Object.entries(supplies)) expect(items.mint(store, id(name), n)).toBe(n);
    }
  }
  expect(st.queue).toEqual([]);
  expect(st.site!.boxes.length).toBeGreaterThanOrEqual(4);
  for (const name of ["smithy", "forge", "mortar"]) {
    const benches = [...records.byPid.values()].filter(rec => rec.kind === id(name));
    expect(benches).toHaveLength(1);
    expect(benches[0]!.team).toBe(me.team);
  }
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("the storage wing keeps up with a long climb to level 45", () => {
  const { h, ada, at, me } = camp({ place: homestead(), host: { startingCreatures: 0 }, rules: buildingRules });
  const { fixtures, items, records } = h.host, kind = id("smithy");
  const smith = fixtures.ensure(h.world.structs.add(kind, at.x + 5, at.y + h.reg.halfY[kind]!, at.z, 0, me.team, 2000));
  items.mint(smith, id("ingot"), 560);
  items.mint(smith, id("paste"), 164);
  const st = me.own(EE);
  expect(send(h, ada, CMD_EE, w => {
    w.bits(EE_OP_ORDER, 4);
    w.string("build metal");
  })).toBe(RESULT_OK);
  for (let seconds = 0; seconds < 36000 && st.leading; seconds++) h.run(1000);
  expect(st.note).toContain("Storage ready");
  expect(st.queue).toEqual([]);
  expect(st.site!.finished).toBe("metal");
  expect(st.site!.depth).toBeGreaterThan(2);
  expect(st.boxes.some(pid => records.byPid.get(pid)?.kind === id("storage_large"))).toBe(true);
  expect(boxOf(h, smith)).toEqual({});
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("Gather builds its first box without counting the building supplies", () => {
  const { h, ada, me } = camp({ place: homestead(), host: { startingCreatures: 0 } });
  const st = me.own(EE);
  expect(send(h, ada, CMD_EE, w => {
    w.bits(EE_OP_ORDER, 4);
    w.string("gather 10 wood");
  })).toBe(RESULT_OK);
  expect(until(h, () => !st.leading, 200)).toBe(true);
  expect(st.queue).toEqual([]);
  expect(boxOf(h, h.host.records.byPid.get(st.home)!).wood).toBe(10);
  h.host.shutdown();
});

test("a counted delivery extends a row, learns large boxes and repays the wood", () => {
  const { h, ada, me } = camp({
    place: homestead(), host: { startingCreatures: 0 }, rules: { ...buildingRules, XPMultiplier: 3 },
  });
  const st = me.own(EE);
  expect(send(h, ada, CMD_EE, w => {
    w.bits(EE_OP_ORDER, 4);
    w.string("gather 9800 wood");
  })).toBe(RESULT_OK);
  for (let seconds = 0; seconds < 4000 && st.leading; seconds++) h.run(1000);
  expect(st.queue).toEqual([]);
  expect(st.proposal).toBeUndefined();
  const boxes = st.boxes.map(pid => h.host.records.byPid.get(pid)!);
  expect(boxes[0]!.kind).toBe(id("storage_box"));
  expect(boxes.at(-1)!.kind).toBe(id("storage_large"));
  expect(boxes.reduce((n, box) => n + h.host.items.inv(box).total(id("wood")), 0)).toBe(9800);
  expect(st.site!.parts!.length).toBeGreaterThan(1);
  const first = boxes[0]!, last = boxes.at(-1)!;
  for (const box of boxes) {
    expect(Math.abs((box.x - first.x) * (last.z - first.z) - (box.z - first.z) * (last.x - first.x))).toBeLessThan(.01);
    expect(h.host.items.inv(box).total(id("wood"))).toBeGreaterThan(0);
  }
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a menu delivery replaces a home box picked up during the job", () => {
  const { h, ada, st, ref, box } = woods({
    off: 3, rules: { AlwaysAllowStructurePickup: true }, items: { hatchet: 1, piece_foundation_thatch: 1 },
  });
  expect(send(h, ada, CMD_EE, w => {
    w.bits(EE_OP_ORDER, 4);
    w.string("gather 5 wood");
  })).toBe(RESULT_OK);
  expect(send(h, ada, CMD_STRUCT, w => (w.u32(ref), w.u8(STRUCT_PICKUP)))).toBe(RESULT_OK);
  expect(until(h, () => !st.leading, 90)).toBe(true);
  expect(st.queue).toEqual([]);
  expect(st.home).not.toBe(box.pid);
  expect(boxOf(h, h.host.records.byPid.get(st.home)!).wood).toBe(5);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("autopilot gathers by hand with building and tool making off", () => {
  const { h, ada, me } = camp({ place: grovePlace(), host: { startingCreatures: 0 } });
  const st = me.own(EE);
  h.say(ada, "ee auto tools off");
  h.say(ada, "ee auto build off");
  h.say(ada, "ee auto mend off");
  h.say(ada, "ee auto");
  expect(until(h, () => count(h, ada, "wood") > 0, 60)).toBe(true);
  h.say(ada, "ee auto gather off");
  h.run(2000);
  expect(st.active).toBe(true);
  expect(st.queue).toHaveLength(0);
  expect(st.site).toBeUndefined();
  expect(count(h, ada, "hatchet")).toBe(0);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("autopilot grows an empty camp into a wood home and two stone floors", () => {
  const { h, ada, me } = camp({
    place: homestead(), host: { startingCreatures: 0 }, rules: { ...buildingRules, XPMultiplier: 24, HarvestAmountMultiplier: 2 },
  });
  const st = me.own(EE);
  h.say(ada, "ee engram auto");
  h.say(ada, "ee auto build on");
  h.say(ada, "ee auto expand off");
  expect(h.say(ada, "ee auto")[0]).toContain("started");
  expect(until(h, () => !!st.site?.finished, 2400)).toBe(true);
  expect(st.site).toMatchObject({ progressive: true, finished: "wood", depth: 3 });
  const frame = st.site!.fr;
  h.say(ada, "ee auto expand on");
  h.host.items.mint(h.host.records.byPid.get(st.home)!, id("hide"), 150);
  expect(until(h, () => st.site?.finished === "stone", 6600)).toBe(true);
  expect(st.site).toMatchObject({ progressive: true, finished: "stone", depth: 5, fr: frame });
  expect(st.active).toBe(true);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a fresh pilot walks beyond the local tree search to start a home", () => {
  const map = writeMap(flatMap(6, {
    nodes: [{
      kinds: ["core:tree", "core:rock", "core:bush"],
      first: Uint32Array.from({ length: 37 }, (_, c) => c > 10 ? 6 : c > 7 ? 1 : 0),
      kind: Uint8Array.of(1, 0, 1, 2, 0, 2),
      x: Uint16Array.from([20, 30, 28, 25, 40, 36], x => x * 1024),
      z: Uint16Array.from([30, 30, 26, 28, 40, 29], z => z * 1024),
      yaw: new Uint16Array(6),
    }],
    spawns: [{ name: "Beach", x: 80, z: 94, yaw: 0 }],
  }));
  const { h, ada, me } = camp({ place: { map, at: h => h.world.spawn }, host: { startingCreatures: 0 }, rules: boosted });
  const st = me.own(EE);
  h.say(ada, "ee auto");
  expect(until(h, () => !!st.home, 130)).toBe(true);
  expect(st.homeX).toBeGreaterThan(190);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});
