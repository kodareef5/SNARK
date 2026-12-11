// The settings page's Input tab, as a part of the page (screen.ts ScreenPart): its rows drawn with its own keys, and its
// slider and buttons answered by those keys alone.

import { SETTING_ROWS } from "../settings.ts";
import { panelButton, panelWords } from "./panel-layout.ts";
import { slider } from "./slider.ts";
import type { PartBox, PartKeys, ScreenCtx, ScreenPart } from "./screen.ts";
import { adjustRow, drawRows, pressRow, slideRow, type RowKeys } from "./settings-rows.ts";
import { fitText, type UiFrame } from "./nodes.ts";
import { S_MENU_NOTE } from "./style.ts";

/** Its rows of SETTING_ROWS: mouse settings, view kick, thrown-ball aiming and the talk key. */
const DESKTOP_ROWS = [1, 22, 25, 27, 28, 29, 4];
export const INPUT_ROWS: readonly number[] = [30, 31, ...DESKTOP_ROWS];
const TOUCH_ROWS = DESKTOP_ROWS.filter(i => i !== 27);
/** Its own keys: four for each row by its index in SETTING_ROWS, then a slider for each from SLIDERS, its note, and a toggle's underline for each. */
const SLIDERS = 200;
const NOTE = 300;
const UNDERLINES = 400;

const keysOf = (k: PartKeys): RowKeys => ({ row: (i) => k.key(i * 4), slider: (i) => k.key(SLIDERS + i), underline: (i) => k.key(UNDERLINES + i) });

export const INPUT_SETTINGS: ScreenPart = {
  name: "input",
  label: "Input",
  build(f: UiFrame, at: PartBox, k: PartKeys, c: ScreenCtx): void {
    const touch = c.inputDevice === 2 || c.settings.touchFirst, keys = keysOf(k);
    const s = c.settings, rows = touch ? TOUCH_ROWS : DESKTOP_ROWS;
    let y = at.y;
    if (touch) {
      const u = 1 / f.unit, { x, w } = at, gap = 6*u, half = (w-gap)/2;
      panelWords(f, keys.row(30), x, y, w, "Movement pad");
      y += 26*u;
      panelButton(f, keys.row(30)+2, x, y, half, 44*u, "Fixed", true, !s.floatingPad).panelClass += " panel-toggle";
      panelButton(f, keys.row(30)+3, x+half+gap, y, half, 44*u, "Floating", true, s.floatingPad).panelClass += " panel-toggle";
      y += 56*u;
      const travel = SETTING_ROWS[31]!, r = travel.range!;
      panelWords(f, keys.row(31), x, y, w, "Full speed after " + travel.value(s));
      y += 24*u;
      slider(f, keys.slider(31), x, y, w-100*u, 44*u, (s.padTravel-r.min)/(r.max-r.min), r.step/(r.max-r.min), travel.label, travel.value(s));
      for (const [i, symbol] of ["−", "+"].entries()) {
        const button = panelButton(f, keys.row(31)+2+i, x+w-(94-50*i)*u, y, 44*u, 44*u, symbol);
        button.label = (i ? "Increase " : "Decrease ") + travel.label;
      }
      y += 60*u;
    }
    drawRows(f, s, rows, { ...at, y }, 0, rows.length, c.focus, keys, touch);
    if (!touch) f.text(k.key(NOTE), at.x, y + rows.length * 52 + 6, at.w, S_MENU_NOTE, fitText("Select and drag a slider. Arrow keys make precise adjustments.", at.w, S_MENU_NOTE));
  },
  pointer(kind: number, local: number, _x: number, _y: number, button: number, c: ScreenCtx): boolean {
    return kind === 0 && button === 0 && local < SLIDERS && pressRow(local, c.settings, c.hear);
  },
  value(local: number, value: number, c: ScreenCtx): boolean {
    return local >= SLIDERS && local < NOTE && slideRow(local - SLIDERS, value, c.settings);
  },
  adjust(local: number, by: number, end: boolean, c: ScreenCtx): boolean | undefined {
    if (local >= SLIDERS && local < NOTE) return undefined;
    return !end && adjustRow(local, by, c.settings, c.hear);
  },
};
