// bun tools/shark/frame-cost.ts --keep var/shark/breach/frames
import { tierOf } from "../../client/core/assets/tiers.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { DRAW_DETAILS, WATER_HIT_COUNT } from "../../client/core/render/packet.ts";
import { Scene } from "../../client/core/render/scene.ts";
import "../../client/core/render/city-late.ts";
import "../../client/core/render/splash-late.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { WaterHitRing } from "../../client/core/water-hits.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { MODE_SWIM, MODE_WALK } from "../../shared/sim/character.ts";
import { GEAR_COUNT, GEAR_WORN } from "../../shared/sim/entities.ts";
import { corePack, corePackBytes } from "../../tests/fixtures/pack.ts";
import { flatWorld } from "../../tests/fixtures/world.ts";
import { findChrome } from "../chrome.ts";
import { litProbe } from "../probe-lit.ts";
import { Shot, type LitCheck } from "../probe-lit/shot.ts";

const width = 1920, height = 1080, count = 16;
const world = flatWorld(4), shark = world.kind("core:great_white_shark");
const saddle = world.kind("core:saddle_great_white_shark_tek");
world.hf.seaLevel = 8;
const median = (rows: number[]) => rows.toSorted((a, b) => a - b)[rows.length >> 1]!;

function yard() {
  const scene = new Scene(world, world.reg, corePack()), remote = new RemoteSample(), state = new AnimState();
  const camera = new Camera(), ring = new WaterHitRing();
  scene.assets.tier = tierOf("high"); scene.waterHits = ring;
  scene.viewHeight = scene.canvasHeight = height; scene.canvasWidth = width;
  camera.x = 90; camera.z = 56; camera.y = 14; camera.pitch = -.19; camera.aspect = width / height;
  remote.count = count;
  for (let i = 0; i < count; i++) {
    remote.id[i] = 100 + i; remote.kind[i] = shark; remote.gear[i * GEAR_COUNT + GEAR_WORN] = saddle;
    remote.x[i] = 80 + i % 4 * 6; remote.yaw[i] = .3;
  }
  return {
    frame(n: number, air: boolean, pose = n) {
      remote.tick = 300 + .5 * n;
      scene.now = remote.tick * (1000 / 30);
      state.mode = air ? MODE_WALK : MODE_SWIM; state.grounded = false; state.speed = air ? 15 : 8;
      for (let i = 0; i < count; i++) {
        const phase = pose / 52 + i * .37;
        state.pitch = air ? Math.round(20 * Math.cos(phase)) : 0;
        remote.y[i] = air ? 10 + 2.8 * Math.sin(phase) : 6.4;
        remote.z[i] = 80 + (i >> 2) * 6 + 3.4 * Math.sin(pose / 52);
        remote.anim[i] = state.pack();
      }
      return scene.build(camera, remote);
    },
    burst() {
      for (let i = 0; i < 8; i++) {
        const hit = ring.push("breach", remote.x[i]!, remote.z[i]!, 8, scene.now, remote.tick,
          world.reg.bodyRadius[shark]!, 13.8, 0, 8, remote.id[i]!, shark);
        hit.contactYaw = .3; hit.contactAspect = 2;
      }
    },
  };
}

const names = ["sprint", "air", "water"] as const;
const cpu: number[][] = [[], []], frames: number[] = [], lines: string[] = [];
const cost: LitCheck = {
  name: "16 great whites, eight simultaneous water exits, 1080p high",
  shots() {
    const shot = new Shot("sharks", width, height, world.hf, corePackBytes());
    shot.shadows = true; shot.repeats = 25; shot.together = 5; shot.settleTiming = true;
    const sprint = yard(), air = yard(), yards = [sprint, air];
    for (let n = 0; n < 240; n++) {
      for (let j = 0; j < 2; j++) {
        const k = (j + n) % 2, start = performance.now(), p = yards[k]!.frame(n, k === 1);
        if (n >= 60) cpu[k]!.push(performance.now() - start);
        if (k === 0 && (n === 0 || p.uploads.length || p.assetUploads.length || p.texUploads.length)) shot.add(p);
      }
    }
    const record = (name: string, p: ReturnType<typeof air.frame>) => {
      const ids = new Set(p.transientIds.subarray(0, p.transientCount));
      for (let i = 0; i < count; i++) if (!ids.has(100 + i)) throw new Error("Shark missing from " + name);
      lines.push(`${name}: ${p.drawCount} draws, ${p.boneCount} bones, ${p.detailCount} detail quads, ${p.frame[WATER_HIT_COUNT]} water slots`);
      frames.push(shot.frames.length); shot.add(p, true);
    };
    record("sprint", sprint.frame(248, false));
    air.burst();
    for (let n = 240; n < 248; n++) air.frame(n, true);
    const p = air.frame(248, true), counts = [p.drawCount, p.detailCount, p.detailOwn, p.detailFill];
    if (!p.detailCount || !(p.drawFlags[p.drawCount - 1]! & DRAW_DETAILS) || p.frame[WATER_HIT_COUNT])
      throw new Error("Expected one batched detail draw for all eight exits");
    // Removing the sole burst draw leaves the identical clock, water, shadows and body poses.
    p.drawCount--; p.detailCount = p.detailOwn = p.detailFill = 0;
    record("air", p);
    [p.drawCount, p.detailCount, p.detailOwn, p.detailFill] = counts as [number, number, number, number];
    record("water", p);
    return [shot];
  },
  judge(back) {
    const rounds = frames.map(f => back.rounds("sharks/" + f));
    if (rounds.some(r => !r?.ms.length)) return { ok: false, lines: [...lines, "Missing timing rounds"] };
    const ms = rounds.map(r => r!.ms), delta = (a: number[], b: number[]) => median(a.map((v, i) => v - b[i]!));
    const build = delta(cpu[1]!, cpu[0]!), draw = delta(ms[1]!, ms[0]!), water = delta(ms[2]!, ms[1]!);
    lines.push(`Scene CPU median sprint ${median(cpu[0]!).toFixed(3)} ms, air ${median(cpu[1]!).toFixed(3)} ms, paired difference ${build.toFixed(3)} ms`);
    lines.push(`${rounds[0]!.card ? "GPU timer" : "wall clock"} medians: ${ms.map((r,i) => names[i] + " " + median(r).toFixed(3)).join(", ")} ms`);
    lines.push(`Paired draw difference: air − sprint ${draw.toFixed(3)} ms, water − air ${water.toFixed(3)} ms`);
    return { ok: rounds.every(r => r!.card) && build <= .10 && draw <= .10 && water <= .15, lines };
  },
};
const chrome = findChrome();
if (!chrome) throw new Error("The frame benchmark needs Chrome.");
if (!await litProbe(chrome, [cost])) process.exitCode = 1;
