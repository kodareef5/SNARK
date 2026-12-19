// Cells run east and south from the starter box. Each stage keeps every earlier slot.
export type BaseTier = "wood" | "stone" | "metal";
type Side = "n" | "e" | "s" | "w";

export interface BasePiece {
  cell: [number, number];
  level: number;
  form: string;
  side?: Side;
  up?: Side;
  item?: string;
  spot?: Side | "c";
}

export function baseLayout(tier: BaseTier): BasePiece[] {
  const out: BasePiece[] = [];
  const lo = tier === "metal" ? -2 : tier === "stone" ? -1 : 0;
  const east = tier === "wood" ? 2 : 3, south = east - 2;
  for (let z = lo - 2; z <= south; z++) {
    for (let x = lo; x <= east; x++) out.push({ form: "foundation", cell: [x, z], level: 0 });
  }
  const distance = (p: BasePiece) => Math.abs(p.cell[0]) + Math.abs(p.cell[1]);
  out.sort((a, b) => distance(a) - distance(b));
  const floors = out.slice();
  for (let level = 0; level < (tier === "wood" ? 1 : 2); level++) {
    const wall = (x: number, z: number, side: Side, door = false) => {
      out.push({ cell: [x, z], level, side, form: door ? "doorframe" : "wall" });
      if (door) out.push({ cell: [x, z], level, side, form: "door" });
    };
    // The old exterior walls support the next floor and enclose the vault room.
    for (let i = 0; i <= 2; i++) {
      wall(i, 0, "s", i === 1);
      wall(i, -2, "n", i === 1);
      wall(0, i - 2, "w");
      wall(2, i - 2, "e");
    }
    if (tier !== "wood") {
      for (let i = -1; i <= 3; i++) {
        wall(i, 1, "s", i === 1 && !level);
        wall(i, -3, "n", i === 1);
        wall(-1, i - 2, "w", i === 1);
        wall(3, i - 2, "e");
      }
      if (!level) out.push({ form: "stairs", cell: [3, -1], up: "n", level });
    }
    if (tier === "metal") {
      for (let i = -2; i <= 3; i++) {
        wall(-2, i - 2, "w");
        wall(i, -4, "n");
      }
      wall(-2, 1, "s");
      wall(3, -4, "e");
    }
    // The centre slab needs its neighbour first. The stairwell opens in the new wing.
    for (const { cell } of floors) {
      if (cell[0] === 1 && cell[1] === -1) continue;
      if (tier !== "wood" && !level && cell[0] === 3 && cell[1] === -1) continue;
      out.push({ form: "ceiling", cell, level });
    }
    out.push({ form: "ceiling", cell: [1, -1], level });
  }
  out.push({ form: "thing", item: "storage_box", cell: [0, 0], level: 0 });
  out.push({ form: "thing", item: "campfire", cell: [0, -1], level: 0, spot: "w" });
  return out;
}

// Leave the stair landing and the middle of each storey open. Two short walls carry the central slabs.
export function interiorPartition(tier: BaseTier, p: BasePiece): boolean {
  if (tier === "wood" || !p.side) return false;
  const [x, z] = p.cell, west = tier === "stone" ? -1 : -2;
  if (p.side === "s" && z === 1 || p.side === "n" && z === west - 2 ||
      p.side === "e" && x === 3 || p.side === "w" && x === west) return false;
  return !(p.side === "w" && x === 0 && z === -2 || p.side === "e" && x === 2 && z === -1);
}

export interface HomePiece extends BasePiece {
  prior?: BasePiece[];
  /** A piece of the Tek hall's storeys over the metal house, asked for once its shell is Tek (tekLayout). */
  rise?: true;
}

/** Sir. EE keeps old partitions in place until the owner asks to reclaim them. */
export function homeLayout(tier: BaseTier): HomePiece[] {
  if (tier === "wood") return baseLayout(tier);
  const out: HomePiece[] = [];
  for (const p of baseLayout(tier)) {
    if (interiorPartition(tier, p)) continue;
    if (p.level && p.form === "door") continue;
    if (p.level && p.form === "doorframe") out.push({ ...p, form: "wall", prior: [p, { ...p, form: "door" }] });
    else if (tier === "metal" && !p.level && p.form === "ceiling" && p.cell[0] === -2 && p.cell[1] === -3) {
      // The stone perimeter still stands until cleanup. Give the new wing its own stairs.
      out.push({ ...p, form: "stairs", up: "n", prior: [p] });
    } else out.push(p);
  }
  return out.sort(byStorey(tier));
}

/** Storey by storey: walls, then the slabs they carry, the middle spans last, as they need the adjoining floor to snap. */
function byStorey(tier: BaseTier) {
  const west = tier === "stone" ? -1 : -2;
  const order = ({ form, level, cell: [x, z] }: BasePiece) => {
    if (form === "thing") return 1000;
    const stage = level * 4;
    if (form !== "ceiling") return stage;
    const supported = x === west || x === 3 || z === west - 2 || z === 1 ||
      z === -2 && (x === -1 || x === 0) || z === -1 && x === 2;
    return stage + (supported ? 1 : 2);
  };
  return (a: BasePiece, b: BasePiece) => order(a) - order(b);
}

/**
 * Where the Tek hall's dino gateway stands: the outer face of the stairs' column (side e of x = 3), over cells (3,0) and
 * (3,1) at the front corner, beside the stairs' foot. A gateway reaches from its own cell to the one before it, two
 * storeys up. Until the four metal walls it replaces come down (Homestead.swaps) they stand for it: the builder hangs no
 * gate on them.
 */
export const TEK_GATE = { cell: [3, 1] as [number, number], side: "e" as Side };

/** Storeys of the Tek hall, the metal house's two among them. Each more is some hundred Tek pieces of polymer and crystal. */
export const TEK_STOREYS = 3;

/** The slabs of the Tek hall's roof at its four corners, where a turret stands on each (Homestead.roofMounts). */
export const TEK_ROOF: readonly BasePiece[] = ([[3, 1], [-2, 1], [3, -4], [-2, -4]] as const).map(([x, z]) =>
  ({ form: "ceiling", cell: [x, z] as [number, number], level: TEK_STOREYS - 1 }));

/**
 * The Tek hall: the metal house with its old partitions gone (Homestead.surplus), carried up to `storeys` open floors.
 * Each storey over the metal two has the metal house's outer walls and the two short walls that carry its middle slabs:
 * a gutted metal house stands on exactly those (tests/survivor/ee-tek-hall.test.ts). The stairs go up as a switchback
 * from the metal house's own (tekFlight). What stands of an older tier counts as built: the shell is made Tek where it can
 * be taken down safely (Homestead.swaps).
 */
export function tekLayout(storeys = TEK_STOREYS): HomePiece[] {
  const metal = homeLayout("metal").filter(p => p.form !== "thing");
  const open = (p: BasePiece) => p.form === "ceiling" && p.level >= 1 && p.level < storeys - 1 &&
    p.cell[0] === tekFlight(p.level).cell[0] && p.cell[1] === tekFlight(p.level).cell[1];
  // The dino gate: two storeys by two cells of the west face, which carry nothing but each other.
  const shut = metal.filter(p => p.form === "wall" && p.side === "e" && p.cell[0] === 3 && p.cell[1] >= 0 && p.cell[1] <= 1 && p.level <= 1);
  const out: HomePiece[] = metal.filter(p => !open(p) && !shut.includes(p));
  for (const form of ["gateway", "gate"]) out.push({ form, ...TEK_GATE, level: 0, prior: shut });
  const walls = metal.filter(p => p.level === 1 && p.form === "wall"), slabs = metal.filter(p => p.level === 1 && p.form === "ceiling");
  for (let level = 1; level < storeys; level++) {
    if (level < storeys - 1) out.push({ form: "stairs", ...tekFlight(level), level, rise: true });
    if (level < 2) continue;
    for (const w of walls) out.push({ form: "wall", cell: w.cell, side: w.side, level, rise: true });
    for (const c of slabs) {
      const p: HomePiece = { form: "ceiling", cell: c.cell, level, rise: true };
      if (!open(p)) out.push(p);
    }
  }
  return out.sort(byStorey("metal"));
}

/**
 * The flight of the hall's stairs on a storey, under the opening it climbs through. The metal house's own (level 0) rises
 * north in (3,-1) and lands in (3,-2). A flight is walked only from a clear foot to a clear landing (server/led-stairs.ts
 * landings), and a slab comes out only where nothing hangs on it: the middle slabs hang on their neighbours, the ones on
 * the west wall do not (tests/survivor/ee-tek-hall.test.ts). So the next flight goes on north from that landing, in
 * (3,-3) to (3,-4) by the wall, and any over it turn back south beside it, from (2,-4) to (2,-2), and so on.
 */
export function tekFlight(level: number): { cell: [number, number]; up: Side } {
  return level % 2 ? { cell: [3, -3], up: "n" } : { cell: [2, -3], up: "s" };
}

/** The hall's slabs that come out for its stairs: in the metal house's roof and in each storey's floor but the top one. */
export function tekOpenings(storeys = TEK_STOREYS): BasePiece[] {
  return Array.from({ length: Math.max(0, storeys - 2) }, (_, i) => ({ form: "ceiling", cell: tekFlight(1 + i).cell, level: 1 + i }));
}

export function vaultLayout(): BasePiece[] {
  return [{ form: "thing", item: "vault", cell: [0, -2], level: 0 }];
}

export function compoundLayout(): BasePiece[] {
  const out: BasePiece[] = [];
  for (const z of [2, 3]) for (const x of [0, 1]) out.push({ form: "foundation", cell: [x, z], level: 0 });
  const edge = (x: number, z: number, side: Side) => out.push({ form: "fence_foundation", cell: [x, z], side, level: 0 });
  // Start at the road. Each footing snaps to the one before it.
  for (let x = -1; x >= -4; x--) edge(x, 3, "s");
  for (let z = 3; z >= -6; z--) edge(-4, z, "w");
  for (let x = -4; x <= 5; x++) edge(x, -6, "n");
  for (let z = -6; z <= 3; z++) edge(5, z, "e");
  for (let x = 5; x >= 2; x--) edge(x, 3, "s");
  const ring = out.filter(p => p.form === "fence_foundation");
  for (const level of [0, 1]) for (const p of ring) out.push({ ...p, form: "wall", level });
  for (const form of ["gateway", "gate"]) out.push({ form, cell: [1, 3], side: "s", level: 0 });
  return out;
}

/** A gated yard on the house grid, south of the compound's two-wide entrance. */
export function outpostLayout(): BasePiece[] {
  const out: BasePiece[] = [];
  const pave = (x: number, z: number) => out.push({ form: "foundation", cell: [x, z], level: 0 });
  // One strip carries the snaps out to the yard. Close the yard from the road side.
  for (let z = 2; z <= 6; z++) pave(0, z);
  pave(1, 6);
  const edge = (x: number, z: number, side: Side) => out.push({ form: "fence_foundation", cell: [x, z], side, level: 0 });
  edge(-1, 7, "n");
  for (let z = 7; z <= 9; z++) edge(-1, z, "w");
  for (let x = -1; x <= 2; x++) edge(x, 9, "s");
  for (let z = 9; z >= 7; z--) edge(2, z, "e");
  edge(2, 7, "n");
  const ring = out.filter(p => p.form === "fence_foundation");
  for (const p of ring) out.push({ ...p, form: "wall" });
  out.push({ form: "gateway", cell: [1, 6], side: "s", level: 0 });
  for (let z = 5; z >= 2; z--) pave(1, z);
  out.push({ form: "gate", cell: [1, 6], side: "s", level: 0 });
  return out;
}
