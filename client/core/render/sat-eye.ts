// The uplink's eye: the engine's own camera straight down, north up. The wheel sets F, the metres of ground the picture
// is high; the eye stands EYE_RATIO F over the ground, held between EYE_LOWEST and EYE_HIGHEST, and the lens narrows
// the rest, so every reach that divides by the zoom sees the ground as an eye `height / zoom` off would.
// `satEye` places the camera; `eyeView` is what the scene draws by while `Scene.eye` is on (planning/workstreams/uplink.md).

import { magnification } from "../optics.ts";
import { EYE_CODE } from "./pass.ts";

/** The eye's height over the ground for each metre of ground in the picture's height: a lens of about 20 degrees. */
export const EYE_RATIO = 2.84;
export const EYE_LOWEST = 1000;
/** The haze's closed form (atmosphere.ts hazeAmount) overflows a float from about 35 km up. */
export const EYE_HIGHEST = 30000;
/** The player's own lens, which the zoom is counted against: the camera's 70 degrees. */
export const BASE_FOV = 1.2217;
/** Straight down. The camera's turn with yaw 0 then puts north up and east to the right. */
export const DOWN = -Math.PI / 2;
/** Under this many metres of `height / zoom` the eye fits one shadow cascade round the picture; over it none. */
export const EYE_SHADOW = 150;
/**
 * The picture's half diagonal on the ground is grown by these before anything fades or is left out past it: ground lower
 * than under the eye lies farther along its rays, and what stands outside the picture leans into it.
 */
export const FADE_GROW = 1.1;
export const FADE_PAD = 32;
export const REACH_GROW = 1.25;
export const REACH_PAD = 64;
/**
 * Pixels of radius under which a map's piece the near store holds is a speck from the eye and left out: with 1 km of
 * ground in the picture a kerb, a roof's fan or a parked car, which the far city round it does not draw either.
 */
export const EYE_SPECK = 4;

/** Where the camera goes for a picture of ground `ground` metres high. */
export interface SatEye {
  /** Metres over the ground under it. */
  readonly height: number;
  /** The lens, vertical radians, and how many times it magnifies the player's (Camera.zoom). */
  readonly fovY: number;
  readonly zoom: number;
  /** Metres of ground across and up the picture, on flat ground. */
  readonly width: number;
  readonly ground: number;
}

export function satEye(ground: number, aspect: number, base = BASE_FOV): SatEye {
  const height = Math.min(EYE_HIGHEST, Math.max(EYE_LOWEST, EYE_RATIO * ground));
  const fovY = 2 * Math.atan(ground / (2 * height));
  return { height, fovY, zoom: magnification(base, fovY), width: ground * aspect, ground };
}

/** What a frame from the eye draws by. Distances are along the ground from under the eye, but `split`, which is along the view. */
export interface EyeView {
  /** Half the picture's diagonal on the ground under the eye. */
  readonly corner: number;
  /** Nothing fades or is fogged short of this. */
  readonly fade: number;
  /** Nothing is drawn past this: the scene's view. */
  readonly reach: number;
  /** Where the near depth range ends: half the eye's height, so the ground has fine depth steps. */
  readonly split: number;
  /** The one shadow cascade, its middle along the view and its radius, or 0 for none. */
  readonly cascade: number;
  readonly radius: number;
  /** Pixels of radius under which a map's piece is left out (EYE_SPECK). */
  readonly speck: number;
}

/** The eye's view, `lift` metres over the ground under it, through a camera with this lens, aspect and zoom; `shadows` false casts none. */
export function eyeView(lift: number, fovY: number, aspect: number, zoom: number, shadows = true): EyeView {
  const corner = lift * Math.tan(fovY / 2) * Math.hypot(1, aspect);
  const shadow = shadows && lift / Math.max(zoom, 1e-6) < EYE_SHADOW;
  return {
    corner,
    fade: corner * FADE_GROW + FADE_PAD,
    reach: corner * REACH_GROW + REACH_PAD,
    split: lift / 2,
    cascade: shadow ? lift : 0,
    radius: shadow ? corner * FADE_GROW + FADE_PAD : 0,
    speck: EYE_SPECK,
  };
}

EYE_CODE.view = eyeView;
