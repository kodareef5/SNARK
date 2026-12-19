// The sound catalogue and what reads it: the cues and their fallbacks, the resolver, the mixer's pools, flat and looping
// voices, the producers of survivors, building and the world, the loops that fade, and the board's coverage.

import { expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VARIANTS, CUES, KEYS, candidates, cueFaults, cueKey, vehicleFamilies } from "../../shared/sound/cues.ts";
import { AnimState, CUE_ROAR, MATING_STEPS } from "../../shared/anim/pose.ts";
import { MODE_SWIM } from "../../shared/sim/character.ts";
import { V_COUNT, V_OXYGEN, Vitals } from "../../shared/sim/vitals.ts";
import { buildProvingHeightfield } from "../../shared/world/proving.ts";
import { GONE_DESTROYED } from "../../shared/world/structures.ts";
import { EVENT_HIT, EVENT_HURT, EVENT_KILL, EVENT_SHOT, EVENT_WHISTLE, ORDER_ATTACK } from "../../shared/net/protocol.ts";
import { makeHandle } from "../../shared/ids.ts";
import { ACT_RELOAD, ACT_SWING, HOLD_HANDS, poseHold } from "../../shared/sim/weapon.ts";
import { ZONE_NONE, ZONE_TORSO } from "../../shared/anim/human.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { GEAR_HELD } from "../../shared/sim/entities.ts";
import { RemoteSample, type CombatEvent } from "../../client/core/session.ts";
import { ActionSounds, type OwnState } from "../../client/core/sound/actions.ts";
import { EMOTE_NUMBER, EMOTES } from "../../shared/anim/emotes.ts";
import { EMOTE_LINES, type Bark } from "../../shared/sound/voices.ts";
import { BodySounds, type Hear } from "../../client/core/sound/bodies.ts";
import { BuildSounds } from "../../client/core/sound/build.ts";
import { PropSounds } from "../../client/core/sound/props.ts";
import { BALL_CAUGHT, BALL_POP, BALL_SHUTS, BALL_STREAM } from "../../client/core/soul-show.ts";
import { coverage } from "../../client/core/sound/coverage.ts";
import { FLAT, KIND_UI, KIND_VOCAL, LOOP, Mixer, VOICES } from "../../client/core/sound/mixer.ts";
import { distanceGain } from "../../client/core/sound/place.ts";
import { START_FIELDS, SoundPacket, type SoundSink } from "../../client/core/sound/packet.ts";
import { Resolver } from "../../client/core/sound/resolve.ts";
import { Sounds, type SoundView } from "../../client/core/sound/sounds.ts";
import { WORLD_LOOPS, WorldSounds } from "../../client/core/sound/world.ts";
import { SplashSounds } from "../../client/core/sound/splashes.ts";
import { WaterHitRing } from "../../client/core/water-hits.ts";
import { soundsHeard } from "../../shared/sound/reach.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { buildSounds, findSheets, writeWav } from "../../tools/pack/sound.ts";
import { FakeNet } from "../fixtures/assetnet.ts";
import { chirp } from "../fixtures/sounds.ts";
import { coreRegistry } from "../fixtures/world.ts";
import type { ItemDef } from "../../shared/content/defs.ts";

const reg = coreRegistry();
const hf = buildProvingHeightfield();

test("the catalogue is sound: no name twice, every variable known, every fallback an owner and a name", () => {
  expect(cueFaults()).toEqual([]);
  expect(KEYS.length).toBeGreaterThan(200);
  expect(() => cueKey("step/lava")).toThrow();
  // The owner's own sound first, then the fallbacks with their variables filled and their rates.
  expect(candidates("core:rex", KEYS[cueKey("step/sand")]!).map((c) => c.id)).toEqual(["core:rex/sound/step/sand", "core:rex/sound/step", "core:rex/sound/step/grass", "core:surface/sound/step/sand"]);
  expect(candidates("core:rex", KEYS[cueKey("death")]!).at(-1)).toEqual({ id: "core:rex/sound/hurt", rate: 0.88 });
  // A weapon's sound is its own, else its shared family's under its name, before that of how it is held.
  expect(candidates("core:shotgun", KEYS[cueKey("fire/rifle")]!).map((c) => c.id)).toEqual(["core:shotgun/sound/fire/rifle", "core:shotgun/sound/fire", "core:weapon/sound/fire/shotgun", "core:weapon/sound/fire/rifle"]);
});

test("a vehicle is heard by its own sounds, then its families' nearest first, then the shared car's", () => {
  // A family is found by the vehicle's id or an alias; one that names none is heard by core:vehicle.
  expect(vehicleFamilies("core:compact", ["compact", "car"])).toEqual(["core:smallcar"]);
  expect(vehicleFamilies("core:hovercraft")).toEqual([]);
  expect(vehicleFamilies("core:heli")).toEqual(["core:helicopter"]);
  expect(vehicleFamilies("core:runabout", ["Speed-boat", "speedboat"])).toEqual(["core:speedboat", "core:boat"]);
  const jet = vehicleFamilies("core:runabout", ["speedboat"]);
  expect(candidates("core:runabout", KEYS[cueKey("vehicle/horn")]!, jet).map((c) => c.id)).toEqual(["core:runabout/sound/vehicle/horn", "core:runabout/sound/horn", "core:speedboat/sound/horn", "core:boat/sound/horn", "core:vehicle/sound/horn"]);
  expect(candidates("core:compact", KEYS[cueKey("engine/idle")]!).map((c) => c.id)).toEqual(["core:compact/sound/engine/idle", "core:vehicle/sound/engine/idle"]);
  // A family's own occasion has no shared car's sound behind it.
  expect(candidates("core:heli", KEYS[cueKey("vehicle/flyby")]!, ["core:helicopter"]).at(-1)!.id).toBe("core:helicopter/sound/flyby");
  const r = new Resolver(new Map([["core:boat/sound/horn", 4], ["core:vehicle/sound/horn", 9]]));
  expect(r.find(r.owner("core:runabout", jet), cueKey("vehicle/horn"))).toBe(4);
  expect(r.find(r.owner("core:compact"), cueKey("vehicle/horn"))).toBe(9);
});

test("every occasion the client fires by a literal name is in the catalogue, and so is every screen the interface names", () => {
  const dir = join(import.meta.dir, "../../client/core/sound");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
    for (const m of readFileSync(join(dir, f), "utf8").matchAll(/cueKey\("([^"]+)"\)/g)) {
      expect(() => cueKey(m[1]!)).not.toThrow();
      // The client's sound file holds only what a fired cue reaches (shared/sound/reach.ts).
      expect(`${m[1]} ${KEYS[cueKey(m[1]!)]!.cue.status}`).not.toMatch(/ waits:/);
    }
  }
  const ui = readFileSync(join(import.meta.dir, "../../client/core/ui/ui.ts"), "utf8");
  for (const m of ui.matchAll(/this\.hear\?\.\("([^"]+)"\)/g)) expect(() => cueKey(m[1]!)).not.toThrow();
  for (const s of ["inventory", "map", "character", "options"]) expect(VARIANTS.screen).toContain(s);
  // Each status says what the game does now; a cue that waits names its feature.
  for (const c of CUES) expect(c.status).toMatch(/^(built|fire|hook|gap|waits:[A-Za-z0-9]+)$/);
});

test("a shark breaks the surface with a lower splash and enters with a heavy one", () => {
  const kind = reg.index.get("core:great_white_shark")!, ring = new WaterHitRing();
  const heard: [string, number][] = [], sounds = new SplashSounds(reg, () => kind);
  sounds.hits = ring;
  ring.push("breach", 0, 0, 0, 0, 0, .5, 12, 0, 4, 6, kind);
  ring.push("plunge", 0, 0, 0, 1000, 30, .5, 12, 0, 4, 6, kind);
  sounds.update(0, 0, 0, (_owner, key, _id, _x, _y, _z, _lift, _level, _flat, _delay, rate) => {
    heard.push([KEYS[key]!.key, rate ?? 1]);
  });
  expect(heard).toEqual([["splash/out", .75], ["splash/in/large", 1]]);
});

test("a water hit is heard by its kind and size: a body's splash, a vehicle's, a hull's slam, a round, a wading foot", () => {
  const ring = new WaterHitRing(), sounds = new SplashSounds(reg, (id) => owners.indexOf(id) >= 0 ? owners.indexOf(id) : owners.push(id) - 1);
  const owners: string[] = [];
  sounds.hits = ring;
  const heard: string[] = [];
  const hear: Hear = (owner, key, _entity, _x, _y, _z, _lift, level) => void heard.push(`${owners[owner]} ${KEYS[key]!.key} ${level.toFixed(2)}`);
  const kind = (id: string): number => reg.index.get(id)!;
  ring.push("plunge", 0, 0, 0, 0, 0, 0.22, 5, 0, 0, 1, kind("core:dodo"));
  ring.push("plunge", 0, 0, 0, 0, 0, 1.7, 9, 0, 0, 2, kind("core:rex"));
  ring.push("plunge", 0, 0, 0, 0, 0, 0.9, 10, 0, 0, 3, kind("core:compact"));
  ring.push("slap", 0, 0, 0, 0, 0, 0.61, 3, 9, 0, 4, kind("core:riptide"));
  ring.push("skim", 0, 0, 0, 0, 0, 0.4, 1, 9, 0, 5, kind("core:survivor"));
  ring.push("shot", 0, 0, 0, 0, 0, 0.04, 400, 0, 0, -1, kind("core:survivor"));
  ring.push("step", 0, 0, 0, 0, 0, 0.38, 1, 1, 0, 6, kind("core:stego"));
  // A survivor's wading is heard as its steps on water already (bodies.ts).
  ring.push("step", 0, 0, 0, 0, 0, 0.12, 1, 1, 0, 7, kind("core:survivor"));
  // Too far off to hear.
  ring.push("plunge", 200, 0, 0, 0, 0, 1.7, 9, 0, 0, 8, kind("core:rex"));
  sounds.update(0, 1.7, 0, hear);
  expect(heard).toEqual(["core:dodo splash/in/small 1.00", "core:rex splash/in/large 1.00", "core:compact vehicle/splash 1.00", "core:riptide vehicle/slam 0.50", "core:survivor land/water 0.50", "core:survivor impact/water 0.70", "core:stego wade 0.50"]);
  sounds.update(0, 1.7, 0, hear);
  expect(heard).toHaveLength(7);
  // Each finds a take the sound library has: the body's, the movement family's, a hull's family's.
  expect(candidates("core:dodo", KEYS[cueKey("splash/in/small")]!).map((c) => c.id)).toContain("core:body/sound/splash/in/small");
  expect(candidates("core:stego", KEYS[cueKey("wade")]!).map((c) => c.id)).toContain("core:movement/sound/wade");
  const riptide = reg.defs[kind("core:riptide")]!;
  const families = vehicleFamilies(riptide.id, "aliases" in riptide ? (riptide.aliases ?? []) : []);
  expect(candidates("core:riptide", KEYS[cueKey("vehicle/slam")]!, families).map((c) => c.id)).toContain("core:speedboat/sound/slam");
  for (const n of ["splash/in/small", "splash/in/large", "wade", "vehicle/splash", "vehicle/slam", "land/water", "impact/water"]) expect(KEYS[cueKey(n)]!.cue.status).toBe("fire");
});

test("the page lets its audio play on a gesture a phone counts as one: a touch is one as it lifts, not as it lands", () => {
  // HTML's activation-triggering events: keydown, mousedown, pointerdown of a mouse, pointerup of anything else, touchend.
  const shell = readFileSync(join(import.meta.dir, "../../client/shell/main.ts"), "utf8");
  const gestures = shell.match(/for \(const gesture of (\[[^\]]*\])\) addEventListener\(gesture, \(\) => \(voice\.unlock\(\), sound\?\.unlock\(\)\)\)/)?.[1];
  expect(gestures).toBeDefined();
  const list = JSON.parse(gestures!) as string[];
  expect(list).toContain("keydown");
  expect(list).toContain("pointerdown");
  expect(list.includes("pointerup") || list.includes("touchend")).toBe(true);
});

test("an owner is heard by its own sound, else the first fallback the build has, at the stand-in's rate, and silence is counted", () => {
  const ids = ["core:dodo/sound/hurt", "core:dodo/sound/step/grass", "core:surface/sound/step/stone", "core:surface/sound/step/water"];
  const r = new Resolver(new Map(ids.map((id, i) => [id, i])));
  const dodo = r.owner("core:dodo");
  const rex = r.owner("core:rex");
  expect(r.find(dodo, cueKey("hurt"))).toBe(0);
  expect(r.find(dodo, cueKey("death"))).toBe(0);
  expect(r.rate(dodo, cueKey("death"))).toBe(0.88);
  // A creature's own grass step stands in on stone before a person's boots would.
  expect(r.find(dodo, cueKey("step/stone"))).toBe(1);
  expect(r.find(rex, cueKey("step/stone"))).toBe(2);
  expect(r.find(rex, cueKey("step/water"))).toBe(3);
  expect(r.find(rex, cueKey("call"))).toBe(-1);
  expect(r.missed[cueKey("call")]).toBe(1);
  expect(r.asked[cueKey("step/stone")]).toBe(2);
});

test("the world's voices never take the interface's: a full fight leaves room for a click, which plays flat on its own bus", () => {
  const m = new Mixer();
  const p = new SoundPacket();
  const ear = { x: 0, y: 0, z: 0 };
  let started = 0;
  for (let k = 0; k < VOICES; k++) if (m.play(p, ear, 0, k, k, 2, 60, KIND_VOCAL, 1, -1, 2 + k * 0.1, 0, 0, 0, 1, 1, 0) !== 0) started++;
  expect(started).toBeLessThanOrEqual(40);
  p.clear();
  const click = m.play(p, ear, 0, 999, 999, 0.1, 1, KIND_UI, 1, -1, 500, 0, 0, 0, 1, 1, 0, FLAT);
  expect(click).toBeGreaterThan(0);
  const s = p.starts.slice(-START_FIELDS);
  // Not placed: no position, no dulling, the interface's bus (3), the flat flag.
  expect([s[5], s[6], s[7], s[8], s[9], s[10]]).toEqual([0, 0, 0, 20000, 3, FLAT]);
});

test("a looping voice plays until it is ended, and a change of its gain reaches the device", () => {
  const m = new Mixer();
  const p = new SoundPacket();
  const ear = { x: 0, y: 0, z: 0 };
  const serial = m.play(p, ear, 0, 1, 1, 1, 30, KIND_VOCAL, 1, -1, 3, 0, 0, 0, 1, 1, 0, LOOP);
  m.expire(60_000);
  expect(m.playing).toBe(1);
  expect(m.gain(serial, 0.25)).toBe(true);
  p.clear();
  m.follow(p, ear, () => false);
  expect(p.moves[1]).toBeCloseTo(0.25 * distanceGain(3, 30), 5);
  m.end(serial, p);
  expect(m.playing).toBe(0);
  expect(p.stops).toContain(serial);
});

test("a survivor's steps come a stride apart and softer crouched, a jump is breathed and a hard landing grunted, and water splashes", () => {
  const heard: [number, string, boolean][] = [];
  const hear: Hear = (_o, key, _e, _x, _y, _z, _l, level, flat) => heard.push([level, KEYS[key]!.key, flat]);
  const b = new BodySounds();
  const remote = new RemoteSample();
  const x0 = 380;
  const z = 380;
  const self = { x: x0, y: hf.heightAt(x0, z), z, vx: 0, vy: 0, vz: 0, grounded: true, mode: 0, stance: 0, mflags: 0, glide: 0 };
  const step = (): void => b.update(1 / 30, remote, hf, self.x, self.y + 1.6, self.z, -1, self, false, 0, () => false, hear);
  step();
  for (let k = 0; k < 30; k++) {
    self.x += 0.2;
    step();
  }
  const steps = heard.filter((h) => h[1].startsWith("step/"));
  expect(steps.length).toBe(4);
  expect(steps.every((s) => s[1] === "step/grass" && s[2])).toBe(true);
  heard.length = 0;
  self.grounded = false;
  self.vy = 5;
  step();
  expect(heard.map((h) => h[1])).toEqual(["voice/male/jump"]);
  self.vy = -12;
  step();
  self.grounded = true;
  self.vy = 0;
  step();
  expect(heard.map((h) => h[1])).toEqual(["voice/male/jump", "land/grass", "voice/male/land"]);
  heard.length = 0;
  // A glider thrown open in the air, and folded as it lands softly: heard at the ear, the fold the quieter.
  self.grounded = false;
  self.vy = -2;
  step();
  self.glide = 1;
  step();
  self.glide = 0;
  self.grounded = true;
  self.vy = 0;
  step();
  expect(heard.map((h) => [h[1], h[2]])).toEqual([["glider/open", true], ["glider/fold", true]]);
  expect(heard[1]![0]).toBeLessThan(heard[0]![0]);
  heard.length = 0;
  self.mode = MODE_SWIM;
  step();
  expect(heard.map((h) => h[1])).toEqual(["splash/in"]);
});

test("building is heard from its rows: placed by its material, a door opening and shutting, a fire lit and burning, and a piece destroyed", () => {
  const owners: string[] = [];
  const b = new BuildSounds(reg, (id) => owners.push(id) - 1);
  const heard: string[] = [];
  const burning: boolean[] = [];
  const hear: Hear = (o, key) => heard.push(`${KEYS[key]!.key} ${owners[o]}`);
  const run = (): void => b.update(0, 0, 0, hear, (_id, _o, _k, _x, _y, _z, on) => burning.push(on));
  const k = (id: string): number => reg.index.get(id)!;
  b.structure(0, k("core:wall_stone"), 1, 0, 1, 0, 100, -1);
  b.structure(k("core:door_wood"), k("core:door_open_wood"), 2, 0, 2, 100, 100, -1);
  b.structure(k("core:door_open_wood"), k("core:door_wood"), 2, 0, 2, 100, 100, -1);
  b.structure(k("core:campfire"), k("core:campfire_lit"), 3, 0, 3, 100, 100, -1);
  b.structure(k("core:wall_stone"), 0, 1, 0, 1, 100, 0, GONE_DESTROYED);
  b.node(k("core:oak"), 5, 0, 5);
  run();
  expect(heard).toEqual(["place/stone core:wall_stone", "door/open/wood core:door_open_wood", "door/close/wood core:door_wood", "fire/light core:campfire_lit", "destroy/stone core:wall_stone", "felled core:oak"]);
});

test("a fire is heard burning from the rows near the ear as they are now: one lit before the player came, and none put out while they were away", () => {
  const owners: string[] = [];
  const b = new BuildSounds(reg, (id) => owners.push(id) - 1);
  const lit = reg.index.get("core:campfire_lit")!;
  let rows: number[] = [3, 0, 3, lit];
  const burning: { on: boolean; owner: string }[] = [];
  const run = (): void => {
    for (let f = 0; f < 12; f++) b.update(0, 0, 0, () => {}, (id, o, _k, _x, _y, _z, on) => void (id === 0 && burning.push({ on, owner: owners[o] ?? "" })), (_x, _z, _r, out) => void out.push(...rows));
  };
  // The session was never told it was lit: it burned when its chunk came.
  run();
  expect(burning.at(-1)).toEqual({ on: true, owner: "core:campfire_lit" });
  // Put out while its chunk was away and told afresh: the row no longer burns, and nor does the sound.
  b.structure(0, lit, 3, 0, 3, 0, 100, -1);
  rows = [];
  run();
  expect(burning.at(-1)!.on).toBe(false);
});

test("the world's bed follows the place and the clock: a beach by the sea, grass inland, day and night, and under water only the deep", () => {
  const w = new WorldSounds();
  const on = (hour: number, x: number, y: number, z: number): string[] => {
    const out: string[] = [];
    w.update(1e9, hf, x, y, z, hour, () => 0, (id, key, _l, active) => void (active && out.push(KEYS[key]!.key)), () => {});
    (w as unknown as { recheckMs: number }).recheckMs = 0;
    return out;
  };
  const inland = [450, hf.heightAt(450, 60) + 1.6, 60] as const;
  expect(on(12, ...inland)).toEqual(["bed/grass/day"]);
  expect(on(23, ...inland)).toEqual(["bed/grass/night"]);
  expect(on(12, 150, hf.heightAt(150, 300) + 1.6, 300)).toEqual(["bed/beach/day", "shore"]);
  expect(on(12, inland[0], hf.seaLevel - 2, inland[2])).toEqual(["underwater"]);
  expect(WORLD_LOOPS).toBeGreaterThan(10);
});

test("a fresh sound pack streams the pit bull's bark when its alert fires", () => {
  const root = mkdtempSync(join(tmpdir(), "snark-pitbull-bark-"));
  try {
    const owner = "core:pitbull", id = owner + "/sound/roar";
    const folder = "core/creatures/pitbull/sound";
    cpSync(join(SOURCE, folder), join(root, folder), { recursive: true });
    const ids = findSheets(root).flatMap(s => Object.keys(s.sheet.sounds).map(key => s.owner + "/sound/" + key));
    const built = buildSounds(1, root, null, soundsHeard(ids, reg))!;
    const bark = built.sounds.findIndex(s => s.id === id);
    expect(bark).toBeGreaterThanOrEqual(0);
    expect(built.sounds[bark]!.takes.length).toBeGreaterThan(1);
    const net = new FakeNet([new Uint8Array(0), built.bytes], { latencyMs: 1, bytesPerSecond: 1e8 });
    const sounds = new Sounds({ sounds: built.sounds }, net, reg, () => null);
    const remote = new RemoteSample(), state = new AnimState(), emitted: number[] = [];
    remote.count = 1;
    remote.id[0] = 7;
    remote.kind[0] = reg.index.get(owner)!;
    const frame = (ms: number) => {
      net.advance(ms);
      sounds.library.begin(ms, sounds.packet);
      sounds.creatures.update(remote, hf, 0, 0, 0, s => emitted.push(s), s => sounds.library.want(s, 1));
      sounds.library.end(sounds.packet);
    };
    // Its whole set comes in over these frames, the bark among them.
    for (let ms = 10; ms <= 300; ms += 10) frame(ms);
    expect(sounds.library.ready(bark)).toBe(true);
    expect(emitted).toEqual([]);
    state.cue = CUE_ROAR;
    state.cueStart = 8;
    remote.cue[0] = state.packCue();
    frame(310);
    frame(320);
    expect(emitted).toEqual([bark]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a creature's book holds the occasions of its class: a survivor's only its body's going down, and a vehicle has none", () => {
  const root = mkdtempSync(join(tmpdir(), "snark-books-"));
  try {
    for (const [folder, sounds] of [["weapon", ["swing/hands"]], ["body", ["thump/medium", "eat"]]] as const) {
      const dir = join(root, "core", folder, "sound");
      mkdirSync(join(dir, "takes"), { recursive: true });
      writeFileSync(join(dir, "takes", "a.wav"), writeWav(chirp(0.2, 32000), 32000));
      writeFileSync(join(dir, "sounds.json"), JSON.stringify({ sounds: Object.fromEntries(sounds.map((n) => [n, { range: 30, level: -20, takes: [{ file: "takes/a.wav" }] }])) }));
    }
    const built = buildSounds(1, root, null)!;
    const sounds = new Sounds({ sounds: built.sounds }, new FakeNet([new Uint8Array(0), built.bytes], { latencyMs: 1, bytesPerSecond: 1e8 }), reg, () => null);
    const book = (id: string) => sounds.creatures.books[reg.index.get(id)!] ?? null;
    const named = (id: string): string[] => [...book(id)!.sound].filter((s) => s >= 0).map((s) => built.sounds[s]!.id);
    expect(named("core:dodo")).toEqual(["core:weapon/sound/swing/hands", "core:body/sound/thump/medium", "core:body/sound/eat", "core:body/sound/thump/medium"]);
    // Another survivor's swing is its weapon's (actions.ts), not a bare-handed creature's as well.
    expect(named("core:survivor")).toEqual(["core:body/sound/thump/medium"]);
    for (const id of ["core:helicopter", "core:boat", "core:compact"]) expect(book(id)).toBeNull();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a looping bed fades in when it is wanted and out when it is not, and the interface plays at the ear", () => {
  const root = mkdtempSync(join(tmpdir(), "snark-catalogue-"));
  try {
    for (const [folder, sounds] of [
      ["world", { "bed/grass/day": { range: 1, level: -30, loop: true, takes: [{ file: "takes/a.wav" }] } }],
      ["sfx/ui", { click: { range: 1, level: -24, takes: [{ file: "takes/a.wav" }] } }],
    ] as const) {
      const dir = join(root, "core", folder, "sound");
      mkdirSync(join(dir, "takes"), { recursive: true });
      writeFileSync(join(dir, "takes", "a.wav"), writeWav(chirp(1, 32000), 32000));
      writeFileSync(join(dir, "sounds.json"), JSON.stringify({ sounds }));
    }
    const built = buildSounds(1, root, null)!;
    const net = new FakeNet([new Uint8Array(0), built.bytes], { latencyMs: 1, bytesPerSecond: 1e8 });
    const sounds = new Sounds({ sounds: built.sounds }, net, reg, () => null);
    const starts: number[][] = [];
    const gains: number[] = [];
    const sink: SoundSink = { running: true, apply: (p) => {
      for (let i = 0; i < p.starts.length; i += START_FIELDS) starts.push(p.starts.slice(i, i + START_FIELDS));
      for (let i = 0; i < p.moves.length; i += 6) gains.push(p.moves[i + 1]!);
    } };
    const vitals = new Vitals();
    vitals.max.fill(100e6, 0, V_COUNT);
    vitals.value.fill(100e6, 0, V_COUNT);
    const at = { x: 380, y: hf.heightAt(380, 380), z: 380 };
    const view: SoundView = { ownId: -1, body: null, hour: 12, trees: () => 0, own: { alive: true, ...at, act: 0, actTicks: 0, held: 0, female: false, vitals, tick: 0, level: 1, engrams: 0 } };
    let now = 0;
    const frame = (): void => {
      now += 1000 / 30;
      net.advance(now);
      sounds.frame(sink, now, new RemoteSample(), hf, { ...at, y: at.y + 1.6, yaw: 0, pitch: 0 }, { master: 1, effects: 1, ambience: 1, music: 1, interface: 1 }, view);
    };
    while (!starts.some((s) => (s[10]! & LOOP) !== 0) && now < 5000) frame();
    const bed = starts.find((s) => (s[10]! & LOOP) !== 0)!;
    expect(bed[9]).toBe(1);
    // It starts quiet and is all the way up its 1.5 s fade two seconds later.
    expect(bed[4]!).toBeLessThan(0.1);
    for (let k = 0; k < 60; k++) frame();
    expect(gains.at(-1)!).toBeCloseTo(1, 5);
    // Once it is up, a scene standing still asks nothing more of the device.
    const sent = gains.length;
    for (let k = 0; k < 10; k++) frame();
    expect([gains.length - sent, sounds.packet.turned, sounds.packet.mixed]).toEqual([0, false, false]);
    sounds.hearUi(cueKey("click"));
    frame();
    const click = starts.find((s) => s[9] === 3)!;
    expect(click[10]).toBe(FLAT);
    // The bed started once and played on.
    expect(starts.filter((s) => (s[10]! & LOOP) !== 0).length).toBe(1);
    // Under water the bed is no longer wanted: it fades and stops.
    at.y = hf.seaLevel - 3;
    for (let k = 0; k < 60; k++) frame();
    expect(sounds.mixer.playing).toBeLessThanOrEqual(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("coverage counts the occasions heard through shared sounds, by owners' own only, and not at all", () => {
  const classes: Record<string, string> = { "core:dodo": "species/creature", "core:ui": "family", "core:surface": "family", "core:world": "family", "core:boss": "family" };
  const c = coverage(["core:surface/sound/step/grass", "core:dodo/sound/call", "core:ui/sound/click", "core:world/sound/fire", "core:boss/sound/slam", "core:speedboat/sound/slam"], (o) => classes[o] ?? "");
  const row = (k: string) => c.rows.find((r) => r.key === k)!;
  expect(row("step/grass").shared).toBe("core:surface/sound/step/grass");
  expect(row("call").owners).toEqual(["core:dodo"]);
  // An owner counts only for the occasions of its class: the world's fire is no gun's, a boss's slam no hull's.
  expect(row("fire/bow").owners).toEqual([]);
  expect(row("vehicle/slam").owners).toEqual(["core:speedboat"]);
  expect(row("click").shared).toBe("core:ui/sound/click");
  expect(row("thunder").shared).toBeNull();
  expect(c.shared + c.ownOnly + c.silent).toBe(KEYS.length);
  expect(c.silentWaiting).toBeGreaterThan(0);
});

test("a survivor riding is carried, not walking: no steps, jumps or landings of its own as its mount goes", () => {
  const heard: string[] = [];
  const hear: Hear = (_o, key) => heard.push(KEYS[key]!.key);
  const b = new BodySounds();
  const remote = new RemoteSample();
  const st = new AnimState();
  remote.count = 1;
  remote.id[0] = 40;
  remote.kind[0] = 1;
  remote.seat[0] = 12;
  let x = 380;
  const z = 380;
  const frame = (): void => {
    remote.x[0] = x;
    remote.y[0] = hf.heightAt(x, z) + 1.2;
    remote.z[0] = z;
    remote.anim[0] = st.pack();
    b.update(1 / 30, remote, hf, 375, hf.heightAt(375, z) + 1.6, z, -1, null, false, 0, (k) => k === 1, hear);
  };
  st.setMotion(4, 0, 0, 0);
  for (let k = 0; k < 90; k++) {
    x += 4 / 30;
    frame();
  }
  expect(heard).toEqual([]);
  // Off its mount and on its own feet, it is heard walking again.
  remote.seat[0] = 0;
  for (let k = 0; k < 30; k++) {
    x += 4 / 30;
    frame();
  }
  expect(heard.filter((h) => h.startsWith("step/")).length).toBeGreaterThan(0);
});

/** A combat event as the session reads one off the wire. */
function combatEvent(kind: number, more: Partial<CombatEvent> = {}): CombatEvent {
  return { kind, x: 0, y: 0, z: 0, zone: 0, damage: 0, kill: false, blocked: false, bearing: 0, side: false, silenced: false, name: "", item: 0, far: 0, level: 0, xp: 0, flies: false, vx: 0, vy: 0, vz: 0, back: 0, rays: 1, seed: 0, id: 0, own: false, surface: 0, made: 0, ...more };
}

/** The player's state as view.ts makes it, standing at (380, 380) with full vitals. */
function ownState(): OwnState {
  const vitals = new Vitals();
  vitals.max.fill(100e6, 0, V_COUNT);
  vitals.value.fill(100e6, 0, V_COUNT);
  return { alive: true, x: 380, y: hf.heightAt(380, 380), z: 380, act: 0, actTicks: 0, held: 0, female: false, vitals, tick: 0, level: 1, engrams: 0 };
}

test("a kill is heard once: the blow that killed and the kill the server credits are one occasion", () => {
  const a = new ActionSounds(reg, () => -1);
  const heard: string[] = [];
  const hear: Hear = (_o, key) => heard.push(KEYS[key]!.key);
  const own = ownState();
  const update = (): void => a.update(new RemoteSample(), own.x, own.y + 1.6, own.z, own, -1, 0, 1, () => false, hear, () => {});
  update();
  // The server tells the killer of the blow, with its killed bit, and then of the kill (server/combat.ts).
  a.absorb([combatEvent(EVENT_HIT, { x: 382, y: own.y + 1, z: 380, damage: 40, kill: true }), combatEvent(EVENT_KILL, { name: "Dodo", level: 3, xp: 4 })], [], 0);
  update();
  expect(heard.filter((k) => k === "kill")).toEqual(["kill"]);
  expect(heard).toContain("hit/marker");
});

test("a shot told from past hearing, for its round's sake, has no report; one within hearing has", () => {
  const a = new ActionSounds(reg, () => -1);
  const heard: string[] = [];
  const hear: Hear = (_o, key) => heard.push(KEYS[key]!.key);
  const own = ownState();
  const update = (): void => a.update(new RemoteSample(), own.x, own.y + 1.6, own.z, own, -1, 0, 1, () => false, hear, () => {});
  update();
  const cell = reg.index.get("core:plasma_cell")!;
  // 280 m up the range a client is told of a bolt coming its way. One 280 m to the side is told nothing, so neither hears it.
  a.absorb([combatEvent(EVENT_SHOT, { x: own.x, y: own.y + 1.5, z: own.z - 280, item: cell, flies: true })], [], 0);
  update();
  expect(heard).toEqual([]);
  a.absorb([combatEvent(EVENT_SHOT, { x: own.x, y: own.y + 1.5, z: own.z - 240, item: cell, flies: true })], [], 0);
  update();
  expect(heard).toEqual(["fire/far"]);
});

test("a bullet from past hearing is heard passing and landing, with no report", () => {
  const a = new ActionSounds(reg, () => -1);
  const heard: string[] = [];
  const own = ownState(), ey = own.y + 1.6;
  const update = (): void => a.update(new RemoteSample(), own.x, ey, own.z, own, -1, 0, 1, () => false, (_o, key) => void heard.push(KEYS[key]!.key), () => {});
  update();
  const round = reg.index.get("core:round_advanced_rifle")!;
  // Fired 300 m off, its line passes a metre from the ear and ends 40 m past.
  a.absorb([combatEvent(EVENT_SHOT, { x: own.x + 1, y: ey, z: own.z - 300, item: round, vx: own.x + 1, vy: ey, vz: own.z + 40 })], [], 0);
  update();
  expect(heard).toEqual(["whiz", "ricochet"]);
});

test("a shot of many rays whizzes along its aim and tells no end to land at", () => {
  const a = new ActionSounds(reg, () => -1);
  const heard: string[] = [];
  const own = ownState(), ey = own.y + 1.6;
  const update = (): void => a.update(new RemoteSample(), own.x, ey, own.z, own, -1, 0, 1, () => false, (_o, key) => void heard.push(KEYS[key]!.key), () => {});
  update();
  const shell = reg.index.get("core:round_shotgun")!;
  // From 30 m off, aimed at the ear (yaw 0 is +Z), and then away from it (a half turn in wire units).
  const pellets = (yaw: number): CombatEvent => combatEvent(EVENT_SHOT, { x: own.x, y: ey, z: own.z - 30, item: shell, vx: yaw, vy: 0, vz: 4, rays: 8, seed: 9 });
  a.absorb([pellets(0)], [], 0);
  update();
  expect(heard).toContain("whiz");
  expect(heard).not.toContain("ricochet");
  heard.length = 0;
  a.absorb([pellets(32768)], [], 0);
  update();
  expect(heard.filter((k) => k === "whiz" || k === "ricochet")).toEqual([]);
});

test("a throw is heard as a throw, and a thrown bola, which is its own round, is not heard again as a shot", () => {
  const a = new ActionSounds(reg, () => -1);
  const heard: string[] = [];
  const hear: Hear = (_o, key) => heard.push(KEYS[key]!.key);
  const own = ownState();
  const update = (): void => a.update(new RemoteSample(), own.x, own.y + 1.6, own.z, own, -1, 0, 1, () => false, hear, () => {});
  own.held = reg.index.get("core:bola")!;
  update();
  own.act = ACT_SWING;
  update();
  a.absorb([combatEvent(EVENT_SHOT, { x: 381, y: own.y + 1.5, z: 380, item: own.held, flies: true })], [], 0);
  update();
  expect(heard).toEqual(["throw"]);
  // A rifle's round is a shot.
  a.absorb([combatEvent(EVENT_SHOT, { x: 381, y: own.y + 1.5, z: 380, item: reg.index.get("core:round_rifle")!, flies: true })], [], 0);
  update();
  expect(heard.slice(1, 2)).toEqual(["fire/rifle"]);
});

test("with the button held, every swing of a combo is heard, the player's own and another survivor's", () => {
  const a = new ActionSounds(reg, () => -1);
  const heard: string[] = [];
  const hear: Hear = (_o, key, entity) => heard.push(`${KEYS[key]!.key} ${entity}`);
  const own = ownState();
  const remote = new RemoteSample();
  const st = new AnimState();
  remote.count = 1;
  remote.id[0] = 40;
  remote.kind[0] = 1;
  remote.x[0] = 384;
  remote.z[0] = 380;
  let tick = 500;
  const update = (): void => {
    remote.anim[0] = st.pack();
    a.update(remote, own.x, own.y + 1.6, own.z, own, -1, 0, 1, (k) => k === 1, hear, () => {});
  };
  update();
  // A held button goes straight into the next swing on the tick the last ends: the act stays a swing and starts again.
  for (let swing = 0; swing < 3; swing++) {
    st.setAction(ACT_SWING, HOLD_HANDS, tick);
    for (let t = 0; t < 12; t++, tick++) {
      own.act = ACT_SWING;
      own.actTicks = t;
      update();
    }
  }
  expect(heard.filter((h) => h === "swing/hands -1")).toHaveLength(3);
  expect(heard.filter((h) => h === "swing/hands 40")).toHaveLength(3);
});

/** Shared takes enough to tell weapons apart by name, by kind and by hold, as the weapon family's sheet may hold them. */
const ARMOURY = [
  ...["swing/hatchet", "swing/pick", "swing/tool", "swing/hands", "fire/shotgun", "fire/shotgun_pump", "fire/rifle", "fire/pistol", "fire/crossbow"],
  ...["fire/flare_gun", "release/bow", "shell/eject", "reload/shotgun", "reload/shotgun_pump", "reload/rifle", "pump/shotgun", "dry", "fire/far"],
  ...["fire/far/rifle", "fire/far/pistol", "hit/hatchet/wood", "ricochet", "ricochet/metal"],
].map((n) => `core:weapon/sound/${n}`).concat("core:bow_compound/sound/release", "core:surface/sound/impact/wood", "core:surface/sound/impact/flesh");

/**
 * The real ActionSounds with `held` in the player's hand, heard over ARMOURY: each sound asked whose key `want` matches,
 * as `key>take`, "-" for none. `step` acts, and updates as often as it needs; another survivor is id 40 and kind 1.
 */
function armoury(held: string, want: RegExp, step: (a: ActionSounds, own: OwnState, remote: RemoteSample, update: () => void) => void): string[] {
  const r = new Resolver(new Map(ARMOURY.map((id, i) => [id, i])));
  const a = new ActionSounds(reg, (id) => r.owner(id));
  const own = ownState(), remote = new RemoteSample(), heard: string[] = [];
  own.held = held ? reg.index.get(held)! : 0;
  const hear: Hear = (o, key) => {
    if (want.test(KEYS[key]!.key)) heard.push(`${KEYS[key]!.key}>${ARMOURY[r.find(o, key)]?.replace("/sound/", "/") ?? "-"}`);
  };
  const update = (): void => a.update(remote, own.x, own.y + 1.6, own.z, own, -1, r.owner("core:ui"), r.owner("core:survivor"), (k) => k === 1, hear, () => {});
  update();
  step(a, own, remote, update);
  return heard;
}

/** Another survivor, id 40, `d` metres north of the player with `weapon` in hand (none for ""). */
function holding(remote: RemoteSample, own: OwnState, weapon: string, d: number): void {
  [remote.count, remote.id[0], remote.kind[0], remote.x[0], remote.z[0]] = [1, 40, 1, own.x, own.z - d];
  remote.gear[GEAR_HELD] = weapon ? reg.index.get(weapon)! : 0;
}

/** Another survivor as `holding` puts it, and its shot of `ammo` at the player. */
function shotFrom(remote: RemoteSample, own: OwnState, weapon: string, ammo: string, d: number, more: Partial<CombatEvent> = {}): CombatEvent {
  holding(remote, own, weapon, d);
  const item = reg.index.get(ammo)!, flies = reg.ammoSpeed[item]! > 0, y = own.y + 1.5;
  return combatEvent(EVENT_SHOT, { x: own.x, y, z: own.z - d, item, flies, vx: flies ? 0 : own.x + 3, vy: flies ? 0 : y, vz: flies ? 60 : own.z + 5, shooter: 40, ...more });
}

/** The first round a weapon fires. */
const roundOf = (weapon: string): number => reg.index.get((reg.defs[reg.index.get(weapon)!] as ItemDef).weapon!.ammo![0]!)!;

test("a weapon swings, reloads and fires by its name, then its kind, then its hold", () => {
  const swing = (w: string): string[] => armoury(w, /^swing/, (_a, own, _r, update) => void ((own.act = ACT_SWING), update()));
  // The metal hatchet and pick take the stone ones' swings by their first word; a sickle has none and swings as a tool.
  expect(["core:hatchet_metal", "core:pick_metal", "core:sickle"].map(swing)).toEqual([["swing/tool>core:weapon/swing/hatchet"], ["swing/tool>core:weapon/swing/pick"], ["swing/tool>core:weapon/swing/tool"]]);
  const reload = (w: string): string[] => armoury(w, /^reload/, (_a, own, _r, update) => void ((own.act = ACT_RELOAD), update()));
  expect(["core:shotgun_pump", "core:shotgun", "core:rifle_sniper"].map(reload)).toEqual([["reload/rifle>core:weapon/reload/shotgun_pump"], ["reload/rifle>core:weapon/reload/shotgun"], ["reload/rifle>core:weapon/reload/rifle"]]);
  const fire = (w: string): string[] => armoury(w, /^(fire|release|pump|shell)/, (a, own, _r, update) => {
    a.absorb([], [{ x: own.x, y: own.y + 1.6, z: own.z, yaw: 0, pitch: 0, cone: 0, seed: 1, draw: 1, ammo: roundOf(w), weapon: own.held }], 0);
    update();
  });
  // Only a gun worked by a pump pumps; only a bullet leaves a case.
  expect(fire("core:shotgun_pump")).toEqual(["fire/rifle>core:weapon/fire/shotgun_pump", "pump>core:weapon/pump/shotgun", "shell>core:weapon/shell/eject"]);
  expect(fire("core:shotgun")).toEqual(["fire/rifle>core:weapon/fire/shotgun", "shell>core:weapon/shell/eject"]);
  expect(fire("core:crossbow")).toEqual(["fire/rifle>core:weapon/fire/crossbow"]);
  expect(fire("core:bow_compound")).toEqual(["release/bow>core:bow_compound/release"]);
  // Some weapon asks each of these, so the client's file holds them all (shared/sound/reach.ts).
  const ships = soundsHeard(ARMOURY, reg);
  expect(ARMOURY.filter((id) => !ships.has(id))).toEqual([]);
});

test("a blow lands by its weapon's take for what it struck, else the surface's", () => {
  const wood = reg.index.get("core:beam_wood")!;
  const hit = (w: string, struck: number): string[] => armoury(w, /^impact/, (a, own, _r, update) => {
    a.absorb([combatEvent(EVENT_HIT, { x: own.x + 1, y: own.y + 1, z: own.z, zone: struck ? ZONE_NONE : ZONE_TORSO, damage: 30, struck })], [], 0);
    update();
  });
  expect(hit("core:hatchet_metal", wood)).toEqual(["impact/wood>core:weapon/hit/hatchet/wood"]);
  expect(hit("core:hatchet_metal", 0)).toEqual(["impact/flesh>core:surface/impact/flesh"]);
  expect(hit("", wood)).toEqual(["impact/wood>core:surface/impact/wood"]);
});

test("another's shot is heard as the weapon in its hand that fires the round, and far off by its class", () => {
  const shot = (w: string, ammo: string, d: number): string[] => armoury("", /^(fire|release|pump)/, (a, own, remote, update) => {
    a.absorb([shotFrom(remote, own, w, ammo, d)], [], 0);
    update();
  });
  expect(shot("core:bow_compound", "core:arrow_stone", 30)).toEqual(["release/bow>core:bow_compound/release"]);
  expect(shot("core:crossbow", "core:arrow_stone", 30)).toEqual(["fire/rifle>core:weapon/fire/crossbow"]);
  expect(shot("core:shotgun_pump", "core:round_shotgun", 30)).toEqual(["fire/rifle>core:weapon/fire/shotgun_pump", "pump>core:weapon/pump/shotgun"]);
  // A shooter with no weapon in hand that fires the round is heard by the first weapon that does.
  expect([shot("", "core:arrow_stone", 30), shot("core:rifle", "core:round_shotgun", 30)]).toEqual([["release/bow>core:weapon/release/bow"], ["fire/rifle>core:weapon/fire/shotgun"]]);
  // Beyond 150 m a gun is its class's crack; a crossbow is still its own report.
  expect(["core:rifle_sniper", "core:pistol", "core:shotgun_pump", "core:crossbow"].map((w) => shot(w, reg.ids[roundOf(w)]!, 220))).toEqual([
    ["fire/far>core:weapon/fire/far/rifle"], ["fire/far>core:weapon/fire/far/pistol"], ["fire/far>core:weapon/fire/far"], ["fire/rifle>core:weapon/fire/crossbow"],
  ]);
});

test("a flare gun's throw is heard as its shot when the flare leaves, the player's own and another's", () => {
  const delays: number[] = [];
  const own = armoury("core:flare_gun", /^(fire|throw|swing)/, (_a, o, _r, update) => void ((o.act = ACT_SWING), update()));
  const other = armoury("", /^(fire|throw|swing)/, (_a, o, remote, update) => {
    const st = new AnimState(), gun = reg.index.get("core:flare_gun")!;
    holding(remote, o, "core:flare_gun", 4);
    remote.anim[0] = st.pack();
    update();
    st.setAction(ACT_SWING, poseHold(reg.weapon[gun]!), 500);
    remote.anim[0] = st.pack();
    update();
  });
  expect([own, other]).toEqual([["fire/pistol>core:weapon/fire/flare_gun"], ["fire/pistol>core:weapon/fire/flare_gun"]]);
  const a = new ActionSounds(reg, () => -1), o = ownState();
  o.held = reg.index.get("core:flare_gun")!;
  const update = (): void => a.update(new RemoteSample(), o.x, o.y + 1.6, o.z, o, -1, 0, 1, () => false, (_o, _k, _e, _x, _y, _z, _l, _v, _f, delay) => void delays.push(delay ?? 0), () => {});
  update();
  o.act = ACT_SWING;
  update();
  expect(delays).toEqual([reg.weapon[o.held]!.strikeTick / TICK_RATE]);
});

test("a line's end is heard by what the tracers found it met, and an empty gun clicks for its holder", () => {
  const end = (material?: string): string[] => armoury("", /^ricochet/, (a, own, remote, update) => {
    const e = shotFrom(remote, own, "core:rifle", "core:round_rifle", 30);
    a.absorb([e], [], 0);
    // The tracers write what it met after the sound has taken it, in the same frame.
    e.material = material;
    update();
  });
  expect([end("metal"), end("wood"), end()]).toEqual([["ricochet/metal>core:weapon/ricochet/metal"], ["ricochet/wood>core:weapon/ricochet"], ["ricochet>core:weapon/ricochet"]]);
  const dry = armoury("core:pistol", /^dry/, (_a, own, _r, update) => {
    own.dry = 0;
    update();
    own.dry = 2;
    update();
    update();
  });
  expect(dry).toEqual(["dry>core:weapon/dry"]);
});

test("the owner hears its wave once at the ear without a remote body row", () => {
  const sounds = new BodySounds(), remote = new RemoteSample(), st = new AnimState();
  const heard: [string, boolean][] = [];
  const hear: Hear = (_o, key, _e, _x, _y, _z, _lift, _level, flat) => heard.push([KEYS[key]!.key, flat]);
  const self = { x: 380, y: 0, z: 380, vx: 0, vy: 0, vz: 0, grounded: true, mode: 0, stance: 0, mflags: 0, glide: 0 };
  const frame = () => sounds.update(1 / 30, remote, hf, 380, 1.6, 380, 1, self, true, 0, () => true, hear);
  st.emote = EMOTE_NUMBER.get("wave")!;
  remote.ownEmote = st.packEmote();
  frame();
  frame();
  expect(heard).toEqual([["voice/female/emote/greet", true]]);
});

test("every emote's line is a bank line with a man's and a woman's take, and a talk chatters", () => {
  const sheet = JSON.parse(readFileSync(join(import.meta.dir, "../../assets/source/core/sfx/voices/sound/sounds.json"), "utf8")) as { sounds: Record<string, { takes: unknown[] }> };
  const lines = new Set(EMOTES.flatMap((e) => (e.sound ? [e.sound] : [])));
  expect([...lines].filter((l) => !EMOTE_LINES.includes(l as Bark))).toEqual([]);
  const missing = EMOTE_LINES.flatMap((l) => [`${l}/american_man`, `${l}/american_woman`]).filter((n) => !sheet.sounds[n]?.takes.length);
  expect(missing).toEqual([]);
  const sounds = new BodySounds(), remote = new RemoteSample(), st = new AnimState();
  const heard: string[] = [];
  const hear: Hear = (_o, key) => heard.push(KEYS[key]!.key);
  const self = { x: 380, y: 0, z: 380, vx: 0, vy: 0, vz: 0, grounded: true, mode: 0, stance: 0, mflags: 0, glide: 0 };
  st.emote = EMOTE_NUMBER.get("talk")!;
  remote.ownEmote = st.packEmote();
  sounds.update(1 / 30, remote, hf, 380, 1.6, 380, 1, self, false, 0, () => true, hear);
  expect(heard).toEqual(["voice/male/emote/chatter"]);
});

test("an energy blast is heard by the plasma rifle's take, slower, which the weapon family's sheet has", () => {
  const sheet = JSON.parse(readFileSync(join(import.meta.dir, "../../assets/source/core/sfx/weapon/sound/sounds.json"), "utf8")) as { sounds: Record<string, { takes: unknown[] }> };
  const ids = Object.keys(sheet.sounds).filter((n) => sheet.sounds[n]!.takes.length > 0).map((n) => `core:weapon/sound/${n}`);
  const row = coverage(ids, () => "family").rows.find((r) => r.key === "burst/energy")!;
  expect([row.shared, row.rate, row.cue.status]).toEqual(["core:weapon/sound/fire/rifle_plasma", 0.6, "fire"]);
});

test("a Tek turret's bolt is heard by the plasma rifle's take, lower, but not as low as its blast", () => {
  const sheet = JSON.parse(readFileSync(join(import.meta.dir, "../../assets/source/core/sfx/weapon/sound/sounds.json"), "utf8")) as { sounds: Record<string, { takes: unknown[] }> };
  const ids = Object.keys(sheet.sounds).filter((n) => sheet.sounds[n]!.takes.length > 0).map((n) => `core:weapon/sound/${n}`);
  const rows = coverage(ids, () => "family").rows, bolt = rows.find((r) => r.key === "mount/bolt")!, blast = rows.find((r) => r.key === "burst/energy")!;
  expect([bolt.shared, bolt.rate, bolt.cue.status]).toEqual(["core:weapon/sound/fire/rifle_plasma", 0.8, "fire"]);
  expect(bolt.rate).not.toBe(blast.rate);
});

test("takes asked of an owner with no folder reach the game through the cues' fallbacks", () => {
  const own = ["core:ion_cannon/sound/hum", "core:ion_cannon/sound/crack", "core:soul_ball/sound/keep", "core:soul_ball/sound/loose", "core:explosion/sound/energy", ...["call", "release", "settle", "count", "open", "gone"].map((b) => `core:supply/sound/${b}`)];
  const heard = soundsHeard(own, reg);
  expect(own.filter((id) => !heard.has(id))).toEqual([]);
  // The capsule and the strike ask their own owners first, then these, then the stand-ins.
  const ids = (key: string, owner: string): string[] => candidates(owner, KEYS[cueKey(key)]!).map((c) => c.id).slice(1, 3);
  expect([ids("supply/call", "core:supply_capsule"), ids("ion/hum", "core:ion_cannon")]).toEqual([["core:supply/sound/call", "core:tech/sound/chime"], ["core:ion_cannon/sound/hum", "core:tech/sound/obelisk"]]);
});

test("a creature cries harder below half health, and calls as it is tamed, mates and is picked up", () => {
  const root = mkdtempSync(join(tmpdir(), "snark-occasions-"));
  try {
    const dir = join(root, "core", "dodo", "sound");
    mkdirSync(join(dir, "takes"), { recursive: true });
    writeFileSync(join(dir, "takes", "a.wav"), writeWav(chirp(0.2, 32000), 32000));
    const names = ["hurt", "hurt/badly", "tamed", "mate", "carried"];
    writeFileSync(join(dir, "sounds.json"), JSON.stringify({ sounds: Object.fromEntries(names.map((n) => [n, { range: 30, level: -20, takes: [{ file: "takes/a.wav" }] }])) }));
    const built = buildSounds(1, root, null)!;
    const sounds = new Sounds({ sounds: built.sounds }, new FakeNet([new Uint8Array(0), built.bytes], { latencyMs: 1, bytesPerSecond: 1e8 }), reg, () => null);
    const remote = new RemoteSample(), st = new AnimState(), heard: string[] = [];
    remote.count = 1;
    remote.id[0] = 7;
    remote.kind[0] = reg.index.get("core:dodo")!;
    const frame = (): void => {
      remote.cue[0] = st.packCue();
      sounds.creatures.update(remote, hf, 0, 0, 0, (s) => void heard.push(built.sounds[s]!.id.split("/sound/")[1]!), () => {});
    };
    frame();
    // Below three quarters it is hurt; below half, hurt badly.
    st.hurt = 1;
    frame();
    st.hurt = 2;
    frame();
    // A mating is voiced as it begins and at its last step, not between.
    for (const step of [1, 4, MATING_STEPS]) {
      st.mating = step;
      frame();
    }
    st.held = true;
    frame();
    sounds.creatures.tamed(7);
    frame();
    frame();
    expect(heard).toEqual(["hurt/badly", "mate", "mate", "carried", "tamed"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a lid is heard at the ear as it opens and shuts, a bed risen at, a refused piece where it stood, and the nearest rubble", () => {
  const owners: string[] = [];
  const b = new BuildSounds(reg, (id) => owners.push(id) - 1);
  const heard: string[] = [], loops: string[] = [];
  const hear: Hear = (o, key, _e, x, _y, _z, _l, _v, flat) => heard.push(`${KEYS[key]!.key} ${owners[o]} ${flat ? "ear" : x}`);
  const run = (): void => b.update(0, 0, 0, hear, (id, o, key, x, _y, _z, on) => void (on && loops.push(`${id} ${KEYS[key]!.key} ${owners[o]} ${x}`)));
  const k = (id: string): number => reg.index.get(id)!;
  // From one box straight to another is the new lid alone; a creature's inventory is no box.
  for (const open of [k("core:storage_box"), k("core:storage_box"), k("core:vault"), 0, k("core:dodo"), 0]) {
    b.open(open);
    run();
  }
  b.bed(k("core:bed"));
  b.refused(k("core:wall_wood"), 4, 0, 4);
  const landed = [k("core:wall_stone"), 50, 0, 0, k("core:wall_wood"), 1, 0, 0, k("core:wall_metal"), 2, 0, 0, k("core:wall_thatch"), 3, 0, 0];
  b.debris(landed);
  run();
  expect(landed).toEqual([]);
  expect(heard).toEqual([
    "box/open/wood core:storage_box ear", "box/open/metal core:vault ear", "box/close/metal core:vault ear", "bed/use core:bed ear",
    "build/refused core:wall_wood 4", "debris/wood core:wall_wood 1", "debris/metal core:wall_metal 2", "debris/thatch core:wall_thatch 3",
  ]);
  // The open station loops while it makes a unit, where it stands.
  b.station(k("core:mortar"), 7, 0, 7, true);
  run();
  b.station(k("core:mortar"), 7, 0, 7, false);
  run();
  expect(loops).toEqual(["10 station/run core:mortar 7"]);
});

test("a dry trigger clicks at the ear, air coming back is one gasp, and harm with no air left is drowning", () => {
  const a = new ActionSounds(reg, () => -1);
  const heard: string[] = [];
  const own = ownState();
  own.dry = 0;
  const update = (): void => a.update(new RemoteSample(), own.x, own.y + 1.6, own.z, own, -1, 0, 1, () => false, (_o, key) => void heard.push(KEYS[key]!.key), () => {});
  update();
  own.dry = 1;
  update();
  update();
  expect(heard).toEqual(["dry"]);
  heard.length = 0;
  const air = (share: number): void => {
    own.vitals!.value[V_OXYGEN] = share * 100e6;
    update();
  };
  // A short dip is no gasp; a long one is, once, as the air turns to rise.
  for (const share of [0.9, 0.95, 0.5, 0.2, 0.25, 0.3, 0.6]) air(share);
  expect(heard).toEqual(["voice/male/gasp"]);
  heard.length = 0;
  air(0);
  for (const ms of [1000, 1500, 3100]) {
    a.nowMs = ms;
    a.absorb([combatEvent(EVENT_HURT, { damage: 5 })], [], 0);
    update();
  }
  expect(heard).toEqual(["voice/male/drown", "voice/male/drown"]);
});

test("a soul ball is heard at each moment, and a flown arrow sticks, a shock dart zaps and a bola wraps", () => {
  const a = new ActionSounds(reg, () => -1);
  const heard: string[] = [];
  const own = ownState();
  const update = (): void => a.update(new RemoteSample(), own.x, own.y + 1.6, own.z, own, -1, 0, 1, () => false, (_o, key) => void heard.push(KEYS[key]!.key), () => {});
  update();
  for (const m of [BALL_POP, BALL_STREAM, BALL_SHUTS, BALL_CAUGHT]) a.ball(m, true, 1, 2, 3);
  a.ball(BALL_POP, false, 1, 2, 3);
  const k = (id: string): number => reg.index.get(id)!;
  // A slingshot's stone has no point to stick by, and a burning arrow's fire is no shock.
  for (const [ammo, body] of [["core:arrow_stone", false], ["core:stone", false], ["core:dart_shock", true], ["core:arrow_flame", true], ["core:bola", true]] as const) a.ended(1, 2, 3, k(ammo), body);
  update();
  expect(heard).toEqual(["ball/keep", "ball/stream", "ball/shut", "ball/catch", "ball/loose", "stick", "zap", "bola"]);
});

test("another's arrow is heard as it passes near the ear, and a whistle near from the body that whistled", () => {
  const a = new ActionSounds(reg, () => -1);
  const heard: string[] = [];
  const own = ownState(), ey = own.y + 1.6;
  const remote = new RemoteSample();
  remote.count = 1;
  remote.id[0] = 9;
  remote.x[0] = own.x + 5;
  remote.y[0] = own.y;
  remote.z[0] = own.z;
  const update = (): void => a.update(remote, own.x, ey, own.z, own, -1, 0, 1, () => false, (_o, key, _e, _x, _y, _z, _l, _v, _f, delay) => void heard.push(`${KEYS[key]!.key} ${(delay ?? 0).toFixed(1)}`), () => {});
  update();
  const arrow = reg.index.get("core:arrow_stone")!;
  // Loosed 40 m off at 40 m/s, it passes a metre over the ear a second later. One loosed wide, or the player's own, is not heard passing.
  const loosed = (dx: number, mine: boolean): CombatEvent => combatEvent(EVENT_SHOT, { x: own.x + dx, y: ey + 1, z: own.z - 40, item: arrow, flies: true, vx: 0, vy: 4.905, vz: 40, far: 80, mine });
  a.absorb([loosed(0, false), loosed(20, false), loosed(0, true)], [], 0);
  // One whistle from a body drawn, and one from a body not drawn.
  a.absorb([combatEvent(EVENT_WHISTLE, { id: makeHandle(9, 1), reason: ORDER_ATTACK }), combatEvent(EVENT_WHISTLE, { id: makeHandle(10, 1), reason: ORDER_ATTACK })], [], 0);
  update();
  expect(heard.filter((h) => h.startsWith("fly/") || h.startsWith("whistle/"))).toEqual(["fly/arrow 1.0", "whistle/attack 0.0"]);
});

test("the nearest two fuses, flares and clouds loop, and an egg is heard laid and hatched", () => {
  const owners: string[] = [];
  const p = new PropSounds(reg, (id) => owners.push(id) - 1);
  const remote = new RemoteSample();
  const heard: string[] = [], loops: string[] = [];
  /** What the snapshot holds: id, kind, x and, for an egg, the tick it was laid and the tick it hatches. */
  const hold = (rows: [number, string, number, number?, number?][]): void => {
    remote.count = rows.length;
    rows.forEach(([id, kind, x, laid = 0, hatch = 0], i) => {
      [remote.id[i], remote.kind[i], remote.x[i], remote.y[i], remote.z[i]] = [id, reg.index.get(kind)!, x, 0, 0];
      [remote.span[i], remote.grown[i]] = [hatch - laid, hatch];
    });
  };
  const frame = (): void => {
    loops.length = 0;
    p.update(remote, 0, 0, 0, (o, key, _e, x) => void heard.push(`${KEYS[key]!.key} ${owners[o]} ${x}`), (_id, o, key, x, _y, _z, _l, on) => void (on && loops.push(`${KEYS[key]!.key} ${owners[o]} ${Math.round(x)}`)));
  };
  remote.tick = 1000;
  const grenades: [number, string, number][] = [[1, "core:grenade_live", 9], [2, "core:grenade_live", 3], [3, "core:grenade_live", 6]];
  // An egg there when the player came is not heard laid.
  hold([...grenades, [4, "core:flare_live", 20], [5, "core:cloud_smoke", 20], [6, "core:egg_raptor", 2, 990, 1300]]);
  frame();
  // A cloud is heard from its edge nearest the ear.
  expect(loops).toEqual(["fuse core:grenade_live 3", "fuse core:grenade_live 6", "flare core:flare_live 20", "smoke core:cloud_smoke 11"]);
  // One laid now is heard; one set down again, laid long ago, is not.
  hold([[6, "core:egg_raptor", 2, 990, 1300], [7, "core:egg_raptor", 4, 995, 1300], [8, "core:egg_raptor", 5, 100, 1300]]);
  frame();
  // Long before its hatching an egg that goes was taken up; near it, it hatched.
  remote.tick = 1100;
  hold([[6, "core:egg_raptor", 2, 990, 1300], [8, "core:egg_raptor", 5, 100, 1300]]);
  frame();
  remote.tick = 1290;
  hold([[8, "core:egg_raptor", 5, 100, 1300]]);
  frame();
  expect(heard).toEqual(["lay core:raptor 4", "hatch core:raptor 2"]);
});

test("the saw motor idles and adds the cutting loop only while engaged", () => {
  const a = new ActionSounds(reg, () => 3), own = ownState(), remote = new RemoteSample();
  const heard: string[] = [];
  const hear: Hear = (_o, key, _e, _x, _y, z) => heard.push(KEYS[key]!.key + " " + Math.round(z));
  own.held = reg.index.get("core:tek_chainsaw")!;
  function frame(act: number): string[] {
    const loops: string[] = [];
    own.act = act;
    a.update(remote, own.x, own.y, own.z, own, -1, 0, 1, () => false, hear, () => {},
      (_i, _o, key) => loops.push(KEYS[key]!.key));
    return loops;
  }
  expect(frame(0)).toEqual([]);
  expect(frame(ACT_RELOAD)).toEqual(["saw/drive"]);
  expect(frame(ACT_SWING)).toEqual(["saw/drive", "saw/cut"]);
  expect(frame(ACT_RELOAD)).toEqual(["saw/drive"]);
  expect(frame(0)).toEqual([]);
  expect(heard).toEqual([]);
});
