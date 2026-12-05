// The template hammer's place in the list of screens. The hammer and its panel's code (hammer.ts) come with the editor
// (editor-load.ts); until then there is nothing to open or draw, and the panel's state waits here.

import type { Registry } from "../../../shared/content/registry.ts";
import { SESSION_CREATING, SESSION_DEAD } from "../../../shared/net/protocol.ts";
import { editorNow } from "../editor-load.ts";
import type { Hammer } from "../hammer.ts";
import { grow } from "./screens-load.ts";
import type { UiFrame } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";

/** hammer.ts's keys: from KEY_HAMMER_PANEL to KEY_HAMMER_META and a row for each of TEMPLATES_MOST, not read here. */
export const HAMMER_BAND: { readonly from: number; readonly count: number } = { from: 8200, count: 302 };

export class HammerBase implements Screen {
  readonly name = "hammer";
  readonly layer = "modal";
  readonly bands = [HAMMER_BAND];
  /** The app's hammer, once it has one. */
  hammer: Hammer | null = null;
  /** The name being typed for the chosen row, and the template it is for. */
  naming = "";
  namingFor = "";
  /** The registry the panel last drew with. */
  reg: Registry | null = null;

  constructor() {
    this.grown();
  }

  /** The list is open, so the pointer is free. */
  get open(): boolean {
    return this.hammer?.panel ?? false;
  }

  close(): void {
    if (this.hammer) this.hammer.panel = false;
  }

  isOpen(): boolean {
    return this.open;
  }

  /** A survivor who dies or goes to the creator puts the list away. */
  absorb(c: ScreenCtx): void {
    this.grown();
    const state = c.session?.sessionState;
    if (state === SESSION_DEAD || state === SESSION_CREATING) this.close();
  }

  /** Its fields have the keyboard while the list is open. */
  keyboard(): boolean {
    return true;
  }

  typing(): boolean {
    return true;
  }

  build(_f: UiFrame, _c: ScreenCtx): void {}

  private grown(): void {
    const code = editorNow();
    if (code) grow(this, code.HammerPanel);
  }
}
