// SNARK_GPU=nvidia bun tools/snap/harvest-film.ts --pack .cache/check/core.snpk --out .cache/harvest/after/lit
import { closeSync, mkdirSync, openSync, renameSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { App } from "../../client/core/app.ts";
import { defaultLook } from "../../shared/anim/look.ts";
import { CMD_SELECT } from "../../shared/net/protocol.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { defaultPalette, nearestColour } from "../../shared/pack/palette.ts";
import { mapHeightfield, writeMap } from "../../shared/world/mapfile.ts";
import { FakeNet } from "../../tests/fixtures/assetnet.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { Harness } from "../../tests/fixtures/net.ts";
import { findChrome } from "../chrome.ts";
import { litProbe } from "../probe-lit.ts";
import { Shot, type LitCheck } from "../probe-lit/shot.ts";
import type { GameFiles } from "./files.ts";
import { encodePng } from "./png.ts";
import { stageFiles } from "./turret-family.ts";

const WIDTH = 640, HEIGHT = 360, FPS = 30, FRAMES = 48;
const SCENES = [
  { name: "chop-tree", node: 0, tool: "hatchet", gain: "wood", pitch: 0 },
  { name: "mine-rock", node: 1, tool: "pick", gain: "flint", pitch: -.54 },
  { name: "rustle-bush", node: 2, tool: "hatchet", gain: "", pitch: -.61 },
  { name: "hand-pick", node: 2, tool: "", gain: "fiber", pitch: -.61 },
  { name: "sickle-bush", node: 2, tool: "sickle", gain: "fiber", pitch: -.61 },
];

function grove(target: number) {
  const x = [32, 19, 43, 27, 38, 23, 15, 50, 41, 46, 36, 29, 34];
  const z = [24, 33, 36, 39, 47, 49, 46, 43, 29, 30, 37, 33, 54];
  const map = flatMap(1, {
    seaLevel: -5, spawns: [{ name: "Grove", x: 32, z: 22.1, yaw: 0 }],
    nodes: [{
      kinds: ["core:tree", "core:rock", "core:bush"], first: Uint32Array.of(0, x.length),
      kind: Uint8Array.of(target, 0, 0, 0, 0, 0, 0, 2, 1, 2, 2, 2, 0),
      x: Uint16Array.from(x, v => v * 1024), z: Uint16Array.from(z, v => v * 1024),
      yaw: Uint16Array.from(x, (_, i) => i * 1597),
    }],
  });
  map.tint.fill(nearestColour(defaultPalette(), 115, 138, 74));
  return map;
}

function capture(files: GameFiles, out: string, action: typeof SCENES[number]): LitCheck {
  const { name, node, tool, gain, pitch } = action;
  const trace: { frame: number; actTicks: number; submitted: number; visible: number; gained: number }[] = [];
  let shot: Shot;
  return {
    name,
    shots() {
      const map = grove(node);
      const h = new Harness({}, 197, 60, { dev: true, wild: false, map: writeMap(map) });
      try {
        const s = h.join("Ada", {}, { manual: true, look: defaultLook() });
        const port = new FakeNet(files.files, { keep: true });
        const boot = files.files[0]!;
        const app = new App(s, h.reg, parsePack(boot), { manifest: files.manifest, port });
        app.ui.settings.tier = "high";
        app.ui.settings.steady = false;
        app.ui.settings.thirdPerson = false;
        shot = new Shot(name, WIDTH, HEIGHT, mapHeightfield(map), boot);
        shot.shadows = true;
        shot.manifest = files.manifest;
        let read = false, visible = 0;
        const frame = (now: number) => {
          port.advance(now);
          const p = app.frame(now, WIDTH, HEIGHT);
          if (!p) return;
          visible = p.detailCount;
          if (read || p.uploads.length || p.drops.length || p.assetUploads.length || p.assetDrops.length ||
              p.texUploads.length || p.texDrops.length || p.pieceUploads || p.faceUploads || p.printUploads) shot.add(p, read);
        };
        h.run(800, frame);
        const client = h.client(s)!, actor = h.ent(s), rec = h.host.records.byPid.get(client.pid)!;
        const inv = h.host.items.inv(rec), item = h.reg.index.get("core:" + tool) ?? 0;
        const resource = h.reg.index.get("core:" + (gain || "fiber"))!;
        h.world.ents.setPosition(actor, 32, 0, 22.1);
        h.world.history.discontinuity(actor);
        if (item) {
          if (h.host.items.mintAt(rec, inv.hotbar, item, 1) !== 1) throw new Error("Cannot equip " + tool);
          s.command(CMD_SELECT, w => w.u8(0));
        }
        app.controls.yaw = 0;
        app.controls.pitch = pitch;
        const scene = app.scene!, build = scene.build.bind(scene);
        scene.build = (cam, remote, focus, loadTime) => {
          scene.hour = 14.5;
          return build(cam, remote, focus, loadTime);
        };
        h.run(2000, frame);
        if (item !== s.own.held || h.host.harvest!.target(client) !== 0) throw new Error(
          name + " setup missed its target or tool " + JSON.stringify([s.own.x, s.own.y, s.own.z, s.ownYaw, s.ownPitch, s.own.held, item, h.host.harvest!.target(client)]));
        const held = inv.total(resource), made = app.harvest!.impacts.made;
        for (let i = 0; i < FRAMES; i++) {
          if (i === 7 || i === 9) {
            if (tool) app.mouseButton(0, i === 7);
            else app.key("KeyE", i === 7);
          }
          h.run(1, frame);
          read = true;
          h.run(1, frame);
          read = false;
          trace.push({ frame: i, actTicks: s.own.actTicks, submitted: app.harvest!.impacts.made - made, visible, gained: inv.total(resource) - held });
        }
        const last = trace.at(-1)!;
        const hud = app.hud.combat.harvest!;
        const feedback = gain ? hud.rows.some(row => row.item === resource && row.amount === last.gained) : app.ui.frame.find(17670)?.text === "E to pick";
        if (!feedback || !trace.some(t => t.visible > 0) || last.submitted === 0 || (gain ? last.gained <= 0 : last.gained !== 0))
          throw new Error(name + " lost its impact, yield or HUD feedback " + JSON.stringify(last));
        return [shot];
      } finally { h.host.shutdown(); }
    },
    judge(back) {
      if (/swiftshader|llvmpipe|softpipe/i.test(back.device.renderer)) throw new Error("The harvest film requires a hardware GPU");
      if (shot.read.length !== FRAMES) throw new Error("Missing film frames for " + name);
      const dest = join(out, name), raw = dest + ".rgba", fd = openSync(raw, "w");
      try {
        const contact = trace.findIndex(t => t.submitted > 0);
        for (const [i, k] of shot.read.entries()) {
          const px = back.pixels(name, k);
          if (!px) throw new Error("Missing readback for " + name);
          writeSync(fd, px);
          if (i === contact + 1) writeFileSync(dest + ".png", encodePng(WIDTH, HEIGHT, px));
        }
      } finally { closeSync(fd); }
      const enc = Bun.spawnSync(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pixel_format", "rgba", "-video_size", WIDTH+"x"+HEIGHT,
        "-framerate", String(FPS), "-i", raw, "-c:v", "libx264", "-crf", "16", "-threads", "2", "-pix_fmt", "yuv420p", dest + ".part.mp4"]);
      if (enc.exitCode) throw new Error(enc.stderr.toString());
      renameSync(dest + ".part.mp4", dest + ".mp4");
      unlinkSync(raw);
      writeFileSync(dest + ".json", JSON.stringify({ renderer: back.device.renderer, fps: FPS, resource: gain, trace }));
      const last = trace.at(-1)!;
      return { ok: true, lines: [name + " on " + back.device.renderer + ", " + last.submitted + " particles and " + last.gained + " " + (gain || "fiber")] };
    },
  };
}

const { values } = parseArgs({ options: { pack: { type: "string" }, out: { type: "string" }, scene: { type: "string" } } });
const file = resolve(values.pack ?? ".cache/check/core.snpk"), out = resolve(values.out ?? ".cache/harvest/after/lit");
const chrome = findChrome();
if (!chrome) throw new Error("The harvest film requires Chrome");
mkdirSync(out, { recursive: true });
const meshes = parsePack(Bun.mmap(file)).header.meshes.map(m => m.id).filter(id => /core:(?:tree_|rock_|bush_|pick|hatchet|sickle|human_[mf])/.test(id));
const files = await stageFiles(file, meshes);
const checks = SCENES.filter(s => !values.scene || values.scene === s.name).map(s => capture(files, out, s));
if (!checks.length || !await litProbe(chrome, checks)) throw new Error("Harvest review failed");
