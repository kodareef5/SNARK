import { HOTBAR_SLOTS } from "../../../shared/sim/items.ts";
import { ACT_RELOAD, ACT_SWING } from "../../../shared/sim/weapon.ts";
import type { ClientSession } from "../session.ts";
import { K_PANEL, type UiFrame } from "../ui/nodes.ts";
import { S_HUD_HIT, S_ICE, addStyles } from "../ui/style.ts";
import { KEY_SAW, SAW_HUD, type ActionModel } from "./action.ts";
import { hotbarTop } from "./layout.ts";
import type { HudLayout } from "./widget.ts";

const ICE = 0x62eeff, GOLD = 0xffbd56, WHITE = 0xeaffff, RED = 0xff8566;
const label = (ink: number, font: number, align: number) => ({ fill: 0, ink, font, align, shadow: true, sans: true });
const TITLE = addStyles([label(WHITE, 14, 0), label(ICE, 14, 2), label(0xbcd6df, 12, 1)]);
const CONTROLS = ["R  Motor      Hold LMB  Cut", "X  Motor      Hold RT  Cut", "Hold attack to cut"];

export interface SawModel {
  on: boolean;
  device: number;
  act: number;
  cuts: number;
  cell: number;
  broken: boolean;
}

function fill(m: ActionModel, s: ClientSession): void {
  const bag = s.inventory;
  if (!bag || s.held < 0 || bag.hotbar < 0) return;
  const b = s.own, slot = bag.hotbar + s.held;
  const saw = m.saw ??= { on: false, device: 0, act: 0, cuts: 0, cell: 0, broken: false };
  saw.on = true;
  saw.act = b.act;
  saw.broken = !bag.dur[slot];
  const loaded = bag.loaded[slot]!, reserve = bag.total(s.registry.index.get("core:element")!);
  saw.cell = loaded || (reserve ? 100 : 0);
  saw.cuts = loaded + 100 * reserve;
}

function build(f: UiFrame, saw: SawModel, at: HudLayout): void {
  const { W, H } = at, { act, cuts, broken } = saw;
  const width = Math.min(318, W - 24), x = f.snap((W - width) / 2);
  const idle = act === ACT_RELOAD, cutting = act === ACT_SWING;
  const color = !cuts || broken ? RED : cutting ? GOLD : idle ? ICE : 0x88a7c0;
  const title = broken ? "REPAIR" : !cuts ? "NO FUEL" : cutting ? "CUTTING" : idle ? "IDLE" : "OFF";
  const y = f.snap((at.touch ? H - f.bottom - 38 / f.unit : hotbarTop(f, HOTBAR_SLOTS)) - 62);
  let key = KEY_SAW;
  const bar = (left: number, top: number, w: number, h: number, tint: number, alpha = 1): void => {
    const n = f.add(key++, K_PANEL, left, top, w, h, S_ICE);
    n.tint = tint;
    n.alpha = alpha;
  };
  f.add(key++, K_PANEL, x, y, width, 54, S_HUD_HIT).panelClass = "instrument-glass";
  bar(x, y + 4, 3, 46, color);
  f.text(key++, x + 12, y + 5, width - 24, TITLE, "TEK SAW   /   " + title);
  f.text(key++, x + 12, y + 5, width - 24, TITLE + 1, cuts + (cuts === 1 ? " CUT" : " CUTS"));
  const step = (width - 22) / 10;
  const progress = saw.cell / 100;
  for (let j = 0; j < 10; j++) bar(x + 12 + j * step, y + 26, step - 2, 3, color, .19 + .81 * Math.min(1, Math.max(0, progress * 10 - j)));
  const help = broken ? "Repair at a fabricator" : !cuts ? "Carry Element for 100 cuts per unit"
    : CONTROLS[saw.device]!;
  f.text(key++, x, y + 34, width, TITLE + 2, help);
}

export const sawHud = { fill, build };
SAW_HUD.code = sawHud;
