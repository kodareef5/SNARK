import { expect, test } from "bun:test";
import { play } from "../fixtures/agent.ts";

type Row = [string, number, number, number, string];

test("harvest walks in under a palm's fronds to its trunk and cuts wood", async () => {
  const p = play();
  await p.typed("enablecheats");
  await p.typed("give hatchet");
  // Palms grow from 130 m out, by the water.
  let palm: Row | undefined;
  for (const [x, z] of [[100, 100], [412, 100], [100, 412], [412, 412], [256, 60], [60, 256]] as const) {
    await p.typed(`tp ${x} ${z}`);
    p.run(1500);
    palm = ((await p.call("observe", { radius: 96, cell: 4 })).palm as Row[] | undefined)?.[0];
    if (palm) break;
  }
  expect(palm).toBeDefined();
  // Five metres off, under the fronds but beyond a hatchet's reach of the trunk.
  const [id, px, pz] = palm!;
  let stand: [number, number] | null = null;
  for (let k = 0; k < 16 && !stand; k++) {
    const x = px + Math.sin((k * Math.PI) / 8) * 5, z = pz + Math.cos((k * Math.PI) / 8) * 5;
    await p.typed(`tp ${x.toFixed(2)} ${z.toFixed(2)}`);
    p.run(800);
    if (Math.hypot(p.s.own.x - x, p.s.own.z - z) < 0.5) stand = [x, z];
  }
  expect(stand).not.toBeNull();
  const cut = await p.call("harvest", { id, until: { item: "wood", count: 3 }, tool: "hatchet", wait_s: 50 });
  expect(cut).toMatchObject({ state: "done", task: "harvest" });
  expect((cut.gathered as Record<string, number>).wood).toBeGreaterThanOrEqual(3);
  expect(Math.hypot(p.s.own.x - px, p.s.own.z - pz)).toBeLessThan(3);
});
