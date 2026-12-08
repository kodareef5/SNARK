// The uplink module (modules/uplink.ts): a dish's states on its panel and in its tribe's log, the placement veto, live
// rows, the answers it gives later features, and what holds after the grant: a rank lowered, a tribe left and merged,
// allies, a reconnect, a restart, a pickup and the module switched off.

import { expect, test } from "bun:test";
import { OPERATOR } from "../../server/acts.ts";
import uplink from "../../modules/uplink.ts";
import { uplinkOf } from "../../client/core/uplink.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { loadModules } from "../../server/events/load.ts";
import type { EventData } from "../../server/api/module.ts";
import { CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { ROW_TEXT } from "../../shared/net/panel.ts";
import { UPLINK_LINKED, UPLINK_OFF } from "../../shared/net/uplink.ts";
import { GONE_TAKEN } from "../../shared/world/structures.ts";
import { STRUCT_LIGHT, STRUCT_PICKUP } from "../../shared/world/upkeep.ts";
import { setDown, useDevice } from "../fixtures/device-kinds.ts";
import type { Harness } from "../fixtures/net.ts";
import { panelOf } from "../fixtures/teleport.ts";
import { KEY_SIGNAL } from "../../client/core/hud/signal.ts";
import { camp, node, put, record, restart, screen, send, survivor, type CampOptions } from "../kit/kit.ts";

/** The panel's actions by their place in the def's list. */
const NAME = 1, SHARE = 2, VIEW = 3;

function dishCamp(o: CampOptions = {}) {
  return camp({ tribe: "Reds", ...o, items: { piece_uplink: 4, ...o.items }, host: { ...o.host, modules: [uplink] } });
}

const id = (h: Harness, ref: number): number => h.host.devices.at(ref)!.id;
const feed = (h: Harness, ref: number, n: number): void => void h.host.items.mint(h.host.fixtures.ensure(ref), h.reg.index.get("core:element")!, n);
const light = (h: Harness, s: ClientSession, ref: number): number => send(h, s, CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_LIGHT)));
const roof = (h: Harness, x: number, y: number, z: number): number => h.world.structs.add(h.reg.index.get("core:ceiling")!, x, y, z, 0, 0, 10000);
const log = (h: Harness, team: number): string[] => h.host.tribes.logOf(team).map((l) => l.text);

/** A dish set down 4 m north of `s`, fed and lit. */
function litDish(h: Harness, s: ClientSession, n = 2, dx = 0, dz = 4): number {
  const ref = setDown(h, s, "core:piece_uplink", dx, dz);
  feed(h, ref, n);
  expect(light(h, s, ref)).toBe(RESULT_OK);
  h.run(200);
  return ref;
}

/** The state line of the dish's panel as `s` opens it. */
function status(h: Harness, s: ClientSession, ref: number): string {
  expect(useDevice(h, s, ref, 0)).toBe(RESULT_OK);
  h.run(100);
  const row = panelOf(s)?.rows[1];
  return row?.type === ROW_TEXT ? row.text : "";
}

/** Asks the dish's module before a use, as a later feature does, for `pid` at the dish. */
function ask(h: Harness, what: "view" | "search" | "ion", pid: number, ref: number, more: EventData = {}): [string, EventData] {
  const d = h.host.devices.at(ref)!;
  const data: EventData = { pid, device: d.id, team: h.host.records.byPid.get(pid)!.team, x: d.x, z: d.z, ...more };
  return [h.host.coverage.ask(what, data), data];
}

test("each state of a dish shows on its panel and in its tribe's log", () => {
  const { h, ada, me } = dishCamp({ rules: { UplinkElementHours: 0.01 } });
  const ref = setDown(h, ada, "core:piece_uplink", 0, 4);
  const d = h.host.devices.at(ref)!;
  const where = `A tek uplink at ${Math.round(d.x)}, ${Math.round(d.z)}`;
  expect(status(h, ada, ref)).toBe("No element: put element in its slots and switch it on.");
  feed(h, ref, 2);
  expect(status(h, ada, ref)).toBe("Switched off.");
  expect(light(h, ada, ref)).toBe(RESULT_OK);
  h.run(100);
  expect(status(h, ada, ref)).toBe("Linked: signal within 300 m.");
  expect(h.host.coverage.linked(d.id)).toBe(true);
  const over = roof(h, d.x, 3, d.z);
  h.run(100);
  expect(status(h, ada, ref)).toBe("No sky: something stands over it.");
  expect(h.host.coverage.linked(d.id)).toBe(false);
  h.world.structs.remove(over, GONE_TAKEN, h.world.tick);
  h.run(100);
  expect(h.host.coverage.linked(d.id)).toBe(true);
  expect(light(h, ada, ref)).toBe(RESULT_OK);
  h.run(100);
  expect(status(h, ada, ref)).toBe("Switched off.");
  // Lit on its last piece, it burns out.
  expect(light(h, ada, ref)).toBe(RESULT_OK);
  h.run(40 * 1000);
  expect(status(h, ada, ref)).toBe("No element: put element in its slots and switch it on.");
  h.say(ada, "setting UplinkEnabled false");
  expect(status(h, ada, ref)).toBe("Uplinks are off on this server.");
  expect(() => setDown(h, ada, "core:piece_uplink", 4, 0)).toThrow("was not set down");
  h.world.structs.damage(ref, 1e9, h.world.tick);
  h.run(100);
  expect(log(h, me.team).filter((l) => l.startsWith("A tek uplink"))).toEqual([
    `${where} was set down.`,
    `${where} is on.`,
    `${where} lost its sky: something stands over it.`,
    `${where} sees the sky again.`,
    `${where} was switched off.`,
    `${where} is on.`,
    `${where} ran out of element.`,
    `${where} was destroyed.`,
  ]);
});

test("a dish is not set down under a roof, nor past UplinkMaxPerTribe", () => {
  const { h, ada, at } = dishCamp({ rules: { UplinkMaxPerTribe: 1 } });
  for (const dx of [-1.5, 1.5]) for (const dz of [2.5, 5.5]) roof(h, at.x + dx, 3, at.z + dz);
  h.run(50);
  expect(() => setDown(h, ada, "core:piece_uplink", 0, 4)).toThrow("was not set down");
  setDown(h, ada, "core:piece_uplink", 0, -6);
  expect(() => setDown(h, ada, "core:piece_uplink", 6, 0)).toThrow("was not set down");
  h.say(ada, "setting UplinkMaxPerTribe 2");
  setDown(h, ada, "core:piece_uplink", 6, 0);
  h.say(ada, "setting UplinkPlaceNeedsSky false");
  h.say(ada, "setting UplinkMaxPerTribe 3");
  setDown(h, ada, "core:piece_uplink", 0, 4);
});

test("UplinkRange is live: a member in range has signal, and loses it as the range shrinks", () => {
  const { h, ada, at } = dishCamp();
  const bob = survivor(h, "bob", { tribe: "Reds", at: { x: at.x + 1, z: at.z } });
  const ref = litDish(h, ada);
  put(h, bob, { x: at.x + 100, z: at.z });
  h.run(100);
  expect(uplinkOf(bob).signal).toBe(true);
  expect(uplinkOf(bob).dishes.map((d) => [d.id, d.reach, d.state])).toEqual([[id(h, ref), 300, UPLINK_LINKED]]);
  h.say(ada, "setting UplinkRange 60");
  h.run(100);
  expect([uplinkOf(bob).signal, uplinkOf(bob).dishes[0]!.reach, uplinkOf(ada).signal]).toEqual([false, 60, true]);
});

test("the lowest rank to view holds after a rank is lowered", () => {
  const { h, ada, at, me } = dishCamp();
  const bob = survivor(h, "bob", { tribe: "Reds", at: { x: at.x + 1, z: at.z } });
  const ref = litDish(h, ada);
  const bobPid = record(h, bob).pid;
  expect(ask(h, "view", bobPid, ref)[0]).toBe("");
  // Only the owner says who may look.
  expect(useDevice(h, bob, ref, VIEW, 1)).toBe(RESULT_OK);
  h.run(50);
  expect(ask(h, "view", bobPid, ref)[0]).toBe("");
  expect(useDevice(h, ada, ref, VIEW, 1)).toBe(RESULT_OK);
  h.run(50);
  expect(ask(h, "view", bobPid, ref)[0]).toBe("Your rank in the tribe is too low for that uplink.");
  const [why, data] = ask(h, "view", me.pid, ref, { helmet: true });
  expect([why, data.names, data.wakes, data.most, data.notice]).toEqual(["", false, true, 16, true]);
  record(h, ada).rank = 0;
  expect(ask(h, "view", me.pid, ref)[0]).toBe("Your rank in the tribe is too low for that uplink.");
  // A search asks the same rank; the ion cannon ships off.
  record(h, ada).rank = 2;
  const [found, asked] = ask(h, "search", me.pid, ref);
  expect([found, asked.results, asked.cooldown, asked.enemies]).toEqual(["", 16, 60, false]);
  expect(ask(h, "ion", me.pid, ref)[0]).toBe("The ion cannon is off on this server.");
  h.say(ada, "setting UplinkHelmetLink false");
  expect(ask(h, "view", me.pid, ref, { helmet: true })[0]).toBe("A helmet does not open the view on this server: use a desk.");
  expect(ask(h, "view", me.pid, ref, { helmet: false })[0]).toBe("");
});

test("a survivor alone owns its dish: it fires and says who may look", () => {
  const { h, ada, me } = dishCamp({ tribe: undefined, rules: { UplinkIonCannonEnabled: true } });
  const ref = litDish(h, ada);
  expect(h.host.changePermissions(OPERATOR, { op: "grant", group: "Default", permission: "Uplink.ion" })).toBe("");
  expect([h.host.devices.at(ref)!.bag.fire, ask(h, "ion", me.pid, ref)[0]]).toEqual([2, ""]);
  expect(useDevice(h, ada, ref, VIEW, 1)).toBe(RESULT_OK);
  h.run(50);
  expect(h.host.devices.at(ref)!.bag.view).toBe(2);
});

test("a member who leaves the tribe loses its signal and its dishes", () => {
  const { h, ada, at } = dishCamp();
  const bob = survivor(h, "bob", { tribe: "Reds", at: { x: at.x + 1, z: at.z } });
  const ref = litDish(h, ada);
  expect([uplinkOf(bob).signal, uplinkOf(bob).dishes.length]).toEqual([true, 1]);
  h.say(bob, "tribe leave");
  h.run(100);
  expect([uplinkOf(bob).signal, uplinkOf(bob).dishes.length]).toEqual([false, 0]);
  expect(ask(h, "view", record(h, bob).pid, ref)[0]).toBe("That uplink is not your tribe's.");
});

test("a survivor who joins a tribe brings its lit dish's signal to it", () => {
  const { h, ada, at, me } = dishCamp();
  const carl = survivor(h, "carl", { at: { x: at.x + 40, z: at.z }, items: { piece_uplink: 1 } });
  const ref = litDish(h, carl);
  expect(h.host.coverage.linkOf(me.team, at.x + 40, at.z + 4)).toBe(0);
  put(h, carl, { x: at.x + 1, z: at.z });
  h.say(ada, "tribe invite carl");
  h.say(carl, "tribe accept");
  h.run(100);
  expect(h.host.devices.at(ref)!.team).toBe(me.team);
  expect(h.host.coverage.linkOf(me.team, at.x, at.z)).toBe(id(h, ref));
  expect([uplinkOf(ada).signal, uplinkOf(ada).dishes.map((d) => d.state)]).toEqual([true, [UPLINK_LINKED]]);
});

test("allies have signal only while the dish is shared and the server lets them", () => {
  const { h, ada, at, me } = dishCamp();
  const dan = survivor(h, "dan", { tribe: "Greens", at: { x: at.x + 20, z: at.z } });
  const ref = litDish(h, ada);
  const greens = record(h, dan).team;
  h.world.trust.alliances.add(1, me.team);
  h.world.trust.alliances.add(1, greens);
  h.run(100);
  expect(uplinkOf(dan).signal).toBe(false);
  expect(useDevice(h, ada, ref, SHARE)).toBe(RESULT_OK);
  h.run(100);
  expect(uplinkOf(dan).signal).toBe(false);
  h.say(ada, "setting UplinkShareWithAllies true");
  expect(useDevice(h, ada, ref, SHARE)).toBe(RESULT_OK);
  h.run(100);
  expect([uplinkOf(dan).signal, uplinkOf(dan).dishes.length]).toEqual([true, 0]);
  expect(ask(h, "view", record(h, dan).pid, ref)[0]).toBe("");
  expect(useDevice(h, ada, ref, SHARE)).toBe(RESULT_OK);
  h.run(100);
  expect(uplinkOf(dan).signal).toBe(false);
  expect(ask(h, "view", record(h, dan).pid, ref)[0]).toBe("That uplink is not your tribe's.");
});

test("a tribe's own dish serves it before an ally's nearer shared one", () => {
  const { h, ada, at, me } = dishCamp({ rules: { UplinkShareWithAllies: true } });
  const dan = survivor(h, "dan", { tribe: "Greens", at: { x: at.x + 40, z: at.z }, items: { piece_uplink: 1 } });
  const greens = record(h, dan).team;
  h.world.trust.alliances.add(1, me.team);
  h.world.trust.alliances.add(1, greens);
  const reds = litDish(h, ada);
  expect(useDevice(h, ada, reds, SHARE)).toBe(RESULT_OK);
  const own = litDish(h, dan);
  h.run(100);
  // Beside the Reds' shared dish, 40 m from the Greens' own.
  expect(h.host.coverage.linkOf(greens, at.x, at.z + 4)).toBe(id(h, own));
  expect(h.host.coverage.linkOf(me.team, at.x, at.z + 4)).toBe(id(h, reds));
});

test("a survivor that comes back is told its dishes whole", () => {
  const { h, ada } = dishCamp();
  const ref = litDish(h, ada);
  expect(useDevice(h, ada, ref, NAME, 0, "Roof eye")).toBe(RESULT_OK);
  h.ends[0]!.close();
  h.run(200);
  const back = survivor(h, "ada");
  h.run(100);
  expect([uplinkOf(back).signal, uplinkOf(back).dishes.map((d) => [d.id, d.state])]).toEqual([true, [[id(h, ref), UPLINK_LINKED]]]);
  expect(h.host.devices.at(ref)!.name).toBe("Roof eye");
});

test("a restart links a lit dish again and leaves a dark one dark", () => {
  const { h, ada } = dishCamp({ save: true });
  const lit = litDish(h, ada, 3);
  const dark = setDown(h, ada, "core:piece_uplink", 4, 0);
  const next = restart(h);
  const back = survivor(next, "ada");
  next.run(200);
  expect([next.host.coverage.linked(id(next, lit)), next.host.coverage.linked(id(next, dark))]).toEqual([true, false]);
  expect(uplinkOf(back).dishes.map((d) => d.state).sort()).toEqual([UPLINK_OFF, UPLINK_LINKED]);
  expect(uplinkOf(back).signal).toBe(true);
  next.host.shutdown();
});

test("a lit dish picked up gives no signal and leaves its tribe's list", () => {
  const { h, ada } = dishCamp({ rules: { AlwaysAllowStructurePickup: true } });
  const ref = litDish(h, ada, 1);
  const dish = id(h, ref);
  expect(uplinkOf(ada).signal).toBe(true);
  expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_PICKUP)))).toBe(RESULT_OK);
  h.run(100);
  expect([h.host.coverage.linked(dish), uplinkOf(ada).signal, uplinkOf(ada).dishes.length]).toEqual([false, false, 0]);
});

test("with the module off, a dish is set down under a roof and links nothing", async () => {
  expect((await loadModules([], "", "uplink")).map((m) => m.name)).not.toContain("uplink");
  const { h, ada, at } = camp({ tribe: "Reds", items: { piece_uplink: 1 } });
  roof(h, at.x, 3, at.z + 4);
  const ref = setDown(h, ada, "core:piece_uplink", 0, 4);
  feed(h, ref, 2);
  expect(light(h, ada, ref)).toBe(RESULT_OK);
  h.run(200);
  expect([h.host.devices.at(ref), h.host.openSky.watched, uplinkOf(ada).signal, uplinkOf(ada).dishes.length]).toEqual([null, 0, false, 0]);
});

test("the HUD's signal mark shows bars in range, dims and crosses out of it, and is gone without a linked dish", () => {
  const { h, ada, at } = dishCamp({ screen: true, rules: { UplinkRange: 60 } });
  const view = screen(h, ada);
  h.run(200);
  expect(node(view, KEY_SIGNAL)).toBeNull();
  litDish(h, ada);
  expect([node(view, KEY_SIGNAL)?.alpha, node(view, KEY_SIGNAL + 3)?.alpha, node(view, KEY_SIGNAL + 4)]).toEqual([1, 1, null]);
  put(h, ada, { x: at.x + 100, z: at.z });
  h.run(1200);
  expect([node(view, KEY_SIGNAL)?.alpha, node(view, KEY_SIGNAL + 4)?.text]).toEqual([0.3, "×"]);
});

test("UplinkNeedsSky, UplinkWatchedNotice, UplinkSearchEnabled and UplinkIonCannonRadius are live", () => {
  const { h, ada, me } = dishCamp({ rules: { UplinkIonCannonEnabled: true } });
  const ref = litDish(h, ada), d = h.host.devices.at(ref)!;
  // A roof over a lit dish takes its signal, unless the server asks for no sky.
  roof(h, d.x, 3, d.z);
  h.run(100);
  expect(h.host.coverage.linked(d.id)).toBe(false);
  h.say(ada, "setting UplinkNeedsSky false");
  h.run(100);
  expect(h.host.coverage.linked(d.id)).toBe(true);
  expect(h.host.changePermissions(OPERATOR, { op: "grant", group: "Default", permission: "Uplink.ion" })).toBe("");
  // The view's answer says whether a tribe under the eye is told; a search may be turned off; a strike reaches as set.
  expect([ask(h, "view", me.pid, ref)[1].notice, ask(h, "search", me.pid, ref)[0], ask(h, "ion", me.pid, ref)[1].radius]).toEqual([true, "", 10]);
  h.say(ada, "setting UplinkWatchedNotice false");
  h.say(ada, "setting UplinkSearchEnabled false");
  h.say(ada, "setting UplinkIonCannonRadius 25");
  expect([ask(h, "view", me.pid, ref)[1].notice, ask(h, "search", me.pid, ref)[0], ask(h, "ion", me.pid, ref)[1].radius]).toEqual([false, "Searches are off on this server.", 25]);
});
