import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { Assets } from "../../client/core/assets/assets.ts";
import { Characters } from "../../client/core/render/characters.ts";
import { FramePacket, InstanceWriter } from "../../client/core/render/packet.ts";
import { creatureFootfallDomain, creaturePose, FOOTFALL_NONE, rayCreature } from "../../shared/anim/creature.ts";
import { AnimState, LAYER_EAT, bodySeed } from "../../shared/anim/pose.ts";
import { solve, zoneHit } from "../../shared/anim/skeleton.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { CUE_DOG_SIT, PITBULL_BODY, PITBULL_PUP } from "../../shared/pitbull.ts";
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
    expect(height()).toBeLessThan(standing - .09);
    expect(creatureFootfallDomain(anim, state, 9)).toBe(FOOTFALL_NONE);
    state.speed = 3;
    const walking = height();
    state.unpackCue(0);
    expect(height()).toBeCloseTo(walking);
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
    const from = [x - 2, y + .62 * size, z + .51 * size] as const;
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
