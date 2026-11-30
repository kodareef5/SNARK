// The menu for a built piece. The server decides every action, and a refusal is shown under the crosshair.
// A PIN that worked is remembered for that piece while the client runs, and sent without asking the next time.

import type { Registry } from "../../../shared/content/registry.ts";
import type { ItemDef, StructureDef } from "../../../shared/content/defs.ts";
import { CMD_STRUCT, MAX_NAME_BYTES, SESSION_CREATING, SESSION_DEAD, RESULT_DAMAGED, RESULT_DENIED, RESULT_FAR, RESULT_FULL, RESULT_LOCKED, RESULT_NOT_EMPTY, RESULT_NOT_YOURS, RESULT_OBSTRUCTED, RESULT_OK, RESULT_PIN, RESULT_SEARCHED, RESULT_SHORT, RESULT_WAIT } from "../../../shared/net/protocol.ts";
import type { StructureStore } from "../../../shared/world/structures.ts";
import { FALL_MOST, Support } from "../../../shared/world/support.ts";
import { NO_PIN, STRUCT_DEMOLISH, STRUCT_DEVICE, STRUCT_LIGHT, STRUCT_LOCK, STRUCT_NAME, STRUCT_PICKUP, STRUCT_PIN, STRUCT_REPAIR, STRUCT_REST, STRUCT_SIT, STRUCT_TRAVEL, STRUCT_TEK_DOOR, STRUCT_TEK_SOLID, STRUCT_UNLOCK, STRUCT_USE, cost, refundOf, repairCostOf, STRUCT_DOG_HOME } from "../../../shared/world/upkeep.ts";
import { fitBytes } from "./tame.ts";
import type { ClientSession } from "../session.ts";
import { K_BAR, K_BUTTON, K_INPUT, K_PANEL, fitText, lineHeight, textWidth, type UiFrame } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { glass } from "./skin.ts";
import { S_BUTTON, S_HEALTH, S_INPUT, S_LABEL, S_MENU_HEADING, S_MENU_WARN, S_PANEL, S_STAMINA, S_TITLE } from "./style.ts";

export const KEY_STRUCT_PANEL = 2400;
export const KEY_STRUCT_TITLE = 2401;
export const KEY_STRUCT_HEALTH = 2402;
/** Under the health, for a piece of the tribe's own that holds others up: how many would fall with it. */
export const KEY_STRUCT_FALLS = 2403;
const KEY_STRUCT_ART = 2404;
const KEY_STRUCT_BAR = 2405;
/** One button per action, in LISTED order. KEY_STRUCT_DETAIL is the line under each that says what it costs or gives. */
export const KEY_STRUCT_BUTTON = 2410;
export const KEY_STRUCT_DETAIL = 2420;
/** The PIN panel: its title, the digits so far, a button per digit, and one that removes the PIN. */
export const KEY_PIN_PANEL = 2430;
export const KEY_PIN_TITLE = 2431;
export const KEY_PIN_DIGITS = 2432;
export const KEY_PIN_BUTTON = 2440;
export const KEY_PIN_CLEAR = 2450;
/** The field a bed's name is typed in, on the PIN panel's place. */
export const KEY_STRUCT_NAME_INPUT = 2451;

/** The list's own last line while a piece is in hand and one was just set down: it takes that one back. No command has this number. */
export const STRUCT_UNDO = 255;

/** The actions a piece of `kind` lists, in order: digit n + 1 chooses the nth. */
export function actionsOf(reg: Registry, kind: number, companion = false): number[] {
  const out = [STRUCT_PICKUP, STRUCT_REPAIR, STRUCT_DEMOLISH];
  const id = reg.ids[kind];
  if (id === "core:wall_tek") out.unshift(STRUCT_TEK_DOOR);
  if (id === "core:phase_wall_tek" || id === "core:phase_wall_open_tek") out.unshift(STRUCT_TEK_SOLID);
  // A device lists its use word first, which runs its def's first action.
  const device = reg.device[kind] != null;
  if (device) out.unshift(STRUCT_DEVICE);
  if (reg.opens[kind] !== 0 || reg.structSlots[kind] !== 0 || device) out.push(STRUCT_LOCK, STRUCT_UNLOCK, STRUCT_PIN);
  if ((reg.opens[kind] !== 0 || reg.structSlots[kind] !== 0) && reg.lights[kind] !== 0) out.push(STRUCT_LIGHT);
  if (reg.isBed[kind] === 1) {
    const bed = reg.defs[kind] as StructureDef;
    if (bed.sitEdge) out.push(STRUCT_SIT);
    if (bed.rest) out.push(STRUCT_REST);
    out.push(STRUCT_NAME, STRUCT_TRAVEL);
    const def = reg.defs[kind];
    if (companion && def?.type === "structure" && !def.once) out.push(STRUCT_DOG_HOME);
  }
  else if (device) out.push(STRUCT_NAME);
  return out;
}

/** The message for each RESULT code the server refuses a piece action with. */
export const STRUCT_REASONS: Readonly<Record<number, string>> = {
  [RESULT_NOT_YOURS]: "That is not your tribe's",
  [RESULT_FAR]: "Too far away",
  [RESULT_DAMAGED]: "It is damaged: mend it first",
  [RESULT_WAIT]: "Not yet",
  [RESULT_FULL]: "No room to carry it",
  [RESULT_SHORT]: "Not enough for that",
  [RESULT_LOCKED]: "It is locked",
  [RESULT_DENIED]: "That cannot be done now",
  [RESULT_NOT_EMPTY]: "Empty it first",
  [RESULT_OBSTRUCTED]: "Something is in the way",
  [RESULT_SEARCHED]: "Already searched",
};

/** The item's label. For another form of the piece, the form's name replaces the label's last word. */
export function structName(reg: Registry, kind: number): string {
  const id = reg.ids[kind] ?? "";
  if (id === "core:phase_wall_tek" || id === "core:phase_wall_open_tek") return "Tek wall · door mode";
  const item = reg.pieceItem[kind]!;
  const label = item !== 0 ? ((reg.defs[item] as ItemDef).label ?? "") : "";
  if (label === "") return id.slice(id.indexOf(":") + 1).replace(/_/g, " ");
  if (reg.places[item]![0] === kind) return label;
  // Another form of the same piece. A doorframe is set down from a wall.
  const form = id.slice(id.indexOf(":") + 1, id.lastIndexOf("_")).replace(/_open$/, "").replace(/_/g, " ");
  return `${label.slice(0, label.indexOf(" ") + 1)}${form}`;
}

/**
 * What `cost` holds, as "4 metal ingot, 2 cementing paste", after `lead`. A list wider than `width` keeps the items that
 * fit whole and says how many more there are, so a piece of many ingredients still reads in its row.
 */
function listed(reg: Registry, lead: string, width: number): string {
  const parts: string[] = [];
  for (let k = 0; k < cost.n; k++) {
    const d = reg.defs[cost.item[k]!] as ItemDef;
    parts.push(`${cost.count[k]} ${d.label ?? d.id.slice(d.id.indexOf(":") + 1)}`);
  }
  const all = `${lead} ${parts.join(", ")}`;
  if (textWidth(all, S_LABEL) <= width) return all;
  for (let shown = parts.length - 1; shown > 0; shown--) {
    const line = `${lead} ${parts.slice(0, shown).join(", ")} and ${parts.length - shown} more`;
    if (textWidth(line, S_LABEL) <= width) return line;
  }
  return `${lead} ${parts.length} things`;
}

export class StructMenu implements Screen {
  readonly name = "structure";
  readonly layer = "modal";
  readonly bands = [{ from: KEY_STRUCT_PANEL, count: KEY_STRUCT_NAME_INPUT + 1 - KEY_STRUCT_PANEL }];
  open = false;
  /** Structure ref of the piece: chunk * 65536 + slot. */
  ref = -1;
  /** The server's last refusal, shown under the crosshair until tick() clears it. */
  notice = "";
  /** STRUCT_USE while asking for a PIN to get in, STRUCT_PIN while setting one, STRUCT_NAME while a bed's name is typed, else 0. */
  pad = 0;
  digits = "";
  /** The name typed so far. */
  typed = "";
  /** A piece just set down can be taken back, and what does it: the builder's undo (App.undo). The list then offers it. */
  undoable = false;
  onUndo: (() => void) | null = null;
  /** The tribe's pieces that would fall if the menu's piece were taken away, the first `falling` of them, while its list is open. */
  readonly falls = new Uint32Array(FALL_MOST);
  falling = 0;
  /** What `falls` was worked out for: the piece and the store's shapes. And the support of the store it was asked of. */
  private readonly fallsFor = [-1, -1];
  private support: Support | null = null;
  private supportOf: StructureStore | null = null;
  /** Actions the list showed at the last build, in order. */
  private actions: number[] = [STRUCT_PICKUP, STRUCT_REPAIR, STRUCT_DEMOLISH];
  private noticeUntil = 0;
  private asked = 0;
  private askedRef = -1;
  private askedPin = NO_PIN;
  private askedAction = -1;
  /** PINs that worked, by structure ref. */
  private readonly pins = new Map<number, number>();

  begin(ref: number): void {
    this.open = true;
    this.pad = 0;
    this.ref = ref;
  }

  /** Opens the PIN panel to get into the piece at `ref`. */
  ask(ref: number): void {
    this.open = true;
    this.pad = STRUCT_USE;
    this.digits = "";
    this.ref = ref;
  }

  close(): void {
    this.open = false;
    this.pad = 0;
  }

  isOpen(): boolean {
    return this.open;
  }

  /** A survivor who dies or goes to the creator leaves the piece. */
  absorb(c: ScreenCtx): void {
    const state = c.session?.sessionState;
    if (state === SESSION_DEAD || state === SESSION_CREATING) this.close();
  }

  keyboard(): boolean {
    return this.naming;
  }

  typing(): boolean {
    return this.naming;
  }

  pointer(kind: number, key: number, _x: number, _y: number, _button: number, c: ScreenCtx): boolean {
    return kind === 0 && c.session !== null && this.click(key, c.session);
  }

  text(key: number, value: string): boolean {
    if (key !== KEY_STRUCT_NAME_INPUT) return false;
    this.edit(value);
    return true;
  }

  /** How many pieces would fall with the piece `ref`, into `falls`. Worked out again only when a piece has been set down or has gone. */
  private wouldFall(session: ClientSession, reg: Registry, ref: number): number {
    const world = session.world!;
    const structs = world.structs;
    if (this.supportOf !== structs) {
      this.supportOf = structs;
      this.support = new Support(structs, reg, (x, z) => world.hf.heightAt(x, z));
      this.fallsFor[0] = -1;
    }
    if (this.fallsFor[0] !== ref || this.fallsFor[1] !== structs.shapes) {
      [this.fallsFor[0], this.fallsFor[1]] = [ref, structs.shapes];
      this.falling = this.support!.wouldFall(ref, this.falls);
    }
    return this.falling;
  }

  private send(session: ClientSession, ref: number, action: number, pin = NO_PIN): void {
    this.askedRef = ref;
    this.askedPin = action === STRUCT_USE ? pin : NO_PIN;
    this.askedAction = action;
    this.asked = session.command(CMD_STRUCT, (w) => {
      w.u32(ref);
      w.u8(action);
      // The def's first action, as shared/net/panel.ts writeDeviceAct writes it: that file stays out of the first frame.
      if (action === STRUCT_DEVICE) {
        w.u8(0);
        w.svarint(0);
        w.string("");
      }
      if (action === STRUCT_PIN || action === STRUCT_USE) w.u16(pin);
      if (action === STRUCT_NAME) w.string(this.typed.trim());
    });
  }

  /** The bed's name field has the keyboard. */
  get naming(): boolean {
    return this.open && this.pad === STRUCT_NAME;
  }

  edit(value: string): void {
    this.typed = fitBytes(value, MAX_NAME_BYTES);
  }

  /** `n` indexes the actions listed. Setting a PIN asks for the digits first, and naming a bed for the name. */
  choose(n: number, session: ClientSession): void {
    const action = this.actions[n];
    if (!this.open || this.pad !== 0 || action === undefined) return;
    if (action === STRUCT_UNDO) {
      this.onUndo?.();
      this.open = false;
      return;
    }
    if (action === STRUCT_PIN || action === STRUCT_NAME) {
      this.pad = action;
      this.digits = "";
      this.typed = "";
      return;
    }
    this.send(session, this.ref, action);
    this.open = false;
  }

  /** The fourth digit sends the PIN. */
  private digit(d: string, session: ClientSession): void {
    this.digits += d;
    if (this.digits.length < 4) return;
    this.send(session, this.ref, this.pad, Number(this.digits));
    this.close();
  }

  /** Returns true if the panel used the key. */
  key(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    const session = c.session;
    if (!this.open) return false;
    if (this.pad === STRUCT_NAME) {
      // The field has the keyboard: Enter names the bed, Escape gives up, and every other key is typing.
      if (code !== "Enter" && code !== "NumpadEnter" && code !== "Escape") return false;
      if (down && !repeat && session && code !== "Escape") this.send(session, this.ref, STRUCT_NAME);
      if (down && !repeat) this.close();
      return true;
    }
    const digit = /^(?:Digit|Numpad)(\d)$/.exec(code);
    if (digit) {
      if (!down || repeat || !session) return true;
      if (this.pad !== 0) this.digit(digit[1]!, session);
      else if (code.startsWith("Digit") && digit[1] !== "0") this.choose(Number(digit[1]) - 1, session);
      return true;
    }
    if (code === "Backspace" && this.pad !== 0) {
      if (down) this.digits = this.digits.slice(0, -1);
      return true;
    }
    if (code === "Escape") {
      if (down) this.close();
      return true;
    }
    return false;
  }

  click(key: number, session: ClientSession): boolean {
    if (!this.open) return false;
    if (this.pad !== 0) {
      if (key === KEY_PIN_CLEAR && this.pad === STRUCT_PIN) {
        // NO_PIN removes the piece's PIN.
        this.send(session, this.ref, STRUCT_PIN, NO_PIN);
        this.close();
        return true;
      }
      const d = key - KEY_PIN_BUTTON;
      if (d < 0 || d > 9) return false;
      this.digit(String(d), session);
      return true;
    }
    const n = key - KEY_STRUCT_BUTTON;
    if (n < 0 || n >= this.actions.length) return false;
    this.choose(n, session);
    return true;
  }

  /**
   * For a command this menu sent, a refusal shows its reason, a PIN that worked is remembered and one that failed is
   * forgotten. `seq` 0 is an unasked result about the piece at `aimed`. RESULT_PIN then sends a remembered PIN or asks for one.
   * Only a command that gave a PIN is refused for a wrong one: RESULT_DENIED to anything else is no word about a PIN.
   * RESULT_PIN to a device's use asks for its PIN as a locked box does.
   */
  answer(seq: number, code: number, nowMs: number, session: ClientSession | null = null, aimed = -1): void {
    if (seq === 0) {
      if (code === RESULT_PIN && aimed >= 0 && session) {
        const known = this.pins.get(aimed);
        if (known !== undefined) this.send(session, aimed, STRUCT_USE, known);
        else this.ask(aimed);
      } else if (STRUCT_REASONS[code] !== undefined || code === RESULT_WAIT) this.say(code, nowMs);
      return;
    }
    if (seq !== this.asked) return;
    this.asked = 0;
    if (code === RESULT_PIN && this.askedAction === STRUCT_DEVICE && session) {
      const known = this.pins.get(this.askedRef);
      if (known !== undefined) this.send(session, this.askedRef, STRUCT_USE, known);
      else this.ask(this.askedRef);
      return;
    }
    const gave = this.askedPin !== NO_PIN;
    if (gave) {
      if (code === RESULT_OK) this.pins.set(this.askedRef, this.askedPin);
      else this.pins.delete(this.askedRef);
    }
    if (code !== RESULT_OK) this.say(code, nowMs, gave);
  }

  private say(code: number, nowMs: number, gavePin = false): void {
    this.notice = gavePin && code === RESULT_DENIED ? "That is not its PIN" : STRUCT_REASONS[code] ?? "That cannot be done";
    this.noticeUntil = nowMs + 2500;
  }

  tick(nowMs: number): void {
    if (this.notice !== "" && nowMs >= this.noticeUntil) this.notice = "";
  }

  build(f: UiFrame, c: ScreenCtx): void {
    if (c.session && c.registry) this.draw(f, c.session, c.registry, c.inputDevice === 2, c.focus);
  }

  draw(f: UiFrame, session: ClientSession, reg: Registry, touch = false, focus = 0): void {
    if (!this.open || this.pad !== 0) this.falling = 0;
    if (!this.open) return;
    const t = session.world?.structs.chunks[Math.floor(this.ref / 65536)];
    const slot = this.ref & 0xffff;
    // The piece has gone since the menu opened.
    if (!t || slot >= t.high || t.kind[slot] === 0) {
      this.open = false;
      return;
    }
    const kind = t.kind[slot]!;
    const hp = t.hp[slot]!;
    const max = reg.maxHp[kind]!;
    const pad = 12, gap = 8;
    const left = f.left + pad, right = f.width - f.right - pad;
    // The touch close control sits above the panel.
    const top = f.top + (touch ? 60 : pad), bottom = f.height - f.bottom - pad;
    const rowH = touch ? Math.max(44, Math.ceil(44 / f.unit)) : 34;
    const labelH = lineHeight(S_LABEL);
    const name = structName(reg, kind);
    const panel = (key: number, w: number, h: number, beside = false): [number, number] => {
      const side = f.width / 2 + 38;
      beside &&= side >= left && side + w <= right;
      const x = Math.floor(beside ? side : (left + right - w) / 2);
      let y = Math.floor((top + bottom - h) / 2);
      if (beside) y = Math.floor(Math.max(top, Math.min(bottom - h, f.height / 2 - 48)));
      if (this.pad === STRUCT_NAME && touch) y = Math.ceil(top);
      f.add(key, K_PANEL, x, y, w, h, S_PANEL);
      glass(f, key, x, y, w, h);
      return [x + pad, y + pad];
    };
    const button = (key: number, x: number, y: number, w: number, label: string) => {
      const b = f.add(key, K_BUTTON, x, y, w, rowH, S_BUTTON);
      b.text = fitText(label, w - 8, S_BUTTON);
      b.label = label;
      b.interactive = true;
      if (focus === key) b.tint = 0x2d5672;
      return b;
    };
    if (this.pad !== 0) {
      const w = Math.min(right - left, 360), inner = w - pad * 2;
      const titleH = lineHeight(S_TITLE), header = titleH + labelH + gap;
      const naming = this.pad === STRUCT_NAME, setting = this.pad === STRUCT_PIN;
      const rows = naming ? 1 : setting ? 3 : 2;
      const h = pad * 2 + header + rows * rowH + (rows - 1) * gap;
      const [x, y] = panel(KEY_PIN_PANEL, w, h);
      const title = naming ? `Name the ${name}` : setting ? "Give it a PIN" : "It wants its PIN";
      const detail = naming ? "Its tribe sees it by this name. Enter to keep it." : `${name}:  ${"*".repeat(this.digits.length)}${"_".repeat(4 - this.digits.length)}`;
      f.text(KEY_PIN_TITLE, x, y, inner, S_TITLE, fitText(title, inner, S_TITLE));
      f.text(KEY_PIN_DIGITS, x, y + titleH, inner, S_LABEL, fitText(detail, inner, S_LABEL));
      if (naming) {
        const field = f.add(KEY_STRUCT_NAME_INPUT, K_INPUT, x, y + header, inner, rowH, S_INPUT);
        field.text = this.typed;
        field.interactive = field.focus = true;
      } else {
        const cell = Math.floor((inner - 4 * gap) / 5);
        for (let d = 0; d < 10; d++) button(KEY_PIN_BUTTON + d, x + (d % 5) * (cell + gap), y + header + Math.floor(d / 5) * (rowH + gap), cell, String(d));
        if (setting) button(KEY_PIN_CLEAR, x, y + header + 2 * (rowH + gap), inner, "No PIN");
      }
      return;
    }
    this.actions = actionsOf(reg, kind, session.hasCompanion && t.owner[slot] === session.tribe.team);
    if (this.undoable) this.actions.push(STRUCT_UNDO);
    // Taking away a piece of the tribe's own: what it holds up is counted, and the app shows those pieces.
    const mine = session.tribe.team !== 0 && t.owner[slot] === session.tribe.team;
    const falling = mine ? this.wouldFall(session, reg, this.ref) : (this.falling = 0);
    const step = rowH + labelH + gap;
    const titleH = lineHeight(S_MENU_HEADING);
    const header = titleH + labelH + 17 + (falling > 0 ? lineHeight(S_MENU_WARN) : 0);
    const rowsFit = Math.max(1, Math.floor((bottom - top - pad * 2 - header) / step));
    const cols = Math.ceil(this.actions.length / rowsFit);
    const w = Math.min(right - left, cols === 1 ? 360 : cols * 236);
    const inner = w - pad * 2, cell = Math.floor((inner - (cols - 1) * gap) / cols);
    const h = pad * 2 + header + Math.ceil(this.actions.length / cols) * step;
    const [x, y] = panel(KEY_STRUCT_PANEL, w, h, !touch);
    const item = reg.pieceItem[kind]!;
    const picture = item !== 0 && f.picture(KEY_STRUCT_ART, x, y + 2, 54, 54, S_LABEL, reg.ids[item]!);
    const inset = picture ? 64 : 0, titleW = inner - inset;
    f.text(KEY_STRUCT_TITLE, x + inset, y, titleW, S_MENU_HEADING, fitText(name, titleW, S_MENU_HEADING));
    const slots = reg.structSlots[kind]!;
    const id = reg.ids[kind];
    const state = id === "core:phase_wall_open_tek" ? " · Open" : id === "core:phase_wall_tek" ? " · Closed"
      : reg.lights[kind] !== 0 ? reg.burning[kind] === 1 ? " · On" : " · Off" : slots > 0 ? ` · ${slots} slots` : "";
    const health = `Health ${Math.ceil(hp)} of ${max}${state}`;
    f.text(KEY_STRUCT_HEALTH, x + inset, y + titleH, titleW, S_LABEL, fitText(health, titleW, S_LABEL));
    const bar = f.add(KEY_STRUCT_BAR, K_BAR, x + inset, y + titleH + labelH + 3, titleW, 3, hp < max ? S_HEALTH : S_STAMINA);
    bar.value = max > 0 ? hp / max : 0;
    if (falling > 0) f.text(KEY_STRUCT_FALLS, x, y + titleH + labelH + 11, inner, S_MENU_WARN, `${falling === FALL_MOST ? `${falling} or more` : falling} ${falling === 1 ? "piece" : "pieces"} would fall with it`);
    const said: Record<number, [string, string]> = {
      [STRUCT_PICKUP]: ["Take it back", hp < max ? "not while it is damaged" : ""],
      [STRUCT_REPAIR]: ["Mend it", repairCostOf(reg, kind, hp) ? listed(reg, "costs", cell - 8) : "it is whole"],
      [STRUCT_DEMOLISH]: ["Take it down", refundOf(reg, kind) && cost.n > 0 ? listed(reg, "gives", cell - 8) : "gives nothing back"],
      [STRUCT_TEK_DOOR]: ["Set to door mode", "joined door panels open for your tribe"],
      [STRUCT_TEK_SOLID]: ["Set to solid wall", "this panel stays closed"],
      [STRUCT_LOCK]: ["Lock it", "for your tribe alone"],
      [STRUCT_UNLOCK]: ["Unlock it", "for anyone"],
      [STRUCT_PIN]: ["Give it a PIN", "four digits let others in"],
      [STRUCT_LIGHT]: reg.burning[kind] === 1 ? ["Put it out", "what is half cooked starts again"] : ["Light it", "it burns what fuel lies on it"],
      [STRUCT_NAME]: ["Name it", "as its tribe sees it on the map"],
      [STRUCT_SIT]: ["Sit on edge", "move to get up"],
      [STRUCT_REST]: ["Lie down", "move to get up"],
      [STRUCT_DOG_HOME]: ["Set dog’s home", "your companion brings recovered gear here"],
      [STRUCT_TRAVEL]: ["Travel from it", "to another of your tribe's beds"],
      [STRUCT_UNDO]: ["Undo your last piece", ""],
      [STRUCT_DEVICE]: [reg.device[kind]?.use ?? "Use it", ""],
    };
    this.actions.forEach((action, i) => {
      const [label, detail] = said[action]!;
      const bx = x + i % cols * (cell + gap), by = y + header + Math.floor(i / cols) * step;
      const b = button(KEY_STRUCT_BUTTON + i, bx, by, cell, `${i + 1}  ${label}`);
      if (focus !== b.key && (action === STRUCT_TEK_DOOR || action === STRUCT_TEK_SOLID)) b.tint = 0x244c62;
      if (detail) {
        b.label += `. ${detail}`;
        f.text(KEY_STRUCT_DETAIL + i, bx + 4, by + rowH + 2, cell - 8, S_LABEL, fitText(detail, cell - 8, S_LABEL)).alpha = .8;
      }
    });
  }
}
