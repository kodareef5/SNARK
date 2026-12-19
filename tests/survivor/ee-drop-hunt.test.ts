import { expect, test } from "bun:test";
import { EE } from "../../server/ee/ee.ts";
import { boxOf, homeBox, setBox } from "../fixtures/wood-run.ts";
import { ground, suitUp } from "../fixtures/led-suit.ts";
import { DropHunt, type DropContext, type HuntTrip } from "../../server/ee/drop-hunt.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { CMD_MOVE } from "../../shared/net/protocol.ts";
import { FLAG_BLUEPRINT } from "../../shared/sim/items.ts";
import { MODE_FLYER, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { camp, count, id, put, send, survivor, tame, until, type Place } from "../kit/kit.ts";

function field(place?: Place, level = 10) {
  const { h, ada, me, at } = camp({ level, place });
  const { host } = h, c = h.client(ada)!;
  const ctx: DropContext = {
    ...host,
    visible: (who, e) => host.skySight.maySee(who, e) && host.creatures.mind.sees(who.ent, e),
    move: (_, from, slot, to, target, n, item) => send(h, ada, CMD_MOVE, w => {
      w.bits(from, 1);
      w.varint(slot);
      w.bits(to, 1);
      w.varint(target);
      w.u16(n);
      w.u16(item);
    }),
  };
  const hunt = new DropHunt(ctx), t: HuntTrip = { x: at.x, z: at.z, until: h.world.tick + 900 * TICK_RATE };
  function drop(x: number, z: number, tier = "white", ringed = false, cls = "arms") {
    const d = host.supply.call({ x: at.x + x, z: at.z + z, tier, cls, ringed, source: "test" });
    if (typeof d === "string") throw new Error(d);
    host.supply.hurry(d);
    h.run(200);
    const box = host.records.byPid.get(d.pid)!;
    const inv = host.items.inv(box);
    for (let s = 0; s < inv.cap; s++) if (inv.item[s]) host.items.burn(box, s, inv.count[s]!, true);
    host.items.mint(box, id("wood"), 1);
    return { d, box };
  }
  function finish() {
    let done = false;
    const advance = () => {
      if (!done) done = hunt.step(c, t).kind === "done";
      return done;
    };
    expect(until(h, advance, 5)).toBe(true);
    expect(c.open).toBe(0);
    expect(host.items.audit()).toEqual([]);
  }
  return { h, ada, me, at, ctx, c, t, hunt, drop, finish };
}

test("A trip of his own leaves the drops beneath him, and a new survivor's best is still his to take", () => {
  const { h, c, at, hunt, drop } = field();
  try {
    const home = { x: at.x, z: at.z };
    drop(20, 0);
    // A white drop is all a survivor of level 10 can open, and he goes for it.
    expect(hunt.available(c, home)).toBe(true);
    expect(hunt.available(c, home, 3)).toBe(true);
    // One whose level opens the yellow tier and better asks more of a trip than that.
    expect(hunt.available(c, home, 45)).toBe(false);
    // The levels the book's tiers open at: the best few of those within his level are the ones worth a trip.
    expect(h.host.supply.levels()).toEqual([3, 15, 25, 35, 45, 60, 80]);
  } finally {
    h.host.shutdown();
  }
});

test("A home short of chitin chooses the richer drop even below its usual tiers", () => {
  // Miami, 2026-12-19: the house waited on 1,600 chitin for paste, and his own drop trips were for the best tiers only.
  const { h, c, at, hunt, drop, t } = field(undefined, 70);
  try {
    const home = { x: at.x, z: at.z };
    const armour = drop(20, 0, "purple", false, "armour").d, arms = drop(-20, 0, "purple").d;
    // Purple armour holds chitin, some ninety one with another; purple arms next to none.
    expect(hunt.chitinOf(armour)).toBeGreaterThan(50);
    expect(hunt.chitinOf(arms)).toBeLessThan(10);
    expect(hunt.available(c, home, 45)).toBe(false);
    expect(hunt.available(c, home, 45, 600)).toBe(true);
    expect(hunt.pick(c, { ...t, least: 45, chitin: 600 })?.id).toBe(armour.id);
    // Of two of his own tiers the richer in chitin, though further, while the home waits on it; else the nearer.
    const near = drop(0, 30, "yellow").d, rich = drop(0, -50, "yellow", false, "provisions").d, tried = [armour.id, arms.id];
    expect(hunt.pick(c, { ...t, least: 45, tried })?.id).toBe(near.id);
    expect(hunt.pick(c, { ...t, least: 45, chitin: 600, tried })?.id).toBe(rich.id);
  } finally {
    h.host.shutdown();
  }
});

test("A drop outing empties pockets before travel and stores the loot at home", () => {
  const { h, ada, me, at, drop } = field();
  try {
    const { box } = homeBox(h, ada, { x: at.x, z: at.z - 5 });
    put(h, ada, at);
    h.host.items.mint(me, id("stone"), 4);
    const { d } = drop(24, 0);
    expect(h.say(ada, "ee hunt drops")[0]).toContain("Starting");
    expect(until(h, () => count(h, ada, "stone") === 0, 8)).toBe(true);
    expect(d.opened).toBe(false);
    expect(until(h, () => !me.own(EE).leading, 45)).toBe(true);
    expect(boxOf(h, box)).toMatchObject({ wood: 1, stone: 4 });
    expect(h.host.items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("A short-lived distant drop needs a ready, permitted flyer or suit", () => {
  const { h, ada, at, hunt, c, drop } = field(ground([]));
  try {
    const { e } = tame(h, ada, "griffin");
    const { ents } = h.world;
    const { d } = drop(0, 184);
    d.end = h.world.tick + 45 * TICK_RATE;
    h.say(ada, "ee auto fly off");
    expect(hunt.available(c, at)).toBe(false);
    h.say(ada, "ee auto fly on");
    ents.stamina[e] = 0;
    expect(hunt.available(c, at)).toBe(false);
    ents.stamina[e] = ents.staminaMax[e]! * STAMINA_UNITS;
    expect(hunt.available(c, at)).toBe(true);
    h.say(ada, "ee auto fly off");
    suitUp(h, ada);
    h.say(ada, "ee auto suit off");
    expect(hunt.available(c, at)).toBe(false);
    h.say(ada, "ee auto suit on");
    expect(hunt.available(c, at)).toBe(true);
    expect(c.drive).toBe(-1);
  } finally {
    h.host.shutdown();
  }
});

test("A drop hunter lands, gets off, collects and flies home without help", () => {
  const { h, ada, me, at, drop, c } = field(ground([]));
  try {
    const { box } = homeBox(h, ada, { x: at.x, z: at.z - 5 });
    put(h, ada, at);
    const { e } = tame(h, ada, "griffin");
    const { ents } = h.world;
    ents.stamina[e] = ents.staminaMax[e]! * STAMINA_UNITS;
    const { d } = drop(0, 184);
    h.say(ada, "ee auto fly on");
    expect(h.say(ada, "ee hunt drops")[0]).toContain("Starting");
    const flying = () => c.drive === e && ents.mode[e] === MODE_FLYER;
    expect(until(h, flying, 8)).toBe(true);
    expect(until(h, () => d.opened && c.drive < 0, 35)).toBe(true);
    expect(until(h, flying, 8)).toBe(true);
    expect(until(h, () => !me.own(EE).leading, 40)).toBe(true);
    expect(c.drive).toBe(-1);
    expect(boxOf(h, box)).toMatchObject({ wood: 1 });
    expect(h.host.items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("A pilot chooses a ringed beacon and rechecks the gate and time left", () => {
  const { h, at, hunt, c, t, drop } = field();
  drop(0, 3, "red");
  expect(hunt.available(c, at)).toBe(false);
  const a = drop(0, 17).d;
  const b = drop(18, 0, "white", true).d;
  expect(h.host.led.take(c)).toBe("");
  expect(hunt.step(c, t)).toMatchObject({ kind: "go", x: b.x, z: b.z });
  h.host.supply.cancel(b);
  expect(hunt.enRoute(c, t)).toBe(false);
  hunt.failed(c, t, "Drop gone");
  expect(hunt.step(c, t)).toMatchObject({ kind: "go", x: a.x, z: a.z });
  t.until = h.world.tick;
  expect(hunt.step(c, t).kind).toBe("done");
  expect(a.opened).toBe(false);
  h.host.shutdown();
});

test("A visible rival contests the drop but a hidden survivor gives no signal", () => {
  const { h, at, hunt, c, t, drop, ctx } = field();
  const other = survivor(h, "bob");
  put(h, other, { x: at.x + 85, z: at.z + 75 });
  const { d } = drop(0, 12);
  expect(h.host.led.take(c)).toBe("");
  expect(hunt.step(c, t).kind).toBe("go");
  put(h, other, { x: d.x + 4, z: d.z });
  expect(hunt.enRoute(c, t)).toBe(false);
  ctx.visible = () => false;
  expect(hunt.enRoute(c, t)).toBe(true);
  expect(d.opened).toBe(false);
  h.host.shutdown();
});

test("Only the capsule on the use ray can open and it closes on cancellation", () => {
  const { h, t, c, hunt, drop } = field();
  const { box } = drop(0, 2);
  const other = drop(2, 0);
  expect(h.host.led.take(c)).toBe("");
  expect(hunt.step(c, t).kind).toBe("wait");
  h.run(200);
  expect(h.host.containers.openSupply(c, other.box)).toBeUndefined();
  expect(hunt.step(c, t).kind).toBe("wait");
  expect([t.opened, other.d.opened]).toEqual([box.pid, false]);
  hunt.cancel(c, t);
  expect(c.open).toBe(0);
  h.host.shutdown();
});

test("A capsule refusal leaves its loot and the survivor alone", () => {
  const { h, c, t, hunt, drop, finish } = field();
  const { d, box } = drop(0, 2);
  h.host.containers.gate.on((_, b) => b.pid === box.pid ? "Closed" : "");
  expect(h.host.led.take(c)).toBe("");
  expect(hunt.step(c, t).kind).toBe("wait");
  finish();
  expect([d.opened, box.inv!.total(id("wood")), t.taken]).toEqual([false, 1, undefined]);
  h.host.shutdown();
});

test("A valuable blueprint comes out before ballast and ends the hunt", () => {
  const { h, c, t, drop, finish, me, ada } = field();
  const { box } = drop(0, 2);
  const later = drop(20, 12).d;
  h.host.items.mint(box, id("stone"), 800);
  h.host.items.mint(box, id("pick"), 1, 2, 0, -1, "supply", FLAG_BLUEPRINT);
  expect(h.host.led.take(c)).toBe("");
  finish();
  expect([t.visited, t.valuable, later.opened]).toEqual([1, true, false]);
  const bag = h.host.items.inv(me);
  const slot = bag.item.indexOf(id("pick"));
  expect([bag.flags[slot], bag.quality[slot]]).toEqual([FLAG_BLUEPRINT, 2]);
  expect(count(h, ada, "stone")).toBeGreaterThan(0);
  expect(bag.weight(h.host.items.table)).toBeLessThanOrEqual(me.carryWeight![1] * 0.85);
  h.host.shutdown();
});

test("A pilot stops at three ordinary capsules", () => {
  const { h, ada, c, t, drop, finish } = field();
  drop(0, 2);
  drop(2, 0);
  drop(0, -2);
  const last = drop(-8, 0).d;
  expect(h.host.led.take(c)).toBe("");
  finish();
  expect([t.visited, last.opened, count(h, ada, "wood")]).toEqual([3, false, 3]);
  h.host.shutdown();
});

test("The pilot can return loot to a spare box across the yard", () => {
  const { h, ada, me, at, drop } = field();
  try {
    const { box } = homeBox(h, ada, { x: at.x, z: at.z - 4 });
    const shelf = h.host.items.inv(box);
    h.host.items.mint(box, id("pick"), shelf.bag);
    expect(shelf.used()).toBe(shelf.bag);
    const ref = setBox(h, ada, { x: at.x - 20, z: at.z - 4 });
    const spare = h.host.fixtures.ensure(ref);
    put(h, ada, at);
    drop(24, 0);
    expect(h.say(ada, "ee hunt drops")[0]).toContain("Starting");
    expect(until(h, () => !me.own(EE).leading, 45)).toBe(true);
    expect(boxOf(h, spare).wood).toBe(1);
  } finally {
    h.host.shutdown();
  }
});

test("Autopilot respects the drop switch and resumes work after a haul", () => {
  const { h, ada, me, at, drop } = field();
  try {
    const { box } = homeBox(h, ada, { x: at.x, z: at.z - 5 });
    put(h, ada, at);
    const st = me.own(EE);
    st.site = { ...at, progressive: true, tier: "wood", finished: "wood", boxes: [box.pid] };
    const { d } = drop(20, 0);
    for (const k of ["drops", "build", "gather", "tools", "mend"]) h.say(ada, "ee auto " + k + " off");
    h.say(ada, "ee auto");
    h.run(4500);
    expect(d.opened).toBe(false);
    h.say(ada, "ee auto drops on");
    expect(until(h, () => !!boxOf(h, box).wood, 30)).toBe(true);
    const again = drop(18, 0);
    h.run(5000);
    expect(again.d.opened).toBe(false);
    expect(st.active && st.leading).toBe(true);
  } finally {
    h.host.shutdown();
  }
});
