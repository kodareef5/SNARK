import { STRUCT_PULL_AMMO, STRUCT_SPLIT_AMMO } from "../../../shared/world/upkeep.ts";
import { BOX_BACK, BOX_NEXT, PULL_AMMO, SPLIT_AMMO, elementSlot, canFeedStimberry, generatorOpen, GENERATOR_RANGE, GENERATOR_SWITCH, LOAD_ELEMENT, SHIELD_CONTROLS, BAG, BOX_ALL, BOX_HALF, BOX_SEARCH, BOX_SORT, BOX_USE, DETAILS, EMPTY, GEAR, InventoryPages, SOURCE, STORE_END, STORED, TRANSFER, storedSlot, type TameView } from "./inventory-pages.ts";
import { toggleRange } from "../range-guide.ts";
import { PACK_ARRANGE, PACK_BAG, PACK_BELT, PACK_GEAR, PACK_GHOST, PACK_KEYS, PACK_SEARCH, PACK_SORT, PACK_STORE, PACK_STORE_ALL, PACK_TRANSFER, SurvivorPack } from "./survivor-pack.ts";
import { SORTS } from "./stack-tools.ts";
import { SHEET_BAG, SHEET_NAME, SHEET_NAME_INPUT, SHEET_NAME_SAVE, SHEET_SLOT, SHEET_SPAN, SpendCounter, plusOf, sheetBody, sheetPage, slotOf, survivorSheet, tameSheet, type Sheet } from "./stat-sheet.ts";
import { sendSentryOrder, sentryOrderLabel } from "./sentry-order.ts";
import { characterDock } from "./bag-dock.ts";
import { panelBox } from "./panel-layout.ts";
import { RAIL_BAND } from "./rail-band.ts";
import { fitBytes } from "./tame.ts";
import { SLOT_STRIDE, ANY_SLOT, DropMap, ON_MAIN, ON_MID, ON_SCREEN, ON_SIDE, SADDLE_SLOT } from "./drop-map.ts";
import { hotbarCell, hotbarLeft, hotbarTop } from "../hud/layout.ts";
// Every action is a command, and the grids show what the server last said, so nothing here can get out of step with it.
// A click picks a stack up or puts it down, a middle click picks up half, and a right click eats, uses or puts on.

import { CARD, EquipmentCard } from "./equipment-card.ts";
import { STRUCT_REASONS } from "./structure-base.ts";
import { lightStation, STATION_WORK_BANDS, StationWork } from "./station-work.ts";
import { KEY_WRECK_HEADER, KEY_WRECK_STACK, WreckCard, wreckSlot } from "./wreck-card.ts";
import { ContainerVisit } from "./container-visit.ts";
import { inventoryDock } from "./bag-dock.ts";
import { glass } from "./skin.ts";
import { itemLabel, waitWords } from "./item-words.ts";
import { isSkateboard } from "../../../shared/sim/vehicle.ts";
import { jetSpoolAt } from "../../../shared/sim/jet-gauge.ts";
import { ballInfo } from "../balls.ts";
import { takeInHand, useLabel } from "../hand.ts";
import { CUE_HURT_SHIFT } from "../../../shared/anim/pose.ts";
import { handleGen, makeHandle } from "../../../shared/ids.ts";
import type { ItemDef } from "../../../shared/content/defs.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { otherModal, type Screen, type ScreenCtx } from "./screen.ts";
import { writeDeviceAct } from "../../../shared/net/panel.ts";
import { CMD_STRUCT, RESULT_BUSY, RESULT_DENIED, RESULT_FAR, RESULT_FULL, RESULT_NO_SUPPORT, RESULT_NOT_YOURS, RESULT_OBSTRUCTED, RESULT_OK, RESULT_SHORT, BOX_OPEN, BOX_SELF, CMD_ATTACH, CMD_CLOSE, CMD_DETACH, CMD_DROP, CMD_LOAD, CMD_MOVE, CMD_NAME, CMD_SPEND, MAX_NAME_BYTES, MOVE_AUTO, CMD_REPAIR, CMD_UNLOAD, CMD_FEED, CMD_ORDER, CMD_SADDLE, ORDER_FOLLOW, ORDER_LEVEL, ORDER_MATE, ORDER_RETRACT, ORDER_EMERGE, ORDER_SEED, ORDER_STANCE, ORDER_STAY, ORDER_UNMATE, ORDER_UNSADDLE, ORDER_WANDER, ORDER_YOURS, CMD_USE, CMD_CRAFT_BLUEPRINT, CMD_VEHICLE, VEHICLE_REFUEL, VEHICLE_REPAIR, VEHICLE_RECOVER, VEHICLE_FLIP, VEHICLE_PULL } from "../../../shared/net/protocol.ts";
import { VEHICLE_FUEL_PER_GASOLINE, VEHICLE_REPAIR_BILL, VEHICLE_REPAIR_STEP } from "../../../shared/sim/vehicle-maintenance.ts";
import { ARMOR_SLOTS, FLAG_BLUEPRINT, FLAG_ON, HOTBAR_SLOTS, QUALITY_MUL, QUALITY_NAMES, WARDROBE_NAMES, WARDROBE_SLOTS, blueprintCost, fitsSlot, type Inventory } from "../../../shared/sim/items.ts";
import { joins } from "../../../shared/sim/item-moves.ts";
import { RemoteSample, type ClientSession, type Subject } from "../session.ts";
import { K_BUTTON, K_PANEL, fitText, lineHeight, wrapText, type UiFrame } from "./nodes.ts";
import { KEY_STATION_PANEL, KEY_STATION_SLOTS, KEY_STATION_VIEW, StationPanel } from "./station.ts";
import { TakeAll } from "./take-all.ts";
import { S_BUTTON, S_LABEL, S_PANEL, S_SLOT, S_SLOT_HELD, S_SLOT_TEXT, S_SWATCH, S_TITLE } from "./style.ts";

export { itemLabel, waitWords } from "./item-words.ts";

export const KEY_INV_PANEL = 290;
export const KEY_INV_TITLE = 291;
export const KEY_INV_INFO = 292;
export const KEY_OPEN_PANEL = 293;
export const KEY_OPEN_TITLE = 294;
/** Slot `s` of the survivor's own inventory is node KEY_INV_SLOT + 3 * s (then its swatch and its count). */
export const KEY_INV_SLOT = 300;
/** The open container's slots, the same way, but numbered by place on the page shown. A vault has more slots than one page holds. */
export const KEY_OPEN_SLOT = 600;
/** Three keys: page back, the "1 / 3" line, page on. */
export const KEY_OPEN_PAGE = 296;
/** The creature’s status or the contents of a loot container. */
export const KEY_OPEN_SUBJECT = 299;
/** For an owned creature: follow or stay, then its stance. KEY_OPEN_UNSADDLE is its saddle's slot on its sheet. */
export const KEY_OPEN_ORDER = 270;
export const KEY_OPEN_SENTRY = 272;
export const KEY_OPEN_UNSADDLE = 279;
export const KEY_OPEN_MATE = 295;
/** Wander, or stop wandering, which is staying. */
export const KEY_OPEN_WANDER = 288;
export const KEY_OPEN_SHELL = 289;
export const shellOrderLabel = (shell: number): string => shell === 2 ? "Leave shell" : "Retract into shell";
/** By stance, the last "attack your target", which takes ORDER_YOURS. */
const STANCE_WORDS: readonly string[] = ["passive", "neutral", "aggressive", "attack your target"];
const ORDER_WORDS: readonly string[] = ["Passive", "Neutral", "Aggressive", "Attack your target"];
const STAGE_WORDS: readonly string[] = ["baby", "juvenile", "adolescent"];

const SERVICE_REFUSAL: Readonly<Partial<Record<number, string>>> = {
  [RESULT_BUSY]: "Wait for the vehicle to settle or the recovery cooldown to end.",
  [RESULT_DENIED]: "Check occupancy and recovery conditions.",
  [RESULT_FAR]: "Stand beside the hull.", [RESULT_OBSTRUCTED]: "Clear the recovery path.",
  [RESULT_NO_SUPPORT]: "Push toward deeper water on a clear shore.",
  [RESULT_NOT_YOURS]: "Access requires the owner's tribe.", [RESULT_SHORT]: "Missing supplies.",
  [RESULT_FULL]: "Already serviced.",
};

/** Rows of the open container shown at once. */
const OPEN_ROWS = 6;
/** Labels of the hotbar, armor and wardrobe rows, and the four buttons that act on the picked-up stack. */
export const KEY_INV_ROW_LABEL = 280;
export const KEY_INV_ACTION = 284;
const ACTIONS: readonly string[] = ["Drop", "Repair", "Unload", "Detach"];
const ARMOR_LABELS: readonly string[] = ["head", "torso", "hands", "legs", "feet"];
const CELL = 42;
const GAP = 3;
const PAD = 12;

/** The button that makes one from the picked-up blueprint. */
export const KEY_INV_CRAFT = 297;
export const KEY_VEHICLE_SERVICE = 2860;
export const KEY_VEHICLE_REFUEL = 2898;
export const KEY_VEHICLE_REPAIR = 2899;
export const KEY_INV_DEPLOY = 2900;
export const KEY_VEHICLE_TAB = 2901;
export const KEY_VEHICLE_RECOVER = 2902;
export const KEY_VEHICLE_FLIP = 2903;
export const KEY_VEHICLE_PULL = 2904;
/** By touch, with a stack picked up: use it, as a right click does, and take half of it, as a middle click does. */
export const KEY_INV_USE = 2905;
export const KEY_INV_HALF = 2906;
/** On a box that is only taken from (a supply drop's capsule): everything it holds, into the bag. */
export const KEY_OPEN_TAKE_ALL = 2907;
/** The dye swatches of wardrobe slot `k`: three keys from KEY_INV_DYE + 3 * k, one a colour. */
export const KEY_INV_DYE = 2908;
/** The survivor's sheet in the pack's Gear tab, apart from a tame's sheet, which may stand beside it. */
const SHEET_GEAR = SHEET_BAG + 2000;
/** A slot's colour by quality: none for primitive, then green, blue, purple, gold and cyan, as ARK's tiers read. */
const QUALITY_TINT: readonly number[] = [-1, 0x3f7a42, 0x31579a, 0x6c4290, 0x8f7426, 0x2b8790];

/** The info line of a blueprint: its quality, what it makes, and what making one takes at that quality. */
export function blueprintInfo(reg: Registry, item: number, q: number): string {
  const needs = reg.recipeOf[item];
  const cost: string[] = [];
  for (let k = 0; needs && k + 1 < needs.length; k += 2) cost.push(`${blueprintCost(needs[k + 1]!, q)} ${itemLabel(reg, needs[k]!)}`);
  return `${QUALITY_NAMES[q] ?? ""} ${itemLabel(reg, item)} blueprint: ${cost.join(", ")}`;
}

export class InventoryScreen implements Screen {
  readonly name = "inventory";
  readonly layer = "modal";
  readonly group = "bag";
  readonly hotkey = "KeyI";
  readonly dock = inventoryDock;
  // A box of Sir. EE's is only looked at: no press or key of the player's lands in it (container-visit.ts).
  get catchAll(): boolean { return !this.visit.watching; }
  get focusNav(): boolean { return !this.visit.watching; }
  get keepsPointer(): boolean { return this.visit.watching; }
  get keepsField(): boolean { return this.visit.watching; }
  private readonly card = new EquipmentCard();
  private readonly scope = new InventoryPages();
  private readonly pack = new SurvivorPack();
  private readonly visit: ContainerVisit;
  private lastItem = -1;
  readonly bands = [{ from: SHEET_BAG, count: SHEET_SPAN }, { from: STORED, count: STORE_END - STORED }, ...STATION_WORK_BANDS, { from: PACK_KEYS, count: 3200 }, { from: KEY_WRECK_HEADER, count: 9 }, { from: KEY_WRECK_STACK, count: 4 * 65536 }, { from: CARD, count: 100 }, { from: KEY_OPEN_ORDER, count: KEY_OPEN_SLOT + 300 - KEY_OPEN_ORDER }, { from: KEY_STATION_PANEL, count: KEY_STATION_SLOTS + 100 - KEY_STATION_PANEL }, { from: KEY_VEHICLE_SERVICE, count: KEY_INV_DYE + 3 * WARDROBE_SLOTS - KEY_VEHICLE_SERVICE }];
  open = false;
  /** Take all, while it is still asking for stacks. */
  readonly taking = new TakeAll();
  private readonly wreck = new WreckCard();
  /** The last thing used was a finger (Ui.touch): the screen's words name presses, not keys and mouse buttons. */
  touch = false;
  /** The app starts the world preview; the inventory never creates a vehicle directly. */
  onDeploy: ((slot: number) => void) | null = null;
  /** The context of the last build or press, which Place starts building through. */
  private at: ScreenCtx | null = null;
  private readonly vehicleSample = new RemoteSample();
  private vehicleBag = false;
  private serviceSeq = 0;
  private serviceHandle = 0;
  private serviceFeedback = "";
  /** Where the cards lay in the last build, for a drag. */
  readonly drops = new DropMap();
  /** The box and the bag show side by side, each its own column. */
  beside = false;
  /**
   * A stack pressed with the mouse: its box and slot, the page it lies on, and the pointer on the screen. `worn` is a
   * piece on the body or the open tame's saddle (SADDLE_SLOT), which a press let go in place takes off.
   */
  private drag: { box: number; slot: number; on: number; x: number; y: number; sx: number; sy: number; moved: boolean; worn: boolean } | null = null;
  /** The page each worn slot and the saddle slot lay on in the last build, by key. */
  private readonly slotPages = new Map<number, number>();
  /** The last card pressed and when, for a double-click, by `clock` in milliseconds. */
  private lastPress = { at: -1, t: 0 };
  clock: () => number = Date.now;
  /** A mouse is the pointer: keys act over the cards and the inspector shows them. */
  private mouse = false;
  /** The open tame's new name while it is typed, else null. */
  private typed: string | null = null;
  /** The tame's search field has the keyboard. */
  private searching = false;
  /** Ctrl is held: T moves one, and a digit empties its hotbar slot. */
  private ctrl = false;
  private readonly spend = new SpendCounter();

  /** Keep the container and its close state if the screen arrived after the server opened it. */
  constructor(open = false, visit = new ContainerVisit()) {
    this.open = open;
    this.visit = visit;
    this.scope.bag = this.pack;
  }

  isOpen(): boolean {
    return this.open;
  }

  show(): void {
    this.open = true;
  }

  result(seq: number, code: number, c: ScreenCtx): void {
    if (this.work.answer(seq, code)) c.hear("error");
    if (this.card.answer(seq, code, c.session)) this.shut(c.session);
    this.answer(seq, code, c.session?.tickClock ?? 0);
  }

  /** Hears `cue` through the interface of the last build or press. */
  private readonly heard = (cue: string): void => this.at?.hear(cue);

  key(code: string, down: boolean, repeat: boolean, c?: ScreenCtx): boolean {
    if (code === "ControlLeft" || code === "ControlRight") {
      this.ctrl = down;
      return false;
    }
    if (this.visit.watching) return false;
    const session = this.at?.session;
    // While a tame's new name is typed, Enter sends it and Escape lets it be; every other key is typing.
    if (this.typed !== null) {
      if (code !== "Enter" && code !== "NumpadEnter" && code !== "Escape") return false;
      if (down && !repeat) {
        if (code === "Escape" || !session) this.typed = null;
        else this.rename(session);
      }
      return true;
    }
    if (code === "Escape" && (this.pack.editing || this.searching)) {
      if (down && !repeat) this.pack.editing = this.searching = false;
      return true;
    }
    // A or E over a station's recipe, or with its button focused, makes all of it that can be made, or one, as in ARK.
    const reg = this.registry;
    if ((code === "KeyA" || code === "KeyE") && this.open && !this.keyboard() && session?.station && reg && this.visit.visible(session.open) && this.work.over(c?.focus ?? 0)) {
      if (down && !repeat) this.work.queue(session, c?.focus ?? 0, code === "KeyA" ? 0 : 1, () => this.station.rows(session, reg), this.heard);
      return true;
    }
    if (this.open && this.mouse && !this.pack.editing && !this.searching && !this.card.depth && session && code !== "Escape") {
      if (down && !repeat) return this.keyAct(code, session, c?.shift ?? false);
      return (/^Digit\d$/.test(code) && this.ctrl) || (/^(Key[ETQO]|Digit\d)$/.test(code) && this.keyTarget(session) >= 0);
    }
    if (code !== "Escape" || !this.card.depth) return false;
    if (down && !repeat && this.card.back()) this.heard("back");
    return true;
  }

  /** O over a stack drops it, as in ARK, before the rail's O opens Settings. */
  keyFirst(code: string, c: ScreenCtx): boolean {
    return code === "KeyO" && this.open && this.mouse && !this.keyboard() && !this.card.depth && !!c.session && this.keyTarget(c.session) >= 0;
  }

  dismiss(c: ScreenCtx): void {
    if (this.card.back()) return;
    if (this.work.storage && c.session?.station) this.work.storage = false;
    else this.close(c);
  }

  keyboard(): boolean { return this.pack.editing || this.searching || this.typed !== null; }
  typing(): boolean { return this.keyboard(); }
  text(key: number, value: string): boolean {
    if (!this.open) return false;
    if (key === PACK_SEARCH) this.pack.filter = value;
    else if (key === BOX_SEARCH && this.scope.side === BOX_SELF) this.pack.filter = value;
    else if (key === BOX_SEARCH) { this.scope.filter = value; this.scope.page = 0; }
    else if (key === SHEET_BAG + SHEET_NAME_INPUT && this.typed !== null) this.typed = fitBytes(value, MAX_NAME_BYTES);
    else return false;
    return true;
  }

  private inspectSlot(inv: Inventory): number {
    if (this.heldBox === BOX_SELF && this.held >= 0 && inv.item[this.held]) return this.held;
    if (this.lastItem >= 0 && inv.item[this.lastItem]) return this.lastItem;
    return inv.item.findIndex(id => id !== 0);
  }

  /** The open tame's handle, or 0 when it is out of view. */
  private tameHandle(session: ClientSession): number {
    const id = session.subject?.id ?? -1;
    if (id < 0 || typeof session.sampleRemote !== "function") return 0;
    session.sampleRemote(this.vehicleSample);
    const r = this.vehicleSample, i = r.id.subarray(0, r.count).indexOf(id);
    return i < 0 ? 0 : makeHandle(id, r.gen[i]!);
  }

  /** Sends the typed name for the open tame, and stops typing. */
  private rename(session: ClientSession): void {
    const handle = this.tameHandle(session), name = (this.typed ?? "").trim();
    this.typed = null;
    if (handle && name) session.command(CMD_NAME, (w) => (w.u32(handle), w.string(name)));
  }

  /** A press on a stat sheet's own parts: a "+", a worn slot, the tame's name. True if it was one. */
  private sheetPress(key: number, c: ScreenCtx): boolean {
    const session = c.session!, subject = session.subject, own = session.inventory;
    const tame = !!subject && !!this.visit.visible(session.open);
    if (key === SHEET_BAG + SHEET_NAME && tame && subject.owned) {
      this.typed = session.open?.name ?? "";
      c.focusTo(SHEET_BAG + SHEET_NAME_INPUT);
      return true;
    }
    if (key === SHEET_BAG + SHEET_NAME_SAVE) {
      this.rename(session);
      return true;
    }
    if (key === SHEET_BAG + SHEET_NAME_INPUT) return true;
    const stat = plusOf(SHEET_BAG, key);
    if (stat >= 0 && tame) {
      if (subject.owned && subject.id >= 0) session.command(CMD_ORDER, (w) => (w.u32(subject.id), w.u8(ORDER_LEVEL + stat)));
      return true;
    }
    if (stat >= 0) {
      session.command(CMD_SPEND, (w) => w.u8(stat));
      // The last point spent shows what the next ones are for: the engrams.
      if (this.spend.ask(session.progress)) characterDock.find((d) => d.id === "engrams")?.open(c);
      return true;
    }
    const at = this.wornSlot(key, session);
    if (at >= 0 && own) {
      this.takeOff(BOX_SELF, at, session);
      return true;
    }
    return key >= SHEET_BAG && key < SHEET_BAG + SHEET_SPAN;
  }

  /** The survivor's slot a worn slot's key on a sheet is, or -1. */
  private wornSlot(key: number, session: ClientSession): number {
    const own = session.inventory, k = Math.max(slotOf(SHEET_BAG, key), slotOf(SHEET_GEAR, key));
    if (!own || own.armor < 0 || k < 0) return -1;
    return k < ARMOR_SLOTS ? own.armor + k : own.wardrobe + k - ARMOR_SLOTS;
  }

  /** What is in a worn slot, or with SADDLE_SLOT the open tame's saddle, comes off: a piece into the bag, a saddle into the tame. */
  private takeOff(box: number, slot: number, session: ClientSession): void {
    const subject = session.subject;
    if (slot === SADDLE_SLOT) {
      if (subject?.owned && subject.id >= 0 && subject.saddled) session.command(CMD_ORDER, (w) => (w.u32(subject.id), w.u8(ORDER_UNSADDLE)));
      return;
    }
    const item = this.box(session, box)?.item[slot] ?? 0;
    if (item) session.command(CMD_MOVE, (w) => (w.bits(box, 1), w.varint(slot), w.bits(BOX_SELF, 1), w.varint(MOVE_AUTO), w.u16(0), w.u16(item)));
  }

  /** Fits the saddle in `slot` of `box` to the open tame, or with `item` 0 takes its saddle off into `slot` of `box` (MOVE_AUTO: anywhere). */
  private saddle(box: number, slot: number, item: number, session: ClientSession): void {
    session.command(CMD_SADDLE, (w) => (w.bits(box, 1), w.varint(slot), w.u16(item)));
  }

  /** A worn slot or the open tame's saddle slot under `key` that holds something, as box * SLOT_STRIDE + slot, or -1. */
  private wornAt(key: number, session: ClientSession): number {
    const at = this.wornSlot(key, session), subject = session.subject;
    if (at >= 0) return session.inventory!.item[at] ? BOX_SELF * SLOT_STRIDE + at : -1;
    return key === KEY_OPEN_UNSADDLE && subject?.owned && subject.saddled && this.visit.visible(session.open) ? BOX_OPEN * SLOT_STRIDE + SADDLE_SLOT : -1;
  }

  pointer(kind: number, key: number, x: number, y: number, button: number, c: ScreenCtx): boolean {
    this.at = c;
    if (!c.session || this.visit.watching) return false;
    if (kind === 2) this.work.hover(key);
    if (this.dragged(kind, key, x, y, button, c.session)) return true;
    if (kind === 0 && c.session.station && this.visit.visible(c.session.open) && c.registry) {
      if (key === KEY_STATION_VIEW && this.work.storage) { this.work.storage = false; c.hear("tab"); return true; }
      if (this.work.click(key, c.session, c.registry, this.taking, () => this.station.rows(c.session!, c.registry!), this.heard)) return true;
    }
    if (kind === 0 && button === 0) {
      // A press anywhere but the field typed in ends the typing.
      if (key !== BOX_SEARCH) this.searching = false;
      if (this.typed !== null && key !== SHEET_BAG + SHEET_NAME_INPUT && key !== SHEET_BAG + SHEET_NAME_SAVE) this.typed = null;
      if (!this.card.depth && this.sheetPress(key, c)) return true;
    }
    const box = this.visit.visible(c.session.open);
    if (kind === 0 && button === 0 && box && !this.card.depth) {
      if ((key === PULL_AMMO || key === SPLIT_AMMO) && box.turretRef !== undefined) {
        const ref = box.turretRef;
        if (!this.scope.controlSeq) this.scope.controlSeq = c.session.command(CMD_STRUCT, w => {
          w.u32(ref);
          w.u8(key === PULL_AMMO ? STRUCT_PULL_AMMO : STRUCT_SPLIT_AMMO);
        });
        return true;
      }
      if (key === SHIELD_CONTROLS && box.deviceRef !== undefined) {
        const ref = box.deviceRef;
        if (!this.scope.controlSeq) this.scope.controlSeq = c.session.command(CMD_STRUCT, w => writeDeviceAct(w, ref, 0, 0, ""));
        return true;
      }
      if (key === LOAD_ELEMENT && c.registry && (box.deviceRef !== undefined || generatorOpen(c.session, c.registry))) {
        const slot = elementSlot(c.session, c.registry);
        if (slot >= 0) this.across(BOX_SELF, slot, c.session, 1);
        return true;
      }
      if (key === GENERATOR_RANGE && c.registry && c.session.station && generatorOpen(c.session, c.registry)) {
        toggleRange(c.session, c.session.station.ref);
        return true;
      }
      if (key === GENERATOR_SWITCH && c.registry && c.session.station && generatorOpen(c.session, c.registry)) {
        const { kind, ref } = c.session.station;
        // Two toggles before the first reply would waste a whole Element.
        if (!this.scope.controlSeq && (c.registry.burning[kind] || box.inventory.total(c.registry.index.get("core:element")!))) {
          this.scope.controlSeq = lightStation(c.session, ref);
        }
        return true;
      }
      if (key === SOURCE || key === BAG || key === DETAILS || key === GEAR) {
        const side = key === BAG || key === GEAR ? BOX_SELF : BOX_OPEN;
        if (side !== this.scope.side || this.scope.details !== (key === DETAILS) || this.scope.gear !== (key === GEAR)) c.hear("tab");
        this.scope.side = side;
        this.scope.details = key === DETAILS;
        this.scope.gear = key === GEAR;
        return true;
      }
      if (key === BOX_SEARCH) {
        this.searching = true;
        c.focusTo(key);
        return true;
      }
      const self = this.scope.side === BOX_SELF;
      if (key === BOX_BACK || key === BOX_NEXT) {
        this.scope.page += key === BOX_BACK ? -1 : 1;
        this.held = -1;
        return true;
      }
      if (key === BOX_SORT) {
        if (self) this.pack.sort = (this.pack.sort + 1) % SORTS.length;
        else { this.scope.sort = (this.scope.sort + 1) % SORTS.length; this.scope.page = 0; }
        return true;
      }
      if (key === BOX_ALL && c.registry) {
        this.moveAll(c.session, self ? BOX_SELF : BOX_OPEN, this.scope.listed(c.registry, self ? c.session.inventory! : box.inventory, self));
        return true;
      }
      if (key === EMPTY) { this.scope.page = 0; this.scope.empty = !this.scope.empty; return true; }
      if (key === BOX_HALF) { if (this.held >= 0) this.half = !this.half; return true; }
      if (key === BOX_USE) {
        const inv = this.box(c.session, this.heldBox);
        if (this.held >= 0 && inv) this.use(this.heldBox, this.held, inv, c.session);
        return true;
      }
      if (key === TRANSFER && this.held >= 0) {
        const destBox = this.heldBox === BOX_OPEN ? BOX_SELF : BOX_OPEN;
        const fromBox = this.heldBox, from = this.held, src = this.box(c.session, fromBox), item = src?.item[from] ?? 0;
        if (item === 0 || (destBox === BOX_OPEN && box.takeOnly)) return true;
        const count = this.half ? Math.max(1, src!.count[from]! >> 1) : 0;
        c.session.command(CMD_MOVE, w => (w.bits(fromBox, 1), w.varint(from), w.bits(destBox, 1), w.varint(MOVE_AUTO), w.u16(count), w.u16(item)));
        this.held = -1;
        c.hear("slot/drop");
        return true;
      }
    }
    if (c.session.inventory && (!box || this.beside) && !this.card.depth) {
      if (kind === 0 && button === 0) {
        if (key === PACK_STORE) {
          if (this.pack.valid(c.session)) this.across(BOX_SELF, this.pack.selected, c.session);
          return true;
        }
        if (key === PACK_SORT) {
          this.pack.sort = (this.pack.sort + 1) % SORTS.length;
          return true;
        }
        if (key === PACK_STORE_ALL) {
          if (box && !box.takeOnly && c.registry) this.moveAll(c.session, BOX_SELF, this.pack.listed(c.session, c.registry));
          return true;
        }
        this.pack.editing = key === PACK_SEARCH;
        if (key === PACK_BAG || key === PACK_BELT || key === PACK_GEAR) {
          if (this.pack.tab !== key) c.hear("tab");
          this.pack.arranging = false;
          this.pack.tab = key;
          this.pack.filter = "";
          this.held = -1;
          return true;
        }
        if (key === PACK_ARRANGE && this.pack.valid(c.session)) {
          this.pack.arranging = !this.pack.arranging;
          this.pack.filter = "";
          this.held = this.pack.arranging ? this.pack.selected : -1;
          this.heldBox = BOX_SELF;
          return true;
        }
        if (key === PACK_SEARCH) { c.focusTo(key); return true; }
        if (key === PACK_TRANSFER || key === KEY_INV_HALF) {
          if (this.pack.valid(c.session)) c.hear("slot/drop");
          this.pack.move(c.session, key === KEY_INV_HALF);
          return true;
        }
        if ((key === KEY_INV_USE || key === KEY_INV_ACTION) && this.pack.valid(c.session)) {
          this.held = this.pack.selected; this.heldBox = BOX_SELF;
          this.press(0, key, 0, c.session);
          return true;
        }
        if (key >= KEY_INV_SLOT && key < KEY_OPEN_SLOT && (key-KEY_INV_SLOT)%3 === 0) {
          const slot = (key-KEY_INV_SLOT)/3;
          if (this.pack.arranging) {
            if (this.pack.valid(c.session) && this.held>=0) this.press(0,key,0,c.session);
            this.pack.arranging=false;
            this.held=-1;
            return true;
          }
          // A box's stack picked up is put down on the bag's card.
          if (this.beside && this.held >= 0 && this.heldBox === BOX_OPEN) {
            this.press(0, key, 0, c.session);
            return true;
          }
          this.pack.pick(slot, c.session); this.lastItem = slot; this.held = -1;
          if (c.session.inventory.item[slot]) c.hear("slot/pick");
          return true;
        }
      }
      if (key === CARD && this.pack.valid(c.session)) this.lastItem = this.pack.selected;
    }
    if (c.session.inventory && !box && key >= CARD && key < CARD + 100) {
      if (kind !== 0 || button === 0) this.card.input(kind, key, y, c.finger, this.inspectSlot(c.session.inventory), c.session);
      return true;
    }
    if (this.card.depth) return true;
    this.press(kind, key, button, c.session);
    return true;
  }

  /** Milliseconds between two presses of one card that send its stack across. */
  static readonly DOUBLE_MS = 350;

  /**
   * A press, move or release that is a drag of a card, or a second press that sends it across; true if it was. A drag
   * let go over the other column sends the stack there, over a card puts it on that slot, over the hotbar into its slot.
   */
  private dragged(kind: number, key: number, x: number, y: number, button: number, session: ClientSession): boolean {
    const d = this.drag;
    if (kind === 3) { this.drag = null; return false; }
    if (d && kind === 2) {
      d.x = x;
      d.y = y - this.drops.scroll(d.on);
      if (!d.moved && Math.hypot(d.x - d.sx, d.y - d.sy) > 6) d.moved = true;
      return true;
    }
    if (d && kind === 1) {
      this.drag = null;
      // A worn slot pressed and let go in place is a press: what it holds comes off.
      if (!d.moved && d.worn) this.takeOff(d.box, d.slot, session);
      if (!d.moved) return d.worn;
      this.held = -1;
      this.drop(d.box, d.slot, this.drops.at(d.x, d.y), session);
      return true;
    }
    if (kind !== 0 || button !== 0) return false;
    // A mouse on a worn slot or the saddle drags what it holds; a finger takes it off with the press.
    const worn = this.wornAt(key, session);
    if (worn >= 0) {
      if (!this.frame(key)?.grab) return false;
      const on = this.slotPages.get(key) ?? ON_MAIN, sy = y - this.drops.scroll(on);
      this.drag = { box: Math.floor(worn / SLOT_STRIDE), slot: worn % SLOT_STRIDE, on, x, y: sy, sx: x, sy, moved: false, worn: true };
      this.lastPress = { at: -1, t: 0 };
      return true;
    }
    const at = this.where(key, session), box = Math.floor(at / SLOT_STRIDE), slot = at % SLOT_STRIDE;
    const inv = at < 0 ? null : this.box(session, box);
    if (!inv?.item[slot]) return false;
    // A press that ends a Move or puts a picked-up stack down elsewhere is not the first of a double-click.
    const counts = !this.pack.arranging && (this.held < 0 || (this.held === slot && this.heldBox === box));
    const now = this.clock(), twice = counts && this.lastPress.at === at && now >= this.lastPress.t && now - this.lastPress.t < InventoryScreen.DOUBLE_MS;
    this.lastPress = { at: counts && !twice ? at : -1, t: now };
    if (twice) {
      this.drag = null;
      this.held = -1;
      this.heard("slot/drop");
      // With no box open a piece of gear is put on, as ARK does; with one open it goes across.
      if (box === BOX_SELF && !this.visit.visible(session.open) && this.wearable(inv.item[slot]!)) this.use(box, slot, inv, session);
      else this.across(box, slot, session);
      return true;
    }
    if (this.frame(key)?.grab) {
      const on = box === BOX_OPEN && this.beside ? ON_SIDE : ON_MAIN, sy = y - this.drops.scroll(on);
      this.drag = { box, slot, on, x, y: sy, sx: x, sy, moved: false, worn: false };
    }
    return false;
  }

  /** Whether `item` is worn on the body: armour or clothes. */
  private wearable(item: number): boolean {
    const reg = this.registry;
    return !!reg && (reg.wearSlot[item]! >= 0 || reg.garmentSlot[item]! >= 0);
  }

  /** The node `key` as the last build left it. */
  private frame(key: number) {
    return this.at?.frame.find(key) ?? null;
  }

  /**
   * What a stack let go of at `target` (DropMap.at) does. A saddle let go on the tame's saddle slot is fitted, and the
   * saddle dragged off it goes into the box it is let go over. A worn piece let go over the bag comes off.
   */
  private drop(fromBox: number, from: number, target: number, session: ClientSession): void {
    if (target < 0) return;
    const box = Math.floor(target / SLOT_STRIDE), slot = target % SLOT_STRIDE;
    if (from === SADDLE_SLOT) {
      if (slot === SADDLE_SLOT) return;
      this.heard("slot/drop");
      return this.saddle(box, slot === ANY_SLOT ? MOVE_AUTO : slot, 0, session);
    }
    if (slot === SADDLE_SLOT) {
      const item = this.box(session, fromBox)?.item[from] ?? 0;
      const fits = !!item && !!this.registry?.saddleFits[item];
      this.heard(fits ? "slot/drop" : "error");
      if (fits) this.saddle(fromBox, from, item, session);
      return;
    }
    if (slot === ANY_SLOT) {
      const worn = box === fromBox && this.isWorn(fromBox, from, session);
      if (box !== fromBox || worn) this.heard("slot/drop");
      if (box !== fromBox) this.across(fromBox, from, session);
      else if (worn) this.takeOff(fromBox, from, session);
      return;
    }
    const refused = this.refuses(session, fromBox, from, box, slot);
    this.heard(refused ? "error" : "slot/drop");
    if (!refused) this.place(fromBox, from, box, slot, false, session);
  }

  /** Whether `slot` of `box` is one of the survivor's armour or clothes slots. */
  private isWorn(box: number, slot: number, session: ClientSession): boolean {
    const own = session.inventory;
    return box === BOX_SELF && !!own && own.armor >= 0 && slot >= own.armor && slot < own.wardrobe + WARDROBE_SLOTS;
  }

  /**
   * Sends the stack across: out of the box into the bag, out of the bag into the open box, or with none open onto the
   * hotbar. `count` 0 sends it whole.
   */
  private across(box: number, slot: number, session: ClientSession, count = 0): void {
    const src = this.box(session, box), item = src?.item[slot] ?? 0;
    const open = this.visit.visible(session.open);
    if (!item) return;
    // A worn piece with nowhere to go across comes off into the bag.
    if (box === BOX_SELF && !open && this.isWorn(box, slot, session)) {
      this.takeOff(box, slot, session);
      return;
    }
    if (box === BOX_SELF && !open) {
      this.pack.pick(slot, session);
      this.pack.move(session, false);
      return;
    }
    if (box === BOX_SELF && open?.takeOnly) return;
    const to = box === BOX_SELF ? BOX_OPEN : BOX_SELF;
    session.command(CMD_MOVE, (w) => (w.bits(box, 1), w.varint(slot), w.bits(to, 1), w.varint(MOVE_AUTO), w.u16(count), w.u16(item)));
  }

  /** The stack the keys act on: the card under the pointer, else the chosen one. Box * SLOT_STRIDE + slot, or -1. */
  private keyTarget(session: ClientSession): number {
    if (this.hover >= 0 && this.box(session, this.hoverBox)?.item[this.hover]) return this.hoverBox * SLOT_STRIDE + this.hover;
    if (this.held >= 0 && this.box(session, this.heldBox)?.item[this.held]) return this.heldBox * SLOT_STRIDE + this.held;
    const packShown = !this.card.depth && this.pack.tab !== PACK_GEAR && (this.beside || !this.visit.visible(session.open));
    return packShown && this.pack.valid(session) ? BOX_SELF * SLOT_STRIDE + this.pack.selected : -1;
  }

  /**
   * The keys over the stack under the pointer or chosen, ARK's beside ours: E uses; T sends across, Shift+T half of it
   * and Ctrl+T one; Q or O drops; 1 to 0, with Shift or without, put it in that hotbar slot. Ctrl and a digit empty
   * that hotbar slot into the bag. True if one did.
   */
  private keyAct(code: string, session: ClientSession, shift: boolean): boolean {
    const digit = /^Digit\d$/.test(code) ? (Number(code[5]) + 9) % 10 : -1;
    const own = session.inventory;
    if (digit >= 0 && this.ctrl) {
      const at = own && own.hotbar >= 0 ? own.hotbar + digit : -1, item = at >= 0 ? own!.item[at]! : 0;
      if (item) session.command(CMD_MOVE, (w) => (w.bits(BOX_SELF, 1), w.varint(at), w.bits(BOX_SELF, 1), w.varint(MOVE_AUTO), w.u16(0), w.u16(item)));
      return at >= 0;
    }
    if (code !== "KeyE" && code !== "KeyT" && code !== "KeyQ" && code !== "KeyO" && digit < 0) return false;
    const at = this.keyTarget(session), box = Math.floor(at / SLOT_STRIDE), slot = at % SLOT_STRIDE, inv = at < 0 ? null : this.box(session, box);
    if (!inv) return false;
    if (code === "KeyE") this.use(box, slot, inv, session);
    else if (code === "KeyT") {
      this.heard("slot/drop");
      this.across(box, slot, session, this.ctrl ? 1 : shift ? Math.max(1, inv.count[slot]! >> 1) : 0);
    } else if (code === "KeyQ" || code === "KeyO") {
      if (box !== BOX_SELF) return false;
      session.command(CMD_DROP, (w) => (w.varint(slot), w.u16(0), w.u16(inv.item[slot]!)));
    } else {
      if (!own || own.hotbar < 0) return false;
      const refused = this.refuses(session, box, slot, BOX_SELF, own.hotbar + digit);
      this.heard(refused ? "error" : "slot/drop");
      if (!refused) this.place(box, slot, BOX_SELF, own.hotbar + digit, false, session);
    }
    this.held = -1;
    return true;
  }

  /** The server's answer to a command of this session's, for whichever of the screen's asks it was. */
  answer(seq: number, code: number, tick: number): void {
    if (seq && seq === this.scope.controlSeq) {
      this.scope.controlSeq = 0;
      this.scope.controlError = code === RESULT_OK ? "" : STRUCT_REASONS[code] ?? "Controls unavailable";
    }
    this.serviceResult(seq, code);
    this.taking.result(seq, code, tick);
  }

  private serviceResult(seq: number, code: number): void {
    if (!this.serviceSeq || seq !== this.serviceSeq) return;
    this.serviceSeq = 0;
    this.serviceFeedback = code === RESULT_OK ? "" : SERVICE_REFUSAL[code] ?? "Service unavailable.";
    if (code !== RESULT_OK) this.heard("error");
  }

  private service: { handle: number; fuel: boolean; repair: boolean; boat: boolean; car: boolean; recover: boolean; lines: string[] } | null = null;
  /** Box and slot of the picked-up stack. `held` is -1 for none. */
  heldBox = BOX_SELF;
  held = -1;
  /** Move only half of the picked-up stack. */
  private half = false;
  /** Box and slot under the pointer. `hover` is -1 for none. */
  hoverBox = BOX_SELF;
  hover = -1;
  /** Paging of the open container. */
  page = 0;
  private pageSize = 60;
  private pages = 1;
  /** As of the last build. pointer() uses it to tell a load or an attach from a move. */
  private registry: Registry | null = null;
  /** What an open crafting station makes, and its queue. */
  private readonly station = new StationPanel();
  private readonly work = new StationWork();

  private box(session: ClientSession, which: number): Inventory | null {
    return which === BOX_OPEN ? (this.visit.visible(session.open)?.inventory ?? null) : session.inventory;
  }

  /** The box and slot a node key names, as box * SLOT_STRIDE + slot, or -1. */
  private where(key: number, session: ClientSession): number {
    const own = session.inventory;
    const direct = storedSlot(key);
    if (direct) {
      const [which, slot] = direct, inv = this.box(session, which);
      return inv && slot < inv.cap ? which * SLOT_STRIDE + slot : -1;
    }
    const s = (key - KEY_INV_SLOT) / 3;
    if (own && key < KEY_OPEN_SLOT && Number.isInteger(s) && s >= 0 && s < own.cap) return BOX_SELF * SLOT_STRIDE + s;
    // A worn slot on a sheet, so the keys act on the piece under the pointer.
    const worn = this.wornSlot(key, session);
    if (worn >= 0) return BOX_SELF * SLOT_STRIDE + worn;
    // An open container's key gives the place on the page, and the page gives the slot.
    const other = this.box(session, BOX_OPEN);
    const i = (key - KEY_OPEN_SLOT) / 3;
    if (other && Number.isInteger(i) && i >= 0 && i < this.pageSize && this.page * this.pageSize + i < other.cap) return BOX_OPEN * SLOT_STRIDE + this.page * this.pageSize + i;
    return -1;
  }

  /** Also closes the open container. */
  close(c?: ScreenCtx): void {
    this.shut(c?.session ?? null);
  }

  /** Closes it, and closes the container the server has open. */
  shut(session: ClientSession | null): void {
    this.open = false;
    this.visit.dismiss();
    this.hover = -1;
    this.card.reset(); this.lastItem = -1;
    this.serviceSeq = 0; this.serviceFeedback = "";
    this.held = -1;
    this.pack.reset();
    this.taking.stop();
    this.typed = null;
    this.searching = this.ctrl = false;
    if (session?.open && !this.visit.his) session.command(CMD_CLOSE);
  }

  /** `kind` is 0 for down, 1 for up, 2 for move. */
  press(kind: number, key: number, button: number, session: ClientSession): void {
    if (session.open?.takeOnly && (this.registry?.holds[session.open.kind ?? 0] === "wreck" || (key >= KEY_WRECK_STACK && key < KEY_WRECK_STACK + 4 * 65536))) {
      if (kind === 0 && key === KEY_OPEN_TAKE_ALL) this.takeAll(session);
      else if (kind === 0 && wreckSlot(key) >= 0) this.taking.one(session, wreckSlot(key));
      return;
    }
    const at = this.where(key, session);
    const box = at < 0 ? BOX_SELF : Math.floor(at / SLOT_STRIDE);
    let slot = at < 0 ? -1 : at % SLOT_STRIDE;
    if (box === BOX_SELF && slot >= 0 && session.inventory?.item[slot]) this.lastItem = slot;
    if (kind === 2) {
      this.hoverBox = box;
      this.hover = slot;
      return;
    }
    if (kind === 0 && this.registry && this.station.click(key, session, this.registry, this.heard)) return;
    if (kind === 0 && key === KEY_VEHICLE_TAB) { this.vehicleBag = !this.vehicleBag; this.heard("tab"); return; }
    if (kind === 0 && (key === KEY_VEHICLE_RECOVER || key === KEY_VEHICLE_FLIP || key === KEY_VEHICLE_PULL)) {
      const service = this.service;
      if (service && (key === KEY_VEHICLE_FLIP ? service.car : service.recover)) this.serviceSeq = session.command(CMD_VEHICLE, w => { w.u8(key === KEY_VEHICLE_FLIP ? VEHICLE_FLIP : key === KEY_VEHICLE_PULL ? VEHICLE_PULL : VEHICLE_RECOVER); w.u32(service.handle); });
      return;
    }
    if (kind === 0 && (key === KEY_VEHICLE_REFUEL || key === KEY_VEHICLE_REPAIR)) {
      const service = this.service, refuel = key === KEY_VEHICLE_REFUEL;
      if (service && (refuel ? service.fuel : service.repair)) this.serviceSeq = session.command(CMD_VEHICLE, w => { w.u8(refuel ? VEHICLE_REFUEL : VEHICLE_REPAIR); w.u32(service.handle); if (refuel) w.u8(0); });
      return;
    }
    if (kind === 0 && key === KEY_INV_DEPLOY && this.heldBox === BOX_SELF && this.held >= 0 && this.registry?.vehicleDeploy[session.inventory?.item[this.held] ?? 0]) {
      this.onDeploy?.(this.held); if (this.onDeploy) this.shut(session); return;
    }
    const subject = this.service ? null : session.subject;
    if (kind === 0 && subject?.owned && subject.id >= 0 && (key === KEY_OPEN_ORDER || key === KEY_OPEN_ORDER + 1 || key === KEY_OPEN_UNSADDLE)) {
      // Orders to an owned creature: follow or stay, the next stance, or its saddle off.
      if (key === KEY_OPEN_UNSADDLE && !subject.saddled) return;
      const next = (subject.stance + 1) % STANCE_WORDS.length;
      const what = key === KEY_OPEN_UNSADDLE ? ORDER_UNSADDLE : key === KEY_OPEN_ORDER ? (subject.following ? ORDER_STAY : ORDER_FOLLOW) : next === STANCE_WORDS.length - 1 ? ORDER_YOURS : ORDER_STANCE + next;
      session.command(CMD_ORDER, (w) => (w.u32(subject.id), w.u8(what)));
      return;
    }
    if (kind === 0 && subject?.owned && subject.id >= 0 && key === KEY_OPEN_WANDER) {
      session.command(CMD_ORDER, (w) => (w.u32(subject.id), w.u8(subject.wandering ? ORDER_STAY : ORDER_WANDER)));
      return;
    }
    if (kind === 0 && subject?.owned && subject.id >= 0 && key === KEY_OPEN_SHELL && this.registry?.ids[session.open?.kind ?? 0] === "core:iguanodon") {
      session.command(CMD_ORDER, w => { w.u32(subject.id); w.u8(ORDER_SEED); });
      return;
    }
    if (kind === 0 && subject?.owned && subject.id >= 0 && subject.shell && key === KEY_OPEN_SHELL) {
      session.command(CMD_ORDER, w => { w.u32(subject.id); w.u8(subject.shell === 2 ? ORDER_EMERGE : ORDER_RETRACT); });
      return;
    }
    if (kind === 0 && subject?.owned && subject.watch && key === KEY_OPEN_SENTRY) {
      const handle = this.tameHandle(session);
      if (handle) sendSentryOrder(session, subject.id, handleGen(handle), subject.watch);
      return;
    }
    if (kind === 0 && subject?.owned && subject.id >= 0 && key === KEY_OPEN_MATE) {
      session.command(CMD_ORDER, (w) => (w.u32(subject.id), w.u8(subject.mating ? ORDER_UNMATE : ORDER_MATE)));
      return;
    }
    if (kind === 0 && (key === KEY_OPEN_PAGE || key === KEY_OPEN_PAGE + 2)) {
      this.page = Math.max(0, Math.min(this.pages - 1, this.page + (key === KEY_OPEN_PAGE ? -1 : 1)));
      return;
    }
    if (kind === 0 && key === KEY_INV_CRAFT) {
      // One made from the picked-up blueprint, where it lies: the server says if that is not where it is made.
      const bp = this.box(session, this.heldBox);
      const from = this.held;
      const which = this.heldBox;
      this.held = -1;
      if (bp && from >= 0 && (bp.flags[from]! & FLAG_BLUEPRINT) !== 0) {
        session.command(CMD_CRAFT_BLUEPRINT, (w) => (w.bits(which, 1), w.varint(from), w.u8(1)));
        this.heard("craft/queue");
      }
      return;
    }
    if (kind === 0 && key >= KEY_INV_ACTION && key < KEY_INV_ACTION + ACTIONS.length) {
      // The four buttons act on a stack picked up from the survivor's own slots.
      const own = session.inventory;
      const from = this.held;
      this.held = -1;
      if (!own || from < 0 || this.heldBox !== BOX_SELF || own.item[from] === 0) return;
      const op = [CMD_DROP, CMD_REPAIR, CMD_UNLOAD, CMD_DETACH][key - KEY_INV_ACTION]!;
      session.command(op, (w) => {
        w.varint(from);
        if (op === CMD_DROP) (w.u16(0), w.u16(own.item[from]!));
      });
      return;
    }
    if (kind === 0 && key === KEY_INV_HALF) { if (this.held >= 0) this.half = !this.half; return; }
    if (kind === 0 && key === KEY_OPEN_TAKE_ALL) {
      this.takeAll(session);
      return;
    }
    if (kind === 0 && key === KEY_INV_USE) {
      const from = this.held, mine = this.box(session, this.heldBox);
      if (from >= 0 && mine) this.use(this.heldBox, from, mine, session);
      return;
    }
    const inv = this.box(session, box);
    if (kind !== 0 || slot < 0 || !inv) return;
    if (button === 2) {
      // A right click on what a supply drop holds takes it.
      if (box === BOX_OPEN && session.open?.takeOnly) this.take(session, slot);
      else this.use(box, slot, inv, session);
      this.held = -1;
      return;
    }
    if (this.held < 0) {
      if (inv.item[slot] === 0) return;
      this.heldBox = box;
      this.held = slot;
      this.half = button === 1;
      this.heard("slot/pick");
      return;
    }
    const fromBox = this.heldBox;
    const from = this.held;
    const src = this.box(session, fromBox);
    // A slot that does not take the stack keeps it picked up, as the server would refuse the move.
    if (src && !(fromBox === box && from === slot) && this.refuses(session, fromBox, from, box, slot)) return this.heard("error");
    this.held = -1;
    this.heard("slot/drop");
    this.place(fromBox, from, box, slot, this.half, session);
  }

  /** Puts the stack in `from` of `fromBox` down on `slot` of `box`: a move, a swap, a load into a weapon or an attachment. */
  private place(fromBox: number, from: number, box: number, slot: number, half: boolean, session: ClientSession): void {
    const src = this.box(session, fromBox), inv = this.box(session, box);
    if (!src || !inv || (fromBox === box && from === slot) || src.item[from] === 0) return;
    const count = half ? Math.max(1, src.count[from]! >> 1) : 0;
    // Out of a box that is only taken from, a stack cannot change places with another: put down on one it does not join,
    // it goes wherever it fits in the bag.
    if (fromBox === BOX_OPEN && box === BOX_SELF && session.open?.takeOnly && inv.item[slot] !== 0 && !(this.registry && joins(src, from, inv, slot, this.registry))) slot = MOVE_AUTO;
    // Ammunition put down on a carried weapon that takes it sets the weapon's ammunition kind. An attachment that fits is attached.
    const target = fromBox === BOX_SELF && box === BOX_SELF && this.registry ? (this.registry.defs[inv.item[slot]!] as ItemDef | null)?.weapon : undefined;
    const what = this.registry?.ids[src.item[from]!] ?? "";
    if (target?.ammo?.includes(what)) {
      session.command(CMD_LOAD, (w) => (w.varint(slot), w.u16(src.item[from]!)));
      return;
    }
    if (target?.fits?.includes(what)) {
      session.command(CMD_ATTACH, (w) => (w.varint(slot), w.varint(from)));
      return;
    }
    session.command(CMD_MOVE, (w) => {
      w.bits(fromBox, 1);
      w.varint(from);
      w.bits(box, 1);
      w.varint(slot);
      w.u16(count);
      w.u16(src.item[from]!);
    });
  }

  /**
   * Whether a stack moved from `from` of `fromBox` to `slot` of `box` breaks the slot rules the server moves by (fitsSlot):
   * it does not fit there, or what lies there would swap back into a slot that does not take it.
   */
  private refuses(session: ClientSession, fromBox: number, from: number, box: number, slot: number): boolean {
    const reg = this.registry, a = this.box(session, fromBox), b = this.box(session, box);
    if (!reg || !a || !b || from >= a.cap || slot >= b.cap || a.item[from] === 0) return false;
    const item = a.item[from]!, flags = a.flags[from]! & ~FLAG_ON, other = b.item[slot]!;
    if (!fitsSlot(b, slot, item, reg, flags)) return true;
    // A loaded round or a fitted part put down on a weapon loads or fits it, and never swaps.
    if (fromBox === BOX_SELF && box === BOX_SELF) {
      const weapon = (reg.defs[other] as ItemDef | null)?.weapon, what = reg.ids[item] ?? "";
      if (weapon?.ammo?.includes(what) || weapon?.fits?.includes(what)) return false;
    }
    return other !== 0 && (other !== item || b.flags[slot] !== flags) && !fitsSlot(a, from, other, reg, b.flags[slot]!);
  }

  /** Takes the stack in `slot` of the open box into the bag, onto its like first. */
  private take(session: ClientSession, slot: number): void {
    const item = this.box(session, BOX_OPEN)?.item[slot] ?? 0;
    if (item !== 0) session.command(CMD_MOVE, (w) => (w.bits(BOX_OPEN, 1), w.varint(slot), w.bits(BOX_SELF, 1), w.varint(MOVE_AUTO), w.u16(0), w.u16(item)));
  }

  /**
   * Everything the open box holds, a stack to each free slot of the bag, while there is room. The moves are asked a
   * few at a time over the next frames (take-all.ts), since the server runs only so many of a session's commands a tick.
   */
  private takeAll(session: ClientSession): void {
    this.taking.begin(session);
    this.held = -1;
  }

  /**
   * Take all, `from` BOX_OPEN, or Store all, BOX_SELF: the stacks in `slots`, asked for as Take all's are. The search
   * that found them is cleared, as ARK clears it.
   */
  private moveAll(session: ClientSession, from: number, slots: readonly number[]): void {
    const listed = new Set(slots);
    this.taking.begin(session, (slot) => listed.has(slot), from);
    this.held = -1;
    if (from === BOX_SELF) this.pack.filter = "";
    else this.scope.filter = "";
  }

  /** Uses what is in `slot` of `box`, as its action button says (useLabel): a right click, or the button itself. */
  private use(box: number, slot: number, inv: Inventory, session: ClientSession): void {
    const reg = this.registry, item = inv.item[slot]!;
    const onCreature = reg && (reg.doseTorpor[item]! > 0 || !!reg.saddleFits[item] || canFeedStimberry(session, reg, item));
    const does = box === BOX_SELF && reg && item !== 0 ? useLabel(reg, inv, slot) : "";
    this.held = -1;
    // A saddle in the bag is fitted to the open tame.
    if (box === BOX_SELF && item !== 0 && reg?.saddleFits[item] && session.subject?.owned && this.visit.visible(session.open)) this.saddle(box, slot, item, session);
    else if (does === "Assemble") {
      this.onDeploy?.(slot); if (this.onDeploy) this.shut(session);
    } else if (does === "Place") {
      this.at?.startBuilding(item);
      this.shut(session);
    } else if (does === "Hold") takeInHand(session, reg!, box, slot);
    else if (does === "Craft") {
      session.command(CMD_CRAFT_BLUEPRINT, (w) => (w.bits(box, 1), w.varint(slot), w.u8(1)));
      this.heard("craft/queue");
    }
    else if (does) session.command(CMD_USE, (w) => (w.varint(slot), w.u16(item)));
    else if (box === BOX_OPEN && session.subject && item !== 0 && onCreature) session.command(CMD_FEED, (w) => (w.varint(slot), w.u16(item)));
  }

  /** A container the server has just opened brings the screen up with it. True on the frame it does. */
  absorb(c: ScreenCtx): boolean {
    this.touch = c.inputDevice === 2;
    return this.opened(c.session, otherModal(c, this));
  }

  /** True on the frame a container the server opened brings the screen up. */
  private opened(session: ClientSession | null, busy = false): boolean {
    const opened = this.visit.update(session, this, busy);
    if (opened) {
      this.held = this.hover = -1;
      this.page = 0;
      this.vehicleBag = false;
    }
    return opened;
  }

  build(f: UiFrame, c: ScreenCtx): void {
    const session = c.session;
    this.at = c;
    const stationBox = this.visit.visible(session?.open ?? null);
    if (this.open && session?.station && session.inventory && stationBox && c.registry) {
      this.work.bind(stationBox);
      if (!this.work.storage && !generatorOpen(session, c.registry)) {
        this.registry = c.registry;
        this.taking.update(session);
        this.work.draw(f, session, c.registry, this.station.liveRows(session, c.registry), this.touch);
        return;
      }
    }
    this.mouse = c.inputDevice === 0;
    if (this.open && session?.inventory && c.registry && !this.visit.visible(session.open) && !this.card.depth) {
      this.registry = c.registry;
      this.beside = false;
      this.drops.clear(); this.slotPages.clear();
      // The bag, and where there is room the survivor's sheet beside it.
      const cols = this.columns(f, false);
      this.pack.draw(f, session, c.registry, this.touch, this.drops, cols?.pack ?? 652, -1, this.mouse);
      if (cols) this.survivorColumn(f, session, c.registry, cols.side);
      this.finishDrops(f, session, c.registry);
      return;
    }
    this.draw(f, session, c.registry, c.palette, true);
  }

  /**
   * The columns' widths in CSS pixels where more than one fits side by side, or null. The pack keeps the width its
   * inspector needs and the other column takes the rest, to its own width; with `three` and room for them, a tame's
   * sheet stands between the two.
   */
  private columns(f: UiFrame, three: boolean): { pack: number; side: number; mid: number } | null {
    const unit = f.unit || 1, usable = (f.width - f.left - f.right) * unit;
    const room = usable - 2 * (usable < 640 ? 12 : Math.min(80, usable * .04)) - 24;
    if (room < 1020) return null;
    if (three && room >= 1700) {
      // The pack keeps its whole width: its inspector's buttons crowd under 652 px.
      const pack = 652, side = Math.min(620, (room - pack - 24) * .52);
      return { pack, side, mid: Math.min(560, room - pack - side - 24) };
    }
    const pack = Math.max(600, Math.min(652, room * .51));
    return { pack, side: Math.min(620, room - pack), mid: 0 };
  }

  /** The survivor's sheet as the column beside the bag; its worn slots take a stack dragged onto them. */
  private survivorColumn(f: UiFrame, session: ClientSession, reg: Registry, width: number): void {
    const { x, y, w, u } = panelBox(f, width, false, Math.max(RAIL_BAND + 8, f.height * f.unit < 560 ? 12 : Math.min(150, f.height * f.unit * .16)));
    const sheet = survivorSheet(session, reg, SHEET_BAG, session.name, this.spend.left(session.progress));
    sheetPage(f, "sidePage", "survivor", sheet, SHEET_BAG, x, y, w, u, this.touch, null);
    this.wornDrops(f, session, SHEET_BAG, ON_SIDE);
  }

  /** The worn slots of the survivor's sheet from `base`, on page `on`: each takes a stack let go on it, and a mouse drags a piece off. */
  private wornDrops(f: UiFrame, session: ClientSession, base: number, on: number): void {
    const own = session.inventory!;
    if (own.armor < 0) return;
    for (let k = 0; k < ARMOR_SLOTS + WARDROBE_SLOTS; k++) {
      const key = base + SHEET_SLOT + k, n = f.find(key), at = k < ARMOR_SLOTS ? own.armor + k : own.wardrobe + k - ARMOR_SLOTS;
      if (!n) continue;
      this.drops.card(BOX_SELF, at, n.x, n.y, n.w, n.h, on);
      this.slotPages.set(key, on);
      n.grab = !this.touch && own.item[at] !== 0;
    }
  }

  /** The Gear tab's body: the survivor's figure, its worn slots and its armour. Returns its bottom. */
  private gearBody(f: UiFrame, session: ClientSession, reg: Registry, x: number, y: number, w: number): number {
    const sheet = survivorSheet(session, reg, SHEET_GEAR, session.name, 0, false);
    sheet.stats = [];
    const bottom = sheetBody(f, sheet, SHEET_GEAR, x, y, w, 1 / (f.unit || 1), this.touch);
    this.wornDrops(f, session, SHEET_GEAR, ON_MAIN);
    return bottom;
  }

  /** The open tame's saddle slot as a drop target, on the page its sheet is on; a mouse drags its saddle off. */
  private saddleDrop(f: UiFrame, subject: Subject, on: number): void {
    const n = f.find(KEY_OPEN_UNSADDLE);
    if (!n || !subject.owned) return;
    this.drops.card(BOX_OPEN, SADDLE_SLOT, n.x, n.y, n.w, n.h, on);
    this.slotPages.set(KEY_OPEN_UNSADDLE, on);
    n.grab = !this.touch && subject.saddled;
  }

  /** The middle column's left edge and width, between the pack and the other column. */
  private middle(f: UiFrame, cols: { pack: number; side: number; mid: number }): { x: number; w: number } {
    const a = panelBox(f, cols.pack, true, 0), b = panelBox(f, cols.side, false, 0), w = cols.mid / (f.unit || 1);
    return { x: a.x + a.w + (b.x - a.x - a.w - w) / 2, w };
  }

  /** The row of orders on an owned tame's sheet. */
  private orders(subject: Subject, seeds: boolean): Sheet["actions"] {
    if (!subject.owned || subject.taming) return [];
    const out: Sheet["actions"] = [
      { key: KEY_OPEN_ORDER, text: subject.following ? "Stay" : "Follow" },
      { key: KEY_OPEN_ORDER + 1, text: ORDER_WORDS[subject.stance] ?? "Stance" },
      { key: KEY_OPEN_WANDER, text: subject.wandering ? "Stop wandering" : "Wander", lit: subject.wandering },
    ];
    if (subject.breeds && subject.stage >= 3) out.push({ key: KEY_OPEN_MATE, text: subject.mating ? "Disable mating" : "Enable mating", lit: subject.mating });
    if (seeds) out.push({ key: KEY_OPEN_SHELL, text: "Seed all berries" });
    if (subject.shell) out.push({ key: KEY_OPEN_SHELL, text: shellOrderLabel(subject.shell) });
    if (subject.watch) out.push({ key: KEY_OPEN_SENTRY, text: sentryOrderLabel(subject.watch), wide: true });
    return out;
  }

  /** An open tame's sheet and where it stands: in the middle column where `cols` has one. */
  private tameView(f: UiFrame, session: ClientSession, reg: Registry, subject: Subject, cols: { pack: number; side: number; mid: number } | null): TameView {
    const open = session.open!;
    const sheet = tameSheet(subject, reg, open.kind ?? 0, open.name, KEY_OPEN_UNSADDLE, session.serverTick ?? 0);
    sheet.rename &&= this.tameHandle(session) !== 0;
    sheet.actions = this.orders(subject, reg.ids[open.kind ?? 0] === "core:iguanodon");
    return { sheet, typed: this.typed, mid: cols?.mid ? this.middle(f, cols) : null };
  }

  /** The survivor's whole sheet for the middle column beside a plain box. */
  private survivorView(f: UiFrame, session: ClientSession, reg: Registry, cols: { pack: number; side: number; mid: number }): TameView {
    const sheet = survivorSheet(session, reg, SHEET_BAG, session.name, this.spend.left(session.progress));
    return { sheet, typed: null, mid: this.middle(f, cols) };
  }

  /** After the panels: their scroll for the drops, the hotbar as a target, and a dragged stack's picture under the pointer. */
  private finishDrops(f: UiFrame, session: ClientSession, reg: Registry): void {
    const drops = this.drops, own = session.inventory;
    // With a mouse the columns end above the hotbar, which stays in view as a target.
    const foot = own && own.hotbar >= 0 && !this.touch ? f.height - hotbarTop(f, HOTBAR_SLOTS) + 8 : 0;
    drops.pageBottom = f.height - foot;
    if (f.panelPage) Object.assign(f.panelPage, { foot, onScroll: (o: number) => { drops.mainScroll = o; } });
    if (f.sidePage) Object.assign(f.sidePage, { foot, onScroll: (o: number) => { drops.sideScroll = o; } });
    if (f.midPage) Object.assign(f.midPage, { foot, onScroll: (o: number) => { drops.midScroll = o; } });
    if (own && own.hotbar >= 0) {
      const cell = hotbarCell(f, HOTBAR_SLOTS), left = hotbarLeft(f, HOTBAR_SLOTS), top = hotbarTop(f, HOTBAR_SLOTS);
      for (let i = 0; i < HOTBAR_SLOTS; i++) drops.card(BOX_SELF, own.hotbar + i, left + i * (cell + 3), top, cell, cell, ON_SCREEN);
    }
    const d = this.drag, id = !d?.moved ? 0 : d.slot === SADDLE_SLOT ? session.subject?.saddle ?? 0 : this.box(session, d.box)?.item[d.slot] ?? 0;
    if (!d || !id) return;
    f.dragging = true;
    const size = 64 / (f.unit || 1);
    if (f.picture(PACK_GHOST, d.x - size / 2, d.y - size / 2, size, size, S_LABEL, "ui:inspect/" + reg.ids[id])) {
      const ghost = f.find(PACK_GHOST);
      if (ghost) ghost.alpha = .85;
    }
  }

  draw(f: UiFrame, session: ClientSession | null, reg: Registry | null, palette: Uint8Array | null, live = false): void {
    this.opened(session);
    if (session) this.taking.update(session);
    const own = session?.inventory;
    if (!this.open || !own || !session || !reg) return;
    const container = this.visit.visible(session.open);
    const other = container?.inventory ?? null;
    if (other) this.card.reset();
    this.card.validate(own);
    if (this.card.depth) { this.card.draw(f, own, reg, this.touch); return; }
    const heldInv = this.box(session, this.heldBox);
    if (this.held >= 0 && (!heldInv || heldInv.item[this.held] === 0)) this.held = -1;

    this.registry = reg;
    if (container?.takeOnly && (live || reg.holds[container.kind ?? 0] === "wreck")) {
      this.wreck.build(f, container, reg, this.touch, own.free() < 0, this.taking, KEY_OPEN_TITLE, KEY_OPEN_TAKE_ALL, reg.holds[container.kind ?? 0] === "wreck" ? "wreck" : reg.holds[container.kind ?? 0] ? "storage" : "supply-drop");
      return;
    }
    // Ten across, or on a canvas too short for the rows that makes (a phone on its side), as many as fourteen.
    const cols = Math.max(4, Math.min(f.height < 520 ? 14 : 10, Math.floor((f.width - f.left - f.right - PAD * 4) / (CELL + GAP))));
    const w = cols * (CELL + GAP) - GAP + PAD * 2;
    const titleH = lineHeight(S_TITLE);
    const infoH = lineHeight(S_LABEL);
    const rows = (n: number): number => Math.ceil(n / cols) * (CELL + GAP);
    // Own slots are the bag, then the hotbar, the armor and the wardrobe if the inventory has them, each under a label.
    const tail = own.hotbar >= 0;
    // The wardrobe shares the armor's row where the row holds both, and takes a row of its own under a label where not.
    const besideArmor = cols >= ARMOR_SLOTS + WARDROBE_SLOTS;
    const tailH = tail ? infoH * 2 + rows(HOTBAR_SLOTS) + rows(ARMOR_SLOTS) + 4 + (!besideArmor ? infoH + rows(WARDROBE_SLOTS) : 0) : 0;
    const actionH = tail ? 28 : 0;
    const ownH = titleH + rows(own.bag) + tailH + infoH + actionH + PAD * 2 + 6;
    this.pageSize = cols * OPEN_ROWS;
    this.pages = other ? Math.max(1, Math.ceil(other.bag / this.pageSize)) : 1;
    if (this.page >= this.pages) this.page = this.pages - 1;
    let onPage = other ? Math.min(this.pageSize, other.bag - this.page * this.pageSize) : 0;
    // An open creature has a status line under its name.
    const subject = other ? session.subject : null;
    this.service = null;
    let boardHealth = "";
    if (subject && typeof session.sampleRemote === "function") {
      session.sampleRemote(this.vehicleSample);
      const r = this.vehicleSample, index = r.id.subarray(0, r.count).indexOf(subject.id);
      const def = index >= 0 ? reg.vehicle[r.kind[index]!] : null;
      const health = index < 0 ? "" : session.looked?.id === subject.id && session.looked.health >= 0 ? `${Math.round(session.looked.health * 100)}%` : ["75–100%", "50–75%", "25–50%", "under 25%"][(r.cue[index]! >>> CUE_HURT_SHIFT) & 3]!;
      if (isSkateboard(def)) boardHealth = "Deck condition  " + health;
      else if (def && index >= 0) {
        const fuel = r.vehicleFuel[index]!, engine = r.vehicleEngineCondition[index]!, rotor = r.vehicleRotorCondition[index]!;
        const boat = def.movement === "boat", car = def.movement === undefined || def.movement === "wheeled";
        // A jet's spool is a share of its thrust, which the same limit at a thirtieth says has wound down.
        const jet = def.movement === "jet", wound = !r.vehicleEngineOn[index] && (jet ? jetSpoolAt(r, index) <= .02 : r.vehicleRotorRpm[index]! <= 30);
        const stopped = boat ? !r.vehicleEngineOn[index] && r.vehicleRpm[index]! <= 30 : r.vehicleGrounded[index] !== 0 && ((def.movement !== "rotor" && !jet) || wound);
        const gasoline = reg.index.get("core:gasoline")!, haveFuel = own.total(gasoline);
        const repairItems = VEHICLE_REPAIR_BILL.map(([id]) => own.total(reg.index.get(id)!));
        const maxCost = VEHICLE_REPAIR_BILL.map(([, n]) => Math.ceil(n * VEHICLE_REPAIR_STEP));
        const handle = makeHandle(subject.id, r.gen[index]!);
        if (this.serviceHandle !== handle) {
          this.serviceHandle = handle; this.serviceSeq = 0; this.serviceFeedback = "";
        }
        const hull = boat || car ? Math.round(r.vehicleHullCondition[index]! * 100) + "%" : health;
        const lines = [`Hull ${hull} | Fuel ${(fuel * def.spec.fuelCapacity).toFixed(1)}/${def.spec.fuelCapacity}`];
        if (boat || car) lines.push(`Health ${health}`);
        if (def.movement === "rotor") lines.push(`Engine ${Math.round(engine * 100)}% | Rotor ${Math.round(rotor * 100)}%`);
        if (jet) lines.push(`Engine ${Math.round(engine * 100)}% | Repair also rearms`);
        if (boat || car) lines.push(`Engine ${Math.round(engine * 100)}% | ${boat ? "Bilge" : "Flooding"} ${Math.round(r.vehicleFlooding[index]! * 100)}%`);
        lines.push(boat ? "To service: release throttle, exit and let boat settle" : car ? "To service: stop and get out; recover from water before repair" : stopped ? "Service available when stationary" : jet ? "To service: land, exit and let the engine wind down" : "To service: land, exit and wait for rotors");
        if (car) lines.push("Stand beside a stopped car to flip it. Push or pull a flooded car.");
        lines.push(`Refuel: ${VEHICLE_FUEL_PER_GASOLINE} fuel per gasoline | carrying ${haveFuel}`);
        lines.push(`Repair: up to ${VEHICLE_REPAIR_STEP * 100}%; at most ${maxCost[0]} ingots, ${maxCost[1]} polymer, ${maxCost[2]} electronics`);
        lines.push(`Materials: ${repairItems[0]} ingots, ${repairItems[1]} polymer, ${repairItems[2]} electronics`);
        if (this.serviceFeedback) lines.push(this.serviceFeedback);
        this.service = { handle, fuel: stopped && fuel < .9999 && haveFuel > 0,
          repair: stopped && repairItems.every(n => n > 0), boat, car, recover: (boat && stopped) || (car && r.vehicleFlooding[index]! > 0), lines: [] };
        for (const line of lines) wrapText(line, w - PAD * 2, S_LABEL, this.service.lines);
      }
    }
    if (live && container) {
      this.drops.clear(); this.slotPages.clear();
      const tame = subject && !this.service && !boardHealth ? subject : null;
      // A plain box has the survivor's sheet in the middle where three columns fit, as ARK has; else the pack's Gear tab
      // shows what is worn.
      const plain = !tame && !this.service && !boardHealth && !session.station;
      const cols = this.columns(f, !!tame || plain);
      const mid = plain && !!cols?.mid;
      this.beside = !!cols;
      const gear = mid ? null : (x: number, y: number, w: number) => this.gearBody(f, session, reg, x, y, w);
      if (cols) this.pack.draw(f, session, reg, this.touch, this.drops, cols.pack, container.takeOnly ? 0 : 1, this.mouse, gear, !!tame?.owned);
      const view = tame ? this.tameView(f, session, reg, tame, cols) : mid ? this.survivorView(f, session, reg, cols!) : null;
      // One column has a Gear tab of its own, where a press on a worn slot takes the piece off.
      const wear = !cols && own.armor >= 0 ? gear : null;
      this.scope.draw(f, session, reg, this.touch, this.held, this.heldBox, this.half, this.service, boardHealth, !!session.station, palette, this.drops, cols?.side ?? 0, view, wear);
      if (mid) this.wornDrops(f, session, SHEET_BAG, ON_MID);
      if (tame) this.saddleDrop(f, tame, view?.mid ? ON_MID : this.beside ? ON_SIDE : ON_MAIN);
      this.finishDrops(f, session, reg);
      return;
    }
    this.beside = false;
    const seeds = reg.ids[container?.kind ?? 0] === "core:iguanodon";
    const orderH = !boardHealth && !this.service && subject?.owned ? 28 + (subject.shell || seeds ? 28 : 0) + (subject.watch ? 28 : 0) : 0;
    const loot = container?.takeOnly && !subject;
    const subjectH = this.service ? this.service.lines.length * infoH + (this.service.boat || this.service.car ? 58 : 30) : subject || loot ? infoH + 2 + orderH : 0;
    if (this.service && other) {
      const roomRows = Math.max(1, Math.min(OPEN_ROWS, Math.floor((f.height - titleH - subjectH - PAD * 2 - 48) / (CELL + GAP))));
      this.pageSize = cols * roomRows; this.pages = Math.max(1, Math.ceil(other.bag / this.pageSize));
      if (this.page >= this.pages) this.page = this.pages - 1;
    }
    onPage = other ? Math.min(this.pageSize, other.bag - this.page * this.pageSize) : 0;
    const otherH = other ? titleH + subjectH + rows(this.pages > 1 ? this.pageSize : other.bag) + PAD * 2 : 0;
    // An open crafting station's panel goes beside the column, the two centred together. Where the canvas is too narrow for
    // both, the open container's title row has a button that shows the panel alone, in place of the inventory.
    const stationStorage = !!session.station && this.work.storage;
    const stationW = other && !stationStorage && this.station.showing(session) ? this.station.width(f) + 8 : 0;
    const narrow = stationW > 0 && w + stationW > f.width - 8;
    this.station.begin(session, narrow);
    const vehicleWide = !!this.service && f.width >= 2 * w + 16, vehicleNarrow = !!this.service && !vehicleWide;
    const item = this.inspectSlot(own);
    const caseWidth = !other && item >= 0 && f.width - f.left - f.right >= w + 210 ? 184 : 0;
    let x0 = Math.round((f.width + caseWidth - w - (vehicleWide ? w + 8 : narrow ? 0 : stationW)) / 2);
    let y = Math.max(4, Math.round((f.height - ownH - otherH - (other ? 8 : 0)) / 2));
    if (this.service) y = vehicleNarrow ? 36 : Math.max(4, Math.round((f.height - Math.max(ownH, otherH)) / 2));
    if (vehicleNarrow) {
      const tab = f.add(KEY_VEHICLE_TAB, K_BUTTON, x0, 4, w, 26, S_BUTTON);
      tab.text = this.vehicleBag ? "Aircraft / cargo" : "Your bag"; tab.interactive = true;
    }
    const tick = session.serverTick;
    if (narrow && this.station.alone) {
      this.held = -1;
      this.station.build(f, session, reg, Math.round((f.width - stationW + 8) / 2), 4);
      return;
    }

    /** Slots `from` .. `from + n - 1` of `inv` as a grid starting at `top`, its first cell in column `at`. */
    const grid = (inv: Inventory, which: number, base: number, top: number, from: number, n: number, at = 0): void => {
      for (let i = 0; i < n; i++) {
        const s = from + i;
        const x = x0 + PAD + ((at + i) % cols) * (CELL + GAP);
        const yy = top + Math.floor((at + i) / cols) * (CELL + GAP);
        const inHand = which === BOX_SELF && inv.hotbar >= 0 && s === inv.hotbar + session.held;
        const key = base + (which === BOX_OPEN ? i : s) * 3;
        const cell = f.add(key, K_BUTTON, x, yy, CELL, CELL, this.held === s && this.heldBox === which ? S_SLOT_HELD : S_SLOT);
        cell.interactive = true;
        if (inHand && cell.style === S_SLOT) cell.tint = 0x5a6a7a;
        const item = inv.item[s]!;
        const place = which !== BOX_SELF || inv.armor < 0 || s < inv.armor ? "" : s < inv.armor + ARMOR_SLOTS ? ARMOR_LABELS[s - inv.armor] : s < inv.wardrobe + WARDROBE_SLOTS ? WARDROBE_NAMES[s - inv.wardrobe] : "";
        cell.label = item ? itemLabel(reg, item) : place ? "Empty " + place + " slot" : "Empty slot";
        // With a stack picked up, a slot it may not go in is dimmed, and a click there does nothing.
        const refused = this.held >= 0 && !(this.heldBox === which && this.held === s) && this.refuses(session, this.heldBox, this.held, which, s);
        if (item === 0) { cell.alpha = refused ? .12 : .27; continue; }
        if (refused) cell.alpha = .45;
        // Quality shows as the cell's colour, and a blueprint as "BP" where a count would be.
        const bp = (inv.flags[s]! & FLAG_BLUEPRINT) !== 0;
        if (inv.quality[s]! > 0 && cell.style === S_SLOT && !inHand) cell.tint = QUALITY_TINT[inv.quality[s]!] ?? -1;
        const def = reg.defs[item] as ItemDef | null;
        // The item's picture fills the slot where it has one. Else its colour and the first letters of its name stand in.
        if (!f.picture(key + 1, x + 2, yy + 2, CELL - 4, CELL - 4, S_SLOT_TEXT, reg.ids[item]!)) {
          const swatch = f.add(key + 1, K_PANEL, x + 4, yy + 4, CELL - 8, CELL - 20, S_SWATCH);
          const c = (def?.color ?? 15) * 4;
          if (palette) swatch.tint = (palette[c]! << 16) | (palette[c + 1]! << 8) | palette[c + 2]!;
          swatch.text = itemLabel(reg, item).slice(0, 4);
        }
        // A stack shows its count. A weapon shows its loaded rounds.
        const number = bp ? "BP" : inv.count[s]! > 1 ? String(inv.count[s]) : def?.weapon?.ammo ? String(inv.loaded[s]) : "";
        f.text(key + 2, x + 2, yy + CELL - lineHeight(S_SLOT_TEXT), CELL - 4, S_SLOT_TEXT, number);
        // What a worn garment is dyed shows as up to three swatches along its top, the item's own colours left out.
        const k = which === BOX_SELF && inv.armor >= 0 ? s - inv.wardrobe : -1;
        const dye = k >= 0 && k < WARDROBE_SLOTS ? inv.dyeOf(s) : 0;
        for (let j = 0; dye !== 0 && j < 3; j++) {
          const colour = (dye >>> (8 * j)) & 0xff;
          if (colour === 0) continue;
          const chip = f.add(KEY_INV_DYE + 3 * k + j, K_PANEL, x + 3 + j * 10, yy + 3, 8, 8, S_SWATCH);
          chip.label = `dye ${j + 1}: colour ${colour}`;
          if (palette) chip.tint = (palette[colour * 4]! << 16) | (palette[colour * 4 + 1]! << 8) | palette[colour * 4 + 2]!;
        }
      }
    };
    const fit = (text: string): string => fitText(text, w - PAD * 2, S_TITLE);

    if (other && !(vehicleNarrow && this.vehicleBag)) {
      f.add(KEY_OPEN_PANEL, K_PANEL, x0, y, w, otherH, S_PANEL);
      const pagerW = this.pages > 1 ? 120 : 0;
      const viewW = narrow || stationStorage ? 84 : 0;
      const takeW = container!.takeOnly ? 84 : 0;
      const titleW = w - PAD * 2 - pagerW - (viewW > 0 ? viewW + GAP : 0) - (takeW > 0 ? takeW + GAP : 0);
      f.text(KEY_OPEN_TITLE, x0 + PAD, y + PAD, titleW, S_TITLE, fitText(container!.name, titleW, S_TITLE));
      if (takeW > 0) {
        const b = f.add(KEY_OPEN_TAKE_ALL, K_BUTTON, x0 + w - PAD - pagerW - (pagerW > 0 ? GAP : 0) - (viewW > 0 ? viewW + GAP : 0) - takeW, y + PAD - 2, takeW, 22, S_BUTTON);
        b.text = "Take all";
        b.interactive = true;
      }
      if (viewW > 0) {
        const b = f.add(KEY_STATION_VIEW, K_BUTTON, x0 + w - PAD - pagerW - (pagerW > 0 ? GAP : 0) - viewW, y + PAD - 2, viewW, 22, S_BUTTON);
        b.text = "Crafting";
        b.interactive = true;
      }
      if (this.pages > 1) {
        const px = x0 + w - PAD - pagerW;
        for (const [n, label] of [[0, "<"], [2, ">"]] as const) {
          const b = f.add(KEY_OPEN_PAGE + n, K_BUTTON, px + (n === 0 ? 0 : pagerW - 28), y + PAD - 2, 28, 22, S_BUTTON);
          b.text = label;
          b.interactive = true;
        }
        f.text(KEY_OPEN_PAGE + 1, px + 34, y + PAD + 2, pagerW - 68, S_LABEL, `${this.page + 1} / ${this.pages}`);
      }
      if (this.service) {
        const service = this.service, sy = y + PAD + titleH;
        for (let i = 0; i < service.lines.length; i++) f.text(KEY_VEHICLE_SERVICE + i, x0 + PAD, sy + i * infoH, w - PAD * 2, S_LABEL, service.lines[i]!);
        const bw = (w - PAD * 2 - GAP) / 2;
        for (const [i, key, label, enabled] of [[0, KEY_VEHICLE_REFUEL, "Refuel", service.fuel], [1, KEY_VEHICLE_REPAIR, service.boat ? "Repair / pump" : "Repair up to 25%", service.repair]] as const) {
          const b = f.add(key, K_BUTTON, x0 + PAD + i * (bw + GAP), sy + service.lines.length * infoH + 3, bw, 24, S_BUTTON);
          b.text = label; b.interactive = enabled; b.alpha = enabled ? 1 : .45;
        }
        if (service.car) {
          const width = (w - PAD * 2 - GAP * 2) / 3;
          for (const [i, key, label] of [[0, KEY_VEHICLE_RECOVER, "Push"], [1, KEY_VEHICLE_PULL, "Pull"], [2, KEY_VEHICLE_FLIP, "Flip"]] as const) {
            const b = f.add(key, K_BUTTON, x0 + PAD + i * (width + GAP), sy + service.lines.length * infoH + 31, width, 24, S_BUTTON);
            b.text = label; b.interactive = key === KEY_VEHICLE_FLIP || service.recover; b.alpha = b.interactive ? 1 : .45;
          }
        } else if (service.boat) {
          const b = f.add(KEY_VEHICLE_RECOVER, K_BUTTON, x0 + PAD, sy + service.lines.length * infoH + 31, w - PAD * 2, 24, S_BUTTON);
          b.text = "Push toward water"; b.interactive = service.recover; b.alpha = service.recover ? 1 : .45;
        }
      } else if (loot) {
        const stacks: string[] = [];
        const first = this.page * this.pageSize;
        for (let slot = first; slot < first + onPage; slot++) {
          const item = other.item[slot]!;
          if (!item) continue;
          const bp = (other.flags[slot]! & FLAG_BLUEPRINT) !== 0 ? " blueprint" : "";
          stacks.push(`${itemLabel(reg, item)}${bp} ×${other.count[slot]}`);
        }
        const summary = stacks.join(" · ") || (this.pages > 1 ? "Empty page" : "Empty");
        f.text(KEY_OPEN_SUBJECT, x0 + PAD, y + PAD + titleH, w - PAD * 2, S_LABEL, fitText(summary, w - PAD * 2, S_LABEL));
      } else if (boardHealth) {
        f.text(KEY_OPEN_SUBJECT, x0 + PAD, y + PAD + titleH, w - PAD * 2, S_LABEL, boardHealth);
      } else if (subject) {
        const pct = (v: number): string => `${Math.round(v * 100)}%`;
        const grown = subject.stage >= STAGE_WORDS.length;
        const sex = subject.breeds ? (subject.female ? "  female" : "  male") : "";
        const age = grown ? "" : `  ${STAGE_WORDS[subject.stage]} ${pct(subject.maturity)}`;
        const mate = !subject.mating ? "" : subject.mate > 0 ? `  mating ${pct(subject.mate)}` : subject.wait > 0 ? `  rests ${waitWords(subject.wait)}` : "";
        const line = subject.taming ? `taming ${pct(subject.progress)}  well ${pct(subject.te)}  torpor ${pct(subject.torpor)}  food ${pct(subject.food)}` : `level ${subject.level}${sex}${age}  torpor ${pct(subject.torpor)}  food ${pct(subject.food)}${mate}`;
        f.text(KEY_OPEN_SUBJECT, x0 + PAD, y + PAD + titleH, w - PAD * 2, S_LABEL, line.slice(0, Math.floor((w - PAD * 2) / 7.2)));
        if (subject.owned) {
          const top = y + PAD + titleH + infoH + 2;
          const mates = subject.breeds && grown;
          const across = 3 + (subject.saddled ? 1 : 0) + (mates ? 1 : 0);
          const half = (w - PAD * 2 - GAP * (across - 1)) / across;
          for (const [n, label] of [[0, subject.following ? "Stay here" : "Follow me"], [1, across > 2 ? (STANCE_WORDS[subject.stance] ?? "neutral") : `It is ${STANCE_WORDS[subject.stance] ?? "neutral"}`]] as const) {
            const b = f.add(KEY_OPEN_ORDER + n, K_BUTTON, x0 + PAD + n * (half + GAP), top, half, 24, S_BUTTON);
            b.text = label.slice(0, Math.max(4, Math.floor((half - 6) / 8.4)));
            b.interactive = true;
          }
          const wander = f.add(KEY_OPEN_WANDER, K_BUTTON, x0 + PAD + 2 * (half + GAP), top, half, 24, S_BUTTON);
          wander.text = (subject.wandering ? "Stop wandering" : "Wander").slice(0, Math.max(4, Math.floor((half - 6) / 8.4)));
          wander.interactive = true;
          if (subject.saddled) {
            const b = f.add(KEY_OPEN_UNSADDLE, K_BUTTON, x0 + PAD + 3 * (half + GAP), top, half, 24, S_BUTTON);
            b.text = "Unsaddle".slice(0, Math.max(4, Math.floor((half - 6) / 8.4)));
            b.interactive = true;
          }
          if (mates) {
            const b = f.add(KEY_OPEN_MATE, K_BUTTON, x0 + PAD + (across - 1) * (half + GAP), top, half, 24, S_BUTTON);
            b.text = (subject.mating ? "Mating on" : "Mating off").slice(0, Math.max(4, Math.floor((half - 6) / 8.4)));
            b.interactive = true;
          }
          if (subject.shell || seeds) {
            const b = f.add(KEY_OPEN_SHELL, K_BUTTON, x0 + PAD, top + 28, w - PAD * 2, 24, S_BUTTON);
            b.text = seeds ? "Seed all berries" : shellOrderLabel(subject.shell ?? 0);
            b.interactive = true;
          }
          if (subject.watch) {
            const b = f.add(KEY_OPEN_SENTRY, K_BUTTON, x0 + PAD, top + orderH - 28, w - PAD * 2, 24, S_BUTTON);
            b.text = sentryOrderLabel(subject.watch);
            b.interactive = true;
          }
        }
      }
      grid(other, BOX_OPEN, KEY_OPEN_SLOT, y + PAD + titleH + subjectH + 4, this.page * this.pageSize, onPage);
      if (stationW > 0 && !narrow) this.station.build(f, session, reg, x0 + w + 8, y);
      if (vehicleNarrow) return;
      if (vehicleWide) x0 += w + 8;
      else y += otherH + 8;
    }
    glass(f, KEY_INV_PANEL, x0 - caseWidth, y, w + caseWidth, ownH);
    f.add(KEY_INV_PANEL, K_PANEL, x0, y, w, ownH, S_SLOT).alpha = .65;
    f.text(KEY_INV_TITLE, x0 + PAD, y + PAD, w - PAD * 2, S_TITLE, fit(`${other ? "Your inventory" : "Inventory"}  ${own.weight(reg).toFixed(1)} kg`));
    if (caseWidth) {
      this.card.preview(f, x0 - caseWidth, y, caseWidth, ownH, own, reg, item);
      if (this.touch) this.card.grip(f, x0, y, w);
    } else if (!other && item >= 0) this.card.entry(f, x0, y, w, this.touch);
    let top = y + PAD + titleH + 4;
    grid(own, BOX_SELF, KEY_INV_SLOT, top, 0, own.bag);
    top += rows(own.bag);
    if (tail) {
      f.text(KEY_INV_ROW_LABEL, x0 + PAD, top, w - PAD * 2, S_LABEL, "Hotbar");
      top += infoH;
      grid(own, BOX_SELF, KEY_INV_SLOT, top, own.hotbar, HOTBAR_SLOTS);
      top += rows(HOTBAR_SLOTS);
      const half = ARMOR_SLOTS * (CELL + GAP);
      f.text(KEY_INV_ROW_LABEL + 1, x0 + PAD, top, besideArmor ? half - GAP : w - PAD * 2, S_LABEL, "Worn");
      if (besideArmor) f.text(KEY_INV_ROW_LABEL + 2, x0 + PAD + half, top, w - PAD * 2 - half, S_LABEL, "Clothes");
      top += infoH;
      grid(own, BOX_SELF, KEY_INV_SLOT, top, own.armor, ARMOR_SLOTS);
      if (besideArmor) grid(own, BOX_SELF, KEY_INV_SLOT, top, own.wardrobe, WARDROBE_SLOTS, ARMOR_SLOTS);
      top += rows(ARMOR_SLOTS);
      if (!besideArmor) {
        f.text(KEY_INV_ROW_LABEL + 2, x0 + PAD, top, w - PAD * 2, S_LABEL, "Clothes");
        top += infoH;
        grid(own, BOX_SELF, KEY_INV_SLOT, top, own.wardrobe, WARDROBE_SLOTS);
        top += rows(WARDROBE_SLOTS);
      }
      top += 4;
      // A finger has no right or middle button: Use and Half stand first in the row, for the stack picked up.
      const extra = this.touch ? 2 : 0, across = ACTIONS.length + extra;
      const bw = (w - PAD * 2 - GAP * (across - 1)) / across;
      for (let i = 0; i < extra; i++) {
        const b = f.add(i === 0 ? KEY_INV_USE : KEY_INV_HALF, K_BUTTON, x0 + PAD + i * (bw + GAP), top, bw, 24, this.held >= 0 && i === 1 && this.half ? S_SLOT_HELD : S_BUTTON);
        b.text = i > 0 ? "Half" : this.held >= 0 && this.heldBox === BOX_SELF && heldInv ? useLabel(reg, heldInv, this.held) : "Use";
        b.label = i === 0 ? b.text + ": the stack picked up" : this.half ? "Half of the stack will be put down" : "Put down half of the stack picked up";
        b.interactive = true;
      }
      ACTIONS.forEach((label, i) => {
        const b = f.add(KEY_INV_ACTION + i, K_BUTTON, x0 + PAD + (i + extra) * (bw + GAP), top, bw, 24, S_BUTTON);
        b.text = label;
        b.interactive = true;
      });
    }

    // One line about the picked-up stack, or else the stack under the pointer.
    const shownBox = this.held >= 0 ? this.heldBox : this.hoverBox;
    const shown = this.held >= 0 ? this.held : this.hover;
    const inv = this.box(session, shownBox);
    let info = this.touch ? (this.held >= 0 ? "press a slot to put it down, or Use, Half or Drop it" : "press a stack to pick it up") : this.held >= 0 ? "click a slot to put it down" : "left click: pick up   middle: half   right: use";
    if (loot && !this.touch && this.held < 0) info = "right click a loot stack to take it";
    if (inv && shown >= 0 && shown < inv.cap && inv.item[shown] !== 0) {
      const item = inv.item[shown]!;
      const spoil = inv.spoilAt[shown]!;
      info = `${itemLabel(reg, item)} x${inv.count[shown]}  ${(reg.weight[item]! * inv.count[shown]!).toFixed(1)} kg`;
      if (spoil > 0) info += `  spoils in ${Math.max(0, Math.ceil((spoil - tick) / 30))} s`;
      // An item with durability shows its quality and what is left. A weapon also shows its ammunition and attachment.
      const uses = reg.uses[item]!;
      if (uses > 0 && reg.stack[item] === 1) {
        info = `${QUALITY_NAMES[inv.quality[shown]!] ?? ""} ${itemLabel(reg, item)}  ${inv.dur[shown]}/${Math.round(uses * (QUALITY_MUL[inv.quality[shown]!] ?? 1))}`;
        if (inv.ammo[shown] !== 0) info += `  ${inv.loaded[shown]} ${itemLabel(reg, inv.ammo[shown]!)}`;
        if (inv.attach[shown] !== 0) info += `  + ${itemLabel(reg, inv.attach[shown]!)}`;
      }
      // An edition and a dye are named by number until editions have names.
      const edition = inv.editionOf(shown), dye = inv.dyeOf(shown);
      if (edition !== 0) info += `  edition ${edition}`;
      if (dye !== 0) info += `  dyed ${dye & 0xff}/${(dye >>> 8) & 0xff}/${(dye >>> 16) & 0xff}`;
      // A vessel holds its water as its durability (server/use.ts).
      const holds = (reg.defs[item] as ItemDef | null)?.use?.holds;
      if (holds) info += `  water ${inv.dur[shown]}/${holds.water}`;
      // Quality is named, and a blueprint says what one making from it takes.
      const q = inv.quality[shown]!;
      if (q > 0 && !info.startsWith(QUALITY_NAMES[q]!)) info = `${QUALITY_NAMES[q]} ${info}`;
      if ((inv.flags[shown]! & FLAG_BLUEPRINT) !== 0) info = blueprintInfo(reg, item, q);
      // A soul ball says what it holds and the charge it has left (client/core/balls.ts).
      if (reg.ballFull[item] !== 0 || reg.ballEmpty[item] !== 0) info = ballInfo(reg, item, session.kept[shownBox === BOX_OPEN ? 1 : 0]!.get(shown), spoil, tick);
    }
    // A picked-up blueprint can be made from, in the bag or in the station it belongs to.
    const deploy = this.onDeploy && this.heldBox === BOX_SELF && this.held >= 0 && heldInv && reg.vehicleDeploy[heldInv.item[this.held]!] && !(heldInv.flags[this.held]! & FLAG_BLUEPRINT);
    const craftW = deploy ? 76 : this.held >= 0 && heldInv && (heldInv.flags[this.held]! & FLAG_BLUEPRINT) !== 0 ? 64 : 0;
    if (craftW > 0) {
      const b = f.add(deploy ? KEY_INV_DEPLOY : KEY_INV_CRAFT, K_BUTTON, x0 + w - PAD - craftW, y + ownH - PAD - infoH - 2, craftW, infoH + 2, S_BUTTON);
      b.text = deploy ? "Assemble" : "Craft";
      b.interactive = true;
    }
    f.text(KEY_INV_INFO, x0 + PAD, y + ownH - PAD - infoH, w - PAD * 2 - craftW, S_LABEL, info.slice(0, Math.floor((w - PAD * 2 - craftW) / 7.2)));
  }
}
