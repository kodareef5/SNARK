// A base set down by slot on a store, for tests of its rooms and of who sees into them: pieces by (i, j) half-cells
// from its corner (at (100, 100) unless given), a level and a way, and rooms of cells with each side's pieces named.
import { expect } from "bun:test";
import { STRUCT_UNITS } from "../../shared/coords.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { BaseRegions } from "../../shared/world/lattice/regions.ts";
import { keyAt } from "../../shared/world/lattice/frames.ts";
import { startBase } from "../../shared/world/lattice/place.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { coreRegistry } from "./world.ts";

const reg = coreRegistry();
const K = (name: string): number => reg.index.get(`core:${name}`)!;

/** The key of a piece named `name` at (i, j) half-cells, level `lvl`, its own +X along `own`. */
export function keyOf(name: string, i: number, j: number, lvl: number, own: number): [number, number] {
  const key = { fr: 0, k0: 0, k1: 0 };
  if (!keyAt(reg.forms!, K(name), Int32Array.from([i, 0, 0, j]), 0, lvl, own, key)) throw new Error(`no slot for ${name}`);
  return [key.k0, key.k1];
}

/** A store and one base on it at (100, 0, 100), pieces set by slot: (i, j) half-cells from its corner, a level and a way. */
export function house(structs: StructureStore = new StructureStore({ chunksX: 8, chunksZ: 8 }, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts), ground = 0, ox = 100, oz = 100, team = 7) {
  const at = new Int32Array(4), key = { fr: 0, k0: 0, k1: 0 };
  let fr = 0;
  const put = (name: string, i: number, j: number, lvl: number, own: number): number => {
    const kind = K(name);
    at.set([i, 0, 0, j]);
    if (!keyAt(reg.forms!, kind, at, 0, lvl, own, key)) throw new Error(`no slot for ${name}`);
    const ref = fr === 0
      ? startBase(structs, kind, { x: Math.round((ox + i * 1.5) * STRUCT_UNITS), y: Math.round((ground + reg.halfY[kind]!) * STRUCT_UNITS), z: Math.round((oz + j * 1.5) * STRUCT_UNITS), yaw: own === 0 ? 0 : 16384 }, team, 1000)
      : structs.place(kind, fr, key.k0, key.k1, team, 1000);
    if (ref < 0) throw new Error(`${name} does not go at ${i} ${j} ${lvl}`);
    if (fr === 0) fr = structs.frameAt(ref);
    return ref;
  };
  /** A room of n by n cells from cell (i, j): floor, walls a storey high named side by side (south, north, west, east), a ceiling. */
  const room = (i0: number, j0: number, n: number, sides: Partial<Record<"s" | "n" | "w" | "e", (c: number) => string | null>> = {}): void => {
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) put("foundation_stone", 2 * (i0 + i) + 1, 2 * (j0 + j) + 1, 0, 0);
    for (let c = 0; c < n; c++) {
      for (const [side, i, j, own] of [["s", 2 * (i0 + c) + 1, 2 * j0, 0], ["n", 2 * (i0 + c) + 1, 2 * (j0 + n), 0], ["w", 2 * i0, 2 * (j0 + c) + 1, 9], ["e", 2 * (i0 + n), 2 * (j0 + c) + 1, 9]] as const) {
        const name = sides[side]?.(c) ?? "wall_stone";
        if (name !== "-") put(name, i, j, 0, own);
      }
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) put("ceiling_stone", 2 * (i0 + i) + 1, 2 * (j0 + j) + 1, 4, 0);
  };
  const regions = (): BaseRegions => {
    const r = new BaseRegions(structs.frames.get(fr)!, reg as Required<Registry>);
    r.sync(structs);
    expect(r.step()).toBe(true);
    return r;
  };
  const refOf = (name: string, i: number, j: number, lvl: number, own: number): number => structs.refAt(fr, ...keyOf(name, i, j, lvl, own));
  return { structs, put, room, regions, at: refOf, frame: () => fr };
}

