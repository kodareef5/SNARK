// The shop's admin page's requests against a running world (server/admin/shop-routes.ts): the catalogue is read and saved
// with its revision, balances are changed and read with the ledger, and an ArkShop config is checked and then applied.

import { afterAll, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { builtinShop } from "../../content/shop.ts";
import { TickMeter } from "../../server/admin/meter.ts";
import { AdminPages } from "../../server/admin/routes.ts";
import { ShopRoutes } from "../../server/admin/shop-routes.ts";
import { gaugesOf } from "../../server/admin/stats.ts";
import { Guesses } from "../../server/guesses.ts";
import { arkName, arkWords } from "../../server/shop/import.ts";
import { idText } from "../../server/survivor-ids.ts";
import type { LoadoutFault } from "../../shared/loadout/book.ts";
import type { BalanceRow, LedgerLine, ShopBookWire, ShopCatalog, ShopImportAnswer } from "../../shared/shop/page.ts";
import { Harness } from "../fixtures/net.ts";

const dir = mkdtempSync(join(tmpdir(), "snark-shop-routes-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const AT = "http://localhost";

function world() {
  const h = new Harness({}, 1, 30, { dev: true, log: () => {} });
  const routes = new ShopRoutes(h.host);
  const ask = (what: string, init?: RequestInit) => routes.answer(new Request(`${AT}/admin/shop/${what}`, init), `/admin/shop/${what.split("?")[0]}`, new URL(`${AT}/admin/shop/${what}`))!;
  const get = async <T>(what: string): Promise<T> => (await (await ask(what)).json()) as T;
  const post = async <T = Record<string, unknown>>(what: string, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; answer: T }> => {
    const r = await ask(what, { method: "POST", headers: { "content-type": "application/json", origin: AT, host: "localhost", ...headers }, body: JSON.stringify(body) });
    return { status: r.status, answer: (await r.json()) as T };
  };
  const acts = (): string[] => h.host.acts.recent(0, 100).map((a) => a.what);
  return { h, get, post, acts };
}

/** A small ArkShop config.json, with what has a match here and what has none. */
const ARKSHOP = `{
  // ArkShop allows comments and a trailing comma.
  "General": { "TimedPointsReward": { "Enabled": true, "Interval": 5, "StackRewards": false, "Groups": { "Default": { "Amount": 5 }, "Premiums": { "Amount": 15 } } } },
  "Kits": {
    "Starter Kit": {
      "DefaultAmount": 2, "Price": 90, "Description": "Tools to begin", "OnlyFromSpawn": true, "MinLevel": 1, "MaxLevel": 20, "Permissions": "Default,Premiums",
      "Items": [
        { "Amount": 1, "Quality": 0, "ForceBlueprint": false, "Blueprint": "Blueprint'/Game/PrimalEarth/CoreBlueprints/Weapons/PrimalItem_WeaponPike.PrimalItem_WeaponPike'" },
        { "Amount": 1, "Quality": 0, "ForceBlueprint": false, "Blueprint": "Blueprint'/Game/PrimalEarth/CoreBlueprints/Weapons/PrimalItem_WeaponLaserSword.PrimalItem_WeaponLaserSword'" }
      ],
      "Dinos": [ { "Level": 10, "Blueprint": "Blueprint'/Game/PrimalEarth/Dinos/Para/Para_Character_BP.Para_Character_BP'", "SaddleBlueprint": "Blueprint'/Game/PrimalEarth/CoreBlueprints/Items/Armor/Saddles/PrimalItemArmor_ParaSaddle.PrimalItemArmor_ParaSaddle'" } ],
      "Commands": [ { "Command": "addxp {steamid} 10", "ExecuteAsAdmin": true } ]
    }
  },
  "ShopItems": {
    "ingots100": { "Type": "item", "Description": "100 metal ingots", "Price": 15, "Items": [ { "Amount": 100, "Quality": 0, "ForceBlueprint": false, "Blueprint": "Blueprint'/Game/PrimalEarth/CoreBlueprints/Resources/PrimalItemResource_MetalIngot.PrimalItemResource_MetalIngot'" } ] },
    "raptor": { "Type": "dino", "Description": "A raptor", "Level": 30, "Price": 50, "Neutered": true, "Blueprint": "Blueprint'/Game/PrimalEarth/Dinos/Raptor/Raptor_Character_BP.Raptor_Character_BP'" },
    "carno": { "Type": "dino", "Description": "A carno", "Level": 15, "Price": 50, "Blueprint": "Blueprint'/Game/PrimalEarth/Dinos/Carno/Carno_Character_BP.Carno_Character_BP'" },
    "exp1000": { "Type": "experience", "Description": "1000 experience", "Price": 55, "GiveToDino": false, "Amount": 1000.0 },
    "crate25": { "Type": "beacon", "Description": "A blue crate", "Price": 100, "ClassName": "SupplyCrate_Level25_Double_C", "Permissions": "Admins,Premiums" },
    "fly": { "Type": "command", "Description": "Fly", "Price": 5000, "Items": [ { "Command": "fly", "ExecuteAsAdmin": true } ] },
  },
  "SellItems": {
    "stone": { "Type": "item", "Description": "100x stone", "Price": 10, "Amount": 100, "Blueprint": "Blueprint'/Game/Mods/Stack50/Resources/PrimalItemResource_Stone_Child.PrimalItemResource_Stone_Child'" }
  }
}`;

test("ARK's blueprint paths are read as the words of their class name", () => {
  expect(arkName("Blueprint'/Game/PrimalEarth/CoreBlueprints/Weapons/PrimalItem_WeaponPike.PrimalItem_WeaponPike'")).toBe("PrimalItem_WeaponPike");
  expect(arkName("/Game/Mods/X/PrimalItemResource_Stone_Child.PrimalItemResource_Stone_Child_C")).toBe("PrimalItemResource_Stone_Child");
  expect([arkWords("PrimalItem_WeaponPike", false), arkWords("PrimalItemResource_Stone_Child", false), arkWords("PrimalItemConsumable_CookedMeat", false), arkWords("Para_Character_BP", true)])
    .toEqual([["pike"], ["stone"], ["cooked", "meat"], ["para"]]);
});

test("the page reads the catalogue in force, and a catalogue with engrams", async () => {
  const { h, get } = world();
  const wire = await get<ShopBookWire>("book.json");
  expect([wire.revision, wire.builtin, wire.warnings, wire.book.kits.length, wire.groups.includes("Default"), wire.enabled]).toEqual([0, true, [], builtinShop().kits.length, true, false]);
  const catalog = await get<ShopCatalog>("catalog.json");
  expect([catalog.items.some((i) => i.id === "core:wood"), catalog.species.some((s) => s.id === "core:raptor"), catalog.engrams.some((e) => e.id === "core:engram-soul_ball")]).toEqual([true, true, true]);
  h.host.shutdown();
});

test("a save is in force and logged; a stale one is 409 and a faulty one 422", async () => {
  const { h, post, acts } = world();
  const draft = builtinShop();
  draft.name = "Trading post";
  draft.offers[0]!.price = 75;
  const saved = await post("book", { book: draft, expected: 0, note: "cheaper\nwood" });
  expect([saved.status, saved.answer.revision, h.host.shop.book().name, h.host.shop.book().offers[0]!.price]).toEqual([200, 1, "Trading post", 75]);
  expect(acts()).toContain("shop catalogue saved (cheaper wood): revision 1");
  // A second editor read revision 0 too: its save changes nothing and is told the revision in force.
  const stale = await post("book", { book: builtinShop(), expected: 0, note: "" });
  expect([stale.status, stale.answer.revision, h.host.shop.book().name]).toEqual([409, 1, "Trading post"]);
  const broken = builtinShop();
  broken.kits[1]!.price = -5;
  broken.offers.push({ ...broken.offers[0]!, kind: "kit", kit: "nothing" });
  const refused = await post<{ faults: LoadoutFault[] }>("book", { book: broken, expected: 1, note: "" });
  expect([refused.status, refused.answer.faults.map((f) => f.path).sort(), h.host.shop.book().revision]).toEqual([422, ["kits[1].price", "offers[12].id", "offers[12].kit"], 1]);
  // Another site's page cannot change the catalogue, nor a body that is not the page's.
  expect([(await post("book", { book: draft, expected: 1 }, { origin: "https://elsewhere.example" })).status, (await post("book", { book: draft })).status, (await post("nothing", {})).status]).toEqual([403, 400, 404]);
  h.host.shutdown();
});

test("balances are added to, set, found and kept in the ledger and the admin log", async () => {
  const { h, get, post, acts } = world();
  h.join("Bob");
  h.run(30);
  const id = idText(h.host.survivorRecord("Bob")!);
  const added = await post<{ row: BalanceRow }>("points", { id, amount: 250 });
  expect([added.status, added.answer.row.wallet, added.answer.row.name]).toEqual([200, 250, "Bob"]);
  const set = await post<{ row: BalanceRow }>("points", { id: "Bob", amount: 40, set: true });
  expect([set.status, set.answer.row.wallet, h.host.points.account(id).wallet]).toEqual([200, 40, 40]);
  // A wallet never goes below nothing, and a set amount is not negative.
  expect([(await post("points", { id, amount: -100 })).status, (await post("points", { id, amount: -1, set: true })).status, (await post("points", { id: "Nobody", amount: 1 })).status]).toEqual([409, 400, 404]);
  expect(acts().filter((a) => a.includes("points"))).toEqual([`gave 250 points to Bob (${id})`, `points of Bob (${id}) set to 40`]);
  const top = await get<{ rows: BalanceRow[] }>("balances.json?top=5");
  const found = await get<{ rows: BalanceRow[] }>("balances.json?find=bo");
  expect([top.rows.map((r) => [r.name, r.wallet]), found.rows.map((r) => r.id), (await get<{ rows: BalanceRow[] }>(`balances.json?find=${id}`)).rows[0]!.wallet]).toEqual([[["Bob", 40]], [id], 40]);
  const ledger = await get<{ rows: LedgerLine[] }>(`ledger.json?id=${id}`);
  expect(ledger.rows.map((r) => [r.wallet, r.walletAfter, r.reason, r.name])).toEqual([[-210, 40, "SetPoints", "Bob"], [250, 250, "ChangePoints", "Bob"]]);
  expect((await get<{ rows: LedgerLine[] }>("ledger.json?id=76561190000000099")).rows).toEqual([]);
  h.host.shutdown();
});

test("an ArkShop config is checked, shown, then applied as the next revision", async () => {
  const { h, post, acts } = world();
  const checked = await post<ShopImportAnswer>("import", { do: "plan", text: ARKSHOP });
  const a = checked.answer;
  expect([checked.status, a.counts, a.faults, h.host.shop.book().revision]).toEqual([200, { kits: 1, offers: 5, sell: 1 }, [], 0]);
  expect(a.settings).toEqual([{ name: "ShopRewardMinutes", value: "5" }, { name: "ShopRewardGroups", value: "Default=5, Premiums=15" }, { name: "ShopRewardStack", value: "False" }]);
  const said = a.notes.join("\n");
  for (const words of ["kit Starter Kit is called starter-kit here.", "the game has no item for PrimalItem_WeaponLaserSword", "Para_Character_BP is read as core:parasaur.", "the game has no creature for Carno_Character_BP", "There is no group Premiums here yet", "SupplyCrate_Level25_Double_C is a blue drop", "{steamid} and {playerid} are written {id}", "Neutered has no match here"]) expect(said).toContain(words);
  // Nothing is changed by a check, and an apply without one is refused.
  expect([(await post("import", { do: "apply", text: ARKSHOP })).status, h.host.shop.book().revision]).toEqual([400, 0]);
  const applied = await post<ShopImportAnswer>("import", { do: "apply", text: ARKSHOP, digest: a.digest });
  const book = h.host.shop.book();
  expect([applied.status, applied.answer.revision, book.revision, book.name]).toEqual([200, 1, 1, "Survivor Shop"]);
  const kit = book.kits[0]!;
  expect([kit.id, kit.label, kit.uses, kit.price, kit.onlyAtSpawn, kit.minLevel, kit.maxLevel, kit.groups, kit.entries, kit.commands]).toEqual([
    "starter-kit", "Tools to begin", 2, 90, true, 0, 20, ["Default", "Premiums"],
    [{ item: "core:pike", count: 1, place: "bag" }, { tame: "core:parasaur", level: 10, saddled: true, place: "bag" }], ["addxp {id} 10"],
  ]);
  expect(book.offers.map((o) => [o.id, o.kind, o.category])).toEqual([["ingots100", "items", "Items"], ["raptor", "items", "Creatures"], ["exp1000", "xp", "Experience"], ["crate25", "command", "Drops"], ["fly", "command", "Commands"]]);
  expect([book.offers[0]!.entries, book.offers[3]!.commands, book.sell]).toEqual([[{ item: "core:ingot", count: 100, place: "bag" }], ["supply call here blue shelter"], [{ id: "stone", item: "core:stone", count: 100, price: 10 }]]);
  expect(acts()).toContain("shop catalogue imported from ArkShop, 1 kits, 5 offers, 1 buy-backs: revision 1");
  // The plan shown was made over revision 0: once the catalogue moved, the same digest is refused with the plan as it is now.
  const again = await post<ShopImportAnswer>("import", { do: "apply", text: ARKSHOP, digest: a.digest });
  expect([again.status, again.answer.digest !== a.digest, h.host.shop.book().revision]).toEqual([409, true, 1]);
  expect([(await post("import", { do: "plan", text: "{ not json" })).status, (await post("import", { do: "plan", text: "{}" })).status]).toEqual([400, 400]);
  h.host.shutdown();
});

test("the admin pages serve the shop page and its routes past their gate", async () => {
  const h = new Harness({}, 1, 30, { log: () => {} });
  copyFileSync(join(import.meta.dir, "../../client/admin/shop.html"), join(dir, "shop.html"));
  const pages = new AdminPages({ host: h.host, meter: new TickMeter(() => gaugesOf(h.host)), dir, start: { tick: 0, wall: Date.now() } });
  const gate = { dev: false, password: "hunter2", guesses: new Guesses(), tick: () => h.host.world.tick };
  const ask = async (path: string, password = "hunter2") => {
    const req = new Request(`${AT}${path}`, { headers: { authorization: `Basic ${btoa(`admin:${password}`)}` } });
    return (await pages.answer(req, "1.2.3.4", gate, new URL(req.url).pathname))!;
  };
  const page = await ask("/admin/shop.html");
  expect([(await ask("/admin/shop/book.json", "wrong")).status, (await ask("/admin/shop/book.json")).status, page.status, (await page.text()).includes("Import from ArkShop")]).toEqual([401, 200, 200, true]);
  h.host.shutdown();
});
