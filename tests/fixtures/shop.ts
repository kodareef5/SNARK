// A small catalogue for the shop's tests: the built-in kits and buy-backs, a dozen priced offers of every kind, and
// nothing sold by the rest. A test saves it over the built-in one, which sells every item.

import { builtinShop } from "../../content/shop.ts";
import type { Entry } from "../../shared/loadout/book.ts";
import type { Offer, ShopBook } from "../../shared/shop/book.ts";

const offer = (id: string, label: string, category: string, price: number, more: Partial<Offer>): Offer => ({
  id, label, about: "", category, kind: "items", price, groups: [], minLevel: 0, maxLevel: 0, dayLimit: 0, ...more,
});
const items = (name: string, label: string, price: number, count: number, more: Partial<Offer> = {}): Offer =>
  offer(name, label, "Resources", price, { entries: [{ item: `core:${name}`, count, place: "bag" }], ...more });
const tame = (species: string, level: number): Entry => ({ tame: `core:${species}`, level, saddled: true, place: "bag" });

export function sampleShop(): ShopBook {
  return {
    ...builtinShop(),
    rest: { item: 0, tame: 0, level: 1, except: [] },
    offers: [
      items("wood", "100 wood", 50, 100),
      items("stone", "100 stone", 50, 100),
      items("fiber", "100 fiber", 40, 100),
      items("ingot", "50 metal ingots", 250, 50),
      items("polymer", "20 polymer", 300, 20, { minLevel: 20 }),
      items("crystal", "30 crystal", 120, 30),
      offer("raptor", "Raptor, level 50", "Creatures", 1500, { about: "Saddled, in a soul ball.", entries: [tame("raptor", 50)], dayLimit: 2 }),
      offer("parasaur", "Parasaur, level 60", "Creatures", 1200, { about: "Saddled, in a soul ball.", entries: [tame("parasaur", 60)], dayLimit: 2 }),
      offer("xp", "1,000 experience", "Experience", 200, { kind: "xp", xp: 1000, dayLimit: 10 }),
      offer("soul-ball", "Soul ball engram", "Engrams", 800, { kind: "engram", engrams: ["core:engram-soul_ball"], minLevel: 20 }),
      offer("vip-week", "Vip for a week", "Ranks", 5000, { kind: "group", group: "Vip", hours: 168, about: "A week in the Vip group: its kit, and what the server pays Vip for time." }),
      offer("gatherer-kit", "Gatherer kit", "Kits", 150, { kind: "kit", kit: "gatherer", about: "One more use of the Gatherer kit." }),
    ],
  };
}
