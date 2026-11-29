// Adversarial review of fields, round two: a survivor who joins a tribe brings what it built (server/tribes.ts accept),
// and its tek shield's device is the tribe's (server/devices.ts merged), but the field keeps the team it was raised for.

import { expect, test } from "bun:test";
import tekshield from "../../modules/tekshield.ts";
import type { FieldView } from "../../server/api/fields.ts";
import { setDown } from "../fixtures/device-kinds.ts";
import { camp, pos, put, record, survivor, walk } from "../kit/kit.ts";
import type { Harness } from "../fixtures/net.ts";

const FAST = { TekShieldRequiresPower: false, ShieldPowerUpTimeInSeconds: 0, TekShieldElementPerHourMin: 360, TekShieldElementPerHourMax: 720 } as const;

function fieldAt(h: Harness, ref: number): FieldView | null {
  const id = h.host.devices.at(ref)!.id;
  return h.host.fieldEngine.rows().map((i) => h.host.fieldEngine.view(i)!).find((f) => f.device === id) ?? null;
}

test("a survivor who joins a tribe walks into the shield she brought to it", () => {
  const { h, ada, at } = camp({ items: { piece_tek_shield: 1 }, rules: FAST, host: { modules: [tekshield] } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  h.host.items.mint(h.host.fixtures.ensure(ref), h.reg.index.get("core:element")!, 5);
  h.run(11000);
  const f = fieldAt(h, ref)!;
  expect(f.state).toBe("up");
  // Bob founds Reef and takes her in, out of her dome's reach.
  put(h, ada, { x: at.x, z: at.z - 20 });
  const bob = survivor(h, "bob", { tribe: "Reef", at: { x: at.x + 1, z: at.z - 20 } });
  h.say(bob, "tribe invite ada");
  h.say(ada, "tribe accept");
  h.run(500);
  expect(record(h, ada).team).toBe(record(h, bob).team);
  expect(h.host.devices.at(ref)!.team).toBe(record(h, ada).team);
  // She walks home, to her generator's side.
  walk(h, ada, { x: f.x, z: f.z - 1.5 }, 15);
  const p = pos(h, ada);
  expect(Math.hypot(p.x - f.x, p.z - f.z)).toBeLessThan(f.radius);
});
