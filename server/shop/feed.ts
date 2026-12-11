// The shop's screen fed: a session that opens it watches (CMD_SHOP), and is sent the head and its rows (OWN_SHOP), then
// the rows that changed and no others, at most each second. Its presses come as CMD_SHOP ops and are answered in words. Nobody who has
// not opened the screen is sent anything.

import { TICK_RATE } from "../../shared/coords.ts";
import type { BitReader } from "../../shared/net/codec.ts";
import { CMD_SHOP, OWN_SHOP, RESULT_DENIED, RESULT_INVALID, RESULT_OK } from "../../shared/net/protocol.ts";
import { SHOP_BANK, SHOP_BUY, SHOP_BUY_KIT, SHOP_KIT, SHOP_PAGE_BYTES, SHOP_SELL, SHOP_UNWATCH, SHOP_WATCH, fitRow, pagesOf, readAsk, rowBytes, writeHead, writeRows, writeSaid, writeSome, type Placed, type ShopHead, type ShopRow } from "../../shared/net/shop.ts";
import type { Client, GameServer } from "../game.ts";
import type { Records } from "../records.ts";
import { idText } from "../survivor-ids.ts";
import type { Points } from "./points.ts";
import type { Answer, Shop } from "./shop.ts";

/** What a watcher was last sent, to send only what changed. */
interface Watch {
  head: string;
  /** The rows as the shop last gave them, or null where none were sent yet. */
  rows: ShopRow[] | null;
  serial: number;
  /** The tick it last asked to watch. */
  asked: number;
}

const sameRow = (a: ShopRow, b: ShopRow): boolean =>
  a.price === b.price && a.most === b.most && a.lock === b.lock && a.note === b.note && a.label === b.label && a.category === b.category &&
  a.about === b.about && a.picture === b.picture && a.contents === b.contents;

export class ShopFeed {
  private readonly watching = new Map<Client, Watch>();
  private readonly shop: Shop;
  private readonly points: Points;
  private readonly game: GameServer;
  private readonly records: Records;
  private failing = false;

  constructor(shop: Shop, points: Points, game: GameServer, records: Records) {
    [this.shop, this.points, this.game, this.records] = [shop, points, game, records];
    game.handle(CMD_SHOP, (c, r, seq) => this.command(c, r, seq));
  }

  /** How many sessions watch now. */
  get watchers(): number {
    return this.watching.size;
  }

  /** Each second, what changed for each watcher. */
  step(tick: number): void {
    if (tick % TICK_RATE !== 0 || this.watching.size === 0) return;
    for (const c of [...this.watching.keys()]) {
      if (!c.active || c.closed) this.watching.delete(c);
      else this.sendSafely(c);
    }
  }

  /** Sends, unless shop.sqlite cannot be read just now: the next second tries again. */
  private sendSafely(c: Client): void {
    try {
      this.send(c);
      this.failing = false;
    } catch (err) {
      // Said once, not each second, until it reads again.
      if (!this.failing) this.shop.say(`the shop's screen could not be fed: ${err instanceof Error ? err.message : String(err)}`);
      this.failing = true;
    }
  }

  private command(c: Client, r: BitReader, seq: number): number {
    const ask = readAsk(r);
    if (!ask) return RESULT_INVALID;
    const tick = this.game.world.tick;
    if (ask.op === SHOP_WATCH) {
      const old = this.watching.get(c);
      // Everything is sent again for a second ask only after a second, so asking over and over buys nothing.
      if (old && tick - old.asked < TICK_RATE) return RESULT_OK;
      this.watching.set(c, { head: "", rows: null, serial: old?.serial ?? 0, asked: tick });
      this.sendSafely(c);
      return RESULT_OK;
    }
    if (ask.op === SHOP_UNWATCH) {
      this.watching.delete(c);
      return RESULT_OK;
    }
    let a: Answer;
    try {
      if (ask.op === SHOP_BUY) a = this.shop.buy(c, ask.id, ask.n);
      else if (ask.op === SHOP_KIT) a = this.shop.kit(c, ask.id);
      else if (ask.op === SHOP_BUY_KIT) a = this.shop.buyKit(c, ask.id, ask.n);
      else if (ask.op === SHOP_SELL) a = this.shop.sell(c, ask.id, ask.n);
      else if (ask.op === SHOP_BANK) a = this.bank(c, ask.n);
      else return RESULT_INVALID;
    } catch (err) {
      // A file another map holds locked is no fault of the player's.
      this.shop.say(`the shop could not carry out a press: ${err instanceof Error ? err.message : String(err)}`);
      a = { ok: false, text: "The shop is busy. Try again in a moment." };
    }
    const w = this.game.beginOwn(OWN_SHOP);
    writeSaid(w, seq, a.ok, a.text);
    this.game.endOwn(c);
    if (this.watching.has(c)) this.sendSafely(c);
    return a.ok ? RESULT_OK : RESULT_DENIED;
  }

  /** Moves `n` into the bank, or out where below 0. */
  private bank(c: Client, n: number): Answer {
    const rec = this.records.byPid.get(c.pid);
    const id = rec ? idText(rec) : "";
    if (!this.points.enabled() || id === "" || n === 0) return { ok: false, text: "The bank is shut." };
    const held = n > 0 ? this.shop.held(c) : "";
    if (held) return { ok: false, text: held };
    const was = this.points.account(id);
    const text = this.points.bank(id, n);
    return { ok: this.points.account(id).wallet !== was.wallet, text };
  }

  /** The head and the rows, each where it changed since it was last sent. */
  private send(c: Client): void {
    const watch = this.watching.get(c);
    if (!watch) return;
    const { rows, why } = this.shop.view(c);
    const was = watch.rows;
    // The same things in the same places: only the rows that changed go. Else, or where half did, the whole set.
    const changed: number[] = [];
    let whole = !was || was.length !== rows.length;
    for (let i = 0; !whole && i < rows.length; i++) {
      if (rows[i]!.id !== was![i]!.id || rows[i]!.section !== was![i]!.section) whole = true;
      else if (!sameRow(rows[i]!, was![i]!)) changed.push(i);
    }
    const fresh = whole || changed.length * 2 > rows.length;
    watch.rows = rows;
    if (fresh) watch.serial++;
    const head = this.head(c, watch.serial, why);
    const headKey = JSON.stringify(head);
    if (headKey !== watch.head) {
      watch.head = headKey;
      writeHead(this.game.beginOwn(OWN_SHOP), head);
      this.game.endOwn(c);
    }
    if (fresh) {
      const pages = pagesOf(rows.map(fitRow));
      pages.forEach((page, i) => {
        writeRows(this.game.beginOwn(OWN_SHOP), watch.serial, i, i === pages.length - 1, page);
        this.game.endOwn(c);
      });
      return;
    }
    let page: Placed[] = [], bytes = 0;
    const flush = (): void => {
      if (page.length === 0) return;
      writeSome(this.game.beginOwn(OWN_SHOP), watch.serial, page);
      this.game.endOwn(c);
      [page, bytes] = [[], 0];
    };
    for (const at of changed) {
      const row = fitRow(rows[at]!), n = rowBytes(row);
      if (bytes + n > SHOP_PAGE_BYTES || page.length === 255) flush();
      page.push({ at, row });
      bytes += n;
    }
    flush();
  }

  private head(c: Client, serial: number, why: string): ShopHead {
    const rec = this.records.byPid.get(c.pid);
    const id = rec ? idText(rec) : "";
    const a = id ? this.points.account(id) : { wallet: 0, bank: 0 };
    const next = id ? this.points.nextIn(c) : -1;
    return {
      open: this.points.enabled() && why === "",
      name: why || this.shop.book().name,
      currency: this.points.currency(),
      wallet: a.wallet,
      bank: a.bank,
      bankOn: this.points.bankOn(),
      reward: id ? this.points.rewardOf(c) : 0,
      nextIn: next < 0 ? 0 : Math.max(1, Math.ceil(next)),
      serial,
    };
  }
}
