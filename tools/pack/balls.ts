// The soul balls as code makes them, for a pack built without the art (planning/workstreams/soul-ball.md): a small pod of
// boxes in the right hand, its lamp dark on the empty one and lit on the full. The modelled balls
// (assets/source/core/items/soul-ball) take their place under the same ids (tools/pack/build.ts, withArt). A held mesh
// follows its hand's prop bone, the grip at the origin and its length along +Z (tools/pack/weapons.ts).
//
// Each lies on the ground as itself (`<id>/dropped`, tools/pack/lying.ts), as the art's do, and is flown so by the
// ball's show (client/core/soul-show.ts).

import { B_PROP_R, HUMAN } from "../../shared/anim/human.ts";
import { defaultPalette, nearestColour } from "../../shared/pack/palette.ts";
import { lying } from "./lying.ts";
import { boxMesh, type SourceLod, type SourceMesh } from "./write.ts";

const PALETTE = defaultPalette();
/** The Meridian finish's colours (assets/source/core/humans/human-bodies/meridian/finish.py), as the palette has them. */
const CERAMIC = nearestColour(PALETTE, 236, 236, 229);
const BRASS = nearestColour(PALETTE, 201, 129, 57);
const DARK = nearestColour(PALETTE, 25, 72, 119);
const LAMP = nearestColour(PALETTE, 119, 229, 255);

type Box = readonly [cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, color: number];

function pod(lamp: number): Box[] {
  return [
    [0, 0, 0.02, 0.05, 0.05, 0.075, CERAMIC],
    [0, 0, 0.02, 0.054, 0.054, 0.012, BRASS],
    [0, 0, 0.105, 0.03, 0.03, 0.014, BRASS],
    [0, 0, 0.125, 0.02, 0.02, 0.01, lamp],
    [0, 0, -0.06, 0.03, 0.03, 0.008, BRASS],
  ];
}

function build(boxes: readonly Box[]): SourceLod {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (const [cx, cy, cz, hx, hy, hz, color] of boxes) {
    const b = boxMesh([hx, hy, hz], color);
    const base = positions.length / 3;
    for (let v = 0; v < b.positions.length; v += 3) positions.push(b.positions[v]! + cx, b.positions[v + 1]! + cy, b.positions[v + 2]! + cz);
    for (const c of b.colors) colors.push(c);
    for (const i of b.indices) indices.push(base + i);
  }
  return { positions: Float32Array.from(positions), colors: Uint8Array.from(colors), indices: Uint32Array.from(indices), bones: new Uint8Array(positions.length / 3).fill(B_PROP_R) };
}

/** The latch ring the show turns as a ball shuts: a square brass band about the pod's middle, in the plane of +Y and +Z. */
function latch(): SourceLod {
  const lod = build([
    [0, 0.06, 0, 0.006, 0.005, 0.065, BRASS],
    [0, -0.06, 0, 0.006, 0.005, 0.065, BRASS],
    [0, 0, 0.06, 0.006, 0.055, 0.005, BRASS],
    [0, 0, -0.06, 0.006, 0.055, 0.005, BRASS],
  ]);
  // About the origin, where the show puts the middle of the ball's bounds, and on no bones.
  return { positions: lod.positions, colors: lod.colors, indices: lod.indices };
}

/** Ids are the mesh ids the balls' weapon facets name (content/items/balls.ts), each one lying, and the latch. */
export function ballMeshes(): SourceMesh[] {
  const held: SourceMesh[] = [
    { id: "core:soul_ball", lods: [build(pod(DARK))], skeleton: HUMAN.id },
    { id: "core:soul_ball_full", lods: [build(pod(LAMP))], skeleton: HUMAN.id },
  ];
  return [...held, ...held.map((m) => lying(m, `${m.id}/dropped`)), { id: BALL_LATCH, lods: [latch()] }];
}

/** The latch ring's mesh id. */
export const BALL_LATCH = "core:soul_ball/latch";
