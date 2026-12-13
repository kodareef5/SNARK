import { BLINK_REACH, GUN_BLINK, GUN_DESTROY, GUN_INSPECT, GUN_REACH, gunName, gunTint } from "../../../shared/admin-gun.ts";
import { AdminGun, canEquip } from "../admin-gun.ts";
import type { HudModel } from "../hud.ts";
import { KEY_CONE, KEY_CROSS, KEY_GUN_MODE } from "../hud/crosshair.ts";
import type { HudLayout } from "../hud/widget.ts";
import type { CreativeTool } from "./creative.ts";
import { line } from "./dock-visual.ts";
import { K_PANEL, fitText, wrapText, type UiFrame } from "./nodes.ts";
import { panelButton } from "./panel-layout.ts";
import { S_CROSS, S_DARK, S_HUD_KEY, S_LABEL, S_MENU_NOTE, S_MENU_WARN, S_TEXT, S_TITLE } from "./style.ts";

export const KEY_GUN_EQUIP = 7150;
const MODES = [
  [GUN_BLINK, `Move up to ${BLINK_REACH} m to a clear spot ahead.`],
  [GUN_INSPECT, `Aim within ${GUN_REACH} m for live details. Press to refresh.`],
  [GUN_DESTROY, `Remove a targeted creature or structure within ${GUN_REACH} m.`],
] as const;
const HINTS = [
  "Left-click to use. Right-click to cycle. R to stow.",
  "RT / R2 to use. LT / L2 to cycle. X / □ to stow.",
  "Tap Mode to cycle. Tap the named action to use it or Stow to put it away.",
];

export const GUN_TOOL: CreativeTool = {
  name: "Admin gun",
  first: KEY_GUN_EQUIP,
  build(f, x, y, w, _h, session, _hud, focus, device) {
    const active = session.adminGun?.mode, ready = !!active || canEquip(session);
    let key = KEY_GUN_EQUIP + 1;
    const lines: string[] = [];
    for (const [mode, description] of MODES) {
      lines.length = 0;
      wrapText(description, w - 18, S_MENU_NOTE, lines);
      y += 8;
      line(f, key++, x, y + 3, 4, 18 + 18 * lines.length, gunTint(mode), 1);
      f.text(key++, x + 16, y, w - 18, S_TITLE, gunName(mode));
      y += 24;
      for (const words of lines) {
        f.text(key++, x + 16, y, w - 18, S_MENU_NOTE, words);
        y += 18;
      }
      y += 6;
    }
    y += 12;
    lines.length = 0;
    wrapText(ready ? HINTS[device]! : "Return to your own body on foot to equip the admin gun.", w, S_MENU_NOTE, lines);
    for (const words of lines) {
      f.text(key++, x, y, w, ready ? S_MENU_NOTE : S_MENU_WARN, words);
      y += 18;
    }
    panelButton(f, KEY_GUN_EQUIP, x, y + 16, w, 44, active ? "Stow admin gun" : "Equip admin gun", ready, focus === KEY_GUN_EQUIP);
  },
  pointer(kind, key, _x, _y, session) {
    if (kind !== 0 || key !== KEY_GUN_EQUIP) return false;
    if (!session.adminGun?.mode && !canEquip(session)) return false;
    (session.adminGun ??= new AdminGun()).toggle(session);
    return "resume";
  },
};

const KEYS = ["LMB use    RMB cycle    R stow", "RT / R2 use    LT / L2 cycle    X / □ stow", "Tap Mode to cycle"];

/** The reticle and the server's answer share the mode colour, even on a server that hides ordinary crosshairs. */
export function gunSight(f: UiFrame, m: HudModel, at: HudLayout): void {
  const gun = m.adminGun!, tint = gunTint(gun.mode), cx = at.W / 2, cy = at.H / 2;
  const key = KEY_GUN_MODE;
  f.add(key + 7, K_PANEL, cx - 3, cy - 3, 6, 6, S_DARK).round = true;
  const dot = f.add(KEY_CROSS, K_PANEL, cx - 2, cy - 2, 4, 4, S_CROSS);
  dot.tint = tint;
  dot.round = true;
  for (let i = 0; i < 4; i++) {
    const d = i % 2 ? 7 : -13;
    const x = cx + (i < 2 ? d : -1), y = cy + (i < 2 ? -1 : d);
    const w = i < 2 ? 6 : 2, h = i < 2 ? 2 : 6;
    f.add(key + 8 + i, K_PANEL, x - 1, y - 1, w + 2, h + 2, S_DARK).alpha = .58;
    line(f, KEY_CONE + i, x, y, w, h, tint, 1);
  }
  const rows = gun.text ? gun.text.split("\n", 3) : [];
  // Keep the card clear of the thumb controls when the screen is wide enough.
  const margin = at.touch ? 48 / f.unit : 0;
  const left = at.left + margin;
  const reserved = at.H < 560 ? 220 : Math.min(136, at.right - left - 348);
  const right = at.right - (at.touch ? Math.max(margin, reserved) : 0);
  const w = Math.min(348, right - left), x = Math.max(left, Math.min(cx - w / 2, right - w));
  const y = cy + (at.touch ? 17 : 24), top = at.touch ? 25 : 31, pitch = at.touch ? 17 : 18;
  const h = top + (at.touch ? 4 : 7) + rows.length * pitch;
  line(f, key + 1, x, y, w, h, gun.mode === GUN_DESTROY ? 0x330d12 : 0x071b2c, .86);
  line(f, key + 2, x, y, 4, h, tint, 1);
  f.text(key, x + 14, y + top - 24, 82, S_TITLE, gunName(gun.mode));
  f.text(key + 3, x + 96, y + top - 19, w - 104, S_HUD_KEY, fitText(KEYS[m.gunDevice]!, w - 104, S_HUD_KEY));
  const style = at.touch ? S_LABEL : S_TEXT;
  for (let i = 0; i < rows.length; i++) f.text(key + 4 + i, x + 14, y + top + pitch * i, w - 24, style, fitText(rows[i]!, w - 24, style));
}
