import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parsePack } from "../../../../../shared/pack/pack.ts";
import { defaultPalette, nearestColour } from "../../../../../shared/pack/palette.ts";
import { withScratch } from "../../../../../tools/art/blender.ts";
import { tangentsOf } from "../../../../../tools/pack/surface.ts";
import { unpackMeshes, type SourceLod, type SourceMesh } from "../../../../../tools/pack/write.ts";

type Meta = { bone: number; levels: { vertices: number; triangles: number; textured: boolean }[] };

/** The low seat seat.py lays on the fitted armour, on the Stego saddle's atlas, every vertex on the seat bone. */
export function fitSaddle(names: readonly string[]): SourceMesh {
  const plan = JSON.parse(readFileSync(join(import.meta.dir, "seat.json"), "utf8")) as { bone: string };
  const bone = names.indexOf(plan.bone);
  if (bone < 0) throw new Error(`The rig has no seat bone ${plan.bone}`);
  const palette = defaultPalette();
  // The Stego saddle's own material and pictures dress the new shape.
  const donor = parsePack(readFileSync(join(import.meta.dir, "../stego/stego.snpk")));
  const worn = unpackMeshes(donor).find(m => m.id === "core:saddle_stego/worn")!;
  return withScratch(dir => {
    const python = process.env.SNARK_ART_PYTHON ?? `${process.env.HOME}/.venvs/snark-art/bin/python`;
    execFileSync(python, ["-I", "-B", join(import.meta.dir, "seat.py"), dir]);
    const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8")) as Meta;
    const bytes = (name: string) => Uint8Array.from(readFileSync(join(dir, name))).buffer;
    const lods = meta.levels.map((level, k): SourceLod => {
      const positions = new Float32Array(bytes(`${k}.points`));
      const indices = new Uint32Array(bytes(`${k}.tri`));
      const rgb = new Uint32Array(bytes(`${k}.colour`));
      const colors = Uint8Array.from(rgb, c => nearestColour(palette, c >> 16, (c >> 8) & 255, c & 255));
      const lod: SourceLod = { positions, indices, colors, bones: new Uint8Array(level.vertices).fill(bone) };
      if (!level.textured) return lod;
      const uvs = new Float32Array(bytes(`${k}.uv`)), normals = new Float32Array(bytes(`${k}.normals`));
      return { ...lod, uvs, normals, tangents: tangentsOf({ positions, indices, uvs, normals }) };
    });
    return { ...worn, lods, flat: lods.findIndex(l => !l.uvs), bounds: undefined };
  });
}
