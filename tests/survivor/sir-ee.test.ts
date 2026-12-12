// Sir. EE himself (server/ee/ee.ts): called and sent away, what he says and when he keeps it to himself, and what is
// kept of him. His lines over the wire are in tests/net/chat-speaker.test.ts; the led body is in led.test.ts.

import { expect, test } from "bun:test";
import "../../client/core/led-load.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { EE_QUIET_TICKS } from "../../server/ee/ee.ts";
import { LINES, SAY_ARRIVED, SAY_BLOCKED, SAY_CALLED, SAY_DISMISSED, SAY_OFF_TO, SAY_SETTING, SAY_YOURS, URGENT, inHisWords, lineOf, pick } from "../../server/ee/lines.ts";
import { CUE_DOWN, CUE_EE_LEADS, CUE_EE_OUT } from "../../shared/anim/pose.ts";
import { EE_END_ARRIVED, EE_END_STOPPED, TEXT_LOCAL } from "../../shared/net/protocol.ts";
import type { Harness } from "../fixtures/net.ts";
import { camp, pilot, restart, room, survivor, until } from "../kit/kit.ts";

/** What he said to `s`, oldest first, without his name. */
const said = (s: ClientSession): string[] => s.log.filter((l) => l.channel === TEXT_LOCAL && l.text.startsWith("Sir. EE: ")).map((l) => l.text.slice(9));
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
  expect(URGENT.flatMap((u, occasion) => (u ? [occasion] : []))).toEqual([SAY_DISMISSED, SAY_BLOCKED, SAY_SETTING]);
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
