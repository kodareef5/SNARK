// A creature's clips come with its species and not in the boot pack. One met before they have come is drawn at once,
// standing at rest, and from the frame they come is posed as a client that had every clip from the first poses it.
// The Rex's sword clips fit the attacks they are played for, and its sword play clips fit their timings on both sides.

import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { CRESCENT_TICK, GLINT_TICKS, REX_SWEEP, REX_SWORD, SWEEP_TURN } from "../../content/creatures/rex-sword.ts";
import { bladePath } from "../../shared/anim/wielded.ts";
import { GEAR_WORN } from "../../shared/sim/entities.ts";
import { splitPack } from "../../tools/pack/split.ts";
import { BONE_FLOATS, type FramePacket } from "../../client/core/render/packet.ts";
import { writeBones } from "../../client/core/render/characters.ts";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { creaturePose, speciesAnim } from "../../shared/anim/creature.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { buildRigs } from "../../shared/anim/rigs.ts";
import { Solved, boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { MODE_FLYER } from "../../shared/sim/character.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { heldIn, heldOf } from "../../shared/sim/heavy.ts";
import { ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { provingView, type ProvingView } from "../../tools/snap.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";
import { CHAINS, SIDES, SWORD_CLIPS, other, swordPlay, timing, type Side } from "../fixtures/rex-sword.ts";

const FLYER = "core:pteranodon";
const WALKER = "core:dodo";
/** Frames a tenth of a second apart, and the link's latency. */
const FRAME_MS = 100;
const LATENCY_MS = 250;

/** The pteranodon hovering ahead of the camera, and from frame `walkFrom` on a dodo walking past it, on frame `k`. */
function bodies(v: ProvingView, k: number, walkFrom: number): void {
  const { remote, cam, hf, reg } = v;
  remote.count = 2;
  remote.tick = (k * FRAME_MS * 30) / 1000;
  const st = new AnimState();
  const put = (id: number, kind: string, x: number, y: number, z: number, flags: number): void => {
    const n = remote.count++;
    [remote.id[n], remote.kind[n], remote.x[n], remote.y[n], remote.z[n], remote.yaw[n], remote.flags[n], remote.anim[n]] = [id, reg.index.get(kind)!, x, y, z, 0.3, flags, st.pack()];
  };
  st.mode = MODE_FLYER;
  st.speed = 3;
  put(103, FLYER, cam.x - 1.5, hf.heightAt(cam.x, cam.z) + 4, cam.z + 7, 0);
  if (k < walkFrom) return;
  st.mode = new AnimState().mode;
  st.speed = 2;
  const z = cam.z + 4 + k * 0.12;
  put(104, WALKER, cam.x + 1.5, hf.heightAt(cam.x + 1.5, z), z, 1);
}

function frame(v: ProvingView, k: number, walkFrom: number): FramePacket {
  v.scene.now = k * FRAME_MS;
  v.port?.advance(v.scene.now);
  bodies(v, k, walkFrom);
  return v.scene.build(v.cam, v.remote);
}

const rows = (p: FramePacket): Float32Array => p.bones.slice(0, p.boneCount * BONE_FLOATS);

/** Whether the bones of `p` hold the rows of `kind`'s rig standing at rest where body `n` of `v` is. */
function atRest(v: ProvingView, p: FramePacket, n: number): boolean {
  const rig = v.scene.characters.creature(v.remote.kind[n]!)!.rig;
  const solved = new Solved(rig.bones);
  solve(rig, new Pose(rig.bones), solved);
  const want = new Float32Array(rig.bones * BONE_FLOATS);
  writeBones(want, 0, solved, rig.rest, null, v.remote.x[n]! - p.camX, v.remote.y[n]! - p.camY, v.remote.z[n]! - p.camZ, v.remote.yaw[n]!);
  const got = rows(p);
  for (let at = 0; at + want.length <= got.length; at += BONE_FLOATS) if (want.every((x, i) => x === got[at + i])) return true;
  return false;
}

test("a creature met before its clips have come is drawn at rest, and once they come is posed as a client that had them all along", () => {
  const stream = provingView(64, 36, { latencyMs: LATENCY_MS });
  const assets = stream.scene.assets;
  // Neither creature's clips are in the boot pack: each is a part of its own.
  const parts = [FLYER, WALKER].map((id) => assets.table.skeletons.get(id)!);
  expect(parts.every((c) => c >= 0 && assets.clips(c) === null)).toBe(true);
  const drawnOn = (p: FramePacket): string[] => [...new Set(Array.from({ length: p.drawCount }, (_, d) => assets.table.skeleton[p.drawMesh[d]!]!))].filter((s) => s === "pteranodon" || s === "dodo").sort();
  const seen: Float32Array[] = [];
  let came = -1;
  for (let k = 0; k <= 30; k++) {
    const p = frame(stream, k, 0);
    seen.push(rows(p));
    if (came < 0 && parts.every((c) => assets.clips(c) !== null)) came = k;
    // Both are drawn from the first frame, as the boot pack has their coarsest levels, and stand at rest until their clips come.
    expect(drawnOn(p)).toEqual(["dodo", "pteranodon"]);
    if (came < 0) expect([atRest(stream, p, 2), atRest(stream, p, 3)]).toEqual([true, true]);
  }
  // They were asked for in the frame the two were first drawn, and came the first frame the link's latency allowed.
  expect(came).toBe(Math.ceil(LATENCY_MS / FRAME_MS));

  // From then on every bone is where a client with every clip in its pack puts it. The pteranodon it has drawn from the
  // first frame; the dodo, which walked through the gap, takes up its gait where the server has it, as one first met
  // then does.
  const today = provingView(64, 36);
  for (let k = 0; k <= 30; k++) {
    const p = frame(today, k, came);
    if (k >= came) expect(rows(p)).toEqual(seen[k]!);
    else expect(atRest(today, p, 2)).toBe(false);
  }
});

test("a remote Rex switches saddle meshes on its existing clip stream", () => {
  const rex = "core:rex", leather = "core:saddle_rex", tek = "core:saddle_rex_tek";
  const { manifest, files } = splitPack(readFileSync("assets/source/core/creatures/rex/rex.snpk"), "rex");
  const view = provingView(64, 36, { latencyMs: 100 }, { manifest, files: files.map(f => f.bytes) });
  const { assets } = view.scene, { remote, cam } = view;
  const rig = assets.table.skeletons.get(rex)!;
  expect(manifest.clips!.map(part => part.rig)).toEqual([rex]);
  expect(assets.clips(rig)).toBeNull();
  remote.count = 1;
  remote.id[0] = 32;
  remote.kind[0] = view.reg.index.get(rex)!;
  remote.x[0] = cam.x;
  remote.z[0] = cam.z + 9;
  remote.y[0] = view.hf.heightAt(cam.x, remote.z[0]!);
  const gear = [leather + "/worn", tek + "/worn"];
  let now = 0;
  const watch = (saddle: string) => {
    remote.gear[GEAR_WORN] = view.reg.index.get(saddle) ?? 0;
    const shown = new Set<string>();
    for (let frame = 0; frame < 4; frame++) {
      view.scene.now = now += 100;
      view.port!.advance(now);
      const packet = view.scene.build(cam, remote);
      for (let row = 0; row < packet.drawCount; row++) {
        const id = manifest.meshes[packet.drawMesh[row]!]!.id;
        if (id === rex || gear.includes(id)) shown.add(id);
      }
    }
    return [...shown].sort();
  };
  expect(watch(leather)).toEqual([rex, gear[0]!]);
  const clips = assets.clips(rig);
  expect(clips).not.toBeNull();
  expect(watch(tek)).toEqual([rex, gear[1]!]);
  expect(watch("")).toEqual([rex]);
  expect(assets.clips(rig)).toBe(clips);
});

/** The Rex's rig and anim from its pack, its wield, and per frame of an attack's clip its sword and seat in model space. */
function rexSword() {
  const reg = coreRegistry(), kind = reg.index.get("core:rex")!, wield = reg.wield[kind]!;
  const pack = parsePack(new Uint8Array(readFileSync("assets/source/core/creatures/rex/rex.snpk")));
  const rig = buildRigs(pack.header.rigs, pack.clips).get("core:rex")!, anim = speciesAnim(reg, kind, rig), held = heldOf(anim, wield.def)!;
  const seat = rig.sockets.get("seat")!, st = new AnimState();
  st.grounded = true;
  /** The sword's grip and axes (heldIn), then the seat, at tick `t` of action `act`. */
  const at = (act: number, t: number): { m: Float64Array; seat: Float64Array } => {
    const m = new Float64Array(12), s = new Float64Array(3);
    st.setAction(act, HOLD_WIELD, 0);
    creaturePose(anim, st, t, rig.a);
    solve(rig, rig.a, rig.solved);
    heldIn(rig.solved, held, m);
    boneToModel(rig.solved, seat.bone, seat.x, seat.y, seat.z, s);
    return { m, seat: s };
  };
  return { reg, rig, wield, facet: reg.heavy[wield.item]!, at };
}

/** The point `d` metres along a held sword. */
const on = (m: Float64Array, d: number): number[] => [m[0]! + m[9]! * d, m[1]! + m[10]! * d, m[2]! + m[11]! * d];

test("the Rex's sword clips last as their attacks do and keep the sword off its rider", () => {
  const { rig, wield, facet, at } = rexSword();
  expect(rig.clips.get(wield.def.hold!.clip)).toBeDefined();
  for (const [act, attack] of [[ACT_SWING, wield.def.primary], [ACT_RELOAD, wield.def.secondary]] as const) {
    const clip = rig.clips.get(attack.clip)!;
    expect(clip.frames).toBe(attack.ticks);
    expect(attack.ticks).toBeLessThan(250);
    let near = Infinity;
    for (let t = 0; t < clip.frames; t++) {
      const { m, seat } = at(act, t);
      // From pommel to tip, against a rider sitting 1.5 m tall on the seat.
      for (let d = facet.capsule.from; d <= facet.capsule.to; d += 0.25) {
        const [x, y, z] = on(m, d);
        near = Math.min(near, Math.hypot(x! - seat[0]!, y! - Math.max(seat[1]!, Math.min(seat[1]! + 1.5, y!)), z! - seat[2]!));
      }
      if (t >= attack.lands && t <= attack.through) expect(Math.hypot(...on(m, facet.blade!.to))).toBeLessThan(attack.reach);
    }
    // Past the blade's half width, 1.09 m, with a metre to spare.
    expect(near).toBeGreaterThan(2.1);
  }
});

test("the Rex's chop lands from overhead in front, and its spin sweeps all round", () => {
  const { wield, facet, at } = rexSword();
  const chop = wield.def.primary, spin = wield.def.secondary, tip = facet.blade!.to;
  // The chop lands from the top of its rear and is through as the tip meets the ground in front.
  expect(on(at(ACT_SWING, chop.lands).m, tip)[1]).toBeGreaterThan(10);
  const slam = on(at(ACT_SWING, chop.through).m, tip);
  expect(slam[1]).toBeLessThan(1);
  expect(slam[2]).toBeGreaterThan(8);
  // The spin's blade turns a whole round about the Rex while it lands.
  let turned = 0, last = NaN;
  for (let t = spin.lands; t <= spin.through; t++) {
    const [x, , z] = on(at(ACT_RELOAD, t).m, 4);
    const yaw = Math.atan2(x!, z!);
    if (!Number.isNaN(last)) turned += Math.atan2(Math.sin(yaw - last), Math.cos(yaw - last));
    last = yaw;
  }
  expect(Math.abs(turned)).toBeGreaterThan(2 * Math.PI);
});

// Sword play (planning/workstreams/greatsword.md, second pass): the clips for both sides, their timings, and the
// functions that say where the sword is. One case of each is here; tests/creatures/sword-clips.slow.test.ts has the rest.
const play = fromArt(swordPlay);

test("each Rex sword clip is as long as its timings say, on both sides", () => {
  for (const name of SWORD_CLIPS) {
    const t = timing(name);
    for (const side of SIDES) {
      const clip = play.rig.clips.get(`${name}_${side}`)!;
      expect(clip).toBeDefined();
      expect([name, side, clip.frames, clip.loop]).toEqual([name, side, t.frames, !!t.loop]);
    }
    // The sword leaves the jaws only after the blow, a chained cut starts once it is back, and a press comes before that.
    if (t.regrip && t.hit) expect(t.regrip.from).toBeGreaterThan(t.hit[1]);
    if (t.regrip) expect(t.regrip.to).toBeLessThan(t.frames);
    if (t.join !== undefined) expect(t.join).toBeGreaterThanOrEqual(t.regrip!.to);
    if (t.press) expect([t.press[0] > t.hit![1], t.press[1] < t.join!]).toEqual([true, true]);
    for (const glint of t.glints ?? []) expect(glint + (t.hit ? 0 : GLINT_TICKS)).toBeLessThanOrEqual(t.hit ? t.hit[0] : t.frames);
  }
  expect(CRESCENT_TICK).toBeGreaterThan(REX_SWORD.sword_sweep.hit[0]);
  expect(CRESCENT_TICK).toBeLessThan(REX_SWORD.sword_sweep.hit[1]);
});

test("the first slice leads with its edge through its hit window", () => {
  expect(play.edgeLead("sword_slice_1", "l", "middle")).toBeGreaterThan(0.8);
});

test("the first slice carries the blade to the Rex's other side", () => {
  const c = play.crossing("sword_slice_1", "l");
  // Out its left at the start, past the front as the blow ends, and out its right at the end as the other idle holds it.
  expect(c.start).toBeGreaterThan(0.5);
  expect(c.cut).toBeLessThan(0);
  expect(c.end).toBeLessThan(-0.5);
  expect(c.degrees).toBeLessThan(2);
  expect(c.metres).toBeLessThan(0.3);
});

test("the first slice's right clip mirrors its left at the jaw, on the idle's stance", () => {
  const gap = play.mirrorGap("sword_slice_1");
  expect(gap.jaw).toBeLessThan(0.005);
  expect(gap.jawTurn).toBeLessThan(0.05);
  expect(gap.grip).toBeLessThan(0.005);
  expect(gap.blade).toBeLessThan(0.05);
  for (const side of SIDES) {
    const stance = play.stanceGap("sword_slice_1", side);
    expect(stance.first).toBeLessThan(0.03);
    expect(stance.last).toBeLessThan(0.03);
  }
});

test("a chained slice starts in the pose the one before left it in", () => {
  // From the left: the first slice, the back cut from the right, then the finisher from the left again.
  let side: Side = "l";
  for (const [first, next] of CHAINS) {
    const gap = play.chainGap(first, next, side);
    expect(gap.bones).toBeLessThan(0.005);
    expect(gap.grip).toBeLessThan(0.005);
    expect(gap.blade).toBeLessThan(0.05);
    side = other(side);
  }
});

test("a tossed sword's place is defined each tick and joins the jaws at both ends", () => {
  const f = play.flight("sword_toss", "l"), t = REX_SWORD.sword_toss.regrip;
  expect(f.defined).toBe(true);
  // On the jaws' socket to the last bit as it leaves and as it is caught, blade out the other side.
  expect(f.from).toBe(0);
  expect(f.to).toBe(0);
  // It turns three half turns in the air, well clear of the jaws at the top, and never skips: under 30 degrees and 1.5 m a half tick.
  expect(t.turns).toBe(3);
  expect(f.top).toBeGreaterThan(3);
  expect(f.turn).toBeLessThan(30);
  expect(f.step).toBeLessThan(1.5);
  // Before the toss it is where heldIn has it, and after it the same turned half round its spine.
  const before = play.at("sword_toss", "l", 0), after = play.at("sword_toss", "l", REX_SWORD.sword_toss.frames - 1);
  expect(Array.from(before.m)).toEqual(Array.from(before.socket));
  expect(Array.from(after.m)).toEqual(Array.from(after.socket, (v, k) => (k >= 9 || (k >= 3 && k < 6) ? -v : v)));
});

test("the sweep passes at its three heights with the blade level and off the ground", () => {
  for (const height of ["low", "middle", "high"] as const) {
    const s = play.sweep("l", height, SWEEP_TURN), grip = REX_SWEEP[height].grip;
    // Through the whole blow the grip is within 0.2 m of its height: the turn, and the pass across the front after it.
    expect([height, s.turnLow > grip - 0.2, s.turnHigh < grip + 0.2]).toEqual([height, true, true]);
    expect([height, s.blowLow > grip - 0.2, s.blowHigh < grip + 0.2]).toEqual([height, true, true]);
    expect(s.slope).toBeLessThan(3);
    expect(s.lowest).toBeGreaterThan(0.5);
    // The lean leaves the feet where they were, and the jaw turned as the clip has it.
    expect(s.feet).toBeLessThan(0.001);
    expect(s.jawTurn).toBeLessThan(0.001);
  }
});

test("the first slice's sword stays out of the Rex's own head while it is out of the jaws", () => {
  expect(play.headCuts("sword_slice_1", "l")).toEqual([]);
});

test("the first slice's blow is on a moving blade, which stops the tick after", () => {
  const [from, to] = REX_SWORD.sword_slice_1.hit;
  // Metres the tip moves a tick: little while it is coiled, 2 m or more through the blow, then held.
  expect(play.tipStep("sword_slice_1", "l", from - 1)).toBeLessThan(1);
  for (let tick = from; tick <= to; tick++) expect(play.tipStep("sword_slice_1", "l", tick)).toBeGreaterThan(2);
  expect(play.tipStep("sword_slice_1", "l", to + 1)).toBeLessThan(0.5);
});

test("the first slice starts on the rest pose and ends on the other side's", () => {
  expect(play.startGap("sword_slice_1", "l")).toBeLessThan(0.01);
  expect(play.endGap("sword_slice_1", "l")).toBeLessThan(0.01);
});

test("the Rex's turn on the spot ends in the pose it starts in", () => {
  const rig = play.rig, clip = rig.clips.get("turn")!, first = new Solved(rig.bones), last = new Solved(rig.bones), pose = new Pose(rig.bones);
  sampleClip(clip, 0, pose);
  solve(rig, pose, first);
  sampleClip(clip, clip.frames - 1, pose);
  solve(rig, pose, last);
  let far = 0;
  for (let i = 0; i < first.pos.length; i++) far = Math.max(far, Math.abs(first.pos[i]! - last.pos[i]!));
  expect(far).toBeLessThan(0.001);
});

test("the Rex's sweep keeps the sword 2.5 m off its rider at every height", () => {
  for (const height of ["low", "middle", "high"] as const) expect(play.riderGap("sword_sweep", "l", height)).toBeGreaterThan(2.5);
});

test("the blade's path through a cut is its guard and tip on every half tick", () => {
  const t = REX_SWORD.sword_slice_1, blade = play.facet.blade!, from = t.hit[0] - 3, to = t.hit[1] + 3;
  const path = bladePath(play.anim, play.clipOf("sword_slice_1", "l"), t, play.held, 0, blade, from, to, 0.5);
  expect(path.length).toBe(((to - from) * 2 + 1) * 6);
  let far = 0, tip = 0;
  for (let i = 0; i < path.length / 6; i++) {
    const { m } = play.at("sword_slice_1", "l", from + i / 2), want = [...on(m, blade.from), ...on(m, blade.to)];
    for (let k = 0; k < 6; k++) far = Math.max(far, Math.abs(path[i * 6 + k]! - want[k]!));
    if (i > 0) tip += Math.hypot(path[i * 6 + 3]! - path[i * 6 - 3]!, path[i * 6 + 4]! - path[i * 6 - 2]!, path[i * 6 + 5]! - path[i * 6 - 1]!);
  }
  expect(far).toBeLessThan(1e-4);
  // The tip travels most of a half circle about the Rex.
  expect(tip).toBeGreaterThan(15);
  // The sweep's path at a height is the middle's, moved up.
  const sweep = REX_SWORD.sword_sweep, clip = play.clipOf("sword_sweep", "l");
  const level = bladePath(play.anim, clip, sweep, play.held, 0, blade, 10, 12, 1), high = bladePath(play.anim, clip, sweep, play.held, 0, blade, 10, 12, 1, REX_SWEEP.high.lean);
  expect(high[4]! - level[4]!).toBeGreaterThan(1.2);
});
