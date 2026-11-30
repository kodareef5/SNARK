// Benchmark rows for two costs the tests once timed: what a tick of history costs, and a ray against a posed body.
// A test asserts what is so on any machine. How long a thing takes belongs here.

import { History } from "../../server/history.ts";
import { EMOTE_NUMBER } from "../../shared/anim/emotes.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { rayBody } from "../../shared/anim/zones.ts";
import { EntityStore } from "../../shared/sim/entities.ts";
import { ACT_SWING, HOLD_SPEAR, SWING_TICKS } from "../../shared/sim/weapon.ts";
import { coreAnim } from "../../tests/fixtures/pack.ts";

export function benchPoses(section: (title: string) => void, record: (name: string, value: number, unit: string, budget?: number | null) => void): void {
  section("History and rays against bodies");
  const ents = new EntityStore({ chunksX: 4, chunksZ: 4 }, 300000);
  for (let i = 0; i < 300000; i++) ents.create(1, (i % 200) + 10, 0, (Math.floor(i / 200) % 200) + 10, 0);
  const history = new History(ents);
  for (let e = 0; e < 5000; e++) history.track(e * 7);
  const t0 = performance.now();
  for (let tick = 1; tick <= 300; tick++) history.record(tick);
  record("history: a tick with 5,000 awake among 300,000", (performance.now() - t0) / 300, "ms", 0.3);

  const anim = coreAnim();
  const st = new AnimState();
  st.unpack(0);
  st.speed = 7;
  const rounds = 20000;
  function rays(name: string, height: number, cycle = rounds): number {
    let hits = 0;
    const start = performance.now();
    for (let i = 0; i < rounds; i++) {
      const tick = (i * .37) % cycle;
      if (rayBody(anim, st, tick, 100, 0, 100, (i * 311) & 0xffff, 100.1, height + (i % 7) * .1, 96, 0, 0, 1, 20)) hits++;
    }
    record(name, (performance.now() - start) * 1000 / rounds, "us", 15);
    return hits;
  }
  const hits = rays("a ray against a running body, posed and tested", 1.1);
  record("of those rays, the share that hit", 100 * hits / rounds, "%", null);

  if (anim.spearThrust) {
    st.setAction(ACT_SWING, HOLD_SPEAR, 0);
    rays("a ray against a survivor thrusting a spear while running", 1.1, SWING_TICKS);
  }
  st.unpack(0);
  for (const [id, height] of [["edge_talk", .45], ["rest_sleep", .05]] as const) {
    st.emote = EMOTE_NUMBER.get(id)!;
    if (anim.emotes[st.emote]) rays(`a ray against a survivor playing ${id}`, height);
  }
}
