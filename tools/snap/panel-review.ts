// bun tools/snap/panel-review.ts --map <Miami map> [--panels wreck,bag,smithy,menu] [--before-from <built checkout>]
// --dist selects the client built from the same sources as the server. --out selects the photo directory.
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CMD_STRUCT } from "../../shared/net/protocol.ts";
import { NO_PIN, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { captureState, prepareStates, statePanelIds } from "./panel-states.ts";
import { PanelSession } from "./panel-session.ts";

const loot = [
  ["hide", 2],
  ["polymer", 1],
  ["electronics", 3],
  ["ingot", 5],
  ["gasoline", 2],
  ["oil", 6],
  ["fiber", 20],
  ["wood", 8],
  ["thatch", 12],
  ["stone", 10],
  ["flint", 7],
  ["ore", 4],
  ["crystal", 3],
  ["charcoal", 9],
  ["paste", 2],
  ["chitin", 5],
  ["pelt", 3],
  ["keratin", 2],
  ["obsidian", 4],
  ["compass", 1],
  ["spyglass", 1],
  ["canteen", 1],
  ["waterskin", 1],
  ["torch", 1],
  ["flashlight", 1],
  ["gps", 1],
  ["pick", 1],
  ["hatchet", 1],
  ["grappling_hook", 2],
  ["jerky", 3],
] as const;

async function wreck(game: PanelSession) {
  const host = game.server.host;
  const reg = host.world.reg;
  // This temporary world gives the normal timed search a 30-slot wreck for the long-list case.
  if (!game.before)
    for (let i = 0; i < reg.holds.length; i++) {
      if (reg.holds[i] && reg.structSlots[i]! < loot.length) reg.structSlots[i] = loot.length;
    }
  await game.command("tp 326.45 229.65");
  await game.app("holdLook(.965,-.23)");
  await game.wait("/search the wreck/i.test(snarkTrip.app.hud.prompt)");
  await game.pressUse("!!snarkTrip.app.session.open && snarkTrip.app.ui.opened('inventory')");
  assert(host.containers.openOf(game.client), "Search completed without an open server container");
  if (game.before) {
    await game.views("wreck", "document.body.innerText.toLowerCase().includes('take all')");
  } else {
    const box = host.items.inv(host.containers.openOf(game.client)!);
    for (const [i, [item, count]] of loot.entries()) {
      const key = reg.index.get("core:" + item);
      assert(key, item);
      box.set(i, key, count, 0, host.items.maxDur(key, 0), 0);
    }
    const panel = '.hud-page[data-panel="wreck"]';
    await game.wait("document.querySelectorAll('" + panel + " .panel-slot').length===30");
    await game.views("wreck", "!!document.querySelector('" + panel + "')");
    await game.value("document.querySelector('" + panel + "').scrollTo(0,100000)");
    await game.wait(
      "(()=>{const s=document.querySelector('" + panel + "');return s.scrollTop>100 && s.scrollTop+s.clientHeight>=s.scrollHeight-2})()",
    );
    await game.shot("wreck", "bottom");
    const at = await game.value<number>("document.querySelector('" + panel + "').scrollTop");
    const first = await game.value<number>(
      "Array.from(document.querySelectorAll('" +
        panel +
        " .panel-slot')).findIndex(el=>{const b=el.getBoundingClientRect();return b.top>0 && b.bottom<innerHeight-80})",
    );
    assert(first >= 0);
    const slot = await game.value<string>("document.querySelectorAll('" + panel + " .panel-slot')[" + first + "].dataset.k");
    await game.click('[data-k="' + slot + '"]');
    await game.wait("snarkTrip.app.session.open.inventory.used()===29");
    assert.equal(box.used(), 29);
    const after = await game.value<number>("document.querySelector('" + panel + "').scrollTop");
    assert(Math.abs(at - after) < 160, "A transfer jumped away from the inspected row");
    const self = host.items.inv(game.survivor),
      filler = reg.index.get("core:hatchet")!;
    for (let i = 0; i < self.bag; i++) self.set(i, filler, 1, 0, host.items.maxDur(filler, 0), 0);
    await game.wait("snarkTrip.app.session.inventory.item.slice(0,snarkTrip.app.session.inventory.bag).every(x=>x===" + filler + ")");
    await game.click('[data-k="2907"]');
    await Bun.sleep(500);
    assert.equal(box.used(), 29, "Full pack must leave the wreck contents available");
    for (let i = 0; i < self.bag; i++) self.set(i, 0, 0, 0, 0, 0);
    await game.wait("snarkTrip.app.session.inventory.item.slice(0,snarkTrip.app.session.inventory.bag).every(x=>!x)");
    await game.click('[data-k="2907"]');
    await game.wait("snarkTrip.app.session.open?.inventory.used()===0 && !!document.querySelector('" + panel + "')");
    assert.equal(box.used(), 0);
  }
  await game.key("Escape");
  await game.wait("!snarkTrip.app.session.open");
}

async function skyline(game: PanelSession) {
  await game.command("fly");
  await game.command("tp 202 49 281");
  await game.app("holdLook(0,-.18)");
  await Bun.sleep(450);
}

async function bag(game: PanelSession) {
  const { items, world } = game.server.host;
  const self = game.survivor,
    bag = items.inv(self);
  for (let i = 0; i < bag.cap; i++) bag.set(i, 0, 0, 0, 0, 0);
  for (const [id, count] of [
    ["hatchet", 1],
    ["hide", 15],
    ["fiber", 62],
    ["flint", 18],
    ["wood", 24],
    ["thatch", 60],
    ["stone", 30],
    ["berry", 12],
    ["torch", 1],
    ["jerky", 3],
  ] as const) {
    const k = world.reg.index.get("core:" + id)!;
    items.mint(self, k, count);
  }
  await game.key("KeyI");
  await game.views(
    "bag",
    game.before
      ? "!!document.querySelector('[data-k=\"291\"]')"
      : "!!document.querySelector('.hud-page[data-panel=bag] .panel-slot') && document.body.innerText.includes('Survivor pack')",
  );
  if (!game.before) {
    const action = await game.value<string>(
      `Array.from(document.querySelectorAll('.hud-page [data-k]')).find(el=>el.textContent==='Move').dataset.k`,
    );
    await game.click('[data-k="' + action + '"]');
    await game.wait(`!!document.querySelector('.hud-page [aria-label^="Move to slot"]')`);
    await game.shot("bag", "move");
    const free = bag.free(),
      source = await game.app<number>("ui.screen('inventory').pack.selected"),
      kind = bag.item[source];
    await game.click('[aria-label="Move to slot ' + (free + 1) + '"]');
    await game.wait("snarkTrip.app.session.inventory.item[" + free + "]===" + kind);
    assert.equal(bag.item[free], kind);
  }
  await game.key("Escape");
}

async function smithy(game: PanelSession) {
  const host = game.server.host,
    world = host.world,
    reg = world.reg;
  const c = game.client,
    self = game.survivor;
  await game.command("tp 338 231");
  await game.app("holdLook(-.4,-.245)");
  await Bun.sleep(450);
  const k = reg.index.get("core:smithy")!;
  const ref = world.structs.add(
    k,
    world.ents.x[c.ent]! - 0.85,
    world.ents.y[c.ent]! + reg.halfY[k]!,
    world.ents.z[c.ent]! + 2,
    7000,
    self.team,
    reg.maxHp[k]!,
  );
  assert(ref >= 0);
  const station = host.fixtures.ensure(ref);
  for (const [id, n] of [
    ["ingot", 18],
    ["wood", 35],
    ["fiber", 80],
    ["hide", 24],
  ] as const)
    host.items.mint(station, reg.index.get("core:" + id)!, n);
  for (const id of ["crossbow", "pick_metal", "hatchet_metal"]) {
    const engram = reg.index.get("core:engram-" + id);
    if (engram && !self.engrams.includes(engram)) self.engrams.push(engram);
  }
  self.progVersion++;
  await game.app("session.command(" + CMD_STRUCT + ",w=>{w.u32(" + ref + ");w.u8(" + STRUCT_USE + ");w.u16(" + NO_PIN + ")})");
  await game.wait("snarkTrip.app.session.station?.ref===" + ref);
  assert.equal(host.containers.openOf(c)?.pid, station.pid);
  await game.views(
    "smithy",
    game.before
      ? "!!document.querySelector('[data-k=\"2601\"]')"
      : "!!document.querySelector('.hud-page[data-panel=smithy] .station-product') && document.body.innerText.includes('Crossbow') && document.body.innerText.includes('In stock') && document.body.innerText.includes('Smithy')",
  );
  console.log(
    "Smithy rendered",
    await game.value(
      "({id:document.querySelector('.hud-page')?.dataset.panel,product:document.querySelector('.station-product')?.textContent})",
    ),
  );
  await game.key("Escape");
  await game.wait("!snarkTrip.app.session.open");
}

async function menu(game: PanelSession) {
  await game.key("Escape");
  if (!(await game.app("ui.opened('menu')"))) await game.key("Escape");
  await game.views(
    "menu",
    "snarkTrip.app.ui.opened('menu') && document.body.innerText.includes('Resume')" +
      (game.before ? "" : " && !!document.querySelector('.hud-page[data-panel=menu]')"),
  );
  await game.key("Escape");
}

const routes = { wreck, bag, smithy, menu };
const args = process.argv.slice(2);
const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const map = option("--map");
assert(map, "Pass --map with the Miami map used for the wreck and city captures");
const out = resolve(option("--out") ?? "planning/reference/panel-review/shots");
const requested = (option("--panels") ?? "wreck,bag,smithy,menu").split(",");
const baseline = option("--before-from");
if (baseline) {
  const checkout = resolve(baseline),
    cache = join(checkout, ".cache");
  mkdirSync(cache, { recursive: true });
  const work = mkdtempSync(join(cache, "panel-before-"));
  try {
    for (const file of ["panel-review.ts", "panel-states.ts", "panel-session.ts"]) {
      const original = readFileSync(join(import.meta.dir, file), "utf8");
      const script = original
        .replaceAll('"../chrome.ts"', '"../../tools/chrome.ts"')
        .replaceAll('"../map/trip.ts"', '"../../tools/map/trip.ts"');
      writeFileSync(join(work, file), script);
    }
    const pass = [join(work, "panel-review.ts"), "--before", "--map", resolve(map), "--out", out, "--panels", requested.join(",")];
    const dist = option("--dist");
    if (dist) pass.push("--dist", resolve(checkout, dist));
    if (args.includes("--keep-going")) pass.push("--keep-going");
    const child = Bun.spawn([process.execPath, ...pass], { cwd: checkout, stdout: "inherit", stderr: "inherit" });
    process.exitCode = await child.exited;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  process.exit(process.exitCode ?? 0);
}

for (const name of requested) assert(Object.hasOwn(routes, name) || statePanelIds.includes(name), "Unknown panel " + name);
const game = await PanelSession.start(resolve(map), resolve(option("--dist") ?? "client/dist"), out, args.includes("--before"));
try {
  await game.join();
  if (requested.some((id) => statePanelIds.includes(id))) await prepareStates(game, requested);
  const failures: string[] = [];
  for (const name of requested) {
    console.log("Opening " + name);
    const city = name === "bag" || name === "menu";
    if (city) await skyline(game);
    try {
      if (Object.hasOwn(routes, name)) await routes[name as keyof typeof routes](game);
      else await captureState(game, name);
    } catch (error) {
      if (!args.includes("--keep-going")) throw error;
      failures.push(name);
      console.error(name, String(error).slice(0, 1400));
    }
    if (city) await game.command("walk");
  }
  assert(failures.length === 0, "Capture failures: " + failures.join(", "));
} finally {
  await game.close();
}
