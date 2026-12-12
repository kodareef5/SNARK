import { expect } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { EVENT_BREATH } from "../../shared/net/protocol.ts";
import { BTN_SECONDARY } from "../../shared/sim/character.ts";
import { BREATHS, CONTACT, FORK, LAUNCH, STREAM_HIT } from "../../shared/sim/wyvern.ts";
import { skyEye } from "../fixtures/eye.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";
import { held, tap } from "../fixtures/griffin-ridden.ts";
import { house } from "../fixtures/house.ts";
import { test } from "../fixtures/needs-art.ts";
import type { Harness } from "../fixtures/net.ts";
import { camp, pilot, pos, ride, survivor, tame } from "../kit/kit.ts";

function effects(client: ClientSession) {
  return client.events.filter(ev => ev.kind === EVENT_BREATH);
}

function flight(element: string, serverPVE = false) {
  const mod = fieldsModule();
  const { h, ada, me } = camp({ tribe: "Flyers", rules: { serverPVE }, host: { modules: [mod.def] } });
  const { e } = tame(h, ada, "wyvern_" + element);
  ride(h, ada, e);
  const p = pilot(h, ada);
  p.yaw = p.pitch = 0;
  h.run(1800);
  const { x, y, z } = pos(h, e);
  return { h, ada, me, e, x, y, z, fields: mod.heard.m!.fields };
}

function observer(h: Harness, x: number, z: number) {
  const bob = survivor(h, "bob", { at: { x: x + 20, z } });
  const watcher = h.client(bob)!;
  watcher.admin = false;
  return { bob, watcher };
}

test("a shield stops enemy lightning on PvE and each pulse drains it on PvP", () => {
  const { h, ada, e, fields, x, y, z } = flight("lightning", true);
  const shell = strangerShell(x, y + 3, z + 14, 7);
  const id = fields.raise(shell) as number;
  h.run(500);
  const target = held(h, e, 0, 0, 13, "rex");
  const cast = () => {
    const prior = new Set(effects(ada));
    tap(h, ada, BTN_SECONDARY);
    h.run(3300);
    const ends = effects(ada).filter(ev => ev.id === STREAM_HIT && !prior.has(ev));
    expect(ends.length).toBe(BREATHS.lightning.count);
    for (const ev of ends) expect(ev.vz - z).toBeLessThan(7.5);
    expect(target.lost()).toBe(0);
    return h.host.fieldEngine.view(id)!.left;
  };
  expect(cast()).toBe(shell.pool);
  expect(h.host.rules.assign("serverPVE", "False", "console")).toBe("");
  expect(cast()).toBe(shell.pool - BREATHS.lightning.count * BREATHS.lightning.damage);
  h.host.shutdown();
});

test("a poison ball bursts outside a dome and its cloud spares the inside", () => {
  const { h, ada, e, fields, x, y, z } = flight("poison");
  const shell = strangerShell(x, y + 3, z + 15, 6);
  const id = fields.raise(shell) as number;
  h.run(500);
  const target = held(h, e, 0, 0, 11, "rex");
  tap(h, ada, BTN_SECONDARY);
  h.run(4300);
  const burst = effects(ada).find(ev => ev.id === CONTACT)!.z - z;
  expect(burst).toBeGreaterThan(8.9);
  expect(burst).toBeLessThan(9.5);
  expect(target.lost()).toBe(0);
  expect(h.host.fieldEngine.view(id)!.left).toBe(shell.pool - BREATHS.poison.damage);
  h.host.shutdown();
});

test("a tribe casts from its shield without revealing its Wyvern to a sky eye", () => {
  const { h, ada, e, me, fields, x, y, z } = flight("lightning");
  const shell = strangerShell(x, y + 2, z, 5, { owner: me.team });
  const id = fields.raise(shell) as number;
  const { bob, watcher } = observer(h, x, z);
  const eye = skyEye(h, { x, y: 80, z });
  expect(h.server.eyes.claim(watcher, eye)).toBeNull();
  h.run(700);
  expect(h.host.skySight.maySee(watcher, e)).toBe(false);
  const target = held(h, e, 0, 0, 13, "rex");
  held(h, e, 3, 0, 12, "rex");
  tap(h, ada, BTN_SECONDARY);
  h.run(1800);
  expect(effects(bob)).toHaveLength(0);
  expect(effects(ada).some(ev => ev.id === STREAM_HIT)).toBe(true);
  expect(effects(ada).some(ev => ev.id === FORK)).toBe(true);
  expect(target.lost()).toBeGreaterThan(0);
  expect(h.host.fieldEngine.view(id)!.left).toBe(shell.pool);
  h.server.eyes.release(watcher, eye);
  h.host.shutdown();
});

test("a sky viewer sees the main stream but no fork to a hidden target", () => {
  const { h, ada, e, me, fields, x, y, z } = flight("lightning");
  const { bob, watcher } = observer(h, x, z);
  const eye = skyEye(h, { x, y: 80, z });
  expect(h.server.eyes.claim(watcher, eye)).toBeNull();
  const shell = strangerShell(x + 3, y + 1, z + 12, 2, { owner: me.team });
  const id = fields.raise(shell) as number;
  h.run(700);
  const target = held(h, e, 0, 0, 13, "rex");
  const hidden = held(h, e, 3, 0, 12, "rex");
  expect(h.host.skySight.maySee(watcher, e)).toBe(true);
  expect(h.host.skySight.maySee(watcher, target.e)).toBe(true);
  expect(h.host.skySight.maySee(watcher, hidden.e)).toBe(false);
  tap(h, ada, BTN_SECONDARY);
  h.run(1800);
  expect(effects(ada).some(ev => ev.id === FORK)).toBe(true);
  expect(effects(bob).some(ev => ev.id === STREAM_HIT)).toBe(true);
  expect(effects(bob).some(ev => ev.id === FORK)).toBe(false);
  expect(hidden.lost()).toBeGreaterThan(0);
  expect(h.host.fieldEngine.view(id)!.left).toBe(shell.pool);
  h.server.eyes.release(watcher, eye);
  h.host.shutdown();
});

test("a Wyvern cannot put its muzzle through an enemy shield to cast inside", () => {
  const { h, ada, e, me, fields, x, y, z } = flight("fire");
  const shell = strangerShell(x, y + 2, z + 8, 6);
  const id = fields.raise(shell) as number;
  h.run(500);
  const target = held(h, e, 0, 0, 11, "rex");
  expect(tap(h, ada, BTN_SECONDARY)).toBe(BREATHS.fire.stamina);
  h.run(3300);
  expect(effects(ada)).toHaveLength(0);
  expect(target.lost()).toBe(0);
  fields.set(id, { owner: me.team });
  h.run(500);
  tap(h, ada, BTN_SECONDARY);
  h.run(1500);
  expect(effects(ada).some(ev => ev.id === LAUNCH)).toBe(true);
  expect(target.lost()).toBeGreaterThan(0);
  expect(h.host.fieldEngine.view(id)!.left).toBe(shell.pool);
  h.host.shutdown();
});

test("a closed room hides a casting Wyvern from a nearby stranger", () => {
  const { h, ada, e, me, x, y, z } = flight("lightning");
  const { bob, watcher } = observer(h, x, z);
  const floor = 2 * h.reg.halfY[h.reg.index.get("core:foundation_stone")!]!;
  house(h.world.structs, y - floor, x - 6, z - 6, me.team).room(0, 0, 4);
  h.run(1500);
  expect(h.host.skySight.maySee(watcher, e)).toBe(false);
  tap(h, ada, BTN_SECONDARY);
  h.run(1800);
  expect(effects(ada).length).toBeGreaterThan(0);
  expect(effects(bob)).toHaveLength(0);
  h.host.shutdown();
});
