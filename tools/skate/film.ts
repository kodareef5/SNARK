// Assemble synchronised before and after takes from tools/snap.ts --skate.
import { mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [before, after, dest] = process.argv.slice(2);
if (!before || !after || !dest) throw new Error("Usage: bun tools/skate/film.ts BEFORE AFTER OUTPUT.mp4");
const directory = mkdtempSync(join(tmpdir(),"snark-skate-film-"));
const font = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
const bold = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";
const ffmpeg = (...args: string[]) => {
  const result = Bun.spawnSync(["ffmpeg","-nostdin","-v","error","-y",...args],{ stderr: "inherit" });
  if (result.exitCode) throw new Error("Could not encode the skateboard comparison");
};
const label = (words: string,x: number,y: number,size: number,color: string,strong = false) =>
  `drawtext=fontfile=${strong ? bold : font}:text='${words}':x=${x}:y=${y}:fontsize=${size}:fontcolor=${color}`;
const shots = [
  { name: "side-m", caption: "Side view", start: 0, end: 102, slow: false },
  { name: "chase-m", caption: "Chase camera", start: 0, end: 102, slow: false },
  { name: "side-m", caption: "Side view", start: 8, end: 53, slow: true },
  { name: "chase-f", caption: "Chase camera", start: 0, end: 102, slow: false },
  { name: "side-f", caption: "Side view", start: 0, end: 102, slow: false },
  { name: "chase-f", caption: "Chase camera", start: 50, end: 94, slow: true },
  { name: "side-f", caption: "Side view", start: 50, end: 94, slow: true },
];
try {
  for (const [i,shot] of shots.entries()) {
    const body = shot.name.endsWith("-f") ? "Female survivor" : "Male survivor";
    const traces = [before,after].map(dir=>readFileSync(join(dir,shot.name+".json"),"utf8"));
    if (traces[0] !== traces[1]) throw new Error("The compared board trajectories differ for "+shot.name);
    const filters = [
      "[0:v][1:v]hstack", "trim=start_frame="+shot.start+":end_frame="+shot.end,
      "setpts="+(shot.slow ? 4 : 1)+"*(PTS-STARTPTS)", "fps=30",
      "pad=1280:572:0:40:color=0x11181d","drawbox=x=639:y=40:w=2:h=480:color=0x11181d:t=fill",
      label("Original",18,9,20,"0xffffff",true), label("Revised",658,9,20,"0xffffff",true),
      label("Stance and carve",18,537,19,"0xffffff",true),
      label(shot.caption+"    /    "+body,250,538,17,"0xd4dee3"),
      label(shot.slow ? "Quarter speed" : "Game speed",1100,538,17,"0xffffff"),
      "setsar=1",
    ];
    ffmpeg("-threads","2","-i",join(before,shot.name+".mp4"),"-threads","2","-i",join(after,shot.name+".mp4"),"-filter_complex_threads","2","-filter_complex",filters.join(","),"-an","-c:v","libx264","-preset","medium","-crf","17","-threads","3","-pix_fmt","yuv420p",join(directory,i+".mp4"));
  }
  const output = resolve(dest), part = output+".part.mp4";
  // All parts have the same codec, frame size and time base.
  const list = join(directory,"takes.txt");
  await Bun.write(list,shots.map((_,i)=>`file '${i}.mp4'`).join("\n"));
  ffmpeg("-f","concat","-safe","1","-i",list,"-c","copy","-movflags","+faststart","-metadata","title=Skateboard rider | Stance and carve",
    "-metadata","comment=The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.",part);
  ffmpeg("-i",part,"-f","null","-");
  renameSync(part,output);
} finally { rmSync(directory,{recursive:true,force:true}); }
