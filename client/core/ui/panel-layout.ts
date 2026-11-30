// Panel geometry is measured in CSS pixels so a phone and a desktop keep the same touch targets.
import { K_BUTTON, K_INPUT, K_PANEL, K_SECRET, K_TEXT, type UiFrame } from "./nodes.ts";
import { panelClearance } from "./panel-page.ts";
import { S_HUD_HIT, S_LABEL, S_MENU_HEADING, S_MENU_NOTE, S_PANEL, S_SWATCH, S_TITLE } from "./style.ts";

export function panelBox(f: UiFrame, width: number, left: boolean, top: number) {
  const unit = f.unit || 1;
  const usable = (f.width - f.left - f.right) * unit;
  const edge = (usable < 640 ? 12 : Math.min(80, usable * .04)) / unit;
  const w = Math.min(width / unit, f.width - f.left - f.right - 2 * edge);
  return { x: left ? f.left + edge : f.width - f.right - edge - w, y: f.top + top / unit, w, u: 1 / unit };
}

export function panelField(f: UiFrame, key: number, x: number, y: number, w: number, h: number, header = false) {
  const n = f.add(key, K_PANEL, x, y, w, h, S_PANEL);
  n.panelClass = header ? "panel-header" : "panel-body";
  return n;
}

export function panelWords(f: UiFrame, key: number, x: number, y: number, w: number, text: string, type: "label" | "title" | "muted" = "label") {
  const n = f.text(key, x, y, w, type === "title" ? S_MENU_HEADING : type === "muted" ? S_MENU_NOTE : S_LABEL, text);
  n.panelClass = "panel-" + type;
  n.h = (type === "title" ? 34 : 22) / (f.unit || 1);
  return n;
}

export function panelButton(f: UiFrame, key: number, x: number, y: number, w: number, h: number, text: string, enabled = true, active = false) {
  const n = f.add(key, K_BUTTON, x, y, w, h, S_HUD_HIT);
  n.panelClass = active ? "panel-action panel-selected" : "panel-action";
  n.text = n.label = text;
  n.interactive = enabled;
  if (!enabled) n.alpha = .58;
  return n;
}

export function finishPanel(f: UiFrame, id: string, label: string, start: number, bottom: number, touch: boolean): void {
  f.panelPage = { id, label, start, end: f.count, bottom, clearance: panelClearance(f, touch) };
}

/** Preserve map gestures and live controls while giving the existing instruments their glass frame. */
export function instrumentSkin(f: UiFrame, start: number): void {
  for (let i = start; i < f.count; i++) {
    const n = f.nodes[i]!;
    if (n.panelClass) continue;
    if (n.kind === K_PANEL && n.style === S_PANEL) n.panelClass = "instrument-glass";
    else if (n.kind === K_BUTTON && n.text && n.style !== S_SWATCH) {
      n.panelClass = n.tint >= 0 ? "instrument-key instrument-chosen" : "instrument-key";
    } else if (n.kind === K_INPUT || n.kind === K_SECRET) n.panelClass = "instrument-input";
    else if (n.kind === K_TEXT && n.style === S_TITLE) n.panelClass = "instrument-title";
  }
}
