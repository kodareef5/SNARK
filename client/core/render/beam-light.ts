// Beams, healing and the route share a late program so ordinary particles pay for none of them.
import { detailVertex, DETAIL_INS, DETAIL_KEEPS } from "./detailtext.ts";
import { UNGRADED } from "./fire-light.ts";
import { LATE } from "./programs.ts";
import { WYVERN_LIGHT } from "./wyvern-light.ts";
import { COLLECTOR_LIGHT } from "./collector-light.ts";
import { LANE_LIGHT } from "./lane-light.ts";
import { HEAL_LIGHT } from "./heal-light.ts";
import { DETAIL_COLLECT, DETAIL_LANE, DETAIL_HEAL, FRAME_BLOCK } from "./packet.ts";

// Widen the outer rim of each ring segment and narrow the fan at its intake.
LATE.wyvern = {
  vertex: detailVertex(false, `  if (iMisc.y == ${DETAIL_HEAL}u && iMisc.w < 2u) c.y *= 1.002 + c.x * iB.r;
  if (iMisc.y == ${DETAIL_COLLECT}u && iMisc.w == 0u && c.y < 0.0) c.x *= .23;
`),
  fragment: `#version 300 es
precision highp float;
${DETAIL_INS}out vec4 o;
${FRAME_BLOCK}${DETAIL_KEEPS}${WYVERN_LIGHT}${COLLECTOR_LIGHT}${LANE_LIGHT}${HEAL_LIGHT}void main() {
  if (vFlags == ${DETAIL_HEAL}u) { o = healLight(); return; }
  if (vFlags == ${DETAIL_LANE}u) { o = laneLight(); return; }
  if (vFlags == ${DETAIL_COLLECT}u) {
    vec3 d = collectorLight(vCorner, vFloor, vGrey * 255.0, vA.r) * covers(1.0);
#ifdef LIGHT_TARGET
    d = ${UNGRADED("d * d")};
#endif
    o = vec4(d, 0.0);
    return;
  }
  vec4 field = wyvernLight(vCorner, int(vGrey*255.0+0.5), vFloor, vA, vB);
#ifdef LIGHT_TARGET
  field.rgb = ${UNGRADED("field.rgb * field.rgb")};
#endif
  o = field * covers(1.0);
}`,
};
