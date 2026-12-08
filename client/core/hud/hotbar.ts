// The hotbar at the bottom, and over it the line that says what is loaded (the action widget fills that line).

import type { ItemDef } from "../../../shared/content/defs.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { FLAG_BLUEPRINT, HOTBAR_SLOTS, QUALITY_MUL, type Inventory } from "../../../shared/sim/items.ts";
import type { BeltView } from "../ui/touch-dock.ts";
import { K_PANEL, fitText, lineHeight, wrapText } from "../ui/nodes.ts";
import { line } from "../ui/dock-visual.ts";
import { glass } from "../ui/skin.ts";
import { S_HUD_COUNT, S_HUD_HIT, S_HUD_KEY, S_LABEL, S_MENU_HEADING, S_PROMPT, S_SLOT_TEXT } from "../ui/style.ts";
import { hotbarCell, hotbarLeft, hotbarTop } from "./layout.ts";
import { band, type HudWidget } from "./widget.ts";

/** The line that says what is loaded. */
export const KEY_AMMO = 35;
/** The line over it with a piece in hand: what the preview says of the piece. */
export const KEY_BUILD_SAYS = 9480;
export const KEY_PLACEMENT = 9481;
/** Per hotbar slot: its place, its picture and its count. The dock draws the slots' hit boxes (ui/field-dock.ts). */
export const KEY_HOTBAR = 40;
/** The held slot's glow, each slot's number, and the rail with its dividers and condition lines. */
export const KEY_HOTBAR_LIT = 9460;
export const KEY_HOTBAR_NUMBER = 9470;
export const KEY_HOTBAR_RAIL = 17400;

/** label is the first letters of the item's name. number is a count, or the rounds loaded. */
export interface HotbarCell {
  label: string;
  /** 0xRRGGBB, or -1 for an empty slot. */
  tint: number;
  number: string;
  /** The item's content id, which its picture is found by (ui/hud.ts). */
  id?: string;
  name?: string;
  condition?: number;
  worn?: boolean;
}

export interface HotbarModel {
  /** Empty for a body that has no hotbar. `held` is the slot in hand, or -1. */
  hotbar: HotbarCell[];
  held: number;
  /** The loaded ammunition, the rounds in the weapon, and those carried. "" for a weapon that takes none. */
  ammo: string;
  /** With a piece in hand, what the preview says of it: how well it would stand. */
  buildSays: string;
  buildTitle: string;
  buildStatus: string;
  /** The card's lines of what is carried and can be made, and of what is being made (build-strip.ts). */
  buildStock: string;
  buildMaking: string;
  /** The slot under a thumb sliding along the dock, or -1: the dock sets it. Each slot grows toward it by touch. */
  dockPreview: number;
  /** By touch, how the shelf stands this frame: the dock's rims set it. */
  dockBelt: BeltView | null;
  /** The frame's time, which the dock's rims move by. */
  hotbarNow: number;
}

/** `spend` of `spendItem` in the held slot are set down and not yet taken from it by the server (predict-build.ts): the count shows without them. */
export function fillHotbar(m: HotbarModel, inv: Inventory | null, held: number, reg: Registry, palette: Uint8Array, spendItem = 0, spend = 0): void {
  const first = inv ? inv.hotbar : -1;
  m.held = held;
  if (first < 0) {
    m.hotbar.length = 0;
    return;
  }
  for (let i = 0; i < HOTBAR_SLOTS; i++) {
    const cell = (m.hotbar[i] ??= { label: "", tint: -1, number: "" });
    const item = inv!.item[first + i]!;
    const def = item === 0 ? null : (reg.defs[item] as ItemDef | null);
    if (!def) {
      cell.label = "";
      cell.tint = -1;
      cell.number = "";
      cell.id = "";
      cell.name = "";
      cell.condition = -1; cell.worn = false;
      continue;
    }
    cell.id = def.id;
    const name = def.label ?? def.id.slice(def.id.indexOf(":") + 1);
    const c = (def.color ?? 15) * 4;
    cell.name = name;
    cell.label = name.slice(0, 4);
    const slot = first + i, quality = inv!.quality[slot]!;
    const capacity = def.use?.holds?.water ?? Math.round(reg.uses[item]! * (QUALITY_MUL[quality] ?? 1));
    cell.condition = capacity && !(inv!.flags[slot]! & FLAG_BLUEPRINT) ? Math.min(1, inv!.dur[slot]! / capacity) : -1;
    cell.worn = !!reg.uses[item] && cell.condition >= 0 && cell.condition < .1;
    cell.tint = (palette[c]! << 16) | (palette[c + 1]! << 8) | palette[c + 2]!;
    const count = inv!.count[first + i]!, left = i === held && item === spendItem ? Math.max(0, count - spend) : count;
    cell.number = count > 1 ? String(left) : def.weapon?.ammo ? String(inv!.loaded[first + i]) : "";
  }
}

export const HOTBAR: HudWidget<HotbarModel> = {
  name: "hotbar",
  bands: [band(KEY_AMMO, 1), band(KEY_HOTBAR, 30), band(KEY_HOTBAR_LIT, 10), band(KEY_HOTBAR_NUMBER, 10), band(KEY_BUILD_SAYS, 1), band(KEY_PLACEMENT, 6), band(KEY_HOTBAR_RAIL, 60)],
  make: () => ({ hotbar: [], held: -1, ammo: "", buildSays: "", buildTitle: "", buildStatus: "", buildStock: "", buildMaking: "", dockPreview: -1, dockBelt: null, hotbarNow: 0 }),
  fill(m, c) {
    m.hotbarNow = c.nowMs ?? m.hotbarNow;
    const a = c.frame;
    m.buildTitle = a?.buildTitle || "";
    m.buildStatus = a?.buildStatus || "";
    m.buildStock = a?.buildStock || "";
    m.buildMaking = a?.buildMaking || "";
    if (a) fillHotbar(m, a.alive ? c.session.inventory : null, c.session.held, a.reg, a.palette, a.spendItem, a.spend);
  },
  // The hotbar stays at the bottom even when a message, a vital or chat changes.
  build(f, m, at) {
    const { W, left, right } = at;
    if (m.hotbar.length > 0) {
      const cell = hotbarCell(f, m.hotbar.length);
      const x0 = hotbarLeft(f, m.hotbar.length);
      const end = x0 + m.hotbar.length * (cell + 3) - 3;
      const bottom = hotbarTop(f, m.hotbar.length) + cell;
      const y0 = at.touch ? f.height - f.bottom - (m.dockPreview >= 0 ? 108 : 30) / f.unit : bottom - cell;
      if (m.buildTitle) {
        const u=1/f.unit, phone=f.width*f.unit<620, short=f.height*f.unit<510;
        const w=Math.min((short ? 250 : phone ? 252 : 338)*u,right-left-12*u);
        const x=right-w-7*u, y=f.top+(short ? 8 : at.touch ? 52 : 42)*u, pad=12*u;
        const title=m.buildTitle.charAt(0).toUpperCase()+m.buildTitle.slice(1);
        const lines:string[]=[];
        if(m.ammo) wrapText(m.ammo,w-2*pad,S_LABEL,lines);
        const below=76+(m.buildStock?18:0)+(m.buildMaking?18:0), h=(below+10+(m.buildSays?20:0)+18*lines.length)*u;
        const glass=f.add(KEY_PLACEMENT,K_PANEL,x,y,w,h,S_HUD_HIT);
        glass.panelClass="instrument-glass placement-card";
        f.text(KEY_PLACEMENT+1,x+pad,y+7*u,w-2*pad,S_HUD_KEY,"STRUCTURE PLACEMENT").panelClass="instrument-title";
        f.text(KEY_PLACEMENT+2,x+pad,y+25*u,w-2*pad,S_MENU_HEADING,fitText(title,w-2*pad,S_MENU_HEADING)).panelClass="instrument-title";
        f.text(KEY_PLACEMENT+3,x+pad,y+56*u,w-2*pad,S_LABEL,fitText(m.buildStatus,w-2*pad,S_LABEL)).panelClass="instrument-title";
        if(m.buildStock) f.text(KEY_PLACEMENT+4,x+pad,y+76*u,w-2*pad,S_LABEL,fitText(m.buildStock,w-2*pad,S_LABEL)).panelClass="instrument-title";
        if(m.buildMaking) f.text(KEY_PLACEMENT+5,x+pad,y+(below-18)*u,w-2*pad,S_LABEL,fitText(m.buildMaking,w-2*pad,S_LABEL)).panelClass="instrument-title";
        if(m.buildSays) f.text(KEY_BUILD_SAYS,x+pad,y+below*u,w-2*pad,S_LABEL,fitText(m.buildSays,w-2*pad,S_LABEL)).panelClass="instrument-title";
        if(m.ammo){
          const hint=f.text(KEY_AMMO,x+pad,y+(below+(m.buildSays ? 21 : 1))*u,w-2*pad,S_LABEL,m.ammo);
          hint.panelClass="instrument-title placement-binding";hint.h=18*u*lines.length;
        }
      } else if (m.ammo !== "") {
        f.text(KEY_AMMO,Math.max(left,W/2-150),y0-lineHeight(S_PROMPT)-3,Math.min(300,right-left),S_PROMPT,m.ammo);
      }
      if (at.touch) { at.touch.drawBelt(f, m); return; }
      const railHeight = cell - 3;
      glass(f, KEY_HOTBAR_RAIL, x0-3, bottom-railHeight, end-x0+6, railHeight, .76);
      line(f, KEY_HOTBAR_RAIL + 1, x0, bottom-1, end-x0, 1, 0xc4e5f4, .71);
      for (let i = 0; i < m.hotbar.length; i++) {
        const c = m.hotbar[i]!;
        const x = x0 + i * (cell + 3);
        const key = KEY_HOTBAR + i * 3, selected = i === m.held;
        const size = cell - 7;
        const center = x + cell/2;
        f.add(key, K_PANEL, x, bottom-cell, cell, cell, S_HUD_HIT);
        if (c.worn) line(f, KEY_HOTBAR_RAIL+50+i, x+1, bottom-cell, cell-2, cell, 0xff573d, .20 + .13 * Math.sin(m.hotbarNow / 180));
        if (selected) {
          line(f, KEY_HOTBAR_LIT+i, x+1, bottom-Math.min(cell,size+2), cell-2, Math.min(cell,size+2), 0x2476aa, .42);
          line(f, KEY_HOTBAR_RAIL+10+i, x+1, bottom-2, cell-2, 2, 0xa3e6ff, 1);
        }
        if (i) line(f, KEY_HOTBAR_RAIL+20+i, x-2, y0+9, 1, cell-13, 0x87adc2, .30);
        f.text(KEY_HOTBAR_NUMBER+i, x+3, y0, 15, S_HUD_KEY, String((i+1)%10));
        if (c.tint >= 0) {
          if (!f.picture(key+1, center-size/2, bottom-size-2, size, size, S_SLOT_TEXT, c.id ?? "")) {
            const fallback = f.add(key+1, K_PANEL, x+4, bottom-Math.min(18,size)-2, cell-8, Math.min(18,size), S_HUD_KEY);
            fallback.text = fitText(c.label, cell-8, S_HUD_KEY);
            fallback.tint = c.tint;
          }
          f.text(key+2, x+2, bottom-lineHeight(S_SLOT_TEXT)-2, cell-7, S_HUD_COUNT, c.number);
          if (c.condition !== undefined && c.condition >= 0) {
            line(f, KEY_HOTBAR_RAIL+30+i, x+5, bottom-5, cell-10, 1, 0x102434, .9);
            line(f, KEY_HOTBAR_RAIL+40+i, x+5, bottom-5, (cell-10)*c.condition, 1, c.condition < .2 ? 0xe7b67d : 0xabcfdd, .8);
          }
        }
      }

    }
  },
};
