import type { ClientSession } from "../../client/core/session.ts";
import { BOX_SELF, CMD_MOVE, CMD_SELECT } from "../../shared/net/protocol.ts";
import { BTN_PRIMARY } from "../../shared/sim/character.ts";
import { capsuleFree } from "../../shared/world/collide.ts";
import { frameKey } from "../../shared/coords.ts";
import { formOf, mix, nodeForms, type NodeSpot } from "../../shared/world/nodes.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "./map.ts";
import type { Harness, Pilot } from "./net.ts";
import { coreRegistry } from "./world.ts";

export interface Found extends NodeSpot {
  chunk: number;
  index: number;
}

/** Sorted nearest to (x, z) first. */
export function nodesOf(h: Harness, id: string, x: number, z: number): Found[] {
  const field = h.world.nodeField!;
  const kind = h.reg.index.get(id)!;
  const out: Found[] = [];
  const spot: NodeSpot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 };
  for (let chunk = 0; chunk < h.world.dims.chunksX * h.world.dims.chunksZ; chunk++) {
    for (let index = 0; index < field.source.perChunk; index++) {
      field.source.at(chunk, index, spot);
      if (spot.kind === kind) out.push({ ...spot, chunk, index });
    }
  }
  return out.sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
}

/**
 * `s` must have cheats. Teleports it to dry open ground `distance` metres from the spot, facing it: a node's middle, half way
 * up its boxes. Returns false if there is nowhere to stand.
 */
export function standFacing(h: Harness, s: ClientSession, pilot: Pilot, at: { x: number; y: number; z: number; form?: number }, distance = 1.5): boolean {
  const p = h.reg.move[h.reg.index.get("core:survivor")!]!;
  for (let k = 0; k < 16; k++) {
    const a = (k * Math.PI) / 8;
    const x = at.x - Math.sin(a) * distance;
    const z = at.z - Math.cos(a) * distance;
    const y = h.world.hf.heightAt(x, z);
    if (y < h.world.hf.seaLevel + 0.2 || Math.abs(y - h.world.hf.heightAt(at.x, at.z)) > 0.8 || !capsuleFree(h.world, x, y, z, p.radius, p.height)) continue;
    // The server refuses a place inside a node of a chunk nobody holds, which the world here does not have.
    if (!h.say(s, `tp ${x.toFixed(3)} ${z.toFixed(3)}`).some((line) => line.startsWith("at "))) continue;
    pilot.yaw = a;
    const middle = at.form === undefined ? at.y : at.y + h.world.nodeField!.forms.halfY[at.form]! / 2;
    pilot.pitch = Math.atan2(middle - (y + 1.62), distance);
    h.run(200);
    return true;
  }
  return false;
}

/** Holds the primary button for exactly `n` swings. The first lands at once and the rest are `swingTicks` apart. */
export function swing(h: Harness, pilot: Pilot, n: number, swingTicks: number): void {
  pilot.buttons |= BTN_PRIMARY;
  h.run(((swingTicks * n - 5) * 1000) / 30);
  pilot.buttons &= ~BTN_PRIMARY;
  h.run(700);
}

/** Moves an item the survivor carries to a hotbar slot and selects it, as a player does. Returns the slot as an index into the whole inventory. */
export function takeInHand(h: Harness, s: ClientSession, item: number, hotbar = 0): number {
  const inv = s.inventory!;
  const to = inv.hotbar + hotbar;
  const from = inv.item.indexOf(item);
  if (from < 0) throw new Error("the survivor does not carry that");
  if (from !== to) {
    s.command(CMD_MOVE, (w) => {
      w.bits(BOX_SELF, 1);
      w.varint(from);
      w.bits(BOX_SELF, 1);
      w.varint(to);
      w.u16(0);
      w.u16(item);
    });
  }
  s.command(CMD_SELECT, (w) => w.u8(hotbar));
  h.run(200);
  return to;
}

/** A tree, a rock and a bush stand eight metres apart along the north side of the range. */
export function harvestRange(): Uint8Array<ArrayBuffer> {
  return writeMap(flatMap(4, { nodes: [{
    kinds: ["core:tree", "core:rock", "core:bush"],
    first: Uint32Array.from({ length: 17 }, (_, c) => c > 10 ? 3 : 0),
    kind: Uint8Array.of(0, 1, 2), x: Uint16Array.of(8192, 16384, 24576),
    z: new Uint16Array(3).fill(8192), yaw: new Uint16Array(3),
  }] }));
}

/** The chunk the grove stands in, and its rows of six by kind, north to south. The last row is one of each kind. */
export const GROVE_CHUNK = 5;
const GROVE_ROWS = [Array(6).fill("core:palm"), Array(6).fill("core:tree"), Array(6).fill("core:palm"), ["core:fig", "core:oak", "core:mangrove", "core:tree", "core:rock", "core:bush"]] as string[][];

/**
 * Flat ground of 4 by 4 chunks with a grove in one chunk: 24 nodes 8 m apart, slot `row * 6 + column`. The spawn point
 * is 20 m south of the last row, too far to keep a tree from growing back.
 */
export function grove(): Uint8Array<ArrayBuffer> {
  const kinds = [...new Set(GROVE_ROWS.flat())], rows = GROVE_ROWS.flat();
  return writeMap(flatMap(4, {
    nodes: [{
      kinds,
      first: Uint32Array.from({ length: 17 }, (_, c) => (c > GROVE_CHUNK ? rows.length : 0)),
      kind: Uint8Array.from(rows, (id) => kinds.indexOf(id)),
      x: Uint16Array.from(rows, (_, k) => (8 + (k % 6) * 8) * 1024),
      z: Uint16Array.from(rows, (_, k) => (8 + Math.floor(k / 6) * 8) * 1024),
      // Turned by its slot, so the palms are of several variants and sizes.
      yaw: Uint16Array.from(rows, (_, k) => k * 2749),
    }],
    spawns: [{ name: "Grove", x: 64 + 28, z: 64 + 52, yaw: 0 }],
  }));
}

/** The chunk a wood stands in, the metres of its corner, and where a survivor spawns in it, looking north. */
export const WOOD_CHUNK = 10;
export const WOOD_CORNER = 128;
export const WOOD_SPAWN = { x: 160, z: 157 };

/** A node of a wood: its kind, and where it stands in metres on the map. */
export interface WoodNode {
  kind: string;
  x: number;
  z: number;
  yaw?: number;
  /** The variant it grows as, by its place in its kind's list: its turn is then found for it, and `yaw` is not read. */
  variant?: number;
  /** With a variant, the step of its kind's sizes it grows at. The largest where not given. */
  step?: number;
}

const WOOD_DIMS = { chunksX: 4, chunksZ: 4 };

/** The turn that makes the node in slot `index` grow as its variant and size, as a listed node's form is drawn (mapfile.ts). */
function turnFor(n: WoodNode, index: number): number {
  const reg = coreRegistry(), forms = nodeForms(reg), kind = reg.index.get(n.kind)!, steps = forms.steps[kind]!;
  const want = forms.first[kind]! + n.variant! * steps + (n.step ?? steps - 1);
  const place = Math.round((n.x - WOOD_CORNER) * 1024) | (Math.round((n.z - WOOD_CORNER) * 1024) << 16);
  for (let yaw = 0; yaw < 65536; yaw++) if (formOf(forms, kind, mix(frameKey(WOOD_DIMS, WOOD_CHUNK) * 256 + index, place, yaw)) === want) return yaw;
  throw new Error(`no turn makes a ${n.kind} at ${n.x}, ${n.z} variant ${n.variant}`);
}

/**
 * Flat ground of 4 by 4 chunks with the listed nodes, 256 at most, all in the one chunk WOOD_CHUNK: its corner is at
 * (128, 128) and it is 64 m wide. A node's slot is its place in the list. The spawn point is WOOD_SPAWN.
 */
export function wood(nodes: readonly WoodNode[]): Uint8Array<ArrayBuffer> {
  const kinds = [...new Set(nodes.map((n) => n.kind))];
  for (const n of nodes) if (n.x < WOOD_CORNER || n.x >= WOOD_CORNER + 64 || n.z < WOOD_CORNER || n.z >= WOOD_CORNER + 64) throw new Error(`a wood's node at ${n.x}, ${n.z} is outside its chunk`);
  return writeMap(flatMap(4, {
    nodes: [{
      kinds,
      first: Uint32Array.from({ length: 17 }, (_, c) => (c > WOOD_CHUNK ? nodes.length : 0)),
      kind: Uint8Array.from(nodes, (n) => kinds.indexOf(n.kind)),
      x: Uint16Array.from(nodes, (n) => Math.round((n.x - WOOD_CORNER) * 1024)),
      z: Uint16Array.from(nodes, (n) => Math.round((n.z - WOOD_CORNER) * 1024)),
      yaw: Uint16Array.from(nodes, (n, k) => (n.variant === undefined ? (n.yaw ?? k * 2749) : turnFor(n, k))),
    }],
    spawns: [{ name: "Wood", ...WOOD_SPAWN, yaw: 0 }],
  }));
}

/** The wood's node in a slot. */
export function woodNode(h: Harness, index: number): Found {
  const spot: NodeSpot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 };
  h.world.nodeField!.source.at(WOOD_CHUNK, index, spot);
  return { ...spot, chunk: WOOD_CHUNK, index };
}

/** The grove's node in a slot. */
export function groveNode(h: Harness, index: number): Found {
  const spot: NodeSpot = { kind: 0, form: 0, x: 0, y: 0, z: 0, yaw: 0 };
  h.world.nodeField!.source.at(GROVE_CHUNK, index, spot);
  return { ...spot, chunk: GROVE_CHUNK, index };
}
