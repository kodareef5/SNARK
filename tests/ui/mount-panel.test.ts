// A turret's panel (client/core/ui/device-panel.ts) shows its state, its magazine, what it stores and its power, as the
// server tells the one who opened it (OWN_MOUNT). The camp needs no power, so its turret counts as powered.

import { expect, test } from "bun:test";
import "../../client/core/device-panel-late.ts";
import { mountsTold } from "../../client/core/mounts-load.ts";
import { DevicePanel, KEY_DEVICE_MOUNT, mountLine } from "../../client/core/ui/device-panel.ts";
import { UiFrame } from "../../client/core/ui/nodes.ts";
import type { ScreenCtx } from "../../client/core/ui/screen.ts";
import { useDevice } from "../fixtures/device-kinds.ts";
import { turret, turretCamp } from "../fixtures/turrets.ts";

test("an open turret's panel shows its state, its rounds loaded and stored, and its power", () => {
  const { h, ada } = turretCamp({ tribe: "Reds" });
  const t = turret(h, ada, 0, 3, 150);
  expect(mountsTold(ada).own).toBeNull();
  expect(useDevice(h, ada, t.ref, 0)).toBe(0);
  h.run(500);
  const own = mountsTold(ada).own!;
  expect([own.ref, own.state, own.magazine + own.stored, own.powered]).toEqual([t.ref, 0, 150, true]);
  const panel = new DevicePanel(), ctx = { session: ada, inputDevice: 0, focus: 0 } as unknown as ScreenCtx;
  expect(panel.absorb(ctx)).toBe(true);
  const f = new UiFrame();
  f.begin(16 / 9);
  panel.build(f, ctx);
  expect(f.find(KEY_DEVICE_MOUNT)?.text).toBe(mountLine(own));
  expect(mountLine(own)).toMatch(/^Idle · \d+ loaded · \d+ stored · powered$/);
});

test("a turret's line names its state and what holds it", () => {
  expect(mountLine({ state: 2, magazine: 37, stored: 200, powered: false, limited: false })).toBe("Firing · 37 loaded · 200 stored · no power");
  expect(mountLine({ state: 3, magazine: 0, stored: 0, powered: true, limited: true })).toBe("Empty · 0 loaded · 0 stored · held by the turret limit");
});
