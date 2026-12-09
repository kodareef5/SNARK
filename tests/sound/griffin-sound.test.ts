// What the griffin is heard by (assets/source/core/creatures/griffin/sound): a sound of its own for each occasion the
// game fires for it, for each idle it plays, and for each cue its flight and combat fire.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { GROUND_NAMES } from "../../client/core/sound/ground.ts";
import { SOAR_CUES } from "../../client/core/sound/soar.ts";
import { CUES, KEYS, candidates, cueKey } from "../../shared/sound/cues.ts";
import { rig } from "../fixtures/griffin.ts";
import { artTest } from "../fixtures/needs-art.ts";

const folder = "assets/source/core/creatures/griffin/sound/";
const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const sheet = JSON.parse(read(`${folder}sounds.json`)).sounds as Record<string, { loop?: boolean; takes: { file: string }[] }>;
/** The griffin's own sound for a cue, by its name, or undefined where it would fall back on a shared one. */
const own = (key: string): string | undefined => candidates("core:griffin", KEYS[cueKey(key)]!).map((c) => c.id.split("/sound/")).find(([owner, name]) => owner === "core:griffin" && name! in sheet)?.[1];

test("each occasion the game fires for the griffin has a sound of its own", () => {
  const fired = ["call", "startled", "hurt", "death", "attack", "land", "torpor_in", "torpor_out", "eat", "thump", "chase", "growl", "roar", "flap"];
  for (const key of [...fired, ...GROUND_NAMES.map((g) => `step/${g}`)]) expect([key, own(key) !== undefined]).toEqual([key, true]);
  // Stone has the talons' click; the roar is its call.
  expect([own("step/stone"), own("step/grass"), own("roar")]).toEqual(["step/stone", "step", "call"]);
});

test("each cue its flight and combat fire has a sound, looped where the cue loops", () => {
  const fired = CUES.filter((c) => (SOAR_CUES as readonly string[]).includes(c.name));
  expect(fired.map((c) => [c.name, c.status])).toEqual(SOAR_CUES.map((name) => [name, "fire"]));
  for (const c of fired) expect([c.name, c.name in sheet, sheet[c.name]?.loop === true]).toEqual([c.name, true, c.loop === true]);
  // Lying knocked out, it breathes.
  expect(sheet.snore?.loop).toBe(true);
});

artTest("each idle clip has a sound under its name, or under its word", () => {
  const idles = [...rig.clips.keys()].filter((name) => /^idle_\w+$/.test(name));
  expect(idles.length).toBeGreaterThan(0);
  for (const name of idles) expect([name, name in sheet || name.replace(/^idle_/, "") in sheet]).toEqual([name, true]);
});

test("the art archive list and the recipes hold the takes the sheet names, and no other", () => {
  const named = [...new Set(Object.values(sheet).flatMap((sound) => sound.takes.map((take) => take.file)))].sort();
  const listed = read("distribution/source-files.txt").trimEnd().split("\n").filter((line) => line.startsWith(folder)).map((line) => line.slice(folder.length));
  expect(listed.sort()).toEqual(named);
  expect(Object.keys(JSON.parse(read(`${folder}recipes.json`)).takes).sort()).toEqual(named);
});
