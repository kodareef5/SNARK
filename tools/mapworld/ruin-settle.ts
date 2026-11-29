// What the passes after the layouts leave with nothing under it. The clearance and the openings (ruin-clearance.ts,
// ruin-openings.ts) take a building's pieces one at a time and keep what they judge held on the plan, so a roof, a panel
// or a monitor that stood on what they took can be left hanging. The near flood (floating.ts) from the building's floor
// finds it, and it goes; what the layout itself left so (a sign, a cornice block) stays, as it was laid.

import { pieceMiddle, RUIN_SHAPES, type RuinShape } from "../../content/ruins.ts";
import type { Registry } from "../../shared/content/registry.ts";
import { unreached, type FloodPiece } from "./floating.ts";
import type { RuinRecord } from "./ruins.ts";
import type { StaticPiece } from "./statics.ts";

const shapes = new WeakMap<Registry, Map<string, number>>();
const SHAPE = /^core:zruin_([a-z0-9]+)_/;
const STAIRS = /^core:zruin_(flight|landing|step)_/;
/** Metres from a stair's middle, along its tile and across it, that its flights and landings lie within (ruin-openings.ts). */
const TILE = 4.2;

/** A piece's kind in `reg`, or a kind of its shape where the map made its finish; -1 for none of the kit. */
function kindOf(reg: Registry, kind: string): number {
  const own = reg.index.get(kind);
  if (own !== undefined) return own;
  let of = shapes.get(reg);
  if (!of) {
    const made = new Map<string, number>();
    reg.ids.forEach((id, k) => { const shape = SHAPE.exec(id)?.[1]; if (shape && !made.has(shape)) made.set(shape, k); });
    shapes.set(reg, (of = made));
  }
  return of.get(SHAPE.exec(kind)?.[1] ?? "") ?? -1;
}

/** The pieces of each run of `pieces` that the near flood from the run's floor at `y` never reaches. */
export function floating(reg: Registry, pieces: readonly StaticPiece[], records: readonly Pick<RuinRecord, "firstPiece" | "blocks" | "y">[]): Set<StaticPiece> {
  const out = new Set<StaticPiece>();
  for (const r of records) {
    const list: FloodPiece[] = [], of: StaticPiece[] = [];
    for (let i = r.firstPiece; i < r.firstPiece + r.blocks; i++) {
      const p = pieces[i]!, kind = kindOf(reg, p.kind);
      if (kind < 0) continue;
      const a = (p.yaw * Math.PI) / 180;
      list.push({ kind, x: p.x, y: p.y, z: p.z, cos: Math.cos(a), sin: Math.sin(a), ground: r.y });
      of.push(p);
    }
    for (const i of unreached(reg, list, r.y, false, true)) out.add(of[i]!);
  }
  return out;
}

/** Whether `point` stands on `p`'s top: within 0.35 m of it and 0.2 m of its box on the plan, as ruin-openings.ts asks. */
function standsOn(point: { x: number; y: number; z: number }, p: StaticPiece): boolean {
  const shape = p.kind.split("_")[1] as RuinShape, dims = RUIN_SHAPES[shape];
  if (!dims || Math.abs(pieceMiddle(shape, p.y) + dims[1] / 2 - point.y) > 0.35) return false;
  const a = (p.yaw * Math.PI) / 180, dx = point.x - p.x, dz = point.z - p.z;
  return Math.abs(dx * Math.cos(a) - dz * Math.sin(a)) <= dims[0] / 2 + 0.2 && Math.abs(dx * Math.sin(a) + dz * Math.cos(a)) <= dims[2] / 2 + 0.2;
}

/**
 * Takes away the pieces of `records` that float now and did not in `before`, each record keeping its run of `pieces`,
 * and with them the rooms and ways out laid over them and the stairs they were of. How many of each kind went.
 */
export function settle(reg: Registry, pieces: StaticPiece[], records: RuinRecord[], before: ReadonlySet<StaticPiece>): Record<string, number> {
  const gone = new Set([...floating(reg, pieces, records)].filter((p) => !before.has(p)));
  const tally: Record<string, number> = {};
  if (gone.size === 0) return tally;
  for (const p of gone) tally[p.kind] = (tally[p.kind] ?? 0) + 1;
  for (const r of records) {
    const lost: StaticPiece[] = [];
    for (let i = r.firstPiece; i < r.firstPiece + r.blocks; i++) if (gone.has(pieces[i]!)) lost.push(pieces[i]!);
    if (lost.length === 0) continue;
    const kept = (route: { points: readonly { x: number; y: number; z: number }[] }): boolean => !route.points.some((q) => lost.some((p) => standsOn(q, p)));
    r.rooms = r.rooms.filter(kept);
    r.escapes = r.escapes.filter(kept);
    // A stair that lost a flight or a landing in its tile is no way up.
    const stairs = lost.filter((p) => STAIRS.test(p.kind));
    r.routes = r.routes.filter((route) => !stairs.some((p) => {
      const a = (route.yaw * Math.PI) / 180, dx = p.x - route.x, dz = p.z - route.z;
      return Math.abs(dx * Math.cos(a) - dz * Math.sin(a)) <= TILE && Math.abs(dx * Math.sin(a) + dz * Math.cos(a)) <= TILE;
    }));
  }
  // The records' runs are in the order of the pieces, as the clearance leaves them; what lies between runs stays.
  const kept: StaticPiece[] = [];
  let i = 0;
  for (const r of records) {
    for (; i < r.firstPiece; i++) kept.push(pieces[i]!);
    const end = r.firstPiece + r.blocks;
    r.firstPiece = kept.length;
    for (; i < end; i++) if (!gone.has(pieces[i]!)) kept.push(pieces[i]!);
    r.blocks = kept.length - r.firstPiece;
  }
  for (; i < pieces.length; i++) kept.push(pieces[i]!);
  pieces.length = 0;
  for (const p of kept) pieces.push(p);
  return tally;
}
