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
  tier: "stone" | "metal" | "tek";
  /** Offered only once the home has reached the Tek tier: a Tek store or the Tek forge stands at it. */
  tek?: boolean;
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
  /** Metres from his home's middle that its ground is looked for, nearest first. By the house where left out. */
  rings?: readonly number[];
  /** Metres it stands from anything else he has built from a plan, at the least: so that posts spread and towers face every way. */
  apart?: number;
  /**
   * One that wants nothing but stone, wood and thatch, and that nothing waits for. He builds at it while what he is
   * short of is out of his hands, and never in place of a trip for that.
   */
  spare?: boolean;
}

/** Large boxes against the walls of one storey: two to a corner cell, each moved along its wall clear of the other. */
function shelves(level: number, at: readonly (readonly [i: number, j: number, side: Side, along?: number])[]): Fitting[] {
  return at.map(([i, j, side, along]) => ({ item: "storage_large", cell: [i, j], level, side, ...(along && { along }), store: true }));
}

/** Metres a box in a corner cell is moved along its wall, so that the box on the other wall of the corner has room. */
const CORNER = 0.7;

/** A turret tower's layout, and its places on the roof and at its foot. */
const TOWER: Pick<Project, "layout" | "fittings" | "mounts"> = {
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
    // The generator stands against the outer wall of the cell beside the first flight's foot, which is boarded from that
    // cell (server/led-stairs.ts aside). In its middle it left 0.75 m beside the flight, and no body fits there: Miami's
    // armed tower, 2026-12-18. A tower armed before keeps its generator there (Projects.stands).
    { item: "ammo_box", cell: [0, 0], level: 0, side: "n" },
    { item: "tek_generator", cell: [1, 1], level: 0, side: "s" },
  ],
};

/**
 * Waystations: stone huts away from the house. Another tribe builds nothing within fifty metres of a foundation, so
 * each carries his ground that much further out. A turret goes on the roof when there is one to spare.
 */
function waystations(from: number, to: number, rings: readonly number[], apart: number): Project[] {
  return Array.from({ length: to - from + 1 }, (_, i): Project => ({
    key: `waystation-${from + i}`, title: `Waystation ${from + i}`, tier: "stone", spare: true, rings, apart,
    layout: {
      about: "A stone hut, 2 by 2, with a door, two windows and a flat roof.",
      rooms: [{ at: [0, 0], size: [2, 2], doors: ["s0"], windows: ["e0", "w1"] }],
    },
    fittings: [],
    mounts: [{ item: "turret_auto", cell: [0, 0], level: 1, side: "c" }],
  }));
}

/**
 * A generator in a room of its own, one cell of Tek with a door: what powers the turrets and the Tek forge goes on if the
 * house's is lost. They stand near the house and apart from each other, so that each reaches the house and the posts
 * on its side within the sixty metres a generator powers (content/items/tek-power.ts).
 */
function bunkers(n: number): Project[] {
  return Array.from({ length: n }, (_, i): Project => ({
    key: `bunker-${i + 1}`, title: `Generator bunker ${i + 1}`, tier: "tek", tek: true, rings: [22, 26, 30, 34], apart: 14,
    layout: { about: "A Tek bunker, 1 by 1, with a door: a generator inside and nothing else.", rooms: [{ at: [0, 0], size: [1, 1], doors: ["s0"] }] },
    fittings: [],
    mounts: [{ item: "tek_generator", cell: [0, 0], level: 0, side: "c" }],
  }));
}

/**
 * Turret posts on the edge of the home's ground, inside the house generator's reach: a Tek room, 2 by 2, its ammunition
 * box inside and two turrets on the roof at opposite corners. Tek, as its pieces want no paste: at this tier the
 * chitin for paste is what the home is shortest of.
 */
function posts(n: number): Project[] {
  return Array.from({ length: n }, (_, i): Project => ({
    key: `post-${i + 1}`, title: `Turret post ${i + 1}`, tier: "tek", tek: true, rings: [44, 50, 56], apart: 24,
    layout: { about: "A Tek turret post, 2 by 2, one storey with a door and a flat roof.", rooms: [{ at: [0, 0], size: [2, 2], doors: ["s0"] }] },
    fittings: [],
    mounts: [
      { item: "turret_auto", cell: [0, 0], level: 1, side: "c" }, { item: "turret_auto", cell: [1, 1], level: 1, side: "c" },
      { item: "ammo_box", cell: [1, 0], level: 0, side: "n" },
    ],
  }));
}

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
    key: "tower", title: "Watchtower", tier: "stone", rev: 2, ...TOWER,
  },
  // From here on they are to spare: stone, wood and thatch, of which a home that smelts has tens of thousands.
  ...waystations(1, 4, [60, 66, 72, 80], 55),
  {
    key: "keep", title: "Keep", rev: 2, tier: "stone", spare: true, rings: [22, 26, 30, 34, 38, 42, 46, 52],
    layout: {
      about: "A keep, 4 by 4: five storeys round a middle pillar, stairs in alternating corners, storage and a flat landing deck.",
      rooms: [{
        at: [0, 0], size: [4, 4], height: 5, doors: ["s1"],
        windows: ["1:n1", "1:e2", "1:s2", "1:w1", "2:n1", "2:n2", "2:e1", "2:e2", "2:s1", "2:s2", "2:w1", "2:w2"],
      }],
      stairs: [{ at: [3, 0], level: 0, up: "w" }, { at: [0, 3], level: 1, up: "e" },
        { at: [3, 0], level: 2, up: "w" }, { at: [0, 3], level: 3, up: "e" }],
      pillars: [{ at: [2, 2], level: 0 }, { at: [2, 2], level: 1 }, { at: [2, 2], level: 2 },
        { at: [2, 2], level: 3 }, { at: [2, 2], level: 4 }],
    },
    // On the first floor, along the walls and clear of where the stairs come up and where the next go on.
    fittings: shelves(1, [[0, 0, "n"], [0, 1, "w"], [1, 0, "n"], [3, 1, "e"], [3, 2, "e"], [3, 3, "s", -CORNER], [2, 3, "s"]]),
    mounts: ([[0, 0], [3, 0], [0, 3], [3, 3]] as const).map(([i, j]): Fitting => ({ item: "turret_auto", cell: [i, j], level: 3, side: "c" })),
  },
  ...[2, 3, 4].map((n): Project => ({ key: `tower-${n}`, title: `Watchtower ${n}`, tier: "stone", spare: true, rings: [26, 30, 34, 38, 42, 46, 52], apart: 34, ...TOWER })),
  ...waystations(5, 12, [110, 118, 126, 136], 60),
  // The Tek tier: power that outlives the house's generator first, then the posts it powers.
  ...bunkers(4),
  ...posts(4),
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
