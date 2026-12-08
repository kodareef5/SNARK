// Films of the Rex's sword clips, drawn in clay as tools/snap/sword-clips.ts draws its strips, to judge their timing.
//
//   bun tools/snap/sword-films.ts                    every film, and index.md
//   bun tools/snap/sword-films.ts string sweep-low   these films only
//   --frames DIR   where the numbered PNG frames go, a folder a film (.cache/sword-films)
//   --out DIR      where the films and index.md go (var/greatsword-pass2/films)
//
// A frame is half a tick, so real speed is 60 frames a second. It shows the Rex from its left and from its front quarter,
// with the clip and its tick over them. The bar under them is the whole film, a cell a tick, with a line at the frame shown.
// Red is a tick the blow lands on and blue a tick the sword is out of the jaws: the views' border takes that colour.
// Amber is a slice's press window, the ticks a timed press chains the next cut, and black is its join tick.
// A lamp at the top right lights for each. The clips are played as keyed: no fade the rules will add is drawn.

import { linkSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REX_SWORD, type RexSwordClip } from "../../content/creatures/rex-sword.ts";
import type { SwordTiming } from "../../shared/anim/wielded.ts";
import { Canvas, FLIGHT, GRID, HEIGHTS, HIT, INK, PAPER, SMOOTH, VIEWS, View, drawCell, frameOf, inFlight, inHit, value, type Frame, type Rgb } from "./sword-clips.ts";

const PRESS: Rgb = [232, 150, 20], DIM: Rgb = [150, 157, 170];
const VIEW = { width: 800, height: 560 }, HEAD = 72, BAR = 76, PAD = 16;
/** Pixels kept clear inside each edge of a view, so a blade's tip is never under the border. */
const MARGIN = 28;
const WIDTH = VIEW.width * 2, HEIGHT = HEAD + VIEW.height + BAR;
/** Frames a second at real speed, frames a tick, and the frames a film holds its last picture. */
const FPS = 60, PER_TICK = 2, HOLD = 30;

/** A stretch of a film: `ticks` ticks of a clip from tick `from`, from one side, at one sweep height. */
interface Part {
  name: RexSwordClip;
  side: string;
  from: number;
  ticks: number;
  height: string;
}

interface Film {
  file: string;
  parts: Part[];
  /** How many times the real-speed film plays it, and the frames it holds between two plays. */
  loops: number;
  gap: number;
  /** Whether it has a quarter-speed film too. */
  quarter: boolean;
  shows: string;
}

const timing = (name: RexSwordClip): SwordTiming => REX_SWORD[name];
const part = (name: RexSwordClip, side = "l", from = 0, ticks = timing(name).frames, height = "middle"): Part => ({ name, side, from, ticks, height });

const SAYS: Record<RexSwordClip, string> = {
  sword_idle: "The rest stance, a loop",
  sword_slice_1: "The first cut, from the left",
  sword_slice_2: "The back cut, keyed from the first cut's join pose",
  sword_finish: "The finisher, keyed from the back cut's join pose: a rise, then down into the ground",
  sword_wind: "The sweep's wind-up",
  sword_wound: "The wound hold, a loop",
  sword_sweep: "The sweep: one whole turn, then a pass across the front",
  sword_toss: "The toss: three half turns in the air, caught blade out the other side",
  sword_guard: "The guard, a loop",
  sword_parry: "The parry, from the guard and back to it",
  sword_recoil: "The recoil from a clash, from the rest pose: the blade thrown up and back, a step back, then rest",
  sword_stagger: "The stagger: the head thrown back, a foot slips, low and off balance, then up",
};

/** A clip's timings in words, as the strips head theirs. */
function facts(name: RexSwordClip): string {
  const t = timing(name);
  return [`${t.frames} ticks`, t.hit ? `blow ${t.hit[0]}-${t.hit[1]}` : "", t.press ? `press ${t.press[0]}-${t.press[1]}` : "", t.join ? `join ${t.join}` : "", t.regrip ? `out of the jaws ${t.regrip.from}-${t.regrip.to}` : ""].filter(Boolean).join(", ");
}

const sweep = (height: string): Part[] => [part("sword_wind", "l", 0, 18, height), part("sword_wound", "l", 0, 30, height), part("sword_sweep", "l", 0, 54, height)];
const FILMS: Film[] = [
  ...(Object.keys(REX_SWORD) as RexSwordClip[]).map((name): Film => ({ file: `${name}_l`, parts: [part(name)], loops: 3, gap: timing(name).loop ? 0 : HOLD, quarter: true, shows: `${SAYS[name]}. ${facts(name)}.` })),
  {
    file: "string", loops: 3, gap: HOLD, quarter: true,
    parts: [part("sword_slice_1", "l", 0, REX_SWORD.sword_slice_1.join), part("sword_slice_2", "r", 0, REX_SWORD.sword_slice_2.join), part("sword_finish")],
    shows: "The timed chain: the first cut from the left to its join tick, the back cut from the right to its join tick, then the whole finisher from the left.",
  },
  {
    file: "string-untimed", loops: 1, gap: 0, quarter: false, parts: [part("sword_slice_1"), part("sword_slice_2", "r"), part("sword_finish")],
    shows: "The same three cuts under a held button, each played to its end. Each join jumps, because a chained cut is keyed from the join pose and the rules' fade is not drawn.",
  },
  { file: "sweep", loops: 1, gap: 0, quarter: false, parts: sweep("middle"), shows: "The wind-up, a second of the wound hold, then the sweep, at the middle height." },
  { file: "sweep-low", loops: 1, gap: 0, quarter: false, parts: sweep("low"), shows: "The same leaned low." },
  { file: "sweep-high", loops: 1, gap: 0, quarter: false, parts: sweep("high"), shows: "The same leaned high." },
  {
    file: "toss", loops: 1, gap: 0, quarter: false,
    parts: [part("sword_idle", "l", 69, 15), part("sword_toss"), part("sword_idle", "r"), part("sword_toss", "r"), part("sword_idle", "l", 0, 15)],
    shows: "The toss between rests: from the left, a turn of the rest loop, then back from the right.",
  },
  { file: "guard-parry", loops: 1, gap: 0, quarter: false, parts: [part("sword_guard"), part("sword_parry"), part("sword_guard")], shows: "A second of the guard, the parry, and a second of the guard again." },
];

interface Marks {
  hit: boolean;
  flight: boolean;
  press: boolean;
  join: boolean;
}

interface Step {
  part: Part;
  tick: number;
  frame: Frame;
  mark: Marks;
}

/** The marks of a frame. A blow, a press window and a join are whole ticks, so a half tick has its tick's. */
function marks(p: Part, tick: number): Marks {
  const t = timing(p.name), whole = Math.floor(tick);
  return { hit: inHit(t, whole), flight: inFlight(t, tick), press: !!t.press && whole >= t.press[0] && whole <= t.press[1], join: t.join === whole };
}

const LAMPS = [["hit", "blow", HIT], ["flight", "out of jaws", FLIGHT], ["press", "press", PRESS], ["join", "join", INK]] as const;
const clipName = (p: Part): string => `${p.name}_${p.side}${p.height === "middle" ? "" : ` ${p.height}`}`;

/** Frame `i` of a film: its two views, the words over them and the bar under them. */
function draw(film: Film, steps: readonly Step[], views: readonly View[], i: number): Canvas {
  const { part: p, tick, frame, mark: m } = steps[i]!, t = timing(p.name), sheet = new Canvas(WIDTH, HEIGHT);
  // The tip's path through the blow so far, as the strips draw it.
  const trail: number[][] = [];
  if (m.hit) for (let k = i; k >= 0 && steps[k]!.part === p && steps[k]!.tick >= t.hit![0] - 1; k--) trail.unshift(steps[k]!.frame.tip);
  const border = m.hit ? HIT : m.flight ? FLIGHT : null;
  views.forEach((view, k) => {
    sheet.shrink(drawCell(frame, view, VIEW.width * SMOOTH, VIEW.height * SMOOTH, trail), k * VIEW.width, HEAD);
    if (border) sheet.frame(k * VIEW.width, HEAD, VIEW.width, VIEW.height, border, 6);
  });
  sheet.text(film.file === `${p.name}_${p.side}` ? clipName(p) : `${film.file}: ${clipName(p)}`, PAD, 8, INK, 3);
  sheet.text(`tick ${tick.toFixed(1)}`, PAD, 36, border ?? INK, 4);
  let x = WIDTH - PAD;
  for (const [key, word, rgb] of [...LAMPS].reverse()) {
    const width = word.length * 18 + 21;
    x -= width;
    if (m[key]) sheet.fill(x, 14, width, 44, rgb);
    else sheet.frame(x, 14, width, 44, DIM, 2);
    sheet.text(word, x + 12, 26, m[key] ? PAPER : DIM, 3);
    x -= 10;
  }
  const y = HEAD + VIEW.height, span = WIDTH - PAD * 2, at = (k: number): number => PAD + Math.round((k * span) / steps.length);
  steps.forEach((s, k) => {
    const first = k === 0 || s.part !== steps[k - 1]!.part;
    // A cell is a tick: its second half ends a pixel short.
    sheet.fill(at(k), y + 26, at(k + 1) - at(k) - (k % PER_TICK), 20, s.mark.join ? INK : s.mark.hit ? HIT : s.mark.flight ? FLIGHT : GRID);
    if (s.mark.press) sheet.fill(at(k), y + 48, at(k + 1) - at(k), 8, PRESS);
    if (first && k > 0) sheet.fill(at(k) - 2, y + 4, 2, 52, INK);
    if (first) sheet.text(clipName(s.part).replace("sword_", ""), at(k) + 4, y + 6, INK, 2);
    if (s.tick % 10 === 0 && !first) sheet.text(`${s.tick}`, at(k), y + 58, DIM, 2);
  });
  sheet.fill(Math.round((at(i) + at(i + 1)) / 2) - 2, y + 22, 4, 34, INK);
  return sheet;
}

/** The furthest any corner of the drawing moves from one frame to the next, in metres. */
function moved(a: Frame, b: Frame): number {
  let far = 0;
  for (let i = 0; i < a.points.length; i += 3) far = Math.max(far, Math.hypot(a.points[i]! - b.points[i]!, a.points[i + 1]! - b.points[i + 1]!, a.points[i + 2]! - b.points[i + 2]!));
  return far;
}

const FFMPEG = Bun.which("ffmpeg") ?? "/opt/homebrew/bin/ffmpeg";

function encode(input: string[], file: string): void {
  const run = Bun.spawnSync([FFMPEG, "-nostdin", "-v", "error", "-y", ...input, "-c:v", "libx264", "-threads", "2", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", file], { stderr: "inherit" });
  if (run.exitCode !== 0) throw new Error(`ffmpeg could not write ${file}`);
}

const stepsOf = (film: Film): number => film.parts.reduce((sum, p) => sum + p.ticks * PER_TICK, 0);
/** The frames of the real-speed film: each play, the gap after it, and the hold after the last. */
const realFrames = (film: Film): number => film.loops * stepsOf(film) + (film.loops - 1) * film.gap + HOLD;
const quarterFrames = (film: Film): number => stepsOf(film) * 4 + HOLD;

/** Draws a film's frames once as numbered pictures, links them into the order the real-speed film plays them, and encodes. */
function make(film: Film, framesDir: string, outDir: string): void {
  const steps: Step[] = [];
  film.parts.forEach((p, n) => {
    // A cut that starts on the join tick of the cut before it shows the join on its first tick.
    const before = film.parts[n - 1], chained = !!before && before.from + before.ticks === timing(before.name).join;
    for (let k = 0; k < p.ticks * PER_TICK; k++) {
      const tick = p.from + k / PER_TICK, mark = marks(p, tick);
      steps.push({ part: p, tick, frame: frameOf(p.name, p.side, tick, HEIGHTS[p.height]!), mark: { ...mark, join: mark.join || (chained && k < PER_TICK) } });
    }
  });
  // One fit for the whole film, so the camera never moves and nothing leaves the picture.
  const views = [VIEWS.side!, VIEWS.front!].map((v) => new View(v.around, v.above));
  for (const view of views) view.fit(steps.map((s) => s.frame), (VIEW.width - MARGIN * 2) * SMOOTH, (VIEW.height - MARGIN * 2) * SMOOTH);
  const dir = join(framesDir, film.file);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "loop"), { recursive: true });
  const files = steps.map((_, i) => {
    const file = join(dir, `${String(i + 1).padStart(4, "0")}.png`);
    draw(film, steps, views, i).save(file);
    return file;
  });
  let count = 0;
  for (let play = 0; play < film.loops; play++) {
    const held = Array<string>(play === film.loops - 1 ? HOLD : film.gap).fill(files.at(-1)!);
    for (const file of [...files, ...held]) linkSync(file, join(dir, "loop", `${String(++count).padStart(5, "0")}.png`));
  }
  encode(["-framerate", `${FPS}`, "-i", join(dir, "loop", "%05d.png")], join(outDir, `${film.file}.mp4`));
  if (film.quarter) encode(["-framerate", `${FPS / 4}`, "-i", join(dir, "%04d.png"), "-vf", `fps=${FPS},tpad=stop_mode=clone:stop=${HOLD}`], join(outDir, `${film.file}-quarter.mp4`));
  console.log(`${join(outDir, film.file)}.mp4  ${(count / FPS).toFixed(1)} s`);
  // A join that moves much further than the tick before it is a jump.
  steps.forEach((s, k) => {
    const tick = (to: number): string => moved(steps[to - PER_TICK]!.frame, steps[to]!.frame).toFixed(2);
    if (k >= PER_TICK * 2 && s.part !== steps[k - 1]!.part) console.log(`  ${clipName(s.part)} starts ${tick(k)} m from the tick before it, which is ${tick(k - PER_TICK)} m from its own`);
  });
}

function index(): string {
  const seconds = (frames: number): string => (frames / FPS).toFixed(1);
  const rows = FILMS.flatMap((film) => {
    const plays = film.loops > 1 ? ` Played ${film.loops} times${film.gap ? ", half a second held after each" : " with no hold between"}.` : "";
    const row = [`| \`${film.file}.mp4\` | ${seconds(realFrames(film))} | ${film.shows}${plays} |`];
    if (film.quarter) row.push(`| \`${film.file}-quarter.mp4\` | ${seconds(quarterFrames(film))} | The same once, at quarter speed. |`);
    return row;
  });
  return [
    "# Films of the Rex's sword clips",
    "",
    "`bun tools/snap/sword-films.ts` makes them. A film is 60 frames a second and a frame is half a tick: real speed is 30 ticks a second.",
    "Each frame shows the Rex from its left and from its front quarter. The bar under the views is the whole film, a cell a tick.",
    "Red is a tick the blow lands on. Blue is a tick the sword is out of the jaws. Amber is a slice's press window. Black is its join tick.",
    "The clips are played as keyed, with no fade between them.",
    "",
    "| File | Seconds | What it shows |",
    "| --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
}

if (import.meta.main) {
  const args = process.argv.slice(2), names = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
  const outDir = value("out") ?? "var/greatsword-pass2/films", framesDir = value("frames") ?? ".cache/sword-films";
  const unknown = names.filter((n) => !FILMS.some((film) => film.file === n));
  if (unknown.length > 0) throw new Error(`no film is called ${unknown.join(", ")}: the films are ${FILMS.map((film) => film.file).join(", ")}`);
  mkdirSync(outDir, { recursive: true });
  for (const film of FILMS) if (names.length === 0 || names.includes(film.file)) make(film, framesDir, outDir);
  writeFileSync(join(outDir, "index.md"), index());
}
