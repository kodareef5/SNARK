// The Rex with its sword clips, for the tests of sword play: its rig and timings, its body and sword on any tick of a
// clip, and the measures the fast and the slow test files share.

import { readFileSync } from "node:fs";
import { REX_SWEEP, REX_SWORD, type RexSwordClip } from "../../content/creatures/rex-sword.ts";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { speciesAnim } from "../../shared/anim/creature.ts";
import { buildRigs } from "../../shared/anim/rigs.ts";
import { Solved, boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { leanWeight, wieldIn, wieldPose, type SwordTiming } from "../../shared/anim/wielded.ts";
import { quatRotate } from "../../shared/math/quat.ts";
import { VERTEX_BYTES, lodVertices, parsePack, readIndices, type Pack } from "../../shared/pack/pack.ts";
import { heldIn, heldOf } from "../../shared/sim/heavy.ts";
import { coreRegistry } from "./world.ts";

export type Side = "l" | "r";
export type Height = keyof typeof REX_SWEEP;
export const SIDES: readonly Side[] = ["l", "r"];
export const SWORD_CLIPS = Object.keys(REX_SWORD) as RexSwordClip[];
export const timing = (name: RexSwordClip): SwordTiming => REX_SWORD[name];
export const other = (side: Side): Side => (side === "l" ? "r" : "l");
/** 1 for the clip that starts with the blade out the Rex's left (+X), -1 for its mirror. */
export const sign = (side: Side): number => (side === "l" ? 1 : -1);
/** The heights a clip is played at: three for the clips that lean, one for the rest. */
export const heightsOf = (name: RexSwordClip): readonly Height[] => (timing(name).lean ? ["low", "middle", "high"] : ["middle"]);
/** The cuts: the clips with a blow. */
export const CUTS = SWORD_CLIPS.filter((name) => timing(name).hit);
/** The clips that start from the idle's stance, and those that end on it. */
export const FROM_REST: readonly RexSwordClip[] = ["sword_idle", "sword_slice_1", "sword_wind", "sword_toss", "sword_guard", "sword_parry", "sword_recoil", "sword_stagger"];
export const TO_REST: readonly RexSwordClip[] = SWORD_CLIPS.filter((name) => name !== "sword_wind" && name !== "sword_wound");
/** Each chained cut, and the cut whose join tick it starts from. */
export const CHAINS: readonly (readonly [RexSwordClip, RexSwordClip])[] = [["sword_slice_1", "sword_slice_2"], ["sword_slice_2", "sword_finish"]];
/** The clips with a flight: the sword leaves the jaws and comes back. */
export const FLIGHTS = SWORD_CLIPS.filter((name) => timing(name).regrip);
/** The clips that end on another clip's first tick, blade on the same side, and that clip. The rest of TO_REST end on the idle. */
export const ENDS_ON: Partial<Record<RexSwordClip, RexSwordClip>> = { sword_wind: "sword_wound", sword_parry: "sword_guard" };
/** The level of the Rex's mesh and of the sword's that the head test crosses: fine enough to keep the teeth and the grip. */
const HEAD_LEVEL = 2, SWORD_LEVEL = 2;

/** The point `d` metres along a held sword, `across` metres toward its spine. */
export const on = (m: Float64Array, d: number, across = 0): number[] => [m[0]! + m[9]! * d + m[6]! * across, m[1]! + m[10]! * d + m[7]! * across, m[2]! + m[11]! * d + m[8]! * across];
const DEGREES = 180 / Math.PI;
/** Degrees between two unit vectors of `a` and `b`, each from its own offset. `flip` -1 mirrors b in the plane x = 0. */
const between = (a: ArrayLike<number>, i: number, b: ArrayLike<number>, j: number, flip = 1): number => {
  const [ax, ay, az, bx, by, bz] = [a[i]!, a[i + 1]!, a[i + 2]!, b[j]! * flip, b[j + 1]!, b[j + 2]!];
  return Math.atan2(Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx), ax * bx + ay * by + az * bz) * DEGREES;
};
/** Degrees between two turns, each x, y, z, w: the angle of the first's inverse times the second. */
const turnBetween = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  const x = a[3]! * b[0]! - a[0]! * b[3]! - a[1]! * b[2]! + a[2]! * b[1]!, y = a[3]! * b[1]! - a[1]! * b[3]! - a[2]! * b[0]! + a[0]! * b[2]!;
  const z = a[3]! * b[2]! - a[2]! * b[3]! - a[0]! * b[1]! + a[1]! * b[0]!, w = a[3]! * b[3]! + a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  return 2 * Math.atan2(Math.hypot(x, y, z), Math.abs(w)) * DEGREES;
};
/** Half the blade's width: its edge and its spine are this far from its middle line. */
const HALF_WIDTH = 1.09;

/** One level of a pack's mesh: its vertices' places, the bone each follows, and its triangles. */
function levelOf(pack: Pack, id: string, level: number): { positions: Float32Array; bones: Uint8Array; indices: Uint32Array } {
  const mesh = pack.header.meshes.find((m) => m.id === id)!, lod = mesh.lods[level]!, verts = lodVertices(pack, lod);
  const view = new DataView(verts.buffer, verts.byteOffset, verts.byteLength);
  const positions = new Float32Array(lod.vertexCount * 3), bones = new Uint8Array(lod.vertexCount);
  for (let v = 0; v < lod.vertexCount; v++) {
    for (let a = 0; a < 3; a++) positions[v * 3 + a] = mesh.center[a]! + (view.getInt16(v * VERTEX_BYTES + a * 2, true) / 32767) * mesh.half[a]!;
    bones[v] = verts[v * VERTEX_BYTES + 7]!;
  }
  return { positions, bones, indices: readIndices(pack, lod) };
}

export type SwordPlay = ReturnType<typeof swordPlay>;

export function swordPlay() {
  const reg = coreRegistry(), kind = reg.index.get("core:rex")!, wield = reg.wield[kind]!;
  const pack = parsePack(new Uint8Array(readFileSync("assets/source/core/creatures/rex/rex.snpk")));
  const rig = buildRigs(pack.header.rigs, pack.clips).get("core:rex")!, anim = speciesAnim(reg, kind, rig), held = heldOf(anim, wield.def)!;
  const facet = reg.heavy[wield.item]!, blade = facet.blade!, middle = (blade.from + blade.to) / 2;
  const pose = new Pose(rig.bones), solved = new Solved(rig.bones), seat = rig.sockets.get("seat")!;
  const jaw = rig.names.indexOf("jaw"), toes = ["toes_l", "toes_r"].map((n) => rig.names.indexOf(n));
  const clipOf = (name: RexSwordClip, side: Side) => rig.clips.get(`${name}_${side}`)!;

  /**
   * Tick `tick` of a clip: the sword as heldIn lays it out, the socket's own frame from heldIn (blade out the left),
   * the seat, the jaw's place and turn, each foot, and every bone's place.
   */
  const at = (name: RexSwordClip, side: Side, tick: number, height: Height = "middle") => {
    const t = timing(name), m = new Float64Array(12), socket = new Float64Array(12), s = new Float64Array(3);
    wieldPose(anim, clipOf(name, side), tick, height === "middle" ? null : REX_SWEEP[height].lean, leanWeight(t, tick), pose, solved);
    wieldIn(solved, held, side === "l" ? 0 : 1, t.regrip ?? null, tick, m);
    heldIn(solved, held, socket);
    boneToModel(solved, seat.bone, seat.x, seat.y, seat.z, s);
    return { m, socket, seat: s, jaw: solved.pos.slice(jaw * 3, jaw * 3 + 3), jawTurn: solved.rot.slice(jaw * 4, jaw * 4 + 4), feet: toes.map((b) => solved.pos.slice(b * 3, b * 3 + 3)), bones: solved.pos.slice() };
  };

  /** Where the Rex's plain idle has each foot on `frame`. */
  const idleFeet = (frame: number): Float32Array[] => {
    sampleClip(rig.clips.get("idle")!, frame, pose);
    solve(rig, pose, solved);
    return toes.map((b) => solved.pos.slice(b * 3, b * 3 + 3));
  };

  /** Metres from the sword, pommel to tip, to a rider 1.5 m tall on the seat: the least over a clip's ticks. */
  const riderGap = (name: RexSwordClip, side: Side, height: Height): number => {
    let near = Infinity;
    for (let tick = 0; tick < timing(name).frames; tick++) {
      const { m, seat: s } = at(name, side, tick, height);
      for (let d = facet.capsule.from; d <= facet.capsule.to; d += 0.25) {
        const [x, y, z] = on(m, d);
        near = Math.min(near, Math.hypot(x! - s[0]!, y! - Math.max(s[1]!, Math.min(s[1]! + 1.5, y!)), z! - s[2]!));
      }
    }
    return near;
  };

  /** How far the edge leads through a cut's hit window: the least of the blade's velocity along its edge, over its speed, at the blade's middle. */
  const edgeLead = (name: RexSwordClip, side: Side, height: Height): number => {
    const [from, to] = timing(name).hit!;
    let least = Infinity;
    for (let tick = from; tick <= to; tick++) {
      const { m } = at(name, side, tick, height), a = on(at(name, side, tick - 0.5, height).m, middle), b = on(at(name, side, tick + 0.5, height).m, middle);
      const v = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
      // The edge is the sword's -Y.
      least = Math.min(least, -(v[0]! * m[6]! + v[1]! * m[7]! + v[2]! * m[8]!) / Math.hypot(v[0]!, v[1]!, v[2]!));
    }
    return least;
  };

  /**
   * How a crossing clip carries the blade: how far out its starting side the blade points on the first tick, as its blow
   * ends (cuts only) and on the last tick (1 is square out that side, -1 the other), then how far the last tick is from
   * the other side's idle: degrees between the blades and metres between the grips.
   */
  const crossing = (name: RexSwordClip, side: Side) => {
    const t = timing(name), s = sign(side), last = at(name, side, t.frames - 1).m, rest = at("sword_idle", other(side), 0).m;
    return {
      start: at(name, side, 0).m[9]! * s, cut: t.hit ? at(name, side, t.hit[1]).m[9]! * s : -1, end: last[9]! * s,
      degrees: between(last, 9, rest, 9), metres: Math.hypot(last[0]! - rest[0]!, last[1]! - rest[1]!, last[2]! - rest[2]!),
    };
  };

  /** How far a clip's right side is from the mirror of its left, the most over its ticks: the jaw's place and turn, and the sword's grip and blade. */
  const mirrorGap = (name: RexSwordClip) => {
    const gap = { jaw: 0, jawTurn: 0, grip: 0, blade: 0 };
    for (let tick = 0; tick < timing(name).frames; tick++) {
      const l = at(name, "l", tick), r = at(name, "r", tick);
      gap.jaw = Math.max(gap.jaw, Math.hypot(l.jaw[0]! + r.jaw[0]!, l.jaw[1]! - r.jaw[1]!, l.jaw[2]! - r.jaw[2]!));
      // A turn mirrored in the plane x = 0 keeps its x and w and flips its y and z.
      gap.jawTurn = Math.max(gap.jawTurn, turnBetween(l.jawTurn, [r.jawTurn[0]!, -r.jawTurn[1]!, -r.jawTurn[2]!, r.jawTurn[3]!]));
      gap.grip = Math.max(gap.grip, Math.hypot(l.m[0]! + r.m[0]!, l.m[1]! - r.m[1]!, l.m[2]! - r.m[2]!));
      gap.blade = Math.max(gap.blade, between(l.m, 9, r.m, 9, -1));
    }
    return gap;
  };

  /** Metres each foot is from where the plain idle has it, the most over both feet: on a clip's first tick, and on its last. */
  const stanceGap = (name: RexSwordClip, side: Side) => {
    const far = (tick: number): number => {
      const feet = at(name, side, tick).feet, idle = idleFeet(0);
      return Math.max(...feet.map((f, k) => Math.hypot(f[0]! - idle[k]![0]!, f[1]! - idle[k]![1]!, f[2]! - idle[k]![2]!)));
    };
    return { first: far(0), last: far(timing(name).frames - 1) };
  };

  /** Metres between the bones of `first` on its join tick and those of `next` on its first tick, the most over the bones, and between their grips. */
  const chainGap = (first: RexSwordClip, next: RexSwordClip, side: Side) => {
    const a = at(first, side, timing(first).join!), b = at(next, other(side), 0);
    let bones = 0;
    for (let i = 0; i < a.bones.length; i += 3) bones = Math.max(bones, Math.hypot(a.bones[i]! - b.bones[i]!, a.bones[i + 1]! - b.bones[i + 1]!, a.bones[i + 2]! - b.bones[i + 2]!));
    return { bones, grip: Math.hypot(a.m[0]! - b.m[0]!, a.m[1]! - b.m[1]!, a.m[2]! - b.m[2]!), blade: between(a.m, 9, b.m, 9) };
  };

  /**
   * A flight of the sword, sampled every half tick from two ticks before it to two after: whether every number is
   * finite and the axes square, the most the grip moves and the blade turns in a half tick, and how far the sword is
   * from the jaws' socket on the flight's first tick (blade out the starting side) and its last (out the other side).
   */
  const flight = (name: RexSwordClip, side: Side) => {
    const t = timing(name), f = t.regrip!, s = sign(side);
    const out = { defined: true, step: 0, turn: 0, from: 0, to: 0, top: 0 };
    let before: Float64Array | null = null;
    for (let tick = Math.max(0, f.from - 2); tick <= Math.min(t.frames - 1, f.to + 2); tick += 0.5) {
      const { m } = at(name, side, tick);
      const square = Math.abs(Math.hypot(m[3]!, m[4]!, m[5]!) - 1) < 1e-6 && Math.abs(Math.hypot(m[9]!, m[10]!, m[11]!) - 1) < 1e-6 && Math.abs(m[3]! * m[9]! + m[4]! * m[10]! + m[5]! * m[11]!) < 1e-6;
      if (!m.every(Number.isFinite) || !square) out.defined = false;
      if (before) {
        out.step = Math.max(out.step, Math.hypot(m[0]! - before[0]!, m[1]! - before[1]!, m[2]! - before[2]!));
        out.turn = Math.max(out.turn, between(m, 9, before, 9));
      }
      before = m;
    }
    // Out the right, the socket's frame is heldIn's turned half round its spine: its X and its Z flipped.
    const socket = (tick: number, flip: number): number => {
      const { m, socket: free } = at(name, side, tick);
      return Math.max(...Array.from(m, (v, k) => Math.abs(v - free[k]! * (flip < 0 && (k >= 9 || (k >= 3 && k < 6)) ? -1 : 1))));
    };
    out.from = socket(f.from, s);
    out.to = socket(f.to, f.turns & 1 ? -s : s);
    const top = at(name, side, (f.from + f.to) / 2), jawAt = at(name, side, (f.from + f.to) / 2).jaw;
    out.top = Math.hypot(top.m[0]! - jawAt[0]!, top.m[1]! - jawAt[1]!, top.m[2]! - jawAt[2]!);
    return out;
  };

  /**
   * The sweep at one height through its blow: the least and most height of the grip over the whole turn and over the
   * whole blow, the most the blade is off level in degrees, the blade's lowest point, and the most a foot is from where
   * the middle height has it and the jaw is turned from how the middle height has it.
   */
  const sweep = (side: Side, height: Height, turn: readonly [number, number]) => {
    const [from, to] = timing("sword_sweep").hit!;
    const out = { turnLow: Infinity, turnHigh: -Infinity, blowLow: Infinity, blowHigh: -Infinity, slope: 0, lowest: Infinity, feet: 0, jawTurn: 0 };
    for (let tick = from; tick <= to; tick++) {
      const { m, feet, jawTurn } = at("sword_sweep", side, tick, height), middle = at("sword_sweep", side, tick), level = middle.feet;
      out.jawTurn = Math.max(out.jawTurn, turnBetween(jawTurn, middle.jawTurn));
      if (tick >= turn[0] && tick <= turn[1]) [out.turnLow, out.turnHigh] = [Math.min(out.turnLow, m[1]!), Math.max(out.turnHigh, m[1]!)];
      [out.blowLow, out.blowHigh] = [Math.min(out.blowLow, m[1]!), Math.max(out.blowHigh, m[1]!)];
      out.slope = Math.max(out.slope, Math.abs(Math.asin(m[10]!)) * DEGREES);
      for (let d = blade.from; d <= blade.to; d += 0.25) out.lowest = Math.min(out.lowest, on(m, d, -HALF_WIDTH)[1]!, on(m, d, HALF_WIDTH)[1]!);
      feet.forEach((f, k) => (out.feet = Math.max(out.feet, Math.hypot(f[0]! - level[k]![0]!, f[1]! - level[k]![1]!, f[2]! - level[k]![2]!))));
    }
    return out;
  };

  /** Metres the blade's tip moves in the tick that ends on `tick`. */
  const tipStep = (name: RexSwordClip, side: Side, tick: number, height: Height = "middle"): number => {
    const a = on(at(name, side, tick - 1, height).m, blade.to), b = on(at(name, side, tick, height).m, blade.to);
    return Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!);
  };

  /** Metres between the bones of two poses from `at`, the most over the bones. */
  const apart = (a: { bones: Float32Array }, b: { bones: Float32Array }): number => {
    let far = 0;
    for (let i = 0; i < a.bones.length; i += 3) far = Math.max(far, Math.hypot(a.bones[i]! - b.bones[i]!, a.bones[i + 1]! - b.bones[i + 1]!, a.bones[i + 2]! - b.bones[i + 2]!));
    return far;
  };

  /** Metres a clip's last tick is from the pose it ends on: the idle's first tick, out the other side for a clip that crosses, or the clip ENDS_ON names. */
  const endGap = (name: RexSwordClip, side: Side): number => {
    const t = timing(name);
    return apart(at(name, side, t.frames - 1), at(ENDS_ON[name] ?? "sword_idle", t.crosses ? other(side) : side, 0));
  };

  /** Metres a clip's first tick is from the idle's first tick. */
  const startGap = (name: RexSwordClip, side: Side): number => apart(at(name, side, 0), at("sword_idle", side, 0));

  /** Degrees the tail points up, from its first joint to its last, on a tick of a clip. */
  const tail = rig.sections.tail;
  const tailPitch = (name: RexSwordClip, side: Side, tick: number, height: Height): number => {
    const b = at(name, side, tick, height).bones, p = tail[0]! * 3, q = tail.at(-1)! * 3;
    return Math.atan2(b[q + 1]! - b[p + 1]!, Math.hypot(b[q]! - b[p]!, b[q + 2]! - b[p + 2]!)) * DEGREES;
  };

  // The head's skin and the sword's edges, read when a test first asks for them.
  let meshes: { head: number[]; positions: Float32Array; indices: Uint32Array; skin: Uint8Array; edges: Float32Array } | null = null;
  const headAndSword = () => {
    if (meshes) return meshes;
    const body = levelOf(pack, "core:rex", HEAD_LEVEL);
    const sword = levelOf(parsePack(new Uint8Array(readFileSync("assets/source/core/items/greatsword/greatsword.snpk"))), "core:greatsword", SWORD_LEVEL);
    const parts = new Set([rig.sections.head, rig.sections.jaw, ...rig.sections.neck]), skin = body.bones, head: number[] = [];
    for (let i = 0; i < body.indices.length; i += 3) if ([0, 1, 2].some((c) => parts.has(skin[body.indices[i + c]!]!))) head.push(i);
    const seen = new Set<number>(), edges: number[] = [], sp = sword.positions, count = sp.length / 3;
    for (let i = 0; i < sword.indices.length; i += 3) {
      for (let c = 0; c < 3; c++) {
        const a = Math.min(sword.indices[i + c]!, sword.indices[i + ((c + 1) % 3)]!), b = Math.max(sword.indices[i + c]!, sword.indices[i + ((c + 1) % 3)]!);
        if (seen.has(a * count + b)) continue;
        seen.add(a * count + b);
        edges.push(sp[a * 3]!, sp[a * 3 + 1]!, sp[a * 3 + 2]!, sp[b * 3]!, sp[b * 3 + 1]!, sp[b * 3 + 2]!);
      }
    }
    return (meshes = { head, positions: body.positions, indices: body.indices, skin, edges: Float32Array.from(edges) });
  };

  /**
   * The half ticks of a clip's flight, its ends included, on which an edge of the sword's mesh passes through the skin
   * of the Rex's head or neck. On the socket the grip lies between the teeth and crosses nothing.
   */
  const headCuts = (name: RexSwordClip, side: Side): number[] => {
    const { head, positions, indices, skin, edges } = headAndSword(), f = timing(name).regrip!, rest = rig.rest, cut: number[] = [];
    // Each triangle's corners, then its box: fifteen numbers a triangle.
    const tri = new Float64Array(head.length * 15), v = [0, 0, 0], lo = [0, 0, 0], hi = [0, 0, 0];
    for (let tick = f.from; tick <= f.to; tick += 0.5) {
      const { m } = at(name, side, tick);
      // The head's triangles as the pose `at` left solved has them, and the box they all fill.
      lo.fill(Infinity);
      hi.fill(-Infinity);
      for (let n = 0; n < head.length; n++) {
        const t = n * 15;
        for (let d = 0; d < 3; d++) [tri[t + 9 + d], tri[t + 12 + d]] = [Infinity, -Infinity];
        for (let c = 0; c < 3; c++) {
          const k = indices[head[n]! + c]!, b = skin[k]!;
          quatRotate(solved.rot, b * 4, positions[k * 3]! - rest[b * 3]!, positions[k * 3 + 1]! - rest[b * 3 + 1]!, positions[k * 3 + 2]! - rest[b * 3 + 2]!, v, 0);
          for (let d = 0; d < 3; d++) {
            const x = (tri[t + c * 3 + d] = solved.pos[b * 3 + d]! + v[d]!);
            if (x < tri[t + 9 + d]!) tri[t + 9 + d] = x;
            if (x > tri[t + 12 + d]!) tri[t + 12 + d] = x;
          }
        }
        for (let d = 0; d < 3; d++) [lo[d], hi[d]] = [Math.min(lo[d]!, tri[t + 9 + d]!), Math.max(hi[d]!, tri[t + 12 + d]!)];
      }
      let crossed = false;
      for (let e = 0; e < edges.length && !crossed; e += 6) {
        // The edge from (ox, oy, oz) to (px, py, pz), and the box it fills.
        const ox = m[0]! + m[3]! * edges[e]! + m[6]! * edges[e + 1]! + m[9]! * edges[e + 2]!, px = m[0]! + m[3]! * edges[e + 3]! + m[6]! * edges[e + 4]! + m[9]! * edges[e + 5]!;
        const oy = m[1]! + m[4]! * edges[e]! + m[7]! * edges[e + 1]! + m[10]! * edges[e + 2]!, py = m[1]! + m[4]! * edges[e + 3]! + m[7]! * edges[e + 4]! + m[10]! * edges[e + 5]!;
        const oz = m[2]! + m[5]! * edges[e]! + m[8]! * edges[e + 1]! + m[11]! * edges[e + 2]!, pz = m[2]! + m[5]! * edges[e + 3]! + m[8]! * edges[e + 4]! + m[11]! * edges[e + 5]!;
        const x0 = Math.min(ox, px), x1 = Math.max(ox, px), y0 = Math.min(oy, py), y1 = Math.max(oy, py), z0 = Math.min(oz, pz), z1 = Math.max(oz, pz);
        if (x1 < lo[0]! || x0 > hi[0]! || y1 < lo[1]! || y0 > hi[1]! || z1 < lo[2]! || z0 > hi[2]!) continue;
        const dx = px - ox, dy = py - oy, dz = pz - oz;
        for (let t = 0; t < tri.length && !crossed; t += 15) {
          if (x1 < tri[t + 9]! || x0 > tri[t + 12]! || y1 < tri[t + 10]! || y0 > tri[t + 13]! || z1 < tri[t + 11]! || z0 > tri[t + 14]!) continue;
          // Where the edge's line meets the triangle's plane, and whether that is on the edge and in the triangle.
          const ax = tri[t + 3]! - tri[t]!, ay = tri[t + 4]! - tri[t + 1]!, az = tri[t + 5]! - tri[t + 2]!;
          const bx = tri[t + 6]! - tri[t]!, by = tri[t + 7]! - tri[t + 1]!, bz = tri[t + 8]! - tri[t + 2]!;
          const hx = dy * bz - dz * by, hy = dz * bx - dx * bz, hz = dx * by - dy * bx, det = ax * hx + ay * hy + az * hz;
          if (Math.abs(det) < 1e-12) continue;
          const sx = ox - tri[t]!, sy = oy - tri[t + 1]!, sz = oz - tri[t + 2]!, u = (sx * hx + sy * hy + sz * hz) / det;
          if (u < 0 || u > 1) continue;
          const qx = sy * az - sz * ay, qy = sz * ax - sx * az, qz = sx * ay - sy * ax;
          const w = (dx * qx + dy * qy + dz * qz) / det, along = (bx * qx + by * qy + bz * qz) / det;
          crossed = w >= 0 && u + w <= 1 && along >= 0 && along <= 1;
        }
      }
      if (crossed) cut.push(tick);
    }
    return cut;
  };

  return { reg, rig, anim, held, wield, facet, clipOf, at, riderGap, edgeLead, crossing, mirrorGap, stanceGap, chainGap, flight, sweep, tipStep, apart, endGap, startGap, tailPitch, headCuts };
}
