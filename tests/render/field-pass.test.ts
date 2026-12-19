// Fields' shells as a client draws them (client/core/render/passes/fields.ts): one layer from outside and from within,
// eight draws at the most with the nearest six whole, nothing made frame to frame, and the stops and strikes the
// client sees (render/field-sight.ts) where the server would have them.

import { expect, test } from "bun:test";
import { heapStats } from "bun:jsc";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { LOOK_CANOPY, LOOK_RIM, RADIUS_STEPS, SHELL_DRY, SHELL_FRIENDLY, SHELL_INSIDE, SHELL_WHOLE, STRIKE_STEP, putCanopy, putShell, readShell, shellLight, shellPoint, type ShellInstance } from "../../client/core/render/field-shell.ts";
import { DRY_COUNT, DRY_INSIDE, DRY_LEVEL, DRY_SHELLS, DRY_SHOWN } from "../../client/core/render/dry-path.ts";
import { INSTANCE_BYTES } from "../../shared/pack/pack.ts";
import { fieldCast, fieldSees } from "../../client/core/render/field-line.ts";
import { BLAST_STRENGTH, FieldSight, TOLD_NEAR } from "../../client/core/render/field-sight.ts";
import { FieldShells, MOST_DRAWN, blinkOf, phaseOf } from "../../client/core/render/passes/fields.ts";
import type { Frame } from "../../client/core/render/pass.ts";
import { DETAIL, DETAIL_FLOATS, DETAIL_WYVERN, DRAW_FIELD, DRAW_FIRE, FIELDS_AT, FRAME, FRAME_FLOATS, MAX_DRAWS, SHORE_AT, type FramePacket } from "../../client/core/render/packet.ts";
import { CHOICE, PROGRAM, drawProgram } from "../../client/core/render/programs.ts";
import { FIELD_BAR_IN, FIELD_DRY, FIELD_HIDDEN, FIELD_STOP_IN } from "../../shared/sim/field-flags.ts";
import { FIELD_CHARGING, FIELD_DOWN, FIELD_LEAD, FIELD_UP, FieldStanding, Fields, RULE_TEAM } from "../../shared/sim/fields.ts";
import { PROVING_DIMS } from "../../shared/world/proving.ts";
import { provingView, type ProvingView } from "../../tools/snap.ts";
import { drawField } from "../../tools/snap/field.ts";
import { fieldMeshes } from "../../tools/pack/field.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { ClientFields } from "../../client/core/fields-late.ts";
import { FIELDS_SEEN } from "../../client/core/fields-seen.ts";
import { ClientSession } from "../../client/core/session.ts";
import { STRIKE_SHELL, Shots } from "../../client/core/shots.ts";
import { packBolt, writeBolt } from "../../shared/net/bolts.ts";
import { BitWriter } from "../../shared/net/codec.ts";
import { EVENT_BOLTS, S_EVENT } from "../../shared/net/protocol.ts";
import type { Connection } from "../../shared/net/transport.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { camp, id, look, press, screen, until } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";
import { fillFirst } from "../fixtures/full-packet.ts";
import { lakesWater } from "../fixtures/lakes.ts";
import { flatWorld } from "../fixtures/world.ts";

const [X, Z, R] = [256, 300, 14];
const TICK = 3000;

let proving: ProvingView | null = null;
/** The proving ground's scene with a sight of its own table, an eye `back` metres short of (X, Z). */
function scene(t: Fields, back = 34, tier = "high"): { view: ProvingView; sight: FieldSight } {
  const view = (proving ??= provingView(320, 200));
  const sight = new FieldSight();
  [sight.table, sight.standing, sight.tick] = [t, new FieldStanding(), TICK];
  view.scene.fieldsSeen = sight;
  view.scene.assets.tier = tierOf(tier);
  const cam = view.cam;
  [cam.x, cam.z, cam.yaw, cam.pitch] = [X, Z - back, 0, 0.1];
  cam.y = view.hf.heightAt(cam.x, cam.z) + 1.7;
  return { view, sight };
}

function table(): Fields {
  return new Fields(PROVING_DIMS.chunksX, PROVING_DIMS.chunksZ);
}

const stranger = (t: Fields, x = X, z = Z, r = R, flags = FIELD_BAR_IN | FIELD_STOP_IN): number => t.add(x, 0, z, r, 7, RULE_TEAM, flags, -1000, FIELD_UP);

/** The frame's shells, as their draws hold them. */
function shells(p: FramePacket): ShellInstance[] {
  const out: ShellInstance[] = [];
  for (let d = 0; d < p.drawCount; d++) {
    if ((p.drawFlags[d]! & DRAW_FIELD) !== DRAW_FIELD) continue;
    out.push(readShell(p.transient, p.drawFirst[d]!, { x: 0, y: 0, z: 0, radius: 0, flags: 0, strikes: 0, look: 0, blink: 0, phase: 0 }));
  }
  return out;
}

function frames(view: ProvingView, n: number, ms = 1000): FramePacket {
  for (let k = 0; k < n; k++) {
    view.scene.now = ms + k * 16;
    view.raster.take(view.scene.build(view.cam, view.remote));
  }
  return view.scene.packet;
}

/**
 * How many faces the card would draw over each pixel of a 96 by 60 view of a shell, culling the back as it does, and
 * whether each pixel's ray meets the ball at all.
 */
function layers(cam: Camera, s: ShellInstance): { most: number; covered: number; meets: number } {
  const lod = fieldMeshes()[0]!.lods[0]!, W = 96, H = 60, m = cam.viewProj;
  const at = new Float64Array(6), screenAt: number[] = [];
  for (let i = 0; i < lod.positions.length / 3; i++) {
    shellPoint(at, lod.positions[i * 3]!, lod.positions[i * 3 + 1]!, lod.positions[i * 3 + 2]!, s);
    const w = m[3]! * at[0]! + m[7]! * at[1]! + m[11]! * at[2]!;
    screenAt.push((((m[0]! * at[0]! + m[4]! * at[1]! + m[8]! * at[2]!) / w) * 0.5 + 0.5) * W, (0.5 - ((m[1]! * at[0]! + m[5]! * at[1]! + m[9]! * at[2]!) / w) * 0.5) * H, w);
  }
  const count = new Uint8Array(W * H);
  for (let k = 0; k < lod.indices.length; k += 3) {
    const [a, b, c] = [lod.indices[k]!, lod.indices[k + 1]!, lod.indices[k + 2]!];
    if (screenAt[a * 3 + 2]! <= 0.05 || screenAt[b * 3 + 2]! <= 0.05 || screenAt[c * 3 + 2]! <= 0.05) continue;
    const [x0, y0, x1, y1, x2, y2] = [screenAt[a * 3]!, screenAt[a * 3 + 1]!, screenAt[b * 3]!, screenAt[b * 3 + 1]!, screenAt[c * 3]!, screenAt[c * 3 + 1]!];
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    // Rows run down, so a face turned to the eye winds the other way here.
    if (area >= 0) continue;
    for (let py = Math.max(0, Math.floor(Math.min(y0, y1, y2))); py <= Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2))); py++) {
      for (let px = Math.max(0, Math.floor(Math.min(x0, x1, x2))); px <= Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2))); px++) {
        const [fx, fy] = [px + 0.5, py + 0.5];
        const e0 = ((x1 - fx) * (y2 - fy) - (x2 - fx) * (y1 - fy)) / area, e1 = ((x2 - fx) * (y0 - fy) - (x0 - fx) * (y2 - fy)) / area, e2 = 1 - e0 - e1;
        if (e0 < 0 || e1 < 0 || e2 < 0 || (e0 === 0 && x1 > x2) || (e1 === 0 && x2 > x0) || (e2 === 0 && x0 > x1)) continue;
        count[py * W + px]!++;
      }
    }
  }
  let most = 0, covered = 0, meets = 0;
  const ray = [0, 0, 0];
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      cam.ray((px + 0.5) / W, (py + 0.5) / H, ray);
      // Whether the ray from the eye meets the sphere, well inside its outline.
      const b = ray[0]! * s.x + ray[1]! * s.y + ray[2]! * s.z, c = s.x * s.x + s.y * s.y + s.z * s.z - s.radius * s.radius;
      const inside = c < 0, hits = inside || (b > 0 && b * b - c > 0.02 * s.radius * s.radius);
      most = Math.max(most, count[py * W + px]!);
      if (!hits) continue;
      meets++;
      if (count[py * W + px] === 1) covered++;
    }
  }
  return { most, covered, meets };
}

test("a shell is one layer: its front faces from outside, its back faces from within", () => {
  const cam = new Camera();
  [cam.yaw, cam.pitch, cam.aspect] = [0.3, 0.1, 96 / 60];
  cam.update();
  // From 40 m out, and from 5 m short of its middle: camera-relative, the eye at the origin.
  const outside = layers(cam, { x: 6, y: 0, z: 40, radius: R, flags: 0, strikes: 0, look: 0, blink: 1, phase: 0 });
  const within = layers(cam, { x: 1, y: -1, z: 5, radius: R, flags: SHELL_INSIDE, strikes: 0, look: 0, blink: 1, phase: 0 });
  expect([outside.most, within.most]).toEqual([1, 1]);
  expect(outside.meets).toBeGreaterThan(500);
  expect(outside.covered / outside.meets).toBeGreaterThan(0.995);
  expect(within.meets).toBe(96 * 60);
  expect(within.covered / within.meets).toBeGreaterThan(0.995);
});

test("a shell's draw takes the field program before fire's, whose bit it holds", () => {
  expect(CHOICE.findIndex((c) => c.program === PROGRAM.field)).toBeLessThan(CHOICE.findIndex((c) => c.program === PROGRAM.fire));
  const p = { drawFlags: Uint32Array.of(DRAW_FIELD), drawLayer: [0], drawHand: [0], drawSwap: [0], drawDigit: [0, 0, 0, 0], drawFade: [0], frame: new Float32Array(FIELDS_AT + 64), split: 0, drawStreetMaterial: [0] } as unknown as FramePacket;
  expect(drawProgram(p, 0, undefined)).toBe(PROGRAM.field);
  p.drawFlags[0] = DRAW_FIRE;
  expect(drawProgram(p, 0, undefined)).toBe(PROGRAM.fire);
});

test("a frame draws eight shells at the most, the nearest six whole and the rest a rim", () => {
  const t = table();
  // Twelve in a fan ahead, nearest first, all in view and all within the view's split.
  for (let k = 0; k < 12; k++) stranger(t, X + (30 + 8 * k) * Math.sin(0.12 * (k - 6)), Z - 34 + (30 + 8 * k) * Math.cos(0.12 * (k - 6)), 4);
  const { view, sight } = scene(t);
  sight.standing!.bits[0] = 1;
  const got = shells(frames(view, 4));
  expect(got.length).toBe(MOST_DRAWN);
  expect(got.filter((s) => (s.flags & SHELL_WHOLE) !== 0).length).toBe(6);
  // Listed far to near, so each veils what is behind it.
  const far = got.map((s) => Math.hypot(s.x, s.y, s.z));
  expect(far.every((d, k) => k === 0 || d <= far[k - 1]!)).toBe(true);
  expect(got.filter((s) => (s.flags & SHELL_FRIENDLY) !== 0).length).toBe(1);
  // Low poly draws every one as a flat rim.
  view.scene.assets.tier = tierOf("lowpoly");
  expect(shells(frames(view, 2)).filter((s) => (s.flags & SHELL_WHOLE) !== 0).length).toBe(0);
  view.scene.fieldsSeen = null;
});

test("a hidden shell is drawn nowhere, and the orb's rim takes the light the orb casts", () => {
  const t = table();
  const hidden = stranger(t, X - 10, Z, 6, FIELD_BAR_IN | FIELD_HIDDEN);
  const rim = stranger(t, X + 10, Z, 6);
  t.look[rim] = LOOK_RIM;
  const { view } = scene(t);
  frames(view, 1);
  view.scene.fieldShells!.orbLight = Float64Array.of(0.2, 0.1, 0.4);
  const p = frames(view, 3);
  const got = shells(p);
  expect(got.map((s) => s.look)).toEqual([LOOK_RIM]);
  const d = Array.from(p.drawFlags.subarray(0, p.drawCount)).findIndex((f) => (f & DRAW_FIELD) === DRAW_FIELD);
  expect(Array.from(p.drawGlow.subarray(d * 4, d * 4 + 3), (v) => +v.toFixed(2))).toEqual([0.5, 0.25, 1]);
  // Nor does a hidden shell meet the ground.
  expect(p.frame[FIELDS_AT + 3]).toBeCloseTo(6, 3);
  expect(p.frame[FIELDS_AT + 7]).toBe(0);
  void hidden;
  view.scene.fieldsSeen = null;
});

test("a shell's radius is told to a 4096th of a metre, up to 4096 m", () => {
  const bytes = new Uint8Array(INSTANCE_BYTES * 2);
  const out: ShellInstance = { x: 0, y: 0, z: 0, radius: 0, flags: 0, strikes: 0, look: 0, blink: 0, phase: 0 };
  for (const r of [0.6, 7.3, 200, 3000.5, 4095.99]) {
    putShell(bytes, 1, 0, 0, 0, r, 0, 0, 0, 1, 0);
    expect(Math.abs(readShell(bytes, 1, out).radius - r)).toBeLessThanOrEqual(0.5 / RADIUS_STEPS);
  }
});

test("a visible dome keeps its ground contact when two nearer ones are behind", () => {
  const t = table(), { view } = scene(t);
  stranger(t, X, Z, 9);
  stranger(t, X - 13, Z - 48, 5);
  stranger(t, X + 13, Z - 48, 5);
  const p = frames(view, 2);
  expect(shells(p)).toHaveLength(1);
  expect([p.frame[FIELDS_AT + 3], p.frame[FIELDS_AT + 7]]).toEqual([9, 0]);
  view.scene.fieldsSeen = null;
});

test("each Vacuum shell draws only the waterline it touches", () => {
  const t = table(), { view } = scene(t), { hf, cam } = view;
  const old = hf.water;
  try {
    hf.water = lakesWater();
    [cam.x, cam.y, cam.z, cam.pitch] = [130, 15, 100, -0.05];
    t.add(190, 20, 190, 6, 7, RULE_TEAM, FIELD_DRY, -1000, FIELD_UP);
    t.add(70, 1.5, 170, 6, 7, RULE_TEAM, FIELD_DRY, -1000, FIELD_UP);
    t.add(130, 12, 170, 6, 7, RULE_TEAM, FIELD_DRY, -1000, FIELD_UP);
    const p = frames(view, 3), levels: number[] = [];
    for (let d = 0; d < p.drawCount; d++) {
      if ((p.drawFlags[d]! & DRAW_FIELD) === DRAW_FIELD) levels.push(p.drawGlow[4 * d + 3]!);
    }
    expect(shells(p).filter(s => (s.flags & SHELL_DRY) !== 0)).toHaveLength(2);
    expect(levels.sort((a, b) => a - b)).toEqual([-13.5, 0, 5]);
  } finally {
    hf.water = old;
    view.scene.fieldsSeen = null;
  }
});

test("dry shells fill fDry nearest the eye's shell first, as many as the tier holds", () => {
  const t = table();
  // Four bubbles ahead and a fifth round the eye, which is held first.
  const ground = (proving ??= provingView(320, 200)).hf.heightAt(X, Z - 34);
  const dry = (x: number, z: number, r: number): number => t.add(x, ground, z, r, 7, RULE_TEAM, FIELD_DRY, -1000, FIELD_UP);
  for (let k = 0; k < 4; k++) dry(X + 20 * (k - 2), Z, 4);
  const round = dry(X, Z - 34, 40);
  const { view } = scene(t);
  view.cam.y = ground + 1.7;
  const p = frames(view, 2);
  const radii = (): number[] => Array.from({ length: p.frame[DRY_COUNT]! }, (_, k) => p.frame[DRY_SHELLS + 4 * k + 3]!);
  expect(radii()).toEqual([40, 4, 4, 4]);
  expect(p.frame[DRY_INSIDE]).toBe(1);
  expect(p.frame[DRY_LEVEL]).toBeCloseTo(-0.5 - view.cam.y, 4);
  expect(shells(p).every((s) => (s.flags & SHELL_DRY) !== 0)).toBe(true);
  view.scene.assets.tier = tierOf("medium");
  frames(view, 1);
  expect(radii()).toEqual([40, 4]);
  view.scene.assets.tier = tierOf("lowpoly");
  frames(view, 1);
  expect([p.frame[DRY_COUNT], p.frame[DRY_INSIDE]]).toEqual([0, 1]);
  t.free(round);
  view.scene.fieldsSeen = null;
});

function dryView(t: Fields) {
  const pass = new FieldShells((proving ??= provingView(320, 200)).scene.assets);
  const sight = new FieldSight(), { hf } = flatWorld(4);
  pass.seen = sight;
  pass.deep = [0.2, 0.3, 0.4];
  sight.table = t;
  hf.seaLevel = 1;
  const frame = new Float32Array(FRAME_FLOATS);
  const f = { world: { hf }, packet: { frame, light: 1 }, put: { hold() {} }, cam: new Camera(), tier: tierOf("high"), now: 0 } as unknown as Frame;
  [f.cam.x, f.cam.y, f.cam.z] = [188, 2, 190];
  const update = (tick: number) => {
    sight.tick = tick;
    pass.update(f);
    return [frame[DRY_COUNT], frame[DRY_LEVEL], frame[DRY_SHELLS], frame[DRY_SHELLS + 3]];
  };
  return { f, hf, frame, sight, update };
}

test("a turn reuses water heights until the camera moves or the map changes", () => {
  const t = table();
  stranger(t, 190, 190, 6, FIELD_DRY | FIELD_HIDDEN);
  const { f, hf, frame, sight, update } = dryView(t);
  const level = hf.waterAt.bind(hf);
  let reads = 0;
  hf.waterAt = (x, z) => { reads++; return level(x, z); };
  expect(update(1)).toEqual([1, -1, 2, 6]);
  const first = reads;
  f.cam.yaw += 1;
  f.packet.light = 0.5;
  expect(update(2)).toEqual([1, -1, 2, 6]);
  expect(frame[DRY_SHOWN]).toBeCloseTo(0.1);
  expect(reads).toBe(first);
  f.cam = new Camera();
  [f.cam.x, f.cam.y, f.cam.z] = [197, 3, 190];
  expect(update(2)).toEqual([1, -2, -7, 6]);
  expect(reads).toBe(first + 1);
  hf.seaLevel = -10;
  expect(update(2)).toEqual([0, 0, 0, 0]);
  hf.water = lakesWater();
  expect(update(2)).toEqual([1, 17, -7, 6]);
  const other = table();
  stranger(other, 198, 190, 6, FIELD_DRY);
  sight.table = other;
  expect(update(2)).toEqual([1, 17, 1, 6]);
});

test("moving the camera or enlarging a dry shell changes the nearest two", () => {
  const t = table();
  const first = stranger(t, 190, 190, 4, FIELD_DRY);
  stranger(t, 200, 190, 4, FIELD_DRY);
  stranger(t, 210, 190, 4, FIELD_DRY);
  const { f, update } = dryView(t);
  f.tier = tierOf("medium");
  expect(update(1)).toEqual([2, -1, 2, 4]);
  f.cam.x = 213;
  expect(update(1)).toEqual([2, -1, -3, 4]);
  t.resize(first, 30, 30, 10);
  expect(update(10 + FIELD_LEAD)).toEqual([2, -1, -3, 4]);
  expect(update(40 + FIELD_LEAD)).toEqual([2, -1, -23, 30]);
});

test("dry shells track delayed flags, state and fractional radius changes", () => {
  const t = table(), i = stranger(t, 190, 190, 6, FIELD_DRY);
  const { update } = dryView(t);
  t.resize(i, 16, 30, 100);
  const start = 100 + FIELD_LEAD;
  expect(update(start)).toEqual([1, -1, 2, 6]);
  expect(update(start + 0.5)).toEqual([1, -1, 2, 6.5]);
  expect(update(start + 10)).toEqual([1, -1, 2, 16]);
  t.setFlags(i, 0, 120);
  expect(update(120)).toEqual([1, -1, 2, 16]);
  expect(update(120 + FIELD_LEAD)).toEqual([0, 0, 0, 0]);
  t.setFlags(i, FIELD_DRY, 140);
  expect(update(140)).toEqual([0, 0, 0, 0]);
  expect(update(140 + FIELD_LEAD)).toEqual([1, -1, 2, 16]);
  t.setState(i, FIELD_DOWN, 160);
  expect(update(160)).toEqual([1, -1, 2, 16]);
  expect(update(160 + FIELD_LEAD)).toEqual([0, 0, 0, 0]);
  expect(update(160)).toEqual([1, -1, 2, 16]);
});

test("an eye below the sea inside a dry shell is out of the water", () => {
  const t = table();
  const { view } = scene(t);
  const cam = view.cam;
  cam.y = -6;
  let p = frames(view, 1);
  expect([p.frame[FRAME.eyeHeight], p.frame[SHORE_AT]]).toEqual([-5.5, -1]);
  t.add(cam.x, -6, cam.z, 3, 7, RULE_TEAM, FIELD_DRY, -1000, FIELD_UP);
  p = frames(view, 1);
  expect([p.frame[FRAME.eyeHeight], p.frame[SHORE_AT]]).toEqual([0, 1]);
  view.scene.fieldsSeen = null;
});

test("under the water a dry shell's face is the water's wall; low poly's is opaque", () => {
  const frame = new Float32Array(FRAME_FLOATS);
  frame[DRY_LEVEL] = 2;
  frame.set([0.1, 0.3, 0.4], DRY_SHOWN);
  const s: ShellInstance = { x: 0, y: 0, z: 20, radius: 5, flags: SHELL_DRY | SHELL_WHOLE, strikes: 0, look: 0, blink: 1, phase: 0 };
  const at = (out: number[], ny: number, flat: boolean): number[] => (shellLight(out, frame, 0, ny, -Math.sqrt(1 - ny * ny), 0, 0, 1, 0.01, 5, s, [1, 1, 1], flat), out);
  const [low, high, line] = [at([0, 0, 0, 0], -0.2, false), at([0, 0, 0, 0], 0.8, false), at([0, 0, 0, 0], 0.4, false)];
  expect(low[3]).toBeGreaterThanOrEqual(0.3);
  expect(line[0]! + line[1]! + line[2]!).toBeGreaterThan(high[0]! + high[1]! + high[2]! + 1);
  const opaque = at([0, 0, 0, 0], -0.2, true);
  expect(opaque.slice(0, 3).map((c) => +(1 - Math.exp(-c)).toFixed(3))).toEqual([0.1, 0.3, 0.4]);
  expect(opaque[3]).toBe(1);
  expect(at([0, 0, 0, 0], 0.8, true)[3]).toBeLessThan(0.5);
});

test("the meeting line glows on the shell's own ground ring, in the colour of its standing", () => {
  const frame = new Float32Array(FIELDS_AT + 64);
  frame[7] = 2;
  [frame[FIELDS_AT], frame[FIELDS_AT + 1], frame[FIELDS_AT + 2], frame[FIELDS_AT + 3], frame[FIELDS_AT + 8]] = [0, -1.7, 30, 12, -1];
  fieldSees(frame, true, 0, -1.7, 18);
  const foe = Array.from(fieldCast);
  fieldSees(frame, true, 0, -1.7, 17.7);
  expect(Array.from(fieldCast)).toEqual([0, 0, 0]);
  expect(foe[0]).toBeGreaterThan(foe[1]!);
  frame[FIELDS_AT + 8] = 1;
  fieldSees(frame, true, 0, -1.7, 18.05);
  expect(fieldCast[1]).toBeGreaterThan(fieldCast[0]!);
  fieldSees(frame, false, 0, -1.7, 18);
  expect(Array.from(fieldCast)).toEqual([0, 0, 0]);
});

function sparks(p: FramePacket): number[] {
  const rows: number[] = [];
  for (let i = 0; i < p.detailCount; i++) {
    const at = i * DETAIL_FLOATS;
    if ((p.detailWords[at + DETAIL.misc]! >> 8 & 255) === DETAIL_WYVERN) rows.push(at);
  }
  return rows;
}

test("a charging shield fills its dial without drawing a wall or displacing water", () => {
  const t = table();
  const { view, sight } = scene(t, 5);
  const i = t.add(X, view.cam.y - 1, Z, R, 7, RULE_TEAM, FIELD_DRY, 0, FIELD_CHARGING);
  t.chargeTicks[i] = 300;
  t.chargeUntil[i] = TICK + 150;
  const p = frames(view, 2);
  const rows = sparks(p);
  expect(rows.length).toBe(4);
  expect(p.detailWords[rows.at(-1)! + DETAIL.colourB]).toBe(128);
  expect(shells(p)).toEqual([]);
  expect(p.frame[DRY_COUNT]).toBe(0);
  sight.tick += 156;
  frames(view, 1);
  expect(p.detailWords[sparks(p).at(-1)! + DETAIL.colourB]).toBe(255);
  expect(shells(p)).toEqual([]);
  t.setState(i, FIELD_UP, TICK + 150 - FIELD_LEAD);
  frames(view, 1);
  expect(shells(p)).toHaveLength(1);
  expect(sparks(p)).toHaveLength(1);
  sight.tick += 20;
  expect(sparks(frames(view, 1))).toHaveLength(0);
  view.scene.fieldsSeen = null;
});

test("a low tier charges one visible socket and never flashes on a new row", () => {
  const t = table();
  const { view, sight } = scene(t, 5, "lowpoly");
  const i = t.add(X, view.cam.y - 1, Z, R, 7, RULE_TEAM, FIELD_DRY, 0, FIELD_CHARGING);
  t.chargeTicks[i] = 300;
  t.chargeUntil[i] = TICK + 20;
  expect(sparks(frames(view, 2))).toHaveLength(2);
  t.free(i);
  const other = t.add(X, view.cam.y - 1, Z, R, 7, RULE_TEAM, FIELD_DRY, TICK + 20 - FIELD_LEAD);
  sight.tick += 23;
  expect(other).toBe(i);
  expect(sparks(frames(view, 1))).toHaveLength(0);
  t.setState(i, FIELD_CHARGING, TICK);
  t.chargeTicks[i] = 300;
  t.chargeUntil[i] = TICK + 100;
  t.setFlags(i, FIELD_HIDDEN, TICK);
  expect(sparks(frames(view, 1))).toHaveLength(0);
  view.scene.fieldsSeen = null;
});

test("a shell rises and falls about the tick its change takes effect, and blinks when spent", () => {
  const t = table();
  const i = t.add(X, 0, Z, R, 7, RULE_TEAM, FIELD_BAR_IN, -1000, FIELD_CHARGING);
  expect(phaseOf(t, i, 0)).toBe(-1);
  t.setState(i, FIELD_UP, 100);
  const since = 100 + FIELD_LEAD;
  expect(phaseOf(t, i, since - FIELD_LEAD - 1)).toBe(-1);
  expect(phaseOf(t, i, since)).toBeGreaterThan(0.5);
  expect(phaseOf(t, i, since + 30)).toBe(0);
  t.setState(i, FIELD_DOWN, 200);
  expect(phaseOf(t, i, 200)).toBe(0);
  expect(phaseOf(t, i, 200 + FIELD_LEAD)).toBeGreaterThan(0.3);
  expect(phaseOf(t, i, 200 + 40)).toBe(-1);
  expect([blinkOf(8, 30), blinkOf(1, 30), blinkOf(1, 300)]).toEqual([1, 0.25, 1]);
});

test("an own round stops at a shell it does not pass and goes through one it does", () => {
  const t = table();
  const hostile = stranger(t, X, Z, 10);
  const friendly = stranger(t, X, Z + 40, 10);
  const sight = new FieldSight();
  [sight.table, sight.standing, sight.tick] = [t, new FieldStanding(), TICK];
  sight.standing!.bits[0] = 1 << friendly;
  // From 30 m short of the hostile one, straight at both.
  expect(sight.stop(X, 1, Z - 30, 0, 0, 1, 500, true)).toBeCloseTo(30 - Math.sqrt(100 - 1), 4);
  sight.standing!.bits[0] = (1 << friendly) | (1 << hostile);
  expect(sight.stop(X, 1, Z - 30, 0, 0, 1, 500, true)).toBe(Infinity);
  // Another's round is stopped by any shell that stops shots, its shooter unknown.
  expect(sight.stop(X, 1, Z - 30, 0, 0, 1, 500, false)).toBeCloseTo(30 - Math.sqrt(100 - 1), 4);
  expect(sight.stop(X, 1, Z - 30, 0, 0, 1, 15, false)).toBe(Infinity);
});

test("a predicted round reaches an enemy shell past eight friendly ones", () => {
  const t = table(), sight = new FieldSight();
  [sight.table, sight.standing, sight.tick] = [t, new FieldStanding(), TICK];
  for (let k = 0; k < 8; k++) sight.standing!.bits[0]! |= 1 << stranger(t, X, Z + k * 18, 6);
  stranger(t, X, Z + 144, 6);
  expect(sight.stop(X, 0, Z - 10, 0, 0, 1, 200, true)).toBeCloseTo(148);
});

test("a local shot ripples a shield only if it reaches it before water", () => {
  const world = flatWorld();
  const conn: Connection = { open: true, send() {}, close() {}, onMessage: null, onClose: null };
  const session = new ClientSession(conn, { name: "eve", key: new Uint8Array(16), registry: world.reg, resolveMap: () => null });
  const fields = new ClientFields(session);
  fields.table = table();
  stranger(fields.table, X, Z, 6, FIELD_DRY | FIELD_STOP_IN);
  session.fields = fields;
  session.shown = TICK;
  const shots = new Shots(world.reg), sight = FIELDS_SEEN.of!(session)!;
  const splashes: number[] = [];
  shots.onWater = (_x, y) => void splashes.push(y);
  const fire = (sea: number) => {
    world.hf.seaLevel = sea;
    session.fired.push({ x: X, y: 10, z: Z, yaw: 0, pitch: -16384, cone: 0, seed: 1, draw: 1,
      ammo: world.kind("core:round_pistol"), weapon: world.kind("core:pistol") });
    shots.absorb(session, world, 500);
  };
  fire(8);
  expect(splashes).toEqual([8]);
  expect(sight.struck).toBe(0);
  fire(4);
  expect(splashes).toEqual([8]);
  expect(sight.struck).toBe(1);
  expect(sight.strikes[1]).toBeCloseTo(6);
});

test("idle and offscreen domes leave both ripple sets for visible hits", () => {
  const t = table();
  stranger(t, X, Z - 50, 4);
  stranger(t, X - 8, Z - 14, 5);
  stranger(t, X + 10, Z, 6);
  stranger(t, X - 16, Z + 10, 7);
  const { view, sight } = scene(t);
  expect(shells(frames(view, 2)).map((s) => s.strikes)).toEqual([0, 0, 0]);
  sight.ended(X, 0, Z - 46, 1000);
  sight.ended(X + 10, 0, Z - 6, 1000);
  sight.blast(X - 16, 0, Z + 3, 3, 1000);
  const p = frames(view, 1, 1125);
  expect(shells(p).map((s) => s.strikes)).toEqual([2, 1, 0]);
  expect([p.frame[FIELDS_AT + 3], p.frame[FIELDS_AT + 7]]).toEqual([5, 6]);
  expect(p.frame[FIELDS_AT + 15]).toBeCloseTo(STRIKE_STEP + 0.125);
  expect(p.frame[FIELDS_AT + 31]).toBeCloseTo(STRIKE_STEP * BLAST_STRENGTH + 0.125);
  expect(shells(frames(view, 1, 1950)).map((s) => s.strikes)).toEqual([1, 0, 0]);
  expect(shells(frames(view, 1, 2300)).map((s) => s.strikes)).toEqual([0, 0, 0]);
  view.scene.fieldsSeen = null;
});

test("a flash starts at its contact and spreads on a 4096 m shell", () => {
  const frame = new Float32Array(FRAME_FLOATS);
  const s: ShellInstance = { x: 0, y: 0, z: 4096, radius: 4096, flags: SHELL_WHOLE, strikes: 1, look: 0, blink: 1, phase: 0 };
  const a = Math.SQRT1_2;
  const light = (d: number): number => {
    const out: number[] = [];
    const angle = 2 * Math.asin(d / (2 * s.radius)), x = a * Math.cos(angle);
    shellLight(out, frame, x, Math.sin(angle), -x, -a, 0, a, 0.005, s.radius, s, [1, 1, 1], false);
    return out[0]!;
  };
  const idle = light(0), edge = light(2.3);
  frame.set([a, 0, -a, STRIKE_STEP], FIELDS_AT + 12);
  expect(light(0)).toBeGreaterThan(idle + 2);
  expect(light(2.3)).toBe(edge);
  frame[FIELDS_AT + 15] = STRIKE_STEP + 0.25;
  expect(light(2.3)).toBeGreaterThan(edge + 0.45);
  frame[FIELDS_AT + 15] = STRIKE_STEP + 1;
  expect(light(0)).toBe(idle);
  expect(light(2.3)).toBe(edge);
});

test("a round's end on a shell strikes it, one ten centimetres off does not, and a blast near it does", () => {
  const t = table();
  const i = stranger(t, X, Z, 10);
  const sight = new FieldSight();
  [sight.table, sight.standing, sight.tick] = [t, new FieldStanding(), TICK];
  sight.ended(X, 0, Z - 10.04, 500);
  sight.ended(X, 0, Z - 10.1, 500);
  sight.blast(X + 11, 1, Z, 4, 600);
  expect(sight.struck).toBe(2);
  expect(Array.from(sight.strikes.subarray(0, 6))).toEqual([X, 0, Z - 10.04, i, 500, 1]);
  expect(sight.strikes[6 + 5]).toBe(BLAST_STRENGTH);
  expect(Math.hypot(sight.strikes[6]! - X, sight.strikes[7]!, sight.strikes[8]! - Z)).toBeCloseTo(10, 6);
});

test("another's bullet from 500 m aslant strikes the shell, its packed end off it", () => {
  const t = table();
  stranger(t, X, Z, 10);
  const world = flatWorld();
  const conn: Connection = { open: true, send() {}, close() {}, onMessage: null, onClose: null };
  const session = new ClientSession(conn, { name: "eve", key: new Uint8Array(16), registry: world.reg, resolveMap: () => null });
  const fields = new ClientFields(session);
  fields.table = t;
  session.fields = fields;
  session.shown = TICK;
  const shots = new Shots(world.reg), sight = FIELDS_SEEN.of!(session)!;
  const packed = new Uint32Array(5), rifle = world.kind("core:round_rifle"), lean = (55 * Math.PI) / 180;
  const strikes: number[][] = [];
  shots.onStrike = (...a) => void strikes.push(a);
  let off = 0;
  for (let k = 0; k < 8; k++) {
    // It ends on the shell 6 m up, having come 500 m down a way 55 degrees off the shell's own way out there.
    const turn = 0.5 + k * 0.11, out = [0.8 * Math.sin(turn), 0.6, -0.8 * Math.cos(turn)], side = [Math.cos(turn), 0, Math.sin(turn)];
    const to = [X + 10 * out[0]!, 10 * out[1]!, Z + 10 * out[2]!];
    const d = out.map((v, i) => -(v * Math.cos(lean) + side[i]! * Math.sin(lean)));
    const w = new BitWriter(64);
    packBolt(to[0]! - d[0]! * 500, to[1]! - d[1]! * 500, to[2]! - d[2]! * 500, d[0]!, d[1]!, d[2]!, packed, 0);
    w.u8(S_EVENT);
    w.u8(EVENT_BOLTS);
    w.u8(1);
    writeBolt(w, packed, 0, rifle, 0, 0, 0, 500, 1, 7);
    conn.onMessage!(0, w.bytes().slice());
    const end = session.events.at(-1)!;
    off = Math.max(off, Math.abs(Math.hypot(end.vx - X, end.vy, end.vz - Z) - 10));
    shots.absorb(session, world, 100 + k);
    expect(sight.struck).toBe(k + 1);
    const o = k * 6, at = [sight.strikes[o]!, sight.strikes[o + 1]!, sight.strikes[o + 2]!];
    expect(Math.hypot(at[0]! - X, at[1]!, at[2]! - Z)).toBeCloseTo(10, 6);
    expect(Math.hypot(at[0]! - to[0]!, at[1]! - to[1]!, at[2]! - to[2]!)).toBeLessThan(0.3);
  }
  // Some end was told further off the shell than a told end may lie and be its.
  expect(off).toBeGreaterThan(TOLD_NEAR);
  // Each round's streak tells its strike on the shell, where the shell is and not where its message put the end.
  shots.step(world, null, 0, 1000);
  expect(strikes.map((s) => s[6])).toEqual(Array(8).fill(STRIKE_SHELL));
  for (const s of strikes) expect(Math.hypot(s[0]! - X, s[1]!, s[2]! - Z)).toBeCloseTo(10, 6);
});

test("the shells make no objects frame to frame, struck all the while", () => {
  const t = table();
  for (let k = 0; k < 9; k++) stranger(t, X - 40 + 10 * k, Z + 10 * (k % 3), 4);
  const { view, sight } = scene(t);
  const turn = (f: number): void => {
    sight.ended(X - 40 + 10 * (f % 9), 0, Z + 10 * ((f % 9) % 3) - 4, 1000 + f * 16);
    view.scene.now = 1000 + f * 16;
    view.scene.build(view.cam, view.remote);
  };
  for (let f = 0; f < 120; f++) turn(f);
  Bun.gc(true);
  const before = heapStats().objectCount;
  for (let f = 120; f < 420; f++) turn(f);
  Bun.gc(true);
  // A handful is the engine's own noise, up to 61 in a busy worker of the whole check; a frame's worth of anything over
  // 300 frames would be hundreds.
  expect(heapStats().objectCount - before).toBeLessThan(100);
  expect(shells(view.scene.packet).length).toBe(8);
  view.scene.fieldsSeen = null;
});

test("a shell the server raises is one draw on a client's frame, and an own shot strikes it", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ screen: true, gear: ["pistol"], host: { modules: [mod.def] } });
  takeInHand(h, ada, id("pistol"));
  expect(until(h, () => ada.own.rounds > 0, 10)).toBe(true);
  mod.heard.m!.fields.raise(strangerShell(at.x, at.y, at.z + 30, 10));
  look(h, ada, { x: at.x, y: at.y + 1.5, z: at.z + 30 });
  h.run(600);
  const view = screen(h, ada);
  const got = shells(view.packet!);
  expect(got.length).toBe(1);
  expect(got[0]!.flags & (SHELL_INSIDE | SHELL_FRIENDLY)).toBe(0);
  expect(view.packet!.frame[FIELDS_AT + 3]).toBeCloseTo(10, 3);
  const sight = FIELDS_SEEN.of!(ada)!;
  const struck = sight.struck;
  press(h, ada, BTN_PRIMARY);
  h.run(200);
  expect(sight.struck).toBe(struck + 1);
  // It struck the shell's near side, where the server stopped the round.
  const o = (struck % (sight.strikes.length / 6)) * 6;
  expect(Math.hypot(sight.strikes[o]! - at.x, sight.strikes[o + 1]! - at.y, sight.strikes[o + 2]! - at.z - 30)).toBeCloseTo(10, 1);
  expect(sight.strikes[o + 2]).toBeLessThan(at.z + 30);
});

test("a frame full to its last draw still draws the shells, which held room for them", () => {
  const t = table();
  stranger(t);
  stranger(t, X + 30, Z, 8);
  const { view } = scene(t);
  frames(view, 2);
  const stop = fillFirst(view.scene);
  const p = frames(view, 2);
  stop();
  expect(p.dropped).toBeGreaterThan(0);
  expect(p.drawCount).toBeGreaterThanOrEqual(MAX_DRAWS - 2 * MOST_DRAWN);
  expect(shells(p).length).toBe(2);
  view.scene.fieldsSeen = null;
});

test("the Tek canopy uses the chest bone to turn the windshield with the hull", () => {
  const { view } = scene(table());
  view.scene.fieldsSeen = null;
  const p = frames(view, 2);
  const frame = (view.scene as unknown as { frame: Frame }).frame;
  const pass = new FieldShells(view.scene.assets);
  const first = p.drawCount;
  p.bones.set([0,0,1,0, 0,1,0,-2, -1,0,0,8], 12);
  pass.canopies(frame, Uint16Array.of(1), 1);
  expect(p.drawCount).toBeGreaterThan(first);
  const dome = shells(p)[0]!;
  expect([dome.flags, dome.blink, dome.strikes]).toEqual([SHELL_WHOLE, 1, 0]);
  expect(dome.look).toBe(LOOK_CANOPY);
  const mesh = fieldMeshes().find(m => m.id === "core:tek_canopy")!.lods[0]!;
  expect(mesh.indices.length / 3).toBeLessThan(100);
  const at = new Float64Array(6);
  shellPoint(at, mesh.positions[0]!, mesh.positions[1]!, mesh.positions[2]!, dome);
  expect(at[0]).toBeCloseTo(.925, 3);
  expect(at[1]).toBeCloseTo(.637, 3);
  expect(at[2]).toBeCloseTo(7.705, 3);
});

test("the software canopy lights pane edges and sweeps blue across the glass", () => {
  const frame = new Float32Array(FRAME_FLOATS), bytes = new Uint8Array(INSTANCE_BYTES);
  const matrix = Float32Array.of(1,0,0,0, 0,1,0,0, 0,0,1,1, 0,0,0,0);
  const color = new Uint8ClampedArray(128*128*4);
  const target = { width: 128, height: 128, color, matrix, depth: null, near: .1, far: 10, from: 0, stored: Number };
  const panel = Float32Array.of(-.5,0,0, .5,0,0, -.5,1,0, .5,1,0);
  const corners = Uint8Array.of(0, 1, 2, 3), cap = Uint8Array.of(4, 4, 4, 4);
  const tint = [.048, .46, 1.38];
  const draw = (colors: Uint8Array, time = 0, flat = false, yaw = 0) => {
    color.fill(0);
    frame[FIELDS_AT + 10] = time;
    putCanopy(bytes, 0, Float32Array.of(Math.cos(yaw),0,Math.sin(yaw),0, 0,1,0,-.5, -Math.sin(yaw),0,Math.cos(yaw),1), 0);
    drawField(target, panel, colors, [0,1,2, 2,1,3], bytes, 0, frame, tint, flat, false, 0, 0);
  };
  const blue = (x: number) => color[4*(64*128+x)+2]!;
  draw(corners);
  const clear = blue(64);
  expect(clear).toBeGreaterThan(15);
  expect(blue(32)).toBeGreaterThan(clear + 80);
  expect(blue(34)).toBeCloseTo(clear, 0);
  expect(blue(63)).toBe(clear);
  draw(Uint8Array.of(8, 9, 10, 11));
  expect(blue(64)).toBeGreaterThan(clear + 80);
  draw(cap);
  expect(blue(32)).toBe(clear);
  draw(corners, (.48*.5 + .5)/.31);
  expect(blue(64)).toBeGreaterThan(clear + 8);
  draw(corners, 0, false, Math.PI/3);
  expect(blue(64)).toBeGreaterThan(clear + 20);
  draw(corners, 0, true);
  expect(blue(32)).toBeLessThan(clear);
});
