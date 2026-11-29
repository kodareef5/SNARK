// Adversarial review of fields: air freight (server/air-support.ts) is flown in by an autopilot and set down within 24 m
// of the semi that called it, and neither the carrier's flight nor the mark asks the shells.

import { expect, test } from "bun:test";
import { AIR_ACTION } from "../../shared/sim/air-support.ts";
import { airYard } from "../../tools/urban/air-yard.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import { ScreenHarness, screen, tap, type Screen } from "../kit/screen.ts";
import type { AirRadio } from "../../client/core/ui/air-support.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";

function click(view: Screen, label: string): void {
  const f = view.app.ui.frame;
  const button = f.nodes.slice(0, f.count).find((n) => n.interactive && n.text === label);
  if (!button) throw new Error(`Missing ${label}`);
  view.app.pointer(0, button.key, button.x + button.w / 2, button.y + button.h / 2, 0);
}

test("a ground drop marked inside a stranger's shell is not set down in it", () => {
  const mod = fieldsModule();
  const h = new ScreenHarness({}, 19, 20, { dev: true, map: Uint8Array.from(airYard()), clips: NO_CLIPS, rigs: [], modules: [mod.def] });
  h.host.setSetting("AirSupportOrderRequired", "False");
  try {
    const s = h.open("raider");
    const view = screen(h, s);
    h.run(1000);
    tap(h, view, "KeyE");
    h.run(1600);
    const semi = [...h.host.records.byPid.values()].find((r) => h.reg.ids[r.kind] === "core:semi")!;
    const e = h.host.records.entOf.get(semi.pid)!;
    expect(s.driving).toBe(e);
    tap(h, view, "KeyJ");
    click(view, "Mark ground drop");
    h.run(100);
    const mark = { ...view.app.ui.screen<AirRadio>("air").spot };
    const ents = h.world.ents;
    const cab = { x: ents.x[e]!, z: ents.z[e]! };
    // The mark 22 m from the cab, the way the radio first put it, in a stranger's dome of 8 m that the semi is well out of.
    const R = 8;
    const away = Math.hypot(mark.x - cab.x, mark.z - cab.z);
    const spot = { x: cab.x + ((mark.x - cab.x) / away) * 22, z: cab.z + ((mark.z - cab.z) / away) * 22, yaw: mark.yaw };
    const y = h.world.hf.heightAt(spot.x, spot.z);
    expect(typeof mod.heard.m!.fields.raise(strangerShell(spot.x, y, spot.z, R))).toBe("number");
    h.run(500);
    s.airCommand(AIR_ACTION.ground, 0, 0, spot);
    h.run(500);
    expect(s.airSupport.order).toBeGreaterThan(0);
    for (let i = 0; i < 120 && !s.airSupport.pods.length; i++) h.run(400);
    const rack = s.airSupport.pods[0];
    expect(rack === undefined || Math.hypot(rack.x - spot.x, rack.z - spot.z) > R).toBe(true);
  } finally {
    h.host.shutdown();
  }
});
