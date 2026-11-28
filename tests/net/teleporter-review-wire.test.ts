// Adversarial review of the teleporter on the wire: the cut a lock sets for bodies that then did not move. Meant to fail on
// the code under review.

import { expect, test } from "bun:test";
import { takeTeleports } from "../../client/core/teleport/told.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { TP_BEGIN, TP_CANCEL, TP_LOCK } from "../../shared/net/teleport.ts";
import { goTo, onPad, pad, padCamp, stand } from "../fixtures/teleport.ts";
import { pos, tame, until } from "../kit/kit.ts";

test("a teleport called off after its lock leaves no cut on the bodies that stayed", () => {
  const { h, ada, at } = padCamp();
  const a = pad(h, ada, at);
  pad(h, ada, { x: at.x + 60, z: at.z });
  stand(h, ada, a, 0, -6);
  const dodo = tame(h, ada, "dodo", { at: onPad(h, a, 3, 0) });
  takeTeleports(ada);
  expect(goTo(h, ada, a)).toBe(RESULT_OK);
  const begin = takeTeleports(ada).find((m) => m.op === TP_BEGIN)!;
  // Past the lock, and she steps off: nobody goes.
  expect(until(h, () => h.world.tick >= begin.at - 10, 10)).toBe(true);
  h.say(ada, `tp ${at.x} ${at.z - 20}`);
  h.run(1000);
  const told = takeTeleports(ada);
  expect([told.some((m) => m.op === TP_LOCK), told.some((m) => m.op === TP_CANCEL), h.host.teleports.moved]).toEqual([true, true, 0]);
  expect(pos(h, dodo.e).x).toBeLessThan(at.x + 10);
  expect([ada.cuts.has(dodo.e), ada.cuts.has(h.ent(ada))]).toEqual([false, false]);
});
