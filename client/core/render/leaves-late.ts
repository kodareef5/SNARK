import type { TextureFormat } from "../../../shared/pack/texture.ts";
import { HAND_GLSL, SWAP_GLSL } from "./hand.ts";
import { LATE } from "./programs.ts";
import { ROOF_GLSL } from "./roof.ts";
import { SHADOW_GLSL } from "./shadowtext.ts";
import { SHIMMER_GLSL } from "./shimmer-glsl.ts";
import { OVER_GROUND_GLSL, SKY_OPEN_GLSL } from "./skyopen.ts";
import { BUMPED, LIGHT, SURFACE_SHADE, THROUGH } from "./surface.ts";

/** A spray uses the same lighting and cutout as an undyed surface, without the other finishes. */
function leafFragment(format: TextureFormat, air: string): string {
  return `#version 300 es
precision highp float;
precision highp sampler2D;
in vec3 vRel, vNormal;
in vec4 vTangent;
in vec2 vUv;
uniform sampler2D uBase, uNormal, uMro;
uniform vec3 uTint;
uniform float uCutoff, uSheet, uSpray, uSkin;
out vec4 o;
${LIGHT}${THROUGH}${HAND_GLSL}${SWAP_GLSL}${SHADOW_GLSL}${SKY_OPEN_GLSL}${ROOF_GLSL}${OVER_GROUND_GLSL}${air}${SHIMMER_GLSL}${BUMPED}void main() {
  if (handDrops() || swapDrops()) discard;
  vec4 base = texture(uBase, vUv);
  float cover = clamp((base.a - uCutoff) / max(fwidth(base.a), 0.0001) + 0.5, 0.0, 1.0);
  vec3 mro = texture(uMro, vUv).rgb;
  vec2 bump = texture(uNormal, vUv).${format === "astc" ? "ra" : "rg"};
  if (cover == 0.0) discard;
  vec3 albedo = base.rgb * uTint, v = -normalize(vRel);
${SURFACE_SHADE}  vec3 radiance = lit(albedo, mro * vec3(open, 1.0, 1.0), n, v, skyFrom(reflect(-v,n)), shade);
  o = vec4(shown(shimmer(radiance + through(albedo, mro, n, uSheet, shade), n, v, vRel, max(fSunColor.w, 1e-6)), vRel), cover);
}`;
}

LATE.leaves = leafFragment;
