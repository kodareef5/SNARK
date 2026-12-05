import { expect, test } from "bun:test";
import tv from "../../modules/tv.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { STRUCT_UNITS } from "../../shared/coords.ts";
import { ROW_BUTTON, ROW_LIST, ROW_TEXT, type WirePanel } from "../../shared/net/panel.ts";
import { writeHang } from "../../shared/net/place.ts";
import { CMD_PLACE, CMD_STRUCT, RESULT_DENIED, RESULT_LOCKED, RESULT_OK, RESULT_PIN } from "../../shared/net/protocol.ts";
import { SOURCE_CHANNEL, SOURCE_DEFAULT, SOURCE_OFF, channelKey, sourceWord } from "../../shared/video/source.ts";
import { STRUCT_LOCK, STRUCT_PIN, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { hangOn, useDevice } from "../fixtures/device-kinds.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { NORTH, join, start } from "../fixtures/slots.ts";
import { panelOf } from "../fixtures/teleport.ts";
import { camp, count, restart, send, survivor } from "../kit/kit.ts";

const OPEN = 0, NAME = 1, POWER = 2, TUNE = 3, STANDING = 4;
const TV = "core:piece_tv_wall";

const ownerControls = (p: WirePanel) => p.rows.flatMap((r) => r.type !== ROW_TEXT && (r.action === NAME || r.action === POWER) ? [r.action] : []);

function room(save = false) {
  const { h, ada, me, at } = camp({ tribe: "Broadcasters", save, items: { [TV]: 2 }, host: { modules: [tv] } });
  const floor = start(h.world, h.reg.index.get("core:foundation_wood")!, at.x + 2, at.y + 0.1875, at.z, 0, me.team);
  const wall = join(h.world, floor, h.reg.index.get("core:wall_wood")!, NORTH, 0, 10000);
  const t = h.world.structs.chunks[wall >>> 16]!, slot = wall & 65535;
  const x = t.x[slot]!, y = t.y[slot]!, z = t.z[slot]!;
  const near = { x, z: z + 1.5 };
  h.world.ents.setPosition(h.ent(ada), x, h.world.hf.heightAt(x, near.z), near.z);
  const ref = hangOn(h, ada, TV, wall, x - 0.7, y, z + 0.1);
  const offered = ["TV spots", "News"];
  h.host.screenSources.library = { offered: () => offered, standing: () => "TV spots" };
  h.run(100);
  const source = () => h.world.structs.chunks[ref >>> 16]?.screenSource?.get(ref & 65535) ?? SOURCE_DEFAULT;
  const act = (who: ClientSession, action: number, arg = 0, text = "") => {
    const code = useDevice(h, who, ref, action, arg, text);
    h.run(100);
    return code;
  };
  return { h, ada, wall, x, y, z, near, ref, offered, source, act };
}

test("a TV saves its channel, shows its state and throttles changes per set", () => {
  const { h, ada, ref, source, act } = room(true);
  expect(act(ada, OPEN)).toBe(RESULT_OK);
  const rows = panelOf(ada)!.rows;
  expect(rows).toContainEqual({ type: ROW_TEXT, text: "Showing TV spots." });
  const list = rows.find((r) => r.type === ROW_LIST)!;
  expect(list.items.map((it) => it.text)).toEqual(["TV spots", "News"]);
  expect(act(ada, TUNE, channelKey("News") | 0)).toBe(RESULT_OK);
  const tuned = sourceWord(SOURCE_CHANNEL, channelKey("News"));
  expect(source()).toBe(tuned);
  expect(act(ada, POWER)).toBe(RESULT_OK);
  expect(source()).toBe(tuned);
  h.run(1100);
  expect(act(ada, POWER)).toBe(RESULT_OK);
  expect(source()).toBe(SOURCE_OFF);
  h.run(1100);
  expect(act(ada, POWER)).toBe(RESULT_OK);
  expect(source()).toBe(tuned);
  const reboot = restart(h);
  reboot.run(200);
  expect(reboot.host.devices.at(ref)?.bag).toMatchObject({ on: true, channel: "News" });
  expect(reboot.world.structs.chunks[ref >>> 16]?.screenSource?.get(ref & 65535)).toBe(tuned);
  reboot.host.shutdown();
});

test("an unlocked TV lets guests tune while its tribe keeps the name and power", () => {
  const { h, ada, near, ref, act, source } = room();
  const bob = survivor(h, "bob", { at: near, tribe: "Voyagers" });
  expect(act(bob, OPEN)).toBe(RESULT_OK);
  expect(ownerControls(panelOf(bob)!)).toEqual([]);
  expect(act(bob, NAME, 0, "Changed")).toBe(RESULT_OK);
  expect(act(bob, POWER)).toBe(RESULT_OK);
  expect(h.host.devices.at(ref)?.name).toBe("");
  expect(h.host.devices.at(ref)?.bag.on).toBe(true);
  expect(act(bob, TUNE, channelKey("News") | 0)).toBe(RESULT_OK);
  expect(source()).toBe(sourceWord(SOURCE_CHANNEL, channelKey("News")));
  expect(ownerControls(panelOf(bob)!)).toEqual([]);
  h.run(1100);
  expect(act(ada, NAME, 0, "Den")).toBe(RESULT_OK);
  expect(act(ada, OPEN)).toBe(RESULT_OK);
  const panel = panelOf(ada)!;
  expect(panel.title).toBe("Den");
  expect(ownerControls(panel)).toEqual([NAME, POWER]);
  h.host.shutdown();
});

test("a TV lock admits its tribe and a PIN admits a guest to tune", () => {
  const { h, ada, near, ref, act, source } = room();
  const bob = survivor(h, "bob", { at: near, tribe: "Voyagers" });
  expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_LOCK)))).toBe(RESULT_OK);
  expect(act(bob, TUNE, channelKey("News") | 0)).toBe(RESULT_LOCKED);
  expect(source()).toBe(SOURCE_DEFAULT);
  expect(act(ada, TUNE, channelKey("News") | 0)).toBe(RESULT_OK);
  expect(source()).toBe(sourceWord(SOURCE_CHANNEL, channelKey("News")));
  expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_PIN), w.u16(4815)))).toBe(RESULT_OK);
  expect(act(bob, STANDING)).toBe(RESULT_PIN);
  expect(send(h, bob, CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_USE), w.u16(4815)))).toBe(RESULT_OK);
  h.run(1100);
  expect(act(bob, POWER)).toBe(RESULT_OK);
  expect(act(bob, STANDING)).toBe(RESULT_OK);
  expect(source()).toBe(SOURCE_DEFAULT);
  expect(h.host.devices.at(ref)?.bag).toMatchObject({ on: true, channel: "" });
  h.host.shutdown();
});

test("turning TVs off blocks placement and tuning until service resumes", () => {
  const { h, ada, wall, x, y, z, ref, source, act } = room();
  expect(act(ada, TUNE, channelKey("News") | 0)).toBe(RESULT_OK);
  const tuned = sourceWord(SOURCE_CHANNEL, channelKey("News"));
  expect(source()).toBe(tuned);
  expect(h.host.setSetting("TvEnabled", "false")).toBe("");
  h.run(1100);
  expect(source()).toBe(SOURCE_OFF);
  expect(act(ada, OPEN)).toBe(RESULT_OK);
  expect(panelOf(ada)!.rows).toEqual([{ type: ROW_TEXT, text: "TVs are off on this server." }]);
  expect(act(ada, STANDING)).toBe(RESULT_OK);
  expect(h.host.devices.at(ref)?.bag.channel).toBe("News");
  takeInHand(h, ada, h.reg.index.get(TV)!);
  const at = [x + 0.7, y, z + 0.1].map((n) => Math.round(n * STRUCT_UNITS));
  const place = () => send(h, ada, CMD_PLACE, (w) => writeHang(w, 0, wall, at[0]!, at[1]!, at[2]!));
  expect(place()).toBe(RESULT_DENIED);
  expect(count(h, ada, TV)).toBe(1);
  expect(h.host.setSetting("TvEnabled", "true")).toBe("");
  h.run(100);
  expect(source()).toBe(tuned);
  expect(place()).toBe(RESULT_OK);
  expect(count(h, ada, TV)).toBe(0);
  h.host.shutdown();
});

test("a TV tunes from its second page and falls back when that channel is deleted", () => {
  const { h, ada, offered, source, act } = room();
  offered.push("Three", "Four", "Five", "Six", "Seven", "Eight", "Nine");
  expect(act(ada, OPEN)).toBe(RESULT_OK);
  const first = panelOf(ada)!.rows;
  expect(first.find((r) => r.type === ROW_LIST)!.items.map((it) => it.text)).toEqual(offered.slice(0, 8));
  const more = first.find((r) => r.type === ROW_BUTTON && r.label === "More channels");
  if (more?.type !== ROW_BUTTON) throw new Error("Missing next page button");
  expect(act(ada, more.action, more.arg)).toBe(RESULT_OK);
  const second = panelOf(ada)!.rows;
  const list = second.find((r) => r.type === ROW_LIST)!;
  expect(list.items.map((it) => it.text)).toEqual(["Nine"]);
  const pick = list.items[0]!.arg;
  expect(act(ada, list.action, pick)).toBe(RESULT_OK);
  expect(source()).toBe(sourceWord(SOURCE_CHANNEL, channelKey("Nine")));
  offered.pop();
  h.run(1100);
  expect(act(ada, OPEN)).toBe(RESULT_OK);
  expect(panelOf(ada)!.rows).toContainEqual({ type: ROW_TEXT, text: "Showing TV spots." });
  expect(act(ada, list.action, pick)).toBe(RESULT_OK);
  expect(ada.log.some((l) => l.text === "That channel is no longer available.")).toBe(true);
  expect(act(ada, STANDING)).toBe(RESULT_OK);
  expect(source()).toBe(SOURCE_DEFAULT);
  h.host.shutdown();
});
