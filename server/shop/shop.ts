// ArkShop's shop over a survivor's points: kits by group, offers to buy, things the shop buys back, and ranks earned by
// hours played. What is given is handed over as a loadout is; what could not be is paid back. The catalogue is a
// document in shop.sqlite, shared by every map of a cluster; until an admin saves one, content/shop.ts stands.

import { builtinShop } from "../../content/shop.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import type { Applied } from "../loadout/apply.ts";
import { isTame, type Entry, type Loadout } from "../../shared/loadout/book.ts";
import { loadoutCatalog, type LoadoutCatalog } from "../../shared/loadout/catalog.ts";
import { RANK_OPEN } from "../../shared/ranks.ts";
import { TEXT_NOTICE } from "../../shared/net/protocol.ts";
import { barred, dayOf, discountFor, priceAt, priceFor, shopErrors, SHOP_MOST, type Kit, type Offer, type ShopBook } from "../../shared/shop/book.ts";
import { ROW_KIT, ROW_OFFER, ROW_SELL, type ShopRow } from "../../shared/net/shop.ts";
import { forSale } from "../../shared/shop/rest.ts";
import { parseAmounts, pointsText } from "../../shared/shop/rules.ts";
import type { Fought } from "../fought.ts";
import type { Client, GameServer } from "../game.ts";
import type { Items } from "../items.ts";
import type { Group } from "../../shared/permissions/model.ts";
import type { Progression } from "../progression.ts";
import type { EntityRecord, Records } from "../records.ts";
import type { Rules } from "../settings/rules.ts";
import { idText } from "../survivor-ids.ts";
import type { ServerWorld } from "../world.ts";
import type { Points } from "./points.ts";
import type { TradeReceipts } from "./receipts.ts";
import type { ShopStore } from "./store.ts";

/** Minutes after a survivor is made or rises in which a kit for the spawn may be taken. */
export const SPAWN_MINUTES = 10;
const MINUTE = 60 * TICK_RATE;
/** The most offers the shop command lists at once. */
const LISTED_MOST = 24;

/** Minutes in words: "45 min", "3 h", "2 days". */
export function minutesText(m: number): string {
  if (m < 120) return `${m} min`;
  if (m < 2880) return `${Math.round(m / 60)} h`;
  return `${Math.round(m / 1440)} days`;
}

export interface ShopContext {
  readonly store: ShopStore;
  readonly receipts: TradeReceipts | null;
  readonly points: Points;
  readonly rules: Rules;
  readonly world: ServerWorld;
  readonly records: Records;
  readonly items: Items;
  readonly game: GameServer;
  readonly progression: Progression;
  readonly fought: Fought;
  /** The names of a session's permission groups, Default among them. */
  groupsOf(c: Client): readonly string[];
  levelOf(rec: EntityRecord): number;
  /** Hands items and tames over as a loadout, and the body shows them. */
  give(rec: EntityRecord, loadout: Loadout): Applied;
  /** Runs a console line for the session with an admin's rights, and answers what it printed. */
  run(c: Client, line: string): string;
  group(name: string): Group | undefined;
  /** Puts a survivor in a group, for `hours` or for good; why not, or "". */
  join(id: string, group: string, hours: number): string;
  say(line: string): void;
}

/** What the shop said to an action, and whether it was done. */
export interface Answer {
  readonly ok: boolean;
  readonly text: string;
}
const no = (text: string): Answer => ({ ok: false, text });
const yes = (text: string): Answer => ({ ok: true, text });

/** An offer for sale with what the screen shows of it, which is the same for every survivor. */
interface Listed {
  readonly offer: Offer;
  readonly picture: string;
  readonly contents: string;
}

/** A survivor about to deal with the shop. */
interface Buyer {
  readonly c: Client;
  readonly rec: EntityRecord;
  readonly id: string;
  readonly groups: readonly string[];
  readonly level: number;
}

export class Shop {
  private readonly ctx: ShopContext;
  private cached: ShopBook | null = null;
  private cachedAt = -1;
  /** The book's offers and those its rest makes, in the order shown; and each by id. */
  private listed: Listed[] = [];
  private readonly byId = new Map<string, Offer>();
  private catalog: LoadoutCatalog | null = null;
  /** The tick the file was last asked for the catalogue's revision. */
  private askedAt = -1;
  /** The tick each survivor was last made or rose, by pid. */
  private readonly rose = new Map<number, number>();
  /** Ranks by play that cannot be given, said once each. */
  private readonly toldRank = new Set<string>();

  constructor(ctx: ShopContext) {
    this.ctx = ctx;
  }

  /** The catalogue in force: the one saved, or the built-in one. A saved one that no longer checks out is left for the built-in. */
  book(): ShopBook {
    const tick = this.ctx.world.tick;
    if (this.cached && tick === this.askedAt) return this.cached;
    const revision = this.ctx.store.bookRevision();
    this.askedAt = tick;
    if (this.cached && revision === this.cachedAt) return this.cached;
    let book = builtinShop();
    const saved = revision > 0 ? this.ctx.store.bookText() : null;
    if (saved) {
      try {
        const read = JSON.parse(saved.body) as ShopBook;
        const errors = shopErrors(read, this.ctx.world.reg);
        if (errors.length === 0) book = { ...read, revision: saved.revision };
        else this.ctx.say(`the shop's catalogue ${saved.revision} has faults, so the built-in one stands: ${errors[0]!.path} ${errors[0]!.message}`);
      } catch {
        this.ctx.say(`the shop's catalogue ${saved.revision} is not JSON, so the built-in one stands`);
      }
    }
    this.cached = book;
    this.cachedAt = revision;
    this.catalog ??= loadoutCatalog(this.ctx.world.reg);
    this.listed = forSale(book, this.catalog).map((offer) => ({ offer, picture: this.pictureOf(offer, book), contents: this.contentsOf(offer, book) }));
    this.byId.clear();
    for (const l of this.listed) this.byId.set(l.offer.id, l.offer);
    return book;
  }

  /** Everything for sale: the catalogue's offers and what its rest makes of the game's items and creatures. */
  offers(): readonly Offer[] {
    this.book();
    return this.listed.map((l) => l.offer);
  }

  /** Saves a catalogue over revision `expected`. The faults that stopped it, a conflict, or "". */
  saveBook(book: ShopBook, expected: number): string {
    const errors = shopErrors(book, this.ctx.world.reg);
    if (errors.length > 0) return errors.map((e) => `${e.path}: ${e.message}`).join("; ");
    const body = JSON.stringify({ ...book, revision: expected + 1 });
    if (body.length > SHOP_MOST.bytes) return `the catalogue is over ${SHOP_MOST.bytes / 1024} KB`;
    this.askedAt = -1;
    return this.ctx.store.saveBook(body, expected, expected + 1) ? "" : "another admin saved the catalogue meanwhile";
  }

  /** A line for the server's log. */
  say(line: string): void {
    this.ctx.say(line);
  }

  /** A survivor was made or rose: a kit for the spawn may be taken for SPAWN_MINUTES. */
  spawned(pid: number): void {
    this.rose.set(pid, this.ctx.world.tick);
  }

  /** The price a session's survivor pays for a thing. */
  priceOf(c: Client, price: number): number {
    return priceFor(price, this.ctx.groupsOf(c), this.book().discounts);
  }

  /** Buys `n` of an offer. The words to answer with. */
  buy(c: Client, offerId: string, n: number): Answer {
    const b = this.buyer(c);
    if (typeof b === "string") return no(b);
    this.book();
    const o = this.byId.get(offerId.toLowerCase());
    if (!o) return no(`There is nothing called "${offerId}" in the shop. Type shop to see what is.`);
    if (!(Number.isInteger(n) && n >= 1 && n <= SHOP_MOST.amount)) return no(`Buy from 1 to ${SHOP_MOST.amount} at once.`);
    const why = barred(o, b.groups, b.level) || this.cannot(b, o, n);
    if (why) return no(`You cannot buy ${o.label}. ${why}`);
    const day = dayOf(this.ctx.store.now());
    if (o.dayLimit > 0 && this.ctx.store.boughtOn(b.id, o.id, day) + n > o.dayLimit) return no(`You may buy ${o.label} ${o.dayLimit} ${o.dayLimit === 1 ? "time" : "times"} a day.`);
    const price = this.priceOf(c, o.price) * n;
    const { store, points } = this.ctx;
    const receipts = o.kind === "items" || o.kind === "xp" || o.kind === "engram" ? this.ctx.receipts : null;
    const reason = `bought ${o.id}${n > 1 ? ` x${n}` : ""}`;
    const paid = store.transaction(() => {
      const was = store.account(b.id);
      const a = store.spend(b.id, price, points.bankOn(), reason, "");
      if (!a) return null;
      if (o.dayLimit > 0) store.addBought(b.id, o.id, day, n);
      if (o.kind === "kit") store.addKitUses(b.id, o.kit!, n);
      const wallet = a.wallet - was.wallet, bank = a.bank - was.bank;
      const seq = receipts?.issue(b.id, wallet, bank, o.id, day, o.dayLimit > 0 ? n : 0) ?? 0;
      return { a, wallet, bank, seq };
    });
    if (!paid) return no(`${o.label} costs ${points.amount(price)}. ${points.words(points.account(b.id))}`);
    // A command can change the balance again, so it must see the payment first.
    const report = () => points.after(b.id, paid.a, reason, -price);
    if (!receipts) report();
    const given = o.kind === "kit" ? "" : this.hand(b, o, n);
    if (given !== null) receipts?.mark(paid.seq);
    if (receipts) report();
    if (given === null) {
      store.transaction(() => {
        receipts?.drop(paid.seq);
        points.back(b.id, -paid.wallet, -paid.bank, `refund ${o.id}`);
        if (o.dayLimit > 0) store.addBought(b.id, o.id, day, -n);
      });
      return no(`${o.label} could not be given, so you were paid back.`);
    }
    const left = this.ctx.points.account(b.id);
    return yes(`You bought ${n > 1 ? `${n} x ` : ""}${o.label} for ${this.ctx.points.amount(price)}.${given ? ` ${given}` : ""} ${this.ctx.points.words(left)}`);
  }

  /** Takes a use of a kit. The words to answer with. */
  kit(c: Client, kitId: string): Answer {
    const b = this.buyer(c);
    if (typeof b === "string") return no(b);
    const k = this.book().kits.find((x) => x.id === kitId.toLowerCase());
    if (!k) return no(`There is no kit called "${kitId}". Type kit to see yours.`);
    const why = barred(k, b.groups, b.level) || this.spawnOnly(b, k) || this.roomFor(b, k.entries, 1);
    if (why) return no(`You cannot take the ${k.label} kit. ${why}`);
    const last = this.ctx.store.kitUse(b.id, k.id).last;
    const refused = this.ctx.store.takeKit(b.id, k.id, k.uses, k.cooldownMinutes * 60_000);
    if (refused) return no(`You cannot take the ${k.label} kit. ${refused}`);
    const given = this.handEntries(b, k.entries, k.commands, 1);
    if (given === null) {
      this.ctx.store.untakeKit(b.id, k.id, last);
      return no(`The ${k.label} kit could not be given, so its use is kept.`);
    }
    return yes(`You took the ${k.label} kit. ${this.usesLeft(b.id, k)} left.${given ? ` ${given}` : ""}`);
  }

  /** Buys `n` more uses of a kit. The words to answer with. */
  buyKit(c: Client, kitId: string, n: number): Answer {
    const b = this.buyer(c);
    if (typeof b === "string") return no(b);
    const k = this.book().kits.find((x) => x.id === kitId.toLowerCase());
    if (!k) return no(`There is no kit called "${kitId}". Type kit to see yours.`);
    if (k.price <= 0) return no(`The ${k.label} kit is not for sale.`);
    if (!(Number.isInteger(n) && n >= 1 && n <= SHOP_MOST.amount)) return no(`Buy from 1 to ${SHOP_MOST.amount} at once.`);
    const why = barred(k, b.groups, b.level);
    if (why) return no(`You cannot buy the ${k.label} kit. ${why}`);
    const price = this.priceOf(c, k.price) * n;
    const paid = this.ctx.store.transaction(() => {
      const a = this.ctx.points.spend(b.id, price, `bought kit ${k.id}${n > 1 ? ` x${n}` : ""}`);
      if (a) this.ctx.store.addKitUses(b.id, k.id, n);
      return a;
    });
    if (!paid) return no(`${n} of the ${k.label} kit ${n === 1 ? "costs" : "cost"} ${this.ctx.points.amount(price)}. ${this.ctx.points.words(this.ctx.points.account(b.id))}`);
    return yes(`You bought ${n} ${n === 1 ? "use" : "uses"} of the ${k.label} kit: ${this.usesLeft(b.id, k)} left. Type kit ${k.id} to take one.`);
  }

  /** Sells `n` lots of something to the shop. The words to answer with. */
  sell(c: Client, sellId: string, n: number): Answer {
    const b = this.buyer(c);
    if (typeof b === "string") return no(b);
    const s = this.book().sell.find((x) => x.id === sellId.toLowerCase());
    if (!s) return no(`The shop does not buy "${sellId}". Type shopsell to see what it buys.`);
    if (!(Number.isInteger(n) && n >= 1 && n <= SHOP_MOST.amount)) return no(`Sell from 1 to ${SHOP_MOST.amount} lots at once.`);
    const item = this.ctx.world.reg.index.get(s.item);
    if (item === undefined) return no("The shop cannot buy that here.");
    const have = this.ctx.items.inv(b.rec).total(item);
    const lots = Math.min(n, Math.floor(have / s.count));
    if (lots < 1) return no(`You need ${s.count} ${this.label(s.item)} to sell one lot; you carry ${have}.`);
    const reason = `sold ${s.id}${lots > 1 ? ` x${lots}` : ""}`;
    const { store, points, receipts } = this.ctx;
    const amount = s.price * lots;
    const paid = store.transaction(() => {
      const got = store.change(b.id, amount, 0, reason, "");
      return got ? { got, seq: receipts?.issue(b.id, amount, 0) ?? 0 } : null;
    });
    if (!paid) return no("Your wallet is full.");
    const { got, seq } = paid;
    const taken = this.ctx.items.burnItem(b.rec, item, s.count * lots);
    if (taken) receipts?.mark(seq);
    points.after(b.id, got, reason, amount);
    if (!taken) {
      store.transaction(() => {
        receipts?.drop(seq);
        points.give(b.id, -amount, `undone: ${reason}`, "");
      });
      return no("Those could not be taken from you.");
    }
    return yes(`You sold ${s.count * lots} ${this.label(s.item)} for ${points.amount(amount)}. ${points.words(got)}`);
  }

  /** Uses a survivor has left of a kit. */
  usesLeft(id: string, k: Kit): number {
    const u = this.ctx.store.kitUse(id, k.id);
    return Math.max(0, k.uses + u.bought - u.used);
  }

  /** The offers, as lines for the console: by category, with what each costs this survivor and why it may not. */
  listing(c: Client, find = ""): string {
    const b = this.buyer(c);
    if (typeof b === "string") return b;
    const words = find.toLowerCase().split(/\s+/).filter(Boolean);
    const offers = this.offers().filter((o) => words.every((w) => `${o.id} ${o.label} ${o.category} ${o.about}`.toLowerCase().includes(w)));
    if (offers.length === 0) return find ? `Nothing in the shop matches "${find}".` : "The shop has nothing for sale.";
    const lines = [`${this.book().name}. ${this.ctx.points.words(this.ctx.points.account(b.id))} Type buy <id> [amount].`];
    if (offers.length > LISTED_MOST && words.length === 0) {
      // Too many for the chat: the headings, and how to see under one.
      const counts = new Map<string, number>();
      for (const o of offers) counts.set(o.category || "Other", (counts.get(o.category || "Other") ?? 0) + 1);
      lines.push(`${offers.length} things are for sale: ${[...counts].map(([name, n]) => `${name} ${n}`).join(", ")}.`, "Type shop and a word to list what matches, as shop metal.");
      return lines.join("\n");
    }
    let category = "";
    for (const o of offers.slice(0, LISTED_MOST)) {
      if (o.category !== category) lines.push(`${(category = o.category) || "Other"}:`);
      const why = barred(o, b.groups, b.level);
      lines.push(`  ${o.id}  ${o.label}  ${this.ctx.points.amount(this.priceOf(c, o.price))}${why ? `  (${why.replace(/\.$/, "")})` : ""}`);
    }
    if (offers.length > LISTED_MOST) lines.push(`and ${offers.length - LISTED_MOST} more: add a word to narrow it.`);
    return lines.join("\n");
  }

  /** The kits, as lines: uses left, price of another and why one may not be taken. */
  kits(c: Client): string {
    const b = this.buyer(c);
    if (typeof b === "string") return b;
    const kits = this.book().kits;
    if (kits.length === 0) return "There are no kits on this server.";
    const lines = ["Your kits. Type kit <id> to take one, buykit <id> [amount] to buy more uses."];
    for (const k of kits) {
      const why = barred(k, b.groups, b.level);
      const price = k.price > 0 ? `, ${this.ctx.points.amount(this.priceOf(c, k.price))} a use` : "";
      lines.push(`  ${k.id}  ${k.label}: ${this.usesLeft(b.id, k)} left${price}${why ? `  (${why.replace(/\.$/, "")})` : ""}`);
    }
    return lines.join("\n");
  }

  /** What the shop buys, as lines. */
  buys(): string {
    const sell = this.book().sell;
    if (sell.length === 0) return "The shop buys nothing.";
    return ["The shop buys. Type sell <id> [lots]."].concat(sell.map((s) => `  ${s.id}  ${s.count} ${this.label(s.item)}: ${this.ctx.points.amount(s.price)}`)).join("\n");
  }

  /**
   * Every row of the catalogue as this survivor sees it: its price after discount, how many it may have at once, and why
   * not. No rows where there is no shop or no living survivor, with the reason. A fight or a knock-out locks each row
   * and leaves the catalogue to be read.
   */
  view(c: Client): { rows: ShopRow[]; why: string } {
    const b = this.buyer(c, false);
    if (typeof b === "string") return { rows: [], why: b };
    const book = this.book(), store = this.ctx.store, reg = this.ctx.world.reg;
    const rows: ShopRow[] = [];
    const held = this.held(c);
    const off = discountFor(b.groups, book.discounts);
    const day = dayOf(store.now());
    const free = this.freeSlots(b);
    for (const { offer: o, picture, contents } of this.listed) {
      const bought = o.dayLimit > 0 ? store.boughtOn(b.id, o.id, day) : 0;
      const left = o.dayLimit > 0 ? Math.max(0, o.dayLimit - bought) : SHOP_MOST.amount;
      const lock = held || barred(o, b.groups, b.level) || this.cannot(b, o, 1, free) || (left === 0 ? `You bought ${o.dayLimit} today.` : "");
      const once = o.kind === "engram" || (o.kind === "group" && o.hours === 0);
      rows.push({
        section: ROW_OFFER, id: o.id, label: o.label, category: o.category || "Other", about: o.about, picture,
        contents, price: priceAt(o.price, off), most: lock ? 0 : once ? 1 : left,
        lock, note: o.dayLimit > 0 ? `${left} of ${o.dayLimit} left today` : "",
      });
    }
    const uses = store.kitUses(b.id), now = store.now();
    for (const k of book.kits) {
      const u = uses.get(k.id) ?? { bought: 0, used: 0, last: 0 };
      const left = Math.max(0, k.uses + u.bought - u.used);
      const wait = k.cooldownMinutes > 0 && u.last > 0 ? Math.ceil((k.cooldownMinutes * 60_000 - (now - u.last)) / 60_000) : 0;
      const lock = held || barred(k, b.groups, b.level) || this.spawnOnly(b, k) || (left === 0 ? "No uses left." : "") || (wait > 0 ? `Again in ${minutesText(wait)}.` : "") || this.roomFor(b, k.entries, 1, free);
      const every = k.cooldownMinutes > 0 ? ` · once every ${minutesText(k.cooldownMinutes)}` : "";
      rows.push({
        section: ROW_KIT, id: k.id, label: k.label, category: "Kits", about: k.about, picture: this.pictureOf(k, book), contents: this.entriesText(k.entries),
        price: k.price > 0 ? priceAt(k.price, off) : 0, most: lock ? 0 : 1, lock, note: `${left} ${left === 1 ? "use" : "uses"} left${every}`,
      });
    }
    const inv = this.ctx.items.inv(b.rec);
    for (const s of book.sell) {
      const item = reg.index.get(s.item);
      const have = item === undefined ? 0 : inv.total(item);
      const lots = held ? 0 : Math.min(SHOP_MOST.amount, Math.floor(have / s.count));
      const label = `${s.count} ${this.label(s.item)}`;
      rows.push({
        section: ROW_SELL, id: s.id, label, category: "Sell", about: "", picture: s.item, contents: label, price: s.price, most: lots,
        lock: held || (lots < 1 ? `You carry ${have} of ${s.count}.` : ""), note: `You carry ${have}`,
      });
    }
    return { rows, why: "" };
  }

  /** Each minute, survivors who reached the hours of a rank by play join its group. */
  step(tick: number): void {
    if (tick % TICK_RATE === 0) this.ctx.receipts?.release();
    if (tick % MINUTE !== 30 * TICK_RATE || !this.ctx.points.enabled()) return;
    try {
      this.rank();
    } catch (err) {
      // shop.sqlite or permissions.sqlite held by another map: the ranks are looked at again next minute.
      this.ctx.say(`the shop could not look at ranks by play: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private rank(): void {
    const ranks = this.ranks();
    if (ranks.length === 0) return;
    for (const c of this.ctx.game.clients) {
      if (!c?.active || c.closed) continue;
      const rec = this.ctx.records.byPid.get(c.pid);
      const id = rec ? idText(rec) : "";
      if (!rec || id === "") continue;
      const played = this.ctx.points.account(id).played;
      const mine = new Set(this.ctx.groupsOf(c).map((g) => g.toLowerCase()));
      for (const r of ranks) {
        if (played < r.hours * 60 || mine.has(r.group.toLowerCase())) continue;
        const why = this.sellable(r.group) || this.ctx.join(id, r.group, 0);
        if (why === "") this.ctx.game.sendText(c, TEXT_NOTICE, `You played ${r.hours} hours, and joined ${r.group}.`);
        else if (!this.toldRank.has(r.group)) {
          this.toldRank.add(r.group);
          this.ctx.say(`the shop cannot give the rank ${r.group} for ${r.hours} hours played: ${why}`);
        }
      }
    }
  }

  /** ShopPlayRanks read: hours played and the group they earn, fewest hours first. */
  ranks(): { hours: number; group: string }[] {
    const { amounts } = parseAmounts(this.ctx.rules.text("ShopPlayRanks").replace(/(\d+)=([A-Za-z0-9_.-]+)/g, "$2=$1"));
    return [...amounts].map(([group, hours]) => ({ group: this.ctx.group(group)?.name ?? group, hours })).sort((a, b) => a.hours - b.hours);
  }

  /** Why a group may not be sold or earned, or "": only an open group that holds no cheat may. */
  sellable(name: string): string {
    const g = this.ctx.group(name);
    if (!g) return `there is no group ${name}`;
    if (g.rank !== RANK_OPEN) return `${g.name} is not an open group`;
    if (g.permissions.some((p) => p === "*" || p.toLowerCase().startsWith("cheat."))) return `${g.name} holds cheats`;
    return "";
  }

  /**
   * Why a session's survivor may not move its points out of a death's reach just now, or "": unconscious, or a fight was
   * moments ago. Buying, selling, kits, a trade and a deposit all wait for it.
   */
  held(c: Client): string {
    const rec = this.ctx.records.byPid.get(c.pid);
    if (!rec) return "";
    if (rec.out) return "Not while you are unconscious.";
    const wait = this.ctx.rules.num("ShopCombatSeconds") * TICK_RATE;
    return wait > 0 && this.ctx.fought.ago(rec.pid) < wait ? `Not within ${this.ctx.rules.num("ShopCombatSeconds")} seconds of a fight.` : "";
  }

  /** The session's survivor as a buyer, or why it is none. `free` asks that nothing holds it, as a purchase needs. */
  private buyer(c: Client, free = true): Buyer | string {
    if (!this.ctx.points.enabled()) return "The shop is closed on this server.";
    const rec = this.ctx.records.byPid.get(c.pid);
    const id = rec ? idText(rec) : "";
    if (!rec || id === "" || c.ent < 0 || rec.dead) return "You need to be alive in the world.";
    const held = free ? this.held(c) : "";
    if (held) return held;
    return { c, rec, id, groups: this.ctx.groupsOf(c), level: this.ctx.levelOf(rec) };
  }

  /** Why an offer cannot be handed to this survivor now, before it pays, or "". */
  private cannot(b: Buyer, o: Offer, n: number, free = this.freeSlots(b)): string {
    const reg = this.ctx.world.reg;
    switch (o.kind) {
      case "items":
        return this.roomFor(b, o.entries ?? [], n, free);
      case "engram": {
        const all = (o.engrams ?? []).map((e) => reg.index.get(e)).filter((e): e is number => e !== undefined);
        if (all.length === 0) return "The game has none of its engrams.";
        if (all.every((e) => this.ctx.progression.knows(b.rec, e))) return "You know it already.";
        return n > 1 ? "An engram is bought once." : "";
      }
      case "group": {
        const why = this.sellable(o.group ?? "");
        if (why) return `The server cannot give that rank: ${why}.`;
        const forever = o.hours === 0;
        if (forever && b.groups.some((g) => g.toLowerCase() === o.group!.toLowerCase())) return `You are in ${o.group} already.`;
        return forever && n > 1 ? "A rank for good is bought once." : "";
      }
      case "kit":
        return this.book().kits.some((k) => k.id === o.kit) ? "" : "Its kit is gone.";
      default:
        return "";
    }
  }

  private spawnOnly(b: Buyer, k: Kit): string {
    if (!k.onlyAtSpawn) return "";
    const at = this.rose.get(b.rec.pid);
    return at !== undefined && this.ctx.world.tick - at <= SPAWN_MINUTES * MINUTE ? "" : `It is taken within ${SPAWN_MINUTES} minutes of being made or rising.`;
  }

  /** The empty slots of a survivor's bag. */
  private freeSlots(b: Buyer): number {
    const inv = this.ctx.items.inv(b.rec);
    let free = 0;
    for (let s = 0; s < inv.bag; s++) if (inv.item[s] === 0) free++;
    return free;
  }

  /** Why the bag, with `free` empty slots, has no room for `times` of these entries, or "". */
  private roomFor(b: Buyer, entries: readonly Entry[], times: number, free = this.freeSlots(b)): string {
    const reg = this.ctx.world.reg;
    let need = 0;
    for (const e of entries) {
      if (isTame(e)) need += times;
      else {
        const k = reg.index.get(e.item);
        const stack = k === undefined ? 1 : Math.max(1, reg.stack[k]!);
        need += e.blueprint ? e.count * times : Math.ceil((e.count * times) / stack);
      }
    }
    return free >= need ? "" : `It needs ${need} free ${need === 1 ? "slot" : "slots"} in your inventory.`;
  }

  /** Hands an offer over `n` times. What to add to the answer, or null where nothing could be given. */
  private hand(b: Buyer, o: Offer, n: number): string | null {
    const reg = this.ctx.world.reg;
    switch (o.kind) {
      case "items":
        return this.handEntries(b, o.entries ?? [], [], n);
      case "xp":
        return this.ctx.progression.addXp(b.rec, (o.xp ?? 0) * n) > 0 ? "" : null;
      case "engram": {
        let learned = 0;
        for (const id of o.engrams ?? []) {
          const e = reg.index.get(id);
          if (e === undefined || this.ctx.progression.knows(b.rec, e)) continue;
          b.rec.engrams.push(e);
          learned++;
        }
        if (learned === 0) return null;
        b.rec.progVersion++;
        this.ctx.records.dirty.add(b.rec.pid);
        return "";
      }
      case "command":
        return this.handEntries(b, [], o.commands ?? [], n);
      case "group":
        return this.ctx.join(b.id, o.group!, (o.hours ?? 0) * n) === "" ? `You are in ${o.group}${o.hours ? ` for ${(o.hours ?? 0) * n} hours more` : ""}.` : null;
      default:
        return "";
    }
  }

  /** Items, tames and console lines, `times` over. What was left out, or null where nothing at all was given. */
  private handEntries(b: Buyer, entries: readonly Entry[], commands: readonly string[], times: number): string | null {
    const given: string[] = [];
    const missed: string[] = [];
    if (entries.length > 0) {
      const loadout: Loadout = { id: "shop", label: "shop", note: "", respawn: false, entries: [] };
      for (let i = 0; i < times; i++) loadout.entries.push(...entries);
      const out = this.ctx.give(b.rec, loadout);
      given.push(...out.given);
      missed.push(...out.missed);
    }
    const team = String(b.rec.team);
    for (let i = 0; i < times; i++) {
      for (const line of commands) {
        const said = this.ctx.run(b.c, line.replaceAll("{id}", b.id).replaceAll("{name}", `"${b.rec.name}"`).replaceAll("{team}", team));
        if (/^(denied|unknown command|.* failed:)/.test(said)) missed.push(line);
        else given.push(line);
      }
    }
    if (given.length === 0 && missed.length > 0) return null;
    return missed.length > 0 ? `Not given: ${missed.join(", ")}.` : "";
  }

  /** The content id whose picture stands for an offer or a kit: its first item or creature, or its engram. */
  private pictureOf(o: Offer | Kit, book: ShopBook): string {
    if ("kind" in o && o.kind === "engram") return o.engrams?.[0] ?? "";
    if ("kind" in o && o.kind === "kit") {
      const k = book.kits.find((x) => x.id === o.kit);
      return k ? this.pictureOf(k, book) : "";
    }
    const first = o.entries?.[0];
    // A creature with no picture of its own is shown as the full soul ball it comes in.
    return !first ? "" : isTame(first) ? `${first.tame}|core:soul_ball_full` : first.item;
  }

  /** What an offer gives, in words. */
  private contentsOf(o: Offer, book: ShopBook): string {
    switch (o.kind) {
      case "items":
        return this.entriesText(o.entries ?? []);
      case "xp":
        return `${pointsText(o.xp ?? 0)} experience`;
      case "engram":
        return (o.engrams ?? []).map((e) => this.label(e)).join(", ");
      case "group":
        return o.hours ? `${o.group} for ${o.hours} hours` : `${o.group} for good`;
      case "kit":
        return `One more use of the ${book.kits.find((k) => k.id === o.kit)?.label ?? o.kit} kit`;
      default:
        return "";
    }
  }

  private entriesText(entries: readonly Entry[]): string {
    return entries.map((e) => (isTame(e) ? `${this.label(e.tame)}, level ${e.level}${e.saddled ? ", saddled" : ""}` : `${e.count} ${this.label(e.item)}`)).join(", ");
  }

  private label(id: string): string {
    const k = this.ctx.world.reg.index.get(id);
    const def = k === undefined ? undefined : this.ctx.world.reg.defs[k];
    return (def && "label" in def && typeof def.label === "string" ? def.label : id.slice(id.indexOf(":") + 1)) || id;
  }
}

