// The shop's admin page alone, served from a development world with no wild creatures (planning/workstreams/shop.md).
// --drive works it in headless Chrome and fails on any fault; --shots pictures it into var/shop-admin/.
//
//   bun tools/shop/page.ts [--port 8792] [--drive] [--shots]

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildAdmin } from "../build-admin.ts";
import { startServer } from "../../server/main.ts";
import { rowOf } from "../../server/settings/catalog.ts";
import { Rules } from "../../server/settings/rules.ts";
import type { Host } from "../../server/host.ts";
import { idText } from "../../server/survivor-ids.ts";
import { corePackBytes } from "../../tests/fixtures/pack.ts";
import { findChrome } from "../chrome.ts";
import { browse, enter, type Page, type Survivor } from "../loadout/drive.ts";
import { splitPack } from "../pack/split.ts";

const ROOT = resolve(import.meta.dir, "../..");
const { values } = parseArgs({ options: { port: { type: "string", default: "8792" }, shots: { type: "boolean" }, drive: { type: "boolean" } } });
const dist = join(ROOT, "var/shop-admin/page");
const out = join(ROOT, "var/shop-admin");
mkdirSync(join(dist, "admin"), { recursive: true });
mkdirSync(join(dist, "assets"), { recursive: true });
// A built client as far as a world needs one to start: the manifest and the files it names, without the meshes.
const { files, manifest } = splitPack(corePackBytes(), "core");
for (const [f, file] of files.entries()) if (file.role !== "mesh") writeFileSync(join(dist, "assets", manifest.files[f]!.name), file.bytes);
writeFileSync(join(dist, "assets/manifest.json"), JSON.stringify(manifest));
await buildAdmin(dist);
const scratch = values.drive || values.shots ? mkdtempSync(join(ROOT, "var/shop-admin/world-")) : null;
const config = new Rules();
for (const [name, flag] of [["NoDinos", true], ["ShopEnabled", false]] as const) {
  const refused = config.set(rowOf(name, flag)!, "True", "command line");
  if (refused !== "") throw new Error(refused);
}
const server = startServer({ port: Number(values.port), clientDir: dist, dev: true, config, ...(scratch ? { dbPath: join(scratch, "world.db"), noBackups: true } : {}) });
const at = `http://127.0.0.1:${server.port}/admin/worlds/local/shop/`;
const socket = `ws://127.0.0.1:${server.port}/ws`;
console.log(`the shop page: ${at}`);

/** A small ArkShop config.json, as an admin brings one. */
const ARKSHOP = JSON.stringify({
  General: { TimedPointsReward: { Enabled: true, Interval: 5, StackRewards: false, Groups: { Default: { Amount: 5 }, Premiums: { Amount: 15 } } } },
  Kits: {
    starter: {
      DefaultAmount: 2, Price: 90, Description: "Tools to begin", OnlyFromSpawn: true, Permissions: "Default",
      Items: [{ Amount: 1, Quality: 0, ForceBlueprint: false, Blueprint: "Blueprint'/Game/PrimalEarth/CoreBlueprints/Weapons/PrimalItem_WeaponPike.PrimalItem_WeaponPike'" }],
      Dinos: [{ Level: 10, Blueprint: "Blueprint'/Game/PrimalEarth/Dinos/Para/Para_Character_BP.Para_Character_BP'" }],
    },
  },
  ShopItems: {
    ingots100: { Type: "item", Description: "100 metal ingots", Price: 15, Items: [{ Amount: 100, Quality: 0, ForceBlueprint: false, Blueprint: "Blueprint'/Game/PrimalEarth/CoreBlueprints/Resources/PrimalItemResource_MetalIngot.PrimalItemResource_MetalIngot'" }] },
    carno: { Type: "dino", Description: "A carno", Level: 15, Price: 50, Blueprint: "Blueprint'/Game/PrimalEarth/Dinos/Carno/Carno_Character_BP.Carno_Character_BP'" },
    exp1000: { Type: "experience", Description: "1000 experience", Price: 55, Amount: 1000 },
  },
  SellItems: { stone: { Type: "item", Description: "100x stone", Price: 10, Amount: 100, Blueprint: "Blueprint'/Game/PrimalEarth/CoreBlueprints/Resources/PrimalItemResource_Stone.PrimalItemResource_Stone'" } },
}, null, 1);

const q = (selector: string): string => `document.querySelector(${JSON.stringify(selector)})`;

/** Works the page as an admin does, each act judged by what the server then holds. */
async function drive(chrome: string, host: Host): Promise<string[]> {
  const faults: string[] = [];
  const check = (what: string, got: unknown, want: unknown): void => {
    const [g, w] = [JSON.stringify(got), JSON.stringify(want)];
    console.log(`  ${g === w ? "ok  " : "FAIL"} ${what}${g === w ? "" : `: ${g}, not ${w}`}`);
    if (g !== w) faults.push(`${what}: ${g}, not ${w}`);
  };
  const here: Survivor[] = [];
  try {
    const bob = await enter(host, socket, "Bob");
    here.push(bob);
    const id = idText(host.survivorRecord("Bob")!);
    await browse(chrome, at, scratch!, async (page) => {
      const said = (words: string): Promise<boolean> => page.wait(`${q("#msg")}.textContent.startsWith(${JSON.stringify(words)})`);
      check("the page shows the built-in kits", await page.wait(`${q('[data-pick="kits"][data-id="starter"]')}`), true);
      // The shop's name, a discount, and a kit's price and entry.
      await page.type('[data-key="name"]', "Trading post");
      await page.tab();
      await page.type("#disc-group", "Vip");
      await page.type("#disc-share", "20");
      await page.press('[data-do="discount"]');
      await page.press('[data-pick="kits"][data-id="gatherer"]');
      await page.type('[data-key="kit.price"]', "175");
      await page.tab();
      await page.press('[data-entries="kit"] [data-do="item"]');
      await page.type('[data-entries="kit"] tr[data-entry="2"] [data-field="item"]', "core:wood");
      await page.tab();
      await page.type('[data-entries="kit"] tr[data-entry="2"] [data-field="count"]', "50");
      await page.tab();
      // A new offer of experience, and a new thing the shop buys.
      await page.press('[data-do="new-offer"]');
      await page.choose('[data-key="offer.kind"]', "xp");
      await page.type('[data-key="offer.xp"]', "2500");
      await page.tab();
      await page.press('[data-do="sell"]');
      await page.type('[data-key="sell.5.item"]', "core:fiber");
      await page.tab();
      await page.type('[data-key="sell.5.price"]', "3");
      await page.tab();
      await page.type("#note", "first edit");
      await page.press('[data-do="save"]');
      check("the save is revision 1", await said("Saved as revision 1."), true);
      const book = host.shop.book();
      const gatherer = book.kits.find((k) => k.id === "gatherer");
      check("the catalogue in force", [book.name, book.discounts, gatherer?.price, gatherer?.entries[2], book.offers.at(-1)?.kind, book.offers.at(-1)?.xp, book.sell[5]], [
        "Trading post", { Vip: 0.2 }, 175, { item: "core:wood", count: 50, place: "bag" }, "xp", 2500, { id: "new", item: "core:fiber", count: 1, price: 3 },
      ]);
      // Balances: find Bob, add, then set.
      await page.type("#find", "bo");
      await page.press('[data-do="find"]');
      check("Bob is found", await page.wait(`${q(`[data-do="choose"][data-id="${id}"]`)}`), true);
      await page.press(`[data-do="choose"][data-id="${id}"]`);
      await page.type("#amount", "300");
      await page.press('[data-do="add-points"]');
      check("300 are added", await said("Bob has 300"), true);
      await page.type("#amount", "120");
      await page.press('[data-do="set-points"]');
      check("the wallet is set", [await said("Bob has 120"), host.points.account(id).wallet], [true, 120]);
      check("the ledger shows both", await page.wait(`${q("#ledger")}.textContent.includes("SetPoints") && ${q("#ledger")}.textContent.includes("ChangePoints")`), true);
      // The import: checked, then applied.
      await page.run(`${q("#arkshop")}.value = ${JSON.stringify(ARKSHOP)}`);
      await page.press('[data-do="check-import"]');
      check("the check shows the plan", await page.wait(`${q("#import")}.textContent.includes("the game has no creature for Carno_Character_BP")`), true);
      check("nothing is changed by a check", host.shop.book().revision, 1);
      await page.press('[data-do="apply-import"]');
      check("the import is revision 2", await said("Imported from ArkShop as revision 2."), true);
      const now = host.shop.book();
      check("the imported catalogue", [now.kits.map((k) => k.id), now.offers.map((o) => o.id), now.sell.map((s) => s.id), now.name], [["starter"], ["ingots100", "exp1000"], ["stone"], "Trading post"]);
      check("the page asked once, before the set", page.dialogs.length, 1);
      check("the page raised no error", page.errors, []);
    });
  } catch (err) {
    faults.push(err instanceof Error ? err.message : String(err));
  }
  for (const s of here) await s.leave();
  const acts = host.acts.recent(0, 100).map((a) => a.what);
  for (const want of ["shop catalogue saved (first edit): revision 1", "points of Bob", "shop catalogue imported from ArkShop"]) check(`the admin log has "${want}"`, acts.some((a) => a.startsWith(want)), true);
  return faults;
}

/** Pictures of the page, into var/shop-admin/. */
async function shots(chrome: string, host: Host): Promise<string[]> {
  const faults: string[] = [];
  const here: Survivor[] = [];
  try {
    for (const name of ["Ada", "Bea", "Cy"]) here.push(await enter(host, socket, name));
    for (const [k, s] of here.entries()) host.points.give(idText(host.survivorRecord(s.name)!), 400 * (k + 1), "AddPoints", "(page tool)");
    await browse(chrome, at, scratch!, async (page: Page) => {
      const picture = async (name: string): Promise<void> => {
        await page.shot(join(out, `${name}.png`));
        console.log(`  ${join(out, `${name}.png`)}`);
      };
      if (!(await page.wait(`${q('[data-pick="kits"][data-id="starter"]')} && ${q("#balances")}.textContent.includes("Cy")`, 150))) return void faults.push("the page did not show the kits and the balances");
      await picture("page");
      await page.press('[data-pick="offers"][data-id="raptor"]');
      await page.type('[data-key="offer.price"]', "1750");
      await page.tab();
      await picture("draft");
      await page.run(`${q("#arkshop")}.value = ${JSON.stringify(ARKSHOP)}`);
      await page.press('[data-do="check-import"]');
      if (!(await page.wait(`${q("#import")}.textContent.includes("Carno")`))) return void faults.push("the import was not checked");
      await picture("import");
    });
  } catch (err) {
    faults.push(err instanceof Error ? err.message : String(err));
  }
  for (const s of here) await s.leave();
  for (const f of faults) console.log(`  FAIL ${f}`);
  return faults;
}

if (values.drive || values.shots) {
  const chrome = findChrome();
  if (!chrome) throw new Error("no Chrome to work the page in");
  let faults: string[] = [];
  try {
    // The pictures change only a draft, so they come before the drive's saves.
    if (values.shots) faults.push(...(await shots(chrome, server.host)));
    if (values.drive) faults.push(...(await drive(chrome, server.host)));
  } finally {
    server.stop();
    rmSync(scratch!, { recursive: true, force: true });
  }
  console.log(faults.length === 0 ? "the page did all that was asked of it" : `${faults.length} things went wrong:\n${faults.map((f) => `  ${f}`).join("\n")}`);
  process.exit(faults.length === 0 ? 0 : 1);
}
