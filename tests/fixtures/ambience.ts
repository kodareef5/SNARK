// A small city for the ambience (client/core/sound/ambience.ts): flat ground 1 km across with the sea along its east
// edge, one street of each kind along a line of its own, buildings and the map's pieces beside them, trees where a park
// and a wood are, and the ambience's sounds made of chirps for a Sounds that hears them.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AmbienceMap, BuildingVisit, PieceVisit } from "../../client/core/sound/ambience.ts";
import type { Manifest } from "../../shared/pack/manifest.ts";
import { ambienceCues, type AmbienceRules } from "../../shared/sound/ambience.ts";
import { KEYS, candidates } from "../../shared/sound/cues.ts";
import { Heightfield } from "../../shared/world/heightfield.ts";
import { StreetSectors, kindsByte, type Stretch, type StreetSide } from "../../shared/world/streets.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { buildSounds, findSheets, writeWav } from "../../tools/pack/sound.ts";
import { chirp } from "./sounds.ts";

/** The ambience's rules as the build carries them. */
export const ambienceRules = (): AmbienceRules => JSON.parse(readFileSync(join(SOURCE, "core/world/sound/ambience.json"), "utf8")) as AmbienceRules;

/** Content ids by kind for the map's pieces, where no registry is made. */
export const PIECE_IDS = ["", "core:zzstreet_signal", "core:zzstreet_billboard", "core:zzstreet_billboard_bare", "core:zzstreet_lamp_lit", "core:zzstreet_lamp", "core:zzstreet_roof_ac", "core:zzstreet_roof_rtu"];

export interface FixtureBuilding { id: number; x: number; z: number; width: number; depth: number; storeys: number; kind: string; district: string }
export interface FixturePiece { kind: number; x: number; y: number; z: number }

/** Where each place of the city is, as (x, z), the ear 1.6 m over the ground there. */
export const PLACES = {
  downtown: [325, 93], alley: [300, 200], residential: [300, 296], industrial: [300, 400], highway: [300, 500],
  towers: [300, 158], park: [700, 320], waterfront: [878, 700], wild: [300, 800], wood: [200, 900], beach: [878, 300], sea: [990, 700],
} as const;

const side = (kerb: number, verge: number, vergeKind: number, walk: number, walkKind: number, kerbKind = 0): StreetSide => ({ kerb, verge, walk, kinds: kindsByte(vergeKind, walkKind, kerbKind) });
const along = (type: number, z: number, s: StreetSide, x0 = 60, x1 = 820): Stretch => ({ type, flags: 0, seed: type * 101, sides: [s, s], xz: Float64Array.of(x0, z, x1, z) });

export interface AmbienceCity {
  hf: Heightfield;
  map: AmbienceMap;
  buildings: FixtureBuilding[];
  pieces: FixturePiece[];
  /** Trees within r of (x, z): a park and a wood. */
  trees: (x: number, z: number, r: number) => number;
}

/** The city, its pieces of the kinds `ids` gives their content ids. */
export function ambienceCity(ids: readonly string[] = PIECE_IDS): AmbienceCity {
  const [SIGNAL, BOARD, BARE, LIT, LAMP, AC, RTU] = PIECE_IDS.slice(1).map((id) => ids.indexOf(id));
  const cell = 4, chunks = 16, n = (chunks * 64) / cell + 1;
  const heights = new Uint16Array(n * n).fill(32 * 256);
  const tint = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      // The sea east of x 900, 6 m down; the downtown street and its walks paved.
      if (i * cell >= 900) heights[j * n + i] = 26 * 256;
      else if (j * cell >= 88 && j * cell <= 112) tint[j * n + i] = 1;
    }
  }
  const hf = new Heightfield({ chunksX: chunks, chunksZ: chunks }, cell, -32, 1 / 256, heights, tint);
  hf.seaLevel = -1;
  const streets = new StreetSectors();
  streets.put(0, {
    x0: 0, z0: 0, corners: [],
    stretches: [
      along(2, 100, side(6, 0, 0, 4, 2)),
      along(6, 200, side(3, 0, 0, 0, 0, 1)),
      along(4, 300, side(4, 2, 2, 1.5, 1)),
      along(7, 400, side(5, 3, 5, 0, 0, 1)),
      along(0, 500, side(8, 2, 5, 0, 0, 1)),
      { type: 4, flags: 0, seed: 9, sides: [side(4, 2, 2, 1.5, 1), side(4, 2, 2, 1.5, 1)], xz: Float64Array.of(860, 600, 860, 960) },
      // A short street of houses coming up to downtown, so every kind of fixed place is near one ear.
      { type: 4, flags: 0, seed: 11, sides: [side(4, 2, 2, 1.5, 1), side(4, 2, 2, 1.5, 1)], xz: Float64Array.of(348, 10, 348, 82) },
    ],
  }, 0, 0, 16, 16);
  hf.streets = streets;
  const buildings: FixtureBuilding[] = [];
  let id = 1000;
  // Towers on the downtown street's north side, a pair beside the plaza between it and the alley, houses on the residential street's.
  // Its id is one whose hash gives it a unit on a wall and a sign on its street face.
  buildings.push({ id: 19, x: 325, z: 74, width: 20, depth: 26, storeys: 3, kind: "shop", district: "Downtown" });
  for (let x = 200; x <= 440; x += 60) buildings.push({ id: id++, x, z: 130, width: 40, depth: 30, storeys: 12, kind: x % 120 === 80 ? "retail" : "office", district: "Downtown" });
  for (const x of [270, 330]) buildings.push({ id: id++, x, z: 168, width: 20, depth: 12, storeys: 9, kind: "hotel", district: "Downtown" });
  for (let x = 90; x <= 810; x += 30) buildings.push({ id: id++, x, z: 330, width: 12, depth: 12, storeys: 2, kind: "house", district: "Elm" });
  buildings.push({ id: id++, x: 300, z: 432, width: 40, depth: 30, storeys: 2, kind: "warehouse", district: "Docks" });
  const pieces: FixturePiece[] = [];
  for (const [x, z] of [[150, 93], [317, 95], [335, 91], [450, 107]] as const) pieces.push({ kind: SIGNAL!, x, y: 3, z });
  pieces.push({ kind: BOARD!, x: 321, y: 8, z: 86 }, { kind: BARE!, x: 329, y: 8, z: 86 });
  for (const x of [250, 321, 331]) pieces.push({ kind: LIT!, x, y: 4.5, z: 94 });
  for (const x of [301, 341, 361]) pieces.push({ kind: LAMP!, x, y: 4.5, z: 94 });
  for (const b of buildings.filter((b) => b.storeys >= 3 && b.kind !== "warehouse")) pieces.push({ kind: b.x % 120 === 80 ? RTU! : AC!, x: b.x, y: b.storeys * 4 + 0.5, z: b.z + b.depth / 2 - 1 });
  const map: AmbienceMap = {
    buildings: {
      near(x: number, z: number, r: number, visit: BuildingVisit): void {
        for (const b of buildings) {
          const reach = r + Math.hypot(b.width, b.depth) / 2;
          if (Math.hypot(b.x - x, b.z - z) <= reach) visit.building(b.id, b.x, b.z, 1, 0, b.width, b.depth, 0, b.storeys, b.kind, b.district);
        }
      },
    },
    pieces: {
      near(x: number, z: number, r: number, wanted: Uint8Array, visit: PieceVisit): void {
        for (const p of pieces) if (wanted[p.kind] && Math.hypot(p.x - x, p.z - z) <= r) visit.piece(p.kind, p.x, p.y, p.z);
      },
    },
  };
  const trees = (x: number, z: number): number => (x >= 600 && x <= 800 && z >= 250 && z <= 380 ? 8 : z >= 850 && x < 600 ? 20 : 0);
  return { hf, map, buildings, pieces, trees };
}

/**
 * Every sound the ambience's rules can reach, each a chirp at the range and loop its sheet or the city's brief gives, and
 * the world's grass and ruins beds: the rows and the file a Sounds is made from, with the rules beside them.
 */
export function ambienceSounds(rules: AmbienceRules = ambienceRules()): { manifest: Pick<Manifest, "sounds" | "ambience">; file: Uint8Array } {
  const root = mkdtempSync(join(tmpdir(), "snark-ambience-"));
  try {
    const sheets = new Map(findSheets().map((s) => [s.owner, s.sheet.sounds]));
    const brief = (JSON.parse(readFileSync(join(SOURCE, "core/sfx/city/sound/brief.json"), "utf8")) as { slots: Record<string, { range: number; loop?: boolean }> }).slots;
    const owners = new Map<string, Record<string, unknown>>();
    const add = (id: string): void => {
      const owner = id.slice(0, id.indexOf("/sound/")), name = id.slice(id.indexOf("/sound/") + 7);
      const known = (sheets.get(owner)?.[name] as { range?: number; loop?: boolean } | undefined) ?? (owner === "core:city" ? brief[name] : undefined);
      if (!owners.has(owner)) owners.set(owner, {});
      owners.get(owner)![name] = { range: known?.range ?? 60, level: -24, ...(known?.loop ? { loop: true } : {}), takes: [{ file: "takes/a.wav" }] };
    };
    // Each cue's first stand-in a sheet or the city's brief holds, as the build would find it.
    const held = (id: string): boolean => sheets.get(id.slice(0, id.indexOf("/sound/")))?.[id.slice(id.indexOf("/sound/") + 7)] !== undefined || (id.startsWith("core:city/") && brief[id.slice(id.indexOf("/sound/") + 7)] !== undefined);
    for (const key of ambienceCues(rules)) {
      const falls = candidates("core:world", KEYS[key]!).slice(1);
      add((falls.find((c) => held(c.id)) ?? falls[0]!).id);
    }
    for (const id of ["core:world/sound/bed/grass/day", "core:world/sound/bed/grass/night", "core:world/sound/bed/ruins"]) add(id);
    for (const [owner, sounds] of owners) {
      const dir = join(root, "core", "sfx", owner.slice(owner.indexOf(":") + 1), "sound");
      mkdirSync(join(dir, "takes"), { recursive: true });
      writeFileSync(join(dir, "takes", "a.wav"), writeWav(chirp(1, 16000), 16000));
      writeFileSync(join(dir, "sounds.json"), JSON.stringify({ sounds }));
    }
    const built = buildSounds(1, root, null)!;
    return { manifest: { sounds: built.sounds, ambience: rules }, file: built.bytes };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
