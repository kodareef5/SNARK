// Heap growth over many ticks of one suit pilot alone on a flat world with a few posts: its looks should allocate nothing.
//
//   taskset -c 2 bun tools/flight/alloc.ts
import { heapStats } from "bun:jsc";
import { TICK_DT } from "../../shared/coords.ts";
import { Course, GATE_PASS } from "../../shared/flight/course.ts";
import { Budget, Crowd, Pilot } from "../../shared/flight/pilot.ts";
import { SuitCraft } from "../../shared/flight/suit.ts";
import { JET_FULL_SUIT, stepBody } from "../../shared/sim/character.ts";
import { flatWorld } from "../../tests/fixtures/world.ts";
const w = flatWorld(4), p = w.reg.move[w.kind("core:civilian")]!;
const post = w.kind("core:pillar");
for (let i = 0; i < 8; i++) { w.structs.add(post, 60 + i * 15, 3, 120 + (i % 2 ? 4 : -4), 0, 0, 1000); }
const craft = new SuitCraft(p), course = new Course().fit(p.radius, p.height, craft.cruise, craft.climb, craft.accel);
for (let i = 0; i < 8; i++) course.add(GATE_PASS, 60 + i * 15, 4, 120, 1, 0, 2.5, 2, 0);
const pilot = new Pilot(craft, course, p.radius, p.height), crowd = new Crowd(), budget = new Budget();
const b = pilot.now.body;
const reset = () => { b.x = 40; b.y = 3; b.z = 120; b.vx = b.vy = b.vz = 0; b.grounded = false; b.jetGear = JET_FULL_SUIT; b.jetSpent = 0; course.version++; };
const run = (ticks: number) => { for (let t = 0; t < ticks; t++) { if (pilot.done || t % 300 === 0) reset(); const k = pilot.tick(w, t, crowd, budget); stepBody(w, b, k.moveX, k.moveZ, k.yaw, k.pitch, k.buttons, p, TICK_DT); craft.after(pilot.now, k.buttons, 0, false); } };
run(3000);
Bun.gc(true);
const before = heapStats().heapSize, looks0 = pilot.counts.decisions, steps0 = pilot.counts.steps;
const t0 = performance.now();
run(6000);
const ms = performance.now() - t0;
const looks = pilot.counts.decisions - looks0, steps = pilot.counts.steps - steps0;
const grew = heapStats().heapSize - before;
Bun.gc(true);
console.log(`looks ${looks}, probes ${pilot.counts.probes}, steps ${steps}, heap grew ${grew} bytes before a collection (${(grew / looks).toFixed(1)} a look), after ${heapStats().heapSize - before}; ${(ms * 1000 / steps).toFixed(2)} µs a step all in`);
// Each look's time alone, from the pilot's own counter of looks.
const lookMs: number[] = [];
for (let t = 0; t < 6000; t++) {
  if (pilot.done || t % 300 === 0) reset();
  const d0 = pilot.counts.decisions, a = performance.now();
  const k = pilot.tick(w, 100000 + t, crowd, budget);
  const ms = performance.now() - a;
  if (pilot.counts.decisions > d0) lookMs.push(ms);
  stepBody(w, b, k.moveX, k.moveZ, k.yaw, k.pitch, k.buttons, p, TICK_DT);
  craft.after(pilot.now, k.buttons, 0, false);
}
lookMs.sort((a, b) => a - b);
console.log(`looks ${lookMs.length}: median ${lookMs[lookMs.length >> 1]!.toFixed(3)} ms, 99th ${lookMs[Math.floor(lookMs.length * 0.99)]!.toFixed(3)}, worst ${lookMs[lookMs.length - 1]!.toFixed(3)}`);
