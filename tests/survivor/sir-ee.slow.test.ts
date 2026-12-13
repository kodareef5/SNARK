// Every reason Sir. EE stops a job (server/ee/jobs.ts): he hands the controls back, says why with what the job did, and
// the chip and the console say the same. One of them, the full box, is in sir-ee.test.ts, with the home box locked or
// picked up and the jobs setting.

import { expect, test } from "bun:test";
import "../../client/core/led-load.ts";
import type { InventoryScreen } from "../../client/core/ui/inventory.ts";
import { EE_QUIET_TICKS } from "../../server/ee/ee.ts";
import { EE_JOB_WOOD } from "../../shared/net/ee.ts";
import { LINES, SAY_BAG_FULL, SAY_BLOCKED, SAY_CHOP, SAY_DISMISSED, SAY_JOB_YOURS, SAY_NO_TREE, SAY_SETTING, lineOf, tally } from "../../server/ee/lines.ts";
import { ago } from "../../server/ee/orders.ts";
import { dress } from "../../server/commands/combat.ts";
import { JOB_HOME, JOB_WORK } from "../../server/ee/jobs.ts";
import { EE_END_OWN, EE_END_STOPPED } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { wood } from "../fixtures/gather.ts";
import { flatMap } from "../fixtures/map.ts";
import { walledIn } from "../fixtures/led-suit.ts";
import { ballast, boxOf, grovePlace, homeBox, hut, kindAt, said, setBox, told, woods, type Woods } from "../fixtures/wood-run.ts";
import { camp, count, id, look, pilot, pos, press, put, restart, screen, survivor, tame, tap, until, vehicle, type CampOptions } from "../kit/kit.ts";

test("Three trips to a distant box store everything chopped", () => {
  const { h, ada, c, me, st, box } = woods();
  const load = () => me.carryWeight![0] / me.carryWeight![1];
  const answer = h.say(ada, "ee wood here");
  expect(answer[0]).toBe("Sir. EE is chopping wood for you here; a movement key or Space takes over");
  expect(ways(SAY_CHOP).map((w) => `Sir. EE: ${w}`)).toContain(answer[1]!);
  expect(told(ada)).toMatchObject({ bits: 3, doing: "Chopping wood · trip 1", job: { kind: EE_JOB_WOOD, runs: true, trips: 0, stored: 0 }, home: { x: box.x, z: box.z } });
  expect(h.say(ada, "ee")).toEqual([`Sir. EE is chopping wood for you: trip 1, 0 stored so far. His home box is at ${box.x}, ${box.z}.`]);
  // The chip's words at each step, and the load he turned for home with.
  const steps: string[] = [], loads: number[] = [];
  let far = 0;
  const third = (): boolean => {
    const doing = ada.ee!.doing;
    if (doing !== steps.at(-1)) {
      steps.push(doing);
      if (doing.startsWith("Carrying")) loads.push(load());
    }
    far = Math.max(far, load());
    return st.trips === 3;
  };
  expect(until(h, third, 150)).toBe(true);
  const carried = steps.filter((w) => w.startsWith("Carrying")).map((w) => Number(w.split(" ")[1]));
  expect(steps.slice(0, 7)).toEqual(["Chopping wood · trip 1", `Carrying ${carried[0]} wood home`, "To the trees · trip 2", "Chopping wood · trip 2", `Carrying ${carried[1]} wood home`, "To the trees · trip 3", "Chopping wood · trip 3"]);
  // He turns at four fifths of what she carries, and never bears the heavy mark's 0.85.
  expect(loads.map((l) => [l >= 0.8, l < 0.85])).toEqual([[true, true], [true, true], [true, true]]);
  expect(far).toBeLessThan(0.85);
  expect(said(ada).filter((l) => ways(SAY_BAG_FULL).includes(l)).length).toBeGreaterThan(0);
  st.saidAt = -EE_QUIET_TICKS;
  expect(h.say(ada, "ee stop")[0]).toBe("Sir. EE has stopped");
  // The box holds the wood and thatch of three loads, and the hatchets are still hers.
  const held = boxOf(h, box);
  expect([Object.keys(held).sort(), held.wood! + held.thatch!, held.wood! >= carried[0]! + carried[1]! + carried[2]!]).toEqual([["thatch", "wood"], st.stored, true]);
  expect([count(h, ada, "hatchet"), h.host.jobs.count, h.host.led.has(c), c.open, h.host.items.audit()]).toEqual([2, 0, false, 0, []]);
  // What he says as he stops tells what was done, and the console says the same later.
  expect(ways(SAY_JOB_YOURS).map((w) => `${w} ${tally(3, st.stored)}`)).toContain(said(ada).at(-1)!);
  h.run(61_000);
  expect(h.say(ada, "ee")).toEqual([`Sir. EE stopped 1 minute ago: you told him to stop. 3 trips, ${st.stored.toLocaleString("en-US")} stored. His home box is at ${box.x}, ${box.z}.`]);
  expect(told(ada)).toMatchObject({ bits: 1, doing: "", job: { kind: EE_JOB_WOOD, runs: false, trips: 3, stored: st.stored, why: "you told him to stop" } });
  h.host.shutdown();
});

test("A reach delivery leaves the inventory screen as the survivor set it", () => {
  const { h, ada, c, st } = woods({ off: 10, screen: true, items: { hatchet: 2, thatch: 1200 } });
  const bag = screen(h, ada).app.ui.screen<InventoryScreen>("inventory");
  ballast(h, ada, 50);
  h.say(ada, "ee wood");
  let told = 0, shown = 0;
  const watch = (): boolean => {
    if (ada.open !== null) told++;
    if (bag.isOpen()) shown++;
    return st.trips === 1;
  };
  expect(until(h, watch, 60)).toBe(true);
  h.run(500);
  expect([told > 0, shown, ada.open, count(h, ada, "thatch")]).toEqual([false, 0, null, 0]);
  // She opens her own bag while he works: it stays up through his next visit to the box, and shows her own slots.
  tap(h, screen(h, ada), "KeyI");
  expect(bag.isOpen()).toBe(true);
  let closed = 0;
  expect(until(h, () => (bag.isOpen() || closed++, st.trips === 2), 60)).toBe(true);
  h.run(500);
  expect([closed, bag.isOpen(), h.host.led.has(c)]).toEqual([0, true, true]);
  h.host.shutdown();
});

interface Stop {
  name: string;
  /** Why, as the chip and the console say it. */
  why: string;
  /** His line for it (SAY_), and its word where it has one. */
  occasion: number;
  word?: string;
  /** How the camp is made, where not ada with two hatchets. */
  camp?: CampOptions;
  /** Before he is asked. */
  before?(w: Woods): void;
  /** Once he is at work on a tree; without it the job stops by itself. */
  during?(w: Woods): void;
  /** Her own doing: the chip says nothing of it. */
  own?: boolean;
  /** He says something more after it. */
  then?: number;
}

const STOPS: readonly Stop[] = [
  { name: "no tree stands near", why: "he found no tree to chop", occasion: SAY_NO_TREE, before: ({ h, ada }) => put(h, ada, { x: 200, z: 200 }) },
  {
    name: "her hotbar has no room for the tool", why: "your hotbar has no free slot for the tool", occasion: SAY_BLOCKED, word: "your hotbar has no free slot for the tool",
    before: ({ h, me }) => {
      const inv = h.host.items.inv(me);
      for (let k = 0; k < HOTBAR_SLOTS; k++) expect(h.host.items.mintAt(me, inv.hotbar + k, id("stone"), 1)).toBe(1);
    },
  },
  { name: "she is knocked down", why: "you are knocked down", occasion: SAY_BLOCKED, word: "you are knocked down", during: ({ h, c }) => void expect(h.host.falls.knock(c.ent, 0, 1, 2, 0, 0, 0)).toBe(true) },
  { name: "she dies", why: "you have no living body", occasion: SAY_BLOCKED, word: "you have no living body", during: ({ h, ada }) => void h.say(ada, "suicide") },
  { name: "he is turned off on the server", why: "he is turned off on this server", occasion: SAY_SETTING, during: ({ h, ada }) => void h.say(ada, "setting SirEE false") },
  {
    name: "she takes the controls", why: "you took the controls", occasion: SAY_JOB_YOURS, own: true,
    during: ({ h, ada }) => {
      h.run(200);
      pilot(h, ada).moveZ = 1;
      h.run(200);
      pilot(h, ada).moveZ = 0;
    },
  },
  { name: "she dismisses him", why: "you dismissed him", occasion: SAY_JOB_YOURS, own: true, then: SAY_DISMISSED, during: ({ h, ada }) => void h.say(ada, "ee dismiss") },
];

const ways = (occasion: number, word = ""): string[] => LINES[occasion]!.map((_, at) => lineOf(occasion, at, word));

for (const s of STOPS) {
  test(`He reports the job when ${s.name}`, () => {
    const w = woods({ god: s.name !== "she dies", ...s.camp });
    const { h, ada, c, st } = w;
    try {
      s.before?.(w);
      expect(h.say(ada, "ee wood")[0]).toStartWith("Sir. EE is chopping wood for you");
      if (s.during) {
        expect(until(h, () => h.host.jobs.of(c)?.step === JOB_WORK, 30)).toBe(true);
        h.run(1200);
        s.during(w);
      }
      expect(until(h, () => !h.host.led.has(c), 60)).toBe(true);
      h.run(300);
      const did = tally(st.trips, st.stored), lines = said(ada);
      expect([h.host.jobs.count, st.job, st.jobWhy, c.open]).toEqual([0, null, s.why, 0]);
      expect(ways(s.occasion, (s.word ?? "").replace(/\bhe\b/g, "I")).map((line) => `${line} ${did}`)).toContain(lines.at(s.then === undefined ? -1 : -2)!);
      if (s.then !== undefined) expect(ways(s.then)).toContain(lines.at(-1)!);
      expect(told(ada)).toMatchObject({ doing: "", why: s.own ? "" : s.why, job: { runs: false, trips: st.trips, stored: st.stored, why: s.why } });
      expect((ada.ee!.bits >> 2) & 3).toBe(s.own ? EE_END_OWN : EE_END_STOPPED);
      expect(h.say(ada, "ee")[0]).toStartWith(`Sir. EE stopped ${ago(h.world.tick - st.jobAt)} ago: ${s.why}. ${did}`);
    } finally {
      h.host.shutdown();
    }
  });
}

test("Touch storage leaves the load in the pack when walls seal the box", () => {
  const { h, ada, c, st, box } = woods({ off: 14 });
  h.say(ada, "setting SirEEStorageReach 0");
  try {
    // A wall on each side of the box, 1.6 m from it: set down 3 m ahead of where she stands, across her look.
    for (const [dx, dz, yaw] of [[0, 1.6, 0], [0, -1.6, 0], [1.6, 0, Math.PI / 2], [-1.6, 0, Math.PI / 2]] as const) {
      put(h, ada, { x: box.x + dx - 3 * Math.sin(yaw), z: box.z + dz - 3 * Math.cos(yaw) });
      Object.assign(pilot(h, ada), { yaw, pitch: 0 });
      h.run(200);
      expect(h.say(ada, "place wall")[0]).toStartWith("placed core:wall");
    }
    put(h, ada, { x: box.x, z: box.z - 14 });
    ballast(h, ada, 70);
    expect(h.say(ada, "ee wood here")[0]).toStartWith("Sir. EE is chopping wood for you here");
    expect(until(h, () => !h.host.led.has(c), 120)).toBe(true);
    h.run(300);
    const { x, z } = pos(h, ada), where = `was stopped at ${Math.round(x)}, ${Math.round(z)}`;
    expect([st.jobWhy, st.trips, count(h, ada, "wood") > 0, boxOf(h, box)]).toEqual([`he ${where}`, 0, true, {}]);
    expect(ways(SAY_BLOCKED, `I ${where}`).map((line) => `${line} Nothing stored.`)).toContain(said(ada).at(-1)!);
    expect(h.say(ada, "ee")[0]).toStartWith(`Sir. EE stopped 0 seconds ago: he ${where}. Nothing stored.`);
    expect(Math.hypot(x - box.x, z - box.z)).toBeLessThan(4);
  } finally {
    h.host.shutdown();
  }
});

test("on a map where nothing grows he takes no job, and says so", () => {
  const { h, ada, at } = camp({ place: walledIn(100, 12, 1), items: { hatchet: 1 } });
  try {
    homeBox(h, ada, { x: at.x, z: at.z - 10 });
    expect(h.say(ada, "ee wood")).toEqual(["Sir. EE finds nothing to gather on this map"]);
    expect(h.host.led.has(h.client(ada)!)).toBe(false);
  } finally {
    h.host.shutdown();
  }
});

test("A punch interrupts the harvest until it is safe to return", () => {
  const { h, ada, c, st } = woods();
  h.say(ada, "ee wood here");
  expect(until(h, () => h.host.jobs.of(c)?.step === JOB_WORK)).toBe(true);
  h.run(1200);
  const order = st.queue[0];
  const bob = survivor(h, "bob", { at: { x: pos(h, ada).x, z: pos(h, ada).z + 1.2 } });
  look(h, bob, h.ent(ada));
  press(h, bob, BTN_PRIMARY, 8);
  expect(until(h, () => st.queue[0]?.auto === "flee", 3)).toBe(true);
  expect(h.host.jobs.of(c)).toBeNull();
  expect(st.queue[1]).toBe(order);
  put(h, bob, { x: 200, z: 200 });
  expect(until(h, () => h.host.jobs.of(c)?.step === JOB_WORK, 80)).toBe(true);
  expect(st.queue[0]).toBe(order);
  h.host.shutdown();
});

const field = {
  map: writeMap(flatMap(4, {
    nodes: [{
      kinds: ["core:tree", "core:metal_rock", "core:rock", "core:fern", "core:bush"],
      first: Uint32Array.from({ length: 17 }, (_, c) => c > 10 ? 5 : 0),
      kind: Uint8Array.of(0, 1, 2, 3, 4), x: Uint16Array.from([8, 16, 24, 32, 40], x => x * 1024),
      z: new Uint16Array(5).fill(8192), yaw: new Uint16Array(5),
    }],
    spawns: [{ name: "Harvest", x: 148, z: 148, yaw: 0 }],
  })),
  at: (h: Woods["h"]) => h.world.spawn,
};

for (const [kind, item, slot] of [
  ["wood", "wood", 0], ["thatch", "thatch", 0], ["stone", "stone", 1], ["flint", "flint", 2],
  ["fiber", "fiber", 3], ["berries", "berry", 4], ["metal", "ore", 1],
] as const) {
  test(`He gathers ${kind} in the pack at a node that yields it`, () => {
    const { h, ada, at } = camp({ place: field, items: { hatchet: 1, pick: 1 } });
    const jobs = h.host.jobs, c = h.client(ada)!;
    let end: string | undefined, gained = 0;
    const x = kind === "flint" ? 144 : kind === "berries" ? 160 : 128 + 8 * (slot + 1);
    const why = jobs.begin(c, jobs.kind(kind)!, x, at.z, {
      amount: 2, bag: true, onGain: n => gained += n, onDone: reason => end = reason,
    });
    expect(why).toBe("");
    expect(until(h, () => jobs.of(c)?.step === JOB_WORK)).toBe(true);
    expect(jobs.of(c)!.node & 255).toBe(slot);
    expect(until(h, () => end !== undefined)).toBe(true);
    expect([end, gained >= 2, count(h, ada, item), h.host.led.has(c), h.host.items.audit()]).toEqual(["", true, gained, true, []]);
    h.host.shutdown();
  });
}

test("An unmarked tribe box takes the first delivery and sets home", () => {
  const { h, ada, st, box } = woods({ off: 12 });
  delete st.anchored;
  st.home = 0;
  ballast(h, ada, 70);
  h.say(ada, "ee chop wood");
  expect(until(h, () => st.trips > 0 || !st.leading, 60)).toBe(true);
  expect([st.home, st.homeX, st.homeZ, st.leading]).toEqual([box.pid, box.x, box.z, true]);
  expect(boxOf(h, box).wood).toBeGreaterThan(0);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("The greaves deliver and mend outside a hut with the door on the far side", () => {
  const { h, ada, me, at } = camp({ place: grovePlace(), items: { hatchet: 1 } });
  const c = h.client(ada)!, { items, led } = h.host;
  const box = h.host.fixtures.ensure(setBox(h, ada, { x: at.x, z: at.z + 4 }, "storage_large"));
  put(h, ada, { x: at.x, z: at.z - 8 });
  expect(dress(h.host, me, id("meridian_pants"))).toBe(true);
  h.host.refreshBody(me);
  hut(h, me.team, { x: box.x, z: box.z + 2 }, true);
  h.say(ada, "ee wood");
  const st = h.host.ee.state(c)!, inv = items.inv(me);
  let visits = 0, openings = 0, mends = 0, last = Infinity;
  const thirdMend = () => {
    if (led.passage(c)) visits++;
    if (c.open) openings++;
    const durability = inv.dur[inv.item.indexOf(id("hatchet"))]!;
    if (durability > last) mends++;
    last = durability;
    return !st.leading || mends >= 3;
  };
  const cleared = until(h, thirdMend, 240);
  expect([cleared, st.leading, mends, visits, openings, items.audit()]).toEqual([true, true, 3, 0, 0, []]);
  expect(boxOf(h, box).wood).toBeGreaterThan(150);
  h.host.shutdown();
});

test("The greaves clear several trees and carry the whole load into a hut", () => {
  const { h, ada, me, c, st, box } = woods({ off: 12, rules: { SirEEStorageReach: 0 } });
  expect(dress(h.host, me, id("meridian_pants"))).toBe(true);
  h.host.refreshBody(me);
  const { door, shut } = hut(h, me.team, box);
  ballast(h, ada, 0.7 * me.carryWeight![1] - me.carryWeight![0]);
  h.say(ada, "ee wood");
  let peak = 0;
  const nodes = new Set<number>();
  const returning = (): boolean => {
    peak = Math.max(peak, me.carryWeight![0] / me.carryWeight![1]);
    if (st.job?.step === JOB_WORK && me.carryWeight![0] >= me.carryWeight![1]) nodes.add(st.job.node);
    return st.job?.step === JOB_HOME || !st.leading;
  };
  expect(until(h, returning, 90)).toBe(true);
  expect(peak).toBeGreaterThan(1.5);
  expect(nodes.size).toBeGreaterThan(1);
  expect(h.host.led.flying(c)).toBe(false);
  expect(until(h, () => st.trips === 1, 45)).toBe(true);
  expect(kindAt(h, door)).toBe(shut);
  expect(boxOf(h, box).wood).toBeGreaterThan(150);
  expect(me.carryWeight![0]).toBeLessThan(me.carryWeight![1]);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

for (const kind of ["trike", "compact"]) {
  test(`A personal ${kind} nearby can take a delivery without a box`, () => {
    const { h, ada, at } = camp({ place: grovePlace(), items: { hatchet: 1, wood: 7 } });
    const c = h.client(ada)!, jobs = h.host.jobs, site = { x: at.x, z: at.z - 8 };
    put(h, ada, site);
    const target = kind === "trike" ? tame(h, ada, kind) : vehicle(h, ada, kind, { at: { x: at.x + 5, z: site.z }, yaw: 0 });
    let end: string | undefined, delivered = 0;
    const why = jobs.begin(c, jobs.kind("wood")!, site.x, site.z, {
      amount: 4, onGain: n => delivered += n, onDone: reason => end = reason,
    });
    expect(why).toBe("");
    expect(until(h, () => end !== undefined, 45)).toBe(true);
    expect([end, c.open, delivered, boxOf(h, target.rec).wood, count(h, ada, "wood") >= 7, h.host.items.audit()]).toEqual(["", 0, 4, 4, true, []]);
    h.host.shutdown();
  });
}

test("A full box sends only the balance of the order to a carrier", () => {
  const { h, ada, c, site, box, st } = woods({ off: 10 });
  const target = tame(h, ada, "trike"), jobs = h.host.jobs;
  h.host.items.mint(box, id("stone"), 1400);
  h.host.items.mint(box, id("wood"), 97);
  let end: string | undefined, delivered = 0;
  const why = jobs.begin(c, jobs.kind("wood")!, site.x, site.z, {
    amount: 9, onGain: n => delivered += n, onDone: reason => end = reason,
  });
  expect(why).toBe("");
  expect(until(h, () => end !== undefined, 60)).toBe(true);
  expect([end, c.open, st.trips, delivered, boxOf(h, box).wood, boxOf(h, target.rec).wood]).toEqual(["", 0, 2, 9, 100, 6]);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("Only an explicit assignment may use a tribe carrier", () => {
  const { h, ada, at, me } = camp({ place: grovePlace(), tribe: "Cedar", items: { hatchet: 1 } });
  const c = h.client(ada)!, jobs = h.host.jobs, target = tame(h, ada, "trike");
  expect(jobs.begin(c, jobs.kind("wood")!, at.x, at.z)).toContain("no home box");
  look(h, ada, target.e);
  expect(jobs.setCarrier(c, c.heldYaw, c.heldPitch)).toBe(target.rec);
  let end: string | undefined;
  const why = jobs.begin(c, jobs.kind("wood")!, at.x, at.z, { amount: 5, onDone: reason => end = reason });
  expect(why).toBe("");
  expect(until(h, () => jobs.of(c)?.step === JOB_HOME)).toBe(true);
  target.rec.team = me.team + 1;
  expect(until(h, () => end !== undefined)).toBe(true);
  expect(end).toBeTruthy();
  expect(boxOf(h, target.rec).wood).toBeUndefined();
  expect(count(h, ada, "wood")).toBeGreaterThanOrEqual(5);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("A clear order stores its last partial load before finishing", () => {
  const { h, ada, c, st, box, site } = woods({ off: 5, items: { berry: 7 } });
  const jobs = h.host.jobs;
  let end: string | undefined, delivered = 0;
  const why = jobs.begin(c, jobs.kind("berries")!, site.x, site.z, {
    clear: true, onGain: n => delivered += n, onDone: reason => end = reason,
  });
  expect(why).toBe("");
  expect(until(h, () => end !== undefined, 50)).toBe(true);
  expect(jobs.depleted(c, jobs.kind("berries")!, site.x, site.z)).toBe(true);
  expect(jobs.depleted(c, jobs.kind("wood")!, site.x, site.z)).toBe(false);
  expect([end, st.trips, c.open, delivered > 0, boxOf(h, box).berry, count(h, ada, "berry")]).toEqual(["", 1, 0, true, delivered, 7]);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("An interrupted delivery resumes with its remaining cargo", () => {
  const { h, c, st, box, site } = woods({ off: 6 });
  const jobs = h.host.jobs;
  let end: string | undefined, delivered = 0;
  const track = { onGain: (n: number) => delivered += n, onDone: (reason: string) => end = reason };
  expect(jobs.begin(c, jobs.kind("wood")!, site.x, site.z, { ...track, amount: 105 })).toBe("");
  expect(until(h, () => (jobs.of(c)?.moved ?? 0) > 0, 80)).toBe(true);
  const cargo = jobs.pending(c);
  jobs.drop(c, "paused");
  expect([end, c.open, st.trips]).toEqual([undefined, 0, 1]);
  const hits = h.host.harvest!.hits;
  const why = jobs.begin(c, jobs.kind("wood")!, site.x, site.z, { ...track, amount: 105 - delivered, cargo, resume: true });
  expect(why).toBe("");
  expect(until(h, () => end !== undefined)).toBe(true);
  expect([end, c.open, delivered, boxOf(h, box).wood, h.host.harvest!.hits, h.host.items.audit()]).toEqual(["", 0, 105, 105, hits, []]);
  h.host.shutdown();
});

test("A stocking order uses the last slot for wood and reports what remains", () => {
  const { h, c, ada, box, site } = woods({ off: 8 });
  const target = tame(h, ada, "trike"), jobs = h.host.jobs;
  h.host.items.mint(box, id("stone"), 1400);
  let reason: string | undefined, pending = 0;
  const why = jobs.begin(c, jobs.kind("wood")!, site.x, site.z, {
    amount: 105, homeOnly: true,
    onDone: (why, cargo) => { reason = why; pending = cargo?.get(id("wood")) ?? 0; },
  });
  expect(why).toBe("");
  expect(until(h, () => reason !== undefined, 80)).toBe(true);
  expect([reason, boxOf(h, box).wood, pending]).toEqual(["the box is full", 100, 5]);
  expect(boxOf(h, target.rec).wood).toBeUndefined();
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

for (const name of ["wood", "thatch", "stone"]) {
  test(`A production step can gather ${name} by hand outside the first ring`, () => {
    const { h, ada } = camp({ place: field });
    put(h, ada, { x: 207, z: 148 });
    const jobs = h.host.jobs, c = h.client(ada)!;
    let end: string | undefined;
    expect(jobs.begin(c, jobs.kind(name)!, 207, 148, { bag: true, hands: true, amount: 1, onDone: why => end = why })).toBe("");
    expect(until(h, () => end !== undefined, 60)).toBe(true);
    expect([end, count(h, ada, name) >= 1, h.host.items.audit()]).toEqual(["", true, []]);
    h.host.shutdown();
  });
}

test("The last usable tool can be repaired before the final swing", () => {
  const { h, c, site, me } = woods({ items: { hatchet: 1 } });
  const inv = h.host.items.inv(me), jobs = h.host.jobs;
  h.host.items.setDur(me, inv.item.indexOf(id("hatchet")), 2);
  let paused = "";
  const why = jobs.begin(c, jobs.kind("wood")!, site.x, site.z, {
    bag: true, amount: 80, intervene: what => { paused = what; return true; },
  });
  expect(why).toBe("");
  expect(until(h, () => paused !== "")).toBe(true);
  expect([paused, jobs.count, h.host.led.has(c), inv.dur[inv.item.indexOf(id("hatchet"))]]).toEqual(["tool", 0, true, 1]);
  h.host.shutdown();
});

test("A restart during a carrier deposit preserves both halves of the load", () => {
  const { h, ada, st, box } = woods({ off: 55, save: true });
  const target = tame(h, ada, "trike");
  h.host.items.mint(target.rec, id("wood"), 17);
  h.say(ada, "ee gather 250 wood");
  expect(until(h, () => !!st.queue[0]?.relay?.stacks.length, 90)).toBe(true);
  expect([st.queue[0]?.relay?.pid, st.stored, boxOf(h, box).wood]).toEqual([target.rec.pid, 0, undefined]);
  const again = restart(h);
  try {
    const back = survivor(again, "ada", { cheats: false }), c = again.client(back)!;
    const state = again.host.ee.state(c)!, order = state.queue[0]!;
    expect(order.relay?.stacks[0]?.[0]).toBe(id("wood"));
    expect(order.relay?.reserve?.[0]).toBe(17);
    expect(order.cargo?.length).toBeGreaterThan(0);
    expect(again.say(back, "ee resume")[0]).toContain("resumed");
    expect(until(again, () => !state.leading, 240)).toBe(true);
    const stored = boxOf(again, again.host.records.byPid.get(box.pid)!);
    const left = boxOf(again, again.host.records.byPid.get(target.rec.pid)!);
    expect([state.queue.length, stored.wood, left.wood, state.stored, c.open]).toEqual([0, 250, 17, 250 + (stored.thatch ?? 0), 0]);
    expect(again.host.items.audit()).toEqual([]);
  } finally {
    again.host.shutdown();
  }
});

test("Gathering fills an extra box when the first one is full", () => {
  const { h, ada, c, st, site, box } = woods({ off: 8 });
  h.host.items.mint(box, id("stone"), 1500);
  const extra = h.host.fixtures.ensure(setBox(h, ada, { x: box.x + 2, z: box.z }));
  expect(st.boxes).toEqual([]);
  put(h, ada, site);
  const jobs = h.host.jobs;
  let end: string | undefined;
  expect(jobs.begin(c, jobs.kind("wood")!, site.x, site.z, { amount: 11, onDone: reason => end = reason })).toBe("");
  expect(until(h, () => end !== undefined, 45)).toBe(true);
  expect([end, st.trips, boxOf(h, box).wood, boxOf(h, extra).wood, h.host.items.audit()]).toEqual(["", 1, undefined, 11, []]);
  h.host.shutdown();
});

test("A vehicle holds multiple loads until the survivor shuttles them home", () => {
  const { h, ada, c, st, site, box } = woods({ off: 70 });
  const target = vehicle(h, ada, "compact", { at: { x: site.x + 5, z: site.z }, yaw: 0 });
  h.host.items.mint(target.rec, id("thatch"), 15);
  expect(h.say(ada, "ee gather 525 wood")[0]).toContain("Gather wood");
  let cached = 0;
  const collecting = (): boolean => {
    cached = Math.max(cached, target.rec.inv!.total(id("wood")));
    return st.job?.transfer === "fetch" && h.host.jobs.pending(c).size > 0 || !st.leading;
  };
  expect(until(h, collecting, 240)).toBe(true);
  expect([st.leading, cached > 300, st.trips]).toEqual([true, true, 1]);
  h.say(ada, "ee stop");
  expect(h.say(ada, "ee resume")[0]).toContain("resumed");
  expect(until(h, () => !st.leading, 300)).toBe(true);
  const stored = boxOf(h, box);
  expect([st.note, stored.wood, c.open, st.queue.length]).toEqual(["Gather wood · 525/525 complete", 525, 0, 0]);
  expect(st.stored).toBe(525 + (stored.thatch ?? 0));
  expect(boxOf(h, target.rec)).toEqual({ thatch: 15 });
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("the last hatchet earns its repair with a free pick and real flint", () => {
  const { h, ada, me, st, box } = woods({ items: { hatchet: 1 } });
  const { items, progression } = h.host, inv = items.inv(me);
  items.setDur(me, inv.item.indexOf(id("hatchet")), 3);
  expect(progression.knowsRecipe(me, id("pick"))).toBe(false);
  h.say(ada, "ee wood");
  expect(until(h, () => (boxOf(h, box).wood ?? 0) > 100 || !st.leading, 240)).toBe(true);
  expect(st.leading).toBe(true);
  expect(progression.knowsRecipe(me, id("pick"))).toBe(true);
  expect(progression.knowsRecipe(me, id("hatchet"))).toBe(false);
  expect(inv.total(id("hatchet"))).toBe(1);
  expect(inv.dur[inv.item.indexOf(id("hatchet"))]).toBeGreaterThan(3);
  expect(items.audit()).toEqual([]);
  h.host.shutdown();
});

test("Gather all widens around home and stores all seven resources", () => {
  const { h, ada, at } = camp({ place: field, items: { hatchet: 1, pick: 1, wood: 9, berry: 4 } });
  try {
    const { box } = homeBox(h, ada, { x: at.x, z: at.z + 3 });
    const c = h.client(ada)!, st = h.host.ee.state(c)!;
    expect(h.say(ada, "ee gather all home")[0]).toContain("Gather all");
    const nodes = new Set<number>(), rings = new Set<number>();
    const stored = (): boolean => {
      if (st.job?.step === JOB_WORK) {
        nodes.add(st.job.node & 255);
        rings.add(st.job.options.sweep!.ring);
      }
      return !st.leading || st.doing.startsWith("Waiting for resources");
    };
    expect(until(h, stored, 180)).toBe(true);
    expect([st.leading, st.trips > 0, rings.size > 1, nodes.size]).toEqual([true, true, true, 5]);
    const got = boxOf(h, box);
    for (const item of ["wood", "thatch", "stone", "flint", "fiber", "berry", "ore"]) expect(got[item]).toBeGreaterThan(0);
    const total = Object.values(got).reduce((n, v) => n + v, 0);
    expect([st.queue[0]?.done, st.stored, st.queue[0]?.sweep]).toEqual([total, total, { ring: 0, mask: 0 }]);
    expect([count(h, ada, "wood"), count(h, ada, "berry"), c.open]).toEqual([9, 4, 0]);
    expect(h.host.items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("Gather all fills the pack and delivers new supplies when a box is set", () => {
  const { h, ada, me, at } = camp({ place: grovePlace(), items: { hatchet: 1, pick: 1, wood: 5 } });
  try {
    const c = h.client(ada)!;
    expect(h.say(ada, "ee gather all here")[0]).toContain("Gather all");
    expect(until(h, () => !h.host.led.has(c), 90)).toBe(true);
    const st = h.host.ee.state(c)!;
    expect(st.jobWhy).toContain("your pack is full");
    expect(count(h, ada, "wood")).toBeGreaterThan(0);
    expect(me.carryWeight![0]).toBeLessThan(me.carryWeight![1] * 0.85);
    const wood = count(h, ada, "wood") - 5;
    expect(wood).toBeGreaterThan(0);
    h.run(300);
    const { box } = homeBox(h, ada, { x: at.x, z: at.z + 3 });
    h.say(ada, "ee resume");
    expect(until(h, () => st.trips > 0 || !st.leading, 10)).toBe(true);
    expect([boxOf(h, box).wood, count(h, ada, "wood")]).toEqual([wood, 5]);
    expect(st.queue[0]?.done).toBe(st.stored);
    expect(h.host.items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("A restarted sweep reaches scarce metal before a second tree", () => {
  const place = {
    map: wood([
      { kind: "core:tree", x: 160, z: 153 },
      { kind: "core:tree", x: 164, z: 153 },
      { kind: "core:metal_rock", x: 150, z: 153 },
    ]),
    at: (h: Woods["h"]) => h.world.spawn,
  };
  const { h, ada, at } = camp({ place, save: true, items: { hatchet: 1, pick: 1 } });
  const { box } = homeBox(h, ada, { x: at.x, z: at.z + 3 });
  const st = h.host.ee.state(h.client(ada)!)!;
  h.say(ada, "ee gather all");
  expect(until(h, () => !!st.queue[0]?.sweep?.mask, 15)).toBe(true);
  expect(st.job!.node & 255).toBe(0);
  const sweep = { ...st.queue[0]!.sweep! };
  const again = restart(h);
  try {
    const back = survivor(again, "ada", { cheats: false }), c = again.client(back)!;
    const state = again.host.ee.state(c)!;
    expect(state.queue[0]?.sweep).toEqual(sweep);
    expect(again.say(back, "ee resume")[0]).toContain("resumed");
    expect(until(again, () => state.job?.step === JOB_WORK, 35)).toBe(true);
    expect(state.job!.node & 255).toBe(2);
    expect(boxOf(again, again.host.records.byPid.get(box.pid)!).wood).toBeGreaterThan(0);
    expect(again.host.items.audit()).toEqual([]);
  } finally {
    again.host.shutdown();
  }
});

test("A wounded worker without tools sticks to plants during a mixed sweep", () => {
  const { h, ada, at, me } = camp({ place: field });
  try {
    const jobs = h.host.jobs, c = h.client(ada)!;
    h.host.survival.add(me, V_HEALTH, -72);
    let end: string | undefined;
    const why = jobs.begin(c, jobs.kind("all")!, at.x, at.z, { bag: true, onDone: reason => end = reason });
    expect(why).toBe("");
    expect(until(h, () => end !== undefined, 45)).toBe(true);
    expect([count(h, ada, "wood"), count(h, ada, "stone"), count(h, ada, "berry") > 0]).toEqual([0, 0, true]);
    expect(h.host.items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("A healthy sweep can collect stone even without wood to make a pick", () => {
  const place = {
    map: wood([{ kind: "core:rock", x: 160, z: 149 }]),
    at: (h: Woods["h"]) => h.world.spawn,
  };
  const { h, ada, at } = camp({ place });
  try {
    const { box } = homeBox(h, ada, { x: at.x, z: at.z + 3 });
    const st = h.host.ee.state(h.client(ada)!)!;
    h.say(ada, "ee gather all");
    expect(until(h, () => !st.leading || st.stored > 0, 60)).toBe(true);
    expect([st.leading, (boxOf(h, box).stone ?? 0) > 0]).toEqual([true, true]);
    expect(h.host.items.audit()).toEqual([]);
  } finally {
    h.host.shutdown();
  }
});

test("A mixed sweep repairs the active pick and stores the load on a tame", () => {
  const { h, ada, me } = camp({ place: field, items: { hatchet: 1, pick: 1, stone: 1, wood: 1, thatch: 5 } });
  try {
    const target = tame(h, ada, "trike"), c = h.client(ada)!;
    const items = h.host.items, inv = items.inv(me);
    items.setDur(me, inv.item.indexOf(id("pick")), 2);
    h.say(ada, "ee gather all here");
    const st = h.host.ee.state(c)!;
    expect(until(h, () => st.queue[0]?.tools?.[0]?.item === id("pick"), 20)).toBe(true);
    expect(until(h, () => !st.leading || st.doing.startsWith("Waiting for resources"), 180)).toBe(true);
    expect(st.leading).toBe(true);
    expect(inv.dur[inv.item.indexOf(id("pick"))]).toBeGreaterThan(1);
    const got = boxOf(h, target.rec);
    expect(got.ore).toBeGreaterThan(0);
    expect(got.wood).toBeGreaterThan(0);
    expect(got.fiber).toBeGreaterThan(0);
    expect([st.queue[0]?.done, st.stored, c.open, items.audit()]).toEqual([st.stored, Object.values(got).reduce((n, v) => n + v, 0), 0, []]);
  } finally {
    h.host.shutdown();
  }
});
