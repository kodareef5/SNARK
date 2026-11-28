// A device's panel on the wire (OWN_PANEL), and the STRUCT_DEVICE command a row of it sends back. The server names a
// row's action by its place in the device def's list, so the client never learns the names.
//
// OWN_PANEL is one blob: empty for no panel open, else the device's id uint53, its ref u32, the title string and a count
// u8 of rows. Each row is its type u8 and then its fields, as `writePanel` writes them. Strings and counts are capped below,
// and the whole blob is PANEL_BYTES at most.

import { utf8Length, type BitReader, type BitWriter } from "./codec.ts";
import { DEVICE_TEXT_BYTES, STRUCT_DEVICE } from "../world/upkeep.ts";

/** The most bytes a panel's blob takes. */
export const PANEL_BYTES = 1024;
export const PANEL_ROWS = 24;
export const PANEL_TITLE_BYTES = 48;
export const PANEL_LABEL_BYTES = 48;
export const PANEL_TEXT_BYTES = 160;
/** Choices a choice row offers, and items a list row holds. */
export const PANEL_OPTIONS = 16;
export const PANEL_ITEMS = 32;

export const ROW_TEXT = 0;
export const ROW_BUTTON = 1;
export const ROW_SWITCH = 2;
export const ROW_CHOICE = 3;
export const ROW_NUMBER = 4;
export const ROW_INPUT = 5;
export const ROW_LIST = 6;

/** STRUCT_DEVICE's action when the survivor shut the panel itself: no action of any def. */
export const DEVICE_CLOSE = 255;

/** A row as it is sent: `action` is its place in the def's list of actions. Numbers are whole. */
export type WireRow =
  | { readonly type: typeof ROW_TEXT; readonly text: string }
  | { readonly type: typeof ROW_BUTTON; readonly action: number; readonly label: string; readonly arg: number; readonly off: boolean }
  | { readonly type: typeof ROW_SWITCH; readonly action: number; readonly label: string; readonly on: boolean }
  | { readonly type: typeof ROW_CHOICE; readonly action: number; readonly label: string; readonly options: readonly string[]; readonly at: number }
  | { readonly type: typeof ROW_NUMBER; readonly action: number; readonly label: string; readonly value: number; readonly min: number; readonly max: number; readonly step: number }
  | { readonly type: typeof ROW_INPUT; readonly action: number; readonly label: string; readonly value: string; readonly most: number }
  | { readonly type: typeof ROW_LIST; readonly action: number; readonly label: string; readonly items: readonly { readonly arg: number; readonly text: string; readonly note: string }[] };

/** A panel as it is sent and read. */
export interface WirePanel {
  /** The device's id: its fixture record's pid. */
  readonly device: number;
  /** The piece it is, which a row's STRUCT_DEVICE names. */
  readonly ref: number;
  readonly title: string;
  readonly rows: readonly WireRow[];
}

/** Writes a panel's fields, without the blob's length. Throws on a row that breaks a cap, which is the writer's fault. */
export function writePanel(w: BitWriter, p: WirePanel): void {
  if (p.rows.length > PANEL_ROWS) throw new Error(`a panel has at most ${PANEL_ROWS} rows`);
  w.uint53(p.device);
  w.u32(p.ref);
  w.string(capped(p.title, PANEL_TITLE_BYTES, "title"));
  w.u8(p.rows.length);
  for (const row of p.rows) {
    w.u8(row.type);
    if (row.type === ROW_TEXT) {
      w.string(capped(row.text, PANEL_TEXT_BYTES, "text"));
      continue;
    }
    if (!(row.action >= 0 && row.action <= 255)) throw new Error("a panel row's action is a place in a list of at most 255");
    w.u8(row.action);
    w.string(capped(row.label, PANEL_LABEL_BYTES, "label"));
    if (row.type === ROW_BUTTON) {
      w.svarint(whole(row.arg));
      w.bool(row.off);
    } else if (row.type === ROW_SWITCH) w.bool(row.on);
    else if (row.type === ROW_CHOICE) {
      if (row.options.length > PANEL_OPTIONS) throw new Error(`a choice row offers at most ${PANEL_OPTIONS}`);
      w.u8(row.options.length);
      for (const o of row.options) w.string(capped(o, PANEL_LABEL_BYTES, "option"));
      w.u8(Math.max(0, Math.min(255, row.at)));
    } else if (row.type === ROW_NUMBER) {
      if (!(row.min <= row.max && row.step >= 1)) throw new Error("a number row runs from min up to max, in steps of at least 1");
      w.svarint(whole(row.value));
      w.svarint(whole(row.min));
      w.svarint(whole(row.max));
      w.varint(whole(row.step));
    } else if (row.type === ROW_INPUT) {
      w.string(capped(row.value, DEVICE_TEXT_BYTES, "input"));
      w.u8(Math.max(0, Math.min(DEVICE_TEXT_BYTES, row.most)));
    } else {
      if (row.items.length > PANEL_ITEMS) throw new Error(`a list row holds at most ${PANEL_ITEMS}`);
      w.u8(row.items.length);
      for (const it of row.items) {
        w.svarint(whole(it.arg));
        w.string(capped(it.text, PANEL_LABEL_BYTES, "item"));
        w.string(capped(it.note, PANEL_LABEL_BYTES, "note"));
      }
    }
  }
}

/** Reads what `writePanel` wrote, or null where the bytes run short or name a row type that is none. */
export function readPanel(r: BitReader): WirePanel | null {
  const device = r.uint53(), ref = r.u32(), title = r.string(PANEL_TITLE_BYTES);
  const rows: WireRow[] = [];
  for (let n = r.u8(); n > 0 && !r.overflow; n--) {
    const type = r.u8();
    if (type === ROW_TEXT) {
      rows.push({ type, text: r.string(PANEL_TEXT_BYTES) });
      continue;
    }
    const action = r.u8(), label = r.string(PANEL_LABEL_BYTES);
    if (type === ROW_BUTTON) rows.push({ type, action, label, arg: r.svarint(), off: r.bool() });
    else if (type === ROW_SWITCH) rows.push({ type, action, label, on: r.bool() });
    else if (type === ROW_CHOICE) {
      const options: string[] = [];
      for (let k = Math.min(PANEL_OPTIONS, r.u8()); k > 0 && !r.overflow; k--) options.push(r.string(PANEL_LABEL_BYTES));
      rows.push({ type, action, label, options, at: r.u8() });
    } else if (type === ROW_NUMBER) rows.push({ type, action, label, value: r.svarint(), min: r.svarint(), max: r.svarint(), step: r.varint() });
    else if (type === ROW_INPUT) rows.push({ type, action, label, value: r.string(DEVICE_TEXT_BYTES), most: r.u8() });
    else if (type === ROW_LIST) {
      const items: { arg: number; text: string; note: string }[] = [];
      for (let k = Math.min(PANEL_ITEMS, r.u8()); k > 0 && !r.overflow; k--) items.push({ arg: r.svarint(), text: r.string(PANEL_LABEL_BYTES), note: r.string(PANEL_LABEL_BYTES) });
      rows.push({ type, action, label, items });
    } else return null;
  }
  return r.overflow ? null : { device, ref, title, rows };
}

/** STRUCT_DEVICE's fields after CMD_STRUCT's op: the piece, then the action's place in the def's list, a whole number and text. */
export function writeDeviceAct(w: BitWriter, ref: number, action: number, arg: number, text: string): void {
  w.u32(ref);
  w.u8(STRUCT_DEVICE);
  w.u8(action);
  w.svarint(arg);
  w.string(text);
}

function capped(s: string, most: number, what: string): string {
  if (utf8Length(s) > most) throw new Error(`a panel's ${what} is at most ${most} bytes: "${s.slice(0, 24)}"`);
  return s;
}

function whole(v: number): number {
  if (!Number.isInteger(v) || v < -0x80000000 || v > 0x7fffffff) throw new Error(`a panel's number ${v} is not a whole 32-bit number`);
  return v;
}
