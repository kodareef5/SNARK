// The engine's reducer on a bare surface: bun tex/reduce.ts DIR TRIANGLES [WEIGHT...]
// Reads DIR/positions.bin (f32), indices.bin (u32), bones.bin (u8 a point) and zones.bin (u8 a triangle), and writes
// DIR/reduced.bin: the kept triangles as indices into the points it was given. A collapse moves a point onto another,
// so every point kept is one of the kit's, with the kit's skin. WEIGHT is what moving a point of each zone costs.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { simplify } from "../../../../../../tools/pack/simplify.ts";

const [dir, target, ...weights] = process.argv.slice(2);
if (!dir || !target) throw new Error("Give the scratch folder and the triangle count");
const array = (name: string): ArrayBuffer => Uint8Array.from(readFileSync(join(dir, name))).buffer;
const positions = new Float32Array(array("positions.bin"));
const indices = new Uint32Array(array("indices.bin"));
const bones = new Uint8Array(array("bones.bin"));
const zones = new Uint8Array(array("zones.bin"));
const place = new Map<string, number>();
for (let v = 0; v < positions.length; v += 3) place.set(`${positions[v]},${positions[v + 1]},${positions[v + 2]}`, v / 3);
const fine = { positions, indices, bones, zones, colors: new Uint8Array(bones.length) };
const [made] = simplify(fine, [Number(target)], [], false, { weights: weights.map(Number) });
const lod = made!.lod;
const kept = Uint32Array.from(lod.indices, (i) => place.get(`${lod.positions[i * 3]},${lod.positions[i * 3 + 1]},${lod.positions[i * 3 + 2]}`)!);
writeFileSync(join(dir, "reduced.bin"), new Uint8Array(kept.buffer));
console.log(`reduce: ${indices.length / 3} to ${kept.length / 3} triangles, points moved up to ${(made!.moved * 100).toFixed(2)} cm`);
