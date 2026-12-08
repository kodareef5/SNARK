// Draws the Rex's sword clips in clay: a frame strip for each move and side, and one contact sheet of key poses.
//
//   bun tools/snap/sword-clips.ts                         every move, and the contact sheet
//   bun tools/snap/sword-clips.ts sword_slice_1 sword_toss   these moves only
//   --side l|r      one side only
//   --ticks 8-14    these ticks only, every one
//   --every 2       a frame every so many ticks (hit and re-grip ticks are always drawn)
//   --views side,front,top   the views of a strip, top to bottom
//   --pack FILE     read the clips from another pack than the Rex's own
//   --out DIR       where the pictures go (var/greatsword-pass2/clips)
//   --play string   the game's own pose through a script of buttons, in place of the clips: string, held, toss, guard, sweep
//
// The Rex is posed as the game will pose it: the clip, the jaw clamp, the sweep's lean, then the sword from wieldIn.
// The blade's cutting edge is yellow. The Rex's left limbs are red and its right ones blue. The green box is the rider.
// A red frame is a tick the blow lands on, a blue one a tick the sword is out of the jaws. Parts under the ground are magenta.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GLINT_TICKS, REX_SWEEP, REX_SWORD, type RexSwordClip } from "../../content/creatures/rex-sword.ts";
import { Pose } from "../../shared/anim/clip.ts";
import { creaturePose, speciesAnim } from "../../shared/anim/creature.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { buildRigs } from "../../shared/anim/rigs.ts";
import { Solved, boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { leanWeight, playing, wieldIn, wieldNow, wieldPose, type Lean, type SwordTiming } from "../../shared/anim/wielded.ts";
import type { WieldMoves } from "../../shared/content/defs.ts";
import { TICK_DT } from "../../shared/coords.ts";
import { quatRotate } from "../../shared/math/quat.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { BTN_CROUCH, BTN_PRIMARY, BTN_RELOAD, BTN_SECONDARY, Body, STAMINA_UNITS } from "../../shared/sim/character.ts";
import { HOLD_WIELD, stepCreature } from "../../shared/sim/creature-actions.ts";
import { heldOf } from "../../shared/sim/heavy.ts";
import { ACT_COOL, ACT_DRAW, ACT_EQUIP, ACT_HOLD, ACT_NONE, ACT_RELOAD, ACT_SWING } from "../../shared/sim/weapon.ts";
import { POWER_STEP, wieldBits } from "../../shared/sim/wield.ts";
import "../../shared/sim/wield-late.ts";
import { movesRegistry } from "../../tests/fixtures/sword-moves.ts";
import { coreRegistry, flatWorld } from "../../tests/fixtures/world.ts";
import { unpackMeshes } from "../pack/write.ts";
import { GLYPH_HEIGHT, GLYPH_WIDTH, glyphPixel } from "./font.ts";
import { encodePng } from "./png.ts";

type Rgb = readonly [number, number, number];
const REX_PACK = "assets/source/core/creatures/rex/rex.snpk";
const SWORD_PACK = "assets/source/core/items/greatsword/greatsword.snpk";
/** The level of each mesh that is drawn: coarse enough to draw fast, fine enough to read. */
const REX_LEVEL = 3, SWORD_LEVEL = 2;
const PAPER: Rgb = [232, 235, 240], GROUND: Rgb = [206, 211, 219], GRID: Rgb = [184, 191, 203], SHADE: Rgb = [170, 177, 190];
const INK: Rgb = [28, 32, 38], HIT: Rgb = [214, 40, 40], FLIGHT: Rgb = [40, 110, 220], UNDER: Rgb = [230, 40, 200], TRAIL: Rgb = [0, 170, 220];
const CLAY: Rgb = [182, 160, 140], LEFT: Rgb = [200, 128, 112], RIGHT: Rgb = [124, 148, 190], RIDER: Rgb = [60, 160, 90];
const EDGE: Rgb = [250, 214, 80], STEEL: Rgb = [112, 128, 156], HILT: Rgb = [70, 62, 60];
/** Each cell is drawn this many times larger and shrunk. */
const SMOOTH = 2;

const args = process.argv.slice(2);
const value = (name: string): string | undefined => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
const names = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--")) as RexSwordClip[];
const outDir = value("out") ?? "var/greatsword-pass2/clips";
const sides = value("side") ? [value("side")!] : ["l", "r"];
const every = Number(value("every") ?? 2);
const range = value("ticks")?.split("-").map(Number);
const viewNames = (value("views") ?? "side,front").split(",");

// A view looks at the Rex from `around` degrees (0 is from its front, 90 from its left) and `above` degrees.
const VIEWS: Record<string, { around: number; above: number }> = { side: { around: 90, above: 0 }, front: { around: 35, above: 18 }, top: { around: 180, above: 89.9 }, back: { around: 150, above: 25 } };

const reg = coreRegistry(), kind = reg.index.get("core:rex")!, wield = reg.wield[kind]!;
const rexPack = parsePack(new Uint8Array(readFileSync(REX_PACK)));
const clipPack = value("pack") ? parsePack(new Uint8Array(readFileSync(value("pack")!))) : rexPack;
const rig = buildRigs(clipPack.header.rigs, clipPack.clips).get("core:rex")!;
const anim = speciesAnim(reg, kind, rig), held = heldOf(anim, wield.def)!;
const facet = reg.heavy[wield.item]!;
const rexLod = unpackMeshes(rexPack).find((m) => m.id === "core:rex")!.lods[REX_LEVEL]!;
const swordLod = unpackMeshes(parsePack(new Uint8Array(readFileSync(SWORD_PACK)))).find((m) => m.id === "core:greatsword")!.lods[SWORD_LEVEL]!;
const seat = rig.sockets.get("seat")!;
const boneColour: Rgb[] = rig.names.map((n) => (/_l$/.test(n) ? LEFT : /_r$/.test(n) ? RIGHT : CLAY));

class Canvas {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
  readonly depth: Float32Array;

  constructor(width: number, height: number, rgb: Rgb = PAPER) {
    this.width = width;
    this.height = height;
    this.pixels = new Uint8ClampedArray(width * height * 4);
    this.depth = new Float32Array(width * height).fill(Infinity);
    this.fill(0, 0, width, height, rgb);
  }

  fill(x: number, y: number, w: number, h: number, rgb: Rgb): void {
    for (let py = Math.max(0, y); py < Math.min(this.height, y + h); py++) {
      for (let px = Math.max(0, x); px < Math.min(this.width, x + w); px++) this.pixels.set([rgb[0], rgb[1], rgb[2], 255], (py * this.width + px) * 4);
    }
  }

  frame(x: number, y: number, w: number, h: number, rgb: Rgb, thick: number): void {
    this.fill(x, y, w, thick, rgb);
    this.fill(x, y + h - thick, w, thick, rgb);
    this.fill(x, y, thick, h, rgb);
    this.fill(x + w - thick, y, thick, h, rgb);
  }

  text(s: string, x: number, y: number, rgb: Rgb = INK, scale = 2): void {
    let at = x;
    for (const ch of s) {
      for (let col = 0; col < GLYPH_WIDTH; col++) {
        for (let row = 0; row < GLYPH_HEIGHT; row++) if (glyphPixel(ch.charCodeAt(0), col, row)) this.fill(at + col * scale, y + row * scale, scale, scale, rgb);
      }
      at += (GLYPH_WIDTH + 1) * scale;
    }
  }

  line(ax: number, ay: number, bx: number, by: number, rgb: Rgb, thick: number): void {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay))));
    for (let i = 0; i <= steps; i++) this.fill(Math.round(ax + ((bx - ax) * i) / steps - thick / 2), Math.round(ay + ((by - ay) * i) / steps - thick / 2), thick, thick, rgb);
  }

  /** A triangle of screen points (x, y, depth), with the world height at each corner: under the ground it is drawn magenta. */
  triangle(p: Float64Array, rgb: Rgb, depthTest: boolean): void {
    const [ax, ay, az, ah, bx, by, bz, bh, cx, cy, cz, ch] = p as unknown as number[];
    const area = (bx! - ax!) * (cy! - ay!) - (by! - ay!) * (cx! - ax!);
    if (Math.abs(area) < 1e-9) return;
    const x0 = Math.max(0, Math.floor(Math.min(ax!, bx!, cx!))), x1 = Math.min(this.width - 1, Math.ceil(Math.max(ax!, bx!, cx!)));
    const y0 = Math.max(0, Math.floor(Math.min(ay!, by!, cy!))), y1 = Math.min(this.height - 1, Math.ceil(Math.max(ay!, by!, cy!)));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w0 = ((bx! - px) * (cy! - py) - (by! - py) * (cx! - px)) / area;
        const w1 = ((cx! - px) * (ay! - py) - (cy! - py) * (ax! - px)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const at = y * this.width + x;
        if (depthTest) {
          const z = w0 * az! + w1 * bz! + w2 * cz!;
          if (z >= this.depth[at]!) continue;
          this.depth[at] = z;
        }
        const under = w0 * ah! + w1 * bh! + w2 * ch! < -0.02;
        this.pixels.set(under ? UNDER : rgb, at * 4);
      }
    }
  }

  /** Puts `from`, drawn SMOOTH times larger, at (x, y). */
  shrink(from: Canvas, x: number, y: number): void {
    const w = from.width / SMOOTH, h = from.height / SMOOTH;
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        for (let k = 0; k < 3; k++) {
          let sum = 0;
          for (let dy = 0; dy < SMOOTH; dy++) for (let dx = 0; dx < SMOOTH; dx++) sum += from.pixels[((py * SMOOTH + dy) * from.width + px * SMOOTH + dx) * 4 + k]!;
          this.pixels[((y + py) * this.width + x + px) * 4 + k] = sum / (SMOOTH * SMOOTH);
        }
      }
    }
  }

  save(file: string): void {
    writeFileSync(file, encodePng(this.width, this.height, this.pixels));
  }
}

/** One frame's triangles in model space: nine numbers a triangle, and its colour. */
interface Frame {
  tick: number;
  points: Float32Array;
  colours: Rgb[];
  /** The blade's tip. */
  tip: [number, number, number];
}

const pose = new Pose(rig.bones), solved = new Solved(rig.bones), m = new Float64Array(12), v = [0, 0, 0];

/** The Rex, its sword and its rider on `tick` of `name` for `side`, leaned for a sweep `height`. */
function frameOf(name: RexSwordClip, side: string, tick: number, lean: Lean | null): Frame {
  const t: SwordTiming = REX_SWORD[name], clip = rig.clips.get(`${name}_${side}`);
  if (!clip) throw new Error(`the pack has no clip ${name}_${side}`);
  wieldPose(anim, clip, tick, lean, leanWeight(t, tick), pose, solved);
  wieldIn(solved, held, side === "l" ? 0 : 1, t.regrip ?? null, tick, m);
  return drawn(tick);
}

/** The Rex as `solved` has it, its sword as `m` has it, and its rider, labelled `tick`. */
function drawn(tick: number): Frame {
  const points: number[] = [], colours: Rgb[] = [];
  const rest = rig.rest, pos = rexLod.positions, bones = rexLod.bones!;
  const skinned = new Float32Array(pos.length);
  for (let i = 0; i < pos.length / 3; i++) {
    const b = bones[i]!;
    quatRotate(solved.rot, b * 4, pos[i * 3]! - rest[b * 3]!, pos[i * 3 + 1]! - rest[b * 3 + 1]!, pos[i * 3 + 2]! - rest[b * 3 + 2]!, v, 0);
    for (let k = 0; k < 3; k++) skinned[i * 3 + k] = solved.pos[b * 3 + k]! + v[k]!;
  }
  for (let i = 0; i < rexLod.indices.length; i += 3) {
    for (let c = 0; c < 3; c++) points.push(...skinned.subarray(rexLod.indices[i + c]! * 3, rexLod.indices[i + c]! * 3 + 3));
    colours.push(boneColour[bones[rexLod.indices[i]!]!]!);
  }
  const sp = swordLod.positions;
  const placed = (i: number): number[] => [0, 1, 2].map((k) => m[k]! + m[3 + k]! * sp[i * 3]! + m[6 + k]! * sp[i * 3 + 1]! + m[9 + k]! * sp[i * 3 + 2]!);
  for (let i = 0; i < swordLod.indices.length; i += 3) {
    const [a, b, c] = [swordLod.indices[i]!, swordLod.indices[i + 1]!, swordLod.indices[i + 2]!];
    points.push(...placed(a), ...placed(b), ...placed(c));
    const y = (sp[a * 3 + 1]! + sp[b * 3 + 1]! + sp[c * 3 + 1]!) / 3, z = (sp[a * 3 + 2]! + sp[b * 3 + 2]! + sp[c * 3 + 2]!) / 3;
    colours.push(z < facet.blade!.from ? HILT : y < -0.45 ? EDGE : STEEL);
  }
  // The rider: a box 1.5 m tall on the seat.
  boneToModel(solved, seat.bone, seat.x, seat.y, seat.z, v);
  const [sx, sy, sz] = v as [number, number, number], corner = (k: number): number[] => [sx + (k & 1 ? 0.3 : -0.3), sy + (k & 2 ? 1.5 : 0), sz + (k & 4 ? 0.25 : -0.25)];
  for (const [a, b, c, d] of [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]) {
    points.push(...corner(a!), ...corner(b!), ...corner(c!), ...corner(a!), ...corner(c!), ...corner(d!));
    colours.push(RIDER, RIDER);
  }
  const tipAt = facet.blade!.to;
  return { tick, points: Float32Array.from(points), colours, tip: [m[0]! + m[9]! * tipAt, m[1]! + m[10]! * tipAt, m[2]! + m[11]! * tipAt] };
}

/** A camera that looks at the origin from `around` and `above` degrees, with no perspective. */
class View {
  readonly right: number[];
  readonly up: number[];
  readonly toward: number[];
  readonly above: number;
  /** The middle of what it shows along right and up, and pixels a metre. */
  cx = 0;
  cy = 0;
  scale = 1;

  constructor(around: number, above: number) {
    const a = (around * Math.PI) / 180, e = (above * Math.PI) / 180;
    // From the camera toward the Rex.
    this.toward = [-Math.sin(a) * Math.cos(e), -Math.sin(e), -Math.cos(a) * Math.cos(e)];
    this.right = [Math.cos(a), 0, -Math.sin(a)];
    this.up = [-Math.sin(a) * Math.sin(e), Math.cos(e), -Math.cos(a) * Math.sin(e)];
    this.above = above;
  }

  /** Fits every point of `frames` into a cell `width` by `height`, with the ground in it. */
  fit(frames: readonly Frame[], width: number, height: number): void {
    let [r0, r1, u0, u1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const f of frames) {
      for (let i = 0; i < f.points.length; i += 3) {
        const r = this.right[0]! * f.points[i]! + this.right[2]! * f.points[i + 2]!;
        const u = this.up[0]! * f.points[i]! + this.up[1]! * f.points[i + 1]! + this.up[2]! * f.points[i + 2]!;
        r0 = Math.min(r0, r);
        r1 = Math.max(r1, r);
        u0 = Math.min(u0, u);
        u1 = Math.max(u1, u);
      }
    }
    this.cx = (r0 + r1) / 2;
    this.cy = (u0 + u1) / 2;
    this.scale = Math.min(width / (r1 - r0 + 1), height / (u1 - u0 + 1));
  }

  project(x: number, y: number, z: number, width: number, height: number, out: Float64Array | number[], at = 0): void {
    out[at] = width / 2 + (this.right[0]! * x + this.right[2]! * z - this.cx) * this.scale;
    out[at + 1] = height / 2 - (this.up[0]! * x + this.up[1]! * y + this.up[2]! * z - this.cy) * this.scale;
    out[at + 2] = this.toward[0]! * x + this.toward[1]! * y + this.toward[2]! * z;
    out[at + 3] = y;
  }
}

/** Where the light comes from, and where a shadow falls along it. */
const SUN = [0.35, 0.85, 0.4];

/** Draws `f` as `view` sees it into a cell, with the tip's path `trail` over it. */
function drawCell(f: Frame, view: View, width: number, height: number, trail: readonly number[][]): Canvas {
  const c = new Canvas(width, height), p = new Float64Array(12), q = [0, 0, 0, 0], r = [0, 0, 0, 0];
  const line = (a: readonly number[], b: readonly number[], rgb: Rgb, thick: number): void => {
    view.project(a[0]!, a[1]!, a[2]!, width, height, q);
    view.project(b[0]!, b[1]!, b[2]!, width, height, r);
    c.line(q[0]!, q[1]!, r[0]!, r[1]!, rgb, thick);
  };
  if (view.above < 1) {
    // From the side the ground is a line, with a band under it.
    view.project(0, 0, 0, width, height, q);
    c.fill(0, Math.round(q[1]!), width, height, GROUND);
    c.fill(0, Math.round(q[1]!), width, SMOOTH, GRID);
  } else {
    c.fill(0, 0, width, height, GROUND);
    for (let g = -40; g <= 40; g += 2) {
      line([g, 0, -40], [g, 0, 40], GRID, g === 0 ? SMOOTH * 2 : SMOOTH);
      line([-40, 0, g], [40, 0, g], GRID, g === 0 ? SMOOTH * 2 : SMOOTH);
    }
    // Shadows on the ground, of what stands over it.
    for (let i = 0; i < f.points.length; i += 9) {
      for (let k = 0; k < 3; k++) {
        const [x, y, z] = [f.points[i + k * 3]!, Math.max(0, f.points[i + k * 3 + 1]!), f.points[i + k * 3 + 2]!];
        view.project(x - (SUN[0]! / SUN[1]!) * y, 0, z - (SUN[2]! / SUN[1]!) * y, width, height, p, k * 4);
      }
      c.triangle(p, SHADE, false);
    }
  }
  for (let i = 0; i < f.points.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = f.points.subarray(i, i + 9) as unknown as number[];
    let nx = (by! - ay!) * (cz! - az!) - (bz! - az!) * (cy! - ay!), ny = (bz! - az!) * (cx! - ax!) - (bx! - ax!) * (cz! - az!), nz = (bx! - ax!) * (cy! - ay!) - (by! - ay!) * (cx! - ax!);
    const l = Math.hypot(nx, ny, nz) || 1;
    [nx, ny, nz] = [nx / l, ny / l, nz / l];
    // Lit from over the camera's shoulder, so every view is lit alike.
    const key = [0, 1, 2].map((k) => -view.toward[k]! * 0.6 + view.up[k]! * 0.7 - view.right[k]! * 0.4);
    const rgb = f.colours[i / 9]!, shine = Math.max(0, (nx * key[0]! + ny * key[1]! + nz * key[2]!) / Math.hypot(key[0]!, key[1]!, key[2]!));
    // The sword is lit flatter than the body, so its edge's colour reads from every side.
    const lit = rgb === EDGE || rgb === STEEL ? 0.78 + 0.22 * shine : 0.56 + 0.14 * ny + 0.4 * shine;
    for (let k = 0; k < 3; k++) view.project(f.points[i + k * 3]!, f.points[i + k * 3 + 1]!, f.points[i + k * 3 + 2]!, width, height, p, k * 4);
    c.triangle(p, [rgb[0] * lit, rgb[1] * lit, rgb[2] * lit], true);
  }
  for (let k = 1; k < trail.length; k++) line(trail[k - 1]!, trail[k]!, TRAIL, SMOOTH * 2);
  return c;
}

const HEIGHTS: Record<string, Lean | null> = { middle: null, low: REX_SWEEP.low.lean, high: REX_SWEEP.high.lean };

/** The ticks of a strip: every `every`th, and every tick the blow lands on or the sword flies. */
function ticksOf(t: SwordTiming): number[] {
  const out: number[] = [];
  for (let tick = 0; tick < t.frames; tick++) {
    if (range) {
      if (tick >= range[0]! && tick <= (range[1] ?? range[0]!)) out.push(tick);
    } else if (tick % every === 0 || tick === t.frames - 1 || inHit(t, tick) || inFlight(t, tick)) out.push(tick);
  }
  return out;
}

const inHit = (t: SwordTiming, tick: number): boolean => !!t.hit && tick >= t.hit[0] && tick <= t.hit[1];
const inFlight = (t: SwordTiming, tick: number): boolean => !!t.regrip && tick > t.regrip.from && tick < t.regrip.to;

/** Half-tick places of the tip from the blow's first tick to `tick`. */
function trailOf(name: RexSwordClip, side: string, tick: number, lean: Lean | null): number[][] {
  const t: SwordTiming = REX_SWORD[name];
  if (!inHit(t, tick)) return [];
  const out: number[][] = [];
  for (let at = t.hit![0] - 1; at <= tick; at += 0.5) out.push(frameOf(name, side, at, lean).tip);
  return out;
}

const CELL = { width: Number(value("cell") ?? 300), height: Math.round(Number(value("cell") ?? 300) * 0.72) }, COLUMNS = Number(value("columns") ?? 8), PAD = 8, LABEL = 22;

/** One picture of a move from one side: a block of rows for each view, eight frames a row. */
function strip(name: RexSwordClip, side: string, height: string): void {
  const t: SwordTiming = REX_SWORD[name], lean = HEIGHTS[height]!, ticks = ticksOf(t);
  const frames = ticks.map((tick) => frameOf(name, side, tick, lean));
  // The right-hand clip is seen from the mirrored camera, so its strip is the left's picture flipped.
  const rows = Math.ceil(frames.length / COLUMNS), views = viewNames.map((n) => new View(side === "l" ? VIEWS[n]!.around : 360 - VIEWS[n]!.around, VIEWS[n]!.above));
  for (const view of views) view.fit(frames, CELL.width * SMOOTH, CELL.height * SMOOTH);
  const sheet = new Canvas(PAD * 2 + COLUMNS * (CELL.width + PAD) - PAD, PAD * 2 + LABEL * 2 + rows * views.length * (CELL.height + PAD));
  const facts = [`${name}_${side}${height === "middle" ? "" : ` ${height}`}: ${t.frames} ticks`, t.hit ? `blow ${t.hit[0]}-${t.hit[1]} (red)` : "", t.press ? `press ${t.press[0]}-${t.press[1]}` : "", t.join ? `join ${t.join}` : "", t.regrip ? `out of the jaws ${t.regrip.from}-${t.regrip.to} (blue)` : "", t.glints ? `glint ${t.glints.join(", ")}${t.glintEvery ? ` then every ${t.glintEvery}` : ""}, ${GLINT_TICKS} ticks` : ""];
  sheet.text(facts.filter(Boolean).join("   "), PAD, PAD, INK, 2);
  frames.forEach((f, i) => {
    const trail = trailOf(name, side, f.tick, lean);
    views.forEach((view, k) => {
      const x = PAD + (i % COLUMNS) * (CELL.width + PAD), y = PAD + LABEL * 2 + (Math.floor(i / COLUMNS) * views.length + k) * (CELL.height + PAD);
      sheet.shrink(drawCell(f, view, CELL.width * SMOOTH, CELL.height * SMOOTH, trail), x, y);
      const mark = inHit(t, f.tick) ? HIT : inFlight(t, f.tick) ? FLIGHT : null;
      if (mark) sheet.frame(x, y, CELL.width, CELL.height, mark, 3);
      if (k === 0) sheet.text(`${f.tick}`, x + 6, y + 6, mark ?? INK, 3);
    });
  });
  const file = join(outDir, `${name}_${side}${height === "middle" ? "" : `_${height}`}${range ? `_${range.join("-")}` : ""}.png`);
  sheet.save(file);
  console.log(file);
}

/** The rows of the contact sheet: a move, the sweep's height, and its key ticks with a word for each. */
const KEYS: readonly (readonly [RexSwordClip, string, readonly (readonly [number, string])[]])[] = [
  ["sword_idle", "middle", [[0, "rest"]]],
  ["sword_slice_1", "middle", [[3, "weight"], [7, "coil"], [10, "cut"], [14, "held"], [19, "re-grip"], [22, "join"]]],
  ["sword_slice_2", "middle", [[4, "coil"], [6, "cut"], [9, "held"], [14, "re-grip"], [18, "join"], [35, "rest"]]],
  ["sword_finish", "middle", [[5, "rear"], [12, "glint"], [18, "cut"], [20, "bites"], [23, "held"], [31, "re-grip"]]],
  ["sword_wind", "middle", [[2, "step back"], [8, "coiling"], [17, "wound"]]],
  ["sword_wound", "low", [[0, "low"]]],
  ["sword_wound", "high", [[0, "high"]]],
  ["sword_sweep", "middle", [[3, "drive"], [8, "turn"], [14, "turn"], [20, "turn"], [25, "across"], [29, "held"]]],
  ["sword_sweep", "low", [[3, "drive"], [8, "turn"], [14, "turn"], [20, "turn"], [25, "across"], [29, "held"]]],
  ["sword_sweep", "high", [[3, "drive"], [8, "turn"], [14, "turn"], [20, "turn"], [25, "across"], [29, "held"]]],
  ["sword_toss", "middle", [[6, "dip"], [9, "release"], [12, "up"], [15, "top"], [19, "down"], [23, "catch"]]],
  ["sword_guard", "middle", [[0, "guard"]]],
  ["sword_parry", "middle", [[0, "guard"], [2, "flick"], [5, "held"]]],
  ["sword_recoil", "middle", [[0, "struck"], [3, "knocked"], [8, "step"], [14, "recover"]]],
  ["sword_stagger", "middle", [[3, "thrown"], [9, "slip"], [15, "low"], [22, "reel"], [30, "reel"], [38, "rise"]]],
];

/** The key poses of every move from the left, a row a move, from the front. Each row is drawn to its own scale. */
function contactSheet(): void {
  const cell = { width: 300, height: 220 }, across = 6;
  const sheet = new Canvas(PAD * 2 + 170 + across * (cell.width + PAD), PAD * 2 + LABEL + KEYS.length * (cell.height + PAD));
  sheet.text("The Rex's sword moves from the left: key poses. Yellow is the cutting edge. Red frame: the blow lands. Blue: the sword is out of the jaws.", PAD, PAD, INK, 2);
  KEYS.forEach(([name, height, keys], row) => {
    const t: SwordTiming = REX_SWORD[name], y = PAD + LABEL + row * (cell.height + PAD), lean = HEIGHTS[height]!;
    const frames = keys.map(([tick]) => frameOf(name, "l", tick, lean));
    const view = new View(VIEWS.front!.around, VIEWS.front!.above);
    view.fit(frames, cell.width * SMOOTH, cell.height * SMOOTH);
    sheet.text(name.replace("sword_", ""), PAD, y + 8, INK, 3);
    sheet.text(`${height === "middle" ? "" : `${height}, `}${t.frames} ticks`, PAD, y + 40, INK, 2);
    if (t.hit) sheet.text(`blow ${t.hit[0]}-${t.hit[1]}`, PAD, y + 60, HIT, 2);
    keys.forEach(([tick, word], i) => {
      const x = PAD + 170 + i * (cell.width + PAD);
      sheet.shrink(drawCell(frames[i]!, view, cell.width * SMOOTH, cell.height * SMOOTH, trailOf(name, "l", tick, lean)), x, y);
      const mark = inHit(t, tick) ? HIT : inFlight(t, tick) ? FLIGHT : null;
      if (mark) sheet.frame(x, y, cell.width, cell.height, mark, 3);
      sheet.text(`${tick} ${word}`, x + 6, y + 6, mark ?? INK, 2);
    });
  });
  sheet.save(join(outDir, "contact-sheet.png"));
  console.log(join(outDir, "contact-sheet.png"));
}

// --play: the game's own pose, not a clip alone. A Rex whose wield has moves (tests/fixtures/sword-moves.ts) is stepped
// by a script of buttons, and each tick it is posed by creaturePose from its act and its wield word, as a server and a
// client pose it, with its sword from wieldNow.

const ACTS: Record<number, string> = { [ACT_NONE]: "rest", [ACT_SWING]: "cut", [ACT_DRAW]: "wind", [ACT_RELOAD]: "sweep", [ACT_EQUIP]: "toss", [ACT_HOLD]: "guard", [ACT_COOL]: "recover" };
/** The buttons down on a tick of each script, from the body before its step. */
const SCRIPTS: Record<string, (b: Body, tick: number, moves: WieldMoves) => number> = {
  // The string chained in time: a press to start, then one in each cut's window.
  string: (b, tick, moves) => (tick === 0 || (b.act === ACT_SWING && b.actTicks === moves.string[(b.creaturePower & POWER_STEP) - 1]?.timing.press?.[0]) ? BTN_PRIMARY : 0),
  // The string with the button held: each cut runs its whole clip.
  held: (b) => (b.act === ACT_SWING && (b.creaturePower & POWER_STEP) === 3 ? 0 : BTN_PRIMARY),
  toss: (_b, tick) => (tick === 0 ? BTN_RELOAD : 0),
  guard: (_b, tick) => (tick < 30 ? BTN_CROUCH : 0),
  // Let go on the first glint.
  sweep: (_b, tick) => (tick < REX_SWORD.sword_wind.frames + REX_SWORD.sword_wound.glints[0] + 2 ? BTN_SECONDARY : 0),
};

function play(script: string): void {
  const keys = SCRIPTS[script];
  if (!keys) throw new Error(`there is no script ${script}: ${Object.keys(SCRIPTS).join(", ")}`);
  const moved = movesRegistry(), wielded = speciesAnim(moved, kind, rig), actions = moved.wield[kind]!.actions, grip = heldOf(wielded, moved.wield[kind]!.def)!;
  const world = flatWorld(), b = new Body(), st = new AnimState(), start = 1000, tipAt = facet.blade!.to;
  const frames: Frame[] = [], marks: (Rgb | null)[] = [], labels: string[] = [], tips: number[][] = [];
  b.x = b.z = 64;
  b.grounded = st.grounded = true;
  b.staminaMax = 400;
  b.stamina = 400 * STAMINA_UNITS;
  let before = 0, acted = false, rested = 0;
  for (let tick = 0; tick < 400 && rested < 6; tick++) {
    const buttons = acted && b.act === ACT_NONE ? 0 : keys(b, tick, actions.wield!);
    stepCreature(world, b, 0, 0, 0, 0, buttons, buttons & ~before, moved.tamedMove[kind]!, actions, TICK_DT);
    before = buttons;
    acted ||= b.act !== ACT_NONE;
    if (acted && b.act === ACT_NONE) rested++;
    st.setAction(b.act, HOLD_WIELD, start + tick - b.actTicks);
    st.pitch = wieldBits(b.creatureSide, b.creaturePower);
    creaturePose(wielded, st, start + tick, pose);
    solve(rig, pose, solved);
    wieldNow(wielded, st, start + tick, solved, grip, m);
    tips.push([m[0]! + m[9]! * tipAt, m[1]! + m[10]! * tipAt, m[2]! + m[11]! * tipAt]);
    const p = playing(wielded, st, start + tick), t = p.move && "timing" in p.move ? p.move.timing : null;
    const hit = !!t && b.act !== ACT_DRAW && inHit(t, p.frame), air = !!p.flight && p.s > p.flight.from && p.s < p.flight.to;
    if (range ? tick < range[0]! || tick > (range[1] ?? range[0]!) : !(tick % every === 0 || hit || air || b.actTicks === 0)) continue;
    frames.push(drawn(tick));
    marks.push(hit ? HIT : air ? FLIGHT : null);
    labels.push(`${tick} ${ACTS[b.act]}${b.act === ACT_SWING ? b.creaturePower & POWER_STEP : ""} ${b.actTicks}${b.creatureSide ? "r" : "l"}`);
  }
  const views = viewNames.map((n) => new View(VIEWS[n]!.around, VIEWS[n]!.above)), rows = Math.ceil(frames.length / COLUMNS);
  for (const view of views) view.fit(frames, CELL.width * SMOOTH, CELL.height * SMOOTH);
  const sheet = new Canvas(PAD * 2 + COLUMNS * (CELL.width + PAD) - PAD, PAD * 2 + LABEL * 2 + rows * views.length * (CELL.height + PAD));
  sheet.text(`${script}, as the game poses it: tick, act and cut, ticks into the act, the blade's side. Red: its blow lands. Blue: the sword is out of the jaws.`, PAD, PAD, INK, 2);
  frames.forEach((f, i) => {
    // The tip's path over the blow so far.
    const trail = marks[i] === HIT ? tips.slice(Math.max(0, f.tick - 6), f.tick + 1) : [];
    views.forEach((view, k) => {
      const x = PAD + (i % COLUMNS) * (CELL.width + PAD), y = PAD + LABEL * 2 + (Math.floor(i / COLUMNS) * views.length + k) * (CELL.height + PAD);
      sheet.shrink(drawCell(f, view, CELL.width * SMOOTH, CELL.height * SMOOTH, trail), x, y);
      if (marks[i]) sheet.frame(x, y, CELL.width, CELL.height, marks[i]!, 3);
      if (k === 0) sheet.text(labels[i]!, x + 6, y + 6, marks[i] ?? INK, 2);
    });
  });
  const file = join(outDir, `play_${script}${range ? `_${range.join("-")}` : ""}.png`);
  sheet.save(file);
  console.log(file);
}

mkdirSync(outDir, { recursive: true });
if (value("play")) {
  play(value("play")!);
  process.exit(0);
}
const wanted = names.length > 0 ? names : (Object.keys(REX_SWORD) as RexSwordClip[]);
for (const name of wanted) {
  for (const side of sides) {
    for (const height of name === "sword_sweep" || name === "sword_wound" ? ["middle", "low", "high"] : ["middle"]) strip(name, side, height);
  }
}
if (names.length === 0 && !range) contactSheet();
