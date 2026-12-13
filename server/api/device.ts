// What a module writes a device against: behaviour bound to kinds of structure that a tribe builds. The engine owns the
// piece, its saved record, its lock and PIN, its power and its panel; a module gives the rules.
//
// A device is its fixture record, so its id survives a restart and a fall. Handlers run on the tick thread, never
// inside a shot or a blast. What a device keeps goes in `bag`, which is saved with it.

import { BitWriter } from "../../shared/net/codec.ts";
import { PANEL_BYTES, ROW_BUTTON, ROW_CHOICE, ROW_INPUT, ROW_LIST, ROW_NUMBER, ROW_SWITCH, ROW_TEXT, writePanel, type WireRow } from "../../shared/net/panel.ts";
import type { Plain } from "./event.ts";

export { PANEL_BYTES, PANEL_ITEMS } from "../../shared/net/panel.ts";

/** Who used a device: the survivor's pid, its 17-digit ID, its name and its tribe. */
export interface DeviceUser {
  readonly pid: number;
  readonly id: string;
  readonly name: string;
  readonly team: number;
}

/** How a device left the world. */
export type DeviceGone = "destroyed" | "demolished" | "picked" | "decayed" | "admin";

/** Who may use a device by its fixture's lock and PIN: anyone, its tribe, or its tribe and whoever knows the PIN. */
export type DeviceLock = "open" | "tribe" | "pin";

/** The sky over a device whose def asks for it: open, how many of nine rays are clear, which of the ring's eight are blocked. */
export interface DeviceSky {
  readonly open: boolean;
  /** 0 to 9. */
  readonly clear: number;
  /** Bit k set where the ray leaning toward heading k * 45 degrees (0 north, clockwise) is blocked. */
  readonly sides: number;
  /** Trees stand over it. */
  readonly trees: boolean;
}

/** One device as it is now. A view is for the call it is given to: read it again rather than keep it. */
export interface DeviceView {
  /** Its fixture record's pid. */
  readonly id: number;
  /** Its structure kind's content id, such as "core:teleporter_large". */
  readonly kind: string;
  readonly team: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  /** The name its owners gave it, "" for none. */
  readonly name: string;
  readonly hp: number;
  /** What the module keeps of it: saved with it, plain values only, 2 KB at most as JSON. */
  readonly bag: Record<string, Plain>;
  /** Whether a lit generator of its tribe reaches it. */
  readonly powered: boolean;
  readonly lock: DeviceLock;
  /** The tick it may be used from, 0 for now. */
  readonly readyAt: number;
  /** The sky over it, for a def with `sky`; null before its first look and for any other. */
  readonly sky: DeviceSky | null;
  /** How many of an item, by content id, lie in its slots. */
  count(item: string): number;
  /** Says its bag changed: it is saved, and each open panel of it is made again by the `panel` handler. */
  touch(): void;
  /** Turns it into another kind in the same place, keeping its record. False where that kind is no device of this module. */
  swap(kind: string): boolean;
  setReady(tick: number): void;
  /** Gives it the name its owners would; "" for none. */
  rename(name: string): void;
  /** Takes it out of the world, as an admin does: its handlers hear "admin". False where it is not standing. */
  remove(): boolean;
}

export interface DeviceHandlers {
  /** A destination this survivor could see without staff privileges. A lookup never opens a panel. */
  pad?(d: DeviceView, by: DeviceUser): { ready: boolean; chargeTicks: number } | null;
  /** The survivor's own trip through this device. Check permission again when the move commits. */
  depart?(d: DeviceView, by: DeviceUser, to: number, valid: () => boolean): string;
  /** A survivor set one down; `byPid` 0 for the engine's own hand. */
  placed?(d: DeviceView, byPid: number): void;
  /** It is gone, and `cause` says how; `byPid` 0 where nobody did it. */
  removed?(d: DeviceView, cause: DeviceGone, byPid: number): void;
  /**
   * A survivor in reach and in sight sent STRUCT_DEVICE: an action of the def's, a whole number and up to 72 bytes of text.
   * Answers "" or a line to tell the survivor.
   */
  used?(d: DeviceView, by: DeviceUser, action: string, arg: number, text: string): string;
  /** It turned from one kind to another of this module's, by `swap` or by power. */
  swapped?(d: DeviceView, from: string, to: string): void;
  /** Its power came or went. */
  power?(d: DeviceView, on: boolean): void;
  /** For a def with `sky`: what it sees of the sky changed, or was seen for the first time. */
  sky?(d: DeviceView, open: boolean, clear: number, sides: number): void;
  /** After a restart, for each device saved: put back what lives outside the bag. */
  resume?(d: DeviceView): void;
  /** Its panel as one survivor sees it, made again for each who has it open after `touch()`; null shuts it. */
  panel?(d: DeviceView, by: DeviceUser): Panel | null;
}

/** Binds behaviour to kinds of structure. Each kind has the `device` facet and belongs to one module. */
export interface DeviceDef {
  /** Structure kinds by content id. */
  readonly kinds: readonly string[];
  /** The actions STRUCT_DEVICE may name, by their place in this list. At most 255. The first is what the use button does. */
  readonly actions?: readonly string[];
  /** Its devices look at the sky (server/open-sky.ts): set down, when a piece changes near, and every five minutes while lit. */
  readonly sky?: true;
  readonly on: DeviceHandlers;
}

/** A module's devices, kept by kind and by tribe as they are placed and removed. */
export interface DeviceIndex {
  get(id: number): DeviceView | null;
  /** The device of this def whose piece is at structure ref `ref` (as an event names a piece), or null. */
  atRef(ref: number): DeviceView | null;
  /** A tribe's devices of this def, or of one of its kinds. */
  of(team: number, kind?: string): readonly DeviceView[];
  count(team: number, kind?: string): number;
  /** This def's devices within `r` metres of (x, z). */
  near(x: number, z: number, r: number): readonly DeviceView[];
}

/** One row of a device's panel. A row that acts names an action of the device's def. */
export type PanelRow =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "button"; readonly action: string; readonly label: string; readonly arg?: number; readonly off?: boolean }
  | { readonly type: "switch"; readonly action: string; readonly label: string; readonly on: boolean }
  | { readonly type: "choice"; readonly action: string; readonly label: string; readonly options: readonly string[]; readonly at: number }
  | { readonly type: "number"; readonly action: string; readonly label: string; readonly value: number; readonly min: number; readonly max: number; readonly step: number }
  | { readonly type: "input"; readonly action: string; readonly label: string; readonly value: string; readonly most: number }
  /** Pick one of many: each item's `arg` is sent with the action. */
  | { readonly type: "list"; readonly action: string; readonly label: string; readonly items: readonly { readonly arg: number; readonly text: string; readonly note?: string }[] };

/** A device's panel, as one survivor sees it: PANEL_BYTES at most on the wire. */
export interface Panel {
  readonly title: string;
  readonly rows: readonly PanelRow[];
}

/** A row as it is sent, its action named by `action`, its place in the def's list. */
export function wireRow(row: PanelRow, action: number): WireRow {
  switch (row.type) {
    case "text":
      return { type: ROW_TEXT, text: row.text };
    case "button":
      return { type: ROW_BUTTON, action, label: row.label, arg: row.arg ?? 0, off: row.off ?? false };
    case "switch":
      return { type: ROW_SWITCH, action, label: row.label, on: row.on };
    case "choice":
      return { type: ROW_CHOICE, action, label: row.label, options: row.options, at: row.at };
    case "number":
      return { type: ROW_NUMBER, action, label: row.label, value: row.value, min: row.min, max: row.max, step: row.step };
    case "input":
      return { type: ROW_INPUT, action, label: row.label, value: row.value, most: row.most };
    case "list":
      return { type: ROW_LIST, action, label: row.label, items: row.items.map((it) => ({ arg: it.arg, text: it.text, note: it.note ?? "" })) };
  }
}

const measure = new BitWriter(PANEL_BYTES * 4);

/** The bytes a panel takes on the wire; throws where a row breaks a cap. */
export function panelBytes(p: Panel): number {
  measure.reset();
  writePanel(measure, { device: 0, ref: 0, title: p.title, rows: p.rows.map((row) => wireRow(row, 0)) });
  return measure.overflow ? Infinity : measure.byteLength;
}
