import type { UiNode } from "./nodes.ts";

/** Bits of a press's `mods`: the keys held with it. Alt is Option on a Mac. */
export const MOD_SHIFT = 1;
export const MOD_ALT = 2;
export const MOD_CTRL = 4;
export const MOD_META = 8;

/** The MOD_ bits of a browser's pointer or mouse event. */
export function modsOf(e: { readonly shiftKey: boolean; readonly altKey: boolean; readonly ctrlKey: boolean; readonly metaKey: boolean }): number {
  return (e.shiftKey ? MOD_SHIFT : 0) | (e.altKey ? MOD_ALT : 0) | (e.ctrlKey ? MOD_CTRL : 0) | (e.metaKey ? MOD_META : 0);
}

/** A second thumb gets no click while the first thumb steers. */
export class PanelTouch {
  private press?: { id: number; key: number; title: string; x: number; y: number; scroll: number };

  clear(): void { this.press = undefined; }

  pointer(kind: number, id: number, primary: boolean, key: number, title: string, x: number, y: number, scroll: number): boolean {
    if (kind === 0) {
      this.press = { id, key, title, x, y, scroll };
      return false;
    }
    const p = this.press;
    if (!p || p.id !== id) return false;
    if (kind === 3 || p.key !== key || p.title !== title || p.scroll !== scroll || Math.hypot(x - p.x, y - p.y) > 10) {
      this.clear();
    } else if (kind === 1 && !primary) {
      this.clear();
      return true;
    }
    return false;
  }

  // WebKit can report a touch as a mouse click. A real mouse down has already cleared the press.
  click(key: number, title: string): number {
    const p = this.press;
    this.clear();
    return p && p.key === key && p.title === title ? Math.abs(p.id) + 1 : 0;
  }
}

export interface UiEvents {
  text(key: number, value: string): void;
  dismissPanel(id: string): void;
  /**
   * `kind` is 0 for down, 1 for up, 2 for move, 3 for cancel and 4 for a lift: a press on a grabbable node became a drag.
   * The position is in canvas units; a grabbable node's are the screen's, with no shelf or page scroll added. `finger` is
   * 0 for a mouse, else a touch's own number. `mods` holds MOD_ bits.
   */
  pointer(kind: number, key: number, x: number, y: number, button: number, finger: number, mods: number): void;
  /** Whether the interface now wants a text field: asked after a finger's press, which is when a phone lets its keyboard be raised. */
  typing?(): boolean;
}

/** Forwards edits for the lifetime of a field, across frame rebuilds. A range sends its position as a fraction of its maximum. */
export function bindTextInput(node: UiNode, field: { readonly value: string; readonly type?: string; readonly max?: string }, events: Pick<UiEvents, "text">): () => void {
  // Frame nodes are pooled by position. After a rebuild this object may describe an entirely different control.
  const key = node.key;
  return () => events.text(key, field.type === "range" ? String(Number(field.value) / Number(field.max)) : field.value);
}
