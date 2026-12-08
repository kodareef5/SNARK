import type { PanelPage } from "../core/ui/nodes.ts";

/** The body of one menu scrolls over the fixed world and HUD. Core still places and owns its nodes. */
export class PanelSurface {
  private visit?: object;
  private scrollRequest?: number;
  private outside?: { pointer: number; x: number; y: number; scroll: number; released: boolean };
  readonly viewport = document.createElement("div");
  readonly content = document.createElement("div");

  constructor(root: HTMLElement, dismiss: (id: string) => void) {
    this.viewport.className = "hud-page";
    this.viewport.setAttribute("role", "dialog");
    this.viewport.setAttribute("aria-modal", "true");
    this.viewport.tabIndex = -1;
    this.content.className = "hud-page-content";
    this.viewport.append(this.content);
    this.viewport.hidden = true;
    root.append(this.viewport);

    const outside = (target: EventTarget | null) => target === this.content || target === this.viewport;
    const check = (e: PointerEvent) => {
      const tap = this.outside;
      if (tap && (e.pointerId !== tap.pointer || Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 8 || this.viewport.scrollTop !== tap.scroll)) this.outside = undefined;
    };
    this.viewport.addEventListener("pointerdown", e => {
      // The scrollbar belongs to the document, including its empty track.
      this.outside = e.isPrimary && e.button === 0 && outside(e.target) && e.clientX < this.viewport.clientWidth
        ? { pointer: e.pointerId, x: e.clientX, y: e.clientY, scroll: this.viewport.scrollTop, released: false } : undefined;
    });
    this.viewport.addEventListener("pointermove", check);
    this.viewport.addEventListener("pointercancel", () => { this.outside = undefined; });
    this.viewport.addEventListener("pointerup", e => {
      check(e);
      if (this.outside) this.outside.released = outside(document.elementFromPoint(e.clientX, e.clientY));
    });
    this.viewport.addEventListener("click", e => {
      const tap = this.outside, id = this.viewport.dataset.panel;
      this.outside = undefined;
      if (!tap?.released || !id || !outside(e.target) || tap.scroll !== this.viewport.scrollTop) return;
      e.preventDefault();
      dismiss(id);
    });
  }

  apply(page: PanelPage | null, scale: number): void {
    if (!page) {
      if (!this.viewport.hidden) {
        this.viewport.hidden = true;
        delete this.viewport.dataset.panel;
        this.visit = undefined;
      }
      return;
    }
    this.viewport.toggleAttribute("data-nonmodal", Boolean(page.nonmodal));
    const modal = String(!page.nonmodal);
    if (this.viewport.getAttribute("aria-modal") !== modal) this.viewport.setAttribute("aria-modal", modal);
    const fresh = this.viewport.dataset.panel !== page.id || this.visit !== page.visit;
    if (fresh) {
      this.outside = undefined;
      this.visit = page.visit;
      this.scrollRequest = undefined;
      this.viewport.dataset.panel = page.id;
      this.viewport.hidden = false;
      this.viewport.scrollTop = 0;
      if (!page.nonmodal) this.viewport.focus({ preventScroll: true });
    }
    if (this.viewport.getAttribute("aria-label") !== page.label) this.viewport.setAttribute("aria-label", page.label);
    const foot = page.foot ? Math.round(page.foot * scale) + "px" : "";
    if (this.viewport.style.bottom !== foot) {
      this.viewport.style.bottom = foot;
      this.viewport.toggleAttribute("data-foot", !!foot);
    }
    // The content keeps its place on the screen: it starts above the viewport by the band left uncovered.
    const head = page.head ? Math.round(page.head * scale) + "px" : "";
    if (this.viewport.style.top !== head) {
      this.viewport.style.top = head;
      this.content.style.marginTop = head && "-" + head;
    }
    const height = Math.ceil((page.bottom + page.clearance) * scale) + "px";
    if (this.content.style.height !== height) this.content.style.height = height;
    if (page.scrollRequest !== undefined && page.scrollRequest !== this.scrollRequest) {
      this.scrollRequest = page.scrollRequest;
      this.viewport.scrollTop = scale * page.scrollRequest;
    }
    page.onScroll?.(this.viewport.scrollTop / scale);
    const z = String(page.start);
    if (this.viewport.style.zIndex !== z) this.viewport.style.zIndex = z;
  }
}
