// The light of Sir. EE's lane (ee-lane.ts). It is one of the late beams' kinds, so no other particle pays for it.
import { UNGRADED } from "./fire-light.ts";

/** What a lane card is, in its grey byte. */
export const LANE_RIBBON = 0, LANE_DASH = 1, LANE_ARC = 2, LANE_RING = 3, LANE_PIN = 4;
/** Metres from one chevron of a ribbon to the next, from one dash to the next, and from one pulse of an arc to the next. */
export const LANE_CHEVRON = 1.6, LANE_DASHES = 2.4, LANE_PULSE = 9;

const f = (n: number): string => n.toFixed(2);

/**
 * A lane card's light and how much of it shows. `vCorner.x` is across the card and `vCorner.y` along it. `vFloor` is the
 * metres along the route at its middle, less how far the pattern has flowed, and `vHalf` is half its length. `vB` holds
 * how much shows at its start and at its end. A ring's `vFloor` is its beat, from 0 to 1. After DETAIL_KEEPS and FRAME_BLOCK.
 */
export const LANE_LIGHT = `vec4 laneLight() {
  float across = abs(vCorner.x), metres = vFloor + vCorner.y * vHalf, r = length(vCorner), up = 0.5 + 0.5 * vCorner.y;
  float gem = across / 0.82 + abs(up - 0.8) / 0.16;
  // Every gradient is taken before covers(), which may discard.
  float pixel = max(fwidth(vCorner.x), 0.0001), stride = max(fwidth(metres), 0.0001), rim = max(fwidth(r), 0.0001), facet = max(fwidth(gem), 0.0001);
  float shows = covers(mix(vB.r, vB.g, up));
  int style = int(vGrey * 255.0 + 0.5);
  float a, white = 0.0;
  if (style == ${LANE_RIBBON}) {
    // Chevrons flow forward between two rails. Far off they are too fine to draw and become an even line.
    float body = 1.0 - smoothstep(0.66, 1.0, across);
    float fine = clamp((${f(LANE_CHEVRON)} / stride - 4.0) / 6.0, 0.0, 1.0);
    float t = fract((metres + 0.46 * across) / ${f(LANE_CHEVRON)}), soft = min(0.25, 1.5 * stride / ${f(LANE_CHEVRON)});
    float bar = smoothstep(0.0, 0.5, t) * (1.0 - smoothstep(0.5, 0.5 + soft, t));
    float flow = mix(0.3, bar * bar, fine);
    float rail = 1.0 - smoothstep(0.03, 0.05 + 1.5 * pixel, abs(across - 0.8));
    a = body * (0.1 + 0.8 * flow + 0.32 * rail);
    white = 0.55 * flow * fine;
  } else if (style == ${LANE_DASH}) {
    float t = fract(metres / ${f(LANE_DASHES)}), soft = min(0.2, 1.5 * stride / ${f(LANE_DASHES)});
    a = 0.6 * smoothstep(0.0, soft, t) * (1.0 - smoothstep(0.34, 0.34 + soft, t)) * (1.0 - smoothstep(0.3, 0.75, across));
  } else if (style == ${LANE_ARC}) {
    // A thin line in a soft glow. A pulse runs along it to the landing, its head bright and its tail behind it.
    float core = 1.0 - smoothstep(0.14, 0.14 + 2.0 * pixel, across), halo = (1.0 - across) * (1.0 - across);
    float t = fract(metres / ${f(LANE_PULSE)}), soft = min(0.2, 1.5 * stride / ${f(LANE_PULSE)});
    float head = pow(t, 6.0) * (1.0 - smoothstep(1.0 - soft, 1.0, t));
    a = 0.5 * core + 0.16 * halo + head * (0.5 * core + 0.6 * halo);
    white = 0.15 * core + 0.8 * head * core;
  } else if (style == ${LANE_RING}) {
    // A ring on the ground with four ticks. A second ring closes on it once a beat.
    float still = 1.0 - smoothstep(0.03, 0.03 + 1.5 * rim, abs(r - 0.56));
    float closing = 1.0 - smoothstep(0.018, 0.018 + 1.5 * rim, abs(r - mix(0.97, 0.56, vFloor)));
    float turn = abs(fract(atan(vCorner.y, vCorner.x) / 1.5707963 + 0.5) - 0.5);
    float tick = (1.0 - smoothstep(0.035, 0.06, turn)) * smoothstep(0.62, 0.62 + 1.5 * rim, r) * (1.0 - smoothstep(0.8, 0.8 + 1.5 * rim, r));
    float hub = 1.0 - smoothstep(0.05, 0.05 + 1.5 * rim, r);
    a = 0.9 * still + 0.7 * closing * smoothstep(0.0, 0.3, vFloor) * (1.0 - smoothstep(0.85, 1.0, vFloor)) + 0.8 * tick + 0.9 * hub + 0.1 * (1.0 - smoothstep(0.0, 0.56, r));
    white = 0.45 * still + 0.6 * hub;
  } else {
    // The destination's pin: a gem over a stem that fades into the ground's glow.
    float face = 1.0 - smoothstep(1.0 - 1.5 * facet, 1.0, gem);
    float edge = face * smoothstep(0.72 - 1.5 * facet, 0.72, gem);
    float stem = (1.0 - smoothstep(0.04, 0.04 + 2.0 * pixel, across)) * smoothstep(0.0, 0.1, up) * (1.0 - smoothstep(0.35, 0.62, up));
    float glow = (1.0 - across) * (1.0 - across) * (1.0 - smoothstep(0.0, 0.5, up));
    a = 0.4 * face + 0.55 * edge + 0.6 * stem + 0.22 * glow;
    white = 0.6 * edge + 0.3 * stem;
  }
  vec3 light = mix(vA, vec3(1.0), white);
#ifdef LIGHT_TARGET
  light = ${UNGRADED("light * light * (1.0 + 0.6 * white)")};
#endif
  a *= shows;
  return vec4(light * a, 0.72 * a);
}
`;
