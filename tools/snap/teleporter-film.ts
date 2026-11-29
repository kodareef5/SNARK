// Records one camera of a real trip in a Tek loading yard at 720p30.
// bun tools/snap/teleporter-film.ts --view departure --out var/trip [--timing] [--hour 23] [--tier lowpoly]
// Pass --bank to share one revision's packed art between cameras. The full film command supplies a fresh folder.
import "../../client/core/teleport-late.ts";
import "../../client/core/sound-late.ts";
import { FilmAudio } from "./film-audio.ts";
import { buildSounds } from "../pack/sound.ts";
import { closeSync, existsSync, readFileSync, mkdirSync, openSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { App } from "../../client/core/app.ts";
import type { FramePacket } from "../../client/core/render/packet.ts";
import { takeTeleports } from "../../client/core/teleport/told.ts";
import { TP_BEGIN } from "../../shared/net/teleport.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { buildProvingHeightfield } from "../../shared/world/proving.ts";
import { writeMap, type MapStatic } from "../../shared/world/mapfile.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { FakeNet } from "../../tests/fixtures/assetnet.ts";
import { goTo, onPad, pad, padCamp, stand } from "../../tests/fixtures/teleport.ts";
import { pos, put, survivor, tame, type ScreenHarness } from "../../tests/kit/kit.ts";
import { findChrome } from "../chrome.ts";
import { litProbe } from "../probe-lit.ts";
import { Shot } from "../probe-lit/shot.ts";
import { gameFiles, type GameFiles } from "./files.ts";

const { values } = parseArgs({
  options: {
    view: { type: "string", default: "departure" },
    out: { type: "string", default: "var/teleporter-film" },
    bank: { type: "string" },
    timing: { type: "boolean" },
    tier: { type: "string", default: "high" },
    hour: { type: "string", default: "15:30" },
  },
});
const view = values.view!,
  out = values.out!;
if (!["departure", "arrival", "traveller"].includes(view)) throw new Error("expected departure, arrival or traveller");
if (!["high", "medium", "lowpoly"].includes(values.tier!)) throw new Error("expected high, medium or lowpoly");
const width = 1280,
  height = 720;
const tag = view + (values.timing ? "-timing" : "");
mkdirSync(out, { recursive: true });
async function movieAssets(bank?: string): ReturnType<typeof gameFiles> {
  if (!bank) return gameFiles();
  const header = join(bank, "manifest.json");
  if (existsSync(header)) {
    const manifest: GameFiles["manifest"] = JSON.parse(readFileSync(header, "utf8"));
    return { manifest, files: manifest.files.map((_, index) => Bun.mmap(join(bank, String(index)), { shared: false })) };
  }
  const files = await gameFiles();
  mkdirSync(bank, { recursive: true });
  files.files.forEach((bytes, index) => writeFileSync(join(bank, String(index)), bytes));
  writeFileSync(header, JSON.stringify(files.manifest));
  return files;
}
const files = await movieAssets(values.bank);
Bun.gc(true);
const sounds = buildSounds(files.files.length);
if (!sounds) throw new Error("no game audio installed");
files.manifest.sounds = sounds.sounds;
files.manifest.files.push({ name: "core.snsd", bytes: sounds.bytes.length, role: "sound" });
files.files.push(sounds.bytes);
const sound = new FilmAudio();
const boot = parsePack(files.files[0]!);
if (!boot.meshIndex.has("core:teleporter_pad")) throw new Error("missing pad art");
const port = new FakeNet(files.files);
const ground = buildProvingHeightfield();
const statics: MapStatic[] = [];
for (const x of [215, 275]) {
  for (let bay = -7; bay <= 7; bay++)
    for (let level = 0; level < (Math.abs(bay) < 3 ? 1 : 2); level++) {
      statics.push({ kind: Math.abs(bay) === 4 ? "core:wall_tek" : "core:wall_metal", x: x + bay * 3, y: level * 3 + 1.5, z: 174, yaw: 0 });
    }
  for (const dx of [-12, 10, 12]) statics.push({ kind: "core:storage_box", x: x + dx, y: 0.55, z: 178 + (dx % 3), yaw: 3000 });
}
const map = writeMap(flatMap(8, { id: "review:tek_yard", heights: ground.heights, tint: ground.tint, statics }));
const camp = padCamp({ fps: 30, tribe: "Ridge", god: true, place: { map, at: () => ({ x: 215, z: 195 }) } });
const h = camp.h as ScreenHarness,
  ada = camp.ada;
h.say(ada, "settime " + values.hour);
const a = pad(h, ada, camp.at),
  b = pad(h, ada, { x: 275, z: 195 });
const A = onPad(h, a),
  B = onPad(h, b);
put(h, ada, { x: A.x, z: A.z - 14 });

let shot: Shot | undefined;
let recording = false;
let sample = 0;
let goTick = Infinity;
const marks = [-112, -60, -21, -18, -14, -9, -5, -2, 0, 2, 5, 9, 12, 14, 18, 30];
let mark = 0;
const ticks: number[] = [];
const sampleRows: number[] = [];
const screenName = view === "traveller" ? "eve" : view === "departure" ? "wat" : "wes";
const transfers = (p: FramePacket) =>
  p.uploads.length +
  p.drops.length +
  p.assetUploads.length +
  p.assetDrops.length +
  p.texUploads.length +
  p.texDrops.length +
  p.pieceUploads +
  p.faceUploads +
  p.printUploads;
const goal = view === "arrival" ? B : A;
h.open = (name, link) => {
  const s = h.join(name, link, { manual: true });
  const app = new App(s, h.reg, boot, { manifest: files.manifest, port });
  app.sound = sound;
  app.ui.settings.muted = false;
  h.screens.set(s, { app, width, height, packet: null });
  app.ui.settings.tier = values.tier as "high";
  app.ui.settings.steady = false;
  app.ui.settings.thirdPerson = app.view.thirdPerson = view === "traveller";
  const frame = app.frame.bind(app);
  app.frame = (now, w, hh) => {
    port.advance(now);
    const body = s.own;
    if (view === "traveller") {
      app.controls.yaw = 2.91;
      app.controls.pitch = -0.19;
    } else if (body) {
      app.controls.yaw = Math.atan2(goal.x - body.x, goal.z - body.z);
      app.controls.pitch = Math.atan2(goal.y + 0.8 - (body.y + 1.6), Math.hypot(goal.x - body.x, goal.z - body.z));
    }
    const p = frame(now, w, hh);
    if (!p || !s.world) return p;
    if (!shot) {
      shot = new Shot(tag, width, height, s.world.hf, files.files[0]!);
      shot.manifest = files.manifest;
      shot.shadows = true;
    }
    const tick = view === "traveller" ? s.renderClock : s.shown;
    const n = transfers(p);
    const timed = n === 0 && mark < marks.length && tick - goTick >= marks[mark]! - 0.01;
    const read = recording && (!values.timing || timed);
    if (values.timing && read) mark++;
    if (read || n) shot.add(p, read);
    if (recording) {
      ticks.push(tick);
      if (read) sampleRows.push(sample);
      sample++;
    }
    return p;
  };
  return s;
};
const eve = survivor(h, "eve", { tribe: "Ridge", screen: screenName === "eve", god: true, at: { x: A.x, z: A.z - 15 } });
const bea = survivor(h, "bea", { tribe: "Other", god: true, at: { x: A.x + 30, z: A.z - 30 } });
for (const [s, set] of [
  [ada, "flak"],
  [eve, "meridian"],
  [bea, "hide"],
] as const)
  h.say(s, "armor " + set);
tame(h, ada, "raptor", { at: onPad(h, a, 3.1, 3.4) });
stand(h, ada, a, -2.6, 3.8);
stand(h, eve, a, 0.4, 2.5);
stand(h, bea, a, -5, -0.4);
const watchers = [A, B].map((g, i) => {
  const name = i ? "wes" : "wat";
  return survivor(h, name, { screen: name === screenName, god: true, at: { x: g.x - 3.5, z: g.z + 14.4 } });
});
const actor = view === "traveller" ? eve : watchers[view === "arrival" ? 1 : 0]!;
h.run(1600);
console.log("camera", view, pos(h, actor), "pad", goal);
takeTeleports(ada);
sound.mark();
recording = true;
h.run(1900);
const code = goTo(h, ada, a);
const begin = takeTeleports(ada).find((m) => m.op === TP_BEGIN);
if (!begin) throw new Error("real trip failed to begin, code " + code);
goTick = begin.at;
h.run(6000);
recording = false;
const traveller = pos(h, eve),
  bystander = pos(h, bea);
if (h.host.teleports.bodies !== 3 || Math.hypot(traveller.x - B.x, traveller.z - B.z) > 12 || Math.hypot(bystander.x - A.x, bystander.z - A.z) > 12) {
  throw new Error("the party and bystander did not reach their expected pads");
}
if (!shot || !shot.read.length) throw new Error("no trip frames");
const movie: Shot = shot;
if (values.timing) {
  movie.repeats = 7;
  movie.together = 15;
}
const chrome = findChrome();
if (!chrome) throw new Error("Chrome is required");
console.log("trip frames", movie.frames.length, "read", movie.read.length, "transfer", begin.at, "bodies", h.host.teleports.bodies);
if (!values.timing) await sound.render(chrome, sample, join(out, tag + ".f32"));
if (
  !(await litProbe(
    chrome,
    [
      {
        name: "teleporter " + tag,
        shots: () => [movie],
        judge(back) {
          const times = [];
          const fd = values.timing ? null : openSync(join(out, tag + ".rgba"), "w");
          try {
            for (const [i, k] of movie.read.entries()) {
              const px = back.pixels(tag, k);
              if (!px) throw new Error("missing frame " + k);
              if (fd !== null) writeSync(fd, px);
              const result = back.rounds(tag + "/" + k);
              if (result) times.push({ sample: sampleRows[i], tick: ticks[sampleRows[i]!]! - begin.at, ...result });
            }
          } finally {
            if (fd !== null) closeSync(fd);
          }
          writeFileSync(
            join(out, tag + ".json"),
            JSON.stringify({
              renderer: back.device.renderer,
              ticks: ticks.map((t) => t - begin.at),
              charge: begin.charge,
              bodies: h.host.teleports.bodies,
              times,
            }),
          );
          return { ok: true, lines: [movie.read.length + " frames"] };
        },
      },
    ],
    ["client/core/render/field-sight.ts"],
  ))
)
  throw new Error("GPU capture failed");
