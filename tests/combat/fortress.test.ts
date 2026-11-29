// The fortress command (server/commands/fortress.ts): a giant stone base with walls many storeys high, a keep and
// turrets, laid as ordinary built pieces of a tribe no survivor is in.
import { expect, test } from "bun:test";
import { FORTRESS_TRIBE } from "../../server/commands/fortress.ts";
import { camp, clearing } from "../kit/kit.ts";

test("fortress lays walls storeys high, a keep and turrets, every piece of its own tribe", () => {
  const { h, ada } = camp({ place: clearing(80, 80, 0) });
  const before = [...h.world.structs.held].reduce((n, c) => n + h.world.structs.chunks[c]!.live, 0);
  const said = h.say(ada, "fortress 12 10 8").at(-1)!;
  expect(said).toMatch(/^built a fortress at .*: \d+ pieces, walls 3\d m high, 8 turrets$/);
  const pieces = Number(/: (\d+) pieces/.exec(said)![1]);
  // 144 foundations, 48 walls a storey for ten storeys, and a keep of eight storeys.
  expect(pieces).toBeGreaterThan(144 + 480);
  const { structs, reg } = h.world;
  let laid = 0, turrets = 0, tallest = -Infinity;
  const owners = new Set<number>();
  for (const c of structs.held) {
    const t = structs.chunks[c]!;
    for (let s = 0; s < t.high; s++) {
      if (t.kind[s] === 0) continue;
      laid++;
      owners.add(t.owner[s]!);
      if (t.kind[s] === reg.index.get("core:turret_auto")) turrets++;
      if (t.kind[s] === reg.index.get("core:wall_stone")) tallest = Math.max(tallest, t.y[s]!);
    }
  }
  expect(laid - before).toBe(pieces + 8);
  expect(turrets).toBe(8);
  expect(owners.has(FORTRESS_TRIBE)).toBe(true);
  expect(tallest - h.world.hf.heightAt(ada.own.x, ada.own.z)).toBeGreaterThan(25);
  // Off the map it refuses.
  expect(h.say(ada, "fortress at 5 5 40").at(-1)).toBe("it would stand off the map there");
});

test("furnish sets a box on the floor of every closed room of the base, and none falls", () => {
  const { h, ada } = camp({ place: clearing(80, 80, 0) });
  h.say(ada, "fortress 12 4 0");
  h.run(200);
  const said = h.say(ada, "furnish").at(-1)!;
  const [, boxes, rooms] = /^set (\d+) in (\d+) closed rooms$/.exec(said)!.map(Number);
  expect(rooms).toBeGreaterThan(4);
  expect(boxes).toBe(rooms);
  const kind = h.reg.index.get("core:storage_box")!;
  const count = (): number => [...h.world.structs.held].reduce((n, c) => n + [...h.world.structs.chunks[c]!.kind].filter((k) => k === kind).length, 0);
  h.run(3000);
  expect(count()).toBe(boxes);
});
