// The keyboard dock rests over the belt. Its available routes come from the same leaves as the thumb wheels.
import { line } from "./dock-visual.ts";
import { K_BUTTON, K_PANEL, fitText, lineHeight, textWidth, type UiFrame } from "./nodes.ts";
import { S_HUD_HIT, S_HUD_KEY, S_LABEL, S_MENU_NOTE, S_PANEL, S_TITLE } from "./style.ts";

const titles = { emblem: "Field destinations", actions: "Field actions", moves: "Movement", whistles: "Creature whistles", kit: "Field kit", gestures: "Quick gestures" };
/** The key that does a leaf's work from play, as on the tab rail too. A leaf without one shows the digit that picks it in its tray. */
export const bindings: Record<string, string> = {
  jump: "Space", crouch: "C", prone: "X", reload: "R", melee: "G", view: "V", follow: "J", stay: "U", "attack-target": ".",
  bag: "I", craft: "⇧I", survivor: "P", engrams: "⇧P", map: "M", radio: "↵", tribe: "\\", shop: "⇧O", settings: "O",
};
interface Choice { id: string; label: string; art: string }

export function fieldHint(id: string, enabled: boolean): string {
  switch (id) {
    case "ee": return "Autopilot";
    case "drink": return enabled ? "Filled vessel" : "Needs a filled vessel";
    case "eat": return enabled ? "Berries in pack" : "Needs berries";
    case "spyglass": return enabled ? "On your hotbar" : "Needs a hotbar spyglass";
    case "build": return enabled ? "" : "Needs a building piece";
    case "attack-target": return enabled ? "Tames in whistle range" : "Aim at a target";
    case "follow": case "stay": return "Tames in whistle range";
    case "wave": case "point": case "salute": return enabled ? "" : "Gesture unavailable";
    default: return "";
  }
}

/** A key's name on a small plate, its top-right corner at `right`, `top`, as `key` + 500 and + 600. Returns its width. */
export function badge(f: UiFrame, key: number, right: number, top: number, text: string): number {
  const w = Math.ceil(textWidth(text, S_HUD_KEY)) + 5;
  line(f, key + 500, right - w, top, w, lineHeight(S_HUD_KEY), 0x0b2438, .8);
  f.text(key + 600, right - w + 2, top, w, S_HUD_KEY, text);
  return w;
}

/** `badges`: each leaf shows its key in a corner, as on a keyboard and mouse. */
export function fieldTray(f: UiFrame, page: keyof typeof titles, entries: readonly Choice[], focus: number,
  leaf: number, topKeys: number, anchor: number, foot: number, available: (choice: Choice) => boolean, badges: boolean): void {
  const u = 1 / f.unit, room = f.width - f.left - f.right - 12 * u;
  const cols = Math.min(entries.length || 1, room > 540 * u && entries.length > 4 ? 3 : 2);
  const w = Math.min(room, cols * 182 * u), inset = 12 * u, row = 49 * u;
  const h = 46 * u + row * Math.ceil(entries.length / cols) + 8 * u;
  const x = Math.max(f.left + 6 * u, Math.min(f.width - f.right - w - 6 * u, page === "emblem" ? anchor : anchor - w));
  const y = Math.max(f.top + 4 * u, foot - h);
  f.add(topKeys, K_PANEL, x, y, w, h, S_PANEL).panelClass = "instrument-glass";
  f.text(topKeys + 1, x + inset, y + 9 * u, w - inset * 2, S_TITLE, titles[page]).panelClass = "instrument-title";
  const cw = (w - inset * 2) / cols;
  entries.forEach((choice, i) => {
    const enabled = available(choice), col = i % cols, r = Math.floor(i / cols);
    const left = x + inset + col * cw, top = y + 43 * u + r * row, k = leaf + i;
    const box = f.add(k, K_BUTTON, left, top, cw - 4 * u, row - 3 * u, S_HUD_HIT);
    box.panelClass = i === focus ? "instrument-key instrument-chosen" : "instrument-key";
    const hint = fieldHint(choice.id, enabled);
    box.label = choice.label + (hint ? " · " + hint : "") + (!enabled ? " (unavailable)" : "");
    box.interactive = true;
    box.alpha = enabled ? 1 : .64;
    const glyph = choice.art.startsWith("glyph-");
    if (choice.art === "ee") f.add(k + 300, K_PANEL, left + 5 * u, top + 5 * u, 34 * u, 34 * u, S_LABEL).panelClass = "ee-orb";
    else if (!glyph) f.picture(k + 300, left + 5 * u, top + 5 * u, 34 * u, 34 * u, S_LABEL, "ui:glass-" + choice.art);
    const key = badges ? bindings[choice.id] ?? (i < 10 ? String((i + 1) % 10) : "") : "";
    const pad = glyph ? 7 * u : 43 * u, text = cw - pad - 7 * u;
    const words = text - (key ? badge(f, k, left + cw - 6 * u, top + 3 * u, key) : 0);
    f.text(k + 400, left + pad, top + (hint ? 3 : 11) * u, words, S_LABEL, fitText(choice.label, words, S_LABEL));
    if (hint) f.text(k + 200, left + pad, top + 24 * u, text, S_MENU_NOTE, fitText(hint, text, S_MENU_NOTE));
  });
}
