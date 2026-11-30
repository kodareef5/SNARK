// The pins panel beside the corner chart while a pin is being placed: the kind and the sharing of the next one, its
// label, and the team's pins, newest first, each with its kind, label, author and age, a send for the creatures in range,
// and a remove where the reader may. Its patrol sends those creatures round the tribe's Go pins.

import { fitBytes } from "../../../shared/net/codec.ts";
import { ORDER_ALL, PIN_LABEL_BYTES, RESULT_FAR, RESULT_NOT_YOURS, RESULT_OK, RESULT_RATE } from "../../../shared/net/protocol.ts";
import { goPins, orderMove, orderPatrol } from "../courses.ts";
import { PIN_TINT, PIN_WORDS, mayUnpin, pinAge, unpin, type PinView } from "../pins.ts";
import type { ClientSession } from "../session.ts";
import { panelButton, panelField, panelWords } from "./panel-layout.ts";
import { K_INPUT, K_PANEL, fitText, type UiFrame } from "./nodes.ts";
import { S_INPUT, S_LABEL, S_MARK_SELF } from "./style.ts";

export const KEY_PIN_PANEL = 4600;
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
export const PIN_BAND = { from: KEY_PIN_PANEL, count: 60 };
export const PIN_LIST_BAND = { from: 14800000, count: 4 * 256 };
const FIRST_ROWS = 8;
const FIRST_KEYS = [KEY_PIN_ROW, KEY_PIN_SWATCH, KEY_PIN_REMOVE, KEY_PIN_SEND];
const rowKey = (i: number, part: number) => i < FIRST_ROWS ? FIRST_KEYS[part]! + i : PIN_LIST_BAND.from + i * 4 + part;

/** What the next pin will be, and the panel's own state. */
export class PinChoice {
  kind = 0;
  shared = true;
  label = "";
  /** The label field has the keyboard. */
  typing = false;
  /** Why the last pin asked for was refused, or "". */
  note = "";
  /** The sequence number of the last pin command sent, whose answer is awaited. */
  asked = 0;
  /** The pin each row of the list shows, -1 for none. */
  readonly rows: number[] = [];
  /** The Go pins a patrol would walk, as the panel was last built. */
  readonly go: number[] = [];

  /** The label as typed, cut to what the server keeps. */
  edit(value: string): void {
    this.label = fitBytes(value, PIN_LABEL_BYTES);
  }

  /** A pin was asked for or removed by command `seq`; its answer is told in `note`. */
  sent(seq: number): void {
    if (seq !== 0) this.asked = seq;
    this.note = seq === 0 ? "not sent" : "";
  }

  /** The server's answer to a command. */
  result(seq: number, code: number): void {
    if (seq !== this.asked || this.asked === 0) return;
    this.asked = 0;
    this.note = code === RESULT_OK ? "" : code === RESULT_RATE ? "too many pins at once: wait a moment" : code === RESULT_FAR ? "nothing there to pin" : code === RESULT_NOT_YOURS ? "not yours to remove" : "refused";
  }

  reset(): void {
    this.typing = false;
    this.note = "";
  }
}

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
    const removable = mayUnpin(pin, session.tribe.rank), room = inner - (removable ? 108 : 65) * u;
    const who = pin.mine ? "you" : pin.author;
    const words = [PIN_WORDS[pin.kind] ?? "?", pin.label, who, pinAge(session.serverTick, pin.at)].filter(Boolean).join("  ");
    f.add(rowKey(i, 1), K_PANEL, left, at + 14 * u, 4 * u, 17 * u, S_MARK_SELF).tint = PIN_TINT[pin.kind] ?? -1;
    const text = panelWords(f, rowKey(i, 0), left + 10 * u, at + 9 * u, room, fitText(words, room, S_LABEL));
    text.label = words + (pin.shared ? " · Tribe" : " · Only me");
    const end = x + w - pad;
    const send = panelButton(f, rowKey(i, 3), end - (removable ? 91 : 45) * u, at, 44 * u, 44 * u, "→");
    send.label = "Send your creatures in range here";
    if (removable) panelButton(f, rowKey(i, 2), end - 44 * u, at, 44 * u, 44 * u, "×").label = "Remove this pin";
  }
  return h;
}

/** A press on the panel's node `key`. True if it was one of the panel's. */
export function pressPins(key: number, session: ClientSession, p: PinChoice): boolean {
  const more = key >= PIN_LIST_BAND.from && key < PIN_LIST_BAND.from + PIN_LIST_BAND.count;
  if (!more && (key < KEY_PIN_PANEL || key >= KEY_PIN_PANEL + PIN_BAND.count)) return false;
  p.typing = key === KEY_PIN_LABEL;
  if (key >= KEY_PIN_KIND && key < KEY_PIN_KIND + PIN_WORDS.length) p.kind = key - KEY_PIN_KIND;
  else if (key === KEY_PIN_SHARE) p.shared = !p.shared;
  else if (key === KEY_PIN_PATROL) p.sent(orderPatrol(session, ORDER_ALL, goPins(session.pins, p.go), false));
  else {
    const row = more ? Math.floor((key - PIN_LIST_BAND.from) / 4) : key >= KEY_PIN_SEND ? key - KEY_PIN_SEND : key - KEY_PIN_REMOVE;
    const id = p.rows[row];
    if (id !== undefined && key === rowKey(row, 2)) p.sent(unpin(session, id));
    if (id !== undefined && key === rowKey(row, 3)) p.sent(orderMove(session, ORDER_ALL, id));
  }
  return true;
}
