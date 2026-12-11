// Benchmark rows for what hearing a flock costs a client each frame: forty dodos within hearing walking about, then all
// startled at once and running, through the creature watcher, the library and the mixer as Sounds.frame runs them; and
// a city street at night with every kind of fixed place of the ambience near the ear, then with the score and a car's
// radio playing as well.
// Medians of many frames; a busy machine moves them.

import { CreatureAnim } from "../../shared/anim/creature.ts";
import { AnimState, CUE_STARTLE, LAYER_FLINCH, bodySeed } from "../../shared/anim/pose.ts";
import { buildRigs } from "../../shared/anim/rigs.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { MANIFEST_VERSION, parseManifest } from "../../shared/pack/manifest.ts";
import { buildProvingHeightfield } from "../../shared/world/proving.ts";
import { RemoteSample } from "../../client/core/session.ts";
import type { SoundSink } from "../../client/core/sound/packet.ts";
import { HeldPieces } from "../../client/core/sound/ambience.ts";
import { Sounds, type SoundView } from "../../client/core/sound/sounds.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { PLACES, ambienceCity, ambienceSounds } from "../../tests/fixtures/ambience.ts";
import { FakeNet } from "../../tests/fixtures/assetnet.ts";
import { corePack } from "../../tests/fixtures/pack.ts";
import { builtSounds } from "../../tests/fixtures/sounds.ts";
import { readFileSync } from "node:fs";
import { BLOCK_SECONDS, RadioPlayer, type RadioData } from "../../client/core/sound/radio.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";

const median = (times: number[]): number => [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)]!;
const DODOS = 40;

export function benchSound(section: (title: string) => void, record: (name: string, value: number, unit: string, budget?: number | null) => void): void {
  section("Sound");
  benchAmbience(record);
  const reg = coreRegistry();
  const kind = reg.index.get("core:dodo")!;
  const rig = buildRigs(corePack().header.rigs, corePack().clips).get("core:dodo");
  if (!rig) return;
  const anim = new CreatureAnim(rig, reg.runAt[kind]!, reg.move[kind]?.swimSpeed ?? 0);
  const made = builtSounds();
  const manifest = parseManifest(JSON.stringify({ version: MANIFEST_VERSION, files: [{ name: "boot", bytes: 0, role: "boot" }, { name: "sounds", bytes: made.file.length, role: "sound" }], boot: 0, clipHash: 0, meshes: [], sounds: made.sounds }));
  const net = new FakeNet([new Uint8Array(0), made.file], { latencyMs: 5, bytesPerSecond: 1e8 });
  const sounds = new Sounds(manifest, net, reg, (k) => (k === kind ? anim : null));
  const hf = buildProvingHeightfield();
  const remote = new RemoteSample();
  let most = 0;
  const sink: SoundSink = { running: true, apply: () => void (most = Math.max(most, sounds.mixer.playing)) };
  const st = new AnimState();
  const ear = { x: 380, y: hf.heightAt(380, 380) + 1.6, z: 380, yaw: 0, pitch: 0 };
  let tick = 1000;
  let now = 0;
  remote.count = DODOS;
  // In rings from 3 to 24 metres out, a third standing and the rest walking; startled, every one runs.
  const frame = (startled: boolean): number => {
    tick += 0.5;
    now += 1000 / 60;
    net.advance(now);
    for (let i = 0; i < DODOS; i++) {
      const a = (i / DODOS) * Math.PI * 2;
      const speed = startled ? 1.36 : i % 3 === 0 ? 0 : 0.6;
      const x = ear.x + Math.sin(a) * (3 + (i % 8) * 3) + (speed * tick) / TICK_RATE / 20;
      const z = ear.z + Math.cos(a) * (3 + (i % 8) * 3);
      st.seed = bodySeed(i + 1);
      st.setMotion(speed, 0, Math.PI / 2, 0);
      st.cue = startled ? CUE_STARTLE : 0;
      st.cueStart = startled ? 3 : 0;
      st.layer = startled ? LAYER_FLINCH : 0;
      st.layerStart = startled ? 3 : 0;
      remote.id[i] = i + 1;
      remote.kind[i] = kind;
      remote.x[i] = x;
      remote.y[i] = hf.heightAt(x, z);
      remote.z[i] = z;
      remote.yaw[i] = Math.PI / 2;
      remote.anim[i] = st.pack();
      remote.cue[i] = st.packCue();
    }
    remote.tick = tick;
    const t0 = performance.now();
    sounds.frame(sink, now, remote, hf, ear, { master: 1, effects: 1, ambience: 1, music: 1, interface: 1 });
    return performance.now() - t0;
  };
  for (let k = 0; k < 120; k++) frame(false);
  const walking = Array.from({ length: 600 }, () => frame(false));
  const startled = Array.from({ length: 600 }, () => frame(true));
  record(`sound work a frame, ${DODOS} dodos about the ear`, median(walking), "ms", 0.5);
  record(`sound work a frame, ${DODOS} dodos startled and running`, median(startled), "ms", 0.5);
  record("most voices playing at once", most, "voices", 32);
  record("sounds started in 20 s", sounds.mixer.stats.started, "sounds");
  record("sounds dropped for want of a voice", sounds.mixer.stats.dropped, "sounds");
}

/**
 * A downtown corner at half past three in the morning: its bed, eight fixed places playing, and its spots as they come.
 * Its pieces are read from a structure store as a session's are, among two thousand others in the chunks about it.
 */
export function benchAmbience(record: (name: string, value: number, unit: string, budget?: number | null) => void): void {
  const reg = coreRegistry(), made = ambienceSounds(), city = ambienceCity(reg.ids);
  const store = new StructureStore({ chunksX: 16, chunksZ: 16 }, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  for (const p of city.pieces) store.add(p.kind, p.x, p.y, p.z, 0, 0, 100);
  const clutter = ["core:zzstreet_lamp", "core:zzstreet_roof_vent", "core:zzstreet_signal_bent", "core:zzstreet_billboard_bare"].map((id) => reg.index.get(id)!);
  for (let k = 0; k < 2000; k++) store.add(clutter[k % 4]!, 260 + ((k * 37) % 128), 2, 30 + ((k * 61) % 128), 0, 0, 100);
  const pieces = new HeldPieces();
  pieces.of = store;
  const net = new FakeNet([new Uint8Array(0), made.file], { latencyMs: 5, bytesPerSecond: 1e8 });
  const sounds = new Sounds(made.manifest, net, reg, () => null);
  const remote = new RemoteSample();
  let most = 0;
  const sink: SoundSink = { running: true, apply: () => void (most = Math.max(most, sounds.mixer.playing)) };
  const [x, z] = PLACES.downtown;
  const view = { ownId: 0, body: null, own: { alive: false }, hour: 3.5, trees: city.trees, map: { buildings: city.map.buildings, pieces } } as unknown as SoundView;
  const ear = { x, y: city.hf.heightAt(x, z) + 1.6, z, yaw: 0, pitch: 0 };
  let now = 0;
  const frame = (): number => {
    now += 1000 / 60;
    net.advance(now);
    // The ear turns slowly, so every placed voice moves each frame.
    ear.yaw = now / 4000;
    const t0 = performance.now();
    sounds.frame(sink, now, remote, city.hf, ear, { master: 1, effects: 1, ambience: 1, music: 1, interface: 1 }, view);
    return performance.now() - t0;
  };
  for (let k = 0; k < 600; k++) frame();
  // A minute of frames, each second's survey of the map among them.
  const times = Array.from({ length: 3600 }, frame);
  record("sound work a frame, a city street at night, every fixed place near", median(times), "ms", 0.3);
  record("worst frame of it", Math.max(...times), "ms");
  record("voices playing there at most", most, "voices");
  const survey = Array.from({ length: 600 }, (_, k) => {
    const t0 = performance.now();
    sounds.world.ambience!.survey(city.hf, x + (k % 9), ear.y, z, 3.5, 0, 0, 1.6, view.map!);
    return performance.now() - t0;
  });
  record("its survey of the map near, once a second", median(survey), "ms");
  // The same street in a car with its radio on, the score playing under it: the radio's plan and the director each frame.
  const data = JSON.parse(readFileSync("assets/source/core/radio/stations.json", "utf8")) as RadioData;
  const songs = data.stations.flatMap((st) => [...st.songs.map((x) => x.track), ...st.jingles]).map((id, k) => ({ id, seconds: id.includes("jingle") ? 10 : 80 + (k % 5) * 10 }));
  sounds.setRadio(data, songs);
  sounds.setMusic([{ id: "city_night", bpm: 90, seconds: 120, layers: ["calm", "tense", "combat", "climax"] }, { id: "drive", bpm: 120, seconds: 120, layers: ["calm", "tense", "combat"] }]);
  remote.count = 1;
  remote.id[0] = 7;
  remote.kind[0] = reg.index.get("core:compact")!;
  remote.x[0] = x;
  remote.y[0] = ear.y - 1;
  remote.z[0] = z;
  remote.radio[0] = 1;
  const inCar = { ...view, vehicle: 7, radio: { tick: 0, dayOffset: 0, scales: { cycle: 1, day: 1, night: 1 }, city: "core:miami" } } as SoundView;
  const radioFrame = (): number => {
    now += 1000 / 60;
    net.advance(now);
    inCar.radio!.tick = (now / 1000) * TICK_RATE;
    ear.yaw = now / 4000;
    const t0 = performance.now();
    sounds.frame(sink, now, remote, city.hf, ear, { master: 1, effects: 1, ambience: 1, music: 1, interface: 1, radio: 1 }, inCar);
    return performance.now() - t0;
  };
  for (let k = 0; k < 600; k++) radioFrame();
  const withRadio = Array.from({ length: 3600 }, radioFrame);
  record("sound work a frame, that street in a car, its radio and the score on", median(withRadio), "ms", 0.3);
  record("worst frame of it", Math.max(...withRadio), "ms");
  const player = new RadioPlayer(data, { song: (t) => songs.find((x) => x.id === t)?.seconds ?? 0, line: () => [5, 6] });
  const layout = Array.from({ length: 60 }, (_, k) => {
    const t0 = performance.now();
    player.items(k % data.stations.length, 100 + k, "core:miami", () => 12);
    return performance.now() - t0;
  });
  record(`laying out a station's ${BLOCK_SECONDS / 3600} hour, every line built`, median(layout), "ms");
}
