// Each cast has one continuous surface. The renderer and the review scene
// share its shape, dimensions, material and clock. All distances are metres.
import { breathPoint, CONTACT, FORK, LAUNCH, STREAM, STREAM_HIT, MIST_TICKS, type Breath, type Point } from "../../shared/sim/wyvern.ts";
import { TICK_RATE } from "../../shared/coords.ts";

export type Stroke = (a: Point, z: Point, radius: number, shape: number, time: number, hot: number, rim: number, opacity: number) => void;
const ramp = (v: number) => Math.max(0, Math.min(1, v));

/** A brief bridge from the bell to the swimmer, then residual current at the point of contact. */
export function stingLight(draw: Stroke, id: number, bell: Point, hit: Point, age: number): boolean {
  if (age >= 2.5) return false;
  const hot = 0xaffaff, blue = 0x145aff, phase = age + (id % 127) * .073;
  const pulse = ramp((2.5 - age)*3) * (.35 + .65*ramp(1 - age / .84)) * (.82 + .18 * Math.cos(18 * age));
  if (age < 1.3) {
    const bridge = ramp((1.3-age)*2.5) * (.7 + .3*Math.cos(20*age));
    draw(bell, hit, .27, 2, phase, hot, blue, bridge);
    draw(bell, bell, .59, 12, phase + 1, hot, blue, .83 * bridge);
  }
  draw(hit, hit, .54, 12, phase, hot, blue, pulse);
  for (let i = 0; i < 3; i++) {
    const angle = i * 2.0944 + phase * 4;
    const tip: Point = [hit[0] + .34 * Math.cos(angle), hit[1] + .52 * Math.sin(angle * 2), hit[2] + .34 * Math.sin(angle)];
    draw(hit, tip, .15, 3, phase + i, hot, blue, pulse);
  }
  return true;
}

export function breathLight(draw: Stroke, b: Breath, phase: number, id: number, origin: Point, v: Point, age: number, sinceSample = 0): boolean {
  const [, hot, rim] = b.colors;
  const arc = b.element === "lightning", poison = b.element === "poison", fire = b.element === "fire";
  const clock = age + (id % 127) * .073;
  if (phase === STREAM || phase === STREAM_HIT) {
    // Refresh the same channel between authoritative hit samples. A lost
    // final sample or a disappearing caster cannot leave a permanent beam.
    const fade = ramp(1 - (sinceSample - b.interval / TICK_RATE) * 11);
    if (!fade) return false;
    const strength = fade * (.35 + .65 * ramp(age * 18));
    const length = Math.hypot(v[0]-origin[0],v[1]-origin[1],v[2]-origin[2]);
    const radius = (arc ? .41 : fire ? .74 : .67) * Math.min(2.2, .7 + .074 * length);
    draw(origin, v, radius, arc ? 2 : fire ? 0 : 1, clock, hot, rim, strength);
    draw(origin, origin, arc ? .36 : .46, 8, clock, hot, rim, strength);
    if (phase === STREAM_HIT) draw(v, v, radius * (arc ? 1.6 : 1.17), 11, clock, hot, rim, strength);
    return true;
  }
  if (phase === FORK) {
    if (age > .19) return false;
    draw(origin, v, .29, 3, clock, hot, rim, ramp(1.2 - age * 6));
    return true;
  }
  if (phase === LAUNCH) {
    if (age > b.reach / b.speed) return false;
    const head = breathPoint(origin, v, b.gravity, age);
    const trail = breathPoint(origin, v, b.gravity, Math.max(0, age - (poison ? .106 : .14)));
    if (age > .001) draw(trail, head, b.corrosion || b.blinding ? .24 : poison ? .54 : .72, poison ? 7 : 6, clock, hot, rim, .96);
    draw(head, head, b.corrosion || b.blinding ? .34 : poison ? .68 : .82, poison ? 5 : 4, clock, hot, rim, 1);
    if (age < .18) draw(origin, origin, .7, 8, clock, hot, rim, ramp(1-age/.18));
    return true;
  }
  if ((b.corrosion || b.blinding) && phase === CONTACT) {
    if (age >= .42) return false;
    draw(origin, origin, b.splash, 9, age / .42, hot, rim, 1);
    return true;
  }
  if (phase !== CONTACT || age > (poison ? MIST_TICKS / TICK_RATE : .54)) return false;
  if (poison) {
    const size = b.splash * (.12 + .88 * ramp(age * 2.7));
    draw(origin, origin, size, 10, age, hot, rim, ramp((MIST_TICKS / TICK_RATE - age) * 2));
  }
  if (age < .54) draw(origin, origin, Math.min(b.splash,2.8), 9, age / .54, hot, rim, 1);
  return true;
}
