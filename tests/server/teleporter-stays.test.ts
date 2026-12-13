// What stays behind is told: at the lock the cap and every refusal are applied, the count the travellers see is set to
// what goes, the starter hears which bodies stay and why, and the tribe log names them.

import { expect, test } from "bun:test";
import { takeTeleports } from "../../client/core/teleport/told.ts";
import { DECK_COST } from "../../shared/grayzer.ts";
import { BTN_CROUCH, BTN_PRIMARY } from "../../shared/sim/character.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { TP_BEGIN, TP_LOCK } from "../../shared/net/teleport.ts";
import { PIECE, device, goTo, onPad, pad, padCamp, stand } from "../fixtures/teleport.ts";
import { id, look, pilot, pos, press, record, ride, survivor, tame, until } from "../kit/kit.ts";

test("at a cap of 2 the lock lists 2, and the starter and tribe log name the two tames left", () => {
  const { h, ada, at } = padCamp({ tribe: "Reds", rules: { TeleportMaxBodies: 2 } });
  const a = pad(h, ada, at);
  pad(h, ada, { x: at.x + 60, z: at.z });
  stand(h, ada, a, 0, -6);
  for (const dx of [-4, 0, 4]) tame(h, ada, "dodo", { at: onPad(h, a, dx, 3) });
  takeTeleports(ada);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  const begin = takeTeleports(ada).find((m) => m.op === TP_BEGIN)!;
  expect(begin.count).toBe(2);
  // Just past the lock, before the go: the list and the starter's words.
  expect(until(h, () => h.world.tick >= begin.at - 10, 10)).toBe(true);
  const lock = takeTeleports(ada).find((m) => m.op === TP_LOCK)!;
  expect(lock.ids.length).toBe(2);
  expect(ada.log.map((l) => l.text)).toContain("Staying (the pad takes 2 at most): dodo, dodo.");
  h.run(1000);
  expect([h.host.teleports.last.went, h.host.teleports.last.stayed]).toEqual([2, ["dodo (the pad takes 2 at most)", "dodo (the pad takes 2 at most)"]]);
  const logged = h.host.tribes.logOf(record(h, ada).team).map((l) => l.text).find((t) => t.includes("teleported"));
  expect(logged).toBe("ada teleported from Large teleporter to Large teleporter: 2 went; 2 stayed: dodo (the pad takes 2 at most), dodo (the pad takes 2 at most).");
});

test("a tame in a fight stays at the lock, and its starter and tribe log are told why", () => {
  const { h, ada, at } = padCamp({ tribe: "Reds" });
  const a = pad(h, ada, at);
  pad(h, ada, { x: at.x + 60, z: at.z });
  stand(h, ada, a, 0, -6);
  const raptor = tame(h, ada, "raptor", { at: onPad(h, a, 6, 3) });
  const bob = survivor(h, "bob", { tribe: "Blues" });
  const r = pos(h, raptor.e);
  stand(h, bob, a, r.x - at.x + 1.6, r.z - at.z);
  look(h, bob, raptor.e);
  const rpid = h.world.ents.pid[raptor.e]!;
  expect(until(h, () => (press(h, bob, BTN_PRIMARY), h.host.fought.ago(rpid) < 30), 3)).toBe(true);
  h.say(bob, `tp ${at.x - 60} ${at.z}`);
  h.run(300);
  takeTeleports(ada);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  const begin = takeTeleports(ada).find((m) => m.op === TP_BEGIN)!;
  expect(until(h, () => h.world.tick >= begin.at - 10, 10)).toBe(true);
  expect(takeTeleports(ada).find((m) => m.op === TP_LOCK)!.ids).toEqual([h.ent(ada)]);
  expect(ada.log.map((l) => l.text)).toContain("Staying (in a fight): raptor.");
  h.run(1000);
  expect(h.host.teleports.last.stayed).toEqual(["raptor (in a fight)"]);
  expect(pos(h, raptor.e).x).toBeLessThan(at.x + 20);
  expect(h.host.tribes.logOf(record(h, ada).team).some((l) => l.text.endsWith("1 went; 1 stayed: raptor (in a fight)."))).toBe(true);
});

function mountedGrayzer() {
  const { h, ada, at } = padCamp({ tribe: "Reds", items: { [PIECE]: 2 } });
  const from = pad(h, ada, at);
  const bob = survivor(h, "bob", { tribe: "Reds", at: { x: at.x + 2, z: at.z - 14 } });
  const to = pad(h, ada, { x: at.x + 60, z: at.z });
  stand(h, ada, from, 0, -7.6);
  // This offset puts the head and both ends of the footprint inside the disc.
  const { e, rec } = tame(h, ada, "grayzer", { at: onPad(h, from, 0, -3.5) });
  ride(h, ada, e);
  h.world.ents.yaw[e] = pilot(h, ada).yaw = 0;
  h.run(600);
  h.host.items.mint(rec, id("piece_foundation_metal"), DECK_COST);
  const fit = () => {
    press(h, ada, BTN_CROUCH);
    const deck = [...h.world.structs.frames.carried].find(f => f.carrier === rec.pid);
    expect(deck?.live).toBe(DECK_COST);
    return deck!;
  };
  return { h, ada, bob, at, e, from, to, fit };
}

test("a fitted Grayzer refuses both pad travel and an immediate transfer", () => {
  const { h, ada, e, from, to, fit } = mountedGrayzer();
  fit();
  expect(goTo(h, ada, from)).toBe(RESULT_OK);
  expect(h.host.teleports.begun).toBe(0);
  expect(ada.log.at(-1)?.text).toMatch(/deck/i);
  expect(h.host.teleports.send1(record(h, ada).pid, device(h, to).id)).toMatch(/deck/i);
  expect(ada.driving).toBe(e);
});

test("a deck fitted during a charge keeps the driver off the lock list", () => {
  const { h, ada, from, fit } = mountedGrayzer();
  takeTeleports(ada);
  expect(goTo(h, ada, from)).toBe(RESULT_OK);
  fit();
  h.run(3400);
  expect(h.host.teleports.cancelled).toBe(1);
  expect(takeTeleports(ada).some(m => m.op === TP_LOCK)).toBe(false);
});

test("a deck fitted after lock cancels the trip before either body moves", () => {
  const { h, ada, at, e, from, fit } = mountedGrayzer();
  takeTeleports(ada);
  expect(goTo(h, ada, from)).toBe(RESULT_OK);
  const go = takeTeleports(ada).find(m => m.op === TP_BEGIN)!.at;
  expect(until(h, () => h.world.tick >= go - 16, 6)).toBe(true);
  const deck = fit(), before = deck.ox;
  h.run(1000);
  expect(h.host.teleports.cancelled).toBe(1);
  expect(h.host.teleports.moved).toBe(0);
  expect(ada.log.some(l => /teleport stopped.*deck/i.test(l.text))).toBe(true);
  expect(pos(h, ada).x).toBeCloseTo(at.x, 0);
  expect(pos(h, e).x).toBe(at.x);
  expect([ada.driving, deck.ox, deck.live]).toEqual([e, before, DECK_COST]);
});

test("a fitted Grayzer and its driver stay together when a tribemate goes", () => {
  const { h, ada, bob, at, e, from, fit } = mountedGrayzer();
  fit();
  stand(h, bob, from, 7, 0);
  expect(goTo(h, bob, from)).toBe(RESULT_OK);
  h.run(4600);
  expect(h.host.teleports.last.went).toBe(1);
  expect(h.host.teleports.last.stayed[0]).toMatch(/deck/i);
  expect(ada.log.some(l => /you stay.*deck/i.test(l.text))).toBe(true);
  expect(pos(h, bob).x).toBeGreaterThan(at.x + 50);
  expect(pos(h, e).x).toBe(at.x);
  expect(ada.driving).toBe(e);
});

test("a Grayzer without a deck still carries its rider through", () => {
  const { h, ada, at, e, from } = mountedGrayzer();
  expect(goTo(h, ada, from)).toBe(RESULT_OK);
  h.run(4600);
  expect(h.host.teleports.last.went).toBe(2);
  expect(pos(h, e).x).toBeGreaterThan(at.x + 50);
  expect(ada.driving).toBe(e);
});
