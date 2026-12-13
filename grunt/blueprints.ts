// The library: layouts that show how bases are built here, to build as they are or to start a design from. Each is
// written as the Director would write one (grunt/layout.ts). The front is the south side by habit: a build turns it to
// face where it is asked. Add to it freely; tests compile every entry.

import { type BasePiece, baseLayout, compoundLayout, vaultLayout } from "../shared/autopilot/base.ts";
import type { Layout } from "./layout.ts";

export const HOME_STAGES = ["first_store", "home_3x3", "home_5x5", "home_6x6", "vault_room", "perimeter"];

/** Build each wall on the way past. The frame stays just before its door. */
function wallsInOrder(tier: "stone" | "metal") {
  const plan = baseLayout(tier);
  const x = tier === "stone" ? 1 : 0.5, z = x - 2;
  const angle = (p: BasePiece) => Math.atan2(p.cell[1] - z + (p.side === "s" ? 0.5 : p.side === "n" ? -0.5 : 0),
    p.cell[0] - x + (p.side === "e" ? 0.5 : p.side === "w" ? -0.5 : 0));
  for (let i = 0; i < plan.length; i++) {
    if (!plan[i]!.side) continue;
    let end = i;
    while (plan[end]?.side) end++;
    plan.splice(i, end - i, ...plan.slice(i, end).sort((a, b) => angle(a) - angle(b)));
    i = end - 1;
  }
  return plan;
}

export const BLUEPRINTS: Record<string, Layout> = {
  first_store: {
    about: "A box on the first foundation of the home.",
    rooms: [], extra: [{ form: "foundation", cell: [0, 0], level: 0 }, { form: "thing", cell: [0, 0], item: "storage_box", level: 0 }],
  },
  home_3x3: { about: "A wooden home with a box and a fire.", tier: "wood", rooms: [], extra: baseLayout("wood") },
  home_5x5: { about: "Two stone storeys with stairs in the east wing.", tier: "stone", rooms: [], extra: wallsInOrder("stone") },
  home_6x6: { about: "A larger metal home around the original rooms.", tier: "metal", rooms: [], extra: wallsInOrder("metal") },
  vault_room: { about: "A vault inside the original room.", tier: "metal", rooms: [], extra: vaultLayout() },
  perimeter: { about: "A walled yard with a gate and a paved entrance.", tier: "metal", rooms: [], extra: compoundLayout() },
  hut_2x2: {
    about: "The first shelter: one room, a door at the front. Any tier, thatch included.",
    rooms: [{ at: [0, 0], size: [2, 2], doors: ["s0"] }],
  },
  shed_2x1: {
    about: "A store for boxes: one narrow room with a door on its long side. Any tier.",
    rooms: [{ at: [0, 0], size: [2, 1], doors: ["s1"] }],
  },
  house_3x3: {
    about: "A home: one 3 by 3 room, the door in the middle of the front, a window each side. Not thatch (no windows).",
    rooms: [{ at: [0, 0], size: [3, 3], doors: ["s1"], windows: ["e1", "w1"] }],
  },
  longhouse_2x5: {
    about: "Two rooms in a row: a 2 by 3 hall at the back and a 2 by 2 porch room, a door between them and one at the front.",
    rooms: [
      { at: [0, 0], size: [2, 3], windows: ["w1", "e1"] },
      { at: [0, 3], size: [2, 2], doors: ["n0", "s1"] },
    ],
  },
  l_house: {
    about: "An L of one open space: a 3 by 2 main room with a 2 by 2 wing off its west end, open between them.",
    rooms: [
      { at: [0, 0], size: [3, 2], doors: ["e1"], windows: ["n1"] },
      { at: [0, 2], size: [2, 2], open: ["n"], windows: ["w1"] },
    ],
  },
  workshop_4x3: {
    about: "A work shed open at the front for crafting stations and dinos: walls on three sides, roofed. Not thatch (pillars).",
    rooms: [{ at: [0, 0], size: [4, 3], open: ["s"] }],
    pillars: [{ at: [1, 3] }, { at: [3, 3] }],
  },
  house_3x3_two_storey: {
    about: "A 3 by 3 house of two storeys: stairs in the north-east corner, the door at the front, windows upstairs. Not thatch.",
    rooms: [{ at: [0, 0], size: [3, 3], height: 2, doors: ["s1"], windows: ["1:s0", "1:s2", "1:e1", "1:w1"] }],
    stairs: [{ at: [2, 0], up: "w" }],
  },
  tower_2x2: {
    about: "A lookout: 2 by 2, three storeys, stairs up each, open-topped. Not thatch.",
    rooms: [
      { at: [0, 0], size: [2, 2], height: 2, doors: ["s0"], windows: ["1:n0", "1:e1", "1:s1", "1:w0"] },
      { at: [0, 0], size: [2, 2], level: 2, roofless: true, windows: ["n0", "n1", "e0", "e1", "s0", "s1", "w0", "w1"] },
    ],
    stairs: [{ at: [1, 0], level: 0, up: "w" }, { at: [0, 1], level: 1, up: "e" }],
  },
  starter_base: {
    about: "A first base: the 2 by 2 hut with a storage box and a campfire set in it. Any tier. The bed is its own goal: it costs hide.",
    rooms: [{ at: [0, 0], size: [2, 2], doors: ["s0"] }],
    furnish: [{ item: "storage_box", cell: [0, 0], spot: "n" }, { item: "campfire", cell: [1, 1] }],
  },
  storage_room: {
    about: "A store: a 2 by 3 room with vaults along its walls and a door at the front. Vaults are stone work.",
    rooms: [{ at: [0, 0], size: [2, 3], doors: ["s0"] }],
    furnish: [{ item: "vault", cell: [0, 0], spot: "w" }, { item: "vault", cell: [1, 0], spot: "e" }, { item: "vault", cell: [0, 1], spot: "w" }, { item: "vault", cell: [1, 1], spot: "e" }],
  },
  two_room_house: {
    about: "A 3 by 2 hall and a 2 by 2 room off it through a door, with stairs up to an open loft with railings over the hall.",
    rooms: [
      { at: [0, 0], size: [3, 2], doors: ["s1"], windows: ["w0"] },
      { at: [3, 0], size: [2, 2], doors: ["w0"], windows: ["e0"] },
      { at: [0, 0], size: [2, 2], level: 1, roofless: true, railings: true },
    ],
    stairs: [{ at: [0, 1], up: "n" }],
  },
  fenced_compound: {
    about: "A 6 by 6 fenced compound with a gate at the front for creatures, and a 2 by 2 hut with a storage box inside.",
    rooms: [{ at: [2, 1], size: [2, 2], doors: ["s0"] }],
    fences: [{ at: [0, 0], size: [6, 6], gates: ["s2"] }],
    furnish: [{ item: "storage_box", cell: [2, 1], spot: "n" }],
  },
  watchtower: {
    about: "A 2 by 2 tower of two storeys under a sloped roof: a ladder up inside, and a hatch out onto the roof.",
    rooms: [{ at: [0, 0], size: [2, 2], height: 2, doors: ["s0"], windows: ["1:n0", "1:e1", "1:s1", "1:w0"], roof: "sloped", hatches: [[1, 1]] }],
    stairs: [{ at: [0, 0], up: "s", kind: "ladder" }],
  },
  base_4x4: {
    about: "A solid base: one 4 by 4 room with a door at the front, two storage boxes and a campfire inside. Any tier. Build it again in a higher tier with replace: true to upgrade it. The bed is its own goal: it costs hide.",
    rooms: [{ at: [0, 0], size: [4, 4], doors: ["s1"] }],
    furnish: [
      { item: "storage_box", cell: [0, 0], spot: "n" }, { item: "storage_box", cell: [1, 0], spot: "n" },
      { item: "campfire", cell: [2, 2] },
    ],
  },
  walled_yard: {
    about: "A 5 by 5 walled yard with a 3 by 2 house against its back wall: a gate in the front wall, the house door into the yard.",
    rooms: [
      { at: [0, 0], size: [5, 5], roofless: true, doors: ["s2"] },
      { at: [1, 0], size: [3, 2], doors: ["s1"], windows: ["e0", "w0"] },
    ],
  },
};
