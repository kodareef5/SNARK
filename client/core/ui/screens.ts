import { MARKER_DEATH } from "../../../shared/net/protocol.ts";
import { latLonText, latOf, lonOf, mapU, mapV, xOfU, zOfV } from "../../../shared/world/coords.ts";
import { pinAt } from "../pins.ts";
import { MAX_MARKERS, type HudModel } from "../hud.ts";
import type { ClientSession } from "../session.ts";
import { ZOOMS, wholeMap } from "../tactical.ts";
import { finishPanel, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { chartEdge } from "./field-finish.ts";
import { glyph } from "./dock-visual.ts";
import { KEY_PIN_LABEL, PIN_BAND, PIN_LIST_BAND, PinChoice, buildPins, pressPins } from "./pins-panel.ts";
import { IMAGE_ARROW, arrowSheet, placeArrow } from "./arrow.ts";
import { IMAGE_MAP, KEY_MINIMAP, KEY_MINIMAP_TOGGLE, MARKER_STYLE, MARKER_TINT } from "./hud.ts";
import { K_BUTTON, K_HOLD, K_IMAGE, K_PANEL, fitText, lineHeight, textWidth, type UiFrame } from "./nodes.ts";
import { wheelNotches, type Screen, type ScreenCtx } from "./screen.ts";
import { S_BUTTON, S_FRAME, S_HUD_HIT, S_HUD_KEY, S_ICE, S_KEY_SMALL, S_LABEL, S_MARK_DEATH } from "./style.ts";

export const KEY_MAP_PANEL = 950;
export const KEY_MAP_IMAGE = 951;
export const KEY_MAP_TITLE = 952;
/** The button that zooms out, then the one that zooms in. */
export const KEY_MAP_ZOOM = 953;
export const KEY_MAP_TOOLS = 955;
export const KEY_MAP_MARK_TOOL = 956;
export const KEY_MAP_SAVE = 957;
export const KEY_MAP_ATLAS = 959;
export const KEY_MAP_PIN = 960;
export const KEY_MAP_SURFACE = 977;
/** A line for each death, then one that says the zoom and the place pointed at. */
export const KEY_MAP_LINE = 980;
/** One mark for each marker but deaths and the reader, which have pins. */
export const KEY_MAP_MARK = 4300;
/** The most pixels a side the map screen's picture is made at. */
const MAP_PIXELS = 1024;

/** The map screen as a row of SCREENS. M opens it; its picture and zoom live on the HUD's chart. */
export class MapScreen implements Screen {
  readonly name = "map";
  readonly layer = "modal";
  readonly group = "bag";
  readonly hotkey = "KeyM";
  readonly dock = [{ id: "map", label: "Map", art: "map", rank: 40, open: (c: ScreenCtx) => c.pressKey("KeyM") }];
  readonly quiet = true;
  mode: "peek" | "tools" | "mark" | "atlas" = "peek";
  get cornerOpen(): boolean { return this.open && this.mode !== "atlas"; }
  /** The corner chart leaves the body to be played around it. */
  get keepsField(): boolean { return this.cornerOpen; }
  dismiss(): void { this.close(); }
  pressWorld(): boolean { this.dismiss(); return true; }
  letGo(): void { this.cancelContact(); }
  get bareHud(): boolean { return this.open && this.mode === "atlas"; }
  private readonly grip = mapGrip();
  /** Where the pointer last was over the picture, as shares of its sides, or -1 when it was not. */
  private overX = -1;
  private overY = -1;
  /** The wheel's part of a notch not yet stepped. */
  private turned = 0;
  pendingU = -1;
  pendingV = -1;
  /** The next pin's kind, sharing and label, plus the commands on the register. */
  readonly pins = new PinChoice();
  readonly bands = [{ from: KEY_MAP_PANEL, count: KEY_MAP_LINE + 19 - KEY_MAP_PANEL }, { from: KEY_MAP_MARK, count: MAX_MARKERS }, PIN_BAND, PIN_LIST_BAND];
  open = false;

  /** The pin's label field has the keyboard while a pin is placed. */
  keyboard(): boolean {
    return this.open && this.mode === "mark" && this.pins.typing;
  }

  typing(): boolean {
    return this.keyboard();
  }

  text(key: number, value: string): boolean {
    if (key !== KEY_PIN_LABEL) return false;
    this.pins.edit(value);
    return true;
  }

  result(seq: number, code: number): void {
    this.pins.result(seq, code);
  }

  isOpen(): boolean {
    return this.open;
  }

  show(): void {
    this.mode = "peek";
    this.open = true;
  }

  /** Shift and the map's key open the whole map at once, past the corner chart. */
  playKey(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    if (code !== this.hotkey || !c.shift) return false;
    if (down && !repeat) { this.show(); this.mode = "atlas"; }
    return true;
  }

  close(): void {
    this.open = false;
    this.cancel();
    this.pins.reset();
  }

  cancelContact(): void {
    this.grip.first = this.grip.second = 0;
  }

  private cancel(): void {
    this.cancelContact();
    this.pendingU = this.pendingV = -1;
    this.pins.typing = false;
  }

  /** Asks the server for a pin at the place chosen, as the panel has it. */
  private save(c: ScreenCtx): void {
    const hf = c.session?.world?.hf;
    if (!hf || this.pendingU < 0) return;
    this.pins.sent(pinAt(c.session!, xOfU(hf, this.pendingU), zOfV(hf, this.pendingV), this.pins.kind, this.pins.shared, this.pins.label));
    this.pins.label = "";
    this.cancel();
  }

  reset(): void { this.close(); }

  play(f: UiFrame): void {
    const picture = f.find(KEY_MINIMAP);
    if (!picture || this.open) return;
    const hit = f.add(KEY_MAP_TOOLS, K_BUTTON, picture.x, picture.y, picture.w, picture.h - (f.find(KEY_MINIMAP_TOGGLE) ? 34 : 0), S_HUD_HIT);
    hit.label = "Expand corner map";
    hit.interactive = true;
  }

  key(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    if (this.keyboard()) {
      // Enter saves the pin chosen and Escape leaves the field; every other key types.
      if (code === "Enter" || code === "NumpadEnter") {
        if (down && !repeat) this.pendingU >= 0 ? this.save(c) : (this.pins.typing = false);
        return true;
      }
      if (code === "Escape") {
        if (down && !repeat) this.pins.typing = false;
        return true;
      }
      return false;
    }
    if (!this.cornerOpen || !["Minus","Equal","ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(code)) return false;
    if (this.mode === "mark") return true;
    if (down && !repeat) this.mode = "tools";
    return false;
  }

  build(f: UiFrame, c: ScreenCtx): void {
    if (c.session && c.hud) buildMap(f, c.session, c.hud, this.cornerOpen ? this : undefined, c.inputDevice === 2);
  }

  /** The wheel zooms the whole map, or the corner chart's tools under the pointer, about the place pointed at. */
  wheel(dy: number, mode: number, c: ScreenCtx): boolean {
    const chart = c.hud?.chart;
    const over = this.overX >= 0;
    if (!this.open || !chart || !(this.mode === "atlas" || ((this.mode === "tools" || this.mode === "mark") && over))) return false;
    this.turned -= wheelNotches(dy, mode);
    const steps = Math.trunc(this.turned);
    this.turned -= steps;
    if (steps !== 0) chart.zoomAt(steps, over ? this.overX : 0.5, over ? this.overY : 0.5);
    return true;
  }

  pointer(kind: number, key: number, x: number, y: number, button: number, c: ScreenCtx): boolean {
    const hud = c.hud;
    if (!hud || (kind <= 1 && button > 0)) return false;
    if (!this.open && key === KEY_MAP_TOOLS && kind === 0) { this.show(); return true; }
    if (!this.open) return false;
    if (kind === 3) { this.cancelContact(); return true; }
    const surface = key === KEY_MAP_SURFACE || key === KEY_MAP_IMAGE;
    const box = hud.mapBox, sx = (x - box.x) / box.size, sy = (y - box.y) / box.size;
    const inside = surface && sx >= 0 && sx <= 1 && sy >= 0 && sy <= 1;
    this.overX = inside ? sx : -1;
    this.overY = inside ? sy : -1;
    // A mouse holds the map as a finger does, so it drags; a click without moving does what a click did.
    const finger = c.finger || -1;
    if (this.mode === "atlas") return mapPointer(hud, kind, surface ? KEY_MAP_IMAGE : key, x, y, surface ? finger : c.finger, this.grip);
    if (kind === 0) {
      if (key === KEY_MAP_TOOLS) { this.cancel(); this.mode = this.mode === "peek" ? "tools" : "peek"; return true; }
      if (key === KEY_MAP_ATLAS && this.mode === "tools") { this.cancel(); this.mode = "atlas"; return true; }
      if (key === KEY_MAP_MARK_TOOL && this.mode === "tools") { this.cancel(); this.mode = "mark"; return true; }
      if (key === KEY_MAP_SAVE && this.mode === "mark" && this.pendingU >= 0) { this.save(c); return true; }
      if (this.mode === "mark" && c.session && pressPins(key, c.session, this.pins)) return true;
      this.pins.typing = false;
    }
    if (this.mode === "peek") return surface;
    if (this.mode === "mark" && surface && hud.chart) {
      // A tap chooses where the pin goes; a drag moves the map.
      const view = hud.chart.full.view;
      return mapPointer(hud, kind, KEY_MAP_IMAGE, x, y, finger, this.grip, () => {
        const u = view.u0 + sx * view.du, v = view.v0 + sy * view.dv;
        if (inside && u >= 0 && u <= 1 && v >= 0 && v <= 1) { this.pendingU = u; this.pendingV = v; }
      });
    }
    if (this.mode !== "tools") return false;
    return mapPointer(hud, kind, surface ? KEY_MAP_IMAGE : key, x, y, surface ? finger : c.finger, this.grip);
  }
}

/** The map screen: a window on the map at one of its zooms, moved by the arrows or a click and zoomed by Minus and Equal or its buttons. */
export function buildMap(f: UiFrame, session: ClientSession, hud: HudModel, corner?: MapScreen, touch = false): void {
  const world = session.world;
  if (!world) return;
  const hf = world.hf;
  const lh = lineHeight(S_LABEL);
  const deaths = corner ? session.markers : session.markers.filter(m => m.kind === MARKER_DEATH);
  const listH = (deaths.length + 1) * lh + 8;
  const start = f.count, u = 1 / f.unit;
  const size = corner ? Math.floor(Math.min(296, (f.width - f.left - f.right) * .49, (f.height - f.top - f.bottom) * .57)) : Math.floor(Math.min(f.width - f.left - f.right - 44 * u, (f.height - f.top - f.bottom) * .72, 650 * u));
  const compact = corner && f.find(KEY_MINIMAP);
  const x = corner ? (compact ? compact.x + compact.w : f.width - f.right - 12) - size : Math.round((f.width - size) / 2);
  const y = corner ? (compact ? compact.y : f.top + 12) : f.top + Math.max(12 * u, (f.height - size - 140 * u) * .36);
  const top = corner ? y : y + 66 * u;
  if (corner) {
    f.add(KEY_MAP_PANEL, K_PANEL, x, top, size, size, S_FRAME);
    chartEdge(f, KEY_MAP_LINE + 4, x, top, size);
  } else {
    panelField(f, KEY_MAP_PANEL, x - 8 * u, y, size + 16 * u, top - y, true);
    panelField(f, KEY_MAP_LINE + 18, x - 8 * u, top, size + 16 * u, size + listH + 15 * u);
    panelWords(f, KEY_MAP_TITLE, x + 5 * u, y + 3 * u, size - 98 * u, "World atlas", "title");
    panelWords(f, KEY_MAP_LINE + 17, x + 5 * u, y + 37 * u, size, latLonText(hud.lat, hud.lon), "muted");
  }
  const picture = f.add(KEY_MAP_IMAGE, K_IMAGE, x, top, size, size, S_FRAME);
  picture.image = IMAGE_MAP;
  picture.panelClass = "panel-map-surface";
  const chart = hud.chart;
  const view = chart ? chart.full.view : wholeMap(hf);
  let line = "";
  if (chart) {
    // Opened afresh it looks at its reader, or at the middle of the map if the reader may not be shown where it is.
    if (hud.mapSeen < hud.frames - 1) {
      chart.look(session.mapLocation ? mapU(hf, session.own.x) : 0.5, session.mapLocation ? mapV(hf, session.own.z) : 0.5);
      hud.pointedU = -1;
    }
    hud.mapSeen = hud.frames;
    chart.full.coordinates = !corner;
    chart.drawFull(session.tactical, session.tribe.team, Math.min(MAP_PIXELS, Math.round(size * hud.scale)));
    hud.mapBox.x = x;
    hud.mapBox.y = top;
    hud.mapBox.size = size;
    if (!corner) for (let i = 0; i < 2; i++) {
      const b = panelButton(f, KEY_MAP_ZOOM + i, x + size - (90 - i * 46) * u, y + 8 * u, 44 * u, 44 * u, i ? "+" : "−",
        i ? chart.fullZoom < ZOOMS - 1 : chart.fullZoom > 0);
      b.label = i ? "Zoom in" : "Zoom out";
    }
    if (!corner) line = `Zoom ${chart.fullZoom + 1} / ${ZOOMS}   ${hud.pointedU < 0 ? (touch ? "Drag to pan · Pinch to zoom" : "Arrow keys · Drag to pan") : latLonText(latOf(hf.dims, zOfV(hf, hud.pointedV)), lonOf(hf.dims, xOfU(hf, hud.pointedU)))}`;
  }
  /** A mark `half` wide each way at a place on the map, if the window shows it. */
  const pin = (key: number, u: number, v: number, half: number, style: number, tint = -1): void => {
    const px = (u - view.u0) / view.du;
    const py = (v - view.v0) / view.dv;
    if (px >= 0 && px <= 1 && py >= 0 && py <= 1) f.add(key, K_PANEL, x + px * size - half, top + py * size - half, half * 2, half * 2, style).tint = tint;
  };
  // Creatures in view belong to the minimap. The most important marker is drawn last, so it is on top.
  for (let i = Math.min(hud.markers.length, MAX_MARKERS) - 1; i >= 0; i--) {
    const k = hud.markers[i]!;
    if (k.kind !== "creature" && k.kind !== "death" && k.kind !== "self" && k.kind !== "dropPip") pin(KEY_MAP_MARK + i, k.u, k.v, k.kind === "drop" || k.kind === "pin" ? 4 : 3, MARKER_STYLE[k.kind], (k.tint ?? -1) >= 0 ? k.tint : MARKER_TINT[k.kind]);
  }
  const now = session.serverTick;
  for (let i = 0; i < deaths.length && i < 16; i++) {
    const m = deaths[i]!;
    if (m.kind !== MARKER_DEATH) continue;
    pin(KEY_MAP_PIN + i, mapU(hf, m.x), mapV(hf, m.z), 4, S_MARK_DEATH);
    const minutes = Math.max(0, Math.floor((now - m.tick) / 1800));
    if (!corner) f.text(KEY_MAP_LINE + i, x, top + size + 6 + i * lh, size, S_LABEL, `died  ${latLonText(latOf(hf.dims, m.z), lonOf(hf.dims, m.x))}  ${minutes} min ago`);
  }
  if (line !== "") f.text(KEY_MAP_LINE + 16, x, top + size + 6 + Math.min(deaths.length, 16) * lh, size, S_LABEL, line);
  // A server rule can hide the reader's own position.
  // An arrow the way the reader faces.
  let arrowX = -1e9, arrowY = -1e9;
  if (session.mapLocation !== false) {
    const px = (mapU(hf, session.own.x) - view.u0) / view.du, py = (mapV(hf, session.own.z) - view.v0) / view.dv;
    f.images[IMAGE_ARROW] ??= arrowSheet();
    arrowX = x + px * size; arrowY = top + py * size;
    if (px >= 0 && px <= 1 && py >= 0 && py <= 1) placeArrow(f.add(KEY_MAP_PIN + 16, K_IMAGE, x + px * size - MAP_ARROW / 2, top + py * size - MAP_ARROW / 2, MAP_ARROW, MAP_ARROW, S_FRAME), hud.dial.heading);
  }
  if (corner) {
    let labels = 0, previousY = -Infinity;
    for (const place of hud.chartPlaces) {
      const dx = (place.u - view.u0) / view.du, dy = (place.v - view.v0) / view.dv;
      if (dx <= .03 || dx >= .97 || dy <= .22 || dy >= .76) continue;
      const py = top + dy * size;
      if (Math.abs(py - previousY) < 20) continue;
      const px = x + dx * size, name = fitText(place.name, 96, S_KEY_SMALL), wide = textWidth(name, S_KEY_SMALL) + 4;
      // A name stands under its place, or over it, or to its left: wherever it keeps clear of the reader's arrow.
      const clear = (lx: number, ly: number): boolean => lx > arrowX + MAP_ARROW / 2 || lx + wide < arrowX - MAP_ARROW / 2 || ly > arrowY + MAP_ARROW / 2 || ly + 12 < arrowY - MAP_ARROW / 2;
      const under = Math.min(x + size - wide - 2, Math.max(x + 2, px - wide / 2));
      const spot = [[under, py + 3], [under, py - 15], [Math.max(x + 2, px - wide - 4), py - 6]].find(([lx, ly]) => clear(lx!, ly!));
      if (!spot) continue;
      f.add(KEY_MAP_LINE + labels * 2, K_PANEL, px - 2, py - 2, 4, 4, S_ICE).tint = 0xbbdceb;
      f.text(KEY_MAP_LINE + labels * 2 + 1, spot[0]!, spot[1]!, wide, S_KEY_SMALL, name);
      previousY = py;
      if (++labels === 2) break;
    }
  }
  if (!corner) {
    // Over the picture and its marks, so a drag that starts on a mark still holds the map.
    if (chart) {
      const hold = f.add(KEY_MAP_SURFACE, K_HOLD, x, top, size, size, S_HUD_HIT);
      hold.panelClass = "panel-map-surface";
      hold.interactive = true;
      hold.label = "World map";
    }
    finishPanel(f, "atlas", "World atlas", start, top + size + listH + 15 * u, touch);
    return;
  }
  const side = Math.min(36, Math.floor(size / 5));
  const surface = f.add(KEY_MAP_SURFACE, K_HOLD, x, top + side, size, size - 2 * side, S_HUD_HIT);
  surface.panelClass = "panel-map-surface";
  surface.interactive = true;
  surface.label = corner.mode === "mark" ? "Choose where to pin" : "Corner chart";
  if (corner.pendingU >= 0) pin(KEY_MAP_LINE + 15, corner.pendingU, corner.pendingV, 3, S_ICE, 0xffffff);
  const backing = f.add(KEY_MAP_LINE + 12, K_PANEL, x, top, size, side, S_FRAME);
  backing.tint = 0x183c56; backing.alpha = .45;
  f.text(KEY_MAP_TITLE, x + 7, top + 4, size - 14, S_HUD_KEY,
    fitText((/^\d+$/.test(hud.chartName) ? "" : hud.chartName) || "Map", size - 14, S_HUD_KEY));
  const shield = (key: number, left: number, y: number, width: number): void => {
    if (width <= 0) return;
    const shield = f.add(key, K_HOLD, left, y, width, side, S_HUD_HIT);
    shield.interactive = true; shield.label = "Chart frame";
  };
  shield(KEY_MAP_LINE + 10, x, top, size);
  const count = corner.mode === "tools" ? 5 : corner.mode === "mark" ? 2 : 1;
  shield(KEY_MAP_LINE + 11, x + count * side, top + size - side, size - count * side);
  const control = (key: number, n: number, name: string, symbol: string, label: string, enabled = true): void => {
    const b = f.add(key, K_BUTTON, x + n * side, top + size - side, side, side, S_BUTTON);
    b.panelClass = "instrument-key"; b.label = label; b.interactive = enabled; b.alpha = enabled ? .95 : .45;
    glyph(f, key + 60000, b, name, symbol, 0.5);
  };
  control(KEY_MAP_TOOLS, 0, corner.mode === "peek" ? "more" : "back", corner.mode === "peek" ? "⋯" : "‹", corner.mode === "peek" ? "Map tools" : "Back to chart");
  if (corner.mode === "tools") {
    control(KEY_MAP_ZOOM, 1, "zoom-out", "−", "Zoom out", !!chart && chart.fullZoom > 0);
    control(KEY_MAP_ZOOM + 1, 2, "zoom-in", "+", "Zoom in", !!chart && chart.fullZoom < ZOOMS - 1);
    control(KEY_MAP_MARK_TOOL, 3, "pin", "⌖", "Pins", !!chart);
    control(KEY_MAP_ATLAS, 4, "atlas", "⤢", "Open full map");
  } else if (corner.mode === "mark") {
    control(KEY_MAP_SAVE, 1, "save", "✓", "Save the pin here", corner.pendingU >= 0);
    // The panel stands left of the chart, or under it where the canvas has no room to its left.
    const width = Math.min(354 * u, f.width - f.left - f.right - 16 * u);
    const beside = x - width - 8 * u >= f.left + 4 * u, py = beside ? top : top + size + 8 * u;
    const position = corner.pendingU < 0 ? "" : latLonText(latOf(hf.dims, zOfV(hf, corner.pendingV)), lonOf(hf.dims, xOfU(hf, corner.pendingU)));
    const height = buildPins(f, session, corner.pins, beside ? x - width - 8 * u : Math.max(f.left + 8 * u, x + size - width), py, width, position);
    finishPanel(f, position ? "edit-pin" : "pins", position ? "Place a pin" : "Map pins", start, Math.max(py + height, top + size), touch);
    f.panelPage!.nonmodal = true;
  } else if (chart) {
    const metres = Math.max(hf.sizeX * view.du, hf.sizeZ * view.dv);
    const label = metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres)} m`;
    f.text(KEY_MAP_LINE + 16, x + size - 62, top + size - 21, 58, S_KEY_SMALL, label);
  }

}

/** The reader's arrow on the map screen, in units. */
const MAP_ARROW = 30;

/** The fingers on the map: the one that drags it, where it was last and whether it has moved, and a second that pinches with it. */
const mapGrip = () => ({ first: 0, x: 0, y: 0, moved: false, second: 0, x2: 0, y2: 0, apart: 0 });
const standaloneGrip = mapGrip();
/** How far two fingers part, or close, for one step of the map's zoom, as a share of where they began. */
const PINCH = 1.35;

/**
 * A click on the map looks there, and its two buttons zoom. A held pointer (`finger` not 0: a touch's number, or -1 for a
 * mouse) drags the map under it, does `tap` where it taps (looks there unless told), and with a second finger pinches the
 * zoom a step at a time. The place pointed at, or the nearest place on the map to it, is kept for the line under the map.
 * Returns true if the map used the event.
 */
export function mapPointer(hud: HudModel, kind: number, key: number, x: number, y: number, finger = 0, held = standaloneGrip, tap?: () => void): boolean {
  const chart = hud.chart;
  if (!chart || key < KEY_MAP_IMAGE || key > KEY_MAP_ZOOM + 1 || key === KEY_MAP_TITLE) return false;
  if (key !== KEY_MAP_IMAGE) {
    if (kind === 0) chart.zoomFull(key === KEY_MAP_ZOOM ? -1 : 1);
    return true;
  }
  const view = chart.full.view;
  hud.pointedU = Math.max(0, Math.min(1, view.u0 + ((x - hud.mapBox.x) / hud.mapBox.size) * view.du));
  hud.pointedV = Math.max(0, Math.min(1, view.v0 + ((y - hud.mapBox.y) / hud.mapBox.size) * view.dv));
  if (finger === 0) {
    if (kind === 0) chart.look(hud.pointedU, hud.pointedV);
    return true;
  }
  if (kind === 0) {
    // A press by the pointer that already holds it lost its release on the way: it starts again.
    if (held.first === 0 || finger === held.first) { held.first = finger; held.x = x; held.y = y; held.moved = false; held.second = 0; }
    else if (held.second === 0 && finger !== held.first) { held.second = finger; held.x2 = x; held.y2 = y; held.apart = Math.hypot(x - held.x, y - held.y); held.moved = true; }
  } else if (kind === 2) {
    if (finger === held.second) { held.x2 = x; held.y2 = y; }
    else if (finger !== held.first) return true;
    else if (held.second === 0) {
      // One finger: the map goes with it.
      if (Math.hypot(x - held.x, y - held.y) > 3) held.moved = true;
      if (held.moved) {
        chart.pan((x - held.x) / hud.mapBox.size, (y - held.y) / hud.mapBox.size);
        held.x = x; held.y = y;
      }
    } else { held.x = x; held.y = y; }
    if (held.second !== 0 && held.apart > 0) {
      const now = Math.hypot(held.x2 - held.x, held.y2 - held.y);
      if (now >= held.apart * PINCH || now <= held.apart / PINCH) { chart.zoomFull(now > held.apart ? 1 : -1); held.apart = now; }
    }
  } else if (finger === held.second) held.second = 0;
  else if (finger === held.first) {
    // A tap looks where it landed; a drag has already taken the map there.
    if (!held.moved) tap ? tap() : chart.look(hud.pointedU, hud.pointedV);
    held.first = held.second = 0;
  }
  return true;
}
