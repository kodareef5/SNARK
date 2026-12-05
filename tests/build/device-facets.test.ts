// The device, powers and mount facets of a structure kind: what content may say, and the device column it fills.
import { expect, test } from "bun:test";
import { CORE_CONTENT } from "../../content/core.ts";
import type { Def, StructureDef } from "../../shared/content/defs.ts";
import { compileContent } from "../../shared/content/registry.ts";

const box = { type: "structure", mesh: "box", half: [1, 0.5, 1], color: 3, hp: 1000 } as const;
const MOUNT = { weapon: "core:rifle_assault", ammo: "core:round_advanced_rifle", period: 21, rounds: 1, pivot: [0, 0.5, 0], muzzle: [0, 0.6, 0.4], head: "core:turret_head", turn: 3, intercepts: true } as const;

const kinds = (defs: readonly StructureDef[]) => {
  const out = compileContent([...CORE_CONTENT, ...(defs as readonly Def[])]);
  return { errors: out.errors.filter((e) => e.includes("test:")), reg: out.registry };
};

test("a device, a generator and a turret compile, and a device kind fills its column", () => {
  const { errors, reg } = kinds([
    { ...box, class: "container", id: "test:pad", slots: 0, device: { use: "Teleport", clear: { radius: 12, height: 12 } } },
    { ...box, class: "station", id: "test:generator", lights: "test:generator_lit", powers: { radius: 60 }, device: { use: "Power" } },
    { ...box, class: "station", id: "test:generator_lit", lights: "test:generator", lit: true, powers: { radius: 60 }, device: { use: "Power" } },
    { ...box, class: "defence", id: "test:turret", device: { use: "Set" }, mount: MOUNT },
  ] as StructureDef[]);
  expect(errors).toEqual([]);
  expect(reg!.device[reg!.index.get("test:pad")!]).toEqual({ use: "Teleport", clear: { radius: 12, height: 12 } });
  expect(reg!.device[reg!.index.get("core:forge")!]).toBeNull();
});

test("a device, a generator or a turret that says too much or too little is refused", () => {
  const { errors } = kinds([
    { ...box, class: "container", id: "test:pad", slots: 0, device: { use: "", clear: { radius: 40, height: 12 } } },
    { ...box, class: "station", id: "test:generator", powers: { radius: 60 } },
    { ...box, class: "defence", id: "test:turret", mount: { ...MOUNT, period: 0, pivot: [0, 40, 0], head: "turret", turn: 0 } },
    { ...box, class: "piece", id: "test:wall", device: { use: "Use" } },
  ] as StructureDef[]);
  expect(errors.some((e) => e.includes("use word"))).toBe(true);
  expect(errors.some((e) => e.includes("cylinder"))).toBe(true);
  expect(errors.some((e) => e.includes("powers is a station that lights"))).toBe(true);
  expect(errors.some((e) => e.includes("fires every"))).toBe(true);
  expect(errors.some((e) => e.includes("pivot and muzzle"))).toBe(true);
  expect(errors.some((e) => e.includes("head is a mesh"))).toBe(true);
  expect(errors.some((e) => e.includes("head turns"))).toBe(true);
  expect(errors.some((e) => e.includes("test:wall") && e.includes("device"))).toBe(true);
});

test("a wall fixture requires a thing shape and cannot fall or need a floor", () => {
  const good: StructureDef = { ...box, mesh: "shape", class: "station", half: [0.6215, 0.3605, 0.0443], id: "test:plate", hangs: "wall", shape: "core:shape_tv_wall" };
  const { errors, reg } = kinds([good]);
  expect(errors).toEqual([]);
  expect(reg!.hangs[reg!.index.get(good.id)!]).toBe(1);
  for (const change of [{ falls: true }, { floor: true }, { shape: "core:shape_wall" }, { shape: undefined }]) {
    expect(kinds([{ ...good, ...change } as StructureDef]).errors.length).toBeGreaterThan(0);
  }
});
