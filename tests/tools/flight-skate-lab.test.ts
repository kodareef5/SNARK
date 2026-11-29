// The skate lab (tools/flight/skate-lab.ts) plays its scenes through the server: a civilian on a board ridden by
// server/flight-skate.ts. A scene must play the same twice, and a rider thrown off must get back on.

import { expect, test } from "bun:test";
import { buildSkate, LAB_BOARDS, playSkate, playSkateBuilt } from "../../tools/flight/skate-lab.ts";
import { skateScene, type SkateScene } from "../../tools/flight/skate-scenes.ts";
import { LAB_TRAITS } from "../../tools/flight/lab.ts";

test("a kerb scene plays the same twice and the pilot pops it without a bail", () => {
  const s = skateScene("kerb", 1);
  const a = playSkate(s, "pilot"), b = playSkate(s, "pilot");
  expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  expect(a.arrived).toBe(true);
  expect(a.bails).toBe(0);
  expect(a.contacts).toBe(0);
});

test("the plain carve rolls into the same kerbs and never arrives", () => {
  const p = playSkate(skateScene("kerb", 1), "base");
  expect(p.arrived).toBe(false);
  expect(p.contacts).toBeGreaterThan(0);
});

test("a rider thrown off against a wall gets back on the board", () => {
  const s: SkateScene = {
    family: "wall", seed: 1, map: { kind: "flat", chunks: 2 }, cars: [], walkers: [], show: false,
    pieces: [-3, 0, 3].map((dx) => ({ id: "core:wall", x: 64 + dx, y: NaN, z: 50, yaw: 0 })),
    start: { x: 64, y: NaN, z: 30, yaw: 0, speed: 9 },
    gates: [{ kind: 0, x: 64, y: 0.9, z: 70, hw: 2, hh: 1.6, radius: 0 }],
    limit: 300, bound: 4, way: 40,
  };
  const b = buildSkate(s, "base");
  try {
    for (let t = 0; t < 150; t++) b.lab.tick();
    expect(b.skater.bails).toBeGreaterThan(0);
    expect(b.skater.reboards).toBeGreaterThan(0);
    expect(b.lab.host.urban.seatedNpc(b.rider)).toBe(true);
  } finally {
    b.lab.host.shutdown();
  }
});

test("a world where nobody skates has nothing ridden and spends nothing", () => {
  const b = buildSkate(skateScene("stop", 1), "pilot");
  try {
    for (let t = 0; t < 10; t++) b.lab.tick();
    const skating = b.lab.host.skating, steps = skating.report().steps;
    expect(steps).toBeGreaterThan(0);
    skating.stop(b.board);
    for (let t = 0; t < 10; t++) b.lab.tick();
    expect(skating.report().boards).toBe(0);
    expect(skating.report().steps).toBe(steps);
  } finally {
    b.lab.host.shutdown();
  }
});

test("a slower board in the content is ridden by its own envelope without a bail", () => {
  const plain = playSkate(skateScene("corner", 3), "pilot"), slow = playSkate(skateScene("corner-board", 3), "pilot");
  expect(slow.arrived).toBe(true);
  expect(slow.bails).toBe(0);
  expect(slow.contacts).toBe(0);
  expect(slow.speedTop!).toBeLessThan(plain.speedTop! - 2);
  expect(slow.kept!).toBeGreaterThan(0.85);
});

test("the ground's grip set by a server's settings leaves the board's riding the same", () => {
  const plain = playSkate(skateScene("corner", 2), "pilot"), grip = playSkate(skateScene("corner-grip", 2), "pilot");
  expect(grip.seconds).toBe(plain.seconds);
  expect(grip.bails).toBe(0);
});

test("a bold rider rides a line faster than a timid one, and neither bails", () => {
  const ride = (name: "bold" | "timid") => {
    LAB_TRAITS.name = name;
    try {
      return playSkate(skateScene("line", 4), "pilot");
    } finally {
      LAB_TRAITS.name = "even";
    }
  };
  const bold = ride("bold"), timid = ride("timid");
  expect(bold.arrived && timid.arrived).toBe(true);
  expect(bold.bails! + timid.bails! + bold.contacts + timid.contacts).toBe(0);
  expect(bold.seconds).toBeLessThan(timid.seconds - 1);
});

test("taking ticks from an earlier manoeuvre's run rides exactly as stepping each", () => {
  const ride = (share: boolean) => {
    const b = buildSkate(skateScene("park", 2), "pilot");
    try {
      b.skater.craft.share = share;
      const p = playSkateBuilt(b, "pilot");
      return { p, shared: b.skater.craft.sharedSteps };
    } finally {
      b.lab.host.shutdown();
    }
  };
  const on = ride(true), off = ride(false);
  expect(off.shared).toBe(0);
  expect(on.shared).toBeGreaterThan(on.p.steps / 10);
  expect(on.p.hash).toBe(off.p.hash);
  expect(JSON.stringify(on.p)).toBe(JSON.stringify(off.p));
});

test("boards ridden at once share the cap, and each in turn comes first to it", () => {
  LAB_BOARDS.n = 4;
  LAB_BOARDS.steps = "200";
  const b = buildSkate(skateScene("line", 1), "pilot");
  try {
    expect(b.laps.length).toBe(3);
    const skating = b.lab.host.skating;
    for (let t = 0; t < 90; t++) {
      b.lab.tick();
      expect(skating.report().lastSteps).toBeLessThanOrEqual(200);
    }
    const looks = [b.skater, ...b.laps.map((l) => l.skater)].map((s) => s.pilot.counts.decisions);
    expect(Math.min(...looks)).toBeGreaterThan(Math.max(...looks) / 2);
  } finally {
    LAB_BOARDS.n = 1;
    LAB_BOARDS.steps = "";
    b.lab.host.shutdown();
  }
});

test("a bold rider who leaves its trick for a carve in the air still lands Perfect", () => {
  LAB_TRAITS.name = "bold";
  try {
    const p = playSkate(skateScene("rail", 1), "pilot");
    expect(p.arrived).toBe(true);
    expect(p.grades![0]!).toBeGreaterThan(0);
    expect(p.grades![1]! + p.grades![2]!).toBe(0);
  } finally {
    LAB_TRAITS.name = "even";
  }
});

test("a board probes its plan on a clear line at half the steps, and rides stairs safe", () => {
  const ride = (family: "line" | "stairs", probe: boolean) => {
    const b = buildSkate(skateScene(family, 3), "pilot");
    try {
      if (!probe) b.skater.pilot.prices = { ...b.skater.pilot.prices, probe: 0 };
      const p = playSkateBuilt(b, "pilot");
      return { p, probes: b.skater.pilot.counts.probes };
    } finally {
      b.lab.host.shutdown();
    }
  };
  const line = ride("line", true), full = ride("line", false);
  expect(line.p.arrived && full.p.arrived).toBe(true);
  expect(line.probes).toBeGreaterThan(0);
  expect(line.p.steps).toBeLessThan(full.p.steps / 2);
  const stairs = ride("stairs", true);
  expect(stairs.p.arrived).toBe(true);
  expect(stairs.p.bails).toBe(0);
});
