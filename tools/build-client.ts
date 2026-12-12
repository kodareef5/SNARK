// Builds client/dist: the bundled shell, the workers and worklets, the page, the content, and the core assets as a boot
// file, a mesh file, a page file, a texture file for each variant and a manifest. An asset file is named after its own
// hash, so a browser keeps it for good. What is fetched whole has a Brotli copy beside it. What is fetched by range is
// stored a part at a time, deflated where that is smaller, and every level is ordered for the vertex cache first, a
// flat one welded. What the first frame waits for holds the survivor's art and, of the rest of the catalogue, what the
// session starts with alone: the definitions, the rigs and a line naming each mesh and clip.

import { FACADE_MATERIALS } from "../client/core/render/facade.ts";
import { takeSources } from "./pack/take-sources.ts";
import { buildAdmin } from "./build-admin.ts";
import { buildEntry } from "./build-entry.ts";
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { Binding } from "../client/core/assets/bind.ts";
import { AssetTable } from "../client/core/assets/table.ts";
import { SKY_MATERIAL } from "../client/core/render/atmosphere.ts";
import { FAR_MESH, farColours } from "../client/core/render/far.ts";
import { SLOT_EDGE_MESH, SLOT_SQUARE_MESH, SLOT_TRIANGLE_MESH, SLOT_VERTEX_MESH } from "../client/core/render/passes/ghost.ts";
import { skyFile, theSky } from "../client/core/render/sky.ts";
import { SPLASH_MESHES } from "../client/core/render/splash-meshes.ts";
import { WATER_MATERIAL } from "../client/core/render/water.ts";
import { WORLD_GENERATED_CONTENT } from "../content/client-generated.ts";
import { CORE_CONTENT } from "../content/core.ts";
import { MASK_MATERIALS, SURFACE_NAMES, surfaceMaterial } from "../content/surfaces.ts";
import { HUMAN } from "../shared/anim/human.ts";
import { HAIR_STYLES, LOOK_HAIR, defaultLook } from "../shared/anim/look.ts";
import { compileContent, type Registry } from "../shared/content/registry.ts";
import { fillSlot, slotsOf } from "../shared/content/slots.ts";
import { describePack } from "../shared/pack/manifest.ts";
import { parsePack, type Pack } from "../shared/pack/pack.ts";
import { TEXTURE_FORMATS } from "../shared/pack/texture.ts";
import { soundsHeard } from "../shared/sound/reach.ts";
import { checkedAmbience, type AmbienceRules } from "../shared/sound/ambience.ts";
import { nodeForms } from "../shared/world/nodes.ts";
import { gameTextures } from "./art/materials.ts";
import { ART, LANDMARKS, SOURCE } from "./art/source.ts";
import { farMeshId } from "../shared/pack/far.ts";
import { BEAM_MESH, MISSING_MESH, WATER_MESH, buildCorePack, importedMeshes } from "./pack/build.ts";
import { writeTextures, type TextureSource } from "./pack/encode.ts";
import { landmarkArt, landmarkPack } from "./pack/far.ts";
import { copyStarterMedia } from "./screens/starter.ts";
import { gameIcons } from "./pack/icons.ts";
import { partHash } from "./pack/manifest.ts";
import { orderPack } from "./pack/order.ts";
import { SOUND_RATES, buildSounds, findSheets, waitingSheets, type SoundReport } from "./pack/sound.ts";
import { bootManifest, splitLandmark, splitPack, writePages, type SplitFile } from "./pack/split.ts";
import { storeParts, type StoreReport } from "./pack/store.ts";
import { STRESS_CARDS, cardPicture, spoilStress, stressMeshes } from "./pack/stress.ts";
import { curveFiles, mapLandmarks, weigh, weighLandmarks } from "./sizes.ts";
import { buildUiAssets, fontFaces } from "./ui/assets.ts";
import { buildPageScript, preloaded } from "./page-script.ts";
import { finishScript, pageWithoutNotes, withoutNotes } from "./script-notes.ts";
import { checkoutBuild } from "../server/reports.ts";
import { sourceWire } from "../server/wire.ts";
import { writeFirstFrame } from "./first-frame.ts";

/** The stress cards as textures to build: every picture of each, from one pixel across up to its top. */
function stressCards(): TextureSource[] {
  return STRESS_CARDS.map((card) => ({ ...card, mips: () => Array.from({ length: Math.log2(card.top) + 1 }, (_, i) => cardPicture(card, 1 << i)) }));
}

/**
 * A file's Brotli copy. The best takes a second or more of every build. `quick` is a tenth larger and takes a few
 * hundredths of that, for a rebuild while developing.
 */
export function brotli(bytes: Uint8Array, quick: boolean, binary = false): Uint8Array {
  if (quick) return brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } });
  const standard = brotliCompressSync(bytes);
  if (!binary) return standard;
  // Font mode also compresses the numeric tables in the first frame's binary files.
  const font = brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_FONT } });
  const best = font.length < standard.length ? font : standard;
  // Nearby packed records also compress well with a 128 KiB window and eight direct distance codes.
  const local = brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_LGWIN]: 17, [constants.BROTLI_PARAM_NDIRECT]: 8 } });
  return local.length < best.length ? local : best;
}

export { withoutNotes };

/** The shell fetches these lists whole, including on a muted page. Some installs have only the stations. */
export function audioCatalogues(dist: string): string[] {
  return ["assets/music/music.json", "assets/radio/stations.json", "assets/radio/songs/songs.json"].filter((name) => existsSync(join(dist, name)));
}

/**
 * What the boot file holds and how the rest is paged: the bodies and default hair of the species on the human skeleton
 * (the survivor's among them) and the meshes the client finds by name in the boot file, and the others grouped by the kind of definition that first draws them and placed in
 * the order of the content, so a page holds what is seen together: a node's living forms apart from what is left of
 * one used up. A mesh no slot names goes with the nearest name that one does.
 */
export function paging(reg: Registry, pack: Pack): { bootSurfaces: ReadonlySet<string>; cutTrees: ReadonlySet<string>; boot: (id: string) => boolean; place: (id: string) => readonly [number, number] } {
  const has = (asset: string, id: string): boolean => asset === "mesh" && pack.meshIndex.has(id);
  const boot = new Set([MISSING_MESH, WATER_MESH, BEAM_MESH, FAR_MESH, "core:fire_cone", "core:fire_lobe"]);
  const bareHair = `/${HAIR_STYLES[defaultLook()[LOOK_HAIR]!]!.id}`;
  const bootSurfaces = new Set<string>();
  const places = new Map<string, readonly [number, number]>();
  const kinds = new Map<string, number>();
  const note = (id: string, kind: string): void => {
    if (id === "" || places.has(id)) return;
    if (!kinds.has(kind)) kinds.set(kind, kinds.size);
    places.set(id, [kinds.get(kind)!, places.size]);
  };
  const kindOf = (k: number): string => `${reg.defs[k]!.type}/${(reg.defs[k] as { class?: string }).class ?? ""}`;
  for (const u of slotsOf(reg.defs.filter((d) => d !== null))) {
    if (u.asset !== "mesh") continue;
    const owner = reg.index.get(u.owner)!;
    const id = fillSlot(u, has).id;
    // A body on the human skeleton is drawn at one level for all its parts, worked out as the scene starts. Of its hair
    // the default style is held, and a head waits bare for the page of another.
    const d = reg.defs[owner]!;
    if (d.type === "species" && d.skeleton === HUMAN.id && (u.slot === "body" || (u.slot === "hair" && u.key.endsWith(bareHair))) && id !== "") boot.add(id);
    if (d.type === "item" && d.ammo?.bolt && ["shot", "flash", "burst"].includes(u.slot) && id !== "") bootSurfaces.add(id);
    note(id, kindOf(owner));
  }
  // Splashes and the builder's slot guides are drawn once their page has come, each set from a page of its own.
  for (const id of SPLASH_MESHES) note(id, "splash");
  for (const id of [SLOT_EDGE_MESH, SLOT_SQUARE_MESH, SLOT_VERTEX_MESH, SLOT_TRIANGLE_MESH]) note(id, "slot");
  const forms = nodeForms(reg), cutTrees = new Set<string>();
  for (let f = 1; f < forms.count; f++) {
    const id = forms.mesh[f]!;
    if (!pack.meshIndex.has(id)) continue;
    note(id, `${kindOf(forms.kind[f]!)}${forms.depleted[f] === 1 ? "/used" : ""}`);
    if (forms.cutSteps[f]! > 0) cutTrees.add(id);
  }
  // The stress scene places its meshes by their rows as it starts (client/core/stress.ts).
  for (const id of pack.meshIndex.keys()) if (id.startsWith("stress:")) boot.add(id);
  const ids = [...pack.meshIndex.keys()].sort();
  const common = (a: string, b: string): number => {
    let n = 0;
    while (n < a.length && a[n] === b[n]) n++;
    return n;
  };
  const named = new Set(places.keys());
  ids.forEach((id, k) => {
    if (named.has(id)) return;
    let before = k - 1, after = k + 1;
    while (before >= 0 && !named.has(ids[before]!)) before--;
    while (after < ids.length && !named.has(ids[after]!)) after++;
    const near = [ids[before], ids[after]].filter((n): n is string => n !== undefined).sort((a, b) => common(id, b) - common(id, a))[0];
    places.set(id, near === undefined ? [kinds.size, 0] : places.get(near)!);
  });
  return { bootSurfaces, cutTrees, boot: (id) => boot.has(id) || bootSurfaces.has(id), place: (id) => places.get(id) ?? [kinds.size, 0] };
}

/** The materials the client finds by name, whose rows what it reads first holds: the world's finishes, the sky's, the water's and the facades' atlases. */
export const NAMED_MATERIALS: ReadonlySet<string> = new Set([...SURFACE_NAMES.map(surfaceMaterial), ...MASK_MATERIALS, SKY_MATERIAL, WATER_MATERIAL, ...FACADE_MATERIALS]);

/** The colour far blocks draw each palette colour in, from every piece's coarsest level in the whole pack, bound as a scene binds it. */
function wholeFarColours(reg: Registry, pack: Pack): number[] {
  const table = new AssetTable(describePack(pack, { name: "", bytes: 0 }), pack);
  const bind = new Binding(reg.defs, table);
  const missing = table.find(MISSING_MESH);
  const meshOf = (k: number): number => {
    const d = reg.defs[k];
    const mesh = d && "mesh" in d && !(d.type === "structure" && d.mesh === "none") ? bind.mesh(d.id, d.type === "species" ? "body" : "mesh") : -1;
    return mesh === missing ? -1 : mesh;
  };
  return [...farColours(reg, pack, meshOf)];
}

/** The content file carries definitions the page cannot generate from its city kit or the orbs' sizes. */
export function clientContent(): Uint8Array {
  const generated = new Set(WORLD_GENERATED_CONTENT.map((d) => d.id));
  return new TextEncoder().encode(JSON.stringify(CORE_CONTENT.filter((d) => !generated.has(d.id))));
}

/**
 * With `stress`, the stress meshes and cards are built as well, three of the meshes listed wrongly, for the page at ?stress=1
 * to draw. With `quick`, the Brotli copies are made quickly and not as small as they can be. `dist` is where it all goes,
 * client/dist if not given.
 */
export async function buildClient(opts: { stress?: boolean; quick?: boolean; dist?: string } = {}): Promise<{ jsBytes: number; packBytes: number }> {
  if (!ART) console.log("Building with generated geometry and the built-in HUD.");
  const root = resolve(import.meta.dir, "..");
  const dist = opts.dist ?? join(root, "client/dist");
  rmSync(join(dist, "assets"), { recursive: true, force: true });
  for (const f of existsSync(dist) ? readdirSync(dist) : []) if (f.startsWith("chunk-")) rmSync(join(dist, f));
  mkdirSync(join(dist, "assets"), { recursive: true });
  const ui = buildUiAssets(dist);
  const mobileArt = readFileSync(join(root, "client/assets/touch-instruments.svg"));
  const mobileName = `assets/touch-instruments.${partHash(mobileArt)}.svg`;
  writeFileSync(join(dist, mobileName), mobileArt);
  // The sky's table and the content are files of their own, not strings in the script.
  const sky = skyFile(theSky().table), skyName = `assets/sky.${partHash(sky)}.bin`;
  writeFileSync(join(dist, skyName), sky);
  const content = clientContent(), contentName = `assets/content.${partHash(content)}.json`;
  writeFileSync(join(dist, contentName), content);
  // The page says hello with the wire version of the source it is built from (shared/net/wire.ts), and build.json keeps it.
  const wire = sourceWire(root)!;
  const pageBuild = { ...checkoutBuild(root), wire };
  const decoder = await Bun.build({ entrypoints: [join(root, "client/assets/pictures-worker.ts")], outdir: join(dist, "assets"), naming: "[name].[ext]", target: "browser", minify: true, sourcemap: "linked" });
  if (!decoder.success) throw new Error(decoder.logs.map(String).join("\n"));
  const decoderFile = join(dist, "assets/pictures-worker.js");
  finishScript(decoderFile);
  const decoderHash = partHash(readFileSync(decoderFile));
  const decoderName = `assets/pictures-worker.${decoderHash}.js`;
  renameSync(decoderFile, join(dist, decoderName));
  const define = { __PICTURE_HASH__: JSON.stringify(decoderHash), __PAGE_BUILD__: JSON.stringify(pageBuild), __MOBILE_ART__: JSON.stringify(mobileName), __HUD_ATLAS_URL__: JSON.stringify(ui.atlas), __FIELD_ART__: JSON.stringify(ui.field), __TOUCH_ATLAS_URL__: JSON.stringify(ui.touch), __SKY_FILE__: JSON.stringify(skyName), __CONTENT_FILE__: JSON.stringify(contentName), __WIRE__: String(wire) };
  // The page's script is main.js and page.js, and each file it fetches later takes what it shares with them from
  // page.js (tools/page-script.ts). Workers and worklets run in their own threads, so each is bundled as a separate file.
  const workers = await Bun.build({ entrypoints: ["client/voice/voice-worker.ts", "client/voice/voice-capture.ts", "client/voice/voice-playback.ts", "client/assets/assets-worker.ts", "client/sound/decode-worker.ts", "client/city/city-worker.ts", "client/debug/shot-worker.ts"].map((f) => join(root, f)), outdir: dist, naming: "[name].[ext]", target: "browser", minify: true, sourcemap: "linked", define });
  if (!workers.success) throw new Error(workers.logs.map(String).join("\n"));
  // Sent without the notes written for readers, as the page's script is (tools/script-notes.ts).
  for (const o of workers.outputs) if (o.path.endsWith(".js")) finishScript(o.path);
  const scripts = [decoderName, ...(await buildPageScript(dist, define, root)), ...workers.outputs.filter((o) => o.path.endsWith(".js")).map((o) => o.path.slice(dist.length + 1))];
  // What main.js imports before it runs, which the page asks for beside it: page.js.
  const pieces = preloaded(dist);
  console.log(`ui           ${ui.bytes} bytes transferred, ${ui.decodedBytes + ui.fieldDecodedBytes} RGBA bytes`);
  await buildAdmin(dist);
  // The music as it is played: each track's layers as Opus, music.json listing them, and the lab to hear them.
  const music = join(root, "assets/source/core/music");
  if (ART && existsSync(join(music, "music.json"))) {
    // The lab goes beside the files it plays: assets/music/listen.html on the dev server.
    cpSync(music, join(dist, "assets/music"), { recursive: true, filter: (f) => statSync(f).isDirectory() || (/\.(opus|json|js|html)$/.test(f) && !f.slice(music.length).includes(`${sep}sound${sep}`)) });
  }
  // The radio as it is played: its stations, and its songs and jingles whole as Opus with songs.json listing them.
  const radio = join(root, "assets/source/core/radio");
  if (existsSync(join(radio, "stations.json"))) {
    mkdirSync(join(dist, "assets/radio"), { recursive: true });
    cpSync(join(radio, "stations.json"), join(dist, "assets/radio/stations.json"));
    if (ART && existsSync(join(radio, "songs/songs.json"))) cpSync(join(radio, "songs"), join(dist, "assets/radio/songs"), { recursive: true, filter: (f) => statSync(f).isDirectory() || /\.(opus|json)$/.test(f) });
  }
  const starter = copyStarterMedia(join(root, "assets/source/core/screens"), dist);
  console.log(`screens      ${starter ? `${starter} default items in media/` : "no default screen media: the art is not installed (bun run media art core-screens)"}`);
  const { registry, errors } = compileContent(CORE_CONTENT);
  if (!registry) throw new Error(`Content cannot be built:\n${errors.join("\n")}`);
  const flatMeshes = ART ? undefined : new Set<string>();
  const sources: TextureSource[] = [...(await gameTextures(SOURCE, null, flatMeshes)), ...(opts.stress ? stressCards() : [])];
  const core = orderPack(buildCorePack([...importedMeshes(), ...(opts.stress ? stressMeshes() : [])], [], flatMeshes));
  const whole = parsePack(core);
  const split = splitPack(core, "core", { ...paging(registry!, whole), separateHits: true });
  const manifest = split.manifest;
  if (split.rigHits) writeFileSync(join(dist, "assets", manifest.rigHits!), split.rigHits);
  const pageFile = split.files.findIndex((f) => f.role === "page");
  let packBytes = 0;
  /** Writes file `i` of the manifest, named after its hash, once its bytes are final. */
  const write = (f: SplitFile, i: number): void => {
    manifest.files[i]!.name = f.name.replace(/\.(\w+)$/, `.${partHash(f.bytes)}.$1`);
    writeFileSync(join(dist, "assets", manifest.files[i]!.name), f.bytes);
    packBytes += f.bytes.length;
  };
  let t0 = performance.now();
  const textures = await writeTextures(manifest, sources, "core", join(dist, "assets"), { pictures: true });
  if (textures.raw > 0) {
    const { pictures, encoded, megapixels } = textures.report;
    const pictureSteps = manifest.textures!.reduce((sum, t) => {
      const bc = t.in.bc;
      return sum + (bc?.hash.filter((_, k) => (bc.pictures ?? 0) & (1 << k)).length ?? 0);
    }, 0);
    console.log(`textures     ${manifest.textures!.length} in ${TEXTURE_FORMATS.length} variants, ${pictureSteps} BC steps stored as AVIF, ${textures.raw} bytes: ${textures.report.taken ? `the last build's files, as every picture is what it was` : `${encoded} of ${pictures} block mips encoded (${megapixels.toFixed(1)} megapixels)`}, ${(performance.now() - t0).toFixed(0)} ms`);
  }
  t0 = performance.now();
  const first = await storeParts(split.files, manifest, { only: split.files.flatMap((f, i) => (f.role === "page" ? [] : [i])) });
  if (opts.stress) spoilStress(first.files, manifest);
  // The pages say where everything else is stored, so they are written and stored after it.
  first.files[pageFile] = { ...first.files[pageFile]!, bytes: writePages(manifest, split.blobs) };
  const { files, report: pages } = await storeParts(first.files, manifest, { only: [pageFile] });
  const parts = [first.report, pages, textures.stored];
  const report = Object.fromEntries((["parts", "raw", "stored", "deflated", "made"] as const).map((k) => [k, parts.reduce((sum, r) => sum + r[k], 0)])) as Record<keyof StoreReport, number>;
  console.log(`parts        ${report.parts} in ${manifest.files.length - 1} files, ${report.raw} bytes stored in ${report.stored}: ${report.deflated} deflated, ${report.made} of them anew, ${manifest.pages!.length} pages in ${pages.stored} bytes, ${(performance.now() - t0).toFixed(0)} ms`);
  files.forEach(write);
  for (const file of manifest.files) if (file.role === "details") {
    const path = join(dist, "assets", file.name);
    writeFileSync(`${path}.br`, brotli(readFileSync(path), opts.quick ?? false));
  }
  manifest.farColours = wholeFarColours(registry!, whole);
  // The inventory pictures, drawn from the meshes and the textures as written, in sheets after the other files.
  const read = (file: number, at: number, bytes: number): Uint8Array => {
    const out = new Uint8Array(bytes);
    const fd = openSync(join(dist, "assets", manifest.files[file]!.name), "r");
    try {
      readSync(fd, out, 0, bytes, at);
    } finally {
      closeSync(fd);
    }
    return out;
  };
  const sheets = manifest.files.length;
  (await gameIcons(core, manifest, read)).forEach((f, k) => write(f, sheets + k));
  // Sounds are a file of their own, fetched a sound at a time and stored as they are coded: those a cue the game fires
  // can reach. The rest go in a file of their own for the sound board, which lists them from loose.json.
  t0 = performance.now();
  const sheetsOfSounds = findSheets();
  const ids = sheetsOfSounds.flatMap((s) => Object.keys(s.sheet.sounds).map((name) => `${s.owner}/sound/${name}`));
  for (const owner of waitingSheets()) console.log(`sounds       ${owner}'s takes are not installed: its occasions play their stand-ins`);
  const sounds = buildSounds(manifest.files.length, undefined, undefined, soundsHeard(ids, registry!));
  if (sounds) {
    manifest.files.push({ name: "core.snsd", role: "sound", bytes: sounds.bytes.length });
    manifest.sounds = sounds.sounds;
    writeFileSync(join(dist, "admin/take-sources.json"), JSON.stringify(takeSources(root, sheetsOfSounds, sounds.sounds)));
    write({ name: "core.snsd", role: "sound", bytes: sounds.bytes }, manifest.files.length - 1);
    const line = (r: SoundReport): string => `${r.sounds} with ${r.takes} takes, ${r.seconds.toFixed(1)} s in ${r.bytes} bytes (${((r.bytes * 8) / Math.max(1, r.seconds) / 1000).toFixed(0)} kbps; s at ${SOUND_RATES.map((k, i) => `${k / 1000}k ${r.rates[i]!.toFixed(0)}`).join(", ")}; ${(r.decoded / 1048576).toFixed(1)} MB decoded), ${r.made} coded anew${r.limited.length > 0 ? `, ${r.limited.length} brought under -1 dB` : ""}`;
    console.log(`sounds       ${line(sounds.report)}; loose ${line(sounds.loose!.report)}, ${(performance.now() - t0).toFixed(0)} ms`);
  }
  // The ambience's rules go with the manifest: about 6 KB the director reads as the sounds start.
  const ambience = join(root, "assets/source/core/world/sound/ambience.json");
  if (manifest.sounds && existsSync(ambience)) manifest.ambience = checkedAmbience(JSON.parse(readFileSync(ambience, "utf8")) as AmbienceRules);
  if (sounds?.loose) {
    const name = `loose.${partHash(sounds.loose.bytes)}.snsd`;
    writeFileSync(join(dist, "assets", name), sounds.loose.bytes);
    writeFileSync(join(dist, "assets/loose.json"), JSON.stringify({ file: name, sounds: sounds.loose.sounds }));
  }
  // The sounds' rows are asked for with the sounds' code once the first frame is drawn (client/shell/main.ts).
  const rows = manifest.sounds ? new TextEncoder().encode(JSON.stringify(manifest.sounds)) : null;
  if (rows) {
    manifest.soundRows = `sounds.${partHash(rows)}.json`;
    writeFileSync(join(dist, "assets", manifest.soundRows), rows);
  }
  writeFileSync(join(dist, "assets/manifest.json"), JSON.stringify(bootManifest(manifest, (id) => NAMED_MATERIALS.has(id))));
  const landmarks = await buildLandmarks(dist, opts.quick ?? false);
  // The page asks for its script and the files the first frame needs as it is read. The server names its map's file, so main.js asks for that.
  // The reaction curves are asked for beside the script, as the page joins a world only once it holds them.
  const boot = `assets/${manifest.files[manifest.boot]!.name}`;
  const modules = ["main.js", ...pieces, ...curveFiles(dist)].map((f) => `<link rel="modulepreload" href="${f}">`).join("\n");
  const html = readFileSync(join(root, "client/index.html"), "utf8")
    // Only the Latin part is asked for early; the rest comes if a name on screen needs it.
    .replace("<!-- HUD_FONT_PRELOAD -->", `<link rel="preload" href="${ui.faces[0]!.url}" as="font" type="font/woff2" crossorigin>`)
    .replace("/* HUD_FONT_FACES */", fontFaces("Hud", ui.faces, "font-style: normal; font-weight: 500; font-display: swap;"))
    .replaceAll("HUD_ATLAS_URL", ui.atlas)
    .replace("<!-- MODULES -->", modules)
    .replace("FETCHED", JSON.stringify(["map.json", "assets/manifest.json", boot, skyName, contentName]));
  writeFileSync(join(dist, "index.html"), pageWithoutNotes(html));
  const fetchedWhole = ["index.html", "assets/manifest.json", boot, skyName, contentName, ...(rows ? [`assets/${manifest.soundRows}`] : []), ...(manifest.rigHits ? [`assets/${manifest.rigHits}`] : []), ...audioCatalogues(dist), ...scripts];
  for (const name of fetchedWhole) {
    const binary = name === boot || name === skyName;
    writeFileSync(join(dist, `${name}.br`), brotli(readFileSync(join(dist, name)), opts.quick ?? false, binary));
  }
  await buildEntry(dist);
  // The commit the client was built from and whether the tree had changes, which a bug report names (server/reports.ts).
  writeFileSync(join(dist, "build.json"), JSON.stringify({ ...pageBuild, at: new Date().toISOString() }) + "\n");
  // What the first frame waits for, part by part and the script by module, beside the last build's (tools/first-frame.ts).
  writeFirstFrame(dist, opts.quick ?? false);
  return { jsBytes: ["main.js", ...pieces].reduce((sum, f) => sum + statSync(join(dist, f)).size, 0), packBytes: packBytes + landmarks };
}

/**
 * Each landmark's files in assets/landmarks: a boot file, a mesh file, a page file and its textures as the core's are made,
 * and the manifest that names them, which a client on a map that places it joins after the core's (shared/pack/join.ts).
 * Its pieces are paged (splitLandmark). Its bytes.
 */
async function buildLandmarks(dist: string, quick: boolean): Promise<number> {
  const out = join(dist, "assets/landmarks");
  mkdirSync(out, { recursive: true });
  let bytes = 0;
  // Their content takes a second to load, so only a build loads it.
  const { LANDMARKS: PLACED } = await import("../content/landmarks/index.ts");
  for (const name of ART && existsSync(LANDMARKS) ? readdirSync(LANDMARKS).filter((n) => statSync(join(LANDMARKS, n)).isDirectory()).sort() : []) {
    // What the core's stages and the landmark before left is collected before a landmark's art is read.
    Bun.gc(true);
    const placed = PLACED.find((l) => l.name === name);
    if (!placed) throw new Error(`assets/source/landmarks/${name} is the art of a landmark content/landmarks/index.ts does not have`);
    const art = landmarkArt(placed);
    const { files: split, manifest, blobs } = splitLandmark(orderPack(landmarkPack(art)), name);
    await writeTextures(manifest, await gameTextures(SOURCE, name), name, out, { pictures: true });
    // As the core's: the pages say where everything else is stored, so they are written and stored after it.
    const pageFile = split.findIndex((f) => f.role === "page");
    const first = await storeParts(split, manifest, { only: split.flatMap((f, i) => (f.role === "page" ? [] : [i])) });
    if (pageFile >= 0) first.files[pageFile] = { ...first.files[pageFile]!, bytes: writePages(manifest, blobs) };
    const { files } = pageFile < 0 ? first : await storeParts(first.files, manifest, { only: [pageFile] });
    files.forEach((f, i) => {
      // Boot files of the same bytes share one name, which a page on a map with several fetches once.
      manifest.files[i]!.name = (i === manifest.boot ? f.name.replace(/^[^.]+\./, "landmark.") : f.name).replace(/\.(\w+)$/, `.${partHash(f.bytes)}.$1`);
      writeFileSync(join(out, manifest.files[i]!.name), f.bytes);
    });
    bytes += manifest.files.reduce((sum, f) => sum + f.bytes, 0);
    writeFileSync(join(out, `${name}.json`), JSON.stringify(bootManifest(manifest)));
    for (const file of [`${name}.json`, manifest.files[manifest.boot]!.name]) writeFileSync(join(out, `${file}.br`), brotli(readFileSync(join(out, file)), quick));
    console.log(`landmark     ${name}: ${manifest.meshes.length} meshes, ${manifest.textures?.length ?? 0} textures, ${manifest.files.map((f) => `${f.role} ${f.bytes}`).join(", ")} bytes`);
    const far = manifest.meshes.find((m) => m.id === farMeshId(name));
    if (far && art.far) console.log(`             ${far.id}: ${art.far.row.pieces.length / 4} pieces, ${far.levels.map((l) => `${l.tris} triangles, ${l.verts} vertices at ${l.error} m`).join("; ")}${art.far.otherwise.length > 0 ? `; drawn otherwise and left out: ${art.far.otherwise.join(", ")}` : ""}`);
  }
  return bytes;
}

/**
 * buildClient in a process of its own, for a caller that goes on running: what the build held is given back when it
 * ends. Its lines go to the caller's. Throws if it fails.
 */
export async function buildClientApart(opts: { stress?: boolean; quick?: boolean; dist?: string } = {}): Promise<void> {
  const args = [...(opts.stress ? ["--stress"] : []), ...(opts.quick ? ["--quick"] : []), "--dist", opts.dist ?? resolve(import.meta.dir, "../client/dist")];
  const code = await Bun.spawn([process.execPath, import.meta.path, ...args], { stdout: "inherit", stderr: "inherit" }).exited;
  if (code !== 0) throw new Error(`the client did not build: the build ended with ${code}`);
}

if (import.meta.main) {
  const t0 = performance.now();
  const flag = (name: string): boolean => process.argv.includes(name);
  const at = process.argv.indexOf("--dist");
  const { jsBytes, packBytes } = await buildClient({ stress: flag("--stress"), quick: flag("--quick"), ...(at >= 0 ? { dist: resolve(process.argv[at + 1]!) } : {}) });
  console.log(`client/dist  main.js ${jsBytes} bytes, assets ${packBytes} bytes, ${(performance.now() - t0).toFixed(0)} ms`);
  // Only `bun run build` is weighed: a build for a caller (buildClientApart) says where it goes.
  const dist = resolve(import.meta.dir, "../client/dist");
  if (!flag("--stress") && at < 0 && ![weigh(dist), weighLandmarks(dist, ART ? mapLandmarks(SOURCE) : undefined)].every(Boolean)) {
    // A quick build's Brotli copies are about a tenth larger than a build's, so a row over its budget here says nothing
    // of the build a player gets: only that one fails.
    if (flag("--quick")) console.log("a quick build: its Brotli rows run about a tenth over a build's, and no row fails it");
    else process.exitCode = 1;
  }
}
