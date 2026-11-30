import type { PanelPage } from "../core/ui/nodes.ts";

/** The body of one menu scrolls over the fixed world and HUD. Core still places and owns its nodes. */
export class PanelSurface {
  private visit?: object;
  private scrollRequest?: number;
  readonly viewport = document.createElement("div");
  readonly content = document.createElement("div");

  constructor(root: HTMLElement) {
    this.viewport.className = "hud-page";
    this.viewport.setAttribute("role", "dialog");
    this.viewport.setAttribute("aria-modal", "true");
    this.viewport.tabIndex = -1;
    this.content.className = "hud-page-content";
    this.viewport.append(this.content);
    this.viewport.hidden = true;
    root.append(this.viewport);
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
      this.visit = page.visit;
      this.scrollRequest = undefined;
      this.viewport.dataset.panel = page.id;
      this.viewport.hidden = false;
      this.viewport.scrollTop = 0;
      if (!page.nonmodal) this.viewport.focus({ preventScroll: true });
    }
    if (this.viewport.getAttribute("aria-label") !== page.label) this.viewport.setAttribute("aria-label", page.label);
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
