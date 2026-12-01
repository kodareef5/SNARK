// Capture the real client and server once per catalog entry, checking which trick the input actually selected.
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { App } from "../../client/core/app.ts";
import { skatePiece } from "../../content/skate-park.ts";
import { BOARD_ID } from "../../content/vehicles/skateboard.ts";
import { dress } from "../../server/commands/combat.ts";
import { defaultLook, LOOK_HAIR, LOOK_SEX, LOOK_SKIN } from "../../shared/anim/look.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { BAIL, FLIP, GRAB, GRIND, MANUAL, REVERT, SLIDE, SPECIAL, SPECIAL_FULL } from "../../shared/sim/skate-state.ts";
import { T_SPIN } from "../../shared/sim/skate-tricks.ts";
import { mapHeightfield, writeMap, type MapStatic } from "../../shared/world/mapfile.ts";
import { FakeNet } from "../../tests/fixtures/assetnet.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { Harness } from "../../tests/fixtures/net.ts";
import { findChrome } from "../chrome.ts";
import { litProbe } from "../probe-lit.ts";
import { Shot, type LitCheck } from "../probe-lit/shot.ts";
import { FAMILIES, moveFrames, type MoveTake } from "../skate/move-takes.ts";
import type { GameFiles } from "./files.ts";
import { stageFiles } from "./turret-family.ts";

type Arg = (name: string) => string | undefined;
const hd = process.env.SNARK_SKATE_HD === "1";
const WIDTH = hd ? 1280 : 896, HEIGHT = hd ? 720 : 504, HZ = 120, RATE = 30;
const prefix = "skate-move-";
function record(files: GameFiles, dir: string, t: MoveTake, female: boolean, hz: number, trace: boolean): LitCheck {
  const takeFrames = moveFrames(t), crash = t.id === "collision-bail";
  let shot: Shot;
  const name = t.id, edge = t.move === GRIND || t.move === SLIDE;
  return {
    name,
    shots() {
      const street: MapStatic[] = [];
      for (let z = 72; z <= 128; z += 8) {
        street.push({ kind: "core:zruin_zwalk8g_concrete", x: 106, y: .075, z, yaw: 49152 });
        if (z % 24 === 0) street.push({ kind: "core:zzstreet_bench", x: 107, y: .15, z, yaw: 16384 });
      }
      if (crash) street.push({ kind: "core:wall", x: 100, y: 1.2, z: 111, yaw: 0 });
      if (edge) street.push({ kind: skatePiece("rail"), x: 100, y: .225, z: t.move === GRIND ? 99.7 : 98.90, yaw: t.move === GRIND ? 16384 : 7000 });
      if (t.move === SPECIAL) street.push({ kind: skatePiece("kicker"), x: 100, y: .25, z: 97.25, yaw: 0 });
      const map = flatMap(4, { statics: street, seaLevel: -5, spawns: [{name:"Court", x:100, z:90, yaw:0}] });
      map.tint.fill(100);
      const h = new Harness({}, 197, HZ, { dev: true, wild: false, map: writeMap(map) });
      try {
        const port = new FakeNet(files.files, { keep: true }), look = defaultLook();
        if (female) { look[LOOK_SEX] = 1; look[LOOK_SKIN] = 6; look[LOOK_HAIR] = 7; }
        const s = h.join("rider", {}, { manual:true, look }), boot = parsePack(files.files[0]!);
        const app = new App(s, h.reg, boot, { manifest: files.manifest, port });
        app.ui.settings.tier = "high"; app.ui.settings.steady = false; app.ui.settings.thirdPerson = true;
        app.controls.yaw = 0;
        shot = new Shot(name, WIDTH, HEIGHT, mapHeightfield(map), files.files[0]!);
        shot.manifest = files.manifest; shot.shadows = true;
        let sample = -1;
        const frame = (now: number) => {
          port.advance(now);
          const p = app.frame(now, WIDTH, HEIGHT);
          if (!p || trace) return;
          const read = sample >= 0 && sample % (HZ / hz) === 0;
          if (read || p.uploads.length || p.drops.length || p.assetUploads.length || p.assetDrops.length || p.texUploads.length ||
              p.texDrops.length || p.pieceUploads || p.faceUploads || p.printUploads) shot.add(p, read);
        };
        h.run(800, frame);
        const client = h.client(s)!, actor = h.ent(s), rec = h.host.records.byPid.get(client.pid)!;
        const ents = h.world.ents;
        ents.setPosition(actor,99.65,0,90); h.world.history.discontinuity(actor);
        for (const piece of female ? ["hide_shirt", "hide_pants", "cloth_boots"] : ["cloth_shirt","cloth_pants","cloth_boots"])
          if (!dress(h.host, rec, h.reg.index.get("core:" + piece)!)) throw new Error("Missing " + piece);
        const board = h.host.spawnVehicle(BOARD_ID, 100, 90, rec.team, 0);
        if (board < 0 || h.host.urban.mount(client, board) !== 0) throw new Error("Could not ride the board");
        const boardPid = ents.pid[board]!;
        h.run(1700, frame);
        const scene = app.scene!, build = scene.build.bind(scene);
        let boardX = ents.x[board]!, boardZ = ents.z[board]!;
        scene.build = (cam, remote, focus, at) => {
          scene.hour = 14.5;
          const b = s.own, slideView = t.move === SLIDE;
          const angle = (slideView ? -.54 : female ? -1.96 : -1.33) + .22 * Math.max(0, sample) / (takeFrames * 4);
          const special = t.move === SPECIAL;
          const distance = special ? 4.38 : crash ? 4.05 : 3.54, lens = special || crash ? .74 : .67;
          const trackedY = Math.max(0,b.y) * (special ? .9 : .68);
          // Keep the step-off lens on the board when control returns to the body or the rider packs it.
          if (t.move === -1 && h.host.records.byPid.has(boardPid)) { boardX = ents.x[board]!; boardZ = ents.z[board]!; }
          const x = t.move === -1 ? boardX : b.x, z = t.move === -1 ? boardZ : b.z;
          cam.x = x + Math.sin(angle) * distance; cam.z = z + Math.cos(angle) * distance;
          cam.y = (slideView ? 1.68 : crash ? .78 : .85) + trackedY; cam.yaw = angle + Math.PI;
          cam.pitch = Math.atan2(slideView ? -.87 : crash ? -.18 : special ? .22 : .07,distance);
          cam.roll = 0; cam.fovY = lens; cam.update();
          return build(cam, remote, focus, at);
        };
        if (crash) { app.key("KeyW",true); h.run(2650,frame); }
        else if (t.move !== -1 || t.id === "rolling-step-off") { app.key("KeyW",true); h.run(1440,frame); app.key("KeyW",false); h.run(220,frame); }
        else if (t.id === "step-off") { app.key("KeyW",true); h.run(290,frame); app.key("KeyW",false); h.run(1650,frame); }
        if (t.move === SPECIAL) {
          ents.skate.get(ents.vrow[board]!)!.special = SPECIAL_FULL;
          h.run(200,frame);
        }
        if (s.driving < 0 || !scene.characters.anim.skateCoast) throw new Error(name + " did not finish mounting and streaming");
        const rows = [], events: { frame: number; key: string; down: boolean }[] = [];
        const tap = (f: number, key: string, at: number, end: number) => {
          if (f !== at && f !== end) return;
          events.push({ frame: f, key, down: f === at });
          app.key(key, f === at);
        };
        const air = !crash && t.move !== -1 && t.move !== MANUAL;
        for (sample = 0; sample < takeFrames * 4; sample++) {
          const f = sample / 4;
          if (air) tap(f, "Space", 9, 23);
          if (t.move === FLIP || t.move === GRAB || t.move === SPECIAL) {
            const key = t.move === FLIP ? "KeyR" : t.move === GRAB ? "KeyC" : "KeyG";
            for (const dir of t.keys) tap(f, dir, 22, 28);
            tap(f, key, 22, t.move === GRAB ? 41 : 26);
          }
          if (t.trick === T_SPIN) tap(f, "KeyA", 24, 30);
          if (t.move === BAIL && !crash) tap(f, "KeyD", 39, 52);
          if (crash && (!s.own.skate || s.driving < 0)) app.key("KeyW",false);
          if (edge) { tap(f, "ShiftLeft", 37, 64); for (const key of t.keys) tap(f,key,39,46); }
          if (t.move === MANUAL) { for (const key of t.keys) tap(f,key,14,20); tap(f,"KeyX",14,54); }
          if (t.move === REVERT) { for (const key of t.keys) tap(f,key,48,51); tap(f,"KeyQ",48,51); }
          if (t.move === -1) tap(f, t.id === "pick-up" ? "KeyF" : "KeyE", 15, 19);
          h.run(1,frame);
          if (sample % 4) continue;
          const b = s.own, sk = b.skate, server = ents.skate.get(ents.vrow[board]!);
          rows.push({ frame:f, mounted:s.driving >= 0, move:sk?.move ?? -1, trick:sk?.trick ?? 0, ticks:sk?.ticks ?? 0,
            y:b.y, x:b.x, z:b.z, grounded:b.grounded, spin:sk?.spin ?? 0, switched:sk?.switched ?? false, grade:sk?.grade ?? 0,
            serverMove:server?.move ?? -1, serverTrick:server?.trick ?? 0, boardExists:h.host.records.byPid.has(boardPid) });
        }
        writeFileSync(join(dir,name+".json"), JSON.stringify({ hz, width: WIDTH, height: HEIGHT, title:t.title, control:t.control, events, rows }));
        const selected = t.trick === T_SPIN ? rows.some(r => Math.abs(r.spin) > 90) && rows.some(r => r.switched && r.grounded)
          : t.move === -1 ? rows.some(r => !r.mounted && (t.id !== "pick-up" || !r.boardExists))
          : t.move === BAIL ? rows.some(r => r.serverMove === BAIL || r.move === BAIL) && rows.some(r => !r.mounted)
          : rows.some(r => r.move === t.move && r.trick === t.trick) && rows.some(r => r.serverMove === t.move && r.serverTrick === t.trick);
        if (!selected) throw new Error("Input missed " + name + ". See " + join(dir,name+".json"));
        return [shot];
      } finally { h.host.shutdown(); }
    },
    judge(back) {
      const count = takeFrames * hz / RATE;
      if (shot.read.length !== count) throw new Error("Expected " + count + " frames of " + name);
      const output = join(dir,name+".mp4"), raw = output+".rgba", fd = openSync(raw,"w");
      try {
        for (const f of shot.read) {
          const pixels = back.pixels(name,f);
          if (!pixels) throw new Error("Missing " + name + " frame " + f);
          writeSync(fd,pixels);
        }
      } finally { closeSync(fd); }
      try {
        const result = Bun.spawnSync(["ffmpeg","-nostdin","-v","error","-y","-f","rawvideo","-pixel_format","rgba","-video_size",WIDTH+"x"+HEIGHT,
          "-framerate",String(hz),"-i",raw,"-c:v","libx264","-crf","16","-threads","3","-pix_fmt","yuv420p",output+".part.mp4"],{stderr:"inherit"});
        if (result.exitCode) throw new Error("Could not encode " + name);
        renameSync(output+".part.mp4",output);
      } finally { rmSync(raw,{force:true}); }
      return { ok:true, lines:[name+" "+WIDTH+"×"+HEIGHT+" on "+back.device.renderer] };
    },
  };
}

function readRevision(root: string, pack: string, dir: string, arg: Arg): void {
  const scratch = mkdtempSync(join(tmpdir(),prefix));
  try {
    mkdirSync(join(scratch,"tools","snap"),{recursive:true});
    mkdirSync(join(scratch,"tools","skate"));
    for (const area of ["client","shared","server","content","tests","assets","planning","node_modules",".cache"])
      if (existsSync(join(root,area))) symlinkSync(join(root,area),join(scratch,area));
    for (const area of ["tools","tools/snap","tools/skate"]) {
      for (const file of readdirSync(join(root,area))) {
        const to = join(scratch,area,file);
        if (!existsSync(to) && !["skate-moves.ts","move-takes.ts"].includes(file)) symlinkSync(join(root,area,file),to);
      }
    }
    const entry = join(scratch,"tools","snap","skate-moves.ts");
    copyFileSync(import.meta.path,entry);
    copyFileSync(resolve(import.meta.dir,"../skate/move-takes.ts"),join(scratch,"tools","skate","move-takes.ts"));
    const args = [process.execPath,entry,"--pack",pack,"--out",dir,"--before","yes"];
    for (const param of ["family","take","mode"]) if (arg(param)) args.push("--"+param,arg(param)!);
    const done = Bun.spawnSync(args,{cwd:root,stdout:"inherit",stderr:"inherit",env:{...process.env,SNARK_CORE_PACK:pack}});
    if (done.exitCode) throw new Error("Could not capture the previous revision");
  } finally { rmSync(scratch,{recursive:true,force:true}); }
}

export async function movesReview(arg: Arg): Promise<void> {
  const file = resolve(arg("pack") ?? ".cache/skate-review/core.pack"), dir = resolve(arg("out") ?? ".cache/skate-moves/after");
  if (arg("against")) return readRevision(resolve(arg("against")!),file,dir,arg);
  const family = arg("family"), take = arg("take"), trace = arg("mode") === "trace", before = !!arg("before");
  const all = FAMILIES.filter(f => !family || f.id === family || f.id.startsWith(family+"-"));
  if (!all.length) throw new Error("Unknown skate family " + family);
  const ids = take?.split(",");
  for (const id of ids ?? []) if (!all.some(f => f.takes.some(t => t.id === id))) throw new Error("Unknown skate take " + id);
  const meshes = parsePack(Bun.mmap(file,{shared:false})).header.meshes.map(m=>m.id)
    .filter(id=>/human_[mf]|cloth_|hide_|skateboard|zzzzzzskate|zruin_zwalk8g_concrete|zzstreet_bench/.test(id));
  const files = await stageFiles(file,meshes), chrome = findChrome();
  const missed: string[] = [];
  for (const f of all) {
    const path = join(dir,f.id); mkdirSync(path,{recursive:true});
    const checks: LitCheck[] = [];
    for (const [i,t] of f.takes.entries()) {
      if (ids && !ids.includes(t.id)) continue;
      if (!trace && existsSync(join(path,t.id+".mp4")) && existsSync(join(path,t.id+".json"))) {
        const saved = JSON.parse(readFileSync(join(path,t.id+".json"),"utf8"));
        if ((saved.width ?? 896) !== WIDTH) throw new Error("Choose a separate output directory for the new frame size");
        continue;
      }
      const hz = !before && (i === 0 || f.takes.length === 2 || t.move === SLIDE && f.takes[i-1]?.move === GRIND) ? HZ : RATE;
      checks.push(record(files,path,t,i % 2 === 1 || t.id === "rolling-step-off",hz,trace));
    }
    if (trace) {
      for (const c of checks) {
        try { await c.shots(); console.log("Confirmed " + c.name); }
        catch (error) { missed.push(c.name); console.error(error); }
      }
    }
    else if (checks.length && (!chrome || !await litProbe(chrome,checks))) throw new Error("Could not film " + f.id);
  }
  if (missed.length) throw new Error("Missed moves: " + missed.join(", "));
}

if (import.meta.main) {
  const args=process.argv.slice(2);
  await movesReview(name=>{const i=args.indexOf("--"+name); return i < 0 ? undefined : args[i+1];});
}
