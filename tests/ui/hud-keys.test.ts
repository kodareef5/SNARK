import { expect, test } from "bun:test";
import { KEY_EE_STOP, KEY_EE_FRAME } from "../../client/core/hud/ee-late.ts";
import { KEY_MINIMAP } from "../../client/core/hud/minimap.ts";
import { HUD_WIDGETS } from "../../client/core/hud/widgets.ts";
import { KEY_EE } from "../../client/core/led-load.ts";
import { WIDGET_OWNER, baseKey } from "../../client/core/ui/nodes.ts";
import { Ui } from "../../client/core/ui/ui.ts";
import { clashes, drawer, walkHudStates } from "../fixtures/hud-states.ts";

const inside = (bands: readonly { from: number; count: number }[], key: number): boolean =>
  bands.some((b) => key >= b.from && key < b.from + b.count);

test("No two widgets, and no widget and screen, have key bands that meet", () => {
  const all = [
    ...HUD_WIDGETS.flatMap((w) => w.bands.map((b) => ({ ...b, name: "widget " + w.name }))),
    ...new Ui().screens.flatMap((s) => s.bands.map((b) => ({ ...b, name: "screen " + s.name }))),
  ].sort((a, b) => a.from - b.from);
  for (let i = 1; i < all.length; i++) {
    expect(all[i]!.from, `${all[i]!.name} meets ${all[i - 1]!.name}`).toBeGreaterThanOrEqual(all[i - 1]!.from + all[i - 1]!.count);
  }
});

test("Every HUD state draws each key once, and each widget inside its bands", () => {
  const problems: string[] = [];
  let states = 0, led = 0;
  walkHudStates((app, state) => {
    states++;
    const nodes = app.ui.frame.nodes.slice(0, app.ui.frame.count);
    // His border keeps to its budget even when the view changes shape.
    const border = nodes.filter((n) => n.key >= KEY_EE_FRAME && n.key < KEY_EE_STOP).length;
    if (state.startsWith("led")) {
      led++;
      if (!border || border > (state.endsWith("by touch") ? 7 : 16)) problems.push(`${state}: the border is ${border} nodes`);
      // The chip's words are on the canvas and clear of the minimap beside them.
      const chip = app.ui.frame.find(KEY_EE), map = app.ui.frame.find(KEY_MINIMAP);
      if (!chip || chip.x < 0 || chip.x + chip.w > app.ui.frame.width) problems.push(`${state}: the chip is off the canvas`);
      else if (map && chip.y < map.y + map.h && chip.x + chip.w > map.x) problems.push(`${state}: the chip is over the minimap`);
      if (!app.ui.frame.find(KEY_EE_STOP)?.interactive) problems.push(`${state}: the chip's button`);
    } else if (border > 0) problems.push(`${state}: a border of ${border} nodes with nobody led`);
    for (const c of clashes(app, nodes)) problems.push(`${state}: ${c}`);
    for (const n of nodes) {
      if (n.owner > WIDGET_OWNER) continue;
      const w = HUD_WIDGETS[WIDGET_OWNER - n.owner]!;
      if (!inside(w.bands, baseKey(n.key))) problems.push(`${state}: ${drawer(app, n)} drew ${n.key} outside its bands`);
    }
  });
  expect(states).toBeGreaterThan(20);
  expect(led).toBeGreaterThan(2);
  expect([...new Set(problems)]).toEqual([]);
});
