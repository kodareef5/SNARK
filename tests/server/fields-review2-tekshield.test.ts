// Adversarial review of the tek shield module, round two (modules/tekshield.ts): the overlap a placement and a resize
// refuse is looked for among the fields standing now, and a shield switched off has none.

import { expect, test } from "bun:test";
import tekshield from "../../modules/tekshield.ts";
import type { FieldView } from "../../server/api/fields.ts";
import { setDown, useDevice } from "../fixtures/device-kinds.ts";
import { camp, put, survivor } from "../kit/kit.ts";
import type { Harness } from "../fixtures/net.ts";

const FAST = { TekShieldRequiresPower: false, ShieldPowerUpTimeInSeconds: 0, TekShieldResizeMetresPerSecond: 0, TekShieldElementPerHourMin: 360, TekShieldElementPerHourMax: 720 } as const;

function fieldAt(h: Harness, ref: number): FieldView | null {
  const id = h.host.devices.at(ref)!.id;
  return h.host.fieldEngine.rows().map((i) => h.host.fieldEngine.view(i)!).find((f) => f.device === id) ?? null;
}

const feed = (h: Harness, ref: number, n: number): void => void h.host.items.mint(h.host.fixtures.ensure(ref), h.reg.index.get("core:element")!, n);

test("a shield switched back on does not rise over a dome grown while it was off", () => {
  const { h, ada, at } = camp({ items: { piece_tek_shield: 1 }, rules: FAST, host: { modules: [tekshield] } });
  const mine = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, mine, 5);
  // Bob, of another tribe, sets his 32 m off, both at the smallest dome.
  const bob = survivor(h, "bob", { items: { piece_tek_shield: 1 }, at: { x: at.x + 32, z: at.z } });
  const his = setDown(h, bob, "core:piece_tek_shield", 0, 4);
  feed(h, his, 5);
  h.run(11000);
  expect([fieldAt(h, mine)?.state, fieldAt(h, his)?.state]).toEqual(["up", "up"]);
  // He switches his off; she grows hers to 30 m, which his dome would overlap; he switches his on.
  useDevice(h, bob, his, 1);
  h.run(500);
  put(h, ada, { x: at.x - 3, z: at.z });
  useDevice(h, ada, mine, 2, 300);
  h.run(500);
  put(h, bob, { x: at.x + 34, z: at.z });
  useDevice(h, bob, his, 1);
  h.run(11000);
  const a = fieldAt(h, mine), b = fieldAt(h, his);
  const both = a !== null && b !== null && a.state === "up" && b.state === "up";
  const apart = a && b ? Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) : Infinity;
  expect(both && apart < a!.radius + b!.radius).toBe(false);
});
