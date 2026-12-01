// Assemble each review from matched keyboard takes. The new move plays full size before its comparison.
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { FAMILIES, moveFrames, type MoveFamily, type MoveTake } from "./move-takes.ts";

const FPS = 30;
const font = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
function run(program: string, args: string[]): string {
  const r = Bun.spawnSync([program,...args],{stderr:"inherit"});
  if (r.exitCode) throw new Error(program + " failed");
  return r.stdout.toString();
}
function probe(file: string, hz: number, count: number, expectedWidth?: number): number {
  const raw = run("ffprobe",["-v","error","-select_streams","v:0","-show_entries","stream=width,height,avg_frame_rate,nb_frames","-of","json",file]);
  const v = JSON.parse(raw).streams[0];
  if (!v || ![896, 1280].includes(v.width) || v.height !== v.width * 9 / 16 || (expectedWidth && expectedWidth !== v.width) ||
    v.avg_frame_rate !== hz+"/1" || +v.nb_frames !== count)
    throw new Error(file + ": expected " + (expectedWidth || "native width") + " at " + hz + " fps, " + count + " frames; got " + JSON.stringify(v));
  return v.width;
}
const clip = (start: number, end: number, hz: number, slow: boolean) => {
  const step=hz/FPS, keep=!slow && step>1 ? ",select=not(mod(n\\,"+step+"))" : "";
  return "trim=start_frame="+start*step+":end_frame="+end*step+keep+",settb=1/30,setpts=N,setsar=1";
};
function cutFamily(family: MoveFamily, before: string, after: string, dir: string): void {
  const tmp = mkdtempSync(join(tmpdir(),"skate-edits-")), output = resolve(dir,family.id+".mp4"), part = output+".part.mp4";
  const clips: { file: string; frames: number }[] = [];
  let count = 0, width = 0;
  const label = (words: string, right = false, line = 0) => {
    const scale = width / 896, inset = Math.round(18 * scale), x = right ? "w-tw-" + inset : String(inset);
    return "drawtext=fontfile=" + font + ":text='" + words + "':x=" + x + ":y=" + Math.round((16 + 30*line) * scale) +
      ":fontsize=" + Math.round(17 * scale) + ":fontcolor=white:box=1:boxcolor=black@0.62:boxborderw=" + Math.round(5 * scale);
  };
  const cut = (inputs: string[], filters: string, frames: number) => {
    const file = clips.length+".mp4";
    run("ffmpeg",["-nostdin","-v","error","-y",...inputs.flatMap(p=>["-threads","1","-i",p]),"-filter_complex_threads","2","-filter_complex",filters,
      "-map","[film]","-an","-c:v","libx264","-preset","fast","-crf","16","-threads","3","-r","30","-pix_fmt","yuv420p","-frames:v",String(frames),join(tmp,file)]);
    probe(join(tmp,file),FPS,frames,width);
    clips.push({ file, frames }); count+=frames;
  };
  const read = (base: string,t: MoveTake) => {
    const stem=join(base,family.id,t.id), info=JSON.parse(readFileSync(stem+".json","utf8"));
    if (info.title!==t.title || info.control!==t.control || info.rows.length!==moveFrames(t)) throw new Error("Mismatched gameplay trace for "+stem);
    width = probe(stem+".mp4",info.hz,moveFrames(t)*info.hz/FPS,width);
    return { file: stem + ".mp4", hz: Number(info.hz), commands: JSON.stringify(info.events), start: info.rows[0] };
  };
  try {
    for (const t of family.takes) {
      const takeFrames = moveFrames(t);
      const old=read(before,t), revised=read(after,t);
      if (old.commands && revised.commands && old.commands !== revised.commands) throw new Error("Controls differ for " + t.id);
      if (Math.hypot(revised.start.x - old.start.x, revised.start.z - old.start.z) > .04 || !old.start.mounted || !revised.start.mounted)
        throw new Error("The compared riders started in different places for " + t.id);
      const height = width * 9 / 16, title = label(t.title), keys = label(t.control, false, 1);
      cut([revised.file],"[0:v]"+clip(0,takeFrames,revised.hz,false)+","+title+","+keys+","+label("Game speed",true)+"[film]",takeFrames);
      if (revised.hz===120) {
        const start=7,end=takeFrames-7;
        const cropW = 32 * Math.round(width * 25 / 896), cropH = cropW * 9 / 16;
        const margin = Math.round(6 * width / 896);
        const detail = family.id.startsWith("11-") || t.id === "collision-bail" ? "" : "crop=" + cropW + ":" + cropH + ":(iw-ow)/2:" +
          (height - cropH - margin) + ",scale=" + width + ":" + height + ",";
        cut([revised.file],"[0:v]"+clip(start,end,120,true)+","+detail+title+","+label("¼ speed",true)+"[film]",(end-start)*4);
      }
      const start=8,end=takeFrames-6;
      const panel = ",crop=" + width/2 + ":" + height + ",";
      cut([old.file,revised.file],"[0:v]"+clip(start,end,old.hz,false)+panel+label("Previous")+"[l];[1:v]"+
        clip(start,end,revised.hz,false)+panel+label("Revised")+"[r];[l][r]hstack,drawbox=x="+(width/2-1)+":y=0:w=2:h=ih:t=fill:color=black@0.7[film]",end-start);
    }
    const list=join(tmp,"list.txt");
    // Container durations round to milliseconds. Set the joins from the exact frame counts.
    writeFileSync(list, clips.map(c => "file '" + c.file + "'\nduration " + (c.frames / FPS).toFixed(9)).join("\n"));
    run("ffmpeg",["-nostdin","-v","error","-y","-f","concat","-safe","1","-i",list,"-c","copy","-movflags","+faststart",
      "-metadata","title=Skateboard | "+family.title,"-metadata","comment=The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.",part]);
    probe(part,FPS,count,width); run("ffmpeg",["-nostdin","-v","error","-threads","2","-i",part,"-f","null","-"]);
    renameSync(part,output);
    console.log(output+" ("+width+"×"+width*9/16+", "+count+" frames at 30 fps)");
  } finally { rmSync(tmp,{recursive:true,force:true}); rmSync(part,{force:true}); }
}

const [before,after,dest,filter] = process.argv.slice(2);
if (!before || !after || !dest) throw new Error("Usage: bun tools/skate/moves-film.ts BEFORE AFTER OUTPUT_DIR [FAMILY]");
const families = FAMILIES.filter(f=>!filter || f.id===filter || f.id.startsWith(filter+"-"));
if (!families.length) throw new Error("Unknown family " + filter);
mkdirSync(dest,{recursive:true});
for (const f of families) cutFamily(f,before,after,dest);
