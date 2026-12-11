// Measures the core of each tree a blade may cut: the radius of the disc of solid wood round its column's line
// (client/core/render/fell-cut.ts fellColumn), at each height from the lowest cut to its stem. Inside its core a cut's
// face is drawn at the plane's depth, which hides the limbs' roots that stand inside the trunk (FELL_CORES).
//
//   bun tools/trees/cores.ts        prints, per tree, its loops and the disc at each height, and the least of them

import { CORE_CONTENT } from "../../content/core.ts";
import { COLUMN_FLOATS, fellColumn } from "../../client/core/render/fell-cut.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { CUT_LOW, SIZE_UNITS, nodeForms } from "../../shared/world/nodes.ts";
import { inLoop, loopsOf, planeAxes, rimsOf, weld, type Loop } from "./cut.ts";
import { levelOf, meshOf, partsOf, theTrees } from "./trees.ts";

/** Metres between the heights measured, and between the rings tried; points tried round a ring. */
const STEP = 0.25, RING = 0.02, ROUND = 48;

/** The widest disc about (u, v) of the plane's axes whose every ring lies in some closed loop that holds wood. */
function disc(loops: readonly Loop[], u: number, v: number): number {
  const wood = loops.filter((l) => l.closed && l.area > 1e-7);
  const held = (a: number, b: number): boolean => wood.some((l) => inLoop(l.flat, a, b));
  if (!held(u, v)) return 0;
  for (let r = RING; r < 4; r += RING) {
    for (let k = 0; k < ROUND; k++) if (!held(u + r * Math.cos((k / ROUND) * 2 * Math.PI), v + r * Math.sin((k / ROUND) * 2 * Math.PI))) return r - RING;
  }
  return 4;
}

const forms = nodeForms(compileContent(CORE_CONTENT).registry!);
for (const id of theTrees().standing) {
  const column = new Float32Array(COLUMN_FLOATS);
  let stem = 0;
  for (let f = 1; f < forms.count && stem === 0; f++) {
    if (forms.mesh[f] !== id || forms.cutSteps[f] === 0) continue;
    const scale = forms.size[f]! / SIZE_UNITS;
    fellColumn(forms.parts.box, forms.parts.start[f]! * 6, forms.parts.start[f + 1]! * 6, scale, forms.stem[f]!, column, 0);
    stem = forms.stem[f]! / scale;
  }
  if (stem === 0) continue;
  const mesh = meshOf(id), lod = levelOf(mesh, 0), welded = weld(lod.positions), wood = partsOf(mesh).flatMap((p, k) => (p === "wood" ? [k] : []));
  const rows: string[] = [];
  let least = Infinity, inner = 0;
  for (let h = CUT_LOW; h <= stem + 1e-6; h += STEP) {
    const plane = { nx: 0, ny: 1, nz: 0, d: h }, { e1, e2 } = planeAxes(plane);
    const loops = rimsOf(lod, welded, plane, wood).flatMap((rim) => loopsOf(rim, plane)), closed = loops.filter((l) => l.closed && l.area > 1e-7);
    const x = column[0]! + column[2]! * h, z = column[1]! + column[3]! * h;
    const r = disc(loops, x * e1[0] + z * e1[2], x * e2[0] + z * e2[2]);
    // Loops that lie in the disc with the line outside them are walls inside the trunk.
    const within = closed.filter((l) => Math.hypot(l.centre[0] - (x * e1[0] + z * e1[2]), l.centre[1] - (x * e2[0] + z * e2[2])) < r).length;
    least = Math.min(least, r);
    inner = Math.max(inner, within);
    rows.push(`${h.toFixed(2)} m: ${closed.length} loops, ${within} in a disc of ${r.toFixed(2)} m`);
  }
  console.log(`${id}: stem ${stem.toFixed(2)} m, least disc ${least.toFixed(2)} m, most loops in it ${inner}`);
  for (const row of rows) console.log(`  ${row}`);
}
