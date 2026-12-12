// The shop's screen, as ArkShop's UI has it: what the shop sells, the kits, what it buys back, and the bank, under a head
// that stays in view with the balance, the tabs, a search and the chosen row. The rows come from the server while the
// screen is open (OWN_SHOP, server/shop/feed.ts) and scroll as the panel's own page. A double press, Enter or E buys,
// takes or sells the chosen row; the arrows move the choice, - and = the amount, 1 to 4 the tabs.

import { CMD_SHOP, OWN_SHOP } from "../../../shared/net/protocol.ts";
import { ROW_KIT, ROW_OFFER, ROW_SELL, SHOP_BANK, SHOP_BUY, SHOP_BUY_KIT, SHOP_HEAD, SHOP_KIT, SHOP_ROWS, SHOP_SAID, SHOP_SELL, SHOP_SOME, SHOP_UNWATCH, SHOP_WATCH, readShop, writeAsk, type ShopAsk, type ShopHead, type ShopRow } from "../../../shared/net/shop.ts";
import { pointsText } from "../../../shared/shop/rules.ts";
import { ownKinds } from "../readers.ts";
import type { ClientSession } from "../session.ts";
import { badge } from "./field-tray.ts";
import { K_INPUT, fitText, textWidth, type UiFrame } from "./nodes.ts";
import { finishPanel, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { RAIL_BAND } from "./rail-band.ts";
import type { ScreenCtx } from "./screen.ts";
import { KEY_SHOP_PANEL, SHOP_BANK_TAB, SHOP_BUYS, SHOP_KITS, SHOP_SELLS, ShopBase } from "./shop-base.ts";
import { S_INPUT, S_LABEL } from "./style.ts";

export { KEY_SHOP_PANEL };
const KEY = KEY_SHOP_PANEL;
export const KEY_SHOP_HEAD = KEY + 10, KEY_SHOP_TITLE = KEY + 11, KEY_SHOP_WALLET = KEY + 12, KEY_SHOP_NEXT = KEY + 13, KEY_SHOP_SAID = KEY + 14;
/** The four tabs, then the search. */
export const KEY_SHOP_TAB = KEY + 20, KEY_SHOP_SEARCH = KEY + 30;
/** A category's chip is this plus its place; "All" is the first. */
export const KEY_SHOP_CATEGORY = KEY + 100;
/** The chosen row: picture, name, price, contents, about, lock, less, amount, more, its action and a kit's second. */
export const KEY_SHOP_SHOW = KEY + 200;
export const KEY_SHOP_LESS = KEY_SHOP_SHOW + 6, KEY_SHOP_MORE = KEY_SHOP_SHOW + 8, KEY_SHOP_ACT = KEY_SHOP_SHOW + 9, KEY_SHOP_ACT2 = KEY_SHOP_SHOW + 10;
export const KEY_SHOP_BODY = KEY + 300, KEY_SHOP_EMPTY = KEY + 301;
/** The bank's words, its amount field, then deposit, withdraw, deposit all and withdraw all. */
export const KEY_SHOP_BANK = KEY + 400;
export const KEY_SHOP_BANK_FIELD = KEY_SHOP_BANK + 2, KEY_SHOP_DEPOSIT = KEY_SHOP_BANK + 3, KEY_SHOP_WITHDRAW = KEY_SHOP_BANK + 4, KEY_SHOP_DEPOSIT_ALL = KEY_SHOP_BANK + 5, KEY_SHOP_WITHDRAW_ALL = KEY_SHOP_BANK + 6;
/** A heading over a category's cards on the Buy tab. */
const KEY_SHOP_GROUP = KEY + 500;
/** A row's card, its picture, name and corner: four keys each. */
export const KEY_SHOP_CARD = KEY + 1000;
const TAB_NAMES = ["Buy", "Kits", "Sell", "Bank"] as const;
const SECTION_OF = [ROW_OFFER, ROW_KIT, ROW_SELL] as const;
/** Milliseconds between two presses of one card that make a double press. */
const TWICE_MS = 350;

/** A category's chip: its place among them, and where it sits in its line. */
interface Chip {
  name: string;
  value: string;
  n: number;
  x: number;
  w: number;
}

/** What the server last said of the shop to a session. */
export interface ShopFeed {
  head: ShopHead | null;
  rows: ShopRow[];
  /** The serial of the rows held, which later changes to single rows name. */
  serial: number;
  /** Rows of a serial still coming, page by page. */
  coming: { serial: number; rows: ShopRow[] } | null;
  said: string;
  saidOk: boolean;
}

const feeds = new WeakMap<ClientSession, ShopFeed>();

export function shopFeedOf(s: ClientSession): ShopFeed {
  let f = feeds.get(s);
  if (!f) feeds.set(s, (f = { head: null, rows: [], serial: -1, coming: null, said: "", saidOk: true }));
  return f;
}

ownKinds.add({
  kind: OWN_SHOP,
  read: (s, r) => {
    const m = readShop(r);
    if (!m) return;
    const f = shopFeedOf(s);
    if (m.form === SHOP_HEAD) f.head = m.head;
    else if (m.form === SHOP_SAID) [f.said, f.saidOk] = [m.text, m.done];
    else if (m.form === SHOP_ROWS) {
      if (m.page === 0 || f.coming?.serial !== m.serial) f.coming = { serial: m.serial, rows: [] };
      f.coming.rows.push(...m.rows);
      if (!m.last) return;
      [f.rows, f.serial] = [f.coming.rows, f.coming.serial];
      f.coming = null;
    } else if (m.form === SHOP_SOME && m.serial === f.serial) {
      for (const p of m.rows) if (p.at < f.rows.length) f.rows[p.at] = p.row;
    }
  },
});

const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
/** Whether two lines say the same thing: "50 metal ingots" and "50 metal ingot" do. */
const sameWords = (a: string, b: string): boolean => {
  const plain = (s: string): string => s.toLowerCase().replace(/s\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  return plain(a) === plain(b);
};

export class ShopScreen extends ShopBase {
  override build(f: UiFrame, c: ScreenCtx): void {
    const session = c.session;
    if (!session) return;
    if (this.watchedBy !== session) {
      this.watchedBy = session;
      this.lastPress.id = "";
      this.send(session, { op: SHOP_WATCH });
    }
    const feed = shopFeedOf(session);
    const head = feed.head;
    if (!head?.bankOn && this.tab === SHOP_BANK_TAB) this.tab = SHOP_SELLS;
    const touch = c.inputDevice === 2;
    const u = 1 / (f.unit || 1);
    const short = f.height * f.unit < 560;
    const usable = f.width - f.left - f.right;
    const edge = ((usable / u) < 640 ? 12 : Math.min(80, (usable / u) * 0.04)) * u;
    const w = Math.min(760 * u, usable - 2 * edge), x = f.left + (usable - w) / 2;
    const top = f.top + (RAIL_BAND + (short ? 6 : 12)) * u;
    const pad = (short ? 12 : 18) * u, gap = 6 * u, inner = w - 2 * pad, left = x + pad;
    const narrow = inner < 500 * u;
    const compact = !narrow && f.height - f.top - f.bottom < 380 * u;

    const rows = this.visible(feed.rows);
    if (!rows.some((r) => r.id === this.chosen)) {
      this.chosen = (rows.find((r) => !r.lock) ?? rows[0])?.id ?? "";
      this.amount = 1;
    }
    const row = rows.find((r) => r.id === this.chosen) ?? null;
    const categories = this.tab === SHOP_SELLS ? [...new Set(feed.rows.filter((r) => r.section === ROW_OFFER).map((r) => r.category))] : [];

    // The head's height: the title, the tabs and search, the categories, then the chosen row and the last answer.
    const titleH = (compact ? 22 : short ? 40 : 58) * u;
    const tabsY = top + titleH;
    const tabsH = (narrow && this.tab !== SHOP_BANK_TAB ? 94 : 44) * u;
    // A narrow or short screen has no room for them in the head: there they lead the cards and scroll with them.
    const chipsScroll = narrow || short;
    const chips = this.chipRows(categories, inner, u, chipsScroll ? 12 : 3);
    const chipsY = tabsY + tabsH + (chips.length && !chipsScroll ? 8 * u : 0);
    const chipsH = chipsScroll ? 0 : chips.length * 38 * u;
    const inset = (compact ? 4 : 10) * u;
    const showY = chipsY + chipsH + inset;
    const showH = this.tab === SHOP_BANK_TAB || !head?.open ? 0 : (narrow ? 150 : compact ? 48 : short ? 66 : 96) * u;
    const saidY = showY + showH;
    // Reserve the reply line so a sideways phone never moves a card under a finger.
    const saidH = compact ? 22 * u : feed.said ? 26 * u : 0;
    const headBottom = saidY + saidH + inset;

    // The body first among the nodes, so the head stands over it as it scrolls.
    const start = f.count;
    const body = panelField(f, KEY_SHOP_BODY, x, headBottom, w, 1);
    let cy = headBottom + (compact ? inset : 12 * u);
    this.shown = [];
    if (!head) {
      panelWords(f, KEY_SHOP_EMPTY, left, cy, inner, "Asking the server…", "muted");
      cy += 40 * u;
    } else if (!head.open) {
      panelWords(f, KEY_SHOP_EMPTY, left, cy, inner, fitText(head.name, inner, S_LABEL), "muted");
      cy += 40 * u;
    } else if (this.tab === SHOP_BANK_TAB) cy = this.bank(f, head, left, cy, inner, u, touch);
    else {
      if (chipsScroll && chips.length) cy = this.chipsAt(f, chips, left, cy, u) + 6 * u;
      cy = this.cards(f, rows, left, cy, inner, u, gap);
    }
    const bottom = cy + pad;
    body.h = bottom - body.y;
    finishPanel(f, "shop", "Shop", start, bottom, touch);
    f.panelPage!.head = headBottom;

    // The head, which does not scroll.
    const headStart = f.count;
    panelField(f, KEY_SHOP_HEAD, x, top, w, headBottom - top, true);
    const walletW = Math.min(inner * 0.5, 260 * u);
    const titleW = inner - walletW - gap, title = head?.open ? head.name : "Shop";
    panelWords(f, KEY_SHOP_TITLE, left, top + (compact ? 0 : short ? 4 : 10) * u, titleW, fitText(title, titleW, S_LABEL), compact ? "label" : "title");
    if (head?.open) {
      const money = `${pointsText(head.wallet)} ${head.currency}`;
      const wallet = panelWords(f, KEY_SHOP_WALLET, left + inner - walletW, top + (compact ? 0 : short ? 6 : 8) * u, walletW, fitText(money, walletW, S_LABEL));
      wallet.panelClass = "panel-label shop-wallet";
      wallet.label = `You have ${money}`;
      if (!short) {
        const next = [head.bankOn ? `${pointsText(head.bank)} in the bank` : "", head.nextIn > 0 ? `+${pointsText(head.reward)} in ${head.nextIn} min` : ""].filter(Boolean).join(" · ");
        if (next) panelWords(f, KEY_SHOP_NEXT, left + inner - walletW, top + 30 * u, walletW, fitText(next, walletW, S_LABEL), "muted");
      }
    }
    const tabs = head?.bankOn ? 4 : 3;
    const tabW = narrow ? (inner - (tabs - 1) * gap) / tabs : Math.min(96 * u, (inner * 0.5 - (tabs - 1) * gap) / tabs);
    for (let t = 0; t < tabs; t++) {
      const tx = left + t * (tabW + gap);
      const b = panelButton(f, KEY_SHOP_TAB + t, tx, tabsY, tabW, 44 * u, TAB_NAMES[t]!, true, t === this.tab);
      b.label = touch ? TAB_NAMES[t]! : `${TAB_NAMES[t]}: or press ${t + 1}`;
      if (c.inputDevice === 0) badge(f, KEY_SHOP_TAB + t, tx + tabW - 3 * u, tabsY + 3 * u, String(t + 1));
    }
    if (this.tab !== SHOP_BANK_TAB) {
      const sx = narrow ? left : left + tabs * (tabW + gap) + gap, sy = narrow ? tabsY + 50 * u : tabsY;
      const search = f.add(KEY_SHOP_SEARCH, K_INPUT, sx, sy, left + inner - sx, 44 * u, S_INPUT);
      search.panelClass = "panel-search";
      search.label = "Find in the shop";
      search.text = this.filter;
      search.interactive = true;
    }
    if (!chipsScroll) this.chipsAt(f, chips, left, chipsY, u);
    if (row && showH > 0) this.details(f, head!, row, left, showY, inner, u, narrow, short, touch);
    if (feed.said) {
      const said = panelWords(f, KEY_SHOP_SAID, left, saidY, inner, fitText(feed.said, inner, S_LABEL), "muted");
      if (!feed.saidOk) said.panelClass = "station-short panel-label";
      said.label = feed.said;
    }
    f.midPage = { id: "shop-head", label: "Shop", start: headStart, end: f.count, bottom: headBottom, clearance: 0, nonmodal: true };
  }

  /** The rows of the tab, the chosen category's, that the search finds. */
  visible(rows: readonly ShopRow[]): ShopRow[] {
    if (this.tab === SHOP_BANK_TAB) return [];
    const section = SECTION_OF[this.tab]!;
    const words = this.filter.toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((r) => r.section === section && (section !== ROW_OFFER || !this.category || r.category === this.category) && words.every((w) => `${r.label} ${r.category} ${r.contents} ${r.about}`.toLowerCase().includes(w)));
  }

  /** Draws the chips' lines from `y` down. Returns their foot. */
  private chipsAt(f: UiFrame, chips: readonly Chip[][], left: number, y: number, u: number): number {
    chips.forEach((line, i) => {
      for (const chip of line) {
        const b = panelButton(f, KEY_SHOP_CATEGORY + chip.n, left + chip.x, y + i * 38 * u, chip.w, 32 * u, chip.name, true, chip.value === this.category);
        b.panelClass += " shop-chip";
      }
    });
    return y + chips.length * 38 * u;
  }

  /** The categories' chips in up to `most` lines that fit `inner`: "All" first. */
  private chipRows(categories: readonly string[], inner: number, u: number, most: number): Chip[][] {
    if (categories.length < 2) return [];
    const lines: Chip[][] = [[]];
    let at = 0;
    ["", ...categories].forEach((value, n) => {
      const name = value || "All";
      const w = Math.min(inner, textWidth(name, S_LABEL) + 28 * u);
      if (at > 0 && at + w > inner) {
        lines.push([]);
        at = 0;
      }
      lines[lines.length - 1]!.push({ name, value, n, x: at, w });
      at += w + 6 * u;
    });
    return lines.slice(0, most);
  }

  /** The grid of cards, grouped by category on the Buy tab with no category chosen. Returns the foot. */
  private cards(f: UiFrame, rows: readonly ShopRow[], left: number, y: number, inner: number, u: number, gap: number): number {
    const cols = Math.max(2, Math.floor((inner + gap) / (118 * u + gap)));
    const tileW = (inner - (cols - 1) * gap) / cols, tileH = 112 * u;
    const grouped = this.tab === SHOP_SELLS && !this.category && !this.filter.trim();
    let group = "", col = 0, heads = 0;
    rows.forEach((r, i) => {
      if (grouped && (i === 0 || r.category !== group)) {
        if (col) y += tileH + gap;
        col = 0;
        group = r.category;
        panelWords(f, KEY_SHOP_GROUP + Math.min(499, heads++), left, y + 4 * u, inner, group, "muted");
        y += 30 * u;
      }
      const key = KEY_SHOP_CARD + i * 4, tx = left + col * (tileW + gap);
      const lit = r.id === this.chosen;
      const b = panelButton(f, key, tx, y, tileW, tileH, "", true, lit);
      b.panelClass = "panel-slot" + (lit ? " panel-selected" : "");
      b.label = `${upper(r.label)}: ${this.priceWords(r)}${r.lock ? ` · ${r.lock}` : ""}`;
      const dim = r.lock ? 0.45 : 1;
      b.alpha = dim;
      const size = Math.min(tileW - 20 * u, 54 * u);
      const art = this.picture(f, key + 1, tx + (tileW - size) / 2, y + 16 * u, size, r.picture);
      if (art) art.alpha = dim;
      panelWords(f, key + 2, tx + 5 * u, y + tileH - 26 * u, tileW - 10 * u, fitText(upper(r.label), tileW - 10 * u, S_LABEL)).alpha = dim;
      const corner = this.corner(r);
      if (corner) panelWords(f, key + 3, tx + 5 * u, y + 2 * u, tileW - 10 * u, fitText(corner, tileW - 10 * u, S_LABEL), "muted").alpha = dim;
      this.shown.push({ id: r.id, key, x: tx, y });
      if (++col === cols) {
        col = 0;
        y += tileH + gap;
      }
    });
    if (col) y += tileH + gap;
    if (!rows.length) {
      const none = this.filter.trim() ? "Nothing matches the search." : ["The shop sells nothing here.", "There are no kits on this server.", "The shop buys nothing."][this.tab]!;
      panelWords(f, KEY_SHOP_EMPTY, left, y, inner, none, "muted");
      y += 40 * u;
    }
    return y;
  }

  /** The chosen row's picture, name, price, contents and words, and its buttons. */
  private details(f: UiFrame, head: ShopHead, r: ShopRow, left: number, y: number, inner: number, u: number, narrow: boolean, short: boolean, touch: boolean): void {
    const art = (short ? 48 : 64) * u, bw = narrow ? inner : 220 * u;
    const tx = left + art + 12 * u, words = (narrow ? inner : inner - bw - 12 * u) - art - 12 * u;
    this.picture(f, KEY_SHOP_SHOW, left, y, art, r.picture);
    panelWords(f, KEY_SHOP_SHOW + 1, tx, y, words, fitText(upper(r.label), words, S_LABEL));
    panelWords(f, KEY_SHOP_SHOW + 2, tx, y + 22 * u, words, fitText([this.priceWords(r, head), r.note].filter(Boolean).join(" · "), words, S_LABEL), "muted");
    if (!short) {
      // Why not, or what it gives where its name does not say so already; then the catalogue's words.
      const gives = sameWords(r.contents, r.label) ? "" : r.contents;
      [r.lock || gives, r.about].filter(Boolean).forEach((line, i) => {
        const locked = i === 0 && r.lock !== "";
        const n = panelWords(f, locked ? KEY_SHOP_SHOW + 5 : KEY_SHOP_SHOW + 3 + i, tx, y + (44 + 22 * i) * u, words, fitText(line, words, S_LABEL), "muted");
        if (locked) n.panelClass = "station-short panel-label";
        n.label = line;
      });
    }
    // The buttons: beside the words on a wide screen, under them on a narrow one.
    const bx = narrow ? left : left + inner - bw, by = narrow ? y + (short ? 56 : 96) * u : y;
    const kit = r.section === ROW_KIT;
    const many = !kit && r.most > 1;
    let ax = bx, aw = bw;
    if (many) {
      const sw = 36 * u;
      panelButton(f, KEY_SHOP_LESS, bx, by, sw, 44 * u, "−", this.amount > 1).label = touch ? "One fewer" : "One fewer: or press -";
      const times = `×${this.amount}`;
      panelWords(f, KEY_SHOP_SHOW + 7, bx + sw + Math.max(0, (40 * u - textWidth(times, S_LABEL)) / 2), by + 11 * u, 40 * u, times).label = `${this.amount} at once`;
      panelButton(f, KEY_SHOP_MORE, bx + sw + 40 * u, by, sw, 44 * u, "+", this.amount < r.most).label = touch ? "One more" : "One more: or press =";
      ax = bx + 2 * sw + 46 * u;
      aw = bw - (ax - bx);
    }
    const n = Math.max(1, Math.min(this.amount, r.most || 1));
    const total = r.price * n;
    if (kit) {
      const half = r.price > 0 ? (bw - 6 * u) / 2 : bw;
      const take = panelButton(f, KEY_SHOP_ACT, bx, by, half, 44 * u, "Take", r.most > 0);
      take.label = touch ? "Take the kit: or tap it twice" : "Take the kit: or double-click it, or press E";
      if (r.price > 0) {
        const buy = panelButton(f, KEY_SHOP_ACT2, bx + half + 6 * u, by, half, 44 * u, `Buy a use · ${pointsText(r.price)}`, head.wallet + head.bank >= r.price && !/^It (is for|needs level)/.test(r.lock));
        buy.label = `Buy one more use for ${pointsText(r.price)} ${head.currency}`;
      }
      return;
    }
    const sell = r.section === ROW_SELL;
    const can = r.most > 0 && (sell || head.wallet + head.bank >= total);
    const act = panelButton(f, KEY_SHOP_ACT, ax, by, aw, 44 * u, `${sell ? "Sell" : "Buy"} · ${sell ? "+" : ""}${pointsText(total)}`, can);
    act.label = (sell ? "Sell" : "Buy") + (touch ? ": or tap it twice" : ": or double-click it, or press E");
  }

  /** The bank: what is in it and the wallet, an amount, and the four moves. Returns the foot. */
  private bank(f: UiFrame, head: ShopHead, left: number, y: number, inner: number, u: number, touch: boolean): number {
    panelWords(f, KEY_SHOP_BANK, left, y, inner, `Wallet ${pointsText(head.wallet)} · Bank ${pointsText(head.bank)} ${head.currency}`);
    panelWords(f, KEY_SHOP_BANK + 1, left, y + 26 * u, inner, "A death never takes what is in the bank. Buying spends the wallet first.", "muted");
    y += 62 * u;
    const field = f.add(KEY_SHOP_BANK_FIELD, K_INPUT, left, y, Math.min(inner, 220 * u), 44 * u, S_INPUT);
    field.panelClass = "panel-search";
    field.label = "Amount";
    field.text = this.bankAmount;
    field.interactive = true;
    y += 52 * u;
    const n = this.typed();
    const half = (Math.min(inner, 460 * u) - 6 * u) / 2;
    panelButton(f, KEY_SHOP_DEPOSIT, left, y, half, 44 * u, "Deposit", n > 0 && n <= head.wallet).label = touch ? "Deposit" : "Deposit: or press Enter in the field";
    panelButton(f, KEY_SHOP_WITHDRAW, left + half + 6 * u, y, half, 44 * u, "Withdraw", n > 0 && n <= head.bank);
    y += 50 * u;
    panelButton(f, KEY_SHOP_DEPOSIT_ALL, left, y, half, 44 * u, "Deposit all", head.wallet > 0);
    panelButton(f, KEY_SHOP_WITHDRAW_ALL, left + half + 6 * u, y, half, 44 * u, "Withdraw all", head.bank > 0);
    return y + 56 * u;
  }

  /** A row's price in words: what it costs, or for one the shop buys, what it pays. */
  private priceWords(r: ShopRow, head?: ShopHead): string {
    const unit = head ? ` ${head.currency}` : "";
    if (r.section === ROW_SELL) return `Pays ${pointsText(r.price)}${unit}`;
    if (r.section === ROW_KIT) return r.price > 0 ? `${pointsText(r.price)}${unit} a use` : "Free";
    return `${pointsText(r.price)}${unit}`;
  }

  /** A card's corner: a price, what the shop pays, or a kit's uses left. */
  private corner(r: ShopRow): string {
    if (r.section === ROW_SELL) return `+${pointsText(r.price)}`;
    if (r.section === ROW_KIT) return r.note.split(" · ")[0] ?? "";
    return pointsText(r.price);
  }

  /** The first picture there is among the contents `owners` names, which `|` parts. */
  private picture(f: UiFrame, key: number, x: number, y: number, size: number, owners: string) {
    if (!owners) return null;
    for (const owner of owners.split("|")) {
      const n = f.picture(key, x, y, size, size, S_LABEL, owner);
      if (n) return n;
    }
    return null;
  }

  private typed(): number {
    const n = Number(this.bankAmount.replaceAll(",", "").trim());
    return Number.isInteger(n) && n > 0 ? n : 0;
  }

  override close(c: ScreenCtx): void {
    if (this.watchedBy && this.watchedBy === c.session) this.send(c.session, { op: SHOP_UNWATCH });
    this.watchedBy = null;
    this.searching = this.typingBank = false;
    this.open = false;
  }

  reset(_why: string, c: ScreenCtx): void {
    // A session that lives on, as after a death, is told to stop the feed.
    if (this.watchedBy && this.watchedBy === c.session) this.send(c.session, { op: SHOP_UNWATCH });
    this.watchedBy = null;
    this.open = false;
  }

  keyboard(): boolean {
    return this.open && (this.searching || this.typingBank);
  }

  typing(): boolean {
    return this.keyboard();
  }

  /** Arrows, Enter and E, - and =, and 1 to 4; with a field typing, only the keys that leave it. */
  key(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    const session = c.session;
    if (!this.open || !session) return false;
    const enter = code === "Enter" || code === "NumpadEnter";
    if (this.searching || this.typingBank) {
      if (code !== "Escape" && !enter && code !== "ArrowDown") return false;
      if (down && this.typingBank && enter) this.moveBank(session, this.typed());
      if (down) {
        this.searching = this.typingBank = false;
        const key = this.step(0, 0);
        if (key >= 0 && code !== "Escape") c.focusTo(key);
      }
      return true;
    }
    const by = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[code];
    if (by) {
      if (!down) return true;
      const was = this.chosen, key = this.step(by[0], by[1]);
      if (by[1] < 0 && this.chosen === was && this.tab !== SHOP_BANK_TAB) {
        this.searching = true;
        c.focusTo(KEY_SHOP_SEARCH);
      } else if (key >= 0) c.focusTo(key);
      return true;
    }
    const digit = /^Digit([1-4])$/.exec(code);
    if (digit) {
      const t = Number(digit[1]) - 1;
      if (down && !repeat && (t < 3 || shopFeedOf(session).head?.bankOn)) this.choose(t);
      return true;
    }
    if (code === "Minus" || code === "Equal") {
      if (down) this.change(code === "Equal" ? 1 : -1, session);
      return true;
    }
    if (!enter && code !== "KeyE") return false;
    // E needs the mouse or the focus on a card or on the button; else it is the body's, to act with the screen open.
    const what = enter ? this.chosen : this.focused(c.focus);
    if (what === "") return false;
    if (down && !repeat) this.act(session, what);
    return true;
  }

  /** The row whose card has the focus, the chosen one where its button has, else "". */
  private focused(key: number): string {
    if (key === KEY_SHOP_ACT) return this.chosen;
    return this.shown.find((s) => key >= s.key && key < s.key + 4)?.id ?? "";
  }

  override pointer(kind: number, key: number, _x: number, _y: number, button: number, c: ScreenCtx): boolean {
    const session = c.session;
    if (kind !== 0 || button !== 0 || !session) return false;
    this.searching = key === KEY_SHOP_SEARCH;
    this.typingBank = key === KEY_SHOP_BANK_FIELD;
    if (this.searching || this.typingBank) {
      c.focusTo(key);
      return true;
    }
    if (key >= KEY_SHOP_TAB && key < KEY_SHOP_TAB + 4) this.choose(key - KEY_SHOP_TAB);
    else if (key >= KEY_SHOP_CATEGORY && key < KEY_SHOP_CATEGORY + 64) this.pickCategory(key - KEY_SHOP_CATEGORY, session);
    else if (key === KEY_SHOP_LESS || key === KEY_SHOP_MORE) this.change(key === KEY_SHOP_MORE ? 1 : -1, session);
    else if (key === KEY_SHOP_ACT) this.act(session, this.chosen);
    else if (key === KEY_SHOP_ACT2) this.send(session, { op: SHOP_BUY_KIT, id: this.chosen, n: 1 });
    else if (key === KEY_SHOP_DEPOSIT || key === KEY_SHOP_WITHDRAW) this.moveBank(session, key === KEY_SHOP_DEPOSIT ? this.typed() : -this.typed());
    else if (key === KEY_SHOP_DEPOSIT_ALL || key === KEY_SHOP_WITHDRAW_ALL) {
      const head = shopFeedOf(session).head;
      if (head) this.moveBank(session, key === KEY_SHOP_DEPOSIT_ALL ? head.wallet : -head.bank);
    } else {
      const card = this.shown.find((s) => s.key === key || s.key + 1 === key || s.key + 2 === key || s.key + 3 === key);
      if (!card) return false;
      const now = this.clock(), twice = this.lastPress.id === card.id && now >= this.lastPress.t && now - this.lastPress.t < TWICE_MS;
      this.lastPress = { id: twice ? "" : card.id, t: now };
      if (this.chosen !== card.id) this.amount = 1;
      this.chosen = card.id;
      if (twice) this.act(session, card.id);
    }
    return true;
  }

  text(key: number, value: string, _c: ScreenCtx): boolean {
    if (key === KEY_SHOP_SEARCH) this.filter = value;
    else if (key === KEY_SHOP_BANK_FIELD) this.bankAmount = value.replace(/[^0-9,]/g, "");
    else return false;
    return true;
  }

  override selectTab(tab: number): void {
    this.choose(tab);
  }

  /** Buys, takes or sells row `id` of the shown tab, `amount` at once. */
  act(session: ClientSession, id: string): void {
    const r = shopFeedOf(session).rows.find((x) => x.id === id && x.section === SECTION_OF[this.tab]);
    if (!r || this.tab === SHOP_BANK_TAB) return;
    const n = Math.max(1, Math.min(this.amount, r.most || 1));
    if (r.section === ROW_KIT) this.send(session, { op: SHOP_KIT, id });
    else this.send(session, { op: r.section === ROW_SELL ? SHOP_SELL : SHOP_BUY, id, n });
  }

  private moveBank(session: ClientSession, n: number): void {
    if (n !== 0) this.send(session, { op: SHOP_BANK, n });
  }

  private send(session: ClientSession, ask: ShopAsk): void {
    session.command(CMD_SHOP, (w) => writeAsk(w, ask));
  }

  private choose(tab: number): void {
    if (tab === this.tab) return;
    // The last answer was to a press on the tab left behind.
    if (this.watchedBy) shopFeedOf(this.watchedBy as ClientSession).said = "";
    this.tab = tab;
    this.lastPress.id = "";
    this.chosen = "";
    this.amount = 1;
    this.searching = this.typingBank = false;
  }

  private pickCategory(n: number, session: ClientSession): void {
    const categories = [...new Set(shopFeedOf(session).rows.filter((r) => r.section === ROW_OFFER).map((r) => r.category))];
    this.category = n === 0 ? "" : categories[n - 1] ?? "";
  }

  private change(by: number, session: ClientSession): void {
    const r = shopFeedOf(session).rows.find((x) => x.id === this.chosen && x.section === SECTION_OF[this.tab]);
    this.amount = Math.max(1, Math.min(r?.most || 1, this.amount + by));
  }

  /** The arrows over the cards: the next along, or the nearest in the row above or below. The key to focus, or -1. */
  private step(dx: number, dy: number): number {
    const all = this.shown;
    if (!all.length) return -1;
    const at = all.findIndex((s) => s.id === this.chosen);
    let next = at < 0 ? 0 : at;
    if (at >= 0 && dx) next = Math.max(0, Math.min(all.length - 1, at + dx));
    else if (at >= 0 && dy) {
      const here = all[at]!;
      let best = -1, bestRow = Infinity, bestX = Infinity;
      all.forEach((s, i) => {
        const row = (s.y - here.y) * dy;
        if (row <= 0.5) return;
        const d = Math.abs(s.x - here.x);
        if (row < bestRow - 0.5 || (Math.abs(row - bestRow) <= 0.5 && d < bestX)) [best, bestRow, bestX] = [i, row, d];
      });
      if (best >= 0) next = best;
    }
    if (all[next]!.id !== this.chosen) this.amount = 1;
    this.chosen = all[next]!.id;
    return all[next]!.key;
  }
}

export { SHOP_BUYS, SHOP_KITS, SHOP_SELLS };
