import { expect, test } from "bun:test";
import { boxOf, woods } from "../fixtures/wood-run.ts";
import { count, id, look, restart, survivor, tame, until } from "../kit/kit.ts";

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
