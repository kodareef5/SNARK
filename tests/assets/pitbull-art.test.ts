import { expect, test } from "bun:test";
import { PITBULL_REGIONS } from "../../content/creatures/pitbull.ts";
import { buildRig, type Rig } from "../../shared/anim/rigs.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { readPicture } from "../../tools/pack/image.ts";
import { REGION_COLOURS } from "../../tools/pack/mask.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";
import { SOURCE } from "../../tools/art/source.ts";

async function body(name: string) {
  const pack = parsePack(await Bun.file(`${SOURCE}/core/creatures/${name}/${name}.snpk`).bytes());
  const mesh = pack.header.meshes.find(m => m.id === "core:" + name)!;
  const rig = buildRig(pack.header.rigs[mesh.rig!]!, pack.clips)!;
  return { pack, mesh, rig };
}

const adult = await body("pitbull");
const pup = await body("pitbull_pup");

function point(rig: Rig, action: string, phase: number, at: string): Float64Array {
  const clip = rig.clips.get(action)!;
  sampleClip(clip, (clip.loop ? clip.frames : clip.frames - 1) * phase, rig.a);
  solve(rig, rig.a, rig.solved);
  const socket = rig.sockets.get(at)!;
  const position = new Float64Array(3);
  boneToModel(rig.solved, socket.bone, socket.x, socket.y, socket.z, position);
  return position;
}

test("the growing dog keeps its atlas and plants four soles on each bind", () => {
  expect(adult.mesh.id).toBe("core:pitbull");
  expect(pup.mesh.id).toBe("core:pitbull_pup");
  expect(pup.rig.names).toEqual(adult.rig.names);
  expect(pup.rig.parent).toEqual(adult.rig.parent);
  expect(pup.pack.header.textures?.map(t => t.id)).toEqual(adult.pack.header.textures?.map(t => t.id));
  for (const { pack, mesh, rig } of [adult, pup]) {
    expect(mesh.skeleton).toBe("canine");
    expect(mesh.flat).toBe(4);
    expect(mesh.lods.length).toBeGreaterThan(mesh.flat!);
    const material = pack.header.materials![0]!;
    for (const role of ["base", "normal", "mro", "mask", "mask2", "layer"] as const) {
      expect(pack.header.textures![material[role]!]!.role).toBe(role);
    }
    for (const [level, lod] of mesh.lods.entries()) expect(lod.surfaceOffset !== undefined).toBe(level < mesh.flat!);
    expect(rig.ground?.legs.length).toBe(4);
    expect(Math.abs(mesh.center[1] - mesh.half[1])).toBeLessThan(.006);
    expect(mesh.half[1] * 2).toBeGreaterThan(.55);
    expect(mesh.half[1] * 2).toBeLessThan(.68);
  }
  const high = (rig: Rig, bone: string) => rig.rest[rig.names.indexOf(bone) * 3 + 1]!;
  const width = (rig: Rig) => rig.rest[rig.names.indexOf("b_Eye_l") * 3]!;
  expect(high(pup.rig, "b_UpperArm_l")).toBeLessThan(high(adult.rig, "b_UpperArm_l") * .9);
  expect(width(pup.rig)).toBeGreaterThan(width(adult.rig) * 1.12);
});

test("the dog lowers its mouth for fetch and its back for a sit", () => {
  for (const { rig } of [adult, pup]) {
    const jaw = rig.names.indexOf("b_Jaw");
    expect(rig.sockets.get("mouth")?.bone).toBe(jaw);
    expect(rig.names[rig.parent[jaw]!]).toBe("b_Head");
    const idle = point(rig, "idle", 0, "mouth");
    const bite = point(rig, "fetch", .5, "mouth");
    expect(bite[1]!).toBeLessThan(idle[1]! - .13);
    expect(point(rig, "sit", .5, "pack")[1]!).toBeLessThan(point(rig, "idle", 0, "pack")[1]!);
    expect(point(rig, "recover", 0, "mouth")[1]!).toBeLessThan(idle[1]! - .18);
    expect(rig.clips.get("alert")!.id).toContain("alert");
    expect(rig.clips.get("call")!.id).toContain("call");
    expect(rig.clips.get("pet")!.loop).toBe(false);
    expect(rig.clips.get("carry")!.loop).toBe(true);
  }
});

test("both ages have their own companion actions and recovery clips", () => {
  const actions = ["idle", "walk", "walk_fast", "trot", "canter", "run", "backup", "turn", "jump", "fall", "land",
    "swim", "swim_idle", "sit", "sniff", "fetch", "carry", "recover", "idle_shake",
    "idle_scratch", "idle_stretch", "idle_yawn", "idle_look", "idle_lie", "pet", "alert",
    "call", "startled", "jump_back", "attack", "flinch", "torpor_eat", "torpor_in", "torpor_idle",
    "torpor_out", "death", "trick_paw", "trick_stand", "trick_play_dead", "trick_roll_over"];
  for (const { rig } of [adult, pup]) {
    for (const name of actions) expect(rig.clips.get(name)?.id).toBe(rig.id + "/" + name);
    expect(rig.ragdoll!.limp).toBeLessThan(rig.clips.get("death")!.frames);
    expect(rig.sockets.get("pack")?.bone).toBe(rig.names.indexOf("b_Withers"));
    expect(rig.sockets.get("collar")?.bone).toBe(rig.names.indexOf("b_Neck1"));
  }
});

test("each pad stays on the same centimetre through its weight-bearing stroke", () => {
  for (const { rig } of [adult, pup]) {
    for (const gait of ["walk", "walk_fast", "trot", "canter", "run", "backup", "carry"]) {
      const stride = rig.strides.get(gait)! * (gait === "backup" ? -1 : 1);
      const contacts = rig.footfalls.get(gait)!;
      expect(contacts.length).toBe(4);
      for (const { bone, plant, lift } of contacts) {
        const socket = [...rig.sockets].find(([name, s]) => name.includes("foot_") && s.bone === bone)![0];
        const stance = (1 + lift - plant) % 1;
        const low = [Infinity, Infinity, Infinity], high = low.map(() => -Infinity);
        for (let step = 0; step <= 48; step++) {
          const phase = plant + stance * step / 48;
          const pad = point(rig, gait, phase, socket);
          pad[2] = pad[2]! + phase * stride;
          expect(Math.abs(pad[1]!), rig.id + "/" + gait + " " + socket).toBeLessThan(.01);
          for (let k = 0; k < 3; k++) {
            low[k] = Math.min(low[k]!, pad[k]!);
            high[k] = Math.max(high[k]!, pad[k]!);
          }
        }
        const drift = Math.hypot(...high.map((v, k) => v - low[k]!));
        expect(drift, rig.id + "/" + gait + " " + socket).toBeLessThan(.01);
      }
    }
  }
});

test("gaits name their travel speeds and give the shorter foreleg a shorter stride", () => {
  function foreleg(rig: Rig) {
    const chain = ["UpperArm", "Forearm", "Wrist", "ForePaw", "ForeToes"]
      .map(name => rig.names.indexOf("b_" + name + "_l") * 3);
    let length = 0;
    for (let i = 1; i < chain.length; i++) {
      const a = chain[i - 1]!, b = chain[i]!;
      length += Math.hypot(...[0, 1, 2].map(k => rig.rest[b + k]! - rig.rest[a + k]!));
    }
    return length;
  }
  const growth = foreleg(pup.rig) / foreleg(adult.rig);
  for (const [name, stride, speed] of [["walk", .70, 1.1], ["walk_fast", .95, 2], ["backup", .70, 1.1],
    ["trot", 1.15, 3.1], ["canter", 1.80, 5.5],
    ["carry", 1.15, 3.1], ["run", 2.4, 8.3], ["swim", .84, 1.4]] as const) {
    expect(adult.rig.gaitSpeeds?.[name]).toBe(speed);
    expect(pup.rig.gaitSpeeds?.[name]).toBe(speed);
    expect(adult.rig.strides.get(name)).toBeCloseTo(stride, 2);
    expect(pup.rig.strides.get(name)! / stride).toBeCloseTo(growth, 2);
  }
});

test("the trot pairs diagonals and the walk and rotary gallop land in order", () => {
  const labels = ["left fore", "right fore", "left hind", "right hind"];
  for (const { rig } of [adult, pup]) {
    const order = (gait: string) => [...rig.footfalls.get(gait)!]
      .sort((a, b) => a.plant - b.plant).map(f => labels[rig.feet.indexOf(f.bone)]);
    expect(order("walk_fast")).toEqual(["left hind", "left fore", "right hind", "right fore"]);
    expect(order("walk")).toEqual(["left hind", "left fore", "right hind", "right fore"]);
    expect(order("run")).toEqual(["left hind", "right hind", "right fore", "left fore"]);
    const trot = rig.footfalls.get("trot")!;
    expect(trot[0]!.plant).toBe(trot[3]!.plant);
    expect(trot[1]!.plant).toBe(trot[2]!.plant);
    expect((1 + trot[1]!.plant - trot[0]!.plant) % 1).toBeCloseTo(.5);
    expect((1 + trot[0]!.lift - trot[0]!.plant) % 1).toBeLessThan(.5);
  }
});

test("the quarter turn unwinds each planted pad as the body changes heading", () => {
  for (const { rig } of [adult, pup]) {
    for (const [socket, plant] of [["foot_l", .05], ["foot_r", .55], ["rear_foot_l", .3], ["rear_foot_r", .8]] as const) {
      const x: number[] = [], y: number[] = [], z: number[] = [];
      for (let step = 0; step <= 40; step++) {
        const phase = plant + .6 * step / 40, t = phase % 1;
        const yaw = (Math.floor(phase) + t * t * (3 - 2 * t)) * Math.PI / 2;
        const [side, up, fore] = point(rig, "turn", t, socket);
        x.push(side! * Math.cos(yaw) + fore! * Math.sin(yaw));
        y.push(up!);
        z.push(fore! * Math.cos(yaw) - side! * Math.sin(yaw));
      }
      const span = (v: number[]) => Math.max(...v) - Math.min(...v);
      expect(Math.hypot(span(x), span(y), span(z)), rig.id + " " + socket).toBeLessThan(.01);
    }
  }
});

test("walk and trot carry the chest and hips within 2.5 cm of standing", () => {
  for (const { rig } of [adult, pup]) {
    const heights = ["b_Withers", "b_Pelvis"].map(name => rig.names.indexOf(name) * 3 + 1);
    expect(heights.every(i => i > 0)).toBe(true);
    for (const name of ["walk", "walk_fast", "trot", "carry", "backup"]) {
      const clip = rig.clips.get(name)!;
      for (let f = 0; f < clip.frames; f += .5) {
        sampleClip(clip, f, rig.a);
        solve(rig, rig.a, rig.solved);
        for (const i of heights) expect(rig.solved.pos[i]!).toBeGreaterThan(rig.rest[i]! - .025);
      }
    }
  }
});

test("the gallop lifts the withers in flight and bows the lumbar spine", () => {
  for (const { rig } of [adult, pup]) {
    const clip = rig.clips.get("run")!, falls = rig.footfalls.get("run")!;
    const bone = (name: string) => rig.names.indexOf(name) * 3;
    const hip = bone("b_Pelvis"), back = bone("b_Lumbar2"), shoulder = bone("b_Withers");
    let highest = -Infinity, lowest = Infinity, highInFlight = false, arch = 0, hollow = 0;
    let flights = 0, wasInFlight = false;
    for (let f = 0; f < clip.frames; f += .25) {
      sampleClip(clip, f, rig.a);
      solve(rig, rig.a, rig.solved);
      const p = rig.solved.pos, phase = f / clip.frames;
      const flight = falls.every(({ plant, lift }) => (1 + phase - plant) % 1 > (1 + lift - plant) % 1);
      if (flight && !wasInFlight) flights++;
      wasInFlight = flight;
      const rise = p[shoulder + 1]! - rig.rest[shoulder + 1]!;
      if (rise > highest) { highest = rise; highInFlight = flight; }
      lowest = Math.min(lowest, rise);
      const along = (p[back + 2]! - p[hip + 2]!) / (p[shoulder + 2]! - p[hip + 2]!);
      const chord = p[hip + 1]! + along * (p[shoulder + 1]! - p[hip + 1]!);
      const bend = p[back + 1]! - chord;
      arch = Math.max(arch, bend);
      hollow = Math.min(hollow, bend);
    }
    expect(flights).toBe(1);
    expect(highInFlight).toBe(true);
    expect(highest).toBeGreaterThan(.03);
    expect(lowest).toBeGreaterThan(-.06);
    expect(arch).toBeGreaterThan(.03);
    expect(hollow).toBeGreaterThan(-.025);
  }
});

test("the gallop lifts each toe clear between release and the next landing", () => {
  for (const { rig } of [adult, pup]) {
    const clip = rig.clips.get("run")!;
    function height(bone: number, phase: number) {
      sampleClip(clip, clip.frames * ((phase + 1) % 1), rig.a);
      solve(rig, rig.a, rig.solved);
      return rig.solved.pos[bone * 3 + 1]!;
    }
    for (const { bone, plant, lift } of rig.footfalls.get("run")!) {
      const floor = height(bone, plant), swing = (1 + plant - lift) % 1;
      const low = floor + .12 * (height(bone, lift + swing * .34) - floor);
      expect(height(bone, lift + 1 / clip.frames)).toBeGreaterThan(low);
      expect(height(bone, plant - 1 / clip.frames)).toBeGreaterThan(low);
    }
  }
});

test("the gallop reaches on fore contact and the trot bounces its ears", () => {
  for (const { rig } of [adult, pup]) {
    const head = rig.names.indexOf("b_Head") * 3, withers = rig.names.indexOf("b_Withers") * 3;
    const ear = rig.names.indexOf("b_EarFlap_l") * 4, jaw = rig.names.indexOf("b_Jaw") * 4;
    function sample(name: string, phase: number) {
      const clip = rig.clips.get(name)!;
      sampleClip(clip, phase * clip.frames, rig.a);
      solve(rig, rig.a, rig.solved);
      const p = rig.solved.pos;
      return { height: p[head + 1]! - p[withers + 1]!, reach: p[head + 2]! - p[withers + 2]!,
        ear: rig.a.rot.slice(ear, ear + 4), jaw: rig.a.rot.slice(jaw, jaw + 4) };
    }
    const load = sample("run", .48), gather = sample("run", .92);
    expect(load.reach - gather.reach).toBeGreaterThan(.06);
    expect(gather.height - load.height).toBeGreaterThan(.055);
    for (const gait of ["trot", "carry"]) {
      const apex = sample(gait, .10), drop = sample(gait, .25);
      const dot = apex.ear.reduce((total, c, i) => total + c * drop.ear[i]!, 0);
      expect(2 * Math.acos(Math.min(1, Math.abs(dot)))).toBeGreaterThan(.28);
      for (const phase of [.0, .25, .5, .75, .92]) {
        const p = sample(gait, phase);
        expect(Math.hypot(p.reach - apex.reach, p.height - apex.height)).toBeLessThan(.015);
        if (gait === "carry") expect(p.jaw).toEqual(apex.jaw);
      }
    }
  }
});

test("the dye mask follows coat, socks, nose and irises and spares the gear", () => {
  const lod = unpackMeshes(adult.pack)[0]!.lods[0]!;
  const map = readPicture(SOURCE + "/core/creatures/pitbull/tex/pitbull_mask.png");
  expect(PITBULL_REGIONS.map(r => r.name)).toEqual(["Coat", "Chest and socks", "Nose and lips", "Eyes"]);
  for (const [i, n] of [7, 2, 3, 3].entries()) {
    expect(new Set(PITBULL_REGIONS[i]!.colors.map(([color]) => color)).size).toBe(n);
    expect(PITBULL_REGIONS[i]!.colors.every(([, weight]) => weight > 0)).toBe(true);
  }
  const patches = [
    ["rib", [-.1132, .3787, .0397], 0], ["brisket", [.0103, .2627, .2421], 1],
    ["fore toes", [.1181, .0153, .2581], 1], ["nose", [.0072, .4994, .5069], 2],
    ["iris", [.0246, .5347, .4590], 3], ["pupil", [.0347, .5364, .4597], -1],
    ["collar", [.0095, .5449, .2266], -1], ["pouch", [.0499, .5335, -.0900], -1],
    ["girth", [.1031, .3817, -.0025], -1],
  ] as const;
  for (const [patch, point, region] of patches) {
    let nearest = Infinity, at = 0;
    for (let i = 0; i < lod.indices.length; i += 3) {
      const a = lod.indices[i]! * 3, b = lod.indices[i + 1]! * 3, c = lod.indices[i + 2]! * 3;
      let distance = 0;
      for (let k = 0; k < 3; k++) {
        const center = (lod.positions[a + k]! + lod.positions[b + k]! + lod.positions[c + k]!) / 3;
        distance += (center - point[k]!) ** 2;
      }
      if (distance < nearest) [nearest, at] = [distance, i];
    }
    expect(Math.sqrt(nearest), patch).toBeLessThan(.012);
    const corners = lod.indices.subarray(at, at + 3);
    const texel = (axis: number, size: number) => Math.min(size - 1,
      Math.floor(size * corners.reduce((total, i) => total + lod.uvs![i * 2 + axis]!, 0) / 3));
    const pos = (texel(1, map.height) * map.width + texel(0, map.width)) * map.channels;
    expect([...map.data.subarray(pos, pos + 3)], patch).toEqual([...(REGION_COLOURS[region] ?? [0, 0, 0])]);
  }
});

test("the brisk walk stays supported and the canter leaves on its leading forepaw", () => {
  for (const { rig } of [adult, pup]) {
    const pads = ["foot_l", "foot_r", "rear_foot_l", "rear_foot_r"];
    const canter = rig.footfalls.get("canter")!;
    const paw = (i: number) => canter.find(f => f.bone === rig.feet[i])!;
    expect(paw(3).plant).toBeLessThan(paw(2).plant);
    expect(paw(2).plant).toBe(paw(1).plant);
    expect(paw(2).plant).toBeLessThan(paw(0).plant);
    expect(paw(0).lift).toBeGreaterThan(Math.max(paw(1).lift, paw(2).lift, paw(3).lift));
    for (const name of ["walk_fast", "canter"]) {
      const falls = rig.footfalls.get(name)!;
      let triple = 0, flights = 0, airborne = false;
      for (let frame = 0; frame < 64; frame++) {
        const phase = (frame + .5) / 64;
        let planted = 0;
        for (const f of falls) {
          if ((1 + phase - f.plant) % 1 >= (1 + f.lift - f.plant) % 1) continue;
          const pad = point(rig, name, phase, pads[rig.feet.indexOf(f.bone)]!);
          expect(Math.abs(pad[1]!)).toBeLessThan(.01);
          planted++;
        }
        if (name === "walk_fast") expect(planted).toBeGreaterThanOrEqual(2);
        if (planted === 3) triple++;
        if (!planted && !airborne) flights++;
        airborne = !planted;
      }
      if (name === "walk_fast") expect(triple / 64).toBeGreaterThanOrEqual(.30);
      else {
        expect(flights).toBe(1);
        for (const pad of pads) expect(point(rig, name, .84, pad)[1]!).toBeGreaterThan(.01);
      }
    }
  }
});

test("the brisk walk lifts head and tail and the canter rocks through the back", () => {
  for (const { rig } of [adult, pup]) {
    const bone = (name: string) => rig.names.indexOf("b_" + name) * 3;
    const hip = bone("Pelvis"), shoulder = bone("Withers"), back = bone("Lumbar2");
    const head = bone("Head"), tail = bone("Tail6");
    function carriage(name: string) {
      const clip = rig.clips.get(name)!;
      let high = 0, reach = 0, tailUp = 0;
      for (let k = 0; k < 16; k++) {
        sampleClip(clip, k / 16 * clip.frames, rig.a);
        solve(rig, rig.a, rig.solved);
        const p = rig.solved.pos;
        high += p[head + 1]! - p[shoulder + 1]!;
        reach += p[head + 2]! - p[shoulder + 2]!;
        tailUp += p[tail + 1]! - p[hip + 1]!;
      }
      return { high: high / 16, reach: reach / 16, tail: tailUp / 16 };
    }
    const easy = carriage("walk"), brisk = carriage("walk_fast");
    expect(brisk.high - easy.high).toBeGreaterThan(.015);
    expect(brisk.reach - easy.reach).toBeGreaterThan(.005);
    expect(brisk.tail - easy.tail).toBeGreaterThan(.025);
    const clip = rig.clips.get("canter")!;
    const slopes = [.15, .60].map(phase => {
      sampleClip(clip, phase * clip.frames, rig.a);
      solve(rig, rig.a, rig.solved);
      const p = rig.solved.pos;
      const slope = (p[shoulder + 1]! - p[hip + 1]!) / (p[shoulder + 2]! - p[hip + 2]!);
      const chord = p[hip + 1]! + slope * (p[back + 2]! - p[hip + 2]!);
      expect(Math.abs(chord - p[back + 1]!)).toBeLessThan(.012);
      return slope;
    });
    expect(slopes[0]! - slopes[1]!).toBeGreaterThan(.08);
  }
});
