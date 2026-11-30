// Films the survivor's eye and a second client's view of a bed. Run bun tools/snap/bed-rest.ts.
import { mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { RemoteSample } from "../../client/core/session.ts";
import { App } from "../../client/core/app.ts";
import { emoteOf } from "../../shared/anim/emotes.ts";
import { EMOTE_ID_BITS } from "../../shared/anim/pose.ts";
import { CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { STRUCT_REST, STRUCT_SIT } from "../../shared/world/upkeep.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { Harness } from "../../tests/fixtures/net.ts";
import { corePack } from "../../tests/fixtures/pack.ts";
import { filmFrames, label } from "../snap.ts";
import { Rasterizer } from "./raster.ts";

const W = 768, H = 512;

async function film(dir: string): Promise<void> {
  const pack = corePack(), floor = .5;
  const statics = [0, 1, 2].map(i => ({ kind: "core:wall", x: 97 + 3 * i, y: floor + 1.4, z: 96, yaw: 0 }));
  for (const x of [94, 102]) for (const z of [96, 104]) statics.push({ kind: "core:slab", x, y: floor - .25, z, yaw: 0 });
  for (const x of [98, 101]) for (const z of [97, 100]) statics.push({ kind: "core:ceiling_wood", x, y: floor + 3.3, z, yaw: 0 });
  const h = new Harness({}, 2, 60, { dev: true, wild: false, map: writeMap(flatMap(4, { statics, seaLevel: -4 })) });
  const own = new App(h.join("sleeper", {}, { manual: true }), h.reg, pack);
  const watcher = new App(h.join("watcher", {}, { manual: true }), h.reg, pack);
  const apps = [watcher, own];
  const part = join(dir, "bed-rest.part.mp4"), path = join(dir, "bed-rest.mp4");
  const enc = Bun.spawn(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${2 * W}x${H}`, "-framerate", "30", "-i", "pipe:0", "-c:v", "libx264", "-threads", "1", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", part], { stdin: "pipe", stderr: "inherit" });
  try {
    for (const app of apps) { app.fromEye = true; app.view.thirdPerson = false; }
    const draw = (now: number) => { for (const app of apps) app.frame(now, W, H); };
    h.run(600, draw);
    const { ents } = h.world, e = h.ent(own.session), side = h.ent(watcher.session);
    const bed = h.reg.index.get("core:bed")!;
    const ref = h.world.structs.add(bed, 100, floor + .25, 100, 0, ents.team[e]!, h.reg.maxHp[bed]!);
    ents.setPosition(e, 102.25, floor, 100);
    ents.setPosition(side, 103.2, floor, 103.0);
    h.world.history.discontinuity(e); h.world.history.discontinuity(side);
    watcher.controls.yaw = Math.atan2(-2.7, -3);
    watcher.controls.pitch = -.22;
    watcher.ui.settings.fov = 48;
    own.controls.yaw = Math.PI / 2;
    own.controls.pitch = -.31;
    h.run(700, draw);
    const films = apps.map(app => {
      const raster = new Rasterizer(W, H, pack, h.world.hf);
      app.scene!.resetUploads();
      return filmFrames(now => app.frame(now, W, H), raster);
    });
    let code = -1;
    own.session.onResult = (_seq, result) => { code = result; };
    const pixels = new Uint8ClampedArray(W * 2 * H * 4);
    const phases = new Set<string>(), r = new RemoteSample();
    const seen = (id: string) => phases.has("0/" + id) && phases.has("1/" + id);
    let held = 0, leave = -1, sitDone = false, end = -1;
    for (let frame = 0; frame < 850; frame++) {
      if (frame === 8) own.session.command(CMD_STRUCT, w => { w.u32(ref); w.u8(STRUCT_SIT); });
      const n = h.host.emotes.playingOf(e), current = emoteOf(n)?.id;
      if (current && (/^edge_(idle|talk|write)$/.test(current) || current === "rest_sleep")) {
        if (++held === 30) { own.key("KeyW", true); leave = frame; }
      } else held = 0;
      if (frame === leave + 4 && leave > 0) own.key("KeyW", false);
      if (!sitDone && seen("edge_exit") && !n) {
        sitDone = true;
        own.session.command(CMD_STRUCT, w => { w.u32(ref); w.u8(STRUCT_REST); });
      }
      if (sitDone && seen("rest_exit") && !n && end < 0) end = frame + 15;
      if (frame === end) break;
      for (let sub = 0; sub < 2; sub++) h.run(1, now => { for (const film of films) film.frame(now); });
      for (let col = 0; col < films.length; col++) {
        const image = films[col]!.shot(), app = apps[col]!;
        app.session.sampleRemote(r);
        const row = r.id.subarray(0, r.count).indexOf(e);
        const word = col === 0 ? r.emote[row] ?? 0 : r.ownEmote;
        const phase = emoteOf(word & ((1 << EMOTE_ID_BITS) - 1))?.id ?? "stand";
        phases.add(`${col}/${phase}`);
        label(image, W, `${col === 0 ? "Watcher" : "Survivor eye"}   ${phase.replaceAll("_", " ")}`, 5, 5, 1);
        for (let y = 0; y < H; y++) pixels.set(image.subarray(y * W * 4, (y + 1) * W * 4), (y * W * 2 + col * W) * 4);
      }
      await enc.stdin.write(pixels);
      await enc.stdin.flush();
    }
    if (code !== RESULT_OK) throw new Error(`Bed interaction returned ${code}`);
    for (const col of [0, 1]) for (const phase of ["bed_walk", "edge_enter", "edge_exit", "rest_enter", "rest_sleep", "rest_exit"]) {
      if (!phases.has(`${col}/${phase}`)) throw new Error(`Camera ${col} missed ${phase}`);
    }
    for (const col of [0, 1]) if (!["idle", "talk", "write"].some(take => phases.has(`${col}/edge_${take}`))) throw new Error(`Camera ${col} missed the seated hold`);
    await enc.stdin.end();
    if (await enc.exited !== 0) throw new Error("Could not encode the film");
    renameSync(part, path);
    console.log(path);
  } finally {
    if (enc.exitCode === null) enc.kill();
    rmSync(part, { force: true });
    h.host.shutdown();
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { out: { type: "string", default: "var/bed-rest" } } });
  mkdirSync(values.out!, { recursive: true });
  await film(values.out!);
}
