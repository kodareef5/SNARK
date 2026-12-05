// The title's opening shot as a film that loops, for the site's backdrop. It needs a built client (bun run build),
// Chrome and FFmpeg, and no world: the set is drawn from the client's own files.
//
//   bun tools/title/film.ts                 site/page/media: title and title-portrait, each a .webm, a .mp4 and a still
//   bun tools/title/film.ts --only tall     one of wide, tall
//   bun tools/title/film.ts --keep          leaves the frames in .cache/title-film
//   bun tools/title/film.ts --again         encodes the frames kept there, filming nothing
//   --dist <folder>  the built client       --out <folder>  where the films go
//   --start <seconds> --seconds <n>         another stretch of the scene's clock (FILM says what makes one close)
//
// The scene's clock is stepped a frame at a time (titleStep in client/entry/flight.ts), so a slow card films what a
// fast one does. The still is the film's first frame, so the film comes in where the still is. Chrome reaches the
// card as tools/chrome.ts has it (SNARK_GPU).

import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { serveFile } from "../../server/files.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { DEFAULT_TITLE_SHOT } from "../../shared/player-scenes.ts";
import { CHROME_FLAGS, findChrome } from "../chrome.ts";
import { devtools } from "../map/trip.ts";

const ROOT = resolve(import.meta.dir, "../..");
/** A frame to a tick of the scene's clock. */
export const FPS = TICK_RATE;
/** The most one film may weigh, under what the check lets a file in git weigh: quality is given up a step at a time until it does. */
export const FILM_MOST = 1_900_000;

/**
 * The stretch of the scene's clock a film shows, in seconds: it plays `seconds` from `start + fade`, and over its last
 * `fade` it dissolves into the stretch before its first frame, so the loop has no cut.
 */
export interface Film {
  start: number;
  seconds: number;
  fade: number;
}
/**
 * A stretch closes where what the dissolve joins is alike. The Rex's idle is 2.8 s long, so the length is a multiple
 * of it, and of those 11.2 s is where the shore's wash comes round nearest. Both ends lie in the plain idle, between
 * its looks about (shared/anim/creature.ts), and here the rider's head and the instrument's arm end near where they
 * began (client/core/title-shore.ts). The sky and the water are dissolved.
 */
export const FILM: Film = { start: 171.2, seconds: 11.2, fade: 2 };

/** The films, named as the stills beside them are. */
export const SIZES = {
  wide: { name: "title", width: 1600, height: 900 },
  tall: { name: "title-portrait", width: 720, height: 1280 },
} as const;
export type FilmSize = keyof typeof SIZES;

/** The clock at each frame photographed: the `fade` the film's end dissolves into, then the film's own. */
export function filmTimes(film: Film): number[] {
  return Array.from({ length: Math.round((film.seconds + film.fade) * FPS) }, (_, i) => film.start + i / FPS);
}

/** The FFmpeg filter that makes the loop of the frames photographed, as video whose colours a browser reads right. */
export function loopFilter(film: Film): string {
  const lead = Math.round(film.fade * FPS);
  return [
    // The dissolve is made in RGB, as the frames are.
    "[0:v]format=gbrp,split[a][b]",
    `[a]trim=start_frame=${lead},setpts=PTS-STARTPTS[rest]`,
    `[b]trim=end_frame=${lead},setpts=PTS-STARTPTS[lead]`,
    `[rest][lead]xfade=transition=fade:duration=${film.fade}:offset=${(film.seconds - film.fade).toFixed(6)}[loop]`,
    // Left alone FFmpeg writes BT.601 and names no matrix, and a browser reads HD video as BT.709: the reds would shift.
    "[loop]scale=out_color_matrix=bt709:out_range=limited:flags=accurate_rnd+full_chroma_int,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=limited",
  ].join(";");
}

/**
 * How each kind of film is encoded: its quality steps, finest first, and FFmpeg's arguments at one of them. The first
 * step is where the Rex's dark hide keeps its grain; a finer one buys little the page's shade lets through.
 */
const KINDS = {
  // One key frame: the loop starts on it. Two passes, the first of which is the same at every step.
  webm: { steps: [27, 30, 33, 36, 39, 42, 45, 48, 51], first: ["-c:v", "libvpx-vp9", "-b:v", "0", "-crf", "30", "-deadline", "good", "-cpu-used", "4", "-row-mt", "1", "-g", "9999", "-pass", "1"], args: (step: number) => ["-c:v", "libvpx-vp9", "-b:v", "0", "-crf", String(step), "-deadline", "good", "-cpu-used", "1", "-row-mt", "1", "-tile-columns", "1", "-g", "9999", "-pass", "2"] },
  // Level 4 with four reference frames is what a phone's decoder is sure to take.
  mp4: { steps: [20, 22, 24, 26, 28, 30, 32, 34], first: null, args: (step: number) => ["-c:v", "libx264", "-preset", "veryslow", "-crf", String(step), "-profile:v", "high", "-level:v", "4.0", "-refs", "4", "-g", "9999", "-movflags", "+faststart"] },
} as const;

function ffmpeg(args: string[]): void {
  const run = Bun.spawnSync(["ffmpeg", "-nostdin", "-y", "-loglevel", "error", ...args]);
  if (run.exitCode !== 0) throw new Error(`ffmpeg: ${run.stderr.toString().trim()}`);
}

/** Encodes the frames in `frames` into `out`.webm, `out`.mp4 and the still `out`.webp, and says what each weighs. */
export function encodeFilm(frames: string, out: string, film: Film, most = FILM_MOST): string[] {
  const said: string[] = [];
  const input = ["-framerate", String(FPS), "-i", join(frames, "f%04d.png"), "-filter_complex", loopFilter(film), "-an", "-passlogfile", join(frames, "pass")];
  for (const [kind, { steps, first, args }] of Object.entries(KINDS)) {
    const file = `${out}.${kind}`;
    if (first) ffmpeg([...input, ...first, "-f", "null", "-"]);
    let step: number = steps[0];
    for (step of steps) {
      ffmpeg([...input, ...args(step), file]);
      if (statSync(file).size <= most) break;
    }
    said.push(`${file}: ${(statSync(file).size / 1048576).toFixed(2)} MB at quality step ${step}`);
  }
  // The still is the frame the film opens on.
  const opening = join(frames, `f${String(Math.round(film.fade * FPS)).padStart(4, "0")}.png`);
  ffmpeg(["-i", opening, "-frames:v", "1", "-c:v", "libwebp", "-pix_fmt", "bgra", "-quality", "87", "-compression_level", "6", `${out}.webp`]);
  said.push(`${out}.webp: ${(statSync(`${out}.webp`).size / 1024).toFixed(0)} KB`);
  return said;
}

if (import.meta.main) {
  const USAGE = "usage: bun tools/title/film.ts [--only wide|tall] [--keep] [--again] [--dist <folder>] [--out <folder>] [--start <seconds>] [--seconds <n>]";
  const { values } = parseArgs({
    options: {
      dist: { type: "string", default: join(ROOT, "client/dist") }, out: { type: "string", default: join(ROOT, "site/page/media") },
      only: { type: "string" }, keep: { type: "boolean", default: false }, again: { type: "boolean", default: false },
      start: { type: "string" }, seconds: { type: "string" },
    },
  });
  const dist = resolve(values.dist!), out = resolve(values.out!), work = join(ROOT, ".cache/title-film");
  const film: Film = { ...FILM, ...(values.start ? { start: Number(values.start) } : {}), ...(values.seconds ? { seconds: Number(values.seconds) } : {}) };
  const sizes = (Object.keys(SIZES) as FilmSize[]).filter((size) => !values.only || values.only === size);
  if (!sizes.length || !(film.start >= 0) || !(film.seconds > film.fade)) throw new Error(USAGE);
  const times = filmTimes(film);
  const framesOf = (size: FilmSize): string => join(work, SIZES[size].name);
  mkdirSync(out, { recursive: true });

  if (!values.again) {
    const chrome = findChrome();
    if (!chrome) throw new Error("The film is drawn in Chrome, and none was found (CHROME names one).");
    if (!existsSync(join(dist, "flight.js"))) throw new Error(`${dist} holds no built client: bun run build`);
    const host = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname;
        return path === "/cluster/title-scene.json" ? Response.json(DEFAULT_TITLE_SHOT) : serveFile(dist, req, path);
      },
    });
    const profile = join(work, "chrome");
    rmSync(profile, { recursive: true, force: true });
    mkdirSync(profile, { recursive: true });
    const browser = Bun.spawn([chrome, "--headless=new", "--mute-audio", ...CHROME_FLAGS, "--no-first-run", "--disable-extensions", "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"], { stdout: "ignore", stderr: "ignore" });
    let page: Awaited<ReturnType<typeof devtools>> | undefined;
    try {
      page = await devtools(profile);
      for (const size of sizes) {
        const { name, width, height } = SIZES[size], frames = framesOf(size);
        rmSync(frames, { recursive: true, force: true });
        mkdirSync(frames, { recursive: true });
        await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
        await page.send("Page.navigate", { url: `${host.url}flight.html?set=${DEFAULT_TITLE_SHOT.set}&still=${times[0]}&film=${name}` });
        // A slow card can take a minute over the scene's first frames.
        for (const began = Date.now(); !(await page.value<boolean>(`document.body?.dataset.settled === "true" && location.search.endsWith(${JSON.stringify(name)})`)); ) {
          const error = await page.value<string>("document.body?.dataset.error ?? ''");
          if (error || Date.now() - began > 240_000) throw new Error(error || "The scene's pictures did not settle.");
          await Bun.sleep(250);
        }
        if (!(await page.value<boolean>("typeof window.titleStep === 'function'"))) throw new Error(`${dist} is a client whose scene cannot be stepped: bun run build`);
        const view = page;
        const step = (time: number): Promise<number> => view.value<number>(`window.titleStep(${time})`);
        /** The scene at `time` as a PNG, drawn again while files it shows are still arriving. */
        const picture = async (time: number): Promise<Buffer> => {
          while ((await step(time)) > 0) await Bun.sleep(200);
          // The canvas reaches the screen with the next frame the page is given.
          await view.send("Runtime.evaluate", { expression: "new Promise((shown) => requestAnimationFrame(() => requestAnimationFrame(() => shown(true))))", awaitPromise: true });
          return Buffer.from((await view.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true })).data, "base64");
        };
        // A scene comes to finer trees over its first seconds (client/core/render/budget.ts), which a film would show
        // as a jump. It is run through unfilmed until that has ended: until its first frame is drawn the same twice.
        let opening = await picture(times[0]!);
        for (let run = 1; ; run++) {
          for (const time of times) await step(time);
          const again = await picture(times[0]!);
          if (again.equals(opening)) break;
          if (run === 6) throw new Error("The scene did not come to rest: its first frame is not drawn the same twice.");
          opening = again;
        }
        const began = Date.now();
        for (let take = 1; ; take++) {
          for (const [i, time] of times.entries()) {
            await Bun.write(join(frames, `f${String(i).padStart(4, "0")}.png`), i === 0 ? opening : await picture(time));
            if ((i + 1) % (FPS * 2) === 0 || i + 1 === times.length) console.log(`${name}: ${i + 1} of ${times.length} frames, ${((Date.now() - began) / 1000).toFixed(0)} s`);
          }
          // A file that came late changed the scene under the film: it is taken again.
          const after = await picture(times[0]!);
          if (after.equals(opening)) break;
          if (take === 3) throw new Error("The scene changed while it was filmed, three times over.");
          opening = after;
        }
      }
    } finally {
      page?.close();
      browser.kill();
      await browser.exited;
      host.stop(true);
      rmSync(profile, { recursive: true, force: true });
    }
  }

  for (const size of sizes) {
    const frames = framesOf(size);
    const held = existsSync(frames) ? readdirSync(frames).filter((f) => /^f\d{4}\.png$/.test(f)).length : 0;
    if (held !== times.length) throw new Error(`${frames} holds ${held} frames of ${times.length}: film them (leave out --again)`);
    for (const line of encodeFilm(frames, join(out, SIZES[size].name), film)) console.log(line);
    if (!values.keep && !values.again) rmSync(frames, { recursive: true, force: true });
  }
}
