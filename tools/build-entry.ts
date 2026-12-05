import { wikiSceneCatalog } from "./wiki/studio-catalog.ts";
import { titlePoster } from "./title/poster.ts";
import { buildMapGallery } from "./title/maps.ts";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { brotliCompressSync } from "node:zlib";
import { CORE_CONTENT } from "../content/core.ts";
import { BENT_SECTIONS } from "../content/bends.ts";
import { ORBS } from "../content/orb.ts";
import type { Def } from "../shared/content/defs.ts";
import { partHash } from "./pack/manifest.ts";
import { fontFaces, hudFaces } from "./ui/assets.ts";
import { parseManifest } from "../shared/pack/manifest.ts";
import { preloaded } from "./page-script.ts";

/** The title and the downloadable archive use the same releases, newest first. */
export function titleReleases(text: string, version: string) {
  const releases = text.trim().replaceAll("\r\n", "\n").split(/\n(?=v\d+\.\d+\.\d+ — )/).map((edition) => {
    const [header, ...blocks] = edition.trim().split(/\n\s*\n/);
    const match = /^(v\d+\.\d+\.\d+) — (\d{4}-\d{2}-\d{2})$/.exec(header ?? "");
    if (!match || !blocks.length) throw Error("Each changelog release needs a version, date and feature groups.");
    const groups = blocks.map((block) => {
      const [feature, ...lines] = block.split("\n");
      if (!feature || !lines.length || lines.some(line => !/^- \S/.test(line)))
        throw Error("Each changelog group needs a feature name and one or more '- ' bullets.");
      return { feature, bullets: lines.map(line => line.slice(2)) };
    });
    return { version: match[1]!, date: match[2]!, groups };
  });
  if (releases[0]!.version !== "v" + version) throw Error("The first changelog release must match the package version.");
  return releases;
}

/** The studio's small scene has neither city buildings nor their collision shapes. */
export function studioContent(defs: readonly Def[]): Def[] {
  // An orb's collision is left out too: the page generates it, as it does the street's sections (client/core/fetched.ts).
  const omitted = new Set([...BENT_SECTIONS, ...ORBS].map((d) => d.id));
  for (const def of defs) {
    if (def.type !== "structure" || !def.breaks) continue;
    omitted.add(def.id);
    if (def.shape) omitted.add(def.shape);
  }
  return defs.filter((def) => !omitted.has(def.id));
}

/** Every file the browser fetches before `script` runs: what it imports, and what they import. */
export function before(dist: string, script: string): string[] {
  const out = new Set<string>();
  const walk = (file: string): void => {
    for (const f of preloaded(dist, file)) if (!out.has(f)) {
      out.add(f);
      walk(f);
    }
  };
  walk(script);
  return [...out];
}

/**
 * What the game's page waits for before its first world frame besides the map, the boot pack, the content and the sky, in
 * the order the title warms them: its script, the manifest, the reaction curves, the asset worker, the HUD's atlas and font.
 */
export function gameFiles(dist: string): string[] {
  const page = join(dist, "index.html");
  if (!existsSync(page)) return [];
  const preloads = [...readFileSync(page, "utf8").matchAll(/<link rel="(modulepreload|preload)" href="([^"]+)"(?: as="(font|image)")?/g)];
  const scripts = preloads.filter((m) => m[1] === "modulepreload").map((m) => m[2]!);
  const curves = existsSync(join(dist, "reaction-late.js")) ? ["reaction-late.js", ...before(dist, "reaction-late.js")] : [];
  const art = preloads.filter((m) => m[3] === "image" || m[3] === "font").map((m) => m[2]!);
  return [...new Set([...scripts, "assets/manifest.json", ...curves, "assets-worker.js", ...art])].filter((f) => existsSync(join(dist, f)));
}

/** The first file in `assets` whose name starts with `prefix`, as a page names it. */
function assetNamed(assets: string): (prefix: string) => string {
  const files = readdirSync(assets).sort();
  return (prefix) => "assets/" + files.find((n) => n.startsWith(prefix) && !n.endsWith(".br"));
}

function entryBundle(dist: string, releases: unknown) {
  const named = assetNamed(join(dist, "assets"));
  return {
    outdir: dist,
    target: "browser" as const,
    minify: true,
    define: { __TITLE_RELEASES__: JSON.stringify(releases), __SKY_FILE__: JSON.stringify(named("sky.")), __HUD_ATLAS_URL__: JSON.stringify(named("hud.")) },
  };
}

/**
 * The person stage, which an admin page holds in an iframe to draw one person (client/entry/person-stage.ts). It needs
 * nothing of buildEntry's but its files, so it can be built again alone into a built client.
 */
export async function buildPersonStage(dist: string): Promise<void> {
  const source = resolve(import.meta.dir, "../client/entry");
  const built = await Bun.build({ ...entryBundle(dist, []), entrypoints: [join(source, "person-stage.ts")], naming: "[name].[ext]" });
  if (!built.success) throw Error(built.logs.map(String).join("\n"));
  cpSync(join(source, "person-stage.html"), join(dist, "person-stage.html"));
  for (const name of ["person-stage.html", "person-stage.js"]) writeFileSync(join(dist, name + ".br"), brotliCompressSync(readFileSync(join(dist, name))));
}

/** The title has its own small initial bundle. The title, the wiki model viewer, and the admin camera studio open their native views on demand. */
export async function buildEntry(dist: string): Promise<void> {
  const source = resolve(import.meta.dir, "../client/entry"),
    assets = join(dist, "assets");
  const changelog = readFileSync(resolve(source, "../../CHANGELOG.txt"), "utf8");
  // The package's version is read, not imported: package.json is outside every zone the check knows.
  const project = JSON.parse(readFileSync(resolve(source, "../../package.json"), "utf8")) as { version: string };
  const releases = titleReleases(changelog, project.version);
  const named = assetNamed(assets);
  const manifest = parseManifest(readFileSync(join(assets, "manifest.json"), "utf8"));
  const bundle = entryBundle(dist, releases);
  const entry = await Bun.build({
    ...bundle, entrypoints: [join(source, "entry.ts")], splitting: true,
    naming: { entry: "[name].[ext]", chunk: "entry-chunks/[name]-[hash].[ext]" },
  });
  const result = await Bun.build({
    ...bundle, entrypoints: ["studio.ts", "scene-studio.ts", "wait.ts"].map(name => join(source, name)),
    naming: "[name].[ext]",
  });
  for (const built of [entry, result]) if (!built.success) throw Error(built.logs.map(String).join("\n"));
  await buildPersonStage(dist);
  for (const output of entry.outputs) {
    if (output.kind === "chunk") writeFileSync(output.path + ".br", brotliCompressSync(readFileSync(output.path)));
  }
  for (const name of ["studio.html", "scene-studio.css"]) cpSync(join(source, name), join(dist, name));
  // The live scene's script is a guest of the game's (tools/page-script.ts), so it asks for page.js beside it.
  const scene = before(dist, "flight.js").map((f) => `<link rel="modulepreload" href="${f}">`).join("");
  writeFileSync(join(dist, "flight.html"), readFileSync(join(source, "flight.html"), "utf8").replace('<script type="module"', () => `${scene}<script type="module"`));
  // The title asks for the game's own face at the game's own addresses, so a survivor going on to the world has it already.
  const faces = hudFaces();
  const css = readFileSync(join(source, "entry.css"), "utf8"), rule = /^@font-face \{[^}]*\}\n/;
  if (!rule.test(css)) throw new Error("entry.css must start with its @font-face rule");
  writeFileSync(join(dist, "entry.css"), css.replace(rule, fontFaces("Barlow", faces, "font-weight: 100 900; font-display: swap;") + "\n"));
  // The waiting page carries its script in its HTML: once it is fetched, it asks nothing more of a server that is stopping.
  const waiting = readFileSync(join(dist, "wait.js"), "utf8").replaceAll("</script", "<\\/script");
  writeFileSync(join(dist, "wait.html"), readFileSync(join(source, "wait.html"), "utf8").replace("/* WAIT_SCRIPT */", () => waiting));
  rmSync(join(dist, "wait.js"));
  mkdirSync(join(dist, "admin"), { recursive: true });
  cpSync(join(source, "scene-studio.html"), join(dist, "admin/scene-studio.html"));
  const media = join(source, "media");
  if (existsSync(media)) {
    mkdirSync(join(dist, "title"), { recursive: true });
    cpSync(media, join(dist, "title"), { recursive: true });
  }
  const titles = join(dist, "title");
  mkdirSync(titles, { recursive: true });
  writeFileSync(join(titles, "changelog.txt"), changelog);
  const maps = resolve(import.meta.dir, "../assets/source/maps");
  for (const name of existsSync(maps) ? readdirSync(maps).sort() : []) {
    const tile = join(maps, name, "tiles/z0/0_0.png");
    if (existsSync(tile)) cpSync(tile, join(titles, "map-" + name + ".png"));
  }
  buildMapGallery(maps, titles, media);
  const studio = new TextEncoder().encode(JSON.stringify(studioContent(CORE_CONTENT)));
  const studioFile = `assets/studio-content.${partHash(studio)}.json`;
  writeFileSync(join(dist, studioFile), studio);
  writeFileSync(join(dist, studioFile + ".br"), brotliCompressSync(studio));
  const data = {
    content: named("content."),
    studioContent: studioFile,
    sky: named("sky."),
    boot: "assets/" + manifest.files[manifest.boot]!.name,
    font: faces[0]!.url,
    game: gameFiles(dist),
  };
  writeFileSync(join(dist, "entry-media.json"), JSON.stringify({ ...data,
    bytes: Object.fromEntries([data.boot, data.content, data.sky, ...data.game].map(path => [path, statSync(join(dist, path)).size])),
  }));
  writeFileSync(join(dist, "scene-catalog.json"), JSON.stringify(wikiSceneCatalog()));
  for (const name of ["entry.js", "studio.js", "entry.css", "title/wynwood-shore.json", "scene-studio.js", "scene-studio.css"])
    writeFileSync(join(dist, name + ".br"), brotliCompressSync(readFileSync(join(dist, name))));
  await titlePoster(dist);
}
if (import.meta.main) await buildEntry(resolve(process.argv[2] ?? "client/dist"));
