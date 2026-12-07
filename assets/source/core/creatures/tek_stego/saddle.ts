import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parsePack } from "../../../../../shared/pack/pack.ts";
import { withScratch } from "../../../../../tools/art/blender.ts";
import { unpackMeshes, type SourceMesh } from "../../../../../tools/pack/write.ts";
import { tangentsOf } from "../../../../../tools/pack/surface.ts";

export function fitSaddle(): SourceMesh {
  const donor = parsePack(readFileSync(join(import.meta.dir, "../stego/stego.snpk")));
  const worn = unpackMeshes(donor).find(m => m.id === "core:saddle_stego/worn")!;
  return withScratch(dir => {
    for (const [level, lod] of worn.lods.entries()) {
      writeFileSync(join(dir, level + ".pos"), new Uint8Array(lod.positions.buffer, lod.positions.byteOffset, lod.positions.byteLength));
      writeFileSync(join(dir, level + ".tri"), new Uint8Array(lod.indices.buffer, lod.indices.byteOffset, lod.indices.byteLength));
    }
    const python = process.env.SNARK_ART_PYTHON ?? `${process.env.HOME}/.venvs/snark-art/bin/python`;
    execFileSync(python, ["-I", "-B", join(import.meta.dir, "saddle.py"), dir]);
    const read = (name: string) => new Float32Array(Uint8Array.from(readFileSync(join(dir, name))).buffer);
    const lods = worn.lods.map((source, level) => {
      const positions = read(level + ".fit"), lod = { ...source, positions, error: undefined };
      if (source.normals && source.uvs) {
        const normals = read(level + ".normals");
        return { ...lod, normals, tangents: tangentsOf({ positions, indices: lod.indices, uvs: source.uvs, normals }) };
      }
      return lod;
    });
    return { ...worn, lods, bounds: undefined };
  });
}
