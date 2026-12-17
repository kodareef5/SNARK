// The light of Sir. EE's lane (ee-lane.ts). It is one of the late beams' kinds, so no other particle pays for it.
import { UNGRADED } from "./fire-light.ts";

/** What a lane card is, in its grey byte. */
export const LANE_RIBBON = 0, LANE_DASH = 1, LANE_ARC = 2, LANE_RING = 3, LANE_PIN = 4, LANE_BEAM = 5;
/** Metres from one chevron of a ribbon to the next, from one dash to the next, and from one comet of an arc to the next. */
export const LANE_CHEVRON = 1.2, LANE_DASHES = 2.4, LANE_PULSE = 7;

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
  // Its light, how far that is toward white, and how much of what lies behind it is dimmed so the light reads on sand.
  float a = 0.0, white = 0.0, shade = 0.0;
  if (style == ${LANE_RIBBON}) {
    // A thread in a soft glow with chevrons flowing along it. Far off they are too fine to draw and it is one even line.
    float fine = clamp((${f(LANE_CHEVRON)} / stride - 4.0) / 6.0, 0.0, 1.0);
    float edge = 1.0 - smoothstep(0.72, 0.96, across);
    float glow = exp(-4.5 * across * across) * (1.0 - smoothstep(0.8, 1.0, across));
    float line = 1.0 - smoothstep(0.06, 0.06 + 1.5 * pixel, across);
    float t = fract((metres + 0.62 * across) / ${f(LANE_CHEVRON)}), soft = min(0.2, 1.5 * stride / ${f(LANE_CHEVRON)});
    float front = 1.0 - smoothstep(0.8, 0.8 + soft, t);
    float stroke = smoothstep(0.52, 0.64, t) * front, tail = smoothstep(0.08, 0.64, t) * front;
    float chevron = edge * (0.3 * tail * tail + 0.7 * stroke);
    a = mix(0.92 * (1.0 - smoothstep(0.5, 1.0, across)), 0.16 * glow + 0.6 * line + 0.9 * chevron, fine);
    white = fine * (0.3 * line + 0.22 * stroke * edge);
    shade = fine * 0.22 * (1.0 - smoothstep(0.55, 1.0, across));
  } else if (style == ${LANE_DASH}) {
    float t = fract(metres / ${f(LANE_DASHES)}), soft = min(0.2, 1.5 * stride / ${f(LANE_DASHES)});
    a = 0.8 * smoothstep(0.0, soft, t) * (1.0 - smoothstep(0.34, 0.34 + soft, t)) * (1.0 - smoothstep(0.3, 0.75, across));
    shade = 0.3 * a;
  } else if (style == ${LANE_ARC}) {
    // A bright band in a glow. Comets run along it to the landing, each a swollen head drawn out to a point behind.
    float core = 1.0 - smoothstep(0.12, 0.12 + 1.5 * pixel, across), thread = 1.0 - smoothstep(0.03, 0.03 + 1.5 * pixel, across);
    float glow = exp(-6.0 * across * across) * (1.0 - smoothstep(0.8, 1.0, across));
    float t = fract(metres / ${f(LANE_PULSE)});
    float comet = pow(t, 3.0) * (1.0 - smoothstep(0.92, 1.0, t));
    float bloom = exp(-across * across / (0.02 + 0.3 * comet * comet)) * (1.0 - smoothstep(0.85, 1.0, across));
    a = 0.85 * core + 0.35 * glow + 0.9 * comet * bloom;
    white = 0.55 * thread + 0.75 * comet * bloom;
    shade = 0.25 * glow;
  } else if (style == ${LANE_RING}) {
    // A ring on the ground with four ticks. A second ring closes on it once a beat.
    float still = 1.0 - smoothstep(0.03, 0.03 + 1.5 * rim, abs(r - 0.56));
    float closing = 1.0 - smoothstep(0.018, 0.018 + 1.5 * rim, abs(r - mix(0.97, 0.56, vFloor)));
    float turn = abs(fract(atan(vCorner.y, vCorner.x) / 1.5707963 + 0.5) - 0.5);
    float tick = (1.0 - smoothstep(0.035, 0.06, turn)) * smoothstep(0.62, 0.62 + 1.5 * rim, r) * (1.0 - smoothstep(0.8, 0.8 + 1.5 * rim, r));
    float hub = 1.0 - smoothstep(0.05, 0.05 + 1.5 * rim, r);
    float pool = 1.0 - smoothstep(0.0, 0.56, r);
    a = 0.95 * still + 0.75 * closing * smoothstep(0.0, 0.3, vFloor) * (1.0 - smoothstep(0.85, 1.0, vFloor)) + 0.85 * tick + 0.9 * hub + 0.16 * pool;
    white = 0.45 * still + 0.6 * hub;
    shade = 0.2 * (1.0 - smoothstep(0.5, 0.9, r));
  } else if (style == ${LANE_PIN}) {
    // The destination's pin: a gem over a stem that fades into the ground's glow.
    float face = 1.0 - smoothstep(1.0 - 1.5 * facet, 1.0, gem);
    float edge = face * smoothstep(0.72 - 1.5 * facet, 0.72, gem);
    float stem = (1.0 - smoothstep(0.04, 0.04 + 2.0 * pixel, across)) * smoothstep(0.0, 0.1, up) * (1.0 - smoothstep(0.35, 0.62, up));
    float glow = (1.0 - across) * (1.0 - across) * (1.0 - smoothstep(0.0, 0.5, up));
    a = 0.5 * face + 0.5 * edge + 0.7 * stem + 0.22 * glow;
    white = 0.6 * edge + 0.3 * stem;
    shade = 0.25 * face;
  } else {
    // A beam of light over a far destination, thinning out as it rises.
    float core = 1.0 - smoothstep(0.05, 0.05 + 1.5 * pixel, across), glow = exp(-7.0 * across * across) * (1.0 - smoothstep(0.8, 1.0, across));
    float rise = (1.0 - up) * (1.0 - up) * smoothstep(0.0, 0.03, up);
    a = rise * (0.6 * core + 0.3 * glow);
    white = 0.3 * core;
  }
  vec3 light = mix(vA, vec3(1.0), white);
#ifdef LIGHT_TARGET
  light = ${UNGRADED("light * light * (1.0 + 0.6 * white)")};
#endif
  a *= shows;
  return vec4(light * a, min(1.0, 0.92 * a + shade * shows));
}
`;
