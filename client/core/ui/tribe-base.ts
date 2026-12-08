import { K_BUTTON, fitText, type UiFrame } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { buildWaiting, playScreens, retried } from "./screens-load.ts";
import { S_BUTTON } from "./style.ts";

export const KEY_TRIBE_PANEL = 18000000;
const HINT = KEY_TRIBE_PANEL + 3;

export class TribeBase implements Screen {
  readonly name = "tribe";
  readonly layer = "modal";
  readonly group = "bag";
  readonly hotkey = "Backslash";
  readonly focusNav = true;
  readonly bands = [{ from: KEY_TRIBE_PANEL, count: 65536 }];
  readonly dock = [{ id: "tribe", label: "Tribe", art: "survivor", rank: 38, open: (c: ScreenCtx) => c.pressKey("Backslash") }];
  open = false;

  isOpen(): boolean { return this.open; }

  absorb(_c: ScreenCtx): void {
    playScreens.grow(this, (code) => code.TribePanel);
  }

  show(_c: ScreenCtx): void {
    this.open = true;
    playScreens.ask();
  }

  close(_c: ScreenCtx): void { this.open = false; }

  key(code: string, _down: boolean, _repeat: boolean, _c: ScreenCtx): boolean {
    return code === "Enter" || code === "NumpadEnter" || code === "Space";
  }

  build(f: UiFrame, c: ScreenCtx): void {
    buildWaiting(f, c, KEY_TRIBE_PANEL, "tribe", "the tribe panel", playScreens.failed);
    if (playScreens.failed && c.focus !== KEY_TRIBE_PANEL + 2) c.focusTo(KEY_TRIBE_PANEL + 2);
  }

  play(f: UiFrame, c: ScreenCtx): void {
    const tribe = c.session?.tribe;
    if (!tribe || this.open) return;
    const offer = tribe.offers?.find((o) => o.incoming);
    if (!tribe.invite && !offer) return;
    const words = tribe.invite ? `${tribe.inviteBy} invites you to join ${tribe.invite}` : `${offer!.tribe} offers an alliance`;
    const action = c.inputDevice === 2 ? "   Answer" : "   \\ answer";
    const w = Math.min(460, f.width - f.left - f.right - 16);
    const hint = f.add(HINT, K_BUTTON, f.left + (f.width - f.left - f.right - w) / 2, f.height * .30, w, 40, S_BUTTON);
    hint.text = fitText(words, Math.max(1, w - 85), S_BUTTON) + action;
    hint.label = words + action;
    hint.interactive = true;
  }

  pointer(kind: number, key: number, _x: number, _y: number, button: number, c: ScreenCtx): boolean {
    if (kind === 0 && button === 0 && key === HINT && !this.open) {
      c.pressKey(this.hotkey);
      return true;
    }
    if (!playScreens.failed || !retried(kind, key, button, KEY_TRIBE_PANEL)) return false;
    playScreens.ask();
    return true;
  }
}
