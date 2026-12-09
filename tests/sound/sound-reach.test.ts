// The client's sound file holds the sounds a cue the game fires can reach, and the sound board's loose file the rest;
// and which occasions the game fires no sheet answers.

import { expect } from "bun:test";
import { coverage } from "../../client/core/sound/coverage.ts";
import { soundsHeard } from "../../shared/sound/reach.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { SOURCE } from "../../tools/art/source.ts";
import { findSheets } from "../../tools/pack/sound.ts";
import { test } from "../fixtures/needs-art.ts";
import { coreRegistry } from "../fixtures/world.ts";

const ids = findSheets().flatMap((s) => Object.keys(s.sheet.sounds).map((name) => `${s.owner}/sound/${name}`));
const heard = soundsHeard(ids, coreRegistry());

test("the shipped sounds include the cues fired during driving and collisions", () => {
  for (const id of ["core:rex/sound/roar", "core:dodo/sound/call", "core:dodo/sound/peck", "core:surface/sound/step/grass", "core:body/sound/eat", "core:structure/sound/fire/out", "core:weapon/sound/fire/pistol", "core:ui/sound/click", "core:world/sound/bed/jungle/day", "core:helicopter/sound/engine/idle", "core:helicopter/sound/wash", "core:boat/sound/hull/slow", "core:survivor/sound/voice/male/hurt", "core:vehicle/sound/engine/idle", "core:vehicle/sound/engine/start", "core:vehicle/sound/tire/roll/asphalt", "core:vehicle/sound/crash/heavy"]) {
    expect(ids).toContain(id);
    expect(heard.has(id)).toBe(true);
  }
});

test("unused vehicle cues and unrequested voices stay out of the game bank", () => {
  // A vehicle is asked only the vehicle cues: the helicopter's alarm and landing are not a creature's startle and landing.
  for (const id of ["core:helicopter/sound/flyby", "core:helicopter/sound/alarm", "core:helicopter/sound/land", "core:plane/sound/touchdown", "core:truck/sound/engine/brake", "core:boat/sound/horn", "core:survivor/sound/voice/male/cough", "core:vehicle/sound/horn"]) {
    expect(ids).toContain(id);
    expect(heard.has(id)).toBe(false);
  }
  expect([...heard].some((id) => id.startsWith("core:spino/"))).toBe(true);
  expect([...heard].some((id) => id.startsWith("core:allosaur/"))).toBe(false);
  // The voice bank is reached only by what an emote says as it begins, five lines in a man's voice and a woman's
  // (shared/sound/cues.ts).
  const lines = ["greet", "yes", "no", "laugh", "cheer"].flatMap((line) => [`core:voices/sound/${line}/american_man`, `core:voices/sound/${line}/american_woman`]);
  expect([...heard].filter((id) => id.startsWith("core:voices/")).sort()).toEqual(lines.sort());
  expect(heard.size).toBeLessThan(ids.length / 4);
});

test("every occasion fired is answered but another's hurt and knock-out, the pump, and takes being made", () => {
  // An owner briefed whose sheet has not come (the city's, being made) is waited for, as a feature is.
  const making = (f: string): boolean => !f.startsWith("{") && existsSync(join(SOURCE, "core/sfx", f.slice(f.indexOf(":") + 1, f.indexOf("/")), "sound/brief.json")) && !ids.some((id) => id.startsWith(`${f.slice(0, f.indexOf("/"))}/sound/`));
  const silent = coverage(ids).rows.filter((r) => !r.shared && r.owners.length === 0 && !r.cue.status.startsWith("waits:") && !(r.cue.falls.length > 0 && r.cue.falls.every(making)));
  expect(silent.map((r) => `${r.key} ${r.cue.status}`)).toEqual(["hurt/other gap", "knocked_out/other gap", "pump fire"]);
  // The listing asks no weapon by name; the shotgun finds its pump under the shared family's name.
  expect(heard.has("core:weapon/sound/pump/shotgun")).toBe(true);
});
