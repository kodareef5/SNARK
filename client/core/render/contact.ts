// Where a thing that moves meets what it stands on, on a tier with a light target (Tier.post). The baked measure of the
// sky (skyopen.ts) knows the city and the foot of what stands; a car, a creature or a player gets the measure of the
// ground under it and none of its own, and the ground under it none of it. So each of the CONTACTS bodies nearest the
// camera is an upright ellipsoid in the frame block, and the sky's light on the ground, a piece or a static mesh near
// one is taken down by how much of the sky the ellipsoid hides from it, as a sphere hides it seen from a surface:
// the square of its radius over the square of its distance, times the cosine of its way off the surface's normal, the
// surface moved into the ellipsoid's own frame where it is a sphere of radius 1. A body's own surfaces take none, and
// nor does the sun's light. A wheeled chassis also occludes indirect light across its floor plan, with a feathered edge.

import { CUE_DEAD } from "../../../shared/anim/pose.ts";
import { CHUNK_SIZE, YAW_UNITS } from "../../../shared/coords.ts";
import type { ChunkTable, StructureStore } from "../../../shared/world/structures.ts";
import { vehicleWeather } from "./street-finish.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import type { RemoteSample } from "../session.ts";
import { isWheelVehicle } from "../../../shared/sim/vehicle.ts";
import { CONTACT_REACH_AT, FRAME, MAX_CONTACTS } from "./packet.ts";

/** The most of the sky's light contact takes, where a body hides all of it. */
export const CONTACT_MOST = 0.8;
/** Metres from the camera past which a body is left out: its contact is under a pixel or two. */
const CONTACT_REACH = 60;
/**
 * The share of the list's reach past which a body's shade fades, to none at the reach, by its distance squared. The
 * reach is CONTACT_REACH or, nearer, the distance of the nearest body left out for want of a slot (CONTACT_REACH_AT),
 * so a body leaving the list, by distance or for a nearer one, has no shade left as it goes.
 */
const CONTACT_FADE = 0.75;

/** The bodies taken this frame, nearest first, by their place in the remote sample (its count for the viewer's own), and how far each is. */
const pick = new Int32Array(MAX_CONTACTS);
const far = new Float64Array(MAX_CONTACTS);

/**
 * Fills the frame block's contact (packet.ts fContact) with the MAX_CONTACTS bodies of `remote` nearest the camera
 * at `cam`, and `own`, the viewer's own body, where it stands; none on a tier with no light target, or with `on` false.
 * `long` gives a kind's half length along its way, where its mesh says, so a long creature (a trike is 8 m nose to
 * tail on a body of 1.25 m radius) is as long as it is.
 * Each is two slots: its middle, camera-relative, and the cosine of its yaw; then its half extents across, up and
 * along, and the sine of its yaw. A negative half length marks an upright, wheeled chassis. A list shorter than the slots ends at a half extent of 0.
 * A body is as far as its middle, which is what the shader knows of it. The list's reach goes to CONTACT_REACH_AT.
 */
export function contactFrame(frame: Float32Array, on: boolean, reg: Pick<Registry, "bodyRadius" | "bodyHeight" | "vehicle">, remote: RemoteSample | null, own: { kind: number; x: number; y: number; z: number; yaw: number } | null, cam: { x: number; y: number; z: number }, long: (kind: number) => number = () => 0, hideVehicle?: (id: number) => boolean): void {
  frame.fill(0, FRAME.contact, FRAME.contact + MAX_CONTACTS * 8);
  frame[CONTACT_REACH_AT] = 0;
  if (!on) return;
  const n = remote?.count ?? 0;
  let count = 0, out = Infinity;
  for (let i = 0; i <= n; i++) {
    if (i === n ? !own : (remote!.cue[i]! & CUE_DEAD) !== 0) continue;
    const kind = i < n ? remote!.kind[i]! : own!.kind;
    const spec = reg.vehicle[kind]?.spec, up = spec ? spec.height / 2 : reg.bodyHeight[kind]! / 2;
    if (spec && i < n && hideVehicle?.(remote!.id[i]!)) continue;
    const d = i < n ? Math.hypot(remote!.x[i]! - cam.x, remote!.y[i]! + up - cam.y, remote!.z[i]! - cam.z) : Math.hypot(own!.x - cam.x, own!.y + up - cam.y, own!.z - cam.z);
    if (d > CONTACT_REACH || reg.bodyRadius[kind]! <= 0) continue;
    // A full list leaves out the farther of this body and its last.
    if (count === MAX_CONTACTS) {
      out = Math.min(out, Math.max(d, far[count - 1]!));
      if (d >= far[count - 1]!) continue;
    }
    // Into the list kept nearest first.
    let j = Math.min(count, MAX_CONTACTS - 1);
    for (; j > 0 && far[j - 1]! > d; j--) {
      far[j] = far[j - 1]!;
      pick[j] = pick[j - 1]!;
    }
    far[j] = d;
    pick[j] = i;
    if (count < MAX_CONTACTS) count++;
  }
  for (let k = 0; k < count; k++) {
    const i = pick[k]!;
    const kind = i < n ? remote!.kind[i]! : own!.kind;
    const yaw = i < n ? remote!.yaw[i]! : own!.yaw;
    // A vehicle is the box its driving numbers give, a creature or a player its upright body as long as its mesh.
    const vehicle = reg.vehicle[kind], spec = vehicle?.spec;
    const upright = i === n || 1 - 2 * (remote!.vehicleQx[i]! ** 2 + remote!.vehicleQz[i]! ** 2) > 0.7;
    const r = reg.bodyRadius[kind]!;
    const up = spec ? spec.height / 2 : reg.bodyHeight[kind]! / 2;
    const o = FRAME.contact + k * 8;
    frame[o] = (i < n ? remote!.x[i]! : own!.x) - cam.x;
    frame[o + 1] = (i < n ? remote!.y[i]! : own!.y) + up - cam.y;
    frame[o + 2] = (i < n ? remote!.z[i]! : own!.z) - cam.z;
    frame[o + 3] = Math.cos(yaw);
    frame[o + 4] = spec ? spec.halfWidth : r;
    frame[o + 5] = up;
    const length = spec ? spec.halfLength : Math.max(r, long(kind));
    frame[o + 6] = vehicle && isWheelVehicle(vehicle) && upright ? -length : length;
    frame[o + 7] = Math.sin(yaw);
  }
  if (out < Infinity) frame[CONTACT_REACH_AT] = Math.max(out, 0.01);
}

/** Nearby parked vehicles share the moving bodies' contact slots. A changed chunk rebuilds its short list once. */
export class ParkedContacts {
  private readonly kinds: Uint8Array;
  private readonly chunks = new WeakMap<ChunkTable, { shape: number; slots: number[] }>();

  constructor(reg: Registry) {
    this.kinds = Uint8Array.from(reg.defs, d => {
      if (d?.type !== "structure" || !vehicleWeather(d.mesh)) return 0;
      // A rolled shell or a detached tank meets the road on its own envelope.
      return /(?:_roof|_tipped|_rollover|_cistern|_separated)$/.test(d.mesh) ? 1 : 2;
    });
  }

  /** Puts the parked vehicles near `cam` into the list `contactFrame` left, and narrows its reach by any left out. */
  add(frame: Float32Array, store: StructureStore, meshes: readonly { half: readonly number[]; center: readonly number[] }[], meshOf: Uint16Array, cam: { x: number; y: number; z: number }): void {
    const { chunksX, chunksZ } = store.dims;
    const end = FRAME.contact + MAX_CONTACTS*8;
    let out = Infinity;
    const x0 = Math.max(0, Math.floor((cam.x - CONTACT_REACH) / CHUNK_SIZE));
    const x1 = Math.min(chunksX - 1, Math.floor((cam.x + CONTACT_REACH) / CHUNK_SIZE));
    const z0 = Math.max(0, Math.floor((cam.z - CONTACT_REACH) / CHUNK_SIZE));
    const z1 = Math.min(chunksZ - 1, Math.floor((cam.z + CONTACT_REACH) / CHUNK_SIZE));
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const t = store.chunks[z*chunksX+x];
        if (!t) continue;
        let list = this.chunks.get(t);
        if (!list || list.shape !== t.shape) {
          const slots: number[] = [];
          for (let i=0; i<t.high; i++) if (this.kinds[t.kind[i]!]! > 0) slots.push(i);
          this.chunks.set(t, list = { shape: t.shape, slots });
        }
        for (const i of list.slots) {
          const kind = t.kind[i]!, bounds = meshes[meshOf[kind]!];
          if (!bounds || bounds.half[0]! <= 0) continue;
          const { center, half } = bounds, yaw = t.yaw[i]!*(2*Math.PI/YAW_UNITS), c = Math.cos(yaw), s = Math.sin(yaw);
          const dx = t.x[i]! - cam.x + c * center[0]! + s * center[2]!;
          const dy = t.y[i]! - cam.y + center[1]!;
          const dz = t.z[i]! - cam.z + c * center[2]! - s * center[0]!;
          const distance2 = dx*dx+dy*dy+dz*dz;
          if (distance2 >= CONTACT_REACH*CONTACT_REACH) continue;
          let at = FRAME.contact;
          while (at < end && frame[at+4]! > 0 && frame[at]!**2+frame[at+1]!**2+frame[at+2]!**2 <= distance2) at += 8;
          if (at === end) {
            out = Math.min(out, distance2);
            continue;
          }
          // The last slot's body leaves the list for this one.
          if (frame[end-4]! > 0) out = Math.min(out, frame[end-8]!**2+frame[end-7]!**2+frame[end-6]!**2);
          frame.copyWithin(at+8,at,end-8);
          frame[at] = dx;
          frame[at+1] = dy;
          frame[at+2] = dz;
          frame[at+3] = c;
          frame[at+4] = half[0]!;
          frame[at+5] = half[1]!;
          frame[at+6] = this.kinds[kind] === 2 ? -half[2]! : half[2]!;
          frame[at+7] = s;
        }
      }
    }
    if (out < Infinity) frame[CONTACT_REACH_AT] = Math.max(0.01, Math.min(frame[CONTACT_REACH_AT]! || CONTACT_REACH, Math.sqrt(out)));
  }
}

/** The share of the sky's light left to a surface at `rel`, camera-relative, facing `n`, by the bodies in `frame`: the twin of the GLSL. */
export function contactShare(frame: ArrayLike<number>, rel: ArrayLike<number>, n: ArrayLike<number>): number {
  return contactAt(frame, rel[0]!, rel[1]!, rel[2]!, n[0]!, n[1]!, n[2]!);
}
function smooth(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}
export function contactAt(frame: ArrayLike<number>, x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
  let keep = 1;
  const reach = frame[CONTACT_REACH_AT]! || CONTACT_REACH, reach2 = reach * reach, fade = 1 / ((1 - CONTACT_FADE * CONTACT_FADE) * reach2);
  for (let k = 0; k < MAX_CONTACTS; k++) {
    const o = FRAME.contact + k * 8;
    const c = frame[o + 3]!,
      s = frame[o + 7]!,
      bx = frame[o + 4]!,
      by = frame[o + 5]!,
      length = frame[o + 6]!;
    if (bx <= 0) break;
    const bz = Math.abs(length);
    const dx = x - frame[o]!,
      dy = y - frame[o + 1]!,
      dz = z - frame[o + 2]!;
    const qx = (c * dx - s * dz) / bx,
      qy = dy / by,
      qz = (s * dx + c * dz) / bz;
    const l2 = qx * qx + qy * qy + qz * qz;
    if (l2 > 25) continue;
    const mx = (c * nx - s * nz) * bx,
      my = ny * by,
      mz = (s * nx + c * nz) * bz;
    const cos = -(mx * qx + my * qy + mz * qz) / Math.sqrt(Math.max(1e-8, (mx * mx + my * my + mz * mz) * l2));
    let body = 1 - (CONTACT_MOST * Math.min(Math.max(cos, 0), 1)) / Math.max(l2, 1);
    if (length < 0 && ny > 0.45) {
      const ex = Math.max(0, Math.abs(qx) - 0.78) / 1.02,
        ez = Math.max(0, Math.abs(qz) - 0.78) / 0.66;
      const gap = -(dx * nx + (dy + by) * ny + dz * nz);
      const strength = smooth((ny - 0.45) / 0.4) * smooth((gap + 0.36) / 0.3) * (1 - smooth((gap - 0.06) / 0.94));
      body *= 1 - 0.84 * strength * (1 - smooth(Math.hypot(ex, ez)));
    }
    const near = Math.min(1, Math.max(0, (reach2 - (frame[o]! ** 2 + frame[o + 1]! ** 2 + frame[o + 2]! ** 2)) * fade));
    keep *= 1 - near + near * body;
  }
  return keep;
}

const g = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));

/**
 * `contact` as GLSL, after the frame block: the share of the sky's light left to a surface at `rel` facing `n` by the
 * bodies in fContact, 1 where `on` is 0 (a body's own surfaces) and on a tier that does not define CONTACT. The list's
 * reach is fShore.y (CONTACT_REACH_AT).
 */
export const CONTACT_GLSL = `float contact(vec3 rel, vec3 n, float on) {
#ifdef CONTACT
  // The loop's bound must be a plain constant (tests/render/shader-loops.test.ts says why), so \`on\` is tested here.
  if (on <= 0.5) return 1.0;
  float keep = 1.0;
  float reach2 = fShore.y > 0.0 ? fShore.y * fShore.y : ${g(CONTACT_REACH * CONTACT_REACH)};
  float fade = 1.0 / (${g(1 - CONTACT_FADE * CONTACT_FADE)} * reach2);
  for (int k = 0; k < ${MAX_CONTACTS}; k++) {
    vec4 a = fContact[k * 2], b = fContact[k * 2 + 1];
    if (b.x <= 0.0) break;
    vec3 d = rel - a.xyz;
    float c = a.w, s = b.w;
    vec3 extent = abs(b.xyz);
    vec3 q = vec3(c * d.x - s * d.z, d.y, s * d.x + c * d.z) / extent;
    float l2 = dot(q, q);
    if (!(l2 > 25.0)) {
      vec3 m = normalize(vec3(c * n.x - s * n.z, n.y, s * n.x + c * n.z) * extent);
      float body = 1.0 - ${g(CONTACT_MOST)} * clamp(-dot(m, q) * inversesqrt(max(l2,1e-8)), 0.0, 1.0) / max(l2, 1.0);
      if (b.z < 0.0 && n.y > 0.45) {
        vec2 edge = max(abs(q.xz)-vec2(0.78),vec2(0.0))/vec2(1.02,0.66);
        // Signed clearance measured on the receiver plane also works on ramps and decks.
        float gap = -dot(d+vec3(0.0,b.y,0.0),n);
        float strength = smoothstep(0.45,0.85,n.y)*smoothstep(-0.36,-0.06,gap)*(1.0-smoothstep(0.06,1.0,gap));
        body *= 1.0-0.84*strength*(1.0-smoothstep(0.0,1.0,length(edge)));
      }
      keep *= mix(1.0, body, clamp((reach2 - dot(a.xyz, a.xyz)) * fade, 0.0, 1.0));
    }
  }
  return keep;
#else
  return 1.0;
#endif
}
`;
