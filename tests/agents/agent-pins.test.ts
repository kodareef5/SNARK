// The agent drops and removes its team's pins, sees them in status and observe, and sends tames to them.

import { expect, test } from "bun:test";
import { play, type Play } from "../fixtures/agent.ts";
import { flatGround } from "../fixtures/arena.ts";

/** A tame of the survivor's tribe, made as the server would once it was tamed. */
function tame(p: Play, species: string, x: number, z: number): number {
  const e = p.h.host.spawnCreature(`core:${species}`, x, z, 1);
  const rec = p.h.host.records.byPid.get(p.h.world.ents.pid[e]!)!;
  expect(p.h.host.taming.give(rec, p.rec, 1, "forced")).toBe(true);
  p.h.host.creatures.mind.stay(e, 0xffffffff);
  return e;
}

const away = (p: Play, e: number, x: number, z: number): number => Math.hypot(p.h.world.ents.x[e]! - x, p.h.world.ents.z[e]! - z);

test("pin drops a labelled pin that status and observe list, and remove takes it away", async () => {
  const p = play();
  const g = flatGround(p.h, 40, 80);
  await p.typed("enablecheats");
  await p.typed(`tp ${g.x + 20} ${g.z + 6}`);
  const dropped = await p.call("pin", { kind: "resource", x: g.x + 20, z: g.z + 26, label: "good palms" });
  expect(dropped.state).toBe("done");
  const row = dropped.pin as unknown[];
  expect(row.slice(1, 4)).toEqual(["resource", Math.round(g.x + 20), Math.round(g.z + 26)]);
  expect(row.slice(6)).toEqual(['"good palms"', "yours", "shared"]);
  expect(((await p.call("status")).pins as unknown[][]).map((r) => r[0])).toEqual([row[0]]);
  expect(((await p.call("observe", { radius: 32 })).pin as unknown[][]).map((r) => r[0])).toEqual([row[0]]);
  expect((await p.call("observe", { radius: 8 })).pin).toBeUndefined();
  // Where it stands, kept to itself.
  const here = await p.call("pin", { kind: "danger", shared: false });
  expect((here.pin as unknown[]).slice(1, 2)).toEqual(["danger"]);
  expect((here.pin as unknown[]).slice(-2)).toEqual(["private", "goes in 30 min"]);
  expect(await p.call("pin", { kind: "treasure" })).toMatchObject({ state: "refused" });
  expect(await p.call("pin", { remove: "p999" })).toMatchObject({ state: "refused" });
  expect(await p.call("pin", { remove: row[0] })).toEqual({ state: "done", removed: row[0] });
  expect(((await p.call("status")).pins as unknown[][]).map((r) => r[0])).toEqual([(here.pin as unknown[])[0]]);
});

test("order move sends a tame to a pin or to a place, and patrol walks it between pins", async () => {
  const p = play();
  const g = flatGround(p.h, 40, 80);
  await p.typed("enablecheats");
  await p.typed(`tp ${g.x + 20} ${g.z + 6}`);
  const e = tame(p, "raptor", g.x + 20, g.z + 9);
  p.run(500);
  const id = `e${e}`;
  const north = ((await p.call("pin", { x: g.x + 20, z: g.z + 50, label: "north" })).pin as unknown[])[0] as string;
  const south = ((await p.call("pin", { x: g.x + 10, z: g.z + 20, label: "south" })).pin as unknown[])[0] as string;

  expect(await p.call("order", { id, order: "move", pin: north })).toMatchObject({ state: "done", ordered: "move", pins: [north] });
  p.run(20000);
  expect(away(p, e, g.x + 20, g.z + 50)).toBeLessThan(5);

  // An order is heard within 40 m. A place: a private pin is dropped there for it.
  expect(await p.call("order", { id, order: "stay" })).toMatchObject({ state: "blocked", reason: "too far, or out of sight" });
  await p.typed(`tp ${g.x + 20} ${g.z + 36}`);
  const sent = await p.call("order", { id, order: "move", x: g.x + 30, z: g.z + 40 });
  expect(sent).toMatchObject({ state: "done", ordered: "move" });
  const pinned = ((await p.call("status")).pins as unknown[][]).find((r) => r[0] === (sent.pins as string[])[0])!;
  expect(pinned.slice(6)).toEqual(['"sent here"', "yours", "private"]);
  p.run(20000);
  expect(away(p, e, g.x + 30, g.z + 40)).toBeLessThan(5);

  expect(await p.call("order", { id, order: "patrol", pins: [south, north] })).toMatchObject({ state: "done", ordered: "patrol", round: "round and round" });
  p.run(20000);
  expect(Math.min(away(p, e, g.x + 10, g.z + 20), away(p, e, g.x + 20, g.z + 50))).toBeLessThan(25);
  expect(await p.call("order", { id, order: "patrol", pins: [south] })).toMatchObject({ state: "refused" });
  expect(await p.call("order", { id, order: "move", pin: "p999" })).toMatchObject({ state: "refused" });
  expect(await p.call("order", { id, order: "move" })).toMatchObject({ state: "refused" });
});
