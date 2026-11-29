// The fortress command (server/commands/fortress.ts): a giant stone base with walls many storeys high, a keep and
// turrets, laid as ordinary built pieces of a tribe no survivor is in.
import { expect, test } from "bun:test";
import { FORTRESS_TRIBE } from "../../server/commands/fortress.ts";
import { MAX_SLOTS_PER_CHUNK } from "../../shared/world/structures.ts";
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

test("fortress builds past each limit and names it once", () => {
  const { h, ada } = camp({ rules: { TheMaxStructuresInRange: 4, MaxStructuresPerChunk: 2, MaxStructuresInSmallRadius: 3, RadiusStructuresInSmallRadius: 450 } });
  const said = h.say(ada, "fortress at 64 64 6 1 4").at(-1)!;
  expect(said).toContain("73 pieces, walls 3 m high, 4 turrets");
  expect(h.world.claims.total(FORTRESS_TRIBE)).toBe(77);
  expect(said.split(". ").slice(1).sort()).toEqual([
    "built past the 2 structures in this chunk limit",
    "built past the 3 structures within 4.5 m limit",
    "built past the 4 structures within 96 m limit",
  ]);
});

test("a full chunk stops fortress and furnish while the next chunk has room", () => {
  const { h, ada } = camp();
  const ctx = { host: h.host, client: h.client(ada)! };
  const run = (cmd: string) => h.host.console.exec(ctx, cmd);
  const { structs } = h.world, kind = h.reg.index.get("core:pillar_wood")!;
  const mapped = MAX_SLOTS_PER_CHUNK - 100, corner = new Float32Array(mapped).fill(4);
  structs.placeMap({
    first: new Uint32Array(structs.chunks.length + 1).fill(mapped, 1), kind: new Uint16Array(mapped),
    x: corner, z: corner, y: new Float32Array(mapped), yaw: new Uint16Array(mapped), row: new Uint32Array(0),
  }, Uint16Array.of(kind), h.reg.maxHp);
  expect(run("fortress at 32 32 6 1 0")).toContain("73 pieces");
  h.host.baseRooms.step();
  for (let slot = structs.chunks[0]!.high; slot < MAX_SLOTS_PER_CHUNK; slot++) structs.add(kind, 4, 1, 4, 0, 0, 100);
  expect(structs.chunks[0]!.high).toBe(MAX_SLOTS_PER_CHUNK);
  run("setting TheMaxStructuresInRange 2");
  const slots = "65,535 of 65,535 slots used in this chunk";
  expect(run("furnish")).toBe(`set 0 of 1. 1 refused (${slots})`);
  expect(run("fortress at 32 32 6 1 0")).toBe(`built 0 pieces and 0 turrets. 36 refused (first refusal was ${slots})`);
  expect(structs.frames.count).toBe(1);
  const across = run("fortress at 64 32 6 1 0");
  expect(across).toContain(slots);
  expect(across).toContain("built past the 2 structures within 96 m limit");
  expect(h.world.claims.total(FORTRESS_TRIBE)).toBeGreaterThan(73);
});

test("the place command stops the forty-first pillar on the same spot", () => {
  const { h, ada } = camp();
  const ctx = { host: h.host, client: h.client(ada)! };
  for (let n = 0; n < 40; n++) {
    expect(h.host.console.exec(ctx, "place pillar_wood")).toContain("placed core:pillar_wood");
  }
  expect(h.say(ada, "place pillar_wood").at(-1)).toBe("40 of 40 structures within 2.25 m");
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
  h.say(ada, "setting TheMaxStructuresInRange 4");
  h.say(ada, "setting MaxStructuresPerChunk 2");
  h.say(ada, "setting MaxStructuresInSmallRadius 3");
  const again = h.say(ada, "furnish").at(-1)!;
  expect(again).toContain(`set ${boxes} in ${rooms} closed rooms`);
  expect(again).toContain("built past the 4 structures within 96 m limit");
  expect(again).toContain("built past the 2 structures in this chunk limit");
  expect(again).toContain("built past the 3 structures within 2.25 m limit");
  expect(count()).toBe(boxes * 2);
});
