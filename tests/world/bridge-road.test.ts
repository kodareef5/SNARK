import { expect, test } from "bun:test";
import { COMPACT, ASPHALT } from "../../content/vehicles/compact.ts";
import { createVehicle, stepVehicle } from "../../shared/sim/vehicle-chassis.ts";
import { StaticVehicleWorld } from "../../shared/world/vehicle.ts";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CORE_CONTENT } from "../../content/core.ts";
import { RUIN_SLOPES } from "../../content/ruins.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { castWorld, HIT_NONE, rayHit } from "../../shared/world/ray.ts";
import { flatWorld } from "../fixtures/world.ts";
import { gridAt } from "../../tools/mapworld/base.ts";
import { bridgeHoles, corridorIndex, LEVEL, makeBridges, roadDeckSlab, worldFrame, type Corridor, type DeckPoint } from "../../tools/mapworld/bridges.ts";
import { underDeck } from "../../tools/mapworld/ruins.ts";
import { HEADROOM } from "../../tools/boat/marinas.ts";
import { DOCK } from "../../content/docks.ts";
import { inRing, Mason } from "../../tools/mapworld/ruin-geometry.ts";
import type { Site } from "../../tools/mapworld/statics.ts";
import { cutBridgeWater, type Way } from "../../tools/mapworld/ways.ts";
import { gradeRoadEntrances, roadGroundSamples, roadRunout, surveyRoadShoulder, type RoadEntrance } from "../../tools/mapworld/bridge-earthwork.ts";
import { gradeApproaches } from "../../tools/mapworld/ruin-access.ts";
import { S } from "../../tools/mapworld/ground.ts";
import { roadIndex } from "../../tools/mapworld/street-cars.ts";
import { clearCirculation } from "../../tools/mapworld/ruin-clearance.ts";
import { Body, stepBody } from "../../shared/sim/character.ts";
import { TICK_DT } from "../../shared/coords.ts";

test("road slab definitions append without renumbering existing kinds and use the drawn convex surface", () => {
  const old = compileContent(CORE_CONTENT.filter(d => !d.id.startsWith("core:zzruin"))).registry!;
  const next = flatWorld().reg;
  // Kinds appended after the road slabs (the street furniture's) move by them; every kind before them keeps its number.
  for (const [id, index] of old.index) if (id < "core:zzruin") expect(next.index.get(id)).toBe(index);
  expect(next.ids.length - old.ids.length).toBe(8);
  for (const shape of [RUIN_SLOPES.floorroad1, RUIN_SLOPES.floorroad2, RUIN_SLOPES.floorroad3, RUIN_SLOPES.floorroad4]) {
    expect(shape.look).toBeUndefined(); expect(shape.boxes).toHaveLength(0); expect(shape.hulls).toHaveLength(1);
  }
});

function laid(deck: DeckPoint[], terminalGround?: number) {
  const w = flatWorld(4), mason = new Mason(worldFrame({ sizeX: 256, sizeZ: 256 }), 0);
  deck.forEach((d, i) => { if (!d.gap) {
    const slab = roadDeckSlab(deck, i, terminalGround), a = d.yaw * Math.PI / 180;
    for (const side of [-6, -2, 2, 6]) mason.put(slab.shape, d.x + Math.sin(a) * side, slab.y, d.z + Math.cos(a) * side, "concrete", slab.yaw);
  } });
  for (const p of mason.pieces) w.structs.add(w.kind(p.kind), p.x, p.y, p.z, Math.round(p.yaw * 65536 / 360) & 65535, 0, 1e4);
  return w;
}
function top(w: ReturnType<typeof flatWorld>, x: number, z: number): number {
  return castWorld(w, x, 30, z, 0, -1, 0, 25) === HIT_NONE ? NaN : 30 - rayHit.t;
}

test("road plates follow both grades at every heading with small seams through level transitions and curves", () => {
  for (const angle of [0, 17, 90, 157, 270]) for (const sign of [-1, 1]) for (const curved of [false, true]) {
    const deck: DeckPoint[] = [];
    let x = 100, z = 100;
    for (let i = 0; i < 24; i++) {
      const yaw = angle + (curved ? i * 1.5 : 0), a = yaw * Math.PI / 180;
      if (i) { x += Math.cos(a) * 2.5; z -= Math.sin(a) * 2.5; }
      deck.push({ x, y: 12 + sign * Math.max(0, Math.min(14, i - 4)) * .25, z, yaw, gap: false });
    }
    const w = laid(deck); let largest = 0, missing = 0;
    const bad: { side: number; row: number; sample: number }[] = [];
    for (const side of [-6, -.75, .75, 6]) {
      let previous: number | undefined;
      for (let i = 1; i < deck.length; i++) for (let j = 0; j < 50; j++) {
        const a = deck[i - 1]!, b = deck[i]!, t = j / 50, turn = (a.yaw + (b.yaw - a.yaw) * t) * Math.PI / 180;
        const y = top(w, a.x + (b.x - a.x) * t + Math.sin(turn) * side, a.z + (b.z - a.z) * t + Math.cos(turn) * side);
        if (!Number.isFinite(y)) { missing++; if (bad.length < 5) bad.push({ side, row: i, sample: j }); continue; }
        if (previous !== undefined) largest = Math.max(largest, Math.abs(y - previous)); previous = y;
      }
    }
    expect({ angle, sign, curved, missing, bad }).toEqual({ angle, sign, curved, missing: 0, bad: [] });
    // Quantised slabs may retain centimetre seams; the former quarter-metre road risers are gone.
    expect(largest).toBeLessThan(.09);
    const middle = deck[12]!, turn = middle.yaw * Math.PI / 180;
    expect(top(w, middle.x + Math.sin(turn) * 2, middle.z + Math.cos(turn) * 2)).toBeCloseTo(middle.y, 1);
  }
});

test("a producer retains gaps, per-row slab counts, flat rails and piers, and support furniture", () => {
  const source = mkdtempSync(join(tmpdir(), "snark-road-deck-"));
  try {
    mkdirSync(join(source, "blocks")); writeFileSync(join(source, "blocks/places.json"), "[]");
    const ways: Way[] = (["road_bridge", "rail_bridge", "pier", "breakwater"] as const).map((kind, i) => ({ id: i + 1, kind, name: null, class: "primary", lanes: 2, layer: 1, width_m: 8, closed: false, length_m: 100,
      points: [[176, -192 + i * 96], [76, -192 + i * 96]] }));
    writeFileSync(join(source, "blocks/ways.json"), JSON.stringify(ways));
    const n = 257, gaps = new Uint8Array(n * n); gaps[Math.round((512 - 64) / 2) * n + Math.round((512 - 130) / 2)] = 1;
    const site = { source, ground: { grid: gridAt([-256, -256, 256, 256]), gaps, water: new Uint8Array(n * n), height: new Float32Array(n * n), heaps: { owner: new Int32Array(n * n).fill(-1) } },
      groundAt: (x: number) => 1 + x * .1, waterAt: () => 0, toLattice: (e: number, no: number) => [256 - e, 256 + no] } as unknown as Site;
    const built: Mason[] = [], result = makeBridges(site, m => { built.push(m); return true; });
    expect(result.records).toHaveLength(4);
    result.records.forEach((r, i) => {
      const floors = built[i]!.pieces.filter(p => p.kind.split("_")[1]!.startsWith("floor"));
      expect(floors).toHaveLength(r.deck.filter(d => !d.gap).length * 2);
      expect(built[i]!.pieces.some(p => p.kind.includes("_sill4_")) || r.kind === "breakwater").toBe(true);
      if (r.kind === "road_bridge") {
        expect(r.deck.some(d => d.gap)).toBe(true);
        expect(floors.some(p => p.kind.startsWith("core:zzruin_floorroad"))).toBe(true);
        for (const d of r.deck.filter(d => d.gap)) expect(floors.some(p => Math.abs(p.x - d.x) < .01)).toBe(false);
      } else expect(floors.every(p => p.kind === "core:zruin_floor4_concrete")).toBe(true);
    });
  } finally { rmSync(source, { recursive: true, force: true }); }
});


test("road bridge feet meet dry ground and clear at driving speed in both directions", () => {
  for (const ground of [0, 3]) for (const speed of [0, 5, 15, 25]) for (const direction of [1, -1]) {
    const deck: DeckPoint[] = Array.from({ length: 13 }, (_, i) => ({ x: 96 + i * 2.5,
      y: ground + .25 + Math.min(i, 12 - i) * .25, z: 128, yaw: 0, gap: false }));
    const w = laid(deck, ground);
    for (let z = 0; z < w.hf.nz; z++) for (let x = 0; x < w.hf.nx; x++) w.hf.setSample(x, z, ground);
    for (const x of [94.001, 127.999]) {
      expect(castWorld(w, x, ground + 10, 128, 0, -1, 0, 11)).not.toBe(HIT_NONE);
      expect(Math.abs(10 - rayHit.t)).toBeLessThan(.005);
    }
    const car = createVehicle(COMPACT, direction > 0 ? 86 : 136, ground, 128, direction * Math.PI / 2);
    car.vx = direction * speed;
    const environment = new StaticVehicleWorld(w, () => ASPHALT); let up = 1, crash = 0, landing = 0;
    const end = direction > 0 ? 132 : 90;
    for (let tick = 0; tick < 300 && direction * (end - car.x) > 0; tick++) {
      const result = stepVehicle(car, { throttle: 1, steer: 0, brake: 0, handbrake: false }, COMPACT, environment);
      up = Math.min(up, 1 - 2 * (car.qx! ** 2 + car.qz! ** 2));
      crash = Math.max(crash, result.impactSpeed); landing = Math.max(landing, result.landSpeed ?? 0);
    }
    expect(direction * (car.x - end)).toBeGreaterThanOrEqual(0);
    expect(up).toBeGreaterThan(.8); expect(crash).toBe(0); expect(landing).toBeLessThan(12);
    expect(Math.abs(car.z - 128)).toBeLessThan(.1);
  }
});

test("final dry earthwork removes cross-width entrance lips after excavation without filling water, gaps or underpasses", () => {
  for (const yaw of [0, 17, 90, 157]) {
    const w = flatWorld(4), grid = gridAt([-128, -128, 128, 128]), height = new Float32Array(grid.nx * grid.nz);
    const water = new Uint8Array(height.length), gaps = new Uint8Array(height.length);
    // The final building/bridge cuts have left a shallow depression over the driving width, not just its centre.
    height.fill(-.35);
    const angle = yaw * Math.PI / 180, dx = Math.cos(angle), dz = -Math.sin(angle);
    const deck: DeckPoint[] = Array.from({ length: 6 }, (_, i) => ({ x: 128 + dx * i * 3, z: 128 + dz * i * 3, y: .25 + i * .25, yaw, gap: false }));
    const mason = new Mason(worldFrame(grid), 0);
    deck.forEach((d, i) => {
      const slab = roadDeckSlab(deck, i, i === 0 ? 0 : undefined);
      for (const side of [-6, -2, 2, 6]) mason.put(slab.shape, d.x - dz * side, slab.y, d.z + dx * side, "concrete", slab.yaw);
    });
    const entrance: RoadEntrance = { ...deck[0]!, dx, dz, width: 16, slabs: mason.pieces };
    const at = (x: number, z: number) => Math.round((grid.z1 - z) / 2) * grid.nx + Math.round((grid.x1 - x) / 2);
    const wet = at(128 - dz * 5, 128 + dx * 5), gap = at(128 + dz * 5, 128 - dx * 5), below = at(128 + dx * 8, 128 + dz * 8);
    water[wet] = 1; gaps[gap] = 1; height[below] = -5;
    const site = { ground: { grid, height, water, gaps } } as unknown as Site;
    expect(gradeRoadEntrances(site, [entrance])).toBeGreaterThan(30);
    expect(height[wet]).toBeCloseTo(-.35); expect(height[gap]).toBeCloseTo(-.35); expect(height[below]).toBe(-5);
    // Excluded samples sit outside these wheel tracks or beyond the first seam.
    for (let j = 0; j < grid.nz; j++) for (let i = 0; i < grid.nx; i++) w.hf.setSample(i, j, height[(grid.nz - 1 - j) * grid.nx + grid.nx - 1 - i]!);
    for (const p of mason.pieces) w.structs.add(w.kind(p.kind), p.x, p.y, p.z, Math.round(p.yaw * 65536 / 360) & 65535, 0, 1e4);
    for (const side of [-1.5, 0, 1.5]) {
      let previous = NaN, largest = 0;
      for (let step = 0; step <= 800; step++) {
        const along = -4 + step / 100, x = 128 + dx * along - dz * side, z = 128 + dz * along + dx * side;
        expect(castWorld(w, x, 5, z, 0, -1, 0, 10)).not.toBe(HIT_NONE);
        const top = 5 - rayHit.t;
        if (Number.isFinite(previous)) largest = Math.max(largest, Math.abs(top - previous));
        previous = top;
      }
      expect(largest).toBeLessThan(.05);
    }
  }
});

test("emitted driving lanes meet on native lattice geometry and share one terminal profile across a crossfall", () => {
  const source = mkdtempSync(join(tmpdir(), "snark-road-lanes-"));
  try {
    mkdirSync(join(source, "blocks")); writeFileSync(join(source, "blocks/places.json"), "[]");
    for (const yaw of [17, 35, 157]) {
      const a = yaw * Math.PI / 180, dx = Math.cos(a), dz = -Math.sin(a), grid = gridAt([-256, -256, 256, 256]);
      const points: [number, number][] = [0, 35, 70].map(d => [256 - (240 + dx * d), 240 + dz * d - 256]);
      const way: Way = { id: 1, kind: "road_bridge", name: "fixture", class: "primary", lanes: 4, layer: 1, width_m: 16, closed: false, length_m: 70, points };
      writeFileSync(join(source, "blocks/ways.json"), JSON.stringify([way]));
      const n = grid.nx * grid.nz;
      const site = { source, ground: { grid, gaps: new Uint8Array(n), water: new Uint8Array(n), height: new Float32Array(n), heaps: { owner: new Int32Array(n).fill(-1) } },
        groundAt: (x: number, z: number) => 5 + ((z - 240) * dx - (x - 240) * dz) * .08,
        waterAt: () => 0, toLattice: (e: number, no: number) => [256 - e, 256 + no] } as unknown as Site;
      const pieces: Mason[] = [], made = makeBridges(site, m => { pieces.push(m); return true; }), w = flatWorld(8);
      const road = made.records[0]!; expect(road.entrances).toHaveLength(2);
      for (const e of road.entrances) {
        expect(new Set(e.slabs.slice(0, 4).map(p => p.y)).size).toBe(1);
        // The same holes used by levelFloor must protect the actual dry wheel approach from later building cuts.
        const frame = { ...worldFrame(grid), x: e.x, z: e.z, width: 40, depth: 40, rings: [[[-20, -20], [20, -20], [20, 20], [-20, 20]]] as [number, number][][] };
        const protectedFrame = bridgeHoles(frame, made.corridors, 1, 12);
        for (const side of [-1.5, 0, 1.5]) expect(protectedFrame.rings.slice(1).some(r => inRing(-e.dx * 4 - e.dz * side, -e.dz * 4 + e.dx * side, r))).toBe(true);
      }
      for (const p of pieces[0]!.pieces) w.structs.add(w.kind(p.kind), p.x, p.y, p.z, Math.round(p.yaw * 65536 / 360) & 65535, 0, 1e4);
      for (const side of [-1.5, 0, 1.5]) for (let sample = 0; sample <= 350; sample++) {
        const d = sample / 5, x = 240 + dx * d - dz * side, z = 240 + dz * d + dx * side;
        expect(castWorld(w, x, 20, z, 0, -1, 0, 25)).not.toBe(HIT_NONE);
        expect(20 - rayHit.t).toBeGreaterThan(4.8);
      }
    }
  } finally { rmSync(source, { recursive: true, force: true }); }
});

test("dry road runout follows its source bend, stops at water, and survives later doorway excavation", () => {
  const grid = gridAt([-128, -128, 128, 128]), n = grid.nx * grid.nz;
  const height = new Float32Array(n).fill(10), water = new Uint8Array(n), gaps = new Uint8Array(n);
  const site = { ground: { grid, height, water, gaps, heaps: { owner: new Int32Array(n).fill(-1) } }, groundAt: () => 10 } as unknown as Site;
  const points = [[100, 108], [116, 124], [128, 128], [160, 128]];
  const segments = points.slice(1).map((p, i) => ({ ax: points[i]![0]!, az: points[i]![1]!, bx: p[0]!, bz: p[1]!, half: 4, mtfcc: "S1200", line: 0 }));
  const roads = { segments } as ReturnType<typeof roadIndex>;
  const e: RoadEntrance = { x: 128, y: 10.1, z: 128, dx: 1, dz: 0, width: 8, slabs: [] };
  roadRunout(site, e, roads);
  expect(e.runout!.length).toBe(13);
  expect(e.runout!.at(-1)!.z).toBeLessThan(118);
  const index = (x: number, z: number) => Math.round((grid.z1 - z) / 2) * grid.nx + Math.round((grid.x1 - x) / 2);
  const kept = roadGroundSamples(site, [e]);
  expect(kept.has(index(114, 122))).toBe(true);
  expect(kept.has(index(104, 128))).toBe(false); // no invented straight continuation across the bend
  expect(kept.has(index(144, 128))).toBe(false); // no reservation beneath the elevated deck
  const a = { street: { x: 114, y: 1, z: 110 }, door: { x: 114, y: 1, z: 138 }, core: { x: 114, y: 1, z: 138 }, ramp: 1 };
  gradeApproaches(site, [a], -1, kept);
  expect(height[index(114, 122)]).toBe(10);
  expect(height[index(114, 138)]).toBe(1); // lower ground outside the reserved road is still graded
  water[index(116, 124)] = 1;
  roadRunout(site, e, roads);
  expect(e.runout!.length).toBeLessThan(8);
  expect(roadGroundSamples(site, [e]).has(index(116, 124))).toBe(false);
});

test("deeper shoulder grading follows its surveyed road and preserves lower crossings and later cuts", () => {
  const source = mkdtempSync(join(tmpdir(), "snark-road-shoulder-"));
  try {
    mkdirSync(join(source, "base"));
    const roadsFile = { features: [[[100, 128], [156, 128]], [[134, 100], [134, 156]]].map(coordinates => ({
      properties: { width_m: 8 }, geometry: { type: "LineString", coordinates },
    })) };
    writeFileSync(join(source, "base/roads.geojson"), JSON.stringify(roadsFile));
    const grid = gridAt([-128, -128, 128, 128]), n = grid.nx * grid.nz;
    const height = new Float32Array(n).fill(8), water = new Uint8Array(n), gaps = new Uint8Array(n), surface = new Uint8Array(n).fill(S.STREET);
    const site = { source, ground: { grid, height, water, gaps, surface }, toLattice: (x: number, z: number) => [x, z], groundAt: () => 10 } as unknown as Site;
    const index = (x: number, z: number) => (grid.z1 - z) / 2 * grid.nx + (grid.x1 - x) / 2;
    const e: RoadEntrance = { x: 128, y: 10, z: 128, dx: 1, dz: 0, width: 8,
      slabs: [{ kind: "core:zruin_floor4_concrete", x: 128, y: 9.8, z: 128, yaw: 0 }] };
    const roads = roadIndex(site), line = roadRunout(site, e, roads);
    expect(line).toBe(0);
    water[index(128, 126)] = 1;
    gaps[index(130, 126)] = 1;
    surveyRoadShoulder(site, e, roads, line!);
    height[index(128, 130)] = 7.5;
    gradeRoadEntrances(site, [e]);
    expect(height[index(128, 128)]).toBeCloseTo(9.98, 2);
    expect(height[index(134, 130)]).toBe(8);
    expect(height[index(128, 130)]).toBe(7.5);
    expect(height[index(128, 126)]).toBe(8);
    expect(height[index(130, 126)]).toBe(8);
  } finally { rmSync(source, { recursive: true, force: true }); }
});

test("a deep fill along a surveyed road stops at the deck's first slab", () => {
  const source = mkdtempSync(join(tmpdir(), "snark-road-fill-"));
  try {
    mkdirSync(join(source, "base"));
    writeFileSync(join(source, "base/roads.geojson"), JSON.stringify({ features: [{ properties: { width_m: 8 }, geometry: { type: "LineString", coordinates: [[100, 128], [156, 128]] } }] }));
    const grid = gridAt([-128, -128, 128, 128]), n = grid.nx * grid.nz;
    const height = new Float32Array(n).fill(8), water = new Uint8Array(n), gaps = new Uint8Array(n), surface = new Uint8Array(n).fill(S.STREET);
    const site = { source, ground: { grid, height, water, gaps, surface }, toLattice: (x: number, z: number) => [x, z], groundAt: () => 10 } as unknown as Site;
    const index = (x: number, z: number) => (grid.z1 - z) / 2 * grid.nx + (grid.x1 - x) / 2;
    // A deck climbing from its entrance at 10 m: its first slab at the abutment, a second 4 m on, 2.3 m over the ground.
    const e: RoadEntrance = { x: 128, y: 10, z: 128, dx: 1, dz: 0, width: 8, slabs: [{ kind: "core:zruin_floor4_concrete", x: 128, y: 9.8, z: 128, yaw: 0 },
      { kind: "core:zruin_floor4_concrete", x: 132, y: 10.1, z: 128, yaw: 0 }] };
    const roads = roadIndex(site), line = roadRunout(site, e, roads);
    surveyRoadShoulder(site, e, roads, line!);
    gradeRoadEntrances(site, [e]);
    expect(height[index(128, 128)]).toBeGreaterThan(9.9);
    expect(height[index(132, 128)]).toBe(8);
    // Nor beside a slab, where the cracks between lane slabs lie.
    expect(height[index(132, 132)]).toBe(8);
  } finally { rmSync(source, { recursive: true, force: true }); }
});

test("ground past a deck's first seam stops at the lowest slab round it", () => {
  const grid = gridAt([-128, -128, 128, 128]), n = grid.nx * grid.nz;
  const height = new Float32Array(n).fill(9.5), water = new Uint8Array(n), gaps = new Uint8Array(n);
  const site = { ground: { grid, height, water, gaps } } as unknown as Site;
  const index = (x: number, z: number) => (grid.z1 - z) / 2 * grid.nx + (grid.x1 - x) / 2;
  // Two lanes 6 m in, one 0.2 m over the other, meeting on a row of samples.
  const e: RoadEntrance = { x: 128, y: 10, z: 128, dx: 1, dz: 0, width: 8, slabs: [{ kind: "core:zruin_floor4_concrete", x: 128, y: 9.8, z: 128, yaw: 0 },
    { kind: "core:zruin_floor4_concrete", x: 134, y: 9.8, z: 126, yaw: 0 }, { kind: "core:zruin_floor4_concrete", x: 134, y: 10, z: 130, yaw: 0 }] };
  gradeRoadEntrances(site, [e]);
  expect(height[index(134, 128)]).toBeCloseTo(9.98, 2);
  expect(height[index(128, 128)]).toBeCloseTo(9.98, 2);
});

test("a dry uphill outer foot above the former half-metre gate still anchors the terminal slab", () => {
  const deck: DeckPoint[] = [0, 1, 2].map(i => ({ x: 100 + i * 3, y: 10 - i / 16, z: 128, yaw: 0, gap: false }));
  const slab = roadDeckSlab(deck, 0, 10.558);
  expect(slab.shape).toBe("floorroad4");
  const w = flatWorld(4), m = new Mason(worldFrame({ sizeX: 256, sizeZ: 256 }), 0);
  m.put(slab.shape, 100, slab.y, 128, "concrete", slab.yaw);
  for (const p of m.pieces) w.structs.add(w.kind(p.kind), p.x, p.y, p.z, Math.round(p.yaw * 65536 / 360) & 65535, 0, 1e4);
  expect(top(w, 98.001, 128)).toBeCloseTo(10.558, 2);
});

test("dry runout clearance removes a facade pier in the road while preserving its lower support and adjacent passage", () => {
  const e: RoadEntrance = { x: 100, y: 5, z: 128, dx: 1, dz: 0, width: 8, slabs: [],
    runout: [{ x: 100, y: 5, z: 128 }, { x: 76, y: 5, z: 128 }] };
  const blocking = { kind: "core:zruin_pier4_concrete", x: 88, y: 6, z: 128, yaw: 0 };
  const support = { ...blocking, y: 1 }, outside = { ...blocking, z: 138 };
  const floor = { ...blocking, kind: "core:zruin_floor4_concrete", y: 4.8 };
  const pieces = [blocking, support, outside, floor];
  clearCirculation(pieces, [], pieces.length, [], [{ deck: [], entrances: [e] }]);
  expect(pieces).toEqual([support, outside, floor]);
});

test("station access replans around a continuing road and remains walkable in both directions", () => {
  const source = mkdtempSync(join(tmpdir(), "snark-station-road-"));
  try {
    mkdirSync(join(source, "blocks")); mkdirSync(join(source, "base"));
    writeFileSync(join(source, "blocks/places.json"), JSON.stringify([{ kind: "station", name: "Station", e: -4, n: 0 }]));
    writeFileSync(join(source, "blocks/ways.json"), JSON.stringify([
      { id: 1, kind: "road_bridge", class: "primary", width_m: 8, name: null, lanes: 2, layer: 1, closed: false, length_m: 80, points: [[76, 0], [-4, 0]] },
      { id: 2, kind: "rail_bridge", class: "monorail", width_m: 4, name: null, lanes: 1, layer: 1, closed: false, length_m: 300, points: [[-4, -156], [-4, 144]] },
    ]));
    writeFileSync(join(source, "base/roads.geojson"), JSON.stringify({ features: [{ geometry: { type: "LineString", coordinates: [[156, 0], [-144, 0]] }, properties: { width_m: 8, mtfcc: "S1200" } }] }));
    const grid = gridAt([-256, -256, 256, 256]), n = grid.nx * grid.nz;
    const site = { source, ground: { grid, gaps: new Uint8Array(n), water: new Uint8Array(n), height: new Float32Array(n).fill(3), heaps: { owner: new Int32Array(n).fill(-1) } },
      groundAt: () => 3, waterAt: () => 0, toLattice: (e: number, north: number) => [256 - e, 256 + north] } as unknown as Site;
    const pieces: Mason["pieces"] = [];
    const made = makeBridges(site, m => { pieces.push(...m.pieces); return true; });
    const station = made.records.find(r => r.id === 2)!.access;
    expect(station).toHaveLength(1);
    clearCirculation(pieces, [], pieces.length, [], made.records);
    const w = flatWorld(8);
    for (let z = 0; z < w.hf.nz; z++) for (let x = 0; x < w.hf.nx; x++) w.hf.setSample(x, z, 3);
    for (const p of pieces) w.structs.add(w.kind(p.kind), p.x, p.y, p.z, Math.round(p.yaw * 65536 / 360) & 65535, 0, 1e4);
    const environment = new StaticVehicleWorld(w, () => ASPHALT);
    for (const direction of [-1, 1]) for (const speed of [0, 15, 25]) {
      const car = createVehicle(COMPACT, direction > 0 ? 250 : 280, 3, 256, direction * Math.PI / 2);
      car.vx = speed * direction;
      const end = direction > 0 ? 280 : 250;
      let impact = 0;
      for (let tick = 0; tick < 180 && direction * (end - car.x) > 0; tick++) {
        impact = Math.max(impact, stepVehicle(car, { throttle: 1, steer: 0, brake: 0, handbrake: false }, COMPACT, environment).impactSpeed);
      }
      expect(direction * (car.x - end)).toBeGreaterThanOrEqual(0);
      expect(impact).toBe(0);
    }
    const params = w.reg.move[w.kind("core:survivor")]!, points = station[0]!.points;
    for (const route of [points, [...points].reverse()]) {
      const b = new Body(); Object.assign(b, route[0]); b.y += .2;
      for (let tick = 0; tick < 30; tick++) stepBody(w, b, 0, 0, 0, 0, 0, params, TICK_DT);
      for (const p of route.filter((_, i) => i % 10 === 0 || i === route.length - 1).slice(1)) {
        for (let tick = 0; tick < 180 && Math.hypot(b.x - p.x, b.z - p.z) > .15; tick++) {
          const yaw = Math.round(Math.atan2(p.x - b.x, p.z - b.z) * 65536 / (Math.PI * 2)) & 65535;
          stepBody(w, b, 0, 90, yaw, 0, 0, params, TICK_DT);
        }
        for (let tick = 0; tick < 12; tick++) stepBody(w, b, 0, 0, 0, 0, 0, params, TICK_DT);
        expect(Math.hypot(b.x - p.x, b.z - p.z)).toBeLessThan(.25);
        expect(Math.abs(b.y - p.y)).toBeLessThan(.15);
      }
    }
  } finally { rmSync(source, { recursive: true, force: true }); }
});

test("a viaduct's deck, piers and sills stand at the same places in two cuts that clip it", () => {
  const source = mkdtempSync(join(tmpdir(), "snark-viaduct-"));
  try {
    mkdirSync(join(source, "blocks")); writeFileSync(join(source, "blocks/places.json"), "[]");
    // One rail viaduct 1.8 km long, its corners unevenly spaced, through both cuts' middle.
    const way: Way = { id: 7, kind: "rail_bridge", name: null, class: "rail", lanes: null, layer: 1, width_m: 8, closed: false, length_m: 1800,
      points: [[-900, 20], [-611, 12], [-333, 31], [-97, 3], [158, -22], [407, 9], [900, 40]] };
    writeFileSync(join(source, "blocks/ways.json"), JSON.stringify([way]));
    // The same lattice in both: a cut of 512 m, and one of 1,024 m round it.
    const laid = (half: number, frame: number) => {
      const grid = gridAt([-half, -half, half, half], 2, [frame, frame]), n = grid.nx;
      const site = { source, ground: { grid, gaps: new Uint8Array(n * n), water: new Uint8Array(n * n), height: new Float32Array(n * n), heaps: { owner: new Int32Array(n * n).fill(-1) } },
        groundAt: () => 1, waterAt: () => 0, toLattice: (e: number, no: number) => [grid.east + grid.x0 - e, no - grid.south + grid.z0] } as unknown as Site;
      const built: Mason[] = [], made = makeBridges(site, m => { built.push(m); return true; });
      // What stands 30 m or more inside the smaller cut, by kind and place.
      const within = (x: number): boolean => Math.abs(x - 512) < 256 - 30;
      const places = (kind: string): string[] => built.flatMap(m => m.pieces).filter(p => p.kind.includes(kind) && within(p.x)).map(p => `${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)}`).sort();
      return { deck: made.records[0]!.deck.filter(d => within(d.x)).map(d => `${d.x.toFixed(3)},${d.z.toFixed(3)}`).sort(), piers: places("_pier4_"), sills: places("_sill4_") };
    };
    const [inner, outer] = [laid(256, 2052), laid(512, 2048)];
    expect(inner.deck.length).toBeGreaterThan(100);
    expect(inner.piers.length).toBeGreaterThan(20);
    expect(inner.sills.length).toBeGreaterThan(50);
    expect(inner).toEqual(outer);
  } finally { rmSync(source, { recursive: true, force: true }); }
});

test("a road bridge a cut holds only a sliver of is left out, not laid from one point", () => {
  const source = mkdtempSync(join(tmpdir(), "snark-sliver-"));
  try {
    mkdirSync(join(source, "blocks")); writeFileSync(join(source, "blocks/places.json"), "[]");
    // Two road bridges: one whole in the cut, one that comes 0.3 m in over its east edge.
    const road = (id: number, points: [number, number][]): Way => ({ id, kind: "road_bridge", name: null, class: "primary", lanes: 2, layer: 1, width_m: 8, closed: false, length_m: 100, points });
    writeFileSync(join(source, "blocks/ways.json"), JSON.stringify([road(1, [[-60, 0], [60, 0]]), road(2, [[255.7, 100], [400, 100]])]));
    const grid = gridAt([-256, -256, 256, 256], 2, [2048, 2048]), n = grid.nx;
    const site = { source, ground: { grid, gaps: new Uint8Array(n * n), water: new Uint8Array(n * n), height: new Float32Array(n * n), heaps: { owner: new Int32Array(n * n).fill(-1) } },
      groundAt: () => 1, waterAt: () => 0, toLattice: (e: number, no: number) => [grid.east + grid.x0 - e, no - grid.south + grid.z0] } as unknown as Site;
    const made = makeBridges(site, () => true);
    expect(made.records.map((r) => r.deck.length >= 2)).toEqual(made.records.map(() => true));
    expect(made.records.some((r) => r.id === 1)).toBe(true);
  } finally { rmSync(source, { recursive: true, force: true }); }
});

/** A site of a 512 m lattice square with these ways, its ground from `groundAt`, no water and no stations. */
function waySite(ways: Way[], groundAt: (x: number, z: number) => number = () => 1): { site: Site; done: () => void } {
  const source = mkdtempSync(join(tmpdir(), "snark-layers-"));
  mkdirSync(join(source, "blocks")); writeFileSync(join(source, "blocks/places.json"), "[]");
  writeFileSync(join(source, "blocks/ways.json"), JSON.stringify(ways));
  const grid = gridAt([-256, -256, 256, 256]), n = grid.nx * grid.nz;
  const site = { source, ground: { grid, gaps: new Uint8Array(n), water: new Uint8Array(n), height: new Float32Array(n), heaps: { owner: new Int32Array(n).fill(-1) } },
    groundAt, waterAt: () => 0, toLattice: (e: number, no: number) => [256 - e, 256 + no] } as unknown as Site;
  return { site, done: () => rmSync(source, { recursive: true, force: true }) };
}
const road = (id: number, layer: number, cls: string, points: [number, number][], kind: Way["kind"] = "road_bridge"): Way =>
  ({ id, kind, name: null, class: cls, lanes: 2, layer, width_m: null, closed: false, length_m: 0, points });
/** The heights of two decks where they pass nearest each other on the plan. */
function crossing(a: DeckPoint[], b: DeckPoint[]): { a: number; b: number; plan: number } {
  let best = { a: NaN, b: NaN, plan: Infinity };
  for (const p of a) for (const q of b) { const plan = Math.hypot(p.x - q.x, p.z - q.z); if (plan < best.plan) best = { a: p.y, b: q.y, plan }; }
  return best;
}

test("layers 1 and 3 stand at least 5 m apart where they cross", () => {
  // Two short freeway bridges, each ending on the ground at both ends, as at the Four Level Interchange.
  const { site, done } = waySite([road(1, 1, "motorway", [[-100, 0], [100, 0]]), road(2, 3, "motorway", [[0, -100], [0, 100]])]);
  try {
    const made = makeBridges(site, () => true);
    const [low, high] = [made.records.find((r) => r.id === 1)!, made.records.find((r) => r.id === 2)!];
    const at = crossing(low.deck, high.deck);
    expect(at.plan).toBeLessThan(2);
    expect(at.b - at.a).toBeGreaterThanOrEqual(5);
    // Both still come down to the ground at their ends.
    for (const r of [low, high]) for (const d of [r.deck[0]!, r.deck.at(-1)!]) expect(d.y - 1).toBeLessThan(.5);
  } finally { done(); }
});

test("a ramp leaves the freeway's height unchanged at their shared node", () => {
  // A motorway link onto a primary road: the link's class stands it higher than the road it leaves.
  const freeway = road(1, 1, "primary", [[-150, 0], [0, 0], [150, 0]]);
  const ramp = road(2, 2, "motorway_link", [[0, 0], [60, 40], [140, 100]]);
  const heights = (ways: Way[]) => {
    const { site, done } = waySite(ways);
    try {
      const made = makeBridges(site, () => true);
      const deck = (id: number) => made.records.find((r) => r.id === id)?.deck ?? [];
      const node = (d: DeckPoint[]) => d.reduce((a, b) => Math.hypot(b.x - 256, b.z - 256) < Math.hypot(a.x - 256, a.z - 256) ? b : a);
      return { freeway: node(deck(1)).y, ramp: deck(2).length ? node(deck(2)).y : NaN, rampDeck: deck(2) };
    } finally { done(); }
  };
  const alone = heights([freeway]), joined = heights([freeway, ramp]);
  expect(joined.freeway).toBe(alone.freeway);
  expect(joined.ramp).toBe(alone.freeway);
  // The ramp rises from the road to its own class's height at no more than the grade.
  expect(Math.max(...joined.rampDeck.map((d) => d.y))).toBeGreaterThan(alone.freeway + 1.5);
  for (let i = 1; i < joined.rampDeck.length; i++) {
    const a = joined.rampDeck[i - 1]!, b = joined.rampDeck[i]!;
    expect(Math.abs(b.y - a.y)).toBeLessThanOrEqual(Math.max(.3125, Math.hypot(b.x - a.x, b.z - a.z) * .1 + .07));
  }
});

test("footways of three layers along one line stand a level apart", () => {
  // Three walkways mapped over each other on the same points, as at a stair tower on the Las Vegas Strip.
  const line: [number, number][] = [[-8, 6], [-4, 0], [0, -6], [4, -12]];
  const { site, done } = waySite([1, 2, 3].map((layer) => road(layer, layer, "footway", line)), () => 700);
  try {
    const decks = makeBridges(site, () => true).records.sort((a, b) => a.id - b.id).map((r) => r.deck);
    for (const [low, high] of [[0, 1], [1, 2], [0, 2]] as const) {
      const at = crossing(decks[low]!, decks[high]!);
      expect(at.b - at.a).toBeGreaterThanOrEqual(5);
    }
  } finally { done(); }
});

test("a dry rail end comes down onto its embankment and one on flat ground stays up", () => {
  // Embankments 5 m high hold the first line's ends; the second crosses flat ground, as at an elevated station.
  const ground = (x: number, z: number) => z < 200 && Math.abs(x - 256) >= 90 ? 6 : 1;
  // Each line has a point 10 m in from each end, whose height the end would otherwise be raised to.
  const rail = (id: number, n: number): Way => ({ ...road(id, 1, "rail", [[-100, n], [-90, n], [90, n], [100, n]], "rail_bridge"), lanes: null });
  const { site, done } = waySite([rail(1, -100), rail(2, 60)], ground);
  // Buildings stand past both ends, so no approach can be laid onto the embankment beyond them.
  const { grid, heaps } = site.ground;
  for (let row = 0; row < grid.nz; row++) for (let col = 0; col < grid.nx; col++) if (Math.abs(grid.x1 - col * 2 - 256) > 106) heaps.owner[row * grid.nx + col] = 0;
  try {
    const made = makeBridges(site, () => true);
    const embanked = made.records.find((r) => r.id === 1)!, flat = made.records.find((r) => r.id === 2)!;
    expect(embanked.approaches).toBe(0);
    for (const d of [embanked.deck[0]!, embanked.deck.at(-1)!]) expect(d.y - ground(d.x, d.z)).toBeLessThan(1);
    // Its deck still spans the low ground between at a clearance.
    for (const d of embanked.deck.filter((d) => Math.abs(d.x - 256) < 80)) expect(d.y - 1).toBeGreaterThan(5);
    for (const d of [flat.deck[0]!, flat.deck.at(-1)!]) expect(d.y - 1).toBeGreaterThan(5);
  } finally { done(); }
});

test("a bridge digs its water only through its shadow and low banks, not real land", () => {
  const grid = gridAt([-100, -100, 100, 100]), n = grid.nx;
  const way = road(1, 1, "primary", []);
  /** The ground left at the bridge's middle, and whether it is water, with land of `top` m in a band `across` samples wide. */
  const dug = (top: number, across: number): { height: number; water: number } => {
    const height = new Float32Array(n * n).fill(top), water = new Uint8Array(n * n);
    for (let row = 0; row < n; row++) for (let col = 0; col < n; col++) if (Math.abs(row - 50) > across / 2) water[row * n + col] = 1;
    // The bridge runs along the band, as a causeway's does beside it.
    cutBridgeWater([{ way, points: [[60, 100], [140, 100]], width: 12, outline: false }], height, water, grid);
    return { height: height[50 * n + 50]!, water: water[50 * n + 50]! };
  };
  // A causeway 3 m over the bay with the water 30 m off: real land.
  expect(dug(3, 30)).toEqual({ height: 3, water: 0 });
  // A bank at the water's level there: the bed the two waters share.
  expect(dug(.5, 30)).toEqual({ height: -3, water: 1 });
  // Dry ground no wider than the deck's shadow is dug however high it stands.
  expect(dug(3, 8)).toEqual({ height: -3, water: 1 });
});

test("a viaduct keeps one height where it changes layer beside its other carriageway", () => {
  // Three lanes each way, 12 m decks with their centre lines 11 m apart.
  const three = (way: Way): Way => ({ ...way, lanes: 3 });
  const ahead = [three(road(1, 1, "motorway", [[-150, 0], [0, 0]])), three(road(2, 2, "motorway", [[0, 0], [150, 0]]))];
  const other = three(road(3, 1, "motorway", [[-150, 11], [150, 11]]));
  const decks = (ways: Way[]) => {
    const { site, done } = waySite(ways);
    try { const made = makeBridges(site, () => true); return (id: number) => made.records.find((r) => r.id === id)!.deck; } finally { done(); }
  };
  const alone = decks(ahead), beside = decks([...ahead, other]);
  // No step where the layer changes.
  expect(beside(1).at(-1)!.y).toBe(beside(2)[0]!.y);
  // The carriageway beside it merges with it, as decks side by side do, but lifts the higher layer's stretch no level.
  const top = (deck: DeckPoint[]) => Math.max(...deck.map((d) => d.y));
  expect(top(beside(2))).toBeLessThan(top(alone(2)) + .5);
});

test("decks meeting at a layer change with a third over them do not lift each other away", () => {
  // A viaduct changing layer where another freeway runs over its joint at a slant, as in a stacked interchange.
  const three = (way: Way): Way => ({ ...way, lanes: 3 });
  const { site, done } = waySite([three(road(1, 1, "motorway", [[-150, 0], [0, 0]])), three(road(2, 2, "motorway", [[0, 0], [150, 0]])),
    three(road(3, 1, "motorway", [[-150, -20], [150, 20]]))]);
  try {
    const made = makeBridges(site, () => true);
    const top = Math.max(...made.records.flatMap((r) => r.deck.map((d) => d.y)));
    // The freeway's own clearance and a level over it at most: no climb pass after pass.
    expect(top).toBeLessThan(1 + 5 + LEVEL + 3);
    expect(made.records.find((r) => r.id === 1)!.deck.at(-1)!.y).toBe(made.records.find((r) => r.id === 2)!.deck[0]!.y);
  } finally { done(); }
});

test("a stair of the top storey's layer ending among stacked walkways keeps them apart", () => {
  // Walkways of three layers on the same points, and a stair of the third ending at one of the points they share.
  const line: [number, number][] = [[-8, 6], [-4, 0], [0, -6], [4, -12]];
  const stair = road(9, 3, "steps", [[-4, 0], [6, 4], [12, 2]]);
  const { site, done } = waySite([...[1, 2, 3].map((layer) => road(layer, layer, "footway", line)), stair], () => 700);
  try {
    const decks = makeBridges(site, () => true).records.filter((r) => r.id <= 3).sort((a, b) => a.id - b.id).map((r) => r.deck);
    for (const [low, high] of [[0, 1], [1, 2]] as const) {
      const at = crossing(decks[low]!, decks[high]!);
      expect(at.b - at.a).toBeGreaterThanOrEqual(5);
    }
  } finally { done(); }
});

test("a viaduct lifted over a stack past its layer change keeps the joint level", () => {
  // Layers 1 to 3 cross 90 m past the joint, so the fourth stands 16.5 m up there and comes down toward the joint.
  const crossings = [3, 2, 1].map((layer, i) => road(10 + layer, layer, "primary", [[90 + i, -100], [90 + i, 100]]));
  const { site, done } = waySite([road(1, 1, "motorway", [[-150, 0], [0, 0]]), road(2, 4, "motorway", [[0, 0], [200, 0]]), ...crossings]);
  try {
    const made = makeBridges(site, () => true), deck = (id: number) => made.records.find((r) => r.id === id)!.deck;
    expect(Math.max(...deck(2).map((d) => d.y))).toBeGreaterThan(15);
    expect(deck(1).at(-1)!.y).toBe(deck(2)[0]!.y);
  } finally { done(); }
});

/** The worst height step from a deck's points to the other's nearest where that lies within `within` m on the plan: neither
 * one surface nor a level apart. */
function clash(a: DeckPoint[], b: DeckPoint[], within: number): number {
  let worst = 0;
  for (const p of a) {
    const q = b.reduce((m, o) => Math.hypot(o.x - p.x, o.z - p.z) < Math.hypot(m.x - p.x, m.z - p.z) ? o : m), dy = Math.abs(p.y - q.y);
    if (Math.hypot(p.x - q.x, p.z - q.z) < within && dy > .3 && dy < LEVEL - .5) worst = Math.max(worst, dy);
  }
  return worst;
}

test("a crossover of a higher layer between two tram tracks lies on the tracks it joins", () => {
  const tram = (id: number, layer: number, points: [number, number][]): Way => ({ ...road(id, layer, "tram", points, "rail_bridge"), lanes: null });
  const { site, done } = waySite([tram(1, 1, [[-150, 0], [-15, 0], [150, 0]]), tram(2, 1, [[-150, 6.9], [15, 6.9], [150, 6.9]]),
    tram(3, 2, [[-15, 0], [-5, 2.3], [5, 4.6], [15, 6.9]])]);
  try {
    const decks = makeBridges(site, () => true).records.sort((a, b) => a.id - b.id).map((r) => r.deck);
    for (const track of [decks[0]!, decks[1]!]) expect(clash(track, decks[2]!, 3.5)).toBe(0);
  } finally { done(); }
});

test("a footway beside a road of a higher layer comes up to the road's deck", () => {
  // The road rises to its layer's height mid-way; its sidewalk, mapped as a way of its own at the layer under it, beside it.
  const { site, done } = waySite([{ ...road(1, 2, "secondary", [[-100, 0], [0, 0], [100, 0]]), lanes: 4 }, road(2, 1, "footway", [[-100, 8.2], [100, 8.2]])]);
  try {
    const made = makeBridges(site, () => true), deck = (id: number) => made.records.find((r) => r.id === id)!.deck;
    expect(Math.max(...deck(1).map((d) => d.y))).toBeGreaterThan(5);
    expect(clash(deck(1), deck(2), 9.5)).toBe(0);
  } finally { done(); }
});

test("a road under a footbridge keeps its height where the bridge's walk comes down beside it", () => {
  // A footbridge of the higher layer over the road ends on a walk beside the road, which falls back to the road's height.
  const road1 = road(1, 1, "primary", [[-150, 0], [-75, 0], [10, 0], [75, 0], [150, 0]]);
  const bridge = road(2, 2, "footway", [[0, -40], [0, -20], [0, 7]]), walk = road(3, 2, "footway", [[0, 7], [75, 7], [150, 7]]);
  const decks = (ways: Way[]) => {
    const { site, done } = waySite(ways);
    try { const made = makeBridges(site, () => true); return (id: number) => made.records.find((r) => r.id === id)!.deck; } finally { done(); }
  };
  const alone = decks([road1]), all = decks([road1, bridge, walk]), deck = all(1);
  // The road is lifted no level and has no step: the walk beside it does not carry it up toward the bridge.
  expect(Math.max(...deck.map((d) => d.y))).toBeLessThan(Math.max(...alone(1).map((d) => d.y)) + .5);
  for (let i = 1; i < deck.length; i++) expect(Math.abs(deck[i]!.y - deck[i - 1]!.y)).toBeLessThanOrEqual(.3125);
  const at = crossing(deck, all(2));
  expect(at.b - at.a).toBeGreaterThanOrEqual(5);
});

test("a ramp climbing off a lower deck carries it up where the two overlap", () => {
  // The ramp runs along the road's edge, then the two part and the ramp stands over a street 40 m on.
  const { site, done } = waySite([road(1, 1, "primary", [[-150, 0], [-75, 0], [0, 0], [75, -30], [150, -60]]),
    road(2, 3, "primary", [[-150, 5], [-75, 5], [0, 5], [75, 33.5], [150, 62]]), road(3, 1, "primary", [[10, 40], [30, 25], [50, 10], [70, -5]])]);
  try {
    const decks = makeBridges(site, () => true).records.sort((a, b) => a.id - b.id).map((r) => r.deck);
    expect(clash(decks[0]!, decks[1]!, 8)).toBe(0);
    const over = crossing(decks[1]!, decks[2]!);
    expect(over.a - over.b).toBeGreaterThanOrEqual(5);
  } finally { done(); }
});

test("a level that comes back down to the deck under it nearby does not stand over it", () => {
  // The higher viaduct changes layer 120 m past the crossing and its lower stretch comes round onto the road it crossed.
  const { site, done } = waySite([road(1, 1, "primary", [[-230, -200], [-80, -200], [230, -200]]), road(2, 2, "primary", [[-200, -230], [-200, -80]]),
    road(3, 1, "primary", [[-200, -80], [-80, -80], [-80, -200]])]);
  try {
    const made = makeBridges(site, () => true), deck = (id: number) => made.records.find((r) => r.id === id)!.deck;
    const at = crossing(deck(1), deck(2));
    expect(Math.abs(at.b - at.a)).toBeLessThan(.5);
    expect(Math.max(...made.records.flatMap((r) => r.deck.map((d) => d.y)))).toBeLessThan(1 + 5 + 3);
  } finally { done(); }
});

test("a level stands over a lower deck when its way back down to it lies far off", () => {
  // As above, but the layer change and the way round lie some 400 m from the crossing.
  const { site, done } = waySite([road(1, 1, "primary", [[-230, -200], [200, -200], [230, -200]]), road(2, 2, "primary", [[-200, -230], [-200, 200]]),
    road(3, 1, "primary", [[-200, 200], [200, 200], [200, -200]])]);
  try {
    const made = makeBridges(site, () => true), deck = (id: number) => made.records.find((r) => r.id === id)!.deck;
    const at = crossing(deck(1), deck(2));
    expect(at.b - at.a).toBeGreaterThanOrEqual(5);
  } finally { done(); }
});

test("a walk of a lower layer leaving a higher sidewalk starts on the sidewalk", () => {
  // The sidewalk rises with the freeway beside it; the walk leaves it at a vertex of its own and runs under its edge a while.
  const { site, done } = waySite([road(1, 3, "footway", [[-150, 0], [-50, 0], [0, 0], [50, 0], [150, 0]]),
    { ...road(2, 3, "motorway", [[-150, 7], [-50, 7], [50, 7], [150, 7]]), lanes: 3 }, road(3, 2, "footway", [[0, 0], [-20, -3], [-60, -3], [-80, -40], [-100, -80]])]);
  try {
    const made = makeBridges(site, () => true), deck = (id: number) => made.records.find((r) => r.id === id)!.deck;
    const sidewalk = deck(1), walk = deck(3), joint = sidewalk.reduce((a, b) => Math.hypot(b.x - 256, b.z - 256) < Math.hypot(a.x - 256, a.z - 256) ? b : a);
    expect(joint.y).toBeGreaterThan(1 + 5 + 1);
    expect(Math.abs(walk[0]!.y - joint.y)).toBeLessThan(.2);
    expect(clash(walk, sidewalk, 4)).toBe(0);
  } finally { done(); }
});

test("a pier cuts the buildings standing on it, where a bridge's deck opens one it passes through", () => {
  const { site, done } = waySite([road(1, 1, "footway", [[-100, 0], [0, 0], [100, 0]]), road(2, 1, "pier", [[-100, 60], [100, 60]], "pier")]);
  try {
    const { corridors } = makeBridges(site, () => true), along = (z: number) => corridors.filter((c) => Math.abs(c.a[1] - z) < 1);
    expect(along(256).length).toBeGreaterThan(10);
    expect(along(256).every((c) => c.deck === true)).toBe(true);
    expect(along(316).length).toBeGreaterThan(10);
    expect(along(316).some((c) => c.deck)).toBe(false);
  } finally { done(); }
});

test("a footway and its street up a hill keep their grade side by side", () => {
  // The ground climbs 8 m in 100 m along both; each point settles with the other's nearest, not the highest near it.
  const hill = (x: number) => 1 + Math.max(0, x - 156) * .08;
  const walk = road(2, 1, "footway", [[-100, 7], [-50, 7], [0, 7], [50, 7], [100, 7]]);
  const decks = (ways: Way[]) => {
    const { site, done } = waySite(ways, hill);
    try { return makeBridges(site, () => true).records.find((r) => r.id === 2)!.deck; } finally { done(); }
  };
  const alone = decks([walk]), beside = decks([walk, road(1, 1, "residential", [[-100, 0], [-50, 0], [0, 0], [50, 0], [100, 0]])]);
  // Over the points both lay, approaches aside.
  const at = new Map(alone.map((d) => [`${d.x.toFixed(2)},${d.z.toFixed(2)}`, d.y]));
  const lifts = beside.flatMap((d) => { const y = at.get(`${d.x.toFixed(2)},${d.z.toFixed(2)}`); return y === undefined ? [] : [d.y - y]; });
  expect(lifts.length).toBeGreaterThan(40);
  expect(Math.max(...lifts)).toBeLessThan(1);
});

test("a wide deck beside another way's authored broken span leaves its lanes there open", () => {
  // A broken span on a footway 10 m from a road 16 m wide, its gap reaching under the road's outer lane.
  const { site, done } = waySite([{ ...road(1, 1, "secondary", [[-100, 0], [100, 0]]), lanes: 4 }, road(2, 1, "footway", [[-100, 10], [100, 10]])]);
  const { grid, gaps } = site.ground, inGap = (x: number, z: number) => gaps[Math.round((grid.z1 - z) / 2) * grid.nx + Math.round((grid.x1 - x) / 2)] === 1;
  for (let row = 0; row < grid.nz; row++) for (let col = 0; col < grid.nx; col++) {
    const x = grid.x1 - col * 2, z = grid.z1 - row * 2;
    if (Math.abs(x - 256) <= 10 && z >= 260 && z <= 270) gaps[row * grid.nx + col] = 1;
  }
  try {
    const built: Mason[] = [], made = makeBridges(site, (m) => { built.push(m); return true; });
    expect(made.records.find((r) => r.id === 2)!.deck.some((d) => d.gap)).toBe(true);
    const slabs = built.flatMap((m) => m.pieces).filter((p) => /_floor/.test(p.kind));
    expect(slabs.length).toBeGreaterThan(100);
    expect(slabs.filter((p) => inGap(p.x, p.z))).toEqual([]);
  } finally { done(); }
});

test("three layers crossing at shallow angles stand a level apart and no higher", () => {
  // Freeways of layers 1, 2 and 3 through one place 12 degrees apart, as stacked connectors cross at an interchange.
  const at = (angle: number, r: number): [number, number] => [Math.cos(angle * Math.PI / 180) * r, Math.sin(angle * Math.PI / 180) * r];
  const ways = [[1, 0], [2, 12], [3, -12]].map(([layer, angle]) => ({ ...road(layer!, layer!, "motorway", [at(angle!, -150), at(angle!, 150)]), lanes: 3 }));
  const { site, done } = waySite(ways);
  try {
    const decks = makeBridges(site, () => true).records.sort((a, b) => a.id - b.id).map((r) => r.deck);
    for (const [low, high] of [[0, 1], [1, 2], [0, 2]] as const) {
      const c = crossing(decks[low]!, decks[high]!);
      expect(c.b - c.a).toBeGreaterThanOrEqual(5);
    }
    expect(Math.max(...decks.flat().map((d) => d.y))).toBeLessThan(1 + 5 + 2 * LEVEL + 3);
  } finally { done(); }
});

test("the Four Level Interchange's decks stand a level apart where they cross and climb no further", () => {
  // Los Angeles's stack as mapped, about its middle: the Hollywood and Santa Ana Freeways at layer 3, two connectors at 2,
  // the Harbor Freeway's two carriageways at 1, every one a bridge way of its own ending on the ground.
  const way = (id: number, layer: number, cls: string, lanes: number, points: [number, number][]): Way => ({ ...road(id, layer, cls, points), lanes });
  const { site, done } = waySite([
    way(1, 3, "motorway", 3, [[-50.6, 70.9], [51.7, -71.5]]), way(2, 3, "motorway", 3, [[57.1, -42.6], [-24.9, 71.1], [-36.2, 86.5], [-45.2, 99.0]]),
    way(3, 2, "motorway_link", 1, [[-46.5, 39.6], [-34.8, 32.5], [-24.3, 27.6], [-11.7, 23.3], [0, 21.3], [11.8, 20.6], [23.5, 21.9], [34.6, 24.1], [45.9, 27.9], [56.6, 32.6]]),
    way(4, 2, "motorway_link", 2, [[53.6, -11.2], [51.8, -9.8], [41.7, -3.7], [31.8, 1.1], [20.6, 5.2], [9.3, 7.0], [-2.2, 7.9], [-14.0, 7.2], [-26.6, 4.9], [-37.8, 1.2], [-49.6, -4.2]]),
    way(5, 1, "motorway", 3, [[-34.4, -37.2], [52.2, 55.3]]), way(6, 1, "motorway", 3, [[42.5, 64.6], [-44.3, -27.9]]),
  ]);
  try {
    const records = makeBridges(site, () => true).records, deck = (id: number) => records.find((r) => r.id === id)!.deck;
    for (const [low, high] of [[5, 1], [6, 1], [5, 2], [5, 3], [6, 4], [3, 1]] as const) {
      const c = crossing(deck(low), deck(high));
      if (c.plan < 4) expect(c.b - c.a).toBeGreaterThanOrEqual(5);
    }
    expect(Math.max(...records.flatMap((r) => r.deck.map((d) => d.y)))).toBeLessThan(1 + 5 + 3 * LEVEL + 3);
  } finally { done(); }
});

test("a road's end stays on the ground where the carriageway beside it turned away", () => {
  // A street and a freeway side by side, the freeway higher; 70 m on the freeway turns north, 30 m short of the street's end.
  const street = road(1, 1, "residential", [[-100, 0], [0, 0], [100, 0]]);
  const freeway = { ...road(2, 1, "motorway", [[-100, 9], [30, 9], [70, 40], [100, 80]]), lanes: 3 };
  const { site, done } = waySite([street, freeway]);
  try {
    const deck = makeBridges(site, () => true).records.find((r) => r.id === 1)!.deck;
    expect(Math.abs(deck.at(-1)!.y - 1.1)).toBeLessThan(.5);
  } finally { done(); }
});

test("a road continuing another keeps its grade toward the joint, not a flat run", () => {
  // Two streets end to end, each down to the ground at its far end: the deck falls from the joint at its grade on each side.
  const { site, done } = waySite([road(1, 1, "secondary", [[-100, 0], [0, 0]]), road(2, 1, "secondary", [[0, 0], [100, 0]])]);
  try {
    const deck = makeBridges(site, () => true).records.find((r) => r.id === 1)!.deck;
    const joint = deck.reduce((a, b) => Math.hypot(b.x - 256, b.z - 256) < Math.hypot(a.x - 256, a.z - 256) ? b : a);
    const off = deck.reduce((a, b) => Math.abs(Math.hypot(b.x - 256, b.z - 256) - 30) < Math.abs(Math.hypot(a.x - 256, a.z - 256) - 30) ? b : a);
    expect(joint.y - off.y).toBeGreaterThan(.6);
  } finally { done(); }
});

test("a level two up stands over a road beside where the road changes layer", () => {
  // A freeway changes from layer 1 to 2 at a joint 60 m from where a connector of layer 3 crosses it.
  const { site, done } = waySite([road(1, 1, "motorway", [[-150, 0], [0, 0]]), road(2, 2, "motorway", [[0, 0], [150, 0]]),
    road(3, 3, "motorway", [[-60, -100], [-60, 100]])]);
  try {
    const made = makeBridges(site, () => true), deck = (id: number) => made.records.find((r) => r.id === id)!.deck;
    const at = crossing(deck(1), deck(3));
    expect(at.plan).toBeLessThan(2);
    expect(at.b - at.a).toBeGreaterThanOrEqual(5);
  } finally { done(); }
});

test("a street ending under a freeway of the layer over it stands a level under it", () => {
  // The street's bridge ends 1 m inside the freeway's deck, as 22nd Street's does under the Southern Embarcadero Freeway.
  const { site, done } = waySite([{ ...road(1, 2, "motorway", [[-150, 0], [-50, 0], [50, 0], [150, 0]]), lanes: 4 },
    road(2, 1, "residential", [[0, -100], [0, -60], [0, -20], [0, -1]])]);
  try {
    const made = makeBridges(site, () => true), deck = (id: number) => made.records.find((r) => r.id === id)!.deck;
    const at = crossing(deck(2), deck(1));
    expect(at.plan).toBeLessThan(2);
    expect(at.b - at.a).toBeGreaterThanOrEqual(5);
  } finally { done(); }
});

test("a ramp ending on a lower road and lying along it settles onto it", () => {
  // The ramp of layer 2 runs beside the road's edge for 60 m to their joint, where the road falls toward its end.
  const { site, done } = waySite([{ ...road(1, 1, "motorway", [[-150, 0], [0, 0], [150, 0]]), lanes: 3 },
    road(2, 2, "motorway_link", [[0, 0], [-30, 8], [-60, 10], [-120, 30], [-200, 60]])]);
  try {
    const decks = makeBridges(site, () => true).records.sort((a, b) => a.id - b.id).map((r) => r.deck);
    // Along the ramp, where the two decks overlap a metre or more.
    expect(clash(decks[1]!, decks[0]!, 9)).toBe(0);
  } finally { done(); }
});

test("a swim lane keeps off building footprints and from under decks too low to swim", () => {
  // Deep water 120 m across; a footbridge, and 8 m south of its western half one level with its low bank; a footprint by its
  // eastern half.
  const { site, done } = waySite([road(1, 1, "footway", [[-80, 0], [0, 0]]), road(2, 1, "footway", [[-80, 8], [-40, 8], [0, 8], [40, 8], [80, 8]])],
    (x) => (Math.abs(x - 256) < 60 ? -5 : .15));
  const { grid, heaps } = site.ground, footprint = (x: number, z: number) => x >= 216 && x <= 236 && z >= 266 && z <= 280;
  for (let row = 0; row < grid.nz; row++) for (let col = 0; col < grid.nx; col++) if (footprint(grid.x1 - col * 2, grid.z1 - row * 2)) heaps.owner[row * grid.nx + col] = 0;
  try {
    const made = makeBridges(site, () => true), low = made.records.find((r) => r.id === 1)!.deck;
    const lanes = made.records.find((r) => r.id === 2)!.swim;
    expect(lanes.length).toBeGreaterThan(0);
    expect(Math.max(...low.map((d) => d.y))).toBeLessThanOrEqual(.8);
    for (const s of lanes) for (let t = -s.distance; t <= s.distance; t++) {
      const x = s.x + s.dx * t, z = s.z + s.dz * t;
      expect(footprint(x, z)).toBe(false);
      expect(low.some((d) => Math.hypot(d.x - x, d.z - z) < 3)).toBe(false);
    }
  } finally { done(); }
});

test("a swim lane leaves a corridor that opens a building standing in its water", () => {
  const { site, done } = waySite([road(1, 1, "footway", [[-80, 0], [-40, 0], [0, 0], [40, 0], [80, 0]])], (x) => (Math.abs(x - 256) < 60 ? -5 : .15));
  try {
    const made = makeBridges(site, () => true), lanes = made.records[0]!.swim;
    expect(lanes.length).toBeGreaterThan(0);
    for (const s of lanes) {
      const c = made.corridors.find((c) => c.deck && c.low === -2.5 && Math.hypot((c.a[0] + c.b[0]) / 2 - s.x, (c.a[1] + c.b[1]) / 2 - s.z) < .01)!;
      expect(c).toBeDefined();
      expect([c.width, c.high, Math.hypot(c.b[0] - c.a[0], c.b[1] - c.a[1])]).toEqual([6, 1, s.distance * 2 + 4]);
    }
  } finally { done(); }
});

test("a box of a walk stands under no deck that runs low over it", () => {
  const deck = (y: number): Corridor => ({ a: [0, 0], b: [20, 0], width: 6, low: y - .5, high: y + 3.5, deck: true });
  const box = { x: 10, y: 5.2, z: 1, yaw: 0, size: [1, 1.3, .6] as const };
  expect(underDeck(box, corridorIndex([deck(5.75)]))).toBe(true);
  expect(underDeck(box, corridorIndex([deck(7.44)]))).toBe(false);
  expect(underDeck({ ...box, z: 6 }, corridorIndex([deck(5.75)]))).toBe(false);
  // A road's way onto its deck is no deck over the walk.
  const { deck: _, ...onto } = deck(5.75);
  expect(underDeck(box, corridorIndex([onto]))).toBe(false);
});

test("a pier over a dock's end on the bank clears it and has no support there", () => {
  // A pier 450 m long along the bank, too long to be a dock, and a marina's dock of 60 m out into the water from under it.
  const { site, done } = waySite([road(1, 1, "pier", [[-200, 0], [0, 0], [250, 0]], "pier"), road(2, 1, "pier", [[0, 60], [0, 1]], "pier")],
    (_x, z) => (z < 262 ? .15 : -3));
  writeFileSync(join(site.source, "blocks/places.json"), JSON.stringify([{ kind: "marina", name: "Harbour", e: 0, n: 40 }]));
  Object.assign(site, { footprints: [], world: {} });
  try {
    const built: Mason[] = [], made = makeBridges(site, (m) => { built.push(m); return true; }), pier = made.records.find((r) => r.id === 1)!.deck;
    expect(made.records.some((r) => r.id === 2)).toBe(false);
    const over = pier.reduce((a, b) => Math.abs(b.x - 256) < Math.abs(a.x - 256) ? b : a), far = pier.reduce((a, b) => Math.abs(b.x - 56) < Math.abs(a.x - 56) ? b : a);
    expect(over.y - .4).toBeGreaterThan(DOCK.height + HEADROOM);
    expect(far.y).toBeLessThan(2.5);
    expect(built.flatMap((m) => m.pieces).filter((q) => q.kind.includes("_pier4_") && Math.hypot(q.x - 256, q.z - 257) < 6)).toEqual([]);
  } finally { done(); }
});

