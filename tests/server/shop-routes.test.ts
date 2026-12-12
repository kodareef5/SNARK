// The shop's admin page's requests against a running world (server/admin/shop-routes.ts): the catalogue is read and saved
// with its revision, and balances are changed and read with the ledger.

import { afterAll, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { knownOf } from "../../client/core/admin/loadouts.ts";
import { differs, draftFaults, headHtml, setRest } from "../../client/core/admin/shop.ts";
import { builtinShop } from "../../content/shop.ts";
import { TickMeter } from "../../server/admin/meter.ts";
import { AdminPages } from "../../server/admin/routes.ts";
import { ShopRoutes } from "../../server/admin/shop-routes.ts";
import { gaugesOf } from "../../server/admin/stats.ts";
import { frontPasses, sitePost } from "../../server/front.ts";
import { Guesses } from "../../server/guesses.ts";
import { idText } from "../../server/survivor-ids.ts";
import type { LoadoutFault } from "../../shared/loadout/book.ts";
import { loadoutCatalog } from "../../shared/loadout/catalog.ts";
import type { BalanceRow, LedgerLine, ShopBookWire, ShopCatalog } from "../../shared/shop/page.ts";
import { Harness } from "../fixtures/net.ts";
import { coreRegistry } from "../fixtures/world.ts";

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

test("the front sends only catalogue and balance edits to the world's shop", () => {
  for (const path of ["/admin/shop/book", "/admin/shop/points"]) {
    expect(frontPasses("POST", path)).toBe(true);
    expect(sitePost(path)).toBe(false);
    expect(frontPasses("PUT", path)).toBe(false);
  }
  expect(frontPasses("POST", "/admin/shop/book.json")).toBe(false);
  expect(frontPasses("POST", "/admin/shop/reset")).toBe(false);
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
  const { h, get, post, acts } = world();
  // The page reads the catalogue, then saves in the same tick: the save is in force at once, not a tick later.
  const read = await get<ShopBookWire>("book.json");
  const draft = builtinShop();
  draft.name = "Trading post";
  draft.offers[0]!.price = 75;
  const saved = await post("book", { book: draft, expected: read.revision, note: "cheaper\nwood" });
  expect([saved.status, saved.answer.revision, h.host.shop.book().name, h.host.shop.book().offers[0]!.price]).toEqual([200, 1, "Trading post", 75]);
  expect(acts()).toContain("shop catalogue saved (cheaper wood): revision 1");
  // A second editor read revision 0 too: its save changes nothing and is told the revision in force.
  const stale = await post("book", { book: builtinShop(), expected: 0, note: "" });
  expect([stale.status, stale.answer.revision, h.host.shop.book().name]).toEqual([409, 1, "Trading post"]);
  const broken = builtinShop();
  broken.kits[1]!.price = -5;
  broken.offers.push({ ...broken.offers[0]!, kind: "kit", kit: "nothing" });
  const refused = await post<{ faults: LoadoutFault[] }>("book", { book: broken, expected: 1, note: "" });
  expect([refused.status, refused.answer.faults.map((f) => f.path).sort(), h.host.shop.book().revision]).toEqual([422, ["kits[1].price", "offers[1].id", "offers[1].kit"], 1]);
  // Another site's page cannot change the catalogue, nor a body that is not the page's.
  expect([(await post("book", { book: draft, expected: 1 }, { origin: "https://elsewhere.example" })).status, (await post("book", { book: draft })).status, (await post("nothing", {})).status]).toEqual([403, 400, 404]);
  h.host.shutdown();
});

test("the draft sets what everything else costs, and names an id the game has not", () => {
  const known = knownOf(loadoutCatalog(coreRegistry()));
  const draft = builtinShop();
  expect([setRest(draft, "item", "1,500"), setRest(draft, "tame", "0"), setRest(draft, "level", "80"), setRest(draft, "item", "cheap")]).toEqual([true, true, true, false]);
  expect(setRest(draft, "except", "core:greatsword\ncore:pistol, core:nothing")).toBe(true);
  expect(draft.rest).toEqual({ item: 1500, tame: 0, level: 80, except: ["core:greatsword", "core:pistol", "core:nothing"] });
  expect(differs(builtinShop(), draft)).toEqual(["what everything else costs"]);
  const faults = draftFaults(draft, known);
  expect(faults).toEqual([{ path: "rest.except", message: "the game has no core:nothing", warn: true }]);
  expect(headHtml(draft, faults)).toContain('data-rest="item" type="number" min="0" step="1" value="1500"');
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
  expect([(await ask("/admin/shop/book.json", "wrong")).status, (await ask("/admin/shop/book.json")).status, page.status, (await page.text()).includes("<h1>Shop</h1>")]).toEqual([401, 200, 200, true]);
  h.host.shutdown();
});
