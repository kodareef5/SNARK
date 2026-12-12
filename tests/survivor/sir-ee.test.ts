// Sir. EE himself (server/ee/ee.ts): called and sent away, what he says and when he keeps it to himself, and what is
// kept of him. Then his jobs (server/ee/jobs.ts) and what a player asks of him (server/ee/orders.ts): the wood run, his
// home box, and CMD_EE. Every reason a job stops is in sir-ee.slow.test.ts. His lines over the wire are in
// tests/net/chat-speaker.test.ts; the led body is in led.test.ts.

import { expect, test } from "bun:test";
import "../../client/core/led-load.ts";
import type { ClientSession } from "../../client/core/session.ts";
import type { InventoryScreen } from "../../client/core/ui/inventory.ts";
import { dress } from "../../server/commands/combat.ts";
import { EE, EE_QUIET_TICKS } from "../../server/ee/ee.ts";
import { LINES, SAY_ARRIVED, SAY_BAG_FULL, SAY_BLOCKED, SAY_BOX_FULL, SAY_CALLED, SAY_CHOP, SAY_DISMISSED, SAY_HURT, SAY_JOB_YOURS, SAY_NO_BOX, SAY_NO_JOBS, SAY_NO_TOOL, SAY_NO_TREE, SAY_OFF_TO, SAY_SETTING, SAY_YOURS, SAY_SPENT, SAY_BROUGHT, SAY_NO_FOOD, SAY_DOOR, SAY_WELCOME, SAY_WELCOME_OVER, URGENT, inHisWords, lineOf, pick, tally } from "../../server/ee/lines.ts";
import { canHaul, fits } from "../../server/ee/loads.ts";
import { SAVED } from "../../server/saved.ts";
import { CUE_DOWN, CUE_EE_LEADS, CUE_EE_OUT } from "../../shared/anim/pose.ts";
import { BitReader } from "../../shared/net/codec.ts";
import { EE_JOB_WOOD, EE_OP_BOX, EE_OP_CALL, EE_OP_DISMISS, EE_OP_GO_HOME, EE_OP_GO_LOOK, EE_OP_GO_PIN, EE_OP_STOP, EE_OP_WOOD, EE_OP_WOOD_PIN } from "../../shared/net/ee.ts";
import { CMD_EE, CMD_STRUCT, EE_END_ARRIVED, EE_END_STOPPED, RESULT_DENIED, RESULT_INVALID, RESULT_OK, TEXT_NOTICE } from "../../shared/net/protocol.ts";
import { JET_CAPACITY } from "../../shared/sim/character.ts";
import { Inventory } from "../../shared/sim/items.ts";
import { STRUCT_PICKUP } from "../../shared/world/upkeep.ts";
import type { Harness } from "../fixtures/net.ts";
import { camp, count, id, look, pilot, pos, put, record, restart, room, screen, send, survivor, tap, until } from "../kit/kit.ts";
import { ballast, boxOf, grovePlace, homeBox, said, setBox, told, woods } from "../fixtures/wood-run.ts";

/** Every way he may say `occasion` with `word` in its place. */
const ways = (occasion: number, word = ""): string[] => LINES[occasion]!.map((_, at) => lineOf(occasion, at, word));
const bits = (h: Harness, s: ClientSession): number => h.world.ents.cue[h.ent(s)]! & (CUE_EE_OUT | CUE_EE_LEADS | CUE_DOWN);
/** As if he last spoke long ago. */
const rested = (h: Harness, s: ClientSession): void => void (h.host.ee.state(h.client(s)!)!.saidAt = -EE_QUIET_TICKS);

test("he is called and sent away, says so each time, and the survivor wears his bit while he is out", () => {
  const { h, ada } = camp({ cheats: false });
  const c = h.client(ada)!;
  expect([h.host.ee.state(c), ada.ee, bits(h, ada)]).toEqual([undefined, null, 0]);
  expect(h.say(ada, "ee dismiss")).toEqual(["Sir. EE is not with you"]);
  const called = h.say(ada, "ee call");
  expect(called).toHaveLength(1);
  expect(ways(SAY_CALLED).map((w) => `Sir. EE: ${w}`)).toContain(called[0]!);
  expect([h.host.ee.state(c)!.out, bits(h, ada), ada.ee!.bits]).toEqual([true, CUE_EE_OUT, 1]);
  expect(h.say(ada, "ee call")).toEqual(["Sir. EE is with you already"]);
  // Sent away a moment after he spoke, he still says so.
  expect(h.say(ada, "ee dismiss")).toHaveLength(1);
  expect(ways(SAY_DISMISSED)).toContain(said(ada).at(-1)!);
  expect([h.host.ee.state(c)!.out, bits(h, ada), ada.ee!.bits]).toEqual([false, 0, 0]);
});

test("sent to a pin he says where to, leads and is out; arrived, he says so and the owner is told how it ended", () => {
  const { h, ada, me, at } = camp({ cheats: false });
  const c = h.client(ada)!;
  h.host.pins.place(me.team, me.pid, at.x + 40, at.z, 0, true, "Camp");
  // The console answers first, then he speaks.
  const answer = h.say(ada, "ee go camp");
  expect(answer[0]).toStartWith("Sir. EE is walking you to Camp;");
  expect(ways(SAY_OFF_TO, "Camp").map((w) => `Sir. EE: ${w}`)).toContain(answer[1]!);
  expect([h.host.ee.state(c)!.out, bits(h, ada), ada.ee]).toMatchObject([true, CUE_EE_OUT | CUE_EE_LEADS, { bits: 3, doing: "To Camp", why: "" }]);
  rested(h, ada);
  expect(until(h, () => !h.host.led.has(c), 20)).toBe(true);
  h.run(300);
  expect(ways(SAY_ARRIVED)).toContain(said(ada).at(-1)!);
  // He stays out beside the survivor he no longer leads.
  expect([bits(h, ada), ada.ee]).toMatchObject([CUE_EE_OUT, { bits: 1 | (EE_END_ARRIVED << 2), doing: "", why: "" }]);
  // The map's numbers and where it looks are said as places too.
  rested(h, ada);
  expect(h.say(ada, `ee go ${at.x} ${at.z + 80}`)[1]).toContain(`${Math.round(at.x)}, ${Math.round(at.z + 80)}`);
  Object.assign(pilot(h, ada), { yaw: 0, pitch: -0.3 });
  h.run(300);
  rested(h, ada);
  expect(h.say(ada, "ee go look").join(" ")).toContain("where you pointed");
  expect(ada.ee!.doing).toBe("To where you pointed");
  // Told to stop, he answers in two words at the most.
  rested(h, ada);
  const stopped = h.say(ada, "ee stop");
  expect([stopped[0], ways(SAY_YOURS).includes(said(ada).at(-1)!), stopped[1]!.split(" ").length <= 4]).toEqual(["Sir. EE has stopped", true, true]);
  expect([bits(h, ada), ada.ee!.bits]).toEqual([CUE_EE_OUT, 1]);
});

test("he speaks once in twenty seconds, but a way blocked, the setting and a dismissal are never held back", () => {
  const { h, ada, at } = camp({ place: room(), cheats: false });
  const c = h.client(ada)!, to = `${at.x} ${at.z + 20}`;
  expect(h.say(ada, "ee call")).toHaveLength(1);
  // Setting off so soon after, he says nothing: the console's answer stands alone.
  expect(h.say(ada, `ee go ${to}`)).toEqual([`Sir. EE is walking you to ${Math.round(at.x)}, ${Math.round(at.z + 20)}; a movement key or Space takes over`]);
  // Told to stop, he would say two words, and keeps them.
  expect(h.say(ada, "ee stop")).toEqual(["Sir. EE has stopped"]);
  expect([said(ada).length, h.host.led.has(c)]).toEqual([1, false]);
  // A trip with no way to its end is given up. He has only just spoken then, and says it all the same, in his own words.
  h.say(ada, `ee go ${to}`);
  const st = h.host.ee.state(c)!;
  expect(until(h, () => !h.host.led.has(c) || ((st.saidAt = h.world.tick), false), 40)).toBe(true);
  h.run(300);
  expect(said(ada)).toHaveLength(2);
  expect(ways(SAY_BLOCKED, "I found no way there")).toContain(said(ada).at(-1)!);
  expect(ada.ee).toMatchObject({ bits: 1 | (EE_END_STOPPED << 2), why: "he found no way there" });
});

test("what he says is one of its occasion's lines, goes down the list, and differs between two players", () => {
  for (const [occasion, all] of LINES.entries()) {
    expect(all.length, `occasion ${occasion}`).toBeGreaterThanOrEqual(3);
    expect(all.length, `occasion ${occasion}`).toBeLessThanOrEqual(5);
    expect(new Set([0, 1, 2].map((turn) => pick(occasion, 77, turn))).size).toBe(3);
  }
  // A job that stops is never held back: he says why, and what it did.
  expect(URGENT.flatMap((u, occasion) => (u ? [occasion] : []))).toEqual([SAY_DISMISSED, SAY_BLOCKED, SAY_SETTING, SAY_BOX_FULL, SAY_NO_TOOL, SAY_NO_TREE, SAY_NO_BOX, SAY_HURT, SAY_NO_JOBS, SAY_JOB_YOURS, SAY_SPENT, SAY_BROUGHT, SAY_NO_FOOD, SAY_DOOR, SAY_WELCOME, SAY_WELCOME_OVER]);
  expect([URGENT.length, tally(0, 0), tally(1, 5), tally(6, 2140)]).toEqual([LINES.length, "Nothing stored.", "1 trip, 5 stored.", "6 trips, 2,140 stored."]);
  expect(LINES[SAY_YOURS]!.every((l) => l.split(" ").length <= 2)).toBe(true);
  expect(inHisWords("the place is above where he could walk")).toBe("the place is above where I could walk");
  const { h, ada } = camp({ cheats: false });
  const bob = survivor(h, "bob", { cheats: false });
  const first = (s: ClientSession): string[] => LINES.map((_, occasion) => lineOf(occasion, pick(occasion, h.client(s)!.pid, 0)));
  expect(first(ada)).not.toEqual(first(bob));
});

test("he is still out after a restart, and the new body wears his bit from the first", () => {
  const { h, ada } = camp({ cheats: false, save: true });
  h.say(ada, "ee call");
  const again = restart(h);
  try {
    const back = survivor(again, "ada", { cheats: false });
    expect([again.host.ee.state(again.client(back)!)?.out, bits(again, back), back.ee?.bits]).toEqual([true, CUE_EE_OUT, 1]);
  } finally {
    again.host.shutdown();
  }
});

test("with the setting turned off he says so and is put away, leading or not", () => {
  const { h, ada, at } = camp();
  const bob = survivor(h, "bob", { at: { x: at.x + 50, z: at.z } });
  h.say(bob, "ee call");
  h.say(ada, `ee go ${at.x} ${at.z + 60}`);
  h.run(1000);
  expect([bits(h, ada), bits(h, bob)]).toEqual([CUE_EE_OUT | CUE_EE_LEADS, CUE_EE_OUT]);
  expect(h.say(ada, "setting SirEE false")[0]).toContain("SirEE");
  h.run(300);
  for (const s of [ada, bob]) {
    expect(ways(SAY_SETTING), s.name).toContain(said(s).at(-1)!);
    expect([s.name, bits(h, s), h.host.ee.state(h.client(s)!)!.out, s.ee!.bits & 3]).toEqual([s.name, 0, false, 0]);
  }
  expect([h.host.led.has(h.client(ada)!), ada.ee!.why]).toEqual([false, "he is turned off on this server"]);
  expect(h.say(bob, "ee call")).toEqual(["Sir. EE is turned off on this server"]);
});

/** The share of what it may carry that a survivor's load is at. */
const loadOf = (h: Harness, s: ClientSession): number => record(h, s).carryWeight![0] / record(h, s).carryWeight![1];
const notices = (s: ClientSession): string[] => s.log.filter((l) => l.channel === TEXT_NOTICE).map((l) => l.text);

test("a wood run makes three trips to a box 30 m off, and the box holds what was chopped and nothing else", () => {
  const { h, ada, c, st, box } = woods();
  const answer = h.say(ada, "ee wood");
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
      if (doing.startsWith("Carrying")) loads.push(loadOf(h, ada));
    }
    far = Math.max(far, loadOf(h, ada));
    return st.trips === 3;
  };
  expect(until(h, third, 150)).toBe(true);
  const carried = steps.filter((w) => w.startsWith("Carrying")).map((w) => Number(w.split(" ")[1]));
  expect(steps.slice(0, 7)).toEqual(["Chopping wood · trip 1", `Carrying ${carried[0]} wood home`, "To the trees · trip 2", "Chopping wood · trip 2", `Carrying ${carried[1]} wood home`, "To the trees · trip 3", "Chopping wood · trip 3"]);
  // He turns at four fifths of what she carries, and never bears the heavy mark's 0.85.
  expect(loads.map((l) => [l >= 0.8, l < 0.85])).toEqual([[true, true], [true, true], [true, true]]);
  expect(far).toBeLessThan(0.85);
  expect(said(ada).filter((l) => ways(SAY_BAG_FULL).includes(l)).length).toBeGreaterThan(0);
  rested(h, ada);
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
});

test("a full box ends the job: he stores what it will take, says so with what was done, and the chip and the console say why", () => {
  const { h, ada, c, st, box } = woods({ off: 12 });
  // Fourteen of its fifteen slots hold stone, and the last has room for five of wood.
  h.host.items.mint(box, id("stone"), 1400);
  h.host.items.mint(box, id("wood"), 95);
  ballast(h, ada, 70);
  h.say(ada, "ee wood");
  expect(until(h, () => !h.host.led.has(c), 60)).toBe(true);
  h.run(300);
  expect([st.trips, st.stored, boxOf(h, box), c.open]).toEqual([1, 5, { stone: 1400, wood: 100 }, 0]);
  expect(ways(SAY_BOX_FULL).map((w) => `${w} 1 trip, 5 stored.`)).toContain(said(ada).at(-1)!);
  expect(told(ada)).toMatchObject({ bits: 1 | (EE_END_STOPPED << 2), doing: "", why: "the box is full", job: { runs: false, trips: 1, stored: 5, why: "the box is full" } });
  expect(h.say(ada, "ee")[0]).toStartWith("Sir. EE stopped 0 seconds ago: the box is full. 1 trip, 5 stored.");
  // The rest of the load is still hers.
  expect(count(h, ada, "wood") + count(h, ada, "thatch")).toBeGreaterThan(0);
});

test("ee box takes a storage box she may open, and nothing else; with none he says how to set one", () => {
  const { h, ada, at } = camp({ place: grovePlace(), items: { hatchet: 1 } });
  const c = h.client(ada)!;
  expect(h.say(ada, "ee wood")).toEqual(["Sir. EE has no home box to store in: look at a storage box of yours and say ee box"]);
  expect(h.say(ada, "ee home")).toEqual(["Sir. EE has no home box: look at a storage box of yours and say ee box"]);
  expect([h.host.led.has(c), h.host.jobs.count]).toEqual([false, 0]);
  // Looking at the ground, and at a wall.
  Object.assign(pilot(h, ada), { yaw: 0, pitch: -0.4 });
  h.run(200);
  expect(h.say(ada, "ee box")).toEqual(["look at a storage box from within reach"]);
  h.say(ada, "place wall");
  Object.assign(pilot(h, ada), { pitch: 0 });
  h.run(200);
  expect(h.say(ada, "ee box")).toEqual(["that is no storage box"]);
  // Bob's box, 20 m off: unlocked it is hers to open, and locked it is not.
  const bob = survivor(h, "bob", { at: { x: at.x + 20, z: at.z + 6 } });
  const ref = setBox(h, bob, { x: at.x + 20, z: at.z + 10 }), theirs = h.host.fixtures.ensure(ref);
  put(h, bob, { x: at.x + 30, z: at.z + 20 });
  expect(record(h, bob).team).not.toBe(record(h, ada).team);
  put(h, ada, { x: at.x + 20, z: at.z + 7 });
  look(h, ada, theirs);
  theirs.lock = 1;
  expect(h.say(ada, "ee box")).toEqual(["that box is locked, and not yours to open"]);
  expect(h.host.ee.state(c)?.home ?? 0).toBe(0);
  theirs.lock = 2;
  expect(h.say(ada, "ee box")[0]).toBe(`Sir. EE will store what he gathers in this ${theirs.name}, at ${theirs.x}, ${theirs.z}`);
  expect([h.host.ee.state(c)!.home, told(ada).home]).toEqual([theirs.pid, { x: theirs.x, z: theirs.z }]);
  // Locked after, it ends a job at the first load, with the reason.
  theirs.lock = 1;
  ballast(h, ada, 72);
  put(h, ada, { x: at.x, z: at.z - 8 });
  expect(h.say(ada, "ee wood")[0]).toStartWith("Sir. EE cannot work for you: the home box is no longer yours to open");
  theirs.lock = 2;
  expect(h.say(ada, "ee wood")[0]).toStartWith("Sir. EE is chopping wood for you here");
  theirs.lock = 1;
  expect(until(h, () => !h.host.led.has(c), 60)).toBe(true);
  h.run(300);
  expect(ways(SAY_NO_BOX, "the home box is no longer yours to open").map((w) => `${w} Nothing stored.`)).toContain(said(ada).at(-1)!);
  expect([ada.ee!.why, boxOf(h, theirs), h.say(ada, "ee")[0]!.startsWith("Sir. EE stopped 0 seconds ago: the home box is no longer yours to open. Nothing stored.")]).toEqual(["the home box is no longer yours to open", {}, true]);
});

test("the home box picked up ends the job with the reason", () => {
  const { h, ada, c, st, ref, box } = woods({ off: 3, rules: { AlwaysAllowStructurePickup: true } });
  ballast(h, ada, 70);
  h.say(ada, "ee wood");
  // She is still beside it as he sets off, and takes it up herself.
  expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_PICKUP)))).toBe(RESULT_OK);
  expect([h.host.records.byPid.has(box.pid), count(h, ada, "piece_storage_box"), h.host.led.has(c)]).toEqual([false, 1, true]);
  expect(until(h, () => !h.host.led.has(c), 60)).toBe(true);
  h.run(300);
  expect(ways(SAY_NO_BOX, "the home box is gone").map((w) => `${w} Nothing stored.`)).toContain(said(ada).at(-1)!);
  expect([st.jobWhy, st.trips, count(h, ada, "wood") > 0]).toEqual(["the home box is gone", 0, true]);
  expect(h.say(ada, "ee wood")[0]).toStartWith("Sir. EE cannot work for you: the home box is gone; look at a storage box");
});

test("with jobs turned off he refuses one in words, still takes her places, and a job that runs ends", () => {
  const { h, ada, c, st, at } = woods();
  h.say(ada, "ee wood");
  h.run(3000);
  expect(h.host.jobs.count).toBe(1);
  expect(h.say(ada, "setting SirEEJobs false")[0]).toContain("SirEEJobs");
  h.run(300);
  expect([h.host.jobs.count, h.host.led.has(c), st.jobWhy]).toEqual([0, false, "he takes no jobs on this server"]);
  expect(ways(SAY_NO_JOBS).map((w) => `${w} Nothing stored.`)).toContain(said(ada).at(-1)!);
  expect(h.say(ada, "ee wood")).toEqual(["Sir. EE takes no jobs on this server"]);
  rested(h, ada);
  expect(h.say(ada, `ee go ${at.x} ${at.z}`)[0]).toStartWith("Sir. EE is walking you to");
  expect(h.say(ada, "ee home")[0]).toBe("Sir. EE is walking you to your home box; a movement key or Space takes over");
});

test("after a restart the home box and what the job did are there, and he is idle and says nothing", () => {
  const { h, ada, st, box } = woods({ save: true, off: 12 });
  ballast(h, ada, 70);
  h.say(ada, "ee wood");
  expect(until(h, () => st.trips === 1, 60)).toBe(true);
  h.run(2000);
  const stored = st.stored, again = restart(h);
  try {
    const back = survivor(again, "ada", { cheats: false }), c = again.client(back)!, now = again.host.ee.state(c)!;
    again.run(3000);
    expect([now.home, now.homeX, now.homeZ, now.jobKind, now.trips, now.stored, now.job, now.jobWhy]).toEqual([box.pid, box.x, box.z, EE_JOB_WOOD, 1, stored, null, "the server restarted"]);
    expect([again.host.led.has(c), again.host.jobs.count, said(back), bits(again, back)]).toEqual([false, 0, [], CUE_EE_OUT]);
    expect(told(back)).toMatchObject({ bits: 1, doing: "", job: { kind: EE_JOB_WOOD, runs: false, trips: 1, stored, why: "the server restarted" }, home: { x: box.x, z: box.z } });
    expect(again.say(back, "ee")[0]).toMatch(new RegExp(`^Sir\\. EE stopped \\d+ seconds ago: the server restarted\\. 1 trip, ${stored} stored\\. His home box is at`));
    // The box is still hers to work to.
    expect(boxOf(again, again.host.records.byPid.get(now.home)!).wood).toBeGreaterThan(0);
    expect(again.say(back, "ee wood")[0]).toStartWith("Sir. EE is chopping wood for you here");
  } finally {
    again.host.shutdown();
  }
});

test("a save from before he had jobs still reads: he is out, with no home box and no job", () => {
  const { h, me } = camp({ cheats: false });
  const row = SAVED.find((r) => r.name === "sir_ee")!;
  row.read(me, new BitReader(Uint8Array.of(1)), {} as never);
  expect(me.part(EE)).toMatchObject({ out: true, home: 0, jobKind: 0, job: null });
  h.host.shutdown();
});

test("two players' Sir. EEs in one stand of trees never work the same tree", () => {
  const { h, ada, c, site } = woods();
  const bob = survivor(h, "bob", { items: { hatchet: 1 } }), cb = h.client(bob)!;
  homeBox(h, bob, { x: site.x + 8, z: site.z + 30 });
  put(h, bob, { x: site.x + 1.5, z: site.z });
  h.say(ada, "ee wood");
  h.say(bob, "ee wood");
  const jobs = h.host.jobs, worked = [new Set<number>(), new Set<number>()];
  let shared = 0;
  const watch = (): boolean => {
    const a = jobs.of(c), b = jobs.of(cb);
    if (a && a.node >= 0) worked[0]!.add(a.node);
    if (b && b.node >= 0) worked[1]!.add(b.node);
    if (a && b && a.node >= 0 && a.node === b.node) shared++;
    return false;
  };
  until(h, watch, 25);
  expect([shared, worked[0]!.size >= 2, worked[1]!.size >= 2, [...worked[0]!].filter((k) => worked[1]!.has(k))]).toEqual([0, true, true, []]);
  expect(Math.min(count(h, ada, "wood") + h.host.ee.state(c)!.stored, count(h, bob, "wood") + h.host.ee.state(cb)!.stored)).toBeGreaterThan(0);
});

test("each order over CMD_EE does what the console's word does, and a bad op or another's pin is refused", () => {
  const { h, ada, me, c, st, box, site } = woods();
  const order = (op: number, more?: { walk?: boolean; pin?: number }): number =>
    send(h, ada, CMD_EE, (w) => {
      w.bits(op, 4);
      if (more?.walk !== undefined) w.bool(more.walk);
      if (more?.pin !== undefined) w.varint(more.pin);
    });
  const led = () => h.host.led.has(c);
  expect([order(EE_OP_CALL), st.out, order(EE_OP_CALL), notices(ada).at(-1)]).toEqual([RESULT_OK, true, RESULT_DENIED, "Sir. EE is with you already"]);
  expect([order(EE_OP_DISMISS), st.out, order(EE_OP_DISMISS)]).toEqual([RESULT_OK, false, RESULT_DENIED]);
  // A pin of her own by its id; bob's own pin, and no pin at all, are not hers to be sent to.
  const bob = survivor(h, "bob", { cheats: false });
  const camp1 = h.host.pins.place(me.team, me.pid, site.x + 30, site.z, 0, true, "Camp");
  const his = h.host.pins.place(record(h, bob).team, record(h, bob).pid, site.x, site.z + 5, 0, false, "His");
  expect([order(EE_OP_GO_PIN, { walk: false, pin: his.id }), notices(ada).at(-1), order(EE_OP_WOOD_PIN, { pin: 9999 }), led()]).toEqual([RESULT_DENIED, "you have no such pin", RESULT_DENIED, false]);
  expect([order(EE_OP_GO_PIN, { walk: true, pin: camp1.id }), led(), st.doing, st.out]).toEqual([RESULT_OK, true, "To Camp", true]);
  expect([order(EE_OP_STOP), led(), order(EE_OP_STOP), notices(ada).at(-1)]).toEqual([RESULT_OK, false, RESULT_DENIED, "Sir. EE is not leading you"]);
  // The chip can name a private pin without the public bubble giving its location away.
  rested(h, ada);
  const blank = h.host.pins.place(me.team, me.pid, site.x + 35, site.z, 0, false, "");
  expect([order(EE_OP_GO_PIN, { walk: true, pin: blank.id }), st.doing]).toEqual([RESULT_OK, `To ${blank.x}, ${blank.z}`]);
  expect(ways(SAY_OFF_TO, "your pin")).toContain(said(ada).at(-1)!);
  // Where she looks, and home.
  Object.assign(pilot(h, ada), { yaw: 0, pitch: -0.3 });
  h.run(300);
  expect([order(EE_OP_GO_LOOK, { walk: true }), st.doing]).toEqual([RESULT_OK, "To where you pointed"]);
  expect([order(EE_OP_GO_HOME, { walk: false }), st.doing, led()]).toEqual([RESULT_OK, "To your home box", true]);
  expect(until(h, () => !led(), 30)).toBe(true);
  expect(Math.hypot(pos(h, ada).x - box.x, pos(h, ada).z - box.z)).toBeLessThan(2.5);
  // The box she looks at, from beside it.
  st.home = 0;
  look(h, ada, box);
  expect([order(EE_OP_BOX), st.home]).toEqual([RESULT_OK, box.pid]);
  // Wood here, and at a pin: the job's site is the pin's place.
  expect([order(EE_OP_WOOD_PIN, { pin: camp1.id }), h.host.jobs.of(c)?.x, st.doing]).toEqual([RESULT_OK, camp1.x, "To the trees · trip 1"]);
  expect([order(EE_OP_WOOD), h.host.jobs.of(c)?.x === camp1.x, h.host.jobs.count]).toEqual([RESULT_OK, false, 1]);
  expect([order(EE_OP_STOP), h.host.jobs.count]).toEqual([RESULT_OK, 0]);
  // An op past the last, and one cut short.
  expect([order(15), order(EE_OP_GO_PIN), order(EE_OP_GO_LOOK)]).toEqual([RESULT_INVALID, RESULT_INVALID, RESULT_INVALID]);
});

test("the inventory screen never comes up as he opens the box, and one she has open stays as it is", () => {
  // Six stacks of thatch with the load: more than he moves in a tick, so the box is open long enough for her page to be told.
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
  expect([told > 0, shown, ada.open, count(h, ada, "thatch")]).toEqual([true, 0, null, 0]);
  // She opens her own bag while he works: it stays up through his next visit to the box, and shows her own slots.
  tap(h, screen(h, ada), "KeyI");
  expect(bag.isOpen()).toBe(true);
  let closed = 0;
  expect(until(h, () => (bag.isOpen() || closed++, st.trips === 2), 60)).toBe(true);
  h.run(500);
  expect([closed, bag.isOpen(), h.host.led.has(c)]).toEqual([0, true, true]);
});

test("One free slot cannot hold both wood and thatch", () => {
  const { h } = camp();
  const inv = new Inventory(2), table = h.host.items.table;
  const load = new Map([[id("wood"), 6], [id("thatch"), 4]]);
  expect(fits(inv, table, load)).toBe(true);
  inv.add(id("wood"), 94, 0, 0, h.world.tick, table);
  expect(fits(inv, table, load)).toBe(true);
  inv.add(id("wood"), 1, 0, 0, h.world.tick, table);
  expect(fits(inv, table, load)).toBe(false);
  h.host.shutdown();
});

test("The greaves need reserve and a clear walk before taking extra weight", () => {
  const { h, c, me, box, site } = woods({ off: 12 });
  const ready = () => canHaul(h.world, c.ent, box, 1.5);
  expect(ready()).toBe(false);
  expect(dress(h.host, me, id("meridian_pants"))).toBe(true);
  h.host.refreshBody(me);
  expect(ready()).toBe(true);
  h.world.ents.jetSpent[c.ent] = JET_CAPACITY;
  expect(ready()).toBe(false);
  h.world.ents.jetSpent[c.ent] = 0;
  const y = h.world.hf.heightAt(site.x, site.z + 5) + 1.5;
  h.world.structs.add(id("wall_wood"), site.x, y, site.z + 5, 0, me.team, 1000);
  expect(ready()).toBe(false);
  h.host.shutdown();
});

test("An unstick order releases the current tree and keeps the assignment", () => {
  const { h, c, site } = woods(), jobs = h.host.jobs;
  const ended: string[] = [];
  expect(jobs.begin(c, jobs.kind("wood")!, site.x, site.z, { amount: 10, onDone: why => ended.push(why) })).toBe("");
  const first = jobs.of(c)!.node;
  expect(jobs.unstick(c)).toBe(true);
  expect(jobs.of(c)!.node).not.toBe(first);
  expect(jobs.of(c)!.remaining).toBe(10);
  h.host.led.release(c, "test");
  expect([jobs.count, ended]).toEqual([0, []]);
  h.host.shutdown();
});

test("A harvest multiplier cannot turn a swing into an immovable load", () => {
  const { h, c, site, me } = woods({ rules: { HarvestAmountMultiplier: 50 } }), jobs = h.host.jobs;
  let reason = "";
  expect(jobs.begin(c, jobs.kind("wood")!, site.x, site.z, { amount: 100, onDone: why => reason = why })).toBe("");
  expect(until(h, () => reason !== "", 8)).toBe(true);
  expect([h.host.harvest!.hits, me.inv!.total(id("wood")), h.host.items.audit()]).toEqual([0, 0, []]);
  h.host.shutdown();
});
