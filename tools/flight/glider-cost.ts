// What a glider pilot costs: lab scenes played with the flight row timed tick by tick (look steps a decision and a
// tick, ms a tick at the median, 99th and worst), and one pilot alone looking over and over, its heap growth a look.
//
//   taskset -c 2 bun tools/flight/glider-cost.ts [--scenes 4] [--families range,dive] [--alone]

import { heapStats } from "bun:jsc";
import { TICK_DT } from "../../shared/coords.ts";
import { Course, GATE_LAND } from "../../shared/flight/course.ts";
import { GliderCraft } from "../../shared/flight/glider.ts";
import { Budget, Crowd, Pilot } from "../../shared/flight/pilot.ts";
import { STAMINA_UNITS, stepBody } from "../../shared/sim/character.ts";
import { flatWorld } from "../../tests/fixtures/world.ts";
import { buildGlider } from "./glider-lab.ts";
import { GLIDER_FAMILIES, gliderScene, type GliderFamily } from "./glider-scenes.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const pick = (v: number[], q: number): number => v[Math.min(v.length - 1, Math.floor(v.length * q))]!;

/** The flight row's time a tick over lab scenes, and the look steps it took. */
function scenes(families: readonly GliderFamily[], n: number): void {
  const tickMs: number[] = [], tickSteps: number[] = [];
  let steps = 0, decisions = 0;
  for (const f of families) {
    for (let seed = 1; seed <= n; seed++) {
      const b = buildGlider(gliderScene(f, seed), "pilot");
      const flight = b.lab.host.flight, budget = flight.budget;
      const step = flight.step.bind(flight);
      flight.step = (t: number) => {
        const s0 = budget.steps, a = performance.now();
        step(t);
        tickMs.push(performance.now() - a);
        tickSteps.push(budget.steps - s0);
      };
      for (let t = 0; t < b.scene.limit && !b.flyer.pilot.done; t++) b.lab.tick();
      steps += b.flyer.pilot.counts.steps;
      decisions += b.flyer.pilot.counts.decisions;
      b.lab.host.shutdown();
    }
  }
  const ms = [...tickMs].sort((a, b) => a - b), st = [...tickSteps].sort((a, b) => a - b);
  console.log(`scenes ${families.length * n}, ticks ${ms.length}, decisions ${decisions}, steps a decision ${(steps / decisions).toFixed(0)}, steps a tick mean ${(steps / ms.length).toFixed(1)} median ${pick(st, 0.5)} worst ${st[st.length - 1]}`);
  console.log(`flight row a tick: median ${pick(ms, 0.5).toFixed(4)} ms, 99th ${pick(ms, 0.99).toFixed(3)}, worst ${ms[ms.length - 1]!.toFixed(3)}, mean ${(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(4)}; ${((ms.reduce((a, b) => a + b, 0) * 1000) / Math.max(1, steps)).toFixed(2)} µs a look step all in`);
}

/** One pilot alone gliding down to a spot over and over: heap growth over its looks, and each look's time. */
function alone(): void {
  const w = flatWorld(4), p = w.reg.move[w.kind("core:civilian")]!;
  const craft = new GliderCraft(p), course = new Course().fit(p.radius, p.height, craft.cruise, craft.climb, craft.accel);
  course.add(GATE_LAND, 128, w.hf.heightAt(128, 200), 200, 0, 1, 2, 2, 3);
  const pilot = new Pilot(craft, course, p.radius, p.height), crowd = new Crowd(), budget = new Budget();
  pilot.prices = { ...pilot.prices, ...craft.looks };
  const b = pilot.now.body;
  const reset = (): void => {
    b.x = 128;
    b.z = 60;
    b.y = w.hf.heightAt(128, 60) + 30;
    b.vx = b.vy = b.vz = 0;
    b.grounded = false;
    b.glideGear = 1;
    b.glide = 0;
    b.staminaMax = 100;
    b.stamina = 100 * STAMINA_UNITS;
    course.version++;
  };
  const tick = (t: number): void => {
    const vy0 = b.vy, g0 = b.grounded;
    const k = pilot.tick(w, t, crowd, budget);
    stepBody(w, b, k.moveX, k.moveZ, k.yaw, k.pitch, k.buttons, p, TICK_DT);
    craft.after(pilot.now, k.buttons, vy0, g0);
  };
  let t = 0;
  const run = (ticks: number): void => {
    for (let i = 0; i < ticks; i++, t++) {
      if (pilot.done || b.grounded || t % 400 === 0) reset();
      tick(t);
    }
  };
  run(3000);
  Bun.gc(true);
  const before = heapStats().heapSize, looks0 = pilot.counts.decisions, steps0 = pilot.counts.steps;
  const a = performance.now();
  run(6000);
  const ms = performance.now() - a, looks = pilot.counts.decisions - looks0, steps = pilot.counts.steps - steps0;
  const grew = heapStats().heapSize - before;
  console.log(`alone: looks ${looks}, steps ${steps} (${(steps / looks).toFixed(0)} a look), heap grew ${grew} bytes (${(grew / looks).toFixed(1)} a look), ${((ms * 1000) / steps).toFixed(2)} µs a look step all in`);
  const lookMs: number[] = [];
  for (let i = 0; i < 6000; i++, t++) {
    if (pilot.done || b.grounded || t % 400 === 0) reset();
    const d0 = pilot.counts.decisions, s = performance.now();
    tick(t);
    if (pilot.counts.decisions > d0) lookMs.push(performance.now() - s);
  }
  lookMs.sort((x, y) => x - y);
  console.log(`alone: looks ${lookMs.length}: median ${pick(lookMs, 0.5).toFixed(3)} ms, 99th ${pick(lookMs, 0.99).toFixed(3)}, worst ${lookMs[lookMs.length - 1]!.toFixed(3)}`);
}

if (import.meta.main) {
  if (process.argv.includes("--alone")) alone();
  else scenes((arg("--families")?.split(",") ?? [...GLIDER_FAMILIES]) as GliderFamily[], Number(arg("--scenes") ?? 4));
}
