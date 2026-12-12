// What a flyer with moves (shared/sim/soar.ts) is heard by, beside what any creature is (creatures.ts): its running
// take-off, the flare before it alights, the wind of its glide and of its stoop, its wings opening as a stoop ends, its
// cry as it hunts on the wing, its talons' sweep and its pounce. Nothing is sent for them. Each is read from the body
// as it is drawn: its act, the act's tick and the way it flies, which its pose word carries. So a body first seen in
// the middle of a move is heard from there on.

import { since } from "../../../shared/anim/creature.ts";
import { AnimState, CUE_DEAD, FLY_SPEED_STEP } from "../../../shared/anim/pose.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { Rng } from "../../../shared/rng.ts";
import { MODE_FLYER, MODE_WALK } from "../../../shared/sim/character.ts";
import { SOAR_FLAP, SOAR_GLIDE, SOAR_SINK } from "../../../shared/sim/soar.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../../shared/sim/weapon.ts";
import { cueKey } from "../../../shared/sound/cues.ts";
import { SOAR_SOUND, type SoarSeen } from "../soar-load.ts";
import type { Hear } from "./bodies.ts";
import type { Ear } from "./mixer.ts";
import type { OwnedLoop, SoundProducer } from "./sounds.ts";

/** The cues a flyer's moves fire, by name. */
export const SOAR_CUES = ["take_off", "alight", "glide", "stoop", "stoop/open", "hunt", "swipe", "pounce", "pounce/land"] as const;
const [TAKE_OFF, ALIGHT, GLIDE, STOOP, OPEN, HUNT, SWIPE, POUNCE, LAND] = SOAR_CUES.map((name) => cueKey(name)) as [number, number, number, number, number, number, number, number, number];

/** The loops' numbers among all of a client's loops: this, plus twice the flyer's entity, and one more for its stoop. */
export const SOAR_LOOPS = 81_000_000;
/** The glide's level standing still in the air and at its flying sprint; the stoop's level and rate at its sprint and at its top speed. */
export const GLIDE_LEVEL = [0.25, 1] as const, STOOP_LEVEL = [0.45, 1] as const, STOOP_RATE = [0.85, 1.35] as const;
/** Milliseconds the winds fade in and out. */
const WIND_FADE_MS = 250;
/** Of its flying sprint, the share at which a wild flyer is taken to fly at prey. */
const HUNTS_AT = 0.8;
/** Seconds to a hunter's first cry on the wing at most, and between its cries, at random within these. */
const HUNT_FIRST = 1.5, HUNT_EVERY: readonly [number, number] = [4, 8];
/** The tick of a pounce's clip after its feet leave at which its cry is heard. */
const SPRING = 1;
/** Ticks past which a sound of a move first seen in its middle is not heard, and ticks ahead a sound is asked for, with its delay. */
const LATE = 2, AHEAD = 1;
/** Frames a body's move is remembered with the body not in view. */
const KEPT = 60;

/** What is kept of a flyer between frames: its move, the tick of it its sounds are asked up to, and when it next cries. */
class Heard {
  act = ACT_NONE;
  flying = false;
  sinks = false;
  tick = 0;
  upTo = 0;
  nextHunt = 0;
  frame = 0;
}

export class SoarHearing implements SoundProducer {
  /** One-shot sounds asked for since it was made, for the tests. */
  asked = 0;
  private readonly reg: Registry;
  private readonly seen: SoarSeen;
  private readonly st = new AnimState();
  private readonly heard = new Map<number, Heard>();
  private readonly rng = new Rng(11);
  private frame = 0;

  constructor(reg: Registry, seen: SoarSeen) {
    this.reg = reg;
    this.seen = seen;
  }

  update(_ear: Readonly<Ear>, owner: (id: string) => number, hear: Hear, loop: OwnedLoop): void {
    const r = this.seen.remote, frame = ++this.frame;
    if (!r) return;
    const st = this.st, reg = this.reg, now = r.tick / TICK_RATE;
    for (let i = 0; i < r.count; i++) {
      const kind = r.kind[i]!, c = reg.groundActions[kind], d = reg.defs[kind];
      if (!c?.soar || d?.type !== "species" || (r.cue[i]! & CUE_DEAD) !== 0) continue;
      st.unpack(r.anim[i]!, r.cue[i]!);
      const id = r.id[i]!, who = owner(d.family?.base ?? d.id), x = r.x[i]!, y = r.y[i]!, z = r.z[i]!, high = reg.bodyHeight[kind]!;
      const flying = st.mode === MODE_FLYER && !st.out, grounded = st.mode === MODE_WALK && !st.out;
      const act = flying || grounded ? st.action & 7 : ACT_NONE, side = (st.action >> 3) & 1, way = (st.action >> 4) & 3;
      const tick = act === ACT_NONE ? 0 : since(r.tick, st.actionStart), sinks = way === SOAR_SINK;
      let h = this.heard.get(id);
      const first = !h;
      if (!h) this.heard.set(id, (h = new Heard()));
      // A move is another once its act, its mode or its way down changes, or its tick starts again.
      const began = first || h.act !== act || h.flying !== flying || h.sinks !== sinks || tick + LATE < h.tick;
      // A stoop ends in the air with its wings opening; one that meets the ground lands.
      if (!first && h.act === ACT_HOLD && h.flying && flying && act !== ACT_HOLD) this.play(hear, who, OPEN, id, x, y, z, high * 0.5, 0);
      if (began) h.upTo = first ? tick - LATE : 0;
      const upTo = tick + AHEAD;
      const at = (key: number, on: number, lift: number): void => {
        if (on >= h!.upTo && on < upTo) this.play(hear, who, key, id, x, y, z, lift, Math.max(0, on - tick) / TICK_RATE);
      };
      const breath = c.soar.breath;
      if (breath && act === ACT_DRAW) at(cueKey("wyvern/" + breath.element), breath.release - 2, high * .78);
      else if (breath && act === ACT_RELOAD) at(cueKey("wyvern/barb"), (flying ? c.soar.whip! : c.secondary!).lands - 3, high * .55);
      else if (breath && flying && act === ACT_EQUIP) at(cueKey("wyvern/lift"), c.soar.takeOff.lifts - 4, high * .5);
      else if (flying && act === ACT_EQUIP) at(TAKE_OFF, 0, high * 0.3);
      else if (flying && act === ACT_COOL && sinks) at(breath ? cueKey("wyvern/lift") : ALIGHT, 0, high * 0.5);
      else if (flying && act === ACT_SWING) at(SWIPE, side ? c.soar.swoop.lands : c.soar.rake.lands, high * 0.2);
      else if (grounded && act === ACT_RELOAD && c.secondary) at(SWIPE, c.secondary.lands, high * 0.3);
      else if (grounded && act === ACT_DRAW && c.pounce) {
        at(POUNCE, c.pounce.leaves + SPRING, high * 0.8);
        at(LAND, c.pounce.touch, high * 0.1);
      }
      if (act !== ACT_NONE && upTo > h.upTo) h.upTo = upTo;
      h.act = act;
      h.flying = flying;
      h.sinks = sinks;
      h.tick = tick;
      h.frame = frame;
      // The winds: a loop not asked for in a frame fades out.
      const move = reg.move[kind], sprint = move ? move.flySpeed * move.flySprintMul : 1, speed = flying ? st.speed * FLY_SPEED_STEP : 0;
      if (flying && act === ACT_NONE && way === SOAR_GLIDE) {
        const k = Math.min(1, speed / sprint);
        loop(SOAR_LOOPS + id * 2, who, GLIDE, x, y, z, GLIDE_LEVEL[0] + (GLIDE_LEVEL[1] - GLIDE_LEVEL[0]) * k, true, false, WIND_FADE_MS);
      }
      const k = Math.max(0, Math.min(1, (speed - sprint) / Math.max(1, c.soar.stoop.top - sprint)));
      if (flying && act === ACT_HOLD) {
        loop(SOAR_LOOPS + id * 2 + 1, who, STOOP, x, y, z, STOOP_LEVEL[0] + (STOOP_LEVEL[1] - STOOP_LEVEL[0]) * k, true, false, WIND_FADE_MS, STOOP_RATE[0] + (STOOP_RATE[1] - STOOP_RATE[0]) * k);
      }
      // A wild one flying fast or stooping is after something, and cries now and then as a runner does. A tame that
      // flies fast follows its owner or carries its rider.
      const hunts = flying && r.team[i] === 0 && (act === ACT_HOLD || ((act === ACT_NONE || act === ACT_SWING) && way === SOAR_FLAP && speed >= sprint * HUNTS_AT));
      if (!hunts || first) h.nextHunt = 0;
      else if (h.nextHunt === 0) h.nextHunt = now + this.rng.range(0, HUNT_FIRST);
      else if (now >= h.nextHunt) {
        this.play(hear, who, breath ? cueKey("wyvern/hunt") : HUNT, id, x, y, z, high * 0.8, 0);
        h.nextHunt = now + this.rng.range(HUNT_EVERY[0], HUNT_EVERY[1]);
      }
    }
    for (const [id, h] of this.heard) if (frame - h.frame > KEPT) this.heard.delete(id);
  }

  private play(hear: Hear, who: number, key: number, entity: number, x: number, y: number, z: number, lift: number, delay: number): void {
    this.asked++;
    hear(who, key, entity, x, y, z, lift, 1, false, delay);
  }
}

SOAR_SOUND.hearing = (reg, seen) => new SoarHearing(reg, seen);
