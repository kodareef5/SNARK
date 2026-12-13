// A device's panel as the server sends it (OWN_PANEL, shared/net/panel.ts): a title and rows of text, buttons, switches,
// choices, numbers, a text field and lists. A press sends the row's action (STRUCT_DEVICE) and the server answers with a
// new panel. It comes in the late file (device-panel-late.ts), and takes the place of its stand-in (LateScreen) in SCREENS.

import { BitReader } from "../../../shared/net/codec.ts";
import { DEVICE_CLOSE, ROW_BUTTON, ROW_CHOICE, ROW_INPUT, ROW_LIST, ROW_NUMBER, ROW_SWITCH, ROW_TEXT, readPanel, writeDeviceAct, type WirePanel, type WireRow } from "../../../shared/net/panel.ts";
import { CMD_STRUCT, RESULT_OK } from "../../../shared/net/protocol.ts";
import { DEVICE_TEXT_BYTES } from "../../../shared/world/upkeep.ts";
import { PANEL_BANDS, takePanel } from "../device-panel-load.ts";
import { rangeButton, toggleRange } from "../range-guide.ts";
import { openMount } from "../mounts-told.ts";
import type { ClientSession } from "../session.ts";
import { K_BUTTON, K_INPUT, fitText, lineHeight, wrapText, type UiFrame, type UiNode } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { STRUCT_REASONS } from "./structure-base.ts";
import { S_INPUT, S_LABEL, S_MENU_WARN } from "./style.ts";
import { fitBytes } from "./tame.ts";

const BASE = PANEL_BANDS[0].from;
export const KEY_DEVICE_PANEL = BASE, KEY_DEVICE_TITLE = BASE + 1, KEY_DEVICE_NOTICE = BASE + 2;
export const KEY_DEVICE_RANGE = BASE + 3;
export const KEY_DEVICE_BACK = BASE + 4, KEY_DEVICE_MORE = BASE + 5, KEY_DEVICE_PAGE = BASE + 6, KEY_DEVICE_MOUNT = BASE + 7;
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

  /** What is typed in each text field, by its row's action, until it is sent. */
  readonly drafts = new Map<number, string>();
  /** The action of the field that has the keyboard, or -1. */
  editing = -1;
  /** The server's last refusal of a press. */
  notice = "";
  /** The open turret's line (OWN_MOUNT), or "" for a device that is not one. */
  mount = "";
  private rangeLabel = "";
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

  dismiss(c: ScreenCtx): void { this.close(c); }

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
    return false;
  }

  pointer(kind: number, key: number, _x: number, _y: number, _button: number, c: ScreenCtx): boolean {
    return kind === 0 && c.session !== null && this.click(key, c);
  }

  /** A press on one of its nodes. True if it was one. */
  click(key: number, c: ScreenCtx): boolean {
    const s = c.session;
    if (!this.panel || !s) return false;

    if (key === KEY_DEVICE_RANGE && this.rangeLabel) {
      toggleRange(s, this.panel.ref);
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
    this.rangeLabel = this.mount && own && c.session ? rangeButton(c.session, own.ref, own.range) : "";
    if (!this.panel) return;
    const ref=this.panel.ref, chunk=c.session?.world?.structs?.chunks?.[Math.floor(ref/65536)];
    const kind=c.registry?.ids[chunk?.kind[ref & 65535] ?? 0] ?? "";
    const id = own || kind.includes("turret") ? "turret" : kind.includes("shield") ? "shield" : kind.includes("teleport") ? "teleporter" : "device";
    if (id === "shield" && chunk) {
      const i = ref & 65535;
      const left = c.session?.fields?.chargeLeft?.(chunk.x[i]!, chunk.y[i]!, chunk.z[i]!);
      if (left) this.mount = `Charging · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} remaining`;
    }
    this.draw(f, this.panel, c.inputDevice === 2, c.focus,id);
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

  draw(f: UiFrame, p: WirePanel, touch = false, focus = 0, id = "device"): void {
    const start=f.count;
    const {x,y,w,u}=panelBox(f,490,false,f.height*f.unit < 520 ? 12 : Math.min(150,f.height*f.unit*.17));
    const pad=16*u, gap=6*u, inner=w-2*pad, rowH=44*u, labelH=Math.max(lineHeight(S_LABEL),20*u);
    const head=75*u+(this.mount ? 26*u : 0)+(this.notice ? 26*u : 0);
    const lines=this.layout(p,inner,rowH,labelH,gap);
    panelField(f,KEY_DEVICE_PANEL,x,y,w,head,true);
    panelWords(f,BASE+8,x+pad,y+8*u,inner,"Device console","muted");
    panelWords(f,KEY_DEVICE_TITLE,x+pad,y+29*u,inner,p.title,"title");
    let y0=y+70*u;
    if(this.mount){panelWords(f,KEY_DEVICE_MOUNT,x+pad,y0,inner,this.mount);y0+=26*u;}
    if(this.notice){const n=f.text(KEY_DEVICE_NOTICE,x+pad,y0,inner,S_MENU_WARN,this.notice);n.panelClass="panel-label station-short";}
    const body=panelField(f,BASE+9,x,y+head,w,1);
    this.hits.length=0;
    const button=(key:number,bx:number,by:number,bw:number,label:string,live=true):UiNode => {
      const b=panelButton(f,key,bx,by,bw,rowH,label,live,key===focus);
      if (!live) b.alpha = .5;
      return b;
    };
    const next=(row:number,op:number,item=0):number=>{
      const at=this.hits.length;
      this.hits.push(op<0 ? null : {row,op,item});
      return KEY_DEVICE_ROWS+at;
    };
    let cy=body.y+pad;
    if (this.rangeLabel) {
      button(KEY_DEVICE_RANGE, x + pad, cy, inner, this.rangeLabel);
      cy += rowH + gap;
    }
    for(const line of lines){
      if(this.hits.length>=ROW_KEYS-4)break;
      this.line(f,p.rows[line.row]!,line,x+pad,cy,inner,rowH,gap,button,next);
      cy+=line.h;
    }
    for(let i=start;i<f.count;i++){
      const n=f.nodes[i]!;
      if(n.key<KEY_DEVICE_ROWS || n.panelClass) continue;
      n.panelClass=n.kind===K_INPUT ? "panel-search" : "panel-label";
    }
    const bottom=cy+pad;body.h=bottom-body.y;
    finishPanel(f,id,p.title,start,bottom,touch);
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
    // The panel sends whole decimetres to preserve half-metre steps.
    const metres = r.type === ROW_NUMBER && r.label === "Radius, dm";
    const label = metres ? "Radius (m)" : r.label;
    f.text(next(row, -1), x, y + (rowH - labelH) / 2, half, S_LABEL, fitText(label, half, S_LABEL));
    if (r.type === ROW_SWITCH) {
      const b = button(next(row, OP_PRESS), cx, y, cw, r.on ? "On" : "Off");
      b.label = `${r.label}: ${r.on ? "on" : "off"}`;
      if (r.on && b.tint < 0) b.tint = 0x2f6b4a;
      return;
    }
    const step = Math.min(rowH + 8, Math.floor(cw / 4));
    const value = r.type === ROW_CHOICE ? (r.options[r.at] ?? "") : String(metres ? r.value / 10 : r.value);
    const lessLive = r.type === ROW_CHOICE ? r.options.length > 1 : r.value > r.min;
    const moreLive = r.type === ROW_CHOICE ? r.options.length > 1 : r.value < r.max;
    button(next(row, OP_LESS), cx, y, step, r.type === ROW_CHOICE ? "<" : "-", lessLive).label = `${label}: less`;
    const shown = f.add(next(row, -1), K_BUTTON, cx + step + 2, y, cw - step * 2 - 4, rowH, S_INPUT);
    shown.text = fitText(value, cw - step * 2 - 12, S_INPUT);
    button(next(row, OP_MORE), cx + cw - step, y, step, r.type === ROW_CHOICE ? ">" : "+", moreLive).label = `${label}: more`;
  }
}
