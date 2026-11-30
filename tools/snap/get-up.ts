// The two cameras record the same three falls. Run bun tools/snap/get-up.ts --out var/get-up.
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { App } from "../../client/core/app.ts";
import { B_HIPS } from "../../shared/anim/human.ts";
import { defaultLook, LOOK_SEX } from "../../shared/anim/look.ts";
import { lieUp, reactAge, reactKind, REACT_RISE } from "../../shared/anim/reactions.ts";
import { quatRotate } from "../../shared/math/quat.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { Harness } from "../../tests/fixtures/net.ts";
import { corePack } from "../../tests/fixtures/pack.ts";
import { filmFrames, label } from "../snap.ts";
import { encodePng } from "./png.ts";
import { Rasterizer } from "./raster.ts";

const W = 320, H = 240, BEATS = [0, 5, 10, 15, 20, 25, 30];
const CASES = [
  { name: "male-face-down", sex: 0, landing: "front", launch: [0, 1, 4, 3, 0, 0], sideX: 3.7, sideZ: 1.7, walk: false },
  { name: "female-face-up", sex: 1, landing: "back", launch: [0, 1, -4, -3, 0, 0], sideX: 3.7, sideZ: -1.6, walk: false },
  { name: "female-side-to-walk", sex: 1, landing: "side", launch: [4, 1, 0, 0, 0, 10], sideX: 3.8, sideZ: .55, walk: true },
] as const;

function tile(sheet: Uint8ClampedArray, width: number, col: number, row: number, pixels: Uint8ClampedArray): void {
  for (let y = 0; y < H; y++) sheet.set(pixels.subarray(y * W * 4, (y + 1) * W * 4), ((row * H + y) * width + col * W) * 4);
}

async function capture(scene: typeof CASES[number], dir: string): Promise<void> {
  const pack = corePack();
  const floor = .5;
  const statics = [0, 1, 2].map(i => ({ kind: "core:wall", x: 96 + i * 3, y: floor + 1.4, z: 109, yaw: 0 }));
  for (const x of [92, 100, 108]) for (const z of [92, 100, 108]) statics.push({ kind: "core:slab", x, y: floor - .25, z, yaw: 0 });
  for (const x of [98.4, 102.6]) for (const z of [95, 98, 101, 104, 107]) {
    statics.push({ kind: "core:wall", x, y: floor - 1.47, z, yaw: 16384 });
  }
  statics.push({ kind: "core:step", x: 100, y: floor + .14, z: 105, yaw: 0 });
  const h = new Harness({}, 1, 60, { dev: true, wild: false, map: writeMap(flatMap(4, { statics, seaLevel: -4 })) });
  const look = defaultLook();
  look[LOOK_SEX] = scene.sex;
  const own = new App(h.join("survivor", {}, { manual: true, look }), h.reg, pack);
  const side = new App(h.join("watcher", {}, { manual: true }), h.reg, pack);
  const apps = [side, own], partial = join(dir, scene.name + ".part.mp4");
  const encoder = Bun.spawn(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba",
    "-s", `${2 * W}x${H}`, "-framerate", "30", "-i", "pipe:0", "-c:v", "libx264", "-threads", "1", "-crf", "18",
    "-pix_fmt", "yuv420p", "-movflags", "+faststart", partial], { stdin: "pipe", stderr: "inherit" });
  try {
    h.host.setSetting("Knockdowns", "true");
    for (const app of apps) { app.fromEye = true; app.view.thirdPerson = false; }
    const warm = (now: number) => { for (const app of apps) app.frame(now, W, H); };
    h.run(600, warm);
    const { ents } = h.world, actor = h.ent(own.session), watcher = h.ent(side.session);
    ents.setPosition(actor, 100, floor, 100);
    ents.setPosition(watcher, 100 + scene.sideX, floor, 100 + scene.sideZ);
    h.world.history.discontinuity(actor);
    h.world.history.discontinuity(watcher);
    side.controls.yaw = -Math.PI / 2;
    side.controls.pitch = -.23;
    side.ui.settings.fov = 48;
    own.controls.yaw = 0;
    own.controls.pitch = -.28;
    h.run(600, warm);
    const films = apps.map(app => {
      const raster = new Rasterizer(W, H, pack, h.world.hf);
      app.scene!.resetUploads();
      return filmFrames(now => app.frame(now, W, H), raster);
    });
    const sheet = new Uint8ClampedArray(BEATS.length * W * 2 * H * 4), frame = new Uint8ClampedArray(2 * W * H * 4);
    const next = [0, 0], start = h.world.tick;
    const forward = new Float64Array(3);
    let rise = -1, up = false;
    const [vx, vy, vz, wx, wy, wz] = scene.launch;
    if (!h.host.falls.knock(actor, vx, vy, vz, wx, wy, wz)) throw new Error("The survivor missed the fall");
    if (scene.walk) own.key("KeyW", true);
    while (h.world.tick - start < 200) {
      for (let sub = 0; sub < 2; sub++) {
        h.run(1, now => { for (const film of films) film.frame(now); });
        const last = h.host.falls.poseOf(actor);
        if (last) quatRotate(last.rot, B_HIPS * 4, 0, 0, 1, forward, 0);
      }
      const word = ents.react[actor]!;
      if (rise < 0 && reactKind(word) === REACT_RISE) { rise = h.world.tick - reactAge(word, h.world.tick); up = lieUp(word); }
      const clocks = [side.session.shown, own.session.tickClock];
      for (let i = 0; i < films.length; i++) {
        const pixels = films[i]!.shot(), tick = Math.floor(clocks[i]!);
        const caption = i === 0 ? "Side" : "Eye";
        label(pixels, W, `${caption}  ${rise >= 0 && tick >= rise ? "Rise +" + (tick - rise) : "Fall"}`, 5, 5, 1);
        tile(frame, W * 2, i, 0, pixels);
        const k = next[i]!, beat = BEATS[k];
        if (rise >= 0 && beat !== undefined && tick >= rise + beat) {
          tile(sheet, W * BEATS.length, k, i, pixels);
          next[i] = k + 1;
        }
      }
      await encoder.stdin.write(frame);
      await encoder.stdin.flush();
      if (rise >= 0 && side.session.shown >= rise + 36) break;
    }
    if (next.some(n => n !== BEATS.length)) throw new Error("The viewer missed the rise");
    if (scene.landing === "side" ? Math.abs(forward[1]!) > .5 : up !== (scene.landing === "back")) throw new Error(`Unexpected landing in ${scene.name}: ${forward[1]}`);
    await encoder.stdin.end();
    if (await encoder.exited !== 0) throw new Error("ffmpeg failed to encode the rise");
    renameSync(partial, join(dir, scene.name + ".mp4"));
    writeFileSync(join(dir, scene.name + ".png"), encodePng(W * BEATS.length, H * 2, sheet));
    console.log(`${scene.name}: face ${up ? "up" : "down"} at tick ${rise - start}, hip normal ${forward[1]!.toFixed(2)}`);
  } finally {
    if (encoder.exitCode === null) encoder.kill("SIGKILL");
    rmSync(partial, { force: true });
    h.host.shutdown();
  }
}

if (import.meta.main) {
  if (!Bun.which("ffmpeg")) throw new Error("The get-up film requires ffmpeg");
  const { values } = parseArgs({ options: { out: { type: "string", default: "var/get-up" } } });
  const dir = values.out!;
  mkdirSync(dir, { recursive: true });
  for (const scene of CASES) await capture(scene, dir);
}
