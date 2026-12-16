// What of a cut tree comes after the first frame. The lit text (programs.ts LATE): an undyed surface's text, clipped by
// the cut, with the cut's face drawn where wood's back shows (fell-face.ts). And a cut tree's side drawn on a bone of
// its own (Scene.showFelled).

import { SIZE_UNITS, cutHeight, cutSlopeX, cutSlopeZ } from "../../../shared/world/nodes.ts";
import type { Camera } from "./camera.ts";
import { COLUMN_FLOATS, FELL, FELL_EATEN, FELL_FACED, FELL_FRAGMENT, FELL_KEEP, FELL_VERTEX, fellCode, fellHeight } from "./fell-cut.ts";
import { FACE_MRO, FELL_ASH, FELL_GRAIN, FELL_HEAT, FELL_IN, FELL_LOW, FELL_STEEP, HEART, fellEaten, v3 } from "./fell-face.ts";
import { BONE_FLOATS, DRAW_ONE_BONE, DRAW_SKINNED, MAX_BONES, TRANSIENT_BUFFER } from "./packet.ts";
import { LATE, type ProgramText } from "./programs.ts";
import { HIDDEN } from "./passes/near-store.ts";
import { Scene } from "./scene.ts";

/** The normal map's value for no bump, and a column's make (fell-cut.ts fellColumn): its box's half width this many times and this much more. */
const FLAT_BUMP = 128 / 255, WIDER = 1.6, MARGIN = 0.15;

/**
 * After fellHeight's own, with its plane to hand. The mesh's place `fp`, its own space to the eye's, is the instance's
 * turn, size and place for a stump and its bone for any other. From it: the plane's normal and the column's radius
 * where its line crosses the plane, a way along the plane and the heartwood's radius, where the line crosses with the
 * core's radius, and the vertex's metres from the line. The plane is the face's: the cut's, for a top being eaten
 * whose own plane is still under it.
 */
const VERTEX_MORE = `    float ft = meshYaw(iYaw), fs = sin(ft), fc = cos(ft), fz = float(iRegB.y) / ${SIZE_UNITS}.0;
    vec3 fo = iPos + uOffset;
    mat3x4 fp = mod(floor(abs(uFellMore.w)), 8.0) < 1.5 ? mat3x4(fc * fz, 0.0, fs * fz, fo.x, 0.0, fz, 0.0, fo.y, -fs * fz, 0.0, fc * fz, fo.z) : bone(int(iYaw * 65535.0 + 0.5));
    float fk = length(fp[0].xyz);
    vec3 fa = vec4(uFellLine.x, 0.0, uFellLine.y, 1.0) * fp, fw = vec4(uFellLine.z, 1.0, uFellLine.w, 0.0) * fp, fx = vec4(1.0, 0.0, 0.0, 0.0) * fp;
    float fy = (fd - min(fg, 0.0) - dot(fu, fa)) / dot(fu, fw);
    vFellUp = vec4(normalize(fu), max(uFellMore.x, uFellMore.y + uFellMore.z * fy) * fk);
    vFellAlong = vec4(normalize(fx - vFellUp.xyz * dot(fx, vFellUp.xyz)), (uFellMore.x - ${MARGIN}) * ${HEART / WIDER} * fk);
    vFellAt = vec4(fa + fw * fy, fract(abs(uFellMore.w)) * 8.0 * fk);
    vFellOff = length(fm.xz - uFellLine.xy - uFellLine.zw * fm.y) * fk;
`;

/**
 * First in main. What the cut keeps covers its pixel by how far inside it lies, as a cut-out's edge does. Wood's back,
 * seen from the side cut away, is the face: it is shaded where the eye's ray meets the plane, and is nothing where
 * that point is outside the column, as the back of a root seen through a gap between roots is. Where that point is
 * inside the trunk's core the face is as deep as the plane, which hides the limbs' roots that stand inside the trunk.
 * Seen from low, that is only as far from the trunk's line as FELL_IN of the way to the wood that draws it: a ray that
 * came in through the bark has met the bark first, nearer, and the face must not be drawn over it. Past that the face
 * is as deep as the wood. A top being eaten has a face wherever its own plane cuts its wood, with no column.
 */
const HEAD = `  vRel = vRelIn;
  vNormal = vNormalIn;
  gl_FragDepth = gl_FragCoord.z;
  float fellMode = mod(floor(abs(vFellCode)), 8.0), fellPixel = length(fwidth(normalize(vRelIn)));
  float fellKeep = ${FELL_KEEP};
  float fellCover = clamp(fellKeep / max(fwidth(fellKeep), 1e-5) + 0.5, 0.0, 1.0);
  bool fellFace = fellMode > 0.5 && vFellCode < 0.0 && !gl_FrontFacing;
  ${FELL_FACED}  float fellWidth = fwidth(fellOver);
  bool fellCut = fellCover == 0.0 || (fellFace && fellOver * fellEye > 0.0 && abs(fellOver) > fellWidth);
  if (fellFace && !fellCut) {
    vRel = vRelIn * clamp(fellEye / (fellEye - fellOver), 0.0, 1.0);
    vNormal = fellEye > 0.0 ? -vFellUp.xyz : vFellUp.xyz;
    float span = distance(vRel, vFellAt.xyz), steep = smoothstep(${FELL_LOW}, ${FELL_STEEP}, abs(dot(normalize(vRelIn), vFellUp.xyz)));
    fellCut = (fellMode < 3.5 || vFell.w < 0.0) && span > vFellUp.w;
    if (span < min(vFellAt.w, mix(${FELL_IN} * vFellOff, vFellAt.w, steep))) {
      vec4 deep = uViewProj * vec4(vRel, 1.0);
      gl_FragDepth = gl_DepthRange.near + gl_DepthRange.diff * (deep.z / deep.w * 0.5 + 0.5);
    }
  }
`;

/** `text` with `to` put after `from`, or in its place: `from` is in it once. */
function put(text: string, from: string | RegExp, to: string, after = true): string {
  const found = typeof from === "string" ? (text.includes(from) ? from : null) : (from.exec(text)?.[0] ?? null);
  if (found === null) throw new Error(`fell: no ${String(from)} in the surface's text`);
  return text.replace(found, after ? found + to : to);
}

/** The cut tree's text of an undyed surface's that may drop fragments (programs.ts surfaceFell). */
function felled(text: ProgramText): ProgramText {
  let vertex = put(text.vertex, "out vec3 vRel, vNormal;\n", `${FELL_VERTEX}flat out vec4 vFellAt, vFellUp, vFellAlong;\nout float vFellOff;\nout vec3 vRel, vNormal;\n`, false);
  vertex = put(vertex, "  vRel = p;\n", `  vFellAt = vFellUp = vFellAlong = vec4(0.0);\n  vFellOff = 0.0;\n${fellHeight(VERTEX_MORE)}  vRel = p;\n`, false);
  // The fragment text moves the face's place and normal, so it takes the vertex's under other names.
  vertex = vertex.replace(/\bvRel\b/g, "vRelIn").replace(/\bvNormal\b/g, "vNormalIn");
  let fragment = put(text.fragment, "in vec3 vRel, vNormal;\n", `${FELL_FRAGMENT}in vec3 vRelIn, vNormalIn;\nflat in vec4 vFellAt, vFellUp, vFellAlong;\nin float vFellOff;\nuniform highp vec4 uFellPlane;\nuniform highp mat4 uViewProj;\nvec3 vRel, vNormal;\n`, false);
  fragment = put(fragment, "void main() {\n", `${FELL_GRAIN}void main() {\n${HEAD}`, false);
  fragment = put(fragment, "  if (cover == 0.0) discard;\n", "  cover *= fellCover;\n  if (fellCut || cover == 0.0) discard;\n", false);
  fragment = put(fragment, "  vec3 mro = texture(uMro, uv).rgb;\n", `  if (fellFace) mro = ${v3(FACE_MRO)};\n`);
  fragment = put(fragment, /  vec2 bump = texture\(uNormal, uv\)\.r[ag];\n/, `  if (fellFace) bump = vec2(${FLAT_BUMP.toFixed(5)});\n`);
  fragment = put(fragment, "  vec3 albedo = base.rgb * uTint;\n", `  if (fellFace) {
    vec3 across = vRel - vFellAt.xyz;
    albedo = fellGrain(vec2(dot(across, vFellAlong.xyz), dot(across, cross(vFellUp.xyz, vFellAlong.xyz))), vFellAlong.w, abs(vFellCode) >= 8.0, fellPixel * length(vRel));
  }
${FELL_ASH}`);
  fragment = put(fragment, "  glowLight *= min(1.0, uGlowCap / max(glow, 1e-9));\n", FELL_HEAT);
  return { ...text, vertex, fragment, defines: text.defines + "#define FELL_CUT\n" };
}

/** Scene.showFelled: the side's one draw and its casters, on a bone that is the standing tree's place and size, then the pose. */
function showFelled(scene: Scene, cam: Camera, form: number, x: number, y: number, z: number, yaw: number, word: number, pose: ArrayLike<number>, side: number, heat: number, level: number, rise = 0, leaves = 1): void {
  const p = scene.packet, mesh = scene["meshOfForm"][form]!, casting = scene.casting;
  if (mesh === HIDDEN || p.boneCount + 2 > Math.min(p.tier.bones, MAX_BONES) || p.transientCount >= p.transientIds.length) return;
  const size = scene["sizeOfForm"][form]! / SIZE_UNITS, radius = scene["radiusOfMesh"][mesh]! * size;
  const cx = pose[0]! * x + pose[1]! * y + pose[2]! * z + pose[3]! - cam.x, cy = pose[4]! * x + pose[5]! * y + pose[6]! * z + pose[7]! - cam.y, cz = pose[8]! * x + pose[9]! * y + pose[10]! * z + pose[11]! - cam.z;
  const seen = cam.boxVisible(cx - radius, cy - radius, cz - radius, cx + radius, cy + radius, cz + radius);
  const casts = casting.on ? casting.castBox(cx - radius, cy - radius, cz - radius, cx + radius, cy + radius, cz + radius) & casting.cascades.fits(radius) : 0;
  if (!seen && casts === 0) return;
  const turn = (yaw / 65536) * Math.PI * 2, c = Math.cos(turn) * size, s = Math.sin(turn) * size;
  const b = p.boneCount++ * BONE_FLOATS, bones = p.bones;
  for (let r = 0; r < 12; r += 4) {
    bones[b + r] = pose[r]! * c - pose[r + 2]! * s;
    bones[b + r + 1] = pose[r + 1]! * size;
    bones[b + r + 2] = pose[r]! * s + pose[r + 2]! * c;
  }
  bones[b + 3] = cx;
  bones[b + 7] = cy;
  bones[b + 11] = cz;
  const first = p.transientCount++, still = scene["stillBone"](), flags = DRAW_SKINNED | DRAW_ONE_BONE;
  scene.transient.setSkinned(first, b / BONE_FLOATS, scene["colorOfForm"][form]!);
  p.transientIds[first] = 0;
  // The plane in the mesh's own space: the word's slopes are the world's, and its height is at the tree's size.
  const fell = scene.put.fell, sx = cutSlopeX(word), sz = cutSlopeZ(word), column = scene["fellOfMesh"], at = mesh * COLUMN_FLOATS;
  fell[FELL.plane] = (sx * c - sz * s) / size;
  fell[FELL.plane + 1] = (sx * s + sz * c) / size;
  fell[FELL.plane + 2] = (cutHeight(word) + rise) / size;
  fell[FELL.heat] = side === FELL_EATEN ? fellEaten(heat, rise / size) : heat;
  for (let k = 0; k < 7; k++) fell[FELL.line + k] = column[at + k]!;
  fell[FELL.code] = fellCode(side, column[at + 7]!);
  scene.assets.wantTextured(mesh, level, Math.hypot(cx, cy, cz));
  if (seen) scene.put.draw(mesh, level, TRANSIENT_BUFFER, first, 1, still, 0, 0, flags, cam.passes(cx - radius, cy - radius, cz - radius, cx + radius, cy + radius, cz + radius), 0, 0, level, leaves);
  if (casts !== 0) {
    casting.fell.set(fell);
    casting.castBody(mesh, level, first, 1, flags, casts, still);
    casting.fell.fill(0);
  }
  fell.fill(0);
}

LATE.fell = felled;
Scene.felled = showFelled;
