// The flight lab's crafts, by name: the families of scenes each has and how one is played. A new craft is a line here.

import { CREATURE_LAB } from "./creature-lab.ts";
import { playGlider } from "./glider-lab.ts";
import { GLIDER_FAMILIES, gliderScene, type GliderFamily } from "./glider-scenes.ts";
import { playHeli } from "./heli-lab.ts";
import { HELI_FAMILIES, heliScene, type HeliFamily } from "./heli-scenes.ts";
import { play } from "./lab.ts";
import type { Mode, Played } from "./played.ts";
import { FAMILIES, scene, type Family } from "./scenes.ts";
import { SKATE_LAB } from "./skate-lab.ts";
import { CITY_ON, cityOn, playCity } from "./city.ts";
import { playSpot } from "./spot.ts";

export interface LabCraft {
  readonly families: readonly string[];
  /** Plays seed `seed` of `family`; with `trace`, a line a tick is pushed to it. */
  play(family: string, seed: number, mode: Mode, trace?: string[]): Played;
}

export const LABS: Readonly<Record<string, LabCraft>> = {
  suit: {
    families: FAMILIES,
    play: (f, seed, mode, trace) => {
      const s = f.startsWith(CITY_ON) ? cityOn(f.slice(CITY_ON.length), seed) : scene(f as Family, seed);
      return s.city ? playCity(s, mode, trace) : s.spot ? playSpot(s, mode, trace) : play(s, mode, trace);
    },
  },
  glider: { families: GLIDER_FAMILIES, play: (f, seed, mode, trace) => playGlider(gliderScene(f as GliderFamily, seed), mode, trace) },
  skate: SKATE_LAB,
  heli: { families: HELI_FAMILIES, play: (f, seed, mode, trace) => playHeli(heliScene(f as HeliFamily, seed), mode, trace) },
  creature: CREATURE_LAB,
};
