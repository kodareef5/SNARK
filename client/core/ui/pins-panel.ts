// A pin can guide the survivor with Sir. EE or send the tribe’s nearby creatures.

import { EE_OP_ORDER } from "../../../shared/net/ee.ts";
import { CMD_EE, ORDER_ALL } from "../../../shared/net/protocol.ts";
import { goPins, orderMove, orderPatrol } from "../courses.ts";
import { PIN_TINT, PIN_WORDS, mayUnpin, pinAge, unpin, type PinView } from "../pins.ts";
import type { ClientSession } from "../session.ts";
import { KEY_PIN_PANEL, PIN_BAND, PIN_LIST_BAND, PinChoice } from "./map-base.ts";

export { PinChoice };
import { panelButton, panelField, panelWords } from "./panel-layout.ts";
import { K_INPUT, K_PANEL, fitText, type UiFrame } from "./nodes.ts";
import { S_INPUT, S_LABEL, S_MARK_SELF } from "./style.ts";

export const KEY_PIN_TITLE = 4601;
/** A button for each kind, by WAYPOINT_KINDS. */
export const KEY_PIN_KIND = 4602;
export const KEY_PIN_SHARE = 4610;
export const KEY_PIN_LABEL = 4611;
export const KEY_PIN_NOTE = 4612;
const KEY_PIN_LOCATION = 4613;
/** Sends the tribe's creatures in range round its shared Go pins, in the order they were placed. */
export const KEY_PIN_PATROL = 4616;
/** Per row of the list: its line, its colour and its remove. */
export const KEY_PIN_ROW = 4620;
export const KEY_PIN_SWATCH = 4630;
export const KEY_PIN_REMOVE = 4640;
/** Per row: sends the tribe's creatures in range to its pin. */
export const KEY_PIN_SEND = 4650;
/** Sir. EE takes the survivor to this pin. */
export const KEY_PIN_TAKE = 4660;
const FIRST_ROWS = 8;
const FIRST_KEYS = [KEY_PIN_ROW, KEY_PIN_SWATCH, KEY_PIN_REMOVE, KEY_PIN_SEND, KEY_PIN_TAKE];
const rowKey = (i: number, part: number) => i < FIRST_ROWS ? FIRST_KEYS[part]! + i : PIN_LIST_BAND.from + i * FIRST_KEYS.length + part;

/** Pins newest first, as the list shows them. */
function nth(pins: readonly PinView[], i: number): PinView | undefined {
  return pins[pins.length - 1 - i];
}

/** Builds the panel with its top left at (x, y). Returns its height. */
export function buildPins(f: UiFrame, session: ClientSession, p: PinChoice, x: number, y: number, w: number, location: string): number {
  const u = 1 / f.unit, pad = 12 * u, inner = w - 2 * pad;
  const pins = session.pins ?? [], row = 46 * u, noteH = p.note ? 24 * u : 0;
  const headH = 60 * u, controlsH = 110 * u, h = headH + controlsH + noteH + Math.max(1, pins.length) * row + pad;
  panelField(f, KEY_PIN_PANEL, x, y, w, headH, true).interactive = true;
  panelWords(f, KEY_PIN_TITLE, x + pad, y + 3 * u, inner - 86 * u, location ? "Place pin" : "Map pins", "title");
  panelWords(f, KEY_PIN_LOCATION, x + pad, y + 35 * u, inner, location || "Choose a point on the chart", "muted");
  goPins(pins, p.go);
  const patrol = panelButton(f, KEY_PIN_PATROL, x + w - pad - 79 * u, y + 5 * u, 79 * u, 44 * u, "Patrol" + (p.go.length ? " " + p.go.length : ""), p.go.length > 0);
  patrol.label = "Send your creatures in range round the tribe's Go pins, in order";
  const body = panelField(f, KEY_PIN_PANEL + 14, x, y + headH, w, h - headH);
  body.interactive = true;
  let top = y + headH + 7 * u;
  const across = inner / PIN_WORDS.length;
  PIN_WORDS.forEach((word, k) => {
    const b = panelButton(f, KEY_PIN_KIND + k, x + pad + k * across, top, across - 2 * u, 44 * u, word, true, k === p.kind);
    b.label = "Pin kind: " + word;
  });
  top += 49 * u;
  const share = panelButton(f, KEY_PIN_SHARE, x + pad, top, 78 * u, 44 * u, p.shared ? "Tribe" : "Only me");
  share.label = p.shared ? "Shared with the tribe" : "Seen by you alone";
  const label = f.add(KEY_PIN_LABEL, K_INPUT, x + pad + 84 * u, top, inner - 84 * u, 44 * u, S_INPUT);
  label.panelClass = "instrument-input"; label.text = p.label; label.label = "Pin label"; label.interactive = true;
  top = y + headH + controlsH;
  if (p.note) { panelWords(f, KEY_PIN_NOTE, x + pad, top, inner, p.note); top += noteH; }
  p.rows.length = pins.length;
  if (!pins.length) panelWords(f, KEY_PIN_ROW, x + pad, top + 9 * u, inner, "No saved pins", "muted");
  for (let i = 0; i < pins.length; i++) {
    const pin = nth(pins, i)!, left = x + pad, at = top + i * row;
    p.rows[i] = pin.id;
    const removable = mayUnpin(pin, session.tribe.rank), room = inner - (removable ? 155 : 112) * u;
    const who = pin.mine ? "you" : pin.author;
    const words = [PIN_WORDS[pin.kind] ?? "?", pin.label, who, pinAge(session.serverTick, pin.at)].filter(Boolean).join("  ");
    f.add(rowKey(i, 1), K_PANEL, left, at + 14 * u, 4 * u, 17 * u, S_MARK_SELF).tint = PIN_TINT[pin.kind] ?? -1;
    const text = panelWords(f, rowKey(i, 0), left + 10 * u, at + 9 * u, room, fitText(words, room, S_LABEL));
    text.label = words + (pin.shared ? " · Tribe" : " · Only me");
    const end = x + w - pad;
    const take = panelButton(f, rowKey(i, 4), end - (removable ? 138 : 92) * u, at, 44 * u, 44 * u, "EE");
    take.label = "Sir. EE · Take me to " + (pin.label || "this pin");
    take.panelClass += " ee-info";
    const send = panelButton(f, rowKey(i, 3), end - (removable ? 91 : 45) * u, at, 44 * u, 44 * u, "→");
    send.label = "Send your creatures in range here";
    if (removable) panelButton(f, rowKey(i, 2), end - 44 * u, at, 44 * u, 44 * u, "×").label = "Remove this pin";
  }
  return h;
}

/** The map respects the same flight preference as the trip menu. */
export function pressPins(key: number, session: ClientSession, p: PinChoice, walk = false): boolean {
  const more = key >= PIN_LIST_BAND.from && key < PIN_LIST_BAND.from + PIN_LIST_BAND.count;
  if (!more && (key < KEY_PIN_PANEL || key >= KEY_PIN_PANEL + PIN_BAND.count)) return false;
  p.typing = key === KEY_PIN_LABEL;
  if (key >= KEY_PIN_KIND && key < KEY_PIN_KIND + PIN_WORDS.length) p.kind = key - KEY_PIN_KIND;
  else if (key === KEY_PIN_SHARE) p.shared = !p.shared;
  else if (key === KEY_PIN_PATROL) p.sent(orderPatrol(session, ORDER_ALL, goPins(session.pins, p.go), false));
  else {
    const row = more ? Math.floor((key - PIN_LIST_BAND.from) / FIRST_KEYS.length) : (key - KEY_PIN_ROW) % 10;
    const id = p.rows[row];
    if (id !== undefined && key === rowKey(row, 2)) p.sent(unpin(session, id));
    if (id !== undefined && key === rowKey(row, 3)) p.sent(orderMove(session, ORDER_ALL, id));
    if (id !== undefined && key === rowKey(row, 4) && !(p.asked && p.trip)) {
      p.sent(session.command(CMD_EE, (w) => (w.bits(EE_OP_ORDER, 4), w.string((walk ? "walk #" : "go #") + id))), true);
    }
  }
  return true;
}
