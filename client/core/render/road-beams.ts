// Road lamps light the surfaces inside their beams. Three traces per bank clip broad walls at the top of the beam.
import type { CollisionWorld } from "../../../shared/world/collide.ts";
import { HIT_NONE, castWorld, rayHit } from "../../../shared/world/ray.ts";
import type { Camera } from "./camera.ts";
import { FRAME, FRAME_BLOCK, ROAD_LIGHT_AT, ROAD_LIGHT_CARS, ROAD_LIGHT_LANES, type FramePacket } from "./packet.ts";

export const HEADLIGHT_RANGE = 90, REVERSE_RANGE = 10;
export const FRONT_SPREAD = 0.34, REAR_SPREAD = 0.85;
const FLOATS = ROAD_LIGHT_LANES * 4;
type Lens = readonly [halfSpan: number, y: number, z: number, width: number];

/** The three struck planes in world space stay put as the camera and lamp move between probes. */
class BeamWalls {
  private readonly planes = new Float64Array(18);
  private id = -1;
  private last = -Infinity;
  private x = 0;
  private y = 0;
  private z = 0;
  private readonly forward = new Float64Array(3);

  private depth(p: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, range: number): number {
    const planes = this.planes, nx = planes[p + 3]!, ny = planes[p + 4]!, nz = planes[p + 5]!;
    const dot = vx * nx + vy * ny + vz * nz;
    if (dot >= -0.001) return range;
    const depth = ((planes[p]! - x) * nx + (planes[p + 1]! - y) * ny + (planes[p + 2]! - z) * nz) / dot;
    return depth >= 0 ? Math.min(range, depth) : range;
  }

  write(frame: Float32Array, at: number, id: number, world: CollisionWorld, now: number, x: number, y: number, z: number, m: Float64Array, rear: boolean): void {
    const sign = rear ? -1 : 1, range = rear ? REVERSE_RANGE : HEADLIGHT_RANGE;
    const fx = sign * m[2]!, fy = sign * m[6]!, fz = sign * m[10]!;
    const dx = x - this.x, dy = y - this.y, dz = z - this.z;
    const turned = fx * this.forward[0]! + fy * this.forward[1]! + fz * this.forward[2]!;
    const refresh = this.id !== id || now < this.last || now - this.last >= 120 || dx * dx + dy * dy + dz * dz > 100 || turned < 0.94;
    const spread = rear ? REAR_SPREAD : FRONT_SPREAD, rise = rear ? 0.10 : 0.015;
    const cx = fx + rise * m[1]!, cy = fy + rise * m[5]!, cz = fz + rise * m[9]!;
    if (refresh) {
      this.id = id;
      this.last = now;
      this.x = x; this.y = y; this.z = z;
      this.forward[0] = fx; this.forward[1] = fy; this.forward[2] = fz;
      for (let k = 0; k < 3; k++) {
        const side = (k - 1) * spread, vx = cx + side * m[0]!, vy = cy + side * m[4]!, vz = cz + side * m[8]!;
        const p = k * 6, planes = this.planes, length = Math.hypot(vx, vy, vz);
        if (castWorld(world, x, y, z, vx / length, vy / length, vz / length, range * length, true) === HIT_NONE) {
          planes[p + 3] = planes[p + 4] = planes[p + 5] = 0;
        } else {
          const along = rayHit.t / length;
          planes[p] = x + vx * along; planes[p + 1] = y + vy * along; planes[p + 2] = z + vz * along;
          planes[p + 3] = rayHit.nx; planes[p + 4] = rayHit.ny; planes[p + 5] = rayHit.nz;
        }
      }
    }
    for (let k = 0; k < 3; k++) {
      const side = (k - 1) * spread, vx = cx + side * m[0]!, vy = cy + side * m[4]!, vz = cz + side * m[8]!;
      const hit = this.depth(k * 6, x, y, z, vx, vy, vz, range);
      const sideA = this.depth(((k + 1) % 3) * 6, x, y, z, vx, vy, vz, range);
      const sideB = this.depth(((k + 2) % 3) * 6, x, y, z, vx, vy, vz, range);
      // A second ray must meet a blocker before it can darken the street behind a lone post.
      const depth = Math.max(hit, Math.min(sideA, sideB));
      frame[at + k] = 1 / (depth + 0.06);
    }
  }
}

export class RoadBeams {
  private readonly walls = Array.from({ length: ROAD_LIGHT_CARS * 2 }, () => new BeamWalls());

  begin(p: FramePacket): void {
    p.frame.fill(0, ROAD_LIGHT_AT, ROAD_LIGHT_AT + 4 + ROAD_LIGHT_CARS * FLOATS);
  }

  write(p: FramePacket, slot: number, id: number, matrix: Float64Array, head: Lens, rear: Lens, frontGain: number, reverseGain: number, cam: Camera, world: CollisionWorld, now: number): void {
    if (slot < 0 || slot >= ROAD_LIGHT_CARS || (frontGain <= 0 && reverseGain <= 0)) return;
    const fr = p.frame, m = matrix, at = ROAD_LIGHT_AT + 4 + slot * FLOATS;
    fr[ROAD_LIGHT_AT] = Math.max(fr[ROAD_LIGHT_AT]!, slot + 1);
    const exposure = p.lit ? fr[FRAME.exposure]! || 1 : 1;
    for (let bank = 0; bank < 2; bank++) {
      const lens = bank === 0 ? head : rear, gain = bank === 0 ? frontGain : reverseGain;
      const start = at + bank * 4;
      const x = m[3]! + lens[1] * m[1]! + lens[2] * m[2]!;
      const y = m[7]! + lens[1] * m[5]! + lens[2] * m[6]!;
      const z = m[11]! + lens[1] * m[9]! + lens[2] * m[10]!;
      fr[start] = x; fr[start + 1] = y; fr[start + 2] = z; fr[start + 3] = gain / exposure;
      const caps = at + 16 + bank * 4;
      fr[caps + 3] = lens[0] + 0.5 * lens[3];
      if (gain > 0) this.walls[slot * 2 + bank]!.write(fr, caps, id, world, now, cam.x + x, cam.y + y, cam.z + z, m, bank !== 0);
    }
    fr[at + 8] = m[2]!; fr[at + 9] = m[6]!; fr[at + 10] = m[10]!;
    fr[at + 12] = m[0]!; fr[at + 13] = m[4]!; fr[at + 14] = m[8]!;
  }
}

function eased(from: number, to: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** The light reaching a surface, before the lit renderer's exposure or in palette units on low poly. */
export function roadLight(frame: ArrayLike<number>, x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
  let light = 0;
  for (let k = 0; k < frame[ROAD_LIGHT_AT]!; k++) {
    const at = ROAD_LIGHT_AT + 4 + k * FLOATS;
    const fx = frame[at + 8]!, fy = frame[at + 9]!, fz = frame[at + 10]!;
    let dx = x - frame[at]!, dy = y - frame[at + 1]!, dz = z - frame[at + 2]!;
    let depth = dx * fx + dy * fy + dz * fz;
    const rear = depth < 0;
    if (rear) {
      dx = x - frame[at + 4]!; dy = y - frame[at + 5]!; dz = z - frame[at + 6]!;
      depth = -(dx * fx + dy * fy + dz * fz);
    }
    const gain = frame[at + (rear ? 7 : 3)]!, range = rear ? REVERSE_RANGE : HEADLIGHT_RANGE;
    const distance2 = dx * dx + dy * dy + dz * dz;
    if (gain <= 0 || depth <= 0 || distance2 >= range * range) continue;
    const rx = frame[at + 12]!, ry = frame[at + 13]!, rz = frame[at + 14]!;
    const caps = at + (rear ? 20 : 16), spread = rear ? REAR_SPREAD : FRONT_SPREAD;
    const side = dx * rx + dy * ry + dz * rz, width = frame[caps + 3]! + depth * spread;
    const up = dx * (fy * rz - fz * ry) + dy * (fz * rx - fx * rz) + dz * (fx * ry - fy * rx);
    const top = rear ? 0.25 + 0.15 * depth : 0.13 + 0.022 * depth;
    if (Math.abs(side) >= width || up > top || up < -0.9 - 0.7 * depth) continue;
    const part = Math.min(1, Math.abs(side) / Math.max(0.01, depth * spread)), inv = frame[caps + 1]!;
    const cut = inv + part * (frame[caps + (side < 0 ? 0 : 2)]! - inv);
    if (depth * cut >= 1) continue;
    const facing = Math.max(0, -(dx * nx + dy * ny + dz * nz) / Math.sqrt(Math.max(0.0001, distance2)));
    const receiver = Math.min(1, 48 * facing) * (0.32 + 0.68 * facing);
    const beam = (1 - eased(0.34, 1, Math.abs(side) / width)) * (1 - eased(top - 0.15 - depth * (rear ? 0.12 : 0.024), top, up));
    const lower = eased(-0.9 - 0.7 * depth, -0.5 - 0.42 * depth, up);
    const d = Math.sqrt(distance2) / range;
    light += gain * (rear ? 1.6 : 5.2) * beam * lower * receiver * (1 - eased(0.68, 1, d)) / (1 + 7 * d * d);
  }
  return light;
}

/** The software renderer and palette materials use the same neutral-white spectrum. */
export const ROAD_WHITE = [1, 0.94, 0.84] as const;
export const ROAD_WHITE_GLSL = "vec3(1.0, 0.94, 0.84)";

export const ROAD_BEAM_GLSL = `#ifdef ROAD_LIGHT_CARS
float roadLight(vec3 rel, vec3 normal) {
  float light = 0.0;
  for (int k = 0; k < ROAD_LIGHT_CARS; k++) {
    if (float(k) >= fRoadCount.x) break;
    int at = k * ${ROAD_LIGHT_LANES};
    vec4 lens = fRoadLights[at];
    vec3 forward = fRoadLights[at+2].xyz, d = rel - lens.xyz;
    float depth = dot(d, forward);
    bool rear = depth < 0.0;
    if (rear) {
      lens = fRoadLights[at+1];
      d = rel - lens.xyz;
      depth = -dot(d, forward);
    }
    float range = rear ? ${REVERSE_RANGE}.0 : ${HEADLIGHT_RANGE}.0;
    float distance2 = dot(d, d);
    if (!(lens.w <= 0.0 || depth <= 0.0 || distance2 >= range * range)) {
      vec3 right = fRoadLights[at+3].xyz;
      vec4 caps = fRoadLights[at+(rear ? 5 : 4)];
      float spread = rear ? ${REAR_SPREAD} : ${FRONT_SPREAD};
      float side = dot(d, right), width = caps.w + depth * spread, up = dot(d, cross(forward, right));
      float top = rear ? 0.25 + 0.15 * depth : 0.13 + 0.022 * depth;
      if (!(abs(side) >= width || up > top || up < -0.9 - 0.7 * depth)) {
        float part = min(1.0, abs(side) / max(0.01, depth * spread));
        float cut = mix(caps.y, side < 0.0 ? caps.x : caps.z, part);
        if (!(depth * cut >= 1.0)) {
          float facing = max(0.0, -dot(d,normal) * inversesqrt(max(0.0001,distance2)));
          float receiver = min(1.0, 48.0 * facing) * (0.32 + 0.68 * facing);
          float beam = (1.0-smoothstep(0.34,1.0,abs(side)/width)) * (1.0-smoothstep(top-0.15-depth*(rear ? 0.12 : 0.024),top,up));
          float lower = smoothstep(-0.9-0.7*depth,-0.5-0.42*depth,up);
          float t = sqrt(distance2) / range;
          light += lens.w * (rear ? 1.6 : 5.2) * beam * lower * receiver * (1.0-smoothstep(0.68,1.0,t)) / (1.0+7.0*t*t);
        }
      }
    }
  }
  return light;
}
#endif
`;

/** Low poly shades its palette colours directly and uses no material textures. */
export function flatRoadBeams(flat: string): string {
  const text = flat.includes(FRAME_BLOCK) ? flat : flat.replace("precision highp float;", `precision highp float;\n${FRAME_BLOCK}`);
  return text.replace("void main() {", `${ROAD_BEAM_GLSL}void main() {`)
    .replace("vColor * light * shade", `vColor * (vec3(light) + ${ROAD_WHITE_GLSL} * min(1.7, 0.45 * roadLight(vRel, n))) * shade`);
}
