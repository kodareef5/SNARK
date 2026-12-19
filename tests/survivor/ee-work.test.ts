import { expect, spyOn, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import { JOB_NEAR } from "../../server/ee/jobs.ts";
import { Advice } from "../../server/ee/advice.ts";
import { goalMoment } from "../../shared/autopilot/index.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { readHints, validOrder } from "../../server/ee/saved-work.ts";
import { RecordCodec, idMap } from "../../server/persist/codec.ts";
import { savedAs, savedId } from "../../server/saved.ts";
import { EE_DEFAULTS, EE_OP_ORDER, EE_QUEUE_MAX, writePolicy } from "../../shared/net/ee.ts";
import { CMD_EE, RESULT_DENIED, RESULT_INVALID, RESULT_OK } from "../../shared/net/protocol.ts";
import { boxOf, grovePlace, homeBox, told, woods } from "../fixtures/wood-run.ts";
import { camp, count, creature, id, pilot, pond, pos, put, restart, rules, send, survivor, until } from "../kit/kit.ts";

test("a counted delivery and the next job survive a manual pause", () => {
  const { h, ada, st, box, me } = woods({ off: 12 });
  h.host.items.mint(me, id("stone"), 10);
  expect(h.say(ada, "ee gather 12 wood")[0]).toContain("Gather wood");
  expect(h.say(ada, "ee queue haul 3 stone")[0]).toContain("Queued");
  expect(until(h, () => count(h, ada, "wood") > 0, 20)).toBe(true);
  h.say(ada, "ee pause");
  h.run(450);
  expect(st.leading).toBe(false);
  expect(told(ada).work?.queue).toHaveLength(2);
  expect(h.say(ada, "ee resume")[0]).toContain("resumed");
  expect(until(h, () => !st.leading, 35)).toBe(true);
  expect(st.note).toContain("complete");
  expect(st.queue).toHaveLength(0);
  expect(boxOf(h, box)).toMatchObject({ wood: 12, stone: 3 });
  expect(count(h, ada, "stone")).toBe(7);
});

test("an interrupted recipe collects the existing job without paying twice", () => {
  const { h, ada, me } = camp({ items: { stone: 2, wood: 2, thatch: 20 } });
  me.engrams.push(id("engram-pick"));
  const c = h.client(ada)!;
  expect(h.say(ada, "ee please craft me 2 picks")[0]).toContain("Make");
  expect(until(h, () => me.jobs.length > 0, 2)).toBe(true);
  pilot(h, ada).moveZ = 1;
  h.run(300);
  pilot(h, ada).moveZ = 0;
  expect(h.host.led.has(c)).toBe(false);
  h.run(3000);
  expect(count(h, ada, "pick")).toBe(1);
  h.say(ada, "ee resume");
  expect(until(h, () => !h.host.led.has(c), 12)).toBe(true);
  expect(h.host.ee.state(c)?.note).toContain("Made 2");
  expect(count(h, ada, "pick")).toBe(2);
  expect(count(h, ada, "wood")).toBe(0);
});

test("Home + storage starts building and stocking without changing other choices", () => {
  const { h, ada, me } = camp();
  const st = me.own(EE);
  st.policy = { ...EE_DEFAULTS, stock: false, build: false, suit: false, fly: true };
  const before = { ...st.policy };
  h.say(ada, "ee auto");
  expect(st.policy).toEqual(before);
  const result = send(h, ada, CMD_EE, w => {
    w.bits(EE_OP_ORDER, 4);
    w.string("auto home");
  });
  expect(result).toBe(RESULT_OK);
  expect(st.policy).toEqual({ ...before, stock: true, build: true });
  expect(st.active && st.leading).toBe(true);
  h.host.shutdown();
});

test("the menu rejects bad orders and leaves disabled jobs idle", () => {
  const { h, ada } = camp();
  const ask = (text: string) => send(h, ada, CMD_EE, w => {
    w.bits(EE_OP_ORDER, 4);
    w.string(text);
  });
  expect(ask("give stone 200")).toBe(RESULT_DENIED);
  expect(ask("a".repeat(129))).toBe(RESULT_INVALID);
  expect(ask("build 999")).toBe(RESULT_DENIED);
  expect(ask("make 0 pick")).toBe(RESULT_DENIED);
  expect(ask("make 1 pick at #9999")).toBe(RESULT_DENIED);
  expect(ask("make 1 unknown_recipe")).toBe(RESULT_DENIED);
  expect(h.say(ada, "ee make 2 hatchets")[0]).toContain("level 2");
  expect(h.host.ee.state(h.client(ada)!)?.queue ?? []).toEqual([]);
  h.say(ada, "setting SirEEJobs false");
  expect(ask("make 1 pick")).toBe(RESULT_DENIED);
  expect(count(h, ada, "stone")).toBe(0);
});

test("a saved queue waits for resume and keeps the approved destination", () => {
  const { h, ada, me, at } = camp({ save: true });
  h.host.pins.place(me.team, me.pid, at.x, at.z + 20, 0, false, "Cove");
  h.say(ada, "ee walk Cove");
  h.say(ada, "ee queue make pick");
  const again = restart(h);
  try {
    const back = survivor(again, "ada", { cheats: false }), c = again.client(back)!;
    const st = again.host.ee.state(c)!;
    expect(st.queue.map(a => a.mode)).toEqual(["trip", "make"]);
    expect(st.leading).toBe(false);
    again.say(back, "ee cancel 2");
    again.say(back, "ee resume");
    expect(st.leading).toBe(true);
    expect(until(again, () => !st.leading, 12)).toBe(true);
    expect(st.queue).toHaveLength(0);
  } finally {
    again.host.shutdown();
  }
});

const pantry = { auto: "pantry", mode: "take", x: 100, z: 101, target: 42, item: "core:berry", amount: 2, label: "Food" } as const;
const flee = { auto: "flee", mode: "trip", x: 98, z: 110, label: "Escape" } as const;
const away = { auto: "away", mode: "pack", x: 99, z: 115, label: "Gather", material: "wood", item: "core:wood" } as const;
const orders = () => Array.from({ length: EE_QUEUE_MAX }, (_, i) => ({ mode: "trip" as const, x: 80 + i, z: 95, label: "Stop " + i }));

test("A full queue keeps its slots and order through two urgent acts and a restart", () => {
  const { h, me, ada } = camp({ save: true });
  const st = me.own(EE), work = h.host.ee.work!;
  st.out = true;
  st.queue = [flee, pantry, ...orders()];
  expect(work.news(st)?.queue).toEqual(orders().map(a => a.label));
  expect(work.cancel(h.client(ada)!, 1)).toBe("");
  expect(st.queue.slice(0, 4).map(a => a.label)).toEqual(["Escape", "Food", "Stop 0", "Stop 2"]);
  st.queue.splice(3, 0, orders()[1]!);
  const again = restart(h);
  try {
    const back = survivor(again, "ada", { cheats: false });
    const saved = again.host.ee.state(again.client(back)!)!;
    expect(saved.queue.map(a => a.label)).toEqual(orders().map(a => a.label));
  } finally {
    again.host.shutdown();
  }
});

test("An update during a food run keeps the interrupted load", () => {
  const { h, me, ada } = camp({ save: true });
  h.say(ada, "ee auto");
  const st = me.own(EE);
  st.queue = [flee, pantry, { mode: "stock", auto: "stock-wood", label: "Wood", x: 91, z: 95, amount: 40, item: "core:wood", cargo: [[id("wood"), 6]] }];
  const again = restart(h);
  try {
    const saved = again.host.records.byPid.get(me.pid)!.part(EE)!;
    expect(saved.resumeAfterUpdate).toBe(true);
    expect(saved.paused).toMatchObject({ auto: "stock-wood", cargo: [[id("wood"), 6]] });
  } finally {
    again.host.shutdown();
  }
});

test("Old saves shed urgent acts but still reject broken or excess player orders", () => {
  const { h, me } = camp();
  const codec = new RecordCodec(Uint16Array.from(h.reg.ids, (_, i) => i), idMap(h.reg, h.reg.ids.map((n, i) => [n, i]), h.reg.ids.length), false);
  const auto = savedAs(savedId("ee_autopilot"))!, manual = savedAs(savedId("sir_ee"))!;
  const writeAuto = auto.write, writeManual = manual.write;
  const load = (task: unknown, queue: unknown[]) => {
    auto.write = (_, w) => {
      writePolicy(w, { ...EE_DEFAULTS, car: true }, true);
      w.varint(0);
      w.bool(true);
      w.string(JSON.stringify(task));
    };
    manual.write = (_, w) => {
      w.u8(8);
      w.uint53(0);
      w.string(JSON.stringify(queue));
    };
    return codec.decode({ pid: me.pid, kind: me.kind, x: 0, y: 0, z: 0, yaw: 0, data: codec.encode(me) });
  };
  try {
    const st = me.own(EE);
    st.out = true;
    st.policy = { ...EE_DEFAULTS };
    const saved = load(away, [flee, pantry, ...orders()])!.part(EE)!;
    expect(saved.queue).toHaveLength(EE_QUEUE_MAX);
    expect(saved.policy).toMatchObject({ car: true, collect: true, drops: false });
    expect(saved.paused).toBeUndefined();
    expect(load(pantry, [])!.part(EE)!.paused).toBeUndefined();
    expect(load(away, [...orders(), ...orders()])).toBeNull();
    expect(load({ ...pantry, target: 0 }, [])).toBeNull();
    expect(load(away, [{ ...away, auto: undefined }])).toBeNull();
  } finally {
    auto.write = writeAuto;
    manual.write = writeManual;
    h.host.shutdown();
  }
});

test("a saved pending craft is collected once after rejoining", () => {
  const { h, ada, me } = camp({ save: true, items: { stone: 1, wood: 1, thatch: 10 } });
  me.engrams.push(id("engram-pick"));
  h.say(ada, "ee make 1 pick");
  expect(until(h, () => me.jobs.length === 1, 2)).toBe(true);
  const again = restart(h);
  try {
    const back = survivor(again, "ada", { cheats: false }), c = again.client(back)!;
    const state = again.host.ee.state(c)!;
    expect(state.queue[0]?.task?.pending?.item).toBe(id("pick"));
    again.say(back, "ee resume");
    expect(until(again, () => !state.leading, 8)).toBe(true);
    expect(state.note).toContain("Made 1");
    expect(count(again, back, "pick")).toBe(1);
  } finally {
    again.host.shutdown();
  }
});

test("a new job goes first, then appends and a refused job leaves the queue alone", () => {
  const { h, ada, st } = woods();
  h.say(ada, "ee gather 80 wood");
  h.say(ada, "ee then make pick");
  const first = st.queue[0];
  h.say(ada, "ee home");
  expect(st.queue.map(a => a.mode)).toEqual(["trip", "gather", "make"]);
  expect(st.queue[1]).toBe(first);
  expect(h.say(ada, "ee make 3 hatchets")[0]).toContain("level");
  expect(st.queue.map(a => a.mode)).toEqual(["trip", "gather", "make"]);
  h.say(ada, "ee skip");
  expect(st.queue[0]).toBe(first);
  expect(st.leading).toBe(true);
  h.say(ada, "ee cancel");
  expect(st.queue).toEqual([]);
});

test("A trip begun after a long stand is not called stalled until it has stood eight seconds itself", () => {
  const { h, c } = woods();
  try {
    const { activity } = h.host.ee.work!, world = h.world;
    const sample = (phase: "ready" | "trip", seconds: number) => {
      for (let i = 0; i < seconds; i++) {
        world.tick += TICK_RATE;
        activity.sample(c, world.tick, phase, "");
      }
    };
    activity.enter(c);
    sample("ready", 10);
    // The trip begins: before its first sample, and at it, nothing has stalled.
    expect(activity.stalled(c, world.tick)).toBe(false);
    sample("trip", 1);
    expect(activity.stalled(c, world.tick)).toBe(false);
    sample("trip", 8);
    expect(activity.stalled(c, world.tick)).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("Sir. EE cuts the wood a second pick lacks before he makes the two", () => {
  const { h, ada, me } = camp({ place: grovePlace(), items: { hatchet: 1, stone: 2, wood: 1, thatch: 20 } });
  put(h, ada, { x: 96, z: 99 });
  me.engrams.push(id("engram-pick"));
  const st = me.own(EE);
  h.say(ada, "ee make 2 picks");
  // Nothing is queued until the pack holds the parts of both.
  expect(until(h, () => !!me.jobs.length, 8)).toBe(true);
  expect(me.jobs[0]!.left).toBe(2);
  expect(until(h, () => !st.leading, 16)).toBe(true);
  expect(count(h, ada, "pick")).toBe(2);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("The next recipe can draw from a box while the first craft runs", () => {
  const { h, ada, me, box, st } = woods({ off: 4, items: { stone: 2, wood: 1, thatch: 20 } });
  try {
    me.engrams.push(id("engram-pick"));
    h.host.items.mint(box, id("wood"), 3);
    h.say(ada, "ee make 2 picks");
    expect(until(h, () => !!me.jobs.length && boxOf(h, box).wood === 2, 3)).toBe(true);
    expect(count(h, ada, "pick")).toBe(0);
    expect(until(h, () => !st.leading, 12)).toBe(true);
    expect(count(h, ada, "pick")).toBe(2);
    expect(h.host.items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("a worn hatchet pays the player repair price and keeps its quality", () => {
  const { h, ada, st, me, box } = woods({ off: 10, items: { wood: 1, thatch: 5 } });
  const { items } = h.host, inv = items.inv(me);
  items.mint(me, id("hatchet"), 1, 2);
  items.setDur(me, inv.item.indexOf(id("hatchet")), 0);
  items.mint(box, id("flint"), 2);
  h.say(ada, "ee gather 10 wood");
  expect(until(h, () => !st.leading, 35)).toBe(true);
  expect(st.queue).toEqual([]);
  expect(boxOf(h, box)).toMatchObject({ flint: 1, wood: 10 });
  const slot = inv.item.indexOf(id("hatchet"));
  expect(inv.dur[slot]).toBeGreaterThan(1);
  expect(inv.quality[slot]).toBe(2);
  expect(items.audit()).toEqual([]);
});

test("Sir. EE waits for a craft the player already started", () => {
  const { h, ada, me } = camp({ items: { stone: 2, wood: 2, thatch: 20 } });
  me.engrams.push(id("engram-pick"));
  expect(h.host.progression.craft(me, id("pick"), 1)).toBe(RESULT_OK);
  h.say(ada, "ee make 1 pick");
  expect(until(h, () => count(h, ada, "pick") === 2, 10)).toBe(true);
  h.run(500);
  expect(h.host.ee.state(h.client(ada)!)!.queue).toHaveLength(0);
  expect(h.host.items.audit()).toEqual([]);
});

test("bad expedition hints leave a valid order intact when a job resumes", () => {
  const job = { mode: "gather", label: "Wood", x: 4, z: 2, material: "wood", amount: 20 } as const;
  for (const junk of [null, [], 4, {}, { where: job, want: [null] }, { where: job, want: [] }]) {
    const a = readHints({ ...job, destination: junk, voyage: junk, intent: junk } as unknown as Parameters<typeof readHints>[0]);
    expect(a).toEqual(job);
    expect(validOrder(a)).toBeTrue();
  }
  const v = { ...job, voyage: { where: job, want: [["core:wood", 20] as [string, number]], expected: [], work: 20, unload: 5 } };
  expect(readHints({ ...v })).toEqual(v);
});

test("a saved order needs a destination, a valid count and complete tasks", () => {
  const job = { mode: "gather", label: "Wood", x: 4, z: 2, material: "wood", amount: 20 };
  expect(validOrder(job)).toBe(true);
  expect(validOrder({ ...job, z: null })).toBe(false);
  expect(validOrder({ ...job, amount: -4 })).toBe(false);
  expect(validOrder({ ...job, cargo: [[4, "10"]] })).toBe(false);
  expect(validOrder({ ...job, tools: [{}] })).toBe(false);
  expect(validOrder({ ...job, relay: { pid: 1, stacks: [[1, 10]], reserve: [] } })).toBe(false);
});

test("The server resolves map sites and keeps their proper names out of orders", () => {
  const { h, ada, at, me } = camp();
  try {
    const c = h.client(ada)!;
    h.world.tideEyes = [{ name: "Private site", color: "red", x: at.x + 12, y: at.y, z: at.z, radius: 30, yaw: 0 }];
    const ask = (text: string) => send(h, ada, CMD_EE, w => {
      w.bits(EE_OP_ORDER, 4);
      w.string(text);
    });
    expect(ask("go @blue")).toBe(RESULT_DENIED);
    expect(ask("go @site-999")).toBe(RESULT_DENIED);
    expect(ask("go Private site")).toBe(RESULT_DENIED);
    h.host.pins.place(me.team, me.pid, at.x, at.z + 25, 0, false, "Red Obelisk");
    expect(ask("walk @red")).toBe(RESULT_OK);
    const st = h.host.ee.state(c)!;
    expect(st.queue[0]).toMatchObject({ x: at.x + 12, z: at.z, label: "Red Obelisk", fly: false });
    expect(st.doing).toContain("Red Obelisk");
    expect(h.say(ada, "ee queue fly to @red")[0]).toContain("Queued Red Obelisk");
    expect(st.queue[1]?.fly).toBe(true);
    expect(h.say(ada, "ee queue walk red obelisk")[0]).toContain("Queued");
    expect(st.queue[2]?.z).toBeCloseTo(at.z + 25);
    expect(JSON.stringify(told(ada).work)).not.toContain("Private site");
    expect(h.say(ada, "ee cancel")[0]).toContain("cleared");
    expect(h.say(ada, "ee go blue obelisk")[0]).toContain("No such landmark");
    expect(st.leading).toBe(false);
  } finally {
    h.host.shutdown();
  }
});

test("Gather all fixes its centre at home, here or the chosen pin", () => {
  const { h, ada, site, box, st, me } = woods();
  try {
    h.host.pins.place(me.team, me.pid, 101, 102, 0, false, "North");
    const order = (text: string) => h.host.eeOrders.request(h.client(ada)!, text);
    expect(order("gather 0 all").ok).toBe(false);
    expect(order("clear all").ok).toBe(false);
    expect(order("keep 10 all").ok).toBe(false);
    expect(order("gather all").ok).toBe(true);
    expect(st.queue[0]).toMatchObject({ mode: "gather", material: "all", x: box.x, z: box.z });
    expect(order("queue gather all resources here").ok).toBe(true);
    expect(st.queue[1]).toMatchObject({ x: site.x, z: site.z });
    expect(order("queue gather all at North").ok).toBe(true);
    expect(st.queue[2]).toMatchObject({ x: 101, z: 102 });
    expect(order("queue gather all home at North").ok).toBe(false);
    const first = st.queue[0]!;
    expect(validOrder({ ...first, sweep: { ring: 2, mask: 7 } })).toBe(true);
    expect(validOrder({ ...first, sweep: { ring: -1, mask: 7 } })).toBe(false);
    expect(validOrder({ ...first, sweep: { ring: 99, mask: 0 } })).toBe(false);
    expect(validOrder({ ...first, sweep: { ring: 1, mask: Infinity } })).toBe(false);
    expect(validOrder({ ...first, amount: 1 })).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("wood orders from chat and the menu repeat and share the same home", () => {
  const { h, ada, c, st, site } = woods({ off: 12 });
  h.say(ada, "ee home here");
  for (const order of ["wood", "chop wood", "gather wood"]) {
    expect(h.host.eeOrders.request(c, order).ok).toBe(true);
    expect(st.queue[0]).toMatchObject({ mode: "gather", material: "wood", x: site.x, z: site.z });
    expect(st.queue[0]?.amount).toBeUndefined();
    h.say(ada, "ee cancel");
  }
  expect(send(h, ada, CMD_EE, w => {
    w.bits(EE_OP_ORDER, 4);
    w.string("gather wood 100");
  })).toBe(RESULT_OK);
  expect(st.queue[0]).toMatchObject({ mode: "gather", amount: 100, x: site.x, z: site.z });
  expect(h.say(ada, "ee status")).toEqual(h.say(ada, "ee"));
  expect(h.say(ada, "ee help")[0]).toContain("ee store");
  h.say(ada, "ee clear wood");
  expect(st.queue[0]?.mode).toBe("clear");
});

test("Ask prices a recipe before starting and refuses a smaller allowance", () => {
  const { h, ada, me } = camp({ level: 10, items: { wood: 1, thatch: 10, flint: 1 } });
  const { progression, ee, eeOrders } = h.host, c = h.client(ada)!;
  const before = progression.engramPoints(me), request = (text: string) => eeOrders.request(c, text);
  expect(request("approve 1 make 1 hatchet").text).toContain("3 points");
  expect(ee.state(c)!.queue).toHaveLength(0);
  expect(progression.engramPoints(me)).toBe(before);
  h.run(300);
  expect(told(ada).work?.approval).toContain("hatchet");
  expect(request("approve").ok).toBe(true);
  expect(until(h, () => count(h, ada, "hatchet") === 1, 10)).toBe(true);
  expect(progression.engramPoints(me)).toBe(before - 3);
  expect(request("approve").ok).toBe(false);
});

test("Never invalidates an old bill and the policy and home survive a save", () => {
  const { h, ada, at } = camp({ level: 10, save: true });
  h.say(ada, "ee home here");
  expect(h.say(ada, "ee make hatchet")[0]).toContain("points");
  h.say(ada, "ee engram never");
  expect(h.say(ada, "ee approve")[0]).toContain("no pending");
  const again = restart(h);
  try {
    const back = survivor(again, "ada", { cheats: false }), st = again.host.ee.state(again.client(back)!)!;
    expect(st).toMatchObject({ home: 0, anchored: true, engram: "never" });
    expect(st.homeX).toBeCloseTo(at.x);
    expect(st.homeZ).toBeCloseTo(at.z);
    expect(again.say(back, "ee make hatchet")[0]).toContain("engram");
    expect(st.queue).toEqual([]);
  } finally {
    again.host.shutdown();
  }
});

test("Store empties gathered materials and Sort joins stacks across tribe boxes", () => {
  const { h, ada, box, me, st, c } = woods({ off: 4 });
  const { items, fixtures } = h.host;
  const second = fixtures.ensure(h.world.structs.add(box.kind, box.x + 3, box.y, box.z, 0, me.team, 500));
  items.mint(box, id("wood"), 12);
  items.mint(second, id("wood"), 31);
  items.mint(me, id("wood"), 5);
  items.mint(me, id("flint"), 7);
  items.mint(me, id("meat_cooked"), 2);
  st.home = 0;
  h.say(ada, "ee unload");
  expect(until(h, () => !st.leading, 5)).toBe(true);
  expect(st.home).toBe(second.pid);
  expect(boxOf(h, second).wood).toBe(36);
  expect([count(h, ada, "flint"), count(h, ada, "hatchet"), count(h, ada, "meat_cooked")]).toEqual([0, 2, 2]);
  h.say(ada, "ee sort");
  expect(until(h, () => !st.leading, 5)).toBe(true);
  expect(st.note).toBe("Storage sorted");
  expect(boxOf(h, second).wood).toBe(48);
  expect(boxOf(h, box).wood).toBeUndefined();
  expect(c.open).toBe(0);
  expect(items.audit()).toEqual([]);
});

test("a failed pickup yields to the next order without asking for Resume", () => {
  const { h, ada, st, me, box } = woods({ off: 4 });
  h.host.items.mint(me, id("flint"), 7);
  const order = (words: string) => h.host.eeOrders.request(h.client(ada)!, words);
  expect(order("store flint").ok).toBe(true);
  expect(order("then store").ok).toBe(true);
  h.host.items.burnItem(me, id("flint"), 7);
  h.host.items.mint(me, id("wood"), 3);
  expect(until(h, () => !st.leading, 10)).toBe(true);
  expect(st.queue).toEqual([]);
  expect(boxOf(h, box).wood).toBe(3);
  expect(h.host.items.audit()).toEqual([]);
});

test("Automatic learns a paid tool once while starting both crafts", () => {
  const { h, ada, me } = camp({ level: 10, items: { wood: 3, flint: 2, thatch: 20 } });
  const { progression } = h.host, before = progression.engramPoints(me);
  h.say(ada, "ee engram auto");
  expect(h.say(ada, "ee make 2 hatchets")[0]).toContain("Starting");
  expect(until(h, () => count(h, ada, "hatchet") === 2, 16)).toBe(true);
  expect(progression.engramPoints(me)).toBe(before - 3);
  expect(h.host.items.audit()).toEqual([]);
});

test("a lone failed job can be retried but cannot block a later order", () => {
  const { h, ada, st, me, c, box } = woods({ off: 4 });
  const { items, eeOrders } = h.host;
  items.mint(me, id("stone"), 3);
  expect(eeOrders.request(c, "store stone").ok).toBe(true);
  items.burnItem(me, id("stone"), 3);
  expect(until(h, () => !st.leading, 3)).toBe(true);
  expect(st.queue[0]?.failed).toBe(true);
  items.mint(me, id("wood"), 5);
  h.say(ada, "ee then store wood");
  expect(until(h, () => !st.leading, 6)).toBe(true);
  expect(st.queue).toEqual([]);
  expect(boxOf(h, box).wood).toBe(5);
});

test("one menu order earns the levels for both tools without a second prompt", () => {
  const { h, ada, me } = camp({ place: grovePlace(), host: { startingCreatures: 0 } });
  const order = () => send(h, ada, CMD_EE, w => {
    w.bits(EE_OP_ORDER, 4);
    w.string("make 1 core:hatchet");
  });
  const { progression, ee } = h.host;
  expect(progression.level(me)).toBe(1);
  h.say(ada, "ee engram never");
  expect(order()).toBe(RESULT_DENIED);
  expect(me.xp).toBe(0);
  h.say(ada, "ee engram ask");
  expect(order()).toBe(RESULT_OK);
  const st = ee.state(h.client(ada)!)!;
  expect(until(h, () => !st.leading, 60)).toBe(true);
  expect(st.proposal).toBeUndefined();
  expect(st.queue).toEqual([]);
  expect([count(h, ada, "pick"), count(h, ada, "hatchet")]).toEqual([1, 1]);
  expect(progression.level(me)).toBeGreaterThanOrEqual(2);
  expect(progression.knowsRecipe(me, id("hatchet"))).toBe(true);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("an overloaded crafter stores loose stone within reach before walking", () => {
  const { h, ada, me, box, st } = woods({ off: 1.8 });
  h.host.items.mint(me, id("stone"), 215);
  h.run(500);
  expect(h.say(ada, "ee make pick")[0]).toContain("Starting");
  expect(until(h, () => !st.leading, 40)).toBe(true);
  expect(st.queue).toEqual([]);
  expect(count(h, ada, "pick")).toBe(1);
  expect(count(h, ada, "hatchet")).toBe(2);
  expect(boxOf(h, box).stone).toBeGreaterThan(0);
  expect(boxOf(h, box).stone! + count(h, ada, "stone")).toBe(214);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a gathering trip for a recipe can make room midway and resume", () => {
  const { h, ada, me, box, st } = woods({ off: 15 });
  h.host.items.mint(me, id("stone"), 194);
  h.run(250);
  expect(h.say(ada, "ee make pick")[0]).toContain("Starting");
  expect(until(h, () => !st.leading, 70)).toBe(true);
  expect(st.queue).toEqual([]);
  expect(boxOf(h, box).stone).toBeGreaterThan(0);
  expect(count(h, ada, "pick")).toBe(1);
  expect(boxOf(h, box).stone! + count(h, ada, "stone")).toBe(193);
  h.host.shutdown();
});

test("the pilot log measures quiet spells without an assignment until stop", () => {
  const lines: string[] = [];
  const { h, ada, me } = camp({ items: { stone: 180 }, host: { log: line => lines.push(line) } });
  const st = me.own(EE), c = h.client(ada)!, { activity } = h.host.ee.work!;
  st.policy = { ...EE_DEFAULTS, build: false, tools: false, mend: false, gather: false };
  h.say(ada, "ee auto");
  h.run(10500);
  expect(activity.still(c)).toBe(0);
  me.inv!.touch(0);
  h.run(10000);
  expect(activity.still(c)).toBe(20);
  const events = () => lines.filter(l => l.startsWith("Sir. EE pilot="));
  expect(events()).toHaveLength(1);
  expect(events()[0]).toContain("event=still job=none cause=storage seconds=20 still_s=20");
  h.say(ada, "ee stop");
  expect(events()[1]).toContain("event=summary");
  expect(events()[1]).toContain("still_s=20 longest_s=20");
  expect(activity.still(c)).toBe(0);
  h.host.shutdown();
});

test("still reports follow movement and stack changes across repeated failures", () => {
  const lines: string[] = [];
  const { h, ada, me } = camp({ host: { log: line => lines.push(line) } });
  const c = h.client(ada)!, { activity } = h.host.ee.work!;
  activity.enter(c);
  const sample = (seconds: number) => {
    h.world.tick += seconds * TICK_RATE;
    activity.sample(c, h.world.tick, "ready", "No clear home site nearby");
  };
  for (let i = 0; i < 2; i++) {
    activity.begin(c, "wood");
    activity.end(c, "No clear home site nearby at PRIVATE_MARKER");
    sample(10);
  }
  expect(activity.still(c)).toBe(20);
  sample(60);
  expect(activity.still(c)).toBe(80);
  h.world.ents.x[c.ent]! += 1;
  sample(1);
  sample(19);
  h.host.items.mint(me, id("wood"), 1);
  sample(1);
  sample(19);
  expect(activity.still(c)).toBe(80);
  sample(1);
  expect(activity.still(c)).toBe(100);
  activity.begin(c, "PRIVATE_MARKER");
  activity.end(c);
  activity.stop(c);
  const events = lines.filter(l => l.startsWith("Sir. EE pilot="));
  expect(events.filter(l => l.includes("event=start job=wood"))).toHaveLength(1);
  expect(events.filter(l => l.includes("event=failed job=wood cause=site"))).toHaveLength(1);
  expect(events.filter(l => l.includes("event=still job=none cause=site"))).toHaveLength(3);
  expect(events.join(" ")).not.toContain("PRIVATE_MARKER");
  expect(events.at(-1)).toContain("still_s=100 longest_s=80 starts=3 done=1 failed=2 suppressed=2");
  h.host.shutdown();
});

test("autopilot pauses on a fresh movement and leaves manual work alone", () => {
  const { h, ada } = camp();
  const c = h.client(ada)!;
  h.say(ada, "ee queue make pick");
  h.say(ada, "ee auto fly on");
  h.say(ada, "ee auto");
  h.run(300);
  const st = h.host.ee.state(c)!;
  expect(st.active).toBe(true);
  expect(st.policy).toMatchObject({ fly: true, build: true, car: false });
  expect(st.manual?.[0]?.mode).toBe("make");
  pilot(h, ada).moveZ = 1;
  h.run(300);
  expect(st.active).toBe(false);
  expect(st.queue[0]?.mode).toBe("make");
  expect(h.host.led.has(c)).toBe(false);
  h.host.shutdown();
});

test("autopilot respawns and recovers only its own pack through normal use", () => {
  const { h, ada, me } = camp({ items: { stone: 10 } });
  const c = h.client(ada)!;
  h.say(ada, "ee auto tools off");
  h.say(ada, "ee auto gather off");
  h.say(ada, "ee auto");
  const st = h.host.ee.state(c)!;
  h.say(ada, "suicide");
  expect(me.dead).toBe(true);
  expect(st.active).toBe(true);
  expect(until(h, () => !me.dead, 5)).toBe(true);
  expect(until(h, () => me.inv?.total(id("stone")) === 10, 50)).toBe(true);
  expect(st.active && st.leading).toBe(true);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a player who stops autopilot while dead keeps the spawn choice", () => {
  const { h, ada, me } = camp();
  h.say(ada, "ee auto");
  h.say(ada, "suicide");
  expect(h.say(ada, "ee stop")[0]).toContain("stopped");
  h.run(2500);
  expect(me.dead).toBe(true);
  expect(h.host.ee.state(h.client(ada)!)?.active).toBe(false);
  h.host.shutdown();
});

test("a second death skips a reachable pack and leaves autopilot running", () => {
  const { h, ada, me } = camp({ items: { stone: 10 } });
  h.say(ada, "ee auto tools off");
  h.say(ada, "ee auto gather off");
  h.say(ada, "ee auto");
  const st = me.own(EE);
  h.say(ada, "suicide");
  expect(until(h, () => !me.dead && me.inv?.total(id("stone")) === 10, 30)).toBe(true);
  h.say(ada, "suicide");
  expect(me.dead).toBe(true);
  expect(until(h, () => !me.dead, 5)).toBe(true);
  h.run(4000);
  expect(count(h, ada, "stone")).toBe(0);
  expect(st.active && st.leading).toBe(true);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a lost pack sends the survivor from the nearest spawn to home", () => {
  const home = { x: 80, z: 112 }, field = { x: 128, z: 128 };
  const spawns = [{ name: "Home", ...home, yaw: 0 }, { name: "Near", ...field, yaw: 0 }];
  const { h, ada, me } = camp({ place: { map: writeMap(flatMap(4, { spawns })), at: () => home }, items: { berry: 5 } });
  h.say(ada, "ee home here");
  put(h, ada, { x: 135, z: 130 });
  h.say(ada, "ee auto");
  h.say(ada, "suicide");
  const cache = [...h.host.records.byPid.values()].find(r => r.kind === id("cache") && r.inv?.total(id("berry")))!;
  h.host.death.remove(cache);
  expect(until(h, () => !me.dead, 4)).toBe(true);
  expect(Math.abs(pos(h, ada).x - field.x)).toBeLessThan(2);
  expect(until(h, () => Math.hypot(pos(h, ada).x - home.x, pos(h, ada).z - home.z) < 5, 24)).toBe(true);
  expect(me.own(EE).active).toBe(true);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a restart resumes the same survivor with the chosen permissions", () => {
  const { h, ada } = camp({ save: true });
  h.say(ada, "ee engram ask");
  h.say(ada, "ee auto build off");
  h.say(ada, "ee auto water critical");
  h.say(ada, "ee auto car on");
  h.say(ada, "ee auto");
  h.run(200);
  const again = restart(h);
  try {
    const back = survivor(again, "ada", { cheats: false }), c = again.client(back)!;
    const st = again.host.ee.state(c)!;
    expect(st.policy).toMatchObject({ water: "critical", build: false, car: true, collect: false });
    expect(st.engram).toBe("ask");
    expect(st.leading).toBe(true);
    again.run(500);
    expect(told(back).pilot).toMatchObject({ active: true, policy: { build: false, car: true, collect: false } });
    expect(told(back).work?.engram).toBe("ask");
    expect(st.site).toBeUndefined();
    expect(st.resumeAfterUpdate).toBeUndefined();
  } finally {
    again.host.shutdown();
  }
});

test("Car collection survives a restart with driving and drop hunts off", () => {
  const { h, ada, me } = camp({ save: true });
  h.say(ada, "ee auto collect on");
  h.say(ada, "ee auto drops off");
  const again = restart(h);
  try {
    const saved = again.host.records.byPid.get(me.pid)!.part(EE)!;
    expect(saved.policy).toMatchObject({ car: false, collect: true, drops: false });
  } finally {
    again.host.shutdown();
  }
});

test("a stop during shutdown cancels the return even with work saved", () => {
  const { h, ada } = camp({ save: true });
  h.say(ada, "ee auto");
  h.host.ee.prepareRestart();
  h.say(ada, "ee stop");
  const again = restart(h);
  try {
    const back = survivor(again, "ada", { cheats: false });
    const st = again.host.ee.state(again.client(back)!)!;
    expect(st.active).toBeFalsy();
    expect(st.leading).toBe(false);
  } finally {
    again.host.shutdown();
  }
});

test("ordinary logout leaves autopilot paused across the next restart", () => {
  const { h, ada, me } = camp({ save: true });
  h.say(ada, "ee auto");
  h.ends[0]!.close();
  expect(until(h, () => !me.own(EE).active, 3)).toBe(true);
  const again = restart(h);
  try {
    const back = survivor(again, "ada", { cheats: false });
    expect(again.host.ee.state(again.client(back)!)!.active).toBeFalsy();
  } finally {
    again.host.shutdown();
  }
});

test("a page that drops while he works and is back within minutes finds him at work again, and one back later finds him paused", () => {
  const { h, ada, me } = camp();
  const st = me.own(EE);
  h.say(ada, "ee auto");
  expect(until(h, () => !!st.active, 3)).toBe(true);
  // The page goes: a phone that slept, a tab reloaded. He is paused, and the drop is noted.
  h.ends[0]!.close();
  expect(until(h, () => !st.active, 3)).toBe(true);
  expect(st.droppedAt).toBeDefined();
  // Back in two seconds, as a reloaded page is, he goes on with no word from his player.
  h.run(2000);
  survivor(h, "ada", { cheats: false });
  expect(until(h, () => !!st.active, 5)).toBe(true);
  expect(st.droppedAt).toBeUndefined();
  // Gone again, and back after a quarter of an hour: its player had left, and he stays paused.
  h.ends[h.ends.length - 1]!.close();
  expect(until(h, () => !st.active, 3)).toBe(true);
  expect(st.droppedAt).toBeDefined();
  st.droppedAt = h.world.tick - 900 * TICK_RATE;
  h.run(2000);
  survivor(h, "ada", { cheats: false });
  h.run(2000);
  expect(!!st.active).toBe(false);
  expect(st.droppedAt).toBeUndefined();
  h.host.shutdown();
});

test("told to stop, he does not take his work up again when the page returns", () => {
  const { h, ada, me } = camp();
  const st = me.own(EE);
  h.say(ada, "ee auto");
  expect(until(h, () => !!st.active, 3)).toBe(true);
  h.say(ada, "ee stop");
  expect(until(h, () => !st.active, 3)).toBe(true);
  h.ends[0]!.close();
  h.run(2000);
  expect(st.droppedAt).toBeUndefined();
  survivor(h, "ada", { cheats: false });
  h.run(2000);
  expect(!!st.active).toBe(false);
  h.host.shutdown();
});

test("a server disabling jobs on restart keeps control with the survivor", () => {
  const { h, ada } = camp({ save: true });
  h.say(ada, "ee auto");
  const again = restart(h);
  try {
    again.host.pageSetting("SirEEJobs", "False");
    const back = survivor(again, "ada", { cheats: false });
    const st = again.host.ee.state(again.client(back)!)!;
    expect(st.active).toBeFalsy();
    expect(st.resumeAfterUpdate).toBeUndefined();
    again.host.pageSetting("SirEEJobs", "True");
    again.run(500);
    expect(st.leading).toBe(false);
  } finally {
    again.host.shutdown();
  }
});

test("an update while dead resumes the automatic spawn wait", () => {
  const { h, ada, me } = camp({ save: true });
  h.say(ada, "ee auto");
  h.say(ada, "suicide");
  expect(me.dead && me.own(EE).active).toBe(true);
  const again = restart(h);
  try {
    const back = again.join("ada");
    expect(until(again, () => !!again.client(back)?.led, 6)).toBe(true);
    expect(again.host.ee.state(again.client(back)!)!.active).toBe(true);
  } finally {
    again.host.shutdown();
  }
});

test("an unreachable tool is retried after the missing supplies arrive", () => {
  const { h, ada, me } = camp();
  const st = me.own(EE);
  me.engrams.push(id("engram-pick"));
  h.say(ada, "ee auto");
  expect(until(h, () => !!st.failures?.some(f => f.key === "pick"), 10)).toBe(true);
  expect(h.say(ada, "ee failures")[0]).toContain("pick");
  expect(h.say(ada, "ee why")[0]).toMatch(/Lately: .*pick/);
  expect(told(ada).pilot?.failures?.join(" ")).toContain("pick");
  for (const [name, n] of Object.entries({ stone: 1, wood: 1, thatch: 10 })) h.host.items.mint(me, id(name), n);
  h.run(5000);
  expect(count(h, ada, "pick")).toBe(0);
  expect(until(h, () => count(h, ada, "pick") === 1, 75)).toBe(true);
  expect(st.active && st.leading).toBe(true);
  h.host.shutdown();
});

test("optional advice is bounded, cached and restricted to enabled tasks", async () => {
  const r = rules({ SirEEJev: true, SirEEPlayerCallsPerHour: 2, SirEECallsPerHour: 3 });
  const owner = {}, advice = new Advice(r, m => ({
    goal: { type: "choice", choice: "wood", probabilities: { wood: .9, stone: .1 }, confidence: m.key.includes("low") ? .1 : .95 },
  }));
  const moment = goalMoment([{ key: "wood", when: "wood is low" }, { key: "stone", when: "stone is low" }],
    { has_tools: true, base: [], stores_low: [], next_base_step: null });
  const pick = (key: string) => advice.pick(owner, 1, { ...moment, key }, "goal", "stone");
  expect(pick("ok")).toBeNull();
  await Bun.sleep(1);
  expect(pick("ok")).toBe("wood");
  expect(advice.totals.calls).toBe(1);
  expect(pick("low")).toBeNull();
  await Bun.sleep(1);
  expect(pick("low")).toBeUndefined();
  pick("later");
  await Bun.sleep(1);
  expect(advice.totals).toMatchObject({ calls: 2, refused: 1, disagreements: 1 });
  const off = new Advice(rules({ SirEEJev: false }), () => { throw Error("Should be off"); });
  expect(off.pick(owner, 1, moment, "goal", "stone")).toBeUndefined();
  expect(off.totals.calls).toBe(0);
});

test("a survivor leaves an inaccessible cache and takes a spare tool at home", () => {
  const { h, ada, box, me, st } = woods({ off: 14, items: { berry: 3 } });
  h.host.containers.gate.on((_c, box) => box.kind === id("cache") ? "Sealed" : "");
  h.host.items.mint(box, id("pick"), 1);
  h.say(ada, "ee auto gather off");
  h.say(ada, "ee auto");
  h.run(200);
  h.say(ada, "suicide");
  expect(st.active).toBe(true);
  expect(until(h, () => !me.dead && count(h, ada, "pick") === 1, 35)).toBe(true);
  expect(count(h, ada, "berry")).toBe(0);
  expect(box.inv?.total(id("pick"))).toBe(0);
  expect(st.active && st.leading).toBe(true);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("A crystal errand targets the deposit beside an ordinary rock", () => {
  const map = writeMap(flatMap(4, { nodes: [{
    kinds: ["core:rock", "core:crystal_rock"],
    first: Uint32Array.from({ length: 17 }, (_, c) => c > 10 ? 2 : 0),
    kind: Uint8Array.of(0, 1), x: Uint16Array.of(8192, 16384),
    z: new Uint16Array(2).fill(8192), yaw: new Uint16Array(2),
  }] }));
  const { h, ada, me, at } = camp({ place: { map, at: h => h.world.spawn }, items: { pick: 1, hatchet: 1 },
    rules: { HarvestAmountMultiplier: 5 } });
  try {
    const { box } = homeBox(h, ada, { x: at.x, z: at.z - 4 });
    h.say(ada, "ee auto build off");
    h.say(ada, "ee auto");
    expect(until(h, () => me.own(EE).queue[0]?.auto === "crystal", 2)).toBe(true);
    expect(until(h, () => !!boxOf(h, box).crystal, 45)).toBe(true);
    expect(h.host.items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("A stocked home gathers a reserve without spending its last slots", () => {
  const { h, box, c, st } = woods({ items: { pick: 1, hatchet: 1 }, rules: { ItemStackSizeMultiplier: 50 } });
  try {
    st.policy = { ...EE_DEFAULTS, build: false };
    for (const name of ["wood", "thatch", "stone", "flint", "fiber"]) h.host.items.mint(box, id(name), 1000);
    const work = h.host.ee.work!;
    const spy = spyOn(work.advice!, "pick").mockReturnValue("stock-fiber");
    const order = work.pilot.next(c, st);
    const prompt = spy.mock.calls[0]![2];
    expect(prompt.state).toMatchObject({ next_project: "none", project_waiting_for: "none" });
    expect(prompt.state).toMatchObject({ loads: expect.arrayContaining([expect.objectContaining({ load: "fiber", shortage_pct: 50 })]) });
    expect(prompt.questions.goal!.criteria).not.toHaveProperty("stock-thatch");
    spy.mockRestore();
    expect(order).toMatchObject({ mode: "stock", material: "fiber", amount: 2000 });
    expect(validOrder(order)).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("A reserve run fills the load beyond one boosted harvest", () => {
  const { h, ada, box, st } = woods({
    off: 8, items: {}, rules: { HarvestAmountMultiplier: 50, ItemStackSizeMultiplier: 10 },
  });
  try {
    for (const name of ["wood", "thatch", "stone", "flint", "fiber"]) h.host.items.mint(box, id(name), 1000);
    st.policy = { ...EE_DEFAULTS, build: false, tools: false, mend: false };
    h.say(ada, "ee auto");
    expect(until(h, () => box.inv!.total(id("fiber")) > 1000, 35)).toBe(true);
    expect(h.host.harvest!.hits).toBeGreaterThan(1);
    expect(st.active).toBe(true);
    expect(h.host.items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("A silent gathering job gives way to other work without stopping", () => {
  const { h, ada, st } = woods({ off: 8, items: { pick: 1, hatchet: 1 } });
  const start = spyOn(h.host.jobs, "begin").mockReturnValueOnce("");
  try {
    h.say(ada, "ee auto build off");
    h.say(ada, "ee auto");
    expect(until(h, () => !!st.queue[0], 2)).toBe(true);
    const first = st.queue[0]!.auto;
    expect(until(h, () => !!st.failures?.length, 24)).toBe(true);
    expect(st.failures![0]).toMatchObject({ key: first, why: "No progress. Trying other work" });
    expect(until(h, () => !!st.job, 4)).toBe(true);
    expect(st.queue[0]!.auto).not.toBe(first);
    expect(st.active && st.leading).toBe(true);
  } finally {
    start.mockRestore();
    h.host.shutdown();
  }
});

test("one restock decision searches the survivor and home once each", () => {
  const { h, c, st } = woods({ off: 14, items: { pick: 1, hatchet: 1 } });
  st.policy = { ...EE_DEFAULTS, build: false };
  const scan = spyOn(h.world.structs, "query");
  try {
    expect(h.host.ee.work!.pilot.next(c, st)).toMatchObject({ mode: "stock", amount: 1000 });
    expect(scan).toHaveBeenCalledTimes(2);
  } finally {
    scan.mockRestore();
    h.host.shutdown();
  }
});

test("autopilot stores a carried surplus before harvesting more", () => {
  const lines: string[] = [];
  const { h, ada, box, st } = woods({
    off: 8, items: { fiber: 2025 }, rules: { ItemStackSizeMultiplier: 10 }, host: { log: line => lines.push(line) },
  });
  for (const key of ["build", "tools", "mend"]) h.say(ada, "ee auto " + key + " off");
  h.say(ada, "ee auto");
  expect(until(h, () => box.inv?.total(id("fiber")) === 2025, 10)).toBe(true);
  expect(h.host.harvest!.hits).toBe(0);
  expect(st.active && st.leading).toBe(true);
  expect(lines.some(l => l.includes("event=start job=empty"))).toBe(true);
  expect(until(h, () => lines.some(l => l.includes("event=finish job=empty cause=complete")), 2)).toBe(true);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("automatic fiber deliveries fill up on the way to a stock target", () => {
  const { h, ada, box, st } = woods({
    off: 8, items: {}, rules: { HarvestAmountMultiplier: 50, ItemStackSizeMultiplier: 10 },
  });
  for (const name of ["wood", "thatch", "stone", "flint"]) h.host.items.mint(box, id(name), 1000);
  for (const key of ["build", "tools", "mend"]) h.say(ada, "ee auto " + key + " off");
  h.say(ada, "ee auto");
  expect(until(h, () => (box.inv?.total(id("fiber")) ?? 0) > 0, 20)).toBe(true);
  expect(boxOf(h, box).fiber).toBeGreaterThan(250);
  expect(count(h, ada, "fiber")).toBe(0);
  expect(h.host.harvest!.hits).toBeGreaterThan(1);
  expect(until(h, () => !st.queue.length, 8)).toBe(true);
  expect(st.failures).toBeUndefined();
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("an invalid queue removal cannot stop a running autopilot", () => {
  const { h, ada, me } = camp();
  h.say(ada, "ee auto");
  expect(h.say(ada, "ee cancel 8")[0]).toContain("no such order");
  expect(me.own(EE)).toMatchObject({ active: true, leading: true });
  h.host.shutdown();
});

test("Jev gets eligible stock choices and rounded shortages after urgent work", () => {
  const { h, c, st, me, box } = woods({ off: 8, items: { pick: 1, hatchet: 1 } });
  const { pilot, advice } = h.host.ee.work!;
  const spy = spyOn(advice!, "pick").mockReturnValue("stock-stone");
  try {
    h.host.items.mint(box, id("fiber"), 310);
    st.policy = { ...EE_DEFAULTS, build: false };
    expect(pilot.next(c, st)).toMatchObject({ mode: "stock", material: "stone" });
    expect(spy).toHaveBeenCalledTimes(1);
    const m = spy.mock.calls[0]![2];
    expect(m.state).toMatchObject({ missing_tenths: { fiber: 7, stone: 10 } });
    expect(m.questions.goal!.criteria).not.toHaveProperty("stock-fiber");
    expect(m.questions.goal!.criteria).not.toHaveProperty("stock-thatch");
    expect(m.questions.goal!.criteria).toMatchObject({
      "stock-wood": expect.stringContaining("thatch"),
      "stock-stone": expect.stringContaining("flint"),
    });
    expect(JSON.stringify(m.state)).not.toContain(me.name);
    h.host.items.mint(me, id("stone"), 180);
    expect(pilot.next(c, st)).toMatchObject({ mode: "empty" });
    expect(spy).toHaveBeenCalledTimes(1);
  } finally {
    spy.mockRestore();
    h.host.shutdown();
  }
});

test("A tuned job wins when one tree can meet two shortages", () => {
  const { h, c, st } = woods({ off: 8, items: { pick: 1, hatchet: 1 } });
  try {
    st.policy = { ...EE_DEFAULTS, build: false };
    h.host.tune.read("[Jobs]\nstock-thatch=80");
    expect(h.host.ee.work!.pilot.next(c, st)).toMatchObject({ mode: "stock", material: "thatch" });
  } finally {
    h.host.shutdown();
  }
});

test("the fallback prefers one trip that supplies two equal shortages", () => {
  const { h, c, st, box } = woods({ off: 8, items: { pick: 1, hatchet: 1 } });
  st.policy = { ...EE_DEFAULTS, build: false };
  h.host.items.mint(box, id("thatch"), 900);
  h.host.items.mint(box, id("flint"), 20);
  expect(h.host.ee.work!.pilot.next(c, st)).toMatchObject({ mode: "stock", material: "stone" });
  h.host.shutdown();
});

test("a clear shortage starts locally even while an older choice is pending", () => {
  const { h, c, st, box } = woods({ off: 8, items: { pick: 1, hatchet: 1 }, rules: { ItemStackSizeMultiplier: 10 } });
  const { pilot, advice } = h.host.ee.work!;
  const spy = spyOn(advice!, "pick").mockReturnValue(null);
  try {
    st.policy = { ...EE_DEFAULTS, build: false };
    expect(pilot.next(c, st)).toBe("thinking");
    for (const name of ["wood", "thatch", "stone", "flint"]) h.host.items.mint(box, id(name), 900);
    expect(pilot.next(c, st)).toMatchObject({ mode: "stock", material: "fiber" });
    expect(spy).toHaveBeenCalledTimes(1);
  } finally {
    spy.mockRestore();
    h.host.shutdown();
  }
});

test("autopilot takes a working spare even when a broken pick comes first", () => {
  const { h, ada, box, me } = woods({ off: 2 });
  const { items } = h.host, tools = items.inv(box), bag = items.inv(me);
  items.mint(box, id("pick"), 2);
  const broken = tools.item.indexOf(id("pick"));
  items.setDur(box, broken, 0);
  h.say(ada, "ee auto gather off");
  h.say(ada, "ee auto");
  expect(until(h, () => count(h, ada, "pick") === 1, 4)).toBe(true);
  expect(bag.dur[bag.item.indexOf(id("pick"))]).toBeGreaterThan(0);
  expect(tools.item[broken]).toBe(id("pick"));
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("disabling mending leaves a broken pick and allows a new one", () => {
  const { h, ada, me } = camp({ items: { pick: 1, stone: 1, wood: 1, thatch: 10 } });
  const { items } = h.host, bag = items.inv(me), broken = bag.item.indexOf(id("pick"));
  items.setDur(me, broken, 0);
  me.engrams.push(id("engram-pick"));
  h.say(ada, "ee auto gather off");
  h.say(ada, "ee auto mend off");
  h.say(ada, "ee auto");
  expect(until(h, () => count(h, ada, "pick") === 2, 6)).toBe(true);
  expect(bag.dur[broken]).toBe(0);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("autopilot keeps spare stone in a full pack when stocking is off", () => {
  const { h, ada, me, box, st } = woods({ off: 2, items: { stone: 194 } });
  me.engrams.push(id("engram-pick"));
  h.host.items.mint(box, id("wood"), 1);
  h.host.items.mint(box, id("thatch"), 10);
  h.say(ada, "ee auto stock off");
  h.say(ada, "ee auto gather off");
  h.say(ada, "ee auto");
  expect(until(h, () => !!st.failures?.some(f => f.key === "pick"), 3)).toBe(true);
  expect(boxOf(h, box).stone ?? 0).toBe(0);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a loaded survivor sees why the first home must wait until its retry", () => {
  const { h, ada, me, at } = camp({ items: { stone: 215, pick: 1, hatchet: 1 } });
  const c = h.client(ada)!, st = me.own(EE), auto = h.host.ee.work!.pilot;
  st.active = true;
  st.site = { tier: "wood", progressive: true, starter: true, x: at.x, z: at.z, boxes: [] };
  const order = auto.next(c, st);
  expect(order).toMatchObject({ auto: "wood" });
  if (!order || order === "thinking") throw new Error("Expected a starter order");
  const why = "No clear home site nearby";
  auto.finish(c, st, order, why);
  st.note = "";
  expect(auto.next(c, st)).toBeUndefined();
  expect(st.doing).toBe(why);
  st.note = "Tool ready";
  expect(auto.next(c, st)).toBeUndefined();
  expect(st.doing).toBe(why);
  auto.retry(st, "wood");
  expect(auto.next(c, st)).toMatchObject({ auto: "wood" });
  h.host.shutdown();
});

test("starting autopilot can unload a rooted survivor beside storage", () => {
  const { h, ada, me, box, st } = woods({ off: 1.8 });
  h.host.items.mint(me, id("stone"), 215);
  h.run(500);
  h.say(ada, "ee auto gather off");
  expect(h.say(ada, "ee auto")[0]).toContain("started");
  expect(st.active && st.leading).toBe(true);
  expect(boxOf(h, box).stone).toBeGreaterThan(0);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("a pending recipe leaves autopilot on and approval resumes the task", () => {
  const { h, ada, me } = camp({ items: { wood: 3, flint: 2, thatch: 20, pick: 1 } });
  h.say(ada, "addxp 450");
  h.say(ada, "ee engram ask");
  h.say(ada, "ee auto");
  const st = me.own(EE);
  expect(until(h, () => !!st.proposal, 5)).toBe(true);
  expect(st.active && st.leading).toBe(true);
  expect(h.say(ada, "ee approve")[0]).toContain("approved");
  expect(until(h, () => count(h, ada, "hatchet") === 1, 15)).toBe(true);
  expect(st.active).toBe(true);
  h.host.shutdown();
});

test("a patrol follows the chosen pins in order and loops until stopped", () => {
  const { h, ada, me, at } = camp();
  const st = me.own(EE), pins = h.host.pins;
  const a = pins.place(me.team, me.pid, at.x + 9, at.z, 0, false, "East");
  const b = pins.place(me.team, me.pid, at.x - 9, at.z, 0, false, "West");
  const other = pins.place(me.team, me.pid + 1, at.x, at.z + 8, 0, false, "Private");
  const ask = (order: string) => send(h, ada, CMD_EE, w => {
    w.bits(EE_OP_ORDER, 4);
    w.string(order);
  });
  expect(ask("patrol " + a.id + " " + other.id)).toBe(RESULT_DENIED);
  expect(ask("patrol " + a.id + " " + a.id)).toBe(RESULT_DENIED);
  expect(ask("patrol " + b.id + " " + a.id)).toBe(RESULT_OK);
  expect(until(h, () => pos(h, ada).x < at.x - 7, 6)).toBe(true);
  expect(until(h, () => pos(h, ada).x > at.x + 7, 9)).toBe(true);
  expect(until(h, () => pos(h, ada).x < at.x - 7, 9)).toBe(true);
  h.say(ada, "ee stop");
  expect(st.leading).toBe(false);
  expect(st.queue.length).toBe(0);
  h.host.shutdown();
});

test("a gatherer resumes the approach when the walker loses its route", () => {
  const { h, c, ada, st } = woods({ off: 12 });
  h.say(ada, "ee auto");
  expect(until(h, () => st.job?.step === JOB_NEAR, 18)).toBe(true);
  const node = st.job!.node;
  h.host.led.halt(c);
  expect(h.host.led.progress(c)).toBeNull();
  expect(until(h, () => h.host.led.progress(c) !== null, 2)).toBe(true);
  expect(st.job?.node).toBe(node);
  expect(until(h, () => h.host.harvest!.hits > 0, 12)).toBe(true);
  h.host.shutdown();
});

test("A threat by his work does not stop it: he works round its range", () => {
  const { h, ada, me, st } = woods();
  try {
    h.say(ada, "ee auto");
    // He puts the second hatchet into the box first: it is not of his kit.
    expect(until(h, () => /To the trees|Chopping/.test(st.doing), 10)).toBe(true);
    const at = pos(h, ada), a = st.queue[0]!, d = Math.hypot(a.x - at.x, a.z - at.z);
    // A blow from the side his work is on. He remembers it for thirty seconds; its range is 14 m.
    const from = { x: at.x + (a.x - at.x) / d * 12, z: at.z + (a.z - at.z) / d * 12 };
    h.host.combat.onHarm.emit(me, 2, null, from.x, from.z);
    // Inside its range he runs first, then works.
    expect(until(h, () => st.queue[0]?.auto === "flee", 2)).toBe(true);
    expect(until(h, () => st.queue[0]?.auto !== "flee" && !!st.queue[0], 10)).toBe(true);
    const wood = count(h, ada, "wood");
    let nearest = Infinity, refused = false;
    const look = (): boolean => {
      nearest = Math.min(nearest, Math.hypot(pos(h, ada).x - from.x, pos(h, ada).z - from.z));
      refused ||= st.doing === "the route is unsafe";
      return false;
    };
    // The way round it from the box is a little longer than from his starting place: his first wood comes at 14 to 16 s.
    until(h, look, 20);
    expect(refused).toBe(false);
    expect(count(h, ada, "wood")).toBeGreaterThan(wood);
    expect(nearest).toBeGreaterThan(13);
  } finally {
    h.host.shutdown();
  }
});

test("A hunter by the way to his building ground ends the job, and he builds there once it has gone", () => {
  const { h, ada, me } = camp({ place: pond(), items: { pick: 1, hatchet: 1 } });
  try {
    const st = me.own(EE);
    h.host.tune.read("HomeByWaterBeyond=5\n");
    h.say(ada, "ee auto");
    expect(until(h, () => st.doing.startsWith("To clear ground for the house"), 3)).toBe(true);
    const at = pos(h, ada), raptor = creature(h, "raptor", { x: at.x + 8, z: at.z + 6 });
    h.host.creatures.mind.stay(raptor.e, h.world.tick + 12_000);
    expect(until(h, () => st.queue[0]?.auto === "flee", 2)).toBe(true);
    expect(until(h, () => st.queue[0]?.auto !== "flee", 10)).toBe(true);
    // The hunter is still by the way: the job is given back, and he does not stand at it.
    expect(until(h, () => !st.queue.length && st.doing === "Destination unsafe", 2)).toBe(true);
    h.host.discardCreature(raptor.rec);
    expect(until(h, () => !!st.site?.surveyed, 60)).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("While earning the stone unlock, training covers house costs across the pack and home boxes", () => {
  const { h, c, box, me } = woods();
  try {
    const { items, ee } = h.host, shop = ee.work!.production;
    const bill = [{ item: id("piece_foundation_stone"), count: 2 }];
    items.mint(box, id("wood"), 80);
    items.mint(box, id("thatch"), 60);
    expect(shop.ahead(c, bill, [box])).toEqual({ material: "stone", amount: 160 });
    items.mint(me, id("stone"), 60);
    items.mint(box, id("stone"), 100);
    expect(shop.ahead(c, bill, [box])).toBeUndefined();
  } finally { h.host.shutdown(); }
});

test("Repeated wake-ups do not extend an idle job, and another job or an active craft starts a new wait", () => {
  const { h, c } = woods();
  try {
    const { activity } = h.host.ee.work!, world = h.world;
    const run = (phase: "ready" | "craft", seconds: number) => {
      for (let i = 0; i < seconds; i++) activity.sample(c, world.tick += TICK_RATE, phase, "Waiting");
      return activity.idleWait(c, world.tick);
    };
    activity.enter(c);
    activity.begin(c, "project");
    expect(run("ready", 46)).toBe(true);
    activity.begin(c, "works");
    expect(run("ready", 30)).toBe(false);
    expect(run("craft", 100)).toBe(false);
    expect(run("ready", 30)).toBe(false);
    h.host.items.mint(h.host.records.byPid.get(c.pid)!, id("wood"), 1);
    expect(run("ready", 20)).toBe(false);
    expect(run("ready", 28)).toBe(true);
  } finally { h.host.shutdown(); }
});
