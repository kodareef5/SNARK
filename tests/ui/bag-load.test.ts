import { expect, test } from "bun:test";
import { GameApp } from "../../client/core/game-app.ts";
import { playUi } from "../../client/core/ui/bag-load.ts";
import * as panels from "../../client/core/ui/bag-panels.ts";
import { KEY_CHAR_SEARCH, TAB_MAKE, TAB_STATS } from "../../client/core/ui/character.ts";
import { KEY_FIELD_HUB, KEY_FIELD_LEAF } from "../../client/core/ui/field-dock.ts";
import { KEY_INV_TITLE, KEY_OPEN_TITLE } from "../../client/core/ui/inventory.ts";
import * as touch from "../../client/core/ui/touch.ts";
import { Harness } from "../fixtures/net.ts";
import { corePack } from "../fixtures/pack.ts";

function player(): {
  h: Harness; app: GameApp; run: (ms?: number) => void;
  settle: () => void; fail: () => void; requests: () => number;
} {
  let done!: (module: typeof panels) => void, denied!: (why: Error) => void, requests = 0;
  const ui = playUi(() => {
    requests++;
    return new Promise((resolve, reject) => { done = resolve; denied = reject; });
  });
  const h = new Harness({}, 1, 60, { dev: true });
  const app = new GameApp(h.join("ada", {}, { manual: true }), h.reg, corePack(), ui);
  app.ui.layer = touch;
  const run = (ms = 60): void => h.run(ms, (now) => app.frame(now, 844, 390));
  run(500);
  return { h, app, run, settle: () => done(panels), fail: () => denied(new Error("offline")), requests: () => requests };
}

test("the first key and touch choose the right panels while their code loads", async () => {
  const { h, app, run, settle, requests } = player();
  try {
    const ui = app.ui;
    expect(requests()).toBe(0);
    app.key("KeyI", true);
    expect(ui.opened("inventory")).toBe(true);
    expect(ui.playingField).toBe(false);
    app.key("Escape", true);
    expect(ui.opened("inventory")).toBe(false);
    app.ui.inputDevice = 2;
    run();
    const tap = (key: number): void => {
      const node = ui.frame.find(key)!;
      const x = node.x + node.w / 2, y = node.y + node.h / 2;
      app.pointer(0, key, x, y, 0, 1);
      app.pointer(1, key, x, y, 0, 1);
      run();
    };
    const openCraft = (): void => {
      tap(KEY_FIELD_HUB);
      const craft = ui.frame.nodes.find((n) => n.key >= KEY_FIELD_LEAF && n.interactive && n.label === "Craft");
      expect(craft).toBeDefined();
      tap(craft!.key);
    };
    openCraft();
    expect(ui.opened("character")).toBe(true);
    expect(requests()).toBe(1);
    expect(ui.frame.panelPage?.id).toBe("character-loading");
    settle();
    await Promise.resolve();
    run();
    const survivor = ui.screen<panels.CharacterScreen>("character");
    expect(survivor.tab).toBe(TAB_MAKE);
    // Loaded, the page is the Hand crafting grid with its search. On a screen this short its head has no level line.
    expect([ui.frame.panelPage?.id, ui.frame.find(KEY_CHAR_SEARCH)?.label]).toEqual(["hand-crafting", "Find a recipe"]);
    expect(ui.opened("inventory")).toBe(false);
    survivor.selectTab(TAB_STATS);
    app.key("Escape", true);
    app.ui.inputDevice = 2;
    run();
    openCraft();
    expect(survivor.tab).toBe(TAB_MAKE);
    expect(requests()).toBe(1);
  } finally {
    h.host.shutdown();
  }
});

function openCache({ h, app, run }: ReturnType<typeof player>): void {
  const box = h.host.records.create(h.reg.index.get("core:cache")!, "old cache");
  h.host.items.mint(box, h.reg.index.get("core:stone")!, 5);
  box.x = 256;
  box.z = 242;
  box.expiresAt = h.world.tick + 100_000;
  h.host.death.place(box);
  run(300);
  app.look(0, -Math.atan2(0.25 - 1.62, 2) / 0.0025);
  run(120);
  app.key("KeyE", true);
  run(100);
  app.key("KeyE", false);
  run(300);
}

test("a container closes while the inventory loads, and a failed load can retry", async () => {
  const p = player();
  const { h, app, run, settle, fail, requests } = p;
  try {
    openCache(p);
    expect(app.session.open?.name).toBe("old cache");
    expect(app.ui.frame.find(KEY_INV_TITLE)?.text).toBe("Opening old cache…");
    expect(app.ui.opened("inventory")).toBe(true);
    expect(requests()).toBe(1);
    expect(app.ui.frame.panelPage?.id).toBe("inventory-loading");
    app.ui.dismissPanel("inventory-loading");
    run(300);
    expect(h.client(app.session)!.open).toBe(0);
    fail();
    await Promise.resolve();
    app.key("KeyI", true);
    expect(requests()).toBe(2);
    settle();
    await Promise.resolve();
    run();
    expect(app.ui.opened("inventory")).toBe(true);
    expect(app.ui.frame.find(KEY_INV_TITLE)!.text).toBe("Survivor pack");
    expect(app.session.open).toBeNull();
  } finally {
    h.host.shutdown();
  }
});

test("a box Sir. EE opens is shown while he is at it, with the mouse still on the view, and closing it here leaves it open for him", async () => {
  const { h, app, run, settle } = player();
  try {
    const c = h.client(app.session)!, me = h.host.records.byPid.get(c.pid)!, { ents, structs } = h.world, kind = h.reg.index.get("core:storage_large")!;
    const box = h.host.fixtures.ensure(structs.add(kind, ents.x[c.ent]!, ents.y[c.ent]! + h.reg.halfY[kind]!, ents.z[c.ent]! + 2, 0, me.team, 2000));
    h.host.items.mint(box, h.reg.index.get("core:stone")!, 5);
    run(300);
    h.say(app.session, "setting SirEEStorageReach 0");
    expect(h.host.led.take(c)).toBe("");
    run(200);
    const stores = h.host.jobs.stores, owner = {};
    expect(stores.open(c, owner, box)).toBeNull();
    run(200);
    expect([c.open, app.session.open !== null, app.ui.opened("inventory")]).toEqual([box.pid, true, true]);
    // The first window brings the panel's code: from then on it is the box itself that shows.
    settle();
    await Promise.resolve();
    run(200);
    expect([app.ui.opened("inventory"), app.ui.frame.find(KEY_OPEN_TITLE) !== undefined]).toEqual([true, true]);
    expect([app.ui.wantsPointerLock, app.ui.playingField]).toEqual([true, true]);
    // His player puts it away: it stays open for Sir. EE.
    app.key("Escape", true);
    run(300);
    expect([app.ui.opened("inventory"), c.open]).toEqual([false, box.pid]);
    // The next one is shown again, and goes as he closes it.
    h.host.containers.close(c);
    run(300);
    expect(stores.open(c, owner, box)).toBeNull();
    run(300);
    expect(app.ui.opened("inventory")).toBe(true);
    h.host.containers.close(c);
    run(300);
    expect([app.ui.opened("inventory"), app.ui.wantsPointerLock]).toEqual([false, true]);
  } finally {
    h.host.shutdown();
  }
});

test("a container that goes away during loading never reveals the personal bag", async () => {
  const p = player();
  const { h, app, run, settle } = p;
  try {
    openCache(p);
    h.host.containers.close(h.client(app.session)!);
    run(300);
    expect(app.ui.opened("inventory")).toBe(false);
    settle();
    await Promise.resolve();
    run();
    expect(app.ui.frame.find(KEY_INV_TITLE)).toBeNull();
    expect(app.ui.playingField).toBe(true);
  } finally {
    h.host.shutdown();
  }
});

test("the loaded panel keeps the container and respects a later bag request", async () => {
  const p = player();
  const { h, app, run, settle } = p;
  try {
    openCache(p);
    settle();
    await Promise.resolve();
    run();
    expect(app.ui.frame.panelPage?.id).toBe("corpse");
    const nodes = app.ui.frame.nodes.slice(0,app.ui.frame.count);
    expect(nodes.some(n=>n.text.toLowerCase()==="old cache")).toBe(true);
    expect(nodes.some(n=>n.interactive && n.label.toLowerCase().includes("stone"))).toBe(true);
    expect(nodes.some(n=>n.interactive && n.text.toLowerCase().includes("bag"))).toBe(true);

    app.key("Escape", true);
    app.key("Escape", false);
    app.key("KeyI", true);
    app.ui.build(16 / 9, app.hud, app.session);
    expect(app.ui.frame.find(KEY_OPEN_TITLE)).toBeNull();
    run(300);
    expect(app.session.open).toBeNull();
    expect(app.ui.frame.find(KEY_INV_TITLE)?.text).toBe("Survivor pack");
  } finally {
    h.host.shutdown();
  }
});
