// The upper-left status sheet uses the same live reserves as its compact strip.
import { VITAL_NAMES } from "../../../shared/sim/vitals.ts";
import { xpText } from "../hud/level.ts";
import { HEAVY_SHARE, KEY_VITAL } from "../hud/vitals.ts";
import { kilograms } from "./item-words.ts";
import type { TouchPlan } from "./touch.ts";
import { K_BUTTON, K_PANEL, type UiFrame } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { finishPanel, panelField } from "./panel-layout.ts";
import { S_HUD_COUNT, S_HUD_HIT, S_ICE, S_LABEL, S_MENU_NOTE, S_TITLE } from "./style.ts";

export const KEY_STATUS_STRIP = 18500;
const PANEL = 18502;
const ROW = 18510;
const EFFECT = 14920000;

export class TouchVitals implements Screen {
  readonly name = "vitals";
  readonly layer = "modal";
  readonly keepsField = true;
  readonly bands = [{ from: KEY_STATUS_STRIP, count: ROW - KEY_STATUS_STRIP + 7 * 6 }, { from: EFFECT, count: 512 }];
  private open = false;
  private lastDevice = -1;

  plan: TouchPlan | null = null;

  isOpen(): boolean { return this.open; }
  close(): void { this.open = false; }

  absorb(c: ScreenCtx): void {
    if (this.open && (this.lastDevice >= 0 && this.lastDevice !== c.inputDevice || c.covered || c.screens.some(s => s !== this && s.isOpen()))) this.close();
  }

  pressWorld(): boolean { this.close(); return true; }

  key(code: string, down: boolean): boolean {
    if (code !== "Escape") return false;
    if (down) this.close();
    return true;
  }

  pointer(kind: number, key: number, _x: number, _y: number, button: number): boolean {
    if (kind === 0 && button === 0) {
      if (key === KEY_STATUS_STRIP) this.open = !this.open;
    }
    return true;
  }

  play(f: UiFrame, c: ScreenCtx): void {
    this.lastDevice = c.inputDevice;
    if (!c.hud || c.hud.bare || c.covered || c.screens.some(s => s !== this && s.isOpen())) return;
    const first = f.find(KEY_VITAL + 1);
    if (!first) return;
    let end = first.x + first.w;
    for (let i = 1; i < c.hud.vitals.length; i++) {
      const hit = f.find(KEY_VITAL + 2 * i + 1);
      if (hit) end = hit.x + hit.w;
    }
    const touch = c.inputDevice === 2 ? this.plan : null;
    const x = touch?.toolsX ?? first.x;
    const bottom = touch?.toolsY ?? first.y + first.h;
    const y = Math.max(f.top, touch ? bottom - touch.toolSize : first.y);
    const hit = f.add(KEY_STATUS_STRIP, K_BUTTON, x, y, end - x, bottom - y, S_HUD_HIT);
    hit.interactive = true;
    hit.label = this.open ? "Close vitals" : "Inspect vitals";
  }

  build(f: UiFrame, c: ScreenCtx): void {
    const hud = c.hud, strip = f.find(KEY_STATUS_STRIP);
    if (!hud || !strip) return;
    const px = 1 / f.unit, x = strip.x, y = strip.y + strip.h + 3 * px;
    const w = Math.min(305 * px, f.width - f.right - x - 8 * px), header = 44 * px;
    const gap = 12 * px, row = (f.width > f.height ? 27 : 32) * px;
    // The weight is the survivor's own, not shown while a tame is played.
    const shown = hud.vitals.filter((v) => v.id !== "weight" || hud.most > 0);
    const level = hud.levelBar;
    const start = f.count, effects = hud.buffs;
    const levelY = y + header + shown.length * row + 3 * px;
    const effectsY = levelY + (level.shown ? 27 : 0) * px;
    const h = effectsY - y + (effects.length ? (effects.length + 1) * 24 : 0) * px + 9 * px;
    const surface = panelField(f, PANEL, x, y, w, header, true);
    surface.interactive = true; surface.label = "Survivor status";
    panelField(f, PANEL + 4, x, y + header, w, h - header).interactive = true;
    // While a tame is played the bars are its shares, whose maximums the client is not sent.
    const played = c.session?.play.on === true;
    f.text(PANEL + 1, x + gap, y + 9 * px, w - 2 * gap, S_TITLE, played ? "Tame vitals" : "Survivor vitals");
    for (let i = 0; i < shown.length; i++) {
      const vital = shown[i]!, key = ROW + i * 6, top = y + header + i * row;
      const value = Math.min(1, Math.max(0, vital.fraction));
      const weight = vital.id === "weight";
      const risk = vital.id === "torpor" || weight ? value : 1 - value;
      const high = weight ? risk >= HEAVY_SHARE : risk > .8;
      const rising = (vital.recoveringUntil ?? 0) > hud.vitalTick;
      let warning = "";
      if (risk >= 1) warning = vital.id === "torpor" ? "Unconscious" : weight ? "Overweight" : "Depleted";
      else if (rising) warning = "Recovering";
      else if (high) warning = vital.id === "torpor" ? "High" : weight ? "Heavy" : "Low";
      const ink = risk >= 1 ? 0xff91a2 : rising ? 0x91edcc : high ? 0xffd28c : 0xa2dbed;
      f.picture(key, x + gap, top + 2 * px, 19 * px, 19 * px, S_LABEL, "ui:glass-" + vital.id);
      const left = x + gap + 27 * px, line = w - (left - x) - gap;
      const session = c.session, index = VITAL_NAMES.findIndex(name => name === vital.id);
      const cap = vital.id === "stamina" ? session?.own?.staminaMax : !played && session?.hasVitals && index >= 0 ? session.vitals.max[index]! / 1e6 : 0;
      const amount = weight ? kilograms(hud.kg) + " / " + kilograms(hud.most) + " kg" : cap ? Math.round(value * cap) + " / " + Math.round(cap) : Math.round(100 * value) + "%";
      f.text(key + 1, left, top, line - 72 * px, S_LABEL, vital.label);
      if (warning) f.text(key + 2, left + 66 * px, top, line - 140 * px, S_MENU_NOTE, warning);
      f.text(key + 3, x + w - gap - 68 * px, top, 68 * px, S_HUD_COUNT, amount);
      const track = top + row - 7 * px;
      f.add(key + 4, K_PANEL, left, track, line, 2 * px, S_ICE).alpha = .22;
      if (value) f.add(key + 5, K_PANEL, left, track, line * value, 2 * px, S_ICE).tint = ink;
    }
    if (level.shown) {
      const points = level.points === 1 ? "1 point" : level.points + " points";
      f.text(PANEL + 2, x + gap, levelY, w - gap * 2, S_MENU_NOTE,
        "Level " + level.level + " · " + xpText(level.xp) + " XP" + (level.points > 0 ? " · " + points + " to spend" : ""));
    }
    if (effects.length) {
      f.text(EFFECT, x + gap, effectsY, w - gap * 2, S_LABEL, "Active effects");
      effects.forEach((effect, i) => {
        const secs = effect.seconds < 0 ? "" : " · " + effect.seconds + "s";
        f.text(EFFECT + i + 1, x + gap, effectsY + (i + 1) * 24 * px, w - gap * 2, S_MENU_NOTE, effect.label + secs);
      });
    }
    finishPanel(f, "vitals", "Survivor vitals", start, y + h, c.inputDevice === 2);
    f.panelPage!.nonmodal = true;
  }
}
