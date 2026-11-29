// The three turret castings, drawn by the game's WebGL renderer in both replicated power states.
// SNARK_GPU=nvidia bun tools/snap/turret-family.ts --pack var/turret-family.pack --out var/turret-review [--film]
import { closeSync, mkdirSync, mkdtempSync, openSync, renameSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { SKY_MATERIAL } from "../../client/core/render/atmosphere.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { DRAW_TEXTURED, type FramePacket } from "../../client/core/render/packet.ts";
import { MountPass } from "../../client/core/render/passes/mounts.ts";
import { Scene } from "../../client/core/render/scene.ts";
import type { StructureDef } from "../../shared/content/defs.ts";
import { textureOf, parsePack } from "../../shared/pack/pack.ts";
import type { ManifestMesh } from "../../shared/pack/manifest.ts";
import { TEXTURE_ROLES } from "../../shared/pack/texture.ts";
import { mapHeightfield } from "../../shared/world/mapfile.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { FakeNet } from "../../tests/fixtures/assetnet.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import { findChrome } from "../chrome.ts";
import { splitPack } from "../pack/split.ts";
import { writeTextureFile } from "../pack/texture.ts";
import { litProbe } from "../probe-lit.ts";
import { Shot, type LitCheck } from "../probe-lit/shot.ts";
import { namedTextures, rgbaOf, type GameFiles } from "./files.ts";
import { encodePng } from "./png.ts";

const KINDS = ["auto", "heavy", "tek"] as const;
type Collection = "dockyard" | "transit" | "architect";
type Turret = (typeof KINDS)[number];
type Corner = readonly [number, number, number];
const WIDTH = 1280,
  HEIGHT = 864;
const FRAMES = 108,
  FPS = 30;
const CENTER = 128;
const CONCRETE_TINT = 104;

/** The whole pack supplies its real level and material tables. Only stage textures need a streaming file. */
export async function stageFiles(file: string, extraMeshes: readonly string[] = []): Promise<GameFiles> {
  const split = splitPack(Bun.mmap(file, { shared: false }), "core");
  const { manifest } = split;
  const sources = await namedTextures();
  const used = new Set<number>();
  for (const mesh of manifest.meshes)
    if (mesh.id.startsWith("core:turret_") || extraMeshes.includes(mesh.id)) {
      for (const level of mesh.levels) {
        const sections = level.sections ?? [];
        for (let i = 0; i < sections.length; i += 3) {
          const material = manifest.materials![sections[i]!]!;
          for (const role of TEXTURE_ROLES) used.add(textureOf(material, role));
        }
      }
    }
  const wanted = (manifest.textures ?? []).filter((t, i) => used.has(i) || t.id.startsWith("core:zz_world/") || t.id.startsWith(SKY_MATERIAL + "/"));
  const textures = wanted.map((t) => {
    const source = sources.get(t.id);
    if (!source) throw new Error("no source for stage texture " + t.id);
    return { ...rgbaOf(source.material, t.role, t.top), block: 1 };
  });
  const encoded = writeTextureFile("rgba", textures);
  const index = split.files.length;
  for (const [i, texture] of wanted.entries()) {
    texture.in.rgba = { file: index, ...encoded.placed[i]! };
  }
  manifest.files.push({ name: "stage.sntx", role: "tex", format: "rgba", bytes: encoded.bytes.length });
  return { files: [...split.files.map((f) => f.bytes), encoded.bytes], manifest };
}

function corners(mesh: ManifestMesh, y: number): Corner[] {
  const points: Corner[] = [];
  for (const x of [-1, 1])
    for (const up of [-1, 1])
      for (const z of [-1, 1]) {
        points.push([mesh.center[0] + x * mesh.half[0], y + mesh.center[1] + up * mesh.half[1], mesh.center[2] + z * mesh.half[2]]);
      }
  return points;
}

/** Fits both states into the same frame, including the sides nearest the eye. */
export function frameModel(cam: Camera, points: Corner[], angle: number, elevation: number): void {
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (const p of points)
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, p[i]!);
      max[i] = Math.max(max[i]!, p[i]!);
    }
  const centre = min.map((v, i) => (v + max[i]!) / 2);
  const sx = Math.sin(angle),
    cz = Math.cos(angle),
    up = Math.sin(elevation),
    flat = Math.cos(elevation);
  const fy = Math.tan(cam.fovY / 2),
    fx = fy * cam.aspect;
  let distance = 0;
  for (const p of points) {
    const x = p[0] - centre[0]!,
      y = p[1] - centre[1]!,
      z = p[2] - centre[2]!;
    const ahead = x * sx + z * cz;
    distance = Math.max(distance, ahead * flat + y * up + 1.08 * Math.max(Math.abs(x * cz - z * sx) / fx, Math.abs(y * flat - ahead * up) / fy));
  }
  cam.x = CENTER + centre[0]! + distance * sx * flat;
  cam.z = CENTER + centre[2]! + distance * cz * flat;
  cam.y = centre[1]! + distance * up;
  cam.yaw = angle + Math.PI;
  cam.pitch = -elevation;
}

function ffmpeg(args: string[]): void {
  const run = Bun.spawnSync(["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-filter_threads", "2", "-filter_complex_threads", "2", ...args], {
    stderr: "inherit",
  });
  if (run.exitCode !== 0) throw new Error("ffmpeg could not finish the turret review");
}

function proof(kind: Turret | "lineup", files: GameFiles, out: string, work: string, film: boolean, collection: Collection): LitCheck {
  const lineup = kind === "lineup";
  const width = lineup ? 2160 : WIDTH;
  const height = lineup ? 1020 : HEIGHT;
  const bearings = { auto: 0.98, heavy: 0.46, tek: collection === "dockyard" ? 1.29 : collection === "transit" ? 0.34 : 0.66 };
  const home = lineup ? 0.78 : bearings[kind];
  const map = flatMap();
  map.tint.fill(CONCRETE_TINT);
  const hf = mapHeightfield(map);
  const reg = coreRegistry();
  const structs = new StructureStore(map.dims, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts);
  const { manifest } = files;
  const byId = new Map(manifest.meshes.map((m) => [m.id, m]));
  const points: Corner[] = [];
  const subjects = (kind === "lineup" ? KINDS : [kind]).map((name, index) => {
    const k = reg.index.get("core:turret_" + (collection === "dockyard" ? "" : collection + "_") + name)!;
    const def = reg.defs[k] as StructureDef;
    const mount = def.mount!;
    const base = reg.halfY[k]!;
    const spacing = collection === "dockyard" ? 1.88 : 2.18;
    const side = lineup ? (index - 1) * spacing : 0;
    const dx = side * Math.cos(home),
      dz = -side * Math.sin(home);
    const ref = structs.add(k, CENTER + dx, base, CENTER + dz, lineup ? Math.round((home - bearings[name]) * 65536 / (2 * Math.PI)) & 65535 : 0, 1, def.hp);
    for (const [i, id] of [def.mesh!, mount.parked!, mount.head, mount.light!].entries()) {
      const part = byId.get(id);
      if (!part) throw new Error("pack lacks " + id);
      for (const [x, y, z] of corners(part, i ? base + mount.pivot[1] : base)) points.push([x + dx, y, z + dz]);
    }
    return { base: def.mesh!, ready: mount.head, parked: mount.parked!, lamp: mount.light!, ref };
  });
  if (lineup) {
    const rooftop = (name: string, side: number, behind: number) => {
      const k = reg.index.get("core:zzstreet_roof_" + name)!;
      const def = reg.defs[k] as StructureDef;
      const x = CENTER + Math.cos(home) * side - Math.sin(home) * behind;
      const z = CENTER - Math.sin(home) * side - Math.cos(home) * behind;
      structs.add(k, x, 0, z, 0, 0, def.hp);
    };
    rooftop("tank", -26.3, 83);
    rooftop("rtu", -21.8, 72);
    rooftop("duct", 25.7, 79);
  }
  const port = new FakeNet(files.files);
  const scene = new Scene({ dims: map.dims, hf, structs }, reg, parsePack(files.files[0]!), { manifest, port });
  scene.mountPass = new MountPass(reg, scene.assets);
  scene.assets.tier = tierOf("high");
  scene.hour = 16.1;
  scene.canvasWidth = width;
  scene.canvasHeight = scene.viewHeight = height;
  const cam = new Camera();
  cam.aspect = width / height;
  cam.fovY = ((lineup ? 17 : 22) * Math.PI) / 180;
  const shot = new Shot(kind, width, height, hf, files.files[0]!);
  shot.shadows = true;
  shot.manifest = manifest;
  const records: { frame: number; name?: string }[] = [];

  const frame = (angle: number, online: boolean): FramePacket => {
    for (const { ref } of subjects) structs.setMountOnline(ref, online);
    frameModel(cam, points, angle, lineup ? 0.091 : collection === "transit" ? 0.14 : 0.155);
    scene.now += 1000 / FPS;
    port.advance(scene.now);
    cam.update();
    return scene.build(cam, null);
  };
  const changed = (p: FramePacket) =>
    p.uploads.length +
    p.drops.length +
    p.assetUploads.length +
    p.assetDrops.length +
    p.texUploads.length +
    p.texDrops.length +
    p.pieceUploads +
    p.faceUploads +
    p.printUploads;
  const warm = (online: boolean) => {
    for (let n = 0; n < 300; n++) {
      const p = frame(home, online);
      if (changed(p)) shot.add(p, false);
      else if (n >= 20 && !scene.assets.residency.waiting && !scene.assets.residency.flying) return;
    }
  };
  const record = (angle: number, online: boolean, name?: string) => {
    const p = frame(angle, online);
    const drawn = new Set(p.drawMesh.subarray(0, p.drawCount));
    const has = (id: string) => drawn.has(scene.assets.table.find(id));
    for (const subject of subjects) {
      const head = online ? subject.ready : subject.parked;
      if (!has(subject.base) || !has(head) || has(subject.lamp) !== online) throw new Error("incorrect power state for " + head);
      for (const id of [subject.base, head]) {
        const mesh = scene.assets.table.find(id);
        let textured = false;
        for (let i = 0; i < p.drawCount; i++) {
          if (p.drawMesh[i] === mesh && p.drawLod[i] === 0 && (p.drawFlags[i]! & DRAW_TEXTURED) !== 0) textured = true;
        }
        if (!textured) throw new Error(id + " did not draw its highest-detail paint material");
      }
    }
    records.push({ frame: shot.frames.length, name });
    shot.add(p, true);
  };
  return {
    name: kind + " turret",
    shots() {
      for (const on of lineup ? [true] : [false, true]) {
        warm(on);
        record(home, on, on ? "powered" : "off");
      }
      if (film) {
        warm(false);
        for (let i = 0; i < FRAMES; i++) {
          const t = i / (FRAMES - 1);
          record(home - 0.42 * Math.cos(Math.PI * t), i >= FRAMES / 2);
        }
      }
      return [shot];
    },
    judge(back) {
      let raw: number | undefined;
      try {
        if (film) raw = openSync(join(work, kind + ".rgba"), "w");
        for (const { frame, name } of records) {
          const pixels = back.pixels(kind, frame);
          if (!pixels) throw new Error("missing " + kind + " frame " + frame);
          for (let a = 3; a < pixels.length; a += 4) pixels[a] = 255;
          if (name) writeFileSync(join(out, kind + "-" + name + ".png"), encodePng(width, height, pixels));
          else writeSync(raw!, pixels);
        }
      } finally {
        if (raw !== undefined) closeSync(raw);
      }
      if (film) {
        const label = (s: string, when: string) =>
          `drawtext=text='${kind.toUpperCase()}   /   ${s}':fontsize=23:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=9:x=34:y=h-55:enable='${when}'`;
        ffmpeg([
          "-f",
          "rawvideo",
          "-pix_fmt",
          "rgba",
          "-s",
          WIDTH + "x" + HEIGHT,
          "-framerate",
          String(FPS),
          "-i",
          join(work, kind + ".rgba"),
          "-vf",
          label("OFF", `lt(n,${FRAMES / 2})`) + "," + label("POWERED", `gte(n,${FRAMES / 2})`),
          "-c:v",
          "libx264",
          "-crf",
          "17",
          "-pix_fmt",
          "yuv420p",
          "-threads",
          "4",
          join(work, kind + ".mp4"),
        ]);
        rmSync(join(work, kind + ".rgba"));
      }
      return { ok: true, lines: [records.length + " WebGL frames, " + back.device.renderer] };
    },
  };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { collection: { type: "string", default: "dockyard" }, pack: { type: "string" }, out: { type: "string", default: "var/turret-review" }, film: { type: "boolean" } },
  });
  if (!values.pack) throw new Error("expected --pack <current whole core pack>");
  const collection = values.collection;
  if (collection !== "dockyard" && collection !== "transit" && collection !== "architect") throw new Error("unknown turret collection " + collection);
  const chrome = findChrome();
  if (!chrome) throw new Error("Chrome is required");
  const out = resolve(values.out!);
  mkdirSync(out, { recursive: true });
  const work = mkdtempSync(join(out, ".capture-"));
  try {
    const files = await stageFiles(values.pack);
    const passed = await litProbe(chrome, [
      ...KINDS.map((kind) => proof(kind, files, out, work, !!values.film, collection)),
      proof("lineup", files, out, work, false, collection),
    ]);
    if (!passed) throw new Error("GPU refused a turret frame");
    const inputs: string[] = [],
      filters: string[] = [];
    for (const state of ["off", "powered"])
      for (const kind of KINDS) {
        const i = inputs.length / 2;
        inputs.push("-i", join(out, kind + "-" + state + ".png"));
        filters.push(
          `[${i}:v]scale=640:432,pad=646:478:3:3:color=0x15202a,drawtext=text='${kind.toUpperCase()}   /   ${state.toUpperCase()}':fontsize=20:fontcolor=white:x=18:y=444[c${i}]`,
        );
      }
    filters.push("[c0][c1][c2][c3][c4][c5]xstack=inputs=6:layout=0_0|646_0|1292_0|0_478|646_478|1292_478[sheet]");
    ffmpeg([...inputs, "-filter_complex", filters.join(";"), "-map", "[sheet]", "-frames:v", "1", "-update", "1", join(out, "turret-family.png")]);
    if (values.film) {
      writeFileSync(join(work, "cuts.txt"), KINDS.map((k) => "file '" + k + ".mp4'").join("\n"));
      const partial = join(work, "family.mp4");
      ffmpeg(["-f", "concat", "-safe", "0", "-i", join(work, "cuts.txt"), "-c", "copy", "-movflags", "+faststart", partial]);
      renameSync(partial, join(out, "turret-family.mp4"));
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
if (import.meta.main) await main();
