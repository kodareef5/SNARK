// Every frame of the desk's holds against the desk, and the chair takes as the server slides the feet under it
// (server/rest.ts): the hips stay on the seat, the hands on the keys and the mouse, and nothing goes into the desk.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { Clip } from "../../shared/anim/clip.ts";
import { DESK } from "../../shared/anim/desk.ts";
import { emoteClips } from "../../shared/anim/emote-clips.ts";
import { emoteClipId } from "../../shared/anim/emotes.ts";
import { B_FINGERTIPS_L, B_FINGERTIPS_R, B_HIPS } from "../../shared/anim/human.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { HANDS, deskJoints, intoDesk } from "../fixtures/desk.ts";
import { artTest, fromArt } from "../fixtures/needs-art.ts";

const clips = new Map(emoteClips().map((c) => [c.id, c]));
const clipOf = (id: string): Clip => clips.get(emoteClipId(id))!;
const art = fromArt(() => parsePack(readFileSync(new URL("../../assets/source/core/humans/human-clips/human-clips.snpk", import.meta.url))).clips);

test("in every frame of typing and the mouse the hips are on the seat, the hands over the desk and nothing in it", () => {
  for (const id of ["desk_type", "desk_mouse"]) {
    const c = clipOf(id);
    for (let f = 0; f < c.frames; f++) {
      const at = deskJoints(c, f);
      const off = Math.hypot(...at[B_HIPS]!.map((v, k) => v - DESK.hips[k]!));
      if (off >= 0.01) throw new Error(`${id} frame ${f}: the hips ${off.toFixed(3)} m off the seat`);
      const into = Math.max(...at.map(intoDesk));
      if (into > 0) throw new Error(`${id} frame ${f}: a joint ${into.toFixed(3)} m into the desk`);
      for (const b of HANDS) if (!(at[b]![1] > DESK.top && at[b]![1] < DESK.top + 0.2)) throw new Error(`${id} frame ${f}: a hand joint at ${at[b]![1].toFixed(3)} m`);
    }
  }
});

test("typing keeps the fingers on the laptop's keys, and the mouse hand on the mouse", () => {
  const [x0, x1, z0, z1, top] = DESK.laptop;
  const typing = clipOf("desk_type");
  for (let f = 0; f < typing.frames; f++) {
    for (const b of [B_FINGERTIPS_L, B_FINGERTIPS_R]) {
      const [x, y, z] = deskJoints(typing, f)[b]!;
      expect([x > x0 && x < x1, z > z0 && z < z1, y - top < 0.04]).toEqual([true, true, true]);
    }
  }
  const mouse = clipOf("desk_mouse");
  for (let f = 0; f < mouse.frames; f++) {
    const [x, y, z] = deskJoints(mouse, f)[B_FINGERTIPS_R]!;
    expect([Math.abs(x - DESK.mouse[0]) < 0.06, Math.abs(z - DESK.mouse[2]) < 0.09, y - DESK.mouse[1] < 0.05]).toEqual([true, true, true]);
  }
});

artTest("sitting down and getting up, the feet slid as the hips go back, only a hand brushes under the desktop's edge", () => {
  const hips = (c: Clip, f: number) => -deskJoints(c, f)[B_HIPS]![2] + DESK.hips[2];
  for (const [id, rising] of [["sit_enter", false], ["sit_exit", true]] as const) {
    const c = art!.clips[art!.index.get(`human/emote/${id}`)!]!;
    const first = hips(c, 0), last = hips(c, c.frames - 1);
    const standing = rising ? last : first, sitting = rising ? first : last;
    // As server/rest.ts slides them: from half the hips' travel back of the seat, to the seat.
    const behind = Math.abs(sitting - standing) / 2;
    let worst = 0;
    for (let f = 0; f < c.frames; f++) {
      const u = Math.max(0, Math.min(1, (hips(c, f) - standing) / (sitting - standing)));
      const at = deskJoints(c, f, behind * (1 - u));
      at.forEach((p, b) => {
        const into = intoDesk(p);
        if (into > 0 && !HANDS.includes(b)) throw new Error(`${id} frame ${f}: joint ${b} ${into.toFixed(3)} m into the desk`);
        worst = Math.max(worst, into);
      });
    }
    expect(worst).toBeLessThan(0.04);
  }
});
