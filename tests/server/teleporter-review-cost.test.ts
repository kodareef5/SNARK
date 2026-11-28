// Adversarial review of the teleporter's cost: a begin whose far pad stands where nobody is. Meant to fail on the code
// under review.

import { expect, test } from "bun:test";
import type { TeleportRules } from "../../server/api/teleport.ts";
import { CHUNK_SIZE } from "../../shared/coords.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { device, pad, padCamp, stand } from "../fixtures/teleport.ts";
import { record } from "../kit/kit.ts";

const RULES: TeleportRules = { friendlyOnly: true, wild: false, vehicles: false, combatTicks: 0, deny: [], most: 64 };
/** The gate a begin is held to, in µs. */
const BEGIN_GATE = 60;

test("a begin to a far pad nobody is near costs within ten times its gate", () => {
  const N = 24;
  // Woods everywhere but the squares the far pads stand in.
  const allow = new Uint8Array(Math.ceil((N * N) / 8)).fill(255);
  const far: { x: number; z: number }[] = [];
  for (const cx of [10, 14, 18, 22]) for (const cz of [12, 20]) {
    const c = cz * N + cx;
    allow[c >> 3]! &= ~(1 << (c & 7));
    far.push({ x: cx * CHUNK_SIZE + 32, z: cz * CHUNK_SIZE + 32 });
  }
  const map = flatMap(N, { nodes: [{ seed: 5, perChunk: 80, kinds: [["core:tree", 3], ["core:rock", 1], ["core:bush", 2]], allowCell: CHUNK_SIZE, allow }] });
  const { h, ada, at } = padCamp({ place: { map: writeMap(map), at: () => ({ x: 100, z: 100 }) } });
  const a = pad(h, ada, at);
  const kind = h.reg.index.get("core:teleporter_large")!;
  const team = record(h, ada).team;
  const pads = far.map((p) => {
    const ref = h.world.structs.add(kind, p.x, h.world.hf.heightAt(p.x, p.z) + h.world.structs.halfYOf(kind), p.z, 0, team, 15000);
    h.host.fixtures.ensure(ref);
    h.host.devices.placed(record(h, ada).pid, ref);
    return ref;
  });
  stand(h, ada, a);
  h.run(5000);
  const api = h.host.teleports.api("review");
  const cost: number[] = [];
  // Twice round, two seconds apart: each far pad's chunk is let go between.
  for (let round = 0; round < 2; round++) {
    for (const p of pads) {
      const t0 = performance.now();
      const id = h.host.teleports.begin({ from: device(h, a).id, to: device(h, p).id, by: record(h, ada).pid, chargeTicks: 120, rules: RULES, look: "pad" });
      const us = (performance.now() - t0) * 1000;
      expect(typeof id).toBe("number");
      api.cancel(id as number, "");
      if (round > 0) cost.push(us);
      h.run(2000);
    }
  }
  const sorted = cost.slice().sort((x, y) => x - y);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  expect(Math.round(median)).toBeLessThan(BEGIN_GATE * 10);
});
