// The ion strikes' frame part, which comes late (ion-late.ts) in place of the first frame's stand-in (ion-load.ts): it
// hands the scene's pass the strikes and the tick to draw them at, and the sounds what hears them.
//
// They are drawn at the render clock, the newest tick the client has heard of, not at the tick the remote bodies are
// shown at: a strike's blast (EVENT_BLAST) is drawn as it arrives, and the beam must come down with it, not a tenth of a
// second after; and a warning's time left is the most current the client knows.

import type { Heightfield } from "../../shared/world/heightfield.ts";
import type { AppFrame, FramePart } from "./frame.ts";
import { ionOf, type IonKept } from "./ion.ts";
import { IonPass, RING_WIDE } from "./render/passes/ion.ts";
import type { Scene } from "./render/scene.ts";
import { IonHearing } from "./sound/ion.ts";
import type { Sounds } from "./sound/sounds.ts";

/** The strikes told and the tick, fractional, to draw and hear them at; and the ground round each, by id, once found. */
export interface IonShown {
  strikes: readonly IonKept[];
  tick: number;
  relief?: Map<number, IonRelief>;
}

/** Metres under and over a strike's point the ground lies within its widest ring, and over it within its radius. */
export interface IonRelief {
  low: number;
  high: number;
  disc: number;
}

/** Metres over and under its point the ground is followed round a strike. */
const RELIEF_MOST = 8;

/**
 * The ground's relief round `k`: its centre, and twelve points round each of four rings out to the widest. Only the ground:
 * a car or a wall beside the point would stand the ring up round all of it.
 */
export function reliefOf(hf: Heightfield, k: IonKept): IonRelief {
  const out = { low: 0, high: 0, disc: 0 }, wide = Math.max(1, k.radius) * RING_WIDE;
  for (let ring = 0; ring <= 4; ring++) {
    const r = (wide * ring) / 4;
    for (let i = 0; i < (ring === 0 ? 1 : 12); i++) {
      const h = Math.max(-RELIEF_MOST, Math.min(RELIEF_MOST, hf.heightAt(k.x + r * Math.cos((i * Math.PI) / 6), k.z + r * Math.sin((i * Math.PI) / 6)) - k.y));
      out.low = Math.min(out.low, h);
      out.high = Math.max(out.high, h);
      if (r <= k.radius) out.disc = Math.max(out.disc, h);
    }
  }
  return out;
}

/** Hands `scene` the strikes to draw, making its pass the first time; null takes the pass away. */
export function showIon(scene: Scene, shown: IonShown | null): void {
  if (!shown) scene.ionPass = null;
  else (scene.ionPass ??= new IonPass(scene.assets, scene.palette)).shown = shown;
}

export class IonShow implements FramePart {
  readonly shown: IonShown = { strikes: [], tick: 0, relief: new Map() };
  private heard: Sounds | null = null;
  private readonly sounds: () => Sounds | null;

  /** `sounds` gives the app's sounds, or null while it has none. */
  constructor(sounds: () => Sounds | null) {
    this.sounds = sounds;
  }

  step(f: AppFrame): void {
    const s = f.session, shown = this.shown;
    shown.strikes = ionOf(s).strikes;
    shown.tick = s.renderClock;
    const relief = shown.relief!;
    for (const k of shown.strikes) if (!relief.has(k.id)) relief.set(k.id, reliefOf(f.world.hf, k));
    if (relief.size > shown.strikes.length) for (const id of relief.keys()) if (!shown.strikes.some((k) => k.id === id)) relief.delete(id);
    showIon(f.scene, shown);
    const sounds = this.sounds();
    if (sounds !== null && sounds !== this.heard) {
      this.heard = sounds;
      sounds.producers.push(new IonHearing(this));
    }
  }
}
