// Where a survivor without a body chooses to rise: the map with every place on it, and the places listed with their waits.
// Why it chooses (it died, it arrived from another server, it travels from a bed) changes only the words. A row or a place on
// the map picks one, and the button asks to rise there. The server decides.

import { CHOOSE_ARRIVED, CHOOSE_TRAVEL, CMD_RESPAWN, MAX_NAME_BYTES, SESSION_DEAD } from "../../../shared/net/protocol.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { latLonText, latOf, lonOf, mapU, mapV } from "../../../shared/world/coords.ts";
import type { HudModel } from "../hud.ts";
import type { ClientSession } from "../session.ts";
import { wholeMap } from "../tactical.ts";
import { finishPanel, panelBox, panelField } from "./panel-layout.ts";
import { IMAGE_MAP } from "./hud.ts";
import { K_BUTTON, K_IMAGE, K_INPUT, K_PANEL, lineHeight, type UiFrame } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { S_BUTTON, S_FRAME, S_INPUT, S_LABEL, S_MARK_DEATH, S_MARK_SELF, S_MARK_SPAWN, S_TITLE } from "./style.ts";
import { fitBytes } from "./tame.ts";

export const KEY_CHOOSE_PANEL = 900;
export const KEY_CHOOSE_TITLE = 901;
/** The line that says which place is picked and how long it waits. */
export const KEY_CHOOSE_NOTE = 902;
export const KEY_CHOOSE_RISE = 903;
export const KEY_CHOOSE_MAP = 904;
/** The field that keeps to the places whose names hold what is typed in it (ARK 265.5). */
export const KEY_CHOOSE_FILTER = 905;
/** One for each row of the page shown. */
export const KEY_CHOOSE_ROW = 910;
/** Previous page, next page, and "page 2 of 5". */
export const KEY_CHOOSE_PAGE = 930;
/** One pin for each place, in the list's order. */
export const KEY_CHOOSE_PIN = 47000;
/** Places listed at once. */
const FIRST_ROWS = 8;
const EXTRA_ROWS = 47256;
export const placeRow = (index: number): number => index < FIRST_ROWS ? KEY_CHOOSE_ROW+index : EXTRA_ROWS+index-FIRST_ROWS;

/** What the screen says for each reason to choose: its title, and the button's words. */
const WORDS: Record<number, [string, string]> = {
  [CHOOSE_ARRIVED]: ["Arrive at", "Arrive here"],
  [CHOOSE_TRAVEL]: ["Travel to", "Travel here"],
};
const DIED_WORDS: [string, string] = ["Return to life at", "Return to life here"];

/** Seconds a place still waits, as the screen tells it: "" for none, else minutes and seconds. */
export function waitText(readyAt: number, tick: number): string {
  const s = Math.ceil((readyAt - tick) / TICK_RATE);
  return readyAt === 0 || s <= 0 ? "" : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export class ChoosingScreen implements Screen {
  readonly name = "choosing";
  readonly layer = "modal";
  readonly bands = [{ from: KEY_CHOOSE_PANEL, count: KEY_CHOOSE_PAGE + 3 - KEY_CHOOSE_PANEL }, { from: KEY_CHOOSE_PIN, count: 256 }, { from: EXTRA_ROWS, count: 256 }];
  /** The session it last read: the screen is up while that session has no body. */
  private session: ClientSession | null = null;
  page = 0;
  /** As of the last build. */
  pages = 1;
  /** The place picked, by its index in the list, or -1. */
  picked = -1;
  /** What the filter field holds, and whether it has the keyboard. */
  filter = "";
  filtering = false;
  /** Indices of the places the list shows, as of the last build. */
  private shown: number[] = [];
  /** The list it was picked from, so a new list does not keep a pick of another place. */
  private pickedList = -1;
  /** Where the map was drawn at the last build, in interface units, and the part of the map it showed. */
  private readonly box = { x: 0, y: 0, size: 0, u0: 0, v0: 0, du: 1, dv: 1 };

  isOpen(): boolean {
    return this.session?.sessionState === SESSION_DEAD;
  }

  /** It opens with death and closes with a body, and the filter is for one spell of choosing. */
  absorb(c: ScreenCtx): void {
    this.session = c.session;
    if (!this.isOpen() && (this.filtering || this.filter !== "")) {
      this.filtering = false;
      this.edit("");
    }
  }

  /** Only the session closes it, by rising. */
  close(): void {}

  keyboard(): boolean {
    return this.filtering;
  }

  typing(): boolean {
    return this.filtering;
  }

  build(f: UiFrame, c: ScreenCtx): void {
    if (c.session) this.draw(f, c.session, c.hud, c.inputDevice===2);
  }

  pointer(kind: number, key: number, x: number, y: number, _button: number, c: ScreenCtx): boolean {
    return kind === 0 && c.session !== null && this.click(key, x, y, c.session);
  }

  text(key: number, value: string): boolean {
    if (key !== KEY_CHOOSE_FILTER) return false;
    this.edit(value);
    return true;
  }

  draw(f: UiFrame, session: ClientSession, hud: HudModel | null, touch=false): void {
    if (session.sessionState !== SESSION_DEAD) return;
    const points = session.respawnPoints;
    if (this.pickedList !== session.placesList) {
      this.pickedList = session.placesList;
      this.picked = -1;
    }
    const want = this.filter.trim().toLowerCase();
    this.shown = points.flatMap((p, i) => (want === "" || p.name.toLowerCase().includes(want) ? [i] : []));
    this.pages=1;
    this.page=0;
    const start = f.count;
    const [title, rise] = WORDS[session.choosing] ?? DIED_WORDS;
    const tick = session.serverTick;
    const {x,y,w,u}=panelBox(f,830,false,20);
    const titleH=lineHeight(S_TITLE), labelH=lineHeight(S_LABEL), rowH=44*u, pad=16*u;
    const wide=w/u>=660;
    const size=Math.floor(wide? Math.min(w*.54,400*u): Math.min(w-2*pad,220*u));
    const listW=w-size-pad*3;
    const listH=(this.shown.length+2)*(rowH+4)+labelH+titleH+48;
    const h=wide?Math.max(size,listH)+2*pad:size+listH+3*pad;
    const back=panelField(f,KEY_CHOOSE_PANEL,x,y,w,h,true);
    const mx = x + pad;
    const my = y + pad;
    const picture = f.add(KEY_CHOOSE_MAP, K_IMAGE, mx, my, size, size, S_FRAME);
    picture.image = IMAGE_MAP;
    picture.interactive = true;
    const chart = hud?.chart ?? null;
    const hf = session.world?.hf ?? null;
    if (chart && hud) {
      // The whole map, so that every place is on it.
      chart.fullZoom = 0;
      chart.look(0.5, 0.5);
      chart.drawFull(session.tactical, session.tribe.team, Math.min(1024, Math.round(size * hud.scale)));
    }
    if (hf) {
      const view = chart ? chart.full.view : wholeMap(hf);
      Object.assign(this.box, { x: mx, y: my, size, u0: view.u0, v0: view.v0, du: view.du, dv: view.dv });
      for (let i = 0; i < points.length; i++) {
        const p = points[i]!;
        const px = (mapU(hf, p.x) - view.u0) / view.du;
        const py = (mapV(hf, p.z) - view.v0) / view.dv;
        if (px < 0 || px > 1 || py < 0 || py > 1) continue;
        const half = i === this.picked ? 5 : 3;
        const style = i === this.picked ? S_MARK_DEATH : p.kind === 0 ? S_MARK_SPAWN : S_MARK_SELF;
        f.add(KEY_CHOOSE_PIN + i, K_PANEL, mx + px * size - half, my + py * size - half, half * 2, half * 2, style);
      }
    }
    const lx = wide ? mx + size + pad : x + pad;
    let ly = wide ? my : my + size + pad;
    const lw = wide ? listW : w - pad * 2;
    f.text(KEY_CHOOSE_TITLE, lx, ly, lw, S_TITLE, title);
    ly += titleH + 8;
    const field = f.add(KEY_CHOOSE_FILTER, K_INPUT, lx, ly, lw, rowH, S_INPUT);
    field.text = this.filtering || this.filter !== "" ? this.filter : "find a place by its name";
    field.interactive = true;
    field.focus = this.filtering;
    ly += rowH + 8;
    const p = points[this.picked];
    const wait = p ? waitText(p.readyAt, tick) : "";
    const note = !p ? "Pick a place in the list or on the map" : hf ? `${latLonText(latOf(hf.dims, p.z), lonOf(hf.dims, p.x))}${wait !== "" ? `, ready in ${wait}` : ""}` : wait;
    f.text(KEY_CHOOSE_NOTE, lx, ly, lw, S_LABEL, note);
    ly += labelH + 8;
    const go = f.add(KEY_CHOOSE_RISE, K_BUTTON, lx, ly, lw, rowH, S_BUTTON);
    go.text = rise;
    // A place that still waits is not a button to press (ARK 179.0).
    go.interactive = p !== undefined && wait === "";
    ly += rowH+12;
    this.shown.forEach((at,i)=>{
      const p=points[at]!, wait=waitText(p.readyAt,tick);
      const b=f.add(placeRow(i),K_BUTTON,lx,ly,lw,rowH,S_BUTTON);
      b.text=`${at===this.picked?"> ":""}${p.name}${wait?"  ("+wait+")":""}`;
      b.interactive=true;
      b.panelClass=at===this.picked?"instrument-key instrument-chosen":"instrument-key";
      ly+=rowH+4;
    });
    back.h=Math.max(my+size,ly)+pad-y;
    finishPanel(f,session.choosing===CHOOSE_ARRIVED?"arrival":session.choosing===CHOOSE_TRAVEL?"bed-travel":"respawn",title,start,y+back.h,touch);
  }

  edit(value: string): void {
    this.filter = fitBytes(value, MAX_NAME_BYTES);
    this.page = 0;
  }

  /** While the filter has the keyboard: Enter keeps what it holds, Escape empties it, and every other key is typing. */
  key(code: string, down: boolean, repeat: boolean): boolean {
    if (!this.filtering) return false;
    if (code !== "Enter" && code !== "NumpadEnter" && code !== "Escape") return false;
    if (down && !repeat) {
      if (code === "Escape") this.edit("");
      this.filtering = false;
    }
    return true;
  }

  /** `x` and `y` are where the pointer went down, in interface units. Returns true if the key was one of this screen's. */
  click(key: number, x: number, y: number, session: ClientSession): boolean {
    if (session.sessionState !== SESSION_DEAD) return false;
    const points = session.respawnPoints;
    if (key === KEY_CHOOSE_FILTER) {
      this.filtering = true;
      return true;
    }
    this.filtering = false;
    if (key === KEY_CHOOSE_PAGE || key === KEY_CHOOSE_PAGE + 1) {
      this.page = Math.max(0, Math.min(this.pages - 1, this.page + (key === KEY_CHOOSE_PAGE ? -1 : 1)));
      return true;
    }
    if (key === KEY_CHOOSE_RISE) {
      const p = points[this.picked];
      if (p && waitText(p.readyAt, session.serverTick) === "") {
        const i = this.picked;
        session.command(CMD_RESPAWN, (w) => (w.u8(i), w.u8(session.placesList)));
      }
      return true;
    }
    if (key === KEY_CHOOSE_MAP) {
      // The place nearest the pointer, within a few pins' width.
      const hf = session.world?.hf;
      const b = this.box;
      let best = -1;
      let near = 12;
      for (let i = 0; hf && i < points.length; i++) {
        const px = b.x + ((mapU(hf, points[i]!.x) - b.u0) / b.du) * b.size;
        const py = b.y + ((mapV(hf, points[i]!.z) - b.v0) / b.dv) * b.size;
        const d = Math.hypot(px - x, py - y);
        if (d < near) {
          near = d;
          best = i;
        }
      }
      if (best >= 0) this.pick(best);
      return true;
    }
    const row = key >= EXTRA_ROWS ? key-EXTRA_ROWS+FIRST_ROWS : key-KEY_CHOOSE_ROW;
    const i = this.shown[row];
    if (row < 0 || (key < EXTRA_ROWS && row >= FIRST_ROWS) || i === undefined) return false;
    this.pick(i);
    return true;
  }

  private pick(i: number): void {
    this.picked = i;

  }
}
