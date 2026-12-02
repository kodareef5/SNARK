import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BodyKeys } from "../../shared/flight/body.ts";
import { CITY_PLAYER_INPUTS, observeCityPlayer } from "../../shared/flight/suit-city-player.ts";
import { NATIVE_TICKS, nativeKeys, rampedView } from "../../shared/flight/suit-native.ts";
import { stepOut } from "../../shared/sim/character.ts";
import { layoutHash } from "../../shared/learn/net.ts";
import { Rng } from "../../shared/rng.ts";
import { CityCourse } from "../../tools/learn/city-course.ts";
import { ALL_CITY_TASKS, CITY_CRITIC, CITY_TASKS, CITY_TRAIN_COUNT, CITY_TRAIN_FROM, CityEnv, RULES_TASKS } from "../../tools/learn/city-env.ts";
import { RULES_TRAIN, RulesCourse, rulesDevSeed, touchdownCost } from "../../tools/learn/rules-course.ts";
import { ROUTE_DEV, ROUTE_POOL, RouteCourse } from "../../tools/learn/route-course.ts";
import { CreatureCourse } from "../../tools/learn/creature-course.ts";
import { GATE_PASS } from "../../shared/flight/course.ts";
import { GOAL_PASS } from "../../shared/flight/suit-city-player.ts";
import { DISTRICT_EXPANDED, DISTRICT_RELAY_HOST_SEED, DISTRICT_WIDE } from "../../tools/learn/district-course.ts";
import { choose, policyOf } from "../../tools/learn/rollout.ts";

test("a reviewed city decision matches the live controls for the whole hold", () => {
  const mix = CITY_TASKS.map(name => Number(name === "courier"));
  const env = new CityEnv({ mix, difficulty: .8 }), direct = new CityCourse();
  env.reset(new Rng(10), 52_000_001);
  direct.reset("courier", 52_000_001, .8);
  const controls = Float32Array.of(.2, .7, -.1, .1), picks = Int32Array.of(1), keys = new BodyKeys();
  let pitch = 0;
  const held = new Float32Array(4), none = new Float32Array(4);
  for (let i = 0; i < NATIVE_TICKS; i++) {
    nativeKeys(direct.body, pitch, rampedView(none, controls, i, held), picks[0]!, keys);
    pitch = keys.pitch;
    direct.step(keys);
  }
  env.act(controls, picks);
  const expected = new Float32Array(CITY_PLAYER_INPUTS), actual = new Float32Array(CITY_PLAYER_INPUTS);
  observeCityPlayer(direct.world, direct.body, direct.goal, expected, pitch);
  env.observe(actual, new Float32Array(0), new Uint8Array(4));
  expect(actual).toEqual(expected);
  expect(env.course.body).toEqual(direct.body);
});

test("practice draws repeatable course seeds outside the review sets", () => {
  const env = new CityEnv({});
  env.reset(new Rng(12));
  const first = env.episode().counts!.seed!;
  env.reset(new Rng(12));
  expect(env.episode().counts!.seed).toBe(first);
  expect(first).toBeGreaterThanOrEqual(CITY_TRAIN_FROM);
  expect(first).toBeLessThan(CITY_TRAIN_FROM + CITY_TRAIN_COUNT);
  expect(() => env.configure({ mix: [1] })).toThrow();
});

test("a binary rollout reads current weights and the fixed input scaling", () => {
  const dir = mkdtempSync(join(tmpdir(), "city-rollout-"));
  try {
    const layout = { name: "flat-test", inputs: [["input", 2]], outputs: [["push", 1]] } as const;
    const spec = { layout, fast: true, obs: 2, cont: 1, heads: [], critic: 0 };
    const file = join(dir, "rollout.f32");
    writeFileSync(file + ".json", JSON.stringify({ layout: layout.name, hash: layoutHash(layout),
      sizes: [2,1], weights: [[0,0]], biases: [[0]], mean: [1,2], scale: [1,2] }));
    const action = (w: number[]) => {
      writeFileSync(file, new Uint8Array(Float32Array.from(w).buffer));
      const out = new Float32Array(1);
      choose(policyOf(file, spec, []), spec, Float32Array.of(2, 4), new Uint8Array(), out, new Int32Array(), null);
      return out[0];
    };
    expect(action([2, 3, 1])).toBe(6);
    expect(action([-2, 1, 0])).toBe(-1);
    expect(() => action([2])).toThrow();
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("failed training starts can be retried without changing an evaluation seed", () => {
  const mix = CITY_TASKS.map((_, i) => Number(i === 0));
  const env = new CityEnv({ mix, hard: [[CITY_TRAIN_FROM + 2]], hardShare: 1 });
  env.reset(new Rng(2));
  expect(env.episode().counts!.seed).toBe(CITY_TRAIN_FROM + 2);
  env.reset(new Rng(2), 52_000_001);
  expect(env.episode().counts!.seed).toBe(52_000_001);
  env.configure({ mix, hard: [[62_000_001]], hardShare: 1 });
  expect(() => env.reset(new Rng(2))).toThrow();
});

test("training and review select different geographic worlds", () => {
  const mix = ALL_CITY_TASKS.map(name => Number(name === "district-street"));
  const env = new CityEnv({ mix, mapSplit: "dev" });
  expect(() => env.reset(new Rng(2))).toThrow();
  env.reset(new Rng(2), 53_000_041);
  expect(env.episode().stage).toBe("district-street");
  expect("mapId" in env.course && env.course.mapId).toBe("core:las-vegas");
  env.configure({ mix, mapSplit: "expanded" });
  env.reset(new Rng(2), CITY_TRAIN_FROM + 1);
  expect("mapId" in env.course && env.course.mapId).not.toBe("core:las-vegas");
  env.configure({ mix, mapSplit: "wide" });
  env.reset(new Rng(2), CITY_TRAIN_FROM + 2);
  const slice = "slice" in env.course ? env.course.slice : "";
  expect(DISTRICT_WIDE.some(name => name === slice)).toBe(true);
  expect(DISTRICT_EXPANDED.some(name => name === slice)).toBe(false);
  expect(() => env.configure({ mix, mapSplit: "final" })).toThrow();
});

test("difficult geometry resamples only fresh urban training starts", () => {
  const mix = ALL_CITY_TASKS.map(name => Number(name === "district-street"));
  const natural = new CityEnv({ mix, mapSplit: "expanded" });
  const config = { mix, mapSplit: "expanded", geometryShare: 1 };
  const harder = new CityEnv(config);
  natural.reset(new Rng(1));
  harder.reset(new Rng(1));
  const sampled = harder.episode().counts!.seed!;
  expect(sampled).not.toBe(natural.episode().counts!.seed!);
  expect(sampled).toBeGreaterThanOrEqual(CITY_TRAIN_FROM);
  expect(sampled).toBeLessThan(CITY_TRAIN_FROM + CITY_TRAIN_COUNT);
  harder.reset(new Rng(1), 53_000_041);
  expect(harder.episode().counts!.seed).toBe(53_000_041);
  const known = CITY_TRAIN_FROM + 3;
  harder.configure({ ...config, hardShare: 1, hard: mix.map(weight => weight ? [known] : []) });
  harder.reset(new Rng(1));
  expect(harder.episode().counts!.seed).toBe(known);
  expect(() => harder.configure({ ...config, geometryShare: -1 })).toThrow();
});

test("real relay practice preserves explicit and mined single-roof starts", () => {
  const mix = ALL_CITY_TASKS.map(name => Number(name === "district-roof"));
  const config = { mix, relayShare: 1, mapSplit: "wide" };
  const env = new CityEnv(config);
  class Reserved extends Rng {
    override int(n: number): number {
      return n === CITY_TRAIN_COUNT ? DISTRICT_RELAY_HOST_SEED - CITY_TRAIN_FROM : super.int(n);
    }
  }
  env.reset(new Reserved(4));
  expect(env.episode().counts!.seed).toBe(DISTRICT_RELAY_HOST_SEED + 1);
  expect(env.episode().counts!.relay).toBe(1);
  expect(env.episode().counts!.targets).toBeGreaterThan(1);
  env.reset(new Rng(4), 54_010_001);
  expect(env.episode().counts!.relay).toBe(0);
  expect(env.episode().counts!.targets).toBe(1);
  env.configure({ ...config, hardShare: 1, hard: mix.map(weight => weight ? [CITY_TRAIN_FROM + 4] : []) });
  env.reset(new Rng(4));
  expect(env.episode().counts!.relay).toBe(0);
  expect(env.episode().counts!.seed).toBe(CITY_TRAIN_FROM + 4);
  expect(() => env.configure({ ...config, mapSplit: "dev" })).toThrow();
});


test("a flight under the game's rules goes on past a wall and ends at arrival or time", () => {
  const course = new RulesCourse();
  let seed = CITY_TRAIN_FROM;
  do course.reset("recover", ++seed); while (course.variant !== "wall" || !course.body.grounded);
  expect(RULES_TRAIN).not.toContain("miami-slice");
  expect(RULES_TRAIN).toContain(course.slice);
  const keys = new BodyKeys(), b = course.body;
  keys.moveZ = 127;
  let reward = 0, walled = 0;
  while (!course.done) {
    keys.yaw = b.yaw;
    reward += course.step(keys);
    walled += Number(stepOut.wallInto > .25);
  }
  expect(walled).toBeGreaterThan(0);
  expect(course.reason).toBe("timeout");
  expect(course.ticks).toBe(course.limit);
  expect(reward).toBeLessThan(-7);
  expect(touchdownCost(4)).toBe(0);
  expect(touchdownCost(8)).toBe(2);
  expect(touchdownCost(15)).toBe(7);
});

test("practice under the game's rules is mixed in and told its time, metres and course", () => {
  const mix = RULES_TASKS.map(name => Number(name === "far"));
  const env = new CityEnv({ mix, mapSplit: "dev" });
  expect(() => env.reset(new Rng(3))).toThrow();
  env.reset(new Rng(3), rulesDevSeed(1, 0));
  expect("mapId" in env.course && env.course.mapId).toBe("core:las-vegas");
  const critic = new Float32Array(CITY_CRITIC);
  env.observe(new Float32Array(CITY_PLAYER_INPUTS), critic, new Uint8Array(4));
  expect(critic[0]).toBeGreaterThan(1);
  expect(critic[1]).toBeGreaterThan(.5);
  expect(critic[2 + RULES_TASKS.indexOf("far")]).toBe(1);
  expect(critic.slice(2).reduce((a, b) => a + b, 0)).toBe(1);
  env.configure({ mix, mapSplit: "wide" });
  env.reset(new Rng(3));
  const step = env.act(Float32Array.of(0, 0, 0, 0), Int32Array.of(0));
  expect(step.done).toBe(false);
  expect(env.episode().stage).toBe("far");
});

const routePool = new URL("../../" + ROUTE_POOL, import.meta.url);

test.skipIf(!existsSync(routePool))("a route stretch passes real gates by the game's rule and tells the next", () => {
  const route = new RouteCourse(), keys = new BodyKeys();
  let seed = CITY_TRAIN_FROM;
  do route.reset("route-short", ++seed); while (route.course.kind[0] !== GATE_PASS || route.course.n < 2);
  expect(route.slice).not.toBe(ROUTE_DEV);
  expect(route.told.kind).toBe(GOAL_PASS);
  expect(route.told.next).toBe(true);
  const c = route.course, b = route.body;
  b.x = c.gx[0]! - c.nx[0]! * .3;
  b.z = c.gz[0]! - c.nz[0]! * .3;
  b.y = c.gy[0]! - c.h / 2;
  b.vx = c.nx[0]! * 10;
  b.vz = c.nz[0]! * 10;
  b.vy = 0;
  b.grounded = false;
  route.step(keys);
  expect(route.passed).toBe(1);
  expect(route.told.x).toBe(c.gx[1]);
  expect(route.done).toBe(c.n === 1);
});

test.skipIf(!existsSync(routePool))("a dinosaur met alone is fled to 40 m or caught within 2 m, a reaction late", () => {
  const course = new CreatureCourse(), keys = new BodyKeys();
  let seed = CITY_TRAIN_FROM;
  do course.reset("catch", ++seed); while (course.meeting.threat || course.slice !== "flat");
  expect(course.told.other).toBe(-1);
  const m = course.meeting, o = m.opp, b = course.body;
  b.x = o.x; b.z = o.z; b.y = o.y + o.h / 2 - 0.9;
  course.step(keys);
  expect(course.done).toBe(true);
  expect(course.reason).toBe("catch");
  do course.reset("flee-open", ++seed); while (!course.meeting.threat);
  expect(course.told.other).toBe(1);
  let steps = 0;
  while (!course.done && steps++ < 30 * 25) course.step(keys);
  expect(["caught", "away", "none"]).toContain(course.reason);
});
