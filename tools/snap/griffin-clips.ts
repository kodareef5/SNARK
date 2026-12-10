// Draws the griffin's clips in clay through the game's pose code: a frame strip for each clip and one contact sheet.
//
//   bun tools/snap/griffin-clips.ts                 every clip's strip, and the contact sheet
//   bun tools/snap/griffin-clips.ts walk death      these clips only
//   --every 4       a frame every so many ticks (6)
//   --ticks 8-14    these ticks only, every one
//   --level 2       the mesh level drawn (1)
//   --griffin FILE  another pack than the griffin's own
//   --out DIR       where the pictures go (var/griffin/stage1/strips)
//
// A gait is played by the ground it covers, at the speed the species moves at, as the game plays it. The griffin's left
// limbs and wing are red and its right ones blue. The green figure is a rider on `seat` and the olive one a passenger on
// `seat_2`. Parts under the ground are magenta. tools/snap/griffin-films.ts makes films of the same drawing.

import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { GRIFFIN_RUN, GRIFFIN_WALK } from "../../content/creatures/griffin.ts";
import { Pose, sampleClip } from "../../shared/anim/clip.ts";
import { layer } from "../../shared/anim/creature.ts";
import { buildRigs } from "../../shared/anim/rigs.ts";
import { Solved, boneToModel, solve } from "../../shared/anim/skeleton.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { parsePack } from "../../shared/pack/pack.ts";
import { unpackMeshes } from "../pack/write.ts";
import { Canvas, GRID, INK, SMOOTH, VIEWS, View, drawCell, value, type Frame, type Rgb } from "./sword-clips.ts";

export const PACK = "assets/source/core/creatures/griffin/griffin.snpk";
const CLAY: Rgb = [186, 166, 146], LEFT: Rgb = [204, 130, 112], RIGHT: Rgb = [122, 148, 194], RIDER: Rgb = [60, 160, 90], PASSENGER: Rgb = [150, 150, 70];

const pack = parsePack(new Uint8Array(readFileSync(value("griffin") ?? PACK)));
export const rig = buildRigs(pack.header.rigs, pack.clips).get("core:griffin")!;
const lod = unpackMeshes(pack).find((m) => m.id === "core:griffin")!.lods[Number(value("level") ?? 1)]!;
const boneColour: Rgb[] = rig.names.map((n) => (/_l$/.test(n) ? LEFT : /_r$/.test(n) ? RIGHT : CLAY));

/** What each clip is, for the words over a film and the index. `at` is the speed a gait is filmed at, metres a second. */
export interface Told { from: string; says: string; at?: number }
/** The speed a gait covers its stride at when its clip plays at its own rate, to the centimetre a second. */
function own(name: string): number {
  return Math.round(((rig.strides.get(name) ?? 0) * TICK_RATE * 100) / rig.clips.get(name)!.frames) / 100;
}
export const TOLD: Record<string, Told> = {
  idle: { from: "Idle.Breathe", says: "Standing, breathing" },
  idle_tilt: { from: "Idle.HeadTilt", says: "Listens and cocks its head" },
  idle_scent: { from: "Idle.Scent", says: "Lowers its head to scent the ground" },
  idle_sentry: { from: "Idle.Sentry", says: "Watches left and right" },
  idle_mantle: { from: "Idle.Mantle", says: "Spreads and shakes its wings" },
  idle_preen_l: { from: "Groom.Preen.L", says: "Preens its left wing" },
  idle_preen_r: { from: "Groom.Preen.R", says: "Preens its right wing" },
  idle_sway: { from: "Tail.Sway", says: "Stands with its tail swaying" },
  walk: { from: "Ground.Trot", says: "The game's walk: the kit's trot", at: GRIFFIN_WALK },
  run: { from: "Ground.Gallop", says: "The game's run: the kit's gallop", at: GRIFFIN_RUN },
  amble: { from: "Ground.Walk", says: "The kit's walk, at the pace it was made for", at: own("amble") },
  stalk: { from: "Ground.Stalk", says: "A low hunting stalk, at the pace it was made for", at: own("stalk") },
  strut: { from: "Ground.Strut", says: "A high-stepping strut, at the pace it was made for", at: own("strut") },
  attack: { from: "Attack.Beak.Mid", says: "The game's bite: the middle beak strike, sped up" },
  beak_high: { from: "Attack.Beak.High", says: "Beak strike, high" },
  beak_mid: { from: "Attack.Beak.Mid", says: "Beak strike, middle" },
  beak_low: { from: "Attack.Beak.Low", says: "Beak strike, low" },
  talon_l: { from: "Attack.Foretalon.L", says: "Left foretalon swipe" },
  talon_r: { from: "Attack.Foretalon.R", says: "Right foretalon swipe" },
  pounce: { from: "Attack.Pounce", says: "Pounce, played in place" },
  take_off: { from: "Air.Takeoff", says: "Take-off, played in place" },
  hover: { from: "Air.Hover", says: "Hovering" },
  fly: { from: "Air.Wingbeat", says: "Level flight" },
  fly_fast: { from: "Air.Wingbeat", says: "Fast flight: the wingbeat at one and a half times its rate, the neck low and the legs trailing" },
  glide: { from: "Air.Glide", says: "Gliding" },
  dive: { from: "Air.Stoop", says: "The stoop" },
  alight: { from: "Air.Land", says: "Flare and alight, played in place" },
  attack_air: { from: "Attack.Rake", says: "Talon rake in the air" },
  bank_l: { from: "Air.Bank.L", says: "Banking left" },
  bank_r: { from: "Air.Bank.R", says: "Banking right" },
  strafe_l: { from: "Air.Strafe.L", says: "Side-slip left, played in place" },
  strafe_r: { from: "Air.Strafe.R", says: "Side-slip right, played in place" },
  grab: { from: "Carry.Seize", says: "Seizes prey in the air" },
  carry: { from: "Carry.LoadedFlight", says: "Flying loaded" },
  release: { from: "Carry.Release", says: "Lets prey go" },
  flinch: { from: "keyed", says: "Flinch, a layer over what plays" },
  startled: { from: "keyed", says: "Startled" },
  call: { from: "keyed", says: "Its call" },
  turn: { from: "keyed", says: "A quarter turn on the spot" },
  torpor_in: { from: "keyed", says: "Knocked out: goes down" },
  torpor_idle: { from: "keyed", says: "Knocked out: lies breathing" },
  torpor_eat: { from: "keyed", says: "Knocked out: swallows, a layer over the lying loop" },
  torpor_out: { from: "keyed", says: "Wakes and gets up" },
  death: { from: "keyed", says: "Dies" },
  swim: { from: "keyed", says: "Swimming" },
  swim_idle: { from: "keyed", says: "Treading water" },
  fall: { from: "keyed", says: "Falling: the kit's flare held, the wings beating short" },
  land: { from: "Air.Land", says: "The touchdown of the kit's alighting, from its tick 46" },
};

const pose = new Pose(rig.bones), solved = new Solved(rig.bones), v = [0, 0, 0];

/** The frame of `name` the game shows `tick` ticks in: a gait by the ground covered at its speed, any other clip by time. */
export function frameAt(name: string, tick: number): number {
  const clip = rig.clips.get(name)!, stride = rig.strides.get(name), at = TOLD[name]?.at;
  return stride && at ? ((tick * at) / (TICK_RATE * stride)) * clip.frames : tick;
}

/** How many ticks a film of `name` runs: one turn of a gait at its speed, or the clip's length. */
export function ticksOf(name: string): number {
  const clip = rig.clips.get(name)!, stride = rig.strides.get(name), at = TOLD[name]?.at;
  return stride && at ? Math.round((stride / at) * TICK_RATE) : clip.frames;
}

/** The clips the game adds over another, and the clip each is drawn over here. */
export const LAYERS: Readonly<Record<string, string>> = { flinch: "idle", torpor_eat: "torpor_idle" };

/** The bones a layer turns: those it turns from rest on any frame. */
function turned(name: string): Uint8Array {
  const clip = rig.clips.get(name)!, out: number[] = [];
  for (let b = 0; b < clip.bones; b++) {
    for (let f = 0; f < clip.frames; f++) {
      const i = (f * clip.bones + b) * 4;
      if (Math.abs(clip.rot[i]!) > 1e-6 || Math.abs(clip.rot[i + 1]!) > 1e-6 || Math.abs(clip.rot[i + 2]!) > 1e-6) {
        out.push(b);
        break;
      }
    }
  }
  return Uint8Array.from(out);
}

/** Poses the rig at `frame` of `name` and returns it. A layer is added over the clip it is seen on, as the game adds it. */
export function poseOf(name: string, frame: number): Solved {
  const clip = rig.clips.get(name);
  if (!clip) throw new Error(`the pack has no clip ${name}`);
  const under = LAYERS[name];
  if (under) {
    sampleClip(rig.clips.get(under)!, frame, pose);
    layer(pose, clip, frame, turned(name));
  } else sampleClip(clip, frame, pose);
  solve(rig, pose, solved);
  return solved;
}

const box = (points: number[], colours: Rgb[], bone: number, lo: readonly number[], hi: readonly number[], rgb: Rgb): void => {
  const corner = (k: number): number[] => {
    boneToModel(solved, bone, k & 1 ? hi[0]! : lo[0]!, k & 2 ? hi[1]! : lo[1]!, k & 4 ? hi[2]! : lo[2]!, v);
    return [v[0]!, v[1]!, v[2]!];
  };
  for (const [a, b, c, d] of [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]) {
    points.push(...corner(a!), ...corner(b!), ...corner(c!), ...corner(a!), ...corner(c!), ...corner(d!));
    colours.push(rgb, rgb);
  }
};

/** A seated figure on a socket, in the socket bone's frame: trunk, head, and a thigh and shin down each side. */
function sitter(points: number[], colours: Rgb[], socket: string, rgb: Rgb): void {
  const s = rig.sockets.get(socket);
  if (!s) return;
  const at = (x: number, y: number, z: number): number[] => [s.x + x, s.y + y, s.z + z];
  box(points, colours, s.bone, at(-0.2, 0, -0.14), at(0.2, 0.6, 0.12), rgb);
  box(points, colours, s.bone, at(-0.1, 0.63, -0.1), at(0.1, 0.88, 0.12), rgb);
  for (const side of [1, -1]) {
    box(points, colours, s.bone, at(side * 0.16, -0.12, -0.05), at(side * 0.46, 0.08, 0.42), rgb);
    box(points, colours, s.bone, at(side * 0.34, -0.55, 0.2), at(side * 0.48, -0.08, 0.36), rgb);
  }
}

/** The griffin as the game poses it at `frame` of `name`, with its riders, as triangles in model space. */
export function frameOf(name: string, frame: number, label = frame): Frame {
  poseOf(name, frame);
  const points: number[] = [], colours: Rgb[] = [];
  const rest = rig.rest, pos = lod.positions, count = pos.length / 3, skinned = new Float32Array(pos.length);
  for (let i = 0; i < count; i++) {
    // A level with materials has four bones a vertex; a flat one follows its heaviest.
    const four = lod.joints && lod.weights;
    let sum = 0;
    for (let k = 0; k < (four ? 4 : 1); k++) {
      const w = four ? lod.weights![i * 4 + k]! : 1;
      if (w <= 0) continue;
      const b = four ? lod.joints![i * 4 + k]! : lod.bones![i]!;
      boneToModel(solved, b, pos[i * 3]! - rest[b * 3]!, pos[i * 3 + 1]! - rest[b * 3 + 1]!, pos[i * 3 + 2]! - rest[b * 3 + 2]!, v);
      for (let a = 0; a < 3; a++) skinned[i * 3 + a]! += v[a]! * w;
      sum += w;
    }
    if (sum > 0 && sum !== 1) for (let a = 0; a < 3; a++) skinned[i * 3 + a]! /= sum;
  }
  for (let i = 0; i < lod.indices.length; i += 3) {
    for (let c = 0; c < 3; c++) points.push(...skinned.subarray(lod.indices[i + c]! * 3, lod.indices[i + c]! * 3 + 3));
    colours.push(boneColour[lod.bones![lod.indices[i]!]!]!);
  }
  sitter(points, colours, "seat", RIDER);
  sitter(points, colours, "seat_2", PASSENGER);
  return { tick: label, points: Float32Array.from(points), colours, tip: [0, 0, 0] };
}

/** A view of the griffin fitted to `frames`, from its left or from its front quarter. */
export function viewOf(which: "side" | "front" | "top" | "back", frames: readonly Frame[], width: number, height: number): View {
  const view = new View(VIEWS[which]!.around, VIEWS[which]!.above);
  view.fit(frames, width, height);
  return view;
}

/**
 * Draws `f` in a cell. `travelled` is the metres a gait has carried the body: the ground's marks move back by it, so a
 * planted foot that slides shows against them.
 */
export function drawGriffin(f: Frame, view: View, width: number, height: number, travelled = 0): Canvas {
  const c = drawCell(f, view, width, height, []);
  if (view.above >= 1) return c;
  // From the side: a mark every metre along the ground, a longer one every five.
  const q = [0, 0, 0, 0];
  for (let m = -30; m <= 30; m++) {
    const z = m - (travelled % 5);
    view.project(0, 0, z, width, height, q);
    const long = ((m % 5) + 5) % 5 === 0;
    c.fill(Math.round(q[0]!) - SMOOTH, Math.round(q[1]!), SMOOTH * 2, SMOOTH * (long ? 12 : 6), long ? INK : GRID);
  }
  return c;
}

const args = process.argv.slice(2);
const names = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
const CELL = { width: 380, height: 270 }, PAD = 8, LABEL = 22, COLUMNS = 8;

/** One picture of a clip: rows of frames from the side, and the same frames from the front quarter under them. */
function strip(name: string, outDir: string): void {
  const every = Number(value("every") ?? 6), range = value("ticks")?.split("-").map(Number);
  const total = ticksOf(name), ticks: number[] = [];
  for (let t = 0; t < total; t++) if (range ? t >= range[0]! && t <= (range[1] ?? range[0]!) : t % every === 0 || t === total - 1) ticks.push(t);
  const frames = ticks.map((t) => frameOf(name, frameAt(name, t), t));
  const views = (["side", "front"] as const).map((which) => viewOf(which, frames, CELL.width * SMOOTH, CELL.height * SMOOTH));
  const rows = Math.ceil(frames.length / COLUMNS);
  const sheet = new Canvas(PAD * 2 + COLUMNS * (CELL.width + PAD) - PAD, PAD * 2 + LABEL + rows * views.length * (CELL.height + PAD));
  const told = TOLD[name], stride = rig.strides.get(name);
  sheet.text(`${name}: ${rig.clips.get(name)!.frames} ticks${told ? `, ${told.from}` : ""}${stride ? `, stride ${stride.toFixed(2)} m` : ""}${told?.at ? `, filmed at ${told.at} m/s` : ""}`, PAD, PAD, INK, 2);
  frames.forEach((f, i) => {
    views.forEach((view, k) => {
      const x = PAD + (i % COLUMNS) * (CELL.width + PAD), y = PAD + LABEL + (Math.floor(i / COLUMNS) * views.length + k) * (CELL.height + PAD);
      const travelled = told?.at ? (ticks[i]! * told.at) / TICK_RATE : 0;
      sheet.shrink(drawGriffin(f, view, CELL.width * SMOOTH, CELL.height * SMOOTH, travelled), x, y);
      if (k === 0) sheet.text(`${f.tick}`, x + 6, y + 6, INK, 3);
    });
  });
  const file = join(outDir, `${name}${range ? `_${range.join("-")}` : ""}.png`);
  sheet.save(file);
  console.log(file);
}

/** Six moments of every clip from the front quarter, a row a clip, in two columns. Each row is drawn to its own scale. */
function contactSheet(outDir: string): void {
  const cell = { width: 300, height: 220 }, across = 6, list = [...rig.clips.keys()], rows = Math.ceil(list.length / 2);
  const column = 190 + across * (cell.width + PAD) + PAD * 2;
  const sheet = new Canvas(PAD * 2 + column * 2, PAD * 2 + LABEL + rows * (cell.height + PAD));
  sheet.text("The griffin's clips, six moments of each. Red is its left side, blue its right. Green is a rider, olive a passenger.", PAD, PAD, INK, 2);
  list.forEach((name, n) => {
    const row = n % rows, left = Math.floor(n / rows) * column;
    const total = ticksOf(name), y = PAD + LABEL + row * (cell.height + PAD), loop = rig.clips.get(name)!.loop;
    const ticks = Array.from({ length: across }, (_, i) => Math.round((i * (loop ? total : total - 1)) / (loop ? across : across - 1)));
    const frames = ticks.map((t) => frameOf(name, frameAt(name, t), t));
    const view = viewOf("front", frames, cell.width * SMOOTH, cell.height * SMOOTH);
    sheet.text(name, left + PAD, y + 8, INK, 2);
    sheet.text(`${rig.clips.get(name)!.frames} ticks${loop ? ", loop" : ""}`, left + PAD, y + 30, INK, 2);
    sheet.text(TOLD[name]?.from ?? "", left + PAD, y + 50, INK, 1);
    frames.forEach((f, i) => {
      const x = left + PAD + 190 + i * (cell.width + PAD);
      sheet.shrink(drawGriffin(f, view, cell.width * SMOOTH, cell.height * SMOOTH), x, y);
      sheet.text(`${f.tick}`, x + 6, y + 6, INK, 2);
    });
  });
  sheet.save(join(outDir, "contact-sheet.png"));
  console.log(join(outDir, "contact-sheet.png"));
}

if (import.meta.main) {
  const outDir = value("out") ?? "var/griffin/stage1/strips";
  mkdirSync(outDir, { recursive: true });
  const unknown = names.filter((n) => !rig.clips.has(n));
  if (unknown.length > 0) throw new Error(`the pack has no clip ${unknown.join(", ")}: it has ${[...rig.clips.keys()].join(", ")}`);
  for (const name of names.length > 0 ? names : rig.clips.keys()) strip(name, outDir);
  if (names.length === 0 && !value("ticks")) contactSheet(value("sheet") ?? outDir);
}
