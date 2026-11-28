// A body of Cast's in a gunfight: it fires the gun in its hand at a foe in bursts with pauses, aims as a person does
// (worse far off, at a runner, or on the move; better for a trained hand), reloads from what it carries, and stops when
// the rounds are gone. It holds fire at a survivor who is spared, past a survivor in the way, and at what it cannot see.
// The shoot verb and the stage's fights (an `attack`, a `fight` reaction) both run it a turn at a time.

import type { Rng } from "../../shared/rng.ts";
import { PACE, type Body, type StageApi } from "./verbs/api.ts";

/** What a body shoots at: another body (by pid), a survivor (by name), or a place. */
export type Foe = { pid: number } | { player: string } | { x: number; z: number };

export interface Gunfire {
  foe: Foe;
  /** Rounds left in this burst, and the tick it may fire next. */
  burst: number;
  next: number;
  /** The tick its reload is done. */
  reloaded: number;
  /** Rounds it has fired here, and the tick it stops firing (once it has fired, when the step gives seconds). */
  fired: number;
  until: number;
  /** Seconds it fires for once it has fired, or 0 for as long as it can. */
  seconds: number;
  /** It aims to miss (shots flying wide). */
  wide: boolean;
  /** It hunts game: no hostility setting holds it, and it holds fire past any of the stage's people as past survivors. */
  game?: boolean;
  /** The tick it may next set off after its foe, when it cannot shoot from here. */
  chaseAt: number;
  standing: boolean;
}

/** Metres it fires within, and past which it lets the foe go. */
export const GUN_M = 40, CHASE_M = 60;
/** Metres a survivor not shot at may stand off the line of fire, and how far past the foe the line is looked along. */
const CLEAR_M = 1.5, PAST_M = 15;
/** Metres one of its own side may stand off the line of fire: a body's width and a little, so a driver beside it is clear. */
const SIDE_M = 0.6;
/** Shots to a burst, seconds between bursts, before the first shot, and at least between two of one burst. */
const BURST: [number, number] = [2, 4], PAUSE: [number, number] = [0.9, 2.2], DRAW: [number, number] = [0.4, 0.9], GAP_S = 0.3;
/** Degrees a shot meant to miss is aimed off. */
const WIDE: [number, number] = [5, 9];

/** A new gunfight with a foe: the first shot after a moment to aim. */
export function gunfire(foe: Foe, tick: number, rng: Rng, rate: number, opts: { seconds?: number; wide?: boolean; game?: boolean } = {}): Gunfire {
  return {
    foe, burst: burst(rng), next: tick + Math.round(rng.range(DRAW[0], DRAW[1]) * rate), reloaded: 0, fired: 0, until: Infinity,
    seconds: opts.seconds ?? 0, wide: !!opts.wide, chaseAt: 0, standing: false, ...(opts.game ? { game: true } : {}),
  };
}

const burst = (rng: Rng) => BURST[0] + rng.int(BURST[1] - BURST[0] + 1);

/**
 * The aim's error in degrees (one standard deviation) for a shooter of `skill` (0 to 1) at `d` metres, its foe moving at
 * `foeSpeed` and itself at `ownSpeed` metres a second. At 10 m a trained officer's lands within a body's width about
 * half the time, a gang member's two in five.
 */
export function aimError(skill: number, d: number, foeSpeed: number, ownSpeed: number): number {
  return (0.6 + 2.6 * (1 - skill)) * (1 + d / 25) + foeSpeed * 0.5 + ownSpeed * 1.5;
}

/** A number of one standard deviation's spread about 0. */
function gauss(rng: Rng): number {
  return Math.sqrt(-2 * Math.log(1 - rng.float())) * Math.cos(2 * Math.PI * rng.float());
}

/**
 * One turn of a gunfight. "on" while it goes on; "done" when the foe is down, gone, out of reach or spared, or its time
 * is up; "empty" when it holds no gun or has no rounds left.
 */
export function gunfight(b: Body, api: StageApi, g: Gunfire): "on" | "done" | "empty" {
  const gun = api.bodies.gun;
  const held = gun?.held(b.pid);
  if (!gun || !held) return "empty";
  const tick = api.tick, rate = api.world.rate, cast = api.cast;
  if ((cast.settings.hostility < 1 && !g.game) || tick > g.until) return "done";
  if ("player" in g.foe && cast.spared(g.foe.player, tick)) return "done";
  const at = api.bodies.at(b.pid);
  const m = gun.mark(g.foe);
  if (!at || !m) return "done";
  const d = Math.hypot(m.x - at.x, m.z - at.z);
  // Before its first shot it is coming for the foe; after, one that got this far away is let go.
  if (d > CHASE_M && g.fired > 0) return "done";
  if (tick < g.reloaded) return "on";
  if (held.loaded === 0) {
    if (held.carried === 0) return "empty";
    g.reloaded = tick + Math.round(gun.reload(b.pid) * rate);
    g.burst = burst(api.rng);
    return "on";
  }
  const seated = api.bodies.seated(b.pid);
  if (d > GUN_M || !gun.sees(b.pid, m.x, m.y, m.z)) {
    // No shot from here: after the foe on foot, looking again each second; from a car, it waits for the car to bring it.
    if (seated) return "on";
    if (tick >= g.chaseAt) {
      b.tx = m.x;
      b.tz = m.z;
      api.walk(b, PACE.run);
      g.chaseAt = tick + rate;
      g.standing = false;
    }
    api.carry(b, PACE.run);
    return "on";
  }
  if (!seated && !g.standing) {
    api.stand(b);
    g.standing = true;
  }
  api.bodies.face(b.pid, m.x, m.z);
  // Nobody fires where no survivor is near: nothing is shot down out of sight.
  if (tick < g.next || !api.world.seen(at.x, at.z) || !clear(api, b, g.foe, at, m) || (g.game && !clearOfPeople(api, b, at, m))) return "on";
  const own = gun.mark({ pid: b.pid });
  const skill = cast.people.archetype(b.c.archetype)?.aim ?? 0.2;
  // Game standing still takes a hunter's slow, rested shot.
  const err = aimError(skill, d, m.speed, own?.speed ?? 0) * (g.game && m.speed < 0.5 ? 0.5 : 1);
  const wide = g.wide ? (api.rng.float() < 0.5 ? -1 : 1) * api.rng.range(WIDE[0], WIDE[1]) : 0;
  if (!gun.fire(b.pid, m.x, m.y, m.z, wide + gauss(api.rng) * err, gauss(api.rng) * err * 0.6)) return "on";
  if (g.fired++ === 0 && g.seconds > 0) g.until = tick + Math.round(g.seconds * rate);
  if (--g.burst > 0) g.next = tick + Math.round(Math.max(held.interval, GAP_S) * rate + api.rng.range(0, 0.15) * rate);
  else {
    g.burst = burst(api.rng);
    g.next = tick + Math.round(api.rng.range(PAUSE[0], PAUSE[1]) * rate);
  }
  return "on";
}

/** No survivor but the foe, and none of the shooter's own side (its role, or its car), stands near the line of fire. */
function clear(api: StageApi, b: Body, foe: Foe, at: { x: number; z: number }, m: { x: number; z: number }): boolean {
  const dx = m.x - at.x, dz = m.z - at.z, d = Math.hypot(dx, dz) || 1, ux = dx / d, uz = dz / d;
  const inLine = (x: number, z: number, past: number, wide: number) => {
    const px = x - at.x, pz = z - at.z, along = px * ux + pz * uz;
    return along > -0.5 && along < d + past && Math.abs(px * uz - pz * ux) < wide;
  };
  for (const p of api.players) if (!("player" in foe && p.name === foe.player) && inLine(p.x, p.z, PAST_M, CLEAR_M)) return false;
  for (const part of b.story?.parts ?? []) {
    if (part.pid === undefined || part.pid === b.pid || ("pid" in foe && part.pid === foe.pid)) continue;
    if (part.role !== b.part?.role && !(b.car >= 0 && api.byPid.get(part.pid)?.car === b.car)) continue;
    const o = api.bodies.at(part.pid);
    if (o && inLine(o.x, o.z, 2, SIDE_M)) return false;
  }
  return true;
}

/** None of the stage's people but the shooter stands near the line of fire, out to PAST_M past the mark. */
function clearOfPeople(api: StageApi, b: Body, at: { x: number; z: number }, m: { x: number; z: number }): boolean {
  const dx = m.x - at.x, dz = m.z - at.z, d = Math.hypot(dx, dz) || 1, ux = dx / d, uz = dz / d;
  for (const o of api.byPid.values()) {
    if (o === b || o.pid === b.mount) continue;
    const p = api.bodies.at(o.pid);
    if (!p) continue;
    const px = p.x - at.x, pz = p.z - at.z, along = px * ux + pz * uz;
    if (along > -0.5 && along < d + PAST_M && Math.abs(px * uz - pz * ux) < CLEAR_M) return false;
  }
  return true;
}
