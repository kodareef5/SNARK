// The teleports in the first frame: a frame part that asks for the show's code once the session is told of a teleport,
// and the HUD widget's place. Both hand their work to that code (teleport-late.ts) once it has come.

import type { AppFrame, FramePart } from "../frame.ts";
import type { HudLayout, HudWidget } from "../hud/widget.ts";
import { band } from "../hud/widget.ts";
import type { HudModel } from "../hud.ts";
import type { Sounds } from "../sound/sounds.ts";
import { askTeleports, teleportTold } from "../teleport-load.ts";
import type { UiFrame } from "../ui/nodes.ts";

/** The traveller's words, its edge, its flash and its field. */
export const KEY_TELEPORT = 3900;
export const TELEPORT_KEYS = 6;

/** What the traveller sees, which the show's code works out (teleport/view.ts). */
export interface TeleportShown {
  /** The far pad's name and the bodies going, while this body stands on a pad that charges; "" for none. */
  name: string;
  count: number;
  /** The share of the charge gone, 0 to 1. */
  charge: number;
  /** The cyan edge, the flash over the move, and the field held while the ground is late, each 0 to 1. */
  edge: number;
  flash: number;
  field: number;
}

/** What teleport-late.ts gives: the frame's work, and the widget's drawing. */
export interface TeleportCode {
  step(f: AppFrame, sounds: Sounds | null): void;
  build(f: UiFrame, m: HudModel, at: HudLayout): void;
}

/** Makes one app's show, once teleport-late.ts has come; each app keeps its own. */
export const TELEPORT_CODE: { make: (() => TeleportCode) | null } = { make: null };

/** The HUD's hold on this app's show, which the part sets. */
export interface TeleportModel {
  teleport: TeleportCode | null;
}

export class TeleportPart implements FramePart {
  /** Whether the code was asked for, which it is once the session is told of a teleport. */
  asked = false;
  /** This app's show, made once its code has come. */
  code: TeleportCode | null = null;
  private readonly sounds: () => Sounds | null;

  /** `sounds` gives the app's sounds, or null while it has none. */
  constructor(sounds: () => Sounds | null) {
    this.sounds = sounds;
  }

  step(f: AppFrame): void {
    if (!this.asked) {
      if (!teleportTold(f.session)) return;
      this.asked = true;
      askTeleports().catch(() => (this.asked = false));
    }
    const make = TELEPORT_CODE.make;
    if (!make) return;
    const code = (this.code ??= make());
    (f.hud as HudModel & TeleportModel).teleport = code;
    code.step(f, this.sounds());
  }
}

export const TELEPORT_WIDGET: HudWidget<TeleportModel> = {
  name: "teleport",
  bands: [band(KEY_TELEPORT, TELEPORT_KEYS)],
  make: () => ({ teleport: null }),
  build(f, m, at) {
    m.teleport?.build(f, m, at);
  },
};
