// Ion strikes on every tier (client/core/render/passes/ion.ts): a warning's three draws and a strike's three, from the
// ground, from the uplink's eye, and under a frame full to its last draw. Medium and low poly are in ion.test.ts.

import { expect, test } from "bun:test";
import { TIERS } from "../../client/core/assets/tiers.ts";
import { ionOf } from "../../client/core/ion.ts";
import { showIon, type IonShown } from "../../client/core/ion-part.ts";
import type { FramePacket } from "../../client/core/render/packet.ts";
import { DOWN, satEye } from "../../client/core/render/sat-eye.ts";
import { ClientSession } from "../../client/core/session.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { KEY_BYTES } from "../../shared/net/protocol.ts";
import { provingView } from "../../tools/snap.ts";
import { fillFirst } from "../fixtures/full-packet.ts";
import { ionDraws, tellStrike, tellWarn } from "../fixtures/ion.ts";

const [X, Z, R] = [256, 300, 12];
const FROM = 3000, WARNING = 12 * TICK_RATE;

test("on every tier a warning is three draws and a strike three, from the ground, from the eye and in a full frame", () => {
  const v = provingView(320, 200), cam = v.cam, y = v.hf.heightAt(X, Z), eye = satEye(200, 320 / 200);
  v.scene.viewHeight = 200;
  const s = new ClientSession({ open: false, send: () => {}, close: () => {}, onMessage: null, onClose: null }, { name: "ion", key: new Uint8Array(KEY_BYTES), registry: v.reg, resolveMap: () => null });
  tellWarn(s, 1, X, y, Z, FROM, WARNING, R);
  tellWarn(s, 2, X + 30, y, Z + 20, FROM - WARNING, WARNING, R);
  tellStrike(s, 2, X + 30, y, Z + 20, FROM, R);
  const shown: IonShown = { strikes: ionOf(s).strikes, tick: FROM + 3 };
  showIon(v.scene, shown);
  const drawn = (n = 3): string[] => {
    for (let k = 0; k < n; k++) {
      v.scene.now += 16;
      v.raster.take(v.scene.build(cam, v.remote));
    }
    return ionDraws(v.scene.packet, v.pack).map((d) => d.what).sort();
  };
  const both: string[] = ["column", "column", "column", "disc", "ring", "ring"];
  for (const tier of TIERS) {
    v.scene.assets.tier = tier;
    v.scene.eye = false;
    [cam.x, cam.z, cam.yaw, cam.pitch, cam.fovY, cam.zoom] = [X + 10, Z - 80, 0, 0.15, 1.2217, 1];
    cam.y = v.hf.heightAt(cam.x, cam.z) + 1.7;
    expect(drawn(), `${tier.name} from the ground`).toEqual(both);
    const stop = fillFirst(v.scene);
    const inFull = drawn(2), full: FramePacket = v.scene.packet;
    stop();
    expect(full.dropped, tier.name).toBeGreaterThan(0);
    expect(inFull, `${tier.name} in a full frame`).toEqual(both);
    v.scene.eye = true;
    [cam.x, cam.z, cam.yaw, cam.pitch, cam.fovY, cam.zoom] = [X + 15, Z + 10, 0, DOWN, eye.fovY, eye.zoom];
    cam.y = y + eye.height;
    expect(drawn(), `${tier.name} from the eye`).toEqual(both);
  }
  v.scene.eye = false;
  showIon(v.scene, null);
});
