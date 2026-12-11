// Measures how high each tree is one clean trunk, and how high its model reaches: the `stem` and the `tall` of its
// variant in content/core.ts. `bun tools/trees/stems.ts` prints one line a variant, with what the content holds. A
// banyan's stem is kept at 0 there.

import { CORE_CONTENT } from "../../content/core.ts";
import type { ShapeBox } from "../../shared/content/defs.ts";
import { CUT_LOW } from "../../shared/world/nodes.ts";
import { capsOf, planeAxes, weld, type Plane } from "./cut.ts";
import { levelOf, meshOf, partsOf } from "./trees.ts";

/** Metres between the level planes tried, and how far a box's footprint is grown to hold its trunk's bark. */
const STEP = 0.1;
const GROWN = 0.3;
/** A stem under this many metres leaves a blade no room: the variant is not cut. */
export const LEAST_STEM = 1.5;

export interface Stem {
  /** The greatest height all the wood under which, from CUT_LOW, is trunk. 0 where the wood at CUT_LOW is not. */
  stem: number;
  /** The top of the boxes, and what stopped the scan short of it: a loop of wood outside them, or no wood. */
  top: number;
  stopped: "" | "wood outside the boxes" | "no wood";
}

/** How high a tree's model is one clean trunk, by its finest level and its boxes at its modelled size. */
export function stemOf(mesh: string, boxes: readonly ShapeBox[]): Stem {
  const source = meshOf(mesh), lod = levelOf(source, 0), welded = weld(lod.positions);
  const wood = partsOf(source).flatMap((p, k) => (p === "wood" ? [k] : []));
  const top = Math.max(...boxes.map((b) => b.at[1] + b.half[1]));
  const why = (h: number): Stem["stopped"] => {
    const plane: Plane = { nx: 0, ny: 1, nz: 0, d: h }, { e1, e2 } = planeAxes(plane);
    const here = boxes.filter((b) => Math.abs(h - b.at[1]) <= b.half[1] + 1e-6);
    const caps = capsOf(lod, welded, plane, wood).caps;
    if (caps.length === 0) return "no wood";
    for (const { loop } of caps) {
      for (let i = 0; i < loop.flat.length; i += 2) {
        const u = loop.flat[i]!, v = loop.flat[i + 1]!, x = u * e1[0] + v * e2[0], z = u * e1[2] + v * e2[2];
        if (!here.some((b) => Math.abs(x - b.at[0]) <= b.half[0] + GROWN && Math.abs(z - b.at[2]) <= b.half[2] + GROWN)) return "wood outside the boxes";
      }
    }
    return "";
  };
  let stem = 0;
  for (let k = 0; ; k++) {
    // The last plane tried is the top of the boxes itself.
    const h = Math.min(top, Math.round((CUT_LOW + k * STEP) * 100) / 100);
    const stopped = top < CUT_LOW ? "no wood" : why(h);
    if (stopped !== "") return { stem, top, stopped };
    stem = h;
    if (h >= top) return { stem, top, stopped: "" };
  }
}

/** How high a tree's model reaches, by its finest level at its modelled size. */
export function tallOf(mesh: string): number {
  const positions = levelOf(meshOf(mesh), 0).positions;
  let top = 0;
  for (let i = 1; i < positions.length; i += 3) top = Math.max(top, positions[i]!);
  return top;
}

if (import.meta.main) {
  for (const d of CORE_CONTENT) {
    if (d.type !== "node" || d.material !== "wood") continue;
    for (const v of d.variants ?? []) {
      const s = stemOf(v.mesh, v.boxes ?? [{ at: [0, d.half[1], 0], half: d.half }]);
      const said = s.stem < LEAST_STEM ? `0 (measured ${s.stem.toFixed(2)}, under ${LEAST_STEM})` : s.stem.toFixed(2);
      const held = v.stem === undefined ? "content has none" : `content has ${v.stem}`;
      console.log(`${v.mesh.padEnd(16)} stem ${said}, boxes to ${s.top.toFixed(2)}${s.stopped === "" ? "" : `, ${s.stopped} above`}; ${held}; tall ${tallOf(v.mesh).toFixed(1)}, content has ${v.tall ?? "none"}`);
    }
  }
}
