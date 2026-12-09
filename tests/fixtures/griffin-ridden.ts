// A ridden griffin for its flight and combat tests, and bodies held still about it for its blows to land on.

import type { SpeciesDef } from "../../shared/content/defs.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { MODE_FLYER, MODE_NONE, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { groundUnder } from "../../shared/world/collide.ts";
import type { ClientSession } from "../../client/core/session.ts";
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

/** Ada on a tamed griffin of her tribe that faces north (+z), rested. */
export function mounted(o: CampOptions = {}) {
  const { h, ada, me } = camp({ tribe: "Riders", ...o });
  const mine = tame(h, ada, "griffin");
  ride(h, ada, mine.e);
  const p = pilot(h, ada);
  p.yaw = p.pitch = 0;
  h.run(2000);
  return { h, ada, me, rec: mine.rec, ...flown(h, mine.e), p };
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
