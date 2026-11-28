// What stays behind is told: at the lock the cap and every refusal are applied, the count the travellers see is set to
// what goes, the starter hears which bodies stay and why, and the tribe log names them.

import { expect, test } from "bun:test";
import { takeTeleports } from "../../client/core/teleport/told.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { TP_BEGIN, TP_LOCK } from "../../shared/net/teleport.ts";
import { goTo, onPad, pad, padCamp, stand } from "../fixtures/teleport.ts";
import { look, pos, press, record, survivor, tame, until } from "../kit/kit.ts";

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
