// Named destinations send the choice directly. A map pin reveals its named action beside the map.
import {
  CHOOSE_ARRIVED, CHOOSE_TRAVEL, CMD_RESPAWN, MAX_NAME_BYTES, RESULT_OBSTRUCTED, RESULT_OK,
  RESULT_STALE, RESULT_WAIT, SESSION_DEAD,
} from "../../../shared/net/protocol.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { latLonText, latOf, lonOf, mapU, mapV } from "../../../shared/world/coords.ts";
import type { HudModel } from "../hud.ts";
import type { ClientSession } from "../session.ts";
import { wholeMap } from "../tactical.ts";
import { IMAGE_MAP } from "./hud.ts";
import { K_BUTTON, K_IMAGE, K_INPUT, K_PANEL, type UiFrame } from "./nodes.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { S_FRAME, S_HUD_HIT, S_INPUT, S_MARK_DEATH, S_MARK_SELF, S_MARK_SPAWN } from "./style.ts";
import { fitBytes } from "./tame.ts";

export const KEY_CHOOSE_PANEL = 900;
export const KEY_CHOOSE_TITLE = 901;
const MAP_COORDS = 902;
export const KEY_CHOOSE_RISE = 903;
export const KEY_CHOOSE_MAP = 904;
export const KEY_CHOOSE_FILTER = 905;
const MAP_IMAGE = 906;
const FEEDBACK = 907;
const EMPTY = 908;
export const KEY_CHOOSE_ROW = 910;
export const KEY_CHOOSE_PIN = 47000;
const FIRST_ROWS = 8;
const EXTRA_ROWS = 47256;

export const placeRow = (index: number): number => index < FIRST_ROWS ? KEY_CHOOSE_ROW + index : EXTRA_ROWS + index - FIRST_ROWS;

type DestinationWords = { title: string; action: string; pending: string };
const labels: Record<number, DestinationWords> = {
  [CHOOSE_ARRIVED]: { title: "Arrive at", action: "Arrive at", pending: "Arriving at" },
  [CHOOSE_TRAVEL]: { title: "Travel to", action: "Travel to", pending: "Travelling to" },
};
const respawn = { title: "Return to life", action: "Respawn at", pending: "Respawning at" };
const words = (reason: number) => labels[reason] ?? respawn;

export function waitText(readyAt: number, tick: number): string {
  const s = Math.ceil((readyAt - tick) / TICK_RATE);
  return s <= 0 ? "" : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export class ChoosingScreen implements Screen {
  readonly name = "choosing";
  readonly layer = "modal";
  readonly focusNav = true;
  readonly bands = [{ from: KEY_CHOOSE_PANEL, count: KEY_CHOOSE_ROW + FIRST_ROWS - KEY_CHOOSE_PANEL }, { from: KEY_CHOOSE_PIN, count: 256 }, { from: EXTRA_ROWS, count: 256 }];
  private session: ClientSession | null = null;
  filter = "";
  private filtering = false;
  private list = -1;
  private shown: number[] = [];
  private pin = -1;
  private requested = -1;
  private sequence = 0;
  private failure = "";
  private readonly map = { x: 0, y: 0, size: 0, u0: 0, v0: 0, du: 1, dv: 1 };

  isOpen(): boolean {
    return this.session?.sessionState === SESSION_DEAD;
  }

  absorb(c: ScreenCtx): void {
    if (this.session !== c.session || c.session?.sessionState !== SESSION_DEAD || c.session.state !== "active") {
      this.list = -1;
      this.sequence = 0;
      this.filtering = false;
      this.filter = "";
    }
    this.session = c.session;
  }

  /** The server returns a body after accepting a destination. */
  close(): void {}

  keyboard(): boolean { return this.filtering; }
  typing(): boolean { return this.filtering; }

  build(f: UiFrame, c: ScreenCtx): void {
    const s = c.session;
    if (!s || !this.isOpen()) return;
    if (this.list !== s.placesList) {
      this.list = s.placesList;
      this.pin = this.requested = -1;
      this.failure = "";
    }
    const term = this.filter.trim().toLowerCase();
    this.shown = s.respawnPoints.flatMap((p, i) => p.name.toLowerCase().includes(term) ? [i] : []);
    const start = f.count, { x, y, w, u } = panelBox(f, 830, false, 20);
    const pad = 16 * u, gap = 6 * u, rowH = 44 * u, left = x + pad, inner = w - pad * 2;
    const wide = w / u >= 660, mx = left, my = y + 58 * u;
    const mapRoom = Math.max(120 * u, f.height - f.bottom - my - pad - rowH - 22 * u - 2 * gap);
    const size = Math.floor(Math.min(mapRoom, wide ? Math.min(inner * .48, 380 * u) : Math.min(inner, 220 * u)));
    const chartX = wide ? mx : x + (w - size) / 2;
    const card = panelField(f, KEY_CHOOSE_PANEL, x, y, w, 1, true);
    const wording = words(s.choosing);
    panelWords(f, KEY_CHOOSE_TITLE, left, y + 12 * u, inner, wording.title, "title");
    this.drawMap(f, s, c.hud, chartX, my, size);
    let mapBottom = my + size;
    const p = s.respawnPoints[this.pin];
    if (p) {
      const hf = s.world?.hf;
      const note = (this.requested === this.pin && this.failure) || (hf ? latLonText(latOf(hf.dims, p.z), lonOf(hf.dims, p.x)) : "");
      if (note) {
        panelWords(f, MAP_COORDS, chartX, mapBottom + gap, size, note, "muted");
        mapBottom += gap + 22 * u;
      }
      mapBottom += gap;
      this.destination(f, s, KEY_CHOOSE_RISE, this.pin, chartX, mapBottom, size, rowH);
      mapBottom += rowH;
    }
    const lx = wide ? mx + size + pad : left, lw = wide ? inner - size - pad : inner;
    let ly = wide ? my : mapBottom + pad;
    const field = f.add(KEY_CHOOSE_FILTER, K_INPUT, lx, ly, lw, rowH, S_INPUT);
    field.label = "Find a place by name";
    field.text = this.filter;
    if (c.focusPending && c.focus === KEY_CHOOSE_FILTER) this.filtering = true;
    field.interactive = true;
    field.focus = this.filtering;
    field.panelClass = "panel-search";
    ly += rowH + gap;
    if (!this.shown.length) {
      panelWords(f, EMPTY, lx, ly, lw, term ? "No matching places" : "Waiting for destinations…", "muted");
      ly += 22 * u + gap;
    }
    for (const [row, at] of this.shown.entries()) {
      this.destination(f, s, placeRow(row), at, lx, ly, lw, rowH);
      ly += rowH + gap;
      if (at === this.requested && this.failure) {
        panelWords(f, FEEDBACK, lx, ly, lw, this.failure);
        ly += 22 * u + gap;
      }
    }
    const bottom = Math.max(ly - gap, mapBottom) + pad;
    card.h = bottom - y;
    const id = s.choosing === CHOOSE_ARRIVED ? "arrival" : s.choosing === CHOOSE_TRAVEL ? "bed-travel" : "respawn";
    finishPanel(f, id, wording.title, start, bottom, c.inputDevice === 2);
  }

  private drawMap(f: UiFrame, s: ClientSession, hud: HudModel | null, x: number, y: number, size: number): void {
    const picture = f.add(MAP_IMAGE, K_IMAGE, x, y, size, size, S_FRAME);
    picture.image = IMAGE_MAP;
    const hf = s.world?.hf;
    if (!hf) return;
    const chart = hud?.chart;
    if (chart && hud) {
      chart.fullZoom = 0;
      chart.look(.5, .5);
      chart.drawFull(s.tactical, s.tribe.team, Math.min(1024, Math.round(size * hud.scale)));
    }
    const view = chart ? chart.full.view : wholeMap(hf);
    Object.assign(this.map, { x, y, size, u0: view.u0, v0: view.v0, du: view.du, dv: view.dv });
    const target = f.add(KEY_CHOOSE_MAP, K_BUTTON, x, y, size, size, S_HUD_HIT);
    target.label = "Inspect a destination on the map";
    target.interactive = this.shown.length > 0;
    for (const at of this.shown) {
      const p = s.respawnPoints[at]!;
      const px = (mapU(hf, p.x) - view.u0) / view.du, py = (mapV(hf, p.z) - view.v0) / view.dv;
      if (px < 0 || px > 1 || py < 0 || py > 1) continue;
      const half = at === this.pin ? 5 : 3;
      const style = at === this.pin ? S_MARK_DEATH : p.kind === 0 ? S_MARK_SPAWN : S_MARK_SELF;
      f.add(KEY_CHOOSE_PIN + at, K_PANEL, x + px * size - half, y + py * size - half, half * 2, half * 2, style);
    }
  }

  private destination(f: UiFrame, s: ClientSession, key: number, at: number, x: number, y: number, w: number, h: number): void {
    const p = s.respawnPoints[at]!, wait = waitText(p.readyAt, s.serverTick), wording = words(s.choosing);
    const pending = this.sequence !== 0 && at === this.requested;
    const label = wait ? `${p.name} · Ready in ${wait}` : `${pending ? wording.pending : wording.action} ${p.name}`;
    const b = panelButton(f, key, x, y, w, h, label, !wait && !this.sequence, this.pin === at || pending);
    if (b.interactive) b.panelClass += " panel-advance";
    b.panelClass += " panel-wrap";
  }

  text(key: number, value: string): boolean {
    if (key !== KEY_CHOOSE_FILTER) return false;
    this.filter = fitBytes(value, MAX_NAME_BYTES);
    this.pin = -1;
    return true;
  }

  key(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    if (this.filtering) {
      if (!["Enter", "NumpadEnter", "Escape", "Tab", "ArrowDown"].includes(code)) return false;
      if (down && !repeat) {
        this.filtering = false;
        if (code === "Escape") this.filter = "";
        else if (code === "Tab" && c.shift) c.moveFocus(-1);
        else this.focusDestination(c);
      }
      return true;
    }
    if (code === "Enter" || code === "NumpadEnter" || code === "Space") {
      if (down && !repeat) {
        const target = c.frame.find(c.focus);
        if (code === "NumpadEnter" && target?.interactive) this.pointer(0, target.key, target.x + target.w / 2, target.y + target.h / 2, 0, c);
        else this.focusDestination(c);
      }
      return true;
    }
    if (code === "Escape" && this.pin >= 0) {
      if (down && !repeat) this.pin = -1;
      return true;
    }
    return false;
  }

  private focusDestination(c: ScreenCtx): void {
    const row = this.shown.findIndex((_, i) => c.frame.find(placeRow(i))?.interactive);
    if (row >= 0) c.focusTo(placeRow(row));
  }

  pointer(kind: number, key: number, x: number, y: number, button: number, c: ScreenCtx): boolean {
    const s = c.session;
    if (kind !== 0 || button !== 0 || !s || s.sessionState !== SESSION_DEAD || this.list !== s.placesList) return false;
    this.filtering = key === KEY_CHOOSE_FILTER;
    if (this.filtering) return true;
    if (key === KEY_CHOOSE_MAP) {
      const hf = s.world?.hf, m = this.map;
      let closest = 14 / c.frame.unit;
      this.pin = -1;
      if (!hf) return true;
      for (const at of this.shown) {
        const p = s.respawnPoints[at]!;
        const px = m.x + (mapU(hf, p.x) - m.u0) / m.du * m.size;
        const py = m.y + (mapV(hf, p.z) - m.v0) / m.dv * m.size;
        const distance = Math.hypot(px - x, py - y);
        if (distance < closest) {
          closest = distance;
          this.pin = at;
        }
      }
      return true;
    }
    const row = key >= EXTRA_ROWS ? key - EXTRA_ROWS + FIRST_ROWS : key - KEY_CHOOSE_ROW;
    const at = key === KEY_CHOOSE_RISE ? this.pin : this.shown[row];
    if (at === undefined || at < 0 || (key !== KEY_CHOOSE_RISE && key < EXTRA_ROWS && row >= FIRST_ROWS)) return false;
    const p = s.respawnPoints[at];
    if (p && !this.sequence && !waitText(p.readyAt, s.serverTick)) {
      this.requested = at;
      this.sequence = s.command(CMD_RESPAWN, w => { w.u8(at); w.u8(this.list); });
      this.failure = this.sequence ? "" : "Reconnect to choose this place.";
    }
    return true;
  }

  result(seq: number, code: number): void {
    if (!seq || seq !== this.sequence || code === RESULT_OK) return;
    this.sequence = 0;
    switch (code) {
      case RESULT_WAIT: this.failure = "This place is still cooling down."; break;
      case RESULT_OBSTRUCTED: this.failure = "This place is blocked."; break;
      case RESULT_STALE: this.failure = "The destinations changed. Choose again."; break;
      default: this.failure = "This place is unavailable.";
    }
  }
}
