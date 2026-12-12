// The offers a catalogue's rest makes: one for each item the game hands out and each creature that no offer of the book
// gives already. A host prices a thing its own way by listing it, and takes one off sale by naming it in `except`. Pure.
// `forSale` is all a catalogue sells, in the order the shop shows it.

import { GRAYZER_ID } from "../grayzer.ts";
import { isTame } from "../loadout/book.ts";
import type { LoadoutCatalog } from "../loadout/catalog.ts";
import { SHOP_ID, type Offer, type ShopBook } from "./book.ts";

/** The heading each class of item is sold under. A class not named here goes under Other. */
const HEADINGS: Readonly<Record<string, string>> = {
  resource: "Resources", consumable: "Consumables", egg: "Consumables", weapon: "Weapons", attachment: "Weapons", ammo: "Ammo",
  armor: "Armor", garment: "Armor", saddle: "Saddles", structure: "Structures",
};
/** The headings in the order the screen shows them. */
export const REST_HEADINGS: readonly string[] = ["Resources", "Consumables", "Weapons", "Ammo", "Armor", "Saddles", "Structures", "Other", "Creatures"];

const tidy = (s: string): string => s.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[^a-z0-9]+/, "");

/** An offer's id from a content id: its short name, then with its pack before it, then numbered, whichever is free first. */
function idFor(contentId: string, taken: Set<string>): string {
  const colon = contentId.indexOf(":");
  const base = tidy(contentId.slice(colon + 1)).slice(0, 32) || "thing";
  const wants = [base, `${tidy(contentId.slice(0, Math.max(0, colon)))}-${base}`.slice(0, 32)];
  for (let n = 2; wants.length < 64; n++) wants.push(`${base.slice(0, 28)}-${n}`);
  const id = wants.find((w) => SHOP_ID.test(w) && !taken.has(w)) ?? base;
  taken.add(id);
  return id;
}

/** What the rest of `book` sells of `catalog`, by heading and then by name. */
export function restOffers(book: ShopBook, catalog: LoadoutCatalog): Offer[] {
  const { rest } = book;
  const out: { offer: Offer; name: string }[] = [];
  if (rest.item <= 0 && rest.tame <= 0) return [];
  const left = new Set(rest.except);
  for (const o of book.offers) for (const e of o.entries ?? []) left.add(isTame(e) ? e.tame : e.item);
  const taken = new Set(book.offers.map((o) => o.id));
  const open = { about: "", kind: "items" as const, groups: [], minLevel: 0, maxLevel: 0, dayLimit: 0 };
  if (rest.item > 0) {
    for (const item of catalog.items) {
      // Waste and what the game does not hold yet are never sold.
      if (item.never || item.future || left.has(item.id)) continue;
      const count = Math.max(1, item.stack);
      const offer: Offer = { ...open, id: idFor(item.id, taken), label: count > 1 ? `${count} ${item.label}` : item.label, category: HEADINGS[item.cls] ?? "Other", price: rest.item, entries: [{ item: item.id, count, place: "bag" }] };
      out.push({ offer, name: item.label });
    }
  }
  if (rest.tame > 0) {
    for (const s of catalog.species) {
      // The grey box is a test creature. Only a named offer may sell it.
      if (s.id === "core:grazer" || left.has(s.id)) continue;
      const about = s.id === GRAYZER_ID ? "Mining grazer with a buildable deck. In a soul ball."
        : s.saddle ? "Saddled, in a soul ball." : "In a soul ball.";
      const offer: Offer = { ...open, id: idFor(s.id, taken), label: `${s.label}, level ${rest.level}`, about, category: "Creatures", price: rest.tame, entries: [{ tame: s.id, level: rest.level, saddled: s.saddle, place: "bag" }] };
      out.push({ offer, name: s.label });
    }
  }
  const order = (o: Offer): number => REST_HEADINGS.indexOf(o.category);
  return out.sort((a, b) => order(a.offer) - order(b.offer) || a.name.localeCompare(b.name, "en")).map((x) => x.offer);
}

/**
 * Everything `book` sells, each heading's offers together. A heading the book made up comes first, in the book's order.
 * The rest's headings follow in theirs, each with the book's offers under it before the rest's.
 */
export function forSale(book: ShopBook, catalog: LoadoutCatalog): Offer[] {
  const rest = restOffers(book, catalog);
  const heading = (o: Offer): string => o.category || "Other";
  const own: string[] = [];
  for (const o of book.offers) if ((rest.length === 0 || !REST_HEADINGS.includes(heading(o))) && !own.includes(heading(o))) own.push(heading(o));
  const place = (o: Offer): number => (own.includes(heading(o)) ? own.indexOf(heading(o)) : own.length + REST_HEADINGS.indexOf(heading(o)));
  return [...book.offers, ...rest].sort((a, b) => place(a) - place(b));
}
