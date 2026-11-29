// Cast's drivers drive as they mean to: in a hurry to a police call, getting away from trouble, parking where they stop.
import { expect, test } from "bun:test";
import { kerbSpot, type StagePlayer } from "../../server/cast/stage.ts";
import { INTENTS, styleOf } from "../../server/cast/style.ts";
import type { Mover } from "../../server/cast/world.ts";
import type { Story } from "../../shared/cast/state.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { BLOCK, CastCity } from "../fixtures/castworld.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";

/** Flat open ground with Ana on it, and a story of a scene woken by hand 50 m off. */
function wake(scene: string, choices: Record<string, string> = {}) {
  const h = new Harness({ entityRadius: 1 }, 5, 30, { cast: { enabled: false, hostility: 0 }, wakeRadius: 1, map: writeMap(flatMap(8)) });
  const ana = h.join("Ana");
  h.run(1500);
  const cast = h.host.cast, c = h.client(ana)!;
  const x = c.body.x + 40, z = c.body.z + 30;
  const spot = cast.cast.spots.add({ x, z, tags: ["parking", "road"], cap: 4 });
  const s: Story = { id: "t", scene, spot, x, z, region: cast.cast.spots.regionAt(x, z), phase: "planned", parts: [], choices, slots: {}, for: [], engaged: [], importance: 0, made: 0, since: 0, planned: 0, history: [] };
  cast.cast.stories.set(s.id, s);
  cast.cast.wake(s, h.world.tick, [{ name: "Ana", x: c.body.x, z: c.body.z }]);
  const players = (): StagePlayer[] => [{ name: "Ana", x: c.body.x, z: c.body.z }];
  return { h, cast, c, s, players };
}

/** The pid of the first body of a role, once it has one. */
const pidOf = (s: Story, role: string) => s.parts.find((p) => p.role === role && p.pid !== undefined)?.pid;

test("a police call hurries all the way and each car pulls up at its own place", () => {
  const { h, cast, s, players } = wake("cast:police_response", { mood: "secure" });
  try {
    const seen: string[] = [];
    const spots = new Map<number, { x: number; z: number }>();
    h.run(60_000, () => {
      cast.stage.step(players());
      for (const p of s.parts) {
        const d = p.pid === undefined ? null : cast.stage.driverOf(p.pid);
        if (!d?.route) continue;
        if (!seen.includes(d.style.intent)) seen.push(d.style.intent);
        if (d.spot && !spots.has(p.pid!)) spots.set(p.pid!, { x: d.spot.x, z: d.spot.z });
      }
    });
    // It never slows to park neatly: it stops as it came, and cruises off when the officers are done.
    expect([seen[0], seen.includes("park")]).toEqual(["hurry", false]);
    // Open ground has no kerb: one stops at the place itself, the other in line short of it, a car and more apart.
    const [near, far] = [...spots.values()].sort((p, q) => Math.hypot(p.x - s.x, p.z - s.z) - Math.hypot(q.x - s.x, q.z - s.z));
    expect(Math.hypot(near!.x - s.x, near!.z - s.z)).toBeLessThan(0.01);
    expect(Math.hypot(far!.x - near!.x, far!.z - near!.z)).toBeGreaterThan(5);
    expect(cast.stage.counts.arrived).toBe(2);
  } finally {
    h.host.shutdown();
  }
});

test("a driver picking someone up cruises, then parks at its spot facing as it came", () => {
  const { h, cast, s, players } = wake("cast:drive_to_meet");
  try {
    const seen: string[] = [];
    let spot: { x: number; z: number; yaw: number; back: boolean } | null = null, yaw = 0;
    h.run(60_000, () => {
      cast.stage.step(players());
      const pid = pidOf(s, "driver"), d = pid === undefined ? null : cast.stage.driverOf(pid);
      if (!d?.route) return;
      if (seen.at(-1) !== d.style.intent) seen.push(d.style.intent);
      if (!spot && d.spot) {
        spot = d.spot;
        const e = h.host.records.entOf.get(s.parts.find((p) => p.role === "driver")!.pid!)!;
        yaw = (h.world.ents.yaw[e]! / 65536) * 2 * Math.PI;
      }
    });
    expect(seen.slice(0, 2)).toEqual(["cruise", "park"]);
    expect([Math.round(spot!.x - s.x), Math.round(spot!.z - s.z), spot!.back]).toEqual([0, 0, false]);
    expect(Math.abs(Math.atan2(Math.sin(spot!.yaw - yaw), Math.cos(spot!.yaw - yaw)))).toBeLessThan(Math.PI / 2);
  } finally {
    h.host.shutdown();
  }
});

/** A pick-up driver at its wheel, driving where Ana sees it, hurt by `by` (or no survivor): what it drives off with. */
function hurtAtTheWheel(by: string | null) {
  const { h, cast, c, s, players } = wake("cast:drive_to_meet");
  let pid: number | undefined;
  const driving = () => {
    pid = pidOf(s, "driver");
    const at = pid === undefined ? null : h.host.cast.stage.driverOf(pid)?.route && cast.cast.world.players().length ? cast.stage.list().find((b) => b.pid === pid) : null;
    const e = at ? h.host.records.entOf.get(pid!) : undefined;
    return e !== undefined && cast.cast.world.seen(h.world.ents.x[e]!, h.world.ents.z[e]!);
  };
  for (let n = 0; n < 600 && !driving(); n++) h.run(100, () => cast.stage.step(players()));
  expect(driving()).toBe(true);
  cast.stage.attacked(pid!, by, players());
  h.run(3000, () => cast.stage.step(players()));
  return { h, c, d: cast.stage.driverOf(pid!)!, cast };
}

test("a driver fleeing a survivor who hurt it drives off getting away from that one", () => {
  const { h, c, d, cast } = hurtAtTheWheel("Ana");
  try {
    expect(cast.stage.counts.fled).toBeGreaterThan(0);
    expect(d.style.intent).toBe("getaway");
    expect(Math.hypot(d.quarry!.x - c.body.x, d.quarry!.z - c.body.z)).toBeLessThan(0.5);
  } finally {
    h.host.shutdown();
  }
});

test("a driver fleeing trouble no survivor made drives off in a hurry", () => {
  const { h, d } = hurtAtTheWheel(null);
  try {
    expect([d.style.intent, d.quarry]).toEqual(["hurry", null]);
  } finally {
    h.host.shutdown();
  }
});

/** The test city with a parked car or two. */
class ParkedCity extends CastCity {
  cars: Mover[] = [];
  movers(x: number, z: number, r: number): readonly Mover[] {
    return this.cars.filter((m) => Math.abs(m.x - x) <= r && Math.abs(m.z - z) <= r);
  }
}

test("a car parks at the kerb nearest its goal, along the road, past parked cars", () => {
  const w = new ParkedCity();
  // A goal on the sidewalk east of the road along z at x 384 to 392.
  const gx = 3 * BLOCK + 10, gz = 3 * BLOCK + 60;
  const car = { x: gx, z: gz - 30, yaw: 0.1, speed: 5 };
  const a = kerbSpot(w, gx, gz, car)!;
  expect(Math.abs(a.x - (3 * BLOCK + 8 - 0.9 - 0.3))).toBeLessThan(0.3);
  expect(Math.abs(a.z - gz)).toBeLessThan(3);
  expect([a.yaw, a.back]).toEqual([0, false]);
  // Coming the other way it faces the other way.
  expect(Math.cos(kerbSpot(w, gx, gz, { ...car, yaw: Math.PI - 0.1 })!.yaw)).toBeCloseTo(-1, 6);
  // A car parked there: the place is past it, or across the road.
  w.cars.push({ x: a.x, z: a.z, vx: 0, vz: 0, r: 0.9, car: true, yaw: 0, halfLength: 2 });
  const b = kerbSpot(w, gx, gz, car)!;
  expect(Math.abs(b.z - a.z) >= 4.5 || Math.abs(b.x - a.x) > 3).toBe(true);
  expect(Math.hypot(b.x - gx, b.z - gz)).toBeLessThan(16);
  // No road within reach: none.
  expect(kerbSpot(w, 3 * BLOCK + 64, 3 * BLOCK + 64, car)).toBeNull();
});

test("a character's traits reach its style: bold wishes more pace than timid", () => {
  const bold = { calm: 0.5, social: 0.5, bold: 0.95, playful: 0.5 }, timid = { ...bold, bold: 0.05 };
  for (const intent of INTENTS) for (const seed of [1, 77, 4096]) {
    expect(styleOf(intent, seed, bold).wish).toBeGreaterThan(styleOf(intent, seed, timid).wish);
    expect(styleOf(intent, seed, bold).limit).toBeGreaterThan(styleOf(intent, seed, timid).limit);
  }
  // Its seed is its own: two people of one character drive a little differently.
  expect(styleOf("cruise", 1, bold).wish).not.toBe(styleOf("cruise", 2, bold).wish);
});
