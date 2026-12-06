import { expect, test } from "bun:test";
import { ContactDetails } from "../../client/core/contact-details-late.ts";
import type { AppFrame } from "../../client/core/frame.ts";
import type { Impacts } from "../../client/core/impacts-late.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { GRIND } from "../../shared/sim/skate-state.ts";
import { artTest } from "../fixtures/needs-art.ts";
import { corePack } from "../fixtures/pack.ts";
import { flatWorld } from "../fixtures/world.ts";

function scene() {
  const world = flatWorld(), reg = world.reg, remote = new RemoteSample(), pack = corePack();
  const puffs: number[][] = [], hits: number[][] = [];
  const effects = pack.header.details!.effects;
  const effectOf = (id: string): number => effects.findIndex(e => e.id === id);
  const details = { effectOf, burst: (...args: number[]) => puffs.push(args) };
  const tier = { name: "high" };
  const f = { remote, world, reg, pack, scene: { details, assets: { tier } }, cam: { x: 20, y: 1.6, z: 20 },
    bx: 20, by: 0, bz: 20, sceneMs: 0, session: { own: {}, ownHandle: 0, events: [], impacts: [] } } as unknown as AppFrame;
  const contacts = new ContactDetails(f);
  const impacts = { melee: (...args: number[]) => hits.push(args) } as unknown as Impacts;
  const frame = () => { f.sceneMs += 100; contacts.frame(f, impacts, false); };
  const place = (i: number, kind: string, x: number, z: number, y = 0) => {
    remote.count = Math.max(i + 1, remote.count);
    remote.id[i] = i + 1; remote.gen[i] = 1;
    remote.kind[i] = world.kind(kind); remote.x[i] = x; remote.y[i] = y; remote.z[i] = z;
    remote.vehicleGrounded[i] = 1;
  };
  return { f, frame, place, puffs, hits, remote, world, effectOf, tier };
}

artTest("a running survivor scuffs soil and lands once on high", () => {
  const { frame, place, puffs, remote, world, effectOf, tier } = scene();
  const st = new AnimState();
  place(0, "core:survivor", 20, 20);
  st.speed = 9;
  remote.anim[0] = st.pack();
  frame();
  remote.z[0] = 21.5; frame();
  expect(puffs.map(p => p[0])).toEqual([effectOf("core:details/sand_kick")]);
  st.grounded = false;
  remote.anim[0] = st.pack(); frame();
  st.grounded = true;
  remote.anim[0] = st.pack(); frame(); frame();
  expect(puffs.map(p => p[0])).toEqual([effectOf("core:details/sand_kick"), effectOf("core:details/scuff")]);
  world.hf.tint.fill(1);
  remote.z[0] = 23; frame();
  world.hf.tint.fill(0);
  tier.name = "medium";
  remote.z[0] = 24.5; frame();
  expect(puffs.length).toBe(2);
});

artTest("tyres throw soil and smoke on skids, and metal truck grinds spark", () => {
  const { frame, place, puffs, remote, world, effectOf } = scene();
  place(0, "core:compact", 20, 20);
  remote.tyreSpeed[0] = 8;
  frame(); frame();
  expect(puffs.map(p => p[0])).toEqual([effectOf("core:details/scuff")]);
  expect(puffs[0]![1]).not.toBe(20);
  world.hf.tint.fill(1);
  frame(); frame();
  expect(puffs.length).toBe(1);
  remote.tyreSlip[0] = 4;
  frame(); frame();
  expect(puffs.at(-1)![0]).toBe(effectOf("core:details/blast_smoke"));
  remote.vehicleGrounded[0] = 0;
  const beam = world.kind("core:beam_metal"), line = world.reg.parts.grindLine![beam]![0]!;
  const a = line[0]!, b = line[1]!;
  world.structs.add(beam, 24, 1, 20, 0, 0, 100);
  place(1, "core:zzzzzskateboard", 24 + (a[0] + b[0]) / 2, 20 + (a[2] + b[2]) / 2, 1 + a[1]);
  remote.vehicleGear[1] = GRIND; remote.yaw[1] = Math.atan2(b[0] - a[0], b[2] - a[2]);
  frame(); frame();
  expect(puffs.map(p => p[0])).toEqual([effectOf("core:details/scuff"), effectOf("core:details/blast_smoke"), effectOf("core:details/blast_sparks")]);
});

test("a flesh puff follows the reported contact on the same generation", () => {
  const { frame, place, f, hits } = scene();
  place(0, "core:survivor", 20, 21);
  const hit = { id: 1, generation: 1, bone: 2, x: .125, y: 1.25, z: -.25, dx: 0, dy: 0, dz: 1, strength: .5, kind: 1 };
  f.session.impacts.push(hit, { ...hit, generation: 2 }, { ...hit, x: undefined });
  frame();
  expect(hits.map(h => h.slice(0, 4))).toEqual([[0, 20.125, 1.25, 20.75]]);
});
