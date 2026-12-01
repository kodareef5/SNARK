// bun tools/art/audition.ts <quaternius-1|quaternius-2|mesh2motion|cmu-134> [--clip NAME]
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { artModule } from "./source.ts";
import { writeBones } from "../../client/core/render/characters.ts";
import { BONE_FLOATS } from "../../client/core/render/packet.ts";
import { HUMAN, HUMAN_BONES, SLOT_NAMES } from "../../shared/anim/human.ts";
import { buildRig, type Rig } from "../../shared/anim/rigs.ts";
import { BODY_REACH } from "../../shared/anim/zones.ts";
import type { Clip } from "../../shared/anim/clip.ts";
import { parsePack, type Pack } from "../../shared/pack/pack.ts";
import { convertHumanClips, type ClipSpec } from "../pack/anim.ts";
import { clipReach, plantedDrift } from "../pack/contacts.ts";
import { CMU_JOINTS, readSkateBvh } from "../pack/bvh.ts";
import { fitSkateTake, SKATE_TAKES } from "../pack/skate-fit.ts";
import { readGltf } from "../pack/gltf.ts";
import { unpackMeshes, type SourceLod } from "../pack/write.ts";
import { ModelView } from "../snap.ts";
import { encodePng } from "../snap/png.ts";
import { Overlay } from "./sheet.ts";
import { Poser } from "./check.ts";
import { floor, skin } from "./measure.ts";
import type { HumanClipsAsset } from "./spec.ts";

const source = (await artModule("core/humans/human-clips/asset.ts")).default as HumanClipsAsset;
const skateSource = (await artModule("core/humans/human-skate/asset.ts")).default as HumanClipsAsset;
const root = new URL("../../", import.meta.url).pathname;
const raw = join(root, "assets/raw");
const sources = {
  "quaternius-1": "quaternius/animation-library/UAL1_Standard.glb",
  "quaternius-2": "quaternius/animation-library-2/UAL2_Standard.glb",
  mesh2motion: "mesh2motion/human",
  "cmu-134": "cmu-134",
};
const width = 154, height = 165, count = 5;
const escape = (s: string): string => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

interface Body { rig: Rig; poser: Poser; indices: number[]; parts: SourceLod[][] }

export function bodiesOf(pack: Pack): Body[] {
  const meshes = unpackMeshes(pack);
  return pack.header.rigs.filter(r => r.id === "human_m" || r.id === "human_f").map(r => {
    const rig = buildRig({ ...r, names: [...HUMAN.names], parent: [...HUMAN.parent] }, pack.clips)!;
    const indices = SLOT_NAMES.map(slot => pack.meshIndex.get(`core:${r.id}/${slot}`)!);
    return { rig, poser: new Poser(rig), indices, parts: indices.map(i => meshes[i]!.lods) };
  }).sort((a, b) => b.rig.id.localeCompare(a.rig.id));
}

/** All vertices and frames of the chosen display level take part in the floor measurement. */
export function lowest(body: Body, clip: Clip, level: number): number {
  const bones = new Float32Array(HUMAN_BONES * BONE_FLOATS);
  const parts = body.parts.map(part => part[level]!);
  const buffers = parts.map(part => new Float64Array(part.positions.length));
  let low = Infinity;
  for (let f = 0; f < clip.frames; f++) {
    body.poser.set(clip, f);
    writeBones(bones, 0, body.rig.solved, body.rig.rest, null, 0, 0, 0, 0);
    for (let i = 0; i < parts.length; i++) {
      skin(parts[i]!, bones, buffers[i]!);
      low = Math.min(low, floor(buffers[i]!));
    }
  }
  return low;
}

function seatPoint(body: Body, clip: Clip, seat: number): [number, number, number] {
  const hips = [0, Infinity, 0];
  for (let f = 0; f < clip.frames; f++) {
    body.poser.set(clip, f);
    const p = body.rig.solved.pos;
    if (p[1]! < hips[1]!) for (let k = 0; k < 3; k++) hips[k] = p[k]!;
  }
  return [hips[0]!, seat, hips[2]!];
}

function strip(view: ModelView, body: Body, clip: Clip, frames: readonly number[], centre: [number, number, number], radius: number, seat?: readonly [number, number, number]): string {
  const pixels = new Uint8Array(width * count * height * 4);
  for (let i = 0; i < count; i++) {
    const frame = frames[i]!;
    body.poser.set(clip, frame);
    view.draw({ mesh: body.indices[0]!, also: body.indices.slice(1), rig: body.rig, level: 1,
      around: 38, above: 9, centre, radius, colors: [113, 113, 113, 113, 113, 113], studio: {} });
    const overlay = new Overlay(view);
    overlay.ground(centre, radius, .5, 0);
    if (seat) {
      const [x, y, z] = seat;
      for (const edge of [x - .33, x + .33]) overlay.line(edge, y, z - .3, edge, y, z + .12, [109, 185, 201], false, 1);
      for (const depth of [z - .3, z + .12]) overlay.line(x - .33, y, depth, x + .33, y, depth, [109, 185, 201], false, 1);
    }
    const rgba = view.raster.color;
    for (let y = 0; y < height; y++) pixels.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), (y * count + i) * width * 4);
  }
  return Buffer.from(encodePng(width * count, height, pixels)).toString("base64");
}

function framing(body: Body, takes: readonly Clip[]): { centre: [number, number, number]; radius: number } {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const take of takes) for (let f = 0; f < take.frames; f++) {
    body.poser.set(take, f);
    const pos = body.rig.solved.pos;
    for (let i = 0; i < pos.length; i++) {
      const k = i % 3;
      min[k] = Math.min(min[k]!, pos[i]!);
      max[k] = Math.max(max[k]!, pos[i]!);
    }
  }
  const centre: [number, number, number] = [0, 0, 0];
  for (let k = 0; k < 3; k++) centre[k] = (max[k]! + min[k]!) / 2;
  const radius = Math.max((max[1]! - min[1]!) / 2, Math.hypot(max[0]! - min[0]!, max[2]! - min[2]!) / 2) + .18;
  return { centre, radius };
}

export function audition(sourceName: keyof typeof sources, only?: string): string {
  const dir = sources[sourceName];
  if (!dir) throw new Error("Choose " + Object.keys(sources).join(", "));
  const skate = sourceName === "cmu-134";
  const suffix = skate ? ".bvh" : sourceName === "mesh2motion" ? ".glb" : null;
  const files = suffix ? readdirSync(join(raw, dir)).filter(f => f.endsWith(suffix)).sort().map(f => join(dir, f)) : [dir];
  const pack = parsePack(readFileSync(join(root, "assets/source/core/humans/human-bodies/human-bodies.snpk")));
  const bodies = bodiesOf(pack), view = new ModelView(pack, width, height, [.19, .22, .25]);
  const libraries = skate ? skateSource.libraries : source.libraries;
  const sections: string[] = [];
  for (const path of files) {
    const g = skate ? readSkateBvh(join(raw, path)) : readGltf(join(raw, path));
    const selected = libraries.filter(row => row.raw === path).flatMap(row => row.clips);
    const joints = skate ? CMU_JOINTS : sourceName === "mesh2motion" ? { Head: "head" } : undefined;
    for (const action of g.json.animations ?? []) {
      const name = action.name!;
      const rows = selected.filter(row => row.source === name);
      const gait = /(?:walk|sprint|run|jog|crawl|swim|strafe)/i.test(name);
      const full = { id: SKATE_TAKES[Number(name.slice(-2)) - 1] ?? name, source: name };
      const options: readonly ClipSpec[] = skate ? [full, ...rows] : rows.length ? rows : [{ id: name, source: name, gait, fit: gait ? undefined : { lying: /sleep|lay|lying/i.test(name) } }];
      for (const spec of options) {
        if (only && !spec.id.toLowerCase().includes(only.toLowerCase()) && !name.toLowerCase().includes(only.toLowerCase())) continue;
        const rawClip = convertHumanClips(g, [{ ...spec, fit: undefined }], joints, false).clips[0]!;
        const fit = spec.gait || gait ? undefined : spec.fit ?? { lying: /sleep|lay|lying/i.test(name) };
        const fitted = skate ? fitSkateTake({ ...rawClip, root: rawClip.root.slice(), rot: rawClip.rot.slice() }) : fit ? convertHumanClips(g, [{ ...spec, fit }], joints, false).clips[0]! : rawClip;
        const level = skate && spec === full ? 2 : rows.length ? 0 : 2;
        const reach = clipReach(fitted);
        const frames = Array.from({ length: count }, (_, i) => Math.round((fitted.frames - 1) * i / (count - 1)));
        if (spec.strike !== undefined) frames[1] = 5;
        const labels = [escape(name), ...(rows.length || skate ? [escape(spec.id)] : [])].join(" · ");
        const bodyRows: string[] = [];
        for (const body of bodies) {
          const { centre, radius } = framing(body, [rawClip, fitted]);
          const seat = spec.fit?.seat === undefined ? undefined : seatPoint(body, fitted, spec.fit.seat);
          for (const [label, take] of [["Raw", rawClip], ["Fitted", fitted]] as const) {
            if (label === "Fitted" && fitted === rawClip) continue;
            const low = lowest(body, take, level);
            const drift = plantedDrift(take, rawClip, body.rig.rest);
            const passes = low >= -.022 && (spec.gait || drift < .025) && reach <= BODY_REACH;
            const version = !skate && rows.length && !spec.fit && label === "Fitted" ? "Trial fit" : label;
            const text = `${body.rig.id === "human_m" ? "Male" : "Female"} · ${version} · lowest skin ${(low * 100).toFixed(1)} cm · planted drift ${(drift * 100).toFixed(1)} cm`;
            bodyRows.push(`<figure><figcaption class="${passes ? "pass" : "fail"}">${text}</figcaption><img loading="lazy" width="${width * count}" height="${height}" alt="${escape(name)} at five points in time" src="data:image/png;base64,${strip(view, body, take, frames, centre, radius, seat)}"></figure>`);
          }
        }
        sections.push(`<section><h2>${labels}</h2><p>${fitted.frames} frames · pictured ${frames.join(", ")} · hit reach ${reach.toFixed(2)} m · skin measured at LOD ${level}${spec.fit?.seat === undefined ? "" : ` · seat surface ${(spec.fit.seat * 100).toFixed(1)} cm`}</p>${bodyRows.join("")}</section>`);
      }
    }
  }
  if (!sections.length) throw new Error(`No matching clips in ${sourceName}`);
  const out = resolve(root, ".cache/audition", sourceName, only ? basename(only) + ".html" : "index.html");
  mkdirSync(join(root, ".cache/audition", sourceName), { recursive: true });
  writeFileSync(out, `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${sourceName} motion audition</title><style>body{background:#1d2428;color:#e8ecec;font:16px system-ui;max-width:900px;margin:2rem auto;padding:1rem}section{border-top:1px solid #78858a;margin:2rem 0}figure{margin:1rem 0}figcaption,p{margin:.4rem 0;color:#c3cfd0}.fail{color:#ffb69a}img{display:block;width:100%;max-width:770px;height:auto}</style><h1>${sourceName} motion audition</h1><p>The grid marks the floor at half-metre intervals. Orange marks a floor, planted contact or hit reach outside the game limit.</p>${sections.join("")}</html>`);
  return out;
}

if (import.meta.main) {
  const [sourceName, flag, only] = process.argv.slice(2);
  if (flag && flag !== "--clip") throw new Error("Use --clip NAME to render one take");
  console.log(audition(sourceName as keyof typeof sources, only));
}
