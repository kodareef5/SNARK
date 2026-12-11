// What the world sounds like where the ear is: a bed for the place and the time of day, the shore when the sea is near,
// wind high up, the muffled deep under water, the sea's or a lake's, and a short stinger as day breaks and as it ends. The
// ambience's rules (ambience.ts) give a city's beds, its spots and its fixed places; where none of their beds holds, the
// world's own plays, read from what the client has: the sea round the ear makes a beach (or the open sea), many trees round
// it a jungle, and anywhere else grass. Two beds at most fade across as the ear moves and the clock turns.

import { SUNRISE, SUNSET } from "../../../shared/sim/clock.ts";
import type { AmbienceRules } from "../../../shared/sound/ambience.ts";
import { cueKey } from "../../../shared/sound/cues.ts";
import type { Heightfield } from "../../../shared/world/heightfield.ts";
import { seaHere } from "../../../shared/world/water.ts";
import { Ambience, type AmbienceMap, type AmbienceOut } from "./ambience.ts";

/** Metres round the ear the sea and the trees are looked for. */
const RING = 30;
const RING_POINTS = 12;
/** Trees within RING that make a jungle. */
const JUNGLE_TREES = 14;
/** Metres above the ground at which wind is heard, and blows hard. */
const WIND_LIGHT = 12;
const WIND_STRONG = 35;
/** Metres per second at which the air over a glider is at its loudest: its dive. */
const GLIDER_LOUD = 17;

const BIOMES = ["beach", "jungle", "grass"];
const BED = BIOMES.map((b) => [cueKey(`bed/${b}/day`), cueKey(`bed/${b}/night`)]);
const K = {
  sea: cueKey("bed/sea"),
  under: cueKey("underwater"),
  shore: cueKey("shore"),
  windLight: cueKey("wind/light"),
  windStrong: cueKey("wind/strong"),
  glider: cueKey("glider/air"),
  dawn: cueKey("stinger/dawn"),
  dusk: cueKey("stinger/dusk"),
};
/** Loop ids of world.ts's beds, for Sounds.loop: the first two are the beds that fade across, then the sea and the rest. */
export const WORLD_LOOPS = 100;

export type Loop = (id: number, key: number, level: number, on: boolean) => void;

export class WorldSounds {
  /** The ambience's rules at work, or null where the build gave none. */
  readonly ambience: Ambience | null;
  private hour = -1;
  /** What the ear was last found to be near, kept a while so that a bed does not flicker at an edge. */
  biome = 2;
  /** What the music hears of the place: under water, night, and the open sea about the ear. */
  under = false;
  night = false;
  get openSea(): boolean {
    return this.sea >= 0.85;
  }
  private recheckMs = 0;
  private sea = 0;
  /** The bed in each of the two loops that fade across, and which is heard. */
  private readonly slot = [-1, -1];
  private readonly slotLevel = [1, 1];
  private current = 0;

  /** `ids`: the registry's content ids by kind, which the rules' emitters of pieces match. */
  constructor(rules: AmbienceRules | null = null, ids: readonly string[] = []) {
    this.ambience = rules ? new Ambience(rules, ids) : null;
  }

  /**
   * One frame at the ear (x, y, z), `hour` of the day; `trees(x, z, r)` counts trees within r metres. An hour `turned` by a
   * setting or the sundial crosses sunrise or sunset without its stinger, however often it is swept across. `glide` is the
   * speed of the player's own body under an open glider, in metres per second, or 0. `map` is what the ambience reads of
   * the map near the ear, and `out` where its spots and fixed places are heard; without `out` it gives only the bed.
   */
  update(nowMs: number, hf: Heightfield, x: number, y: number, z: number, hour: number, trees: (x: number, z: number, r: number) => number, loop: Loop, once: (key: number) => void, turned = false, glide = 0, map: AmbienceMap | null = null, out: AmbienceOut | null = null): void {
    const above = y - Math.max(hf.heightAt(x, z), hf.waterAt(x, z));
    if (nowMs >= this.recheckMs) {
      this.recheckMs = nowMs + 1000;
      let wet = 0;
      for (let k = 0; k < RING_POINTS; k++) {
        const a = (k / RING_POINTS) * Math.PI * 2;
        const sx = x + Math.cos(a) * RING, sz = z + Math.sin(a) * RING;
        if (hf.heightAt(sx, sz) < hf.seaLevel && seaHere(hf.water, sx, sz)) wet++;
      }
      this.sea = wet / RING_POINTS;
      const near = trees(x, z, RING);
      this.biome = this.sea > 0 ? 0 : near >= JUNGLE_TREES ? 1 : 2;
      this.ambience?.survey(hf, x, y, z, hour, this.sea, near, above, map);
    }
    const under = y < hf.waterTop(x, y, z);
    this.under = under;
    this.night = hour < SUNRISE || hour >= SUNSET;
    const night = hour < SUNRISE || hour >= SUNSET ? 1 : 0;
    const openSea = this.sea >= 0.85;
    const city = this.ambience ? this.ambience.bed(hour) : -1;
    const bed = under || openSea ? -1 : city >= 0 ? city : BED[this.biome]![night]!;
    // A new bed takes the loop the last but one had, so no more than two fade across.
    if (bed >= 0 && bed !== this.slot[this.current]) {
      this.current = 1 - this.current;
      this.slot[this.current] = bed;
    }
    if (bed >= 0) this.slotLevel[this.current] = city >= 0 ? this.ambience!.bedLevelNow : 1;
    for (let k = 0; k < 2; k++) loop(WORLD_LOOPS + k, this.slot[k]!, this.slotLevel[k]!, bed >= 0 && k === this.current);
    loop(WORLD_LOOPS + 10, K.sea, 1, !under && openSea);
    loop(WORLD_LOOPS + 11, K.under, 1, under);
    loop(WORLD_LOOPS + 12, K.shore, Math.min(1, this.sea * 3), !under && this.sea > 0 && !openSea);
    loop(WORLD_LOOPS + 13, K.windLight, Math.min(1, (above - WIND_LIGHT) / WIND_LIGHT), !under && above > WIND_LIGHT && above <= WIND_STRONG);
    loop(WORLD_LOOPS + 14, K.windStrong, 1, !under && above > WIND_STRONG);
    // The air over the own body's wings: `glide` is its speed under an open glider, 0 with none open.
    loop(WORLD_LOOPS + 15, K.glider, Math.min(1, 0.25 + (0.75 * glide) / GLIDER_LOUD), !under && glide > 0);
    if (out && !under) this.ambience?.frame(nowMs, hour, hf, x, y, z, above, out);
    if (this.hour >= 0 && !under && !turned) {
      if (this.hour < SUNRISE && hour >= SUNRISE && hour < SUNRISE + 1) once(K.dawn);
      if (this.hour < SUNSET && hour >= SUNSET && hour < SUNSET + 1) once(K.dusk);
    }
    this.hour = hour;
  }
}
