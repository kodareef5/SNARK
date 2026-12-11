// The shop's screen on the wire (server/shop/feed.ts, client/core/shop.ts): what CMD_SHOP asks and OWN_SHOP answers.
//
// CMD_SHOP starts with an op, 3 bits. WATCH and UNWATCH: nothing more. BUY, BUY_KIT and SELL: an id string and an amount
// varint. KIT: an id string. BANK: an amount svarint, put in the bank where above 0 and taken out where below.
//
// OWN_SHOP starts with a form, 2 bits. HEAD: open 1 bit, then the shop's name, the currency's name, wallet varint, bank
// varint, bank on 1 bit, the reward varint and the minutes to it varint (0 for none), and the rows' serial varint. ROWS, a
// page of rows: the serial varint, page u8, last 1 bit, count u8, then each row. SAID: the command's seq varint, done 1
// bit, and its words string. SOME, rows that changed in the set of a serial: the serial varint, count u8, then for each
// its place in the set as a varint and the row.
// A row: its section 2 bits (ROW_), id, label, category, about, picture, contents strings, price varint, the most at once
// varint, the lock string ("" where it may be had) and the note string.

import { fitBytes, utf8Length, type BitReader, type BitWriter } from "./codec.ts";

export const SHOP_WATCH = 0, SHOP_UNWATCH = 1, SHOP_BUY = 2, SHOP_KIT = 3, SHOP_BUY_KIT = 4, SHOP_SELL = 5, SHOP_BANK = 6;
export const SHOP_HEAD = 0, SHOP_ROWS = 1, SHOP_SAID = 2, SHOP_SOME = 3;
/** What a row is: something sold, a kit, or something the shop buys. */
export const ROW_OFFER = 0, ROW_KIT = 1, ROW_SELL = 2;

/** Bytes of each string a row carries, and of an answer. */
export const SHOP_BYTES = { id: 40, label: 80, category: 40, about: 240, picture: 80, contents: 240, lock: 120, note: 80, name: 60, said: 400 } as const;
/** Bytes of a page of rows before its message is full: a message is 4,096 at most. */
export const SHOP_PAGE_BYTES = 3600;
/** A row's numbers and section at their widest, with its place in the set. */
const ROW_FIXED = 15;

export interface ShopHead {
  open: boolean;
  name: string;
  currency: string;
  wallet: number;
  bank: number;
  bankOn: boolean;
  reward: number;
  /** Minutes to the next reward; 0 where none comes. */
  nextIn: number;
  serial: number;
}

export interface ShopRow {
  section: number;
  id: string;
  label: string;
  category: string;
  about: string;
  /** Content ids parted by `|`: the first that has a picture stands for the row. "" for none. */
  picture: string;
  /** What it gives, or for a row the shop buys, what it takes. */
  contents: string;
  /** For this survivor, after its groups' discount. */
  price: number;
  /** The most that may be had at once: 0 where none may. */
  most: number;
  /** Why it may not be had now, or "". */
  lock: string;
  /** Uses left, a day's limit, or what is carried. */
  note: string;
}

export type ShopMessage =
  | { form: typeof SHOP_HEAD; head: ShopHead }
  | { form: typeof SHOP_ROWS; serial: number; page: number; last: boolean; rows: ShopRow[] }
  | { form: typeof SHOP_SAID; seq: number; done: boolean; text: string }
  | { form: typeof SHOP_SOME; serial: number; rows: Placed[] };

/** A row and its place in the set last sent whole. */
export interface Placed {
  at: number;
  row: ShopRow;
}

export type ShopAsk =
  | { op: typeof SHOP_WATCH | typeof SHOP_UNWATCH }
  | { op: typeof SHOP_BUY | typeof SHOP_BUY_KIT | typeof SHOP_SELL; id: string; n: number }
  | { op: typeof SHOP_KIT; id: string }
  | { op: typeof SHOP_BANK; n: number };

export function writeAsk(w: BitWriter, a: ShopAsk): void {
  w.bits(a.op, 3);
  if (a.op === SHOP_BANK) w.svarint(a.n);
  else if ("id" in a) {
    w.string(fitBytes(a.id, SHOP_BYTES.id));
    if ("n" in a) w.varint(a.n);
  }
}

/** Null where the message is cut short or names no op. */
export function readAsk(r: BitReader): ShopAsk | null {
  const op = r.bits(3);
  let a: ShopAsk | null;
  if (op === SHOP_WATCH || op === SHOP_UNWATCH) a = { op };
  else if (op === SHOP_BANK) a = { op, n: r.svarint() };
  else if (op === SHOP_KIT) a = { op, id: r.string(SHOP_BYTES.id) };
  else if (op === SHOP_BUY || op === SHOP_BUY_KIT || op === SHOP_SELL) a = { op, id: r.string(SHOP_BYTES.id), n: r.varint() };
  else a = null;
  return r.overflow ? null : a;
}

export function writeHead(w: BitWriter, h: ShopHead): void {
  w.bits(SHOP_HEAD, 2);
  w.bool(h.open);
  w.string(fitBytes(h.name, SHOP_BYTES.name));
  w.string(fitBytes(h.currency, SHOP_BYTES.name));
  w.varint(h.wallet);
  w.varint(h.bank);
  w.bool(h.bankOn);
  w.varint(h.reward);
  w.varint(h.nextIn);
  w.varint(h.serial);
}

/** A row with each string cut to its bytes, as it will be sent. */
export function fitRow(row: ShopRow): ShopRow {
  const b = SHOP_BYTES;
  return {
    ...row,
    id: fitBytes(row.id, b.id), label: fitBytes(row.label, b.label), category: fitBytes(row.category, b.category), about: fitBytes(row.about, b.about),
    picture: fitBytes(row.picture, b.picture), contents: fitBytes(row.contents, b.contents), lock: fitBytes(row.lock, b.lock), note: fitBytes(row.note, b.note),
  };
}

/** The bytes a fitted row takes at most. */
export function rowBytes(row: ShopRow): number {
  return ROW_FIXED + 8 + [row.id, row.label, row.category, row.about, row.picture, row.contents, row.lock, row.note].reduce((n, s) => n + utf8Length(s), 0);
}

/** Fitted rows in pages, each within SHOP_PAGE_BYTES and 255 rows; one empty page where there are none. */
export function pagesOf(rows: readonly ShopRow[]): ShopRow[][] {
  const pages: ShopRow[][] = [[]];
  let bytes = 0;
  for (const row of rows) {
    const n = rowBytes(row);
    const page = pages[pages.length - 1]!;
    if (page.length > 0 && (bytes + n > SHOP_PAGE_BYTES || page.length === 255)) {
      pages.push([row]);
      bytes = n;
    } else {
      page.push(row);
      bytes += n;
    }
  }
  return pages;
}

function writeRow(w: BitWriter, r: ShopRow): void {
  w.bits(r.section, 2);
  for (const s of [r.id, r.label, r.category, r.about, r.picture, r.contents]) w.string(s);
  w.varint(r.price);
  w.varint(r.most);
  w.string(r.lock);
  w.string(r.note);
}

function readRow(r: BitReader): ShopRow {
  const b = SHOP_BYTES;
  const section = r.bits(2);
  const [id, label, category, about, picture, contents] = [r.string(b.id), r.string(b.label), r.string(b.category), r.string(b.about), r.string(b.picture), r.string(b.contents)];
  const price = r.varint(), most = r.varint(), lock = r.string(b.lock), note = r.string(b.note);
  return { section, id, label, category, about, picture, contents, price, most, lock, note };
}

export function writeRows(w: BitWriter, serial: number, page: number, last: boolean, rows: readonly ShopRow[]): void {
  w.bits(SHOP_ROWS, 2);
  w.varint(serial);
  w.u8(page);
  w.bool(last);
  w.u8(rows.length);
  for (const r of rows) writeRow(w, r);
}

/** Fitted rows that changed, each with its place; up to 255, within SHOP_PAGE_BYTES by rowBytes. */
export function writeSome(w: BitWriter, serial: number, rows: readonly Placed[]): void {
  w.bits(SHOP_SOME, 2);
  w.varint(serial);
  w.u8(rows.length);
  for (const p of rows) {
    w.varint(p.at);
    writeRow(w, p.row);
  }
}

export function writeSaid(w: BitWriter, seq: number, done: boolean, text: string): void {
  w.bits(SHOP_SAID, 2);
  w.varint(seq);
  w.bool(done);
  w.string(fitBytes(text, SHOP_BYTES.said));
}

/** Null where the message is cut short. */
export function readShop(r: BitReader): ShopMessage | null {
  const form = r.bits(2);
  const b = SHOP_BYTES;
  let m: ShopMessage | null = null;
  if (form === SHOP_HEAD) {
    const open = r.bool(), name = r.string(b.name), currency = r.string(b.name);
    const wallet = r.varint(), bank = r.varint(), bankOn = r.bool(), reward = r.varint(), nextIn = r.varint(), serial = r.varint();
    m = { form, head: { open, name, currency, wallet, bank, bankOn, reward, nextIn, serial } };
  } else if (form === SHOP_ROWS) {
    const serial = r.varint(), page = r.u8(), last = r.bool(), count = r.u8();
    const rows: ShopRow[] = [];
    for (let i = 0; i < count && !r.overflow; i++) rows.push(readRow(r));
    m = { form, serial, page, last, rows };
  } else if (form === SHOP_SOME) {
    const serial = r.varint(), count = r.u8();
    const rows: Placed[] = [];
    for (let i = 0; i < count && !r.overflow; i++) rows.push({ at: r.varint(), row: readRow(r) });
    m = { form, serial, rows };
  } else if (form === SHOP_SAID) {
    m = { form, seq: r.varint(), done: r.bool(), text: r.string(b.said) };
  }
  return r.overflow ? null : m;
}
