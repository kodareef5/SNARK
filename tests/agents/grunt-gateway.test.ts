// The grunt gateway (agent/gateway.ts, agent/grunt.ts): a survivor on a real server, in process, played through the grunt
// protocol: welcomed, seen in the protocol's frame (x east, z south), walked, set to harvest by the assist, heard in chat.

import { expect, spyOn, test } from "bun:test";
import { Endpoint } from "../../grunt/endpoint.ts";
import type { Action, GameMessage, Observation, Outcome, Welcome } from "../../grunt/protocol.ts";
import { SNARK_CAPABILITIES, SNARK_LIMITS, serverSettings } from "../../agent/gateway.ts";
import { SnarkWorld } from "../../agent/grunt.ts";
import { Agent } from "../../agent/tools.ts";
import { SESSION_ALIVE, SESSION_DEAD } from "../../shared/net/protocol.ts";
import { flatGround } from "../fixtures/arena.ts";
import { Harness } from "../fixtures/net.ts";

function gateway() {
  const h = new Harness({}, 1, 60, { dev: true });
  const s = h.join("Scout", {}, { manual: true });
  const world = new SnarkWorld(new Agent(s), "Scout");
  const ep = new Endpoint(world, { capabilities: () => SNARK_CAPABILITIES, limits: SNARK_LIMITS, game: { name: "SNARK", version: "0" }, tickMs: 1000 / 60 });
  const got: GameMessage[] = [];
  const conn = ep.connect((m) => void got.push(m));
  let n = 0;
  const send = (m: object) => conn.receive(JSON.stringify({ grunt: 0, ...m }));
  const hello = () => send({ type: "hello", id: "h", versions: [0], client: { name: "test", version: "0" }, auth: { method: "name", name: "Scout" } });
  const run = (ms: number) => h.run(ms, (now) => (world.step(now), ep.afterStep(), send({ type: "ping" })));
  const act = (...actions: Action[]) => {
    const command = `c${++n}`;
    send({ type: "act", command, basis: 0, actions });
    return command;
  };
  const outcome = async (command: string, ms = 60_000): Promise<Outcome | undefined> => {
    for (let t = 0; t < ms; t += 50) {
      const o = got.find((m): m is Outcome => m.type === "outcome" && m.command === command);
      if (o) return o;
      await new Promise((r) => setImmediate(r));
      run(50);
    }
    return undefined;
  };
  const observe = (channels: object) => {
    send({ type: "observe", id: `o${++n}`, channels });
    return got.at(-1) as Observation;
  };
  run(500);
  return { h, s, world, got, hello, run, act, outcome, observe };
}

test("a survivor is welcomed through the gateway and seen in the protocol's frame", () => {
  const g = gateway();
  g.hello();
  const w = g.got.find((m) => m.type === "welcome") as Welcome;
  expect(w.character).toMatchObject({ name: "Scout", alive: true });
  expect(w.capabilities.verbs).toEqual(expect.arrayContaining(["light", "put_out"]));
  expect(w.character.id).toMatch(/^e\d+$/);
  expect(w.frame).toEqual({ units: "m", up: "+y", east: "+x", south: "+z" });
  const c = g.observe({ self: {}, entities: { radius: 96 }, terrain: { radius: 16, cell: 2 }, inventory: {} }).channels;
  // SNARK's x grows west and z north: the protocol's are the negatives.
  expect(c.self!.pos[0]).toBeCloseTo(-g.s.own.x, 3);
  expect(c.self!.pos[2]).toBeCloseTo(-g.s.own.z, 3);
  expect(c.terrain!.rows.length).toBe(17);
  expect(c.terrain!.rows.join("")).toContain("@");
  expect(c.entities!.items.length).toBeGreaterThan(0);
  expect(Array.isArray(c.inventory!.craftable)).toBe(true);
});

test("a move goes the way the protocol's yaw says, and the assist harvests a resource to its end", async () => {
  const g = gateway();
  g.hello();
  const before = g.observe({ self: {} }).channels.self!;
  const m = g.act({ control: "move", forward: 1, strafe: 0, duration_ms: 1000 });
  expect(await g.outcome(m, 3000)).toMatchObject({ status: "completed" });
  const after = g.observe({ self: {} }).channels.self!;
  const [dx, dz] = [after.pos[0] - before.pos[0], after.pos[2] - before.pos[2]];
  expect(Math.hypot(dx, dz)).toBeGreaterThan(1.5);
  // Yaw 0 faces north (-z), rising toward the east (+x): forward is (sin yaw, -cos yaw).
  expect(Math.abs(Math.atan2(dx, -dz) - before.yaw)).toBeLessThan(0.2);
  const near = g.observe({ entities: { radius: 96, max: 40 } }).channels.entities!.items.filter((e) => e.kind === "resource");
  const target = near.find((e) => e.type === "bush") ?? near[0]!;
  expect(["tree", "rock", "bush"]).toContain(target.type);
  const h = g.act({ control: "assist", kind: "harvest", target: target.id });
  const o = await g.outcome(h, 90_000);
  expect(o).toMatchObject({ status: "completed", detail: { result: "gone" } });
  expect(Object.values((o!.detail!.gained ?? {}) as Record<string, number>).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  expect(g.observe({ inventory: {} }).channels.inventory!.slots.length).toBeGreaterThan(0);
});

function workshop() {
  const g = gateway();
  g.hello();
  const { h, s } = g;
  const ground = flatGround(h, 8, 30);
  const x = ground.x + 4, z = ground.z + 4;
  h.say(s, "enablecheats");
  h.say(s, "tribe create Foundry");
  h.say(s, `tp ${x} ${z}`);
  const place = (name: string, dz: number) => {
    const k = h.reg.index.get(`core:${name}`)!;
    const ref = h.world.structs.add(k, x, ground.y + h.reg.halfY[k]!, z + dz, 0, s.tribe.team, 1000);
    g.run(300);
    return `s${ref}`;
  };
  const act = (action: Action) => g.outcome(g.act(action), 5000);
  const interact = (target: string, verb: string) => act({ control: "interact", target, verb });
  return { g, x, z, place, act, interact };
}

test("lighting an empty forge or a smithy fails with the reason", async () => {
  const { place, interact } = workshop();
  const forge = place("forge", 2);
  const smithy = place("smithy", -2);
  expect(await interact(forge, "light")).toMatchObject({ status: "failed", detail: { reason: expect.stringMatching(/fuel/i) } });
  expect(await interact(smithy, "light")).toMatchObject({ status: "failed", detail: { reason: expect.stringMatching(/burn/i) } });
});

test("a grunt lights its forge, leaves it smelting and takes the ingots", async () => {
  const { g, x, z, place, act, interact } = workshop();
  const forge = place("forge", 2);
  const seen = () => g.observe({ entities: { radius: 8 } }).channels.entities!.items.find((e) => e.id === forge);
  const inventory = () => g.observe({ inventory: {} }).channels.inventory!;
  expect(seen()).toMatchObject({ disposition: "own", tags: expect.arrayContaining(["out"]), affords: expect.arrayContaining(["open", "light"]) });
  expect(seen()!.affords).not.toContain("put_out");
  g.h.say(g.s, "give wood 2");
  g.h.say(g.s, "give ore 4");
  expect(await interact(forge, "open")).toMatchObject({ status: "completed" });
  expect(await act({ control: "items", op: "transfer", from: "self", to: "open", items: ["wood", "ore"] }))
    .toMatchObject({ status: "completed", detail: { moved: { wood: 2, ore: 4 } } });
  expect(await interact(forge, "light")).toMatchObject({ status: "completed" });
  g.run(200);
  expect(seen()).toMatchObject({ tags: expect.arrayContaining(["lit"]), affords: expect.arrayContaining(["open", "put_out"]) });
  expect(seen()!.affords).not.toContain("light");
  g.h.say(g.s, `tp ${x} ${z + 22}`);
  g.run(41_000);
  expect(seen()).toBeUndefined();
  g.h.say(g.s, `tp ${x} ${z}`);
  g.run(200);
  expect(await interact(forge, "open")).toMatchObject({ status: "completed" });
  expect(inventory().open).toMatchObject({ id: forge, slots: expect.arrayContaining([
    expect.objectContaining({ item: "ingot", count: 2 }),
    expect.objectContaining({ item: "charcoal", count: 1 }),
  ]) });
  expect(await act({ control: "items", op: "transfer", from: "open", to: "self", items: ["ingot"] }))
    .toMatchObject({ status: "completed", detail: { moved: { ingot: 2 } } });
  expect(inventory().slots).toContainEqual(expect.objectContaining({ item: "ingot", count: 2 }));
  expect(await interact(forge, "put_out")).toMatchObject({ status: "completed" });
  g.run(200);
  expect(seen()!.tags).toContain("out");
});

test("a grunt returns to its tribe bed and uses a spawn if the bed is blocked", async () => {
  const g = gateway();
  const { h, s, world } = g;
  h.say(s, "tribe create Cabin");
  g.run(200);
  const rec = h.host.records.byPid.get(h.client(s)!.pid)!;
  expect(s.tribe.name).toBe("Cabin");
  const ground = flatGround(h, 8, 8);
  const x = ground.x + 4, z = ground.z + 4;
  const structs = h.world.structs, reg = h.reg;
  const slab = reg.index.get("core:ceiling")!;
  structs.add(slab, x, ground.y + 3, z, 0, rec.team, 1000);
  const bed = structs.add(reg.index.get("core:bed")!, x, ground.y + 3.35, z, 0, rec.team, 1000);
  const fixture = h.host.fixtures.ensure(bed);
  const rise = spyOn(world.agent, "call");
  const recover = async () => {
    h.host.death.die(rec, 0);
    g.run(200);
    expect(world.me.alive).toBe(false);
    for (let t = 0; t < 5000 && !world.me.alive; t += 100) {
      g.run(100);
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(s.sessionState).toBe(SESSION_ALIVE);
    expect(world.me.alive).toBe(true);
    expect(h.client(s)!.pid).toBe(rec.pid);
    expect(s.tribe.name).toBe("Cabin");
  };
  await recover();
  expect(Math.hypot(s.own.x - x, s.own.z - z)).toBeLessThan(0.05);
  expect(fixture.readyAt).toBeGreaterThan(h.world.tick);
  fixture.readyAt = 0;
  structs.add(slab, x, ground.y + 4.6, z, 0, rec.team, 1000);
  await recover();
  expect(s.own.y).toBeLessThan(ground.y + 2);
  expect(rise.mock.calls.map(([name, args]) => [name, args.place])).toEqual([
    ["rise", h.world.spawns.length], ["rise", h.world.spawns.length], ["rise", 0],
  ]);
});

test("a grunt waits out its respawn timer without sending early requests", async () => {
  const { h, s, run, world } = gateway();
  h.say(s, "enablecheats");
  h.say(s, "setting IncreasePvPRespawnIntervalBaseAmount 5");
  const rec = h.host.records.byPid.get(h.client(s)!.pid)!;
  h.host.beds.died(rec, rec.team + 1000);
  h.host.beds.died(rec, rec.team + 1000);
  h.host.death.die(rec, 0);
  const rise = spyOn(world.agent, "call");
  run(3000);
  expect(s.sessionState).toBe(SESSION_DEAD);
  expect(s.respawnPoints[0]!.readyAt).toBeGreaterThan(s.serverTick);
  expect(rise).toHaveBeenCalledTimes(0);
  run(3500);
  await new Promise((resolve) => setImmediate(resolve));
  expect(rise).toHaveBeenCalledTimes(1);
  expect(world.me.alive).toBe(true);
});

test("the gateway reads a world's published settings beside its socket, or at the root", async () => {
  const server = Bun.serve({ port: 0, fetch: (r) => {
    const path = new URL(r.url).pathname;
    return path === "/miami/settings.json" ? Response.json({ name: "Miami", settings: { HarvestAmountMultiplier: 50 } })
      : path === "/settings.json" ? Response.json({ name: "Plain", settings: {} }) : new Response("no", { status: 404 });
  } });
  try {
    expect(await serverSettings(`ws://127.0.0.1:${server.port}/miami/ws`)).toEqual({ HarvestAmountMultiplier: 50 });
    expect(await serverSettings(`ws://127.0.0.1:${server.port}/ws`)).toEqual({});
  } finally {
    server.stop(true);
  }
});
