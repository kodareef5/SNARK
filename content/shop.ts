// The shop's catalogue a cluster begins with: every item and every creature for 999, some kits, and a few things the shop
// buys. An admin edits a copy (server/shop/store.ts). It is data kept out of the core content: content is hashed for every
// client, and this is not theirs to hold. Prices are guesses.

import type { Entry, ItemEntry, Place } from "../shared/loadout/book.ts";
import type { Kit, Offer, SellOffer, ShopBook } from "../shared/shop/book.ts";

const give = (name: string, count: number, place: Place = "bag", more: Partial<ItemEntry> = {}): ItemEntry => ({ item: `core:${name}`, count, place, ...more });
const tame = (species: string, level: number): Entry => ({ tame: `core:${species}`, level, saddled: true, place: "bag" });
const open = { groups: [] as string[], minLevel: 0, maxLevel: 0 };

const kit = (id: string, label: string, about: string, more: Partial<Kit>): Kit => ({
  id, label, about, price: 0, ...open, uses: 1, cooldownMinutes: 0, onlyAtSpawn: false, entries: [], commands: [], ...more,
});
const offer = (id: string, label: string, category: string, price: number, more: Partial<Offer>): Offer => ({
  id, label, about: "", category, kind: "items", price, ...open, dayLimit: 0, ...more,
});
const sell = (name: string, count: number, price: number): SellOffer => ({ id: name, item: `core:${name}`, count, price });

/** The built-in book, made anew at each call. */
export function builtinShop(): ShopBook {
  return {
    revision: 0,
    name: "Survivor Shop",
    discounts: {},
    // The greatsword is an admin's to spawn.
    rest: { item: 999, tame: 999, level: 50, except: ["core:greatsword"] },
    kits: [
      kit("starter", "Starter", "Stone tools, cloth and a meal, for a survivor just made or risen.", {
        onlyAtSpawn: true,
        entries: [give("hatchet", 1, "hotbar"), give("pick", 1, "hotbar"), give("spear", 1, "hotbar"), give("berry", 20), give("meat_cooked", 5)],
      }),
      kit("gatherer", "Gatherer", "A hatchet and a pick, any time.", { uses: 0, price: 150, entries: [give("hatchet", 1, "hotbar"), give("pick", 1, "hotbar")] }),
      kit("hunter", "Hunter", "A bow and forty stone arrows, once a day.", { uses: 3, price: 400, cooldownMinutes: 1440, minLevel: 10, entries: [give("bow", 1, "hotbar"), give("arrow_stone", 40)] }),
      kit("vip", "VIP mount", "A saddled raptor in a soul ball, once a day, for members of Vip.", { groups: ["Vip"], uses: 1, cooldownMinutes: 1440, entries: [tame("raptor", 30)] }),
    ],
    offers: [
      offer("xp", "1,000 experience", "Experience", 200, { kind: "xp", xp: 1000, dayLimit: 10 }),
      offer("gatherer-kit", "Gatherer kit", "Kits", 150, { kind: "kit", kit: "gatherer", about: "One more use of the Gatherer kit." }),
    ],
    sell: [sell("wood", 100, 10), sell("stone", 100, 10), sell("fiber", 100, 8), sell("crystal", 10, 20), sell("ingot", 10, 40)],
  };
}
