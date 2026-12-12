import { expect, test } from "bun:test";
import { validOrder } from "../../server/ee/saved-work.ts";
import { EE_OP_ORDER } from "../../shared/net/ee.ts";
import { CMD_EE, RESULT_DENIED, RESULT_INVALID, RESULT_OK } from "../../shared/net/protocol.ts";
import { boxOf, told, woods } from "../fixtures/wood-run.ts";
import { camp, count, id, pilot, restart, send, survivor, until } from "../kit/kit.ts";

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
  expect(ask("make 1 hatchet")).toBe(RESULT_OK);
  h.run(400);
  expect(told(ada).work?.note).toContain("engram");
  expect(ask("cancel")).toBe(RESULT_OK);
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

test("a typed order protects the queue until the player chooses replace", () => {
  const { h, ada, st } = woods();
  h.say(ada, "ee gather 80 wood");
  h.say(ada, "ee queue make pick");
  for (const request of ["ee wood", "ee go 91 91", "ee make 3 pick"]) {
    expect(h.say(ada, request)[0]).toContain("unchanged");
    expect(st.queue.map(a => a.mode)).toEqual(["gather", "make"]);
  }
  h.say(ada, "ee replace pack 10 stone");
  expect(st.queue.map(a => a.mode)).toEqual(["pack"]);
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
    expect(order("gather 10 all").ok).toBe(false);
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
    expect(validOrder({ ...first, amount: 1 })).toBe(false);
  } finally {
    h.host.shutdown();
  }
});
