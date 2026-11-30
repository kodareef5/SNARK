import { expect, test } from "bun:test";
import { CAST_CATALOGUE } from "../../content/cast/index.ts";
import { Cast } from "../../server/cast/engine.ts";
import { CastStage, type StagePlayer } from "../../server/cast/stage.ts";
import { DEFAULT_SETTINGS } from "../../shared/cast/state.ts";
import { FakeBodies } from "../fixtures/castbodies.ts";
import { BLOCK, CastCity } from "../fixtures/castworld.ts";

const HOME = { x: 3 * BLOCK + 64, z: 3 * BLOCK + 64 };

function crossing(asleep = false) {
  const city = new CastCity();
  const cast = new Cast(city, CAST_CATALOGUE, 11, ["walk"], { ...DEFAULT_SETTINGS, enabled: false });
  const bodies = new FakeBodies(city);
  const stage = new CastStage(cast, bodies, 5);
  const players: StagePlayer[] = [];
  cast.stage = stage;
  stage.logging = true;
  city.people = players;
  const t = { city, cast, bodies, stage, players };
  t.city.blocked = () => false;
  t.bodies.awake = () => !asleep;
  t.players.push({ x: HOME.x, z: HOME.z, name: "Ana" });
  const start = { x: HOME.x - 42, z: HOME.z }, stop = { x: HOME.x + 42, z: HOME.z };
  t.cast.spots.add({ ...start, tags: ["plaza"], cap: 4 });
  t.cast.spots.add({ ...stop, tags: ["parking"], cap: 4, name: "Market lot" });
  t.cast.scenes.set("test:crossing", {
    id: "test:crossing", name: "Crossing", about: "", place: { tags: ["plaza"] },
    roles: [{ role: "walker", archetypes: ["cast:pedestrian"], count: [1, 1] }],
    script: { walker: [{ do: "goto", to: { spot: "parking" } }, { do: "say", line: "arrived" }, { do: "wait", s: [120, 120] }, { do: "leave" }] },
    lines: { arrived: ["Made my delivery."] }, tags: ["calm"], needs: ["walk"], weight: 0, cooldown: 0, most: 400,
  });
  const s = t.cast.play("test:crossing", start, { now: true })!;
  const step = () => {
    t.city.t++;
    t.stage.step(t.players);
    if (!asleep) t.bodies.move();
  };
  step();
  const pid = s.parts[0]!.pid!;
  const hazard = (x: number, z: number, radius: number) => {
    t.cast.world.exposure = (a, b = a) => {
      const dx = b.x - a.x, dz = b.z - a.z;
      const u = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
      return Math.max(0, radius - Math.hypot(a.x + dx * u - x, a.z + dz * u - z));
    };
  };
  return { ...t, start, stop, s, step, pid, hazard };
}

for (const asleep of [false, true]) {
  test(`a ${asleep ? "sleeping" : "walking"} courier takes a detour and reaches the same stop`, () => {
    const t = crossing(asleep);
    t.hazard(HOME.x, HOME.z, 18);
    let nearest = Infinity;
    for (let i = 0; i < 2700; i++) {
      t.step();
      const p = t.bodies.at(t.pid)!;
      nearest = Math.min(nearest, Math.hypot(p.x - HOME.x, p.z - HOME.z));
      if (t.bodies.said.some(l => l.includes("Made my delivery."))) break;
    }
    expect(nearest).toBeGreaterThanOrEqual(17.9);
    expect(t.bodies.said.filter(l => l.includes("turrets") || l.includes("Turrets"))).toHaveLength(1);
    expect(t.bodies.said.some(l => l.includes("Made my delivery."))).toBe(true);
    const at = t.bodies.at(t.pid)!;
    expect(Math.hypot(at.x - t.stop.x, at.z - t.stop.z)).toBeLessThan(1.5);
  });
}

test("a stop that becomes defended sends the courier to another lot", () => {
  const t = crossing();
  for (let i = 0; i < 30; i++) t.step();
  t.hazard(t.stop.x, t.stop.z, 12);
  const other = { x: HOME.x - 25, z: HOME.z + 45 };
  t.cast.spots.add({ ...other, tags: ["parking"], cap: 2, name: "North lot" });
  for (let i = 0; i < 1500 && !t.bodies.said.some(l => l.includes("Made my delivery.")); i++) t.step();
  const at = t.bodies.at(t.pid)!;
  expect(Math.hypot(at.x - other.x, at.z - other.z)).toBeLessThan(1.5);
  expect(t.bodies.said.some(l => l.includes("North lot"))).toBe(true);
});

test("closing every approach ends the trip without completing the delivery", () => {
  const t = crossing();
  t.hazard(t.stop.x, t.stop.z, 16);
  for (let i = 0; i < 150; i++) t.step();
  expect(t.s.phase).toBe("done");
  expect(t.bodies.said.some(l => l.includes("Made my delivery."))).toBe(false);
  expect(t.stage.log.filter(l => l.what === "out" && l.seen)).toHaveLength(0);
});
