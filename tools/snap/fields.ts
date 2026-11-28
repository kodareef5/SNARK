// Fields' shells (client/core/render/passes/fields.ts) as a client draws them, a sheet of their looks on the proving
// ground: from outside, a shell the eye's body passes and one it does not; from within; struck by shots and a blast;
// nearly spent, blinking; rising and falling; at night; the orb's faint rim and its ripple; many at once; medium and low poly.
//
//   bun run snap -- --fields [--size WxH] [--cells 0,3] [--out FILE]

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { tierOf } from "../../client/core/assets/tiers.ts";
import { LOOK_RIM } from "../../client/core/render/field-shell.ts";
import { FieldSight } from "../../client/core/render/field-sight.ts";
import { FIELD_BAR_IN, FIELD_STOP_IN } from "../../shared/sim/field-flags.ts";
import { FIELD_CHARGING, FIELD_DOWN, FIELD_LEAD, FIELD_UP, FieldStanding, Fields, RULE_TEAM } from "../../shared/sim/fields.ts";
import { PROVING_DIMS } from "../../shared/world/proving.ts";
import type { ProvingView } from "../snap.ts";
import { GLYPH_HEIGHT, GLYPH_WIDTH, glyphPixel } from "./font.ts";
import { encodePng } from "./png.ts";

/** Writes `text` at (x, y) of a picture `width` across, each pixel of the font two square, on a dark band. */
function label(pixels: Uint8ClampedArray, width: number, text: string, x: number, y: number): void {
  const put = (px: number, py: number, rgb: readonly number[]): void => {
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) pixels.set(rgb, ((py + dy) * width + px + dx) * 4);
  };
  for (let py = y - 2; py < y + (GLYPH_HEIGHT + 1) * 2; py += 2) for (let px = x - 2; px < x + text.length * (GLYPH_WIDTH + 1) * 2; px += 2) put(px, py, [20, 22, 26, 255]);
  [...text].forEach((ch, i) => {
    for (let col = 0; col < GLYPH_WIDTH; col++) for (let row = 0; row < GLYPH_HEIGHT; row++) if (glyphPixel(ch.charCodeAt(0), col, row)) put(x + (i * (GLYPH_WIDTH + 1) + col) * 2, y + row * 2, [240, 240, 240, 255]);
  });
}

/** The field's middle on the ground, its radius, and the tick and ms each picture is drawn at. */
const [X, Z, R] = [256, 300, 14];
const TICK = 3000, MS = 100000 + 20;

interface Cell {
  name: string;
  tier?: string;
  hour?: number;
  /** The eye: metres from the middle along -z, its height over the ground, and how far up it looks, degrees. */
  back: number;
  up: number;
  pitch: number;
  /** Sets the table and the sight for the picture. */
  set(t: Fields, sight: FieldSight, y: number): void;
}

const stranger = (t: Fields, y: number, state = FIELD_UP, x = X, z = Z, r = R): number => t.add(x, y, z, r, 7, RULE_TEAM, FIELD_BAR_IN | FIELD_STOP_IN, -1000, state);

const CELLS: Cell[] = [
  { name: "outside, own tribe's", back: 34, up: 1.7, pitch: 6, set: (t, s, y) => void (stranger(t, y), (s.standing!.bits[0] = 1)) },
  { name: "outside, another tribe's", back: 34, up: 1.7, pitch: 6, set: (t, _s, y) => void stranger(t, y) },
  { name: "within", back: 8, up: 1.7, pitch: 4, set: (t, _s, y) => void stranger(t, y) },
  {
    name: "struck: shots and a blast", back: 30, up: 1.7, pitch: 6, set: (t, s, y) => {
      stranger(t, y);
      const at = (a: number, h: number): [number, number, number] => [X + R * Math.sin(a) * Math.cos(h), y + R * Math.sin(h), Z - R * Math.cos(a) * Math.cos(h)];
      s.ended(...at(-0.3, 0.25), MS - 120);
      s.ended(...at(0.25, 0.5), MS - 380);
      s.ended(...at(0.05, 0.15), MS - 40);
      s.blast(...at(0.45, 0.2), 6, MS - 260);
    },
  },
  { name: "nearly spent, blinking", back: 30, up: 1.7, pitch: 6, set: (t, _s, y) => void (t.stage[stranger(t, y)] = 1) },
  {
    name: "rising, half way", back: 30, up: 1.7, pitch: 6, set: (t, _s, y) => {
      const i = stranger(t, y, FIELD_CHARGING);
      t.setState(i, FIELD_UP, TICK - FIELD_LEAD - 2);
    },
  },
  {
    name: "falling, a third of the way", back: 30, up: 1.7, pitch: 6, set: (t, _s, y) => {
      const i = stranger(t, y);
      t.setState(i, FIELD_DOWN, TICK - FIELD_LEAD + 1);
    },
  },
  { name: "at night", hour: 23, back: 34, up: 1.7, pitch: 6, set: (t, _s, y) => void stranger(t, y) },
  {
    name: "the orb's rim, struck, at night", hour: 23, back: 30, up: 1.7, pitch: 6, set: (t, s, y) => {
      t.look[stranger(t, y)] = LOOK_RIM;
      s.ended(X + 3, y + 6, Z - Math.sqrt(R * R - 9 - 36), MS - 150);
    },
  },
  {
    name: "nine at once", back: 30, up: 6, pitch: 2, set: (t, s, y) => {
      for (let k = 0; k < 9; k++) stranger(t, y, FIELD_UP, X + (28 + 6 * k) * Math.sin(0.25 * (k - 4)), Z - 30 + (28 + 6 * k) * Math.cos(0.25 * (k - 4)), 5);
      s.standing!.bits[0] = 1 << 4;
    },
  },
  { name: "medium", tier: "medium", back: 34, up: 1.7, pitch: 6, set: (t, _s, y) => void stranger(t, y) },
  { name: "low poly", tier: "lowpoly", back: 34, up: 1.7, pitch: 6, set: (t, _s, y) => void stranger(t, y) },
];

const COLUMNS = 3;

/** The sheet, a picture each of CELLS, and what each frame drew. */
export function fieldSheet(view: ProvingView, w: number, h: number, cells: readonly Cell[] = CELLS): { width: number; height: number; pixels: Uint8ClampedArray; lines: string[] } {
  const { scene, cam, remote, hf, raster } = view;
  remote.count = 0;
  cam.aspect = w / h;
  const columns = Math.min(COLUMNS, cells.length), rows = Math.ceil(cells.length / columns);
  const [W, H] = [w * columns, h * rows];
  const pixels = new Uint8ClampedArray(W * H * 4);
  const lines: string[] = [];
  const sight = new FieldSight();
  scene.fieldsSeen = sight;
  const ground = hf.heightAt(X, Z);
  cells.forEach((c, n) => {
    const col = n % columns, row = Math.floor(n / columns);
    scene.assets.tier = tierOf(c.tier ?? "high");
    scene.hour = c.hour ?? 14;
    const t = new Fields(PROVING_DIMS.chunksX, PROVING_DIMS.chunksZ);
    sight.table = t;
    sight.standing = new FieldStanding();
    sight.tick = TICK;
    sight.struck = 0;
    c.set(t, sight, ground);
    [cam.x, cam.z] = [X, Z - c.back];
    cam.y = hf.heightAt(cam.x, cam.z) + c.up;
    cam.yaw = 0;
    cam.pitch = (c.pitch * Math.PI) / 180;
    for (let k = 3; k >= 0; k--) {
      scene.now = MS - (k * 1000) / 60;
      remote.tick = TICK;
      raster.take(scene.build(cam, remote));
      // The orb's look takes the light the orb casts, which this ground has none of: a screen's violet by night.
      if (scene.fieldShells) scene.fieldShells.orbLight = c.name.startsWith("the orb") ? Float64Array.of(0.22, 0.1, 0.34) : null;
    }
    raster.render(scene.packet);
    for (let py = 0; py < h; py++) pixels.set(raster.color.subarray(py * w * 4, (py + 1) * w * 4), ((row * h + py) * W + col * w) * 4);
    label(pixels, W, `${c.name}, ${scene.assets.tier.name}`, col * w + 6, row * h + 6);
    const pass = scene.fieldShells as unknown as { whole: number; rims: number; draws: number } | null;
    lines.push(`${c.name}: ${pass?.whole ?? 0} whole, ${pass?.rims ?? 0} as a rim, ${pass?.draws ?? 0} draws`);
  });
  scene.fieldsSeen = null;
  return { width: W, height: H, pixels, lines };
}

/** `bun run snap -- --fields`: the sheet as a PNG, and what each frame drew. `provingView` is snap.ts's. */
export function fieldSnap(arg: (name: string) => string | undefined, provingView: (width: number, height: number) => ProvingView): void {
  const [w, h] = (arg("size") ?? "480x300").split("x").map(Number) as [number, number];
  const view = provingView(w, h);
  view.scene.viewHeight = h;
  const t0 = performance.now();
  const picked = arg("cells")?.split(",").map((n) => CELLS[Number(n)]!) ?? CELLS;
  const sheet = fieldSheet(view, w, h, picked);
  const out = resolve(arg("out") ?? "var/fields/fields.png");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, encodePng(sheet.width, sheet.height, sheet.pixels));
  console.log(out);
  for (const line of sheet.lines) console.log(line);
  console.log(`${sheet.width}x${sheet.height}  ${(performance.now() - t0).toFixed(0)} ms`);
}
