// The led body (server/led.ts): the server walks a player's own survivor with a player's keys, and says why it cannot.
// Every refusal is in led.slow.test.ts.

import { expect, test } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import "../../client/core/led-load.ts";
import { LINES, SAY_BLOCKED, SAY_SETTING, lineOf } from "../../server/ee/lines.ts";
import { LED_GOING, LED_IDLE } from "../../server/led.ts";
import { EE_END_ARRIVED, TEXT_LOCAL } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY, MF_LED } from "../../shared/sim/character.ts";
import { harvestRange, nodesOf } from "../fixtures/gather.ts";
import type { Harness } from "../fixtures/net.ts";
import { MIDDLE, camp, count, pilot, pos, put, room, until, yard } from "../kit/kit.ts";

const led = (h: Harness, s: ClientSession): boolean => h.host.led.has(h.client(s)!);
/** The last thing Sir. EE said to `s` (server/ee/ee.ts), and every way he may say `occasion` of `word`. */
const said = (s: ClientSession): string | undefined => s.log.filter((l) => l.channel === TEXT_LOCAL && l.text.startsWith("Sir. EE: ")).at(-1)?.text.slice(9);
const ways = (occasion: number, word = ""): string[] => LINES[occasion]!.map((_, at) => lineOf(occasion, at, word));

test("a survivor sent past a wall is walked round it, arrives and has its body back", () => {
  const place = yard();
  const { h, ada, at } = camp({ place, cheats: false });
  const e = h.ent(ada), ents = h.world.ents, to = { x: at.x, z: at.z + 14 };
  expect(h.say(ada, `ee go ${to.x} ${to.z}`)[0]).toBe(`Sir. EE is taking you to ${to.x}, ${to.z}; a movement key or Space takes over`);
  expect([led(h, ada), ents.mflags[e]! & MF_LED]).toEqual([true, MF_LED]);
  expect(h.say(ada, "ee")).toEqual(["Sir. EE is leading you: going"]);
  // The wall is 6 m wide across the straight way: the walk goes out past an end of it.
  let aside = 0;
  expect(until(h, () => ((aside = Math.max(aside, Math.abs(pos(h, ada).x - place.wall.x))), !led(h, ada)), 20)).toBe(true);
  expect(aside).toBeGreaterThan(3);
  expect(Math.hypot(pos(h, ada).x - to.x, pos(h, ada).z - to.z)).toBeLessThan(1.5);
  h.run(500);
  expect([ents.mflags[e]! & MF_LED, ada.ee!.bits >> 2]).toEqual([0, EE_END_ARRIVED]);
  // The player's client predicted nothing while led, so nothing was corrected, and it predicts its own body again.
  expect([ada.stats.corrections, ada.predicting, h.say(ada, "ee")]).toEqual([0, true, ["Sir. EE is not leading you"]]);
});

test("a trip with no way to its end is given up, and the player is told", () => {
  const { h, ada, at } = camp({ place: room(), cheats: false });
  h.say(ada, `ee go ${at.x} ${at.z + 20}`);
  expect(led(h, ada)).toBe(true);
  expect(until(h, () => !led(h, ada), 40)).toBe(true);
  h.run(200);
  expect(ways(SAY_BLOCKED, "I found no way there")).toContain(said(ada)!);
  expect(pos(h, ada).z).toBeLessThan(at.z + 3);
});

test("a led body told to face a tree and press attack swings, and the blow lands", () => {
  const { h, ada } = camp({ place: { map: harvestRange(), at: () => MIDDLE } });
  const tree = nodesOf(h, "core:tree", MIDDLE.x, MIDDLE.z)[0]!;
  put(h, ada, { x: tree.x, z: tree.z - 1.5 });
  const c = h.client(ada)!, lead = h.host.led;
  expect(lead.take(c)).toBe("");
  expect(lead.state(c)).toMatchObject({ state: LED_IDLE });
  lead.face(c, tree.x, tree.y + 1.2, tree.z);
  lead.press(c, BTN_PRIMARY, 3);
  h.run(1000);
  // Bare hands on a tree give thatch and some wood.
  expect(count(h, ada, "thatch") + count(h, ada, "wood")).toBeGreaterThan(0);
  // What it gathered changed its load, which works its flags out again: it is still led, and its page predicts nothing.
  expect([h.world.ents.mflags[h.ent(ada)]! & MF_LED, ada.predicting]).toEqual([MF_LED, false]);
  // Halted on a trip it stands where it is, still led.
  expect(lead.go(c, tree.x, NaN, tree.z - 20)).toBe("");
  h.run(1000);
  expect(lead.state(c)).toMatchObject({ state: LED_GOING });
  lead.halt(c);
  const stood = pos(h, ada);
  h.run(1000);
  expect([lead.state(c)!.state, lead.has(c), Math.hypot(pos(h, ada).x - stood.x, pos(h, ada).z - stood.z) < 0.5]).toEqual([LED_IDLE, true, true]);
});

test("a survivor who cannot move is refused in words; the setting off ends a lead", () => {
  const { h, ada, at } = camp();
  h.say(ada, "buff stunned 5");
  expect(h.say(ada, `ee go ${at.x} ${at.z + 10}`)).toEqual(["Sir. EE cannot lead you: you carry too much to move, or are held fast"]);
  expect(led(h, ada)).toBe(false);
  h.run(6000);
  expect(h.say(ada, `ee go ${at.x} ${at.z + 60}`)[0]).toStartWith("Sir. EE is taking you");
  h.run(1000);
  expect(h.say(ada, "setting SirEE false")[0]).toContain("SirEE");
  h.run(200);
  expect([led(h, ada), ways(SAY_SETTING).includes(said(ada)!)]).toEqual([false, true]);
  expect(h.say(ada, `ee go ${at.x} ${at.z + 60}`)).toEqual(["Sir. EE cannot lead you: Sir. EE is turned off on this server"]);
  expect(h.say(ada, "ee stop")).toEqual(["Sir. EE is not leading you"]);
});

test("a survivor is sent to a pin by its label and to where it looks, and stopped", () => {
  const { h, ada, me, at } = camp({ cheats: false });
  h.host.pins.place(me.team, me.pid, at.x + 30, at.z + 30, 0, true, "Camp");
  expect(h.say(ada, "ee go camp")[0]).toStartWith("Sir. EE is taking you to Camp;");
  h.run(1000);
  expect(pos(h, ada).x).toBeGreaterThan(at.x + 1);
  expect(h.say(ada, "ee stop")).toEqual(["Sir. EE has stopped"]);
  expect([led(h, ada), h.say(ada, "ee go nowhere")]).toEqual([false, ['you have no pin called "nowhere"']]);
  // It looks north and down at the ground five metres off: led there, it stops a step short of the place.
  const from = pos(h, ada);
  Object.assign(pilot(h, ada), { yaw: 0, pitch: -0.3 });
  h.run(300);
  expect(h.say(ada, "ee go look")[0]).toStartWith("Sir. EE is taking you to where you look;");
  expect(until(h, () => !led(h, ada), 10)).toBe(true);
  expect(pos(h, ada).z - from.z).toBeGreaterThan(3);
  expect(pos(h, ada).z - from.z).toBeLessThan(6);
  Object.assign(pilot(h, ada), { pitch: 1.2 });
  h.run(300);
  expect(h.say(ada, "ee go look")).toEqual(["look at somewhere within 300 m"]);
});
