import { expect } from "bun:test";
import { CreatureAnim, advanceCreature, creaturePose } from "../../shared/anim/creature.ts";
import { Gait } from "../../shared/anim/gait.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { buildRigs } from "../../shared/anim/rigs.ts";
import { Solved, solve } from "../../shared/anim/skeleton.ts";
import { PLANT_HOLD, Planted, plantTable } from "../../client/core/render/planted.ts";
import { fromArt, test } from "../fixtures/needs-art.ts";
import { corePack } from "../fixtures/pack.ts";
import { strider } from "../fixtures/strider.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const rigs = fromArt(() => buildRigs(corePack().header.rigs, corePack().clips));
const of = (id: string): CreatureAnim => {
  const kind = reg.index.get(id)!;
  return new CreatureAnim(rigs.get(id)!, reg.runAt[kind]!, reg.move[kind]!.swimSpeed);
};
const START = 1000;

/** A creature standing at the origin, drawn as Characters does: gait and planter moved on, posed, its legs fitted. */
function drawer(a: CreatureAnim) {
  const st = new AnimState(), gait = new Gait(), plant = new Planted(), solved = new Solved(a.rig.bones), legs = plantTable(a.rig, a.rig.planted)!;
  st.grounded = true; st.mode = 1;
  return {
    st, gait, plant, solved, legs,
    draw(tick: number, yaw: number): void {
      advanceCreature(a, gait, st, tick, 0, 0, yaw, 1);
      plant.turn(legs, yaw, tick, PLANT_HOLD);
      creaturePose(a, st, tick, a.rig.a, gait);
      solve(a.rig, a.rig.a, solved);
      if (plant.fit(legs, a.rig, a.rig.a, solved, 0)) solve(a.rig, a.rig.a, solved);
    },
    /** Where `bone` is in the world, facing `yaw`. */
    world(bone: number, yaw: number): number[] {
      const p = solved.pos, c = Math.cos(yaw), s = Math.sin(yaw), x = p[bone * 3]!, z = p[bone * 3 + 2]!;
      return [c * x + s * z, p[bone * 3 + 1]!, c * z - s * x];
    },
  };
}

const gap = (a: number[], b: number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

test("a rig names the legs it plants: its ground support's, else three bones down to each foot, else none", () => {
  const trike = rigs.get("core:trike")!, rex = rigs.get("core:rex")!;
  expect(trike.planted.map((l) => trike.names[l.end])).toEqual(trike.ground!.legs.map((l) => trike.names[l.end]));
  expect(rex.planted.map((l) => [rex.names[l.root], rex.names[l.knee], rex.names[l.end]])).toEqual([["shank_l", "metatarsus_l", "toes_l"], ["shank_r", "metatarsus_r", "toes_r"]]);
  // The test rig's legs are a hip and a foot, with no knee to bend.
  expect(strider().planted).toEqual([]);
});

for (const id of ["core:rex", "core:trike"]) {
  test(`a ${id.slice(5)} turning a little keeps its feet planted and its trunk as it is posed`, () => {
    const a = of(id), d = drawer(a), legs = d.legs.legs;
    d.draw(START, 0);
    const plain = new Solved(a.rig.bones);
    // An eighth of a radian over a third of a second.
    for (let f = 1; f <= 10; f++) {
      const yaw = f * 0.0125;
      d.draw(START + f, yaw);
      // Posed as it is drawn, with its gait, its legs not fitted.
      creaturePose(a, d.st, START + f, a.rig.a, d.gait);
      solve(a.rig, a.rig.a, plain);
      const p = plain.pos;
      for (const leg of legs) {
        // Where the pose puts the foot, facing as it first did.
        const e = leg.end * 3, want = [p[e]!, p[e + 1]!, p[e + 2]!];
        expect(gap(d.world(leg.end, yaw), want)).toBeLessThan(0.004 * a.rig.mid);
      }
      // Above its legs it is posed as it is hit.
      const under = new Set(a.plantBones);
      for (let b = 0; b < a.rig.bones; b++) if (!under.has(b)) for (let k = 0; k < 3; k++) expect(d.solved.pos[b * 3 + k]!).toBeCloseTo(plain.pos[b * 3 + k]!, 4);
    }
  });
}

test("a trike turning on the spot lifts no two legs side by side at once, and settles", () => {
  const a = of("core:trike"), d = drawer(a), n = d.legs.legs.length;
  let lifts = 0;
  const was = new Array(n).fill(false);
  for (let f = 0; f <= 240; f++) {
    // A quarter turn a second for two seconds, then still.
    d.draw(START + f, (Math.min(f, 60) / 30) * (Math.PI / 4));
    const up = Array.from({ length: n }, (_, i) => d.plant.swing[i]! >= 0);
    for (let i = 0; i < n; i++) {
      if (up[i] && !was[i]) lifts++;
      for (let j = 0; j < n; j++) if (up[i] && up[j] && (d.legs.near[i]! & (1 << j)) !== 0) throw new Error(`legs ${i} and ${j} up at once at frame ${f}`);
      was[i] = up[i];
    }
    for (let k = 0; k < d.solved.pos.length; k++) expect(Number.isFinite(d.solved.pos[k]!)).toBe(true);
  }
  expect(lifts).toBeGreaterThanOrEqual(n);
  expect(d.plant.active).toBe(false);
});
