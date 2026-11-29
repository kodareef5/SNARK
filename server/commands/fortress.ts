// A fortress to fly at: a stone base far larger than one a tribe builds by hand, with outer walls many storeys high, a
// keep of rooms in its middle, and turrets round it and on the keep, for testing how a giant base draws as it comes
// near. An admin's command; the pieces are ordinary built pieces, saved with the world and destroyed as any are.

import type { StructureDef } from "../../shared/content/defs.ts";
import { STRUCT_UNITS } from "../../shared/coords.ts";
import { keyAt } from "../../shared/world/lattice/frames.ts";
import { startBase } from "../../shared/world/lattice/place.ts";
import { parseNumber } from "../../shared/console.ts";
import type { ConsoleCommand } from "../console.ts";
import type { Host } from "../host.ts";

/** The fortress's tribe: no survivor's, so its turrets take any survivor as a stranger. */
export const FORTRESS_TRIBE = 999_003;
/** A lattice cell is 3 m; a storey is 4 levels. */
const CELL = 3;
const STOREY_LEVELS = 4;
/** The most storeys a wall may stand: the lattice's levels run to 255. */
export const FORTRESS_STOREYS_MOST = 60;

/** What `fortress` laid: pieces and turrets set down, and pieces that found no room. */
export interface Fortress {
  pieces: number;
  turrets: number;
  refused: number;
  /** Its middle and how tall its walls stand, metres. */
  x: number;
  z: number;
  top: number;
}

/**
 * Lays a fortress centred on (cx, cz): `side` foundations a side, outer walls `storeys` storeys high with one door, a
 * keep of rooms a third of the side across and up to eight storeys, and `turrets` auto turrets round the walls and on
 * the keep's roof, of FORTRESS_TRIBE. The foundations stand at the highest ground under them.
 */
export function layFortress(host: Host, cx: number, cz: number, side: number, storeys: number, turrets: number): Fortress {
  const world = host.world, reg = world.reg, forms = reg.forms;
  const id = (name: string): number => reg.index.get(`core:${name}_stone`)!;
  const [F, W, C, DF, D] = [id("foundation"), id("wall"), id("ceiling"), id("doorframe"), id("door")];
  const turret = reg.index.get("core:turret_auto")!;
  const hp = (kind: number): number => (reg.defs[kind] as StructureDef).hp ?? 1000;
  const half = (side * CELL) / 2, x0 = cx - half, z0 = cz - half;
  let y0 = -Infinity;
  for (let i = 0; i <= side; i++) for (let j = 0; j <= side; j++) y0 = Math.max(y0, world.hf.heightAt(x0 + i * CELL, z0 + j * CELL));
  const at = new Int32Array(4), key = { fr: 0, k0: 0, k1: 0 };
  const out: Fortress = { pieces: 0, turrets: 0, refused: 0, x: cx, z: cz, top: 0 };
  let fr = 0;
  /** A piece whose slot's middle is (i, j) half-cells from the corner at level `lvl`, its own +X along `own`. */
  const put = (kind: number, i: number, j: number, lvl: number, own: number, y: number): void => {
    at[0] = i;
    at[1] = at[2] = 0;
    at[3] = j;
    if (!keyAt(forms, kind, at, 0, lvl, own, key)) return void out.refused++;
    const ref = fr === 0
      ? startBase(world.structs, kind, { x: Math.round((x0 + i * 1.5) * STRUCT_UNITS), y: Math.round(y * STRUCT_UNITS), z: Math.round((z0 + j * 1.5) * STRUCT_UNITS), yaw: own === 0 ? 0 : 16384 }, FORTRESS_TRIBE, hp(kind))
      : world.structs.place(kind, fr, key.k0, key.k1, FORTRESS_TRIBE, hp(kind));
    if (ref < 0) return void out.refused++;
    if (fr === 0) fr = world.structs.frameAt(ref);
    out.pieces++;
  };
  for (let i = 0; i < side; i++) for (let j = 0; j < side; j++) put(F, 2 * i + 1, 2 * j + 1, 0, 0, y0 + reg.halfY[F]!);
  if (fr === 0) return out;
  const floor = (s: number): number => y0 + 2 * reg.halfY[F]! + s * CELL;
  // The outer walls, one door in the south side at the bottom.
  for (let s = 0; s < storeys; s++) {
    const y = floor(s) + reg.halfY[W]!;
    for (let c = 0; c < side; c++) {
      const door = s === 0 && c === side >> 1;
      put(door ? DF : W, 2 * c + 1, 0, STOREY_LEVELS * s, 0, y);
      if (door) put(D, 2 * c + 1, 0, 0, 0, floor(0) + reg.halfY[D]!);
      put(W, 2 * c + 1, 2 * side, STOREY_LEVELS * s, 0, y);
      put(W, 0, 2 * c + 1, STOREY_LEVELS * s, 9, y);
      put(W, 2 * side, 2 * c + 1, STOREY_LEVELS * s, 9, y);
    }
  }
  // The keep: rooms of three cells, a ceiling over every cell of every storey.
  const k0 = Math.floor(side / 3), k1 = side - k0, keepStoreys = Math.min(8, storeys);
  for (let s = 0; s < keepStoreys; s++) {
    const y = floor(s) + reg.halfY[W]!;
    for (let line = k0; line <= k1; line++) {
      if (line !== k0 && line !== k1 && (line - k0) % 3 !== 0) continue;
      for (let c = k0; c < k1; c++) {
        put(W, 2 * c + 1, 2 * line, STOREY_LEVELS * s, 0, y);
        put(W, 2 * line, 2 * c + 1, STOREY_LEVELS * s, 9, y);
      }
    }
    for (let i = k0; i < k1; i++) for (let j = k0; j < k1; j++) put(C, 2 * i + 1, 2 * j + 1, STOREY_LEVELS * s + STOREY_LEVELS, 0, floor(s) + CELL - reg.halfY[C]!);
  }
  out.top = floor(storeys) - y0;
  // Turrets: three in four round the walls, the rest on the keep's roof.
  const roof = floor(keepStoreys), outside = Math.ceil(turrets * 0.75);
  const stand = (x: number, y: number, z: number): void => {
    const ref = world.structs.add(turret, x, y + reg.halfY[turret]!, z, 0, FORTRESS_TRIBE, hp(turret));
    if (ref < 0) return void out.refused++;
    host.fixtures.ensure(ref);
    host.devices.placed(0, ref);
    out.turrets++;
  };
  for (let t = 0; t < outside; t++) {
    const a = (t / outside) * Math.PI * 2, r = half * Math.SQRT2 + 8;
    const x = cx + Math.sin(a) * r, z = cz + Math.cos(a) * r;
    stand(x, world.hf.heightAt(x, z), z);
  }
  const onRoof = turrets - outside, span = (k1 - k0) * CELL;
  for (let t = 0; t < onRoof; t++) {
    const a = (t / Math.max(1, onRoof)) * Math.PI * 2;
    stand(x0 + ((k0 + k1) / 2) * CELL + Math.sin(a) * span * 0.35, roof, z0 + ((k0 + k1) / 2) * CELL + Math.cos(a) * span * 0.35);
  }
  return out;
}

/** Sets a box of `kind` on the floor of every closed room of the base nearest (x, z) within 300 m. Returns how many, and the rooms. */
export function furnish(host: Host, x: number, z: number, kind: number): { boxes: number; rooms: number } {
  const reg = host.world.reg;
  let best = null as ReturnType<Host["baseRooms"]["of"]> | null, far = 300;
  for (const b of host.baseRooms.all()) {
    const f = b.frame, d = Math.hypot(f.ox / STRUCT_UNITS - x, f.oz / STRUCT_UNITS - z);
    if (d < far && b.rooms > 0) [best, far] = [b, d];
  }
  if (!best) return { boxes: 0, rooms: 0 };
  let boxes = 0;
  for (const spot of best.roomFloors()) {
    const ref = host.world.structs.add(kind, spot.x, spot.y + reg.halfY[kind]! + 0.01, spot.z, 0, best.frame.team, (reg.defs[kind] as StructureDef).hp ?? 100);
    if (ref < 0) continue;
    host.fixtures.ensure(ref);
    boxes++;
  }
  return { boxes, rooms: best.rooms };
}

export const furnishCommand: ConsoleCommand = {
  name: "furnish",
  usage: "[structure]",
  examples: ["furnish", "furnish storage_box"],
  help: "Set a storage box (or the structure named) on the floor of every closed room of the base nearest you, to test what a stranger is sent of it.",
  admin: true,
  run(ctx, args) {
    const c = ctx.client;
    if (!c) return "this needs a body";
    const kind = ctx.host.world.reg.index.get(`core:${args[0] ?? "storage_box"}`) ?? ctx.host.world.reg.index.get(args[0] ?? "");
    if (kind === undefined) return `no structure ${args[0]}`;
    const f = furnish(ctx.host, c.body.x, c.body.z, kind);
    return f.rooms === 0 ? "no base with closed rooms within 300 m" : `set ${f.boxes} in ${f.rooms} closed rooms`;
  },
};

export const sightCommand: ConsoleCommand = {
  name: "sight",
  usage: "stranger | all",
  examples: ["sight stranger", "sight all"],
  help: "As an admin, be sent other tribes' bases as a stranger is (only what you can see into), or everything again.",
  admin: true,
  run(ctx, args) {
    const c = ctx.client;
    if (!c) return "this needs a session";
    if (args[0] !== "stranger" && args[0] !== "all") {
      const s = ctx.host.sight.stats;
      return `you are sent ${c.strangerSight ? "what a stranger sees" : "everything"}; withheld ${s.withheld} rows, revealed ${s.revealed}, bodies hidden ${s.hiddenBodies}, sight asked ${s.asked} times`;
    }
    c.strangerSight = args[0] === "stranger";
    // What it holds was sent it as it was: it takes every chunk again, as it may be sent it now.
    ctx.host.game.replication.refillAll(c);
    return c.strangerSight ? "sent bases as a stranger is; your chunks are sent again" : "sent everything";
  },
};

export const fortressCommand: ConsoleCommand = {
  name: "fortress",
  usage: "[at <x> <z>] [side] [storeys] [turrets]",
  examples: ["fortress", "fortress 60 40 48", "fortress at 900 900 80 50 64"],
  help: "Build a giant stone base to test how one draws: side foundations a side (default 50), outer walls storeys high (default 30), a keep of rooms and auto turrets round it (default 48). Centred where you stand, or at x z.",
  admin: true,
  run(ctx, args) {
    const c = ctx.client;
    let x = c?.body.x ?? NaN, z = c?.body.z ?? NaN, rest = args;
    if (args[0] === "at") {
      x = parseNumber(args[1] ?? "");
      z = parseNumber(args[2] ?? "");
      rest = args.slice(3);
    }
    if (!Number.isFinite(x) || !Number.isFinite(z)) return "stand somewhere, or give: fortress at <x> <z>";
    const [side = 50, storeys = 30, turrets = 48] = rest.map((a) => parseNumber(a));
    if (![side, storeys, turrets].every((n) => Number.isInteger(n) && n >= 0)) return "side, storeys and turrets are whole numbers";
    if (side < 6 || side > 120) return "side is 6 to 120 foundations";
    if (storeys < 1 || storeys > FORTRESS_STOREYS_MOST) return `storeys is 1 to ${FORTRESS_STOREYS_MOST}`;
    const w = ctx.host.world;
    const half = (side * CELL) / 2;
    if (x - half < 0 || z - half < 0 || x + half > w.hf.sizeX || z + half > w.hf.sizeZ) return "it would stand off the map there";
    const f = layFortress(ctx.host, x, z, side, storeys, turrets);
    if (f.pieces === 0) return "no room for it there";
    return `built a fortress at ${Math.round(f.x)} ${Math.round(f.z)}: ${f.pieces} pieces, walls ${Math.round(f.top)} m high, ${f.turrets} turrets${f.refused ? `; ${f.refused} found no room` : ""}`;
  },
};
