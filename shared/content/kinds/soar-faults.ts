// The checks of a heavy flyer's moves (SpeciesDef.fly.soar and its combat's pounce). The page's build leaves them out
// (tools/page-script.ts serverChecked): what a page compiles is the server's content, which they were run on.

import type { CreatureAttackDef, SpeciesDef, TravelDef } from "../defs.ts";

/**
 * What is wrong with the moves of flyer `d`.
 *
 * - A flyer with moves has `combat`, with a primary and a secondary: its step takes every act from them.
 * - A body's act ticks are a byte, so no clip is longer than 250 ticks.
 * - Travel is a list of metres at even ticks that covers its clip, forward and up alike.
 * - A take-off leaves the ground inside its clip. An alighting touches down inside its own.
 * - A stoop begins steeper than it ends, and its top speed is past the flying sprint.
 * - A pounce leaves the ground, comes down and recovers in that order, and its blow lands as it comes down.
 */
export function soarFaults(d: SpeciesDef): string[] {
  const s = d.fly?.soar, c = d.combat, errors: string[] = [];
  const bad = (what: string): void => { errors.push(`${d.id}: ${what}`); };
  const within = (name: string, v: number | undefined, low: number, high: number): void => {
    if (!(typeof v === "number" && v >= low && v <= high)) bad(`${name} must be from ${low} to ${high}, got ${v}`);
  };
  const whole = (name: string, v: number | undefined, low: number, high: number): void => {
    if (!(Number.isInteger(v) && v! >= low && v! <= high)) bad(`${name} must be a whole number from ${low} to ${high}, got ${v}`);
  };
  const travel = (name: string, t: TravelDef | undefined, ticks: number): void => {
    const ok = t && Number.isInteger(t.every) && t.every >= 1 && Array.isArray(t.forward) && Array.isArray(t.up) && t.forward.length === t.up.length
      && t.forward.length >= 2 && (t.forward.length - 1) * t.every >= ticks && [...t.forward, ...t.up].every((v) => Number.isFinite(v) && Math.abs(v) <= 64);
    if (!ok) bad(`${name} must list metres forward and up at every \`every\` ticks to the end of its clip`);
  };
  const strike = (name: string, a: CreatureAttackDef | undefined): void => {
    if (a?.heights && !(a.heights.high && a.heights.low && a.heights.above > a.heights.below)) bad(`${name}.heights needs a clip for high and for low, and above over below`);
    if (a?.rate !== undefined) within(`${name}.rate`, a.rate, 0.25, 4);
    if (a?.heights?.rate !== undefined) within(`${name}.heights.rate`, a.heights.rate, 0.25, 4);
    if (a?.alternateSocket !== undefined && !(a.alternateSocket && a.alternateClip)) bad(`${name}.alternateSocket needs an alternate clip`);
  };
  if (c?.pounce && !s) bad("a pounce is for a flyer with moves");
  if (!s) return errors;
  if (!c?.primary || !c.secondary || c.charge || c.modes) bad("a flyer with moves needs combat with a primary and a secondary, and no charge or modes");
  strike("combat.primary", c?.primary);
  strike("combat.secondary", c?.secondary);
  whole("soar.takeOff.ticks", s.takeOff?.ticks, 2, 250);
  whole("soar.takeOff.lifts", s.takeOff?.lifts, 1, (s.takeOff?.ticks ?? 2) - 1);
  travel("soar.takeOff.travel", s.takeOff?.travel, s.takeOff?.ticks ?? 0);
  whole("soar.alight.ticks", s.alight?.ticks, 2, 250);
  whole("soar.alight.touch", s.alight?.touch, 1, (s.alight?.ticks ?? 2) - 1);
  travel("soar.alight.travel", s.alight?.travel, s.alight?.ticks ?? 0);
  within("soar.alight.sink", s.alight?.sink, 0.1, 40);
  if (s.hovers !== undefined) within("soar.hovers", s.hovers, 0.1, 10);
  within("soar.glide.slow", s.glide?.slow, 0, 100);
  within("soar.glide.sink", s.glide?.sink, 0, 40);
  within("soar.strafe", s.strafe, 0, 40);
  within("soar.brake", s.brake, 0.1, 1000);
  within("soar.steer", s.steer, 1, 3600);
  const st = s.stoop;
  within("soar.stoop.enter", st?.enter, 1, 89);
  within("soar.stoop.exit", st?.exit, 0, (st?.enter ?? 1) - 1);
  within("soar.stoop.pull", st?.pull, 0.1, 100);
  within("soar.stoop.top", st?.top, d.fly!.speed * (d.fly!.tamedSprintMul ?? d.fly!.sprintMul), 120);
  within("soar.stoop.keep", st?.keep, 0, 100);
  whole("soar.stoop.fold", st?.fold, 1, 248);
  whole("soar.stoop.open", st?.open, (st?.fold ?? 1) + 1, 249);
  whole("soar.stoop.ticks", st?.ticks, (st?.open ?? 2) + 1, 250);
  const w = s.swoop, r = s.rake;
  if (!r?.clip || !r.socket) bad("soar.rake needs its clip and socket");
  else {
    whole("soar.rake.ticks", r.ticks, 2, 250);
    whole("soar.rake.lands", r.lands, 1, r.ticks - 1);
    whole("soar.rake.through", r.through, r.lands, r.ticks - 1);
    within("soar.rake.radius", r.radius, 0.01, 8);
    within("soar.rake.reach", r.reach, r.radius, 32);
    within("soar.rake.damage", r.damage, 0, 1e6);
    within("soar.rake.stamina", r.stamina, 0, 1e6);
    whole("soar.swoop.from", w?.from, 0, r.ticks - 2);
    whole("soar.swoop.lands", w?.lands, 1, r.ticks - (w?.from ?? 0) - 1);
    whole("soar.swoop.through", w?.through, w?.lands ?? 1, r.ticks - (w?.from ?? 0) - 1);
  }
  within("soar.swoop.damage", w?.damage, r?.damage ?? 0, 1e6);
  within("soar.swoop.stamina", w?.stamina, 0, 1e6);
  within("soar.slam.speed", s.slam?.speed, 0, 120);
  within("soar.slam.radius", s.slam?.radius, 0.1, 32);
  within("soar.slam.damage", s.slam?.damage, 0, 1e6);
  if (s.bare && !(Array.isArray(s.bare) && s.bare.every((n) => typeof n === "string" && n !== ""))) bad("soar.bare must name clips");
  if (s.breath) {
    const b = s.breath;
    if (c?.pounce) bad("breath and pounce use the same action");
    if (!s.whip) bad("a breath flyer needs its aerial tail strike");
    if (!["fire", "ice", "lightning", "poison"].includes(b.element)) bad("unknown breath element");
    whole("breath.ticks", b.ticks, 2, 250);
    whole("breath.cooldown", b.cooldown, b.ticks, 1023);
    whole("breath.count", b.count, 1, 24);
    whole("breath.interval", b.interval, 1, 250);
    whole("breath.release", b.release, 1, b.ticks - 1 - b.interval * (b.count - 1));
    within("breath.radius", b.radius, .01, 8);
    within("breath.reach", b.reach, b.radius, 100);
    within("breath.speed", b.speed, 1, 500);
    within("breath.gravity", b.gravity, 0, 50);
    within("breath.splash", b.splash, 0, 16);
    within("breath.stamina", b.stamina, 0, 1e6);
    within("breath.damage", b.damage, 0, 1e6);
  }
  if (s.whip) {
    const a = s.whip;
    if (!a.clip || !a.socket) bad("soar.whip needs a clip and socket");
    whole("soar.whip.ticks", a.ticks, 2, 250);
    whole("soar.whip.lands", a.lands, 1, a.ticks - 1);
    whole("soar.whip.through", a.through, a.lands, a.ticks - 1);
    within("soar.whip.reach", a.reach, a.radius, 32);
    within("soar.whip.radius", a.radius, .01, 8);
    within("soar.whip.stamina", a.stamina, 0, 1e6);
    within("soar.whip.damage", a.damage, 0, 1e6);
  }
  const p = c?.pounce;
  if (p) {
    whole("combat.pounce.ticks", p.ticks, 4, 250);
    whole("combat.pounce.leaves", p.leaves, 1, p.ticks - 3);
    whole("combat.pounce.touch", p.touch, (p.leaves ?? 1) + 1, p.ticks - 1);
    within("combat.pounce.forward", p.forward, 0, 40);
    within("combat.pounce.up", p.up, 0.05, 20);
    within("combat.pounce.stamina", p.stamina, 0, 1e6);
    whole("combat.pounce.cooldown", p.cooldown, 0, 1023);
    const a = p.attack;
    if (!a?.clip || !a.socket) bad("combat.pounce.attack needs its clip and socket");
    else if (!(a.ticks === p.ticks && a.lands > p.leaves && a.lands <= p.touch && a.through >= p.touch && a.through < p.ticks)) bad("combat.pounce.attack lands as it comes down, through its touchdown");
  }
  return errors;
}
