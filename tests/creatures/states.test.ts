// What a creature does, drawn with the clip made for it: on the dodo, on a bird made in code with the dodo's clips
// (tests/fixtures/bird.ts), and the fallback on the stand-ins that lack them. A pose is a function of the state and the tick.
import { expect } from "bun:test";
import { Pose, blendPose, sampleClip, type Clip } from "../../shared/anim/clip.ts";
import { CreatureAnim, FADE, advanceCreature, creaturePose, idleOf, layer, rayCreature, speciesAnim } from "../../shared/anim/creature.ts";
import { Gait, tickPhase } from "../../shared/anim/gait.ts";
import { ZONE_HEAD } from "../../shared/anim/human.ts";
import { quatMul } from "../../shared/math/quat.ts";
import { PI } from "../../shared/math/scalar.ts";
import { AnimState, CUE_LAND, CUE_NONE, CUE_ROAR, CUE_STARTLE, CUE_TORPOR, LAYER_EAT, LAYER_FLINCH, LAYER_NONE, TURN_STEPS } from "../../shared/anim/pose.ts";
import { buildRigs } from "../../shared/anim/rigs.ts";
import { Solved, boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { MODE_SWIM } from "../../shared/sim/character.ts";
import { HOLD_WIELD } from "../../shared/sim/creature-actions.ts";
import { ACT_RELOAD, ACT_SWING, HOLD_HANDS } from "../../shared/sim/weapon.ts";
import { birdAnim } from "../fixtures/bird.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";
import { corePack } from "../fixtures/pack.ts";
import { strider } from "../fixtures/strider.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const rigs = buildRigs(corePack().header.rigs, corePack().clips);
const of = (id: string): CreatureAnim => {
  const kind = reg.index.get(id)!;
  return new CreatureAnim(rigs.get(id)!, reg.runAt[kind]!, reg.move[kind]!.swimSpeed);
};
const DODO = fromArt(() => of("core:dodo"));
const BIRD = birdAnim();
/** The stand-ins: a dinosaur from the pack, with idle, walk, run, attack, jump and death, and a rig with fewer. */
const RAPTOR = fromArt(() => of("core:raptor"));
const STRIDER = new CreatureAnim(strider(), 99, 0);
const START = 1000;

/** A creature standing on the ground, nothing under way. */
function standing(seed = 0): AnimState {
  const st = new AnimState();
  st.seed = seed;
  return st;
}

/** The pose `a` is drawn in, its rotations and root offset. */
function drawn(a: CreatureAnim, st: AnimState, tick: number): number[] {
  creaturePose(a, st, tick, a.rig.a);
  return [...a.rig.a.rot, ...a.rig.a.root];
}

function frame(a: CreatureAnim, clip: Clip, f: number): number[] {
  const p = new Pose(a.rig.bones);
  sampleClip(clip, f, p);
  return [...p.rot, ...p.root];
}

/** The model-space joints of a pose `a` is drawn in. */
function joints(a: CreatureAnim, st: AnimState, tick: number): Float32Array {
  creaturePose(a, st, tick, a.rig.a);
  const s = new Solved(a.rig.bones);
  solve(a.rig, a.rig.a, s);
  return s.pos;
}

/** A tick at which a body with `seed` stands in its idle (`which` -1) or one of its idles, past its fade in. */
function standingIn(a: CreatureAnim, seed: number, which: number): number {
  for (let t = Math.ceil(START / a.slot) * a.slot; ; t += a.slot) if (idleOf(a, seed, t) === which) return t - seed + FADE + 3;
}

test("each state draws its clip at its frame on a species that has it", () => {
  for (const a of [DODO, BIRD]) {
    const name = a.rig.id;
    const st = standing();
    const plain = standingIn(a, 0, -1);
    expect([name, "idle", drawn(a, st, plain)]).toEqual([name, "idle", frame(a, a.idle!, plain)]);
    // Each of its idles, in some turn of its idle: two variants and the call.
    expect([name, a.idles.map((c) => c.id.slice(c.id.indexOf("/") + 1))]).toEqual([name, ["idle_look", "idle_peck", "call"]]);
    for (let which = 0; which < a.idles.length; which++) {
      const at = standingIn(a, 0, which);
      expect([name, which, drawn(a, st, at)]).toEqual([name, which, frame(a, a.idles[which]!, FADE + 3)]);
    }
    // Afloat, still and at its swimming speed of 3 m/s, its swim's own rate.
    st.mode = MODE_SWIM;
    expect([name, "swim_idle", drawn(a, st, plain)]).toEqual([name, "swim_idle", frame(a, a.swimIdle!, plain)]);
    st.speed = 5;
    expect([name, "swim", drawn(a, st, plain)]).toEqual([name, "swim", frame(a, a.swim!, tickPhase(plain, 3, a.swimGait!.stride) * a.swim!.frames)]);
    // Falling, and landing after.
    const air = standing();
    air.grounded = false;
    expect([name, "fall", drawn(a, air, plain)]).toEqual([name, "fall", frame(a, a.fall!, plain)]);
    const land = standing();
    land.cue = CUE_LAND;
    land.cueStart = START & 255;
    expect([name, "land", drawn(a, land, START + FADE + 3)]).toEqual([name, "land", frame(a, a.land!, FADE + 3)]);
    const startle = standing();
    startle.cue = CUE_STARTLE;
    startle.cueStart = START & 255;
    expect([name, "startled", drawn(a, startle, START + 8.5)]).toEqual([name, "startled", frame(a, a.startled!, 8.5)]);
    // Knocked out: going down from the tick it went out, then lying; getting up from the tick it came round.
    const out = standing();
    out.out = true;
    out.cue = CUE_TORPOR;
    out.cueStart = START & 255;
    expect([name, "torpor_in", drawn(a, out, START + 20)]).toEqual([name, "torpor_in", frame(a, a.torporIn!, 20)]);
    out.cue = CUE_NONE;
    expect([name, "torpor_idle", drawn(a, out, plain)]).toEqual([name, "torpor_idle", frame(a, a.torporIdle!, plain)]);
    const up = standing();
    up.cue = CUE_TORPOR;
    up.cueStart = START & 255;
    expect([name, "torpor_out", drawn(a, up, START + 20)]).toEqual([name, "torpor_out", frame(a, a.torporOut!, 20)]);
    const peck = standing();
    peck.setAction(ACT_SWING, HOLD_HANDS, START);
    expect([name, "attack", drawn(a, peck, START + 6)]).toEqual([name, "attack", frame(a, a.attack!, 6)]);
    // A flinch, and a gulp while lying, each turn their bones further, in each bone's own frame.
    for (const [kind, clip, lying] of [[LAYER_FLINCH, a.flinch!, false], [LAYER_EAT, a.torporEat!, true]] as const) {
      const over = standing();
      over.out = lying;
      over.layer = kind;
      over.layerStart = START & 255;
      const base = new Pose(a.rig.bones);
      sampleClip(lying ? a.torporIdle! : a.idle!, plain, base);
      layer(base, clip, plain - START, kind === LAYER_FLINCH ? a.flinchBones : a.eatBones);
      expect([name, kind, drawn(a, over, plain)]).toEqual([name, kind, [...base.rot, ...base.root]]);
    }
  }
});

function pointAt(anim: CreatureAnim, bone: number, x: number, y: number, z: number) {
  const p = new Float64Array(3);
  boneToModel(anim.rig.solved, bone, x, y, z, p);
  return p;
}

function socketAt(anim: CreatureAnim, name: string) {
  const s = anim.rig.sockets.get(name)!;
  return pointAt(anim, s.bone, s.x, s.y, s.z);
}

function parasaurAtRest(anim: CreatureAnim, name: string, phase: number) {
  const rig = anim.rig, state = standing();
  const index = anim.idles.findIndex(c => c.id === `core:parasaur/${name}`);
  if (name !== "idle") expect(index).toBeGreaterThanOrEqual(0);
  const clip = index < 0 ? anim.idle! : anim.idles[index]!;
  const slot = standingIn(anim, state.seed, index) - FADE - 3;
  creaturePose(anim, state, slot + phase * (clip.frames - 1), rig.a);
  solve(rig, rig.a, rig.solved);
  const point = (bone: number, x: number, y: number, z: number) => pointAt(anim, bone, x, y, z);
  const socket = (name: string) => socketAt(anim, name);
  const jaw = rig.names.indexOf("jaw");
  return {
    bill: socket("mouth"), hand: socket("hand_l"), foot: socket("foot_l"),
    soles: ["hand_l", "hand_r", "foot_l", "foot_r"].map(socket),
    gape: 2 * Math.acos(Math.min(1, Math.abs(rig.a.rot[jaw * 4 + 3]!))),
    tail: point(rig.names.indexOf("tail_5"), 0, 0, -.96),
    ribs: point(rig.names.indexOf("chest"), 0, .50, .40),
  };
}

test("a parasaur crops low plants and browses above its standing reach", () => {
  const anim = of("core:parasaur");
  const reach = (clip: string, phase: number) => parasaurAtRest(anim, clip, phase);
  const stand = reach("idle_graze", 0);
  const crop = reach("idle_graze", .45);
  expect(crop.bill[1]!).toBeGreaterThan(0);
  expect(crop.bill[1]!).toBeLessThan(.35);
  expect(Math.abs(reach("idle_graze", .65).bill[0]! - crop.bill[0]!)).toBeGreaterThan(.15);
  const high = reach("idle_browse", .55);
  expect(high.bill[1]! - stand.bill[1]!).toBeGreaterThan(1);
  expect(high.hand[1]! - stand.hand[1]!).toBeGreaterThan(.6);
  for (const [before, after] of [[stand.hand, crop.hand], [stand.foot, crop.foot], [stand.foot, high.foot]] as const) {
    expect(Math.hypot(...before.map((v, i) => v - after[i]!))).toBeLessThan(.025);
  }
});

test("a resting parasaur breathes, listens, chews and flicks its tail", () => {
  const anim = of("core:parasaur");
  const at = (clip: string, phase: number) => parasaurAtRest(anim, clip, phase);
  const stand = at("idle", 0), breath = at("idle", .19);
  expect(breath.ribs[1]! - stand.ribs[1]!).toBeGreaterThan(.021);
  const listen = at("idle_listen", .38);
  expect(listen.bill[0]! - stand.bill[0]!).toBeGreaterThan(.6);
  expect(listen.bill[1]! - stand.bill[1]!).toBeGreaterThan(.5);
  const first = at("idle_chew", .17), closed = at("idle_chew", .28), second = at("idle_chew", .37);
  expect(Math.min(first.gape, second.gape) - closed.gape).toBeGreaterThan(.10);
  const flick = at("idle_tail_flick", .39), rebound = at("idle_tail_flick", .61);
  expect(rebound.tail[0]! - flick.tail[0]!).toBeGreaterThan(1.2);
  for (const pose of [breath, listen, first, second, flick, rebound]) {
    pose.soles.forEach((p, i) => {
      expect(Math.hypot(...p.map((v, axis) => v - stand.soles[i]![axis]!))).toBeLessThan(.005);
    });
  }
});

test("the parasaur's hind foot stays on its mark through walk and sprint", () => {
  const anim = of("core:parasaur"), rig = anim.rig, socket = rig.sockets.get("foot_l")!;
  for (const gait of [anim.walkGait!, anim.runGait!]) {
    const contact = gait.footfalls!.find(row => row.bone === socket.bone)!;
    function sole(phase: number) {
      sampleClip(gait.clip, phase * gait.clip.frames, rig.a);
      solve(rig, rig.a, rig.solved);
      const p = new Float64Array(3);
      boneToModel(rig.solved, socket.bone, socket.x, socket.y, socket.z, p);
      p[2]! += phase * gait.stride;
      return p;
    }
    const early = sole(contact.plant + .025), late = sole(contact.lift - .025);
    expect(early[1]!).toBeLessThan(.035);
    expect(Math.hypot(...early.map((v, i) => v - late[i]!))).toBeLessThan(.015);
  }
});

function around(p: Float64Array, yaw: number, radius = 0): number[] {
  const c = Math.cos(yaw), s = Math.sin(yaw), x = p[0]! - radius, z = p[2]!;
  return [radius + x * c + z * s, p[1]!, -x * s + z * c];
}

function distance(p: ArrayLike<number>, q: ArrayLike<number>): number {
  return Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!);
}

test("a parasaur leads its pivot with its gaze and steps around planted feet", () => {
  const rig = rigs.get("core:parasaur")!, base = of("core:parasaur");
  const anim = new CreatureAnim(rig, base.runAt, 0, null, true);
  const state = standing();
  function pivot(phase: number, side: number, strength = TURN_STEPS) {
    const yaw = side * Math.PI / 2 * phase * phase * (3 - 2 * phase);
    state.setTurn(side * strength);
    creaturePose(anim, state, 0, rig.a, null, 1, yaw);
    solve(rig, rig.a, rig.solved);
    const feet = ["hand_l", "hand_r", "foot_l", "foot_r"].map(name => around(socketAt(anim, name), yaw));
    return { feet, bill: socketAt(anim, "mouth")[0]! * side, tail: socketAt(anim, "tail_strike")[0]! * side };
  }
  for (const side of [-1, 1]) {
    const look = pivot(.18, side), whip = pivot(.44, side), settle = pivot(.80, side);
    expect(look.bill).toBeGreaterThan(.65);
    expect(look.bill).toBeGreaterThan(3 * pivot(.18, side, 1).bill);
    expect(whip.tail).toBeGreaterThan(.9);
    expect(settle.tail).toBeLessThan(-.23);
    const lifted = side > 0 ? 0 : 1;
    const grounded = 1 - lifted;
    const early = pivot(.06, side).feet[grounded]!;
    expect(distance(early, look.feet[grounded]!)).toBeLessThan(.009);
    expect(pivot(.12, side).feet[lifted]![1]! - early[1]!).toBeGreaterThan(.13);
  }
});

test("a turning parasaur keeps its outside foot on the circular walk and run", () => {
  const anim = of("core:parasaur"), rig = anim.rig;
  for (const [clip, gait, foot, begin, end] of [
    ["walk_turn", anim.walkGait!, "hand_r", -.145, .325],
    ["run_turn", anim.runGait!, "foot_r", .535, .82],
  ] as const) {
    const arc = rig.clips.get(clip)!;
    const radius = gait.speed / (110 * Math.PI / 180);
    function sole(phase: number) {
      sampleClip(arc, (phase % 1 + 1) % 1 * arc.frames, rig.a);
      solve(rig, rig.a, rig.solved);
      return around(socketAt(anim, foot), phase * gait.stride / radius, radius);
    }
    for (const phase of [(begin + end) / 2, end]) {
      const p = sole(phase);
      expect(p[1]!).toBeLessThan(.04);
      expect(distance(sole(begin), p)).toBeLessThan(.015);
    }
  }
});

test("the parasaur braces its feet and drives its tail through the rear arc", () => {
  const anim = of("core:parasaur"), rig = anim.rig;
  const clip = rig.clips.get("attack_tail")!;
  function attack(tick: number) {
    sampleClip(clip, tick, rig.a);
    solve(rig, rig.a, rig.solved);
    return { tail: socketAt(anim, "tail_strike"), foot: socketAt(anim, "foot_r"), hand: socketAt(anim, "hand_l") };
  }
  const start = attack(0), wind = attack(15), rear = attack(19.5), through = attack(25), end = attack(clip.frames - 1);
  expect(wind.tail[0]!).toBeLessThan(-1.6);
  expect(Math.abs(rear.tail[0]!)).toBeLessThan(.20);
  expect(rear.tail[1]!).toBeLessThan(1.55);
  expect(rear.tail[2]!).toBeLessThan(-3.5);
  expect(through.tail[0]!).toBeGreaterThan(2.1);
  expect(distance(end.tail, start.tail)).toBeLessThan(.005);
  for (const pose of [wind, rear, through]) {
    expect(distance(start.hand, pose.hand)).toBeLessThan(.005);
    expect(distance(start.foot, pose.foot)).toBeLessThan(.005);
  }
});

test("a species without a state's clip goes on with what it does, or falls as it dies when knocked out", () => {
  for (const a of [RAPTOR, STRIDER]) {
    const name = a.rig.id;
    expect([a.swim, a.fall, a.land, a.startled, a.flinch, a.torporIn, a.torporIdle, a.torporOut, a.torporEat, a.idles.length]).toEqual([null, null, null, null, null, null, null, null, null, 0]);
    const plain = standing();
    const tick = START + 30.5;
    const still = drawn(a, plain, tick);
    // Floating, falling, landing, startled and flinching are drawn as it stands.
    for (const set of [(s: AnimState) => (s.mode = MODE_SWIM), (s: AnimState) => (s.grounded = false), (s: AnimState) => ((s.cue = CUE_LAND), (s.cueStart = START & 255)), (s: AnimState) => ((s.cue = CUE_STARTLE), (s.cueStart = START & 255)), (s: AnimState) => ((s.layer = LAYER_FLINCH), (s.layerStart = START & 255))]) {
      const st = standing();
      set(st);
      expect([name, drawn(a, st, tick)]).toEqual([name, still]);
    }
    // Knocked out it falls as it dies and lies as its death leaves it, and it rises from that over a second.
    const out = standing();
    out.out = true;
    out.cue = CUE_TORPOR;
    out.cueStart = START & 255;
    expect([name, drawn(a, out, START + 20)]).toEqual([name, frame(a, a.death!, 20)]);
    out.cue = CUE_NONE;
    const lying = frame(a, a.death!, a.death!.frames - 1);
    expect([name, drawn(a, out, tick)]).toEqual([name, lying]);
    const up = standing();
    up.cue = CUE_TORPOR;
    up.cueStart = START & 255;
    const halfway = new Pose(a.rig.bones);
    const from = new Pose(a.rig.bones);
    sampleClip(a.death!, a.death!.frames - 1, from);
    creaturePose(a, standing(), START + 15, halfway);
    blendPose(halfway, from, halfway, 0.5);
    expect([name, drawn(a, up, START + 15)]).toEqual([name, [...halfway.rot, ...halfway.root]]);
    expect([name, drawn(a, up, START + 31)]).toEqual([name, drawn(a, standing(), START + 31)]);
  }
});

test("a flinch over a walk leaves the feet where the walk put them, and turns the body above them", () => {
  for (const a of [DODO, BIRD]) {
    const feet = a.rig.feet;
    let moved = 0;
    for (let tick = START; tick < START + a.flinch!.frames; tick += 0.5) {
      const walk = standing(7);
      walk.speed = 2;
      const plain = joints(a, walk, tick).slice();
      walk.layer = LAYER_FLINCH;
      walk.layerStart = START & 255;
      const struck = joints(a, walk, tick);
      for (const b of feet) for (let k = 0; k < 3; k++) expect([a.rig.id, tick, a.rig.names[b], struck[b * 3 + k]]).toEqual([a.rig.id, tick, a.rig.names[b], plain[b * 3 + k]!]);
      for (let b = 0; b < a.rig.bones; b++) moved = Math.max(moved, Math.hypot(struck[b * 3]! - plain[b * 3]!, struck[b * 3 + 1]! - plain[b * 3 + 1]!, struck[b * 3 + 2]! - plain[b * 3 + 2]!));
    }
    expect([a.rig.id, moved > 0.02]).toEqual([a.rig.id, true]);
  }
});

test("torpor's clips meet as the animators built them, and a whole knock-out, two meals and the waking never jump", () => {
  for (const a of [DODO, BIRD]) {
    const name = a.rig.id;
    const gap = (p: Clip, f: number, q: Clip, g: number): number => {
      const [one, two] = [new Pose(a.rig.bones), new Pose(a.rig.bones)];
      sampleClip(p, f, one);
      sampleClip(q, g, two);
      const [s1, s2] = [new Solved(a.rig.bones), new Solved(a.rig.bones)];
      solve(a.rig, one, s1);
      solve(a.rig, two, s2);
      let most = 0;
      for (let b = 0; b < a.rig.bones; b++) most = Math.max(most, Math.hypot(s1.pos[b * 3]! - s2.pos[b * 3]!, s1.pos[b * 3 + 1]! - s2.pos[b * 3 + 1]!, s1.pos[b * 3 + 2]! - s2.pos[b * 3 + 2]!));
      return most;
    };
    // Going down ends where lying begins, and getting up begins there: within half a millimetre.
    expect([name, gap(a.torporIn!, a.torporIn!.frames - 1, a.torporIdle!, 0) < 5e-4, gap(a.torporIdle!, 0, a.torporOut!, 0) < 5e-4]).toEqual([name, true, true]);
    // The fastest any joint of the clips in play moves in a tick.
    let fastest = 0;
    for (const clip of [a.idle!, a.walk!, a.torporIn!, a.torporIdle!, a.torporOut!]) for (let f = 1; f < clip.frames; f++) fastest = Math.max(fastest, gap(clip, f - 1, clip, f));
    // Out while walking at 400, its body stopping a few ticks after; fed at 520 and 760; awake at 1900. Every cue is cleared
    // 240 ticks after it began, as the server does.
    const st = standing(211);
    let worst = 0;
    let before: Float32Array | null = null;
    for (let tick = 380; tick < 2100; tick += 0.25) {
      const whole = Math.floor(tick);
      st.out = whole >= 400 && whole < 1900;
      st.speed = whole < 400 + FADE ? 1 : 0;
      const went = whole >= 1900 ? 1900 : 400;
      st.cue = whole >= 400 && whole < went + 240 ? CUE_TORPOR : CUE_NONE;
      st.cueStart = st.cue === CUE_NONE ? 0 : went & 255;
      const fed = whole >= 760 ? 760 : 520;
      st.layer = whole >= 520 && whole < fed + 240 ? LAYER_EAT : LAYER_NONE;
      st.layerStart = st.layer === LAYER_NONE ? 0 : fed & 255;
      const now = joints(a, st, tick).slice();
      if (before) for (let b = 0; b < a.rig.bones; b++) worst = Math.max(worst, Math.hypot(now[b * 3]! - before[b * 3]!, now[b * 3 + 1]! - before[b * 3 + 1]!, now[b * 3 + 2]! - before[b * 3 + 2]!));
      before = now;
      // On the frames the clips play alone, the pose is theirs.
      if (tick === 400 + 30) expect([name, drawn(a, st, tick)]).toEqual([name, frame(a, a.torporIn!, 30)]);
      if (tick === 1900 + 30) expect([name, drawn(a, st, tick)]).toEqual([name, frame(a, a.torporOut!, 30)]);
    }
    // No quarter tick moves a joint further than a quarter of the fastest tick of the clips, and a gulp's, allow.
    expect([name, worst < fastest * 0.25 + 0.004]).toEqual([name, true]);
  }
});

test("a peck is drawn from the tick it began, its bite landing on the frame its clip marks", () => {
  const kind = reg.index.get("core:dodo")!;
  const lands = reg.weapon[kind]!.strikeTick;
  const tip = DODO.rig.sockets.get("beak_tip")!;
  const ahead: number[] = [];
  const st = standing();
  st.setAction(ACT_SWING, HOLD_HANDS, START);
  for (let k = 0; k < DODO.attack!.frames - 1; k++) {
    const p = joints(DODO, st, START + k);
    // The beak's tip is the skull's joint carried by its socket's offset; how far ahead is enough to rank the frames.
    ahead.push(p[tip.bone * 3 + 2]! + tip.z);
  }
  expect([lands, reg.weapon[kind]!.swingTicks, DODO.attack!.frames]).toEqual([6, 15, 15]);
  expect(ahead.indexOf(Math.max(...ahead.slice(0, lands + 3)))).toBeGreaterThanOrEqual(lands - 1);
  expect(drawn(DODO, st, START + lands)).toEqual(frame(DODO, DODO.attack!, lands));
});

test("turning where it stands, it plays its turn on all but its planted legs, mirrored to its right, and does not walk on the spot", () => {
  for (const a of [DODO, BIRD]) {
    for (const side of [1, -1]) {
      const st = standing();
      const g = new Gait();
      // Its rate, 180 degrees a second, drawn at 60 frames a second: a quarter turn in a quarter second and a bit.
      let yaw = 0;
      for (let f = 0; f <= 14; f++) {
        yaw = (side * f * PI) / 60;
        advanceCreature(a, g, st, START + f / 2, 5, 5, yaw, 1);
      }
      expect([a.rig.id, side, g.speed < 0.01, Math.abs(g.spin) >= a.spinAt, g.turned]).toEqual([a.rig.id, side, true, true, yaw]);
      creaturePose(a, st, START + 7, a.rig.a, g);
      const clip = side > 0 ? a.turn! : a.turnRight!;
      // The frame at which the clip has turned its body as far, its body turning as a smooth step over the clip.
      const at = Math.abs(yaw) / (PI / 2);
      let best = Infinity;
      let frameAt = 0;
      // Its planted legs, and what carries them from its root, are left as it stands, for the planter (client/core/render/planted.ts).
      const legs = new Set(a.plantBones);
      for (let f = 0; f <= clip.frames - 1; f += 0.01) {
        const p = frame(a, clip, f);
        const kept = (k: number): boolean => (k < a.rig.a.rot.length ? legs.has(k >> 2) : legs.size > 0);
        const off = Math.max(...p.map((v, k) => kept(k) ? 0 : Math.abs(v - (k < a.rig.a.rot.length ? a.rig.a.rot[k]! : a.rig.a.root[k - a.rig.a.rot.length]!))));
        if (off < best) [best, frameAt] = [off, f];
      }
      const x = frameAt / (clip.frames - 1);
      expect([a.rig.id, side, best < 1e-3, Math.abs(x * x * (3 - 2 * x) - at) < 0.01]).toEqual([a.rig.id, side, true, true]);
      const turned = a.rig.a.rot.slice();
      creaturePose(a, st, START + 7, a.rig.a, null);
      for (const bone of legs) for (let k = 0; k < 4; k++) expect(turned[bone * 4 + k]!).toBeCloseTo(a.rig.a.rot[bone * 4 + k]!, 5);
    }
  }
});

test("knocked out, a dodo is hit where it lies: a ray at its head as drawn lying hits its head, and one where its head stood does not", () => {
  const out = standing();
  out.out = true;
  const lying = joints(DODO, out, START + 40).slice();
  const up = joints(DODO, standing(), START + 40).slice();
  const skull = DODO.rig.names.indexOf("skull");
  const ray = (p: Float32Array): number => rayCreature(DODO, out, START + 40, 0, 0, 0, 0, p[skull * 3]! - 5, p[skull * 3 + 1]! + 0.03, p[skull * 3 + 2]! + 0.03, 1, 0, 0, 10);
  expect([ray(lying), ray(up) === ZONE_HEAD]).toEqual([ZONE_HEAD, false]);
});

/** The Rex with its wield, as the game makes it. */
const REX = fromArt(() => speciesAnim(reg, reg.index.get("core:rex")!, rigs.get("core:rex")!));

/** The most any bone's turn differs between two poses, leaving out `but`. */
function apart(p: readonly number[], q: readonly number[], but: ReadonlySet<number> = new Set()): number {
  let most = 0;
  for (let k = 0; k < p.length; k++) if (!but.has(k >> 2)) most = Math.max(most, Math.abs(p[k]! - q[k]!));
  return most;
}

test("a Rex holding a sword plays none of its idles", () => {
  const a = REX, seed = 7, jaw = a.rig.names.indexOf("jaw");
  // Shut on the grip is the idle's jaw with the hold clip's turn added: 14 degrees open, not the hold's turn from rest.
  const grip = new Float32Array(4);
  quatMul(grip, 0, a.idle!.rot, jaw * 4, a.wieldHold!.rot, jaw * 4);
  const shut = [...grip], jawOf = (p: readonly number[]) => p.slice(jaw * 4, jaw * 4 + 4);
  const open = 2 * Math.acos(Math.min(1, Math.abs(shut.reduce((sum, v, k) => sum + v * a.idle!.rot[jaw * 4 + k]!, 0))));
  expect((open * 180) / Math.PI).toBeCloseTo(14, 0);
  const plain = standing(seed), held = standing(seed);
  held.action = HOLD_WIELD << 3;
  expect(a.idles.map((c) => c.id.slice(c.id.indexOf("/") + 1))).toContain("call");
  for (let which = 0; which < a.idles.length; which++) {
    // A turn of its idle in which it would look about or call: with the sword it stands in its idle, its jaw shut on the grip.
    const at = standingIn(a, seed, which), idle = frame(a, a.idle!, at + seed);
    expect([which, apart(drawn(a, plain, at), idle) > 0.01]).toEqual([which, true]);
    expect([which, apart(drawn(a, held, at), idle, new Set([jaw]))]).toEqual([which, 0]);
    expect(jawOf(drawn(a, held, at))).toEqual(shut);
    // Dragging one in its mouth it stands in its idle too. Its jaw is closed where its head is turned (dragAside).
    creaturePose(a, plain, at, a.rig.a, null, 1, 0, true);
    expect([which, apart([...a.rig.a.rot, ...a.rig.a.root], idle)]).toEqual([which, 0]);
  }
  // It makes no roar, and a flinch does not open its jaw.
  const at = standingIn(a, seed, -1), idle = frame(a, a.idle!, at + seed);
  for (const st of [plain, held]) {
    st.cue = CUE_ROAR;
    st.cueStart = (at - 12) & 255;
  }
  expect(apart(drawn(a, plain, at), idle)).toBeGreaterThan(0.01);
  expect(apart(drawn(a, held, at), idle, new Set([jaw]))).toBe(0);
  plain.cue = held.cue = CUE_NONE;
  for (const st of [plain, held]) {
    st.layer = LAYER_FLINCH;
    st.layerStart = (at - 3) & 255;
  }
  expect(apart(jawOf(drawn(a, plain, at)), jawOf(idle))).toBeGreaterThan(0.001);
  expect(jawOf(drawn(a, held, at))).toEqual(shut);
});

test("a Rex turning on the spot with a sword holds its head still, with no jump", () => {
  const a = REX, seed = 7, at = standingIn(a, seed, -1), held = standing(seed);
  held.action = HOLD_WIELD << 3;
  const g = new Gait(), neck = new Set(a.neck), jaw = a.rig.names.indexOf("jaw");
  g.spin = a.spinAt;
  const turnedBy = (quarters: number, tick = at): number[] => {
    g.turned = (quarters * PI) / 2;
    creaturePose(a, held, tick, a.rig.a, g);
    return [...a.rig.a.rot, ...a.rig.a.root];
  };
  // Its neck and head are where its idle has them, to either side, while its body turns.
  const idle = frame(a, a.idle!, at + seed);
  for (const quarters of [0.3, -0.3, 0.7, -0.7]) {
    const p = turnedBy(quarters);
    for (const b of neck) if (b !== jaw) expect([quarters, b, apart(p.slice(b * 4, b * 4 + 4), idle.slice(b * 4, b * 4 + 4))]).toEqual([quarters, b, 0]);
    expect([quarters, apart(p, idle) > 0.01]).toEqual([quarters, true]);
  }
  // Across the end of one turn of the clip and the start of the next, a frame's worth of turning moves it no more than a frame's worth before.
  const step = 0.009;
  for (const side of [1, -1]) {
    const before = apart(turnedBy(side * (0.95 - step)), turnedBy(side * 0.95));
    const across = apart(turnedBy(side * (1 - step / 2)), turnedBy(side * (1 + step / 2)));
    expect([side, across < Math.max(2 * before, 0.002)]).toEqual([side, true]);
  }
});

test("a Rex's sword attack goes out into its idle over its last ticks", () => {
  const a = REX, seed = 7, at = standingIn(a, seed, -1), held = standing(seed), jaw = new Set([a.rig.names.indexOf("jaw")]);
  for (const [act, attack] of [[ACT_SWING, a.wield!.primary!], [ACT_RELOAD, a.wield!.secondary!]] as const) {
    held.action = (HOLD_WIELD << 3) | act;
    held.actionStart = at & 255;
    const clip = a.rig.clips.get(attack.clip)!, end = at + attack.ticks;
    // Before its last ticks it is its clip. Then it nears the idle, and at its last moment it is the idle.
    expect([attack.clip, apart(drawn(a, held, end - FADE - 1), frame(a, clip, attack.ticks - FADE - 1), jaw)]).toEqual([attack.clip, 0]);
    const off = [FADE / 2, 0.01].map((left) => apart(drawn(a, held, end - left), frame(a, a.idle!, end - left + seed), jaw));
    const whole = apart(frame(a, clip, attack.ticks - FADE / 2), frame(a, a.idle!, end - FADE / 2 + seed), jaw);
    expect([attack.clip, whole > 0.02, off[0]! < whole * 0.7, off[1]! < 0.001]).toEqual([attack.clip, true, true, true]);
  }
});
