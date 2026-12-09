// Films of the griffin's clips, drawn in clay through the game's pose code as tools/snap/griffin-clips.ts draws its strips.
//
//   bun tools/snap/griffin-films.ts                 every film, and index.md
//   bun tools/snap/griffin-films.ts walk death      these films only
//   --frames DIR   where the numbered PNG frames go, a folder a film (.cache/griffin-films)
//   --out DIR      where the films and index.md go (var/griffin/stage1/films)
//   --level 2      the mesh level drawn (1)
//
// A frame is a tick, so real speed is 30 frames a second. It shows the griffin from its left and from its front quarter,
// with the clip and its tick over them. A gait is played by the ground it covers at the speed the game moves the body,
// and the marks on the ground move back by that. The bar under the views is the whole film, with a line at the frame shown.

import { linkSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TICK_RATE } from "../../shared/coords.ts";
import { TOLD, drawGriffin, frameAt, frameOf, rig, ticksOf, viewOf } from "./griffin-clips.ts";
import { Canvas, GRID, INK, SMOOTH, value, type Rgb } from "./sword-clips.ts";

const DIM: Rgb = [150, 157, 170];
const VIEW = { width: 800, height: 560 }, HEAD = 72, BAR = 40, PAD = 16, MARGIN = 28;
const WIDTH = VIEW.width * 2, HEIGHT = HEAD + VIEW.height + BAR;
/** Frames a second at real speed, how many times a film plays its clip, and the frames it holds between plays. */
const FPS = TICK_RATE, PLAYS = 3, HOLD = 15;

const FFMPEG = Bun.which("ffmpeg") ?? "/opt/homebrew/bin/ffmpeg";

function encode(input: string[], file: string): void {
  const run = Bun.spawnSync([FFMPEG, "-nostdin", "-v", "error", "-y", ...input, "-c:v", "libx264", "-threads", "2", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", file], { stderr: "inherit" });
  if (run.exitCode !== 0) throw new Error(`ffmpeg could not write ${file}`);
}

/** The words over a film: what the clip is and where it is from. */
function title(name: string): string {
  const told = TOLD[name], clip = rig.clips.get(name)!, stride = rig.strides.get(name);
  return [`${clip.frames} ticks${clip.loop ? ", loop" : ""}`, told ? (told.from === "keyed" ? "keyed" : `kit ${told.from}`) : "", stride && told?.at ? `stride ${stride.toFixed(2)} m at ${told.at} m/s` : ""].filter(Boolean).join(", ");
}

/** Draws a clip's frames once as numbered pictures, links them into the order the real-speed film plays them, and encodes. */
function make(name: string, framesDir: string, outDir: string): void {
  const total = ticksOf(name), clip = rig.clips.get(name)!, at = TOLD[name]?.at ?? 0;
  const frames = Array.from({ length: total }, (_, t) => frameOf(name, frameAt(name, t), t));
  // One fit for the whole film, so the camera never moves and nothing leaves the picture.
  const views = (["side", "front"] as const).map((which) => viewOf(which, frames, (VIEW.width - MARGIN * 2) * SMOOTH, (VIEW.height - MARGIN * 2) * SMOOTH));
  const dir = join(framesDir, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "loop"), { recursive: true });
  const files = frames.map((f, i) => {
    const sheet = new Canvas(WIDTH, HEIGHT);
    views.forEach((view, k) => sheet.shrink(drawGriffin(f, view, VIEW.width * SMOOTH, VIEW.height * SMOOTH, (i * at) / TICK_RATE), k * VIEW.width, HEAD));
    sheet.text(name, PAD, 8, INK, 3);
    sheet.text(title(name), PAD + (name.length + 2) * 18, 14, DIM, 2);
    sheet.text(`tick ${i}`, PAD, 36, INK, 4);
    const y = HEAD + VIEW.height, span = WIDTH - PAD * 2, x = (k: number): number => PAD + Math.round((k * span) / total);
    for (let k = 0; k < total; k++) sheet.fill(x(k), y + 10, x(k + 1) - x(k) - 1, 14, k % 10 === 0 ? DIM : GRID);
    sheet.fill(Math.round((x(i) + x(i + 1)) / 2) - 2, y + 6, 4, 22, INK);
    const file = join(dir, `${String(i + 1).padStart(4, "0")}.png`);
    sheet.save(file);
    return file;
  });
  let count = 0;
  for (let play = 0; play < PLAYS; play++) {
    // A loop runs on; a one-shot holds its last picture half a second before it plays again.
    const held = Array<string>(clip.loop ? 0 : HOLD).fill(files.at(-1)!);
    for (const file of [...files, ...held]) linkSync(file, join(dir, "loop", `${String(++count).padStart(5, "0")}.png`));
  }
  encode(["-framerate", `${FPS}`, "-i", join(dir, "loop", "%05d.png")], join(outDir, `${name}.mp4`));
  encode(["-framerate", `${FPS / 4}`, "-i", join(dir, "%04d.png"), "-vf", `fps=${FPS},tpad=stop_mode=clone:stop=${HOLD}`], join(outDir, `${name}-quarter.mp4`));
  console.log(`${join(outDir, name)}.mp4  ${(count / FPS).toFixed(1)} s`);
}

function index(names: readonly string[]): string {
  const rows = names.map((name) => `| \`${name}.mp4\`, \`${name}-quarter.mp4\` | ${TOLD[name]?.from ?? ""} | ${title(name)} | ${TOLD[name]?.says ?? ""} |`);
  return [
    "# Films of the griffin's clips",
    "",
    "`bun tools/snap/griffin-films.ts` makes them from the built pack. A film is 30 frames a second and a frame is a tick.",
    "Each frame shows the griffin from its left and from its front quarter, posed by the game's own pose code.",
    `Each film plays its clip ${PLAYS} times; the \`-quarter\` film plays it once at quarter speed.`,
    "A gait is played by the ground it covers at the speed the game moves the body, and the ground's marks move back by that.",
    "Red is the griffin's left side and blue its right. The green figure is a rider on `seat`, the olive one a passenger on `seat_2`.",
    "",
    "| Films | From | Clip | What it is |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
}

if (import.meta.main) {
  const args = process.argv.slice(2), names = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
  const outDir = value("out") ?? "var/griffin/stage1/films", framesDir = value("frames") ?? ".cache/griffin-films";
  const unknown = names.filter((n) => !rig.clips.has(n));
  if (unknown.length > 0) throw new Error(`the pack has no clip ${unknown.join(", ")}`);
  mkdirSync(outDir, { recursive: true });
  for (const name of names.length > 0 ? names : rig.clips.keys()) make(name, framesDir, outDir);
  // The index lists every clip's films, whichever were made this time.
  writeFileSync(join(outDir, "index.md"), index([...rig.clips.keys()]));
}
