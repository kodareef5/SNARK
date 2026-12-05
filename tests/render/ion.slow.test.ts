// Every tier draws the same target from the ground and the sky under a full frame.
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { TIERS } from "../../client/core/assets/tiers.ts";
import { ionOf } from "../../client/core/ion.ts";
import { showIon } from "../../client/core/ion-part.ts";
import { DETAIL, DETAIL_BEACON, DETAIL_FLOATS, DRAW_DETAILS } from "../../client/core/render/packet.ts";
import { DOWN, satEye } from "../../client/core/render/sat-eye.ts";
import { ClientSession } from "../../client/core/session.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { KEY_BYTES } from "../../shared/net/protocol.ts";
import { provingView } from "../../tools/snap.ts";
import { fillFirst } from "../fixtures/full-packet.ts";
import { tellStrike, tellWarn } from "../fixtures/ion.ts";

const X = 256, Z = 300, R = 12, FROM = 3000, WARNING = 12 * TICK_RATE;
const counts = { lowpoly: [20, 35, 16], medium: [28, 43, 18], high: [36, 71, 24], ultra: [41, 83, 28] };

test("each tier holds the warning and strike through a full ground or sky frame", () => {
  const v = provingView(320, 200), cam = v.cam, y = v.hf.heightAt(X, Z), eye = satEye(200, 320 / 200);
  v.scene.viewHeight = 200;
  const s = new ClientSession({ open: false, send: () => {}, close: () => {}, onMessage: null, onClose: null }, { name: "ion", key: new Uint8Array(KEY_BYTES), registry: v.reg, resolveMap: () => null });
  tellWarn(s, 1, X, y, Z, FROM, WARNING, R);
  tellStrike(s, 2, X + 20, y, Z + 12, FROM, R);
  showIon(v.scene, { strikes: ionOf(s).strikes, tick: FROM + 6 });
  const pass = v.scene.ionPass!, stop = fillFirst(v.scene);
  try {
    for (const tier of TIERS) for (const above of [false, true]) for (const hour of [12, 23]) {
      v.scene.assets.tier = tier;
      v.scene.hour = hour;
      v.scene.eye = above;
      [cam.x, cam.z, cam.yaw, cam.pitch, cam.fovY, cam.zoom] = above
        ? [X, Z, 0, DOWN, eye.fovY, eye.zoom] : [X, Z - 80, 0, 0.15, 1.2217, 1];
      cam.y = y + (above ? eye.height : 1.7);
      const p = v.scene.build(cam, v.remote);
      const [warn, beam, sides] = counts[tier.name] as [number, number, number];
      const baseCount = warn + (hour === 12 ? 1 : 0) + beam + (above ? sides : 0);
      expect(p.dropped, tier.name).toBeGreaterThan(0);
      expect([pass.warnings, pass.strikes, pass.cards.count], tier.name).toEqual([1, 1, baseCount]);
      expect(p.detailWords[pass.first * DETAIL_FLOATS + DETAIL.misc]! >>> 8 & 255).toBe(DETAIL_BEACON);
      const copies = (first: number, count: number) => [...p.drawInstances.slice(0, p.drawCount)].filter((n, d) => p.drawFirst[d] === first && n === count && (p.drawFlags[d]! & DRAW_DETAILS) !== 0).length;
      const base = copies(pass.first, baseCount);
      expect(base, tier.name).toBeGreaterThan(0);
      expect(pass.impact.count, tier.name).toBe(hour === 12 ? 1 : 0);
      const impact = pass.impact.count ? copies(pass.first + pass.cards.count, pass.impact.count) : 0;
      if (pass.impact.count) expect(impact, tier.name).toBeGreaterThan(0);
      expect(base + impact, tier.name).toBe(pass.draws);
      expect(pass.mirages, tier.name).toBe(tier.post?.mirage ? (above ? 9 : 1) : 0);
    }
  } finally {
    stop();
    showIon(v.scene, null);
  }
});

test("night keeps the warning, impact and sky cards on every tier", () => {
  const v = provingView(320, 200), cam = v.cam, y = v.hf.heightAt(X, Z);
  v.scene.hour = 23;
  v.scene.viewHeight = 200;
  const s = new ClientSession({ open: false, send: () => {}, close: () => {}, onMessage: null, onClose: null }, { name: "ion", key: new Uint8Array(KEY_BYTES), registry: v.reg, resolveMap: () => null });
  tellWarn(s, 7, X, y, Z, FROM, WARNING, R);
  tellStrike(s, 7, X, y, Z, FROM + WARNING, R);
  const shown = { strikes: ionOf(s).strikes, tick: FROM };
  showIon(v.scene, shown);
  // These hashes cover the old warning, close impact and distant sky, including their mirage cards.
  const night = {
    lowpoly: ["7dd2f36b199aad75", "128f8573c835b350", "8140ae1be218cc23"],
    medium: ["a3926ba4cc705fc1", "c61e86863ca35161", "926fc96ccf709d03"],
    high: ["e67094e3d48b0cd5", "6aaf9dd8b209bbce", "becdd7ccdeff7a36"],
    ultra: ["9a9e908eb8d896e4", "228fe2aeeb3f894c", "d28a02e90bdaffc6"],
  };
  for (const tier of TIERS) {
    v.scene.assets.tier = tier;
    const hashes = [];
    for (const [distance, offsets] of [[30, [-12, -6, -0.5]], [30, [0.05, 0.23, 0.50]], [300, [0.23, 0.60, 1.50]]] as const) {
      [cam.x, cam.y, cam.z, cam.yaw, cam.pitch, cam.fovY, cam.zoom] = [X, y + 1.7, Z - distance, 0, distance === 30 ? 0.12 : 0.48, 1.2217, 1];
      const hash = createHash("sha256");
      for (const offset of offsets) {
        shown.tick = FROM + WARNING + offset * TICK_RATE;
        const p = v.scene.build(cam, v.remote), pass = v.scene.ionPass!;
        expect(pass.impact.count).toBe(0);
        const words = (first: number, count: number) => p.detailWords.subarray(first * DETAIL_FLOATS, (first + count) * DETAIL_FLOATS);
        hash.update(words(pass.first, pass.cards.count));
        hash.update(words(p.mirageFirst, p.mirageCount));
      }
      hashes.push(hash.digest("hex").slice(0, 16));
    }
    expect(hashes, tier.name).toEqual(night[tier.name]);
  }
});

test("the daytime sky front widens and brightens on every tier", () => {
  const v = provingView(320, 200), cam = v.cam, y = v.hf.heightAt(X, Z);
  [cam.x, cam.y, cam.z, cam.yaw, cam.pitch, cam.fovY, cam.zoom] = [X, y + 1.7, Z - 1000, 0, 0.26, 1.2217, 1];
  v.scene.viewHeight = 200;
  const s = new ClientSession({ open: false, send: () => {}, close: () => {}, onMessage: null, onClose: null }, { name: "ion", key: new Uint8Array(KEY_BYTES), registry: v.reg, resolveMap: () => null });
  tellStrike(s, 7, X, y, Z, FROM, R);
  showIon(v.scene, { strikes: ionOf(s).strikes, tick: FROM + TICK_RATE });
  const front = (hour: number) => {
    v.scene.hour = hour;
    const p = v.scene.build(cam, v.remote), pass = v.scene.ionPass!;
    expect([pass.strikes, pass.ripples]).toEqual([0, 1]);
    const first = pass.first * DETAIL_FLOATS;
    let alphaSum = 0;
    for (let k = 0; k < pass.cards.count; k++) alphaSum += (p.detailWords[first + k * DETAIL_FLOATS + DETAIL.misc]! >>> 16) & 255;
    return {
      width: Math.hypot(p.details[first + DETAIL.along]!, p.details[first + DETAIL.along + 2]!),
      alpha: (p.detailWords[first + DETAIL.misc]! >>> 16) & 255,
      alphaSum,
      mirages: pass.mirages,
    };
  };
  const widths = [];
  for (const tier of TIERS) {
    v.scene.assets.tier = tier;
    const night = front(23), noon = front(12);
    widths.push(noon.width / night.width);
    expect(noon.width, tier.name).toBeGreaterThan(1.05 * night.width);
    expect(noon.alpha, tier.name).toBeGreaterThan(night.alpha);
    expect(noon.alphaSum, tier.name).toBeGreaterThan(night.alphaSum);
    if (tier.post?.mirage) expect(noon.mirages).toBeGreaterThan(0);
    else expect(noon.mirages).toBe(0);
  }
  expect(Math.min(...widths.slice(0, 2))).toBeGreaterThan(Math.max(...widths.slice(2)));
});
