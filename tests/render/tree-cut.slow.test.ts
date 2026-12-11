// Every tree a blade may cut, by its real mesh: its top's outline is read, it leaves its stump whichever way it is cut
// and pushed, and it lies calm on the ground when it burns, or burns after its longest wait
// (client/core/tree-cut-late.ts). The fast file has one tree of boxes.

import { expect } from "bun:test";
import "../../client/core/effects-late.ts";
import "../../client/core/render/fell-late.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { CUT_BURNS, CUT_TIMES } from "../../client/core/tree-cut-late.ts";
import { cutWord } from "../../shared/world/nodes.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { nodeWorld } from "../fixtures/nodeworld.ts";
import { corePack } from "../fixtures/pack.ts";

artTest("every tree kind's top falls off its stump and lies calm when it burns, cut level and on a slant, pushed each way", () => {
  const w = nodeWorld({ chunksX: 4, chunksZ: 4, kinds: ["core:palm", "core:tree", "core:oak", "core:fig", "core:mangrove"], perChunk: 48, pack: corePack(), tier: tierOf("high") });
  w.stand(100, 100);
  // One standing tree of each mesh a blade may cut.
  const spot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 }, forms = w.field.forms, found = new Map<string, { ref: number; spot: typeof spot }>();
  for (let chunk = 0; chunk < 16; chunk++) {
    for (let i = 0; i < 48; i++) {
      w.source.at(chunk, i, spot);
      if (spot.kind !== 0 && forms.cutSteps[spot.form]! > 0 && w.field.isLoaded(chunk) && !found.has(forms.mesh[spot.form]!)) found.set(forms.mesh[spot.form]!, { ref: chunk * 65536 + i, spot: { ...spot } });
    }
  }
  expect([...found.keys()].sort().map((id) => id.replace(/_\d+$/, "")).filter((id, k, all) => all.indexOf(id) === k)).toEqual(["core:fig", "core:mangrove", "core:oak", "core:palm", "core:tree"]);
  expect(found.size).toBeGreaterThan(15);
  w.look(100, 60, 60, 0, -0.6);
  w.frame();
  const cuts = w.scene.fx!.treeCuts, frame = (w.scene as unknown as { frame: Parameters<typeof cuts.update>[0] }).frame, slant = Math.tan((24 * Math.PI) / 180);
  for (const [id, { ref, spot: s }] of found) {
    const stem = forms.stem[s.form]!, height = Math.min(3.3, stem - 0.1);
    // Level and pushed east; on the first slice's slant, down to the north, and pushed west.
    for (const [sx, sz, push] of [[0, 0, Math.PI / 2], [0, -slant, -Math.PI / 2]] as const) {
      cuts.cut(ref, s.kind, s.form, s.x, s.y, s.z, s.yaw, cutWord(height, sx, sz), push, Number.NaN, w.scene.now);
      const c = cuts.cuts.at(-1)!, fall = c.fall!, name = `${id} ${sz === 0 ? "level" : "slant"}`;
      expect([name, c.top, c.low < 0, c.high > 1, c.embersN > 10, c.radius > 0.05 && c.radius < 1.6]).toEqual([name, true, true, true, true, true]);
      // A slanted top goes down its face, whatever the push.
      if (sz !== 0) expect([name, c.uz > 0.9]).toEqual([name, true]);
      // To its burn: at its time if it lies calm by then, and no more than the longest wait after it.
      const planned = c.lies - 0.12;
      let at = 0;
      for (; c.phase !== CUT_BURNS && at < 8; at += 1 / 60) {
        frame.now = w.scene.now += 1000 / 60;
        cuts.update(frame);
      }
      const late = at - planned, over = s.y + fall.y - w.hf.heightAt(s.x + c.ux * fall.s, s.z + c.uz * fall.s);
      expect([name, Number.isFinite(fall.s + fall.y + fall.tip), late > -0.05 && late < CUT_TIMES.waits + 0.05]).toEqual([name, true, true]);
      // It has come down off its stump, its middle is over the ground, and unless it waited its longest it lies calm.
      expect([name, fall.y < fall.y0 - 0.3, over > -0.1, late > CUT_TIMES.waits - 0.05 || fall.still || fall.calm >= 0.25]).toEqual([name, true, true, true]);
      cuts.drop(ref);
    }
  }
});
