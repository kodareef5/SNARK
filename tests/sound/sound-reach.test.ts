// The client's sound file holds the sounds a cue the game fires can reach, and the sound board's loose file the rest;
// and which occasions the game fires no sheet answers.

import { expect } from "bun:test";
import { relative, sep } from "node:path";
import { coverage } from "../../client/core/sound/coverage.ts";
import { BOARD_CUES, ownerClass } from "../../shared/sound/cues.ts";
import { soundsHeard } from "../../shared/sound/reach.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { SOURCE } from "../../tools/art/source.ts";
import { findSheets } from "../../tools/pack/sound.ts";
import { test } from "../fixtures/needs-art.ts";
import { coreRegistry } from "../fixtures/world.ts";

const sheets = findSheets(), reg = coreRegistry();
const ids = sheets.flatMap((s) => Object.keys(s.sheet.sounds).map((name) => `${s.owner}/sound/${name}`));
const heard = soundsHeard(ids, reg);

test("the shipped sounds include the cues fired during driving and collisions", () => {
  for (const id of ["core:rex/sound/roar", "core:dodo/sound/call", "core:dodo/sound/peck", "core:surface/sound/step/grass", "core:body/sound/eat", "core:structure/sound/fire/out", "core:weapon/sound/fire/pistol", "core:ui/sound/click", "core:world/sound/bed/jungle/day", "core:helicopter/sound/engine/idle", "core:helicopter/sound/wash", "core:boat/sound/hull/slow", "core:survivor/sound/voice/male/hurt", "core:vehicle/sound/engine/idle", "core:vehicle/sound/engine/start", "core:vehicle/sound/tire/roll/asphalt", "core:vehicle/sound/crash/heavy", "core:vehicle/sound/horn", "core:boat/sound/horn", "core:vehicle/sound/shift", "core:truck/sound/reverse", "core:helicopter/sound/flyby", "core:plane/sound/touchdown", "core:voices/sound/gibberish/nigerian_woman", "core:crowd/sound/walla/small/day", "core:crowd/sound/walla/market/day", "core:crowd/sound/panic"]) {
    expect(ids).toContain(id);
    expect(heard.has(id)).toBe(true);
  }
});

test("unused vehicle and survivor sounds stay out; voice and on-air banks ship whole", () => {
  // A vehicle is asked only the vehicle cues: the helicopter's alarm and landing are not a creature's startle and landing.
  for (const id of ["core:helicopter/sound/alarm", "core:helicopter/sound/land", "core:truck/sound/engine/brake", "core:survivor/sound/voice/male/cough"]) {
    expect(ids).toContain(id);
    expect(heard.has(id)).toBe(false);
  }
  expect([...heard].some((id) => id.startsWith("core:spino/"))).toBe(true);
  expect([...heard].some((id) => id.startsWith("core:allosaur/"))).toBe(false);
  // People speak every line of the voice bank in every voice (client/core/sound/people.ts).
  const bank = ids.filter((id) => id.startsWith("core:voices/"));
  expect(bank.length).toBeGreaterThan(700);
  expect([...heard].filter((id) => id.startsWith("core:voices/")).sort()).toEqual(bank.sort());
  // The radio may play any on-air line in its hour (client/core/sound/radio.ts).
  const onair = ids.filter((id) => id.startsWith("core:onair/"));
  expect(onair.length).toBeGreaterThan(300);
  expect([...heard].filter((id) => id.startsWith("core:onair/")).sort()).toEqual(onair.sort());
  // The loose file keeps what nothing asks: every sound of a creature with no definition.
  const defined = new Set(reg.defs.flatMap((d) => (d ? [d.id] : [])));
  const loose = sheets.filter((s) => s.dir.includes(`${sep}creatures${sep}`) && !defined.has(s.owner));
  expect(loose.map((s) => s.owner)).toContain("core:allosaur");
  for (const s of loose) expect([...heard].filter((id) => id.startsWith(`${s.owner}/`))).toEqual([]);
});

test("a skateboard's tricks ship, and no other vehicle is asked them", () => {
  for (const cue of BOARD_CUES) expect(heard.has(`core:skateboard/sound/${cue.slice("vehicle/".length)}`)).toBe(true);
  expect(heard.has("core:skateboard/sound/crash/light")).toBe(true);
  expect(heard.has("core:helicopter/sound/land")).toBe(false);
});

test("the occasions no sheet answers: shots no hold fires, pump, a station at work", () => {
  const places = new Map(sheets.map((s) => [s.owner, relative(SOURCE, s.dir).split(sep)[1] ?? ""]));
  const classOf = (o: string): string => ownerClass(reg.defs[reg.index.get(o) ?? -1] ?? null, false, places.get(o) ?? "");
  const making = (f: string): boolean => !f.startsWith("{") && existsSync(join(SOURCE, "core/sfx", f.slice(f.indexOf(":") + 1, f.indexOf("/")), "sound/brief.json")) && !ids.some((id) => id.startsWith(`${f.slice(0, f.indexOf("/"))}/sound/`));
  const silent = coverage(ids, classOf).rows.filter((r) => !r.shared && r.owners.length === 0 && !r.cue.status.startsWith("waits:") && !(r.cue.falls.length > 0 && r.cue.falls.every(making)));
  // A shot is a gun's report or a bow's release (actions.ts). A station at work waits for its take (the crafting
  // brief's run slots); the fabricator alone hums by its name.
  expect(silent.map((r) => `${r.key} ${r.cue.status}`)).toEqual([...["hands", "tool", "spear", "bow", "throw"].map((h) => `fire/${h} fire`), "pump fire", "station/run fire"]);
  // The listing asks no weapon by name; the pump-action finds its pump under the shared family's name, by its kind.
  expect(heard.has("core:weapon/sound/pump/shotgun")).toBe(true);
});
