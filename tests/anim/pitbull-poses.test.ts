import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { bounds, coatPatches } from "../../tools/pitbull/coat.ts";
import { Assets } from "../../client/core/assets/assets.ts";
import { Characters } from "../../client/core/render/characters.ts";
import { FramePacket, InstanceWriter } from "../../client/core/render/packet.ts";
import { CreatureAnim, creatureFootfallDomain, creaturePose, FADE, FOOTFALL_NONE, rayCreature, trickTravel } from "../../shared/anim/creature.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { AnimState, LAYER_EAT, bodySeed } from "../../shared/anim/pose.ts";
import { boneToModel, solve, zoneHit } from "../../shared/anim/skeleton.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { STRIDER, STRIDER_RIG, striderClips } from "../fixtures/strider.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { CUE_DOG_SIT, DOG_TRICK_ACT, DOG_TRICK_CLIPS, DOG_TRICK_MIRROR, PITBULL_BODY, PITBULL_PUP } from "../../shared/pitbull.ts";
import { youngScale } from "../../shared/sim/breeding.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { readPacks } from "../../tools/art/source.ts";
import { splitPack } from "../../tools/pack/split.ts";
import { buildPack } from "../../tools/pack/write.ts";
import { flatMap } from "../fixtures/map.ts";
import { Harness } from "../fixtures/net.ts";
import { coreRegistry } from "../fixtures/world.ts";

const forms = ["pitbull", "pitbull_pup"].map(name =>
  readPacks(fileURLToPath(new URL("../../assets/source/core/creatures/" + name, import.meta.url))));
const bytes = buildPack(forms.flatMap(f => f.meshes), defaultPalette(), forms.flatMap(f => f.clips), forms.flatMap(f => f.rigs));
const pack = parsePack(bytes);
const reg = coreRegistry(), kind = reg.index.get(PITBULL_BODY)!;
const render = new Characters(reg, pack, new Assets(reg, pack));

test("puppies and adults draw their own mesh on the matching rig, even at low detail", () => {
  const puppy = youngScale(reg.birthScale[kind]!, 100, 100, 49), adolescent = youngScale(reg.birthScale[kind]!, 100, 100, 50);
  const state = new AnimState();
  state.grounded = true;
  for (const rigid of [false, true]) {
    for (const [size, expected] of [[puppy, PITBULL_PUP], [adolescent, PITBULL_BODY]] as const) {
      expect(render.creature(kind, size)!.rig.id).toBe(expected);
      const packet = new FramePacket(), meshes: string[] = [];
      render.begin();
      expect(render.add(packet, kind, 0, 0, 6, 0, state, 20, null, 0, new Uint8Array(6), 0, null, 0, 7, false, false, size, rigid)).toBe(true);
      render.flush(packet, new InstanceWriter(packet.transient), false, mesh => meshes.push(pack.header.meshes[mesh]!.id));
      expect(meshes).toEqual([expected]);
    }
  }
});

test("both ages lower their hips on Stay and resume their gait when moving", () => {
  for (const size of [.52, 1]) {
    const anim = render.creature(kind, size)!, state = new AnimState();
    state.grounded = true;
    const height = () => { creaturePose(anim, state, 9, anim.rig.a); return anim.rig.a.root[1]!; };
    const standing = height();
    state.unpackCue(CUE_DOG_SIT);
    expect(height()).toBeLessThan(standing - .24);
    solve(anim.rig, anim.rig.a, anim.rig.solved);
    const joint = (name: string, axis: number) => anim.rig.solved.pos[anim.rig.names.indexOf(name) * 3 + axis]!;
    expect(joint("b_Thigh_l", 1)).toBeLessThan(.14);
    expect(joint("b_Withers", 1) - joint("b_Thigh_l", 1)).toBeGreaterThan(.19);
    const slope = (from: string, to: string) => (joint(to, 1) - joint(from, 1)) / (joint(to, 2) - joint(from, 2));
    expect(slope("b_Pelvis", "b_Withers")).toBeCloseTo(1, 1);
    expect(Math.abs(1 / slope("b_Forearm_l", "b_Wrist_l"))).toBeLessThan(Math.tan(Math.PI / 18));
    expect(Math.abs(slope("b_Hock_l", "b_HindPaw_l"))).toBeLessThan(Math.tan(Math.PI / 18));
    expect(creatureFootfallDomain(anim, state, 9)).toBe(FOOTFALL_NONE);
    state.speed = 3;
    const walking = height();
    state.unpackCue(0);
    expect(height()).toBeCloseTo(walking);
  }
});

function trickPack(id: string) {
  const rig = { ...STRIDER_RIG, id };
  const clips = striderClips().map(c => ({ ...c, id: c.id.replace(STRIDER, id) }));
  const motion = clips.find(c => c.id === id + "/death")!;
  for (const [i, name] of DOG_TRICK_CLIPS.entries()) {
    const root = motion.root.slice();
    for (let f = 0; f < motion.frames; f++) {
      const progress = (f / (motion.frames - 1)) ** 2;
      root[f * 3] = .025 - .1 * (i + 1) * progress;
      root[f * 3 + 2] = .01 + (i === 3 ? 0 : .04 * progress);
    }
    clips.push({ ...motion, id: id + "/" + name, root });
  }
  const triangle = { positions: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0), indices: Uint32Array.of(0, 1, 2), colors: new Uint8Array(3), bones: new Uint8Array(3) };
  return parsePack(buildPack([{ id, rig: id, skeleton: rig.skeleton, lods: [triangle] }], defaultPalette(), clips, [rig]));
}

test("an adult and a pup play each trick from its tick through both fades", () => {
  const start = 253;
  for (const id of [PITBULL_BODY, PITBULL_PUP]) {
    const pack = trickPack(id), rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
    const a = new CreatureAnim(rig, 4, 0), st = new AnimState(), wire = new AnimState();
    st.grounded = true;
    for (const [index, name] of DOG_TRICK_CLIPS.entries()) {
      const clip = rig.clips.get(name)!, end = clip.frames - 1;
      st.setAction(DOG_TRICK_ACT, index, start);
      wire.unpack(st.pack(), st.packCue());
      for (const [age, weight] of [[0, 0], [3, .5], [9.5, 1], [end + 3, .5], [end + FADE, 0]] as const) {
        sampleClip(clip, Math.min(age, end), rig.b);
        creaturePose(a, wire, start + age, rig.a);
        expect(rig.a.root[0]).toBeCloseTo(clip.root[0]! * weight, 5);
        expect(rig.a.root[1]).toBeCloseTo(rig.b.root[1]! * weight, 5);
        expect(rig.a.root[2]).toBeCloseTo(clip.root[2]! * weight, 5);
        expect(trickTravel(clip, age, 0)).toBeCloseTo(rig.b.root[0]! - clip.root[0]!, 6);
        expect(trickTravel(clip, age, 2)).toBeCloseTo(rig.b.root[2]! - clip.root[2]!, 6);
        if (weight === 1) expect(rig.a.rot).toEqual(rig.b.rot);
        expect(creatureFootfallDomain(a, wire, start + age) === FOOTFALL_NONE).toBe(age < end + FADE);
      }
    }
  }
});

test("the mirror bit reverses the roll and its travel on the wire", () => {
  const pack = trickPack(PITBULL_BODY), rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  const anim = new CreatureAnim(rig, 4, 0), state = new AnimState(), remote = new AnimState();
  const roll = rig.clips.get("trick_roll_over")!, mirrored = anim.trickClip(3 | DOG_TRICK_MIRROR)!;
  state.grounded = true;
  state.setAction(DOG_TRICK_ACT, 3 | DOG_TRICK_MIRROR, 250);
  remote.unpack(state.pack(), state.packCue());
  const frame = 12.5;
  sampleClip(roll, frame, rig.b);
  creaturePose(anim, remote, 250 + frame, rig.a);
  expect(rig.a.root[0]).toBeCloseTo(-roll.root[0]!, 6);
  expect(rig.a.rot[2]).toBeCloseTo(-rig.b.rot[2]!, 6);
  expect(rig.a.rot[3]).toBeCloseTo(rig.b.rot[3]!, 6);
  expect(trickTravel(mirrored, frame, 0)).toBeCloseTo(-trickTravel(roll, frame, 0), 6);
  expect(trickTravel(mirrored, roll.frames, 0)).toBeCloseTo(.4, 3);
});

test("a different species ignores the trick even with the same clip names", () => {
  const pack = trickPack(STRIDER), rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
  const a = new CreatureAnim(rig, 4, 0), st = new AnimState();
  st.grounded = true;
  creaturePose(a, st, 10, rig.b);
  st.setAction(DOG_TRICK_ACT, 2, 0);
  creaturePose(a, st, 10, rig.a);
  expect(rig.a.root).toEqual(rig.b.root);
  expect(creatureFootfallDomain(a, st, 10)).not.toBe(FOOTFALL_NONE);
});

test("viewers keep the exact trick frame when the budget asks for a stand-in", () => {
  const pack = trickPack(PITBULL_BODY), renderer = new Characters(reg, pack, new Assets(reg, pack));
  const state = new AnimState(), rig = renderer.creature(kind)!.rig;
  const clip = rig.clips.get("trick_roll_over")!, start = 250;
  state.grounded = true;
  state.setAction(DOG_TRICK_ACT, 3, start);
  for (const rigid of [false, true]) {
    for (const age of [9, 14.5]) {
      const packet = new FramePacket(), tick = start + age;
      renderer.begin();
      expect(renderer.add(packet, kind, 0, 0, 90, 0, state, tick, null, 0, new Uint8Array(6), 0, null, 0, 12, false, false, 1, rigid)).toBe(true);
      sampleClip(clip, age, rig.a);
      rig.a.root[0] = clip.root[0]!;
      rig.a.root[2] = clip.root[2]!;
      solve(rig, rig.a, rig.solved);
      expect(renderer.drawnPose(12, kind, tick)!.pos).toEqual(rig.solved.pos);
    }
  }
});

test("both forms sniff at rest and reach down for the fetch cue", () => {
  for (const size of [.52, 1]) {
    const anim = render.creature(kind, size)!, rig = anim.rig;
    expect(anim.idles.map(clip => clip.id)).toContain(rig.id + "/sniff");
    expect(anim.idles).not.toContain(anim.call!);
    expect(anim.call!.id).toBe(rig.id + "/call");
    expect(anim.torporEat!.id).toBe(rig.id + "/fetch");
    const state = new AnimState(), jaw = rig.names.indexOf("b_Jaw") * 3 + 1;
    state.grounded = true;
    const height = () => {
      creaturePose(anim, state, 16, rig.a);
      solve(rig, rig.a, rig.solved);
      return rig.solved.pos[jaw]!;
    };
    const standing = height();
    state.layer = LAYER_EAT;
    expect(height()).toBeLessThan(standing - .07);
  }
});

test("streaming the puppy's clips gives its stand-in the puppy's sit", () => {
  const split = splitPack(bytes, "canine"), boot = parsePack(split.files[0]!.bytes);
  const assets = new Assets(reg, boot, split.manifest);
  const renderer = new Characters(reg, boot, assets);
  const puppy = assets.table.skeletons.get(PITBULL_PUP)!;
  expect(puppy).toBeGreaterThanOrEqual(0);
  expect(renderer.creature(kind, .52)!.sit).toBeNull();
  expect(renderer.creature(kind, 1)!.sit).toBeNull();
  const state = new AnimState();
  state.grounded = true; state.unpackCue(CUE_DOG_SIT);
  const draw = () => {
    const packet = new FramePacket();
    renderer.begin();
    expect(renderer.add(packet, kind, 0, 0, 6, 0, state, 0, null, 0, new Uint8Array(6), 0, null, 0, 6, false, false, .52, true)).toBe(true);
    return packet.bones.slice(0, 12 * packet.boneCount);
  };
  const before = draw();
  assets.clips = slot => slot === puppy ? pack.clips : null;
  expect(draw()).not.toEqual(before);
  expect(renderer.creature(kind, .52)!.sit!.id).toBe(PITBULL_PUP + "/sit");
  expect(renderer.creature(kind, 1)!.sit).toBeNull();
});

test("server target rays match the puppy's posed head before adolescence", () => {
  const h = new Harness({}, 2, 60, { wild: false, map: writeMap(flatMap()), clips: pack.clips, rigs: pack.header.rigs }, reg);
  try {
    const e = h.host.spawnCreature(PITBULL_BODY, 128, 128, 1), ents = h.world.ents;
    ents.yaw[e] = 0;
    ents.setYoung(e, 100, h.world.tick + 100);
    const st = new AnimState();
    st.unpack(ents.anim[e]!, ents.cue[e]!);
    st.seed = bodySeed(e);
    const size = reg.birthScale[kind]!, x = ents.x[e]!, y = ents.y[e]!, z = ents.z[e]!, yaw = ents.yaw[e]!;
    const puppyRig = render.creature(kind, size)!.rig;
    const head = puppyRig.sockets.get("head")!;
    const height = puppyRig.rest[head.bone * 3 + 1]! + head.y;
    const ahead = puppyRig.rest[head.bone * 3 + 2]! + head.z;
    const from = [x - 2, y + height * size, z + ahead * size] as const;
    const to = [x + 2, from[1], from[2]] as const;
    const ray = (form: number) => {
      const anim = render.creature(kind, form)!;
      const zone = rayCreature(anim, st, h.world.tick, x, y, z, yaw,
        x + (from[0] - x) / size, y + (from[1] - y) / size, z + (from[2] - z) / size,
        1, 0, 0, 4 / size, 0, h.world, size);
      return zone ? { zone, distance: zoneHit.t * size } : null;
    };
    const puppy = ray(size);
    expect(puppy).not.toBeNull();
    expect(puppy).not.toEqual(ray(1));
    const hit = h.host.combat.creatureTest(e, from, to, 0);
    expect(hit?.zone).toBe(puppy!.zone);
    expect(hit?.distance).toBeCloseTo(puppy!.distance, 5);
  } finally { h.host.shutdown(); }
});

test("the jaw closes at contact and opens for each of three barks", () => {
  const strike = reg.weapon[kind]!.strikeTick;
  for (const size of [.52, 1]) {
    const anim = render.creature(kind, size)!;
    const jaw = anim.rig.names.indexOf("b_Jaw");
    const angle = (name: string, tick: number) => {
      sampleClip(anim.rig.clips.get(name)!, tick, anim.rig.a);
      const scalar = Math.abs(anim.rig.a.rot[jaw * 4 + 3]!);
      return 2 * Math.acos(Math.min(1, scalar)) * 180 / Math.PI;
    };
    expect(angle("attack", strike - 2)).toBeCloseTo(40, 0);
    expect(angle("attack", strike)).toBeLessThan(5);
    for (const bark of [7, 21, 35]) {
      expect(angle("call", bark)).toBeCloseTo(25, 0);
      expect(angle("call", bark + 4)).toBeLessThan(9);
    }
  }
});

test("flinching and swallowing leave the hips and legs at rest", () => {
  const rig = render.creature(kind, 1)!.rig;
  const lower = ["b_Root", "b_Pelvis", "b_Lumbar1", "b_Lumbar2",
    ...rig.ground!.legs.flatMap(leg => [leg.upper, leg.lower, leg.end, leg.foot.bone]
      .map(bone => rig.names[bone]!))];
  for (const name of ["flinch", "torpor_eat"]) {
    const clip = rig.clips.get(name)!;
    for (const tick of [0, 4, Math.floor(clip.frames / 2), clip.frames - 1]) {
      sampleClip(clip, tick, rig.a);
      expect(Math.hypot(...rig.a.root)).toBeLessThan(.001);
      const check = tick === 0 || tick === clip.frames - 1 ? rig.names : lower;
      for (const bone of check) {
        const at = rig.names.indexOf(bone) * 4;
        expect(Math.hypot(...rig.a.rot.subarray(at, at + 3))).toBeLessThan(.001);
        if (rig.a.joint) expect(Math.hypot(...rig.a.joint.subarray(at, at + 4))).toBeLessThan(.001);
      }
    }
  }
});

test("the dog drives into contact and shakes its head with the bite held", () => {
  for (const size of [.52, 1]) {
    const rig = render.creature(kind, size)!.rig;
    const attack = rig.clips.get("attack")!, mouth = rig.sockets.get("mouth")!;
    const head = rig.names.indexOf("b_Head"), foot = rig.sockets.get("foot_l")!;
    const point = new Float64Array(3), strike = reg.weapon[kind]!.strikeTick;
    const pose = (tick: number) => {
      sampleClip(attack, tick, rig.a);
      solve(rig, rig.a, rig.solved);
    };
    const jawReach = () => {
      boneToModel(rig.solved, mouth.bone, mouth.x, mouth.y, mouth.z, point);
      return point[2]!;
    };
    pose(0);
    const standing = jawReach();
    const start = rig.solved.pos[foot.bone * 3 + 2]!;
    pose(7);
    expect(rig.a.root[1]!).toBeLessThan(-.05);
    pose(strike);
    expect(jawReach() - standing).toBeGreaterThan(.24);
    expect(jawReach() - standing).toBeLessThan(.30);
    expect(rig.solved.pos[foot.bone * 3 + 2]! - start).toBeGreaterThan(.20);
    const yaw = (tick: number) => {
      pose(tick);
      boneToModel(rig.solved, head, 0, 0, 1, point);
      return point[0]! - rig.solved.pos[head * 3]!;
    };
    for (const tick of [13, 18]) {
      expect(yaw(tick)).toBeLessThan(-.38);
      expect(yaw(tick + 3)).toBeGreaterThan(.38);
    }
  }
});

test("the wet shake counter-rotates the shoulders after the head", () => {
  const rig = render.creature(kind, 1)!.rig;
  const shake = rig.clips.get("idle_shake")!, point = new Float64Array(3);
  const roll = (name: string) => {
    const joint = rig.names.indexOf(name);
    boneToModel(rig.solved, joint, 1, 0, 0, point);
    return point[1]! - rig.solved.pos[3 * joint + 1]!;
  };
  for (const [tick, side] of [[16, -1], [19, 1], [23, -1], [27, 1]] as const) {
    sampleClip(shake, tick, rig.a);
    solve(rig, rig.a, rig.solved);
    expect(side * roll("b_Head")).toBeGreaterThan(.80);
    expect(side * roll("b_Thoracic")).toBeLessThan(-.12);
  }
});

test("the knocked-out dog keeps its side rest across both transitions", () => {
  for (const size of [.52, 1]) {
    const rig = render.creature(kind, size)!.rig;
    const landmarks = (name: string, tick: number) => {
      sampleClip(rig.clips.get(name)!, tick, rig.a);
      solve(rig, rig.a, rig.solved);
      return Array.from(rig.solved.pos);
    };
    const rest = landmarks("torpor_idle", 0);
    const entry = rig.clips.get("torpor_in")!;
    for (const pose of [landmarks("torpor_in", entry.frames - 1), landmarks("torpor_out", 0)]) {
      expect(Math.max(...pose.map((v, i) => Math.abs(v - rest[i]!)))).toBeLessThan(.002);
    }
    const paw = rig.names.indexOf("b_HindToes_l") * 3;
    expect(rest[paw]!).toBeLessThan(-.18);
    const sitting = landmarks("sit", 0), rising = landmarks("torpor_out", 42);
    expect(rising[paw+1]!).toBeCloseTo(sitting[paw+1]!, 2);
    const pelvis = rig.names.indexOf("b_Pelvis") * 3 + 1;
    expect(rising[pelvis]!).toBeCloseTo(sitting[pelvis]!, 2);
  }
});

test("idle variants and reactions meet their standing and airborne poses", () => {
  for (const size of [.52, 1]) {
    const rig = render.creature(kind, size)!.rig;
    const sample = (name: string, end = false) => {
      const clip = rig.clips.get(name)!;
      sampleClip(clip, end ? clip.frames - 1 : 0, rig.a);
      if (end && name.startsWith("trick_")) {
        rig.a.root[0] = clip.root[0]!;
        rig.a.root[2] = clip.root[2]!;
      }
      solve(rig, rig.a, rig.solved);
      return [rig.solved.pos.slice(), rig.solved.rot.slice(), rig.a.joint?.slice()] as const;
    };
    const standing = sample("idle"), airborne = sample("fall");
    const matches = (a: typeof standing, b: typeof standing) => {
      expect(Math.max(...a[0].map((v, i) => Math.abs(v - b[0][i]!)))).toBeLessThan(.0005);
      let alignment = 1, scaleError = 0;
      for (let i = 0; i < a[1].length; i += 4) {
        let dot = 0;
        for (let k = i; k < i + 4; k++) dot += a[1][k]! * b[1][k]!;
        alignment = Math.min(alignment, Math.abs(dot));
        scaleError = Math.max(scaleError, Math.abs((a[2]?.[i + 3] ?? 0) - (b[2]?.[i + 3] ?? 0)));
      }
      expect(alignment).toBeGreaterThan(.99999);
      expect(scaleError).toBeLessThan(.0005);
    };
    for (const name of [...rig.clips.keys()].filter(n => n.startsWith("idle_")).concat(
      "sniff", "alert", "call", "pet", "startled", "jump_back", "attack", "fetch",
      "trick_paw", "trick_stand", "trick_play_dead", "trick_roll_over")) {
      if (name.startsWith("trick_")) expect(rig.clips.get(name)!.loop).toBe(false);
      matches(sample(name), standing);
      matches(sample(name, true), standing);
    }
    matches(sample("jump"), standing);
    matches(sample("jump", true), airborne);
    matches(sample("land"), airborne);
    matches(sample("land", true), standing);
  }
});

test("scratching keeps the muzzle up and the hind paw beats behind the ear", () => {
  for (const size of [.52, 1]) {
    const rig = render.creature(kind, size)!.rig, clip = rig.clips.get("idle_scratch")!;
    const head = rig.names.indexOf("b_Head"), ear = rig.names.indexOf("b_Ear_l") * 3;
    const paw = rig.names.indexOf("b_HindToes_l") * 3, forward = new Float64Array(3);
    const gap = (tick: number) => {
      sampleClip(clip, tick, rig.a);
      solve(rig, rig.a, rig.solved);
      const p = rig.solved.pos;
      boneToModel(rig.solved, head, 0, 0, 1, forward);
      expect(forward[1]! - p[head * 3 + 1]!).toBeGreaterThan(.10);
      const backOfEar = [p[ear]! + .006, p[ear + 1]! - .031, p[ear + 2]! - .034];
      return Math.hypot(...backOfEar.map((v, i) => p[paw + i]! - v));
    };
    for (const beat of [27, 32, 37, 42, 47]) {
      expect(gap(beat)).toBeLessThan(.037);
      expect(gap(beat + 2)).toBeGreaterThan(.064);
    }
  }
});

test("the play bow leads into separate left and right hind stretches", () => {
  for (const size of [.52, 1]) {
    const rig = render.creature(kind, size)!.rig;
    const front = (name: string) => rig.solved.pos[rig.names.indexOf("b_HindToes_" + name) * 3 + 2]!;
    for (const [tick, back, other] of [[68, "l", "r"], [99, "r", "l"]] as const) {
      sampleClip(rig.clips.get("idle_stretch")!, tick, rig.a);
      solve(rig, rig.a, rig.solved);
      expect(front(other) - front(back)).toBeGreaterThan(.16);
    }
  }
});

test("the pet cue leans into the hand and the backward jump leaves the floor", () => {
  for (const size of [.52, 1]) {
    const rig = render.creature(kind, size)!.rig;
    sampleClip(rig.clips.get("pet")!, 29, rig.a);
    sampleClip(rig.clips.get("startled")!, 29, rig.b);
    expect(rig.a.root[0]!).toBeGreaterThan(.04);
    expect(rig.b.root).toEqual(rig.a.root);
    expect(rig.b.rot).toEqual(rig.a.rot);
    const recoil = rig.clips.get("jump_back")!;
    sampleClip(recoil, 11, rig.a);
    solve(rig, rig.a, rig.solved);
    expect(rig.a.root[2]!).toBeLessThan(-.085);
    for (const leg of rig.ground!.legs) {
      const foot = leg.foot.bone * 3;
      expect(rig.solved.pos[foot + 1]! - rig.rest[foot + 1]!).toBeGreaterThan(.045);
    }
  }
});

test("the jump pushes off the hind toes and lands on the front pads first", () => {
  for (const size of [.52, 1]) {
    const rig = render.creature(kind, size)!.rig;
    const height = (bone: string) => rig.solved.pos[3 * rig.names.indexOf(bone) + 1]!;
    const at = (name: string, tick: number) => {
      sampleClip(rig.clips.get(name)!, tick, rig.a);
      solve(rig, rig.a, rig.solved);
    };
    at("idle", 0);
    const hip = height("b_Pelvis"), toe = height("b_HindToes_l");
    at("jump", 1);
    expect(hip - height("b_Pelvis")).toBeGreaterThan(.05);
    at("jump", 3);
    expect(height("b_ForeToes_l") - toe).toBeGreaterThan(.13);
    expect(height("b_HindToes_l") - toe).toBeLessThan(.012);
    at("jump", 4);
    expect(height("b_ForeToes_l") - height("b_HindToes_l")).toBeGreaterThan(.14);
    at("land", 4);
    expect(height("b_ForeToes_l")).toBeLessThan(toe + .006);
    expect(height("b_HindToes_l")).toBeGreaterThan(toe + .055);
    const shoulderAtContact = height("b_Withers");
    at("land", 6);
    expect(height("b_Withers")).toBeLessThan(shoulderAtContact - .012);
    at("land", 8);
    expect(height("b_HindToes_l")).toBeLessThan(toe + .006);
  }
});

test("the dog offers its right paw and balances on the hind legs", () => {
  for (const size of [.52, 1]) {
    const rig = render.creature(kind, size)!.rig;
    const height = (bone: string) => rig.solved.pos[3 * rig.names.indexOf(bone) + 1]!;
    const at = (name: string, tick: number) => {
      sampleClip(rig.clips.get(name)!, tick, rig.a);
      solve(rig, rig.a, rig.solved);
    };
    for (const tick of [41, 58, 74]) {
      at("trick_paw", tick);
      expect(height("b_ForeToes_r") - height("b_ForeToes_l")).toBeGreaterThan(.24);
      expect(height("b_Pelvis")).toBeLessThan(.16);
    }
    at("trick_stand", 35);
    expect(height("b_Withers") - height("b_Pelvis")).toBeGreaterThan(.24);
    for (const side of ["l", "r"]) {
      expect(height("b_ForeToes_" + side)).toBeGreaterThan(.40);
      expect(height("b_HindToes_" + side)).toBeLessThan(.04);
    }
  }
});

test("rolling crosses both flanks and playing dead holds on the back", () => {
  for (const size of [.52, 1]) {
    const rig = render.creature(kind, size)!.rig;
    const pose = (name: string, tick: number) => {
      sampleClip(rig.clips.get(name)!, tick, rig.a);
      solve(rig, rig.a, rig.solved);
    };
    const up = (name: string) => {
      const bone = rig.names.indexOf(name), v = new Float64Array(3);
      boneToModel(rig.solved, bone, 0, 1, 0, v);
      return v.map((value, axis) => value - rig.solved.pos[3 * bone + axis]!);
    };
    const hindReach = (side: string) => {
      const hip = 3 * rig.names.indexOf("b_Thigh_" + side);
      const toe = 3 * rig.names.indexOf("b_HindToes_" + side);
      const pos = rig.solved.pos;
      return Math.hypot(pos[toe]! - pos[hip]!, pos[toe+1]! - pos[hip+1]!, pos[toe+2]! - pos[hip+2]!);
    };
    pose("trick_roll_over", 30);
    expect(up("b_Withers")[0]!).toBeLessThan(-.45);
    expect(Math.abs(up("b_Pelvis")[0]!)).toBeLessThan(.10);
    pose("trick_roll_over", 37);
    expect(up("b_Withers")[0]!).toBeLessThan(-.72);
    pose("trick_roll_over", 49);
    expect(up("b_Withers")[1]!).toBeLessThan(-.90);
    pose("trick_roll_over", 53);
    expect(hindReach("l") - hindReach("r")).toBeGreaterThan(.06);
    pose("trick_roll_over", 61);
    expect(up("b_Withers")[0]!).toBeGreaterThan(.72);
    expect(hindReach("r") - hindReach("l")).toBeGreaterThan(.09);
    for (const tick of [48, 91, 136]) {
      pose("trick_play_dead", tick);
      expect(up("b_Withers")[1]!).toBeLessThan(-.88);
    }
  }
});

test("the roll finishes a rib width to the right, with its original heading", () => {
  for (const form of forms) {
    const mesh = form.meshes[0]!, lod = mesh.lods[0]!;
    const rig = render.creature(kind, mesh.id === PITBULL_PUP ? .52 : 1)!.rig;
    const width = bounds(lod.positions, coatPatches(lod, rig).ribs, 0).width;
    const clip = rig.clips.get("trick_roll_over")!;
    sampleClip(clip, 0, rig.b);
    sampleClip(clip, clip.frames - 1, rig.a);
    expect(Math.hypot(...rig.b.root)).toBeLessThan(.0005);
    expect(Math.abs(rig.a.root[0]! + width)).toBeLessThan(.003);
    expect(Math.hypot(rig.a.root[1]!, rig.a.root[2]!)).toBeLessThan(.0005);
    const pelvis = rig.names.indexOf("b_Pelvis");
    solve(rig, rig.a, rig.solved);
    const ahead = new Float64Array(3);
    boneToModel(rig.solved, pelvis, 0, 0, 1, ahead);
    expect(ahead[2]! - rig.solved.pos[pelvis * 3 + 2]!).toBeGreaterThan(.99999);
    const steps = Array.from({ length: clip.frames - 1 }, (_, i) => clip.root[3*i]! - clip.root[3*(i+1)]!);
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...steps)).toBeLessThan(.08 * width);
    expect(clip.root.filter((_, i) => i % 3 === 2).every(z => z === 0)).toBe(true);
  }
});
