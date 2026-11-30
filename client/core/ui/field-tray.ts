// The keyboard dock rests over the belt. Its available routes come from the same leaves as the thumb wheels.
import { K_BUTTON, K_PANEL, fitText, type UiFrame } from "./nodes.ts";
import { S_HUD_HIT, S_HUD_KEY, S_LABEL, S_MENU_NOTE, S_PANEL, S_TITLE } from "./style.ts";

const titles = { emblem: "Field destinations", actions: "Field actions", moves: "Movement", whistles: "Creature whistles", kit: "Field kit", gestures: "Quick gestures" };
const bindings: Record<string, string> = { jump: "Space", crouch: "C", prone: "X", reload: "R", melee: "G", view: "V" };
interface Choice { id: string; label: string; art: string }

export function fieldHint(id: string, enabled: boolean): string {
  switch (id) {
    case "drink": return enabled ? "Filled vessel" : "Needs a filled vessel";
    case "eat": return enabled ? "Berries in pack" : "Needs berries";
    case "spyglass": return enabled ? "On your hotbar" : "Needs a hotbar spyglass";
    case "attack-target": return enabled ? "Tames in whistle range" : "Aim at a target";
    case "follow": case "stay": return "Tames in whistle range";
    case "wave": case "point": case "salute": return enabled ? "" : "Gesture unavailable";
    default: return "";
  }
}

export function fieldTray(f: UiFrame, page: keyof typeof titles, entries: readonly Choice[], focus: number,
  leaf: number, topKeys: number, anchor: number, foot: number, available: (choice: Choice) => boolean): void {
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
    const key = bindings[choice.id];
    if (key) f.text(k + 300, left + 5 * u, top + 12 * u, 35 * u, S_HUD_KEY, key);
    else if (!choice.art.startsWith("glyph-")) f.picture(k + 300, left + 5 * u, top + 5 * u, 34 * u, 34 * u, S_LABEL, "ui:glass-" + choice.art);
    const pad = choice.art.startsWith("glyph-") && !key ? 7 * u : 43 * u, text = cw - pad - 7 * u;
    f.text(k + 400, left + pad, top + (hint ? 3 : 11) * u, text, S_LABEL, fitText(choice.label, text, S_LABEL));
    if (hint) f.text(k + 200, left + pad, top + 24 * u, text, S_MENU_NOTE, fitText(hint, text, S_MENU_NOTE));
  });
}
