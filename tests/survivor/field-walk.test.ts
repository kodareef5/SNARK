// Bodies against a shell that bars them (shared/sim/field-set.ts): none crosses from outside to inside, whatever it is
// and however it moves; one inside may walk out and not come back; a body can stand on the cap. The last is the whole
// game, predicted.

import { expect, test } from "bun:test";
import { TICK_DT, TICK_RATE } from "../../shared/coords.ts";
import { BTN_CROUCH, BTN_JUMP, BTN_SPRINT, Body, JET_CUIRASS, MODE_FLY, MODE_FLYER, MODE_SWIM, MODE_WALK, stanceHeight, stepBody, type MoveParams } from "../../shared/sim/character.ts";
import { FIELD_BAR_IN, FIELD_STOP_IN } from "../../shared/sim/field-flags.ts";
import { FIELD_SKIN } from "../../shared/sim/field-set.ts";
import { Fields, RULE_TEAM, bodyFields } from "../../shared/sim/fields.ts";
import { Rng } from "../../shared/rng.ts";
import { Heightfield, TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { camp, pos, walk } from "../kit/kit.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";
import { coreRegistry, flatWorld, wrap, type TestWorld } from "../fixtures/world.ts";

const R = 12;
/** Ticks of hostile pressing in all, shared among the species and modes. */
const TICKS = 30000;

/** A table with one shell of team 7 at the middle of a world four chunks wide, standing from tick 0. */
function shell(): Fields {
  const f = new Fields(4, 4);
  f.add(128, 0, 128, R, 7, RULE_TEAM, FIELD_BAR_IN | FIELD_STOP_IN, -8);
  return f;
}

/** Metres from the shell's middle to the body's capsule axis, less the shell and the body's radius: below 0 is inside. */
function gap(f: Fields, b: Body, p: MoveParams, tick: number): number {
  const r = p.radius, h = stanceHeight(p, b.stance);
  const lo = b.y + r, hi = h > r + r ? b.y + h - r : lo;
  const ty = Math.min(hi, Math.max(lo, f.y[0]!));
  return Math.hypot(b.x - f.x[0]!, ty - f.y[0]!, b.z - f.z[0]!) - f.radiusAt(0, tick) - r;
}

function waterWorld(): TestWorld {
  const dims = { chunksX: 4, chunksZ: 4 };
  const hf = new Heightfield(dims, TERRAIN_CELL, -32, 1 / 256);
  for (let j = 0; j < hf.nz; j++) for (let i = 0; i < hf.nx; i++) hf.setSample(i, j, -6);
  hf.seaLevel = 8;
  return wrap(dims, hf, coreRegistry());
}

type Mode = "walk" | "swim" | "fly" | "flyer" | "jet";

/** Presses a body of `kind` at the shell from outside for `ticks`, seeded, and gives the least gap it ever had. */
function press(w: TestWorld, f: Fields, kind: number, mode: Mode, ticks: number, seed: number): number {
  const reg = w.reg;
  const p = reg.move[kind]!;
  const rng = new Rng(seed);
  const b = new Body();
  b.kind = kind;
  const a0 = rng.range(0, Math.PI * 2);
  const d0 = R + p.radius + rng.range(2, 12);
  b.x = 128 + Math.sin(a0) * d0;
  b.z = 128 + Math.cos(a0) * d0;
  b.y = mode === "fly" || mode === "flyer" ? rng.range(0, R + 4) : mode === "swim" ? 2 : 0;
  b.mode = mode === "swim" ? MODE_SWIM : mode === "fly" ? MODE_FLY : mode === "flyer" ? MODE_FLYER : MODE_WALK;
  if (mode === "jet") b.jetGear = JET_CUIRASS;
  b.glideGear = 1;
  let least = Infinity;
  for (let t = 1; t <= ticks; t++) {
    // Mostly straight at the middle, now and then aslant, with jumps, sprints and crouches.
    const toward = Math.atan2(128 - b.x, 128 - b.z) + rng.range(-0.9, 0.9);
    const yaw = Math.round((toward / (Math.PI * 2)) * 65536) & 0xffff;
    const pitch = Math.round(rng.range(-6000, 6000));
    const buttons = (rng.float() < 0.1 ? BTN_JUMP : 0) | (rng.float() < 0.5 ? BTN_SPRINT : 0) | (rng.float() < 0.05 ? BTN_CROUCH : 0);
    w.fields = bodyFields(f, b.x, b.y, b.z, reg.bodyHeight[kind]!, reg.bodyRadius[kind]!, b.vx, b.vy, b.vz, t, 1, null);
    stepBody(w, b, rng.int(3) === 0 ? rng.int(255) - 127 : 0, 127, yaw, pitch, buttons, p, TICK_DT);
    w.fields = null;
    least = Math.min(least, gap(f, b, p, t));
  }
  return least;
}

test("no body of any species, in any way it moves, crosses into a shell it does not pass", () => {
  const land = flatWorld(4);
  const water = waterWorld();
  const reg = land.reg;
  const runs: [number, Mode][] = [];
  for (let k = 0; k < reg.defs.length; k++) {
    const d = reg.defs[k];
    if (d?.type !== "species" || !reg.move[k] || reg.vehicle[k]) continue;
    runs.push([k, "walk"], [k, "swim"]);
    if (reg.move[k]!.flies) runs.push([k, "flyer"]);
  }
  const survivor = land.kind("core:survivor");
  runs.push([survivor, "fly"], [survivor, "jet"], [survivor, "jet"]);
  // A larger roster must still give slow swimmers time to reach the shell.
  const each = Math.max(12 * TICK_RATE, Math.ceil(TICKS / runs.length));
  let worst = Infinity;
  let worstAt = "";
  let touched = 0;
  runs.forEach(([k, mode], n) => {
    const least = press(mode === "swim" ? water : land, shell(), k, mode, each, 1000 + n);
    if (least < 0.05) touched++;
    if (least < worst) [worst, worstAt] = [least, `${reg.ids[k]} ${mode}`];
  });
  expect(runs.length * each).toBeGreaterThanOrEqual(TICKS);
  // Most came right up against it.
  expect(touched).toBeGreaterThan(runs.length * 0.8);
  expect(`${worstAt} ${worst >= -2 * FIELD_SKIN}`).toBe(`${worstAt} true`);
});

test("a growing shell carries a body pressing it outward, and swallows none", () => {
  const w = flatWorld(4);
  const f = shell();
  f.resize(0, R + 6, 1, 30);
  const least = press(w, f, w.kind("core:survivor"), "walk", 600, 7);
  expect(least).toBeGreaterThanOrEqual(-2 * FIELD_SKIN);
});

test("a body inside walks out, and may not walk back in", () => {
  const w = flatWorld(4);
  const f = shell();
  const p = w.reg.move[w.kind("core:survivor")]!;
  const b = new Body();
  b.kind = w.kind("core:survivor");
  b.x = 128 + 4;
  b.z = 128;
  const go = (yaw: number, ticks: number, from: number): void => {
    for (let t = from; t < from + ticks; t++) {
      w.fields = bodyFields(f, b.x, b.y, b.z, 1.8, p.radius, b.vx, b.vy, b.vz, t, 1, null);
      stepBody(w, b, 0, 127, yaw, 0, 0, p, TICK_DT);
      w.fields = null;
    }
  };
  // East, out through the shell, then west, back at it.
  go(16384, 120, 1);
  expect(gap(f, b, p, 120)).toBeGreaterThan(0);
  go(49152, 200, 121);
  expect(gap(f, b, p, 320)).toBeGreaterThanOrEqual(-2 * FIELD_SKIN);
  expect(gap(f, b, p, 320)).toBeLessThan(0.1);
});

test("a body dropped on a shell stands on its cap and walks off it", () => {
  const w = flatWorld(4);
  const f = shell();
  const p = w.reg.move[w.kind("core:survivor")]!;
  const b = new Body();
  b.kind = w.kind("core:survivor");
  b.x = 128.5;
  b.z = 128;
  b.y = R + 3;
  for (let t = 1; t <= 90; t++) {
    w.fields = bodyFields(f, b.x, b.y, b.z, 1.8, p.radius, b.vx, b.vy, b.vz, t, 1, null);
    stepBody(w, b, 0, 0, 0, 0, 0, p, TICK_DT);
    w.fields = null;
  }
  expect(b.grounded).toBe(true);
  expect(b.y).toBeGreaterThan(R - 0.2);
  expect(gap(f, b, p, 90)).toBeGreaterThanOrEqual(-2 * FIELD_SKIN);
});

test("a survivor walking at a stranger's shell stops outside it, predicted", () => {
  const mod = fieldsModule();
  const { h, ada, at } = camp({ host: { modules: [mod.def] } });
  const m = mod.heard.m!;
  const c = { x: at.x + 20, y: at.y, z: at.z };
  const id = m.fields.raise(strangerShell(c.x, c.y, c.z, 10));
  expect(typeof id).toBe("number");
  h.run(1000);
  const before = ada.stats.corrections;
  walk(h, ada, { x: c.x, z: c.z }, 8);
  const d = Math.hypot(pos(h, ada).x - c.x, pos(h, ada).z - c.z);
  expect(d).toBeGreaterThan(10);
  expect(d).toBeLessThan(11);
  expect(ada.stats.corrections - before).toBe(0);
});
