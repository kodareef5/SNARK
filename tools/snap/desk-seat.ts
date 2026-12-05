// Stills of a survivor at the tek workstation's chair: walking to it, sitting, typing, on the mouse and getting up, each
// from the side, from the front quarter, over the shoulder and through their own eye. Run bun tools/snap/desk-seat.ts.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { App } from "../../client/core/app.ts";
import { emoteOf } from "../../shared/anim/emotes.ts";
import { CMD_STRUCT } from "../../shared/net/protocol.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { NO_PIN, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { Harness } from "../../tests/fixtures/net.ts";
import { corePack } from "../../tests/fixtures/pack.ts";
import { filmFrames, label } from "../snap.ts";
import { encodePng } from "./png.ts";
import { Rasterizer } from "./raster.ts";

const W = 640, H = 480;
/** Where each watcher stands and what it looks at, about the desk at (100, 100) with its chair toward +Z. */
const VIEWS = [
  { name: "side", at: [102.6, 100.45], look: [99.9, 100.45], pitch: -0.3 },
  { name: "quarter", at: [101.8, 102.6], look: [99.9, 100.4], pitch: -0.32 },
  { name: "shoulder", at: [99.45, 101.5], look: [99.95, 100.0], pitch: -0.7 },
] as const;
/** The phases a still is taken of, and how many frames into each. */
const PHASES: Record<string, number> = { bed_walk: 10, desk_enter: 22, desk_idle: 20, desk_type: 30, desk_mouse: 45, desk_exit: 14 };

async function snap(dir: string): Promise<string[]> {
  const pack = corePack(), floor = 0.5, written: string[] = [];
  const statics = [];
  for (const x of [96, 104]) for (const z of [96, 104]) statics.push({ kind: "core:slab", x, y: floor - 0.25, z, yaw: 0 });
  const h = new Harness({}, 1 + VIEWS.length, 60, { dev: true, wild: false, map: writeMap(flatMap(4, { statics, seaLevel: -4 })) });
  const own = new App(h.join("operator", {}, { manual: true }), h.reg, pack);
  const watchers = VIEWS.map((v) => new App(h.join(v.name, {}, { manual: true }), h.reg, pack));
  const apps = [own, ...watchers];
  try {
    for (const app of apps) { app.fromEye = true; app.view.thirdPerson = false; }
    const draw = (now: number) => { for (const app of apps) app.frame(now, W, H); };
    h.run(600, draw);
    const { ents } = h.world, e = h.ent(own.session);
    const kind = h.reg.index.get("core:workstation")!;
    const ref = h.world.structs.add(kind, 100, floor + h.reg.halfY[kind]!, 100, 0, ents.team[e]!, h.reg.maxHp[kind]!);
    ents.setPosition(e, 102.3, floor, 99.6);
    h.world.history.discontinuity(e);
    watchers.forEach((app, k) => {
      const v = VIEWS[k]!, w = h.ent(app.session);
      ents.setPosition(w, v.at[0], floor, v.at[1]);
      h.world.history.discontinuity(w);
      app.controls.yaw = Math.atan2(v.look[0] - v.at[0], v.look[1] - v.at[1]);
      app.controls.pitch = v.pitch;
      app.ui.settings.fov = 50;
    });
    own.controls.yaw = Math.PI;
    own.controls.pitch = -0.5;
    h.run(700, draw);
    const films = apps.map((app) => {
      const raster = new Rasterizer(W, H, pack, h.world.hf);
      app.scene!.resetUploads();
      return filmFrames((now) => app.frame(now, W, H), raster);
    });
    own.session.command(CMD_STRUCT, (w) => { w.u32(ref); w.u8(STRUCT_USE); w.u16(NO_PIN); });
    const c = h.client(own.session)!;
    let phase = "", into = 0, worked = -1, stood = -1;
    const taken = new Set<string>();
    for (let frame = 0; frame < 900 && !(stood > 0 && frame > stood + 30); frame++) {
      const id = emoteOf(h.host.emotes.playingOf(e))?.id ?? "stand";
      if (id !== phase) { phase = id; into = 0; }
      into++;
      // Seated a while: typing, then the mouse, then up again.
      if (id === "desk_idle" && worked < 0 && into > 40) worked = frame;
      const since = worked < 0 ? -1 : frame - worked;
      if (since >= 0 && since % 15 === 0 && since < 150) h.host.rest.deskActivity(c, since < 60 ? "type" : "mouse");
      if (worked > 0 && frame === worked + 200) own.key("KeyW", true);
      if (worked > 0 && frame === worked + 204) own.key("KeyW", false);
      if (worked > 0 && frame > worked + 210 && id === "stand" && stood < 0) stood = frame;
      for (let sub = 0; sub < 2; sub++) h.run(1, (now) => { for (const film of films) film.frame(now); });
      if (into !== PHASES[id] || taken.has(id)) continue;
      taken.add(id);
      apps.forEach((app, k) => {
        const image = films[k]!.shot(), view = k === 0 ? "eye" : VIEWS[k - 1]!.name;
        label(image, W, `${view}   ${id.replaceAll("_", " ")}`, 5, 5, 1);
        const path = join(dir, `desk-${id}-${view}.png`);
        writeFileSync(path, encodePng(W, H, image));
        written.push(path);
      });
    }
    for (const id of Object.keys(PHASES)) if (!taken.has(id)) throw new Error(`no still of ${id}: took ${[...taken].join(", ")}`);
    return written;
  } finally {
    h.host.shutdown();
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { out: { type: "string", default: "var/desk-seat" } } });
  mkdirSync(values.out!, { recursive: true });
  for (const path of await snap(values.out!)) console.log(path);
}
