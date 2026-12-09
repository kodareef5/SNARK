// Prints what the griffin's clip tests hold it to, measured on the built pack: each clip's length, how a loop closes,
// how far the planted feet slide in each gait, how far a clip's ends are from the idle, how near the wings come to
// a rider, where it stands and sits, and where each of its blows lands. Run it after a build that changed the clips or
// the size, and read it beside tests/creatures/griffin-clips.test.ts and content/creatures/griffin.ts.
//   bun tools/griffin/measure.ts

import { GRIFFIN_RUN, GRIFFIN_SIZE, GRIFFIN_WALK, kit } from "../../content/creatures/griffin.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import { FROM_STANDING, GAITS, GROUND, SOLES, apart, clip, joints, posed, rig, socketAt, wingClearance } from "../../tests/fixtures/griffin.ts";

/** A sole within this of the lowest it goes is taken as planted, metres: 7.5 mm on the kit. */
export const PLANTED = kit(0.0075);

/** How far each sole slides while planted in a gait played at its stride: the widest it strays along and across, metres. */
export function slides(name: string): { sole: string; planted: number; along: number; across: number }[] {
  const c = clip(name), stride = rig.strides.get(name)!;
  const track = SOLES.map(() => [] as [number, number, number][]);
  for (let f = 0; f < c.frames; f++) {
    posed(name, f);
    SOLES.forEach((sole, k) => track[k]!.push(socketAt(sole)));
  }
  return SOLES.map((sole, k) => {
    const t = track[k]!, low = Math.min(...t.map((p) => p[1])), down = t.map((p) => p[1] - low < PLANTED);
    // The body goes forward stride / frames a tick, so a planted sole's place on the ground is its place under the body plus that.
    const ground = t.map((p, f) => [p[0], p[2] + (stride * f) / c.frames] as const);
    let along = 0, across = 0, planted = 0;
    // Each run of planted frames is one step. A run that wraps the loop's end is carried on a stride later.
    const start = down.findIndex((d, f) => d && !down[(f + c.frames - 1) % c.frames]);
    for (let n = 0, f = Math.max(0, start); n < c.frames; ) {
      if (!down[f % c.frames]) { n++; f++; continue; }
      const xs: number[] = [], zs: number[] = [];
      for (; n < c.frames && down[f % c.frames]; n++, f++) {
        xs.push(ground[f % c.frames]![0]);
        zs.push(ground[f % c.frames]![1] + (f >= c.frames ? stride : 0));
      }
      planted += xs.length;
      along = Math.max(along, Math.max(...zs) - Math.min(...zs));
      across = Math.max(across, Math.max(...xs) - Math.min(...xs));
    }
    return { sole, planted, along, across };
  });
}

/** The largest step any joint takes between two frames of a clip, and its step from the last frame round to the first. */
export function closure(name: string): { step: number; wrap: number } {
  const c = clip(name);
  let step = 0, before = joints(name, 0);
  const first = before;
  for (let f = 1; f < c.frames; f++) {
    const now = joints(name, f);
    step = Math.max(step, apart(before, now));
    before = now;
  }
  return { step, wrap: apart(before, first) };
}

/** The least room between the wings and a rider on `seat` over a whole clip, metres, and the frame it is at. */
export function clearance(name: string, seat: string): { least: number; frame: number } {
  const c = clip(name);
  let least = Infinity, frame = 0;
  for (let f = 0; f < c.frames; f++) {
    posed(name, f);
    const room = wingClearance(seat);
    if (room < least) [least, frame] = [room, f];
  }
  return { least, frame };
}

if (import.meta.main) {
  const cm = (v: number): string => `${(v * 100).toFixed(1)} cm`;
  console.log("clips: " + [...rig.clips].map(([name, c]) => `${name} ${c.frames}${c.loop ? " loop" : ""}`).join(", "));
  console.log("\nloops: the largest step between frames, and the step from the last frame to the first");
  for (const [name, c] of rig.clips) if (c.loop) console.log(`  ${name.padEnd(12)} ${cm(closure(name).step)}  wrap ${cm(closure(name).wrap)}`);
  console.log("\ngaits: each sole while planted, played at the stride");
  for (const name of GAITS) for (const s of slides(name)) console.log(`  ${name.padEnd(6)} ${s.sole.padEnd(12)} planted ${String(s.planted).padStart(2)} of ${clip(name).frames} ticks, slides ${cm(s.along)} along, ${cm(s.across)} across`);
  const idle = joints("idle", 0);
  console.log("\nends: how far the first and last frames are from the idle's first");
  for (const name of FROM_STANDING) console.log(`  ${name.padEnd(13)} first ${cm(apart(joints(name, 0), idle))}  last ${cm(apart(joints(name, clip(name).frames - 1), idle))}`);
  for (const [name, at, other, frame] of [["torpor_in", "first", "idle", 0], ["torpor_in", "last", "torpor_idle", 0], ["torpor_out", "first", "torpor_idle", 0], ["torpor_out", "last", "idle", 0], ["death", "first", "idle", 0], ["land", "last", "idle", 0], ["take_off", "first", "idle", 0], ["take_off", "last", "fly", 0], ["alight", "first", "fly", 0], ["alight", "last", "idle", 0]] as const) {
    console.log(`  ${name.padEnd(13)} ${at} is ${cm(apart(joints(name, at === "first" ? 0 : clip(name).frames - 1), joints(other, frame)))} from ${other}'s first`);
  }
  const m = (v: number): string => v.toFixed(2);
  const where = (name: string): string => { const p = socketAt(name); return `${m(p[0])} left, ${m(p[1])} up, ${m(p[2])} ahead`; };
  console.log(`\nsize: ${GRIFFIN_SIZE} of the kit. Standing, each socket:`);
  posed("idle", 0);
  for (const name of rig.sockets.keys()) if (!name.endsWith("_r")) console.log(`  ${name.padEnd(12)} ${where(name)}`);
  console.log("\npaces: turns of each gait a second at the species' speeds");
  for (const [name, speed] of [["walk", GRIFFIN_WALK], ["run", GRIFFIN_RUN]] as const) console.log(`  ${name.padEnd(5)} stride ${m(rig.strides.get(name)!)} m at ${speed} m/s: ${m(speed / rig.strides.get(name)!)} a second`);
  for (const name of ["fly", "fly_fast", "hover"]) console.log(`  ${name.padEnd(8)} ${clip(name).frames} ticks${name === "hover" ? ", played over fly's" : `: ${m(TICK_RATE / clip(name).frames)} beats a second`}`);
  const reg = coreRegistry(), combat = reg.groundActions[reg.index.get("core:griffin")!]!;
  console.log("\nblows: where each strike's socket is from the tick before it lands to its last");
  const blow = (label: string, name: string, socket: string, rate: number, lands: number, through: number): void => {
    const at = [lands - 1, lands, through].map((t) => (posed(name, t * rate), socketAt(socket)));
    console.log(`  ${label.padEnd(10)} ${at.map((p) => `${m(p[1])} up ${m(p[2])} ahead`).join(", ")}`);
  };
  const beak = combat.primary!, talons = combat.secondary!, pounce = combat.pounce!.attack, rake = combat.soar!.rake;
  blow("beak high", beak.heights!.high, beak.socket, beak.heights!.rate ?? 1, beak.lands, beak.through);
  blow("beak", beak.clip, beak.socket, 1, beak.lands, beak.through);
  blow("beak low", beak.heights!.low, beak.socket, beak.heights!.rate ?? 1, beak.lands, beak.through);
  blow("talons", talons.clip, talons.socket, talons.rate ?? 1, talons.lands, talons.through);
  blow("pounce", pounce.clip, pounce.socket, 1, pounce.lands, pounce.through);
  blow("rake", rake.clip, rake.socket, 1, rake.lands, rake.through);
  console.log("\nwings: the least room between them and a rider's trunk, and a passenger's");
  for (const name of GROUND) console.log(`  ${name.padEnd(13)} rider ${cm(clearance(name, "seat").least)} at ${clearance(name, "seat").frame}, passenger ${cm(clearance(name, "seat_2").least)} at ${clearance(name, "seat_2").frame}`);
}
