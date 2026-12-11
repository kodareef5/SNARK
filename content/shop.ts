// The shop's catalogue a cluster begins with. An admin edits a copy (server/shop/store.ts). It is data kept out of the core
// content: content is hashed for every client, and this is not theirs to hold. Prices are guesses.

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
const items = (id: string, label: string, price: number, entries: Entry[], more: Partial<Offer> = {}): Offer => offer(id, label, "Resources", price, { entries, ...more });
const sell = (name: string, count: number, price: number): SellOffer => ({ id: name, item: `core:${name}`, count, price });

/** The built-in book, made anew at each call. */
export function builtinShop(): ShopBook {
  return {
    revision: 0,
    name: "Survivor Shop",
    discounts: {},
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
      items("wood", "100 wood", 50, [give("wood", 100)]),
      items("stone", "100 stone", 50, [give("stone", 100)]),
      items("fiber", "100 fiber", 40, [give("fiber", 100)]),
      items("ingot", "50 metal ingots", 250, [give("ingot", 50)]),
      items("polymer", "20 polymer", 300, [give("polymer", 20)], { minLevel: 20 }),
      items("crystal", "30 crystal", 120, [give("crystal", 30)]),
      offer("raptor", "Raptor, level 50", "Creatures", 1500, { about: "Saddled, in a soul ball.", entries: [tame("raptor", 50)], dayLimit: 2 }),
      offer("parasaur", "Parasaur, level 60", "Creatures", 1200, { about: "Saddled, in a soul ball.", entries: [tame("parasaur", 60)], dayLimit: 2 }),
      offer("xp", "1,000 experience", "Experience", 200, { kind: "xp", xp: 1000, dayLimit: 10 }),
      offer("soul-ball", "Soul ball engram", "Engrams", 800, { kind: "engram", engrams: ["core:engram-soul_ball"], minLevel: 20 }),
      offer("vip-week", "Vip for a week", "Ranks", 5000, { kind: "group", group: "Vip", hours: 168, about: "A week in the Vip group: its kit, and what the server pays Vip for time." }),
      offer("gatherer-kit", "Gatherer kit", "Kits", 150, { kind: "kit", kit: "gatherer", about: "One more use of the Gatherer kit." }),
    ],
    sell: [sell("wood", 100, 10), sell("stone", 100, 10), sell("fiber", 100, 8), sell("crystal", 10, 20), sell("ingot", 10, 40)],
  };
}
