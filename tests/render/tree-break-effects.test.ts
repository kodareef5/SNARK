import { expect, test } from "bun:test";
import { NodeShakes } from "../../client/core/node-shakes-late.ts";
import { Impacts, type HarvestAction } from "../../client/core/impacts-late.ts";
import { NODE_BUFFERS } from "../../client/core/render/passes/near-store.ts";
import { INSTANCE_BYTES } from "../../shared/pack/pack.ts";
import { nodeForms } from "../../shared/world/nodes.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { corePack } from "../fixtures/pack.ts";
import { Details } from "../../client/core/details/details.ts";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { FramePacket } from "../../client/core/render/packet.ts";
import { RemoteSample } from "../../client/core/session.ts";
import { effectOf, type PackDetails } from "../../shared/pack/details.ts";
import { defaultPalette } from "../../shared/pack/palette.ts";
import { parseMap, writeMap } from "../../shared/world/mapfile.ts";
import { createMapWorld } from "../../server/world.ts";
import { coreRegistry, flatWorld } from "../fixtures/world.ts";
import { flatMap } from "../fixtures/map.ts";

const reg = coreRegistry(), tree = reg.index.get("core:tree")!;
const dust: PackDetails = { atlas: { offset: 0, side: 128 }, inputs: "test", pictures: [{ id: "test:particle", cell: 0, regions: [-1, -1], grey: 1, flat: 1 }],
  effects: [effectOf("test:dust", { pictures: ["particle"], count: 4, shape: { sphere: .3 }, life: .5, size: .15, colour: [150, 110, 70], speed: 1, gravity: 1, reach: 40, pass: "blend" }, () => 0)], sheets: [] };

test("tree break feedback uses bounded short-lived authored particles without requiring a creature rig", () => {
  const world = createMapWorld(reg, parseMap(writeMap(flatMap(2))));
  const details = new Details(reg, dust, defaultPalette(), () => null), remote = new RemoteSample(), cam = new Camera(), packet = new FramePacket();
  cam.x = 64; cam.y = 1.5; cam.z = 60; cam.aspect = 16 / 9; cam.update();
  const tier = tierOf("lowpoly");
  const frame = (tick: number) => { remote.tick = tick; packet.detailCount = 0; details.frame(packet, cam, remote, [], [], null, world.hf, tier, tick / 30 * 1000, world); };
  details.nodeBreak(tree, 7, 64, 0, 64, 0, 1); frame(0);
  expect(details.pool.count).toBeGreaterThan(0); expect(details.pool.count).toBeLessThanOrEqual(10);
  for (let i = 0; i < details.pool.count; i++) { expect(details.pool.y[i]!).toBeGreaterThan(0); expect(details.pool.end[i]!).toBeLessThanOrEqual(.5); }
  for (let tick = 1; tick <= 30; tick++) frame(tick);
  expect(details.pool.count).toBe(0);
  details.nodeBreak(tree, 8, 64, 0, 200, 31, 1); details.nodeBreak(reg.index.get("core:rock")!, 9, 64, 0, 64, 31, 1); frame(31);
  expect(details.pool.count).toBe(0);
  for (let i = 0; i < 800; i++) details.nodeBreak(tree, i, 64, 0, 64, 32, 1);
  frame(32); expect(details.pool.count).toBeLessThanOrEqual(24 * 10); expect(details.pool.count).toBeLessThanOrEqual(tier.details.pool);
});

test("picking and depleting plants and rocks have their own particle caps", () => {
  const world = flatWorld(), pack = corePack(), tier = tierOf("medium");
  const details = new Details(reg, pack.header.details, pack.palette, () => null);
  const cam = new Camera(), packet = new FramePacket();
  cam.x = 64; cam.y = 1.5; cam.z = 62; cam.update();
  details.frame(packet, cam, null, [], [], null, world.hf, tier, 1000, world);
  const impacts = new Impacts(reg, { cam, tier, details, world });
  const count = (kind: string, action: HarvestAction): number => {
    const from = details.pool.count;
    impacts.blow(reg.index.get(`core:${kind}`)!, 0, 64, 1, 64, 0, 1, 0, 1000, true, action);
    return details.pool.count - from;
  };
  const picked = count("bush", "pick"), stripped = count("bush", "deplete");
  expect(picked).toBeGreaterThanOrEqual(7);
  expect(picked).toBeLessThanOrEqual(10);
  expect(stripped).toBeGreaterThan(picked);
  expect(stripped).toBeLessThanOrEqual(18);
  const crumble = count("rock", "deplete");
  expect(crumble).toBeGreaterThanOrEqual(10);
  expect(crumble).toBeLessThanOrEqual(17);
  expect(count("tree", "deplete")).toBe(0);
  expect(count("bush", "regrow")).toBe(4);
});

test("a hit sways only its tree crown or plant slot for 150 ms", () => {
  const flat = flatWorld(), forms = nodeForms(reg);
  const world = { ...flat, nodes: new StructureStore(flat.dims, forms.halfX, forms.halfY, forms.halfZ, forms.soft, forms.parts) };
  const put = (name: string, x: number): number => world.nodes.add(forms.first[reg.index.get(`core:${name}`)!]!, x, 0, 4, 0, 0, 1);
  const trunk = put("tree", 2), plant = put("bush", 3), rock = put("rock", 4);
  const data = new Uint8Array(3 * INSTANCE_BYTES), places = new Float32Array(data.buffer);
  const batch = { data, places, at: Int32Array.of(0, 1, 2), slots: Uint16Array.of(0, 1, 2), uploaded: true };
  const shakes = new NodeShakes(reg, world, new Map([[NODE_BUFFERS, batch]]));
  const p = new FramePacket();
  shakes.add(trunk, 1, 0, 400);
  shakes.add(plant, 1, 0, 400);
  shakes.add(rock, 1, 0, 400);
  shakes.write(400, p);
  expect(p.uploads.map(u => [u.from, u.bytes])).toEqual([[0, INSTANCE_BYTES], [INSTANCE_BYTES, INSTANCE_BYTES]]);
  expect(data[18]).not.toBe(0);
  expect(places[0]).toBe(0);
  expect(places[5]).toBeCloseTo(2.91);
  expect(world.nodes.chunks[0]!.x[plant & 65535]).toBe(3);
  expect(p.drawCount).toBe(0);
  p.beginFrame();
  shakes.write(550, p);
  expect(data[18]).toBe(0);
  expect(places[5]).toBe(3);
  p.beginFrame();
  shakes.write(551, p);
  expect(p.uploads.length).toBe(0);
});
