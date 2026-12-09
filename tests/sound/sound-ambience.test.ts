// The ambience director (client/core/sound/ambience.ts) over a small fixture city: its rules file is sound, places and
// hours give the right beds and no more than two fade across, spots come at their rates within their caps and from a
// way, and the fixed places are found from the map's data alike every time, within their caps.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Ambience, HeldBuildings, HeldPieces, type AmbienceOut } from "../../client/core/sound/ambience.ts";
import { LOOP } from "../../client/core/sound/mixer.ts";
import { START_FIELDS, type SoundSink } from "../../client/core/sound/packet.ts";
import { Sounds, type SoundView } from "../../client/core/sound/sounds.ts";
import { WORLD_LOOPS, WorldSounds } from "../../client/core/sound/world.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { ambienceCues, ambienceFaults, type AmbienceRules } from "../../shared/sound/ambience.ts";
import { KEYS, cueKey } from "../../shared/sound/cues.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { parseMap, writeMap } from "../../shared/world/mapfile.ts";
import { FakeNet } from "../fixtures/assetnet.ts";
import { builtCity } from "../fixtures/buildings.ts";
import { PIECE_IDS, PLACES, ambienceCity, ambienceRules, ambienceSounds } from "../fixtures/ambience.ts";
import { coreRegistry } from "../fixtures/world.ts";

const rules = ambienceRules();
const city = ambienceCity();
type Place = keyof typeof PLACES;

/** The beds heard after two surveys at `place` (a new place's bed waits for its second), and every loop asked for. */
const clock = { ms: 0 };

function heard(w: WorldSounds, place: Place, hour: number, y = 1.6, now = clock): { beds: string[]; on: Map<number, string> } {
  const [x, z] = PLACES[place];
  let on = new Map<number, string>();
  for (let k = 0; k < 2; k++) {
    now.ms += 1000;
    on = new Map();
    w.update(now.ms, city.hf, x, city.hf.heightAt(x, z) + y, z, hour, city.trees, (id, key, _l, active) => void (active && on.set(id, KEYS[key]!.key)), () => {}, false, 0, city.map, null);
  }
  return { beds: [...on].filter(([id]) => id === WORLD_LOOPS || id === WORLD_LOOPS + 1).map(([, k]) => k), on };
}

test("the rules file is sound: cues fired, street types in the streets' order", () => {
  expect(ambienceFaults(rules)).toEqual([]);
  const streets = JSON.parse(readFileSync(join(import.meta.dir, "../../tools/mapworld/rules/streets.json"), "utf8")) as { types: Record<string, unknown> };
  expect(rules.streetTypes).toEqual(Object.keys(streets.types));
  // Every spot and city bed the catalogue fires is one the rules name, and no other.
  const cityBed = /^bed\/(downtown|residential|waterfront|marina|industrial|park|alley|rooftop|highway)\//;
  const catalogued = KEYS.map((k, i) => (k.cue.kind === "ambient" || cityBed.test(k.key) ? i : -1)).filter((i) => i >= 0);
  expect(ambienceCues(rules).sort((a, b) => a - b)).toEqual(catalogued);
  const broken: AmbienceRules = { ...rules, rules: [{ id: "x", when: { street: ["lane"], floors: [1, 2] }, bed: { cue: "bed/nowhere/{time}" } }] };
  expect(ambienceFaults(broken).map((f) => /"lane"|"floors"|nowhere\/day|nowhere\/night/.exec(f)?.[0])).toEqual(['"lane"', '"floors"', "nowhere/day", "nowhere/night"]);
});

test("places and hours give their beds; off the city the world's own still play", () => {
  const w = new WorldSounds(rules, PIECE_IDS);
  const bed = (place: Place, hour: number, y?: number): string[] => heard(w, place, hour, y).beds;
  expect(bed("downtown", 12)).toEqual(["bed/downtown/day"]);
  expect(bed("downtown", 23)).toEqual(["bed/downtown/night"]);
  expect(bed("alley", 12)).toEqual(["bed/alley/day"]);
  expect(bed("residential", 12)).toEqual(["bed/residential/day"]);
  expect(bed("industrial", 2)).toEqual(["bed/industrial/night"]);
  expect(bed("highway", 12)).toEqual(["bed/highway/day"]);
  expect(bed("towers", 12)).toEqual(["bed/downtown/day"]);
  expect(bed("park", 12)).toEqual(["bed/park/day"]);
  expect(bed("waterfront", 12)).toEqual(["bed/waterfront/day"]);
  expect(bed("downtown", 12, 30)).toEqual(["bed/rooftop/day"]);
  expect(bed("wild", 12)).toEqual(["bed/grass/day"]);
  expect(bed("wood", 23)).toEqual(["bed/jungle/night"]);
  const beach = heard(w, "beach", 12);
  expect([beach.beds, beach.on.get(WORLD_LOOPS + 12)]).toEqual([["bed/beach/day"], "shore"]);
  const under = heard(w, "sea", 12, -6);
  expect([under.beds, [...under.on.values()]]).toEqual([[], ["underwater"]]);
  // Without the rules, the pavement is the meadow's as before.
  expect(heard(new WorldSounds(), "downtown", 12).beds).toEqual(["bed/grass/day"]);
});

test("a new place's bed waits for a second survey, and only two loops ever hold a bed", () => {
  const w = new WorldSounds(rules, PIECE_IDS);
  const now = { ms: 0 };
  heard(w, "downtown", 12, 1.6, now);
  const ids = new Set<number>();
  const once = (place: Place): string[] => {
    const [x, z] = PLACES[place], on: string[] = [];
    now.ms += 1000;
    w.update(now.ms, city.hf, x, 1.6, z, 12, city.trees, (id, key, _l, active) => {
      if (/^bed\/(?!sea$)/.test(KEYS[key]?.key ?? "")) ids.add(id);
      if (active && (id === WORLD_LOOPS || id === WORLD_LOOPS + 1)) on.push(KEYS[key]!.key);
    }, () => {}, false, 0, city.map, null);
    return on;
  };
  expect(once("alley")).toEqual(["bed/downtown/day"]);
  expect(once("alley")).toEqual(["bed/alley/day"]);
  for (const p of ["residential", "industrial", "highway", "park", "wild", "downtown", "alley"] as const) once(p), once(p);
  expect([...ids].sort()).toEqual([WORLD_LOOPS, WORLD_LOOPS + 1]);
});

/** Spots heard over `seconds` at 10 frames a second, each its key, time, place and the ear's. */
function spots(a: Ambience, place: Place, hour: number, seconds: number): { key: number; ms: number; d: number; dy: number; x: number; z: number }[] {
  const [x, z] = PLACES[place], y = 1.6, out: { key: number; ms: number; d: number; dy: number; x: number; z: number }[] = [];
  let ms = 0;
  const sink: AmbienceOut = { spot: (key, sx, sy, sz) => out.push({ key, ms, d: Math.hypot(sx - x, sz - z), dy: sy - city.hf.heightAt(sx, sz), x: sx - x, z: sz - z }), emit: () => {}, want: () => {} };
  a.survey(city.hf, x, y, z, hour, 0, city.trees(x, z, 30), y, city.map);
  for (; ms < seconds * 1000; ms += 100) a.frame(ms, hour, city.hf, x, y, z, y, sink);
  return out;
}

test("spots come at their rate, from a way round the ear, within their hours and caps", () => {
  const song = cueKey("spot/bird/song"), crow = cueKey("spot/bird/crow"), owl = cueKey("spot/bird/owl");
  const own: AmbienceRules = {
    ...rules, max: 2,
    rules: [
      { id: "a", when: { city: true }, max: 1, spots: [{ cue: "spot/bird/song", every: [10, 20], near: 8, far: 30, height: [3, 10], long: 4 }, { cue: "spot/bird/crow", every: [10, 20], near: 15, far: 60, height: [5, 20], long: 4 }] },
      { id: "b", when: { city: true }, spots: [{ cue: "spot/bird/owl", every: [5, 5], near: 20, far: 20, hours: [20, 4], long: 1 }] },
    ],
  };
  const day = spots(new Ambience(own, PIECE_IDS), "residential", 12, 3600);
  // Two spots of one rule, each every 15 s on average, share its one place at a time: about 2 x 240 an hour, few held back.
  const n = (k: number): number => day.filter((s) => s.key === k).length;
  expect(n(song)).toBeGreaterThan(200);
  expect(n(song)).toBeLessThan(260);
  expect(n(crow)).toBeGreaterThan(200);
  expect(n(owl)).toBe(0);
  for (let k = 1; k < day.length; k++) expect(day[k]!.ms - day[k - 1]!.ms).toBeGreaterThanOrEqual(4000);
  for (const s of day.filter((s) => s.key === song)) {
    expect(s.d).toBeGreaterThanOrEqual(8);
    expect(s.d).toBeLessThanOrEqual(30);
    expect(s.dy).toBeGreaterThanOrEqual(3 - 1e-9);
    expect(s.dy).toBeLessThanOrEqual(10 + 1e-9);
  }
  // From every side.
  expect(new Set(day.map((s) => Math.floor((Math.atan2(s.z, s.x) + Math.PI) / (Math.PI / 2)))).size).toBe(4);
  // By night the owl every 5 s, and both rules together never more than the file's two at once.
  const night = spots(new Ambience(own, PIECE_IDS), "residential", 23, 600);
  expect(night.filter((s) => s.key === owl).length).toBeGreaterThan(110);
  expect(night.filter((s) => s.key === song).length).toBeGreaterThan(30);
  for (const s of night) expect(night.filter((t) => t.ms <= s.ms && t.ms > s.ms - (t.key === owl ? 1000 : 4000)).length).toBeLessThanOrEqual(2);
  // A spot not of the city does not sound in the wild.
  expect(spots(new Ambience(own, PIECE_IDS), "wild", 12, 120)).toEqual([]);
});

test("the file's spots in a downtown street hold its caps and rules", () => {
  const a = new Ambience(rules, PIECE_IDS);
  const day = spots(a, "downtown", 12, 1800);
  const allowed = new Set(["spot/bus/brakes", "spot/door/shop", "spot/pigeons", "spot/horn/far", "spot/siren/far", "spot/helicopter/far", "spot/ruin/groan", "spot/creak", "spot/ruin/glass"].map(cueKey));
  expect(day.length).toBeGreaterThan(60);
  for (const s of day) expect(allowed.has(s.key)).toBe(true);
  for (const s of day) expect(day.filter((t) => t.ms <= s.ms && t.ms > s.ms - 6000).length).toBeLessThanOrEqual(rules.max);
});

test("fixed places are found from the map alike every time, nearest first, within their caps", () => {
  const at = (x: number, z: number, hour: number, a = new Ambience(rules, PIECE_IDS)): { ids: number[]; xyz: number[][]; emitter: number[] } => {
    a.survey(city.hf, x, 1.6, z, hour, 0, 0, 1.6, city.map);
    return { ids: [...a.chosenId.subarray(0, a.chosen)], xyz: Array.from({ length: a.chosen }, (_, k) => [a.chosenX[k]!, a.chosenY[k]!, a.chosenZ[k]!]), emitter: [...a.chosenEmitter.subarray(0, a.chosen)] };
  };
  const [x, z] = PLACES.downtown;
  const first = at(x, z, 3.5);
  expect(at(x, z, 3.5)).toEqual(first);
  const kept = new Ambience(rules, PIECE_IDS);
  at(x + 40, z, 3.5, kept);
  expect(at(x, z, 3.5, kept)).toEqual(first);
  // Every kind of fixed place is near this ear before dawn, within the file's cap of eight and each emitter's own.
  const list = rules.emitters.list;
  expect(first.ids.length).toBe(rules.emitters.max);
  expect(new Set(first.ids).size).toBe(first.ids.length);
  for (let e = 0; e < list.length; e++) expect(first.emitter.filter((k) => k === e).length).toBeLessThanOrEqual(list[e]!.max);
  first.xyz.forEach(([px, py, pz], k) => expect(Math.hypot(px! - x, py! - 1.6, pz! - z)).toBeLessThanOrEqual(list[first.emitter[k]!]!.range));
  expect(new Set(first.emitter.map((e) => list[e]!.cue))).toEqual(new Set(["spot/crossing/beep", "spot/neon/buzz", "spot/lamp/hum", "spot/ac/unit", "spot/sprinkler"]));
  const d = first.xyz.map(([px, py, pz]) => Math.hypot(px! - x, py! - 1.6, pz! - z));
  expect(d).toEqual([...d].sort((p, q) => p - q));
  // At noon the lamps, the signs and the sprinklers are off.
  const noon = at(x, z, 12);
  expect(new Set(noon.emitter.map((e) => list[e]!.cue))).toEqual(new Set(["spot/crossing/beep", "spot/neon/buzz", "spot/ac/unit"]));
  expect(noon.emitter.every((e) => list[e]!.id !== "shop signs")).toBe(true);
  // In the wild, none.
  expect(at(...PLACES.wild, 3.5).ids).toEqual([]);
});

test("the session's pieces are read from its structure store's chunks near the ear", () => {
  const reg = coreRegistry(), store = new StructureStore({ chunksX: 4, chunksZ: 4 }, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  const signal = reg.index.get("core:zzstreet_signal")!, lamp = reg.index.get("core:zzstreet_lamp")!;
  store.add(signal, 100, 3, 100, 0, 0, 100);
  store.add(lamp, 104, 4, 100, 0, 0, 100);
  store.add(signal, 180, 3, 100, 0, 0, 100);
  const pieces = new HeldPieces();
  pieces.of = store;
  const wanted = new Uint8Array(reg.ids.length);
  wanted[signal] = 1;
  const found: number[][] = [];
  pieces.near(110, 100, 20, wanted, { piece: (kind, px, py, pz) => void found.push([kind, px, py, pz]) });
  expect(found).toEqual([[signal, 100, 3, 100]]);
});

test("the map's buildings are each told once, a building in two sectors too", () => {
  const built = builtCity(), b = parseMap(writeMap(built.map)).buildings!, held = new HeldBuildings();
  held.of = b;
  const told: { id: number; x: number; z: number; storeys: number; kind: string }[] = [];
  const visit = { building: (id: number, x: number, z: number, _c: number, _s: number, _w: number, _d: number, _b: number, storeys: number, kind: string) => void told.push({ id, x, z, storeys, kind }) };
  held.near(0, 0, 1000, visit);
  expect(told.map((t) => t.id).sort()).toEqual(built.buildings.map((r) => r.id).sort());
  for (const r of built.buildings) expect(told.find((t) => t.id === r.id)).toMatchObject({ storeys: r.storeys, kind: r.kind });
  // Near one, only it.
  const one = told[0]!;
  told.length = 0;
  held.near(one.x, one.z, 1, visit);
  expect(told.map((t) => t.id)).toEqual([one.id]);
});

test("a downtown street at night is heard: its bed, its fixed places placed, its spots", () => {
  const reg = coreRegistry(), made = ambienceSounds(), city = ambienceCity(reg.ids);
  const net = new FakeNet([new Uint8Array(0), made.file], { latencyMs: 1, bytesPerSecond: 1e8 });
  const sounds = new Sounds(made.manifest, net, reg, () => null);
  const starts: number[][] = [];
  const sink: SoundSink = { running: true, apply: (p) => { for (let i = 0; i < p.starts.length; i += START_FIELDS) starts.push(p.starts.slice(i, i + START_FIELDS)); } };
  const [x, z] = PLACES.downtown;
  const view = { ownId: 0, body: null, own: { alive: false } as SoundView["own"], hour: 3.5, trees: city.trees, map: city.map } as SoundView;
  const ear = { x, y: 1.6, z, yaw: 0, pitch: 0 };
  for (let ms = 0; ms <= 240_000; ms += 50) {
    net.advance(ms);
    sounds.frame(sink, ms, new RemoteSample(), city.hf, ear, { master: 1, effects: 1, ambience: 1, music: 1, interface: 1 }, view);
  }
  const loops = starts.filter((s) => (s[10]! & LOOP) !== 0);
  const placed = loops.filter((s) => Math.hypot(s[5]!, s[6]!, s[7]!) > 0);
  // The bed at the ear on the ambience's bus, and the eight fixed places placed round it.
  expect(loops.some((s) => s[9] === 1 && Math.hypot(s[5]!, s[6]!, s[7]!) === 0)).toBe(true);
  expect(placed.length).toBe(rules.emitters.max);
  expect(placed.every((s) => s[9] === 1)).toBe(true);
  const once = starts.filter((s) => (s[10]! & LOOP) === 0);
  expect(once.length).toBeGreaterThan(3);
  expect(once.every((s) => s[9] === 1 && Math.hypot(s[5]!, s[6]!, s[7]!) > 0)).toBe(true);
});
