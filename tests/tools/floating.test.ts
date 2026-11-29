import { expect, test } from "bun:test";
import { flatWorld } from "../fixtures/world.ts";
import { across, farLeft, openBands, unreached, type FloodPiece } from "../../tools/mapworld/floating.ts";

const reg = flatWorld().reg;
const kind = (shape: string): number => {
  const k = reg.index.get(`core:zruin_${shape}_concrete`);
  if (k === undefined) throw new Error(`no kind ${shape}`);
  return k;
};
/** A piece at (x, y, z) turned `deg` degrees, on ground at 0. */
const at = (shape: string, x: number, y: number, z: number, deg = 0): FloodPiece => ({ kind: kind(shape), x, y, z, cos: Math.cos((deg * Math.PI) / 180), sin: Math.sin((deg * Math.PI) / 180), ground: 0 });

/** One 8 m bay's walls, its four sides from y0 for `storeys` storeys, and a floor plate on each storey's top. */
function bay(storeys: number, y0 = 0): FloodPiece[] {
  const out: FloodPiece[] = [];
  for (let s = 0; s < storeys; s++) {
    const h = y0 + s * 4;
    out.push(at("wall8", 0, h + 1.4, -4), at("wall8", 0, h + 1.4, 4), at("wall8", -4, h + 1.4, 0, 90), at("wall8", 4, h + 1.4, 0, 90));
    out.push(at("pier4", -4, h + 2, -4), at("pier4", 4, h + 2, -4), at("pier4", -4, h + 2, 4), at("pier4", 4, h + 2, 4));
    out.push(at("floor8", 0, h + 4 - 0.2, 0));
  }
  return out;
}

test("a floor on walls that stand on the ground is reached near and far", () => {
  const pieces = bay(3);
  expect(unreached(reg, pieces, 0, false)).toEqual([]);
  expect(unreached(reg, pieces, 0, true)).toEqual([]);
});

test("a roof left over a bay with no walls under it floats near and far", () => {
  const pieces = [...bay(2), at("floor8", 0, 16 - 0.2, 0)];
  expect(unreached(reg, pieces, 0, false)).toEqual([pieces.length - 1]);
  expect(unreached(reg, pieces, 0, true)).toEqual([pieces.length - 1]);
});

test("a shell on fins over an open storey stands far; its beams and sills go", () => {
  // Two storeys walked, then a storey open but for a sill, a beam and fins, then a 16 m shell and its roof.
  const pieces = bay(2);
  const h = 8;
  for (const [x, z, deg] of [[0, -4, 0], [0, 4, 0], [-4, 0, 90], [4, 0, 90]] as const) {
    pieces.push(at("sill8", x, h + 0.45, z, deg), at("beam8", x, h + 3.7, z, deg), at("fin4", x + (deg ? 0 : 3.6), h + 2, z + (deg ? 3.6 : 0), deg));
    pieces.push(at("zshaft8", x, h + 4 + 8, z, deg));
  }
  pieces.push(at("floor8", 0, h + 4 + 16 - 0.2, 0));
  for (const thin of ["beam8", "sill8", "fin4"]) expect(across(reg, kind(thin))).toBeLessThan(1.3);
  expect(unreached(reg, pieces, 0, false)).toEqual([]);
  expect(unreached(reg, pieces, 0, true)).toEqual([]);
  // Far, the fins the shell stands on are kept, and every beam and sill is left out.
  const left = farLeft(reg, pieces);
  const of = (shape: string): number[] => pieces.flatMap((p, i) => (p.kind === kind(shape) ? [left[i]!] : []));
  expect([of("fin4"), of("beam8"), of("sill8")]).toEqual([[0, 0, 0, 0], [1, 1, 1, 1], [1, 1, 1, 1]]);
});

test("pieces standing on the ground seed the flood however low the base", () => {
  // A floor at 8 m on piers from the ground, its base given as 0: held near, and far, where the piers hold it up.
  const pieces = [at("pier8", -4, 4, -4), at("pier8", 4, 4, -4), at("pier8", -4, 4, 4), at("pier8", 4, 4, 4), at("floor8", 0, 8 - 0.2, 0)];
  expect(unreached(reg, pieces, 0, false)).toEqual([]);
  expect(unreached(reg, pieces, 0, true)).toEqual([]);
  // Lifted a metre off them, it stands on nothing far, though near its box comes within the 1.3 m a far box may span.
  const lifted = [...pieces.slice(0, 4), at("floor8", 0, 9 - 0.2, 0)];
  expect(unreached(reg, lifted, 0, true)).toEqual([4]);
});

const square = { x: 0, z: 0, c: 1, s: 0, cols: 1, rows: 1, bay: 8, base: 0 };
const sides = [[0, -4, 0], [0, 4, 0], [-4, 0, 90], [4, 0, 90]] as const;

/** Two walked storeys, a third open but for a sill, a beam and fins, or closed by panels, then a 16 m shell and its roof. */
function lookout(closed: boolean): FloodPiece[] {
  const pieces = bay(2);
  for (const [x, z, deg] of sides) {
    if (closed) pieces.push(at("zpanel8", x, 8 + 2, z, deg));
    else pieces.push(at("sill8", x, 8.45, z, deg), at("beam8", x, 11.7, z, deg), at("fin4", x + (deg ? 0 : 3.6), 10, z + (deg ? 3.6 : 0), deg));
    pieces.push(at("zshaft8", x, 12 + 8, z, deg));
  }
  pieces.push(at("floor8", 0, 28 - 0.2, 0));
  return pieces;
}

test("an open storey under a shell is a band all round, near and far", () => {
  for (const far of [false, true]) expect(openBands(reg, lookout(false), square, far)).toEqual([{ level: 2, outer: 4, open: 4 }]);
});

test("a storey closed by panels under a shell is no band", () => {
  expect(openBands(reg, lookout(true), square, false)).toEqual([]);
  expect(openBands(reg, lookout(true), square, true)).toEqual([]);
});

test("one open bay of a storey is a window; most of its bays open are a band", () => {
  // Three tiles in a row, three storeys walled all round under one roof: eight edges a storey.
  const frame = { ...square, cols: 3 };
  const walls = (open: (u: number, z: number, storey: number) => boolean): FloodPiece[] => {
    const out: FloodPiece[] = [];
    for (let storey = 0; storey < 3; storey++) {
      for (const u of [-8, 0, 8]) for (const z of [-4, 4]) if (!open(u, z, storey)) out.push(at("zpanel8", u, storey * 4 + 2, z));
      for (const u of [-12, 12]) out.push(at("zpanel8", u, storey * 4 + 2, 0, 90));
    }
    for (const u of [-8, 0, 8]) out.push(at("floor8", u, 12 - 0.2, 0));
    return out;
  };
  expect(openBands(reg, walls((u, z, storey) => storey === 1 && u === 0 && z === -4), frame, false)).toEqual([]);
  expect(openBands(reg, walls((_u, _z, storey) => storey === 1), frame, false)).toEqual([{ level: 1, outer: 8, open: 6 }]);
});
