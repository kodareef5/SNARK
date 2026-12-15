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
  /**
   * Raised when its layout gains pieces: one that stands from an earlier number is set out again in its own frame,
   * where what stands counts as built and only what is new is left to build. 1 where left out.
   */
  rev?: number;
  layout: Layout;
  /** What he makes for it and sets down as part of building it. */
  fittings: Fitting[];
  /**
   * Places for what is hard to come by: a turret, the box that feeds it, the generator that powers it. The project is
   * finished without them. One is filled when the home holds the thing for it, however that came: made at his
   * stations, taken from a drop, or left in a box by his player.
   */
  mounts?: Fitting[];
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
    // A turret fires along its own height, and a window's sill is above that: behind the top storey's window frames it
    // had no field of fire and the game refused it. So the tower has a flat roof (its second number), and the turrets
    // stand on that, nine metres up with nothing round them.
    key: "tower", title: "Watchtower", tier: "stone", rev: 2,
    layout: {
      about: "A turret tower, 2 by 2: three storeys with stairs up the first two, windows all round the top one, and a flat roof for the turrets.",
      rooms: [{
        at: [0, 0], size: [2, 2], height: 3, doors: ["s0"],
        windows: ["1:n0", "1:e1", "1:s1", "1:w0", "2:n0", "2:n1", "2:e0", "2:e1", "2:s0", "2:s1", "2:w0", "2:w1"],
      }],
      stairs: [{ at: [1, 0], level: 0, up: "w" }, { at: [0, 1], level: 1, up: "e" }],
    },
    fittings: [],
    mounts: [
      // On the roof, one to a cell. Each is switched on as it is set down, and fires on what the server's rules allow.
      ...([[0, 0], [1, 0], [0, 1], [1, 1]] as const).map(([i, j]): Fitting => ({ item: "turret_auto", cell: [i, j], level: 3, side: "c" })),
      // At its foot, within the thirty metres an ammunition box feeds turrets over and the sixty a generator powers them.
      { item: "ammo_box", cell: [0, 0], level: 0, side: "n" },
      { item: "tek_generator", cell: [1, 1], level: 0, side: "c" },
    ],
  },
];

/** Only offered for actual production demand. A forge is four metres tall, so the yard stays open above it. */
export const FOUNDRY: Project = {
  key: "foundry", title: "Industrial workshop", tier: "stone",
  layout: {
    about: "Open-roof workshop with accessible stores for bulk ore and output.",
    rooms: [{ at: [0, 0], size: [3, 3], roofless: true, open: ["s", "w", "e"] }],
  },
  fittings: [
    { item: "forge_industrial", cell: [1, 1], level: 0, side: "c" },
    ...shelves(0, [[0, 0, "w"], [2, 0, "e"]]),
  ],
};

/** A raised loading pad. This box serves its route, separate from the home inventory. */
export const COLLECTION: Project = {
  key: "collection", title: "Collection outpost", tier: "metal",
  layout: {
    about: "Four metal foundations and a field store to consolidate loads.",
    rooms: [{ at: [0, 0], size: [2, 2], roofless: true, open: ["n", "e", "s", "w"] }],
  },
  fittings: [{ item: "storage_large", cell: [0, 0], level: 0, side: "n" }],
};

/** The low walls a pen is raised in: a half wall stops what charges, a railing leaves a low head to shoot at. */
export type PenWall = "half_wall" | "railing";

const pens = new Map<string, Project>();

/**
 * A pen: a square of fence foundations `cells` to a side, a low wall on each, set round an animal that stands still.
 * It has no floor and no door. Measured on Miami with stone pieces: a trike does not leave nine metres of railings,
 * harms no piece of them, and he shoots over them from where it cannot reach him. It is taken up again when its work
 * is done.
 */
export function pen(cells: number, wall: PenWall): Project {
  const key = `pen-${cells}-${wall}`, known = pens.get(key);
  if (known) return known;
  const edges: { cell: [number, number]; side: Side }[] = [];
  for (let i = 0; i < cells; i++) {
    edges.push({ cell: [i, 0], side: "n" }, { cell: [i, cells - 1], side: "s" }, { cell: [0, i], side: "w" }, { cell: [cells - 1, i], side: "e" });
  }
  const project: Project = {
    key, title: "Pen", tier: "stone",
    layout: {
      about: "A pen of low walls on fence foundations, with no way out.",
      rooms: [],
      // A plan on open ground is begun by a foundation, and by nothing else: the game takes a fence foundation set
      // down by hand, and its judge passes one in a plan, but the first piece filled into a frame not yet made must be
      // one that stands anywhere (server/build.ts standsAt). So one foundation lies outside the pen, by its corner.
      // Then every footing before any wall: a wall stands on its own footing, and a plan is filled in this order.
      extra: [{ form: "foundation", cell: [-1, 0], level: 0 }, ...edges.map(e => ({ form: "fence_foundation", level: 0, ...e })), ...edges.map(e => ({ form: wall, level: 0, ...e }))],
    },
    fittings: [],
  };
  pens.set(key, project);
  return project;
}

export function projectOf(key: string): Project | undefined {
  return key === COLLECTION.key ? COLLECTION : key === FOUNDRY.key ? FOUNDRY : PROJECTS.find(p => p.key === key);
}
