// Draws the interface: one element per node, placed where client/core says, with no layout or state here.
// Text is always set as text, never as markup, so nothing a player types or is named can become HTML.

import { K_BAR, K_BUTTON, K_DIAL, K_HOLD, K_IMAGE, K_INPUT, K_SECRET, K_SLIDER, type UiFrame, type UiImage, type UiNode } from "../core/ui/nodes.ts";
import { PanelSurface } from "./panel-page.ts";
import { bindTextInput, modsOf, type UiEvents } from "../core/ui/events.ts";
import { KEEP_HIDDEN, keepHidden } from "../core/ui/keep.ts";
import { STYLES } from "../core/ui/style.ts";
import type { TextRun } from "../../shared/net/chat.ts";
const LENS = ["none", "radial-gradient(closest-side,#0000 99%,#000 100%)", "radial-gradient(circle closest-side at 28.4% 50%,#0000 99%,#000 100%),radial-gradient(circle closest-side at 71.6% 50%,#0000 99%,#000 100%)",
  "repeating-linear-gradient(#0000 0 2px,#000 2px 3px)", "radial-gradient(farthest-corner,#0000 45%,#000 100%)",
  "radial-gradient(closest-side,#0000 calc(100% - 2.5px),#000 calc(100% - 2px),#000 calc(100% - 0.5px),#0000 100%)",
  "radial-gradient(closest-side,#000,#000b 25%,#0005 50%,#0001 75%,#0000)"];

interface Bound {
  el: HTMLElement;
  /** The filled part of a bar. */
  fill: HTMLElement | null;
  kind: number;
  scale: number;
  x: number;
  y: number;
  w: number;
  h: number;
  style: number;
  text: string;
  runs: readonly TextRun[] | null;
  value: number;
  version: number;
  image?: UiImage;
  sx: number; sy: number; sw: number; sh: number;
  interactive: boolean;
  tint: number;
  alpha: number;
  round: boolean;
  order: number;
  seen: number;
  hidden: boolean;
  grab: boolean;
  /** UiNode.shelf, as drawn. */
  shelf: number;
  label: string;
}

const rgba = (c: number): string => `rgba(${c >>> 24},${(c >>> 16) & 255},${(c >>> 8) & 255},${(c & 255) / 255})`;
const rgb = (c: number): string => `#${c.toString(16).padStart(6, "0")}`;

/** One span a run, each set as text; a run with no ink takes the node's. */
function spans(el: HTMLElement, runs: readonly TextRun[]): void {
  el.textContent = "";
  for (const r of runs) {
    const span = document.createElement("span");
    span.textContent = r.text;
    if (r.ink !== undefined) span.style.color = rgb(r.ink);
    el.append(span);
  }
}

export class UiView {
  private readonly root: HTMLElement;
  private readonly events: UiEvents;
  private readonly page: PanelSurface;
  private diagnostics?: PanelSurface;
  private side?: PanelSurface;
  private mid?: PanelSurface;
  /** The shelves and drags (shelf.ts): null once asked for, till they come. */
  private shelves?: import("./shelf.ts").Shelves | null;
  private readonly bound = new Map<number, Bound>();
  /** How many of `bound` are hidden. */
  private kept = 0;
  /** The node each captured pointer is held to. */
  private readonly held = new Map<number, number>();
  private scale = 0;
  private pass = 0;
  /** A finger's device: its text fields are never drawn under 16 px, below which iOS zooms the page to one in focus. */
  private readonly coarse = matchMedia("(pointer: coarse)").matches;
  /**
   * A field that takes the focus within a finger's press. A phone raises its keyboard only for a focus made inside a
   * press, and the field core asks for is not drawn until the next frame, when it takes the focus over with the keyboard up.
   */
  private readonly lure = Object.assign(document.createElement("input"), { tabIndex: -1, ariaHidden: "true" });

  constructor(root: HTMLElement, events: UiEvents) {
    this.root = root;
    this.events = events;
    root.textContent = "";
    this.page = new PanelSurface(root, events.dismissPanel);
    const held = this.held, send = this.send;
    let touchedButton: HTMLElement | null = null;
    let touchedEffect = "";
    const forward = (kind: number) => (e: PointerEvent) => {
      const el = (e.target as HTMLElement).closest?.<HTMLElement>("[data-k]");
      const onPage = el?.closest<HTMLElement>(".hud-page");
      const b = el ? this.bound.get(Number(el.dataset.k)) : undefined;
      const touch = e.pointerType === "touch";
      if (kind === 0) {
        touchedButton = null;
        touchedEffect = touch && onPage?.dataset.panel === "debug-audio" ? el?.title ?? "" : "";
      }
      if (onPage && el instanceof HTMLButtonElement && !b?.grab && (touch || el.classList.contains("panel-advance"))) {
        if (kind === 0 && touch) touchedButton = el;
        // Touch releases implicit capture just before its click.
        if (kind === 3 && e.type === "pointercancel") touchedButton = null;
        return;
      }
      const owner = held.get(e.pointerId);
      if (onPage && el && !b?.interactive && owner === undefined) {
        // A mouse over a panel's own ground still says so, so that what it hovered stops being hovered.
        if (kind === 2 && !touch && /\bpanel-(body|header)\b/.test(el.className)) send(2, Number(el.dataset.k), e.clientX, e.clientY + onPage.scrollTop, e.button, 0, modsOf(e));
        return;
      }
      const key = owner ?? Number(el?.dataset.k ?? 0);
      if (kind === 3 && owner === undefined) return;
      if (kind === 0 && el && b && (b.kind === K_DIAL || b.kind === K_HOLD || b.grab)) {
        held.set(e.pointerId, key);
        el.setPointerCapture(e.pointerId);
      }
      if (kind === 1 || kind === 3) held.delete(e.pointerId);
      const finger = touch ? Math.abs(e.pointerId) + 1 : 0, mods = modsOf(e);
      // A grab on a shelf is the shelves'; one on a panel page sends page points, as every press there does.
      if (key !== 0 && !((b?.shelf ?? 0) > 0 && this.shelves?.pointer(kind, e, key, !!b?.grab, b!.shelf, finger, mods))) send(kind, key, e.clientX + (el?.closest<HTMLElement>(".hud-shelf")?.scrollLeft ?? 0), e.clientY + (onPage?.scrollTop ?? 0), e.button, finger, mods);
      if (touch && kind < 2 && events.typing?.() && !(document.activeElement instanceof HTMLInputElement)) this.lure.focus();
    };
    this.lure.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;font-size:16px;pointer-events:none;border:0;padding:0";
    root.after(this.lure);
    root.addEventListener("pointerdown", forward(0));
    root.addEventListener("pointerup", forward(1));
    root.addEventListener("pointermove", forward(2));
    root.addEventListener("pointercancel", forward(3));
    // A right press on a held or grabbable node is the game's, so the browser's menu stays shut there, panel pages too.
    root.addEventListener("contextmenu", (e) => {
      const el = (e.target as HTMLElement).closest?.<HTMLElement>("[data-k]");
      const b = el ? this.bound.get(Number(el.dataset.k)) : undefined;
      if (b && (b.kind === K_HOLD || b.grab)) e.preventDefault();
    });
    document.addEventListener("lostpointercapture", forward(3));
    root.addEventListener("click", (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>("[data-k]");
      const key = Number(el?.dataset.k ?? 0);
      const type = (e as PointerEvent).pointerType;
      const touch = type === "touch" || (!type && e.detail > 0 && touchedButton === el);
      const pageButton = el instanceof HTMLButtonElement && el.closest(".hud-page");
      // A new sound may take the same row before the finger lifts.
      if (touch && touchedEffect && (touchedButton !== el || el?.title !== touchedEffect)) return;
      touchedButton = null;
      if (pageButton && e.button === 0 && (touch || (e.detail > 0 && el.classList.contains("panel-advance"))) && this.scale > 0 && key) {
        const y = (e.clientY + (el?.closest<HTMLElement>(".hud-page")?.scrollTop ?? 0)) / this.scale;
        events.pointer(0, key, e.clientX / this.scale, y, 0, touch ? 1 : 0, modsOf(e));
        events.pointer(1, key, e.clientX / this.scale, y, 0, touch ? 1 : 0, modsOf(e));
      } else if (e.detail === 0 && key) events.pointer(0, key, 0, 0, 0, 0, modsOf(e));
    });
  }

  /** Listened for on grabbable nodes alone, so no other scroll waits on it (Shelves.still). */
  private readonly still = (e: Event): void => this.shelves?.still(e);

  /** Sends a pointer event on, its position in client px. */
  private readonly send = (kind: number, key: number, x: number, y: number, button: number, finger: number, mods: number): void => {
    if (this.scale > 0) this.events.pointer(kind, key, x / this.scale, y / this.scale, button, finger, mods);
  };

  /** Fetches the shelves' code, once: the shell asks once the first frame is drawn, and a frame with a shelf asks. */
  askShelves(): void {
    if (this.shelves !== undefined) return;
    this.shelves = null;
    void import("./shelf.ts").then((m) => (this.shelves = new m.Shelves(this.root, this.send)), () => (this.shelves = undefined));
  }

  private readonly hideKept = (b: Bound, key: number): void => {
    b.el.style.display = "none";
    // Let go, a held pointer's press is cancelled (lostpointercapture), as it was when its node went.
    for (const id of this.held.keys()) if (this.held.get(id) === key && b.el.hasPointerCapture(id)) b.el.releasePointerCapture(id);
  };

  private readonly dropKept = (b: Bound): void => b.el.remove();

  /** Scales so the canvas is `heightPx` tall. Writes only what changed. */
  apply(f: UiFrame, heightPx: number): void {
    const scale = heightPx / f.height;
    let unseen = this.bound.size - this.kept;
    this.scale = scale;
    const pass = ++this.pass;
    if (f.shelfCount) this.askShelves();
    this.shelves?.apply(f, scale);
    this.page.apply(f.panelPage, scale);
    if (f.diagnosticPage) this.diagnostics ??= new PanelSurface(this.root, this.events.dismissPanel);
    this.diagnostics?.apply(f.diagnosticPage, scale);
    if (f.sidePage) this.side ??= new PanelSurface(this.root, this.events.dismissPanel);
    this.side?.apply(f.sidePage, scale);
    if (f.midPage) this.mid ??= new PanelSurface(this.root, this.events.dismissPanel);
    this.mid?.apply(f.midPage, scale);
    if (document.activeElement === this.lure && !this.events.typing?.()) this.lure.blur();
    for (let i = 0; i < f.count; i++) {
      const n = f.nodes[i]!;
      const box = n.shelf > 0 && n.shelf <= f.shelfCount ? f.shelves[n.shelf - 1]! : null, shelf = box && this.shelves?.surfaces[n.shelf - 1];
      // Until its shelf's code has come, a shelf's node is not drawn.
      if (box && !shelf) continue;
      let b = this.bound.get(n.key);
      if (b?.hidden) {
        b.hidden = false;
        this.kept--;
        b.el.style.display = "";
      } else if (b && b.seen !== pass) unseen--;
      if (b && b.kind !== n.kind) {
        b.el.remove();
        b = undefined;
      }
      b ??= this.create(n);
      b.seen = pass;
      b.shelf = shelf ? n.shelf : 0;
      // A shelf's content is placed from the shelf's corner.
      const x = shelf ? n.x - box!.x : n.x, y = shelf ? n.y - box!.y : n.y;
      const diagnostic = f.diagnosticPage && i >= f.diagnosticPage.start && i < f.diagnosticPage.end;
      const side = f.sidePage && i >= f.sidePage.start && i < f.sidePage.end;
      const mid = f.midPage && i >= f.midPage.start && i < f.midPage.end;
      const parent = shelf ? shelf.content : diagnostic ? this.diagnostics!.content : side ? this.side!.content : mid ? this.mid!.content : f.panelPage && i >= f.panelPage.start && i < f.panelPage.end ? this.page.content : this.root;
      if (b.el.parentElement !== parent) parent.append(b.el);
      if (b.el.className !== (n.panelClass ?? "")) {
        b.el.className = n.panelClass ?? "";
        if (b.el.classList.contains("panel-toggle")) b.el.setAttribute("aria-pressed", String(b.el.classList.contains("panel-selected")));
        else b.el.removeAttribute("aria-pressed");
      }
      const s = b.el.style;
      const rescaled = b.scale !== scale;
      b.scale = scale;
      if (rescaled || b.x !== x || b.y !== y) {
        b.x = x;
        b.y = y;
        s.transform = `translate(${x * scale}px,${y * scale}px)`;
      }
      if (rescaled || b.w !== n.w) {
        b.w = n.w;
        s.width = `${n.w * scale}px`;
      }
      if (rescaled || b.h !== n.h) {
        b.h = n.h;
        s.height = s.lineHeight = `${n.h * scale}px`;
      }
      if (rescaled || b.style !== n.style || b.tint !== n.tint) {
        b.style = n.style;
        b.tint = n.tint;
        b.image = undefined;
        const st = STYLES[n.style]!;
        s.background = n.tint >= 0 ? rgb(n.tint) : (st.fill & 255) === 0 ? "none" : rgba(st.fill);
        // A sight's lens: the fill only outside its round hole, or its two (style.ts Style.lens).
        s.maskImage = LENS[st.lens ?? 0]!; s.maskComposite = "intersect";
        s.color = rgb(st.ink);
        s.fontSize = `${this.coarse && (n.kind === K_INPUT || n.kind === K_SECRET) ? Math.max(16, st.font * scale) : st.font * scale}px`;
        s.fontFamily = st.sans ? "Hud, Arial, sans-serif" : "ui-monospace, Menlo, Consolas, monospace";
        s.textAlign = st.align === 1 ? "center" : st.align === 2 ? "right" : "left";
        s.textShadow = st.shadow ? "0 1px 2px #000" : "none";
        if (b.fill) b.fill.style.background = rgb(st.ink);
      }
      if (b.alpha !== n.alpha) {
        b.alpha = n.alpha;
        s.opacity = String(n.alpha);
      }
      if (n.kind === K_INPUT || n.kind === K_SECRET || n.kind === K_SLIDER) {
        const field = b.el as HTMLInputElement;
        // Integer native steps keep both endpoints reachable, including fractions such as sensitivity's 1/28.
        const value = n.kind === K_SLIDER ? String(Math.round(n.value/n.step)) : n.text;
        if (n.kind === K_SLIDER && field.max !== String(Math.round(1/n.step))) field.max = String(Math.round(1/n.step));
        if ((n.kind !== K_SLIDER || b.value !== n.value) && field.value !== value) field.value = value;
        b.value = n.value;
        if (n.kind === K_SLIDER && b.text !== n.text) field.setAttribute("aria-valuetext", n.text);
        b.text = n.text;
      } else if (b.text !== n.text || b.runs !== n.runs) {
        b.text = n.text;
        b.runs = n.runs;
        if (!b.fill && n.kind !== K_IMAGE) {
          if (n.runs) spans(b.el, n.runs);
          else b.el.textContent = n.text;
        }
      }
      if (b.fill && b.value !== n.value) {
        b.value = n.value;
        b.fill.style.width = `${Math.max(0, Math.min(1, n.value)) * 100}%`;
      }
      if (n.kind === K_IMAGE) {
        const image = f.images[n.image];
        const w = n.sw || image?.width || 1, h = n.sh || image?.height || 1;
        if (image && (b.image !== image || b.version !== image.version || b.sx !== n.sx || b.sy !== n.sy || b.sw !== w || b.sh !== h)) {
          b.image = image; b.version = image.version;
          b.sx = n.sx; b.sy = n.sy; b.sw = w; b.sh = h;
          const canvas = b.el as HTMLCanvasElement;
          if (image.paint) {
            s.background = "none";
            s.imageRendering = "auto";
            // Setting a canvas's size clears it.
            canvas.width = image.width; canvas.height = image.height;
            image.paint(canvas.getContext("2d")!);
          } else if (image.url) {
            if (canvas.width !== 1) canvas.width = 1;
            s.background = `url("${image.url}") ${n.sx / Math.max(1, image.width - w) * 100}% ${n.sy / Math.max(1, image.height - h) * 100}% / ${image.width / w * 100}% ${image.height / h * 100}% no-repeat`;
            s.imageRendering = "auto";
          } else {
            s.background = "none";
            s.imageRendering = image.smooth ? "auto" : "pixelated";
            if (canvas.width !== w) canvas.width = w;
            if (canvas.height !== h) canvas.height = h;
            canvas.getContext("2d")!.putImageData(new ImageData(image.data as Uint8ClampedArray<ArrayBuffer>, image.width, image.height), -n.sx, -n.sy, n.sx, n.sy, w, h);
          }
        }
      }
      if (b.round !== n.round) {
        b.round = n.round;
        s.borderRadius = n.round ? "50%" : "";
      }
      if (b.grab !== n.grab) {
        b.grab = n.grab;
        // The browser adds one listener once, however often it is asked.
        if (n.grab) b.el.addEventListener("touchmove", this.still, { passive: false });
      }
      if (b.interactive !== n.interactive) {
        b.interactive = n.interactive;
        s.pointerEvents = n.interactive ? "auto" : "none";
        if (n.kind === K_BUTTON) {
          (b.el as HTMLButtonElement).tabIndex = n.interactive ? 0 : -1;
          b.el.setAttribute("aria-disabled", String(!n.interactive));
        }
      }
      const label = n.label || n.text;
      if (b.label !== label) {
        b.label = label; b.el.title = n.label; b.el.setAttribute("aria-label", label);
        if (n.kind === K_INPUT && n.panelClass === "panel-search") (b.el as HTMLInputElement).placeholder = label;
      }
      if (b.order !== i) {
        b.order = i;
        s.zIndex = String(i);
      }
      if (n.focus && document.activeElement !== b.el) b.el.focus();
    }
    if (unseen) this.kept = keepHidden(this.bound, pass, this.kept, KEEP_HIDDEN, this.hideKept, this.dropKept);
  }

  /** For the self-check. Counts elements that are not where core placed them, to the pixel. */
  misplaced(f: UiFrame): number {
    let bad = this.bound.size - this.kept === f.count ? 0 : 1;
    for (let i = 0; i < f.count; i++) {
      const n = f.nodes[i]!;
      const el = this.bound.get(n.key)?.el;
      const r = el?.getBoundingClientRect();
      const s = this.scale;
      const offset = el?.closest<HTMLElement>(".hud-page")?.scrollTop ?? 0, along = el?.closest<HTMLElement>(".hud-shelf")?.scrollLeft ?? 0;
      if (!r || Math.abs(r.left + along - n.x * s) > 1 || Math.abs(r.top + offset - n.y * s) > 1 || Math.abs(r.width - n.w * s) > 1 || Math.abs(r.height - n.h * s) > 1) bad++;
    }
    return bad;
  }

  private create(n: UiNode): Bound {
    const typed = n.kind === K_INPUT || n.kind === K_SECRET || n.kind === K_SLIDER;
    const el = document.createElement(typed ? "input" : n.kind === K_IMAGE ? "canvas" : n.kind === K_BUTTON ? "button" : "div");
    if (n.kind === K_BUTTON) { (el as HTMLButtonElement).type = "button"; el.tabIndex = -1; }
    let fill: HTMLElement | null = null;
    if (n.kind === K_BAR) {
      fill = document.createElement("div");
      fill.style.height = "100%";
      el.append(fill);
    } else if (typed) {
      const field = el as HTMLInputElement;
      if (n.kind === K_SLIDER) { field.type = "range"; field.min = "0"; field.step = "1"; }
      if (n.kind === K_SECRET) field.type = "password";
      field.spellcheck = false;
      field.autocomplete = "off";
      field.addEventListener("input", bindTextInput(n, field, this.events));
    } else if (n.kind === K_IMAGE) el.style.imageRendering = "pixelated";
    else if (n.kind === K_DIAL) { el.style.touchAction = "none"; el.style.cursor = "grab"; }
    el.dataset.k = String(n.key);
    el.style.pointerEvents = "none";
    this.root.append(el);
    const b: Bound = { el, fill, kind: n.kind, scale: 0, x: NaN, y: NaN, w: NaN, h: NaN, style: -1, text: "", runs: null, label: "", value: NaN, version: 0, sx: -1, sy: -1, sw: 0, sh: 0, interactive: false, tint: -2, alpha: 1, round: false, order: -1, seen: 0, hidden: false, grab: false, shelf: 0 };
    this.bound.set(n.key, b);
    return b;
  }
}
