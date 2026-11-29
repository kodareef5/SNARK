// A survivor drawn turning where it stands keeps its feet where they stood, in the rows the frame submits.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { TRANSIENT_BUFFER, DRAW_SKINNED, type FramePacket } from "../../client/core/render/packet.ts";
import { Scene } from "../../client/core/render/scene.ts";
import "../../client/core/render/city-late.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { B_FOOT_L, B_FOOT_R, B_HEAD, HUMAN } from "../../shared/anim/human.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { INSTANCE_BYTES } from "../../shared/pack/pack.ts";
import { frozenPack } from "../fixtures/pack.ts";
import { flatWorld } from "../fixtures/world.ts";

const ID = 100;

/** The joint of `bone` in the world, as the frame's rows for body `ID` put it. */
function joint(p: FramePacket, bone: number): number[] {
  const instance = p.transientIds.subarray(0, p.transientCount).indexOf(ID);
  expect(instance).toBeGreaterThanOrEqual(0);
  const words = new DataView(p.transient.buffer, p.transient.byteOffset, p.transient.byteLength);
  let first = -1;
  for (let draw = 0; draw < p.drawCount && first < 0; draw++) {
    if (p.drawBuffer[draw] !== TRANSIENT_BUFFER || (p.drawFlags[draw]! & DRAW_SKINNED) === 0) continue;
    if (instance >= p.drawFirst[draw]! && instance < p.drawFirst[draw]! + p.drawInstances[draw]!) first = words.getUint16(instance * INSTANCE_BYTES + 12, true);
  }
  expect(first).toBeGreaterThanOrEqual(0);
  const at = (first + bone) * 12, b = p.bones, x = HUMAN.rest[bone * 3]!, y = HUMAN.rest[bone * 3 + 1]!, z = HUMAN.rest[bone * 3 + 2]!;
  return [0, 1, 2].map((r) => b[at + r * 4]! * x + b[at + r * 4 + 1]! * y + b[at + r * 4 + 2]! * z + b[at + r * 4 + 3]! + (r === 0 ? p.camX : r === 1 ? p.camY : p.camZ));
}

/** Draws a standing survivor for `frames` frames at 60 a second, facing `yaw(n)`, and returns where its feet and head are. */
function drawn(frames: number, yaw: (n: number) => number): number[][][] {
  const world = flatWorld(), scene = new Scene(world, world.reg, frozenPack()), remote = new RemoteSample(), camera = new Camera();
  scene.assets.tier = tierOf("lowpoly");
  scene.viewHeight = 480;
  camera.x = 64; camera.y = 1.6; camera.z = 61; camera.aspect = 16 / 9;
  const st = new AnimState();
  st.grounded = true; st.mode = 1;
  remote.count = 1;
  remote.id[0] = ID; remote.kind[0] = world.reg.index.get("core:survivor")!;
  remote.x[0] = 64; remote.z[0] = 64; remote.flags[0] = 1; remote.anim[0] = st.pack();
  const out: number[][][] = [];
  for (let n = 0; n < frames; n++) {
    remote.tick = 100 + n * 0.5;
    remote.yaw[0] = yaw(n);
    scene.now = (remote.tick / 30) * 1000;
    const p = scene.build(camera, remote);
    out.push([joint(p, B_FOOT_L), joint(p, B_FOOT_R), joint(p, B_HEAD)]);
  }
  return out;
}

const gap = (a: number[], b: number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

test("a survivor drawn turning a little keeps its feet where it stood, and its head turns", () => {
  const still = drawn(30, () => 0.2), turning = drawn(30, (n) => 0.2 + Math.min(n, 15) * 0.02);
  for (let n = 0; n < 30; n++) {
    expect(gap(turning[n]![0]!, still[n]![0]!)).toBeLessThan(0.003);
    expect(gap(turning[n]![1]!, still[n]![1]!)).toBeLessThan(0.003);
  }
  // A third of a radian round, its head has gone with the look; turned whole, its feet would have gone 3 cm.
  expect(gap(turning[29]![2]!, still[29]![2]!)).toBeGreaterThan(0.005);
});

test("the planted feet's code is a late file: what the first frame holds takes only its types and its modes", () => {
  // The first frame had no room for it (tools/sizes.ts), so the characters reach it through planting.ts once it lands.
  const dir = join(import.meta.dir, "../../client/core/render");
  for (const file of ["characters.ts", "planting.ts"]) {
    const imports = readFileSync(join(dir, file), "utf8").split("\n").filter((l) => l.startsWith("import") && l.includes('"./planted.ts"'));
    for (const l of imports) expect(l.startsWith("import type ")).toBe(true);
  }
  expect(readFileSync(join(dir, "../../shell/main.ts"), "utf8")).toContain('import("../core/render/planted-late.ts")');
});
