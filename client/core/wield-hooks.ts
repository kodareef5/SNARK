// What a wielded blade's code (wield-late.ts) hands the other late files, so that none of them waits for another: each
// reads its slot each frame, and finds it empty until that code has come.

import type { Impacts } from "./impacts-late.ts";
import type { Camera } from "./render/camera.ts";
import type { FireLights } from "./render/fire-lights.ts";
import type { SoundProducer } from "./sound/sounds.ts";
import type { WieldMoment } from "./sound/wield.ts";

export const WIELD: {
  /** The blows on bodies (ClientSession.impacts) that are a blade's: its own code throws their sparks, as the blade is drawn to land. */
  taken: WeakSet<object> | null;
  /** The strikes' drawing, which the contacts hand over each frame (contact-details-late.ts). */
  impacts: Impacts | null;
  /** What the blows are heard by (sound/wield.ts), which the sounds ask each frame. */
  hearing: SoundProducer | null;
  /** The light the frame's arcs throw, which the blasts hand on with their own (render/blasts.ts). */
  light: ((lights: FireLights, cam: Camera) => void) | null;
  /** The moments the blows' sounds take (sound/wield.ts WIELD_CUES). A cut tree's show adds its own (tree-cut-late.ts). */
  moments: WieldMoment[] | null;
} = { taken: null, impacts: null, hearing: null, light: null, moments: null };
