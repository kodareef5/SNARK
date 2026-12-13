// The server sends one bit. Only a generator the player can already see supplies a position.
import { TICK_RATE } from "../../shared/coords.ts";
import { Found, type StructureStore } from "../../shared/world/structures.ts";
import type { ClientSession } from "./session.ts";

export interface GeneratorSpot {
  placed: boolean;
  x: number;
  y: number;
  z: number;
  strength: number;
  beat: number;
}

const SEARCH = 32;
const nearby = new WeakMap<StructureStore, { at: number; ref: number; kind: number; spot: GeneratorSpot }>();
const rows = new Found();

function closest(store: StructureStore, kind: number, x: number, y: number, z: number): number {
  const n = store.query(x - SEARCH, z - SEARCH, x + SEARCH, z + SEARCH, rows, y - SEARCH, y + SEARCH);
  let best = SEARCH * SEARCH, ref = -1;
  for (let i = 0; i < n; i++) {
    const id = rows.refs[i]!, t = store.chunks[Math.floor(id / 65536)], slot = id & 65535;
    if (!t || t.kind[slot] !== kind || t.concealed?.has(slot)) continue;
    const dx = t.x[slot]! - x, dy = t.y[slot]! - y, dz = t.z[slot]! - z;
    const d = dx * dx + dy * dy + dz * dz;
    if (d < best) { best = d; ref = id; }
  }
  return ref;
}

/** Shared by sound and light. A withdrawal or a chunk leaving sight takes effect immediately. */
export function generatorNear(s: ClientSession): GeneratorSpot | null {
  const store = s.world?.structs;
  if (!s.tekHum || !store || !s.place) return null;
  let known = nearby.get(store);
  if (!known) {
    known = {
      kind: s.registry.index.get("core:tek_generator_lit") ?? -1, at: -Infinity, ref: -1,
      spot: { placed: false, x: 0, y: 0, z: 0, strength: 0, beat: 0 },
    };
    nearby.set(store, known);
  }
  const { x, y, z } = s.own;
  if (s.tickClock - known.at >= TICK_RATE / 4 || s.tickClock < known.at) {
    known.at = s.tickClock;
    known.ref = closest(store, known.kind, x, y, z);
  }
  const { ref, spot } = known, t = store.chunks[Math.floor(ref / 65536)], slot = ref & 65535;
  spot.beat = (0.5 + 0.5 * Math.cos(s.tickClock * Math.PI / TICK_RATE)) ** 6;
  if (t && t.kind[slot] === known.kind && !t.concealed?.has(slot)) {
    const d = Math.hypot(t.x[slot]! - x, t.y[slot]! - y, t.z[slot]! - z);
    if (d <= SEARCH) {
      spot.placed = true;
      spot.x = t.x[slot]!;
      spot.y = t.y[slot]! + 0.05;
      spot.z = t.z[slot]!;
      spot.strength = 1 - 0.85 * Math.min(1, d / SEARCH);
      return spot;
    }
  }
  known.ref = -1;
  spot.placed = false;
  spot.x = spot.y = spot.z = 0;
  spot.strength = 0.4;
  return spot;
}
