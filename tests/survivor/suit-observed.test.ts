import { expect, test } from "bun:test";
import { AnimState, CUE_JET, HumanAnim, humanPose } from "../../shared/anim/pose.ts";
import { Pose } from "../../shared/anim/clip.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { B_HAND_L, B_HAND_R, B_HEAD, B_HIPS, B_SPINE, HUMAN, HUMAN_BONES } from "../../shared/anim/human.ts";
import { BTN_JUMP, BTN_MELEE, BTN_SPRINT, JET_BOOST, JET_FIST, JET_FULL_SUIT, JET_LIFT } from "../../shared/sim/character.ts";
import { ACT_NONE, ACT_SWING, HOLD_HANDS, HOLD_PICK, HOLD_TOOL } from "../../shared/sim/weapon.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { Harness } from "../fixtures/net.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { coreAnim } from "../fixtures/pack.ts";
import { ownArms } from "../../client/core/render/own-arms.ts";

function fitted() {
  const h = new Harness({}, 1, 60, { dev: true });
  const wearer = h.join("pilot", { latencyMs: 50 });
  h.run(500);
  h.say(wearer, "enablecheats");
  h.say(wearer, "armor meridian");
  h.say(wearer, "tp 245 255");
  h.run(400);
  const watcher = h.join("spotter");
  h.run(400);
  const e = h.ent(wearer), remote = new RemoteSample(), st = new AnimState();
  // The pilot as the spotter's snapshot has it, decoded from its words alone.
  const seen = (): AnimState => {
    watcher.sampleRemote(remote);
    const k = remote.id.subarray(0, remote.count).indexOf(e);
    expect(k).toBeGreaterThanOrEqual(0);
    st.unpack(remote.anim[k]!, remote.cue[k]!);
    return st;
  };
  const cue = (): number => {
    watcher.sampleRemote(remote);
    return remote.cue[remote.id.subarray(0, remote.count).indexOf(e)]!;
  };
  return { h, wearer, input: h.pilots[0]!, seen, cue };
}

test("a coast and a wind-up pack into the anim word and decode with no thrust", () => {
  const pilot = new AnimState(), spotter = new AnimState();
  pilot.grounded = false;
  pilot.setMotion(0, 15, 0, 0.2);
  pilot.setJet(0, JET_FULL_SUIT);
  pilot.setGlide(false, 0);
  pilot.setCoast(true);
  pilot.setAction(ACT_NONE, HOLD_HANDS, 0);
  pilot.setWind(6, 100);
  spotter.unpack(pilot.pack(), pilot.packCue());
  expect([spotter.coast, spotter.jet, spotter.glide, spotter.grounded, spotter.wind]).toEqual([true, false, false, false, true]);
  expect(spotter.action & 7).toBe(ACT_NONE);
  expect((100 - spotter.actionStart) & 255).toBe(5);
  expect(pilot.packCue() & CUE_JET).toBe(CUE_JET);
  // Thrust or a glider take the coast's place; a pick's blow with a tool is still a pick's blow.
  pilot.setJet(JET_LIFT, JET_FULL_SUIT);
  pilot.setCoast(true);
  expect(pilot.coast).toBe(false);
  pilot.setAction(ACT_SWING, HOLD_TOOL | HOLD_PICK, 9);
  pilot.setWind(6, 100);
  spotter.unpack(pilot.pack(), pilot.packCue());
  expect([spotter.pick, spotter.wind, spotter.action & 7, spotter.actionStart]).toEqual([true, false, ACT_SWING, 9]);
});

test("a spotter sees the boost, then a coast with no plume, then a wind-up", () => {
  const { h, input, seen, cue } = fitted();
  input.buttons = BTN_JUMP;
  h.run(1000);
  input.buttons = BTN_JUMP | BTN_SPRINT;
  h.run(300);
  input.buttons = BTN_SPRINT;
  h.run(1200);
  let st = seen();
  expect([st.jet, st.jetMode, st.coast, st.bootJets]).toEqual([true, JET_BOOST, false, true]);
  input.buttons = 0;
  h.run(300);
  st = seen();
  expect([st.coast, st.jet, st.glide, st.grounded, st.bootJets]).toEqual([true, false, false, false, false]);
  expect(cue() & CUE_JET).toBe(CUE_JET);
  input.buttons = BTN_JUMP | BTN_MELEE;
  h.run(400);
  st = seen();
  expect([st.wind, st.jet, st.coast]).toEqual([true, true, false]);
  input.buttons = BTN_JUMP;
  h.run(300);
  expect(seen().wind).toBe(false);
});

function solved(anim: HumanAnim, st: AnimState, tick: number): Solved {
  const pose = new Pose(HUMAN_BONES), out = new Solved(HUMAN_BONES);
  humanPose(anim, st, tick, pose);
  solve(HUMAN, pose, out);
  return out;
}
const at = (s: Solved, bone: number, k: number): number => s.pos[bone * 3 + k]!;
/** The drawn body's lean from upright, from `low` to `high`, in radians. */
const leanOf = (s: Solved, low = B_HIPS, high = B_HEAD): number =>
  Math.atan2(Math.hypot(at(s, high, 0) - at(s, low, 0), at(s, high, 2) - at(s, low, 2)), at(s, high, 1) - at(s, low, 1));

artTest("a boost reaches its hands along the aim and leans no further than the old dash", () => {
  const anim = coreAnim(), st = new AnimState();
  st.grounded = false;
  const handY: number[] = [];
  // The old dash leaned as a punch still does.
  st.setMotion(0, 22, 0, 0);
  st.setJet(JET_FIST, JET_FULL_SUIT);
  st.setAction(ACT_NONE, HOLD_HANDS, 0);
  const dash = leanOf(solved(anim, st, 40), B_HIPS, B_SPINE);
  for (const pitch of [-0.8, 0, 0.8]) {
    st.setMotion(0, 22, 0, pitch);
    st.setJet(JET_BOOST, JET_FULL_SUIT);
    st.setAction(ACT_NONE, HOLD_HANDS, 0);
    const s = solved(anim, st, 40);
    for (const hand of [B_HAND_L, B_HAND_R]) expect(at(s, hand, 2) - at(s, B_HEAD, 2)).toBeGreaterThan(0);
    // The hips, which the look does not bend; a dive's sway may add a little.
    expect(leanOf(s, B_HIPS, B_SPINE)).toBeLessThanOrEqual(dash + 0.05);
    handY.push(at(s, B_HAND_L, 1) - at(s, B_HEAD, 1));
  }
  expect(handY[0]!).toBeLessThan(handY[1]!);
  expect(handY[1]!).toBeLessThan(handY[2]!);
});

artTest("a coast sweeps the hands behind the hips and lies along its way", () => {
  const anim = coreAnim(), st = new AnimState();
  st.grounded = false;
  st.setMotion(0, 15, 0, 0);
  st.setJet(0, JET_FULL_SUIT);
  st.setCoast(true);
  st.setAction(ACT_NONE, HOLD_HANDS, 0);
  let s = solved(anim, st, 40);
  for (const hand of [B_HAND_L, B_HAND_R]) expect(at(s, hand, 2)).toBeLessThan(at(s, B_HIPS, 2) + 0.1);
  expect(leanOf(s)).toBeGreaterThan(0.5);
  // Coasting to its left, it is drawn facing that way.
  st.setMotion(15, 0, 0, 0);
  s = solved(anim, st, 40);
  expect(at(s, B_HEAD, 0) - at(s, B_HIPS, 0)).toBeGreaterThan(0.3);
});

artTest("a wind-up draws the right fist back further the longer it is held", () => {
  const anim = coreAnim(), st = new AnimState();
  st.grounded = false;
  st.setMotion(0, 2, 0, 0);
  st.setJet(JET_LIFT, JET_FULL_SUIT);
  st.setAction(ACT_NONE, HOLD_HANDS, 0);
  st.setWind(1, 40);
  const early = at(solved(anim, st, 40), B_HAND_R, 2);
  st.setWind(16, 40);
  const full = solved(anim, st, 40);
  expect(at(full, B_HAND_R, 2)).toBeLessThan(early);
  expect(at(full, B_HAND_L, 2)).toBeGreaterThan(at(full, B_HAND_R, 2) + 0.3);
});

artTest("from its own eye a wind-up raises both fists and draws the right one back", () => {
  const anim = coreAnim(), st = new AnimState(), pose = new Pose(HUMAN_BONES), s = new Solved(HUMAN_BONES);
  st.grounded = false;
  st.setMotion(0, 2, 0, 0);
  st.setJet(JET_LIFT, JET_FULL_SUIT);
  st.setAction(ACT_NONE, HOLD_HANDS, 0);
  const right = (charge: number): number => {
    st.setWind(charge, 40);
    humanPose(anim, st, 40, pose, null, true);
    expect(ownArms(pose, st, 40, 1.62, 0.05, 0, 0, 0)).toBe(true);
    solve(HUMAN, pose, s);
    return at(s, B_HAND_R, 2);
  };
  expect(right(16)).toBeLessThan(right(1) - 0.05);
  // Nothing winds once it has left: the body's own lunge is drawn.
  st.setJet(JET_FIST, JET_FULL_SUIT);
  st.setAction(ACT_SWING, HOLD_HANDS, 40);
  humanPose(anim, st, 41, pose, null, true);
  expect(ownArms(pose, st, 41, 1.62, 0.05, 0, 0, 0)).toBe(false);
});
