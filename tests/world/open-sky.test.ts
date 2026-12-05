// What a dish sees of the sky (server/open-sky.ts): nine rays from its top, a canopy test for trees that answers alike
// loaded or not, and rechecks only when a piece changes in the chunks its cone stands over.

import { expect, test } from "bun:test";
import type { DeviceView } from "../../server/api/device.ts";
import type { ModuleDef } from "../../server/api/module.ts";
import { TREE_TICKS, skyAt, skyRays } from "../../server/open-sky.ts";
import { CHUNK_SIZE } from "../../shared/coords.ts";
import { writeMap, type MapStatic, type NodeList } from "../../shared/world/mapfile.ts";
import { CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { GONE_FELL, GONE_TAKEN } from "../../shared/world/structures.ts";
import { STRUCT_LIGHT } from "../../shared/world/upkeep.ts";
import { setDown } from "../fixtures/device-kinds.ts";
import { flatMap } from "../fixtures/map.ts";
import type { Harness } from "../fixtures/net.ts";
import { camp, put, send, type Place } from "../kit/kit.ts";

const SIDE = 8;
const MID = (SIDE * CHUNK_SIZE) / 2;
/** A tree beside the spawn, one in the far corner, and a roof of the map's own 4 m up over a square to the west. */
const NEAR_TREE = { x: MID + 20, z: MID + 20 };
const FAR_TREE = { x: 40, z: 40 };
const CITY = { x: MID - 30, z: MID };

function trees(): NodeList {
  const chunks = SIDE * SIDE;
  const at = [NEAR_TREE, FAR_TREE].map((t) => ({ chunk: Math.floor(t.z / CHUNK_SIZE) * SIDE + Math.floor(t.x / CHUNK_SIZE), ...t })).sort((a, b) => a.chunk - b.chunk);
  const first = new Uint32Array(chunks + 1);
  for (let c = 0; c <= chunks; c++) first[c] = at.filter((t) => t.chunk < c).length;
  const off = (v: number): number => Math.round((v % CHUNK_SIZE) * 1024);
  return { kinds: ["core:tree"], first, kind: new Uint8Array(at.length), x: Uint16Array.from(at.map((t) => off(t.x))), z: Uint16Array.from(at.map((t) => off(t.z))), yaw: new Uint16Array(at.length) };
}

let place: Place | null = null;
function skyPlace(): Place {
  if (place) return place;
  const statics: MapStatic[] = [];
  for (const dx of [-3, 0, 3]) for (const dz of [-3, 0, 3]) statics.push({ kind: "core:ceiling", x: CITY.x + dx, y: 4, z: CITY.z + dz, yaw: 0 });
  const map = writeMap(flatMap(SIDE, { id: "test:sky", statics, nodes: [trees()] }));
  return (place = { map, at: () => ({ x: MID, z: MID }) });
}

/** A module that binds the uplink's kinds and looks at the sky, and nothing more. */
function watcher(lines: string[]): ModuleDef {
  return {
    name: "skywatch",
    api: 1,
    setup(m) {
      m.device({ kinds: ["core:uplink", "core:uplink_lit"], sky: true, on: { sky: (d, open, clear, sides) => void lines.push(`${d.id} ${open} ${clear} ${sides}`) } });
    },
  };
}

function skyCamp() {
  const lines: string[] = [];
  const c = camp({ place: skyPlace(), items: { piece_uplink: 4 }, host: { modules: [watcher(lines)] } });
  return { ...c, lines };
}

const dishAt = (h: Harness, ref: number): DeviceView => h.host.devices.at(ref)!;
const answer = (h: Harness, ref: number) => h.host.openSky.answer(dishAt(h, ref).id);
const roof = (h: Harness, x: number, y: number, z: number, team = 0): number => h.world.structs.add(h.reg.index.get("core:ceiling")!, x, y, z, 0, team, 10000);

test("a dish on open ground sees the sky without casting a ray", () => {
  const { h, ada, lines } = skyCamp();
  const rays = skyRays.n;
  const ref = setDown(h, ada, "core:piece_uplink", 0, 4);
  expect(answer(h, ref)).toEqual({ open: true, clear: 9, sides: 0, trees: false });
  expect(skyRays.n).toBe(rays);
  expect(lines).toEqual([`${dishAt(h, ref).id} true 9 0`]);
  expect(dishAt(h, ref).sky).toEqual({ open: true, clear: 9, sides: 0, trees: false });
});

test("a roof 3 m up shuts the sky, and its removal opens it; one 70 m up does not shut it", () => {
  const { h, ada, me } = skyCamp();
  const ref = setDown(h, ada, "core:piece_uplink", 0, 4);
  const d = dishAt(h, ref);
  const low = roof(h, d.x, 3, d.z, me.team);
  h.run(100);
  expect(answer(h, ref)).toEqual({ open: false, clear: 0, sides: 255, trees: false });
  h.world.structs.remove(low, GONE_TAKEN, h.world.tick);
  h.run(100);
  expect(answer(h, ref)!.open).toBe(true);
  const rays = skyRays.n;
  roof(h, d.x, 70, d.z);
  h.run(100);
  expect(answer(h, ref)).toEqual({ open: true, clear: 9, sides: 0, trees: false });
  expect(skyRays.n).toBe(rays + 9);
});

test("a roof over one side blocks the rays leaning that way and names the side", () => {
  const { h, ada } = skyCamp();
  const ref = setDown(h, ada, "core:piece_uplink", 0, 4);
  const d = dishAt(h, ref);
  // 20 m up, from 1 m to 7 m north of the dish and 3 m to each side: the north ray and the two beside it.
  for (const dx of [-1.5, 1.5]) for (const dz of [2.5, 5.5]) roof(h, d.x + dx, 20, d.z + dz);
  h.run(100);
  expect(answer(h, ref)).toEqual({ open: false, clear: 6, sides: 0b10000011, trees: false });
});

test("a roof brought down at once, as a collapse does, opens the sky", () => {
  const { h, ada } = skyCamp();
  const ref = setDown(h, ada, "core:piece_uplink", 0, 4);
  const d = dishAt(h, ref);
  const refs = [-3, 0, 3].flatMap((dx) => [-3, 0, 3].map((dz) => roof(h, d.x + dx, 5, d.z + dz)));
  h.run(100);
  expect(answer(h, ref)!.open).toBe(false);
  expect(h.world.structs.removeMany(Uint32Array.from(refs), refs.length, GONE_FELL, d.x, 5, d.z, h.world.tick)).toBe(9);
  h.run(100);
  expect(answer(h, ref)).toEqual({ open: true, clear: 9, sides: 0, trees: false });
});

test("a piece of the map's own over a dish shuts its sky", () => {
  const { h, ada } = skyCamp();
  put(h, ada, { x: CITY.x, z: CITY.z - 3 });
  const ref = setDown(h, ada, "core:piece_uplink", 0, 3);
  expect(answer(h, ref)!.open).toBe(false);
  expect(answer(h, ref)!.clear).toBe(0);
});

test("trees over a dish shut its sky whether their chunk is loaded or not", () => {
  const { h, ada } = skyCamp();
  const field = h.world.nodeField!;
  const chunkOf = (t: { x: number; z: number }): number => Math.floor(t.z / CHUNK_SIZE) * SIDE + Math.floor(t.x / CHUNK_SIZE);
  h.run(100);
  expect([field.isLoaded(chunkOf(NEAR_TREE)), field.isLoaded(chunkOf(FAR_TREE))]).toEqual([true, false]);
  const ask = (t: { x: number; z: number }) => skyAt(h.world, t.x + 1, 1, t.z);
  expect([ask(NEAR_TREE), ask(FAR_TREE)].map((a) => [a.open, a.trees])).toEqual([[false, true], [false, true]]);
  // Clear of both, and the far one asked again once its chunk is loaded: the same answers.
  expect(skyAt(h.world, MID, 1, MID - 20).open).toBe(true);
  put(h, ada, { x: FAR_TREE.x + 6, z: FAR_TREE.z + 6 });
  h.run(200);
  expect(field.isLoaded(chunkOf(FAR_TREE))).toBe(true);
  expect([ask(FAR_TREE).open, ask(FAR_TREE).trees]).toEqual([false, true]);
});

test("a dish's own piece is left out of its rays", () => {
  const { h, ada } = skyCamp();
  const ref = setDown(h, ada, "core:piece_uplink", 0, 4);
  const d = dishAt(h, ref);
  // From inside its panel: its own boxes are passed over only when named.
  expect(skyAt(h.world, d.x, d.y + 0.3, d.z, ref).open).toBe(true);
  expect(skyAt(h.world, d.x, d.y + 0.3, d.z).open).toBe(false);
});

test("nothing is checked over 600 idle ticks, lit or not", () => {
  const { h, ada } = skyCamp();
  const ref = setDown(h, ada, "core:piece_uplink", 0, 4);
  setDown(h, ada, "core:piece_uplink", 4, 0);
  h.host.items.mint(h.host.fixtures.ensure(ref), h.reg.index.get("core:element")!, 2);
  expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_LIGHT)))).toBe(RESULT_OK);
  h.run(500);
  const sky = h.host.openSky;
  const [checks, rays] = [sky.checks, skyRays.n];
  for (let i = 0; i < 600; i++) h.server.tick();
  expect([sky.checks - checks, skyRays.n - rays]).toEqual([0, 0]);
});

test("a lit dish asks of its trees again every five minutes, and a dark one does not", () => {
  const { h, ada } = skyCamp();
  const lit = setDown(h, ada, "core:piece_uplink", 0, 4);
  setDown(h, ada, "core:piece_uplink", 4, 0);
  h.host.items.mint(h.host.fixtures.ensure(lit), h.reg.index.get("core:element")!, 2);
  expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(lit), w.u8(STRUCT_LIGHT)))).toBe(RESULT_OK);
  h.run(500);
  const sky = h.host.openSky;
  const checks = sky.checks;
  for (let i = 0; i < TREE_TICKS + 10; i++) h.server.tick();
  expect(sky.checks - checks).toBe(1);
});
