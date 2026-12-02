// How a creature's limp body comes to rest: on a slope of ground, a built floor, a ramp, a roof's ridge and in a
// crack, in air or under water. Prints, for each drop, when it slept, how deep any part lies in the world and which
// parts. With --film it writes one drop as a film instead.
//
//   bun tools/bodies/settle.ts core:parasaur
//   bun tools/bodies/settle.ts core:great_white_shark --wet --scene ridge
//   bun tools/bodies/settle.ts core:great_white_shark --wet --scene ramp --yaw 0.4 --film var/bodies/shark-ramp.mp4
//
// --scene flat|slope|floor|ramp|ridge|crack (all but crack unless given)   --seconds N (40)   --size S (the scene's)
// --source DIR reads another tree than assets/source.
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { sampleClip } from "../../shared/anim/clip.ts";
import { Ragdoll } from "../../shared/anim/ragdoll.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { crackWorld, layFloor, layRamp, layRoof, slopeWorld, type RestWorld } from "../../tests/fixtures/rest-scenes.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import { findAssets } from "../art/assets.ts";
import { materialsOf } from "../art/materials.ts";
import { rigOwner } from "../art/shared-rig.ts";
import { Overlay } from "../art/sheet.ts";
import { ModelView } from "../snap.ts";
import { rgbaOf } from "../snap/files.ts";

const args = process.argv.slice(2);
const value = (name: string): string | undefined => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
const id = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--")) ?? args[0];
if (!id || id.startsWith("--")) throw new Error("usage: bun tools/bodies/settle.ts <asset id> [--wet] [--scene NAME] [--yaw R] [--seconds N] [--size S] [--film FILE]");
const wet = args.includes("--wet"), seconds = Number(value("seconds") ?? 40), film = value("film");
const asset = (await findAssets(value("source") ? resolve(value("source")!) : undefined)).find((a) => a.id === id);
if (asset?.spec.kind !== "creature") throw new Error(`no creature "${id}"`);
const spec = asset.spec;
const pack = parsePack(readFileSync(asset.file));
const owner = spec.sharedRig ? rigOwner(asset, spec.sharedRig) : null;
const rig = buildRig(owner?.rig ?? pack.header.rigs.find((r) => r.id === id)!, owner?.clips ?? pack.clips)!;
if (!rig.ragdoll) throw new Error(`${id} has no ragdoll`);
const reg = coreRegistry();
const STEP = 1 / 60;

interface Scene {
  name: string;
  /** The world, where the body goes limp, the size it is dropped at, and the yaws tried. */
  make(): { w: RestWorld; at: [number, number, number]; size: number; yaws: number[]; surface?: (x: number, z: number) => number };
}
const six = [0, 1, 2, 3, 4, 5].map((k) => k * 1.05), three = [0.4, 1.4, 2.4];
const SCENES: Scene[] = [
  { name: "flat", make: () => ({ w: slopeWorld(reg, 0), at: [60, 0, 64], size: 1, yaws: six }) },
  { name: "slope", make: () => { const w = slopeWorld(reg, 0.35); return { w, at: [60, w.hf.heightAt(60, 64), 64], size: 1, yaws: six }; } },
  { name: "floor", make: () => { const w = slopeWorld(reg, 0), f = layFloor(w, reg, rig.reach * 0.8); return { w, at: [60, f.top, 64], size: 0.8, yaws: [0.4] }; } },
  { name: "ramp", make: () => { const w = slopeWorld(reg, 0), r = layRamp(w, reg, rig.reach * 0.8); return { w, at: [60, r.height(60, 64.5), 64.5], size: 0.8, yaws: three, surface: r.height }; } },
  { name: "ridge", make: () => { const w = slopeWorld(reg, 0), r = layRoof(w, reg); return { w, at: [90, r.height(90, 64) + 0.2, 64], size: 0.8, yaws: three, surface: r.height }; } },
  // Where a living body's capsule wedges 7 m down the crack, a little off its middle.
  { name: "crack", make: () => ({ w: crackWorld(reg), at: [64.2, -6.8, 60], size: 1, yaws: six }) },
];
const wanted = value("scene");
const scenes = SCENES.filter((s) => (wanted ? s.name === wanted : s.name !== "crack"));
if (scenes.length === 0) throw new Error(`no scene "${wanted}". There are: ${SCENES.map((s) => s.name).join(", ")}`);

function dying(frame: number): Solved {
  const out = new Solved(rig.bones);
  sampleClip(rig.clips.get("death")!, frame, rig.a);
  solve(rig, rig.a, out);
  return out;
}
function drop(at: readonly number[], yaw: number, size: number): Ragdoll {
  const d = new Ragdoll(rig, rig.ragdoll!);
  d.start(dying(rig.ragdoll!.limp), dying(rig.ragdoll!.limp - 1), at[0]!, at[1]!, at[2]!, yaw, size);
  return d;
}
/** The parts more than half a centimetre in the world, deepest first. */
function parts(d: Ragdoll, w: RestWorld): { bone: string; deep: number }[] {
  const out: { bone: string; deep: number }[] = [];
  d.deepest(w, (bone, deep) => void (deep > 0.005 && out.push({ bone: rig.names[bone]!, deep: +deep.toFixed(3) })));
  return out.sort((a, b) => b.deep - a.deep);
}

if (!film) {
  for (const scene of scenes) {
    const made = scene.make();
    if (wet) made.w.hf.seaLevel = 50;
    const size = Number(value("size") ?? made.size);
    for (const yaw of value("yaw") ? [Number(value("yaw"))] : made.yaws) {
      const d = drop(made.at, yaw, size);
      let slept: number | null = null;
      for (let f = 1; f <= seconds / STEP; f++) if (!d.step(made.w, STEP)) { slept = +(f * STEP).toFixed(1); break; }
      const moved = Math.hypot(d.x[0]! - made.at[0], d.x[2]! - made.at[2]);
      console.log(JSON.stringify({ scene: scene.name, wet, yaw: +yaw.toFixed(2), slept, deepest: +d.deepest(made.w).toFixed(3), moved: +moved.toFixed(2), hipsY: +d.x[1]!.toFixed(2), parts: parts(d, made.w) }));
    }
  }
} else {
  const scene = scenes[0]!, made = scene.make(), yaw = Number(value("yaw") ?? made.yaws[0]), size = Number(value("size") ?? made.size);
  if (wet) made.w.hf.seaLevel = 50;
  const view = new ModelView(pack, 768, 432, wet ? [0.55, 0.68, 0.74] : [0.79, 0.81, 0.79]);
  const lines = new Overlay(view);
  const materials = materialsOf(asset);
  for (const [i, tex] of (pack.header.textures ?? []).entries()) {
    const material = materials.find((m) => tex.id === m.id + "/" + tex.role);
    if (material) view.texture(i, tex.role, rgbaOf(material, tex.role, tex.top).pictures);
  }
  const colors = (spec.regions ?? []).map((r) => r.sample);
  const mesh = pack.meshIndex.get(id)!;
  // The picture is the model's own frame: the place it went limp at its origin, unturned. The world is turned into it.
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const local = (x: number, y: number, z: number): [number, number, number] => {
    const dx = x - made.at[0], dz = z - made.at[2];
    return [(c * dx - s * dz) / size, (y - made.at[1]) / size, (s * dx + c * dz) / size];
  };
  const ground = (x: number, z: number): number => Math.max(made.w.hf.heightAt(x, z), made.surface?.(x, z) ?? -Infinity, scene.name === "floor" ? (Math.abs(x - 60) < 4 && Math.abs(z - 64) < 4 ? made.at[1] : -Infinity) : -Infinity);
  const radius = Math.max(2.2, rig.reach * 0.75), reach = radius * size * 1.4;
  const grid = (): void => {
    for (let k = -8; k <= 8; k++) for (let j = -8; j < 8; j++) {
      for (const [ax, az, bx, bz] of [[k, j, k, j + 1], [j, k, j + 1, k]] as const) {
        const [x0, z0, x1, z1] = [made.at[0] + (ax * reach) / 8, made.at[2] + (az * reach) / 8, made.at[0] + (bx * reach) / 8, made.at[2] + (bz * reach) / 8];
        const [y0, y1] = [ground(x0, z0), ground(x1, z1)];
        if (Math.abs(y0 - y1) > 3) continue;
        lines.line(...local(x0, y0, z0), ...local(x1, y1, z1), [92, 98, 104]);
      }
    }
  };
  const output = resolve(film), partial = output + ".partial.mp4";
  mkdirSync(dirname(output), { recursive: true });
  const encoder = Bun.spawn(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", "768x432", "-framerate", "30", "-i", "pipe:0",
    "-c:v", "libx264", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart", partial], { stdin: "pipe", stderr: "inherit" });
  const d = drop(made.at, yaw, size);
  let held = 0, slept: number | null = null;
  for (const around of [60, -120]) {
    for (let frame = 0; frame < seconds * 30 && (around === 60 ? held < 30 : frame < 45); frame++) {
      if (around === 60) {
        const awake = d.step(made.w, STEP) && d.step(made.w, STEP);
        if (!awake) { held++; slept ??= +(frame / 30).toFixed(1); }
      }
      d.pose(rig.solved);
      // The hips' place from where it went limp, in the picture's frame, keeps the body in view as it slides.
      const [hx, hy, hz] = local(d.x[0]!, d.x[1]!, d.x[2]!);
      view.draw({ mesh, level: 0, rig, colors, around, above: 18, centre: [hx, hy, hz], radius, textured: true, studio: {} });
      grid();
      encoder.stdin.write(view.raster.color);
      await encoder.stdin.flush();
    }
  }
  encoder.stdin.end();
  if ((await encoder.exited) !== 0) throw new Error("the film encoder failed");
  renameSync(partial, output);
  console.log(JSON.stringify({ film: output, scene: scene.name, wet, yaw, slept, deepest: +d.deepest(made.w).toFixed(3), parts: parts(d, made.w) }));
}
