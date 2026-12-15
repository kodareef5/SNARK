// What Sir. EE builds once his house stands and its stations run: each a layout (layout.ts) and the things that go on
// its floors, in the order he takes them up. They are data: a new one is a new entry, and the builder (the game's
// server/ee/projects.ts) lays any of them as a plan and fills it as it fills a plan a player set down.

import type { Layout, Side } from "./layout.ts";

/** A thing on a floor of a project: against a side of its cell, or in its middle. */
export interface Fitting {
  /** The item that places it, without its pack: "storage_large". */
  item: string;
  cell: [number, number];
  /** The storey whose floor it stands on. */
  level: number;
  /** The wall it stands against, its long side along it, or `c` for the middle of the cell. */
  side: Side | "c";
  /** Metres along that wall from the middle of the cell: east for a north or south wall, south for an east or west one. */
  along?: number;
  /** A store of his: he keeps his goods in it. */
  store?: boolean;
}

export interface Project {
  key: string;
  /** What his chip calls it. */
  title: string;
  /** The material it goes up in. */
  tier: "stone" | "metal";
  layout: Layout;
  fittings: Fitting[];
}

/** Large boxes against the walls of one storey: two to a corner cell, each moved along its wall clear of the other. */
function shelves(level: number, at: readonly (readonly [i: number, j: number, side: Side, along?: number])[]): Fitting[] {
  return at.map(([i, j, side, along]) => ({ item: "storage_large", cell: [i, j], level, side, ...(along && { along }), store: true }));
}

/** Metres a box in a corner cell is moved along its wall, so that the box on the other wall of the corner has room. */
const CORNER = 0.7;

export const PROJECTS: readonly Project[] = [
  {
    // His boxes had stood in rings round the house, 37 of them, each a walk from the next. Here eighteen stand within
    // his reach of one place, on two floors, behind stone.
    key: "warehouse", title: "Warehouse", tier: "stone",
    layout: {
      about: "A store of two storeys, 3 by 3: the door in the middle of the front, stairs in the back corner, large boxes along every wall.",
      rooms: [{ at: [0, 0], size: [3, 3], height: 2, doors: ["s1"] }],
      stairs: [{ at: [2, 0], up: "w" }],
    },
    fittings: [
      // The ground floor: the door is in the middle of the south wall and the stairs fill the north-east cell.
      ...shelves(0, [[0, 0, "n", CORNER], [0, 0, "w", CORNER], [1, 0, "n"], [0, 1, "w"], [0, 2, "w", -CORNER], [0, 2, "s", CORNER], [2, 2, "s", -CORNER], [2, 2, "e", -CORNER], [2, 1, "e"]]),
      // Upstairs: the stairs come up in the north-east, and the cell west of them is their landing.
      ...shelves(1, [[0, 0, "n", CORNER], [0, 0, "w", CORNER], [0, 1, "w"], [0, 2, "w", -CORNER], [0, 2, "s", CORNER], [1, 2, "s"], [2, 2, "s", -CORNER], [2, 2, "e", -CORNER], [2, 1, "e"]]),
    ],
  },
  {
    key: "tower", title: "Watchtower", tier: "stone",
    layout: {
      about: "A lookout, 2 by 2: two closed storeys with stairs up each, and an open top behind window frames.",
      rooms: [
        { at: [0, 0], size: [2, 2], height: 2, doors: ["s0"], windows: ["1:n0", "1:e1", "1:s1", "1:w0"] },
        { at: [0, 0], size: [2, 2], level: 2, roofless: true, windows: ["n0", "n1", "e0", "e1", "s0", "s1", "w0", "w1"] },
      ],
      stairs: [{ at: [1, 0], level: 0, up: "w" }, { at: [0, 1], level: 1, up: "e" }],
    },
    fittings: [],
  },
];

/** The project of a key, or undefined. */
export function projectOf(key: string): Project | undefined {
  return PROJECTS.find(p => p.key === key);
}
