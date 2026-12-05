// The creator's place in the list of screens: its state, which the app's preview of the body reads, and when it is up.
// Its drawing and presses (creator.ts) are fetched as soon as the session is in the creator (screens-load.ts).

import { defaultLook } from "../../../shared/anim/look.ts";
import { SESSION_ALIVE, SESSION_CREATING } from "../../../shared/net/protocol.ts";
import { bakeHair } from "../../../shared/people/hair.ts";
import type { Rng } from "../../../shared/rng.ts";
import type { ClientSession } from "../session.ts";
import type { UiFrame } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { buildWaiting, retried, riseScreens } from "./screens-load.ts";

/** Part of a portrait window reserved for the body or face above the card. */
export const CREATOR_PREVIEW_SHARE = .43;
/** creator.ts's keys, from KEY_CREATOR_PANEL to one past KEY_CREATOR_END. */
export const CREATOR_BAND: { readonly from: number; readonly count: number } = { from: 3000, count: 454 };

/** In the creator: making a new survivor, or remaking its own while alive. */
export function inCreator(s: ClientSession | null): boolean {
  return s !== null && (s.sessionState === SESSION_CREATING || (s.remaking === true && s.sessionState === SESSION_ALIVE));
}

export class CreatorBase implements Screen {
  readonly name = "creator";
  readonly layer = "modal";
  /** A press on it makes no click: it is the whole interface, turned and dragged. */
  readonly quiet = true;
  readonly bands = [CREATOR_BAND];
  readonly look = defaultLook();
  /** The tab open: look, body or face. */
  tab = 0;
  /** Whether the face tab is open, which frames the head. */
  get faceTab(): boolean {
    return this.tab === 2;
  }
  /** The face group the face tab shows. */
  faceGroup = 0;
  /** Radians. The body starts facing the viewer, a little to one side. */
  turn = 0.35;
  /** The server refused the last "Create". `sent` is that command's sequence number. */
  refused = false;
  sent = 0;
  rng: Rng | null = null;
  /** The session it last read: the screen is up while that session is in the creator. */
  session: ClientSession | null = null;
  /** Open on a remake, whose look it was filled with. */
  remaking = false;

  constructor() {
    riseScreens.grow(this, (code) => code.CreatorScreen);
  }

  isOpen(): boolean {
    return inCreator(this.session);
  }

  absorb(c: ScreenCtx): void {
    riseScreens.grow(this, (code) => code.CreatorScreen);
    this.session = c.session;
    if (inCreator(c.session) && !riseScreens.failed) riseScreens.ask();
    const remaking = inCreator(c.session) && c.session!.remaking;
    if (remaking && !this.remaking && c.session!.ownLook) {
      this.look.set(c.session!.ownLook);
      bakeHair(this.look, c.session!.ownHairFrom, c.session!.serverTick, c.session!.hairRate);
      this.refused = false;
    }
    this.remaking = remaking;
  }

  /** Only the session closes it, once the survivor is made. */
  close(): void {}

  build(f: UiFrame, c: ScreenCtx): void {
    buildWaiting(f, c, CREATOR_BAND.from, "creator", "the creator", riseScreens.failed);
  }

  pointer(kind: number, key: number, _x: number, _y: number, button: number, _c: ScreenCtx): boolean {
    if (!riseScreens.failed || !retried(kind, key, button, CREATOR_BAND.from)) return false;
    riseScreens.ask();
    return true;
  }
}
