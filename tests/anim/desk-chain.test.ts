// The desk's chain (shared/anim/emotes.ts) and its holds written in code (shared/anim/emote-clips.ts): appended after
// every other emote, three holds at most, the chair takes borrowed from the library, and the hands on the laptop and the
// mouse with the hips on the chair's seat. Every frame is looked at in desk-chain.slow.test.ts.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Pose, sampleClip, type Clip } from "../../shared/anim/clip.ts";
import { DESK, SEATED_HIPS } from "../../shared/anim/desk.ts";
import { AUTHORED_EMOTES, emoteClips } from "../../shared/anim/emote-clips.ts";
import { bedCarriesBody, emotePose } from "../../shared/anim/emote.ts";
import { CHAINS, EMOTES, EMOTE_NUMBER, LIBRARY_EMOTES, emoteClipId, emoteOf } from "../../shared/anim/emotes.ts";
import { B_HIPS, HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { HANDS, deskJoints, intoDesk } from "../fixtures/desk.ts";
import { artTest, fromArt } from "../fixtures/needs-art.ts";

const ROWS = ["desk_enter", "desk_idle", "desk_type", "desk_mouse", "desk_exit"];
const clips = new Map(emoteClips().map((c) => [c.id, c]));
const clipOf = (id: string): Clip => clips.get(emoteClipId(id))!;
const art = fromArt(() => parsePack(readFileSync(new URL("../../assets/source/core/humans/human-clips/human-clips.snpk", import.meta.url))).clips);

test("the desk's rows come after every other emote, so none before them changes its number", () => {
  const first = EMOTE_NUMBER.get("desk_enter")!;
  expect(EMOTES.slice(first - 1, first - 1 + ROWS.length).map((e) => e.id)).toEqual(ROWS);
  expect(EMOTES.slice(0, first - 1).some((e) => e.chain?.family === "desk")).toBe(false);
  for (const id of ROWS) expect(emoteOf(EMOTE_NUMBER.get(id)!)?.chain?.family).toBe("desk");
});

test("the desk sits as the chair takes do, holds at most three things, and its chair carries the body", () => {
  const desk = CHAINS.desk;
  expect([desk.enter, desk.exit].map((n) => EMOTES[n - 1]!.id)).toEqual(["desk_enter", "desk_exit"]);
  expect(desk.holds.map((n) => EMOTES[n - 1]!.id)).toEqual(["desk_idle", "desk_type", "desk_mouse"]);
  expect(desk.holds.length).toBeLessThanOrEqual(3);
  expect(["desk_enter", "desk_idle", "desk_exit"].map(emoteClipId)).toEqual(["human/emote/sit_enter", "human/emote/sit_idle", "human/emote/sit_exit"]);
  expect(["desk_type", "desk_mouse"].every((id) => AUTHORED_EMOTES.includes(id) && !LIBRARY_EMOTES.has(id) && clips.has(emoteClipId(id)))).toBe(true);
  for (const id of ROWS) expect(bedCarriesBody(EMOTE_NUMBER.get(id)!)).toBe(true);
});

artTest("the library's chair takes resolve, and sit_idle's hips are where the desk puts the seat", () => {
  for (const id of ["desk_enter", "desk_idle", "desk_exit"]) expect(art!.index.has(emoteClipId(id))).toBe(true);
  const idle = art!.clips[art!.index.get(emoteClipId("desk_idle"))!]!;
  const pose = new Pose(HUMAN_BONES), solved = new Solved(HUMAN_BONES);
  sampleClip(idle, 0, pose);
  solve(HUMAN, pose, solved);
  const p = solved.pos;
  expect(Math.hypot(p[B_HIPS * 3]! - SEATED_HIPS[0], p[B_HIPS * 3 + 1]! - SEATED_HIPS[1], p[B_HIPS * 3 + 2]! - SEATED_HIPS[2])).toBeLessThan(0.01);
});

test("typing and the mouse: the hips on the seat, the hands on the keys and the mouse, nothing in the desk", () => {
  for (const id of ["desk_type", "desk_mouse"]) {
    const at = deskJoints(clipOf(id), 0);
    expect(Math.hypot(...at[B_HIPS]!.map((v, k) => v - DESK.hips[k]!))).toBeLessThan(0.01);
    expect(Math.max(...at.map(intoDesk))).toBeLessThanOrEqual(0);
    // Every hand joint over the desktop, and none more than a hand's height above what it rests on.
    for (const b of HANDS) expect([at[b]![1] > DESK.top, at[b]![1] < DESK.top + 0.2]).toEqual([true, true]);
  }
});

test("a hold that follows another fades from it: on its first tick it is the one it left", () => {
  const anim: (Clip | null)[] = [];
  for (const id of ["desk_type", "desk_mouse"]) anim[EMOTE_NUMBER.get(id)!] = clipOf(id);
  const st = new AnimState(), tick = 1234;
  st.emote = EMOTE_NUMBER.get("desk_mouse")!;
  st.emoteStart = tick;
  st.emoteRole = CHAINS.desk.holds.indexOf(EMOTE_NUMBER.get("desk_type")!) + 1;
  const blended = new Pose(HUMAN_BONES), typing = new Pose(HUMAN_BONES);
  expect(emotePose(anim, st, tick, blended)).toBe(1);
  sampleClip(clipOf("desk_type"), tick, typing);
  for (let k = 0; k < typing.rot.length; k++) expect(blended.rot[k]!).toBeCloseTo(typing.rot[k]!, 4);
});
