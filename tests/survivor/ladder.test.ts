import { expect, test } from "bun:test";
import { TICK_DT } from "../../shared/coords.ts";
import { Body, stepBody, type MoveParams } from "../../shared/sim/character.ts";
import { type MapStatic } from "../../shared/world/mapfile.ts";
import { ground } from "../fixtures/led-suit.ts";
import { camp, pilot, pos, until } from "../kit/kit.ts";

function climb(height = 1, cap = false, material = "wood", reverse = false) {
  const pieces: MapStatic[] = [];
  const yaw = reverse ? 49152 : 32768;
  const point = (offset: number) => reverse ? { x: 134 + offset, z: 40 } : { x: 128, z: 46 + offset };
  for (let i = 0; i < height; i++) {
    pieces.push({ kind: "core:wall", ...point(0), y: 1.5 + i * 3, yaw });
    pieces.push({ kind: "core:ladder_" + material, ...point(0), y: 1.5 + i * 3, yaw });
  }
  pieces.push({ kind: "core:ceiling", ...point(1.5), y: height * 3 - .1, yaw });
  if (cap) pieces.push({ kind: "core:ceiling", ...point(-1.5), y: height * 3 - .1, yaw });
  const made = camp({ place: ground(pieces) }), { h, ada } = made;
  const p = pilot(h, ada);
  p.yaw = reverse ? Math.PI / 2 : 0;
  return { ...made, p, point };
}

for (const material of ["wood", "metal"]) test("A survivor climbs stacked " + material + " ladders, hangs and steps onto the deck without a correction", () => {
  const { h, ada, p } = climb(2, false, material, material === "metal");
  try {
    h.run(500);
    const before = ada.stats.corrections;
    p.moveZ = 1;
    expect(until(h, () => pos(h, ada).y > 1.4, 5)).toBe(true);
    p.moveZ = 0;
    h.run(300);
    const y = pos(h, ada).y;
    h.run(600);
    expect(pos(h, ada).y).toBeCloseTo(y, 3);
    p.moveZ = 1;
    expect(until(h, () => pos(h, ada).y >= 6, 4)).toBe(true);
    h.run(500);
    p.moveZ = 0;
    h.run(500);
    expect(pos(h, ada).y).toBeCloseTo(6, 1);
    expect(ada.stats.corrections - before).toBe(0);
    p.moveZ = -1;
    expect(until(h, () => pos(h, ada).y < 3, 5)).toBe(true);
    expect(pos(h, ada).y).toBeGreaterThan(2.8);
    p.moveZ = 0;
    h.run(500);
    expect(pos(h, ada).y).toBeGreaterThan(1.5);
    p.moveZ = -1;
    expect(until(h, () => pos(h, ada).y < .1, 4)).toBe(true);
    expect(ada.stats.corrections - before).toBe(0);
  } finally { h.host.shutdown(); }
});

test("A civilian pressed against a ladder stays on the ground", () => {
  const { h, ada } = climb(1);
  try {
    h.run(500);
    const w = h.world, at = pos(h, ada), kind = (id: string) => w.reg.index.get(id)!;
    // Both start a metre short of the rungs and press forward for three seconds.
    const press = (p: MoveParams) => {
      const b = new Body();
      b.x = at.x; b.y = at.y; b.z = 44.5; b.grounded = true;
      let top = b.y;
      for (let i = 0; i < 90; i++) { stepBody(w, b, 0, 127, 0, 0, 0, p, TICK_DT); top = Math.max(top, b.y); }
      return { rise: top - at.y, z: b.z };
    };
    expect(press(w.reg.move[kind("core:survivor")]!).rise).toBeGreaterThan(1.4);
    const civilian = press(w.reg.move[kind("core:civilian")]!);
    expect(civilian.z).toBeGreaterThan(45);
    expect(civilian.rise).toBeLessThan(.3);
  } finally { h.host.shutdown(); }
});

test("A ceiling stops the climber, and turning away releases the ladder", () => {
  const { h, ada, p } = climb(1, true);
  try {
    p.moveZ = 1;
    h.run(4000);
    expect(pos(h, ada).y).toBeGreaterThan(.5);
    expect(pos(h, ada).y).toBeLessThan(1.4);
    p.yaw = Math.PI;
    h.run(800);
    expect(pos(h, ada).y).toBeCloseTo(0, 1);
  } finally { h.host.shutdown(); }
});

test("Autopilot walks to the foot, takes both ladders to a deck and climbs back down", () => {
  const { h, ada, point } = climb(2);
  try {
    const { led } = h.host, c = h.client(ada)!;
    const to = (offset: number, y: number) => {
      expect(led.take(c)).toBe("");
      const { x, z } = point(offset);
      expect(led.go(c, x, y, z, { fly: false, reach: 1 })).toBe("");
      let fastest = 0;
      const arrived = () => {
        if (pos(h, ada).z > 45) fastest = Math.min(fastest, h.world.ents.vy[c.ent]!);
        return !led.has(c);
      };
      expect(until(h, arrived, 20)).toBe(true);
      expect(pos(h, ada).y).toBeCloseTo(y, 1);
      expect(Math.abs(pos(h, ada).z - z)).toBeLessThan(1);
      expect(fastest).toBeGreaterThan(-4);
    };
    expect(led.stairs(c, 16)).toHaveLength(1);
    to(1.5, 6);
    to(-5, 0);
  } finally { h.host.shutdown(); }
});

test("Autopilot does not offer the way up under a solid ceiling", () => {
  const { h, ada } = climb(1, true);
  try {
    expect(h.host.led.stairs(h.client(ada)!, 16)).toHaveLength(0);
  } finally { h.host.shutdown(); }
});

test("The back of the wall is not a second ladder", () => {
  const { h, ada } = camp({ place: ground([
    { kind: "core:wall", x: 128, y: 1.5, z: 46, yaw: 0 },
    { kind: "core:ladder_wood", x: 128, y: 1.5, z: 46, yaw: 0 },
  ]) });
  try {
    pilot(h, ada).moveZ = 1;
    h.run(3500);
    expect(pos(h, ada).y).toBeCloseTo(0, 2);
    expect(pos(h, ada).z).toBeLessThan(46);
  } finally { h.host.shutdown(); }
});

test("A broken stack is not a route between floors", () => {
  const pieces: MapStatic[] = [1.5, 4.5, 7.5].map(y => ({ kind: "core:wall", x: 128, y, z: 46, yaw: 32768 }));
  for (const y of [1.5, 7.5]) pieces.push({ kind: "core:ladder_wood", x: 128, y, z: 46, yaw: 32768 });
  pieces.push({ kind: "core:ceiling", x: 128, y: 8.9, z: 47.5, yaw: 0 });
  const { h, ada } = camp({ place: ground(pieces) });
  try {
    expect(h.host.led.stairs(h.client(ada)!, 16)).toHaveLength(0);
    pilot(h, ada).moveZ = 1;
    h.run(3500);
    expect(pos(h, ada).y).toBeLessThan(3.4);
  } finally { h.host.shutdown(); }
});
