// A flyer with moves (shared/sim/soar.ts) comes with code of its own (soar-late.ts), fetched the first time one is in
// view. Until it comes such a flyer is stepped and posed as any flyer, and the server corrects its rider.

import { electricSwimmer } from "../../shared/sim/school.ts";
import type { CreatureGroundActions } from "../../shared/content/defs.ts";
import type { Registry } from "../../shared/content/registry.ts";
import type { AppFrame, FramePart } from "./frame.ts";
import type { ActionModel } from "./hud/action.ts";
import type { ClientSession, RemoteSample } from "./session.ts";
import type { SoundProducer, Sounds } from "./sound/sounds.ts";

/** What the late file gives the HUD: the action line's words, and the prompt's for a device in an act. */
export const SOAR_CODE: {
  code: {
    fill(m: ActionModel & { ammo: string }, session: ClientSession, c: CreatureGroundActions): void;
    words(c: CreatureGroundActions, flying: boolean, inv: string, device: number, act: number): string;
  } | null;
} = { code: null };

/** What the late sounds read each frame: the bodies in view. */
export interface SoarSeen {
  remote: RemoteSample | null;
}

/** What the late file gives the sounds (sound/soar.ts): what hears such flyers' moves. */
export const SOAR_SOUND: { hearing: ((reg: Registry, seen: SoarSeen) => SoundProducer) | null } = { hearing: null };

export const SOAR_FX: { make: (() => FramePart) | null } = { make: null };

let asked: Promise<unknown> | null = null;
let acid: Promise<unknown> | null = null;

/** Asks for the code once such a flyer is among the bodies in view. A fetch that fails is asked again. */
export class SoarPart implements FramePart {
  private frame = 0;
  private light: FramePart | null = null;
  private readonly seen: SoarSeen = { remote: null };
  private readonly sounds: () => Sounds | null;
  private heard: Sounds | null = null;

  /** `sounds` gives the app's sounds, or null while it has none. */
  constructor(sounds: () => Sounds | null) {
    this.sounds = sounds;
  }

  step(f: AppFrame): void {
    this.seen.remote = f.remote;
    if (SOAR_FX.make) (this.light ??= SOAR_FX.make()).step(f);
    const sounds = this.sounds();
    if (SOAR_SOUND.hearing && sounds !== null && sounds !== this.heard) {
      this.heard = sounds;
      sounds.producers.push(SOAR_SOUND.hearing(f.reg, this.seen));
    }
    if (asked || (this.frame++ & 7) !== 0) return;
    const r = f.remote, moves = f.reg.groundActions;
    for (let i = -1; i < r.count; i++) {
      const action = moves[i < 0 ? f.session.bodyKind : r.kind[i]!];
      if (!acid && (action?.secondary?.spit || (i >= 0 && electricSwimmer(f.reg.ids[r.kind[i]!])))) acid = import("./render/wyvern.ts").catch(() => void (acid = null));
      if (!action?.soar) continue;
      asked = import("./soar-late.ts").catch(() => void (asked = null));
      return;
    }
  }
}
