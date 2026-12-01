// Film the player's hotbar and Use inputs, with the server and client advancing between camera samples.
import { closeSync, mkdirSync, openSync, renameSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { App } from "../../client/core/app.ts";
import { BOARD_ID, BOARD_KIT } from "../../content/vehicles/skateboard.ts";
import { dress } from "../../server/commands/combat.ts";
import { defaultLook, LOOK_HAIR, LOOK_HAIR_COLOR, LOOK_SEX, LOOK_SKIN } from "../../shared/anim/look.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { BOARD_ON, PUSH, ROLL } from "../../shared/sim/skate-state.ts";
import { PUSH_TICKS, PUSH_TOE_OFF } from "../../shared/sim/skate-stroke.ts";
import { mapHeightfield, writeMap, type MapStatic } from "../../shared/world/mapfile.ts";
import { FakeNet } from "../../tests/fixtures/assetnet.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { Harness } from "../../tests/fixtures/net.ts";
import { litProbe } from "../probe-lit.ts";
import { Shot, type LitCheck } from "../probe-lit/shot.ts";
import type { GameFiles } from "./files.ts";

const WIDTH = 960, HEIGHT = 540, HZ = 120, DISPLAY = 30;
const END = 181;
const SEPARATE = [[64, PUSH_TICKS], [103, PUSH_TICKS], [141, PUSH_TICKS]] as const;
const CHAINED = [[64, PUSH_TICKS], [103, 2 * PUSH_TICKS]] as const;

interface Take { name: string; sex: number; start: number; end: number; slow: boolean }
const TAKES: Take[] = [
  { name: "riding", sex: 0, start: 0, end: END, slow: false },
  { name: "step", sex: 0, start: 8, end: 57, slow: true },
  { name: "hotbar", sex: 1, start: 0, end: END, slow: false },
  { name: "strokes", sex: 1, start: 91, end: 167, slow: true },
];
interface Beat { frame: number; driving: number; move: number; phase: number; x: number; z: number; speed: number }

function capture(files: GameFiles, dir: string, take: Take, traceOnly: boolean, prior: boolean): LitCheck {
  const { name, sex, start, end, slow } = take;
  const presses = sex ? CHAINED : SEPARATE;
  let shot: Shot;
  return {
    name,
    shots() {
      const boot = parsePack(files.files[0]!);
      const street: MapStatic[] = [];
      for (let z = 64; z < 160; z += 8) {
        street.push({ kind: "core:zruin_zwalk8g_concrete", x: 107, y: .075, z, yaw: 49152 });
        if (z % 24 === 0) street.push({ kind: "core:zzstreet_bench", x: 107.4, y: .15, z, yaw: 16384 });
      }
      const map = flatMap(4, { seaLevel: -5, statics: street, spawns: [{ name: "Court", x: 100, z: 90, yaw: 0 }] });
      map.tint.fill(100);
      const h = new Harness({}, 197, HZ, { dev: true, wild: false, map: writeMap(map) });
      try {
        const port = new FakeNet(files.files, { keep: true }), look = defaultLook();
        look[LOOK_SEX] = sex;
        if (sex) { look[LOOK_SKIN] = 6; look[LOOK_HAIR] = 7; look[LOOK_HAIR_COLOR] = 1; }
        const s = h.join("skater", {}, { manual: true, look });
        const app = new App(s, h.reg, boot, { manifest: files.manifest, port });
        app.ui.settings.tier = "high";
        app.ui.settings.thirdPerson = true;
        app.ui.settings.fov = 55;
        shot = new Shot(name, WIDTH, HEIGHT, mapHeightfield(map), files.files[0]!);
        shot.manifest = files.manifest;
        shot.shadows = true;
        let subframe = -1, board = -1;
        const frame = (now: number) => {
          port.advance(now);
          const p = app.frame(now, WIDTH, HEIGHT);
          if (!p || traceOnly) return;
          const i = subframe / 4, read = i >= start && i < end && (slow || subframe % 4 === 0);
          if (read || p.uploads.length || p.drops.length || p.assetUploads.length || p.assetDrops.length ||
            p.texUploads.length || p.texDrops.length || p.pieceUploads || p.faceUploads || p.printUploads) shot.add(p, read);
        };
        h.run(800, frame);
        const conn = h.client(s)!, actor = h.ent(s), rec = h.host.records.byPid.get(conn.pid)!;
        const ents = h.world.ents;
        const clothes = sex ? ["hide_shirt", "hide_pants", "cloth_boots"] : ["cloth_shirt", "cloth_pants", "cloth_boots"];
        for (const piece of clothes)
          if (!dress(h.host, rec, h.reg.index.get("core:" + piece)!)) throw new Error("Could not fit " + piece);
        const originX = ents.x[actor]!, originZ = ents.z[actor]!;
        if (sex) {
          const slot = h.host.items.inv(rec).hotbar;
          if (h.host.items.mintAt(rec, slot, h.reg.index.get(BOARD_KIT)!, 1) !== 1) throw new Error("Could not prepare the first hotbar slot");
        } else {
          board = h.host.spawnVehicle(BOARD_ID, originX + .36, originZ + .05, rec.team, 0);
          if (board < 0) throw new Error("Could not set the board on the street");
        }
        app.controls.yaw = 0;
        app.controls.pitch = -.12;
        const scene = app.scene!, build = scene.build.bind(scene);
        scene.build = (cam, remote, focus, loadTime) => {
          scene.hour = 14.5;
          // Follow the vehicle from the toe side. Until it appears the hotbar take holds the rider's starting mark.
          const moving = s.driving >= 0, parked = board >= 0;
          const x = moving ? s.own.x : parked ? ents.x[board]! : originX + .2;
          const y = moving ? s.own.y : parked ? ents.y[board]! : ents.y[actor]!;
          const z = moving ? s.own.z : parked ? ents.z[board]! : originZ;
          const along = Math.min(1, Math.max(0, (subframe / 4 - start) / (end - start)));
          const angle = (moving ? s.own.vehicleYaw : 0) + (slow ? -1.93 + .38 * along : sex ? -2.15 + .37 * along : -1.05 - .54 * along);
          const distance = slow ? 2.65 : 3.5, target = slow ? .49 : .90;
          cam.x = x + Math.sin(angle) * distance;
          cam.y = y + (slow ? .37 : .91);
          cam.z = z + Math.cos(angle) * distance;
          cam.yaw = angle + Math.PI; cam.pitch = Math.atan2(y + target - cam.y, distance);
          cam.roll = 0; cam.fovY = slow ? .51 : .63;
          cam.update();
          return build(cam, remote, focus, loadTime);
        };
        h.run(1000, frame);
        const rows: Beat[] = [], mountKey = sex ? "Digit1" : "KeyE";
        for (subframe = 0; subframe < 4 * END; subframe++) {
          const f = subframe / 4;
          if (f === 12 || f === 14) app.key(mountKey, f === 12);
          for (const [on, length] of presses) {
            if (f === on || f === on + length) app.key("KeyW", f === on);
          }
          h.run(1, frame);
          if (subframe % 4) continue;
          const b = s.own, skate = b.skate;
          rows.push({ frame: f, driving: s.driving, move: skate?.move ?? -1, phase: skate?.ticks ?? -1,
            x: b.x, z: b.z, speed: Math.hypot(b.vx, b.vz) });
        }
        writeFileSync(join(dir, name + ".json"), JSON.stringify(rows));
        const entered = rows.find(r => r.driving >= 0);
        if (!entered || entered.frame < 12 || entered.frame >= presses[0][0]) throw new Error(name + " missed the board after " + mountKey);
        if (!prior && !rows.some(r => r.frame < presses[0][0] && r.move === BOARD_ON)) throw new Error(name + " missed the step-on animation");
        for (const [on, length] of presses) {
          const stride = rows.slice(on, on + length + 10);
          const drive = stride.filter(r => r.move === PUSH);
          const catches = drive.filter((r, i) => r.phase >= PUSH_TOE_OFF && (drive[i - 1]?.phase ?? -1) < PUSH_TOE_OFF);
          if (catches.length !== length / PUSH_TICKS || stride.at(-1)!.move !== ROLL || stride.at(-1)!.speed - stride[0]!.speed < .4)
            throw new Error(name + " missed the foot stroke starting at frame " + on);
          if (length > PUSH_TICKS && stride.slice(4, length).some(r => r.move !== PUSH))
            throw new Error(name + " broke the continuous push");
        }
        if (!scene.characters.anim.skateCoast) throw new Error(name + " did not stream the rider's motion");
        return [shot];
      } finally { h.host.shutdown(); }
    },
    judge(back) {
      if (shot.read.length !== (end - start) * (slow ? HZ / DISPLAY : 1)) throw new Error("Incomplete " + name);
      const raw = join(dir, name + ".rgba"), out = join(dir, name + ".mp4");
      const descriptor = openSync(raw, "w");
      try {
        for (const f of shot.read) {
          const rgba = back.pixels(name, f);
          if (!rgba) throw new Error("Missing game frame " + f);
          writeSync(descriptor, rgba);
        }
      } finally { closeSync(descriptor); }
      const result = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "rawvideo", "-pixel_format", "rgba",
        "-video_size", WIDTH + "x" + HEIGHT, "-framerate", String(DISPLAY), "-i", raw, "-c:v", "libx264", "-crf", "16",
        "-threads", "3", "-pix_fmt", "yuv420p", out + ".part.mp4"]);
      if (result.exitCode) throw new Error(result.stderr.toString());
      renameSync(out + ".part.mp4", out);
      unlinkSync(raw);
      return { ok: true, lines: [name + " on " + back.device.renderer] };
    },
  };
}

export async function pushReview(files: GameFiles, dir: string, chrome: string | undefined, arg: (name: string) => string | undefined): Promise<void> {
  mkdirSync(dir, { recursive: true });
  const mode = arg("mode"), prior = mode === "prior" || mode === "prior-trace";
  const traceOnly = mode === "trace" || mode === "prior-trace";
  const name = arg("take");
  const takes = name ? TAKES.filter(s => s.name === name) : traceOnly ? TAKES.filter(s => !s.slow) : TAKES;
  if (!takes.length) throw new Error("Choose riding, step, hotbar or strokes");
  const checks = takes.map(t => capture(files, dir, t, traceOnly, prior));
  if (traceOnly) {
    for (const check of checks) {
      await check.shots();
      console.log(check.name + " controls and movement confirmed");
    }
    return;
  }
  if (!chrome) throw new Error("The skate film needs Chrome");
  if (!await litProbe(chrome, checks)) throw new Error("Skateboard capture failed");
}
