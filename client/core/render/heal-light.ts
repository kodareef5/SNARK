import { UNGRADED } from "./fire-light.ts";

// The perimeter and its outgoing wave use narrow strips. Only the recipients' marks face the eye.
export const HEAL_LIGHT = `vec4 healLight() {
  vec2 p = abs(vCorner);
  int style = int(vGrey * 255.0 + 0.5);
  float shine, glow;
  if (style < 2) {
    float aa = min(0.4, fwidth(vCorner.x));
    float thread = 1.0 - smoothstep(0.035, 0.13 + aa, p.x);
    float halo = 1.0 - smoothstep(0.0, 1.0, p.x);
    if (style == 0) {
      float crest = max(0.0, cos(vFloor + vCorner.y * vB.g * 3.141593));
      crest *= crest;
      shine = thread * (0.47 + 0.52 * crest * crest);
      glow = halo * (0.23 + 0.22 * crest);
    } else {
      shine = 0.58 * thread;
      glow = halo * (0.39 - 0.27 * vCorner.x);
    }
  } else if (style == 7) {
    float r = length(p);
    float halo = 1.0 - smoothstep(0.08, 1.0, r);
    glow = halo * halo * 0.92;
    shine = 0.2 * (1.0 - smoothstep(0.0, 0.45, r));
  } else if (style >= 5) {
    float h = (style == 5 ? vCorner.y : -vCorner.y) + 0.62 * p.x;
    float d = max(abs(abs(h - 0.16) - 0.23) - 0.102, p.x - 0.58);
    float aa = clamp(fwidth(d), 0.025, 0.27);
    shine = 1.0 - smoothstep(-aa * 0.5, aa * 0.5, d);
    glow = 0.54 * (1.0 - smoothstep(0.0, 0.38, d));
  } else if (style == 4) {
    float r = length(p);
    float edge = abs(r - 0.68);
    float spoke = 0.5 + 0.5 * cos(3.0 * atan(vCorner.y, vCorner.x) - vFloor * 6.283185);
    shine = (1.0 - smoothstep(0.009, 0.028 + fwidth(r), edge)) * (0.14 + 0.44 * spoke);
    glow = (1.0 - smoothstep(0.0, 1.0, r)) * 0.33 + 0.26 * (1.0 - smoothstep(0.0, 0.22, edge));
  } else {
    float r = length(p);
    float mark = max(min(p.x, p.y) - 0.125, max(p.x, p.y) - 0.45);
    float d = style == 2 ? mark : r - 0.18;
    float aa = clamp(fwidth(d), 0.025, 0.38);
    shine = 1.0 - smoothstep(-0.5 * aa, 0.5 * aa, d);
    glow = 0.45 * (1.0 - smoothstep(0.0, 1.0, r));
  }
  float a = covers(1.0);
  vec3 light = vA.r > 0.5 ? vA * glow + mix(vA, vec3(1.0), 0.34) * shine
                           : vec3(0.14, 1.0, 0.48) * glow + vec3(0.57, 1.0, 0.69) * shine;
#ifdef LIGHT_TARGET
  light = ${UNGRADED("light * light")};
#endif
  return vec4(light * a, min(1.0, 0.64 * glow + 0.88 * shine) * a);
}
`;
