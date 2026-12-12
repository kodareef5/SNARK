import { expect, test } from "bun:test";
import { EE_OP_ORDER } from "../../shared/net/ee.ts";
import { CMD_EE, RESULT_DENIED, RESULT_INVALID, RESULT_OK } from "../../shared/net/protocol.ts";
import { boxOf, told, woods } from "../fixtures/wood-run.ts";
import { camp, count, id, look, pilot, restart, send, survivor, tame, until } from "../kit/kit.ts";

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
  expect(ask("make 1 pick")).toBe(RESULT_OK);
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

test("unload moves only the assigned tame's requested material home", () => {
  const { h, ada, st, box, me } = woods({ off: 10 });
  const target = tame(h, ada, "trike");
  h.host.items.mint(target.rec, id("wood"), 20);
  h.host.items.mint(me, id("wood"), 7);
  expect(h.say(ada, "ee unload 12 wood")[0]).toContain("Assign a carrier");
  look(h, ada, target.e);
  expect(h.say(ada, "ee carrier")[0]).toContain("Assigned");
  h.say(ada, "ee unload 12 wood");
  expect(until(h, () => !st.leading, 14)).toBe(true);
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
