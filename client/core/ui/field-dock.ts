// The field dock: the hotbar's slots, and the menus beside them. A mouse clicks or browses with F2, F4, the arrows, the
// digits and Enter; a finger has the rims instead (touch-dock.ts): a wheel at each edge and a shelf it slides along. It
// draws with the HUD. One contact browses it at a time, so the other thumb keeps moving or acting.

import { EMOTE_NUMBER } from "../../../shared/anim/emotes.ts";
import type { ItemDef } from "../../../shared/content/defs.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { DOG_HELP, DOG_RECALL, DOG_STATUS } from "../../../shared/pitbull.ts";
import { CMD_COMPANION, CMD_SELECT, CMD_USE } from "../../../shared/net/protocol.ts";
import { FLAG_BLUEPRINT, HOTBAR_SLOTS, type Inventory } from "../../../shared/sim/items.ts";
import { firstPiece } from "../build-choice.ts";
import { hotbarCell, hotbarLeft, hotbarTop } from "../hud/layout.ts";
import { fieldHint, fieldTray } from "./field-tray.ts";
import { line, tile } from "./dock-visual.ts";
import type { EmoteBase } from "./emote-base.ts";
import { K_BUTTON, lineHeight, type UiFrame } from "./nodes.ts";
import type { DockEntry, Screen, ScreenCtx } from "./screen.ts";
import { LateScreens } from "./screens-load.ts";
import type { RimHost, TouchRims } from "./touch-dock.ts";
import { S_HUD_CAPTION, S_HUD_HIT, S_HUD_KEY, S_LABEL } from "./style.ts";

/** The dock's keys: hubs, then a page's leaves, then the slots, then the rims, each with parts at +100 to +600. */
export const KEY_DOCK = 48000;
export const KEY_FIELD_HUB = KEY_DOCK;
export const KEY_FIELD_LEAF = KEY_DOCK + 20;
export const KEY_DOCK_SLOT = KEY_DOCK + 60;
const KEY_RIM = KEY_DOCK + 80;
const MOST_LEAVES = 40;

export type DockPage = "emblem" | "actions" | "moves" | "whistles" | "tricks" | "kit" | "gestures";

/** One thing a page offers: another page, a way to a screen, or an action. */
export interface Leaf {
  readonly id: string;
  readonly label: string;
  readonly art: string;
  readonly page?: DockPage;
  readonly touchOnly?: boolean;
  readonly emote?: number;
  /** The key it stands for while a finger is on it: the rim holds it down (touch-dock.ts). */
  readonly hold?: string;
  /** A setting, which the rim never stands for. */
  readonly setting?: boolean;
  run?(c: ScreenCtx): void;
}

const press = (id: string, label: string, art: string, code: string): Leaf => ({ id, label, art, run: (c) => c.pressKey(code) });
export const dogWhistles = new LateScreens(() => import("./dog-whistles.ts").then(m => m.DOG_WHISTLES));
const page = (id: DockPage, label: string, art: string): Leaf => ({ id, label, art, page: id });
/**
 * The touch sheet's glyphs these use, by number (touch-art.ts I_JUMP and the rest). Written out, as a value imported from
 * the sheet's file would have every page fetch it.
 */
const I_JUMP = 1, I_CROUCH = 3, I_RELOAD = 4, I_VIEW = 12, I_PRONE = 31, I_MELEE = 39;
/** A move of the body: a key a keyboard has under a finger, and a thumb has here. Its picture is a glyph of the touch sheet. */
const move = (id: string, label: string, glyph: number, code: string, held = false): Leaf => ({ id, label, art: "glyph-" + glyph, hold: held ? code : undefined, run: (c) => c.pressKey(code) });

const EMBLEM = page("emblem", "Field menus", "emblem");
const ACTIONS = page("actions", "Actions", "gestures");
const RADIO: Leaf & DockEntry = { id: "radio", label: "Radio", art: "radio", rank: 50, open: (c) => c.pressKey("Enter"), run: (c) => c.pressKey("Enter") };
// F2 then Enter builds the last piece chosen or the first carried.
const build = (c: ScreenCtx): void => c.startBuilding(0);
const BUILD: Leaf & DockEntry = { id: "build", label: "Build", art: "build", rank: 5, open: build, run: build };
const SUPPLIES = ["drink", "eat", "spyglass"] as const;
const gestureMenu = (c: ScreenCtx) => c.screens.find((s) => s.name === "emotes") as EmoteBase;

export function dog(id: string, label: string, action: number): Leaf {
  return { id, label, art: "whistles", run: c => { c.session?.command(CMD_COMPANION, w => w.u8(action)); } };
}

const BASE_WHISTLES = [press("follow", "Follow", "follow", "KeyJ"), press("stay", "Stay", "stay", "KeyU"), press("attack-target", "Attack target", "attack-target", "Period")];

export const DOG_ORDERS = [...BASE_WHISTLES, dog("dog-help", "Send dog for help", DOG_HELP),
  dog("dog-recall", "Call your dog", DOG_RECALL), dog("dog-status", "Find your dog", DOG_STATUS)];

/** The pages that are the dock's own: the families of action and what each holds. */
const OWN: Record<Exclude<DockPage, "emblem">, readonly Leaf[]> = {
  actions: [page("whistles", "Whistles", "whistles"), page("kit", "Field kit", "kit"), page("gestures", "Gestures", "gestures"), page("moves", "Moves", "glyph-" + I_JUMP)],
  moves: [
    // Jump is held: a swimmer rises and a glider climbs for as long as the thumb stays. The rest are a press each.
    move("jump", "Jump", I_JUMP, "Space", true), move("crouch", "Crouch", I_CROUCH, "KeyC"), move("prone", "Lie prone", I_PRONE, "KeyX"),
    move("reload", "Reload", I_RELOAD, "KeyR"), move("melee", "Melee", I_MELEE, "KeyG"), move("view", "Change view", I_VIEW, "KeyV"),
  ],
  whistles: BASE_WHISTLES,
  tricks: [],
  kit: [
    { id: "drink", label: "Drink", art: "drink" }, { id: "eat", label: "Eat berries", art: "eat" }, { id: "spyglass", label: "Equip spyglass", art: "spyglass" },
    { id: "controls", label: "Play controls", art: "settings", touchOnly: true, setting: true, run: (c) => { c.settings.playControls = !c.settings.playControls; c.settings.changed(); } },
  ],
  gestures: ["wave", "point", "salute"].map((id) => ({ id, emote: EMOTE_NUMBER.get(id)!, label: id[0]!.toUpperCase() + id.slice(1), art: id })),
};

/**
 * The fan's families by touch: the moves first, which a keyboard has keys for, then the desktop's own. Three show at a
 * time, so the kit stands beside the moves and the whistles are a turn away.
 */
const RADIO_MOVES = OWN.moves.map((l) => l.id === "reload" ? { ...l, label: "Next station", art: "radio" } : l);
const SPORT_MOVES = OWN.moves.map((l) => l.id === "reload" ? { ...l, label: "Change throw" } : l);
const FAN: readonly Leaf[] = [page("moves", "Moves", "glyph-" + I_JUMP), OWN.actions[1]!, OWN.actions[0]!, OWN.actions[2]!];

/** The desktop's hubs beside the hotbar, left then right, as leaves of the field menu or the action families. */
const HUBS = ["emblem", "bag", "craft", "whistles", "kit", "gestures"];
/** The hubs' keys from play, as their captions show them: ";" then 1 opens the whistles, Z the gestures' screen. */
const HUB_KEYS = [",", "I", "⇧I", ";1", ";2", "Z"];

/** The first slot of the stack each field kit leaf uses, or -1. */
export function supplySlot(id: string, inv: Inventory | null, reg: Registry | null): number {
  if (!inv || !reg) return -1;
  const first = id === "spyglass" ? inv.hotbar : 0;
  if (first < 0) return -1;
  const end = id === "spyglass" ? first + HOTBAR_SLOTS : inv.armor < 0 ? inv.cap : inv.armor;
  for (let slot = first; slot < end; slot++) {
    const item = inv.item[slot]!;
    if (!item || !inv.count[slot] || (inv.flags[slot]! & FLAG_BLUEPRINT)) continue;
    const def = reg.defs[item] as ItemDef;
    if (id === "drink" && def.use?.holds && inv.dur[slot]! > 0) return slot;
    if (id === "eat" && def.id === "core:berry") return slot;
    if (id === "spyglass" && def.class === "instrument" && def.optic) return slot;
  }
  return -1;
}

export class FieldDock implements Screen {
  readonly name = "dock";
  readonly layer = "over";
  readonly quiet = true;
  readonly keepsField = true;
  readonly coversThumbs = true;
  readonly bands = [{ from: KEY_DOCK, count: 100 + 6 * 100 }];
  page: DockPage | null = null;
  private focus = 0;
  private readonly parents: DockPage[] = [];
  private hasDog = false;
  private mouseKey = -1;
  /** By touch, the wheels and the shelf, made when the touch layer has come; `at` is what their choices act through. */
  private rims: TouchRims | null = null;
  private at: ScreenCtx | null = null;
  private readonly host: RimHost = {
    hubs: KEY_FIELD_HUB, leaves: KEY_FIELD_LEAF, rims: KEY_RIM, slots: KEY_DOCK_SLOT,
    menu: () => this.leaves("emblem", this.at!),
    families: () => FAN,
    leavesOf: (family) => {
      const p = FAN[family]!.page as Exclude<DockPage, "emblem">;
      const c = this.at!;
      return p === "moves" && c.hud && c.touchDock?.tunesRadio(c.hud) ? RADIO_MOVES : this.leaves(p, c);
    },
    available: (leaf) => this.available(leaf, this.at!),
    detail: (leaf) => fieldHint(leaf.id, this.available(leaf, this.at!)),
    // The rims have shut by now, and the page with them: a key the choice presses is the game's, not the dock's.
    run: (leaf) => { this.page = null; this.run(leaf, this.at!); },
    hold: (code, down) => { this.page = null; this.at!.holdKey(code, down); },
    equip: (slot, slid) => { if (!slid || slot !== this.at!.session?.held) this.equip(slot, this.at!); },
  };
  /** The field menu, made from the list's screens once they are known. */
  private menu: Leaf[] | null = null;
  private hasVisor = false;
  private shop = false;
  toggleVisor = (): void => {};
  private readonly shown: Leaf[] = [];
  private supplyInv: Inventory | null = null;
  private supplyVersion = -1;
  private readonly supplies = new Set<string>();
  private enabled = false;
  touch = false;
  private width = 0;
  private height = 0;
  /** The slot under a sliding thumb, which the hotbar magnifies; -1 for none. */
  preview = -1;

  nearRim(x: number, y: number, f: UiFrame): boolean {
    return this.touch && this.enabled && !!this.rims?.nearRim(x, y, f, this.host);
  }

  isOpen(): boolean { return this.page !== null; }
  get open(): boolean { return this.page !== null; }
  close(): void { this.reset(); }
  build(): void {}
  /** A press on the world, or a lost window: by touch the rims fold back on their springs. */
  pressWorld(): boolean { this.letGo(); return true; }
  letGo(): void {
    if (!this.touch || !this.rims) return this.reset();
    this.rims.shut(this.at ? this.host : undefined);
    this.page = null; this.preview = -1;
  }

  reset(): void {
    this.page = null; this.focus = 0; this.parents.length = 0; this.mouseKey = -1; this.preview = -1;
    this.rims?.reset();
  }

  private leaves(p: DockPage, c: ScreenCtx): readonly Leaf[] {
    if (p === "moves" && c.hud?.sportStyle) return SPORT_MOVES;
    if (c.session?.hasCompanion) {
      const menu = dogWhistles.code;
      if (p === "whistles") return (this.touch ? menu?.touch : menu?.desktop) ?? DOG_ORDERS;
      if (menu && p === "tricks") return menu.tricks;
    }
    if (p !== "emblem") return OWN[p];
    if (!this.menu) {
      const entries: (Leaf & DockEntry)[] = [BUILD];
      if (!this.touch) entries.push(RADIO);
      if (this.hasVisor) entries.push({ id: "visor", label: "Visor", art: "visor", rank: 45, open: this.toggleVisor, run: this.toggleVisor });
      for (const s of c.screens) for (const e of s.dock ?? []) {
        if (this.touch && (e.id === "survivor" || e.id === "settings")) continue;
        entries.push({ ...e, run: e.open });
      }
      this.menu = entries.sort((a, b) => a.rank - b.rank);
    }
    return this.menu;
  }

  /** What the open page shows on this device. */
  private list(c: ScreenCtx): readonly Leaf[] {
    this.shown.length = 0;
    if (this.page) for (const l of this.leaves(this.page, c)) if (this.touch || !l.touchOnly) this.shown.push(l);
    if (this.shown.length > MOST_LEAVES) this.shown.length = MOST_LEAVES;
    return this.shown;
  }

  private find(id: string, c: ScreenCtx): Leaf | undefined {
    if (id === "emblem") return EMBLEM;
    if (id === "actions") return ACTIONS;
    for (const p of ["emblem", "actions", "moves", "kit", "whistles", "gestures"] as const) for (const l of this.leaves(p, c)) if (l.id === id) return l;
    return undefined;
  }

  available(l: Leaf, c: ScreenCtx): boolean {
    if (l.touchOnly && !this.touch) return false;
    if (l.id === "attack-target") return c.aimed;
    if (l.emote !== undefined) return gestureMenu(c).has(l.emote);
    if (!(SUPPLIES as readonly string[]).includes(l.id) && l !== BUILD) return true;
    const inv = c.session?.inventory ?? null;
    if (this.supplyInv !== inv || this.supplyVersion !== (inv?.version ?? -1)) {
      this.supplyInv = inv; this.supplyVersion = inv?.version ?? -1;
      this.supplies.clear();
      for (const id of SUPPLIES) if (supplySlot(id, inv, c.registry) >= 0) this.supplies.add(id);
      if (c.registry && firstPiece(c.registry, inv)) this.supplies.add("build");
    }
    return this.supplies.has(l.id);
  }

  private choose(l: Leaf | undefined, c: ScreenCtx): void {
    if (!l || !this.available(l, c)) return;
    if (l.page) {
      if (this.page) this.parents.push(this.page);
      this.openPage(l.page, c);
      return;
    }
    this.reset();
    this.run(l, c);
  }

  private run(l: Leaf, c: ScreenCtx): void {
    const session = c.session;
    if (!session) return;
    if ((SUPPLIES as readonly string[]).includes(l.id)) {
      const inv = session.inventory, slot = supplySlot(l.id, inv, c.registry);
      if (!inv || slot < 0) return;
      if (l.id === "spyglass") { if (session.held !== slot - inv.hotbar) session.command(CMD_SELECT, (w) => w.u8(slot - inv.hotbar)); }
      else session.command(CMD_USE, (w) => { w.varint(slot); w.u16(inv.item[slot]!); });
      return;
    }
    if (l.emote !== undefined) return gestureMenu(c).requestEmote(session, l.emote);
    l.run?.(c);
  }

  /** Puts slot `slot` in hand, or empties the hand where it is already there. */
  private equip(slot: number, c: ScreenCtx): void {
    const session = c.session;
    if (!session || slot < 0 || slot >= HOTBAR_SLOTS || (session.inventory?.hotbar ?? -1) < 0) return;
    session.command(CMD_SELECT, (w) => w.u8(session.held === slot ? 255 : slot));
  }

  private openPage(p: DockPage, c: ScreenCtx): void {
    if (p === "whistles" && c.session?.hasCompanion) dogWhistles.ask();
    this.page = p; this.focus = 0;
    const entries = this.list(c);
    while (this.focus < entries.length && !this.available(entries[this.focus]!, c)) this.focus++;
  }

  private back(c: ScreenCtx): void {
    const parent = this.parents.pop();
    if (parent) this.openPage(parent, c);
    else this.reset();
  }

  /** F2 or Comma opens the field menu, F4 or Semicolon the actions, whose digits then pick a family: a laptop's F keys may need Fn. */
  playKey(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    const menu = code === "F2" || code === "Comma", actions = code === "F4" || code === "Semicolon";
    if (this.touch || (!menu && !actions)) return false;
    if (down && !repeat) {
      this.parents.length = 0;
      this.openPage(menu ? "emblem" : "actions", c);
    }
    return true;
  }

  key(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    if (!this.page) return false;
    if (code === "Escape" || code === "Backspace") { if (down && !repeat) this.back(c); return true; }
    const entries = this.list(c);
    // A digit picks the page's leaf of that number, 1 the first and 0 the tenth.
    const digit = code.startsWith("Digit") ? (+code[5]! + 9) % 10 : -1;
    if (code === "Enter" || code === "Space" || code === "NumpadEnter" || (digit >= 0 && digit < entries.length)) {
      if (down && !repeat) this.choose(entries[digit < 0 ? this.focus : digit], c);
      return true;
    }
    if (!["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "Home", "End"].includes(code)) {
      // A key that opens a screen or picks a slot past the page's leaves shuts the dock and goes on to do so.
      if (down && !repeat && /^(Digit[0-9]|Key[IMPO]|Tab|Slash|Insert)$/.test(code)) this.reset();
      return false;
    }
    if (down) {
      const count = entries.length, step = code === "ArrowLeft" || code === "ArrowUp" || code === "End" ? -1 : 1;
      if (code === "Home") this.focus = -1;
      if (code === "End") this.focus = count;
      for (let i = 0; i < count; i++) {
        this.focus = (this.focus + step + count) % count;
        if (this.available(entries[this.focus]!, c)) break;
      }
    }
    return true;
  }

  private hub(key: number, c: ScreenCtx): Leaf | undefined {
    const index = key - KEY_FIELD_HUB;
    if (index < 0 || index >= 6) return undefined;
    return this.find(HUBS[index]!, c);
  }

  pointer(kind: number, key: number, x: number, y: number, button: number, c: ScreenCtx): boolean {
    if (this.touch) {
      const rims = this.rims;
      if (!rims || (kind === 0 && button !== 0)) return false;
      this.at = c;
      // A rim shut out by a screen over it takes no new finger, and lets go of the one it held.
      if (!this.enabled && kind === 0) return true;
      const took = rims.pointer(this.enabled ? kind : 3, key, x, y, c.finger, c.frame, this.host);
      const next = rims.page(this.host) as DockPage | null;
      if (next === "whistles" && next !== this.page && c.session?.hasCompanion) dogWhistles.ask();
      this.page = next;
      this.preview = rims.preview;
      return took;
    }
    if (kind === 0 || kind === 3) this.mouseKey = -1;
    const slot = key - KEY_DOCK_SLOT, equipment = slot >= 0 && slot < HOTBAR_SLOTS;
    const hub = this.hub(key, c);
    const entries = this.list(c);
    const leaf = key >= KEY_FIELD_LEAF && key < KEY_FIELD_LEAF + entries.length;
    if (!equipment && !hub && !leaf) return false;
    if (!this.enabled || (kind === 0 && button !== 0) || !c.frame.find(key)?.interactive || kind === 3) return true;
    if (kind === 2 && leaf) this.focus = key - KEY_FIELD_LEAF;
    if (kind === 0) this.mouseKey = key;
    // A native keyboard click arrives from the shell without mouse coordinates or a release.
    if (this.mouseKey === key && (kind === 1 || (kind === 0 && x === 0 && y === 0))) {
      this.mouseKey = -1;
      if (equipment) { this.reset(); this.equip(slot, c); }
      else if (hub) {
        const open = this.page === hub.page;
        this.reset();
        if (!open) this.choose(hub, c);
      }
      else if (leaf && this.page) this.choose(entries[key - KEY_FIELD_LEAF], c);
    } else if (kind === 1) this.mouseKey = -1;
    return true;
  }

  /** Drawn with the HUD: the slots' hit boxes, the hubs, and the open page. */
  play(f: UiFrame, c: ScreenCtx): void {
    const touch = c.inputDevice === 2, session = c.session, hud = c.hud;
    this.at = c;
    if (!!session?.hasCompanion !== this.hasDog) {
      this.hasDog = !!session?.hasCompanion;
      if (this.hasDog) dogWhistles.ask();
      else this.reset();
    }
    if (touch !== this.touch) { this.touch = touch; this.menu = null; this.reset(); }
    const visor = touch && !!hud?.visorReady, shop = !!session?.shop;
    if (visor !== this.hasVisor || shop !== this.shop) {
      if (this.page === "emblem") this.reset();
      this.hasVisor = visor;
      this.shop = shop;
      this.menu = null;
    }
    if (this.width && (this.width !== f.width || this.height !== f.height)) this.reset();
    this.width = f.width; this.height = f.height;
    let others = false;
    for (const s of c.screens) if (s.name !== this.name && s.isOpen()) others = true;
    this.enabled = !!session && !!hud && !others && !session.airSupport.flight && !session.open;
    if (!this.enabled || !hud || hud.hotbar.length === 0) {
      if (this.page || this.preview >= 0) this.reset();
      if (hud) { hud.dockPreview = -1; hud.dockBelt = null; }
      return;
    }
    if (touch) {
      if (!c.touchDock) return;
      const rims = this.rims ??= new c.touchDock.TouchRims();
      rims.play(f, hud.hotbarNow, this.host, hud);
      this.page = rims.page(this.host) as DockPage | null;
      this.preview = rims.preview;
      return;
    }
    hud.dockPreview = -1; hud.dockBelt = null;
    const n = hud.hotbar.length, cell = hotbarCell(f, n), x0 = hotbarLeft(f, n);
    const end = x0 + n * (cell + 3) - 3, bottom = hotbarTop(f, n) + cell;
    for (let i = 0; i < n; i++) {
      const s = hud.hotbar[i]!;
      const box = f.add(KEY_DOCK_SLOT + i, K_BUTTON, x0 + i * (cell + 3), bottom - cell, cell, cell, S_HUD_HIT);
      box.label = `Slot ${(i + 1) % 10}: ${s.name || s.id || s.label || "empty"}`;
      box.interactive = true;
    }
    this.draw(f, x0, end, bottom, c);
  }

  private draw(f: UiFrame, x: number, end: number, bottom: number, c: ScreenCtx): void {
    const narrow = x < f.left + 120;
    const size = Math.max(24, Math.min(36, Math.floor((x - f.left - 16) / 3)));
    const left = narrow ? x : x - size * 3 - 10;
    const right = narrow ? end - size * 3 : end + 10;
    const cell = hotbarCell(f, HOTBAR_SLOTS);
    // A keyboard's hubs carry their keys in plain words under them, so a narrow window lifts them that much more.
    const keys = c.inputDevice === 0, under = keys ? lineHeight(S_HUD_CAPTION) : 0;
    const cy = bottom - (narrow ? cell + size / 2 + 6 + under : size / 2);
    for (let i = 0; i < 6; i++) {
      const tx = (i < 3 ? left : right - 3 * size) + i * size, ty = cy - size / 2;
      this.tile(f, KEY_FIELD_HUB + i, this.find(HUBS[i]!, c), tx, ty, size, c);
      if (keys) f.text(KEY_FIELD_HUB + i + 600, tx, ty + size + 1, size, S_HUD_CAPTION, HUB_KEYS[i]!);
    }
    if (!this.page) return;
    fieldTray(f, this.page, this.list(c), this.focus, KEY_FIELD_LEAF, KEY_RIM, this.page === "emblem" ? left : right + size * 3,
      Math.min(cy - size / 2, bottom - cell) - 8, (l) => this.available(l, c), keys);
  }

  private tile(f: UiFrame, key: number, leaf: Leaf | undefined, x: number, y: number, size: number, c: ScreenCtx): void {
    if (!leaf) return;
    const enabled = this.available(leaf, c);
    if (!tile(f, key + 100, x + 2, y + 2, size - 4, size - 4, false)) {
      line(f, key + 100, x + 1, y + 1, size - 2, size - 2, 0x0b2438, .61);
      line(f, key + 200, x + 1, y + size - 2, size - 2, 1, 0x86acc2, .65);
    }
    const pic = f.picture(key + 300, x + 4, y + 4, size - 8, size - 8, S_LABEL, "ui:glass-" + leaf.art);
    if (pic) pic.alpha = enabled ? 1 : .39;
    else {
      const cx = Math.max(f.left + 2, Math.min(f.width - f.right - size - 18, x - 8));
      f.text(key + 400, cx, y + size - 14, size + 16, S_HUD_KEY, leaf.label).alpha = enabled ? .95 : .6;
    }
    const hit = f.add(key, K_BUTTON, x, y, size, size, S_HUD_HIT);
    hit.interactive = true; hit.label = leaf.label + (enabled ? "" : " (unavailable)");
  }
}
