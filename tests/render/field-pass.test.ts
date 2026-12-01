// Fields' shells as a client draws them (client/core/render/passes/fields.ts): one layer from outside and from within,
// eight draws at the most with the nearest six whole, nothing made frame to frame, and the stops and strikes the
// client sees (render/field-sight.ts) where the server would have them.

import { expect, test } from "bun:test";
import { heapStats } from "bun:jsc";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { LOOK_RIM, SHELL_FRIENDLY, SHELL_INSIDE, SHELL_WHOLE, readShell, shellPoint, type ShellInstance } from "../../client/core/render/field-shell.ts";
import { fieldCast, fieldSees } from "../../client/core/render/field-line.ts";
import { BLAST_STRENGTH, FieldSight, TOLD_NEAR } from "../../client/core/render/field-sight.ts";
import { MOST_DRAWN, blinkOf, phaseOf } from "../../client/core/render/passes/fields.ts";
import { DRAW_FIELD, DRAW_FIRE, FIELDS_AT, MAX_DRAWS, type FramePacket } from "../../client/core/render/packet.ts";
import { CHOICE, PROGRAM, drawProgram } from "../../client/core/render/programs.ts";
import { FIELD_BAR_IN, FIELD_HIDDEN, FIELD_STOP_IN } from "../../shared/sim/field-flags.ts";
import { FIELD_CHARGING, FIELD_DOWN, FIELD_LEAD, FIELD_UP, FieldStanding, Fields, RULE_TEAM } from "../../shared/sim/fields.ts";
import { PROVING_DIMS } from "../../shared/world/proving.ts";
import { provingView, type ProvingView } from "../../tools/snap.ts";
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
