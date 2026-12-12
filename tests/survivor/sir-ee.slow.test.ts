// Every reason Sir. EE stops a job (server/ee/jobs.ts): he hands the controls back, says why with what the job did, and
// the chip and the console say the same. One of them, the full box, is in sir-ee.test.ts, with the home box locked or
// picked up and the jobs setting.

import { expect, test } from "bun:test";
import "../../client/core/led-load.ts";
import { LINES, SAY_BLOCKED, SAY_DISMISSED, SAY_JOB_YOURS, SAY_NO_TOOL, SAY_NO_TREE, SAY_SETTING, lineOf, tally } from "../../server/ee/lines.ts";
import { ago } from "../../server/ee/orders.ts";
import { dress } from "../../server/commands/combat.ts";
import { JOB_HOME, JOB_WORK } from "../../server/ee/jobs.ts";
import { EE_END_OWN, EE_END_STOPPED } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { HOTBAR_SLOTS } from "../../shared/sim/items.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { walledIn } from "../fixtures/led-suit.ts";
import { ballast, boxOf, grovePlace, homeBox, said, told, woods, type Woods } from "../fixtures/wood-run.ts";
import { camp, count, id, look, pilot, pos, press, put, survivor, tame, until, vehicle, type CampOptions } from "../kit/kit.ts";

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
  {
    name: "the last tool wears out", why: "no wood tool is left", occasion: SAY_NO_TOOL, camp: { items: { hatchet: 1 } },
    before: ({ h, me }) => {
      const inv = h.host.items.inv(me);
      h.host.items.setDur(me, inv.item.indexOf(id("hatchet")), 3);
    },
  },
  { name: "no tree stands near", why: "he found no tree to chop", occasion: SAY_NO_TREE, before: ({ h, ada }) => put(h, ada, { x: 200, z: 200 }) },
  { name: "her bag is full of other things", why: "your bag is too full of other things to carry more", occasion: SAY_BLOCKED, word: "your bag is too full of other things to carry more", before: ({ h, ada }) => ballast(h, ada, 79) },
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

test("a job stops when a trip of it is blocked: a home box walled in after is not reached, and the load stays hers", () => {
  const { h, ada, c, st, box } = woods({ off: 14 });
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
    expect(h.say(ada, "ee wood")[0]).toStartWith("Sir. EE is chopping wood for you here");
    expect(until(h, () => !h.host.led.has(c), 120)).toBe(true);
    h.run(300);
    expect([st.jobWhy, st.trips, count(h, ada, "wood") > 0]).toEqual(["he found no way there", 0, true]);
    expect(ways(SAY_BLOCKED, "I found no way there").map((line) => `${line} Nothing stored.`)).toContain(said(ada).at(-1)!);
    expect(h.say(ada, "ee")[0]).toStartWith("Sir. EE stopped 0 seconds ago: he found no way there. Nothing stored.");
    expect(Math.hypot(pos(h, ada).x - box.x, pos(h, ada).z - box.z)).toBeLessThan(4);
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
  h.say(ada, "ee wood");
  expect(until(h, () => h.host.jobs.of(c)?.step === JOB_WORK)).toBe(true);
  h.run(1200);
  const bob = survivor(h, "bob", { at: { x: pos(h, ada).x, z: pos(h, ada).z + 1.2 } });
  look(h, bob, h.ent(ada));
  press(h, bob, BTN_PRIMARY, 8);
  expect(until(h, () => h.host.care.busy(c), 3)).toBe(true);
  expect([h.host.jobs.of(c), st.doing]).toEqual([null, "Taking you clear: you were attacked"]);
  put(h, bob, { x: 200, z: 200 });
  expect(until(h, () => h.host.jobs.of(c)?.step === JOB_WORK, 80)).toBe(true);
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

test("The greaves carry an overweight load on a short clear walk home", () => {
  const { h, ada, me, c, st, box } = woods({ off: 4 });
  expect(dress(h.host, me, id("meridian_pants"))).toBe(true);
  h.host.refreshBody(me);
  ballast(h, ada, me.carryWeight![1] - me.carryWeight![0] - 5);
  h.say(ada, "ee wood");
  expect(until(h, () => st.job?.step === JOB_HOME)).toBe(true);
  expect(me.carryWeight![0]).toBeGreaterThan(me.carryWeight![1]);
  expect(h.host.led.flying(c)).toBe(false);
  expect(until(h, () => st.trips === 1, 45)).toBe(true);
  expect(boxOf(h, box).wood).toBeGreaterThan(10);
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
