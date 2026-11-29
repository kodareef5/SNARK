import { expect, test } from "bun:test";
import { SportPreview } from "../../client/core/sport-preview.ts";
import { Settings, SETTING_ROWS } from "../../client/core/settings.ts";
import { RemoteSample } from "../../client/core/session.ts";
import type { AppFrame } from "../../client/core/frame.ts";
import { makeHandle } from "../../shared/ids.ts";
import { Body } from "../../shared/sim/character.ts";
import { ACT_HOLD } from "../../shared/sim/weapon.ts";
import { CUE_DEAD } from "../../shared/anim/pose.ts";
import { flatWorld } from "../fixtures/world.ts";

function court() {
  const world = flatWorld(),
    reg = world.reg,
    settings = new Settings(),
    remote = new RemoteSample();
  const own = new Body();
  own.held = world.kind("core:basketball");
  own.x = own.z = 20;
  own.act = ACT_HOLD;
  const controls = { yaw: 0, pitch: 0 },
    dots: number[][] = [],
    hints: number[] = [];
  const session = {
    own,
    weaponsAllowed: true,
    command: (_op: number, write: (w: { u32(h: number): void }) => void) => {
      write({ u32: (h) => hints.push(h) });
      return 1;
    },
  };
  const render = new SportPreview();
  const frame = {
    world,
    reg,
    settings,
    session,
    controls,
    remote,
    eyeNow: 1.62,
    holding: -1,
    alive: true,
    nowMs: 0,
    scene: { predicted: { arcPoint: (x: number, y: number, z: number, end: boolean) => dots.push([x, y, z, Number(end)]) } },
  };
  const person = (i: number, x: number, z: number, kind = "core:survivor") => {
    remote.id[i] = i + 3;
    remote.gen[i] = 1;
    remote.kind[i] = world.kind(kind);
    remote.x[i] = x;
    remote.z[i] = z;
    remote.count = Math.max(remote.count, i + 1);
    return makeHandle(remote.id[i]!, 1);
  };
  const draw = () => {
    dots.length = 0;
    frame.nowMs += 50;
    render.step(frame as unknown as AppFrame);
  };
  return { draw, settings, person, dots, hints, remote, controls, world };
}

test("the arc ends at the floor or first wall and can be hidden independently", () => {
  const { draw, settings, dots, hints, world } = court();
  draw();
  expect(dots.length).toBeGreaterThan(2);
  expect(dots.at(-1)![1]).toBeCloseTo(0.12, 3);
  expect(dots.at(-1)![3]).toBe(1);
  world.structs.add(world.kind("core:wall"), 20, 1.5, 23, 0, 0, 1);
  draw();
  expect(dots.at(-1)![2]).toBeLessThan(23);
  expect(dots.at(-1)![1]).toBeGreaterThan(0.8);
  settings.sportArc = false;
  draw();
  expect(dots).toHaveLength(0);
  expect(hints).toHaveLength(0);
});

test("a pass beside a survivor continues until actual contact", () => {
  const { draw, dots, person } = court();
  person(0, 20.65, 24);
  draw();
  expect(dots.at(-1)![2]).toBeGreaterThan(24);
  expect(dots.at(-1)![1]).toBeCloseTo(0.12, 3);
  person(0, 20, 24);
  draw();
  expect(dots.at(-1)![2]).toBeLessThan(24);
  expect(dots.at(-1)![1]).toBeGreaterThan(0.8);
});

test("assist keeps a live target near the reticle with the arc hidden", () => {
  const { draw, settings, dots, hints, person, remote, controls, world } = court();
  const farther = person(0, 20.43, 25),
    near = person(1, 20.13, 25);
  settings.sportArc = false;
  settings.sportAssist = true;
  draw();
  expect(hints.at(-1)).toBe(near);
  controls.yaw = 0.09;
  draw();
  expect(hints.at(-1)).toBe(near);
  remote.cue[1] = CUE_DEAD;
  draw();
  expect(hints.at(-1)).toBe(farther);
  world.structs.add(world.kind("core:wall"), 20, 1.5, 23, 0, 0, 1);
  draw();
  expect(hints.at(-1)).toBe(0);
  expect(dots).toHaveLength(0);
  expect(controls).toEqual({ yaw: 0.09, pitch: 0 });
});

test("players can save either throw preference on its own", () => {
  const s = new Settings();
  s.restoreInterface('{"version":2}');
  expect([s.sportArc, s.sportAssist]).toEqual([true, false]);
  for (const label of ["Ball aim assist", "Ball trajectory"]) {
    SETTING_ROWS.find((row) => row.label === label)!.step(s, 1);
    const restored = new Settings();
    restored.restoreInterface(s.interfacePreferences());
    expect([restored.sportArc, restored.sportAssist]).toEqual([s.sportArc, true]);
  }
});
