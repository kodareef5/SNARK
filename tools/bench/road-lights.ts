// SNARK_GPU=nvidia bun tools/bench/road-lights.ts <Miami crop> <built assets> <output> [solo|dense|reverse|low]
// The trip-cars5-mid crop has a straight street west of (330, 171). ROAD_LIGHT_X and ROAD_LIGHT_Z move the station.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tierWithout } from "../../client/core/passes.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { ROAD_LIGHT_AT, type FramePacket } from "../../client/core/render/packet.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { parseManifest } from "../../shared/pack/manifest.ts";
import { parseMap } from "../../shared/world/mapfile.ts";
import { findChrome } from "../chrome.ts";
import { litProbe } from "../probe-lit.ts";
import { type LitCheck, Shot } from "../probe-lit/shot.ts";
import { provingView } from "../snap.ts";
import { encodePng } from "../snap/png.ts";

const [mapFile, assets, out, only] = process.argv.slice(2);
if (!mapFile || !assets || !out) throw new Error("Expected map, built assets and output folder");
const chrome = findChrome();
if (!chrome) throw new Error("Chrome is required for the GPU measurement");
const map = parseMap(Bun.mmap(mapFile), true, true);
const source = readFileSync(join(assets, "manifest.json"), "utf8");
const files = parseManifest(source).files.map(f => f.format && f.format !== "rgba" ? new Uint8Array() : Bun.mmap(join(assets, f.name)));
const width = 1920, height = 1080, x = Number(process.env.ROAD_LIGHT_X ?? 330), z = Number(process.env.ROAD_LIGHT_Z ?? 171);
mkdirSync(out, { recursive: true });

function moved(p: FramePacket): number {
  return p.uploads.length + p.drops.length + p.assetUploads.length + p.assetDrops.length + p.texUploads.length + p.texDrops.length + p.pieceUploads + p.faceUploads + p.printUploads;
}
const median = (v: number[]): number => {
  v.sort((a, b) => a - b);
  const i = Math.floor((v.length - 1) / 2);
  return (v[i]! + v[v.length - 1 - i]!) / 2;
};
const modes = ["off", "idle", "on"] as const;
const checks: LitCheck[] = ["solo", "dense", "reverse", "low"].filter(name => !only || only.split(",").includes(name)).map(name => {
  let frames: number[] = [], counts: number[] = [], probe = [0, 0], beamCars = 0;
  return {
    name: `Night road lights ${name}`,
    shots() {
      const manifest = parseManifest(source);
      const v = provingView(4, 4, {}, { manifest, files }, map, undefined, 0, true);
      const { cam, scene, remote, hf } = v;
      const low = name === "low", back = name === "reverse", dense = name === "dense";
      scene.hour = 22; scene.canvasWidth = width; scene.canvasHeight = scene.viewHeight = height;
      scene.assets.tier = tierOf(low ? "lowpoly" : "high");
      cam.aspect = width / height; cam.fovY = Math.PI / 3;
      cam.yaw = -Math.PI / 2; cam.pitch = back ? -.16 : -.10;
      cam.x = x + (back ? 12 : 8); cam.z = z - (back ? 2.5 : 1.2); cam.y = hf.heightAt(cam.x, cam.z) + (back ? 3.4 : 3.0);
      v.nodes.retain(Math.floor(cam.z / 64) * map.dims.chunksX + Math.floor(cam.x / 64), map.dims.chunksX, 3, () => false);
      const actor = (kind: string, ax: number, az: number, yaw: number, gear = 0) => {
        const n = remote.count++;
        remote.kind[n] = v.reg.index.get(kind)!; remote.id[n] = 110 + n; remote.flags[n] = 1;
        remote.x[n] = ax; remote.z[n] = az; remote.y[n] = hf.heightAt(ax, az); remote.yaw[n] = yaw;
        remote.vehicleEngineOn[n] = Number(gear !== 0); remote.vehicleGear[n] = gear;
      };
      actor("core:compact", x, z, cam.yaw, back ? -1 : 1);
      if (dense) {
        scene.skip = remote.id[0]!;
        scene.own = {
          id: scene.skip, kind: remote.kind[0]!, generation: remote.gen[0]!, x, y: hf.heightAt(x, z), z, yaw: cam.yaw,
          tick: 0, firstPerson: false, state: new AnimState(), colors: new Uint8Array(6), look: null, gear: new Uint16Array(6),
          vehicle: { pitch: 0, roll: 0, steering: 0, wheelAngle: 0, engineOn: true, gear: 1 },
        };
      }
      actor("core:survivor", x - 62, z, Math.PI / 2);
      if (dense) for (let n = 0; n < 11; n++) actor("core:compact", x - 6 - 8 * n, z + (n % 2 ? 3.4 : -3.4), n % 2 ? cam.yaw : -cam.yaw, 1);
      const shot = new Shot(name, width, height, hf, files[0]!);
      shot.manifest = manifest; shot.shadows = true; shot.repeats = 19; shot.together = 4; shot.settleTiming = true;
      let quiet = 0;
      for (let f = 0; f < 1100 && quiet < 24; f++) {
        scene.now += 1000 / 60; v.port!.advance(scene.now);
        const p = scene.build(cam, remote), load = scene.assets.residency;
        if (moved(p)) shot.add(p);
        quiet = moved(p) || load.flying || load.waiting ? 0 : quiet + 1;
      }
      if (quiet < 24) throw new Error("Street assets never settled");
      frames = []; counts = [];
      const baseTier = scene.assets.tier;
      // Compare the shader compiled out, present with zero lights, and lighting the same street.
      for (const mode of modes) {
        const on = mode === "on";
        scene.assets.tier = mode === "off" ? tierWithout(baseTier, new Set(["headlights"])) : baseTier;
        scene.roadLighting.on = on;
        const p = scene.build(cam, remote);
        if (moved(p)) throw new Error("A timed frame has uploads");
        if (on) beamCars = p.frame[ROAD_LIGHT_AT]!;
        frames.push(shot.frames.length); counts.push(p.drawCount);
        shot.add(p, true);
      }
      // Read the survivor's torso in the forward view, or the road four metres behind the tail.
      const wx = back ? x + 6 : x - 62, wy = hf.heightAt(wx, z) + (back ? .02 : 1);
      if (!cam.project(wx, wy, z, probe)) throw new Error("The light target is behind the camera");
      probe = [Math.round(width * probe[0]!), Math.round(height * probe[1]!)];
      console.log(`${name}: ${shot.frames.length} packets, ${beamCars} lit cars, ${counts} draws`);
      return [shot];
    },
    judge(read) {
      const pair = frames.map((f, i) => {
        const pixels = read.pixels(name, f)!, round = read.rounds(`${name}/${f}`)!;
        writeFileSync(join(out, `${name}-${modes[i]}.png`), encodePng(width, height, pixels));
        const luma: number[] = [];
        for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
          const at = ((probe[1]! + y) * width + probe[0]! + x) * 4;
          luma.push(.2126 * pixels[at]! + .7152 * pixels[at + 1]! + .0722 * pixels[at + 2]!);
        }
        return { ms: round.ms, card: round.card, luma: median(luma) };
      });
      const off = pair[0]!, idle = pair[1]!, on = pair[2]!;
      const paired = (ms: number[]) => ms.flatMap((value, i) => Number.isFinite(value) && Number.isFinite(off.ms[i]) ? [value - off.ms[i]!] : []);
      const diff = paired(on.ms), idleDiff = paired(idle.ms);
      const result = {
        renderer: read.device.renderer, station: name, width, height, beamCars, counts, off, idle, on, probe,
        idleDeltaMs: median(idleDiff), medianDeltaMs: median(diff), p95DeltaMs: diff[Math.floor(.95 * diff.length)],
      };
      writeFileSync(join(out, name + ".json"), JSON.stringify(result, null, 2));
      const readable = on.luma - off.luma > 3;
      const times = pair.map((sample, i) => `${modes[i]} ${median(sample.ms.filter(Number.isFinite)).toFixed(2)}`).join(", ");
      const lines = [
        `${name}: ${off.card ? "GPU" : "wall"} median ms: ${times}. Paired change ${result.medianDeltaMs.toFixed(2)} ms.`,
        `Target luma ${off.luma.toFixed(1)} to ${on.luma.toFixed(1)}.`,
      ];
      return { ok: beamCars === (name === "dense" ? 3 : 1) && readable && diff.length > 0, lines };
    },
  };
});
if (!checks.length) throw new Error("Unknown station");
process.exitCode = await litProbe(chrome, checks) ? 0 : 1;
