// A tek shield against another tribe's teleporter pad: it may stand near one, but never grow to cover its kept-clear
// cylinder whole, so a stranger cannot cap a pad.

import { expect, test } from "bun:test";
import tekshield from "../../modules/tekshield.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { setDown, useDevice } from "../fixtures/device-kinds.ts";
import { PIECE, onPad, pad, padCamp } from "../fixtures/teleport.ts";
import { id, put, survivor } from "../kit/kit.ts";

test("a stranger's shield is refused growing over a pad's cylinder, and may stand short of it", () => {
  const c = padCamp({ tribe: "Reds", items: { [PIECE]: 1 }, rules: { TekShieldRequiresPower: false, ShieldPowerUpTimeInSeconds: 0, TekShieldResizeMetresPerSecond: 0 }, host: { modules: [tekshield] } });
  const { h, ada, at } = c;
  const mid = onPad(h, pad(h, ada, { x: at.x + 40, z: at.z }));
  const bob = survivor(h, "bob", { at: { x: mid.x, z: mid.z + 30 }, tribe: "Blues", items: { piece_tek_shield: 1 } });
  // The generator 15 m south of the pad's middle, a metre and a half off its bevel.
  put(h, bob, { x: mid.x, z: mid.z - 17 });
  const gen = setDown(h, bob, "core:piece_tek_shield", 0, 2);
  h.host.items.mint(h.host.fixtures.ensure(gen), id("core:element"), 5);
  h.run(11000);
  const radius = (): number => h.host.fieldEngine.rows().map((i) => h.host.fieldEngine.view(i)!)[0]!.now;
  expect(radius()).toBe(6);
  // 30 m would hold the whole 12 m pad and its 12 m of air; 24 m would not.
  expect(useDevice(h, bob, gen, 2, 300)).toBe(RESULT_OK);
  h.run(1000);
  expect(radius()).toBe(6);
  expect(bob.log.map((l) => l.text)).toContain("Its field would cover another tribe's teleporter pad.");
  expect(useDevice(h, bob, gen, 2, 240)).toBe(RESULT_OK);
  h.run(1000);
  expect(radius()).toBe(24);
});
