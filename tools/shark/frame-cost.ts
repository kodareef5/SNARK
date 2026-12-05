// bun tools/shark/frame-cost.ts --keep var/shark/breach/frames
import { tierOf } from "../../client/core/assets/tiers.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { DRAW_DETAILS, WATER_HIT_COUNT } from "../../client/core/render/packet.ts";
import { Scene } from "../../client/core/render/scene.ts";
import "../../client/core/render/city-late.ts";
import "../../client/core/render/splash-late.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { WaterHitRing, type WaterHitKind } from "../../client/core/water-hits.ts";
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
    burst(kind: WaterHitKind) {
      for (let i = 0; i < 8; i++) {
        const hit = ring.push(kind, remote.x[i]!, remote.z[i]!, 8, scene.now, remote.tick,
          world.reg.bodyRadius[shark]!, 13.8, 0, 8, remote.id[i]!, shark);
        hit.contactYaw = .3; hit.contactAspect = 2; hit.breachEntry = kind !== "breach";
        hit.contactLead = kind === "plunge" ? .6 : 0;
      }
    },
  };
}

const names: string[] = [];
const cpu: number[][] = [[], []], frames: number[] = [], lines: string[] = [];
const cost: LitCheck = {
  name: "16 great whites, eight simultaneous exits or entries, 1080p high",
  shots() {
    const shot = new Shot("sharks", width, height, world.hf, corePackBytes());
    shot.shadows = true; shot.repeats = 99; shot.together = 2; shot.pairTiming = true; shot.settleTiming = true; shot.timeDetails = true;
    const sprint = yard(), air = yard(), yards = [sprint, air];
    for (let n = 0; n < 240; n++) {
      for (let j = 0; j < 2; j++) {
        const k = (j + n) % 2, start = performance.now(), p = yards[k]!.frame(n, k === 1);
        if (n >= 60) cpu[k]!.push(performance.now() - start);
        if (k === 0 && (n === 0 || p.uploads.length || p.assetUploads.length || p.texUploads.length)) shot.add(p);
      }
    }
    const record = (name: string, p: ReturnType<typeof air.frame>) => {
      names.push(name);
      const ids = new Set(p.transientIds.subarray(0, p.transientCount));
      for (let i = 0; i < count; i++) if (!ids.has(100 + i)) throw new Error("Shark missing from " + name);
      lines.push(`${name}: ${p.drawCount} draws, ${p.boneCount} bones, ${p.detailCount} detail quads, ${p.frame[WATER_HIT_COUNT]} water slots`);
      frames.push(shot.frames.length); shot.add(p, true);
    };
    record("sprint", sprint.frame(248, false));
    for (const kind of ["breach", "plunge", "slap"] as const) {
      const water = kind === "breach" ? air : yard();
      if (kind !== "breach") for (let n = 235; n < 240; n++) water.frame(n, true);
      water.burst(kind);
      for (let n = 240; n <= 256; n++) {
        const p = water.frame(n, true);
        if (n !== 248 && (kind !== "breach" || n !== 256)) continue;
        const counts = [p.drawCount, p.detailCount, p.detailOwn, p.detailFill] as const;
        if (!p.detailCount || !(p.drawFlags[p.drawCount - 1]! & DRAW_DETAILS) || p.frame[WATER_HIT_COUNT])
          throw new Error("Expected one local detail draw for " + kind);
        const name = n === 256 ? "shed" : kind;
        // Removing the burst leaves the same scene, pose, shadow map and water surface.
        p.drawCount--; p.detailCount = p.detailOwn = p.detailFill = 0;
        if (name === "breach") record("air", p);
        record(name + " plain", p);
        [p.drawCount, p.detailCount, p.detailOwn, p.detailFill] = counts;
        record(name, p);
      }
    }
    const control = sprint.frame(248, false);
    record("control A", control); record("control B", control);
    return [shot];
  },
  judge(back) {
    const rounds = frames.map(f => back.rounds("sharks/" + f));
    if (rounds.some(r => !r?.ms.length)) return { ok: false, lines: [...lines, "Missing timing rounds"] };
    const ms = rounds.map(r => r!.ms);
    if (ms.some(row => row.length !== ms[0]!.length || !row.every(Number.isFinite)))
      return { ok: false, lines: [...lines, "Disjoint or incomplete GPU timing rounds"] };
    const delta = (a: number[], b: number[]) => median(a.map((v, i) => v - b[i]!));
    const build = delta(cpu[1]!, cpu[0]!), draw = delta(ms[1]!, ms[0]!);
    const changedPixels = (i: number) => {
      const plain = back.pixels("sharks", frames[i - 1]!), wet = back.pixels("sharks", frames[i]!);
      if (!plain || !wet) throw new Error("Missing frame for " + names[i]);
      let changed = 0;
      for (let j = 0; j < wet.length; j += 4) {
        if (plain[j] !== wet[j] || plain[j + 1] !== wet[j + 1] || plain[j + 2] !== wet[j + 2]) changed++;
      }
      return changed;
    };
    const water = [];
    for (let i = 3; i < ms.length - 2; i += 2) water.push(delta(ms[i]!, ms[i - 1]!));
    lines.push(`Scene CPU median sprint ${median(cpu[0]!).toFixed(3)} ms, air ${median(cpu[1]!).toFixed(3)} ms, paired difference ${build.toFixed(3)} ms`);
    lines.push(`${rounds[0]!.card ? "GPU timer" : "wall clock"} medians: ${ms.map((r,i) => names[i] + " " + median(r).toFixed(3)).join(", ")} ms`);
    lines.push(`Paired draw difference: air − sprint ${draw.toFixed(3)} ms`);
    const visible = water.map((_, i) => changedPixels(2 * i + 3));
    const detail = water.map((_, i) => rounds[2 * i + 3]!.detailMs);
    for (let i = 0; i < water.length; i++) {
      const samples = detail[i];
      lines.push(`Eight ${names[2 * i + 3]} effects: paired frames ${water[i]!.toFixed(3)} ms, ${visible[i]} changed pixels, GPU draw ${samples?.length ? median(samples).toFixed(3) : "unavailable"} ms`);
    }
    const control = delta(ms.at(-1)!, ms.at(-2)!);
    const controlPixels = changedPixels(ms.length - 1);
    lines.push(`Identical full-scene control over ${ms[0]!.length} pairs: ${control.toFixed(3)} ms, ${controlPixels} changed pixels`);
    return { ok: controlPixels === 0 && visible.every(n => n > 0) && Math.abs(control) <= .15 && rounds.every(r => r!.card) && build <= .10 && draw <= .10 && water.every(v => v <= .15) && detail.every(s => s && s.length > 0 && median(s) <= .15), lines };
  },
};
const chrome = findChrome();
if (!chrome) throw new Error("The frame benchmark needs Chrome.");
if (!await litProbe(chrome, [cost])) process.exitCode = 1;
