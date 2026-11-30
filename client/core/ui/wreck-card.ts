import type { Registry } from "../../../shared/content/registry.ts";
import { FLAG_BLUEPRINT } from "../../../shared/sim/items.ts";
import type { ClientSession } from "../session.ts";
import { itemLabel } from "./item-words.ts";
import { K_BUTTON, K_PANEL, K_TEXT, type UiFrame } from "./nodes.ts";
import { panelClearance } from "./panel-page.ts";
import { S_BUTTON, S_LABEL, S_PANEL, S_SLOT } from "./style.ts";
import type { TakeAll } from "./take-all.ts";

export const KEY_WRECK_CLOSE = 23100;
const CHROME = KEY_WRECK_CLOSE + 1;
export const KEY_WRECK_STACK = 1200000;
const STRIDE = 4;
const upper = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

type OpenBox = NonNullable<ClientSession["open"]>;

export function wreckSlot(key: number): number {
  const delta = key - KEY_WRECK_STACK;
  return delta >= 0 && delta % STRIDE === 0 ? delta / STRIDE : -1;
}

function sourceTitle(source: OpenBox, reg: Registry): string {
  if (source.name !== "wreck") return upper(source.name);
  const def = reg.defs[source.kind!];
  const mesh = def?.type === "structure" ? def.mesh?.split(":").pop() : "";
  const model = mesh?.match(/^(.+?)_(?:abandoned|stripped|shell)(?:_|$)/)?.[1];
  return model ? "Abandoned " + model.replaceAll("_", " ") : "Wreck";
}

/** Taken stacks keep their place until the survivor leaves this particular wreck. */
export class WreckCard {
  private source: OpenBox | null = null;
  private readonly seen = new Map<number, { item: number; blueprint: boolean }>();

  build(
    f: UiFrame,
    box: OpenBox,
    reg: Registry,
    touch: boolean,
    full: boolean,
    taking: TakeAll,
    titleKey: number,
    takeKey: number,
    id = "wreck",
  ): void {
    if (this.source !== box) {
      this.source = box;
      this.seen.clear();
    }
    const inv = box.inventory;
    let left = 0;
    for (let i = 0; i < inv.cap; i++) {
      const item = inv.item[i]!;
      if (!item) continue;
      left++;
      const blueprint = (inv.flags[i]! & FLAG_BLUEPRINT) !== 0;
      const seen = this.seen.get(i);
      if (seen?.item !== item || seen.blueprint !== blueprint) this.seen.set(i, { item, blueprint });
    }

    const unit = f.unit,
      css = (px: number): number => px / unit;
    const windowW = f.width * unit,
      windowH = f.height * unit;
    const phone = windowW <= 560,
      short = windowH <= 540;
    const edge = css(phone ? 14 : Math.max(22, Math.min(84, windowW * 0.04)));
    const w = Math.min(css(phone ? 390 : 424), f.width - f.left - f.right - 2 * edge);
    const x = phone ? f.left + (f.width - f.left - f.right - w) / 2 : f.width - f.right - edge - w;
    const top = f.top + css(short ? 10 : phone ? Math.min(110, windowH * 0.14) : Math.max(82, Math.min(330, windowH * 0.31)));
    const identityH = css(short ? 68 : 80),
      barH = css(49),
      headH = identityH + barH;
    const pad = css(phone ? 13 : 18),
      gap = css(5),
      slotH = css(short ? 100 : phone ? 112 : 122);
    const slotW = (w - pad * 2 - gap) / 2,
      rows = Math.ceil(this.seen.size / 2);
    const bodyH = css(10 + 20) + (rows ? rows * slotH + (rows - 1) * gap : css(29));
    const bottom = top + headH + bodyH;
    const start = f.count,
      title = id === "wreck" ? sourceTitle(box, reg) : upper(box.name || "Supply drop");

    const node = (key: number, kind: number, nx: number, ny: number, nw: number, nh: number, cls: string, text = "") => {
      const n = f.add(key, kind, nx, ny, nw, nh, kind === K_BUTTON ? S_BUTTON : kind === K_TEXT ? S_LABEL : S_PANEL);
      n.text = text;
      n.panelClass = cls;
      return n;
    };
    const icon = (key: number, nx: number, ny: number, size: number, owner: string) => f.picture(key, nx, ny, size, size, S_LABEL, owner);

    node(CHROME, K_PANEL, x, top, w, headH, "panel-header");
    node(CHROME + 1, K_PANEL, x, top + headH, w, bodyH, "panel-body");
    node(
      CHROME + 2,
      K_TEXT,
      x + css(23),
      top + css(short ? 5 : 12),
      w - css(82),
      css(20),
      "wreck-eyebrow",
      id === "wreck" ? "Wreck inventory" : id === "supply-drop" ? "Supply inventory" : "Container inventory",
    );
    node(titleKey, K_TEXT, x + css(23), top + css(short ? 22 : 29), w - css(83), css(43), "panel-title", title);
    const close = node(KEY_WRECK_CLOSE, K_BUTTON, x + w - css(58), top + css(9), css(44), css(44), "wreck-close");
    close.label = "Close " + title;
    close.interactive = true;
    if (!icon(CHROME + 3, x + w - css(47), top + css(20), css(22), "ui:glyph-close")) close.text = "×";
    const by = top + identityH;
    node(CHROME + 4, K_PANEL, x, by, w, barH, "wreck-toolbar");
    const summary = left ? left + (left === 1 ? " stack" : " stacks") : id === "wreck" ? "Wreck empty" : "Container empty";
    node(CHROME + 5, K_TEXT, x + css(22), by + css(3), w - css(160), css(21), "panel-label", summary);
    const help = !left ? "All stacks taken." : full ? "Your bag is full." : taking.busy ? "Moving stacks…" : "Select a stack to take it.";
    node(CHROME + 6, K_TEXT, x + css(22), by + css(23), w - css(156), css(21), "wreck-detail", help);
    const aw = css(123),
      take = node(takeKey, K_BUTTON, x + w - aw, by, aw, barH, "panel-action wreck-action", "Take all");
    take.interactive = !!left && !full;
    take.alpha = take.interactive ? 1 : 0.5;
    icon(CHROME + 7, x + w - aw + css(19), by + css(13), css(24), "ui:glass-bag");

    let display = 0;
    for (const [slot, saved] of this.seen) {
      const sx = x + pad + (display % 2) * (slotW + gap);
      const sy = top + headH + css(10) + Math.floor(display++ / 2) * (slotH + gap);
      const label = upper(itemLabel(reg, saved.item)) + (saved.blueprint ? " blueprint" : "");
      const key = KEY_WRECK_STACK + STRIDE * slot;
      const present = !!inv.item[slot],
        count = present ? "×" + inv.count[slot] : "Taken";
      const button = node(key, K_BUTTON, sx, sy, slotW, slotH, "panel-slot");
      button.label = present ? "Take " + inv.count[slot] + " " + label : label + " taken";
      button.interactive = present && !full;
      const size = Math.min(css(short ? 60 : 80), slotH - css(32));
      const pic = icon(key + 1, sx + (slotW - size) / 2, sy + css(6), size, "ui:inspect/" + reg.ids[saved.item]);
      if (pic) {
        pic.panelClass = "wreck-art";
        pic.alpha = present ? 1 : 0.35;
      } else {
        const swatch = f.add(key + 1, K_PANEL, sx + (slotW - css(28)) / 2, sy + (slotH - css(45)) / 2, css(28), css(28), S_SLOT);
        swatch.tint = 0x66859b;
      }
      node(key + 2, K_TEXT, sx + css(7), sy + css(3), slotW - css(17), css(23), "wreck-count", count);
      node(key + 3, K_TEXT, sx + css(11), sy + slotH - css(31), slotW - css(20), css(26), "wreck-name", label);
    }
    f.panelPage = { id, label: title, start, end: f.count, bottom, clearance: panelClearance(f, touch), hasClose: true, visit: box };
  }
}
