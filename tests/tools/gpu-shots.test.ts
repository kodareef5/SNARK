import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { litProbe } from "../../tools/probe-lit.ts";
import { compare, sheet, type Kept } from "../../tools/snap/gpu-shots.ts";
import { compare as comparePixels } from "../../tools/snap/same-picture.ts";

test("the lit probe refuses an empty selection before launching Chrome", async () => {
  await expect(litProbe("", [])).rejects.toThrow("No lighting checks selected");
});

test("a pixel comparison needs complete frames on both sides", () => {
  const dir = mkdtempSync(join(tmpdir(), "snark-pixels-"));
  const a = join(dir, "before"), b = join(dir, "after");
  const name = "street-0-2x1.rgba";
  try {
    mkdirSync(a);
    mkdirSync(b);
    expect(() => comparePixels(a, b)).toThrow("No .rgba");
    writeFileSync(join(a, name), new Uint8Array());
    writeFileSync(join(b, name), new Uint8Array());
    expect(() => comparePixels(a, b)).toThrow(name);
    rmSync(join(b, name));
    writeFileSync(join(a, name), new Uint8Array(4));
    expect(comparePixels(a, b).missing).toEqual([name]);
    writeFileSync(join(b, name), new Uint8Array(4));
    expect(() => comparePixels(a, b)).toThrow(name);
    writeFileSync(join(a, name), new Uint8Array(8));
    expect(() => comparePixels(a, b)).toThrow(name);
    const pixels = new Uint8Array(8);
    writeFileSync(join(b, name), pixels);
    expect(comparePixels(a, b).rows[0]).toMatchObject({ pixels: 2, off1: 0 });
    pixels[7] = 3;
    writeFileSync(join(b, name), pixels);
    expect(comparePixels(a, b).rows[0]).toMatchObject({ off1: 1, off2: 1, most: 3 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A set's pictures for `source` in one view and column, every moment at the wall and the ground, with no files behind them. */
function taken(source: string, view: string, col: string, skip = ""): Kept[] {
  return (["wall", "ground"] as const).flatMap((strip) => (["fire", "60 ms", "impact"] as const).filter((m) => `${strip} ${m}` !== skip).map((moment) => ({ source, view, col, strip, moment, file: "", thumb: "", gpuMs: 3, late: 0 })));
}

test("the sheet puts the plasma rifle first and shows a missing moment as not taken", () => {
  const set = [...taken("turret_auto", "from 10 m to the side", "high 13:00"), ...taken("rifle", "first person", "high 13:00", "ground impact"), ...taken("rifle_plasma", "first person", "high 13:00")];
  const html = sheet("before", set);
  const order = [...html.matchAll(/<section class="row[^"]*" id="([^"]+)"/g)].map((m) => m[1]);
  expect(order).toEqual(["rifle_plasma-first_person", "rifle-first_person", "turret_auto-from_10_m_to_the_side"]);
  expect(html.match(/<td>/g)).toHaveLength(18);
  expect(html.match(/not taken/g)).toHaveLength(1);
  expect(html).not.toMatch(/src="http|href="http/);
});

test("a comparison lays each column's line from both sets, one under the other", () => {
  const html = compare("before", [...taken("rifle", "first person", "high 13:00"), ...taken("rifle", "first person", "high 23:00")], "after", taken("rifle", "first person", "high 13:00"));
  const lines = [...html.matchAll(/<th class="col">([^<]+)<br>(\w+)<\/th>/g)].map((m) => `${m[1]} ${m[2]}`);
  expect(lines).toEqual(["high 13:00 before", "high 13:00 after", "high 23:00 before", "high 23:00 after"]);
  expect(html.match(/not taken/g)).toHaveLength(6);
});

test("a Tek turret's row holds its charge and second bolt beside the three moments", () => {
  const tek = taken("turret_tek", "from 10 m to the side", "high 23:00");
  for (const strip of ["wall", "ground"] as const) for (const moment of ["charge", "second bolt"] as const) tek.push({ ...tek[0]!, strip, moment });
  const html = sheet("charge", [...tek, ...taken("turret_auto", "from 10 m to the side", "high 23:00")]);
  expect(html.match(/<td>/g)).toHaveLength(10 + 6);
  expect(html).toContain("fire, 60 ms, impact, charge, second bolt");
  expect(html.match(/not taken/g)).toBeNull();
});
