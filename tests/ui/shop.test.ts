import { expect, test } from "bun:test";
import { CORE_CONTENT } from "../../content/core.ts";
import { HudModel } from "../../client/core/hud.ts";
import { ownKinds } from "../../client/core/readers.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { canvasHeight, type UiNode } from "../../client/core/ui/nodes.ts";
import "../../client/core/ui/play-screens.ts";
import { KEY_RAIL_TAB } from "../../client/core/ui/screen-rail.ts";
import { KEY_SHOP_ACT, KEY_SHOP_BANK_FIELD, KEY_SHOP_CARD, KEY_SHOP_DEPOSIT, KEY_SHOP_HEAD, KEY_SHOP_SAID, KEY_SHOP_SEARCH, KEY_SHOP_TAB, KEY_SHOP_WALLET, shopFeedOf, type ShopScreen } from "../../client/core/ui/shop.ts";
import { Ui } from "../../client/core/ui/ui.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import * as P from "../../shared/net/protocol.ts";
import { ROW_KIT, ROW_OFFER, ROW_SELL, SHOP_BANK, SHOP_BUY, SHOP_KIT, SHOP_SELL, SHOP_UNWATCH, SHOP_WATCH, pagesOf, readAsk, writeHead, writeRows, writeSaid, writeSome, type ShopAsk, type ShopHead, type ShopRow } from "../../shared/net/shop.ts";
import { emptyAirSupport } from "../../shared/sim/air-support.ts";
import { HOTBAR_SLOTS } from "../../shared/sim/items.ts";

const reg = compileContent(CORE_CONTENT).registry!;

const row = (section: number, id: string, more: Partial<ShopRow> = {}): ShopRow => ({
  section, id, label: id, category: "Resources", about: "", picture: "core:wood", contents: `100 ${id}`, price: 50, most: 100, lock: "", note: "", ...more,
});
const ROWS: ShopRow[] = [
  row(ROW_OFFER, "wood"),
  row(ROW_OFFER, "stone", { picture: "core:stone" }),
  row(ROW_OFFER, "raptor", { category: "Creatures", picture: "core:raptor", price: 1500, most: 2, note: "2 of 2 left today" }),
  row(ROW_OFFER, "polymer", { picture: "core:polymer", price: 300, most: 0, lock: "It needs level 20." }),
  row(ROW_KIT, "starter", { category: "Kits", price: 0, most: 1, note: "1 use left" }),
  row(ROW_SELL, "wood", { category: "Sell", label: "100 wood", price: 10, most: 2, note: "You carry 250" }),
];
const HEAD: ShopHead = { open: true, name: "Survivor Shop", currency: "Points", wallet: 4000, bank: 500, bankOn: true, reward: 10, nextIn: 7, serial: 1 };

/** A survivor on a server with a shop, the shop's screen, and what it sends. */
function player(size: { width: number; height: number } | null = null) {
  const ui = new Ui(), hud = new HudModel(), sent: ShopAsk[] = [];
  const session = {
    state: "active", sessionState: P.SESSION_ALIVE, name: "Ada", shop: true, log: [], logVersion: 0, markers: [], tamed: [],
    own: { x: 0, y: 0, z: 0 }, airSupport: emptyAirSupport(), ownKind: reg.index.get("core:survivor")!, serverTick: 1000, play: { on: false, armed: false },
    tribe: { team: 0, name: "", rank: 0, invite: "", inviteBy: "", discord: false, cap: 6, count: 1, roster: 0, version: 1, members: [], alliances: [], offers: [], log: [] },
    command: (kind: number, body: (w: BitWriter) => void) => {
      expect(kind).toBe(P.CMD_SHOP);
      const w = new BitWriter(1024);
      body(w);
      sent.push(readAsk(new BitReader(w.buf.slice(0, w.byteLength)))!);
      return sent.length;
    },
  } as unknown as ClientSession;
  ui.registry = reg;
  for (let i = 0; i < HOTBAR_SLOTS; i++) hud.hotbar.push({ label: "", tint: -1, number: "" });
  let aspect = 16 / 9;
  if (size) {
    ui.canvasHeight = canvasHeight(size.width, size.height);
    ui.frame.unit = size.height / ui.canvasHeight;
    aspect = size.width / size.height;
  }
  const draw = () => ui.build(aspect, hud, session);
  draw();
  const shop = () => ui.screen<ShopScreen>("shop");
  const nodes = () => ui.frame.nodes.slice(0, ui.frame.count).filter((n) => n.owner === ui.screens.indexOf(shop()));
  const key = (code: string) => { ui.key(code, true, false, session); ui.key(code, false, false, session); draw(); };
  ui.pressKey = (code) => { ui.key(code, true, false, session); ui.key(code, false, false, session); };
  const click = (k: number) => { ui.pointer(0, k, 0, 0, 0, session); draw(); };
  const feed = (m: (w: BitWriter) => void) => {
    const w = new BitWriter(4096);
    m(w);
    ownKinds.read(P.OWN_SHOP, session, new BitReader(w.buf.slice(0, w.byteLength)));
  };
  const serve = (rows: readonly ShopRow[] = ROWS, head: ShopHead = HEAD) => {
    feed((w) => writeHead(w, head));
    const pages = pagesOf(rows);
    pages.forEach((page, i) => feed((w) => writeRows(w, head.serial, i, i === pages.length - 1, page)));
    draw();
  };
  const open = () => {
    // The app's key rows tell the interface Shift is held (keys.ts).
    ui.shift = true;
    key("KeyO");
    ui.shift = false;
    draw();
  };
  const node = (k: number): UiNode | undefined => nodes().find((n) => n.key === k);
  return { ui, session, sent, draw, shop, nodes, key, click, feed, serve, open, node };
}

function railTabs(ui: Ui): string[] {
  const tabs: string[] = [];
  for (let n = ui.frame.find(KEY_RAIL_TAB); n; n = ui.frame.find(KEY_RAIL_TAB + tabs.length)) tabs.push(n.label);
  return tabs;
}

test("Shift+O opens the shop where the server has one, between Tribe and Map", () => {
  const p = player();
  p.open();
  expect(p.shop().isOpen()).toBe(true);
  expect(railTabs(p.ui)).toEqual(["Inventory", "Craft", "Survivor", "Engrams", "Tribe", "Shop", "Map", "Settings"]);
  expect(p.sent).toEqual([{ op: SHOP_WATCH }]);
  p.key("Escape");
  expect([p.shop().isOpen(), p.sent.at(-1)]).toEqual([false, { op: SHOP_UNWATCH }]);
  // A server without one has no tab, and Shift+O does nothing.
  (p.session as { shop: boolean }).shop = false;
  p.draw();
  p.open();
  expect(p.shop().isOpen()).toBe(false);
  p.key("KeyI");
  expect(railTabs(p.ui)).not.toContain("Shop");
});

test("rows come in pages and show as cards under a head with the balance", () => {
  const p = player();
  p.open();
  const many = Array.from({ length: 60 }, (_, i) => row(ROW_OFFER, `thing-${i}`, { about: "x".repeat(200) }));
  expect(pagesOf(many).length).toBeGreaterThan(1);
  p.serve(many);
  expect(shopFeedOf(p.session).rows.length).toBe(60);
  expect(p.nodes().filter((n) => n.key >= KEY_SHOP_CARD && (n.key - KEY_SHOP_CARD) % 4 === 0).length).toBe(60);
  expect(p.node(KEY_SHOP_WALLET)?.text).toBe("4,000 Points");
  // The cards scroll under the head, which stays.
  const f = p.ui.frame;
  expect(f.panelPage!.head).toBe(f.midPage!.bottom);
  expect(f.panelPage!.bottom).toBeGreaterThan(f.height);
  // A row that changed takes its place in the set; one of a set no longer held is let go.
  p.feed((w) => writeSome(w, HEAD.serial, [{ at: 7, row: row(ROW_OFFER, "thing-7", { price: 75, lock: "It needs level 9." }) }]));
  p.feed((w) => writeSome(w, HEAD.serial + 1, [{ at: 8, row: row(ROW_OFFER, "thing-8", { price: 1 }) }]));
  expect(shopFeedOf(p.session).rows.slice(7, 9).map((r) => [r.price, r.lock])).toEqual([[75, "It needs level 9."], [50, ""]]);
});

test("the shop is centred on a desktop and fits a phone either way up", () => {
  for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const p = player(size);
    p.open();
    p.serve();
    const f = p.ui.frame, head = p.node(KEY_SHOP_HEAD)!;
    const room = f.width - f.left - f.right;
    expect(Math.abs(head.x - f.left - (room - head.w - (head.x - f.left))), `${size.width}`).toBeLessThan(0.5);
    for (const n of p.nodes()) expect(n.x >= 0 && n.x + n.w <= f.width + 0.01, `${size.width} ${n.key}`).toBe(true);
    expect(p.node(KEY_SHOP_ACT)!.h * f.unit).toBeCloseTo(44);
  }
});

test("a sideways phone fits a full shop card under the controls and reply", () => {
  const p = player({ width: 568, height: 320 });
  p.open();
  p.ui.inputDevice = 2;
  p.serve();
  const f = p.ui.frame;
  expect((f.height - f.panelPage!.head!) * f.unit).toBeGreaterThanOrEqual(112);
  p.click(KEY_SHOP_TAB + 2);
  const before = p.node(KEY_SHOP_CARD)!.y;
  const reply = "You sold 100 wood for 10 Points.";
  p.feed((w) => writeSaid(w, 1, true, reply));
  p.draw();
  const card = p.node(KEY_SHOP_CARD)!, said = p.node(KEY_SHOP_SAID)!, act = p.node(KEY_SHOP_ACT)!;
  expect(p.node(KEY_SHOP_WALLET)!.text).toBe("4,000 Points");
  expect(act.h * f.unit).toBeCloseTo(44);
  expect(said.text).toBe(reply);
  expect(said.y).toBeGreaterThanOrEqual(act.y + act.h);
  expect(said.y + said.h).toBeLessThanOrEqual(f.panelPage!.head!);
  expect(card.h * f.unit).toBeCloseTo(112);
  expect(card.y).toBe(before);
  expect(card.y).toBeGreaterThanOrEqual(f.panelPage!.head!);
  expect(card.y + card.h).toBeLessThanOrEqual(f.height);
});

test("Enter buys the chosen card with its amount, and a double press buys too", () => {
  const p = player();
  p.open();
  p.serve();
  p.sent.length = 0;
  expect(p.shop().chosen).toBe("wood");
  p.key("Equal");
  p.key("Equal");
  p.key("Minus");
  p.key("Enter");
  expect(p.sent).toEqual([{ op: SHOP_BUY, id: "wood", n: 2 }]);
  const raptor = KEY_SHOP_CARD + 2 * 4;
  p.click(raptor);
  p.click(raptor);
  expect(p.sent.at(-1)).toEqual({ op: SHOP_BUY, id: "raptor", n: 1 });
  // A locked card is dim, and its Buy is off.
  p.click(KEY_SHOP_CARD + 3 * 4);
  expect(p.node(KEY_SHOP_CARD + 3 * 4)!.alpha).toBeLessThan(1);
  expect(p.node(KEY_SHOP_ACT)!.interactive).toBe(false);
  // The server's answer shows in the head.
  p.feed((w) => writeSaid(w, 3, false, "You cannot buy 20 polymer. It needs level 20."));
  p.draw();
  expect(p.nodes().some((n) => n.label === "You cannot buy 20 polymer. It needs level 20.")).toBe(true);
});

test("one tap on each of Buy and Sell for the same item places no order", () => {
  const p = player();
  p.open();
  p.serve();
  p.sent.length = 0;
  let now = 1000;
  p.shop().clock = () => now;
  p.click(KEY_SHOP_CARD);
  p.click(KEY_SHOP_TAB + 2);
  now += 200;
  p.click(KEY_SHOP_CARD);
  expect(p.sent).toEqual([]);
  now += 200;
  p.click(KEY_SHOP_CARD);
  expect(p.sent).toEqual([{ op: SHOP_SELL, id: "wood", n: 1 }]);
});

test("leaving and returning to Buy cancels the first tap", () => {
  const p = player();
  p.open();
  p.serve();
  p.sent.length = 0;
  p.shop().clock = () => 1000;
  p.click(KEY_SHOP_CARD);
  p.key("Digit3");
  p.key("Digit1");
  p.click(KEY_SHOP_CARD);
  expect(p.sent).toEqual([]);
  p.click(KEY_SHOP_CARD);
  expect(p.sent).toEqual([{ op: SHOP_BUY, id: "wood", n: 1 }]);
});

test("reopening the shop cancels the first tap", () => {
  const p = player();
  p.open();
  p.serve();
  p.shop().clock = () => 1000;
  p.click(KEY_SHOP_CARD);
  p.key("Escape");
  p.open();
  p.sent.length = 0;
  p.click(KEY_SHOP_CARD);
  expect(p.sent).toEqual([]);
});

test("arrows move the choice, up from the top reaches the search, and it filters", () => {
  const p = player();
  p.open();
  p.serve();
  p.key("ArrowRight");
  expect(p.shop().chosen).toBe("stone");
  p.key("ArrowUp");
  expect(p.shop().searching).toBe(true);
  p.ui.input(KEY_SHOP_SEARCH, "rap");
  p.key("Enter");
  expect([p.shop().searching, p.shop().chosen]).toEqual([false, "raptor"]);
  expect(p.nodes().filter((n) => n.key >= KEY_SHOP_CARD && (n.key - KEY_SHOP_CARD) % 4 === 0).length).toBe(1);
});

test("1 to 4 switch tabs: a kit is taken, a lot sold, and the bank moves points", () => {
  const p = player();
  p.open();
  p.serve();
  p.sent.length = 0;
  p.key("Digit2");
  // E is the body's until the focus is on a card.
  p.key("KeyE");
  expect(p.sent).toEqual([]);
  p.key("ArrowRight");
  p.key("KeyE");
  p.key("Digit3");
  p.key("Equal");
  p.key("Enter");
  p.key("Digit4");
  p.click(KEY_SHOP_BANK_FIELD);
  p.ui.input(KEY_SHOP_BANK_FIELD, "1,000");
  p.click(KEY_SHOP_DEPOSIT);
  p.click(KEY_SHOP_TAB);
  expect(p.sent).toEqual([{ op: SHOP_KIT, id: "starter" }, { op: SHOP_SELL, id: "wood", n: 2 }, { op: SHOP_BANK, n: 1000 }]);
  expect(p.shop().tab).toBe(0);
});
