// The ion strikes' frame part, which comes late (ion-late.ts) in place of the first frame's stand-in (ion-load.ts): it
// hands the scene's pass the strikes and the tick to draw them at, and the sounds what hears them.
//
// They are drawn at the render clock, the newest tick the client has heard of, not at the tick the remote bodies are
// shown at: a strike's blast (EVENT_BLAST) is drawn as it arrives, and the beam must come down with it, not a tenth of a
// second after; and a warning's time left is the most current the client knows.

import type { AppFrame, FramePart } from "./frame.ts";
import { ionOf, type IonKept } from "./ion.ts";
import { IonPass } from "./render/passes/ion.ts";
import type { Scene } from "./render/scene.ts";
import { IonHearing } from "./sound/ion.ts";
import type { Sounds } from "./sound/sounds.ts";

/** The strikes told and the tick, fractional, to draw and hear them at. */
export interface IonShown {
  strikes: readonly IonKept[];
  tick: number;
}

/** Hands `scene` the strikes to draw, making its pass the first time; null takes the pass away. */
export function showIon(scene: Scene, shown: IonShown | null): void {
  if (!shown) scene.ionPass = null;
  else (scene.ionPass ??= new IonPass(scene.assets, scene.palette)).shown = shown;
}

export class IonShow implements FramePart {
  readonly shown: IonShown = { strikes: [], tick: 0 };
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
    showIon(f.scene, shown);
    const sounds = this.sounds();
    if (sounds !== null && sounds !== this.heard) {
      this.heard = sounds;
      sounds.producers.push(new IonHearing(this));
    }
  }
}
