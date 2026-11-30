// Survivors' emotes on a server in process (server/emote.ts): played, seen by another client, ended by moving; a pair
// begun only when both ask, the two stood face to face and begun on one tick; a dance joined in step.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { EMOTE_PAGES, EmoteMenu } from "../../client/core/ui/emotes.ts";
import { emoteClips } from "../../shared/anim/emote-clips.ts";
import { CMD_EMOTE, RESULT_INVALID } from "../../shared/net/protocol.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { EMOTE_NUMBER, emoteOf } from "../../shared/anim/emotes.ts";
import { AnimState, EMOTE_LEAD, EMOTE_PARTNER } from "../../shared/anim/pose.ts";
import { TAU } from "../../shared/math/scalar.ts";
import { EMOTE_JOIN, EMOTE_PLAY } from "../../server/emote.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { Harness } from "../fixtures/net.ts";
import { camp, proving, send, survivor } from "../kit/kit.ts";

const num = (id: string) => EMOTE_NUMBER.get(id)!;
const clips = emoteClips();
const host = { clips: { clips, index: new Map(clips.map((clip, i) => [clip.id, i])), hash: 0 }, rigs: [] };

/** Two survivors standing `apart` metres from each other on open ground. */
function two(apart = 2) {
  const { h, ada: a, at } = camp({ place: proving(), name: "Ana", host });
  const b = survivor(h, "Bo", { at: { x: at.x + apart, z: at.z } });
  h.run(500);
  return { h, a, b, ea: h.ent(a), eb: h.ent(b) };
}

/** The emote as entity `e`'s word unpacks it. */
const emoteOfEnt = (h: Harness, e: number) => {
  const st = new AnimState();
  st.unpackEmote(h.world.ents.emote[e]!);
  return st;
};

test("an emote plays, reaches another client in the view, and a whole-body one ends when the body moves", () => {
  const { h, a, b, ea } = two();
  a.emote(EMOTE_PLAY, num("robot"));
  h.run(300);
  expect(emoteOfEnt(h, ea).emote).toBe(num("robot"));
  // The other client draws Ana dancing: her emote word is in what Bo's view samples.
  const r = new RemoteSample();
  b.sampleRemote(r);
  const row = [...Array(r.count).keys()].find((i) => r.id[i] === ea);
  expect(row).toBeDefined();
  expect(r.emote[row!]).toBe(h.world.ents.emote[ea]);
  // Moving ends it.
  h.pilots[0]!.moveZ = 1;
  h.run(600);
  h.pilots[0]!.moveZ = 0;
  expect(h.world.ents.emote[ea]).toBe(0);
});

test("a one-shot ends by itself; an upper-body one plays while walking", () => {
  const { h, a, ea } = two();
  a.emote(EMOTE_PLAY, num("wave"));
  h.pilots[0]!.moveZ = 1;
  h.run(400);
  expect(emoteOfEnt(h, ea).emote).toBe(num("wave"));
  h.pilots[0]!.moveZ = 0;
  h.run(3000);
  expect(h.world.ents.emote[ea]).toBe(0);
});

test("a pair begins only when both ask: then face to face, apart as the move wants, on one tick", () => {
  const { h, a, b, ea, eb } = two(2.2);
  const n = num("high_five");
  // Ana asks; Bo is told, and nothing plays yet.
  const before = b.logVersion;
  a.emote(EMOTE_PLAY, n, eb);
  h.run(300);
  expect(h.world.ents.emote[ea]).toBe(0);
  expect(b.log.slice(-(b.logVersion - before)).map((l) => l.text).join(" ")).toContain("would like a high five");
  // Bo answers at Ana.
  b.emote(EMOTE_PLAY, n, ea);
  h.run(200);
  const sa = emoteOfEnt(h, ea), sb = emoteOfEnt(h, eb);
  expect(sa.emote).toBe(n);
  expect(sb.emote).toBe(n);
  expect(sa.emoteStart).toBe(sb.emoteStart);
  expect(sa.emoteRole).toBe(EMOTE_LEAD);
  expect(sb.emoteRole).toBe(EMOTE_PARTNER);
  const ents = h.world.ents;
  const dx = ents.x[eb]! - ents.x[ea]!, dz = ents.z[eb]! - ents.z[ea]!;
  expect(Math.hypot(dx, dz)).toBeCloseTo(emoteOf(n)!.pair!.apart, 1);
  // Each faces the other: +Z is (sin yaw, cos yaw).
  const facing = (e: number) => (ents.yaw[e]! / 65536) * TAU;
  const ya = facing(ea), yb = facing(eb);
  expect(Math.sin(ya) * dx + Math.cos(ya) * dz).toBeGreaterThan(0.6);
  expect(-(Math.sin(yb) * dx + Math.cos(yb) * dz)).toBeGreaterThan(0.6);
  // It plays out and ends for both.
  h.run(3000);
  expect(ents.emote[ea]).toBe(0);
  expect(ents.emote[eb]).toBe(0);
});

test("an invite left unanswered lapses, and a body too far is not asked", () => {
  const { h, a, b, ea, eb } = two(2);
  const n = num("handshake");
  a.emote(EMOTE_PLAY, n, eb);
  h.run(9000);
  b.emote(EMOTE_PLAY, n, ea);
  h.run(300);
  // Bo's answer came too late: it is an invite of its own, and nothing plays.
  expect(h.world.ents.emote[ea]).toBe(0);
  expect(h.world.ents.emote[eb]).toBe(0);
  expect(h.host.emotes.inviteOf(ea)?.from).toBe(eb);
  const far = two(8);
  expect(far.h.host.emotes.request(far.ea, EMOTE_PLAY, n, far.eb)).not.toBe(0);
});

test("joining a dance plays it from the same first tick, in step", () => {
  const { h, a, b, ea, eb } = two(3);
  a.emote(EMOTE_PLAY, num("disco"));
  h.run(1500);
  b.emote(EMOTE_JOIN, 0, ea);
  h.run(300);
  const sa = emoteOfEnt(h, ea), sb = emoteOfEnt(h, eb);
  expect(sb.emote).toBe(num("disco"));
  expect(sb.emoteStart).toBe(sa.emoteStart);
});

artTest("players can choose a ground sit and cannot request a chair sit", () => {
  const { h, a, ea } = two();
  const pack = new URL("../../assets/source/core/humans/human-clips/human-clips.snpk", import.meta.url);
  h.world.anim.addEmotes(parsePack(readFileSync(pack)).clips);
  const menu = new EmoteMenu(), choices = new Set<string>();
  menu.page = EMOTE_PAGES.findIndex(p => p.name === "Rest");
  for (menu.sub = 0; menu.listed().length; menu.sub++) for (const row of menu.listed()) choices.add(row.id);
  expect(choices.has("sit")).toBe(true);
  const listed = h.say(a, "emotes rest").join("\n");
  expect(listed).toContain("sit  rest");
  expect(listed).not.toContain("sit_write");
  for (const id of ["sit_enter", "sit_idle", "sit_talk", "sit_write"]) {
    expect(h.world.anim.emotes[num(id)]).toBeTruthy();
    expect(choices.has(id)).toBe(false);
    expect(h.say(a, `emote ${id}`).join(" ")).toContain(`no emote "${id}"`);
    expect(send(h, a, CMD_EMOTE, w => { w.bits(EMOTE_PLAY, 2); w.u16(num(id)); w.varint(0); })).toBe(RESULT_INVALID);
  }
  h.say(a, "emote sit");
  expect(emoteOfEnt(h, ea).emote).toBe(num("sit"));
  h.host.shutdown();
});

test("the console plays emotes by name and lists them by tag", () => {
  const { h, a, ea } = two();
  expect(h.say(a, "emotes dance").join("\n")).toContain("robot");
  h.say(a, "emote cheer");
  expect(emoteOfEnt(h, ea).emote).toBe(num("cheer"));
  expect(h.say(a, "emote moonwalk").join(" ")).toContain('no emote "moonwalk"');
});
