// A ridden griffin for its flight and combat tests, and bodies held still about it for its blows to land on.

import type { SpeciesDef } from "../../shared/content/defs.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { MODE_FLYER, MODE_NONE, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { groundUnder } from "../../shared/world/collide.ts";
import { RemoteSample, type ClientSession } from "../../client/core/session.ts";
import { SOAR_CUES, SoarHearing } from "../../client/core/sound/soar.ts";
import { cueKey } from "../../shared/sound/cues.ts";
import type { Harness } from "./net.ts";
import { coreRegistry } from "./world.ts";
import { camp, creature, id, pilot, pos, ride, tame, type CampOptions } from "../kit/kit.ts";

const reg = coreRegistry();
export const GRIFFIN = id("griffin");
export const GRIFFIN_DEF = reg.defs[GRIFFIN] as SpeciesDef;
/** Its attacks, and its moves in the air. */
export const COMBAT = reg.groundActions[GRIFFIN]!;
export const SOAR = COMBAT.soar!;
export const TICK_MS = 1000 / TICK_RATE;

/** What a test reads of griffin `e`: its height over the ground, its speed, and a run that keeps every act and way of flying it shows. */
export function flown(h: Harness, e: number) {
  const ents = h.world.ents, move = reg.tamedMove[GRIFFIN]!;
  const up = (): number => ents.y[e]! - groundUnder(h.world.hf, ents.x[e]!, ents.z[e]!, move.radius);
  const speed = (): number => Math.hypot(ents.vx[e]!, ents.vy[e]!, ents.vz[e]!);
  const acts = new Set<number>(), ways = new Set<number>();
  const run = (ms: number, each?: () => void): void =>
    h.run(ms, () => {
      acts.add(ents.act[e]!);
      if (ents.mode[e] === MODE_FLYER) ways.add(ents.creatureMode[e]!);
      each?.();
    });
  return { e, ents, up, speed, acts, ways, run };
}

const NAMES = new Map(SOAR_CUES.map((name) => [cueKey(name), name] as const));

/**
 * An ear on griffin `e`, which keeps what the sounds of a flyer's moves ask for. With `rider` it hears through that
 * session's own view, which holds its mount and itself on it. With none it reads the griffin's body as the server
 * has it and takes it for a wild one, of no tribe and with no rider. `heard` is each sound's cue and the tick of the griffin's act it
 * sounds on, which is exact for the second kind of ear; `loops` the winds asked for, with the level and rate last asked.
 */
export function ear(h: Harness, e: number, rider?: ClientSession) {
  const ents = h.world.ents, remote = new RemoteSample();
  const heard: [cue: string, tick: number][] = [], loops = new Map<string, [level: number, rate: number]>();
  const hearing = new SoarHearing(h.world.reg, { remote });
  const listen = (): void => {
    if (rider) rider.sampleRemote(remote);
    else {
      remote.count = 1;
      remote.tick = h.world.tick;
      remote.id[0] = e;
      remote.kind[0] = ents.kind[e]!;
      remote.x[0] = ents.x[e]!;
      remote.y[0] = ents.y[e]!;
      remote.z[0] = ents.z[e]!;
      remote.anim[0] = ents.anim[e]!;
      remote.cue[0] = ents.cue[e]!;
    }
    hearing.update({ x: 0, y: 0, z: 0 } as Parameters<SoarHearing["update"]>[0], () => 1,
      (_owner, key, _entity, _x, _y, _z, _lift, _level, _flat, delay = 0) => void heard.push([NAMES.get(key)!, Math.round(ents.actTicks[e]! + delay * TICK_RATE)]),
      (_id, _owner, key, _x, _y, _z, level, on, _flat, _fade, rate = 1) => void (on && loops.set(NAMES.get(key)!, [level, rate])));
  };
  /** How often cue `name` was heard. */
  const count = (name: (typeof SOAR_CUES)[number]): number => heard.filter(([cue]) => cue === name).length;
  return { heard, loops, listen, count };
}

/**
 * Ada on a tamed griffin of her tribe that faces north (+z), rested. From then on every frame the harness runs is
 * heard by two ears on the griffin: `ears.rider`, Ada's own client, and `ears.wild`, which takes it for a wild one.
 */
export function mounted(o: CampOptions = {}) {
  const { h, ada, me } = camp({ tribe: "Riders", ...o });
  const mine = tame(h, ada, "griffin");
  ride(h, ada, mine.e);
  const p = pilot(h, ada);
  p.yaw = p.pitch = 0;
  h.run(2000);
  const ears = { rider: ear(h, mine.e, ada), wild: ear(h, mine.e) };
  const run = h.run.bind(h);
  h.run = (ms, each) => run(ms, (now) => {
    ears.rider.listen();
    ears.wild.listen();
    each?.(now);
  });
  return { h, ada, me, rec: mine.rec, ...flown(h, mine.e), p, ears };
}

/** Whether the rider's client has its mount where the server has it, in the same act. */
export function agrees(h: Harness, s: ClientSession, e: number): boolean {
  const ents = h.world.ents;
  return Math.hypot(s.own.x - ents.x[e]!, s.own.y - ents.y[e]!, s.own.z - ents.z[e]!) < 0.05 && s.own.mode === ents.mode[e] && s.own.act === ents.act[e];
}

/**
 * Holds the rider's `buttons` down for three ticks, and waits for the server to have them. Returns the stamina points
 * mount `e` lost on the tick its act changed, which is what the act cost.
 */
export function tap(h: Harness, s: ClientSession, buttons: number, e = s.driving): number {
  const p = pilot(h, s), ents = h.world.ents, act = ents.act[e]!;
  let had = ents.stamina[e]!, cost = -1;
  const watch = (): void => {
    if (cost < 0 && ents.act[e] !== act) cost = had - ents.stamina[e]!;
    had = ents.stamina[e]!;
  };
  p.buttons |= buttons;
  h.run(3 * TICK_MS, watch);
  p.buttons &= ~buttons;
  h.run(150, watch);
  return Math.round(Math.max(0, cost) / STAMINA_UNITS);
}

/**
 * A dodo, or one of `species`, held still `left` metres to the griffin's left, `high` over its feet and `ahead` of it
 * as it faces north: a body with no movement stays where it is put, off the ground too. `lost` is the health it has
 * lost, and `gone` takes it away.
 */
export function held(h: Harness, e: number, left: number, high: number, ahead: number, species = "dodo") {
  const ents = h.world.ents, at = pos(h, e);
  const it = creature(h, species, { x: at.x + left, z: at.z + ahead });
  const full = h.host.survival.value(it.rec, V_HEALTH);
  ents.mode[it.e] = MODE_NONE;
  ents.x[it.e] = at.x + left;
  ents.y[it.e] = at.y + high;
  ents.z[it.e] = at.z + ahead;
  ents.vx[it.e] = ents.vy[it.e] = ents.vz[it.e] = 0;
  return {
    e: it.e,
    lost: (): number => full - (it.rec.dead ? 0 : h.host.survival.value(it.rec, V_HEALTH)),
    gone: (): void => void (it.rec.dead || h.host.creatures.remove(it.e)),
  };
}
