// SNARK_GPU=nvidia bun tools/snap/turret-tracking-film.ts --pack var/collection.pack --out var/tracking-fire.mp4
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import "../../client/core/effects-late.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { linesOf, newLine } from "../../client/core/mounts-late.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { DRAW_TEXTURED } from "../../client/core/render/packet.ts";
import { MountPass } from "../../client/core/render/passes/mounts.ts";
import { Scene } from "../../client/core/render/scene.ts";
import { ClientSession, RemoteSample } from "../../client/core/session.ts";
import { FLASH_MS, Shots } from "../../client/core/shots.ts";
import { TRACER_MS } from "../../client/core/tracer.ts";
import { TURRET_MODELS } from "../../shared/content/turret-models.ts";
import { LoopbackNet } from "../../shared/net/loopback.ts";
import type { StructureDef } from "../../shared/content/kinds/structures.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { mapHeightfield } from "../../shared/world/mapfile.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { FakeNet } from "../../tests/fixtures/assetnet.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import { findChrome } from "../chrome.ts";
import { litProbe } from "../probe-lit.ts";
import { Shot, type LitCheck } from "../probe-lit/shot.ts";
import type { GameFiles } from "./files.ts";
import { stageFiles } from "./turret-family.ts";
import { recordTracking } from "./turret-tracking.ts";

type Trace = ReturnType<typeof recordTracking>;
const panels = [{ key: "course", width: 908 }, { key: "mount", width: 584 }] as const;
const height = 618;
const batch = 100;

function take(trace: Trace, files: GameFiles, panel: typeof panels[number], start: number, stop: number, work: string): LitCheck {
  const key = panel.key + start;
  const map = flatMap();
  map.tint.fill(104);
  const hf = mapHeightfield(map), reg = coreRegistry();
  const structs = new StructureStore(map.dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  const world = { dims: map.dims, hf, structs };
  for (const o of trace.cover) structs.add(reg.index.get(o.kind)!, ...o.at, o.yaw, 0, 3000);
  const ref = structs.add(reg.index.get(trace.mount.kind)!, ...trace.mount.at, trace.mount.yaw, 1, 3000);
  if (ref !== trace.mount.ref) throw new Error("stage structure order differs from the simulation");
  const port = new FakeNet(files.files);
  const scene = new Scene(world, reg, parsePack(files.files[0]!), { manifest: files.manifest, port });
  const pass = new MountPass(reg, scene.assets);
  const aim = { yaw: 0, pitch: 0 };
  pass.aims = new Map([[ref, aim]]);
  scene.mountPass = pass;
  scene.shots = new Shots(reg);
  const session = new ClientSession(new LoopbackNet().connect(), { name: "observer", key: new Uint8Array(16), registry: reg, resolveMap: () => hf });
  const lines = linesOf(scene.shots);
  const remote = new RemoteSample(), target = trace.target;
  remote.count = 1;
  remote.id[0] = target.id;
  remote.gen[0] = target.gen;
  remote.kind[0] = reg.index.get(target.kind)!;
  remote.flags[0] = target.flags;
  remote.colors.set(target.colors);
  if (target.look.length) {
    remote.hasLook[0] = 1;
    remote.look.set(target.look);
  }
  scene.assets.tier = tierOf("high");
  scene.hour = 15.6;
  scene.canvasWidth = panel.width;
  scene.canvasHeight = scene.viewHeight = height;
  const cam = new Camera();
  cam.aspect = panel.width / height;
  const [x, y, z] = trace.mount.at;
  const wide = panel.key === "course";
  const distance = trace.mount.kind.includes("heavy") ? 1.42 : trace.mount.kind.endsWith("tek") ? 1.24 : 1;
  cam.x = x + (wide ? 27 : 2.48 * distance);
  cam.z = z + (wide ? -9 : -2.34 * distance);
  cam.y = y + (wide ? 3.2 : 1.24);
  const dx = x - cam.x, dz = z - cam.z;
  cam.yaw = Math.atan2(dx, dz);
  cam.pitch = Math.atan2(y + (wide ? 1.3 : 0.33) - cam.y, Math.hypot(dx, dz));
  cam.fovY = (wide ? 35.5 : 38) * Math.PI / 180;
  cam.update();
  const shot = new Shot(key, panel.width, height, hf, files.files[0]!);
  shot.shadows = true;
  shot.manifest = files.manifest;
  const def = reg.defs[reg.index.get(trace.mount.kind)!] as StructureDef;
  const mount = def.mount!;
  const focus = [def.mesh!, mount.head, mount.parked!, mount.light!].map(id => scene.assets.table.find(id));
  function frame(i: number, warming = false) {
    const f = trace.frames[i]!;
    const now = scene.now + 1000 / trace.tickRate;
    scene.now = now;
    port.advance(now);
    structs.setMountOnline(ref, f.online);
    aim.yaw = f.yaw;
    aim.pitch = f.pitch;
    remote.tick = f.tick;
    [remote.x[0], remote.y[0], remote.z[0]] = f.target;
    remote.yaw[0] = f.targetYaw;
    remote.anim[0] = f.anim;
    remote.cue[0] = f.cue;
    lines.count = 0;
    for (const s of trace.shots) {
      const age = (f.tick - s.tick) * 1000 / trace.tickRate;
      if (age < 0 || age >= Math.max(FLASH_MS, TRACER_MS)) continue;
      const [mx, my, mz] = s.from, dx = s.to[0] - mx, dy = s.to[1] - my, dz = s.to[2] - mz, length = Math.hypot(dx, dy, dz);
      const born = now - age;
      // An auto turret's flash and streak, at their middle size.
      Object.assign((lines.ring[lines.count++] ??= newLine()), { x: mx, y: my, z: mz, dx: dx / length, dy: dy / length, dz: dz / length, length, until: born + TRACER_MS, born, far: 0, long: 0.3, wide: 0.18, thick: 0.025 });
      if (s.hit && s.tick === f.tick) scene.characters.impact(remote.kind[0]!, target.id, f.targetYaw, -1, dx / length, dy / length, dz / length, 0.5);
    }
    scene.shotTick = f.tick;
    if (!warming && trace.events?.length) {
      for (const row of trace.events) if (row.tick === f.tick) session.events.push(row.event);
      scene.shots!.absorb(session, world, now, remote);
    }
    scene.shots!.step(world, remote, f.tick, now);
    const p = scene.build(cam, remote, focus);
    if (!wide && !warming) {
      const head = focus[f.online ? 1 : 2];
      let detailed = false;
      for (let draw = 0; draw < p.drawCount; draw++) {
        if (p.drawMesh[draw] === head && p.drawLod[draw] === 0 && (p.drawFlags[draw]! & DRAW_TEXTURED)) detailed = true;
      }
      if (!detailed) throw new Error("missing the painted production head at tick " + f.tick);
    }
    return p;
  }
  return {
    name: key,
    shots() {
      const warm = Math.max(0, start - 15);
      for (let n = 0; n < 120; n++) {
        const p = frame(warm, true);
        if (p.uploads.length || p.drops.length || p.assetUploads.length || p.assetDrops.length || p.texUploads.length || p.texDrops.length || p.pieceUploads || p.faceUploads || p.printUploads) shot.add(p, false);
        else if (n >= 20 && !scene.assets.residency.waiting && !scene.assets.residency.flying) break;
      }
      for (let i = warm; i < stop; i++) shot.add(frame(i), i >= start);
      return [shot];
    },
    judge(back) {
      const fd = openSync(join(work, panel.key + ".rgba"), "a");
      try {
        for (const k of shot.read) {
          const px = back.pixels(key, k);
          if (!px) throw new Error("missing WebGL frame " + key + "/" + k);
          writeSync(fd, px);
        }
      } finally { closeSync(fd); }
      return { ok: true, lines: [shot.read.length + " frames from " + back.device.renderer] };
    },
  };
}

function captions(t: Trace, ticks: number[], fps: number): string {
  const clock = (tick: number) => {
    const cs = Math.round(tick * 100 / fps);
    return "0:00:" + String(Math.floor(cs / 100)).padStart(2, "0") + "." + String(cs % 100).padStart(2, "0");
  };
  const headers = {"front":"Initial lock","right":"Right traverse","rear":"Rear traverse","rising":"Climbing target","overhead":"Overhead target","descending":"Descending target","underneath":"Under the mount","approach":"Approach to cover","cover":"Crossing behind cover","reacquire":"Leaving cover","off":"Owner switch off","online":"Owner switch on"};
  let s = `[Script Info]
ScriptType: v4.00+
PlayResX: 1536
PlayResY: 780
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Label,DejaVu Sans,27,&H00E5EEF3,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const add = (a: number, b: number, x: number, y: number, text: string, style = "") => {
    s += `Dialogue: 0,${clock(a)},${clock(b)},Label,,0,0,0,,{\\pos(${x},${y})${style}}${text}\n`;
  };
  const end = ticks.length;
  const model = TURRET_MODELS.find(m => m.id === t.mount.kind)!;
  add(0, end, 20, 11, model.label.toUpperCase(), "\\b1\\fs32");
  const tagline = fps === t.tickRate ? "TRACKING & LINE OF SIGHT" : "VERTICAL TRACKING   /   HALF SPEED";
  add(0, end, 887, 21, tagline, "\\fs18\\fsp2\\c&HCFC4A0&");
  add(0, end, 18, 687, "TARGET COURSE", "\\fs16\\fsp2\\c&HCFC4A0&");
  add(0, end, 944, 687, "MOUNT CAMERA", "\\fs16\\fsp2\\c&HCFC4A0&");
  const impacts = model.tier === "tek" ? t.impacts : t.shots;
  for (const [i, tick] of ticks.entries()) {
    const f = t.frames[tick]!, hits = impacts.filter(s => s.tick <= tick && s.hit).length;
    const phase = headers[f.phase as keyof typeof headers] ?? f.phase;
    add(i, i + 1, 18, 715, phase, "\\b1");
    const state = !f.online ? "OFF" : f.state === 2 ? "TRACKING" : "IDLE";
    add(i, i + 1, 944, 715, state + "    /    " + Math.round(f.pitch * 180 / Math.PI) + "° pitch    /    " + hits + " hits", "\\fs23");
  }
  return s;
}

async function main() {
  const { values } = parseArgs({ options: { pack: {type:"string",default:"var/collection.pack"}, kind: {type:"string"}, trace: {type:"string"}, vertical: {type:"boolean"}, out: {type:"string",default:"var/tracking-fire.mp4"} } });
  const trace: Trace = values.trace || !values.kind
    ? JSON.parse(readFileSync(values.trace ?? "var/turret-tracking.json", "utf8"))
    : recordTracking(values.kind);
  if (values.kind && trace.mount.kind !== values.kind) throw new Error("trace does not match " + values.kind);
  const ranges = values.vertical ? [[151, 205], [240, 292]] : [[0, trace.frames.length]];
  const ticks = ranges.flatMap(([start, stop]) => Array.from({length:stop! - start!}, (_, i) => start! + i));
  const fps = values.vertical ? trace.tickRate / 2 : trace.tickRate;
  const chrome = findChrome();
  if (!chrome) throw new Error("Chrome is required");
  const out = resolve(values.out!);
  mkdirSync(dirname(out), { recursive: true });
  const work = mkdtempSync(join(dirname(out), ".tracking-"));
  try {
    const files = await stageFiles(values.pack!, [trace.target.kind, ...trace.cover.map(o => o.kind)]);
    const checks: LitCheck[] = [];
    for (const p of panels) for (const [first, last] of ranges) for (let i = first!; i < last!; i += batch) {
      let active: LitCheck | null = null;
      checks.push({
        name: p.key + i,
        shots() {
          active = take(trace, files, p, i, Math.min(i + batch, last!), work);
          return active.shots();
        },
        judge(back) {
          const result = active!.judge(back);
          active = null;
          return result;
        },
      });
    }
    if (!(await litProbe(chrome, checks))) throw new Error("WebGL refused a tracking frame");
    writeFileSync(join(work, "legend.ass"), captions(trace, ticks, fps));
    const input = (p: typeof panels[number]) => ["-f","rawvideo","-pix_fmt","rgba","-s",p.width+"x"+height,"-framerate",String(fps),"-i",p.key+".rgba"];
    const r = Bun.spawnSync(["ffmpeg","-nostdin","-loglevel","error","-y",...panels.flatMap(input),"-filter_complex_threads","2","-filter_complex",
      "[0:v]pad=1536:780:16:59:color=0x182128[base];[base][1:v]overlay=936:59,ass=legend.ass[v]","-map","[v]","-r",String(trace.tickRate),"-c:v","libx264","-crf","17","-threads","4","-pix_fmt","yuv420p","-movflags","+faststart","out.mp4"], {cwd:work,stderr:"inherit"});
    if (r.exitCode) throw new Error("tracking movie encode failed");
    renameSync(join(work,"out.mp4"),out);
  } finally { rmSync(work, { recursive: true, force:true }); }
}
if (import.meta.main) await main();
