// The emote menu's place in the list of screens (Z): who a pair's emote goes to, the server's answers and the notice
// they leave, which the field dock's gestures share. Its drawing and presses (emotes.ts) are fetched the first time it
// opens (screens-load.ts).

import { RESULT_BUSY, RESULT_DENIED, RESULT_FAR, RESULT_INVALID, RESULT_OK } from "../../../shared/net/protocol.ts";
import type { ClientSession, RemoteSample } from "../session.ts";
import type { UiFrame } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { buildWaiting, playScreens, retried } from "./screens-load.ts";

export const KEY_EMOTE_PANEL = 3700;
/** The keys of the emotes past the first nine. */
export const MORE_EMOTES = 14600000;

/** CMD_EMOTE's ops (server/emote.ts). */
export const EMOTE_PLAY = 0, EMOTE_STOP = 1;

const REASONS: Readonly<Record<number, string>> = {
  [RESULT_BUSY]: "Wait a moment before another emote",
  [RESULT_DENIED]: "Not now: stand still, hands free",
  [RESULT_FAR]: "Too far away",
  [RESULT_INVALID]: "That needs someone to do it with",
};

export class EmoteBase implements Screen {
  readonly name = "emotes";
  readonly layer = "modal";
  readonly hotkey = "KeyZ";
  /** emotes.ts's keys: the panel to its ninth button, and the rest of the list. */
  readonly bands = [{ from: KEY_EMOTE_PANEL, count: 39 }, { from: MORE_EMOTES, count: 65536 }];
  open = false;
  page = 0;
  /** Which nine of the page's emotes show. */
  sub = 0;
  /** The survivor a pair's emote goes to: the one the crosshair is on, set each frame by the app. -1 for none. */
  target = -1;
  targetName = "";
  people: RemoteSample | null = null;
  /** Whether an emote can be played here: its clip is loaded. */
  has: (n: number) => boolean = () => true;
  notice = "";
  noticeUntil = 0;
  asked = 0;
  now = 0;

  constructor() {
    playScreens.grow(this, (code) => code.EmoteMenu);
  }

  absorb(): void {
    playScreens.grow(this, (code) => code.EmoteMenu);
  }

  isOpen(): boolean {
    return this.open;
  }

  show(): void {
    playScreens.ask();
    this.open = true;
  }

  close(): void {
    this.open = false;
  }

  requestEmote(session: ClientSession, n: number, target = -1): void {
    this.notice = "";
    this.asked = session.emote(EMOTE_PLAY, n, target);
  }

  /** The server answers both the menu and the field dock here. */
  result(seq: number, code: number, c?: ScreenCtx): void {
    if (seq !== this.asked || seq === 0) return;
    this.asked = 0;
    if (code === RESULT_OK) return;
    this.say(REASONS[code] ?? "Not now", this.now);
    c?.hear("error");
  }

  say(text: string, nowMs: number): void {
    this.notice = text;
    this.noticeUntil = nowMs + 2500;
  }

  tick(nowMs: number): void {
    this.now = nowMs;
    if (this.notice !== "" && nowMs >= this.noticeUntil) this.notice = "";
  }

  build(f: UiFrame, c: ScreenCtx): void {
    if (this.open) buildWaiting(f, c, KEY_EMOTE_PANEL, "emotes", "the emotes", playScreens.failed);
  }

  pointer(kind: number, key: number, _x: number, _y: number, button: number, _c: ScreenCtx): boolean {
    if (!playScreens.failed || !retried(kind, key, button, KEY_EMOTE_PANEL)) return false;
    playScreens.ask();
    return true;
  }
}
