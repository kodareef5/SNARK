// The drop range (tools/snap/range.ts) on a GPU: some of its cases drawn by the shell on the lit sea, waves and sky sent,
// so the wakes and rings only the GPU draws can be seen. Each moment is drawn twice, with the sea's marks and without
// them, and the pixels the marks changed are counted. It judges nothing; it writes pictures and counts.
// `bun tools/probe-lit/range.ts DIR [--cases survivor-2m,boat-planing]` writes DIR/<case>-<camera>-<moment>.png and
// DIR/index.txt. It is not among the probe's checks.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { WATER_HIT_COUNT, WATER_MARK_COUNT } from "../../client/core/render/packet.ts";
import { corePackBytes } from "../../tests/fixtures/pack.ts";
import { encodePng } from "../snap/png.ts";
import { CAMERAS, RANGE, baySites, census, cutBay, playRange } from "../snap/range.ts";
import { provingView } from "../snap.ts";
import { Shot, type LitCheck, type Readback } from "./shot.ts";
import { sendPictures } from "./sky.ts";
import { sendWaves } from "./water.ts";

const [W, H] = [640, 360];
/** The cases drawn, and which of each one's moments are read. */
export const GPU_CASES: Record<string, readonly number[]> = {
  "survivor-2m": [1, 3, 5],
  "dodo-6m": [1, 3, 5],
  "rex-6m": [1, 3, 5],
  "stego-6m-metre": [1, 3, 5],
  "compact-6m": [1, 3, 5],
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

export function rangeCheck(folder: string, only?: readonly string[]): LitCheck {
  return {
    name: "the drop range",

    shots(): Shot[] {
      reads.length = 0;
      const pack = corePackBytes();
      const shots: Shot[] = [];
      for (const [name, chosen] of Object.entries(GPU_CASES)) {
        if (only && !only.includes(name)) continue;
        const c = RANGE.find((r) => r.name === name);
        if (!c) throw new Error(`no case ${name}`);
        const view = provingView(W, H, undefined, undefined, undefined, undefined, 0, false, cutBay);
        view.scene.assets.tier = tierOf("medium");
        view.scene.viewHeight = H;
        const sites = baySites(view);
        const shot = new Shot(`range-${name}`, W, H, view.hf, pack);
        let sent = false;
        playRange(view, c, sites, {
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
            const label = `${name}-${CAMERAS[camera]!.name}-${c.moments[moment]!.toFixed(2)}s`;
            reads.push({ key: shot.key, frame: shot.frames.length - 1, name: label, counts: census(view, p) });
            // The same frame without the sea's marks and hits, as `?off=wakes` draws it.
            const [marks, hits] = [p.frame[WATER_MARK_COUNT]!, p.frame[WATER_HIT_COUNT]!];
            p.frame[WATER_MARK_COUNT] = p.frame[WATER_HIT_COUNT] = 0;
            shot.add(p, true);
            [p.frame[WATER_MARK_COUNT], p.frame[WATER_HIT_COUNT]] = [marks, hits];
          },
        });
        shots.push(shot);
      }
      return shots;
    },

    judge(back: Readback) {
      mkdirSync(folder, { recursive: true });
      const lines = [`on ${back.device.renderer}, ${W}x${H}, medium, noon, waves and sky sent; a pixel changed differs by more than 2 of 255`];
      for (const r of reads) {
        const on = back.pixels(r.key, r.frame), off = back.pixels(r.key, r.frame + 1);
        if (!on || !off) {
          lines.push(`${r.name}: NO PICTURE`);
          continue;
        }
        let changed = 0;
        for (let i = 0; i < W * H; i++) if (Math.max(Math.abs(on[i * 4]! - off[i * 4]!), Math.abs(on[i * 4 + 1]! - off[i * 4 + 1]!), Math.abs(on[i * 4 + 2]! - off[i * 4 + 2]!)) > 2) changed++;
        writeFileSync(join(folder, `${r.name}.png`), encodePng(W, H, on));
        lines.push(`${r.name}.png  ${r.counts}; the marks change ${changed} pixels`);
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
  const at = process.argv.indexOf("--cases");
  const { litProbe } = await import("../probe-lit.ts");
  process.exit((await litProbe(chrome, [rangeCheck(folder, at > 0 ? process.argv[at + 1]!.split(",") : undefined)])) ? 0 : 1);
}
