// Edit the real-time and 120 Hz game captures from tools/snap.ts --skate --sequence push.
import { renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const [after, dest, before] = process.argv.slice(2);
if (!after || !dest) throw new Error("Usage: bun tools/skate/push-film.ts AFTER OUTPUT.mp4 [BEFORE]");
const output = resolve(dest), part = output + ".part.mp4";
const takes = [
  { name: "riding", frames: 181, title: "E   ·   Parked board", speed: "Game speed" },
  { name: "step", frames: 196, title: "Step onto the deck", speed: "¼ speed" },
  { name: "hotbar", frames: 181, title: "Hotbar   ·   Deploy and ride", speed: "Game speed" },
  { name: "strokes", frames: 304, title: "Hold W   ·   Two linked strokes", speed: "¼ speed" },
];
const run = (program: string, args: string[]) => {
  const result = Bun.spawnSync([program, ...args], { stderr: "inherit" });
  if (result.exitCode) throw new Error(program + " failed");
  return result.stdout.toString();
};
const check = (file: string, frames: number) => {
  const data = run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries",
    "stream=width,height,avg_frame_rate,nb_frames", "-of", "json", file]);
  const [video] = JSON.parse(data).streams;
  if (!video || video.width !== 960 || video.height !== 540 || video.avg_frame_rate !== "30/1" || +video.nb_frames !== frames)
    throw new Error("Expected " + frames + " frames of 960×540 at 30 fps in " + file);
};
const label = (words: string, x: string) => [
  "drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  "text='" + words + "'", "x=" + x, "y=19", "fontsize=17", "fontcolor=white", "box=1", "boxcolor=black@0.58", "boxborderw=6",
].join(":");
const inputs: string[] = [], filters: string[] = [], cuts: string[] = [];
let frameCount = 0;
for (const [i, take] of takes.entries()) {
  const file = join(after, take.name + ".mp4");
  check(file, take.frames);
  inputs.push("-threads", "1", "-i", file);
  filters.push("[" + i + ":v]setsar=1," + label(take.title, "20") + "," + label(take.speed, "w-tw-20") + "[cut" + i + "]");
  cuts.push("[cut" + i + "]");
  frameCount += take.frames;
}
if (before) {
  const previous = join(before, "riding.mp4");
  check(previous, takes[0]!.frames);
  inputs.push("-threads", "1", "-i", previous);
  const crop = "trim=start_frame=8:end_frame=93,setpts=PTS-STARTPTS,crop=480:540,setsar=1,";
  filters.push("[4:v]" + crop + label("Previous", "20") + "[left]", "[0:v]" + crop + label("Revised", "20") + "[right]",
    "[left][right]hstack,drawbox=x=479:y=0:w=2:h=ih:color=black@0.8:t=fill[comparison]");
  cuts.push("[comparison]");
  frameCount += 85;
}
filters.push(cuts.join("") + "concat=n=" + cuts.length + ":v=1:a=0[film]");
try {
  run("ffmpeg", ["-nostdin", "-v", "error", "-y", ...inputs, "-filter_complex_threads", "2", "-filter_complex", filters.join(";"),
    "-map", "[film]", "-an", "-c:v", "libx264", "-crf", "16", "-preset", "medium", "-threads", "3", "-pix_fmt", "yuv420p",
    "-movflags", "+faststart", "-metadata", "title=Skateboard rider | Step on and push",
    "-metadata", "comment=The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.", part]);
  check(part, frameCount);
  run("ffmpeg", ["-nostdin", "-v", "error", "-i", part, "-f", "null", "-"]);
  renameSync(part, output);
  console.log(output + " (" + frameCount + " frames at 30 fps)");
} finally { rmSync(part, { force: true }); }
