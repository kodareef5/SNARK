import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { sampleClip } from "../../shared/anim/clip.ts";
import { advanceCreature, creaturePose, speciesAnim } from "../../shared/anim/creature.ts";
import { Gait } from "../../shared/anim/gait.ts";
import { AnimState, blendPitch, CUE_TORPOR, PITCH_STEPS, TURN_STEPS } from "../../shared/anim/pose.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { Body, BTN_JUMP, BTN_ROLL, MODE_SWIM, stepBody } from "../../shared/sim/character.ts";
import { F_GROUNDED } from "../../shared/sim/entities.ts";
import { ACT_SWING } from "../../shared/sim/weapon.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";
import { CREATURE_ASSETS } from "../fixtures/assets.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";
import { coreRegistry, flatWorld } from "../fixtures/world.ts";

const species = "core:great_white_shark";
const pack = fromArt(() => parsePack(readFileSync(CREATURE_ASSETS.find(a => a.id === species)!.file)));
const shark = fromArt(() => {
  const reg = coreRegistry();
  return speciesAnim(reg, reg.index.get(species)!, buildRig(pack.header.rigs[0]!, pack.clips)!);
});

function sample(name: string, frame: number): void {
  const rig = shark.rig;
  sampleClip(rig.clips.get(name)!, frame, rig.a);
  solve(rig, rig.a, rig.solved);
}

function point(bone: string, x: number, y: number, z: number): number[] {
  const p = [0, 0, 0];
  boneToModel(shark.rig.solved, shark.rig.names.indexOf(bone), x, y, z, p);
  return p;
}

const snout = () => point("skull", 0, .075, .763);
const tail = () => point("caudal_upper", 0, .692, -.564);

function swimming(): AnimState {
  const state = new AnimState();
  state.mode = MODE_SWIM;
  state.grounded = false;
  return state;
}

function draw(state: AnimState, gait: Gait, tick = 0): void {
  creaturePose(shark, state, tick, shark.rig.a, gait);
  solve(shark.rig, shark.rig.a, shark.rig.solved);
}

test("the caudal stroke grows and speeds up while the snout holds its line", () => {
  function excursion(name: string) {
    const frames = shark.rig.clips.get(name)!.frames;
    const caudal: number[] = [], head: number[] = [];
    for (let i = 0; i < 8; i++) {
      sample(name, i * frames / 8);
      caudal.push(tail()[0]!);
      head.push(snout()[0]!);
    }
    return { tail: Math.max(...caudal) - Math.min(...caudal), head: Math.max(...head) - Math.min(...head) };
  }
  const glide = excursion("swim_idle"), cruise = excursion("swim"), sprint = excursion("swim_sprint");
  expect(glide.tail).toBeGreaterThan(.35);
  expect(cruise.tail).toBeGreaterThan(2 * glide.tail);
  expect(sprint.tail).toBeGreaterThan(1.25 * cruise.tail);
  expect(cruise.head).toBeGreaterThan(.025);
  expect(sprint.head).toBeLessThan(.09);
  const [slow, fast] = shark.swimGaits;
  expect(slow!.speed).toBeCloseTo(3.2, 4);
  expect(fast!.speed).toBeCloseTo(4.8, 4);
  expect(fast!.clip.frames).toBeLessThan(.7 * slow!.clip.frames);
  // The rear trunk has crossed the midline while the lobe is still completing its stroke.
  sample("swim", 5);
  expect(point("tail_2", 0, 0, 0)[0]).toBeLessThan(-.06);
  expect(tail()[0]).toBeGreaterThan(.27);
});

test("both game turns bank the pectorals and preserve the sprint stroke", () => {
  const state = swimming(), gait = new Gait();
  gait.speed = 4.8;
  state.speed = 8;
  function bank(sign: number) {
    state.setTurn(sign * TURN_STEPS);
    let bank = 0, nose = 0;
    const sweep: number[] = [];
    for (const phase of [0, .25, .5, .75]) {
      gait.phase = phase;
      draw(state, gait);
      const port = point("pectoral_l", .946, -.948, -.345);
      const starboard = point("pectoral_r", -.946, -.948, -.345);
      bank += (port[1]! - starboard[1]!) / 4;
      nose += snout()[0]! / 4;
      sweep.push(tail()[0]!);
    }
    return { bank, nose, sweep: Math.max(...sweep) - Math.min(...sweep) };
  }
  const left = bank(1), right = bank(-1);
  expect(left.nose).toBeGreaterThan(.45);
  expect(right.nose).toBeCloseTo(-left.nose, 2);
  expect(left.bank).toBeLessThan(-.85);
  expect(right.bank).toBeCloseTo(-left.bank, 2);
  expect(left.sweep).toBeGreaterThan(1.2);
  expect(right.sweep).toBeCloseTo(left.sweep, 2);
});

test("the surge tucks the fins before the last stroke opens them for the glide", () => {
  const surge = shark.swimGaits.find(g => g.clip.id.endsWith("/swim_surge"))!;
  expect(surge.speed).toBeCloseTo(9);
  expect(surge.clip.loop).toBe(true);
  const fin = () => point("pectoral_l", .946, -.948, -.345)[2]!;
  sample("swim_surge", 4);
  const tucked = fin();
  sample("jump", 8);
  expect(snout()[1]).toBeGreaterThan(1.25);
  expect(fin()).toBeGreaterThan(tucked + .15);
  sample("fall", 0);
  expect(fin()).toBeGreaterThan(tucked + .32);
  const left = tail()[0]!;
  sample("fall", 30);
  expect(left - tail()[0]!).toBeGreaterThan(.15);
  expect(fin()).toBeGreaterThan(tucked + .32);
});

test("water entry takes two strokes and the beached shark folds its low fins", () => {
  const stroke = (frame: number) => { sample("land_swim", frame); return tail()[0]!; };
  expect(stroke(12) - stroke(4)).toBeGreaterThan(1);
  expect(stroke(28) - stroke(20)).toBeGreaterThan(.65);
  for (const [name, frame] of [["land", 8], ["idle", 0]] as const) {
    sample(name, frame);
    for (const [side, sign] of [["l", 1], ["r", -1]] as const) {
      const fin = point("pectoral_" + side, sign * .946, -.948, -.345);
      expect(fin[1]).toBeGreaterThan(.86);
      expect(fin[2]).toBeLessThan(0);
    }
    expect(point("caudal_lower", 0, -.504, -.379)[1]).toBeGreaterThan(.86);
  }
});

test("starting and releasing surge on a vertical swim keeps the nose in place", () => {
  const w = flatWorld(), p = w.reg.tamedMove[w.kind(species)]!;
  w.hf.seaLevel = 30;
  const b = Object.assign(new Body(), { mode: MODE_SWIM, x: 40, y: 8, z: 40, grounded: false, stamina: 280000, staminaMax: 280 });
  const step = (buttons: number) => stepBody(w, b, 0, 0, 0, 16384, buttons, p, TICK_DT);
  const packed = () => {
    const st = swimming();
    st.setMotion(b.vx, b.vz, 0, Math.PI / 2, b.vy, true, b.tilt);
    return st.pack();
  };
  const tip = (from: number, to: number, k: number, tick: number) => {
    const st = new AnimState(), word = k < .5 ? from : to;
    st.unpack(word); st.pitch = blendPitch(from, to, k, word);
    creaturePose(shark, st, tick, shark.rig.a); solve(shark.rig, shark.rig.a, shark.rig.solved);
    const front = snout(), back = tail();
    return { xyz: front, angle: Math.atan2(front[1]! - back[1]!, Math.hypot(front[0]! - back[0]!, front[2]! - back[2]!)) * 180 / Math.PI };
  };
  for (let t = 0; t < 30; t++) step(BTN_JUMP);
  const swim = packed(); step(BTN_ROLL); const surge = packed(); step(0); const coast = packed();
  for (const [from, to, tick] of [[swim, surge, 30], [surge, coast, 31]] as const) {
    const start = tip(from, to, 0, tick);
    for (const t of [.25, .5, .75, 1]) {
      const end = tip(from, to, t, tick + t);
      expect(Math.hypot(...end.xyz.map((n, i) => n - start.xyz[i]!))).toBeLessThan(.25);
      expect(Math.abs(end.angle - start.angle)).toBeLessThan(7);
    }
  }
});

test("depth trim follows the water state and eases through a reversal", () => {
  const state = swimming(), gait = new Gait();
  state.speed = 5;
  state.pitch = -PITCH_STEPS;
  advanceCreature(shark, gait, state, 0, 0, 0, 0, 1);
  draw(state, gait);
  const low = snout()[1]!;
  state.pitch = PITCH_STEPS;
  advanceCreature(shark, gait, state, 1, 0, .10, 0, 1);
  draw(state, gait, 1);
  expect(snout()[1]).toBeGreaterThan(low);
  expect(snout()[1]).toBeLessThan(.65);
  for (let i = 2; i <= 24; i++) advanceCreature(shark, gait, state, i, 0, .10, 0, 1);
  draw(state, gait, 24);
  expect(snout()[1]).toBeGreaterThan(2.4);
  expect(gait.speed).toBeCloseTo(3);
  expect(gait.phase).toBeGreaterThan(.45);
});

test("the native bite socket reaches the teeth as they close on the strike tick", () => {
  const rig = shark.rig, socket = rig.sockets.get("bite")!;
  function mouth(frame: number) {
    sample("attack", frame);
    const upper = point("skull", 0, -.143, .395), lower = point("jaw", 0, -.026, .464);
    const bite = point(rig.names[socket.bone]!, socket.x, socket.y, socket.z);
    return { gap: Math.hypot(...lower.map((x, i) => x - upper[i]!)), bite, lower };
  }
  const rest = mouth(0), open = mouth(10), contact = mouth(15), finish = mouth(36);
  expect(rest.gap).toBeLessThan(.045);
  expect(open.gap).toBeGreaterThan(.25);
  expect(contact.gap).toBeLessThan(.085);
  expect(contact.bite[2]! - rest.bite[2]!).toBeGreaterThan(.34);
  expect(Math.hypot(...contact.bite.map((x, i) => x - contact.lower[i]!))).toBeLessThan(.045);
  expect(finish.gap).toBeCloseTo(rest.gap, 3);
  const state = swimming();
  state.action = ACT_SWING;
  state.actionStart = 100;
  creaturePose(shark, state, 115, rig.a);
  solve(rig, rig.a, rig.solved);
  const live = point(rig.names[socket.bone]!, socket.x, socket.y, socket.z);
  live.forEach((x, i) => expect(x).toBeCloseTo(contact.bite[i]!, 3));
  state.pitch = PITCH_STEPS;
  creaturePose(shark, state, 115, rig.a);
  solve(rig, rig.a, rig.solved);
  expect(point(rig.names[socket.bone]!, socket.x, socket.y, socket.z)[1]).toBeGreaterThan(live[1]! + .9);
});

test("water death releases a rolled body and torpor wakes from its floating pose", () => {
  const left = () => point("pectoral_l", .946, -.948, -.345)[1]!;
  const right = () => point("pectoral_r", -.946, -.948, -.345)[1]!;
  // Rolled onto its right side: the left fin's root stands over the right's and the dorsal fin leans out.
  const roots = () => point("pectoral_l", 0, 0, 0)[1]! - point("pectoral_r", 0, 0, 0)[1]!;
  const dorsal = () => point("dorsal", 0, .425, -.18)[0]!;
  sample("death", shark.rig.ragdoll!.limp);
  expect([roots() > .8, dorsal() < -.6]).toEqual([true, true]);
  // The fin it rolls onto is folded back along the flank, over the body's place: left to point down it would go
  // limp 0.7 m inside what the body lands on.
  expect(right()).toBeGreaterThan(.5);
  expect(left() - right()).toBeGreaterThan(.8);
  sample("death", 74);
  expect([roots() > .85, dorsal() < -.7, right() > .5]).toEqual([true, true, true]);
  sample("torpor_in", 58);
  const sleeping = [...snout(), ...tail()];
  for (const name of ["torpor_idle", "torpor_out_swim"]) {
    sample(name, 0);
    [...snout(), ...tail()].forEach((x, i) => expect(x).toBeCloseTo(sleeping[i]!, 2));
  }
  const waking = swimming();
  waking.cue = CUE_TORPOR;
  waking.cueStart = 90;
  draw(waking, new Gait(), 90);
  [...snout(), ...tail()].forEach((x, i) => expect(x).toBeCloseTo(sleeping[i]!, 2));
  sample("torpor_out_swim", 68);
  expect(Math.abs(left() - right())).toBeLessThan(.05);
  expect(snout()[1]).toBeGreaterThan(1.15);
});

test("a mortally hit swimmer carries its momentum to the bed and can be harvested", () => {
  const h = new Harness({}, 1, 60, {
    dev: true, map: writeMap(flatMap(2, { seaLevel: 8 })), clips: pack.clips, rigs: pack.header.rigs,
  });
  try {
    const diver = h.join("diver");
    h.run(350);
    const actor = h.host.records.byPid.get(h.client(diver)!.pid)!;
    const ents = h.world.ents, e = h.host.spawnCreature(species, 68, 70, 1);
    const living = h.host.records.byPid.get(ents.pid[e]!)!;
    const x = 68, y = 2.125, z = 70;
    ents.setPosition(e, x, y, z);
    ents.flags[e] = ents.flags[e]! & ~F_GROUNDED;
    ents.mode[e] = MODE_SWIM;
    ents.vz[e] = 2.4;
    h.host.survival.hurt(living, 1e6, actor.pid);
    const corpse = [...h.host.corpses.bodies.values()].at(-1)!;
    expect(corpse.drop!.vz).toBeCloseTo(2.4);
    expect([corpse.x, corpse.y, corpse.z]).toEqual([x, y, z]);
    let largestStep = 0;
    for (let i = 0; i < 210 && corpse.drop; i++) {
      const before = [corpse.x, corpse.y, corpse.z];
      h.server.tick();
      largestStep = Math.max(largestStep, Math.hypot(corpse.x - before[0]!, corpse.y - before[1]!, corpse.z - before[2]!));
      if (i === 29) {
        expect(corpse.y).toBeLessThan(y - .30);
        expect(corpse.y).toBeGreaterThan(y - .75);
        expect(corpse.z).toBeGreaterThan(z + .07);
      }
    }
    expect(largestStep).toBeLessThan(.12);
    expect(corpse.drop).toBeNull();
    expect(corpse.y).toBeCloseTo(h.world.hf.heightAt(corpse.x, corpse.z), 1);
    const doll = corpse.fall!.ragdoll, solved = corpse.pose!, rig = shark.rig;
    sample("death", rig.ragdoll!.limp);
    h.server.tick();
    doll.pose(solved);
    for (let i = 0; i < solved.pos.length; i += 3) {
      const jump = Math.hypot(...[0, 1, 2].map(c => solved.pos[i + c]! - rig.solved.pos[i + c]!));
      expect(jump).toBeLessThan(.16);
    }
    for (let i = 1; i < 55; i++) h.server.tick();
    doll.pose(solved);
    expect(solved.pos.every(Number.isFinite) && solved.rot.every(Number.isFinite)).toBe(true);
    for (const [a, b] of [["chest", "skull"], ["tail_2", "tail_3"], ["caudal", "caudal_upper"]]) {
      const ia = rig.names.indexOf(a!) * 3, ib = rig.names.indexOf(b!) * 3;
      const distance = (joints: Float32Array | Float64Array) =>
        Math.hypot(...[0, 1, 2].map(c => joints[ia + c]! - joints[ib + c]!));
      expect(Math.abs(distance(solved.pos) - distance(rig.rest))).toBeLessThan(.09);
    }
    const target = h.host.corpses.middle(corpse);
    const hit = h.host.corpses.cast(target.x, target.y + 2, target.z, 0, -1, 0, 3);
    expect(hit).toBe(corpse.e);
    expect(h.host.corpses.struck(actor, hit, 48, 0)).toBe(true);
    const bag = h.host.items.inv(actor);
    expect(bag.total(h.reg.index.get("core:hide")!) + bag.total(h.reg.index.get("core:meat")!)).toBeGreaterThan(0);
  } finally { h.host.shutdown(); }
});
