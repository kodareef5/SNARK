// Ion strikes as a client reads, draws and hears them (client/core/ion-load.ts, ion.ts, ion-part.ts, render/passes/ion.ts,
// sound/ion.ts): a warning is a column, a disc and a ring that tightens onto it, a strike a beam and a shock ring, all
// drawn under a full frame and from the uplink's eye, by code a first frame never loads.

import { expect, test } from "bun:test";
import { dirname, join, resolve } from "node:path";
import { readFileSync } from "node:fs";
import { tierOf } from "../../client/core/assets/tiers.ts";
import type { AppFrame } from "../../client/core/frame.ts";
import { ION_KEPT, ION_LINGER, ionOf, ionTold } from "../../client/core/ion.ts";
import { ION_CODE, IonPart, ionHeld } from "../../client/core/ion-load.ts";
import { reliefOf, showIon, type IonShown } from "../../client/core/ion-part.ts";
import { BEAM_SECONDS, ION_CONE, ION_RING, OFF_FADE, PIXELS_LEAST, RING_WIDE, STRIKE_DRAWS, WARN_DRAWS } from "../../client/core/render/passes/ion.ts";
import { MAX_DRAWS, type FramePacket } from "../../client/core/render/packet.ts";
import type { Scene } from "../../client/core/render/scene.ts";
import { DOWN, satEye } from "../../client/core/render/sat-eye.ts";
import { ClientSession } from "../../client/core/session.ts";
import { ION_OWNER, IonHearing } from "../../client/core/sound/ion.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { cueKey } from "../../shared/sound/cues.ts";
import { OPERATOR } from "../../server/acts.ts";
import { CMD_ION, KEY_BYTES, RESULT_OK } from "../../shared/net/protocol.ts";
import { provingView, type ProvingView } from "../../tools/snap.ts";
import { fillFirst } from "../fixtures/full-packet.ts";
import { ionDraws, tellAnswer, tellOff, tellStrike, tellWarn, type IonDraw } from "../fixtures/ion.ts";
import { eyeCamp } from "../fixtures/sky-eye.ts";
import { id, look, screen, send, until } from "../kit/kit.ts";

const [X, Z, R] = [256, 300, 10];
const FROM = 3000, WARNING = 12 * TICK_RATE;

let proving: ProvingView | null = null;
function view(): ProvingView {
  if (proving) return proving;
  proving = provingView(320, 200);
  proving.scene.viewHeight = 200;
  return proving;
}

function session(): ClientSession {
  const s = new ClientSession({ open: false, send: () => {}, close: () => {}, onMessage: null, onClose: null }, { name: "ion", key: new Uint8Array(KEY_BYTES), registry: view().reg, resolveMap: () => null });
  s.renderClock = FROM;
  return s;
}

/** The proving ground on `tier` with an eye `back` metres short of (X, Z) on the ground, looking a little up. */
function ground(tier = "medium", back = 60): ProvingView {
  const v = view();
  v.scene.assets.tier = tierOf(tier);
  v.scene.eye = false;
  const cam = v.cam;
  [cam.x, cam.z, cam.yaw, cam.pitch, cam.fovY, cam.zoom] = [X, Z - back, 0, 0.12, 1.2217, 1];
  cam.y = v.hf.heightAt(cam.x, cam.z) + 1.7;
  return v;
}

/** Frames of `v` with `strikes` shown at `tick`; the last one's packet. */
function frames(v: ProvingView, shown: IonShown, n = 3): FramePacket {
  showIon(v.scene, shown);
  for (let k = 0; k < n; k++) {
    v.scene.now += 16;
    v.raster.take(v.scene.build(v.cam, v.remote));
  }
  return v.scene.packet;
}

const at = (s: ClientSession, tick: number): IonShown => ({ strikes: ionOf(s).strikes, tick });
const world = () => ({ hf: view().hf, structs: view().structs });
const drawn = (p: FramePacket): string[] => ionDraws(p, view().pack).map((d) => d.what).sort();
const one = (list: IonDraw[], what: IonDraw["what"]): IonDraw => list.find((d) => d.what === what)!;
const y0 = (): number => view().hf.heightAt(X, Z);

test("a warning, its strike, a strike told only as it fell, and one called off are kept as told", () => {
  const s = session();
  expect(ionTold(s)).toBe(false);
  tellWarn(s, 7, X, 12, Z, FROM, WARNING, R);
  const seen = ionOf(s);
  expect(ionTold(s)).toBe(true);
  expect(seen.strikes.map((k) => [k.id, k.from, k.warning, k.radius, k.struck, k.off])).toEqual([[7, FROM, WARNING, R, -1, false]]);
  // It met a shield's shell over the point it was aimed at.
  tellStrike(s, 7, X, 30.5, Z, FROM + WARNING, R, true);
  expect(seen.strikes.map((k) => [k.y, k.struck, k.shield, k.from])).toEqual([[30.5, FROM + WARNING, true, FROM]]);
  tellStrike(s, 8, X + 40, 12, Z, FROM + 20, 8);
  expect(seen.strikes.at(-1)).toMatchObject({ id: 8, from: FROM + 20, warning: 0, struck: FROM + 20, off: false });
  tellWarn(s, 9, X, 12, Z + 50, FROM + 30, WARNING, R);
  s.renderClock = FROM + 40.5;
  tellOff(s, 9);
  expect(seen.strikes.at(-1)).toMatchObject({ id: 9, off: true, offAt: FROM + 40.5 });
  // A word about a strike never told is no strike.
  tellOff(s, 99);
  expect(seen.strikes.length).toBe(3);
  const serial = seen.serial;
  tellAnswer(s, 4, 2, FROM + 900, "the dish is cooling");
  expect([seen.answer, seen.serial]).toEqual([{ dish: 4, code: 2, ready: FROM + 900, why: "the dish is cooling" }, serial + 1]);
});

test("strikes past their time are let go, and sixteen at the most are kept", () => {
  const s = session();
  tellWarn(s, 1, X, 0, Z, FROM, WARNING, R);
  tellStrike(s, 1, X, 0, Z, FROM + WARNING, R);
  tellWarn(s, 2, X, 0, Z, FROM + WARNING + ION_LINGER, WARNING, R);
  expect(ionOf(s).strikes.map((k) => k.id)).toEqual([1, 2]);
  tellWarn(s, 3, X, 0, Z, FROM + WARNING + ION_LINGER + 1, WARNING, R);
  expect(ionOf(s).strikes.map((k) => k.id)).toEqual([2, 3]);
  for (let i = 0; i < 20; i++) tellWarn(s, 10 + i, X, 0, Z, FROM + WARNING + ION_LINGER + 2, WARNING, R);
  expect(ionOf(s).strikes.length).toBe(ION_KEPT);
  expect(ionOf(s).strikes.at(-1)!.id).toBe(29);
});

test("a warning is a column, a disc and a ring closing on it; a strike a beam and a shock ring", () => {
  const v = ground(), s = session(), y = y0();
  tellWarn(s, 1, X, y, Z, FROM, WARNING, R);
  const early = ionDraws(frames(v, at(s, FROM + 0.1 * WARNING)), v.pack);
  expect(early.map((d) => d.what).sort()).toEqual(["column", "disc", "ring"]);
  expect([v.scene.ionPass!.warnings, v.scene.ionPass!.draws]).toEqual([1, WARN_DRAWS]);
  const late = ionDraws(frames(v, at(s, FROM + 0.95 * WARNING)), v.pack);
  // The column thickens and the ring closes from two and a half times the radius onto the disc's edge.
  expect(Math.abs(one(late, "column").sx)).toBeGreaterThan(2 * Math.abs(one(early, "column").sx));
  expect(one(early, "ring").sx).toBeCloseTo(R * (1 + (RING_WIDE - 1) * 0.9), 3);
  expect(one(late, "ring").sx).toBeCloseTo(R * (1 + (RING_WIDE - 1) * 0.05), 3);
  expect(one(late, "disc").sx).toBe(R);
  // The column's tip is in the sky and it comes down to the point.
  const column = one(late, "column");
  expect(column.sy).toBeLessThan(-1000);
  expect(column.y + column.sy).toBeCloseTo(y - v.cam.y, 3);
  tellStrike(s, 1, X, y, Z, FROM + WARNING, R);
  const struck = ionDraws(frames(v, at(s, FROM + WARNING + 0.1 * TICK_RATE)), v.pack);
  expect(struck.map((d) => d.what).sort()).toEqual(["column", "column", "ring"]);
  expect([v.scene.ionPass!.strikes, v.scene.ionPass!.draws]).toEqual([1, STRIKE_DRAWS]);
  // A wide sheath and a core within it, each reaching the ground.
  const [sheath, core] = struck.filter((d) => d.what === "column").map((d) => Math.abs(d.sx)).sort((a, b) => b - a) as [number, number];
  expect(sheath).toBeGreaterThan(2 * core);
  expect(core).toBeGreaterThan(1);
  expect(drawn(frames(v, at(s, FROM + WARNING + (BEAM_SECONDS + 0.05) * TICK_RATE)))).toEqual([]);
  expect(v.scene.ionPass!.draws).toBe(0);
  showIon(v.scene, null);
});

test("a strike a shield took ends at the shell, and one called off fades in a moment", () => {
  const v = ground(), s = session(), shell = y0() + 18;
  tellWarn(s, 2, X, shell, Z, FROM, WARNING, R);
  tellStrike(s, 2, X, shell, Z, FROM + WARNING, R, true);
  const beam = ionDraws(frames(v, at(s, FROM + WARNING + 3)), v.pack).filter((d) => d.what === "column");
  expect(beam.length).toBe(2);
  for (const d of beam) expect(d.y + d.sy).toBeCloseTo(shell - v.cam.y, 3);
  const t = session();
  tellWarn(t, 3, X, y0(), Z, FROM, WARNING, R);
  t.renderClock = FROM + 100;
  tellOff(t, 3);
  const fading = ionDraws(frames(v, at(t, FROM + 100 + 0.5 * OFF_FADE * TICK_RATE)), v.pack);
  const whole = ionDraws(frames(v, { strikes: [{ ...ionOf(t).strikes[0]!, off: false }], tick: FROM + 100 }), v.pack);
  expect(fading.length).toBe(WARN_DRAWS);
  for (const what of ["column", "disc", "ring"] as const) expect(one(fading, what).fade).toBeGreaterThan(one(whole, what).fade);
  expect(drawn(frames(v, at(t, FROM + 100 + (OFF_FADE + 0.05) * TICK_RATE)))).toEqual([]);
  showIon(v.scene, null);
});

test("a frame full to its last draw still draws a warning and a strike, which held room for them", () => {
  const v = ground(), s = session(), y = y0();
  tellWarn(s, 1, X, y, Z, FROM, WARNING, R);
  tellWarn(s, 2, X + 30, y0(), Z + 20, FROM - WARNING, WARNING, R);
  tellStrike(s, 2, X + 30, y0(), Z + 20, FROM, R);
  frames(v, at(s, FROM + 2));
  const stop = fillFirst(v.scene);
  const p = frames(v, at(s, FROM + 2), 2);
  stop();
  expect(p.dropped).toBeGreaterThan(0);
  expect(p.drawCount).toBeGreaterThanOrEqual(MAX_DRAWS - 2 * (WARN_DRAWS + STRIKE_DRAWS));
  expect(drawn(p)).toEqual(["column", "column", "column", "disc", "ring", "ring"]);
  showIon(v.scene, null);
});

test("an eye inside the ring sees the column thinner and fainter, never from inside it", () => {
  const v = ground(), s = session(), y = y0();
  tellWarn(s, 1, X, y, Z, FROM, WARNING, R);
  const outside = one(ionDraws(frames(v, at(s, FROM + 0.9 * WARNING)), v.pack), "column");
  const near = ground("medium", 2);
  const inside = one(ionDraws(frames(near, at(s, FROM + 0.9 * WARNING)), near.pack), "column");
  showIon(v.scene, null);
  expect(Math.abs(inside.sx)).toBeLessThan(2);
  expect(Math.abs(inside.sx)).toBeLessThan(Math.abs(outside.sx) / 2);
  expect(inside.fade).toBeGreaterThan(outside.fade);
});

test("the disc and the ring stand over ground that is not level round the point", () => {
  const v = ground(), s = session(), y = y0();
  tellWarn(s, 1, X, y, Z, FROM, WARNING, R);
  const level = ionDraws(frames(v, at(s, FROM + 0.5 * WARNING)), v.pack);
  const shown = { ...at(s, FROM + 0.5 * WARNING), relief: new Map([[1, { low: -2, high: 3, disc: 1.5 }]]) };
  const rough = ionDraws(frames(v, shown), v.pack);
  showIon(v.scene, null);
  const [ring0, ring1] = [one(level, "ring"), one(rough, "ring")];
  expect(ring1.y).toBeCloseTo(ring0.y - 2, 3);
  expect(ring1.y + ring1.sy).toBeCloseTo(ring0.y + ring0.sy + 3, 3);
  expect(one(rough, "disc").y).toBeCloseTo(one(level, "disc").y + 1.5, 3);
});

test("the relief round a strike spans the ground under its widest ring", () => {
  const hf = view().hf, [x, z] = [232, 296], y = hf.heightAt(x, z);
  const relief = reliefOf(world(), { id: 1, x, y, z, from: 0, warning: 1, radius: R, struck: -1, shield: false, off: false, offAt: 0 });
  const wide = R * RING_WIDE;
  for (const [dx, dz] of [[wide, 0], [-wide, 0], [0, wide], [0, -wide]] as const) {
    const h = hf.heightAt(x + dx, z + dz) - y;
    expect(relief.low).toBeLessThanOrEqual(Math.max(-8, h) + 0.05);
    expect(relief.high).toBeGreaterThanOrEqual(Math.min(8, h) - 0.05);
  }
  expect(relief.disc).toBeLessThanOrEqual(relief.high);
});

test("from the uplink's eye the column stops well under it, and the dot and the ring keep their pixels", () => {
  const v = view(), s = session(), y = y0(), cam = v.cam, eye = satEye(200, 320 / 200);
  v.scene.assets.tier = tierOf("medium");
  v.scene.eye = true;
  [cam.x, cam.z, cam.yaw, cam.pitch, cam.fovY, cam.zoom] = [X + 30, Z - 20, 0, DOWN, eye.fovY, eye.zoom];
  cam.y = y + eye.height;
  tellWarn(s, 1, X, y, Z, FROM, WARNING, R);
  const list = ionDraws(frames(v, at(s, FROM + 0.05 * WARNING)), v.pack);
  v.scene.eye = false;
  showIon(v.scene, null);
  expect(list.map((d) => d.what).sort()).toEqual(["column", "disc", "ring"]);
  const column = one(list, "column"), ring = one(list, "ring");
  // Its tip is well under the eye; from there it is seen end on, a dot round the point.
  expect(column.y).toBeLessThan(-0.8 * eye.height);
  const pixel = (2 * Math.tan(eye.fovY / 2) * eye.height) / 200;
  expect(Math.abs(column.sx) / pixel).toBeGreaterThanOrEqual(PIXELS_LEAST - 1e-6);
  // The ring's rim, a fifth of its radius across from above, is pixels wide.
  expect((0.2 * ring.sx) / pixel).toBeGreaterThan(4);
});

test("on the low poly tier a warning and a strike are the same draws", () => {
  const v = ground("lowpoly"), s = session(), y = y0();
  tellWarn(s, 1, X, y, Z, FROM, WARNING, R);
  expect(drawn(frames(v, at(s, FROM + 100)))).toEqual(["column", "disc", "ring"]);
  tellStrike(s, 1, X, y, Z, FROM + WARNING, R);
  expect(drawn(frames(v, at(s, FROM + WARNING + 2)))).toEqual(["column", "column", "ring"]);
  showIon(v.scene, null);
});

test("the stand-in asks for the code once told of a strike, then hands its turn to the code's part", () => {
  const s = session(), scene = { ionPass: null } as unknown as Scene, f = { session: s, scene } as unknown as AppFrame;
  const make = ION_CODE.make;
  ION_CODE.make = null;
  const part = new IonPart(() => null);
  part.step(f);
  expect([part.asked, scene.ionPass]).toEqual([false, null]);
  // The message is kept as its bytes until the code reads it.
  tellWarn(s, 1, X, 0, Z, FROM, WARNING, R, false);
  expect(ionHeld(s).length).toBe(1);
  part.step(f);
  expect(part.asked).toBe(true);
  ION_CODE.make = make;
  expect(make).not.toBeNull();
});

test("the code's part hands the scene the strikes at the render clock", () => {
  const v = ground(), s = session(), part = new IonPart(() => null), f = { session: s, scene: v.scene, world: world() } as unknown as AppFrame;
  tellWarn(s, 1, X, 0, Z, FROM, WARNING, R, false);
  s.renderClock = FROM + 12.25;
  part.step(f);
  expect([part.asked, ionHeld(s).length]).toEqual([false, 0]);
  expect(v.scene.ionPass!.shown!.tick).toBe(FROM + 12.25);
  expect(v.scene.ionPass!.shown!.strikes).toBe(ionOf(s).strikes);
  showIon(v.scene, null);
});

test("a strike fired on a real server is warned of and drawn in the caller's own client, then struck", () => {
  const c = eyeCamp({ screen: true, rules: { UplinkIonCannonEnabled: true, UplinkIonCannonWarning: 2 } });
  const { h, ada } = c;
  expect(h.host.changePermissions(OPERATOR, { op: "grant", group: "Default", permission: "Uplink.ion" })).toBe("");
  h.host.ion.operating = h.host.skyEye.operating;
  h.host.items.mint(h.host.devices.byId.get(h.host.fixtures.find(c.dish)!.pid)!.rec, id("ion_charge"), 1);
  const e = h.ent(ada), x = h.world.ents.x[e]! + 10, z = h.world.ents.z[e]! + 60;
  expect(send(h, ada, CMD_ION, (w) => (w.uint53(0), w.f32(x), w.f32(z)))).toBe(RESULT_OK);
  look(h, ada, { x, y: h.world.hf.heightAt(x, z), z });
  h.run(500);
  const app = screen(h, ada).app;
  expect([app.ion.late !== null, app.scene!.ionPass!.warnings, app.scene!.ionPass!.draws]).toEqual([true, 1, WARN_DRAWS]);
  expect(until(h, () => (app.scene!.ionPass?.strikes ?? 0) > 0, 4)).toBe(true);
  expect(ionOf(ada).strikes[0]!.struck).toBeGreaterThan(0);
});

test("the first frame's code reaches the stand-in but never what reads, draws or hears a strike", () => {
  const root = resolve(import.meta.dir, "../.."), scan = new Bun.Transpiler({ loader: "ts" });
  const seen = new Set<string>(), todo = [join(root, "client/core/game-app.ts")];
  while (todo.length > 0) {
    const file = todo.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const i of scan.scanImports(readFileSync(file, "utf8"))) if (i.kind === "import-statement" && i.path.startsWith(".") && i.path.endsWith(".ts")) todo.push(resolve(dirname(file), i.path));
  }
  const rel = (f: string): string => join(root, "client/core", f);
  expect(seen.has(rel("ion-load.ts"))).toBe(true);
  expect(["ion.ts", "ion-part.ts", "ion-late.ts", "render/passes/ion.ts", "sound/ion.ts"].filter((f) => seen.has(rel(f)))).toEqual([]);
  expect(seen.has(join(root, "shared/net/ion.ts"))).toBe(false);
});

test("the hum rises over a warning and stops when called off; the crack comes as late as sound takes", () => {
  const s = session(), shown: IonShown = { strikes: ionOf(s).strikes, tick: FROM };
  const hearing = new IonHearing({ shown });
  const loops: [number, number, boolean][] = [], heard: [number, number, number][] = [];
  const ear = { x: X, y: 2, z: Z - 686 };
  const listen = (tick: number): void => {
    shown.tick = tick;
    loops.length = heard.length = 0;
    hearing.update(ear, (id) => (id === ION_OWNER ? 5 : -1), (_o, key, _e, _x, _y, _z, _l, level, _f, delay = 0) => void heard.push([key, level, delay]), (_id, _o, key, _x, _y, _z, level, on) => void loops.push([key, level, on]));
  };
  tellWarn(s, 1, X, 0, Z, FROM, WARNING, R);
  listen(FROM + 0.1 * WARNING);
  const [hum, crack] = [cueKey("ion/hum"), cueKey("ion/crack")];
  const quiet = loops[0]!;
  listen(FROM + 0.9 * WARNING);
  expect(loops[0]![0]).toBe(hum);
  expect(loops[0]![1]).toBeGreaterThan(2 * quiet[1]);
  expect(loops[0]![2]).toBe(true);
  tellStrike(s, 1, X, 0, Z, FROM + WARNING, R);
  listen(FROM + WARNING);
  // 686 m off, the crack is two seconds behind the beam, and the hum is ended.
  expect(heard.map(([k]) => k)).toEqual([crack]);
  expect(heard[0]![2]).toBeCloseTo(2, 1);
  expect(loops).toEqual([[hum, 0, false]]);
  listen(FROM + WARNING + 3);
  expect([heard.length, loops.length]).toEqual([0, 0]);
  tellWarn(s, 2, X, 0, Z, FROM + 400, WARNING, R);
  listen(FROM + 420);
  expect(loops.at(-1)![2]).toBe(true);
  s.renderClock = FROM + 420;
  tellOff(s, 2);
  listen(FROM + 420 + OFF_FADE * TICK_RATE + 1);
  expect(loops.at(-1)).toEqual([hum, 0, false]);
});

test("the stand-ins are in the core pack: the cone and the ring", () => {
  const index = view().pack.meshIndex;
  expect([index.has(ION_CONE), index.has(ION_RING)]).toEqual([true, true]);
});
