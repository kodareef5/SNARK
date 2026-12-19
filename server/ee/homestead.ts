// Each turn reads the frame again in case someone built or removed a piece.
import { baseLayout, compoundLayout, homeLayout, interiorPartition, outpostLayout, TEK_ROOF, tekLayout, tekOpenings, vaultLayout, type BasePiece, type HomePiece } from "../../shared/autopilot/base.ts";
import { STRUCT_UNITS as U, TICK_RATE, YAW_UNITS } from "../../shared/coords.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { writeJoin, writeNew, writeRest } from "../../shared/net/place.ts";
import {
  RESULT_BODY, RESULT_DAMAGED, RESULT_ENEMY_NEAR, RESULT_FAR, RESULT_LIMIT, RESULT_NO_SNAP, RESULT_NO_SUPPORT, RESULT_OBSTRUCTED,
  RESULT_OK, RESULT_RATE, RESULT_TERRAIN, RESULT_TOO_HIGH,
} from "../../shared/net/protocol.ts";
import { SPURNED_MOST, validFinds, validTames, type Find, type Tamed } from "./collect.ts";
import { EE } from "./ee.ts";
import { Learning, type EngramPolicy } from "./learning.ts";
import { SKIN, capsuleBox, capsuleFree, capsuleKind, groundUnder } from "../../shared/world/collide.ts";
import { Frame, baseOrigin, poseOf } from "../../shared/world/lattice/frames.ts";
import { M_MOST, key0, key1, keyLvl } from "../../shared/world/lattice/module.ts";
import { PLACE_REACH, makeVerdict, validateFree, validatePlan } from "../../shared/world/lattice/place.ts";
import { GID_UNMADE, pieceBook, type PieceBook } from "../../shared/world/plan.ts";
import { LIFT_MAX, LIFT_STEP, ROLE_CEILING, ROLE_FOUNDATION, floorTop, freePose, restPose } from "../../shared/world/snap.ts";
import { Found } from "../../shared/world/structures.ts";
import { ENEMY_FOUNDATION, ENEMY_PILLAR } from "../build.ts";
import type { Client } from "../game.ts";
import { clearFault } from "../keep-clear.ts";
import { placeFree } from "../place.ts";
import type { EntityRecord } from "../records.ts";
import type { ProductionContext, ProductionStep, Supplies } from "./production.ts";
import { validWorks, type Works } from "./projects.ts";

type Context = Pick<ProductionContext, "world" | "records" | "items" | "build" | "fixtures" | "progression" | "led" | "tune">;
const MAX_DEPTH = Math.floor(M_MOST / 2);
const tierOf = { wood: 1, stone: 2, metal: 3 };
type Tier = keyof typeof tierOf;

export interface HomeSite {
  tier: Tier;
  progressive?: boolean;
  project?: "vault" | "compound" | "outpost" | "tek";
  vault?: number;
  campfire?: number;
  compound?: boolean;
  outpost?: boolean;
  /** The Tek hall stands: the house gutted, its shell made Tek where that was safe, and carried up (tekLayout). */
  tek?: boolean;
  /** The Tek hall was begun: from the first piece taken down the house is judged by the hall's design, not the metal one. */
  hall?: boolean;
  finished?: Tier;
  starter?: boolean;
  corner?: boolean;
  // Fixture identities survive a restart but not a player replacing the piece in the same slot.
  parts?: number[];
  x: number;
  z: number;
  boxes: number[];
  fr?: number;
  depth?: number;
  porch?: boolean;
  standalone?: boolean;
  adopted?: boolean;
  retries?: number;
  /** The ground around was looked over before the first piece went down. */
  surveyed?: boolean;
  /** What he has built by the house from plans, and what he is building (projects.ts). */
  works?: Works[];
  /** The pen he has out round an animal, until he has taken it up again (trap.ts). */
  pen?: { species: string; pid: number; w: Works; tame?: boolean; restUntil?: number; returns?: number };
  /** The animals he has seen and would have, and those he has tamed (collect.ts). */
  finds?: Find[];
  tames?: Tamed[];
  /** Animals whose pin was taken off his tribe's map: he lists none of them again. */
  spurned?: number[];
}

/** Where a search for ground began, how far it has come, the best place so far, and the places that failed him. */
export interface Survey {
  x: number;
  z: number;
  index: number;
  best?: Ground;
  target?: Ground;
  skip: { x: number; z: number }[];
}

export interface Ground {
  x: number;
  y: number;
  z: number;
  grade: number;
}

/** Ground for the whole ladder, house and yard, with nothing to clear first. */
const WHOLE = 5;
/** Metres between the places a survey tries, and the rings of them it tries. */
const SURVEY_GAP = 14, SURVEY_RINGS = 10;
// The place he stands, then rings around it, nearest first.
const surveyed: [number, number][] = [[0, 0]];
for (let ring = 1; ring <= SURVEY_RINGS; ring++) {
  const n = Math.round(2 * Math.PI * ring);
  for (let k = 0; k < n; k++) {
    const a = (k + ring / 2) / n * Math.PI * 2;
    surveyed.push([Math.sin(a) * ring * SURVEY_GAP, Math.cos(a) * ring * SURVEY_GAP]);
  }
}

export function validSite(value: unknown): value is HomeSite {
  if (!value || typeof value !== "object") return false;
  const site = value as HomeSite;
  return typeof site.tier === "string" && Object.hasOwn(tierOf, site.tier) && Number.isFinite(site.x) && Number.isFinite(site.z)
    && (site.progressive === undefined || typeof site.progressive === "boolean")
    && (site.project === undefined || !!site.progressive && (site.project === "outpost"
      ? !!site.fr && !site.starter && site.tier !== "wood" && site.finished === site.tier
      : site.tier === "metal" && (site.project === "vault" || site.project === "compound" ||
        site.project === "tek" && !!site.fr && site.finished === "metal")))
    && (site.vault === undefined || !!site.fr && Number.isSafeInteger(site.vault) && site.vault > 0)
    && (site.campfire === undefined || !!site.fr && Number.isSafeInteger(site.campfire) && site.campfire > 0)
    && (site.compound === undefined || typeof site.compound === "boolean")
    && (site.tek === undefined || typeof site.tek === "boolean")
    && (site.hall === undefined || site.hall === true && !!site.fr && !!site.progressive && site.finished === "metal")
    && (site.outpost === undefined || site.outpost === false || site.outpost === true && !!site.fr && !!site.progressive
      && (site.finished === "stone" || site.finished === "metal"))
    && (site.finished === undefined || typeof site.finished === "string" && Object.hasOwn(tierOf, site.finished))
    && (site.starter === undefined || typeof site.starter === "boolean")
    && (site.corner === undefined || typeof site.corner === "boolean")
    && (site.pen === undefined || !!site.pen && typeof site.pen.species === "string" && Number.isSafeInteger(site.pen.pid) && site.pen.pid > 0
      && (site.pen.restUntil === undefined || Number.isSafeInteger(site.pen.restUntil))
      && (site.pen.returns === undefined || Number.isInteger(site.pen.returns) && site.pen.returns >= 0 && site.pen.returns <= 3)
      && validWorks([site.pen.w]))
    && (site.finds === undefined || validFinds(site.finds)) && (site.tames === undefined || validTames(site.tames))
    && (site.spurned === undefined || Array.isArray(site.spurned) && site.spurned.length <= SPURNED_MOST && site.spurned.every(pid => Number.isSafeInteger(pid) && pid > 0))
    && (site.parts === undefined || (!!site.fr && Array.isArray(site.parts) && site.parts.every(pid => Number.isSafeInteger(pid) && pid > 0)))
    && Array.isArray(site.boxes) && site.boxes.every(pid => Number.isSafeInteger(pid) && pid > 0)
    && (site.fr === undefined || (Number.isSafeInteger(site.fr) && site.fr > 0 && site.fr < GID_UNMADE))
    && (site.depth === undefined || (!!site.fr && Number.isInteger(site.depth) && site.depth >= 2 && site.depth <= MAX_DEPTH))
    && (site.porch === undefined || site.porch === true && !!site.fr && !!site.progressive)
    && (site.standalone === undefined || site.standalone === true && !!site.fr && !!site.starter && !!site.progressive)
    && (site.adopted === undefined || typeof site.adopted === "boolean")
    && (site.surveyed === undefined || typeof site.surveyed === "boolean")
    && (site.works === undefined || validWorks(site.works))
    && (site.retries === undefined || (Number.isInteger(site.retries) && site.retries >= 0 && site.retries <= 2));
}

interface Obstacle {
  node: number;
  material: "wood" | "stone";
}

type HomeStep = ProductionStep | { kind: "box"; pid: number; words: string }
  | { kind: "gather"; amount: 1; keep: []; words: string } & Obstacle
  | { kind: "blocked"; noPlot: true; words: string }
  | { kind: "need"; item: number; amount: number; bill: { item: number; count: number }[]; words: string;
      approach?: { x: number; y: number; z: number; reach: number } };

interface Piece {
  kind: number;
  prior?: Piece[];
  /** Of the Tek hall's storeys over the metal house. */
  rise?: true;
  k0: number;
  k1: number;
  storage: boolean;
  floor?: number;
  offset?: number;
  upgrade?: number;
}

/** `grade` is how much of the ladder fits: 1 the wood house, 2 the stone, 3 the metal, 4 its yard too, 5 with nothing to clear. */
type Plot = Frame & { lift?: number; porch?: boolean; standalone?: boolean; grade?: number };

interface HomePlan {
  frame: Plot;
  depth: number;
  missing: Piece[];
  shelf: Piece | null;
  box?: number;
  existingBox?: number;
  shelter?: boolean;
  campfire?: number;
  obstacle?: Obstacle;
}

// Metres from the front aisle tile's centre. The window row stays free for shelves.
const benches = new Map([
  ["core:mortar", { row: 0, side: -1, along: -.6 }],
  ["core:forge", { row: 0, side: -.75, along: .65 }],
  ["core:smithy", { row: 1, side: -.95, along: 2.2 }],
]);

const workshop = new Map([
  ["core:mortar", { row: 0, side: -.85, along: -.7 }],
  ["core:forge", { row: 0, side: -.7, along: .65 }],
  ["core:smithy", { row: 1, side: -.8, along: 3 }],
  ["core:fabricator", { row: 2, side: -.8, along: 6 }],
  ["core:campfire", { row: 1, side: .8, along: 3 }],
]);

// One box per floor. The offsets leave room for the fire, benches and their approaches.
const woodShelves = [[0, -1, 0, 1], [2, -1, .55, -1], [2, -2, .55, -1]] as const;
const stoneShelves = [[0, -3, 0, .8], [2, -3, 0, .8], [-1, -3, .55, .8], [-1, 1, .55, -.8]] as const;
const shelves = [[0, 0, 0, 0], ...woodShelves, ...stoneShelves] as const;
// The two east corners leave a landing at each end of the stairs.
const vaultShelves = [[3, 1, -.5, -.6], [3, -3, -.5, .6]] as const;

// Boxes that stand on the ground round a finished house, once its floors are full. Each is a tile clear of the largest
// house and leaves the road, the yard's walls and its gate alone. The nearer ring ends up inside the yard.
type YardSpot = readonly [col: number, row: number, outCol: number, outRow: number];
const yardRing = (west: number, east: number, north: number): YardSpot[] => {
  const out: YardSpot[] = [];
  for (let row = 1; row > north; row--) out.push([west, row, -1, 0], [east, row, 1, 0]);
  for (let col = west + 1; col < east; col++) out.push([col, north, 0, -1]);
  return out;
};
const outerRings = [...yardRing(-9, 10, -11), ...yardRing(-12, 13, -14)];
const yardSpots = [...yardRing(-3, 4, -5), ...yardRing(-6, 7, -8), ...outerRings];
// The older house has doors on three sides and can grow a row at a time. Its window side stays clear of both, and so do
// the rings further out, which he comes to when that side is full.
const windowSpots = [...[-3, -5].flatMap(col => [0, -1, -2, -3, -4, -5, 1].map((row): YardSpot => [col, row, -1, 0])),
  ...yardRing(-7, 7, -8), ...outerRings];
/** Seconds he tries to reach and fill one spot in the yard, and then how long he leaves it alone. */
const YARD_TRY = 60, YARD_REST = 600;

/** Stations that may stand in the yard, where the house has no place for one or for one more. */
// The Tek workstation makes every Tek store and the Tek forge: with no place for it they were never made. The Tek forge
// stands among the boxes as the small forges do, in the home generator's sixty metres.
const YARD_STATIONS = new Set(["core:forge", "core:fabricator", "core:mortar", "core:smithy", "core:soul_vault", "core:workstation", "core:forge_tek"]);

const NO_PLOT = "No supported, unclaimed ground for a floor here";
const blocked = (words: string): ProductionStep => ({ kind: "blocked", words });
/** What the game said of a piece it refused, where it says: "I cannot place it here" alone tells his player nothing to act on. */
const REFUSED: Readonly<Record<number, string>> = {
  [RESULT_OBSTRUCTED]: "something is in the way", [RESULT_TERRAIN]: "the ground is in the way",
  [RESULT_TOO_HIGH]: "it is too far above the ground", [RESULT_NO_SUPPORT]: "nothing would hold it up",
  [RESULT_NO_SNAP]: "it joins nothing built", [RESULT_FAR]: "it is out of reach",
};
const refused = (name: string, code: number): ProductionStep => blocked(`I cannot place ${name} here` + (REFUSED[code] ? ": " + REFUSED[code] : ""));

/**
 * Why a piece of the yard's wall has no place: the ground falls away or a rock lies there. He leaves it out and goes on
 * with the rest: he once went back to one such footing a hundred times, and the other hundred pieces were never set down.
 */
const GAPS = new Set([RESULT_NO_SUPPORT, RESULT_TERRAIN, RESULT_OBSTRUCTED, RESULT_TOO_HIGH, RESULT_NO_SNAP]);
const gapKey = (fr: number, p: Piece) => `${fr}/${p.k0}/${p.k1}/${p.kind}`;

/** He places a station from at least this far out of its row, on the side of its standing place. */
const AISLE_OUT = 1;
/** A trip ends this near its goal, whatever less it was asked for (led.ts REACH_LEAST). */
const WALKER_REACH = 1;

/** How far out of its slab's middle toward the corner a turret on the Tek hall's roof stands, in metres. */
const ROOF_OUT = 0.75;

/** A place for a turret on a corner of the Tek hall's roof: on slab `floor` at x, z, from `stand` under it. */
export interface RoofMount {
  key: string;
  floor: number;
  x: number;
  z: number;
  yaw: number;
  stand: { x: number; y: number; z: number };
  armed: boolean;
}

/** The forms of a house's shell, set up again in Tek a side of a cell at a time (Homestead.swaps). */
const SHELL = new Set(["wall", "doorframe", "door", "gateway", "gate"]);

export class Homestead {
  private readonly ctx: Context;
  private readonly book: PieceBook;
  private readonly verdict = makeVerdict();
  private readonly near = new Found();
  private readonly found = new Found();
  private readonly designs = new Map<string, Piece[]>();
  /** The tick he first set out for each yard spot, by its place in the list. */
  private readonly yardTries = new WeakMap<HomeSite, Map<number, number>>();
  /** The pieces of a yard's wall that the game would not have where they go, by their frame and place. */
  private readonly gaps = new Set<string>();

  constructor(ctx: Context) {
    this.ctx = ctx;
    this.book = pieceBook(ctx.world.reg);
  }

  private cell(tier: Tier | "thatch" | "tek", p: BasePiece): Piece {
    const { forms, index } = this.ctx.world.reg;
    const { cell, form, side, level } = p;
    const kind = index.get(`core:${form}_${tier}`)!;
    const x = -cell[0] + Number(side === "w"), z = -cell[1] + Number(side === "n");
    const dir = side === "w" || side === "e" ? 3 : 0;
    const turn = p.up ? { n: 0, w: 1, s: 2, e: 3 }[p.up] : Number(forms.turns[kind]! > 1 && (side === "s" || side === "w"));
    const k0 = key0(forms.cls[kind]!, 2 * x, 0, 0);
    const k1 = key1(2 * z, 4 * (level + Number(form === "ceiling")), dir, forms.layer[kind]!, turn, 0);
    return { kind, k0, k1, storage: form === "foundation" && cell[0] === 0 && cell[1] === 0 };
  }

  /** The pieces of a house in the order they go up. `hall`: the Tek hall over a metal house, in Tek (tekLayout). */
  private design(tier: Tier | "thatch", perimeter = false, porch = false, cover = false, hall = false): Piece[] {
    const key = (hall ? "hall" : cover ? "cover" : perimeter ? "compound" : tier) + (porch ? "-porch" : ""), known = this.designs.get(key);
    if (known) return known;
    const layout: HomePiece[] = hall ? tekLayout() : perimeter ? compoundLayout() : homeLayout(tier === "thatch" ? "wood" : tier);
    const kinds = hall ? "tek" : tier;
    // Roof the two by two corner with the first box and campfire before finishing the far walls.
    // Keep the two interior sides open into the rest of the room, with no temporary partitions.
    const parts = layout.filter(p => p.form !== "thing" && (!cover || p.cell[0] < 2 && p.cell[1] > -2)).map(p => {
      const part = this.cell(kinds, p);
      if (p.prior) part.prior = p.prior.map(old => this.cell(kinds, old));
      if (p.rise) part.rise = true;
      return part;
    });
    if (porch) {
      const access = this.porch(tier);
      const same = (p: Piece, q: Piece) => p.k0 === q.k0 && p.k1 === q.k1;
      if (perimeter) {
        // The porch already supplies one tile of the compound road.
        for (let i = parts.length - 1; i >= 0; i--) if (access.some(p => same(p, parts[i]!))) parts.splice(i, 1);
      } else {
        const firstWall = parts.findIndex(p => this.book.name[p.kind] !== "foundation");
        parts.splice(firstWall, 0, ...access.filter(p => !parts.some(q => same(p, q))));
      }
    }
    this.designs.set(key, parts);
    return parts;
  }

  // The first room has a through aisle. Each extra row gets a side entrance and shares the previous end wall.
  private room(site: HomeSite, depth: number): Piece[] {
    const { forms, index } = this.ctx.world.reg;
    const pieces: Piece[] = [];
    const put = (form: string, x: number, z: number, dir = 0, turn = 0) => {
      // Tek shares metal's material tier but has a different recipe.
      const kind = index.get(`core:${form}_${site.tier}`)!;
      const keyX = key0(forms.cls[kind]!, 2 * (site.corner ? x - 1 : x), 0, 0);
      const keyZ = key1(2 * z, form === "ceiling" ? 4 : 0, dir, forms.layer[kind]!, turn, 0);
      pieces.push({ kind, k0: keyX, k1: keyZ, storage: form === "foundation" && x === 1 });
    };
    const door = (x: number, z: number, dir: number, turn: number) => {
      put("doorframe", x, z, dir, turn);
      put("door", x, z, dir, turn);
    };
    const first = depth === 2 ? 0 : depth - 1;
    for (let z = first; z < depth; z++) for (let x = 0; x < 2; x++) put("foundation", x, z);
    if (first === 0) {
      door(0, 0, 0, 1);
      put("wall", 1, 0, 0, 1);
    }
    for (let z = first; z < depth; z++) {
      if (first === 0) put("wall", 0, z, 3);
      else door(0, z, 3, 0);
      put("windowframe", 2, z, 3, 1);
    }
    if (site.adopted && first === 0) put("wall", 0, depth);
    else door(0, depth, 0, 0);
    put("wall", 1, depth);
    for (let z = first; z < depth; z++) for (let x = 0; x < 2; x++) put("ceiling", x, z);
    return pieces;
  }

  private missing(frame: Frame, pieces: Piece[], parts?: number[], extension = false): Piece[] | null {
    const { structs } = this.ctx.world;
    const out: Piece[] = [];
    for (const p of pieces) {
      if (p.prior) {
        const old = p.prior[0]!, at = structs.refAt(frame.gid, old.k0, old.k1);
        if (at >= 0 && this.book.name[structs.chunks[at >>> 16]!.kind[at & 65535]!] === this.book.name[old.kind]) {
          // What may stand in its place is judged as it is: in the Tek hall an older tier counts as built there too.
          const before = this.missing(frame, p.prior, parts, extension);
          if (!before) return null;
          out.push(...before);
          continue;
        }
      }
      const ref = structs.refAt(frame.gid, p.k0, p.k1);
      if (ref < 0) {
        out.push(p);
        continue;
      }
      const kind = structs.chunks[ref >>> 16]!.kind[ref & 65535]!;
      const have = this.book.name[kind], want = this.book.name[p.kind];
      if (have !== want && !((want === "wall" || want === "windowframe") && (have === "wall" || have === "windowframe"))) return null;
      // Only the original room changes tier. An older extension still supports the next row.
      if (!extension && this.book.tier[kind]! < this.book.tier[p.kind]!) {
        const pid = this.ctx.fixtures.find(ref)?.pid;
        if (!pid || !parts?.includes(pid) || have !== want) return null;
        out.push({ ...p, upgrade: pid });
      }
    }
    return out;
  }

  /**
   * Where he stands to set a piece of the hall's storeys over the metal house's two, which he reaches from the ground: on
   * the slab of that storey's floor nearest it that stands, up the stairs inside. Never over a stairwell (tekOpenings).
   */
  private upstairs(frame: Frame, p: Piece): { x: number; y: number; z: number } | undefined {
    const lvl = keyLvl(p.k1), storey = this.book.name[p.kind] === "ceiling" ? lvl / 4 - 1 : Math.floor(lvl / 4);
    if (storey < 2) return;
    const { structs } = this.ctx.world, at = this.pose(frame, p);
    let best: { x: number; y: number; z: number } | undefined, far = Infinity;
    for (const slab of tekLayout()) {
      if (slab.form !== "ceiling" || slab.level !== storey - 1) continue;
      const piece = this.cell("metal", slab);
      if (structs.refAt(frame.gid, piece.k0, piece.k1) < 0) continue;
      const on = this.pose(frame, piece), d = Math.hypot(on.x - at.x, on.z - at.z);
      if (d < far) {
        far = d;
        best = { x: on.x / U, y: on.y / U, z: on.z / U };
      }
    }
    return best;
  }

  /**
   * The walk to where he stands on the hall's upper storeys (upstairs), or nothing once he is there: in to the foot of
   * the stairs first, and up them from there (server/led.ts part).
   */
  private climb(c: Client, frame: Frame, up: { x: number; y: number; z: number }, name: string): ProductionStep | undefined {
    const { ents } = this.ctx.world, x = ents.x[c.ent]!, y = ents.y[c.ent]!, z = ents.z[c.ent]!;
    if (Math.abs(y - up.y) <= 1 && Math.hypot(up.x - x, up.z - z) <= 3) return;
    const foot = this.pose(frame, this.cell("metal", { form: "foundation", cell: [3, 0], level: 0 }));
    const fx = foot.x / U, fz = foot.z / U;
    if (y < foot.y / U + 1.5 && Math.hypot(fx - x, fz - z) > 1.5) {
      return { kind: "go", x: fx, y: foot.y / U, z: fz, reach: 1, fly: false, words: `Going in to the stairs to place ${name}` };
    }
    return { kind: "go", ...up, reach: 1.5, fly: false, words: `Going up to place ${name}` };
  }

  /**
   * The places for a turret on the corners of the Tek hall's roof (base.ts TEK_ROOF), once it stands: on each corner's
   * slab, out toward its corner, with where he stands under it. `armed`: a turret stands there.
   */
  roofMounts(site: HomeSite): RoofMount[] {
    const { structs, reg } = this.ctx.world, frame = site.tek && site.fr ? structs.frames.get(site.fr) : undefined;
    const turret = reg.index.get("core:turret_auto");
    if (!frame || !turret) return [];
    const slabs = TEK_ROOF.map(p => ({ p, piece: this.cell("tek", p) }));
    const centres = slabs.map(({ piece }) => this.pose(frame, piece));
    const mx = centres.reduce((n, q) => n + q.x, 0) / centres.length, mz = centres.reduce((n, q) => n + q.z, 0) / centres.length;
    const out: RoofMount[] = [];
    for (const [i, { p, piece }] of slabs.entries()) {
      const floor = structs.refAt(frame.gid, piece.k0, piece.k1), at = centres[i]!, stand = this.upstairs(frame, piece);
      if (floor < 0 || !stand) continue;
      const x = at.x / U + Math.sign(at.x - mx) * ROOF_OUT, z = at.z / U + Math.sign(at.z - mz) * ROOF_OUT, top = structs.chunks[floor >>> 16]!.y[floor & 65535]!;
      const n = structs.query(x - 1, z - 1, x + 1, z + 1, this.found);
      let armed = false;
      for (let j = 0; j < n && !armed; j++) {
        const ref = this.found.refs[j]!, t = structs.chunks[ref >>> 16]!, k = ref & 65535;
        armed = (reg.stationBase[t.kind[k]!] || t.kind[k]) === turret && Math.hypot(t.x[k]! - x, t.z[k]! - z) < 0.5 && t.y[k]! > top;
      }
      out.push({ key: `${p.cell}`, floor, x, z, yaw: frame.yaw, stand, armed });
    }
    return out;
  }

  /** The walk up to set a turret on a corner of the hall's roof (roofMounts), or nothing once he is in reach of it. */
  toRoof(c: Client, site: HomeSite, m: RoofMount, name: string): ProductionStep | undefined {
    const frame = site.fr ? this.ctx.world.structs.frames.get(site.fr) : undefined;
    return frame ? this.climb(c, frame, m.stand, name) : blocked("My house is gone");
  }

  /** Whether the house is the Tek hall, under way or standing: judged by the hall's design (tekLayout). */
  isHall(site: HomeSite): boolean {
    return site.project === "tek" || !!site.hall;
  }

  /**
   * The walls of the hall's shell he takes down to set up again in Tek, a column at a time: the pieces of one side of one
   * cell up the metal house's two floors, a door with its frame, the four walls where the dino gateway goes (TEK_GATE). Each is his own and whole, one of them is of an older
   * tier, nothing of the hall's storeys stands over them, and taken down they bring down nothing but each other. A wall
   * under a slab (the front doorway, the two short ones in the middle) is left as it is: the slab would come down too.
   */
  swaps(c: Client, site: HomeSite): number[][] {
    const { world, records, fixtures, build } = this.ctx, { structs, reg } = world;
    const frame = site.fr ? structs.frames.get(site.fr) : undefined, me = records.byPid.get(c.pid);
    if (!me || !frame || frame.team !== me.team || !site.parts?.length || !this.isHall(site)) return [];
    const owned = new Set(site.parts), columns = new Map<string, BasePiece[]>(), out: number[][] = [];
    for (const p of tekLayout()) {
      if (!p.side || !SHELL.has(p.form)) continue;
      const key = `${p.cell}:${p.side}`;
      columns.set(key, [...columns.get(key) ?? [], p, ...(p as HomePiece).prior ?? []]);
    }
    const tek = this.book.tier[reg.index.get("core:wall_tek")!]!, falling = new Uint32Array(64);
    for (const pieces of columns.values()) {
      const refs = new Set<number>();
      let older = false, risen = false, whole = true;
      for (const p of pieces) {
        const { k0, k1 } = this.cell("tek", p), ref = structs.refAt(frame.gid, k0, k1);
        if (ref < 0 || refs.has(ref)) continue;
        if (p.level >= 2) risen = true;
        const t = structs.chunks[ref >>> 16]!, i = ref & 65535, kind = t.kind[i]!, rec = fixtures.find(ref);
        if (!rec || !owned.has(rec.pid) || t.owner[i] !== me.team || t.hp[i] !== reg.maxHp[kind] || build.inUse(ref)) whole = false;
        if (this.book.tier[kind]! < tek) older = true;
        refs.add(ref);
      }
      if (!older || risen || !whole || !refs.size) continue;
      let alone = true;
      for (const ref of refs) {
        const n = build.support.wouldFall(ref, falling);
        for (let i = 0; i < n && alone; i++) alone = refs.has(falling[i]!);
        if (n >= falling.length) alone = false;
      }
      if (alone) out.push([...refs].map(ref => fixtures.find(ref)!.pid));
    }
    return out;
  }

  /**
   * What of the house he takes down next for the Tek hall: the old partitions first, all of them; then, while the metal
   * house's floors are whole, one column of its shell (swaps); then the slabs over the hall's stairs. Nothing while a
   * piece of the floors he has is missing: the builder sets it up again first, in Tek.
   */
  takeDown(c: Client, site: HomeSite): number[] {
    const { world: { structs }, fixtures } = this.ctx, frame = site.fr ? structs.frames.get(site.fr) : undefined;
    if (!frame || !this.isHall(site) || site.tek || site.finished !== "metal") return [];
    const gut = this.surplus(c, site);
    if (gut.length) return gut;
    const lower = this.missing(frame, this.design(site.tier, false, site.porch, false, true).filter(p => !p.rise), site.parts, true);
    if (!lower || lower.length) return [];
    const column = this.swaps(c, site)[0];
    if (column) return column;
    const owned = new Set(site.parts);
    return tekOpenings().flatMap(p => {
      const { k0, k1 } = this.cell("metal", p), pid = fixtures.find(structs.refAt(frame.gid, k0, k1))?.pid;
      return pid && owned.has(pid) ? [pid] : [];
    });
  }

  /** Only his original partitions inside a finished house, with door leaves ahead of their frames. */
  surplus(c: Client, site: HomeSite): number[] {
    const { world, records, fixtures } = this.ctx, { structs, reg } = world;
    const tier = site.finished, frame = site.fr && structs.frames.get(site.fr), me = records.byPid.get(c.pid);
    if (!me || !frame || frame.carrier || frame.mount || frame.team !== me.team || !site.progressive ||
        !tier || tier === "wood" || !site.parts?.length || site.starter) return [];
    const owned = new Set(site.parts), house = this.design(tier), start = house[0]!;
    const anchor = structs.refAt(frame.gid, start.k0, start.k1);
    if (anchor < 0 || !owned.has(fixtures.find(anchor)?.pid ?? 0) || this.missing(frame, house, site.parts)?.length !== 0) return [];
    const doors: number[] = [], walls: number[] = [];
    for (const p of baseLayout(tier)) {
      if (!interiorPartition(tier, p)) continue;
      const cell = this.cell(tier, p), ref = structs.refAt(frame.gid, cell.k0, cell.k1);
      if (ref < 0) continue;
      const r = fixtures.find(ref), row = structs.chunks[ref >>> 16]!, slot = ref & 65535;
      if (!r || !owned.has(r.pid) || r.at !== ref || records.byPid.get(r.pid) !== r || row.owner[slot] !== me.team ||
          row.k0?.[slot] !== cell.k0 || row.k1?.[slot] !== cell.k1 || row.kind[slot] !== r.kind) continue;
      const kind = this.book.copied[r.kind]!, form = this.book.name[kind];
      if (form !== p.form && !(form === "wall" && p.form === "doorframe" && p.level)) continue;
      if (!["wood", "stone", "metal"].some(t => reg.index.get("core:" + form + "_" + t) === kind)) continue;
      (form === "door" ? doors : walls).push(r.pid);
    }
    return doors.concat(walls.reverse());
  }

  private pose(frame: Frame, piece: Piece) {
    const p = { x: 0, y: 0, z: 0, yaw: 0, tw: 0 };
    poseOf(frame, piece.k0, piece.k1, this.ctx.world.reg.forms, piece.kind, p);
    if (piece.offset) {
      const yaw = frame.yaw * Math.PI * 2 / YAW_UNITS;
      p.x += Math.round(Math.sin(yaw) * piece.offset * U);
      p.z += Math.round(Math.cos(yaw) * piece.offset * U);
    }
    return p;
  }

  // A new floor needs walking room. A harvested stump below step height can stay.
  private footing(x: number, y: number, z: number, clear?: { obstacle?: Obstacle }): boolean {
    const { world } = this.ctx, { nodeField, reg, structs, hf } = world;
    const r = 1.35, h = 2.5;
    // On a legal sloping plot the high edge can stand a little above the slab.
    const { stepUp: step, radius } = reg.move[reg.index.get("core:survivor")!]!;
    if (clear) y = Math.max(y, Math.min(y + step, groundUnder(hf, x, z, r)));
    if (placeFree(world, x, y, z, r, h)) return true;
    if (!clear || !nodeField || !capsuleFree({ structs, hf }, x, y, z, r, h) || world.unloaded?.meets(x, y, z, r, h)) return false;
    const { store, forms } = nodeField;
    const n = store.query(x - r, z - r, x + r, z + r, this.near);
    for (let i = 0; i < n; i++) {
      const ref = this.near.refs[i]!;
      if (!capsuleBox(store, ref, x, y, z, r, h, SKIN)) continue;
      const chunk = ref >>> 16, slot = ref & 65535, row = store.chunks[chunk]!, form = row.kind[slot]!;
      const rest = forms.depleted[form] ? form : forms.left[form]!;
      // Clear the slab but only require the remnant to leave a walkable centre.
      if (rest && !store.isSoft(rest) && row.y[slot]! + store.top[rest]! > y + step &&
          capsuleKind(store.parts, rest, row.x[slot]!, row.y[slot]!, row.z[slot]!, row.yaw[slot]!, row.twAt(slot), x, y, z, radius + .25, h, SKIN)) return false;
      if (forms.depleted[form]) continue;
      const def = reg.defs[nodeField.standing(chunk, slot)];
      if (def?.type !== "node" || def.material !== "stone" && def.material !== "wood" ||
          !def.yields.some(yielded => yielded.item === "core:" + def.material && yielded.max > 0)) return false;
      clear.obstacle ??= { node: chunk * 256 + slot, material: def.material };
    }
    return true;
  }

  private space(frame: Frame, pieces: Piece[], clear?: { obstacle?: Obstacle }): boolean {
    const { world, build } = this.ctx, { hf, structs, reg, claims } = world;
    const site = { structs, tables: reg, heightAt: (x: number, z: number) => hf.heightAt(x, z) };
    for (const p of pieces) {
      if (!p.kind || validatePlan(site, p.kind, frame.team, frame, p.k0, p.k1, NaN, NaN, NaN, this.verdict) !== RESULT_OK) return false;
      const { x: ux, y: uy, z: uz, yaw } = this.verdict.pose;
      const x = ux / U, y = uy / U, z = uz / U;
      if (x <= 2 || z <= 2 || x >= hf.sizeX - 2 || z >= hf.sizeZ - 2 || clearFault(world, p.kind, x, y, z, yaw) || build.keepClear.ask(x, z)) return false;
      const foundation = this.book.name[p.kind] === "foundation";
      if (!foundation && !clear) continue;
      const floor = frame.oy / U;
      if (hf.waterTop(x, floor, z) >= floor || claims.enemyNear(frame.team, x, z, ENEMY_FOUNDATION, ENEMY_PILLAR)) return false;
      if (foundation && !this.footing(x, floor, z, clear)) return false;
    }
    return true;
  }

  /** Open ground beside a cell he stands in, that he can walk to: the nearest of eight places around it. */
  private stepOff(c: Client, x: number, z: number): { x: number; y: number; z: number } | undefined {
    const { world, led } = this.ctx, { hf, ents } = world, r = 3.2;
    const around = Array.from({ length: 8 }, (_, i) => ({ x: x + Math.sin(i * Math.PI / 4) * r, z: z + Math.cos(i * Math.PI / 4) * r }));
    const from = (p: { x: number; z: number }) => Math.hypot(p.x - ents.x[c.ent]!, p.z - ents.z[c.ent]!);
    for (const p of around.sort((a, b) => from(a) - from(b))) {
      const y = hf.heightAt(p.x, p.z);
      if (hf.waterTop(p.x, y, p.z) >= y || !placeFree(world, p.x, y, p.z, .5, 2) || !led.reachable(c, p.x, y, p.z, .6)) continue;
      return { x: p.x, y, z: p.z };
    }
  }

  private porch(tier: Tier | "thatch"): Piece[] {
    const deck = (z: number) => this.cell(tier, { form: "foundation", cell: [1, z], level: 0 });
    // A full flight rises three metres. A side slope leaves the road clear.
    const slope = this.cell(tier === "wood" ? "thatch" : tier, { form: "roof", cell: [2, 2], level: -.5, up: "w" });
    return [deck(1), deck(2), slope];
  }

  private plot(site: HomeSite, team: number): Plot | null {
    const { reg, hf } = this.ctx.world;
    const pieces = site.progressive ? this.design(site.tier) : this.room(site, 2), foundation = pieces[0]!.kind;
    const addition = site.progressive ? this.design("metal") : this.room(site, 3);
    const pose = { x: 0, y: 0, z: 0, yaw: 0 }, origin = { ox: 0, oy: 0, oz: 0 };
    const step = reg.move[reg.index.get("core:survivor")!]!.stepUp;
    const ground = (x: number, z: number) => groundUnder(hf, x, z, .55);
    const porchParts = site.progressive ? this.porch(site.tier) : undefined, ramp = this.ctx.tune.RampOverMetres;
    const entry = site.progressive ? this.cell(site.tier, { cell: [1, 0], form: "foundation", level: 0 }) : pieces[0]!;
    const starter = site.progressive && site.starter ? [this.cell("thatch", { cell: [0, 0], form: "foundation", level: 0 })] : undefined;
    let fallback: Plot | null = null, single: Plot | null = null;
    const stone = site.progressive ? this.design("stone") : undefined;
    for (const distance of [4, 7, 10]) for (const side of [0, -5, 5]) for (let i = 0; i < 4; i++) {
      const dx = [0, 1, 0, -1][i]!, dz = [1, 0, -1, 0][i]!;
      const x = site.x + distance * dx + side * dz, z = site.z + distance * dz - side * dx;
      if (!(x > 2 && z > 2 && x < hf.sizeX - 2 && z < hf.sizeZ - 2)) continue;
      if (this.ctx.world.claims.enemyNear(team, x, z, ENEMY_FOUNDATION, ENEMY_PILLAR) || this.ctx.build.keepClear.ask(x, z)) continue;
      if (!freePose((gx, gz) => hf.heightAt(gx, gz), reg, foundation, x, z, i * YAW_UNITS / 4, 0, pose)) continue;
      baseOrigin(reg.forms, foundation, pose.x, pose.y, pose.z, pose.yaw, origin);
      const frame: Plot = new Frame(GID_UNMADE, origin.ox, origin.oy, origin.oz, pose.yaw, team);
      const aisle = this.pose(frame, entry), ax = aisle.x / U, az = aisle.z / U;
      const front = ground(ax - dx * 2, az - dz * 2);
      const max = site.progressive ? LIFT_MAX : 0;
      for (let lift = 0; lift <= max; lift++) {
        frame.oy = origin.oy + lift * LIFT_STEP;
        const floor = frame.oy / U;
        // A separate cache can serve a cramped site while we look for the house.
        const beside = ground(x - dx * 2, z - dz * 2);
        // He walks onto the first floor: it has no ramp of its own.
        if (!single && !fallback && starter && floor - beside <= ramp && beside - floor <= step &&
            this.space(frame, starter) && placeFree(this.ctx.world, x - dx * 2, floor, z - dz * 2, .5, 2)) {
          single = new Frame(GID_UNMADE, origin.ox, frame.oy, origin.oz, pose.yaw, team);
          single.lift = lift;
          single.standalone = true;
        }
        const porch = floor - front > (site.progressive ? ramp : step - .05);
        if (front - floor > step || porch && !site.progressive) continue;
        if (porch) {
          const px = ax - dx * 6 - dz * 4.5, pz = az - dz * 6 + dx * 4.5;
          const toe = ground(px, pz);
          if (floor - toe > 1.5 || toe > floor || !placeFree(this.ctx.world, px, toe + .05, pz, .55, 2)) continue;
        } else if (![2, 3, 4].every(d => {
          const fx = ax - dx * d, fz = az - dz * d;
          return placeFree(this.ctx.world, fx, ground(fx, fz) + .05, fz, .55, 2);
        })) continue;
        const clear: { obstacle?: Obstacle } = {};
        if (!this.space(frame, pieces, site.progressive ? clear : undefined)) continue;
        if (porch && porchParts && !this.space(frame, porchParts)) continue;
        frame.lift = lift;
        if (porch) frame.porch = true;
        const later = this.space(frame, addition);
        frame.grade = !later ? stone && this.space(frame, stone) ? 2 : 1
          : site.progressive && !this.space(frame, this.design("metal", true)) ? 3 : clear.obstacle ? 4 : WHOLE;
        if (frame.grade === WHOLE) return frame;
        if (frame.grade > (fallback?.grade ?? 0)) fallback = frame;
        break;
      }
    }
    return fallback ?? single;
  }

  /**
   * Looks a few places a turn for ground that takes the whole ladder, nearest first. undefined while it looks,
   * then the best ground found, or null where nothing can be built.
   */
  survey(c: Client, site: HomeSite, s: Survey): Ground | null | undefined {
    const { world, records } = this.ctx, { hf, claims } = world;
    const me = records.byPid.get(c.pid);
    if (!me || c.ent < 0) return null;
    for (let tests = 0, looks = 0; tests < 3 && looks < 24; looks++) {
      const at = surveyed[s.index++];
      if (!at || Math.hypot(at[0], at[1]) > this.ctx.tune.SurveyMetres + 1) return s.best ?? null;
      const x = s.x + at[0], z = s.z + at[1];
      if (x < 16 || z < 16 || x > hf.sizeX - 16 || z > hf.sizeZ - 16) continue;
      if (s.skip.some(p => Math.hypot(p.x - x, p.z - z) < SURVEY_GAP)) continue;
      if (claims.enemyNear(me.team, x, z, ENEMY_FOUNDATION, ENEMY_PILLAR)) continue;
      const y = hf.heightAt(x, z);
      if (hf.waterTop(x, y, z) >= y || !placeFree(world, x, y, z, .6, 2)) continue;
      tests++;
      const grade = this.plot({ ...site, x, z }, me.team)?.grade ?? 0;
      if (grade > (s.best?.grade ?? 0)) s.best = { x, y, z, grade };
      if (grade === WHOLE) return s.best;
    }
  }

  // Only reuse a complete, compatible house at the selected home.
  private existing(site: HomeSite, team: number): Frame | null {
    const { structs } = this.ctx.world;
    const { x, z } = site;
    const n = structs.query(x - 4, z - 4, x + 4, z + 4, this.near), seen = new Set<number>();
    const pieces = this.room(site, 2), singleDoor = this.room({ ...site, adopted: true }, 2);
    for (let i = 0; i < n; i++) {
      const fr = structs.frameAt(this.near.refs[i]!);
      if (!fr || seen.has(fr)) continue;
      seen.add(fr);
      const frame = structs.frames.get(fr);
      if (!frame || frame.team !== team || frame.carrier) continue;
      const adopted = this.missing(frame, pieces)?.length !== 0;
      if (adopted && this.missing(frame, singleDoor)?.length !== 0) continue;
      const centre = this.pose(frame, pieces[0]!);
      if (Math.hypot(x - centre.x / U, z - centre.z / U) > 6) continue;
      site.fr = fr;
      site.adopted = adopted;
      return frame;
    }
    return null;
  }

  private shelf(frame: Frame, pieces: Piece[], upgrading: boolean, kind = this.ctx.world.reg.index.get("core:storage_box")!): Piece | null {
    const { reg, hf, structs } = this.ctx.world;
    const site = { structs, tables: reg, heightAt: (x: number, z: number) => hf.heightAt(x, z) };
    // An upgrade can fit another box along each window, leaving the through aisle free.
    for (const offset of upgrading ? [0, .95, -.95] : [0]) for (const p of pieces) {
      if (!p.storage) continue;
      const floor = structs.refAt(frame.gid, p.k0, p.k1);
      if (floor < 0) continue;
      const pos = this.pose(frame, { ...p, offset });
      if (restPose(structs, reg, floor, kind, pos.x / U, pos.z / U, frame.yaw, pos)
        && validateFree(site, kind, pos, NaN, NaN, NaN, this.verdict, frame) === RESULT_OK) return { ...p, floor, offset };
    }
    return null;
  }

  private totals(missing: Piece[], box = this.ctx.world.reg.index.get("core:storage_box")!): Map<number, number> {
    const { reg } = this.ctx.world;
    const totals = new Map<number, number>();
    for (const part of missing) {
      const key = reg.pieceItem[part.kind]!;
      totals.set(key, (totals.get(key) ?? 0) + 1);
    }
    if (box) totals.set(reg.pieceItem[box]!, 1);
    return totals;
  }

  private floor(c: Client, spot: { x: number; z: number; y?: number }, kind = this.ctx.world.reg.index.get("core:storage_box")!) {
    const { world, records } = this.ctx, { structs, reg, hf } = world;
    const me = records.byPid.get(c.pid);
    if (!me) return;
    const { x, z } = spot, y = spot.y ?? hf.heightAt(x, z);
    const site = { structs, tables: reg, heightAt: (x: number, z: number) => hf.heightAt(x, z) };
    const n = structs.query(x - 1, z - 1, x + 1, z + 1, this.near);
    let best: { floor: number; yaw: number; y: number } | undefined;
    for (let i = 0; i < n; i++) {
      const floor = this.near.refs[i]!, frame = structs.frames.get(structs.frameAt(floor));
      if (!frame || frame.carrier || !world.trust.sameTribe(frame.team, me.team)) continue;
      const pos = { x: 0, y: 0, z: 0, yaw: 0 };
      if (!restPose(structs, reg, floor, kind, x, z, frame.yaw, pos)) continue;
      const top = pos.y / U - reg.halfY[kind]!;
      if (spot.y !== undefined && Math.abs(top - y) > 1.2 || best && Math.abs(top - y) >= Math.abs(best.y - y)) continue;
      if (validateFree(site, kind, pos, NaN, NaN, NaN, this.verdict, frame) === RESULT_OK) best = { floor, yaw: frame.yaw, y: top };
    }
    return best;
  }

  mark(c: Client, spot: { x: number; z: number; y?: number }): string {
    const floor = this.floor(c, spot);
    if (!floor) return "Mark a clear spot on your tribe's floor for the new box";
    spot.y = floor.y;
    return "";
  }

  storage(c: Client, spot: { x: number; z: number; y?: number }, kind = this.ctx.world.reg.index.get("core:storage_box")!, aside = -1.8): HomeStep {
    const { world, records, items, build, fixtures } = this.ctx, { reg, ents } = world;
    const me = records.byPid.get(c.pid), where = this.floor(c, spot, kind);
    if (!where || !me) return blocked("The marked floor is gone or occupied");
    const item = reg.pieceItem[kind]!;
    const vault = kind === reg.index.get("core:vault");
    if (!items.inv(me).total(item)) return { kind: "need", item, amount: 1, bill: [{ item, count: 1 }], words: vault ? "Preparing a vault" : "Preparing a storage box" };
    const { x, z } = spot, dx = ents.x[c.ent]! - x, dz = ents.z[c.ent]! - z;
    const flat = Math.hypot(dx, dz);
    if (flat < 1.1) {
      const yaw = where.yaw * Math.PI * 2 / YAW_UNITS;
      const to = this.clearOf(x, z, x + Math.cos(yaw) * aside, where.y, z - Math.sin(yaw) * aside, 1.1);
      return { kind: "go", x: to.x, y: to.y, z: to.z, reach: WALKER_REACH, words: "Stepping aside for the box" };
    }
    if (Math.hypot(flat, where.y - ents.y[c.ent]!) > PLACE_REACH - 1) {
      return { kind: "go", x, y: where.y, z, reach: 3, words: "Approaching the marked floor" };
    }
    const w = new BitWriter(32);
    writeRest(w, reg.places[item]!.indexOf(kind), where.floor, Math.round(x * U), Math.round(z * U), where.yaw, item);
    const code = build.place(c, new BitReader(w.bytes()));
    if (code === RESULT_RATE) return { kind: "wait", words: "Waiting for the next building turn" };
    if (code === RESULT_ENEMY_NEAR) return blocked("Another tribe controls this plot");
    if (code !== RESULT_OK) return blocked("I cannot place storage on the marked floor");
    return { kind: "box", pid: fixtures.ensure(build.last).pid, words: vault ? "Another vault is ready" : "Storage ready on the marked floor" };
  }

  private bench(frame: Frame, site: HomeSite, kind: number, slot: { row: number; side: number; along: number }) {
    const { world, build } = this.ctx, { reg, hf, structs, claims } = world;
    const aisle = site.progressive
      ? [0, 1, 2].map(row => this.cell(site.tier, { cell: [slot.side > 0 ? 0 : 2, -row], form: "foundation", level: 0 }))
      : this.room(site, 2).filter(p => this.book.name[p.kind] === "foundation" && !p.storage);
    const first = this.pose(frame, aisle[0]!);
    const yaw = frame.yaw * Math.PI * 2 / YAW_UNITS, cos = Math.cos(yaw), sin = Math.sin(yaw);
    const checks = { structs, tables: reg, heightAt: (x: number, z: number) => hf.heightAt(x, z) };
    const tryAt = (side: number, along: number, floor = -1) => {
      const x = first.x / U + side * cos + along * sin, z = first.z / U - side * sin + along * cos;
      if (!(x > 2 && z > 2 && x < hf.sizeX - 2 && z < hf.sizeZ - 2)) return;
      const pos = { x: 0, y: 0, z: 0, yaw: 0 }, facing = frame.yaw + YAW_UNITS / 4;
      if (floor >= 0 ? !restPose(structs, reg, floor, kind, x, z, facing, pos)
        : !freePose(checks.heightAt, reg, kind, x, z, facing, 0, pos)) return;
      const y = pos.y / U - reg.halfY[kind]!;
      if (hf.waterTop(x, y, z) >= y || claims.enemyNear(frame.team, x, z, ENEMY_FOUNDATION, ENEMY_PILLAR)) return;
      if (validateFree(checks, kind, pos, NaN, NaN, NaN, this.verdict, floor >= 0 ? frame : null) !== RESULT_OK) return;
      if (clearFault(world, kind, x, pos.y / U, z, pos.yaw) || build.keepClear.ask(x, z)) return;
      if (floor < 0 && !placeFree(world, x, groundUnder(hf, x, z, .9), z, .9, 2)) return;
      const stand = site.progressive && slot.side > 0 ? -1.5 : 1.5;
      const ax = x + stand * cos, az = z - stand * sin, ay = floor < 0 ? groundUnder(hf, ax, az, .45) : y;
      if (Math.abs(ay - y) > .5 || hf.waterTop(ax, ay, az) >= ay || !placeFree(world, ax, ay, az, .45, 2)) return;
      return { pos, floor, x, y, z, ax, ay, az };
    };
    if (frame.gid !== GID_UNMADE) {
      const p = aisle[slot.row]!, floor = structs.refAt(frame.gid, p.k0, p.k1);
      if (floor >= 0) {
        const spot = tryAt(slot.side, slot.along, floor);
        if (spot) return spot;
      }
    }
    if (site.progressive) return;
    // The first metal floor may itself need a smithy. Keep the entry and future extensions clear.
    for (const along of [0, 2, 4]) {
      const spot = tryAt(6.5, along);
      if (spot) return spot;
    }
  }

  // A walk to a station against the wall can end on the wrong side of the wall.
  approach(c: Client, site: HomeSite, station: EntityRecord) {
    const { world, records, fixtures } = this.ctx, { structs, reg } = world;
    const frame = site.fr && structs.frames.get(site.fr), me = records.byPid.get(c.pid);
    if (!frame || frame.carrier || !me || frame.team !== me.team || station.at < 0 || fixtures.find(station.at) !== station
      || structs.deck.at(station.at)?.fr !== frame.gid) return;
    const yaw = frame.yaw * Math.PI * 2 / YAW_UNITS;
    const stand = site.progressive && reg.stationBase[station.kind] === reg.index.get("core:campfire") ? -1.5 : 1.5;
    const x = station.x + stand * Math.cos(yaw), z = station.z - stand * Math.sin(yaw);
    const y = station.y - reg.halfY[station.kind]!;
    if (placeFree(world, x, y, z, .45, 2)) return { x, y, z };
  }

  /**
   * Where to send him so he stands at least `clear` metres from (x, z) on the side of (ax, az). The walker ends a trip
   * within WALKER_REACH of its goal, so a goal nearer than that is answered without a step. `far` says whether there is
   * room for such a goal; without it the point is the standing place itself.
   */
  private clearOf(x: number, z: number, ax: number, ay: number, az: number, clear: number) {
    const r = (clear + WALKER_REACH + .1) / Math.hypot(ax - x, az - z), px = x + (ax - x) * r, pz = z + (az - z) * r;
    const far = placeFree(this.ctx.world, px, ay, pz, .45, 2);
    return far ? { x: px, y: ay, z: pz, far } : { x: ax, y: ay, z: az, far };
  }

  supports(kind: number, site?: HomeSite): boolean {
    return (site?.progressive ? workshop : benches).has(this.ctx.world.reg.ids[kind]!);
  }

  /** Whether a finished home has a place for a station of this kind: a bench indoors, or the yard for one that may stand there. */
  stands(kind: number, site?: HomeSite): boolean {
    return this.supports(kind, site) || !!site?.finished && YARD_STATIONS.has(this.ctx.world.reg.ids[kind]!);
  }

  station(c: Client, site: HomeSite, kind: number): HomeStep {
    const { world, records, items, progression, build, fixtures } = this.ctx, { reg, structs, ents } = world;
    const me = records.byPid.get(c.pid);
    if (!me || c.ent < 0) return blocked("I need a survivor to build");
    const slot = (site.progressive ? workshop : benches).get(reg.ids[kind]!);
    if (!slot) return blocked("I cannot build that station");
    const frame = site.fr ? structs.frames.get(site.fr) : this.existing({ ...site }, me.team) ?? this.plot(site, me.team);
    if (!frame || frame.team !== me.team || frame.carrier) return blocked("I need a clear plot or a house of ours on solid ground");
    const item = reg.pieceItem[kind]!, name = progression.made(item);
    const spot = this.bench(frame, site, kind, slot);
    if (!spot) return blocked(`I need a clear, dry spot at home for ${name}`);
    if (!items.inv(me).total(item)) return { kind: "need", item, amount: 1, bill: [{ item, count: 1 }], words: `Preparing ${name}` };
    const { x, y, z, ax, ay, az, floor, pos } = spot;
    const flat = Math.hypot(x - ents.x[c.ent]!, z - ents.z[c.ent]!);
    const aside = this.clearOf(x, z, ax, ay, az, 1.3);
    // With no room past the standing place, as near as the walker brings him has to do.
    const settled = !aside.far && Math.hypot(ax - ents.x[c.ent]!, az - ents.z[c.ent]!) <= WALKER_REACH;
    const stepClear: HomeStep = { kind: "go", x: aside.x, y: aside.y, z: aside.z, reach: WALKER_REACH, words: `Stepping clear of ${name}` };
    if (flat < 1.3 && !settled) return stepClear;
    if (Math.hypot(flat, y - ents.y[c.ent]!) > PLACE_REACH - 1) {
      if (flat < 5) return blocked("The station site is out of vertical reach");
      return { kind: "go", x, y, z, reach: 6, words: `Approaching home to place ${name}` };
    }
    // He places it from the aisle side, a metre or more out from it toward its standing place. From a slot in the
    // stations' row it would wall him in.
    const out = ((ents.x[c.ent]! - x) * (ax - x) + (ents.z[c.ent]! - z) * (az - z)) / Math.hypot(ax - x, az - z);
    if (out < AISLE_OUT && !settled) return stepClear;
    const w = new BitWriter(32), variant = reg.places[item]!.indexOf(kind);
    if (floor >= 0) writeRest(w, variant, floor, pos.x, pos.z, pos.yaw, item);
    else writeNew(w, variant, pos.x, pos.z, pos.yaw, 0, item);
    const code = build.place(c, new BitReader(w.bytes()));
    if (code === RESULT_RATE) return { kind: "wait", words: "Waiting for the next building turn" };
    if (code === RESULT_LIMIT) return blocked("This house has reached a building limit");
    if (code === RESULT_BODY) return blocked(`Someone is in the way of ${name}`);
    if (code === RESULT_ENEMY_NEAR) return blocked("Another tribe controls this plot");
    if (code !== RESULT_OK) return refused(name, code);
    const fixture = fixtures.ensure(build.last);
    if (site.progressive && kind === reg.index.get("core:campfire")) site.campfire = fixture.pid;
    return { kind: "wait", words: `Placed ${name} at home` };
  }

  private spareFloor(c: Client, site: HomeSite, team: number, box?: number) {
    const { structs, hf, reg, trust } = this.ctx.world, { x, z } = site;
    const n = structs.query(x - 6, z - 6, x + 6, z + 6, this.near);
    const spots = [];
    for (let i = 0; i < n; i++) {
      const ref = this.near.refs[i]!, t = structs.chunks[ref >>> 16]!, slot = ref & 65535;
      const kind = t.kind[slot]!, role = reg.role[kind];
      if (role !== ROLE_FOUNDATION && role !== ROLE_CEILING || !trust.sameTribe(team, t.owner[slot]!)) continue;
      const px = t.x[slot]!, pz = t.z[slot]!, y = t.y[slot]! + reg.halfY[kind]!;
      const distance = Math.hypot(px - x, pz - z);
      if (distance <= 6 && Math.abs(hf.heightAt(px, pz) - y) < 1.2 && hf.waterTop(px, y, pz) < y) {
        spots.push({ x: px, y, z: pz, distance });
      }
    }
    return spots.sort((a, b) => a.distance - b.distance).find(spot => this.floor(c, spot, box));
  }

  private row(frame: Frame, site: HomeSite, box?: number) {
    const { structs, reg } = this.ctx.world;
    for (let z = 0; z < MAX_DEPTH; z++) {
      const floor = this.room(site, Math.max(2, z + 1))[z === 1 ? 3 : 1]!;
      const ref = frame.gid === GID_UNMADE ? -1 : structs.refAt(frame.gid, floor.k0, floor.k1);
      if (ref < 0) {
        const kind = reg.index.get("core:foundation_thatch")!;
        const missing = [{ ...floor, kind }];
        if (z && !this.space(frame, missing)) return "The next floor needs clear, level ground";
        return { frame, depth: 2, missing, shelf: null };
      }
      const shelf = this.shelf(frame, [floor], true, box);
      if (shelf) return { frame, depth: 2, missing: [], shelf };
    }
    return "The storage row has reached the building limit";
  }

  // The thatch shell uses exactly the wood home's slots. While wood is out of reach, build a room around
  // the first box. A complete shell leaves the wood stage open, and every piece can be upgraded in place.
  private shelter(c: Client, site: HomeSite, frame: Frame, wood: number, fire?: number): Piece[] | undefined {
    const { records, progression } = this.ctx, me = records.byPid.get(c.pid);
    // On boosted worlds wood unlocks while the first batch is still being made.
    if ((progression.rules?.num("XPMultiplier") ?? 1) > 1) return;
    if (!me || me.inv?.total(wood) || site.boxes.some(pid => records.byPid.get(pid)?.inv?.total(wood))) return;
    const learning = new Learning(this.ctx), policy = me.part(EE)?.engram ?? "auto";
    const floor = learning.quote(me, [wood], policy, undefined, true);
    if (!floor.train) return;
    const pieces = this.missing(frame, this.design("thatch", false, site.porch, !!fire), site.parts);
    if (!pieces || !pieces.length && !fire) return;
    const quote = learning.quote(me, this.totals(pieces, fire ?? 0).keys(), policy);
    if (!quote.why && (!quote.ask || policy === "auto")) return pieces;
  }

  private growth(c: Client, site: HomeSite, team: number): HomePlan | string {
    const { world, records, fixtures, build } = this.ctx, { structs, reg } = world;
    const frame = site.fr ? structs.frames.get(site.fr) : this.plot(site, team);
    if (!frame) return site.fr ? "My house is gone" : NO_PLOT;
    if (frame.team !== team || frame.carrier) return "I need a house of ours on solid ground";
    const outpost = site.project === "outpost";
    if (outpost && (!site.fr || site.starter || site.tier === "wood" || site.finished !== site.tier)) return "Finish a stone house first";
    if (site.project && !outpost && site.finished !== "metal") return "Finish the metal house first";
    const hall = this.isHall(site);
    const house = this.design(site.tier, false, site.porch, false, hall), corner = house[0]!;
    const pieces = site.starter ? [{ ...corner, kind: reg.index.get("core:foundation_thatch")! }]
      : site.project === "compound" ? [...house, ...this.design("metal", true, site.porch)] : house;
    // In the hall what stands of an older tier counts as built: the game makes nothing Tek in its place (takeDown).
    let missing = frame.gid === GID_UNMADE ? pieces : this.missing(frame, pieces, site.parts, hall);
    if (!missing) return "A changed piece occupies the next part of the base";
    // The storeys go up over floors that are whole: a wall set up again in Tek comes first.
    if (hall) missing = [...missing.filter(p => !p.rise), ...missing.filter(p => p.rise)];
    if (site.project === "compound") missing = missing.filter(p => !this.gaps.has(gapKey(frame.gid, p)));
    const present = (pid: number | undefined, kind: number) => {
      const r = pid && records.byPid.get(pid);
      return !!r && r.at >= 0 && (r.kind === kind || reg.stationBase[r.kind] === kind) && fixtures.find(r.at) === r
        && structs.deck.at(r.at)?.fr === frame.gid && build.keeps(c, r.at);
    };
    const vault = site.project === "vault", vaultKind = reg.index.get("core:vault")!;
    const large = reg.index.get("core:storage_large")!, small = reg.index.get("core:storage_box")!;
    const existingBox = present(site.vault, vaultKind) ? site.vault : vault ? undefined
      : site.boxes.find(pid => present(pid, large) || present(pid, small) || present(pid, vaultKind));
    const box = existingBox ? 0 : vault ? vaultKind : this.container(c, undefined, !!site.starter);
    const fire = reg.index.get("core:campfire")!;
    const campfire = !site.starter && !present(site.campfire, fire) ? fire : undefined;
    const shelter = site.tier === "wood" && !site.starter && !site.finished && existingBox
      ? this.shelter(c, site, frame, reg.pieceItem[corner.kind]!, campfire) : undefined;
    if (shelter) missing = shelter;
    const clear: { obstacle?: Obstacle } = {};
    if (outpost) {
      if (missing.length) return "Repair the house before extending the road";
      const ref = structs.refAt(frame.gid, corner.k0, corner.k1);
      if (!site.parts?.includes(fixtures.find(ref)?.pid ?? 0) || !build.keeps(c, ref)) return "I need my own starter floor to extend this house";
      let yard = this.designs.get("outpost");
      if (!yard) this.designs.set("outpost", yard = outpostLayout().map(p => this.cell("stone", p)));
      const extension = this.missing(frame, yard, site.parts);
      if (!extension || !this.space(frame, extension, clear)) return "Clear the ground in front of the house for the outpost";
      missing.push(...extension);
    } else if (world.nodeField && missing[0] && !missing[0].upgrade && this.book.name[missing[0].kind] === "foundation") {
      if (!this.space(frame, [missing[0]], clear)) return "I need clear ground for the next home floor";
    }
    let shelf: Piece | null = null;
    if (!missing.length && !existingBox) {
      const p = vault ? this.cell(site.tier, { ...vaultLayout()[0]!, form: "foundation" }) : corner;
      shelf = this.shelf(frame, [{ ...p, storage: true }], false, box);
      if (!shelf) return vault ? "Clear the vault space inside the first room" : "Clear space for the starter box";
    }
    return { frame, depth: site.tier === "wood" ? 3 : site.tier === "stone" ? 5 : 6, missing, shelf, box, existingBox, campfire, shelter: !!shelter, obstacle: clear.obstacle };
  }

  private plan(c: Client, site: HomeSite, team: number, box?: number): HomePlan | string {
    if (site.progressive) return this.growth(c, site, team);
    const { structs } = this.ctx.world;
    if (site.starter) site.corner = true;
    const frame = site.fr ? structs.frames.get(site.fr) : (!site.starter && this.existing(site, team)) || this.plot(site, team);
    if (!frame) return site.fr ? "My house is gone" : "I need a clear, level 2×2 plot near home";
    if (frame.team !== team || frame.carrier) return "I need a house of ours on solid ground";
    if (site.starter) return this.row(frame, site, box);
    const upgrading = !!site.finished && tierOf[site.tier] > tierOf[site.finished];
    let depth = upgrading ? 2 : site.depth ?? 2;
    let pieces = this.room(site, depth);
    let missing = frame.gid === GID_UNMADE ? pieces : this.missing(frame, pieces, site.parts, depth > 2);
    if (!missing) return "Another structure occupies the next part of the house";
    let shelf: Piece | null = null;
    if (!missing.length && upgrading && site.depth && site.depth > depth) {
      depth = site.depth;
      pieces = this.room(site, depth);
      missing = this.missing(frame, pieces, site.parts, true);
      if (!missing) return "Another structure occupies the storage wing";
    }
    if (!missing.length) {
      shelf = this.shelf(frame, pieces, upgrading || !!site.corner, box);
      if (!shelf) {
        if (depth >= MAX_DEPTH) return "The house has reached the edge of its building grid";
        pieces = this.room(site, ++depth);
        missing = this.missing(frame, pieces, site.parts, true);
        if (!missing || !this.space(frame, missing)) return "I need a clear 2×1 strip behind the house to extend it";
        if (!missing.length) shelf = this.shelf(frame, pieces, false, box);
      }
    }
    return { frame, depth, missing, shelf };
  }

  private cost(plan: HomePlan, box?: number): Map<number, number> {
    const bill = this.totals(plan.missing, plan.box ?? box);
    if (plan.campfire) bill.set(this.ctx.world.reg.pieceItem[plan.campfire]!, 1);
    return bill;
  }

  status(c: Client, site: HomeSite): { ready: boolean; missing: number; blocked?: string; stage?: string } {
    const me = this.ctx.records.byPid.get(c.pid);
    const plan = me ? this.plan(c, { ...site }, me.team) : "I need a survivor to build";
    if (typeof plan === "string") return { ready: false, missing: 0, blocked: plan };
    const missing = plan.missing.length + Number(!plan.existingBox) + Number(!!plan.campfire);
    if (plan.shelter) return { ready: false, missing, stage: plan.campfire ? "Thatch 2×2 cover" : "Thatch 3×3" };
    return { ready: missing === 0, missing };
  }

  bill(c: Client, site: HomeSite, box?: number): Map<number, number> {
    const me = this.ctx.records.byPid.get(c.pid);
    if (!me) return new Map();
    if (!site.progressive && site.starter && !site.fr && this.spareFloor(c, site, me.team, box)) return this.totals([], box);
    const plan = this.plan(c, { ...site }, me.team, box);
    return typeof plan === "string" ? new Map() : this.cost(plan, box);
  }

  /** What sets down the first `most` pieces a house that stands still wants, in the order they go up. */
  ahead(c: Client, site: HomeSite, most: number): Supplies {
    const me = this.ctx.records.byPid.get(c.pid), { pieceItem } = this.ctx.world.reg;
    if (!me || site.starter || !site.fr) return [];
    const plan = this.plan(c, { ...site }, me.team);
    if (typeof plan === "string" || plan.shelter) return [];
    if (!plan.missing.length) return plan.shelf && plan.box ? [{ item: pieceItem[plan.box]!, count: 1 }] : [];
    return [...this.totals(plan.missing.slice(0, most), 0)].map(([item, count]) => ({ item, count }));
  }

  container(c: Client, policy?: EngramPolicy, starter = false): number {
    const { records, world, progression } = this.ctx, { reg } = world;
    const me = records.byPid.get(c.pid), large = reg.index.get("core:storage_large"), small = reg.index.get("core:storage_box")!;
    if (!me || !large) return small;
    const item = reg.pieceItem[large]!, basic = reg.pieceItem[small]!, bag = me.inv;
    if (bag?.total(item)) return large;
    if (starter && bag?.total(basic)) return small;
    const learning = new Learning({ world, progression });
    policy ??= me.part(EE)?.engram;
    if (learning.quote(me, [item], policy).why) return small;
    // Unload now if the first box is ready and the larger one would take another trip.
    if (starter && bag) {
      const ready = (id: number) => {
        const def = reg.defs[id];
        return def?.type === "item" && def.craft?.needs.every(n => bag.total(reg.index.get(n.item)!) >= n.count);
      };
      if (!ready(item) && ready(basic) && !learning.quote(me, [basic], policy).why) return small;
    }
    return large;
  }

  /** The boxes he may put down, the one he would rather have first. With the store full a small one goes where no large one fits. */
  private containers(c: Client, policy: EngramPolicy | undefined, full: boolean): number[] {
    const best = this.container(c, policy), small = this.ctx.world.reg.index.get("core:storage_box")!;
    return full && best !== small ? [best, small] : [best];
  }

  private spareShelf(c: Client, site: HomeSite, kind: number, extend: boolean): HomePlan | { x: number; y: number; z: number; aside: number } | undefined {
    const { records, world, build } = this.ctx, { structs, reg, hf, claims } = world;
    const frame = site.fr && structs.frames.get(site.fr), me = records.byPid.get(c.pid);
    if (!site.progressive || !frame || frame.carrier || !me || c.ent < 0 || frame.team !== me.team) return;
    const vault = kind === reg.index.get("core:vault");
    if (vault && (frame.mount || site.tier !== "metal" || site.finished !== "metal" || site.starter || !site.vault ||
        !this.status(c, { ...site, project: "vault" }).ready)) return;
    const yaw = frame.yaw * Math.PI * 2 / YAW_UNITS, cos = Math.cos(yaw), sin = Math.sin(yaw);
    const y = frame.oy / U;
    for (const [col, row, side, along] of vault ? vaultShelves : shelves) {
      const tile = this.cell(site.tier, { form: "foundation", cell: [col, row], level: 0 });
      const floor = structs.refAt(frame.gid, tile.k0, tile.k1);
      if (floor < 0 || !build.keeps(c, floor)) continue;
      const p = this.pose(frame, tile);
      const x = p.x / U + cos * side + sin * along, z = p.z / U - sin * side + cos * along;
      if (hf.waterTop(x, y, z) >= y || claims.enemyNear(frame.team, x, z, ENEMY_FOUNDATION, ENEMY_PILLAR)) continue;
      if (clearFault(world, kind, x, y + reg.halfY[kind]!, z, frame.yaw) || build.keepClear.ask(x, z)) continue;
      if (this.floor(c, { x, y, z }, kind)?.floor !== floor) continue;
      if (vault && (!site.parts?.includes(this.ctx.fixtures.find(floor)?.pid ?? 0) ||
          !placeFree(world, x + 1.8 * cos, y, z - 1.8 * sin, .45, 2))) continue;
      // An older or hand-placed box can be off centre on this same foundation.
      let occupied = false;
      for (const ref of structs.deck.of(frame.gid).keys()) {
        const t = structs.chunks[ref >>> 16]!, s = ref & 65535, def = reg.defs[t.kind[s]!];
        if (def?.type !== "structure" || !vault && def.class !== "container" || t.y[s]! - reg.halfY[t.kind[s]!]! > y + .1) continue;
        if (Number.isFinite(floorTop(structs, reg, floor, t.x[s]! * U, t.z[s]! * U))) {
          occupied = true;
          break;
        }
      }
      if (!occupied) return { x, y, z, aside: col >= 2 ? 1.8 : -1.8 };
    }
    if (vault || !extend || site.starter || !site.boxes.length) return;
    const wing = site.finished === "wood";
    if (!wing && (site.tier !== "wood" || site.finished)) return;
    const corner = this.design("wood")[0]!, ref = structs.refAt(frame.gid, corner.k0, corner.k1);
    if (ref < 0 || !site.parts?.includes(this.ctx.fixtures.find(ref)?.pid ?? 0) || !build.keeps(c, ref)) return;
    const floor = (col: number, row: number) => ({
      ...this.cell("wood", { form: "foundation", cell: [col, row], level: 0 }),
      kind: reg.index.get(wing ? "core:foundation_wood" : "core:foundation_thatch")!,
    });
    for (const [col, row, side, along] of wing ? stoneShelves : woodShelves) {
      const tile = floor(col, row);
      if (structs.refAt(frame.gid, tile.k0, tile.k1) >= 0) continue;
      const missing = [tile];
      // Each corner needs a connected floor across the future aisle.
      if (col === 2 && row === -1 || col === -1 && row === 1) {
        const aisle = wing ? floor(-1, 0) : floor(1, -1);
        if (structs.refAt(frame.gid, aisle.k0, aisle.k1) < 0) missing.unshift(aisle);
      }
      if (!this.space(frame, missing)) return;
      const p = this.pose(frame, tile);
      const x = p.x / U + cos * side + sin * along, z = p.z / U - sin * side + cos * along;
      if (clearFault(world, kind, x, y + reg.halfY[kind]!, z, frame.yaw) || build.keepClear.ask(x, z)) return;
      return { frame, depth: 3, missing, shelf: null, box: kind };
    }
  }

  /**
   * The middles of the floors that the house and its road have once they are finished, in metres. Nothing else of his is
   * to stand there: a watchtower set out beside the stone house once took the last corner of the metal one, which could
   * then never be finished.
   */
  grounds(site: HomeSite): { x: number; z: number }[] {
    const frame = site.fr && this.ctx.world.structs.frames.get(site.fr);
    if (!frame || !site.progressive) return [];
    return [...this.design("metal", false, site.porch), ...outpostLayout().map(p => this.cell("stone", p))].filter(p => this.book.name[p.kind] === "foundation").map(p => {
      const { x, z } = this.pose(frame, p);
      return { x: x / U, z: z / U };
    });
  }

  /** Space in front of an existing entrance is part of its access route.
   * Include doors on the outbuildings as well as those on the main house. */
  nearEntrance(x: number, z: number, gap: number): boolean {
    const { structs } = this.ctx.world;
    const n = structs.query(x - gap, z - gap, x + gap, z + gap, this.near);
    for (let i = 0; i < n; i++) {
      const ref = this.near.refs[i]!, name = this.book.name[structs.chunks[ref >>> 16]!.kind[ref & 65535]!];
      if (name === "door" || name === "doorframe" || name === "gate" || name === "gateway") return true;
    }
    return false;
  }

  /** Open ground beside a finished house for one more box, with room to stand at it and no door near. */
  private yardSpot(c: Client, site: HomeSite, kind: number) {
    const { world, records, build } = this.ctx, { reg, hf, structs, claims } = world;
    const frame = site.fr && structs.frames.get(site.fr), me = records.byPid.get(c.pid);
    if (!site.finished || site.starter || !frame || frame.carrier || frame.mount || !me || c.ent < 0 || frame.team !== me.team) return;
    const checks = { structs, tables: reg, heightAt: (x: number, z: number) => hf.heightAt(x, z) };
    const tries = this.yardTries.get(site), shift = !site.progressive && site.corner ? 1 : 0;
    const centre = (col: number, row: number) => this.pose(frame, this.cell("wood", { form: "foundation", cell: [col + shift, row], level: 0 }));
    for (const [index, [col, row, outCol, outRow]] of (site.progressive ? yardSpots : windowSpots).entries()) {
      const since = tries?.get(index), waited = since === undefined ? 0 : (world.tick - since) / TICK_RATE;
      if (waited > YARD_TRY + YARD_REST) tries!.delete(index);
      else if (waited > YARD_TRY) continue;
      const p = centre(col, row), q = centre(col + outCol, row + outRow), x = p.x / U, z = p.z / U;
      if (!(x > 2 && z > 2 && x < hf.sizeX - 2 && z < hf.sizeZ - 2)) continue;
      const pos = { x: 0, y: 0, z: 0, yaw: 0 };
      if (!freePose(checks.heightAt, reg, kind, x, z, frame.yaw + (outCol ? YAW_UNITS / 4 : 0), 0, pos)) continue;
      const y = pos.y / U - reg.halfY[kind]!;
      if (hf.waterTop(x, y, z) >= y || claims.enemyNear(frame.team, x, z, ENEMY_FOUNDATION, ENEMY_PILLAR)) continue;
      if (validateFree(checks, kind, pos, NaN, NaN, NaN, this.verdict) !== RESULT_OK) continue;
      if (clearFault(world, kind, x, pos.y / U, z, pos.yaw) || build.keepClear.ask(x, z)) continue;
      if (!placeFree(world, x, groundUnder(hf, x, z, .9), z, .9, 2)) continue;
      const ax = x + (q.x / U - x) / 2, az = z + (q.z / U - z) / 2, ay = groundUnder(hf, ax, az, .45);
      if (Math.abs(ay - y) > .5 || hf.waterTop(ax, ay, az) >= ay || !placeFree(world, ax, ay, az, .45, 2)) continue;
      if (!this.nearEntrance(x, z, 2.5)) return { index, pos, x, y, z, ax, ay, az };
    }
  }

  /** One more box in the yard: the step that brings it there, or undefined where no ground is left. */
  yard(c: Client, site: HomeSite, policy?: EngramPolicy): HomeStep | undefined {
    for (const kind of this.containers(c, policy, true)) {
      const step = this.yardBox(c, site, kind);
      if (step) return step;
    }
  }

  /**
   * One more station by a finished house: at its place indoors while that is free, and after that in the yard among the
   * boxes, for a kind that may stand there (a forge, a fabricator), where its goods are in reach of it.
   */
  raise(c: Client, site: HomeSite, kind: number): HomeStep | undefined {
    const { world: { reg, structs } } = this.ctx, name = reg.ids[kind]!;
    const frame = site.fr && structs.frames.get(site.fr), slot = (site.progressive ? workshop : benches).get(name);
    const spot = frame && slot ? this.bench(frame, site, kind, slot) : undefined;
    if (spot && spot.floor >= 0 || !YARD_STATIONS.has(name)) return slot ? this.station(c, site, kind) : undefined;
    return this.yardBox(c, site, kind);
  }

  /** Puts a box on open ground by the house, or a station, which is no store of his. */
  private yardBox(c: Client, site: HomeSite, kind: number): HomeStep | undefined {
    const { world, records, items, build, fixtures, progression } = this.ctx, { reg, ents } = world;
    const me = records.byPid.get(c.pid), spot = this.yardSpot(c, site, kind);
    if (!me || !spot) return;
    const item = reg.pieceItem[kind]!, stands = YARD_STATIONS.has(reg.ids[kind]!), what = stands ? progression.made(item) : "box";
    if (!items.inv(me).total(item)) return { kind: "need", item, amount: 1, bill: [{ item, count: 1 }], words: stands ? `Preparing a ${what}` : "Preparing a storage box" };
    let tries = this.yardTries.get(site);
    if (!tries) this.yardTries.set(site, tries = new Map());
    if (!tries.has(spot.index)) tries.set(spot.index, world.tick);
    const { x, y, z, ax, ay, az, pos } = spot;
    const flat = Math.hypot(x - ents.x[c.ent]!, z - ents.z[c.ent]!);
    if (Math.hypot(flat, y - ents.y[c.ent]!) > PLACE_REACH - 1) {
      // The walk home is not a try at this spot.
      if (flat > 20) tries.set(spot.index, world.tick);
      return { kind: "go", x: ax, y: ay, z: az, reach: 2, words: `Taking a ${what} outside` };
    }
    if (flat < 1.1) {
      const to = this.clearOf(x, z, ax, ay, az, 1.1);
      return { kind: "go", x: to.x, y: to.y, z: to.z, reach: WALKER_REACH, words: `Stepping aside for the ${what}` };
    }
    const w = new BitWriter(32);
    writeNew(w, reg.places[item]!.indexOf(kind), pos.x, pos.z, pos.yaw, 0, item);
    const code = build.place(c, new BitReader(w.bytes()));
    if (code === RESULT_RATE) return { kind: "wait", words: "Waiting for the next building turn" };
    if (code === RESULT_LIMIT) return blocked("This house has reached a building limit");
    if (code === RESULT_ENEMY_NEAR) return blocked("Another tribe controls this plot");
    if (code !== RESULT_OK) {
      // The game refused this spot. Leave it and take the next.
      tries.set(spot.index, world.tick - (YARD_TRY + 1) * TICK_RATE);
      return { kind: "wait", words: `Looking for another spot for the ${what}` };
    }
    tries.delete(spot.index);
    const { pid } = fixtures.ensure(build.last);
    if (stands) return { kind: "box", pid, words: `A ${what} stands by the house` };
    site.boxes.push(pid);
    return { kind: "box", pid, words: "Storage ready outside the house" };
  }

  hasVaultSpace(c: Client, site: HomeSite): boolean {
    return this.hasShelf(c, site, false, true);
  }

  extraVault(c: Client, site: HomeSite): HomeStep | undefined {
    return this.extra(c, site, undefined, false, true);
  }

  /** Whether a finished metal house has a place for a Tek store of `kind`: a free shelf indoors, or open ground in the yard. */
  hasTekRoom(c: Client, site: HomeSite, kind: number): boolean {
    if (!site.progressive || site.finished !== "metal") return false;
    const spot = this.spareShelf(c, site, kind, false);
    return !!spot && !("missing" in spot) || !!this.yardSpot(c, site, kind);
  }

  /**
   * One Tek store (a vault or a dedicated storage) by a finished metal house: on a free shelf indoors, where the chests
   * stand, or else on open ground in the yard beside them. It is a box of his from the first, as a chest is.
   */
  tekStore(c: Client, site: HomeSite, kind: number): HomeStep | undefined {
    if (!site.progressive || site.finished !== "metal") return;
    const spot = this.spareShelf(c, site, kind, false);
    if (spot && !("missing" in spot)) {
      const step = this.storage(c, spot, kind, spot.aside);
      if (step.kind === "box") site.boxes.push(step.pid);
      return step;
    }
    return this.yardBox(c, site, kind);
  }

  hasShelf(c: Client, site: HomeSite, extend = false, vault = false): boolean {
    if (!site.fr) return false;
    const boxes = vault ? [this.ctx.world.reg.index.get("core:vault")!] : this.containers(c, undefined, extend);
    return boxes.some(box => !!site.progressive && !!this.spareShelf(c, site, box, extend) || extend && !vault && !!this.yardSpot(c, site, box));
  }

  extra(c: Client, site: HomeSite, policy?: EngramPolicy, extend = false, vault = false): HomeStep | undefined {
    const frame = site.fr && this.ctx.world.structs.frames.get(site.fr);
    if (!frame || vault && !site.progressive) return;
    if (site.progressive) {
      for (const box of vault ? [this.ctx.world.reg.index.get("core:vault")!] : this.containers(c, policy, extend)) {
        const spot = this.spareShelf(c, site, box, extend);
        if (!spot) {
          const step = extend && !vault ? this.yardBox(c, site, box) : undefined;
          if (step) return step;
          continue;
        }
        if ("missing" in spot) return this.place(c, site, spot, box);
        const step = this.storage(c, spot, box, spot.aside);
        if (step.kind === "box") site.boxes.push(step.pid);
        return step;
      }
      return;
    }
    if (site.finished) {
      const wing = { ...site, tier: site.finished };
      const step = this.next(c, wing, false, this.container(c, policy));
      site.depth = wing.depth;
      site.retries = wing.retries;
      return step;
    }
    const room = this.room(site, 2), shelf = this.shelf(frame, room, true);
    if (!shelf) {
      // The starter can fill up before he learns wood. The house upgrades this floor in place.
      if (!extend || !site.corner || site.tier !== "wood") return;
      const { structs, reg } = this.ctx.world;
      const floor = room.find(p => p.storage && structs.refAt(frame.gid, p.k0, p.k1) < 0);
      if (!floor) return;
      const missing = [{ ...floor, kind: reg.index.get("core:foundation_thatch")! }];
      if (!this.space(frame, missing)) return;
      return this.place(c, site, { frame, depth: 2, missing, shelf: null }, reg.index.get("core:storage_box")!);
    }
    const pos = this.pose(frame, shelf);
    const step = this.storage(c, { x: pos.x / U, z: pos.z / U });
    if (step.kind === "box") site.boxes.push(step.pid);
    return step;
  }

  // A full store may trigger a build only when the survivor can supply the whole room.
  ready(c: Client, site: HomeSite, policy?: EngramPolicy): boolean {
    const { records, world, progression, items, build } = this.ctx;
    const me = records.byPid.get(c.pid);
    if (!me || c.ent < 0) return false;
    const stocks = [items.inv(me)];
    for (const pid of new Set(site.boxes)) {
      const box = records.byPid.get(pid);
      if (!box?.inv || box.at < 0 || !build.keeps(c, box.at)) continue;
      const row = world.structs.chunks[box.at >>> 16], slot = box.at & 65535;
      if (row?.kind[slot] === box.kind && world.trust.sameTribe(me.team, row.owner[slot]!)) stocks.push(box.inv);
    }
    const missing: number[] = [];
    const pieces = this.bill(c, site);
    if (!pieces.size) return false;
    for (const [item, count] of pieces) {
      if (stocks.reduce((n, inv) => n + inv.total(item), 0) < count) missing.push(item);
    }
    const bill = new Learning({ world, progression }).quote(me, missing, policy);
    return !bill.why && !bill.ask;
  }

  next(c: Client, site: HomeSite, prefetch = false, box = this.ctx.world.reg.index.get("core:storage_box")!): HomeStep {
    const me = this.ctx.records.byPid.get(c.pid);
    if (!me || c.ent < 0) return blocked("I need a survivor to build");
    if (!site.progressive && site.starter && !site.fr) {
      const spot = this.spareFloor(c, site, me.team, box);
      if (spot) {
        const step = this.storage(c, spot, box);
        if (step.kind === "box") {
          site.boxes.push(step.pid);
          delete site.starter;
          delete site.corner;
        }
        return step;
      }
    }
    const plan = this.plan(c, site, me.team, box);
    if (plan === NO_PLOT) return { kind: "blocked", noPlot: true, words: plan };
    if (typeof plan === "string") return blocked(plan);
    return this.place(c, site, plan, box, prefetch);
  }

  private place(c: Client, site: HomeSite, plan: HomePlan, box: number, prefetch = false): HomeStep {
    const { records, world, items, progression, fixtures, build } = this.ctx;
    const { reg, structs, ents, hf } = world;
    const me = records.byPid.get(c.pid)!;
    const { frame, depth, missing, shelf } = plan, fresh = frame.gid === GID_UNMADE;
    if (plan.obstacle) return { kind: "gather", ...plan.obstacle, amount: 1, keep: [], words: "Clearing the next floor" };
    if (!missing.length && plan.existingBox) {
      if (plan.campfire) return this.station(c, site, plan.campfire);
      if (site.project === "compound") site.compound = true;
      if (site.project === "outpost") site.outpost = true;
      if (site.project === "tek") site.tek = true;
      if (!site.starter) site.finished = site.tier;
      delete site.starter;
      const name = site.project === "tek" ? "Tek hall" : site.project ?? `${depth}×${depth} ${site.tier} home`;
      return { kind: "box", pid: plan.existingBox, words: `Finished the ${name}` };
    }
    const p = missing[0] ?? shelf;
    if (!p) return blocked("No clear floor left inside the house");
    const kind = shelf ? plan.box ?? box : p.kind;
    const item = reg.pieceItem[kind]!, inv = items.inv(me);
    const name = progression.made(item);
    const pos = this.pose(frame, p), x = pos.x / U, z = pos.z / U;
    const flat = Math.hypot(x - ents.x[c.ent]!, z - ents.z[c.ent]!);
    const up = !shelf && this.isHall(site) ? this.upstairs(frame, p) : undefined;
    const far = !up && Math.hypot(flat, frame.oy / U - ents.y[c.ent]!) > PLACE_REACH - 2;
    if (prefetch || !inv.total(item)) {
      const totals = this.cost(plan, box);
      const bill = [...totals].map(([item, n]) => ({ item, count: n - inv.total(item) })).filter(entry => entry.count > 0);
      const need = bill[0];
      if (need) {
        const approach = far && flat >= 7 && !fresh ? { x, y: hf.heightAt(x, z), z, reach: 7 } : undefined;
        return { kind: "need", item: need.item, amount: need.count, bill, approach, words: `Preparing ${progression.made(need.item)} for the house` };
      }
    }
    const climb = up && this.climb(c, frame, up, name);
    if (climb) return climb;
    if (far) {
      if (flat < 5) return blocked("The house is out of vertical reach");
      return { kind: "go", x, y: hf.heightAt(x, z), z, reach: 7, words: `Approaching home to place ${name}` };
    }
    let code: number;
    if (p.upgrade) code = build.upgrade(c, p.upgrade, kind);
    else {
      const w = new BitWriter(32), variant = reg.places[item]!.indexOf(kind);
      if (shelf) writeRest(w, variant, shelf.floor!, pos.x, pos.z, frame.yaw, item);
      else if (fresh) writeNew(w, variant, pos.x, pos.z, frame.yaw, frame.lift ?? 0, item);
      else writeJoin(w, variant, frame.gid, p.k0, p.k1, 1, 0, item);
      code = build.place(c, new BitReader(w.bytes()));
    }
    if (code === RESULT_RATE) return { kind: "wait", words: "Waiting for the next building turn" };
    if (code === RESULT_BODY && flat < 3 && (site.retries ?? 0) < 2) {
      site.retries = (site.retries ?? 0) + 1;
      const off = this.stepOff(c, x, z);
      if (off) return { kind: "go", ...off, reach: .6, words: `Stepping clear of ${name}` };
    }
    if (code === RESULT_LIMIT) return blocked("This house has reached a building limit");
    if (code === RESULT_DAMAGED) return blocked("Choose Build → Repair before upgrading the damaged house");
    if (code === RESULT_ENEMY_NEAR) return blocked("Another tribe controls this plot");
    if (code !== RESULT_OK && site.project === "compound" && GAPS.has(code)) {
      this.gaps.add(gapKey(frame.gid, p));
      return { kind: "wait", words: "Leaving a gap in the wall" };
    }
    if (code !== RESULT_OK) return refused(name, code);
    if (fresh) {
      site.fr = structs.frameAt(build.last);
      if (frame.porch) site.porch = true;
      if (frame.standalone) site.standalone = true;
    }
    site.depth = Math.max(site.depth ?? 2, depth);
    delete site.retries;
    if (shelf) {
      const { pid } = fixtures.ensure(build.last);
      site.boxes.push(pid);
      if (site.project === "vault") site.vault = pid;
      if (site.starter) {
        delete site.starter;
        if (site.standalone) {
          delete site.standalone;
          delete site.fr;
          delete site.depth;
          delete site.parts;
        }
        return { kind: "box", pid, words: "Storage ready on the starter floor" };
      }
      if (site.progressive) return { kind: "wait", words: "Checking the base" };
      site.finished = site.tier;
      return { kind: "box", pid, words: `Storage ready inside the 2×${depth} house` };
    }
    if (!p.upgrade && (site.progressive || depth === 2)) {
      site.parts = (site.parts ?? []).filter(pid => records.byPid.has(pid));
      site.parts.push(fixtures.ensure(build.last).pid);
    }
    if (site.starter) return { kind: "wait", words: "Building the starter floor" };
    if (plan.shelter) return { kind: "wait", words: plan.campfire ? "Covering the starter box and campfire" : "Finishing the 3×3 thatch shelter" };
    if (site.progressive && kind === reg.index.get("core:foundation_thatch")) return { kind: "wait", words: "Adding floor space for storage" };
    if (site.project === "outpost") return { kind: "wait", words: "Building the gated outpost" };
    if (site.progressive) return { kind: "wait", words: site.project === "compound" ? "Building the compound" : this.isHall(site) ? "Building the Tek hall" : `Building the ${depth}×${depth} ${site.tier} home` };
    return { kind: "wait", words: `Building the 2×${depth} ${site.tier} house` };
  }
}
