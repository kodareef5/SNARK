// The water's settings (SplashSensitivity, SplashStrength, SplashMeshSize) reach each client while the server runs.

import { expect, test } from "bun:test";
import { MESH_LEAST } from "../../client/core/render/splash-weight.ts";
import { rowOf } from "../../server/settings/catalog.ts";
import { Harness } from "../fixtures/net.ts";

test("the splash settings default to the client's own numbers and reach a client when changed", () => {
  expect([rowOf("SplashSensitivity")!.def, rowOf("SplashStrength")!.def, rowOf("SplashMeshSize")!.def]).toEqual([1, 1, MESH_LEAST]);
  const h = new Harness({}, 1, 60, { dev: true });
  try {
    const ada = h.join("ada");
    h.run(500);
    expect([ada.splashSensitivity, ada.splashStrength, ada.splashMeshSize]).toEqual([1, 1, MESH_LEAST]);
    for (const [name, words] of [["SplashSensitivity", "2.5"], ["SplashStrength", "0.5"], ["SplashMeshSize", "0.8"]]) expect(h.host.setSetting(name!, words!)).toBe("");
    h.run(300);
    expect([ada.splashSensitivity, ada.splashStrength, ada.splashMeshSize]).toEqual([2.5, 0.5, 0.8]);
  } finally {
    h.host.shutdown();
  }
});
