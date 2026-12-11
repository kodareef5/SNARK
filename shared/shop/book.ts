// The shop's catalogue, as ArkShop's config.json holds it: kits, offers to buy and things the shop buys back, with who may
// take each and what it costs. An admin edits it while the worlds run, so it is a document and not content. Plain data, pure.

import type { Registry } from "../content/registry.ts";
import { isTame, loadoutFaults, type Entry, type LoadoutFault } from "../loadout/book.ts";
import { POINTS_MOST } from "./rules.ts";

/** The most of each a book may hold, so a mistaken document costs a bounded amount to check, send and hand out. */
export const SHOP_MOST = { kits: 64, offers: 256, sell: 128, entries: 32, commands: 8, groups: 16, label: 40, about: 300, category: 24, bytes: 512 * 1024, amount: 100, except: 512 } as const;
/** An id a console line carries unescaped: lower case, digits, dashes and underscores. */
export const SHOP_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** Who may take a thing, and at what price. */
export interface Terms {
  /** Points, before a group's discount. 0 is free. */
  price: number;
  /** Permission groups whose members may take it; empty for everyone. */
  groups: string[];
  /** The least and most level of a survivor who may take it; 0 for no bound. */
  minLevel: number;
  maxLevel: number;
}

/** ArkShop's kit: things handed out a number of times, the first few free. */
export interface Kit extends Terms {
  id: string;
  label: string;
  about: string;
  /** Uses each survivor has before it buys more; ArkShop's DefaultAmount. */
  uses: number;
  /** Minutes between two uses by one survivor. */
  cooldownMinutes: number;
  /** Taken only by a survivor that has just risen or been made; ArkShop's OnlyFromSpawn. */
  onlyAtSpawn: boolean;
  /** Items and tames, as a loadout's entries. */
  entries: Entry[];
  /** Console lines run for the survivor with an admin's rights: {id}, {name} and {team} are filled in. */
  commands: string[];
}

export type OfferKind = "items" | "xp" | "engram" | "command" | "group" | "kit";
export const OFFER_KINDS: readonly OfferKind[] = ["items", "xp", "engram", "command", "group", "kit"];

/** A thing for sale. What it gives is in the field its kind names. */
export interface Offer extends Terms {
  id: string;
  label: string;
  about: string;
  /** A heading the screen groups offers under. */
  category: string;
  kind: OfferKind;
  /** The most one survivor may buy in a day; 0 for no limit. */
  dayLimit: number;
  /** items: items and tames, as a loadout's entries. */
  entries?: Entry[];
  /** xp: experience. */
  xp?: number;
  /** engram: the engrams learned, at no cost. */
  engrams?: string[];
  /** command: console lines, as a kit's. */
  commands?: string[];
  /** group: an open permission group joined, for `hours` or for good where 0. */
  group?: string;
  hours?: number;
  /** kit: one more use of this kit. */
  kit?: string;
}

/** Something the shop buys: `count` of `item` for `price`. */
export interface SellOffer {
  id: string;
  item: string;
  count: number;
  price: number;
}

/** What the offers do not list, sold all alike: every other item the game hands out, and every other creature. */
export interface Rest {
  /** Points for a stack of an item; 0 sells none of them. */
  item: number;
  /** Points for a creature in a soul ball, saddled where a saddle fits it; 0 sells none of them. */
  tame: number;
  /** The level such a creature comes at. */
  level: number;
  /** Content ids of items and creatures the rest leaves out. */
  except: string[];
}

export interface ShopBook {
  /** Raised by every save; a save names the revision it changed. */
  revision: number;
  /** The shop's name, at the head of its screen. */
  name: string;
  /** A share off every price for members of a group, 0 to 1: the best one counts. */
  discounts: Record<string, number>;
  rest: Rest;
  kits: Kit[];
  offers: Offer[];
  sell: SellOffer[];
}

/** The best share off a price that a survivor's groups give, 0 to 1. */
export function discountFor(groups: readonly string[], discounts: Readonly<Record<string, number>>): number {
  let off = 0;
  const lower = new Map(Object.entries(discounts).map(([g, d]) => [g.toLowerCase(), d]));
  for (const g of groups) off = Math.max(off, lower.get(g.toLowerCase()) ?? 0);
  return Math.min(1, Math.max(0, off));
}

/** A price after a share is taken off. */
export const priceAt = (price: number, off: number): number => Math.max(0, Math.round(price * (1 - off)));

/** A price after the best discount of the survivor's groups. */
export function priceFor(price: number, groups: readonly string[], discounts: Readonly<Record<string, number>>): number {
  return priceAt(price, discountFor(groups, discounts));
}

/** Why a survivor may not take a thing on its terms, or "". */
export function barred(t: Terms, groups: readonly string[], level: number): string {
  if (t.groups.length > 0) {
    const mine = new Set(groups.map((g) => g.toLowerCase()));
    if (!t.groups.some((g) => mine.has(g.toLowerCase()))) return `It is for ${t.groups.join(" or ")}.`;
  }
  if (t.minLevel > 0 && level < t.minLevel) return `It needs level ${t.minLevel}.`;
  if (t.maxLevel > 0 && level > t.maxLevel) return `It is for level ${t.maxLevel} and below.`;
  return "";
}

/** The day number a day limit counts by, in UTC. */
export function dayOf(ms: number): number {
  return Math.floor(ms / 86_400_000);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const whole = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const words = (v: unknown, max: number): boolean => typeof v === "string" && [...v].length <= max;
const groupName = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(v);

/**
 * What is wrong with a book. It reads `book` as untrusted and never throws. With `reg` each entry's item or species is
 * checked against the game: one the game lacks is a warning, so a book written for other content still loads.
 */
export function shopFaults(book: unknown, reg?: Registry): LoadoutFault[] {
  const out: LoadoutFault[] = [];
  const bad = (path: string, message: string): void => void out.push({ path, message });
  if (!isObject(book)) return [{ path: "", message: "a book is an object" }];
  const b = book as Partial<ShopBook>;
  if (!whole(b.revision, 0, Number.MAX_SAFE_INTEGER)) bad("revision", "a whole number, not negative");
  if (!words(b.name, SHOP_MOST.label)) bad("name", `up to ${SHOP_MOST.label} characters`);
  if (!isObject(b.discounts)) bad("discounts", "an object of group names and shares");
  else for (const [g, d] of Object.entries(b.discounts)) {
    if (!groupName(g)) bad(`discounts.${g}`, "a group's name");
    if (typeof d !== "number" || !(d >= 0 && d <= 1)) bad(`discounts.${g}`, "a share from 0 to 1");
  }

  if (!isObject(b.rest)) bad("rest", "an object: item, tame, level and except");
  else {
    const r = b.rest as Record<string, unknown>;
    if (!whole(r.item, 0, POINTS_MOST)) bad("rest.item", `a whole number from 0 to ${POINTS_MOST}`);
    if (!whole(r.tame, 0, POINTS_MOST)) bad("rest.tame", `a whole number from 0 to ${POINTS_MOST}`);
    if (!whole(r.level, 1, 1000)) bad("rest.level", "a whole number from 1 to 1000");
    if (!Array.isArray(r.except) || r.except.length > SHOP_MOST.except || !r.except.every((e) => typeof e === "string" && e.length >= 1 && e.length <= 80)) bad("rest.except", `up to ${SHOP_MOST.except} content ids`);
    else if (reg) for (const e of r.except as string[]) if (!reg.index.has(e)) out.push({ path: "rest.except", message: `the game has no ${e}`, warn: true });
  }

  const terms = (at: string, t: Record<string, unknown>): void => {
    if (!whole(t.price, 0, POINTS_MOST)) bad(`${at}.price`, `a whole number from 0 to ${POINTS_MOST}`);
    if (!Array.isArray(t.groups) || t.groups.length > SHOP_MOST.groups || !t.groups.every(groupName)) bad(`${at}.groups`, `up to ${SHOP_MOST.groups} group names`);
    if (!whole(t.minLevel, 0, 1000)) bad(`${at}.minLevel`, "a whole number from 0 to 1000");
    if (!whole(t.maxLevel, 0, 1000)) bad(`${at}.maxLevel`, "a whole number from 0 to 1000");
    else if (whole(t.minLevel, 0, 1000) && t.maxLevel > 0 && t.maxLevel < t.minLevel) bad(`${at}.maxLevel`, "not below minLevel");
  };
  const named = (at: string, t: Record<string, unknown>, seen: Set<string>): void => {
    if (typeof t.id !== "string" || !SHOP_ID.test(t.id)) bad(`${at}.id`, "lower case letters, digits, - and _, up to 32");
    else if (seen.has(t.id)) bad(`${at}.id`, `another has the id ${t.id}`);
    else seen.add(t.id);
    if (!words(t.label, SHOP_MOST.label) || (t.label as string).trim() === "") bad(`${at}.label`, `1 to ${SHOP_MOST.label} characters`);
    if (!words(t.about, SHOP_MOST.about)) bad(`${at}.about`, `up to ${SHOP_MOST.about} characters`);
  };
  /** `one` reads a single entry whose fields sit on `at` itself, as a sell offer's do. */
  const entries = (at: string, list: unknown, tames: boolean, one = false): void => {
    if (!Array.isArray(list) || list.length > SHOP_MOST.entries) return bad(at, `a list of up to ${SHOP_MOST.entries} entries`);
    const faults = loadoutFaults({ revision: 0, assign: { player: "x", admin: "x" }, loadouts: [{ id: "x", label: "x", note: "", respawn: false, entries: list }] }, reg);
    const from = "loadouts[0].entries" + (one ? "[0]" : "");
    for (const f of faults) if (f.path.startsWith(from)) out.push({ ...f, path: at + f.path.slice(from.length) });
    if (!tames) list.forEach((e, i) => isObject(e) && isTame(e as unknown as Entry) && bad(`${at}[${i}]`, "no tames here"));
  };
  const commands = (at: string, list: unknown): void => {
    if (!Array.isArray(list) || list.length > SHOP_MOST.commands || !list.every((l) => typeof l === "string" && l.trim() !== "" && l.length <= 200 && !/[\r\n]/.test(l))) {
      bad(at, `up to ${SHOP_MOST.commands} console lines of one line each`);
    }
  };

  const kitIds = new Set<string>();
  if (!Array.isArray(b.kits) || b.kits.length > SHOP_MOST.kits) bad("kits", `a list of up to ${SHOP_MOST.kits}`);
  else b.kits.forEach((k, i) => {
    const at = `kits[${i}]`;
    if (!isObject(k)) return bad(at, "an object");
    named(at, k, kitIds);
    terms(at, k);
    if (!whole(k.uses, 0, 10_000)) bad(`${at}.uses`, "a whole number from 0 to 10000");
    if (typeof k.cooldownMinutes !== "number" || !(k.cooldownMinutes >= 0 && k.cooldownMinutes <= 525_600)) bad(`${at}.cooldownMinutes`, "minutes from 0 to a year");
    if (typeof k.onlyAtSpawn !== "boolean") bad(`${at}.onlyAtSpawn`, "true or false");
    entries(`${at}.entries`, k.entries, true);
    commands(`${at}.commands`, k.commands);
  });

  const offerIds = new Set<string>();
  if (!Array.isArray(b.offers) || b.offers.length > SHOP_MOST.offers) bad("offers", `a list of up to ${SHOP_MOST.offers}`);
  else b.offers.forEach((o, i) => {
    const at = `offers[${i}]`;
    if (!isObject(o)) return bad(at, "an object");
    named(at, o, offerIds);
    terms(at, o);
    if (!words(o.category, SHOP_MOST.category)) bad(`${at}.category`, `up to ${SHOP_MOST.category} characters`);
    if (!whole(o.dayLimit, 0, 10_000)) bad(`${at}.dayLimit`, "a whole number from 0 to 10000");
    switch (o.kind) {
      case "items":
        entries(`${at}.entries`, o.entries, true);
        if (Array.isArray(o.entries) && o.entries.length === 0) bad(`${at}.entries`, "at least one");
        break;
      case "xp":
        if (!whole(o.xp, 1, 100_000_000)) bad(`${at}.xp`, "a whole number of experience above 0");
        break;
      case "engram":
        if (!Array.isArray(o.engrams) || o.engrams.length === 0 || o.engrams.length > 64 || !o.engrams.every((e) => typeof e === "string")) bad(`${at}.engrams`, "1 to 64 engram ids");
        else if (reg) for (const e of o.engrams) if (reg.defs[reg.index.get(e as string) ?? -1]?.type !== "engram") out.push({ path: `${at}.engrams`, message: `the game has no engram ${e}`, warn: true });
        break;
      case "command":
        commands(`${at}.commands`, o.commands);
        break;
      case "group":
        if (!groupName(o.group)) bad(`${at}.group`, "a group's name");
        if (typeof o.hours !== "number" || !(o.hours >= 0 && o.hours <= 87_600)) bad(`${at}.hours`, "hours from 0 (for good) to ten years");
        break;
      case "kit":
        if (typeof o.kit !== "string" || !kitIds.has(o.kit)) bad(`${at}.kit`, "one of the book's kits");
        break;
      default:
        bad(`${at}.kind`, `one of ${OFFER_KINDS.join(", ")}`);
    }
  });

  const sellIds = new Set<string>();
  if (!Array.isArray(b.sell) || b.sell.length > SHOP_MOST.sell) bad("sell", `a list of up to ${SHOP_MOST.sell}`);
  else b.sell.forEach((s, i) => {
    const at = `sell[${i}]`;
    if (!isObject(s)) return bad(at, "an object");
    if (typeof s.id !== "string" || !SHOP_ID.test(s.id)) bad(`${at}.id`, "lower case letters, digits, - and _, up to 32");
    else if (sellIds.has(s.id)) bad(`${at}.id`, `another has the id ${s.id}`);
    else sellIds.add(s.id);
    entries(at, [{ item: s.item, count: s.count, place: "bag" }], false, true);
    if (!whole(s.price, 1, POINTS_MOST)) bad(`${at}.price`, "a whole number of points above 0");
  });
  return out;
}

/** The faults that stop a book from being used: warnings are left out. */
export function shopErrors(book: unknown, reg?: Registry): LoadoutFault[] {
  return shopFaults(book, reg).filter((f) => !f.warn);
}
