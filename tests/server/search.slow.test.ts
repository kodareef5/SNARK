// The uplink's creature search at the sizing target (server/search.ts): 30,000 creatures in a store of 524,288 slots.
// A scan takes eight ticks of the real server, each slice well inside a tick, and finds what a walk of the store finds.

import { expect, test } from "bun:test";
import { CREATURES, SLOTS, searchScene } from "../../tools/bench/search.ts";
import { FOUND_SCAN } from "../../shared/net/found.ts";
import { RESULT_OK } from "../../shared/net/protocol.ts";
import { F_ALIVE, F_PLAYER, F_PROP } from "../../shared/sim/entities.ts";
import type { SpeciesDef } from "../../shared/content/defs.ts";

test("a scan of 30,000 creatures in the full store takes eight ticks and finds what a walk finds", () => {
  const s = searchScene();
  const { host } = s, ents = host.world.ents, reg = host.world.reg;
  expect(ents.cap).toBe(SLOTS);
  let alive = 0;
  for (let e = 0; e < ents.cap; e++) if ((ents.flags[e]! & (F_ALIVE | F_PLAYER)) === F_ALIVE) alive++;
  expect(alive).toBe(CREATURES);
  // Each slice timed as the server's tick runs it.
  const search = host.search, slices: number[] = [];
  const step = search.step.bind(search);
  search.step = () => {
    const t = performance.now();
    step();
    if (search.held > 0 || slices.length < 8) slices.push(performance.now() - t);
  };
  // Round a corner far from the searcher, where every creature sleeps and stands still while the scan runs.
  const find = { ...s.any, x: 400, z: 400 };
  let worst = 0;
  for (let round = 0; round < 3; round++) {
    slices.length = 0;
    s.helmet();
    expect(search.ask(s.c, { ...find })).toBe(RESULT_OK);
    let ticks = 0;
    while (search.held > 0 && ticks < 20) {
      s.tick();
      ticks++;
    }
    expect(ticks).toBe(SLOTS / 65536);
    const rows: [number, number][] = [];
    for (let e = 0; e < ents.cap; e++) {
      if ((ents.flags[e]! & (F_ALIVE | F_PLAYER | F_PROP)) !== F_ALIVE) continue;
      const d = reg.defs[ents.kind[e]!] as SpeciesDef | null;
      if (d?.type === "species" && d.class === "creature") rows.push([(ents.x[e]! - find.x) ** 2 + (ents.z[e]! - find.z) ** 2, e]);
    }
    rows.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const want = rows.slice(0, 16).map(([, e]) => ents.handleOf(e));
    for (let k = 0; k < 10; k++) s.tick();
    const got = s.found.filter((m) => m.form === FOUND_SCAN).at(-1);
    expect(got?.form === FOUND_SCAN ? got.rows.map((r) => r.handle) : null).toEqual(want);
    // The first scan of a process runs while the walk is compiled: it is held to the tick alone.
    if (round === 0) expect(Math.max(...slices)).toBeLessThan(33);
    else worst = Math.max(worst, ...slices);
    console.log(`scan ${round}: ${ticks} ticks, slices ${slices.map((t) => t.toFixed(3)).join(" ")} ms`);
  }
  // Unpinned and beside other tests: a warm slice is held to a tenth of a tick here, and to 0.2 ms by the bench.
  expect(worst).toBeLessThan(3.3);
  host.shutdown();
});
