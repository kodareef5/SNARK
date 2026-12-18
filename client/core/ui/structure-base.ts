// A built piece's menu in the list of screens: holding the use key on a piece or a locked door opens it, and the server's
// refusals of a piece action are said here whether it is open or not. A PIN that worked is remembered for that piece
// while the client runs, and sent without asking the next time. Its drawing and presses (structure.ts) are fetched the
// first time it opens (screens-load.ts).

import type { ItemDef } from "../../../shared/content/defs.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { CMD_STRUCT, RESULT_BUSY, RESULT_DAMAGED, RESULT_DENIED, RESULT_FAR, RESULT_FULL, RESULT_HEAVY, RESULT_LOCKED, RESULT_NOT_EMPTY, RESULT_NOT_YOURS, RESULT_OBSTRUCTED, RESULT_OK, RESULT_PIN, RESULT_SEARCHED, RESULT_SHORT, RESULT_WAIT, SESSION_CREATING, SESSION_DEAD } from "../../../shared/net/protocol.ts";
import type { StructureStore } from "../../../shared/world/structures.ts";
import { FALL_MOST, type Support } from "../../../shared/world/support.ts";
import { NO_PIN, STRUCT_DEMOLISH, STRUCT_DEVICE, STRUCT_LOCK, STRUCT_NAME, STRUCT_PICKUP, STRUCT_PIN, STRUCT_REPAIR, STRUCT_SIT, STRUCT_UNLOCK, STRUCT_USE } from "../../../shared/world/upkeep.ts";
import type { ClientSession } from "../session.ts";
import type { UiFrame } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { buildWaiting, playScreens, retried } from "./screens-load.ts";

export const KEY_STRUCT_PANEL = 2400;
/** structure.ts's keys, from KEY_STRUCT_PANEL to its caption. */
export const STRUCT_BAND: { readonly from: number; readonly count: number } = { from: KEY_STRUCT_PANEL, count: 56 };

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
  [RESULT_BUSY]: "Someone is using it",
  [RESULT_SEARCHED]: "Already searched",
  [RESULT_HEAVY]: "Too heavy to carry: drag it by the hilt",
};

/** The item's label. For another form of the piece, the form's name replaces the label's last word. */
export function structName(reg: Registry, kind: number): string {
  const id = reg.ids[kind] ?? "";
  if (id === "core:forge_tek") return "Tek Forge · Needs power";
  if (id === "core:forge_tek_lit") return "Tek Forge · Powered";
  if (id === "core:soul_vault_tek") return "Tek Soul Fridge · Needs power";
  if (id === "core:soul_vault_tek_lit") return "Tek Soul Fridge · Charging";
  if (id === "core:phase_wall_tek" || id === "core:phase_wall_open_tek") return "Tek wall · door mode";
  const item = reg.pieceItem[kind]!;
  const label = item !== 0 ? ((reg.defs[item] as ItemDef).label ?? "") : "";
  if (label === "") return id.slice(id.indexOf(":") + 1).replace(/_/g, " ");
  if (reg.places[item]![0] === kind) return label;
  // Another form of the same piece. A doorframe is set down from a wall.
  const form = id.slice(id.indexOf(":") + 1, id.lastIndexOf("_")).replace(/_open$/, "").replace(/_/g, " ");
  return `${label.slice(0, label.indexOf(" ") + 1)}${form}`;
}

export class StructBase implements Screen {
  readonly name = "structure";
  readonly layer = "modal";
  readonly bands = [STRUCT_BAND];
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
  readonly fallsFor = [-1, -1];
  support: Support | null = null;
  supportOf: StructureStore | null = null;
  /** Actions the list showed at the last build, in order. */
  actions: number[] = [STRUCT_PICKUP, STRUCT_REPAIR, STRUCT_DEMOLISH];
  noticeUntil = 0;
  asked = 0;
  askedRef = -1;
  askedPin = NO_PIN;
  askedAction = -1;
  /** PINs that worked, by structure ref. */
  readonly pins = new Map<number, number>();
  /** The interface as of the last frame, which hears the server's answers that come between frames. */
  private ears: ScreenCtx | null = null;

  constructor() {
    playScreens.grow(this, (code) => code.StructMenu);
  }

  begin(ref: number): void {
    playScreens.ask();
    this.open = true;
    this.pad = 0;
    this.ref = ref;
  }

  /** Opens the PIN panel to get into the piece at `ref`. */
  ask(ref: number): void {
    playScreens.ask();
    this.open = true;
    this.pad = STRUCT_USE;
    this.digits = "";
    this.ref = ref;
  }

  close(): void {
    this.open = false;
    this.pad = 0;
  }

  dismiss(): void {
    if (this.pad && this.pad !== STRUCT_USE) this.pad = 0;
    else this.close();
  }

  isOpen(): boolean {
    return this.open;
  }

  /** A survivor who dies or goes to the creator leaves the piece. */
  absorb(c: ScreenCtx): void {
    this.ears = c;
    playScreens.grow(this, (code) => code.StructMenu);
    const state = c.session?.sessionState;
    if (state === SESSION_DEAD || state === SESSION_CREATING) this.close();
  }

  /** The bed's name field has the keyboard. */
  get naming(): boolean {
    return this.open && this.pad === STRUCT_NAME;
  }

  keyboard(): boolean {
    return this.naming;
  }

  typing(): boolean {
    return this.naming;
  }

  send(session: ClientSession, ref: number, action: number, pin = NO_PIN): void {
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

  /**
   * For a command this menu sent, a refusal shows its reason, a PIN that worked is remembered and one that failed is
   * forgotten. `seq` 0 is an unasked result about the piece at `aimed`. RESULT_PIN then sends a remembered PIN or asks for one.
   * Only a command that gave a PIN is refused for a wrong one: RESULT_DENIED to anything else is no word about a PIN.
   * RESULT_PIN to a device's use asks for its PIN as a locked box does.
   */
  answer(seq: number, code: number, nowMs: number, session: ClientSession | null = null, aimed = -1): void {
    if (seq === 0) {
      if (code === RESULT_PIN && aimed >= 0 && session) this.unlock(session, aimed);
      else if (STRUCT_REASONS[code] !== undefined || code === RESULT_WAIT) this.say(code, nowMs);
      return;
    }
    if (seq !== this.asked) return;
    this.asked = 0;
    if (code === RESULT_PIN && (this.askedAction === STRUCT_DEVICE || this.askedAction === STRUCT_SIT) && session) return this.unlock(session, this.askedRef);
    const gave = this.askedPin !== NO_PIN;
    if (gave) {
      if (code === RESULT_OK) this.pins.set(this.askedRef, this.askedPin);
      else this.pins.delete(this.askedRef);
    }
    if (code === RESULT_OK && (this.askedAction === STRUCT_PIN || this.askedAction === STRUCT_LOCK || this.askedAction === STRUCT_UNLOCK)) this.heard("lock");
    if (code !== RESULT_OK) this.say(code, nowMs, gave);
  }

  /** The lock wants its PIN: one that worked on `ref` before goes again unheard, else the pad asks for one. */
  private unlock(session: ClientSession, ref: number): void {
    const known = this.pins.get(ref);
    if (known !== undefined) return this.send(session, ref, STRUCT_USE, known);
    this.ask(ref);
    this.heard("lock");
  }

  say(code: number, nowMs: number, gavePin = false): void {
    this.notice = gavePin && code === RESULT_DENIED ? "That is not its PIN" : STRUCT_REASONS[code] ?? "That cannot be done";
    this.noticeUntil = nowMs + 2500;
    // A locked door is heard as door/locked already (GameApp), and a lock that wants its PIN as the lock.
    if (code !== RESULT_LOCKED) this.heard(code === RESULT_PIN ? "lock" : "error");
  }

  /** Hears `cue` where the interface has been built. */
  protected heard(cue: string): void {
    this.ears?.hear(cue);
  }

  tick(nowMs: number): void {
    if (this.notice !== "" && nowMs >= this.noticeUntil) this.notice = "";
  }

  build(f: UiFrame, c: ScreenCtx): void {
    if (this.open) buildWaiting(f, c, KEY_STRUCT_PANEL, "structure", "the piece's menu", playScreens.failed);
  }

  pointer(kind: number, key: number, _x: number, _y: number, button: number, _c: ScreenCtx): boolean {
    if (!playScreens.failed || !retried(kind, key, button, KEY_STRUCT_PANEL)) return false;
    playScreens.ask();
    return true;
  }
}
