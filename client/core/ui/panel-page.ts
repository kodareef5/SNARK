import { HOTBAR_SLOTS } from "../../../shared/sim/items.ts";
import { hotbarTop } from "../hud/layout.ts";
import { KEY_HOTBAR } from "../hud/hotbar.ts";
import type { UiFrame } from "./nodes.ts";

/** Space below the last row to keep it twelve CSS pixels above the live belt. */
export function panelClearance(f: UiFrame, touch: boolean): number {
  let top = hotbarTop(f, HOTBAR_SLOTS);
  if (touch) {
    top = Infinity;
    for (let i = 0; i < HOTBAR_SLOTS; i++) {
      const art = f.find(KEY_HOTBAR + i * 3 + 1);
      if (art) top = Math.min(top, art.y);
    }
    if (!Number.isFinite(top)) top = f.height - f.bottom - 31 / f.unit;
  }
  return f.height - top + 12 / f.unit;
}
