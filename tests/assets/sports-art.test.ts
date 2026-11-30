import { expect, test } from "bun:test";
import { B_PROP_R, HUMAN } from "../../shared/anim/human.ts";
import { sportsMeshes } from "../../tools/pack/sports.ts";
import { SPORTS } from "../../content/items/sports.ts";
import { iconSubjects } from "../../tools/pack/icons.ts";
import { boundsOf } from "../../tools/pack/lying.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { LOOT_SETS } from "../../content/loot/starter.ts";

test("the basketball fits its collider, held bone and shop shelf", () => {
  const reg = coreRegistry(),
    idx = reg.index.get("core:basketball")!,
    profile = reg.sportBall[idx]!;
  const art = sportsMeshes(),
    held = art.find((m) => m.id === "core:basketball")!;
  const loose = art.find((m) => m.id === "core:basketball/world")!,
    icon = art.find((m) => m.id === "core:basketball/dropped")!;
  expect(held.skeleton).toBe(HUMAN.id);
  expect(new Set(held.lods[0]!.bones)).toEqual(new Set([B_PROP_R]));
  expect(loose.lods[0]!.positions).toEqual(held.lods[0]!.positions);
  expect(new Set(loose.lods[0]!.colors).size).toBeGreaterThan(1);
  expect(loose.lods[1]!.indices.length).toBeLessThan(loose.lods[0]!.indices.length);
  const [lo, hi] = boundsOf(loose.lods[0]!);
  for (let axis = 0; axis < 3; axis++) {
    expect(lo[axis]!).toBeCloseTo(-profile.radius, 2);
    expect(hi[axis]!).toBeCloseTo(profile.radius, 2);
  }
  expect(boundsOf(icon.lods[0]!)[0][1]).toBeCloseTo(0);
  expect(reg.sportItem[reg.sportProp[idx]!]).toBe(idx);
  // A shop counter holds a rack of balls besides its shelf.
  expect(LOOT_SETS["find.sport"]!.entries.flatMap((entry) => entry.items)).toContain("core:basketball");
});

test("the soccer ball keeps dark seams on the edges of its pale panels", () => {
  const art = sportsMeshes(),
    mesh = art.find((m) => m.id === "core:soccer_ball/world")!;
  const { indices, colors } = mesh.lods[0]!;
  expect(new Set(colors).size).toBe(2);
  for (let t = 0; t < indices.length; t += 3) {
    const col = colors[indices[t]!]!;
    if (colors[indices[t + 1]!] !== col || colors[indices[t + 2]!] !== col) throw Error("seam cuts through a panel");
  }
  const present = new Set(art.map((m) => m.id));
  const subjects = iconSubjects(SPORTS, (id) => present.has(id));
  expect(subjects.map((s) => s.mesh)).toEqual(SPORTS.filter((d) => d.type === "item").map((d) => d.id + "/dropped"));
});
