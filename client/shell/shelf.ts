// The interface's shelves and the drags off grabbable nodes. The shell fetches this once the first frame is drawn
// (ui.ts askShelves); until it comes a shelf's nodes are not drawn and a grabbable node is a plain press.

import type { UiFrame, UiShelf } from "../core/ui/nodes.ts";
import { LIFT_HOLD_MS, MAX_SHELVES, PRESS_HELD, PRESS_LIFT, pressTurn, shelfWheel } from "../core/ui/shelf-math.ts";

/** Sends a pointer event on in client px (UiEvents.pointer). */
type Send = (kind: number, key: number, x: number, y: number, button: number, finger: number, mods: number) => void;

/** One shelf: a strip whose content the browser scrolls sideways. Core still places and owns its nodes. */
export class ShelfSurface {
  readonly viewport = document.createElement("div");
  readonly content = document.createElement("div");
  key = 0;
  /** Its content is wider than it, so a finger moved sideways scrolls it. */
  wide = false;
  private x = NaN;
  private y = NaN;
  private w = NaN;
  private h = NaN;
  private contentW = NaN;
  private scale = 0;
  private order = -1;

  constructor(root: HTMLElement) {
    this.viewport.className = "hud-shelf";
    this.content.className = "hud-shelf-content";
    this.viewport.append(this.content);
    root.append(this.viewport);
    // Stopped here, the page's wheel (input.ts) never cancels the browser's sideways scroll.
    this.viewport.addEventListener("wheel", (e) => {
      e.stopPropagation();
      const by = shelfWheel(e.deltaX, e.deltaY, e.deltaMode);
      if (!by) return;
      e.preventDefault();
      this.viewport.scrollLeft += by;
    }, { passive: false });
  }

  apply(s: UiShelf | null, scale: number): void {
    const v = this.viewport;
    if (!s) {
      // A hidden box loses its scroll; core keeps it, to give back.
      if (!v.hidden) v.hidden = true;
      this.key = 0;
      return;
    }
    if (v.hidden) v.hidden = false;
    // Read before anything is written, so the read lays nothing out.
    if (s.key === this.key) s.scrollLeft = v.scrollLeft / scale;
    if (scale !== this.scale || s.x !== this.x || s.y !== this.y || s.w !== this.w || s.h !== this.h || s.contentW !== this.contentW) {
      this.scale = scale;
      this.x = s.x; this.y = s.y; this.w = s.w; this.h = s.h; this.contentW = s.contentW;
      v.style.transform = `translate(${s.x * scale}px,${s.y * scale}px)`;
      v.style.width = `${s.w * scale}px`;
      v.style.height = `${s.h * scale}px`;
      this.content.style.width = `${s.contentW * scale}px`;
    }
    this.wide = s.contentW > s.w;
    if (s.key !== this.key) {
      this.key = s.key;
      v.scrollLeft = s.scrollLeft * scale;
    }
    if (s.scrollTo >= 0) {
      v.scrollLeft = s.scrollTo * scale;
      s.scrollLeft = v.scrollLeft / scale;
      s.scrollTo = -1;
    }
    if (this.order !== s.order) {
      this.order = s.order;
      v.style.zIndex = String(s.order);
    }
  }
}

/** A press on a grabbable node, from the press until it lifts, scrolls or ends. Positions are client px. */
interface Grab {
  id: number;
  key: number;
  x: number;
  y: number;
  at: number;
  lastX: number;
  lastY: number;
  finger: number;
  mods: number;
  /** Its shelf scrolls, so a sideways finger is the shelf's. */
  scrolls: boolean;
  /** PRESS_ in shelf-math.ts. */
  turn: number;
  timer: ReturnType<typeof setTimeout> | undefined;
}

export class Shelves {
  readonly surfaces: ShelfSurface[] = [];
  private readonly root: HTMLElement;
  private readonly send: Send;
  private grab: Grab | null = null;
  /** The last frame said a drag is under way. */
  private dragging = false;

  constructor(root: HTMLElement, send: Send) {
    this.root = root;
    this.send = send;
  }

  /** A finger's move on a grabbable node scrolls nothing while a drag is under way. */
  still(e: Event): void {
    if (this.dragging || this.grab?.turn === PRESS_LIFT) e.preventDefault();
  }

  apply(f: UiFrame, scale: number): void {
    this.dragging = f.dragging;
    for (let i = 0; i < MAX_SHELVES; i++) {
      const s = i < f.shelfCount ? f.shelves[i]! : null;
      if (s && !this.surfaces[i]) this.surfaces[i] = new ShelfSurface(this.root);
      this.surfaces[i]?.apply(s, scale);
    }
  }

  /**
   * Event `e` of `kind` (UiEvents.pointer) on `key`. A primary press on a `grab` node, in shelf `shelf` (0 for none),
   * starts a drag's watch. A grabbable node's events, and its drag's wherever they go, are sent from here in the screen's
   * units, since a drag leaves its shelf. True where it took the event.
   */
  pointer(kind: number, e: PointerEvent, key: number, grab: boolean, shelf: number, finger: number, mods: number): boolean {
    // A new press by the same pointer: the last one's end was lost, as to a window left mid-drag.
    if (kind === 0 && this.grab?.id === e.pointerId) {
      clearTimeout(this.grab.timer);
      this.grab = null;
    }
    if (kind === 0 && grab && e.button === 0 && !this.grab) {
      const g: Grab = { id: e.pointerId, key, x: e.clientX, y: e.clientY, at: e.timeStamp, lastX: e.clientX, lastY: e.clientY, finger, mods, scrolls: this.surfaces[shelf - 1]?.wide ?? false, turn: PRESS_HELD, timer: undefined };
      this.grab = g;
      if (finger) g.timer = setTimeout(() => { if (this.grab === g && g.turn === PRESS_HELD) this.lift(g); }, LIFT_HOLD_MS);
    }
    const g = this.grab?.id === e.pointerId ? this.grab : null;
    if (!g && !grab) return false;
    if (g && kind === 2) {
      g.lastX = e.clientX;
      g.lastY = e.clientY;
      if (g.turn === PRESS_HELD) {
        const turn = pressTurn(e.clientX - g.x, e.clientY - g.y, e.timeStamp - g.at, finger > 0, g.scrolls);
        if (turn === PRESS_LIFT) this.lift(g);
        g.turn = turn;
      }
    }
    this.send(kind, key, e.clientX, e.clientY, e.button, finger, mods);
    if (g && (kind === 1 || kind === 3)) {
      clearTimeout(g.timer);
      this.grab = null;
    }
    return true;
  }

  private lift(g: Grab): void {
    g.turn = PRESS_LIFT;
    clearTimeout(g.timer);
    this.send(4, g.key, g.lastX, g.lastY, 0, g.finger, g.mods);
  }
}
