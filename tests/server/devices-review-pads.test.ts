// Cross review of the device features: pads against shields. Meant to fail on the code under review.

import { expect, test } from "bun:test";
import tekshield from "../../modules/tekshield.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { setDown, useDevice } from "../fixtures/device-kinds.ts";
import { PIECE, goTo, onPad, pad, padCamp, stand } from "../fixtures/teleport.ts";
import { id, pos, put, survivor } from "../kit/kit.ts";

const SHIELD = { TekShieldRequiresPower: false, ShieldPowerUpTimeInSeconds: 0, TekShieldResizeMetresPerSecond: 0 } as const;

/** Ada's pads Home and Away 60 m apart; bob, of another tribe, raises a 30 m dome whose generator stands 16 m north of Away. */
function covered() {
  const c = padCamp({ tribe: "Reds", items: { [PIECE]: 2 }, rules: SHIELD, host: { modules: [tekshield] } });
  const { h, ada, at } = c;
  const home = pad(h, ada, at);
  const away = pad(h, ada, { x: at.x + 60, z: at.z });
  const mid = onPad(h, away);
  const bob = survivor(h, "bob", { at: { x: mid.x, z: mid.z + 30 }, tribe: "Blues", items: { piece_tek_shield: 1 } });
  put(h, bob, { x: mid.x, z: mid.z + 14.5 });
  const gen = setDown(h, bob, "core:piece_tek_shield", 0, 1.5);
  h.host.items.mint(h.host.fixtures.ensure(gen), id("core:element"), 5);
  h.run(11000);
  expect(useDevice(h, bob, gen, 2, 300)).toBe(RESULT_OK);
  h.run(1000);
  const f = h.host.fieldEngine.rows().map((i) => h.host.fieldEngine.view(i)!)[0]!;
  expect([f.state, f.now]).toEqual(["up", 30]);
  put(h, bob, { x: mid.x, z: mid.z + 60 });
  return { ...c, home, away, mid };
}

test("a teleport to a pad under a stranger's dome is refused at the begin, not after the charge", () => {
  const { h, ada, home } = covered();
  stand(h, ada, home);
  const code = goTo(h, ada, home);
  h.run(5000);
  expect(ada.log.map((l) => l.text)).not.toContain("The teleport stopped: the far pad has no room for you.");
  expect([code === RESULT_OK, h.host.teleports.begun]).toEqual([false, 0]);
  expect(pos(h, ada).x).toBeLessThan(onPad(h, home).x + 20);
});
