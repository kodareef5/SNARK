// The talk panel: what one of Cast's people says and the answers a player may give (client/core/talk.ts reads it).
// It is not a screen over the world: the body walks on while it shows, and walking off ends the talk. Keys 1 to 4
// answer (the pad's d-pad sends them), Escape says goodbye, and E, the use key, goes to the server, which ends it.

import { goodbye, answer, type TalkView } from "../talk.ts";
import type { ClientSession } from "../session.ts";
import type { HudModel } from "../hud.ts";
import { chatBand, hotbarTop } from "../hud/layout.ts";
import { MINIMAP_SIZE } from "../hud/minimap.ts";
import { HOTBAR_SLOTS } from "../../../shared/sim/items.ts";
import { K_BUTTON, K_PANEL, fitText, lineHeight, wrapText, type UiFrame } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { S_BUTTON, S_LABEL, S_PANEL, S_TITLE } from "./style.ts";

const BASE = 43300;
export const KEY_TALK_PANEL = BASE, KEY_TALK_NAME = BASE + 1, KEY_TALK_HINT = BASE + 2, KEY_TALK_BYE = BASE + 3;
/** The person's words, a row each. */
export const KEY_TALK_LINE = BASE + 4;
/** The answers, one to four. */
export const KEY_TALK_OPTION = BASE + 8;
const LINE_ROWS = 3;
/** The HUD's gap from the screen's edges (hud/layout.ts). */
const MARGIN = 12;
/** How the pad's d-pad names the answers it sends (gamepad.ts PAD_SLOTS: up, right, down, left). */
const PAD_WORDS = ["Up", "Right", "Down", "Left"];

export class TalkPanel implements Screen {
  readonly name = "talk";
  readonly layer = "over";
  readonly bands = [{ from: BASE, count: 12 }];
  private readonly rows: string[] = [];

  /** Never a screen over the world: it draws with the HUD while the body is played. */
  isOpen(): boolean {
    return false;
  }

  close(): void {}

  build(): void {}

  play(f: UiFrame, c: ScreenCtx): void {
    const t = c.session?.talk;
    if (t && c.hud) this.draw(f, t, c.inputDevice, c.hud);
  }

  playKey(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    const s = c.session, t = s?.talk;
    if (!s || !t) return false;
    const digit = /^Digit([1-4])$/.exec(code);
    if (digit) {
      const i = Number(digit[1]) - 1;
      if (i >= t.options.length) return false;
      if (down && !repeat) answer(s, t.serial, i);
      return true;
    }
    if (code === "Escape") {
      if (down && !repeat) goodbye(s, t.serial);
      return true;
    }
    return false;
  }

  pointer(kind: number, key: number, _x: number, _y: number, _button: number, c: ScreenCtx): boolean {
    const s = c.session, t = s?.talk;
    if (kind !== 0 || !s || !t) return false;
    return this.press(key, s, t);
  }

  /** A press on one of its buttons. */
  press(key: number, s: ClientSession, t: TalkView): boolean {
    if (key === KEY_TALK_BYE) return goodbye(s, t.serial), true;
    const i = key - KEY_TALK_OPTION;
    if (i < 0 || i >= t.options.length) return false;
    answer(s, t.serial, i);
    return true;
  }

  /** `device` 0 for keys and mouse, 1 a pad, 2 a finger. */
  draw(f: UiFrame, t: TalkView, device: number, hud: HudModel): void {
    const titleH = lineHeight(S_TITLE), labelH = lineHeight(S_LABEL);
    const pad = 12, rowH = 30, gap = 6;
    /** The panel's height at width w, its line wrapped into `rows`. */
    const measure = (w: number): number => {
      this.rows.length = 0;
      wrapText(t.line, w - pad * 2, S_LABEL, this.rows);
      if (this.rows.length > LINE_ROWS) {
        this.rows.length = LINE_ROWS;
        this.rows[LINE_ROWS - 1] = fitText(`${this.rows[LINE_ROWS - 1]}…`, w - pad * 2, S_LABEL);
      }
      return pad * 2 + titleH + Math.max(1, this.rows.length) * labelH + 8 + t.options.length * (rowH + gap) + labelH;
    };
    const cx = f.width / 2, cy = f.height / 2, edge = f.width - f.right - MARGIN;
    const floor = hotbarTop(f, HOTBAR_SLOTS) - MARGIN;
    // The chat's corner: its log stands left, from its band's top down.
    const chatTop = chatBand(f, hud).top, chatRight = f.left + MARGIN + Math.max(180, Math.min(285, f.width * 0.22));
    let w = Math.min(440, f.width - f.left - f.right - 16);
    let h = measure(w);
    let x = f.left + (f.width - f.left - f.right - w) / 2;
    // Below the crosshair and its words, where it fits clear of the hotbar and the chat.
    let y = cy + 56;
    if (y + h > floor || (x < chatRight && y + h > chatTop)) {
      const side = edge - (cx + 36);
      if (side >= 300) {
        // A short canvas: right of the crosshair, as low as the hotbar lets it.
        w = Math.min(440, side);
        h = measure(w);
        x = edge - w;
        y = Math.max(f.top + 8, floor - h);
      } else {
        // A narrow one: above the crosshair, under the minimap and the clock.
        const map = Math.round(Math.max(92, Math.min(MINIMAP_SIZE + 26, (f.width - f.left - f.right - MARGIN * 2) * 0.24)));
        y = Math.max(f.top + 8, Math.min(f.top + MARGIN + map + 28, cy - 24 - h));
      }
    }
    x = Math.round(x);
    y = Math.round(y);
    const inner = w - pad * 2, lines = Math.max(1, this.rows.length);
    f.add(KEY_TALK_PANEL, K_PANEL, x, y, w, h, S_PANEL);
    f.text(KEY_TALK_NAME, x + pad, y + pad, inner, S_TITLE, fitText(t.name, inner, S_TITLE));
    let top = y + pad + titleH;
    this.rows.forEach((row, i) => f.text(KEY_TALK_LINE + i, x + pad, top + i * labelH, inner, S_LABEL, row));
    top += lines * labelH + 8;
    t.options.forEach((o, i) => {
      const b = f.add(KEY_TALK_OPTION + i, K_BUTTON, x + pad, top + i * (rowH + gap), inner, rowH, S_BUTTON);
      const lead = device === 1 ? PAD_WORDS[i]! : device === 2 ? "" : String(i + 1);
      b.text = fitText(lead ? `${lead}  ${o.label}` : o.label, inner - 16, S_BUTTON);
      b.interactive = true;
      // What the player cannot pay for now shows dimmed; the server says what is lacking if it is picked.
      if (o.short) b.alpha = 0.5;
    });
    const foot = top + t.options.length * (rowH + gap);
    if (device === 2) {
      const bye = f.add(KEY_TALK_BYE, K_BUTTON, x + w - pad - 96, foot - 2, 96, labelH + 4, S_BUTTON);
      bye.text = "Goodbye";
      bye.interactive = true;
    } else f.text(KEY_TALK_HINT, x + pad, foot, inner, S_LABEL, device === 1 ? "D-pad answers   Y goodbye" : "1-4 answer   E or Esc goodbye");
  }
}
