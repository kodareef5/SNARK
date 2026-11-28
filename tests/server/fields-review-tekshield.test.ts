// Adversarial review of the tek shield module (modules/tekshield.ts): its rules against its own panel.

import { expect, test } from "bun:test";
import tekshield from "../../modules/tekshield.ts";
import type { FieldView } from "../../server/api/fields.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { setDown, useDevice } from "../fixtures/device-kinds.ts";
import { camp, type CampOptions } from "../kit/kit.ts";
import type { Harness } from "../fixtures/net.ts";

const FAST = { TekShieldRequiresPower: false, ShieldPowerUpTimeInSeconds: 0, TekShieldElementPerHourMin: 360, TekShieldElementPerHourMax: 720 } as const;

function shieldCamp(o: CampOptions = {}) {
  return camp({ items: { piece_tek_shield: 3 }, ...o, rules: { ...FAST, ...o.rules }, host: { ...o.host, modules: [tekshield] } });
}

function fieldAt(h: Harness, ref: number): FieldView | null {
  const id = h.host.devices.at(ref)!.id;
  return h.host.fieldEngine.rows().map((i) => h.host.fieldEngine.view(i)!).find((f) => f.device === id) ?? null;
}

const feed = (h: Harness, ref: number, n: number): void => void h.host.items.mint(h.host.fixtures.ensure(ref), h.reg.index.get("core:element")!, n);

test("a broken shield waits out ShieldRespawnDelayInSeconds, its switch flicked or not", () => {
  const { h, ada } = shieldCamp({ rules: { ShieldRespawnDelayInSeconds: 3600 } });
  const ref = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  feed(h, ref, 3);
  h.run(11000);
  h.host.fieldEngine.breakRow(fieldAt(h, ref)!.id, 0);
  h.run(500);
  expect(fieldAt(h, ref)!.state).toBe("down");
  // Fed again, its switch off and on.
  feed(h, ref, 3);
  expect(useDevice(h, ada, ref, 1)).toBe(RESULT_OK);
  h.run(300);
  expect(useDevice(h, ada, ref, 1)).toBe(RESULT_OK);
  h.run(15000);
  expect(fieldAt(h, ref)?.state).not.toBe("up");
});
