// Menace and rumour. A survivor's menace, on its memory (memory.ts), rises as it harasses, robs, hurts and kills Cast's
// people, more for someone who mattered, never for fighting back at one who went for it first, and halves every three
// hours. A region hears of it when something happens there; what it heard spreads to the regions about over a quarter of
// an hour and fades over an hour. People who know of a menace are warier of it (the stage's reactions, the talk's prices).
// A kill, a robbery or a wreck may also bring something later: a follow-up of the consequences library
// (content/cast/situations/consequences), with who and what in its slots.

import { stanceOf } from "../../shared/cast/catalogue.ts";
import type { Rumour } from "../../shared/cast/state.ts";
import { Rng } from "../../shared/rng.ts";
import type { Cast } from "./engine.ts";
import { addMenace, FACTIONS_MOST, menaceNow, STANDING_MOST } from "./memory.ts";

/** What each deed adds to a survivor's menace, before its weight, and what being filmed adds to what a region heard. */
export const HARASS = 0.5, ROB = 1, HURT = 1, KILL = 3, FILMED = 1;
/** The weight of a deed against someone who mattered: a featured person, or a named one of the people store. */
export const FEATURED = 2, NAMED = 3;
/** Menace known of a player from which people are wary of it (they step aside sooner, charge more, an officer watches),
 * and feared (folk will not talk to it). A grudge of one's own counts as GRUDGE. */
export const WARY = 2, FEARED = 5, GRUDGE = 3;
/** What a word with one of a faction's people lifts its standing by, once a person; and the standing from which its
 * people take a player as a friend, or at which they distrust it. */
export const TALKED = 0.25, LIKED = 2, DISTRUSTED = -2;
/** Seconds what a region heard takes to reach halfway to its neighbours' share of it, and to fade by half. */
const SPREAD_HALF_S = 900, FADE_HALF_S = 3600;
/** A neighbour comes to know this share of what a region knows; below GONE a rumour is forgotten. */
const SPREAD_KEEP = 0.6, GONE = 0.1;
/** Seconds between the spreading passes. */
export const SPREAD_EVERY_S = 5;

/** The consequences the engine schedules from what happened, by scene, and seconds after it they come. */
export const BOUNTY = "consequences:bounty_jar", REVENGE = "consequences:relative_revenge", ADJUSTER = "consequences:insurance_adjuster", REPORTER = "consequences:the_reporter";
const AFTER: Record<string, [number, number]> = {
  [BOUNTY]: [900, 2400], [REVENGE]: [3 * 3600, 8 * 3600], [ADJUSTER]: [600, 1800], [REPORTER]: [600, 1800],
};
/** What a reporter gets wrong, for her `{wrong}` slot. */
const WRONG = ["there were three of you", "you laughed after", "you were in a stolen van", "it was over a parking space", "a gang paid you to do it", "you were wearing a dinosaur mask"];
const RELATIVES = ["sister", "brother", "partner", "cousin", "husband", "wife"];

export class CastMenace {
  private readonly cast: Cast;
  private readonly rng: Rng;
  private last = -1;

  constructor(cast: Cast, seed: number) {
    this.cast = cast;
    this.rng = new Rng(seed);
  }

  /** A survivor's menace now; 0 for one not about. */
  of(player: string): number {
    const m = this.cast.survivors.memory(player);
    return m ? menaceNow(m, this.cast.world.tick(), this.cast.world.rate) : 0;
  }

  /** It did something at (x, z): its menace rises by `by` (falls, below 0), and the region there has heard at least that
   * much of it. Its menace now. */
  add(player: string, by: number, x: number, z: number): number {
    const m = this.cast.survivors.memory(player);
    if (!m) return 0;
    const v = addMenace(m, by, this.cast.world.tick(), this.cast.world.rate);
    this.cast.survivors.changed(player);
    if (by > 0) this.hear(player, this.cast.spots.regionAt(x, z), v);
    return v;
  }

  /** What the region holds of a player is at least `v`. */
  hear(player: string, region: number, v: number): void {
    const r = this.rumour(player, region, true)!;
    if (r.v < v) r.v = v;
  }

  /** What is said of a player at (x, z) goes up (or down) by `by`, and half as much in the regions about. */
  feed(player: string, x: number, z: number, by: number): void {
    const at = this.cast.spots.regionAt(x, z);
    for (const [i, share] of [[at, 1], ...this.around(at).map((n) => [n, 0.5])] as [number, number][]) {
      const r = this.rumour(player, i, by > 0);
      if (r) r.v = Math.max(0, r.v + by * share);
    }
  }

  /** The menace people at (x, z) know of a player: what their region has heard, or a grudge of one's own (`stance` below
   * -0.4, a person it hurt). */
  known(player: string, x: number, z: number, stance = 0): number {
    const r = this.rumour(player, this.cast.spots.regionAt(x, z), false);
    return Math.max(r ? r.v : 0, stance < -0.4 ? GRUDGE : 0);
  }

  /** Every SPREAD_EVERY_S: each region's rumours fade, and its neighbours come to know a share of them. */
  spread(tick: number): void {
    const rate = this.cast.world.rate;
    if (this.last >= 0 && tick - this.last < SPREAD_EVERY_S * rate) return;
    const dt = this.last < 0 ? SPREAD_EVERY_S : (tick - this.last) / rate;
    this.last = tick;
    const regions = this.cast.regions.byIndex;
    const told: [number, string, number][] = [];
    for (const [i, r] of regions) {
      if (!r.rumours) continue;
      for (const [player, ru] of Object.entries(r.rumours)) {
        this.age(ru, tick);
        if (ru.v < GONE) delete r.rumours[player];
        else for (const n of this.around(i)) told.push([n, player, ru.v * SPREAD_KEEP]);
      }
      if (!Object.keys(r.rumours).length) delete r.rumours;
    }
    const k = 1 - 0.5 ** (dt / SPREAD_HALF_S);
    for (const [n, player, target] of told) {
      const was = this.rumour(player, n, false)?.v ?? 0;
      if (was >= target) continue;
      const gain = (target - was) * k;
      if (was + gain < GONE) continue;
      this.rumour(player, n, true)!.v = was + gain;
    }
  }

  /** A faction's standing of a player now; 0 for one not about or no faction. */
  standing(player: string, faction: string | undefined): number {
    if (!faction) return 0;
    return this.cast.survivors.memory(player)?.standing[faction] ?? 0;
  }

  /**
   * What a player did to one of a faction's people (or of none) moves its standing: `by` with that faction; a deed
   * against it (below 0) lifts it, at half, with the factions hostile to it, and lowers it at half with those that guard
   * everyone (the police).
   */
  regard(player: string, faction: string | undefined, by: number): void {
    const m = this.cast.survivors.memory(player);
    if (!m || by === 0) return;
    const move = (f: string, v: number) => {
      if (!Object.hasOwn(m.standing, f) && Object.keys(m.standing).length >= FACTIONS_MOST) return;
      const now = Math.min(STANDING_MOST, Math.max(-STANDING_MOST, (m.standing[f] ?? 0) + v));
      if (Math.abs(now) < 0.01) delete m.standing[f];
      else m.standing[f] = Math.round(now * 100) / 100;
    };
    if (faction) move(faction, by);
    if (by < 0) {
      for (const f of this.cast.cat.factions ?? []) {
        if (f.id === faction) continue;
        if (faction && stanceOf(this.cast.cat, f.id, faction) === "hostile") move(f.id, -by / 2);
        else if (f.guards) move(f.id, by / 2);
      }
    }
    this.cast.survivors.changed(player);
  }

  /** A consequence for a player later, of the consequences library, unless one of it is due already or it played for the
   * player within its cooldown. Whether it was made. */
  later(player: string, scene: string, slots: Record<string, string>): boolean {
    const cast = this.cast, sc = cast.scenes.get(scene), m = cast.survivors.memory(player);
    if (!sc || !m || m.due.some((f) => f.scene === scene)) return false;
    const seen = m.seen[scene];
    if (seen && seen.t + sc.cooldown * cast.world.rate > cast.world.tick()) return false;
    const [lo, hi] = AFTER[scene] ?? [600, 1800];
    return cast.followUp(player, scene, this.rng.range(lo, hi), undefined, slots);
  }

  /** The slots a consequence begins with: who, and what a reporter gets wrong, and who comes back for them. */
  slots(victim: string, deed: string): Record<string, string> {
    return { victim, deed, wrong: WRONG[this.rng.int(WRONG.length)]!, relative: RELATIVES[this.rng.int(RELATIVES.length)]! };
  }

  /** What the region holds of a player, worked out to now; made empty if `make`. */
  private rumour(player: string, region: number, make: boolean): Rumour | null {
    const tick = this.cast.world.tick();
    const r = make ? this.cast.regions.get(region, tick) : this.cast.regions.byIndex.get(region);
    if (!r) return null;
    let ru = r.rumours?.[player];
    if (!ru) {
      if (!make) return null;
      ru = (r.rumours ??= {})[player] = { v: 0, t: tick };
    }
    this.age(ru, tick);
    return ru;
  }

  private age(ru: Rumour, tick: number): void {
    if (tick <= ru.t) return;
    ru.v *= 0.5 ** ((tick - ru.t) / this.cast.world.rate / FADE_HALF_S);
    ru.t = tick;
  }

  /** The regions beside one, four ways. */
  private around(i: number): number[] {
    const { cols, rows } = this.cast.spots, c = i % cols, r = Math.floor(i / cols), out: number[] = [];
    if (c > 0) out.push(i - 1);
    if (c < cols - 1) out.push(i + 1);
    if (r > 0) out.push(i - cols);
    if (r < rows - 1) out.push(i + cols);
    return out;
  }
}
