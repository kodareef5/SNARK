// Every tier draws the same target from the ground and the sky under a full frame.
import { expect, test } from "bun:test";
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
    for (const tier of TIERS) for (const above of [false, true]) {
      v.scene.assets.tier = tier;
      v.scene.eye = above;
      [cam.x, cam.z, cam.yaw, cam.pitch, cam.fovY, cam.zoom] = above
        ? [X, Z, 0, DOWN, eye.fovY, eye.zoom] : [X, Z - 80, 0, 0.15, 1.2217, 1];
      cam.y = y + (above ? eye.height : 1.7);
      const p = v.scene.build(cam, v.remote);
      const [warn, beam, sides] = counts[tier.name] as [number, number, number];
      const strike = beam + (above ? sides : 0);
      expect(p.dropped, tier.name).toBeGreaterThan(0);
      expect([pass.warnings, pass.strikes, pass.cards.count], tier.name).toEqual([1, 1, warn + strike]);
      expect(p.detailWords[pass.first * DETAIL_FLOATS + DETAIL.misc]! >>> 8 & 255).toBe(DETAIL_BEACON);
      const copies = [...p.drawInstances.slice(0, p.drawCount)].filter((n, d) => p.drawFirst[d] === pass.first && n === warn + strike && (p.drawFlags[d]! & DRAW_DETAILS) !== 0);
      expect(copies.length, tier.name).toBe(pass.draws);
      expect(pass.mirages, tier.name).toBe(tier.post?.mirage ? (above ? 9 : 1) : 0);
    }
  } finally {
    stop();
    showIon(v.scene, null);
  }
});
