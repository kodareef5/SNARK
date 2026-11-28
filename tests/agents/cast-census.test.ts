import { expect, test } from "bun:test";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { castState } from "../../server/admin/cast.ts";
import { Cast } from "../../server/cast/engine.ts";
import { CastStage, type StagePlayer } from "../../server/cast/stage.ts";
import { DEFAULT_SETTINGS } from "../../shared/cast/state.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { FakeBodies } from "../fixtures/castbodies.ts";
import { BLOCK, CastCity } from "../fixtures/castworld.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

const HOME = { x: 3 * BLOCK + 64, z: 3 * BLOCK + 64 };

function fakeCity() {
  const city = new CastCity();
  const cast = new Cast(city, CAST_CATALOGUE, 11, ["walk", "emote", "speech", "queue"], { ...DEFAULT_SETTINGS, enabled: false });
  const bodies = new FakeBodies(city);
  const stage = new CastStage(cast, bodies, 5);
  cast.stage = stage;
  const players: StagePlayer[] = [{ name: "Ana", x: HOME.x, z: HOME.z }];
  city.people = players;
  const run = (s: number) => city.run(s, () => {
    cast.step();
    stage.step(players);
    bodies.move();
  });
  return { city, cast, bodies, stage, run };
}

test("census counts heads, awake bodies and those walking, within its radius", () => {
  const t = fakeCity();
  const s = t.cast.play("cast:beach_crowd", { x: HOME.x + 20, z: HOME.z }, { count: 20, now: true, choices: { vibe: "lazy", doing: "sun" } })!;
  // There at once; on their patches they lie back, and nobody walks.
  t.run(30);
  expect(t.stage.count).toBe(20);
  expect(t.bodies.emotes.filter((e) => e === "lie_back").length).toBe(20);
  expect(t.stage.census(s.x, s.z, 40)).toEqual({ heads: 20, awake: 20, movers: 0 });
  expect(t.stage.census(s.x + 500, s.z, 40)).toEqual({ heads: 0, awake: 0, movers: 0 });
  // The scene ends and everyone leaves: all walk.
  t.cast.finish(s, t.city.tick());
  t.run(1);
  expect(t.stage.census(s.x, s.z, 40)).toEqual({ heads: 20, awake: 20, movers: 20 });
  // Asleep, a body is a head but neither awake nor walking.
  (t.bodies as { awake: (pid: number) => boolean }).awake = (pid) => pid % 2 === 0;
  const even = [...t.bodies.at_.keys()].filter((pid) => pid % 2 === 0).length;
  expect(t.stage.census(s.x, s.z, 40)).toEqual({ heads: 20, awake: even, movers: even });
});

function crowd(count: number) {
  const h = new Harness({}, 3, 30, { dev: true, cast: { activity: 0, crowdMax: 400, maxBodies: 460, hostility: 0, model: "" }, map: writeMap(flatMap(16)) });
  const ana = h.join("ana");
  h.run(2000);
  const c = h.client(ana)!;
  const scene = count < 20 ? "cast:group_hangout" : "cast:beach_crowd";
  h.host.cast.cast.play(scene, { x: c.body.x + 15, z: c.body.z + 15 }, { count, now: true, choices: count < 20 ? {} : { vibe: "party", doing: "dance" } });
  // Long enough for the crowd to stand, and the smoothed share to settle.
  h.run(4000);
  const client = h.server.clients.find((k) => k?.name === "ana")!;
  return { h, ana, client };
}

test("no update is late with a few people about, and some are with a crowd past the byte cap", () => {
  const few = crowd(4);
  expect(few.h.host.cast.stage.count).toBe(4);
  expect(few.client.deferredShare).toBe(0);
  few.h.host.shutdown();
  const many = crowd(300);
  expect(many.h.host.cast.stage.count).toBe(300);
  expect(many.client.deferredShare).toBeGreaterThan(0);
  expect(many.client.deferredShare).toBeLessThan(1);
  many.h.host.shutdown();
});

test("cast and the admin page say how many near each survivor walk and how late its updates are", () => {
  const { h, ana } = crowd(30);
  h.say(ana, "enablecheats");
  expect(h.say(ana, "cast")[0]).toMatch(/^Cast is on: 30 people out of 460 at most\. Here: .*, asking 0 within 150 m of you, 30 there and \d+ walking \(100 at most\)\. .* ms a tick; \d+% of your updates late; the governor asks \d+%: .*\.$/);
  const state = JSON.parse(castState(h.host, Date.now()));
  expect(state.ms).toBeGreaterThan(0);
  expect(state.survivors).toEqual([expect.objectContaining({ name: "ana", near: 30, walking: expect.any(Number), late: expect.any(Number), asked: 0 })]);
  h.host.shutdown();
});
