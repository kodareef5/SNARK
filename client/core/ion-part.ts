// The ion strikes in the first frame: a frame part that asks for their code once the session is told of a strike, then
// hands the scene the strikes and the tick to draw them at, and the sounds what hears them. The code that draws and hears
// comes in a file of its own (ion-late.ts), so a survivor never warned of a strike never fetches it.
//
// They are drawn at the render clock, the newest tick the client has heard of, not at the tick the remote bodies are
// shown at: a strike's blast (EVENT_BLAST) is drawn as it arrives, and the beam must come down with it, not a tenth of a
// second after; and a warning's time left is the most current the client knows.

import type { Assets } from "./assets/assets.ts";
import type { AppFrame, FramePart } from "./frame.ts";
import { ionOf, ionTold, type IonKept } from "./ion.ts";
import type { Pass } from "./render/pass.ts";
import { Scene } from "./render/scene.ts";
import type { SoundProducer, Sounds } from "./sound/sounds.ts";

/** The strikes told and the tick, fractional, to draw and hear them at. */
export interface IonShown {
  strikes: readonly IonKept[];
  tick: number;
}

/** The scene's pass for the strikes (render/passes/ion.ts), and what its last frame drew. */
export interface IonDrawn extends Pass {
  shown: IonShown | null;
  warnings: number;
  strikes: number;
  draws: number;
}

/** What ion-late.ts gives: the scene's pass and what hears the strikes. */
export interface IonCode {
  Pass: new (assets: Assets, palette: Uint8Array) => IonDrawn;
  hearing(from: { readonly shown: IonShown | null }): SoundProducer;
}

let asked: Promise<unknown> | null = null;

/** The strikes' code, fetched once. A fetch that fails may be asked again. */
export function askIon(): Promise<unknown> {
  return (asked ??= import("./ion-late.ts").catch((e: unknown) => {
    asked = null;
    throw e;
  }));
}

export class IonPart implements FramePart {
  /** Whether the code was asked for, which it is once the session is told of a strike. */
  asked = false;
  /** The strikes as handed on, or null before the code has come. */
  shown: IonShown | null = null;
  private heard: Sounds | null = null;
  private readonly sounds: () => Sounds | null;
  private readonly failed = (): void => {
    this.asked = false;
  };

  /** `sounds` gives the app's sounds, or null while it has none. */
  constructor(sounds: () => Sounds | null) {
    this.sounds = sounds;
  }

  step(f: AppFrame): void {
    const s = f.session;
    if (!this.asked) {
      if (!ionTold(s)) return;
      this.asked = true;
      askIon().catch(this.failed);
    }
    const code = Scene.ion;
    if (!code) return;
    const shown = (this.shown ??= { strikes: [], tick: 0 });
    shown.strikes = ionOf(s).strikes;
    shown.tick = s.renderClock;
    f.scene.ionShown = shown;
    const sounds = this.sounds();
    if (sounds !== null && sounds !== this.heard) {
      this.heard = sounds;
      sounds.producers.push(code.hearing(this));
    }
  }
}
