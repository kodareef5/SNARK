// Cuts three game cameras at the same shown tick and mixes their recorded game audio.
// bun tools/snap/teleporter-film-cut.ts <output.mp4>
// bun tools/snap/teleporter-film-cut.ts <existing camera folder> <output.mp4>
import { dirname, join, resolve } from "node:path";
import { existsSync, mkdirSync, mkdtempSync, rmSync, readFileSync, renameSync, statSync } from "node:fs";

interface Angle {
  ticks: number[];
  charge: number;
  bodies: number;
}
export function shownFrame(ticks: number[], relative: number): number {
  const index = ticks.findIndex((t) => t >= relative - 0.01);
  if (index < 0) throw new Error("camera ended before tick " + relative);
  return index;
}

function cut(folder: string, out: string): void {
  const views = ["departure", "arrival", "traveller"];
  const inputs: string[] = [];
  const angles: Angle[] = [];
  for (const view of views) {
    const stem = join(folder, view);
    const take: Angle = JSON.parse(readFileSync(stem + ".json", "utf8"));
    if (take.bodies < 2 || take.charge <= 0) throw new Error(view + " has no recorded trip");
    angles.push(take);
    const n = take.ticks.length;
    if (statSync(stem + ".rgba").size !== n * 1280 * 720 * 4 || statSync(stem + ".f32").size !== n * 1600 * 2 * 4)
      throw new Error("incomplete " + view);
    inputs.push("-f", "rawvideo", "-pix_fmt", "rgba", "-s", "1280x720", "-framerate", "30", "-i", stem + ".rgba");
    inputs.push("-f", "f32le", "-ar", "48000", "-ac", "2", "-i", stem + ".f32");
  }
  const starts = angles.map((a) => shownFrame(a.ticks, -a.charge - 2));
  const length = angles[0]!.charge + 52;
  if (angles.some((a, i) => starts[i]! + length > a.ticks.length)) throw new Error("camera ends before landing");
  const filters: string[] = [];
  const segment = (i: number, start: number, frames: number, id: string): void => {
    filters.push(`[${i * 2}:v]trim=start_frame=${start}:end_frame=${start + frames},setpts=PTS-STARTPTS[${id}v]`);
    filters.push(`[${i * 2 + 1}:a]atrim=start_sample=${start * 1600}:end_sample=${(start + frames) * 1600},asetpts=PTS-STARTPTS[${id}a]`);
  };
  segment(0, 0, starts[0]!, "intro");
  starts.forEach((start, i) => segment(i, start, length, views[i]!));
  const label = (s: string) => `drawtext=text='${s}':fontsize=20:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=8:x=22:y=24`;
  filters.push(`[introv]${label("Boarding pad")}[intro]`);
  filters.push(`[departurev]crop=640:720,${label("Departure")}[left]`);
  filters.push(`[arrivalv]crop=640:720,${label("Arrival")}[right]`);
  filters.push("[left][right]hstack=2[split]");
  filters.push("[departurea][arrivala]amix=inputs=2[heard]");
  filters.push(`[travellerv]${label("Travelling survivor")}[replay]`);
  filters.push("[intro][introa][split][heard][replay][travellera]concat=n=3:v=1:a=1[v][a]");
  mkdirSync(dirname(resolve(out)), { recursive: true });
  const partial = out + ".part.mp4";
  const r = Bun.spawnSync(
    [
      "ffmpeg",
      "-nostdin",
      "-loglevel",
      "error",
      "-y",
      "-filter_complex_threads",
      "2",
      ...inputs,
      "-filter_complex",
      filters.join(";"),
      "-map",
      "[v]",
      "-map",
      "[a]",
      "-c:v",
      "libx264",
      "-threads",
      "4",
      "-crf",
      "18",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      partial,
    ],
    { stderr: "inherit" },
  );
  if (r.exitCode || !existsSync(partial)) throw new Error("ffmpeg could not encode the trip");
  renameSync(partial, out);
}
if (import.meta.main) {
  const [first, out] = process.argv.slice(2);
  if (!first) throw new Error("expected output MP4 path, or camera folder and output MP4 path");
  if (out) cut(first, out);
  else {
    mkdirSync("var", { recursive: true });
    const folder = mkdtempSync("var/teleport-trip-");
    try {
      for (const view of ["departure", "arrival", "traveller"]) {
        const camera = Bun.spawn(
          [process.execPath, join(import.meta.dir, "teleporter-film.ts"), "--view", view, "--out", folder, "--bank", join(folder, "bank")],
          { stdout: "inherit", stderr: "inherit" },
        );
        if ((await camera.exited) !== 0) throw new Error("camera failed: " + view);
      }
      cut(folder, first);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }
}
