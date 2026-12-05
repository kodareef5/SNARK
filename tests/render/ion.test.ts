// The ion warning, strike, air and sounds share the render clock.

import { expect, spyOn, test } from "bun:test";
import { dirname, join, resolve } from "node:path";
import { readFileSync } from "node:fs";
import { tierOf } from "../../client/core/assets/tiers.ts";
import type { AppFrame } from "../../client/core/frame.ts";
import { ION_KEPT, ION_LINGER, ionOf, ionTold } from "../../client/core/ion.ts";
import { ION_CODE, IonPart, ionHeld } from "../../client/core/ion-load.ts";
import { reliefOf, showIon, type IonShown } from "../../client/core/ion-part.ts";
import { BEAM_SECONDS, RING_WIDE, RIPPLE_HIGH, RIPPLE_SECONDS, bulgeShare, coreShare, insideShare, ionDay, ringPulse, skyRadius, skyStrength, skyWidth, strandAngle } from "../../client/core/render/ion-light.ts";
import { ION_NONE, ION_WARNING, LATE_HOLD, OFF_FADE, ionLook, newIonLook } from "../../client/core/render/passes/ion.ts";
import { DETAIL, DETAIL_BEACON, DETAIL_FLOATS, DETAIL_POOL, DRAW_BLEND, DRAW_DETAILS, MAX_DETAILS, MAX_DRAWS, MIRAGE_AT, PASS_NEAR, type FramePacket } from "../../client/core/render/packet.ts";
import type { Scene } from "../../client/core/render/scene.ts";
import { beaconLight, poolOf } from "../../client/core/render/detailtext.ts";
import { DOWN, satEye } from "../../client/core/render/sat-eye.ts";
import { ClientSession } from "../../client/core/session.ts";
import { ION_OWNER, IonHearing } from "../../client/core/sound/ion.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { BURST_LOOKS } from "../../shared/content/kinds/weapons.ts";
import { SURFACE_GROUND, blastSeed } from "../../shared/net/rockets.ts";
import { cueKey } from "../../shared/sound/cues.ts";
import { OPERATOR } from "../../server/acts.ts";
import { CMD_ION, KEY_BYTES, RESULT_OK } from "../../shared/net/protocol.ts";
import { provingView, type ProvingView } from "../../tools/snap.ts";
import { fillFirst } from "../fixtures/full-packet.ts";
import { tellAnswer, tellOff, tellStrike, tellWarn } from "../fixtures/ion.ts";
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
  v.scene.hour = 23;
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
const value = (p: FramePacket, card: number, field: number): number => p.detailWords[card * DETAIL_FLOATS + field]!;
const kind = (p: FramePacket, card: number): number => value(p, card, DETAIL.misc) >>> 8 & 255;
const opacity = (p: FramePacket, card: number): number => ((value(p, card, DETAIL.misc) >>> 16) & 255) / 255;
const halfWidth = (p: FramePacket, card: number, field = DETAIL.across): number => {
  const i = card * DETAIL_FLOATS + field;
  return Math.hypot(p.details[i]!, p.details[i + 1]!, p.details[i + 2]!);
};
const y0 = (): number => view().hf.heightAt(X, Z);

test("a session keeps warnings, late strikes, cancellations and dish answers", () => {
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
  tellOff(s, 9, FROM + 38);
  expect(seen.strikes.at(-1)).toMatchObject({ id: 9, off: true, offAt: FROM + 38 });
  // A word about a strike never told is no strike.
  tellOff(s, 99);
  expect(seen.strikes.length).toBe(3);
  const serial = seen.serial;
  tellAnswer(s, 4, 2, FROM + 900, "the dish is cooling");
  expect([seen.answer, seen.serial]).toEqual([{ dish: 4, code: 2, ready: FROM + 900, why: "the dish is cooling" }, serial + 1]);
});

test("sessions fade a cancelled warning from the same server tick", () => {
  const early = session(), late = session(), off = FROM + 25;
  for (const s of [early, late]) tellWarn(s, 6, X, 0, Z, FROM, WARNING, R);
  early.renderClock = off + 1;
  late.renderClock = off + 9;
  tellOff(early, 6, off);
  tellOff(late, 6, off);
  expect(ionOf(early).strikes).toEqual(ionOf(late).strikes);
  expect(ionOf(late).strikes[0]!.offAt).toBe(off);
});

test("one session's newer strike tick cannot age strikes out of another's list", () => {
  const a = session(), b = session();
  tellStrike(a, 5, X, 0, Z, FROM, R);
  tellStrike(b, 8, X, 0, Z, FROM + ION_LINGER + 90, R);
  tellWarn(a, 6, X, 0, Z, FROM + 5, WARNING, R);
  expect(ionOf(a).strikes.map((k) => k.id)).toEqual([5, 6]);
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

test("the warm footprint holds its size while the halo closes and the wisps rise", () => {
  const v = ground(), s = session(), y = y0();
  tellWarn(s, 1, X, y, Z, FROM, WARNING, R);
  const p = frames(v, at(s, FROM));
  const pass = v.scene.ionPass!, n = pass.first;
  expect([pass.warnings, pass.draws, pass.cards.count, pass.mirages]).toEqual([1, 1, 28, 0]);
  expect(p.details[n * DETAIL_FLOATS + 1]! + p.details[n * DETAIL_FLOATS + DETAIL.along + 1]! + v.cam.y - y).toBeCloseTo(1500);
  const alpha = value(p, n, DETAIL.misc) >>> 16 & 255;
  const wisp = p.details[(n + 23) * DETAIL_FLOATS + 1]!;
  const pad = (n + 3) * DETAIL_FLOATS;
  expect([p.details[pad + DETAIL.across], kind(p, n + 3), kind(p, n + 5)]).toEqual([R, DETAIL_POOL, DETAIL_POOL]);
  expect(Math.hypot(p.details[(n + 5) * DETAIL_FLOATS]!, p.details[(n + 5) * DETAIL_FLOATS + 2]! - 60)).toBeCloseTo(R * RING_WIDE);
  frames(v, at(s, FROM + 0.15 * TICK_RATE));
  expect(p.details[(pass.first + 23) * DETAIL_FLOATS + 1]!).toBeGreaterThan(wisp);
  frames(v, at(s, FROM + WARNING));
  expect(value(p, pass.first, DETAIL.misc) >>> 16 & 255).toBeGreaterThan(alpha);
  expect(Math.hypot(p.details[(pass.first + 5) * DETAIL_FLOATS]!, p.details[(pass.first + 5) * DETAIL_FLOATS + 2]! - 60)).toBeCloseTo(R);
  expect(ringPulse(0, 12)).toBe(1);
  expect(ringPulse(1, 12)).toBeCloseTo((1 + Math.cos(2 * Math.PI * 12 * 1.35)) / 2);
  showIon(v.scene, null);
});

test("the beam twists down as light moves along its flickering core", () => {
  const v = ground(), s = session(), y = y0() + 18;
  tellStrike(s, 3, X, y, Z, FROM, R, true);
  const p = frames(v, at(s, FROM + 1.5)), pass = v.scene.ionPass!;
  const n = pass.first, pulse = (n + 6) * DETAIL_FLOATS;
  const pulseY = p.details[pulse + 1]!, phase = (Math.imul(3, 0x9e3779b1) >>> 0) / 4294967296 * Math.PI * 2;
  const core = value(p, n + 3, DETAIL.misc) >>> 16 & 255;
  expect(core / 255).toBeCloseTo(0.42 * coreShare(0.05, phase), 2);
  expect(p.details[n * DETAIL_FLOATS + 1]! - p.details[n * DETAIL_FLOATS + DETAIL.along + 1]!).toBeCloseTo(y - v.cam.y);
  for (const [layer, high] of [[0, 1500], [1, 645], [2, 150], [3, 1500]] as const) {
    const i = (n + layer) * DETAIL_FLOATS;
    expect(p.details[i + 1]! + p.details[i + DETAIL.along + 1]! + v.cam.y - y).toBeCloseTo(high);
  }
  const atHeight = (height: number): number => {
    let sum = 0;
    for (let i = n; i < n + 3; i++) {
      const half = p.details[i * DETAIL_FLOATS + DETAIL.along + 1]!;
      if (height > 2 * half) continue;
      const shape = [0, 0];
      beaconLight(0, height / half - 1, 120 / 255, shape);
      sum += shape[0]! * ((value(p, i, DETAIL.misc) >>> 16) & 255);
    }
    return sum;
  };
  expect(atHeight(20)).toBeGreaterThan(atHeight(400));
  expect(atHeight(400)).toBeGreaterThan(atHeight(1000));
  expect(atHeight(1000)).toBeGreaterThan(atHeight(1450));
  expect(atHeight(1500)).toBe(0);
  const h = 1 / 16, angle = strandAngle(h, 0.05, phase);
  const spread = (0.13 + 0.55 * Math.sin(Math.PI * h) ** 0.65) * R;
  const strand = (n + 9) * DETAIL_FLOATS;
  expect(p.details[strand]!).toBeCloseTo(spread * Math.cos(angle) / 2);
  expect(p.details[strand + 2]! - 60).toBeCloseTo(spread * Math.sin(angle) / 2);
  expect(pass.cards.count).toBe(43);
  frames(v, at(s, FROM + 1.65));
  expect(p.details[(pass.first + 6) * DETAIL_FLOATS + 1]!).toBeLessThan(pulseY);
  expect(value(p, pass.first + 3, DETAIL.misc) >>> 16 & 255).not.toBe(core);
  expect(strandAngle(0.5, 0.20, phase)).toBeGreaterThan(strandAngle(0.5, 0.05, phase));
  frames(v, at(s, FROM + TICK_RATE * BEAM_SECONDS));
  expect(pass.strikes).toBe(0);
  showIon(v.scene, null);
});

test("the daylight warning softens the closing band and fades across the target", () => {
  const v = ground("high", 30), s = session();
  const x = 278, z = 268, y = v.hf.heightAt(x, z);
  [v.cam.x, v.cam.y, v.cam.z] = [x, y + 1.7, z - 30];
  tellWarn(s, 5, x, y, z, FROM, WARNING, R);
  showIon(v.scene, at(s, FROM + WARNING / 2));
  const band = (hour: number) => {
    v.scene.hour = hour;
    const p = v.scene.build(v.cam, v.remote), pass = v.scene.ionPass!, first = pass.first;
    const pad = first + 3, rim = first + 5;
    expect([kind(p, pad), kind(p, rim)]).toEqual([DETAIL_POOL, DETAIL_POOL]);
    const shape = [0, 0, 0];
    const falloff = (u: number, card: number): number => {
      poolOf(u, 0, shape);
      return opacity(p, card) * shape[0]!;
    };
    const inner = first + pass.cards.count - 1;
    const hasInner = kind(p, inner) === DETAIL_POOL;
    const i = rim * DETAIL_FLOATS, dx = p.details[i]!, dz = p.details[i + 2]! - (z - v.cam.z), r = Math.hypot(dx, dz);
    const radial = Math.abs((dx * p.details[i + DETAIL.across]! + dz * p.details[i + DETAIL.across + 2]!) / r);
    return {
      width: halfWidth(p, rim), peak: opacity(p, rim), radial,
      innerWidth: hasInner ? halfWidth(p, inner) : 0,
      band: [-1, -0.5, 0, 0.5, 1].map(u => falloff(u, rim)),
      pad: [0, 0.5, 0.8, 1].map(u => {
        const outer = falloff(u * R / halfWidth(p, pad), pad);
        return outer + (1 - outer) * (hasInner ? falloff(u * R / halfWidth(p, inner), inner) : 0);
      }),
    };
  };
  const night = band(23), noon = band(12);
  expect(noon.width).toBeGreaterThan(1.3 * night.width);
  expect(noon.peak).toBeLessThan(0.75 * night.peak);
  expect(noon.radial).toBeGreaterThan(0.33 * R * (1 + RING_WIDE) / 2);
  expect(noon.band).toEqual([0, noon.peak / 4, noon.peak, noon.peak / 4, 0]);
  expect(night.innerWidth).toBe(0);
  expect(noon.innerWidth).toBeCloseTo(0.62 * R);
  expect(noon.pad[1]).toBeLessThan(noon.pad[0]! * 0.22);
  expect(noon.pad[1]).toBeGreaterThan(noon.pad[2]!);
  expect(noon.pad[2]).toBeGreaterThanOrEqual(noon.pad[3]!);
  expect(noon.pad[3]).toBeLessThan(noon.pad[0]! / 20);

  v.cam.z = z - 300;
  v.cam.pitch = 0;
  // Segment five crosses the back of the circle, where the flat ground appears edge-on.
  const p = v.scene.build(v.cam, v.remote), rim = (v.scene.ionPass!.first + 10) * DETAIL_FLOATS;
  const projected = (across: number, along: number) => {
    const axis = (k: number) => p.details[rim + k]! + across * p.details[rim + DETAIL.across + k]! + along * p.details[rim + DETAIL.along + k]!;
    const uv = [0, 0, 0];
    expect(v.cam.project(v.cam.x + axis(0), v.cam.y + axis(1), v.cam.z + axis(2), uv)).toBe(true);
    return [uv[0]! * 320, uv[1]! * 200] as const;
  };
  const [cx, cy] = projected(0, 0), [tx, ty] = projected(0, 1);
  for (const edge of [-1, 1]) {
    const [ex, ey] = projected(edge, 0);
    const pixels = Math.abs((tx - cx) * (ey - cy) - (ty - cy) * (ex - cx)) / Math.hypot(tx - cx, ty - cy);
    expect(pixels).toBeGreaterThan(1);
  }
  showIon(v.scene, null);
});

test("the beam eases through dawn and dusk at the same light", () => {
  const v = ground("high", 300), s = session();
  tellStrike(s, 7, X, y0(), Z, FROM, R);
  showIon(v.scene, at(s, FROM + 0.23 * TICK_RATE));
  const beam = (hour: number) => {
    v.scene.hour = hour;
    const p = v.scene.build(v.cam, v.remote), pass = v.scene.ionPass!;
    return { day: ionDay(p.light), width: halfWidth(p, pass.first), cap: pass.impact.count ? opacity(p, pass.first + pass.cards.count) : 0 };
  };
  const night = beam(23), noon = beam(12), dawn = beam(6.5), dusk = beam(17.5);
  expect([night.day, night.cap, noon.day]).toEqual([0, 0, 1]);
  expect(dawn.day).toBeGreaterThan(0);
  expect(dawn.day).toBeLessThan(1);
  expect(dawn.width).toBeGreaterThan(night.width);
  expect(dawn.width).toBeLessThan(noon.width);
  expect(dawn.cap).toBeCloseTo(noon.cap * dawn.day, 2);
  expect(dusk.width).toBeCloseTo(dawn.width);
  expect(dusk.cap).toBe(dawn.cap);
  expect(Math.abs(beam(6.501).width - dawn.width)).toBeLessThan(0.01 * (noon.width - night.width));
  expect(ionDay(0.451)).toBeLessThan(0.001);
  expect(ionDay(0.949)).toBeGreaterThan(0.999);
  showIon(v.scene, null);
});

test("daylight widens the beam at 300 metres and separates the close strands", () => {
  const v = ground("high", 300), s = session();
  tellStrike(s, 7, X, y0(), Z, FROM, R);
  showIon(v.scene, at(s, FROM + 6));
  const beam = (hour: number) => {
    v.scene.hour = hour;
    const p = v.scene.build(v.cam, v.remote), n = v.scene.ionPass!.first;
    return {
      sheath: halfWidth(p, n), core: halfWidth(p, n + 3), coreLight: opacity(p, n + 3),
      strand: halfWidth(p, n + 9), strandLight: opacity(p, n + 9),
      spread: Math.hypot(p.details[(n + 9) * DETAIL_FLOATS]!, p.details[(n + 9) * DETAIL_FLOATS + 2]! - (Z - v.cam.z)),
    };
  };
  const nightFar = beam(23), dayFar = beam(12);
  expect(dayFar.sheath).toBeGreaterThan(1.4 * nightFar.sheath);
  expect(dayFar.core).toBeGreaterThan(1.2 * nightFar.core);
  expect(dayFar.coreLight).toBeGreaterThan(nightFar.coreLight);
  ground("high", 30);
  const nightNear = beam(23), dayNear = beam(12);
  expect(dayNear.strand).toBeGreaterThan(1.3 * nightNear.strand);
  expect(dayNear.strandLight).toBeGreaterThanOrEqual(nightNear.strandLight);
  expect(dayNear.spread).toBeGreaterThanOrEqual(nightNear.spread);
  showIon(v.scene, null);
});

test("the daylight impact light draws over the energy blast's dust at 0.23 s", () => {
  const v = provingView(320, 200), s = session(), y = v.hf.heightAt(X, Z);
  v.scene.assets.tier = tierOf("high");
  v.scene.hour = 12;
  v.scene.viewHeight = 200;
  [v.cam.x, v.cam.y, v.cam.z, v.cam.yaw, v.cam.pitch] = [X, y + 1.7, Z - 30, 0, 0.12];
  tellStrike(s, 7, X, y, Z, FROM, R);
  const shown = at(s, FROM);
  showIon(v.scene, shown);
  v.scene.now = 1000;
  v.scene.build(v.cam, v.remote);
  v.scene.blasts.burst(BURST_LOOKS.indexOf("energy"), X, y, Z, 0, 1, 0, R, SURFACE_GROUND, 0, blastSeed(7, X, y, Z), v.scene.now);
  v.scene.now += 230;
  shown.tick += 0.23 * TICK_RATE;
  const p = v.scene.build(v.cam, v.remote), pass = v.scene.ionPass!;
  const dust = v.scene.details.effectOf("core:details/blast_dust"), pool = v.scene.details.pool;
  const dustCells = new Set<number>();
  for (let k = 0; k < pool.count; k++) if (pool.effect[k] === dust) dustCells.add(pool.cell[k]!);
  expect(dustCells.size).toBeGreaterThan(0);
  const cap = pass.first + pass.cards.count;
  let capDraw = -1, dustDraw = -1;
  for (let d = 0; d < p.drawCount; d++) {
    const flags = DRAW_DETAILS | DRAW_BLEND;
    if ((p.drawFlags[d]! & flags) !== flags || p.drawPass[d] !== PASS_NEAR) continue;
    const first = p.drawFirst[d]!, end = first + p.drawInstances[d]!;
    if (first === cap) capDraw = d;
    for (let k = first; k < Math.min(end, p.burstFirst); k++) {
      if (dustCells.has(value(p, k, DETAIL.misc) & 255)) dustDraw = d;
    }
  }
  expect(pass.impact.count).toBe(1);
  expect(opacity(p, cap)).toBeGreaterThan(0.1);
  expect(dustDraw).toBeGreaterThanOrEqual(0);
  expect(capDraw).toBeGreaterThan(dustDraw);
  shown.tick = FROM + BEAM_SECONDS * TICK_RATE;
  v.scene.now = 1600;
  v.scene.build(v.cam, v.remote);
  expect(pass.impact.count).toBe(0);
});

test("the impact swells twice on a shield while a wave crosses the high sky", () => {
  const v = ground("high", 300), s = session(), y = y0() + 18;
  v.cam.pitch = Math.PI / 9;
  tellStrike(s, 3, X, y, Z, FROM, R, true);
  expect(bulgeShare(0.15)).toBeGreaterThan(bulgeShare(0.45));
  expect(bulgeShare(0.30)).toBeCloseTo(bulgeShare(0));
  expect(bulgeShare(0.45)).toBeGreaterThan(3 * bulgeShare(0.30));
  const p = frames(v, at(s, FROM + 6)), pass = v.scene.ionPass!;
  expect([pass.strikes, pass.ripples, pass.mirages, p.mirageCount]).toEqual([1, 1, 2, 2]);
  expect(p.frame[MIRAGE_AT]).toBe(3);
  const bulge = (pass.first + 69) * DETAIL_FLOATS;
  expect(p.details[bulge + 1]! + v.cam.y).toBeCloseTo(y + 0.65 * R * bulgeShare(0.2));
  const crest = (pass.first + 71) * DETAIL_FLOATS;
  const d = Math.hypot(p.details[crest]!, p.details[crest + 2]! - 300);
  expect(p.details[crest + 1]! + v.cam.y - y).toBeCloseTo(RIPPLE_HIGH);
  expect(Math.abs(d - skyRadius(0.2, 0))).toBeLessThan(0.33 * skyWidth(skyRadius(0.2, 0)));
  expect([p.details[crest + DETAIL.along + 1], p.details[crest + DETAIL.across + 1]]).toEqual([0, 0]);
  const air = [p.mirageFirst, p.mirageFirst + 1].map(i => p.details[i * DETAIL_FLOATS + 1]! + v.cam.y - y);
  expect(Math.max(...air)).toBeCloseTo(RIPPLE_HIGH);
  showIon(v.scene, null);
});

test("three fading crests travel past the beam and bend the distant sky", () => {
  const v = ground("high", 1000), s = session(), y = y0();
  v.cam.pitch = 0.26;
  tellStrike(s, 5, X, y, Z, FROM, R);
  expect(skyRadius(0, 0)).toBe(2);
  expect(skyRadius(0.25, 1)).toBe(0);
  expect(skyRadius(0.52, 2)).toBe(2);
  expect(skyRadius(2, 0)).toBe(454);
  expect(skyWidth(454)).toBeCloseTo(33.878);
  expect(skyStrength(0.60, 0)).toBeGreaterThan(skyStrength(1.5, 0));
  expect(skyStrength(1.50, 0)).toBeGreaterThan(skyStrength(2.2, 0));
  expect(skyStrength(RIPPLE_SECONDS, 0)).toBe(0);
  const p = frames(v, at(s, FROM + TICK_RATE * BEAM_SECONDS)), pass = v.scene.ionPass!;
  expect([pass.strikes, pass.ripples, pass.cards.count, pass.mirages]).toEqual([0, 1, 72, 3]);
  expect([p.mirageCount, p.frame[MIRAGE_AT], p.farHalf]).toEqual([3, 2, false]);
  const radii = [];
  for (let wave = 0; wave < 3; wave++) {
    const o = (pass.first + 24 * wave) * DETAIL_FLOATS;
    radii.push(Math.hypot(p.details[o]!, p.details[o + 2]! - 1000));
    expect(p.details[o + 1]! + v.cam.y - y).toBeCloseTo(280);
  }
  expect(radii).toEqual(radii.toSorted((a,b) => b - a));
  frames(v, at(s, FROM + 1.5 * TICK_RATE));
  expect(pass.ripples).toBe(1);
  expect(Math.hypot(p.details[pass.first * DETAIL_FLOATS]!, p.details[pass.first * DETAIL_FLOATS + 2]! - 1000)).toBeGreaterThan(radii[0]! + 120);
  frames(v, at(s, FROM + RIPPLE_SECONDS * TICK_RATE));
  expect([pass.strikes, pass.ripples, pass.cards.count, pass.mirages]).toEqual([0, 0, 0, 0]);
  showIon(v.scene, null);
});

test("the ripple crosses the upper view 300 metres from the strike", () => {
  const v = ground("high", 300), s = session(), y = y0();
  v.cam.pitch = 0;
  tellStrike(s, 4, X, y, Z, FROM, R);
  const p = frames(v, at(s, FROM + TICK_RATE)), pass = v.scene.ionPass!;
  const heights = [];
  for (let i = pass.first; i < pass.first + pass.cards.count; i++) {
    const o = i * DETAIL_FLOATS;
    heights.push(p.details[o + 1]! / (p.details[o + 2]! * Math.tan(v.cam.fovY / 2)));
  }
  expect(heights.some(h => h > 0.55 && h < 1)).toBe(true);
  expect(pass.strikes).toBe(0);
  expect(pass.mirages).toBeGreaterThan(0);
  showIon(v.scene, null);
});

test("two sessions give identical cards at the same light and tick", () => {
  const v = ground("high"), early = session(), late = session(), y = y0();
  tellWarn(early, 7, X, y, Z, FROM - WARNING, WARNING, R);
  const same = (s: ClientSession, tick: number): number[] => {
    showIon(v.scene, at(s, tick));
    const p = v.scene.build(v.cam, v.remote), pass = v.scene.ionPass!;
    return [...p.detailWords.slice(pass.first * DETAIL_FLOATS, (pass.first + pass.cards.count + pass.impact.count) * DETAIL_FLOATS),
      ...p.detailWords.slice(p.mirageFirst * DETAIL_FLOATS, (p.mirageFirst + p.mirageCount) * DETAIL_FLOATS)];
  };
  tellWarn(late, 7, X, y, Z, FROM - WARNING, WARNING, R);
  expect(same(late, FROM - 30)).toEqual(same(early, FROM - 30));
  v.scene.hour = 12;
  expect(same(late, FROM - 30)).toEqual(same(early, FROM - 30));
  tellStrike(early, 7, X, y + 8, Z, FROM, R, true);
  const arrived = session();
  tellStrike(arrived, 7, X, y + 8, Z, FROM, R, true);
  expect(same(arrived, FROM + 4.5)).toEqual(same(early, FROM + 4.5));
  v.scene.hour = 23;
  const strike = same(early, FROM + 4.5);
  expect(same(arrived, FROM + 4.5)).toEqual(strike);
  expect(same(arrived, FROM + 5)).not.toEqual(strike);
  const other = session();
  tellStrike(other, 8, X, y + 8, Z, FROM, R, true);
  expect(same(other, FROM + 4.5)).not.toEqual(strike);
  showIon(v.scene, null);
});

test("six visible warnings break distance ties the same way in both sessions", () => {
  const v = ground("lowpoly"), a = session(), b = session(), y = y0();
  const ids = [2, 6, 5, 4, 9, 3, 7];
  for (const id of ids) tellWarn(a, id, X, y, Z, FROM, WARNING, R);
  for (const id of ids.reverse()) tellWarn(b, id, X, y, Z, FROM, WARNING, R);
  const cards = (s: ClientSession): Uint32Array => {
    const p = frames(v, at(s, FROM + 25)), pass = v.scene.ionPass!;
    expect([pass.warnings, pass.cards.count]).toEqual([6, 120]);
    return p.detailWords.slice(pass.first * DETAIL_FLOATS, (pass.first + pass.cards.count) * DETAIL_FLOATS);
  };
  expect(cards(a)).toEqual(cards(b));
  showIon(v.scene, null);
});

test("six closer afterglows leave room for a live warning", () => {
  const v = ground("medium", 800), s = session(), y = y0();
  v.cam.pitch = 0.35;
  for (let i = 0; i < 6; i++) tellStrike(s, 30 + i, X + i, y, Z - 70, FROM, R);
  tellWarn(s, 40, X, y, Z, FROM, WARNING, R);
  frames(v, at(s, FROM + TICK_RATE));
  const pass = v.scene.ionPass!;
  expect([pass.warnings, pass.ripples]).toEqual([1, 5]);
  expect(kind(v.scene.packet, pass.first)).toBe(DETAIL_BEACON);
  showIon(v.scene, null);
});

test("a full packet still reserves the warning's cards and draw", () => {
  const v = ground(), s = session(), y = y0();
  tellWarn(s, 1, X, y, Z, FROM, WARNING, R);
  tellStrike(s, 2, X + 20, y, Z, FROM, R);
  const stop = fillFirst(v.scene);
  const fill = spyOn(v.scene.details, "frame").mockImplementation((p, _c, _r, _d, _s, _v, _h, _t, _n, _w, reserve) => {
    p.detailCount = MAX_DETAILS - reserve!;
    return p.detailCount;
  });
  try {
    const p = frames(v, at(s, FROM + 6)), pass = v.scene.ionPass!;
    expect([pass.warnings, pass.strikes, pass.cards.count]).toEqual([1, 1, 28 + 43]);
    expect(pass.first).toBeGreaterThan(MAX_DETAILS - 300);
    expect(p.detailCount).toBeLessThanOrEqual(MAX_DETAILS);
    expect(p.dropped).toBeGreaterThan(0);
    expect(p.drawCount).toBeGreaterThanOrEqual(MAX_DRAWS - 2);
    const draw = [...p.drawFirst.slice(0, p.drawCount)].findIndex((first, d) => first === pass.first && p.drawInstances[d] === pass.cards.count && (p.drawFlags[d]! & DRAW_DETAILS) !== 0);
    expect(draw).toBeGreaterThanOrEqual(0);
    expect(kind(p, pass.first)).toBe(DETAIL_BEACON);
  } finally {
    fill.mockRestore();
    stop();
    showIon(v.scene, null);
  }
});

test("standing in the warning thins the shaft and keeps its foot visible", () => {
  const v = ground(), s = session();
  tellWarn(s, 1, X, y0(), Z, FROM, WARNING, R);
  const p = frames(v, at(s, FROM + WARNING)), pass = v.scene.ionPass!;
  const alpha = value(p, pass.first, DETAIL.misc) >>> 16 & 255;
  ground("medium", 2);
  frames(v, at(s, FROM + WARNING));
  const wide = Math.abs(p.details[pass.first * DETAIL_FLOATS + DETAIL.across]!);
  expect(wide).toBeLessThan(1);
  expect((value(p, pass.first, DETAIL.misc) >>> 16 & 255) / alpha).toBeCloseTo(insideShare(2, R), 2);
  expect(value(p, pass.first + 4, DETAIL.misc) >>> 16 & 255).toBeGreaterThan(100);
  showIon(v.scene, null);
});

test("a warning holds through a late strike and fades if it never lands", () => {
  const s = session(), look = newIonLook();
  tellWarn(s, 3, X, y0(), Z, FROM, WARNING, R);
  const k = ionOf(s).strikes[0]!, hold = FROM + WARNING + LATE_HOLD * TICK_RATE;
  expect(ionLook(k, FROM - 1, look)).toBe(ION_NONE);
  expect(ionLook(k, hold, look)).toBe(ION_WARNING);
  expect(look.left).toBe(1);
  ionLook(k, hold + 0.25 * TICK_RATE, look);
  expect(look.left).toBeCloseTo(0.5);
  expect(ionLook(k, hold + 0.5 * TICK_RATE, look)).toBe(ION_NONE);
  tellOff(s, 3, FROM + 50);
  ionLook(k, FROM + 50 + 0.5 * OFF_FADE * TICK_RATE, look);
  expect(look.left).toBeCloseTo(0.5);
  expect(ionLook(k, FROM + 50 + OFF_FADE * TICK_RATE, look)).toBe(ION_NONE);
});

test("the warning follows slopes and stays on the roof where a strike will land", () => {
  const v = ground(), s = session(), x = 232, z = 296, y = v.hf.heightAt(x, z);
  tellWarn(s, 1, x, y, z, FROM, WARNING, R);
  const p = frames(v, at(s, FROM + WARNING)), pass = v.scene.ionPass!;
  const card = (pass.first + 5) * DETAIL_FLOATS;
  const h = v.hf.heightAt(p.details[card]! + v.cam.x, p.details[card + 2]! + v.cam.z);
  expect(p.details[card + 1]! + v.cam.y).toBeCloseTo(h + 0.35, 3);
  v.scene.hour = 12;
  frames(v, at(s, FROM + WARNING), 1);
  const rim = (pass.first + 5) * DETAIL_FLOATS, tx = p.details[rim + DETAIL.along]!, tz = p.details[rim + DETAIL.along + 2]!;
  const sample = (side: number) => Math.max(y - 8, Math.min(y + 8, v.hf.heightAt(
    v.cam.x + p.details[rim]! + side * tx, v.cam.z + p.details[rim + 2]! + side * tz)));
  const slope = (sample(1) - sample(-1)) / 2;
  expect(Math.abs(slope)).toBeGreaterThan(0.1);
  expect(p.details[rim + DETAIL.along + 1]).toBeCloseTo(slope, 3);
  v.scene.hour = 23;
  tellWarn(s, 1, x, y + 20, z, FROM, WARNING, R);
  frames(v, at(s, FROM + WARNING));
  expect(p.details[(pass.first + 5) * DETAIL_FLOATS + 1]! + v.cam.y).toBeCloseTo(y + 20.35, 3);
  showIon(v.scene, null);
});

test("the relief round a strike spans the ground under its widest ring", () => {
  const hf = view().hf, [x, z] = [232, 296], y = hf.heightAt(x, z);
  const relief = reliefOf(hf, { id: 1, x, y, z, from: 0, warning: 1, radius: R, struck: -1, shield: false, off: false, offAt: 0 });
  const wide = R * RING_WIDE;
  for (const [dx, dz] of [[wide, 0], [-wide, 0], [0, wide], [0, -wide]] as const) {
    const h = hf.heightAt(x + dx, z + dz) - y;
    expect(relief.low).toBeLessThanOrEqual(Math.max(-8, h) + 1e-6);
    expect(relief.high).toBeGreaterThanOrEqual(Math.min(8, h) - 1e-6);
  }
  expect(relief.disc).toBeLessThanOrEqual(relief.high);
});

test("the sky eye directly above sees a glowing footprint and outgoing sky rings", () => {
  const v = ground(), s = session(), cam = v.cam, y = y0(), eye = satEye(200, 320 / 200);
  v.scene.eye = true;
  [cam.x, cam.y, cam.z, cam.yaw, cam.pitch, cam.fovY, cam.zoom] = [X, y + eye.height, Z, 0, DOWN, eye.fovY, eye.zoom];
  tellWarn(s, 1, X, y, Z, FROM, WARNING, R);
  const p = frames(v, at(s, FROM + 10)), pass = v.scene.ionPass!;
  const pad = (pass.first + 3) * DETAIL_FLOATS;
  expect([p.details[pad + DETAIL.across], p.details[pad + DETAIL.along + 2]]).toEqual([R, R]);
  tellStrike(s, 1, X, y, Z, FROM + WARNING, R);
  frames(v, at(s, FROM + WARNING + 6));
  const sky = (pass.first + 43) * DETAIL_FLOATS;
  expect(p.details[sky + 1]).toBeCloseTo(RIPPLE_HIGH - eye.height);
  expect(Math.hypot(p.details[sky + DETAIL.across]!, p.details[sky + DETAIL.across + 2]!)).toBeGreaterThan(2);
  expect(Math.hypot(p.details[sky + DETAIL.along]!, p.details[sky + DETAIL.along + 2]!)).toBeGreaterThan(2);
  const shaft = pass.first * DETAIL_FLOATS;
  expect(p.details[shaft + 1]! + p.details[shaft + DETAIL.along + 1]!).toBeLessThan(-0.8 * eye.height);
  expect(pass.cards.count).toBe(61);
  frames(v, at(s, FROM + WARNING + 2 * TICK_RATE));
  expect([pass.ripples, pass.cards.count, pass.mirages]).toEqual([0, 0, 0]);
  showIon(v.scene, null);
});

test("the stand-in requests ion code on the first warning", () => {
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

test("a caller sees its server's warning and eventual strike", () => {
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
  expect([app.ion.late !== null, app.scene!.ionPass!.warnings, app.scene!.ionPass!.draws]).toEqual([true, 1, 1]);
  expect(until(h, () => (app.scene!.ionPass?.strikes ?? 0) > 0, 4)).toBe(true);
  expect(ionOf(ada).strikes[0]!.struck).toBeGreaterThan(0);
});

test("the first frame loads only the ion stand-in", () => {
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
  expect(["ion.ts", "ion-part.ts", "ion-late.ts", "render/passes/ion.ts", "render/ion-light.ts", "sound/ion.ts"].filter((f) => seen.has(rel(f)))).toEqual([]);
  expect(seen.has(join(root, "shared/net/ion.ts"))).toBe(false);
});

test("the hum rises and fades and the crack arrives at the speed of sound", () => {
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
