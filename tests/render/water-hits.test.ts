// Things meeting water (client/core/water-hits.ts): which bodies make which hits, which make none, and the ring readers.
import { expect, test } from "bun:test";
import type { Corpse } from "../../client/core/ragdoll.ts";
import { Shots } from "../../client/core/shots.ts";
import type { ClientSession, CombatEvent } from "../../client/core/session.ts";
import { EVENT_SHOT } from "../../shared/net/protocol.ts";
import type { CollisionWorld } from "../../shared/world/collide.ts";
import type { OwnBody } from "../../client/core/render/scene.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { WATER_HITS, WaterHitRing, type WaterHit } from "../../client/core/water-hits.ts";
import { WaterHits } from "../../client/core/water-bodies.ts";
import { BANK_OF, BANK_SAND } from "../../client/core/render/bank.ts";
import { FRAME_FLOATS, WATER_MARK_COUNT } from "../../client/core/render/packet.ts";
import { WaterTrails } from "../../client/core/render/water-trails.ts";
import { washDepth } from "../../client/core/render/swash.ts";
import { AnimState, CUE_DEAD } from "../../shared/anim/pose.ts";
import { makeHandle } from "../../shared/ids.ts";
import { MODE_SWIM, MODE_WALK } from "../../shared/sim/character.ts";
import { FIELD_DRY, OWNER_WORLD } from "../../shared/sim/field-flags.ts";
import { FIELD_UP, Fields, RULE_ALL } from "../../shared/sim/fields.ts";
import { vehicleRotation } from "../../shared/sim/vehicle-frame.ts";
import { MapWater } from "../../shared/world/water.ts";
import { flatWorld } from "../fixtures/world.ts";

const G = 9.8;
/** Frames a sixtieth of a second apart; the remote bodies' tick goes half a tick a frame. */
const FRAME = 1 / 60;

interface Body {
  id: number;
  gen?: number;
  kind: string;
  x: number;
  y: number;
  z: number;
  st?: AnimState;
  dead?: boolean;
  seat?: number;
}

/** A sea `sea` metres deep over flat ground at 0, a part and its ring, and a step that samples `bodies` at frame `n`. */
function bay(sea = 3) {
  const { reg, hf } = flatWorld(4);
  hf.seaLevel = sea;
  const ring = new WaterHitRing(), part = new WaterHits(ring), reader = ring.reader(), r = new RemoteSample();
  const seen: WaterHit[] = [];
  const step = (n: number, bodies: Body[], own: OwnBody | null = null, corpses: Corpse[] = []) => {
    r.count = 0;
    r.tick = 1000 + n * 0.5;
    for (const b of bodies) {
      const i = r.count++;
      r.id[i] = b.id;
      r.gen[i] = b.gen ?? 1;
      r.kind[i] = reg.index.get(b.kind)!;
      [r.x[i], r.y[i], r.z[i]] = [b.x, b.y, b.z];
      r.anim[i] = b.st?.pack() ?? 0;
      r.cue[i] = ((b.st?.packCue() ?? 0) | (b.dead ? CUE_DEAD : 0)) >>> 0;
      r.seat[i] = b.seat ?? 0;
      [r.flags[i], r.grown[i]] = [0, 0];
    }
    part.frame(reg, hf, r, own, own ? own.id : -1, corpses, 40, 8, 30, n * FRAME * 1000);
    for (let h = reader.next(); h; h = reader.next()) seen.push({ ...h });
  };
  return { reg, hf, ring, part, r, seen, step };
}

test("a stationary splash track samples again when the lake or sea changes", () => {
  const { hf, step } = bay();
  const b = { id: 1, kind: "core:survivor", x: 40, y: 7, z: 40 };
  const samples: number[] = [], read = hf.waterAt.bind(hf);
  hf.waterAt = (x, z) => {
    const level = read(x, z);
    samples.push(level);
    return level;
  };
  step(0, [b]);
  b.y = 6.9;
  step(1, [b]);
  expect(samples).toEqual([3]);
  hf.seaLevel = 2;
  step(2, [b]);
  const grid = new Uint16Array(hf.dims.chunksX * hf.dims.chunksZ * 16).fill(1);
  hf.water = MapWater.fromGrid(hf.dims, 0, 1, 64, [{ name: "pond", level: 5 }], grid);
  step(3, [b]);
  step(4, [b]);
  b.x += 1;
  step(5, [b]);
  expect(samples).toEqual([3, 2, 5, 5]);
});

test("a new vacuum interrupts a fall in the same water column", () => {
  const { hf, step, seen } = bay();
  const b = { id: 1, kind: "core:survivor", x: 40, y: 3.6, z: 40 };
  step(0, [b]);
  b.y = 3.3;
  step(1, [b]);
  const fields = hf.dry = new Fields(4, 4);
  fields.add(40, 3, 40, 10, 10, RULE_ALL, FIELD_DRY, -1000, FIELD_UP);
  b.y = 2.9;
  step(2, [b]);
  expect(seen).toHaveLength(0);
});

/** Drops `b` from rest, with `vx` across, until it lies on the bed: a frame each sixtieth of a second. */
function drop(b: Body, step: (n: number, bodies: Body[]) => void, vx = 0, from = 0, bed = 0): number {
  let n = from, vy = 0;
  for (; b.y > bed; n++) {
    step(n, [b]);
    vy -= G * FRAME;
    b.y = Math.max(bed, b.y + vy * FRAME);
    b.x += vx * FRAME;
  }
  for (let k = 0; k < 30; k++) step(n++, [b]);
  return n;
}

test("a dodo and a rex dropped into deep water each plunge once, sized by radius", () => {
  for (const [kind, id] of [["core:dodo", 7], ["core:rex", 8]] as const) {
    const { reg, seen, step } = bay();
    drop({ id, kind, x: 40, y: 10, z: 40 }, step);
    expect(seen.map((h) => h.kind)).toEqual(["plunge"]);
    const h = seen[0]!;
    expect(h.size).toBeCloseTo(reg.bodyRadius[reg.index.get(kind)!]!, 4);
    // It fell seven metres: about 11.7 m/s at the surface.
    expect(h.speed).toBeGreaterThan(10.5);
    expect(h.speed).toBeLessThan(12.5);
    expect([h.y, h.level, h.id, h.body]).toEqual([3, 3, id, reg.index.get(kind)!]);
    expect(h.x).toBeCloseTo(40);
  }
});

test("a stego dropped into wading depth plunges once", () => {
  const { seen, step } = bay(0.8);
  drop({ id: 9, kind: "core:stego", x: 40, y: 5, z: 40 }, step);
  expect(seen.map((h) => h.kind)).toEqual(["plunge"]);
  expect(seen[0]!.speed).toBeGreaterThan(8);
});

test("a shark bursts through the surface and plunges or slaps on entry", () => {
  for (const noseFirst of [true, false]) {
    const { seen, step } = bay(8), st = new AnimState();
    st.grounded = false; st.mode = MODE_SWIM;
    const b = { id: 2, kind: "core:great_white_shark", x: 40, y: 6.3, z: 40, st };
    step(0, [b]);
    st.mode = MODE_WALK; st.pitch = 27;
    for (let n = 1; n <= 18; n++) { b.y += .17; step(n, [b]); }
    st.pitch = noseFirst ? -29 : 0;
    for (let n = 19; n <= 36; n++) {
      b.y -= .17;
      if (n === 36) { st.mode = MODE_SWIM; st.pitch = 0; }
      step(n, [b]);
    }
    expect(seen.map(h => h.kind)).toEqual(["breach", noseFirst ? "plunge" : "slap"]);
    expect([seen[0]!.breachEntry, seen[1]!.breachEntry]).toEqual([false, true]);
    expect(seen[1]!.level).toBe(8);
    expect(seen[1]!.speed).toBeCloseTo(10.2, 2);
    if (!noseFirst) expect(seen[1]!.contactAspect).toBeGreaterThan(3);
  }
});

test("a boat bobbing where it floats makes no hit", () => {
  const { seen, step } = bay();
  const boat = { id: 3, kind: "core:boat", x: 40, y: 2.9, z: 40 };
  for (let n = 0; n < 600; n++) {
    boat.y = 2.9 + 0.2 * Math.sin(n * FRAME * Math.PI);
    step(n, [boat]);
  }
  expect(seen).toEqual([]);
});

test("a jet ski coming down off a jump slaps the water", () => {
  const { seen, step } = bay();
  const ski = { id: 4, kind: "core:riptide", x: 20, y: 4.5, z: 40 };
  let vy = 2;
  for (let n = 0; n < 120; n++) {
    step(n, [ski]);
    vy = ski.y > 2.8 ? vy - G * FRAME : 0;
    ski.y = Math.max(2.8, ski.y + vy * FRAME);
    ski.x += 15 * FRAME;
  }
  expect(seen.map((h) => h.kind)).toEqual(["slap"]);
  expect(seen[0]!.across).toBeGreaterThan(14);
  expect(seen[0]!.dx).toBeCloseTo(1);
  expect(seen[0]!.size).toBeCloseTo(0.61);
});

test("a car driven off a quay plunges once, going across as it falls", () => {
  const { seen, step } = bay();
  drop({ id: 5, kind: "core:compact", x: 30, y: 5, z: 40 }, step, 10);
  expect(seen.map((h) => h.kind)).toEqual(["plunge"]);
  expect(seen[0]!.across).toBeGreaterThan(9);
  expect(seen[0]!.size).toBeCloseTo(0.9);
});

test("cars meet the water along their lower end and keep the chassis heading", () => {
  for (const [yaw, pitch] of [[0, -0.3], [Math.PI / 2, -0.3], [Math.PI / 2, 0.3], [0.6, 0]] as const) {
    const { seen, step, r, reg } = bay();
    const car = { id: 5, kind: "core:compact", x: 40, y: 6, z: 40 };
    const q = new Float64Array(4);
    vehicleRotation({ ...car, yaw, pitch, roll: 0 }, q);
    [r.vehicleQx[0], r.vehicleQy[0], r.vehicleQz[0], r.vehicleQw[0]] = [q[0]!, q[1]!, q[2]!, q[3]!];
    for (let n = 0; n < 60; n++) {
      car.y = 6 - 6 * n * FRAME;
      step(n, [car]);
    }
    expect(seen.map(h => h.kind)).toEqual(["plunge"]);
    const h = seen[0]!, spec = reg.vehicle[reg.index.get(car.kind)!]!.spec;
    expect(h.contactAspect).toBeCloseTo(spec.halfLength / spec.halfWidth);
    const end = pitch <= 0 ? 1 : -1;
    expect(Math.sin(h.contactYaw)).toBeCloseTo(end * Math.sin(yaw));
    expect(Math.cos(h.contactYaw)).toBeCloseTo(end * Math.cos(yaw));
    const lower = Math.abs(Math.sin(pitch)) * spec.halfLength;
    const centerY = 6 - 6 * h.at / 1000;
    expect(Math.abs(centerY - lower - 3)).toBeLessThan(6 * FRAME + 1e-4);
    const reach = pitch === 0 ? 0 : Math.cos(pitch) * spec.halfLength;
    expect(h.x).toBeCloseTo(car.x + end * reach * Math.sin(yaw));
    expect(h.z).toBeCloseTo(car.z + end * reach * Math.cos(yaw));
    expect(h.size * h.contactAspect * h.contactLead).toBeCloseTo(reach);
  }
});

test("a pitching car can dip its bumper while its centre stays above water", () => {
  const { seen, step, r } = bay();
  const car = { id: 5, kind: "core:compact", x: 40, y: 3.6, z: 40 };
  r.yaw[0] = Math.PI / 2;
  for (let n = 0; n < 42; n++) {
    r.vehiclePitch[0] = -Math.min(0.5, n * 0.035);
    step(n, [car]);
  }
  expect(seen.map(h => h.kind)).toEqual(["plunge"]);
  expect(seen[0]!.x).toBeGreaterThan(car.x + 1.5);
  expect(seen[0]!.z).toBeCloseTo(car.z);
});

test("a fresh hit clears the car footprint from a reused ring slot", () => {
  const ring = new WaterHitRing();
  const old = ring.push("plunge", 0, 0, 0, 0, 0, 1, 4, 0, 0, 1, 1);
  old.contactAspect = 2; old.contactLead = 0.7; old.contactYaw = 1.5;
  for (let k = 0; k < WATER_HITS; k++) ring.push("step", 0, 0, 0, k, k, 0.12, 1, 0, 1, 2, 2);
  expect(old.kind).toBe("step");
  expect([old.contactYaw, old.contactAspect, old.contactLead]).toEqual([0, 1, 0]);
});

test("the own body falling in plunges once, its echo in the sample making none", () => {
  const { reg, seen, part, r, hf } = bay();
  const own: OwnBody = { id: 12, generation: 1, kind: reg.index.get("core:survivor")!, x: 40, y: 8, z: 40, yaw: 0, state: new AnimState(), tick: 0, firstPerson: true, colors: new Uint8Array(6), look: null, gear: new Uint16Array(0) };
  own.state.grounded = false;
  const reader = part.ring.reader();
  let vy = 0;
  for (let n = 0; n < 120; n++) {
    own.tick = 2000 + n * 0.5;
    // The server's echo of the same body, a few ticks behind.
    r.count = 1;
    r.tick = 1000 + n * 0.5;
    [r.id[0], r.gen[0], r.kind[0], r.x[0], r.y[0], r.z[0], r.seat[0], r.cue[0], r.flags[0]] = [12, 1, own.kind, 40, own.y + 0.4, 40, 0, 0, 0];
    part.frame(reg, hf, r, own, 12, [], 40, 8, 30, n * 16);
    vy = own.y > 0 ? vy - G * FRAME : 0;
    own.y = Math.max(0, own.y + vy * FRAME);
  }
  for (let h = reader.next(); h; h = reader.next()) seen.push({ ...h });
  expect(seen.map((h) => [h.kind, h.id])).toEqual([["plunge", 12]]);
  expect(seen[0]!.size).toBeCloseTo(0.4);
});

test("a body first seen in or just over water, a teleport and a respawn make none", () => {
  const { seen, step } = bay();
  const swim = new AnimState();
  swim.mode = MODE_SWIM;
  // First seen in the water, swimming about.
  const a = { id: 20, kind: "core:survivor", x: 40, y: 2, z: 40, st: swim };
  // First seen a hand over the surface, settling into it.
  const b = { id: 21, kind: "core:dodo", x: 44, y: 3.05, z: 40 };
  for (let n = 0; n < 60; n++) {
    a.x += 0.02;
    b.y = Math.max(2.9, b.y - 0.01);
    step(n, [a, b]);
  }
  // High over the water, then put in it at once; then high again with a new generation, then in it.
  const c = { id: 22, gen: 1, kind: "core:dodo", x: 40, y: 20, z: 44 };
  for (let n = 60; n < 90; n++) step(n, [c]);
  c.y = 1;
  for (let n = 90; n < 120; n++) step(n, [c]);
  c.y = 20;
  c.gen = 2;
  step(120, [c]);
  c.y = 1;
  for (let n = 121; n < 150; n++) step(n, [c]);
  expect(seen).toEqual([]);
});

test("a death in the water is no second hit; a corpse falling in is one", () => {
  const { reg, seen, step } = bay();
  const kind = reg.index.get("core:dodo")!;
  const corpse = (b: Body): Corpse => ({ id: b.id, handle: makeHandle(b.id, 1), kind, x: b.x, y: b.y, z: b.z, size: 1, watched: true, settling: false } as unknown as Corpse);
  // Falls in alive, then dies there and sinks as its corpse.
  const a = { id: 30, kind: "core:dodo", x: 40, y: 8, z: 40 };
  let n = drop(a, (k, bodies) => step(k, bodies), 0, 0, 2.6);
  const dead = { ...a, dead: true };
  const c = corpse(a);
  for (let k = 0; k < 90; k++) {
    c.y = Math.max(0, c.y - 0.02);
    step(n++, [dead], null, [c]);
  }
  // Killed in the air over the water: its corpse falls in.
  const b = { id: 31, kind: "core:dodo", x: 44, y: 9, z: 40 };
  for (let k = 0; k < 10; k++) step(n++, [b]);
  const d = corpse(b);
  let vy = 0;
  for (let k = 0; k < 120; k++) {
    step(n++, [{ ...b, dead: true }], null, k < 2 ? [] : [d]);
    vy = d.y > 0 ? vy - G * FRAME : 0;
    d.y = Math.max(0, d.y + vy * FRAME);
  }
  expect(seen.map((h) => [h.kind, h.id])).toEqual([["plunge", 30], ["plunge", 31]]);
  // A corpse that is laid to rest, or was come upon, is no splash.
  const e = corpse({ id: 32, kind: "core:dodo", x: 48, y: 9, z: 40 });
  (e as { watched: boolean }).watched = false;
  for (let k = 0; k < 120; k++) {
    step(n++, [], null, [e]);
    e.y = Math.max(0, e.y - 0.15);
  }
  expect(seen.length).toBe(2);
});

test("a rider on a seat and a body far from the eye are not followed", () => {
  const { seen, step } = bay();
  const rider = { id: 40, kind: "core:survivor", x: 40, y: 8, z: 40, seat: 5 };
  const far = { id: 41, kind: "core:dodo", x: 400, y: 8, z: 400 };
  for (let n = 0; n < 90; n++) {
    rider.y = Math.max(0, rider.y - 0.15);
    far.y = Math.max(0, far.y - 0.15);
    step(n, [rider, far]);
  }
  expect(seen).toEqual([]);
});

test("a survivor wading makes a step hit each stride, and none on dry land", () => {
  for (const [sea, expected] of [[0.3, 5], [-1, 0]] as const) {
    const { seen, step } = bay(sea);
    const st = new AnimState();
    st.grounded = true;
    st.setMotion(0, 1.4, 0, 0);
    const walker = { id: 50, kind: "core:survivor", x: 40, y: 0, z: 30, st };
    // Five seconds at 1.4 m/s: seven metres, five strides.
    for (let n = 0; n <= 310; n++) {
      step(n, [walker]);
      walker.z += 1.4 * FRAME;
    }
    expect(seen.map((h) => h.kind)).toEqual(Array(expected).fill("step"));
    for (const h of seen) {
      expect(h.size).toBeCloseTo(0.12);
      expect(h.level).toBe(sea);
      expect(h.dz).toBeCloseTo(1);
    }
  }
});

test("on a beach a survivor's step splashes only while the wash covers its feet", () => {
  const { seen, step, hf } = bay(0.1);
  // Sand rising 1 in 20 out of the sea, the waterline at x = 32.
  const sand = BANK_OF.indexOf(BANK_SAND);
  for (let j = 0; j < hf.nz; j++) for (let i = 0; i < hf.nx; i++) {
    hf.setSample(i, j, (i * hf.cell - 30) / 20);
    hf.tint[j * hf.nx + i] = sand;
  }
  const st = new AnimState();
  st.grounded = true;
  st.setMotion(0, 1.4, 0, 0);
  // Eight centimetres of water at high water, where the wash draws back past the feet now and then.
  const x = 30.4, walker = { id: 51, kind: "core:survivor", x, y: hf.heightAt(x, 10), z: 10, st };
  // Thirty seconds at 1.4 m/s: thirty strides.
  for (let n = 0; n <= 1800; n++) {
    step(n, [walker]);
    walker.z += 1.4 * FRAME;
  }
  expect(seen.length).toBeGreaterThan(3);
  expect(seen.length).toBeLessThan(26);
  for (const h of seen) expect(washDepth(hf, h.x, h.z, h.level, h.at / 1000, Math.hypot(h.x - 40, h.y - 8, h.z - 30))).toBeGreaterThanOrEqual(0.02 - 1e-3);
});

test("inside a dry shell under the sea a body makes no splash, step or wake", () => {
  // A shell 10 m across on the bed at (40, 34), standing over the sea; the same body 30 m east is outside it.
  const shell = (hf: ReturnType<typeof flatWorld>["hf"]): void => {
    const t = new Fields(4, 4);
    t.add(40, 0, 34, 10, OWNER_WORLD, RULE_ALL, FIELD_DRY, -100, FIELD_UP);
    [hf.dry, hf.dryTick] = [t, 100];
  };
  const hits = (x: number): string[] => {
    const plunge = bay(), wade = bay(0.3);
    shell(plunge.hf); shell(wade.hf);
    drop({ id: 7, kind: "core:dodo", x, y: 12, z: 36 }, plunge.step);
    plunge.part.shot(x + 1, 3, 34, 300, -40, 0, 7);
    plunge.step(400, []);
    const st = new AnimState();
    st.grounded = true;
    st.setMotion(0, 1.4, 0, 0);
    const walker = { id: 50, kind: "core:survivor", x, y: 0, z: 30, st };
    for (let n = 0; n <= 310; n++, walker.z += 1.4 * FRAME) wade.step(n, [walker]);
    return [...plunge.seen, ...wade.seen].map((h) => h.kind);
  };
  expect(hits(40)).toEqual([]);
  expect(hits(70)).toEqual(["plunge", "shot", ...Array(5).fill("step")]);
  const wake = (x: number): number => {
    const { reg, hf } = flatWorld(4);
    hf.seaLevel = 3;
    shell(hf);
    const r = new RemoteSample(), st = new AnimState(), trail = new WaterTrails(reg), f = new Float32Array(FRAME_FLOATS);
    [st.mode, st.grounded] = [MODE_SWIM, false];
    [r.count, r.id[0], r.gen[0], r.kind[0], r.anim[0]] = [1, 14, 2, reg.index.get("core:survivor")!, st.pack()];
    [r.x[0], r.y[0], r.z[0]] = [x, 2.8, 30];
    for (let i = 0; i <= 8; i++, r.z[0]! += 0.25) trail.frame(f, hf, { x, y: 7, z: 28 }, null, r, i / 8, 12);
    return f[WATER_MARK_COUNT]!;
  };
  expect(wake(40)).toBe(0);
  expect(wake(70)).toBeGreaterThan(0);
});

test("falling through a floating vacuum shell splashes only at the open surface", () => {
  const { hf, seen, step } = bay(18);
  const t = new Fields(4, 4);
  t.add(40, 8, 34, 5, OWNER_WORLD, RULE_ALL, FIELD_DRY, -100, FIELD_UP);
  [hf.dry, hf.dryTick] = [t, 100];
  expect(hf.waterTop(40, 8, 34)).toBe(3);
  drop({ id: 7, kind: "core:dodo", x: 40, y: 25, z: 34 }, step);
  expect(seen.map(h => [h.kind, h.level])).toEqual([["plunge", 18]]);
});

test("a round crossing the surface is a shot hit; over dry land or far off, none", () => {
  const { seen, step, part, hf } = bay();
  step(0, []);
  part.shot(42, 3, 31, 300, -40, 0, 7);
  part.shot(42, 3, 31, 300, 40, 0, 7);
  part.shot(900, 3, 900, 300, -40, 0, 7);
  step(1, []);
  expect(seen.map((h) => [h.kind, h.id, h.body, h.level])).toEqual([["shot", -1, 7, 3]]);
  expect(seen[0]!.speed).toBe(40);
  expect(seen[0]!.across).toBe(300);
  hf.seaLevel = -1;
  part.shot(42, -1, 31, 300, -40, 0, 7);
  step(2, []);
  expect(seen.length).toBe(1);
});

test("a tracer into the sea tells the water hits where it crossed; one over it, none", () => {
  const { reg, seen, step, part, hf } = bay();
  const shots = new Shots(reg);
  shots.onWater = part.shot;
  const world = { hf, structs: flatWorld(4).structs } as unknown as CollisionWorld;
  const event = (ey: number): CombatEvent => ({ kind: EVENT_SHOT, x: 40, y: 6, z: 30, zone: 0, damage: 0, kill: false, blocked: false, bearing: 0, side: false, silenced: true, name: "", item: 3, far: 0, level: 0, xp: 0, flies: false, vx: 40, vy: ey, vz: 60, back: 0, rays: 1, seed: 0, id: 0, own: false, surface: 0, made: 0 });
  const session = { fired: [], inventory: null, held: -1, events: [event(0), event(4)], own: { x: 0, y: 0, z: 0, kind: 0, stance: 0, seat: 0 }, ownHandle: 0, driving: -1 } as unknown as ClientSession;
  step(0, []);
  shots.absorb(session, world, 0);
  step(1, []);
  expect(seen.map((h) => [h.kind, h.body, h.level])).toEqual([["shot", 3, 3]]);
  // Down from 6 m to 0 over 30 m: the surface is half way.
  expect(seen[0]!.z).toBeCloseTo(45);
  expect(seen[0]!.speed).toBeGreaterThan(30);
});

test("a reader that skips frames still reads every hit once, in order", () => {
  const ring = new WaterHitRing(), each = ring.reader(), late = ring.reader();
  const got: number[] = [], lateGot: number[] = [];
  for (let n = 0; n < 40; n++) {
    ring.push("shot", n, 0, 0, n * 16, 1000 + n, 0.04, 30, 0, 0, -1, 1);
    for (let h = each.next(); h; h = each.next()) got.push(h.serial);
    if (n % 7 === 0) for (let h = late.next(); h; h = late.next()) lateGot.push(h.serial);
  }
  for (let h = late.next(); h; h = late.next()) lateGot.push(h.serial);
  const all = Array.from({ length: 40 }, (_, k) => k + 1);
  expect(got).toEqual(all);
  expect(lateGot).toEqual(all);
  expect(each.lost + late.lost).toBe(0);
  // A reader made later reads only what comes after it.
  const fresh = ring.reader();
  expect(fresh.next()).toBeNull();
  ring.push("step", 0, 0, 0, 0, 0, 0.12, 1, 0, 0, 1, 1);
  expect(fresh.next()?.serial).toBe(41);
});

test("the ring overflows without breaking readers; the oldest are lost, counted", () => {
  const ring = new WaterHitRing(), reader = ring.reader();
  const total = WATER_HITS * 2 + 5;
  for (let n = 0; n < total; n++) ring.push("plunge", n, 0, 0, n, n, 1, 5, 0, 0, n, 1);
  const read: number[] = [];
  for (let h = reader.next(); h; h = reader.next()) read.push(h.serial);
  expect(read.length).toBe(WATER_HITS);
  expect(read[0]).toBe(total - WATER_HITS + 1);
  expect(read.at(-1)).toBe(total);
  expect(reader.lost).toBe(total - WATER_HITS);
  expect(ring.get(1)).toBeNull();
  expect(ring.get(total)?.x).toBe(total - 1);
  expect(reader.next()).toBeNull();
  // Seeds follow the body, the kind of hit and the whole tick.
  const a = ring.push("plunge", 0, 0, 0, 0, 1000.2, 1, 5, 0, 0, 9, 1).seed;
  expect(ring.push("plunge", 1, 0, 0, 5, 1000.7, 1, 5, 0, 0, 9, 1).seed).toBe(a);
  expect(ring.push("slap", 1, 0, 0, 5, 1000.7, 1, 5, 0, 0, 9, 1).seed).not.toBe(a);
  expect(ring.push("plunge", 1, 0, 0, 5, 1001, 1, 5, 0, 0, 9, 1).seed).not.toBe(a);
});

test("a body going in at 1 m/s makes no hit, and one at the server's SplashSensitivity of 2", () => {
  const sink = (sensitivity: number): string[] => {
    const { part, seen, step } = bay();
    part.sensitivity = sensitivity;
    const b: Body = { id: 7, kind: "core:dodo", x: 40, y: 4, z: 40 };
    for (let n = 0; n < 150; n++) {
      step(n, [b]);
      b.y -= 1 * FRAME;
    }
    return seen.map((h) => h.kind);
  };
  expect(sink(1)).toEqual([]);
  expect(sink(2)).toEqual(["plunge"]);
});
