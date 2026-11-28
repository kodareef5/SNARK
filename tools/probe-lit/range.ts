// The drop range (tools/snap/range.ts) on a GPU: some of its cases drawn by the shell on the lit sea, waves and sky sent,
// so the wakes and rings only the GPU draws can be seen. Each moment is drawn twice, with the sea's marks and without
// them, and the pixels the marks changed are counted. It judges nothing; it writes pictures and counts.
// `bun tools/probe-lit/range.ts DIR [--cases survivor-2m,boat-planing] [--graphics high] [--off splashmesh] [--cameras eye-5m,eye-15m] [--time] [--moments 1,3,5]` writes DIR/<case>-<camera>-<moment>.png and
// DIR/index.txt. It is not among the probe's checks.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { effectsOff, tierWithout } from "../../client/core/passes.ts";
import { DRAW_SPLASH, WATER_HIT_COUNT, WATER_MARK_COUNT } from "../../client/core/render/packet.ts";
import { corePackBytes } from "../../tests/fixtures/pack.ts";
import { encodePng } from "../snap/png.ts";
import { RANGE, baySites, camerasNamed, census, cutBay, playRange } from "../snap/range.ts";
import { provingView } from "../snap.ts";
import { Shot, type LitCheck, type Readback } from "./shot.ts";
import { sendPictures } from "./sky.ts";
import { sendWaves } from "./water.ts";
import "../../client/core/render/splash-late.ts";

const [W, H] = [640, 360];
/** The cases drawn, and which of each one's moments are read. */
export const GPU_CASES: Record<string, readonly number[]> = {
  "survivor-2m": [1, 3, 5],
  "dodo-6m": [1, 3, 5],
  "rex-6m": [1, 3, 5],
  "raptor-6m": [1, 3, 5],
  "stego-6m": [1, 3, 5],
  "compact-6m": [1, 3, 5],
  "stego-6m-metre": [1, 3, 5],
  "boat-planing": [2, 4, 6],
  "riptide-planing": [2, 4, 6],
  "boat-slow": [2, 4, 6],
  "walk-knee": [2, 4, 6],
  "walk-edge": [2, 4, 6],
  "shot-round_advanced_rifle": [3, 4, 5],
};

interface Read {
  key: string;
  frame: number;
  name: string;
  counts: string;
}
const reads: Read[] = [];

/** Rounds a timed frame is drawn in, and draws of it a round, by turns with the others (Shot.repeats, together). */
const ROUNDS = 120, TOGETHER = 4;

/** With `time`, each frame read is drawn again and again and timed, with its splash meshes and without (Readback rounds). */
export function rangeCheck(folder: string, only?: readonly string[], tier = "medium", off = "", time = false, cameraNames?: string, moments?: readonly number[]): LitCheck {
  const cameras = camerasNamed(cameraNames);
  return {
    name: "the drop range",

    shots(): Shot[] {
      reads.length = 0;
      const pack = corePackBytes();
      const shots: Shot[] = [];
      for (const [name, cased] of Object.entries(GPU_CASES)) {
        const chosen = moments ?? cased;
        if (only && !only.includes(name)) continue;
        const c = RANGE.find((r) => r.name === name);
        if (!c) throw new Error(`no case ${name}`);
        const view = provingView(W, H, undefined, undefined, undefined, undefined, 0, false, cutBay);
        view.scene.assets.tier = tierWithout(tierOf(tier), effectsOff(off));
        view.scene.viewHeight = H;
        const sites = baySites(view);
        const shot = new Shot(`range-${name}`, W, H, view.hf, pack);
        if (time) [shot.repeats, shot.together] = [ROUNDS, TOGETHER];
        let sent = false;
        playRange(view, c, sites, {
          cameras,
          noRaster: true,
          each: (p, moment, camera) => {
            const read = chosen.includes(moment);
            const moved = p.uploads.length + p.drops.length + p.assetUploads.length + p.assetDrops.length + p.texUploads.length + p.texDrops.length > 0;
            if (!read && !moved && sent) return;
            if (!sent) {
              sendPictures(p, pack);
              sendWaves(p, pack);
              sent = true;
            }
            shot.add(p, read);
            if (!read) return;
            const label = `${name}-${cameras[camera]!.name}-${c.moments[moment]!.toFixed(2)}s`;
            reads.push({ key: shot.key, frame: shot.frames.length - 1, name: label, counts: census(view, p) });
            // The same frame without the sea's marks and hits, as `?off=wakes` draws it.
            const [marks, hits] = [p.frame[WATER_MARK_COUNT]!, p.frame[WATER_HIT_COUNT]!];
            p.frame[WATER_MARK_COUNT] = p.frame[WATER_HIT_COUNT] = 0;
            shot.add(p, true);
            [p.frame[WATER_MARK_COUNT], p.frame[WATER_HIT_COUNT]] = [marks, hits];
            // And without the splash meshes, as `?ab=splash` draws them on its other frames.
            const kept: number[] = [];
            for (let d = 0; d < p.drawCount; d++) if ((p.drawFlags[d]! & DRAW_SPLASH) === DRAW_SPLASH) [kept[d], p.drawInstances[d]] = [p.drawInstances[d]!, 0];
            shot.add(p, true);
            kept.forEach((n, d) => (p.drawInstances[d] = n));
          },
        });
        shots.push(shot);
      }
      return shots;
    },

    judge(back: Readback) {
      mkdirSync(folder, { recursive: true });
      const lines = [`on ${back.device.renderer}, ${W}x${H}, ${tier}${off ? ` without ${off}` : ""}, noon, waves and sky sent; a pixel changed differs by more than 2 of 255`];
      for (const r of reads) {
        const on = back.pixels(r.key, r.frame), off = back.pixels(r.key, r.frame + 1), bare = back.pixels(r.key, r.frame + 2);
        if (!on || !off || !bare) {
          lines.push(`${r.name}: NO PICTURE`);
          continue;
        }
        const differ = (a: Uint8Array, b: Uint8Array): number => {
          let n = 0;
          for (let i = 0; i < W * H; i++) if (Math.max(Math.abs(a[i * 4]! - b[i * 4]!), Math.abs(a[i * 4 + 1]! - b[i * 4 + 1]!), Math.abs(a[i * 4 + 2]! - b[i * 4 + 2]!)) > 2) n++;
          return n;
        };
        writeFileSync(join(folder, `${r.name}.png`), encodePng(W, H, on));
        let line = `${r.name}.png  ${r.counts}; the marks change ${differ(on, off)} pixels, the splash meshes ${differ(on, bare)}`;
        const [a, b] = [back.rounds(`${r.key}/${r.frame}`), back.rounds(`${r.key}/${r.frame + 2}`)];
        if (a && b) {
          const median = (ms: number[]): number => [...ms].sort((x, y) => x - y)[ms.length >> 1]!;
          const [ta, tb] = [median(a.ms.slice(10)), median(b.ms.slice(10))];
          line += `; ${a.card ? "card" : "wall"} ms a frame ${ta.toFixed(3)} with them, ${tb.toFixed(3)} without, ${(ta - tb).toFixed(3)} for them`;
        }
        lines.push(line);
      }
      writeFileSync(join(folder, "index.txt"), lines.join("\n") + "\n");
      return { ok: lines.every((l) => !l.endsWith("NO PICTURE")), lines };
    },
  };
}

if (import.meta.main) {
  const { findChrome } = await import("../chrome.ts");
  const chrome = findChrome();
  if (!chrome) throw new Error("no Chrome found. Set CHROME to its path.");
  const folder = process.argv[2];
  if (!folder || folder.startsWith("--")) throw new Error("bun tools/probe-lit/range.ts DIR [--cases a,b]");
  const arg = (name: string): string | undefined => {
    const at = process.argv.indexOf(`--${name}`);
    return at > 0 ? process.argv[at + 1] : undefined;
  };
  const { litProbe } = await import("../probe-lit.ts");
  process.exit((await litProbe(chrome, [rangeCheck(folder, arg("cases")?.split(","), arg("graphics"), arg("off"), process.argv.includes("--time"), arg("cameras"), arg("moments")?.split(",").map(Number))])) ? 0 : 1);
}
