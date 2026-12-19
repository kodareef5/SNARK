// The core size is a warning against the last publish. Measure the full game join with tools/first-wait.ts, including the map.
//   bun tools/sizes.ts [client folder]                 the rows of a built client (client/dist), as the build prints them
//   bun tools/sizes.ts --first-frame [client folder]   what its first frame waits for, part by part and the page's
//                                                      script by module, beside the last build's (tools/first-frame.ts)

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import { SURFACE_PREFIX } from "../content/surfaces.ts";
import { parseManifest, readPages, storedStep, type Manifest } from "../shared/pack/manifest.ts";
import type { ManifestSound } from "../shared/pack/sound.ts";
import { pageScriptProblems, preloaded } from "./page-script.ts";
import { STEP0_SIZE, stepOf, topIn, type TextureFormat } from "../shared/pack/texture.ts";
import published from "./first-frame-published.json";

const KB = 1024;
const MB = 1024 * KB;

/**
 * How far the first frame may grow past the last publish before a build remarks on it: 80 ms of a 5 Mbit/s link, about
 * the least a player could feel. The row never fails a build. A join's time is measured whole, with the map and the
 * art the splash waits for, by tools/first-wait.ts at a publish (planning/workstreams/first-download.md).
 */
export const FIRST_FRAME_GROWTH = 48 * KB;
/** How far it may grow past the publish the long count began at, so that growth under the line at every publish still shows. */
export const FIRST_FRAME_LONG_GROWTH = 144 * KB;

/**
 * What the last publish's client fetched before its first frame, each map's with its landmarks, and the same of the
 * publish the long count began at (bun tools/first-frame.ts --published, and --since to begin the long count again).
 */
export interface PublishedFirstFrame { at: string; commit: string; total: number; maps: Record<string, number>; since?: { at: string; total: number; maps: Record<string, number> } }
export const PUBLISHED: PublishedFirstFrame = published;

const bytesOf = (p: { total: number; maps: Record<string, number> }, map?: string): number => (map === undefined ? undefined : p.maps[map]) ?? p.total;

/** The bytes a first frame warns past: the last publish's and the growth allowed, or the long count's if that is less. A map is held to its own. */
export function firstFrameLine(map?: string, from: PublishedFirstFrame = PUBLISHED): number {
  return Math.min(bytesOf(from, map) + FIRST_FRAME_GROWTH, from.since ? bytesOf(from.since, map) + FIRST_FRAME_LONG_GROWTH : Infinity);
}
/** The reaction curves, which a page fetches beside its script and waits for before it joins a world. */
export const REACTION_CURVES_BUDGET = 96 * KB;
/** The reaction curves' file in a built client (shared/anim/reaction-late.ts). */
export const CURVES_FILE = "reaction-late.js";
/** What a page that boots the renderer for one subject, the wiki's studio or the person stage, fetches before it draws. */
const PREVIEW_BUDGET = 1200 * KB;
const BUDGETS: Record<string, number> = {
  "everything before the first frame, Brotli": firstFrameLine(),
  "the reaction curves a world waits for, Brotli": REACTION_CURVES_BUDGET,
  "title script, style, font, catalogue and poster": 512 * KB,
  "game loading poster": 224 * KB,
  "sound, kbit/s": 42,
  "sound takes stored twice": 0,
  "texture steps stored twice, astc": 0,
  // The wiki's studio has the same (WIKI_BUDGETS): the stage boots the renderer as the studio does.
  "person stage: what it fetches before it draws, Brotli": PREVIEW_BUDGET,
};

/** Copies past the first of each hash. */
const twice = (hashes: string[]): number => {
  const named = hashes.filter((h) => h !== "");
  return named.length - new Set(named).size;
};

/** A first frame's bytes beside the last publish's, as a row says it. */
export function sincePublish(value: number, map?: string, from: PublishedFirstFrame = PUBLISHED): string {
  const told = (more: number): string => `${more < 0 ? "-" : "+"}${(Math.abs(more) / KB).toFixed(1)} KB`;
  const long = from.since && from.since.at !== from.at ? `; ${told(value - bytesOf(from.since, map))} since that of ${from.since.at.slice(0, 10)}, warns past +${FIRST_FRAME_LONG_GROWTH / KB} KB` : "";
  return `${told(value - bytesOf(from, map))} since the publish of ${from.at.slice(0, 10)}, warns past +${FIRST_FRAME_GROWTH / KB} KB${long}`;
}

/** The first-frame subtotal excludes the map, so only a missing or invalid measurement blocks a build. */
export function sizeResult(value: number, budget: number | undefined, subtotal = false): "ok" | "WARN" | "MISS" {
  if (!Number.isFinite(value) || value < 0) return "MISS";
  return budget === undefined || value <= budget ? "ok" : subtotal ? "WARN" : "MISS";
}

export function weigh(dist: string): boolean {
  // The manifest as a tool sees it, every page and the sounds' rows read into it.
  const m = parseManifest(readFileSync(join(dist, "assets/manifest.json"), "utf8"));
  readPages(m, (f) => new Uint8Array(readFileSync(join(dist, "assets", m.files[f]!.name))), (stored) => new Uint8Array(inflateRawSync(stored)));
  if (m.soundRows) m.sounds = JSON.parse(readFileSync(join(dist, "assets", m.soundRows), "utf8")) as ManifestSound[];
  const size = (name: string): number => statSync(join(dist, name)).size;
  const titleBytes = (files: string[]): number => files.filter(n => existsSync(join(dist, n))).reduce((total, n) => total + size(n), 0);
  const fileOf = (role: string, format?: TextureFormat): number => m.files.filter((f) => f.role === role && (!format || f.format === format)).reduce((s, f) => s + f.bytes, 0);
  const boot = `assets/${m.files[m.boot]!.name}`;
  const { script, curves, fetched, first } = firstFrame(dist);
  const textures = (format: TextureFormat, widest: number, only?: readonly number[]): number => texturesOf(m, format, widest, only);
  // The world's finishes, which the ground and every piece without art of its own wear, are asked for once the world is
  // drawn: base colour and normal at a tier's side, the packed map at half of it (client/core/assets/tiers.ts `finishes`).
  const world = (m.materials ?? []).filter((x) => x.id.startsWith(SURFACE_PREFIX));
  const finishes = (format: TextureFormat, side: number): number => textures(format, side, world.flatMap((x) => [x.base, x.normal])) + textures(format, side / 2, world.map((x) => x.mro));
  const sounds = soundStorage(m.sounds ?? []);
  const music = join(dist, "assets/music");
  const titleImports = existsSync(join(dist, "entry.js")) ? preloaded(dist, "entry.js").map(name => name + ".br") : [];
  // The title shows Latin text in the game's own face, its Latin part.
  const titleFont = readdirSync(join(dist, "assets")).filter((n) => /^hud-font-latin\.\w+\.woff2$/.test(n)).map((n) => `assets/${n}`);
  const rows: [string, number][] = [
    ["title script, style, font, catalogue and poster", titleBytes(["entry.js.br", ...titleImports, "entry.css.br", ...titleFont, "title/maps.json", "title/red-tide.webp", "title/snark-emblem.webp"])],
    ["game loading poster", titleBytes(["title/snark-emblem.webp"]) +
      Math.max(titleBytes(["title/loader-wynwood.webp"]), titleBytes(["title/loader-wynwood-portrait.webp"]))],
    ["the page's script, Brotli", script.reduce((s, n) => s + size(n), 0)],
    ["the content, Brotli", fetched.filter((n) => n.includes("/content.")).reduce((s, n) => s + size(n), 0)],
    ["manifest, Brotli", size("assets/manifest.json.br")],
    ["manifest", size("assets/manifest.json")],
    ["boot pack, Brotli", size(`${boot}.br`)],
    ["everything before the first frame, Brotli", first],
    // Asked for beside the page's script and counted in the row above; the session is opened once they are held (client/shell/main.ts).
    ["the reaction curves a world waits for, Brotli", curves.length > 0 ? curves.reduce((s, n) => s + size(n), 0) : Infinity],
    ["the world's finishes on medium (512), astc", finishes("astc", 512)],
    ["the world's finishes on medium (512), bc", finishes("bc", 512)],
    ["the world's finishes on high (1,024), astc", finishes("astc", 1024)],
    ["the world's finishes on high (1,024), bc", finishes("bc", 1024)],
    ["the world's finishes on ultra (2,048), astc", finishes("astc", 2048)],
    ["the world's finishes on ultra (2,048), bc", finishes("bc", 2048)],
    ["page file", fileOf("page")],
    ["mesh file", fileOf("mesh")],
    ["clip file", fileOf("clip")],
    ["textures to 1,024, astc", textures("astc", 1024)],
    ["textures to 2,048, astc", textures("astc", 2048)],
    ["textures to 1,024, bc", textures("bc", 1024)],
    ["textures to 2,048, bc", textures("bc", 2048)],
    ["texture file, rgba", fileOf("tex", "rgba")],
    ["textures with a 2,048 step", (m.textures ?? []).filter((t) => t.top >= STEP0_SIZE << 5).length],
    ["person stage: what it fetches before it draws, Brotli", previewBytes(dist, "person-stage.html", "person-stage.js")],
    ["sound file", fileOf("sound")],
    ["sound, kbit/s", (sounds.bytes * 8) / Math.max(1, sounds.seconds) / 1000],
    ["music", (existsSync(music) ? readdirSync(music, { recursive: true }) : []).reduce((s: number, n) => s + (statSync(join(music, String(n))).isFile() ? statSync(join(music, String(n))).size : 0), 0)],
    ["sound takes stored twice", sounds.duplicates],
    ["texture steps stored twice, astc", twice(textureRanges(m, "astc", Infinity).map((range) => range.hash))],
    ["mesh parts stored twice", twice(m.meshes.flatMap((x) => x.levels.flatMap((l) => l.parts.map((p) => p.hash))))],
  ];
  let ok = true;
  for (const [name, value] of rows) {
    const budget = BUDGETS[name];
    const result = sizeResult(value, budget, name === "everything before the first frame, Brotli");
    ok &&= result !== "MISS";
    const shown = (n: number): string => (Math.abs(n) >= 10 * MB ? `${(n / MB).toFixed(1)} MB` : Math.abs(n) >= 10 * KB ? `${(n / KB).toFixed(0)} KB` : n.toFixed(n % 1 === 0 ? 0 : 1));
    console.log(`  ${name.padEnd(52)} ${shown(value).padStart(10)}  ${budget === undefined ? "" : name === "everything before the first frame, Brotli" ? `${result} (${sincePublish(value)})` : `${result} (budget ${shown(budget)})`}`);
  }
  // The page's script as tools/page-script.ts writes it, or the late files' code is split out of it again.
  for (const problem of pageScriptProblems(dist)) {
    ok = false;
    console.log(`  MISS the page's script: ${problem}`);
  }
  return ok;
}

/** The reaction curves' file and every file it imports before it runs but page.js, which the first frame has already; none where it was not built. */
export function curveFiles(dist: string): string[] {
  const out: string[] = [];
  for (const next = existsSync(join(dist, CURVES_FILE)) ? [CURVES_FILE] : []; next.length > 0; ) {
    const file = next.pop()!;
    if (out.includes(file)) continue;
    out.push(file);
    next.push(...preloaded(dist, file).filter((f) => f !== "page.js"));
  }
  return out;
}

/**
 * The page's script, the reaction curves and their Brotli bytes before the first frame, as the page asks for them: its
 * script's modules, the curves' (both preloaded as modules), and the files the first frame needs, which the server's map
 * is not among.
 */
export function firstFrame(dist: string): { script: string[]; curves: string[]; fetched: string[]; first: number } {
  const size = (name: string): number => statSync(join(dist, name)).size;
  const page = readFileSync(join(dist, "index.html"), "utf8");
  const curved = new Set(curveFiles(dist));
  const modules = [...page.matchAll(/rel="modulepreload" href="([^"]+)"/g)].map((x) => x[1]!);
  const script = modules.filter((f) => !curved.has(f)).map((f) => `${f}.br`);
  const curves = modules.filter((f) => curved.has(f)).map((f) => `${f}.br`);
  const fetched = (JSON.parse(/for \(const href of (\[[^\]]*\])\)/.exec(page)![1]!) as string[]).filter((n) => existsSync(join(dist, n))).map((n) => `${n}.br`);
  // The HUD's sheet, and the font files the page asks for early: the Latin part. Another part comes only for a character in it.
  const fonts = [...page.matchAll(/rel="preload" href="([^"]+)" as="font"/g)].map((x) => x[1]!);
  const hud = [...readdirSync(join(dist, "assets")).filter((n) => /^hud\.\w+\.(?:webp|png)$/.test(n)).map((n) => `assets/${n}`), ...fonts];
  return { script, curves, fetched, first: ["index.html.br", ...script, ...curves, "assets-worker.js.br", ...fetched, ...hud].reduce((s, n) => s + size(n), 0) };
}

/** Each map subtotal includes every landmark it places, counting each shared boot file once. */
export function weighLandmarks(dist: string, maps: ReadonlyMap<string, readonly string[]> = new Map()): boolean {
  const dir = join(dist, "assets/landmarks"), core = firstFrame(dist).first;
  const budget = firstFrameLine();
  const owns = new Map<string, number>(), bootOf = new Map<string, { name: string; bytes: number }>();
  const shown = (n: number): string => (Math.abs(n) >= 10 * MB ? `${(n / MB).toFixed(1)} MB` : Math.abs(n) >= 10 * KB ? `${(n / KB).toFixed(0)} KB` : n.toFixed(0));
  let ok = true;
  for (const file of existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".json")).sort() : []) {
    // As a tool sees it, every page read into it.
    const name = file.slice(0, -5), m = parseManifest(readFileSync(join(dir, file), "utf8"));
    readPages(m, (f) => new Uint8Array(readFileSync(join(dir, m.files[f]!.name))), (stored) => new Uint8Array(inflateRawSync(stored)));
    const boot = { name: m.files[m.boot]!.name, bytes: statSync(join(dir, `${m.files[m.boot]!.name}.br`)).size };
    const own = statSync(join(dir, `${file}.br`)).size + boot.bytes;
    owns.set(name, own);
    bootOf.set(name, boot);
    const fileOf = (role: string, format?: TextureFormat): number => m.files.filter((f) => f.role === role && (!format || f.format === format)).reduce((s, f) => s + f.bytes, 0);
    const rows: [string, number, number | undefined][] = [
      [`landmark ${name}: its manifest and boot file, Brotli`, own, undefined],
      [`landmark ${name}: everything before the first frame, Brotli`, core + own, budget],
      [`landmark ${name}: page file`, fileOf("page"), undefined],
      [`landmark ${name}: mesh file`, fileOf("mesh"), undefined],
      [`landmark ${name}: textures to 1,024, astc`, texturesOf(m, "astc", 1024), undefined],
      [`landmark ${name}: texture file, rgba`, fileOf("tex", "rgba"), undefined],
      [`landmark ${name}: mesh parts stored twice`, twice(m.meshes.flatMap((x) => x.levels.flatMap((l) => l.parts.map((p) => p.hash)))), undefined],
    ];
    for (const [row, value, most] of rows) {
      const result = sizeResult(value, most, true);
      ok &&= result !== "MISS";
      console.log(`  ${row.padEnd(52)} ${shown(value).padStart(10)}  ${most === undefined ? "" : `${result} (warns past ${shown(most)})`}`);
    }
  }
  for (const [map, names] of maps) {
    if (names.length === 0) continue;
    // A boot file several of them name is fetched once.
    const boots = new Set<string>();
    const value = names.reduce((sum, name) => {
      const boot = bootOf.get(name), again = boot !== undefined && boots.has(boot.name);
      if (boot) boots.add(boot.name);
      return sum + (owns.get(name) ?? NaN) - (again ? boot.bytes : 0);
    }, core);
    const result = sizeResult(value, firstFrameLine(map), true);
    ok &&= result !== "MISS";
    console.log(`  ${`map ${map}: everything before the first frame, Brotli`.padEnd(52)} ${shown(value).padStart(10)}  ${result} (${sincePublish(value, map)})`);
  }
  return ok;
}

/** The landmarks each city places (its city.json's world.landmarks, tools/maps/README.md), by map. */
export function mapLandmarks(source: string): Map<string, string[]> {
  const maps = join(source, "maps"), out = new Map<string, string[]>();
  for (const map of existsSync(maps) ? readdirSync(maps).sort() : []) {
    const city = join(maps, map, "city.json");
    if (existsSync(city)) out.set(map, ((JSON.parse(readFileSync(city, "utf8")) as { world?: { landmarks?: { name: string }[] } }).world?.landmarks ?? []).map((l) => l.name));
  }
  return out;
}

/** Count each stored take once, including a second copy at a different offset or in another file. */
export function soundStorage(sounds: readonly ManifestSound[]): { bytes: number; seconds: number; duplicates: number } {
  const ranges = new Map<string, string>();
  let bytes = 0, seconds = 0;
  for (const sound of sounds) {
    let at = sound.at;
    for (const take of sound.takes) {
      const key = `${sound.file}/${at}/${take.bytes}`;
      if (!ranges.has(key)) {
        ranges.set(key, take.hash);
        bytes += take.bytes;
        seconds += take.samples / sound.rate;
      }
      at += take.bytes;
    }
  }
  return { bytes, seconds, duplicates: twice([...ranges.values()]) };
}

/** A physical range is counted once even when several capped textures use it. */
export function textureRanges(m: Manifest, format: TextureFormat, widest: number, only?: readonly number[]): { bytes: number; hash: string }[] {
  const ranges = new Map<string, { bytes: number; hash: string }>();
  for (const [k, t] of (m.textures ?? []).entries()) {
    const v = only && !only.includes(k) ? undefined : t.in[format];
    if (!v) continue;
    let at = v.at;
    for (let s = 0; s <= stepOf(Math.min(widest, topIn(format, t.top))); s++) {
      const bytes = storedStep(v, format, t.role, s);
      ranges.set(`${v.file}/${at}/${bytes}`, { bytes, hash: v.hash[s]! });
      at += bytes;
    }
  }
  return [...ranges.values()];
}

function texturesOf(m: Manifest, format: TextureFormat, widest: number, only?: readonly number[]): number {
  return textureRanges(m, format, widest, only).reduce((sum, r) => sum + r.bytes, 0);
}

/**
 * The wiki's budgets (tools/wiki.ts), Brotli where the server has it: what a visitor waits for before a page can be read (its
 * text, style, font and script, and the pictures at its top; the rest load as they come into view), and the size of any one
 * picture and card. None is a total over the catalogue: a map, creature or landmark added adds a page and a card, not weight
 * to one. The first has room for a map's ground and an entry's first view at the most the build makes them.
 */
const WIKI_BUDGETS: Record<string, number> = {
  "wiki: the heaviest page before it can be read": 400 * KB,
  "wiki: its largest picture": 320 * KB,
  "wiki: its largest card's picture": 64 * KB,
  // The studio fetches its bootstrap after View in 3D, before streaming the subject.
  "wiki: what the studio fetches before it draws": PREVIEW_BUDGET,
};

/**
 * What a preview page fetches before it draws, Brotli where the server has it: its page and script, then the files it
 * boots the renderer from (entry-media.json names them). A file not built counts nothing.
 */
export function previewBytes(dist: string, page: string, script: string): number {
  const sent = (address: string): number => {
    const file = join(dist, address);
    return existsSync(`${file}.br`) ? statSync(`${file}.br`).size : statSync(file).size;
  };
  const media = existsSync(join(dist, "entry-media.json")) ? (JSON.parse(readFileSync(join(dist, "entry-media.json"), "utf8")) as Record<string, string | null>) : {};
  return [page, script, "entry-media.json", "assets/manifest.json", media.boot, media.studioContent ?? media.content, media.sky]
    .filter((f): f is string => !!f && existsSync(join(dist, f)))
    .reduce((n, f) => n + sent(f), 0);
}

/** Prints the wiki's rows against their budgets; false if any is over. */
export function weighWiki(dist: string): boolean {
  const sent = (address: string): number => {
    const file = join(dist, address.split(/[?#]/)[0]!);
    return existsSync(`${file}.br`) ? statSync(`${file}.br`).size : statSync(file).size;
  };
  const shared = new Map<string, number>();
  // A page's stylesheet with its font, and its script with the modules it imports before it runs.
  const fixed = (html: string): number => {
    let bytes = 0;
    for (const m of html.matchAll(/<link rel="stylesheet" href="([^"]+)"|<script type="module" src="([^"]+)"/g)) {
      const address = (m[1] ?? m[2])!;
      if (!shared.has(address)) {
        let n = sent(address);
        const text = readFileSync(join(dist, address), "utf8");
        for (const f of text.matchAll(/url\("(\/[^"]+)"\)/g)) n += sent(f[1]!);
        for (const f of text.matchAll(/\bimport\s*(?:\{[^}]*\}\s*from\s*)?"\.\/([^"]+\.js)"/g)) n += sent(address.replace(/[^/]+$/, f[1]!));
        shared.set(address, n);
      }
      bytes += shared.get(address)!;
    }
    return bytes;
  };
  const eager = (html: string): number => {
    const fetched = new Set<string>();
    const icon = html.match(/<link rel="icon" href="(\/[^"]+)"/)?.[1];
    if (icon) fetched.add(icon);
    for (const [element] of html.matchAll(/<picture\b[^>]*>[\s\S]*?<\/picture>|<img\b[^>]*>/g)) {
      if (element.includes('loading="lazy"')) continue;
      const src = element.match(/\ssrc="([^"]+)"/)?.[1];
      if (!src) continue;
      let largest = src;
      for (const match of element.matchAll(/\ssrcset="([^"]+)"/g)) {
        for (const candidate of match[1]!.split(",")) {
          const address = candidate.trim().split(/\s+/)[0]!;
          if (sent(address) > sent(largest)) largest = address;
        }
      }
      fetched.add(largest);
    }
    return [...fetched].reduce((bytes, address) => bytes + sent(address), 0);
  };
  const pages = [...new Bun.Glob("wiki/**/index.html").scanSync({ cwd: dist })].map((p): [string, number] => {
    const html = readFileSync(join(dist, p), "utf8");
    return [p, sent(p) + fixed(html) + eager(html)];
  });
  const media = [...new Bun.Glob("wiki/media/*.{png,webp}").scanSync({ cwd: dist })].map((f): [string, number] => [f, sent(f)]);
  const most = (list: [string, number][]): [string, number] => list.reduce((a, b) => (b[1] > a[1] ? b : a), ["", 0]);
  const studio = previewBytes(dist, "studio.html", "studio.js");
  const rows: [string, [string, number]][] = [
    ["wiki: the heaviest page before it can be read", most(pages)],
    ["wiki: what the studio fetches before it draws", ["studio.html", studio]],
    ["wiki: its largest picture", most(media)],
    ["wiki: its largest card's picture", most(media.filter(([f]) => /[.-](?:card|cover)\./.test(f)))],
  ];
  let ok = true;
  for (const [name, [what, value]] of rows) {
    const pass = value <= WIKI_BUDGETS[name]!;
    ok &&= pass;
    console.log(`  ${name.padEnd(52)} ${`${(value / KB).toFixed(0)} KB`.padStart(10)}  ${pass ? "ok" : "MISS"} (budget ${(WIKI_BUDGETS[name]! / KB).toFixed(0)} KB)  ${what.replace(/^wiki\/|index\.html$/g, "")}`);
  }
  return ok;
}

if (import.meta.main) {
  const dist = resolve(process.argv.slice(2).find((a) => !a.startsWith("--")) ?? join(import.meta.dir, "../client/dist"));
  if (process.argv.includes("--first-frame")) {
    const { FIRST_FRAME_FILE, firstFrameLines, weighFirstFrame } = await import("./first-frame.ts");
    const kept = join(dist, FIRST_FRAME_FILE);
    console.log(firstFrameLines(existsSync(kept) ? JSON.parse(readFileSync(kept, "utf8")) : weighFirstFrame(dist, false)).join("\n"));
  } else if (!weigh(dist)) process.exitCode = 1;
}
