import { expect, test } from "bun:test";
import { builtinShop } from "../../content/shop.ts";
import { loadoutCatalog } from "../../shared/loadout/catalog.ts";
import { shopFaults, type ShopBook } from "../../shared/shop/book.ts";
import { forSale, restOffers } from "../../shared/shop/rest.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { sampleShop } from "../fixtures/shop.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { camp, count, id, look, pilot, press, record, send, survivor, until } from "../kit/kit.ts";
import { shopFeedOf } from "../../client/core/ui/shop.ts";
import { CMD_SHOP, RESULT_DENIED, RESULT_OK } from "../../shared/net/protocol.ts";
import { ROW_OFFER, ROW_SELL, SHOP_BUY, SHOP_UNWATCH, SHOP_WATCH, writeAsk } from "../../shared/net/shop.ts";

const reg = coreRegistry();
const OPEN = { ShopEnabled: true };

/** A camp whose shop sells the sample catalogue, saved as revision 1. */
function shop(o: Parameters<typeof camp>[0] = {}): ReturnType<typeof camp> {
  const made = camp({ ...o, rules: { ...OPEN, ...o.rules } });
  expect(made.h.host.shop.saveBook(sampleShop(), 0)).toBe("");
  return made;
}

test("the built-in catalogue checks out against the game", () => {
  expect(shopFaults(builtinShop(), reg)).toEqual([]);
});

test("by default every item and every creature is for sale at 999, but what the catalogue leaves out", () => {
  const { h, ada } = camp({ rules: OPEN });
  h.say(ada, "AddPoints ada 3000");
  expect(h.say(ada, "buy pistol")[0]).toStartWith("You bought pistol for 999 Points.");
  expect(h.say(ada, "buy wood")[0]).toStartWith("You bought 100 wood for 999 Points.");
  expect(h.say(ada, "buy raptor")[0]).toStartWith("You bought raptor, level 50 for 999 Points.");
  expect([count(h, ada, "pistol"), count(h, ada, "wood"), count(h, ada, "soul_ball_full")]).toEqual([1, 100, 1]);
  expect(h.say(ada, "buy greatsword")[0]).toStartWith('There is nothing called "greatsword"');
  // The chat is given the headings, and the offers once a word narrows them.
  expect(h.say(ada, "shop")[1]).toMatch(/^\d+ things are for sale: Resources \d+, .*Other \d+, Creatures \d+\.$/);
  expect(h.say(ada, "shop pistol")).toContain("  pistol  pistol  999 Points");
});

test("the shop finds Grayzer by either spelling and delivers the mining mount", () => {
  const { h, ada, me } = camp({ rules: OPEN });
  h.say(ada, "AddPoints ada 999");
  const offers = h.host.shop.offers();
  expect(offers.some(o => o.id === "grazer")).toBe(false);
  expect(h.say(ada, "shop grazer")).toEqual(h.say(ada, "shop grayzer"));
  expect(h.say(ada, "shop grazer").join(" ")).toContain("grayzer");
  expect(h.say(ada, "buy grazer")[0]).toContain("nothing called");
  expect(h.say(ada, "buy grayzer")[0]).toContain("999 Points");
  h.run(200);
  const ball = id("soul_ball_full"), inv = h.host.items.inv(me);
  const pid = inv.refOf(inv.item.indexOf(ball));
  const mount = h.host.records.byPid.get(pid)!;
  expect(mount).toMatchObject({ kind: id("grayzer"), team: me.team });
  takeInHand(h, ada, ball);
  h.run(700);
  pilot(h, ada).pitch = -.2;
  h.run(200);
  press(h, ada, BTN_PRIMARY, 9);
  expect(until(h, () => h.host.records.entOf.has(pid), 3)).toBe(true);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("the rest gives way to an offer of the same thing, and sells nothing at a price of 0", () => {
  const catalog = loadoutCatalog(reg);
  const book = sampleShop();
  book.rest = { item: 999, tame: 0, level: 50, except: ["core:stone"] };
  const made = restOffers(book, catalog);
  const gives = made.map((o) => (o.entries![0] as { item: string }).item);
  expect(gives).toContain("core:pistol");
  // Wood has an offer of its own, stone is left out by name, waste is never sold, and no creature at 0.
  expect(gives.filter((g) => ["core:wood", "core:stone", "core:feces_small"].includes(g) || g === undefined)).toEqual([]);
  expect(new Set(made.map((o) => o.id)).size + book.offers.length).toBe(new Set([...made, ...book.offers].map((o) => o.id)).size);
  expect(restOffers(sampleShop(), catalog)).toEqual([]);
  // What is for sale keeps a heading's offers together: the book's own headings first, and its offers first under the rest's.
  book.offers.push({ ...book.offers[0]!, id: "bundle", category: "Bundles" });
  const shown = forSale(book, catalog);
  const headings = shown.map((o) => o.category).filter((c, i, all) => c !== all[i - 1]);
  expect(headings.slice(0, 6)).toEqual(["Experience", "Engrams", "Ranks", "Kits", "Bundles", "Resources"]);
  expect([new Set(headings).size, shown.find((o) => o.category === "Resources")?.id, headings.at(-1)]).toEqual([headings.length, "wood", "Creatures"]);
});

test("a catalogue's faults are named where they are", () => {
  const book: ShopBook = sampleShop();
  book.offers.push({ ...book.offers[0]!, kind: "kit", kit: "nope" });
  book.sell.push({ id: "egg", item: "core:nothing", count: 0, price: 0 });
  book.kits[0]!.entries.push({ item: "core:wood", count: 0, place: "bag" });
  expect(shopFaults(book, reg).map((f) => `${f.path}: ${f.message}`)).toEqual([
    "kits[0].entries[5].count: a whole number from 1 to 10000",
    "offers[12].id: another has the id wood",
    "offers[12].kit: one of the book's kits",
    "sell[5].count: a whole number from 1 to 10000",
    "sell[5].item: the game has no core:nothing",
    "sell[5].price: a whole number of points above 0",
  ]);
});

test("a survivor buys items and a tame, within the day's limit, and cannot buy past its points", () => {
  const { h, ada } = shop();
  h.say(ada, "AddPoints ada 4000");
  expect(h.say(ada, "buy wood 2")).toEqual(["You bought 2 x 100 wood for 100 Points. You have 3,900 Points."]);
  expect(count(h, ada, "wood")).toBe(200);
  expect(h.say(ada, "buy raptor 2")[0]).toStartWith("You bought 2 x Raptor, level 50 for 3,000 Points.");
  expect(count(h, ada, "soul_ball_full")).toBe(2);
  expect(h.say(ada, "buy raptor")).toEqual(["You may buy Raptor, level 50 2 times a day."]);
  expect(h.say(ada, "buy ingot 4")).toEqual(["50 metal ingots costs 1,000 Points. You have 900 Points."]);
  expect(count(h, ada, "ingot")).toBe(0);
  expect(h.say(ada, "shop raptor")[0]).toStartWith("Survivor Shop. You have 900 Points.");
});

test("kits: one for the spawn, one bought, and ones barred by level and group", () => {
  const { h, ada } = shop();
  expect(h.say(ada, "kit starter")[0]).toStartWith("You took the Starter kit. 0 left.");
  expect(count(h, ada, "berry")).toBe(20);
  expect(h.say(ada, "kit starter")).toEqual(["You cannot take the Starter kit. You have no uses of it left."]);
  expect(h.say(ada, "kit gatherer")).toEqual(["You cannot take the Gatherer kit. You have no uses of it left."]);
  h.say(ada, "AddPoints ada 200");
  expect(h.say(ada, "buykit gatherer")).toEqual(["You bought 1 use of the Gatherer kit: 1 left. Type kit gatherer to take one."]);
  expect(h.say(ada, "kit gatherer")[0]).toStartWith("You took the Gatherer kit. 0 left.");
  expect(h.say(ada, "kit hunter")).toEqual(["You cannot take the Hunter kit. It needs level 10."]);
  expect(h.say(ada, "kit vip")).toEqual(["You cannot take the VIP mount kit. It is for Vip."]);
  expect(h.say(ada, "ChangeKitAmount ada vip 1")).toEqual(["ada has 2 VIP mount kits left."]);
  expect(h.say(ada, "kit bow")[0]).toStartWith("gave 1 bow");
  const bob = survivor(h, "bob", { cheats: false });
  expect(h.say(bob, "kit bow")).toEqual(["denied: cheats are not enabled for you"]);
});

test("a kit for the spawn is not taken long after", () => {
  const { h, ada } = shop();
  h.run(11 * 60_000);
  expect(h.say(ada, "kit starter")).toEqual(["You cannot take the Starter kit. It is taken within 10 minutes of being made or rising."]);
});

test("a survivor sells what the shop buys, by the lot, and keeps its goods where the wallet is full", () => {
  const { h, ada } = shop({ items: { wood: 250 } });
  h.say(ada, "SetPoints ada 1000000000");
  expect(h.say(ada, "sell wood")).toEqual(["Your wallet is full."]);
  expect(count(h, ada, "wood")).toBe(250);
  h.say(ada, "SetPoints ada 0");
  expect(h.say(ada, "sell wood 5")).toEqual(["You sold 200 wood for 20 Points. You have 20 Points."]);
  expect(count(h, ada, "wood")).toBe(50);
  expect(h.say(ada, "sell wood")).toEqual(["You need 100 wood to sell one lot; you carry 50."]);
  expect(h.say(ada, "sell rex")[0]).toStartWith('The shop does not buy "rex".');
});

test("an engram bought is learned at no cost, and is not sold twice", () => {
  const { h, ada, me } = shop({ level: 20 });
  h.say(ada, "AddPoints ada 2000");
  expect(h.say(ada, "buy soul-ball 2")).toEqual(["You cannot buy Soul ball engram. An engram is bought once."]);
  expect(h.say(ada, "buy soul-ball")[0]).toStartWith("You bought Soul ball engram for 800 Points.");
  expect(me.engrams).toContain(id("engram-soul_ball"));
  expect(h.say(ada, "buy soul-ball")).toEqual(["You cannot buy Soul ball engram. You know it already."]);
});

test("a rank bought is a timed open group, and opens its kit", () => {
  const { h, ada } = shop();
  h.say(ada, "AddPoints ada 6000");
  expect(h.say(ada, "buy vip-week")).toEqual(["You cannot buy Vip for a week. The server cannot give that rank: there is no group Vip."]);
  h.host.exec("Permissions.AddGroup Vip");
  expect(h.say(ada, "buy vip-week")[0]).toStartWith("You bought Vip for a week for 5,000 Points. You are in Vip for 168 hours more.");
  h.run(500);
  expect(h.say(ada, "kit vip")[0]).toStartWith("You took the VIP mount kit.");
  h.host.exec("Permissions.Grant Vip Cheat.give");
  expect(h.say(ada, "buy vip-week")[0]).toEndWith("Vip holds cheats.");
});

test("a saved catalogue's commands run for the buyer, with a group's discount, and what fails is paid back", () => {
  const { h, ada, me } = shop({ rules: { ShopBank: true } });
  const book = sampleShop();
  book.discounts = { Default: 0.25 };
  book.offers.push({ id: "lesson", label: "A lesson", about: "", category: "Experience", kind: "command", price: 100, groups: [], minLevel: 0, maxLevel: 0, dayLimit: 0, commands: ["addxp 50"] });
  book.offers.push({ ...book.offers.at(-1)!, id: "dud", label: "A dud", price: 60, commands: ["nosuchcommand"] });
  expect(h.host.shop.saveBook(book, 1)).toBe("");
  expect(h.host.shop.saveBook(book, 1)).toBe("another admin saved the catalogue meanwhile");
  h.say(ada, "AddPoints ada 100");
  const xp = me.xp;
  expect(h.say(ada, "buy lesson")).toEqual(["You bought A lesson for 75 Points. You have 25 Points, and 0 in the bank."]);
  expect(me.xp).toBe(xp + 50);
  // The dud costs 45: 25 of the wallet and 20 of the bank, and each gets its own back.
  h.say(ada, "AddPoints ada 100");
  h.say(ada, "deposit 100");
  expect(h.say(ada, "buy dud")).toEqual(["A dud could not be given, so you were paid back."]);
  expect(h.say(ada, "points")[0]).toStartWith("You have 25 Points, and 100 in the bank.");
});

test("hours played earn a rank, and a fight holds the shop shut a while", () => {
  const rules = { ...OPEN, ShopPlayRanks: "0=Regular", ShopCombatSeconds: 30, ShopBank: true };
  const { h, ada, me, at } = shop({ rules });
  h.say(ada, "AddPoints ada 500");
  h.host.exec("Permissions.AddGroup Regular");
  h.run(61_000);
  expect(h.host.exec(`Permissions.PlayerGroups ${record(h, ada).name}`)).toContain("Regular");
  const bob = survivor(h, "bob", { at: { x: at.x + 4, z: at.z }, gear: ["pistol"] });
  takeInHand(h, bob, id("pistol"));
  expect(until(h, () => bob.own.rounds > 0, 10)).toBe(true);
  h.say(ada, "god");
  look(h, bob, h.ent(ada));
  press(h, bob, BTN_PRIMARY);
  expect(h.host.fought.ago(me.pid)).toBeLessThan(30 * 30);
  expect(h.say(ada, "buy wood")).toEqual(["Not within 30 seconds of a fight."]);
  // Points do not leave a death's reach either, and the screen still lists the catalogue, each row locked.
  expect(h.say(ada, "deposit 100")).toEqual(["Not within 30 seconds of a fight."]);
  expect(h.say(ada, "trade bob 100")).toEqual(["Not within 30 seconds of a fight."]);
  send(h, ada, CMD_SHOP, (w) => writeAsk(w, { op: SHOP_WATCH }));
  h.run(100);
  const feed = shopFeedOf(ada);
  expect([feed.head?.open, feed.head?.wallet]).toEqual([true, 500]);
  expect(feed.rows.find((r) => r.section === ROW_OFFER && r.id === "wood")).toMatchObject({ most: 0, lock: "Not within 30 seconds of a fight." });
});

test("the screen is sent to who watches it, and a buy from it is answered", () => {
  const { h, ada } = shop();
  h.say(ada, "AddPoints ada 500");
  expect(send(h, ada, CMD_SHOP, (w) => writeAsk(w, { op: SHOP_WATCH }))).toBe(RESULT_OK);
  h.run(100);
  const feed = shopFeedOf(ada);
  expect(feed.head?.wallet).toBe(500);
  expect(feed.rows.find((r) => r.section === ROW_OFFER && r.id === "polymer")?.lock).toBe("It needs level 20.");
  // An item's picture is its own; a creature's, where it has none, is the soul ball it comes in.
  expect(["wood", "raptor"].map((id) => feed.rows.find((r) => r.section === ROW_OFFER && r.id === id)?.picture)).toEqual(["core:wood", "core:raptor|core:soul_ball_full"]);
  // A second ask within the second is not sent everything again.
  const first = feed.rows;
  send(h, ada, CMD_SHOP, (w) => writeAsk(w, { op: SHOP_WATCH }));
  h.run(100);
  expect(feed.rows).toBe(first);
  expect(send(h, ada, CMD_SHOP, (w) => writeAsk(w, { op: SHOP_BUY, id: "wood", n: 2 }))).toBe(RESULT_OK);
  h.run(100);
  expect([feed.said, feed.head?.wallet]).toEqual(["You bought 2 x 100 wood for 100 Points. You have 400 Points.", 400]);
  // Only the row that changed came: it took its place in the set already held.
  expect(feed.rows.find((r) => r.section === ROW_SELL && r.id === "wood")?.most).toBe(2);
  expect(feed.rows).toBe(first);
  expect(send(h, ada, CMD_SHOP, (w) => writeAsk(w, { op: SHOP_BUY, id: "polymer", n: 1 }))).toBe(RESULT_DENIED);
  expect(h.host.shopFeed.watchers).toBe(1);
  send(h, ada, CMD_SHOP, (w) => writeAsk(w, { op: SHOP_UNWATCH }));
  expect(h.host.shopFeed.watchers).toBe(0);
});
