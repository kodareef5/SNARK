// The uplink's signal mark beside the minimap, shown while the tribe has a linked dish or an ally's reaches the survivor:
// four bars in range, dimmed and crossed out of it.

import { UPLINK_LINKED } from "../../../shared/net/uplink.ts";
import { uplinkOf } from "../uplink.ts";
import { K_PANEL } from "../ui/nodes.ts";
import { S_HUD_KEY, S_OXYGEN } from "../ui/style.ts";
import { band, type HudWidget } from "./widget.ts";

export const KEY_SIGNAL = 9600;
const BARS = 4;
/** A bar's width and the step between bars, and the tallest bar. */
const BAR_W = 3, BAR_STEP = 5, BAR_H = 13;

export interface SignalModel {
  /** The mark shows; and with it, whether the survivor has signal. */
  linkShown: boolean;
  linkSignal: boolean;
}

export const SIGNAL: HudWidget<SignalModel> = {
  name: "signal",
  bands: [band(KEY_SIGNAL, BARS + 1)],
  make: () => ({ linkShown: false, linkSignal: false }),
  fill(m, c) {
    const u = uplinkOf(c.session);
    let linked = u.signal;
    for (let i = 0; i < u.dishes.length && !linked; i++) linked = u.dishes[i]!.state === UPLINK_LINKED;
    m.linkShown = linked && c.frame?.alive !== false;
    m.linkSignal = u.signal;
  },
  build(f, m, at) {
    if (!m.linkShown) return;
    const w = BARS * BAR_STEP;
    const x = at.options.minimap ? at.mapX - w - 8 : at.right - w;
    const y = at.options.minimap ? at.mapY + 2 : at.top;
    for (let k = 0; k < BARS; k++) {
      const h = Math.round((BAR_H * (k + 1)) / BARS);
      f.add(KEY_SIGNAL + k, K_PANEL, x + k * BAR_STEP, y + BAR_H - h, BAR_W, h, S_OXYGEN).alpha = m.linkSignal ? 1 : 0.3;
    }
    if (!m.linkSignal) f.text(KEY_SIGNAL + BARS, x, y - 1, w, S_HUD_KEY, "×");
  },
};
