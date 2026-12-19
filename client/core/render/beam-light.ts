// Beams, healing and the route share a late program so ordinary particles pay for none of them.
import { detailVertex, DETAIL_INS, DETAIL_KEEPS } from "./detailtext.ts";
import { UNGRADED } from "./fire-light.ts";
import { LATE } from "./programs.ts";
import { WYVERN_LIGHT } from "./wyvern-light.ts";
import { COLLECTOR_LIGHT } from "./collector-light.ts";
import { LANE_LIGHT } from "./lane-light.ts";
import { HEAL_LIGHT } from "./heal-light.ts";
import { DETAIL_COLLECT, DETAIL_LANE, DETAIL_HEAL, FRAME_BLOCK } from "./packet.ts";

// The rest position stays fixed to the moving ribs, even across UV seams.
LATE.jelly = `
  vec3 bodyPoint = vWheelPoint;
  float phase = fEffects.y * 2.0 + 6.283185 * vFinishSeed;
  float bell = smoothstep(.84, .98, bodyPoint.y);
  float rim = pow(1.0-abs(clamp(dot(normalize(vNormal),v),-1.0,1.0)), 2.2);
  float theta = atan(bodyPoint.z,bodyPoint.x + .00001);
  float meridian = 8.0*theta + .47*sin(16.0*bodyPoint.y-phase);
  float vein = pow(.5+.5*cos(meridian), 11.0) * smoothstep(.035,.17,length(bodyPoint.xz));
  float tide = .5+.5*cos(17.0*bodyPoint.y-phase);
  float lace = pow(.5+.5*cos(33.0*bodyPoint.y + sin(meridian) - phase), 5.0);
  float lightBand = (.28+.72*tide)*(.42*vein+.22*lace);
  vec3 blue = mix(vec3(.025,.19,1.0),vec3(.16,.86,1.0),rim);
  cover = clamp(mix(.72,.30,bell)+.42*rim+.28*lightBand+.34*glowWhere,.26,.93);
  radiance += (blue*(.06+.48*rim+lightBand) + albedo*(.25+.35*tide)) / max(.15,fSunColor.w);
  if (fHaze.z >= 0.0) cover *= 1.0-smoothstep(.55,3.0,-vRel.y-fHaze.z);
  glowLight *= .63+.51*tide;
`;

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
