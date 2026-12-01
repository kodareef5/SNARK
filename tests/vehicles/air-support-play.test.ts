import { expect, test } from "bun:test";
import * as touchLayout from "../../client/core/ui/touch.ts";
import { KEY_TOUCH_BUTTON, T_SHIFT } from "../../client/core/touch.ts";
import { AIR_PHASE } from "../../shared/sim/air-support.ts";
import { airYard } from "../../tools/urban/air-yard.ts";
import { NO_CLIPS } from "../../shared/anim/clip.ts";
import type { Screen } from "../kit/screen.ts";
import { ScreenHarness, screen, tap } from "../kit/screen.ts";
import type { AirRadio } from "../../client/core/ui/air-support.ts";

function click(view: Screen, label: string): void {
  const f = view.app.ui.frame;
  const button = f.nodes.slice(0, f.count).find(n => n.interactive && n.text === label);
  if (!button) throw new Error(`Missing ${label}. Screen shows ${f.nodes.slice(0, f.count).map(n => n.text).filter(Boolean).join(" / ")}`);
  view.app.pointer(0, button.key, button.x + button.w / 2, button.y + button.h / 2, 0);
}

test("the cab calls a trailer and launches its fourth bay through the radio", () => {
  const h = new ScreenHarness({}, 19, 20, { dev: true, map: Uint8Array.from(airYard()), clips: NO_CLIPS, rigs: [] });
  h.host.setSetting("AirSupportOrderRequired", "False");
  try {
    const s = h.open("freight-driver");
    const view = screen(h, s);
    h.run(1000);
    const semi = [...h.host.records.byPid.values()].find(r => h.reg.ids[r.kind] === "core:semi")!;
    const e = h.host.records.entOf.get(semi.pid)!;
    tap(h, view, "KeyE");
    h.run(1600);
    expect(s.driving).toBe(e);
    tap(h, view, "KeyJ");
    expect(view.app.ui.screen<AirRadio>("air").open).toBe(true);
    click(view, "Request trailer");
    h.run(400);
    expect(s.airSupport.order).toBeGreaterThan(0);
    const seen = new Set<number>();
    for (let i = 0; i < 120 && !s.airSupport.pod; i++) {
      h.run(400, () => { for (const c of s.airSupport.carriers) seen.add(c.phase); });
    }
    expect(seen.has(AIR_PHASE.lower)).toBe(true);
    const pod = s.airSupport.pods.find(p => p.id === s.airSupport.pod);
    expect(pod?.hitched).toBe(true);
    tap(h, view, "KeyJ");
    click(view, "Open rack");
    h.run(3000);
    expect(s.airSupport.pods.find(p => p.id === pod!.id)?.open).toBe(1);
    tap(h, view, "Digit4");
    click(view, "Launch bay 4");
    h.run(300);
    expect(s.airSupport.flight).toBeGreaterThan(0);
    expect(s.airCamera.id).toBe(s.airSupport.flight);
    const feed = view.app.ui.frame;
    const captions = feed.nodes.slice(0, feed.count).map(n => n.text);
    expect([captions.some(t => t.startsWith("BAY 4 · SRV-")), captions.includes("REC")]).toEqual([true, true]);
    expect(captions.some(t => t.includes("exit vehicle") || t.includes("Unmute sound"))).toBe(false);
    expect(s.driving).toBe(e);
    expect(s.airSupport.pods.find(p => p.id === pod!.id)!.slots).toBe(0b110111);
    view.app.ui.layer = touchLayout;
    view.app.ui.inputDevice = 2;
    h.run(100);
    const boost = feed.find(KEY_TOUCH_BUTTON + T_SHIFT)!;
    expect(boost.label).toBe("Boost");
    view.app.pointer(0, boost.key, boost.x, boost.y, 0, 1);
    h.run(100);
    view.app.pointer(1, boost.key, boost.x, boost.y, 0, 1);
    expect(view.app.touch.shifted).toBe(true);
    expect(feed.nodes.slice(0, feed.count).some(n => n.text === "Fire payload" && n.interactive)).toBe(true);
    view.app.ui.inputDevice = 0;

    tap(h, view, "KeyE");
    expect(s.airSupport.flight).toBe(0);
    expect(s.airCamera.id).toBe(0);
    expect(s.driving).toBe(e);
  } finally { h.host.shutdown(); }
});

test("the cab radio rotates and places a ground pod from the yard spawn", () => {
  const h = new ScreenHarness({}, 19, 20, { dev: true, map: Uint8Array.from(airYard()), clips: NO_CLIPS, rigs: [] });
  h.host.setSetting("AirSupportOrderRequired", "False");
  try {
    const s = h.open("ground-freight-driver");
    const view = screen(h, s);
    h.run(1000);
    tap(h, view, "KeyE");
    h.run(1600);
    tap(h, view, "KeyJ");
    tap(h, view, "Tab");
    expect(view.app.ui.console.open).toBe(false);
    // Tab goes into the radio, to its first button: it has no Close, as a panel closes on a tap outside it.
    expect(view.app.ui.frame.find(view.app.ui.menuFocus)?.text).toBe("Request trailer");
    click(view, "Mark ground drop");
    h.run(100);
    const start = { ...view.app.ui.screen<AirRadio>("air").spot };
    tap(h, view, "KeyQ");
    expect(view.app.ui.screen<AirRadio>("air").marking).toBe(true);
    expect(view.app.ui.screen<AirRadio>("air").spot.yaw).not.toBe(start.yaw);
    tap(h, view, "KeyE");
    expect(s.airSupport.order).toBeGreaterThan(0);
    for (let i = 0; i < 120 && !s.airSupport.pods.length; i++) h.run(400);
    const rack = s.airSupport.pods[0];
    expect(rack?.hitched).toBe(false);
    // It settles on its legs and springs within a hand's width of the mark.
    expect(Math.hypot(rack!.x - start.x, rack!.z - start.z)).toBeLessThan(.3);
  } finally { h.host.shutdown(); }
});
