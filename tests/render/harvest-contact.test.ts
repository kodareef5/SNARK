import { expect, test } from "bun:test";
import { App } from "../../client/core/app.ts";
import { EVENT_HAND_PICK } from "../../shared/net/protocol.ts";
import { harvestRange } from "../fixtures/gather.ts";
import { Harness } from "../fixtures/net.ts";
import { corePack } from "../fixtures/pack.ts";

const pack = corePack();

test("a bush rustles at contact and the delayed refusal adds only the hint", () => {
  const h = new Harness({}, 4, 30, { dev: true, wild: false, map: harvestRange() });
  try {
    const player = new App(h.join("picker", { latencyMs: 75 }, { manual: true }), h.reg, pack);
    const watcher = new App(h.join("watcher", {}, { manual: true }), h.reg, pack);
    for (const app of [player, watcher]) {
      app.ui.settings.tier = "lowpoly";
      app.ui.settings.thirdPerson = false;
      app.ui.settings.steady = false;
      app.frame(0, 800, 600);
    }
    let first = -1, hint = -1;
    const run = (ms: number): void => h.run(ms, now => {
      player.frame(now, 800, 600); watcher.frame(now, 800, 600);
      if (first < 0 && player.harvest?.impacts.blows) first = now;
      if (hint < 0 && player.ui.frame.find(17670)?.text === "E to pick") hint = now;
    });
    run(1000);
    for (const app of [player, watcher]) app.session.text("enablecheats");
    run(350);
    player.session.text("tp 152 134.5"); watcher.session.text("tp 152 131");
    run(500);
    player.controls.pitch = -.55; watcher.controls.pitch = -.22;
    run(500);
    player.controls.mouseButton(0, true);
    run(180);
    player.controls.mouseButton(0, false);
    run(1000);
    expect(first).toBeGreaterThan(0);
    expect(hint).toBeGreaterThan(first);
    expect(player.harvest!.impacts.blows).toBe(1);
    expect(watcher.harvest!.impacts.blows).toBe(1);
    expect(player.scene!.characters.eye.strikeMaterial).toBeNull();
    expect(watcher.hud.combat.harvest!.rows[0]!.amount).toBe(0);
  } finally { h.host.shutdown(); }
});

test("a nearby observer sees hand-picked leaves while the picker gets the yield", () => {
  const h = new Harness({}, 4, 30, { dev: true, wild: false, map: harvestRange() });
  try {
    const player = new App(h.join("picker", {}, { manual: true }), h.reg, pack);
    const watcher = new App(h.join("watcher", {}, { manual: true }), h.reg, pack);
    const far = h.join("distant");
    const run = (ms: number): void => h.run(ms, now => {
      player.frame(now, 800, 600); watcher.frame(now, 800, 600);
    });
    for (const app of [player, watcher]) {
      app.ui.settings.tier = "lowpoly";
      app.ui.settings.thirdPerson = false;
      app.ui.settings.steady = false;
    }
    run(1100);
    for (const s of [player.session, watcher.session, far]) s.text("enablecheats");
    run(350);
    player.session.text("tp 152 134.5"); watcher.session.text("tp 152 131"); far.text("tp 152 92");
    run(500);
    player.controls.pitch = -.55; watcher.controls.pitch = -.22;
    run(500);
    player.key("KeyE", true);
    run(80);
    player.key("KeyE", false);
    run(450);
    const mine = player.hud.combat.harvest!, theirs = watcher.hud.combat.harvest!;
    expect(mine.rows.some(r => r.item === h.reg.index.get("core:fiber") && r.amount > 0)).toBe(true);
    expect(mine.health).toBeGreaterThan(0);
    expect(player.harvest!.impacts.blows).toBe(1);
    expect(watcher.harvest!.impacts.blows).toBe(1);
    expect(watcher.harvest!.impacts.made).toBeGreaterThan(0);
    expect(theirs.health).toBe(-1);
    expect(theirs.rows[0]!.amount).toBe(0);
    expect(far.events.some(e => e.kind === EVENT_HAND_PICK)).toBe(false);
  } finally { h.host.shutdown(); }
});
