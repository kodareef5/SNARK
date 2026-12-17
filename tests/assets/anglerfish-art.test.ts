import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ANGLERFISH, ANGLERFISH_REGIONS, ANGLERFISH_SEAT_ANCHOR } from "../../content/creatures/anglerfish.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { MODE_WALK } from "../../shared/sim/character.ts";
import { CreatureAnim, creaturePose } from "../../shared/anim/creature.ts";
import { buildRig } from "../../shared/anim/rigs.ts";
import { boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { MATERIAL_NIGHT, parsePack } from "../../shared/pack/pack.ts";
import { REGION_BASE } from "../../shared/pack/palette.ts";
import { SOURCE } from "../../tools/art/source.ts";
import { unpackMeshes } from "../../tools/pack/write.ts";

const pack = parsePack(readFileSync(SOURCE + "/core/creatures/anglerfish/anglerfish.snpk"));
const rig = buildRig(pack.header.rigs[0]!, pack.clips)!;
const fish = ANGLERFISH.find(d => d.type === "species")!;
const anim = new CreatureAnim(rig, 0, fish.swimSpeed!, undefined, true, true);

function lateral(name: string, phase: number, bone: string, offset: readonly [number, number, number]) {
  const clip = rig.clips.get(name)!;
  sampleClip(clip, phase * clip.frames, rig.a);
  solve(rig, rig.a, rig.solved);
  const p = [0, 0, 0];
  boneToModel(rig.solved, rig.names.indexOf(bone), ...offset, p);
  return p[0]!;
}

test("the angler carries the swimmer loops, steering poses and one-shots", () => {
  const loops = ["idle", "swim", "swim_idle", "swim_sprint", "swim_surge", "swim_turn", "swim_ascend", "swim_descend", "fall", "torpor_idle"];
  const once = ["attack", "flinch", "death", "jump", "land", "land_swim", "torpor_in", "torpor_eat", "torpor_out_swim"];
  for (const name of loops) expect(rig.clips.get(name)?.loop, name).toBe(true);
  for (const name of once) expect(rig.clips.get(name)?.loop, name).toBe(false);
  expect(anim.swimTurnRight).toBeTruthy();
  expect(rig.ragdoll!.limp).toBeLessThan(rig.clips.get("death")!.frames - 1);
  const seat = rig.sockets.get("seat")!;
  for (const [i, offset] of [seat.x, seat.y, seat.z].entries()) {
    expect(offset + rig.rest[seat.bone * 3 + i]!).toBeCloseTo(ANGLERFISH_SEAT_ANCHOR[i]!, 3);
  }
});

test("the tail beats faster through the gaits and stays in phase at each blend", () => {
  let previous: number[] | undefined;
  for (const [k, gait] of anim.swimGaits.entries()) {
    const name = gait.clip.id.split("/").at(-1)!;
    expect(gait.speed).toBeCloseTo([3.3, 4.7, 9][k]!, 3);
    expect(gait.stride / gait.speed).toBeCloseTo(gait.clip.frames / 30, 3);
    const tail = Array.from({ length: 8 }, (_, i) => lateral(name, i / 8, "caudal_upper", [0, .42, -.59]));
    expect(Math.max(...tail) - Math.min(...tail)).toBeGreaterThan(.5);
    if (previous) {
      const dot = tail.reduce((n, x, i) => n + x * previous![i]!, 0);
      expect(dot / (Math.hypot(...tail) * Math.hypot(...previous))).toBeGreaterThan(.96);
    }
    previous = tail;
  }
  expect(anim.swimGaits.map(g => g.clip.id.split("/").at(-1))).toEqual(["swim", "swim_sprint", "swim_surge"]);
});

test("the fangs close on the damage tick and hold through contact", () => {
  const clip = rig.clips.get("attack")!, jaw = rig.names.indexOf("jaw") * 4;
  const lands = fish.bite!.lands!;
  const pitch = (tick: number) => {
    sampleClip(clip, tick, rig.a);
    return 2 * Math.atan2(rig.a.rot[jaw]!, rig.a.rot[jaw + 3]!) * 180 / Math.PI;
  };
  expect(clip.frames - 1).toBe(fish.bite!.ticks!);
  expect(pitch(lands - 2) - pitch(lands)).toBeGreaterThan(40);
  expect(pitch(lands - 1) - pitch(lands)).toBeGreaterThan(10);
  expect(pitch(lands + 1)).toBeCloseTo(pitch(lands), 1);
});

test("only the bulb carries the always-lit lure colour", () => {
  const light = pack.header.materials!.find(m => m.id === "core:anglerfish/anglerfish")!;
  const region = ANGLERFISH_REGIONS.findIndex(r => r.name === "Lure");
  expect(light.emissive).toBeGreaterThan(0);
  expect(light.flags & MATERIAL_NIGHT).toBe(0);
  expect(light.glowRegion).toBe(region);
  expect(pack.header.textures![light.mask2]!.role).toBe("mask2");
  const fine = unpackMeshes(pack)[0]!.lods[0]!, bulb = rig.names.indexOf("lure");
  let lit = 0, onBulb = 0;
  const glowing: number[] = [], dark: number[] = [];
  for (const [i, ink] of fine.colors.entries()) {
    const attached = fine.bones![i] === bulb, glows = ink === REGION_BASE + region;
    if (attached) (glows ? glowing : dark).push(fine.positions[i * 3 + 1]!);
    if (!glows) continue;
    lit++;
    if (attached) onBulb++;
  }
  expect(lit).toBeGreaterThan(0);
  expect(onBulb / lit).toBeGreaterThan(.95);
  // The stalk's last ring rides the bulb unlit: every dark bulb vertex is in the top quarter.
  const low = Math.min(...glowing), high = Math.max(...glowing, ...dark);
  expect(Math.min(...dark)).toBeGreaterThan(high - (high - low) / 4);
});

test("a beached angler keeps the ground height of its flopping idle", () => {
  const state = new AnimState();
  state.mode = MODE_WALK;
  state.grounded = true;
  sampleClip(rig.clips.get("idle")!, 6, rig.b);
  const height = rig.b.root[1]!;
  creaturePose(anim, state, 6, rig.a);
  expect(rig.a.root[1]).toBeCloseTo(height, 3);
});
