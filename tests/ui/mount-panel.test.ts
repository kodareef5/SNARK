// A turret's panel (client/core/ui/device-panel.ts) shows its state, its magazine, what it stores and its power, as the
// server tells the one who opened it (OWN_MOUNT). The camp needs no power, so its turret counts as powered.

import { expect, test } from "bun:test";
import "../../client/core/device-panel-late.ts";
import { rangeGuide, toggleRange } from "../../client/core/range-guide.ts";
import { openMount } from "../../client/core/mounts-told.ts";
import { DevicePanel, KEY_DEVICE_MOUNT, KEY_DEVICE_RANGE, mountLine } from "../../client/core/ui/device-panel.ts";
import { UiFrame } from "../../client/core/ui/nodes.ts";
import type { ScreenCtx } from "../../client/core/ui/screen.ts";
import { setDown, useDevice } from "../fixtures/device-kinds.ts";
import { CMD_CLOSE, CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { NO_PIN, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { send } from "../kit/kit.ts";
import { turret, turretCamp } from "../fixtures/turrets.ts";

test("an open turret's panel shows its state, its rounds loaded and stored, and its power", () => {
  const { h, ada } = turretCamp({ tribe: "Reds" });
  const t = turret(h, ada, 0, 3, 150);
  expect(openMount(ada)).toBeNull();
  expect(useDevice(h, ada, t.ref, 0)).toBe(0);
  h.run(500);
  const own = openMount(ada)!;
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

test("a turret guide follows its private range and server tuning without power", () => {
  const { h, ada } = turretCamp({ tribe: "Reds", rules: { TurretsRequirePower: true, TurretRangeMultiplier: .5 } });
  try {
    const { ref } = turret(h, ada, 0, 3, 0);
    toggleRange(ada, ref);
    expect(rangeGuide(ada)).toBeUndefined();
    expect(useDevice(h, ada, ref, 0)).toBe(RESULT_OK);
    h.run(500);
    expect(openMount(ada)?.powered).toBe(false);
    const ui = new DevicePanel(), f = new UiFrame();
    const ctx = { session: ada, inputDevice: 2, focus: 0 } as unknown as ScreenCtx;
    const build = () => {
      ui.absorb(ctx);
      f.begin(390 / 844);
      ui.build(f, ctx);
      return f.find(KEY_DEVICE_RANGE)?.text;
    };
    expect(build()).toBe("Show range · 26.5 m");
    expect(ui.click(KEY_DEVICE_RANGE, ctx)).toBe(true);
    expect(rangeGuide(ada)?.radius).toBe(26.5);
    expect(useDevice(h, ada, ref, 1, 2)).toBe(RESULT_OK);
    h.run(500);
    expect(build()).toBe("Hide range · 40.5 m");
    expect(rangeGuide(ada)?.radius).toBe(40.5);
    ui.close(ctx);
    expect(h.host.setSetting("TurretRangeMultiplier", "1.5")).toBe("");
    h.run(400);
    expect(rangeGuide(ada)?.radius).toBe(121.5);
    ada.world!.structs.chunks[ref >>> 16]!.conceal(ref & 65535);
    expect(rangeGuide(ada)).toBeUndefined();
  } finally { h.host.shutdown(); }
});

test("an idle generator previews its configured radius until the owner leaves", () => {
  const { h, ada } = turretCamp({ tribe: "Reds", items: { piece_tek_generator: 1 }, rules: { TekGeneratorRange: 47.5 } });
  try {
    const ref = setDown(h, ada, "core:piece_tek_generator", 0, 3);
    toggleRange(ada, ref);
    expect(rangeGuide(ada)).toBeUndefined();
    expect(send(h, ada, CMD_STRUCT, w => (w.u32(ref), w.u8(STRUCT_USE), w.u16(NO_PIN)))).toBe(RESULT_OK);
    h.run(250);
    toggleRange(ada, ref);
    expect(rangeGuide(ada)?.radius).toBe(47.5);
    expect(send(h, ada, CMD_CLOSE)).toBe(RESULT_OK);
    expect(h.host.setSetting("TekGeneratorRange", "28")).toBe("");
    h.run(250);
    expect(rangeGuide(ada)?.radius).toBe(28);
    ada.own.x += 80;
    expect(rangeGuide(ada)).toBeUndefined();
    ada.own.x -= 80;
    expect(rangeGuide(ada)).toBeUndefined();
  } finally { h.host.shutdown(); }
});
