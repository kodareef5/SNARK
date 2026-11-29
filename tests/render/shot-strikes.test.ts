// Where a struck round lands (client/core/shot-strikes-late.ts): what each surface throws and in what colour, what draws
// its own and so throws nothing here, and the caps that keep a firefight from filling the details' pool.

import { expect, test } from "bun:test";
import { heapStats } from "bun:jsc";
import { tierOf, type Tier } from "../../client/core/assets/tiers.ts";
import { Details } from "../../client/core/details/details.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { FramePacket } from "../../client/core/render/packet.ts";
import { STRIKE_NODE, STRIKE_SHELL } from "../../client/core/shots.ts";
import { STRIKES_A_FRAME, STRIKES_A_SECOND, STRIKE_PARTICLES, ShotStrikes } from "../../client/core/shot-strikes-late.ts";
import { madeBy } from "../../shared/net/made.ts";
import { MADE_METAL, MADE_STONE, MADE_THATCH, MADE_UNKNOWN, MADE_WOOD, SURFACE_AIR, SURFACE_BODY, SURFACE_BUILT, SURFACE_GROUND, SURFACE_VEHICLE, SURFACE_WATER } from "../../shared/net/rockets.ts";
import { nodeForms } from "../../shared/world/nodes.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { tekWallKinds } from "../../shared/world/lattice/tek-walls.ts";
import { corePack } from "../fixtures/pack.ts";
import { coreRegistry, flatWorld } from "../fixtures/world.ts";

const reg = coreRegistry();
const pack = corePack();
const id = (name: string): number => reg.index.get(`core:${name}`)!;
const tek = tekWallKinds(reg.index);
/** The eye stands at (X, 1.7, Z) looking along +z. */
const [X, Z] = [100, 100];

/** The details on flat ground with a wall of each material, a Tek wall, a tree and a rock 10 m ahead, and the strikes drawn among them. */
function range(tier: Tier = tierOf("medium")) {
  const flat = flatWorld(4), forms = nodeForms(reg);
  const world = { ...flat, nodes: new StructureStore(flat.dims, forms.halfX, forms.halfY, forms.halfZ, forms.soft, forms.parts) };
  const ref: Record<string, number> = {};
  ["half_wall_thatch", "half_wall_wood", "half_wall_stone", "half_wall_metal", "wall_tek"].forEach((name, k) => (ref[name] = world.structs.add(id(name), X - 8 + k * 4, 0, Z + 10, 0, 0, 1)));
  ref.tree = world.nodes.add(forms.first[id("tree")]!, X - 4, 0, Z + 14, 0, 0, 1);
  ref.rock = world.nodes.add(forms.first[id("rock")]!, X + 4, 0, Z + 14, 0, 0, 1);
  const details = new Details(reg, pack.header.details, pack.palette, () => null);
  const cam = new Camera();
  [cam.x, cam.y, cam.z] = [X, 1.7, Z];
  cam.update();
  const p = new FramePacket();
  p.tier = tier;
  p.beginFrame();
  details.frame(p, cam, null, [], [], null, world.hf, tier, 0);
  const strikes = new ShotStrikes(reg, { details, cam, tier, world }, (kind) => kind === tek.solid || kind === tek.door);
  const effects = pack.header.details!.effects;
  /** One strike `far` metres ahead and `side` across, on `surface` and `ref`, drawn at once; the effects it made, by name. */
  const strike = (surface: number, which = -1, far = 10, side = 0, at = 0, ammo = id("round_rifle")): string[] => {
    const from = details.pool.count;
    strikes.tell(X + side, surface === SURFACE_GROUND ? 0 : 1, Z + far, 0, surface === SURFACE_GROUND ? 1 : 0, surface === SURFACE_GROUND ? 0 : -1, surface, which, ammo, at);
    strikes.flush();
    const made: string[] = [];
    for (let i = from; i < details.pool.count; i++) made.push(effects[details.pool.effect[i]!]!.id.split("/")[1]!);
    return made;
  };
  /** The colour of particle `i`, as its three bytes. */
  const colour = (i: number): number[] => [details.pool.colourA[i]! & 255, (details.pool.colourA[i]! >>> 8) & 255, (details.pool.colourA[i]! >>> 16) & 255];
  return { world, ref, details, cam, strikes, strike, colour };
}

/** Whether `got` is the colour `want` shaded by an effect's variation of a tenth or so. */
const near = (got: number[], want: number[]): boolean => got.every((c, k) => Math.abs(c - want[k]!) <= Math.max(6, want[k]! * 0.15));

test("each surface throws its own effects", () => {
  const r = range();
  const SPARKS = "blast_sparks", WISPS = "blast_wisps", DUST = "backblast_dust";
  expect(r.strike(SURFACE_GROUND)).toEqual([DUST, DUST]);
  expect(r.strike(SURFACE_BUILT, r.ref.half_wall_thatch!)).toEqual([WISPS, WISPS]);
  expect(r.strike(SURFACE_BUILT, r.ref.half_wall_wood!)).toEqual([WISPS, WISPS]);
  expect(r.strike(STRIKE_NODE, r.ref.tree!)).toEqual([WISPS, WISPS]);
  expect(r.strike(SURFACE_BUILT, r.ref.half_wall_stone!)).toEqual([WISPS, SPARKS, SPARKS]);
  expect(r.strike(STRIKE_NODE, r.ref.rock!)).toEqual([WISPS, SPARKS, SPARKS]);
  expect(r.strike(SURFACE_BUILT, r.ref.half_wall_metal!)).toEqual([SPARKS, SPARKS, SPARKS, SPARKS]);
  expect(r.strike(SURFACE_VEHICLE, 3)).toEqual([SPARKS, SPARKS, SPARKS, SPARKS]);
  expect(r.strike(SURFACE_BODY, 5)).toEqual([WISPS]);
  expect(r.strikes.drawn).toBe(9);
});

test("wisps take the colour of what was struck; the ground's dust takes the ground's", () => {
  const r = range();
  const tinted = (surface: number, which: number): number[] => {
    const from = r.details.pool.count;
    r.strike(surface, which);
    return r.colour(from);
  };
  expect(near(tinted(SURFACE_BUILT, r.ref.half_wall_thatch!), [176, 150, 96])).toBe(true);
  expect(near(tinted(SURFACE_BUILT, r.ref.half_wall_wood!), [128, 96, 64])).toBe(true);
  expect(near(tinted(STRIKE_NODE, r.ref.tree!), [128, 96, 64])).toBe(true);
  expect(near(tinted(SURFACE_BUILT, r.ref.half_wall_stone!), [150, 146, 138])).toBe(true);
  expect(near(tinted(SURFACE_BODY, 5), [92, 16, 14])).toBe(true);
  // Sparks keep their own hot colour.
  expect(near(tinted(SURFACE_VEHICLE, 3), [255, 190, 96])).toBe(true);
  // The ground's dust is the ground's colour, not the wisps' grey, and lies on it.
  const from = r.details.pool.count;
  r.strike(SURFACE_GROUND);
  expect(near(r.colour(from), [70, 66, 62])).toBe(false);
  expect(r.details.pool.y[from]!).toBeLessThan(0.5);
});

test("water, a Tek wall, a field's shell, the air and an energy round throw nothing", () => {
  const r = range();
  expect([r.strike(SURFACE_WATER), r.strike(SURFACE_BUILT, r.ref.wall_tek!), r.strike(STRIKE_SHELL), r.strike(SURFACE_AIR)]).toEqual([[], [], [], []]);
  expect(r.strike(SURFACE_GROUND, -1, 10, 0, 0, id("plasma_cell"))).toEqual([]);
  expect(r.strikes.drawn).toBe(0);
});

test("a strike out of its effects' reach or out of view is not drawn", () => {
  const r = range();
  // The ground's dust reaches 80 m, sparks 150; behind the eye nothing is drawn.
  expect(r.strike(SURFACE_GROUND, -1, 79)).not.toEqual([]);
  expect(r.strike(SURFACE_GROUND, -1, 85)).toEqual([]);
  expect(r.strike(SURFACE_VEHICLE, 3, 140)).not.toEqual([]);
  expect(r.strike(SURFACE_VEHICLE, 3, 160)).toEqual([]);
  expect(r.strike(SURFACE_VEHICLE, 3, -10)).toEqual([]);
  expect(r.strike(SURFACE_VEHICLE, 3, 5, 40)).toEqual([]);
});

test("a frame draws its nearest strikes up to its cap, each within its particles", () => {
  const r = range();
  const from = r.details.pool.count;
  // Ten told in one frame, 5 to 50 m ahead, farthest first.
  for (let k = 9; k >= 0; k--) r.strikes.tell(X, 1, Z + 5 + k * 5, 0, 0, -1, SURFACE_VEHICLE, 3, id("round_rifle"), 0);
  r.strikes.flush();
  expect(r.strikes.drawn).toBe(STRIKES_A_FRAME);
  const zs = new Set<number>();
  for (let i = from; i < r.details.pool.count; i++) zs.add(Math.round((r.details.pool.z[i]! - Z) / 5) * 5);
  expect([...zs].sort((a, b) => a - b)).toEqual([5, 10, 15, 20]);
  expect(r.strikes.made / r.strikes.drawn).toBeLessThanOrEqual(STRIKE_PARTICLES);
});

test("a second draws no more than its cap however many are told", () => {
  const r = range();
  // Four a frame at sixty frames a second, for two seconds.
  let most = 0;
  const drawnAt: number[] = [];
  for (let f = 0; f < 120; f++) {
    const ms = f * (1000 / 60);
    for (let k = 0; k < 4; k++) r.strikes.tell(X + k, 1, Z + 10, 0, 0, -1, SURFACE_BUILT, r.ref.half_wall_stone!, id("round_rifle"), ms);
    const was = r.strikes.drawn;
    r.strikes.flush();
    for (let d = was; d < r.strikes.drawn; d++) drawnAt.push(ms);
    most = Math.max(most, r.strikes.drawn - was);
  }
  expect(most).toBeLessThanOrEqual(STRIKES_A_FRAME);
  for (let i = 0; i + STRIKES_A_SECOND < drawnAt.length; i++) expect(drawnAt[i + STRIKES_A_SECOND]! - drawnAt[i]!).toBeGreaterThanOrEqual(1000);
  expect(r.strikes.drawn).toBeGreaterThanOrEqual(STRIKES_A_SECOND * 2);
  expect(r.strikes.drawn).toBeLessThanOrEqual(STRIKES_A_SECOND * 2 + STRIKES_A_FRAME);
});

test("a strike is drawn once its frame is over, with no call from the frame", async () => {
  const r = range();
  r.strikes.tell(X, 1, Z + 10, 0, 0, -1, SURFACE_BODY, 5, id("round_rifle"), 0);
  expect(r.strikes.drawn).toBe(0);
  await Promise.resolve();
  expect(r.strikes.drawn).toBe(1);
});

test("a hundred strikes in a frame allocate nothing", () => {
  const r = range();
  const tell = (k: number): void => r.strikes.tell(X + (k % 7), 1, Z + 5 + (k % 30), 0, 0, -1, k % 2 ? SURFACE_VEHICLE : SURFACE_BUILT, k % 2 ? 3 : r.ref.half_wall_wood!, id("round_rifle"), k * 40);
  for (let k = 0; k < 100; k++) tell(k);
  r.strikes.flush();
  const before = heapStats().objectCount;
  for (let k = 100; k < 200; k++) tell(k);
  r.strikes.flush();
  expect(heapStats().objectCount - before).toBeLessThan(20);
});

test("a structure's and a node's material says what it is made of, on either side", () => {
  // The server's blast and the client's strike read one table (shared/net/made.ts).
  expect(["core:mat_thatch", "core:mat_wood", "core:mat_stone", "core:zzzzzzmat_concrete", "core:mat_metal", "core:zzzzzzmat_sheet", "wood", "stone", undefined].map(madeBy))
    .toEqual([MADE_THATCH, MADE_WOOD, MADE_STONE, MADE_STONE, MADE_METAL, MADE_METAL, MADE_WOOD, MADE_STONE, MADE_UNKNOWN]);
  expect(madeBy((reg.defs[id("half_wall_wood")] as { material?: string }).material)).toBe(MADE_WOOD);
});
