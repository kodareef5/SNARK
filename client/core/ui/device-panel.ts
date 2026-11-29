// A device's panel as the server sends it (OWN_PANEL, shared/net/panel.ts): a title and rows of text, buttons, switches,
// choices, numbers, a text field and lists. A press sends the row's action (STRUCT_DEVICE) and the server answers with a
// new panel. It comes in the late file (device-panel-late.ts), and takes the place of PanelWaiting in SCREENS.

import { BitReader } from "../../../shared/net/codec.ts";
import { DEVICE_CLOSE, ROW_BUTTON, ROW_CHOICE, ROW_INPUT, ROW_LIST, ROW_NUMBER, ROW_SWITCH, ROW_TEXT, readPanel, writeDeviceAct, type WirePanel, type WireRow } from "../../../shared/net/panel.ts";
import { CMD_STRUCT, RESULT_OK } from "../../../shared/net/protocol.ts";
import { DEVICE_TEXT_BYTES } from "../../../shared/world/upkeep.ts";
import { PANEL_BANDS, takePanel } from "../device-panel-load.ts";
import { openMount } from "../mounts-told.ts";
import type { ClientSession } from "../session.ts";
import { K_BUTTON, K_INPUT, K_PANEL, fitText, lineHeight, wrapText, type UiFrame, type UiNode } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { glass } from "./skin.ts";
import { STRUCT_REASONS } from "./structure.ts";
import { S_BUTTON, S_INPUT, S_LABEL, S_MENU_WARN, S_PANEL, S_TITLE } from "./style.ts";
import { fitBytes } from "./tame.ts";

const BASE = PANEL_BANDS[0].from;
export const KEY_DEVICE_PANEL = BASE, KEY_DEVICE_TITLE = BASE + 1, KEY_DEVICE_NOTICE = BASE + 2;
export const KEY_DEVICE_CLOSE = BASE + 3, KEY_DEVICE_BACK = BASE + 4, KEY_DEVICE_MORE = BASE + 5, KEY_DEVICE_PAGE = BASE + 6, KEY_DEVICE_MOUNT = BASE + 7;
const MOUNT_STATES = ["Idle", "Warning", "Firing", "Empty"];

/** A turret's line under its panel's title: its state, magazine, ammunition stored and power. */
export function mountLine(m: { state: number; magazine: number; stored: number; powered: boolean; limited: boolean; enabled?: boolean }): string {
  const power = m.enabled === false ? "switched off" : m.limited ? "held by the turret limit" : m.powered ? "powered" : "no power";
  return `${MOUNT_STATES[m.state] ?? "Idle"} · ${m.magazine} loaded · ${m.stored} stored · ${power}`;
}
/** The rows' nodes, one key after another in the order they are drawn. */
export const KEY_DEVICE_ROWS = BASE + 10;
const ROW_KEYS = PANEL_BANDS[0].count - 10;

/** What a press on a row's node does. */
const OP_PRESS = 0, OP_LESS = 1, OP_MORE = 2, OP_FIELD = 3, OP_SET = 4, OP_ITEM = 5;

/** One line of the panel as it is laid out: part of row `row`; `part` is a text row's line or a list's item, -1 a label. */
interface Line { row: number; part: number; h: number; text: string }

export class DevicePanel implements Screen {
  readonly name = "device";
  readonly layer = "modal";
  readonly bands = PANEL_BANDS;
  readonly focusNav = true;
  /** The panel as the server last sent it, or null for none open. */
  panel: WirePanel | null = null;
  page = 0;
  /** What is typed in each text field, by its row's action, until it is sent. */
  readonly drafts = new Map<number, string>();
  /** The action of the field that has the keyboard, or -1. */
  editing = -1;
  /** The server's last refusal of a press. */
  notice = "";
  /** The open turret's line (OWN_MOUNT), or "" for a device that is not one. */
  mount = "";
  private session: ClientSession | null = null;
  private asked = 0;
  private readonly reader = new BitReader();
  /** What each row node drawn at the last build does: its row, its op and the item it is. */
  private readonly hits: ({ row: number; op: number; item: number } | null)[] = [];
  private readonly lines: Line[] = [];
  private readonly wrapped: string[] = [];

  isOpen(): boolean {
    return this.panel !== null;
  }

  /** A new panel replaces the rows, keeping the page and what is being typed while it is the same device. */
  absorb(c: ScreenCtx): boolean {
    const s = c.session;
    if (s !== this.session) {
      this.session = s;
      this.panel = null;
    }
    const bytes = s ? takePanel(s) : undefined;
    if (bytes === undefined) return false;
    if (bytes.length === 0) {
      this.shut();
      return false;
    }
    this.reader.reset(bytes);
    const p = readPanel(this.reader);
    if (!p) return false;
    const was = this.panel;
    if (was?.device !== p.device) {
      this.page = 0;
      this.drafts.clear();
      this.editing = -1;
    }
    for (const action of this.drafts.keys()) if (!p.rows.some((r) => r.type === ROW_INPUT && r.action === action)) this.drafts.delete(action);
    if (!p.rows.some((r) => r.type === ROW_INPUT && r.action === this.editing)) this.editing = -1;
    this.panel = p;
    this.notice = "";
    return was === null;
  }

  /** Shut by the survivor or by another screen: the server is told. */
  close(c: ScreenCtx): void {
    const p = this.panel, s = c.session;
    if (p && s) s.command(CMD_STRUCT, (w) => writeDeviceAct(w, p.ref, DEVICE_CLOSE, 0, ""));
    this.shut();
  }

  /** Shut without a word to the server, as when it sent no panel. */
  shut(): void {
    this.panel = null;
    this.editing = -1;
    this.drafts.clear();
  }

  reset(): void {
    this.shut();
  }

  keyboard(): boolean {
    return this.editing >= 0;
  }

  typing(): boolean {
    return this.editing >= 0;
  }

  result(seq: number, code: number): void {
    if (seq === 0 || seq !== this.asked) return;
    this.asked = 0;
    if (code !== RESULT_OK) this.notice = STRUCT_REASONS[code] ?? "That cannot be done";
  }

  /** While a field has the keyboard, Enter sends it and Escape leaves it; else Escape shuts the panel and the page keys turn its pages. */
  key(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    const s = c.session;
    if (!this.panel) return false;
    const enter = code === "Enter" || code === "NumpadEnter";
    if (this.editing >= 0) {
      if (!enter && code !== "Escape") return false;
      if (down && !repeat) {
        const i = this.panel.rows.findIndex((r) => r.type === ROW_INPUT && r.action === this.editing);
        if (enter && s && i >= 0) this.act(s, i, OP_SET, 0);
        this.editing = -1;
      }
      return true;
    }
    if (code === "Escape") {
      if (down) this.close(c);
      return true;
    }
    if (code === "PageUp" || code === "PageDown") {
      if (down) this.page = Math.max(0, this.page + (code === "PageUp" ? -1 : 1));
      return true;
    }
    return false;
  }

  pointer(kind: number, key: number, _x: number, _y: number, _button: number, c: ScreenCtx): boolean {
    return kind === 0 && c.session !== null && this.click(key, c);
  }

  /** A press on one of its nodes. True if it was one. */
  click(key: number, c: ScreenCtx): boolean {
    const s = c.session;
    if (!this.panel || !s) return false;
    if (key === KEY_DEVICE_CLOSE) return this.close(c), true;
    if (key === KEY_DEVICE_BACK || key === KEY_DEVICE_MORE) {
      this.page = Math.max(0, this.page + (key === KEY_DEVICE_BACK ? -1 : 1));
      return true;
    }
    const hit = this.hits[key - KEY_DEVICE_ROWS];
    if (!hit || key < KEY_DEVICE_ROWS) return false;
    this.act(s, hit.row, hit.op, hit.item);
    return true;
  }

  text(key: number, value: string): boolean {
    const hit = this.hits[key - KEY_DEVICE_ROWS], row = hit && this.panel?.rows[hit.row];
    if (key < KEY_DEVICE_ROWS || row?.type !== ROW_INPUT) return false;
    this.drafts.set(row.action, fitBytes(value, Math.min(row.most, DEVICE_TEXT_BYTES)));
    this.editing = row.action;
    return true;
  }

  /** Does what `op` on row `i` does: most send the row's action with what it should become. */
  act(s: ClientSession, i: number, op: number, item: number): void {
    const p = this.panel, row = p?.rows[i];
    if (!p || !row || row.type === ROW_TEXT) return;
    if (op === OP_FIELD && row.type === ROW_INPUT) {
      this.editing = row.action;
      return;
    }
    this.editing = -1;
    let arg = 0, text = "";
    if (row.type === ROW_BUTTON) {
      if (row.off) return;
      arg = row.arg;
    } else if (row.type === ROW_SWITCH) arg = row.on ? 0 : 1;
    else if (row.type === ROW_CHOICE) {
      const n = row.options.length;
      if (n === 0) return;
      arg = (row.at + (op === OP_LESS ? n - 1 : 1)) % n;
    } else if (row.type === ROW_NUMBER) {
      arg = Math.max(row.min, Math.min(row.max, row.value + (op === OP_LESS ? -row.step : row.step)));
      if (arg === row.value) return;
    } else if (row.type === ROW_INPUT) {
      text = (this.drafts.get(row.action) ?? row.value).trim();
      this.drafts.delete(row.action);
    } else {
      const it = row.items[item];
      if (!it) return;
      arg = it.arg;
    }
    const ref = p.ref, action = row.action;
    this.asked = s.command(CMD_STRUCT, (w) => writeDeviceAct(w, ref, action, arg, text));
  }

  build(f: UiFrame, c: ScreenCtx): void {
    const own = c.session ? openMount(c.session) : null;
    this.mount = this.panel && own && own.ref === this.panel.ref ? mountLine(own) : "";
    if (this.panel) this.draw(f, this.panel, c.inputDevice === 2, c.focus);
  }

  /** The panel's lines, one or more for each row, at an inner width of `w`. */
  private layout(p: WirePanel, w: number, rowH: number, labelH: number, gap: number): Line[] {
    const out = this.lines;
    out.length = 0;
    p.rows.forEach((r, row) => {
      if (r.type === ROW_TEXT) {
        this.wrapped.length = 0;
        wrapText(r.text, w, S_LABEL, this.wrapped);
        this.wrapped.forEach((text, part) => out.push({ row, part, h: labelH + (part === this.wrapped.length - 1 ? gap : 0), text }));
        return;
      }
      const stacked = r.type === ROW_INPUT || r.type === ROW_LIST;
      if (stacked && r.label !== "") out.push({ row, part: -1, h: labelH + 2, text: r.label });
      if (r.type === ROW_LIST) r.items.forEach((it, part) => out.push({ row, part, h: rowH + gap, text: it.note ? `${it.text} · ${it.note}` : it.text }));
      else out.push({ row, part: 0, h: rowH + gap, text: stacked ? "" : r.label });
    });
    return out;
  }

  draw(f: UiFrame, p: WirePanel, touch = false, focus = 0): void {
    const pad = 12, gap = 6;
    const rowH = touch ? Math.max(44, Math.ceil(44 / f.unit)) : 32;
    const labelH = lineHeight(S_LABEL), titleH = lineHeight(S_TITLE);
    const left = f.left + pad, right = f.width - f.right - pad;
    // The touch close control sits above the panel.
    const top = f.top + (touch ? 60 : pad), bottom = f.height - f.bottom - pad;
    const w = Math.min(460, right - left), inner = w - pad * 2;
    const head = titleH + (this.notice ? labelH : 0) + (this.mount ? labelH : 0) + gap;
    const lines = this.layout(p, inner, rowH, labelH, gap);
    // Lines go to pages as they fit between the head and the foot, which holds the close button and the page buttons.
    const room = Math.max(rowH + gap, bottom - top - pad * 2 - head - rowH);
    const starts = [0];
    for (let i = 0, used = 0; i < lines.length; i++) {
      if (used > 0 && used + lines[i]!.h > room) {
        starts.push(i);
        used = 0;
      }
      used += lines[i]!.h;
    }
    const pages = starts.length;
    this.page = Math.min(this.page, pages - 1);
    const from = starts[this.page]!, to = starts[this.page + 1] ?? lines.length;
    let body = 0;
    for (let i = from; i < to; i++) body += lines[i]!.h;
    const h = pad * 2 + head + body + rowH;
    const x0 = Math.round((left + right - w) / 2), y0 = Math.round(Math.max(top, (top + bottom - h) / 2));
    f.add(KEY_DEVICE_PANEL, K_PANEL, x0, y0, w, h, S_PANEL);
    glass(f, KEY_DEVICE_PANEL, x0, y0, w, h);
    const x = x0 + pad;
    f.text(KEY_DEVICE_TITLE, x, y0 + pad, inner, S_TITLE, fitText(p.title, inner, S_TITLE));
    if (this.mount) f.text(KEY_DEVICE_MOUNT, x, y0 + pad + titleH, inner, S_LABEL, fitText(this.mount, inner, S_LABEL));
    if (this.notice) f.text(KEY_DEVICE_NOTICE, x, y0 + pad + titleH + (this.mount ? labelH : 0), inner, S_MENU_WARN, fitText(this.notice, inner, S_MENU_WARN));
    let n = 0;
    this.hits.length = 0;
    const button = (key: number, bx: number, by: number, bw: number, label: string, live = true): UiNode => {
      const b = f.add(key, K_BUTTON, bx, by, bw, rowH, S_BUTTON);
      b.text = fitText(label, bw - 8, S_BUTTON);
      b.label = label;
      b.interactive = live;
      if (!live) b.alpha = 0.5;
      else if (focus === key) b.tint = 0x2d5672;
      return b;
    };
    /** The next row node's key, which does `op` on row `row`; -1 does nothing. */
    const next = (row: number, op: number, item = 0): number => {
      this.hits[n] = op < 0 ? null : { row, op, item };
      return KEY_DEVICE_ROWS + n++;
    };
    let y = y0 + pad + head;
    for (let i = from; i < to && n < ROW_KEYS - 4; i++) {
      const line = lines[i]!, r = p.rows[line.row]!;
      this.line(f, r, line, x, y, inner, rowH, gap, button, next);
      y += line.h;
    }
    const foot = y0 + h - pad - rowH, small = Math.min(96, Math.floor((inner - gap * 2) / 3));
    button(KEY_DEVICE_CLOSE, x + inner - small, foot, small, "Close");
    if (pages > 1) {
      button(KEY_DEVICE_BACK, x, foot, small, "Back", this.page > 0);
      button(KEY_DEVICE_MORE, x + small + gap, foot, small, "More", this.page < pages - 1);
      f.text(KEY_DEVICE_PAGE, x + (small + gap) * 2, foot + (rowH - labelH) / 2, inner - (small + gap) * 3, S_LABEL, `${this.page + 1} of ${pages}`);
    }
  }

  /** Draws one line of row `r` at `y`. */
  private line(f: UiFrame, r: WireRow, line: Line, x: number, y: number, inner: number, rowH: number, gap: number,
    button: (key: number, x: number, y: number, w: number, label: string, live?: boolean) => UiNode, next: (row: number, op: number, item?: number) => number): void {
    const row = line.row, labelH = lineHeight(S_LABEL);
    if (r.type === ROW_TEXT || line.part < 0) {
      f.text(next(row, -1), x, y, inner, S_LABEL, line.text).alpha = line.part < 0 ? 0.8 : 1;
      return;
    }
    if (r.type === ROW_BUTTON) return void button(next(row, OP_PRESS), x, y, inner, r.label, !r.off);
    if (r.type === ROW_LIST) return void button(next(row, OP_ITEM, line.part), x, y, inner, line.text);
    if (r.type === ROW_INPUT) {
      const set = Math.min(80, Math.floor(inner / 4));
      const field = f.add(next(row, OP_FIELD), K_INPUT, x, y, inner - set - gap, rowH, S_INPUT);
      field.text = this.drafts.get(r.action) ?? r.value;
      field.label = r.label;
      field.interactive = true;
      field.focus = this.editing === r.action;
      button(next(row, OP_SET), x + inner - set, y, set, "Set");
      return;
    }
    // A label on the left and its control on the right.
    const half = Math.floor(inner * 0.45), cx = x + half + gap, cw = inner - half - gap;
    f.text(next(row, -1), x, y + (rowH - labelH) / 2, half, S_LABEL, fitText(r.label, half, S_LABEL));
    if (r.type === ROW_SWITCH) {
      const b = button(next(row, OP_PRESS), cx, y, cw, r.on ? "On" : "Off");
      b.label = `${r.label}: ${r.on ? "on" : "off"}`;
      if (r.on && b.tint < 0) b.tint = 0x2f6b4a;
      return;
    }
    const step = Math.min(rowH + 8, Math.floor(cw / 4));
    const value = r.type === ROW_CHOICE ? (r.options[r.at] ?? "") : String(r.value);
    const lessLive = r.type === ROW_CHOICE ? r.options.length > 1 : r.value > r.min;
    const moreLive = r.type === ROW_CHOICE ? r.options.length > 1 : r.value < r.max;
    button(next(row, OP_LESS), cx, y, step, r.type === ROW_CHOICE ? "<" : "-", lessLive).label = `${r.label}: less`;
    const shown = f.add(next(row, -1), K_BUTTON, cx + step + 2, y, cw - step * 2 - 4, rowH, S_INPUT);
    shown.text = fitText(value, cw - step * 2 - 12, S_INPUT);
    button(next(row, OP_MORE), cx + cw - step, y, step, r.type === ROW_CHOICE ? ">" : "+", moreLive).label = `${r.label}: more`;
  }
}
