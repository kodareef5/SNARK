// Where a field's shell meets the ground and what stands on it. A see-through draw has no depth to find that by, so the
// lit programs draw it themselves from the frame block, as an orb's light is drawn (orb-light.ts): a point glows where it
// lies within LINE_HALF of the shell of one of the two nearest fields (passes/fields.ts fills fFields), coloured by
// whether the eye's body passes it. The text is in the
// first frame with the rest of the lit programs'; a frame with no field near pays one comparison.

import { FIELDS_AT, FRAME } from "./packet.ts";

/** Metres either side of the shell a point glows at, at the most. */
export const LINE_HALF = 0.15;
/** The line's light at its middle at full strength, after exposure: of a shell the eye's body passes, and of one it does not. */
export const LINE_FRIEND = [0.06, 0.55, 0.72] as const;
export const LINE_FOE = [0.55, 0.06, 0.45] as const;

type Numbers = ArrayLike<number>;

/** The line's light on the point the software render is lighting, before exposure, which `lit` (surface.ts) adds. */
export const fieldCast = new Float64Array(3);

/**
 * Sets `fieldCast` for a camera-relative point, from the frame block; nothing where the tier draws no line there.
 * `pixel` is the metres a pixel spans there: a line thinner than a pixel and a half is widened and dimmed to it.
 */
export function fieldSees(frame: Numbers, on: boolean, x: number, y: number, z: number, pixel = 0): void {
  fieldCast[0] = fieldCast[1] = fieldCast[2] = 0;
  if (!on) return;
  const exposure = Math.max(frame[FRAME.exposure]!, 0.001);
  for (let i = 0; i < 2; i++) {
    const at = FIELDS_AT + i * 4, r = frame[at + 3]!, strength = frame[FIELDS_AT + 8 + i]!;
    if (!(r > 0)) continue;
    const d = Math.abs(Math.hypot(x - frame[at]!, y - frame[at + 1]!, z - frame[at + 2]!) - r);
    const w = Math.max(LINE_HALF, 1.5 * pixel), t = Math.max(0, 1 - d / w);
    const glow = (t * t * (LINE_HALF / w) * Math.abs(strength)) / exposure, colour = strength >= 0 ? LINE_FRIEND : LINE_FOE;
    for (let c = 0; c < 3; c++) fieldCast[c]! += colour[c]! * glow;
  }
}

const g = (v: number): string => v.toFixed(3);
/** `fieldSees` in GLSL, after LIGHT, which declares gField: one branch where no field is near, and the pixel's width the distance's own derivative. */
export const FIELD_LINE_GLSL = `#ifdef FIELD_LINE
void fieldSees(vec3 rel) {
  gField = vec3(0.0);
  if (fFields[0].w <= 0.0) return;
  vec2 d = vec2(abs(length(rel - fFields[0].xyz) - fFields[0].w), abs(length(rel - fFields[1].xyz) - fFields[1].w));
  vec2 w = max(vec2(${g(LINE_HALF)}), 1.5 * fwidth(d));
  vec2 t = max(1.0 - d / w, 0.0) * step(0.0001, vec2(fFields[0].w, fFields[1].w));
  vec2 glow = t * t * (${g(LINE_HALF)} / w) * abs(fFields[2].xy) / max(fSunColor.w, 0.001);
  vec3 friend = vec3(${LINE_FRIEND.map(g).join(", ")}), foe = vec3(${LINE_FOE.map(g).join(", ")});
  gField = mix(foe, friend, step(0.0, fFields[2].x)) * glow.x + mix(foe, friend, step(0.0, fFields[2].y)) * glow.y;
}
#endif
`;
