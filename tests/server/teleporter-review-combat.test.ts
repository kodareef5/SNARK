// Adversarial review of the teleporter: harm during the charge to what goes with the starter. Meant to fail on the code
// under review.

import { expect, test } from "bun:test";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { goTo, onPad, pad, padCamp, stand } from "../fixtures/teleport.ts";
import { look, pos, press, ride, survivor, tame, until } from "../kit/kit.ts";

test("a mount bitten by another tribe during the charge stops its rider's teleport", () => {
  const { h, ada, at } = padCamp({ tribe: "Reds" });
  const a = pad(h, ada, at);
  pad(h, ada, { x: at.x + 60, z: at.z });
  stand(h, ada, a, 0, -6);
  const raptor = tame(h, ada, "raptor", { at: onPad(h, a, 0, -3), saddled: true });
  ride(h, ada, raptor.e);
  const bob = survivor(h, "bob", { tribe: "Blues" });
  const r = pos(h, raptor.e);
  stand(h, bob, a, r.x - at.x + 1.6, r.z - at.z);
  const rpid = h.world.ents.pid[raptor.e]!;
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  expect(h.host.teleports.size).toBe(1);
  look(h, bob, raptor.e);
  // Bob lands blows on the raptor in the first two seconds of the four-second charge.
  const hit = until(h, () => (press(h, bob, BTN_PRIMARY), h.host.fought.ago(rpid) < 60), 2);
  expect(hit).toBe(true);
  h.run(4000);
  expect([h.host.teleports.moved, pos(h, raptor.e).x < at.x + 20]).toEqual([0, true]);
});
