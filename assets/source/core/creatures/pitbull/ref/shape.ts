// Measure the same patches of packed skin through a cycle in metres.
import { writeBones } from "../../../../../../client/core/render/characters.ts";
import { BONE_FLOATS } from "../../../../../../client/core/render/packet.ts";
import { sampleClip } from "../../../../../../shared/anim/clip.ts";
import { buildRig } from "../../../../../../shared/anim/rigs.ts";
import { solve } from "../../../../../../shared/anim/skeleton.ts";
import { parsePack } from "../../../../../../shared/pack/pack.ts";
import { skin } from "../../../../../../tools/art/measure.ts";
import { unpackMeshes, type SourceLod } from "../../../../../../tools/pack/write.ts";

function bounds(points: ArrayLike<number>, vertices: number[], axis: number) {
  let low = Infinity, high = -Infinity;
  for (const vertex of vertices) {
    const value = points[vertex * 3 + axis]!;
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  if (!Number.isFinite(low)) throw new Error("Empty skin patch");
  return { low, high, width: high - low };
}

function coatVertices(lod: SourceLod, vertices: number[]) {
  const weld = new Map<string, number>();
  const parent = vertices.map(i => {
    const key = lod.positions.subarray(3*i, 3*i+3).join(",");
    const match = weld.get(key) ?? i;
    weld.set(key, match);
    return match;
  });
  function root(i: number) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  }
  for (let i = 0; i < lod.indices.length; i += 3) {
    const a = root(lod.indices[i]!);
    parent[root(lod.indices[i+1]!)] = a;
    parent[root(lod.indices[i+2]!)] = a;
  }
  const sole = vertices.reduce((a,b) => lod.positions[3*a+1]! < lod.positions[3*b+1]! ? a : b);
  return vertices.filter(i => root(i) === root(sole));
}

for (const form of ["pitbull", "pitbull_pup"]) {
  const file = new URL("../../" + form + "/" + form + ".snpk", import.meta.url);
  const pack = parsePack(await Bun.file(process.argv[2] ? process.argv[2] + "/" + form + ".snpk" : file).bytes());
  const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  const lod = unpackMeshes(pack)[0]!.lods[0]!;
  const posed = new Float64Array(lod.positions.length);
  const matrix = new Float32Array(rig.bones * BONE_FLOATS);
  const vertices = Array.from({ length: posed.length / 3 }, (_, i) => i);
  const coat = coatVertices(lod, vertices);
  const joint = (name: string, axis: number) => rig.rest[3 * rig.names.indexOf("b_" + name) + axis]!;
  const hip = joint("Thigh_l", 2), shoulder = joint("UpperArm_l", 2);
  const span = shoulder - hip;
  function patch(back: number, front: number, maxSide: number, minHeight: number) {
    return coat.filter(i => {
      const [x, y, z] = lod.positions.subarray(i * 3, i * 3 + 3);
      const station = (z! - hip) / span;
      return station >= back && station <= front && Math.abs(x!) <= maxSide && y! >= minHeight;
    });
  }
  const ribs = patch(.23, .78, Infinity, .19);
  const belly = patch(.17, .56, .072, .18);
  const chest = patch(.67, .96, .060, .18);
  const crest = patch(.72, .83, .052, joint("Withers", 1));
  const rump = patch(-.065, .065, .052, joint("Pelvis", 1));
  const loin = patch(.31, .45, .052, joint("Lumbar1", 1));
  function ridge(p: ArrayLike<number>, region: number[]) {
    if (!region.length) throw new Error("Missing dorsal samples");
    const i = region.reduce((best, v) => p[3*v+1]! > p[3*best+1]! ? v : best, region[0]!);
    return [p[3*i+1]!, p[3*i+2]!] as const;
  }
  function arch(p: ArrayLike<number>) {
    const [a, za] = ridge(p, rump), [b, zb] = ridge(p, crest), [h, z] = ridge(p, loin);
    return h - (a + (b-a)*(z-za)/(zb-za));
  }
  const restWidth = bounds(lod.positions, ribs, 0).width;
  const restArch = arch(lod.positions);
  const restCrest = ridge(lod.positions, crest)[0];
  console.log(form, "rest rib width", restWidth.toFixed(4), "rest loin above chord", restArch.toFixed(4),
    "rest withers surface", restCrest.toFixed(4));
  for (const name of ["walk","trot","run","sit","idle_scratch","idle_stretch","idle_lie","recover","torpor_in","torpor_idle","torpor_out","death"]) {
    const clip = rig.clips.get(name)!;
    let widest = 0, widestFrame = 0, mostArch = -Infinity, leastArch = Infinity, archFrame = 0;
    let gatheredTuck = 0, smallestTuck = Infinity, floor = Infinity;
    let lowestCrest = Infinity, highestCrest = -Infinity;
    for (let frame = 0; frame <= clip.frames - (clip.loop ? .5 : 1); frame += .5) {
      sampleClip(clip, frame, rig.a);
      solve(rig, rig.a, rig.solved);
      writeBones(matrix, 0, rig.solved, rig.rest, null, 0, 0, 0, 0);
      skin(lod, matrix, posed);
      const width = bounds(posed, ribs, 0).width / restWidth;
      if (width > widest) { widest = width; widestFrame = frame; }
      floor = Math.min(floor, bounds(posed, vertices, 1).low);
      const top = ridge(posed, crest)[0];
      lowestCrest = Math.min(lowestCrest, top);
      highestCrest = Math.max(highestCrest, top);
      if (name === "run") {
        const bow = arch(posed);
        const tuck = bounds(posed, belly, 1).low - bounds(posed, chest, 1).low;
        smallestTuck = Math.min(tuck, smallestTuck);
        leastArch = Math.min(leastArch, bow);
        if (bow > mostArch) { mostArch = bow; archFrame = frame; gatheredTuck = tuck; }
      }
    }
    console.log(name, "rib width ratio", widest.toFixed(3), "frame", widestFrame, "floor", floor.toFixed(4),
      "withers surface", lowestCrest.toFixed(4), highestCrest.toFixed(4));
    if (name === "run") console.log("  loin above chord", leastArch.toFixed(4), mostArch.toFixed(4),
      "maximum arch frame", archFrame, "belly above chest at gather", gatheredTuck.toFixed(4), "minimum", smallestTuck.toFixed(4));
    if (widest > 1.10) throw new Error(`${form}/${name} exceeds standing rib width by more than 10%`);
    if ((name === "walk" || name === "trot") && Math.max(highestCrest - restCrest, restCrest - lowestCrest) > .02)
      throw new Error(`${form}/${name} withers move more than 2 cm from standing height`);
    if (name === "run" && (lowestCrest < restCrest - .06 || highestCrest < restCrest + .03 ||
        mostArch < .03 || leastArch < -.025 || gatheredTuck < 0))
      throw new Error(`${form} loses its gallop height, arch or abdominal clearance`);
  }
}
