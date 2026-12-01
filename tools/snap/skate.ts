// Films one controlled carve through the game client. See tools/skate/README.md.
import { closeSync, existsSync, mkdirSync, openSync, renameSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { join, resolve } from "node:path";
import { App } from "../../client/core/app.ts";
import { BOARD_ID } from "../../content/vehicles/skateboard.ts";
import { dress } from "../../server/commands/combat.ts";
import { defaultLook, LOOK_SEX } from "../../shared/anim/look.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { ROLL } from "../../shared/sim/skate-state.ts";
import { mapHeightfield, writeMap, type MapStatic } from "../../shared/world/mapfile.ts";
import { FakeNet } from "../../tests/fixtures/assetnet.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { Harness } from "../../tests/fixtures/net.ts";
import { findChrome } from "../chrome.ts";
import { litProbe } from "../probe-lit.ts";
import { Shot, type LitCheck } from "../probe-lit/shot.ts";
import { corePack, type GameFiles } from "./files.ts";
import { encodePng } from "./png.ts";
import { stageFiles } from "./turret-family.ts";

const W = 640, H = 480, FPS = 30, FRAMES = 102;
const BEATS = [8, 31, 53, 75, 96];
const VIEWS = ["chase", "side", "front", "top", "orbit"] as const;
type View = (typeof VIEWS)[number];

function capture(files: GameFiles, dir: string, view: View, sex: number, movie: boolean): LitCheck {
  const name = view + "-" + (sex ? "f" : "m");
  let shot: Shot;
  return {
    name,
    shots() {
      const boot = parsePack(files.files[0]!);
      const street: MapStatic[] = [];
      for (let z = 72; z <= 152; z += 8) {
        street.push({ kind: "core:zruin_zwalk8g_concrete", x: 119, y: .075, z, yaw: 49152 });
        if (z % 24 === 0) street.push({ kind: "core:zzstreet_bench", x: 120, y: .15, z, yaw: 16384 });
      }
      const map = flatMap(4, { seaLevel: -5, statics: street });
      map.tint.fill(100);
      const h = new Harness({}, 197, 60, { dev: true, wild: false, map: writeMap(map) });
      try {
        const port = new FakeNet(files.files, { keep: true });
        const look = defaultLook();
        look[LOOK_SEX] = sex;
        const session = h.join("rider", {}, { manual: true, look });
        const app = new App(session, h.reg, boot, { manifest: files.manifest, port });
        app.ui.settings.tier = "high";
        app.ui.settings.steady = false;
        app.ui.settings.thirdPerson = true;
        app.ui.settings.fov = 52;
        shot = new Shot(name, W, H, mapHeightfield(map), files.files[0]!);
        shot.shadows = true;
        shot.manifest = files.manifest;
        let keep = false, index = -1;
        const frame = (now: number) => {
          port.advance(now);
          const p = app.frame(now, W, H);
          if (!p) return;
          const read = keep && (movie || BEATS.includes(index));
          if (read || p.uploads.length || p.drops.length || p.assetUploads.length || p.assetDrops.length ||
              p.texUploads.length || p.texDrops.length || p.pieceUploads || p.faceUploads || p.printUploads) shot.add(p, read);
          keep = false;
        };
        h.run(700, frame);
        const client = h.client(session)!, actor = h.ent(session), rec = h.host.records.byPid.get(client.pid)!;
        h.world.ents.setPosition(actor, 99.8, 0, 89);
        h.world.history.discontinuity(actor);
        for (const part of ["shirt", "pants", "boots"])
          if (!dress(h.host, rec, h.reg.index.get("core:cloth_" + part)!)) throw new Error("Could not fit " + part);
        const board = h.host.spawnVehicle(BOARD_ID, 100, 90, rec.team, 0);
        if (board < 0 || h.host.urban.mount(client, board) !== 0) throw new Error("Could not mount the board");
        h.run(800, frame);
        const scene = app.scene!, build = scene.build.bind(scene);
        scene.build = (cam, remote, focus, loadTime) => {
          scene.hour = 14.5;
          if (view !== "chase") {
            const b = session.own;
            const angle = b.vehicleYaw + (view === "front" ? .05 : view === "orbit" ? .2 + 2.7 * Math.max(0, index) / FRAMES : -Math.PI / 2);
            const top = view === "top";
            const distance = top ? .2 : 3.45;
            cam.x = b.x + Math.sin(angle) * distance;
            cam.z = b.z + Math.cos(angle) * distance;
            cam.y = b.y + (top ? 4.5 : 1.05);
            cam.yaw = angle + Math.PI;
            cam.pitch = Math.atan2(b.y + .88 - cam.y, distance);
            cam.roll = 0;
            cam.fovY = .64;
            cam.update();
          }
          return build(cam, remote, focus, loadTime);
        };
        app.controls.pitch = -.12;
        app.key("KeyW", true);
        h.run(2100, frame);
        app.key("KeyW", false);
        h.run(200, frame);
        const animation = scene.characters.anim;
        if (!animation.skateCoast || !animation.skateCarveLeft || !animation.skateCarveRight)
          throw new Error("The captured rider needs all three fitted CMU clips");
        const trace: number[][] = [];
        for (index = 0; index < FRAMES; index++) {
          if (index === 12 || index === 45) app.key("KeyA", index === 12);
          if (index === 55 || index === 88) app.key("KeyD", index === 55);
          h.run(1, frame);
          keep = true;
          h.run(1, frame);
          const b = session.own;
          if (session.driving !== board || b.skate?.move !== ROLL) throw new Error("Missed the riding stance at " + index);
          const prev = trace[index - 1];
          if (prev && Math.hypot(b.x-prev[0]!, b.z-prev[2]!) < .06) throw new Error("The board stopped during the carve at "+index);
          trace.push([b.x, b.y, b.z, b.vehicleYaw, b.steering, b.vehicleRoll]);
        }
        writeFileSync(join(dir, name + ".json"), JSON.stringify(trace));
        return [shot];
      } finally { h.host.shutdown(); }
    },
    judge(back) {
      const frames = shot.read;
      if (frames.length !== (movie ? FRAMES : BEATS.length)) throw new Error("Incomplete " + name);
      const sheet = new Uint8Array(W * BEATS.length * H * 4);
      const raw = movie ? openSync(join(dir, name + ".rgba"), "w") : -1;
      try {
        for (let i = 0; i < frames.length; i++) {
          const px = back.pixels(name, frames[i]!)!;
          if (!px) throw new Error("Missing " + name + " frame");
          if (raw >= 0) writeSync(raw, px);
          const col = movie ? BEATS.indexOf(i) : i;
          if (col >= 0) for (let y = 0; y < H; y++)
            sheet.set(px.subarray(y * W * 4, (y + 1) * W * 4), (y * BEATS.length + col) * W * 4);
        }
      } finally { if (raw >= 0) closeSync(raw); }
      writeFileSync(join(dir, name + ".png"), encodePng(W * BEATS.length, H, sheet));
      if (movie) {
        const dest = join(dir, name + ".mp4");
        const enc = Bun.spawnSync(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pixel_format", "rgba", "-video_size", W+"x"+H,
          "-framerate", String(FPS), "-i", join(dir, name + ".rgba"), "-c:v", "libx264", "-crf", "16", "-threads", "2", "-pix_fmt", "yuv420p", dest + ".part.mp4"]);
        if (enc.exitCode) throw new Error(enc.stderr.toString());
        renameSync(dest + ".part.mp4", dest);
        unlinkSync(join(dir, name + ".rgba"));
      }
      return { ok: true, lines: [name + " on " + back.device.renderer] };
    },
  };
}

export async function skateReview(arg: (name: string) => string | undefined): Promise<void> {
  if (arg("sequence") === "moves") {
    const { movesReview } = await import("./skate-moves.ts");
    return movesReview(arg);
  }
  const dir = resolve(arg("out") ?? ".cache/skate-review");
  mkdirSync(dir, { recursive: true });
  const file = arg("pack") ?? join(dir, "core.pack");
  if (!existsSync(file)) writeFileSync(file, corePack());
  const pack = parsePack(Bun.mmap(file, { shared: false }));
  const meshes = pack.header.meshes.map(m => m.id).filter(id => /human_[mf]|cloth_|hide_|skateboard|zruin_zwalk8g_concrete|zzstreet_bench/.test(id));
  const files = await stageFiles(file, meshes), chrome = findChrome();
  if (arg("sequence") === "push") {
    const { pushReview } = await import("./skate-push.ts");
    return pushReview(files, dir, chrome, arg);
  }
  if (!chrome) throw new Error("The skate film needs Chrome");
  const views = arg("view") ? VIEWS.filter(v => v === arg("view")) : VIEWS;
  if (!views.length) throw new Error("Unknown skate camera");
  const sexes = arg("body") === "m" ? [0] : arg("body") === "f" ? [1] : [0, 1];
  const checks = sexes.flatMap(sex => views.map(view => capture(files, dir, view, sex, view === "side" || view === "chase")));
  if (!await litProbe(chrome, checks)) throw new Error("Skate review failed");
  for (const switched of [false, true]) {
    const args = [process.execPath, "tools/skate/measure.ts"];
    if (switched) args.push("--switch");
    const result = Bun.spawnSync(args, { env: { ...process.env, SNARK_CORE_PACK: resolve(file) }, stderr: "inherit" });
    if (result.exitCode) throw new Error("Could not measure the rider");
    writeFileSync(join(dir, switched ? "measure-switch.json" : "measure.json"), result.stdout);
  }
}
