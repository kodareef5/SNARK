// The build strip's place in the list of screens. Its drawing and presses (strip.ts) come with the editor
// (editor-load.ts); until then there is nothing to draw.

import type { Builder } from "../build.ts";
import { editorNow } from "../editor-load.ts";
import { grow } from "./screens-load.ts";
import type { Screen } from "./screen.ts";
import type { StripDrawn } from "./strip.ts";

export class StripBase implements Screen {
  readonly name = "strip";
  readonly layer = "over";
  /** strip.ts's keys. */
  readonly bands = [{ from: 51000, count: 500 }];
  /** The app's builder, once it has one, and what strip.ts keeps of its drawing. */
  builder: Builder | null = null;
  drawn: StripDrawn | null = null;

  isOpen(): boolean {
    return false;
  }

  close(): void {}

  build(): void {}

  absorb(): void {
    const code = editorNow();
    if (code) grow(this, code.StripPanel);
  }
}
