// A city's map, v2: bun tools/maps/city.ts <city> [--from <stage>] [--to <stage>] [--only <stage>]
//
// assets/source/maps/<city>/ holds what people wrote and nothing made (README.md): city.json (the city, its cut and
// its settings), rules.json (its rules over tools/maps/rules), places.json and compositions.json (its named places),
// and whatever look/ holds. This lays them over tools/maps/defaults.json and sources.json into a work folder,
// var/mapdata/<city>/<cut>/<city>/, one for each centre and bounds so a new cut never reads another's downloads, and runs
// the stages there. Each stage is run again only when what it reads, its own code or a stage before it changed
// (stages.json beside them). The map is var/maps/<city>.snmap, shared by every cut: var/maps/<city>/stamp.json names the
// cut and build key that made it, and the build runs again unless they are this run's. Nothing it makes goes into git:
// the downloads are a build's, kept on a machine that does map work and fetched again where they are gone.

import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { withCityLock } from "./city-lock.ts";

const ROOT = resolve(import.meta.dir, "../..");
const HERE = import.meta.dir;
const LEGACY = join(ROOT, "tools/mapdata");
const python = join(LEGACY, ".venv/bin/python");

/**
 * Every file of the repository's own TypeScript `entry` imports, itself and onward, by relative import, sorted, and the
 * JSON beside them it imports. The build's key is its code: with no code in it a fix to ground.ts or pack.ts never
 * built a city again, and each needed a forced --only build.
 */
function importGraph(entry: string): string[] {
  const seen = new Set<string>();
  // A file of the client or the server the build imports is part of the key (the packer takes the page's first-frame
  // rule from client/core/mapload.ts), but not what that file imports in turn: followed, those were 378 files, the
  // client's renderer among them, and nearly any merge of main built all five cities again.
  const leaf = (file: string): boolean => [join(ROOT, "client"), join(ROOT, "server")].some((d) => file.startsWith(`${d}/`));
  const visit = (file: string): void => {
    if (seen.has(file) || !existsSync(file)) return;
    seen.add(file);
    if (!file.endsWith(".ts") || leaf(file)) return;
    for (const m of readFileSync(file, "utf8").matchAll(/(?:from|import)\s*\(?\s*"(\.{1,2}\/[^"]+)"/g)) visit(resolve(file, "..", m[1]!));
  };
  visit(entry);
  return [...seen].sort();
}

type Json = Record<string, unknown>;

/** The stages in order: a name, what it runs, and the files of code it is (its key changes when they do). */
function pythonArgs(...args: string[]): string[] {
  if (!existsSync(python)) throw new Error("This stage needs tools/mapdata/.venv: see tools/maps/README.md");
  return [python, "-I", ...args];
}

const py = (script: string, ...args: string[]) => (work: string): string[] => pythonArgs(join(LEGACY, script), work, ...args);
/** What every Python stage imports, so part of each one's code. */
const COMMON = join(LEGACY, "common.py");
/** How the stages that read heights read them. */
const UNITS = join(LEGACY, "units.py");
// A stage's key is the stage before it's, its code, and what it reads beyond the city's settings (`own`: authored files
// in the city's folder and settings sections no stage before it reads). Too eager is safe; a key that misses an input
// keeps a stale layer, so a section goes in `own` only where one stage alone reads it.
export interface Stage {
  name: string;
  run: (work: string, city: string) => string[];
  code: string[];
  own?: { files: string[]; sections: string[]; folders?: string[] };
  /** It writes `<maps>/<city>.snmap`, which every cut shares, and stands done only while the stamp beside it is its own. */
  stamped?: boolean;
  /** The fetch jobs whose downloads in raw/ it reads, which a kit leaves out (`jobOf` names a download's job). */
  reads?: string[];
}

export const STAGES: Stage[] = [
  { name: "frame", run: py("frame.py", "--force"), code: [join(LEGACY, "frame.py")] },
  { name: "fetch", run: py("fetch.py", "tiger", "dem", "nlcd", "fema", "bathymetry", "osm"), code: [join(LEGACY, "fetch.py"), join(LEGACY, "osm_local.py"), ...["buildings", "features", "osm", "streets", "ways"].map((q) => join(LEGACY, `${q}.overpassql`))] },
  { name: "prepare", run: py("prepare.py"), code: [join(LEGACY, "prepare.py"), join(LEGACY, "streets.py")], reads: ["tiger", "dem", "nlcd", "fema", "osm"] },
  { name: "attributes", run: (work) => ["bun", join(ROOT, "tools/mapworld/fetch-attributes.ts"), work], code: [join(ROOT, "tools/mapworld/fetch-attributes.ts")], reads: ["fema"] },
  { name: "split", run: py("split.py"), code: [join(LEGACY, "split.py"), UNITS], reads: ["osm"] },
  { name: "future", run: py("future.py"), code: [join(LEGACY, "future.py"), join(LEGACY, "tunnels.py")] },
  { name: "fine", run: py("fine.py"), code: [join(LEGACY, "fine.py"), join(LEGACY, "tunnels.py")] },
  { name: "bathymetry", run: py("bathy.py"), code: [join(LEGACY, "bathy.py")], reads: ["bathymetry"] },
  // A city that does not split fetched no outlines of its buildings: labels answers that query from its cut (osm_local.py).
  { name: "labels", run: py("labels.py"), code: [join(LEGACY, "labels.py"), UNITS, join(LEGACY, "osm_local.py")], own: { files: ["heights.json"], sections: [] }, reads: ["osm"] },
  { name: "ways", run: py("ways.py"), code: [join(LEGACY, "ways.py"), UNITS], reads: ["osm"] },
  // The world stage reads raw/osm/all.json too, which a kit keeps.
  { name: "world", run: py("world.py", "--accept"), code: [join(LEGACY, "world.py")], own: { files: ["world.json"], sections: ["world"] } },
  { name: "vocabulary", run: py("vocabulary.py"), code: [join(LEGACY, "vocabulary.py"), join(HERE, "rules/tables.json"), join(ROOT, "tools/mapworld/rules/default.json")],
    own: { files: ["rules.json", "places.json", "compositions.json", "districts.json"], sections: ["ruins"] } },
  // The build reads the city's street overlay (streets/*.jsonl) alone, so an entry there builds the map again and no stage before it.
  { name: "build", run: (work) => ["bun", join(ROOT, "tools/mapworld/build.ts"), work], code: importGraph(join(ROOT, "tools/mapworld/build.ts")), own: { files: [], sections: [], folders: ["streets"] }, stamped: true },
];

const readJson = (path: string): Json => JSON.parse(readFileSync(path, "utf8")) as Json;
const sha = (...parts: (string | Uint8Array)[]): string => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return h.digest("hex");
};

// These five fetch keys differ only in how a failed transfer is retried (Maps v3 at 4e5df30ab).
const completedFetches = new Map([
  ["352e77885c67dfdffedac86a0ed3fa9e19fb30e1cb55de1ce16d42deb0648a1a", "2945fa2252ce544e5a6c343b9bac27ca6a22ba8ae454a26f6f5a165dd26617f1"],
  ["38cbe5538f2a48844015f14f42bc7fa5a967f01621632a1a05dc5c780ab54a69", "40a4078987d3410584cb016ac3b605e96f8f0f03dc722400028e795586fa652d"],
  ["d39ca17d0c983724f129f19aa41e3dcd020fd40d01931b553101a78c889d1a76", "295edfd12b81eb6dc6fec250bebb445855c9d673a99b39f1e4b36f46df0eacf0"],
  ["9232eba2fa0ccd0755c1a83b3263dd88966c7bf140a320c322e752d5092beebc", "09e28c2911736dbd25a417826d1b16d6cb9e52afaddc2283dc16333713dccfc4"],
  ["38bb547c258469c3c2042e719321b6f8d2addc78c62c0075b9f8d046116dea46", "186ebe317f8d7809a1f381ae6cc791740da6152cdd8beb0c9fe828db9e00b01a"],
]);

function stageKey(stage: Stage, chain: string, own: (string | Uint8Array)[], held?: string): string {
  const files = stage.code.some((f) => f.endsWith(".py")) ? [...stage.code, COMMON] : stage.code;
  const code = files.map((f) => readFileSync(f));
  const key = sha(chain, stage.name, ...code, ...own);
  if (!held || key === held || stage.name !== "fetch") return key;
  if (completedFetches.get(key) === held) return held;
  // Four published v3 kits fetched the same OSM bytes before curl retried broken transfers.
  const osm = files.findIndex((f) => f.endsWith("/osm_local.py"));
  if (osm < 0) return key;
  const present = code[osm]!.toString("utf8");
  const earlier = present.replace("['curl', '-sSL', '--retry', '5', '--retry-all-errors', '-o'", "['curl', '-sSL', '--retry', '5', '-o'");
  if (earlier === present) return key;
  code[osm] = Buffer.from(earlier);
  return sha(chain, stage.name, ...code, ...own) === held ? held : key;
}

/** `over` laid on `base`: objects key by key, anything else replaced; keys starting "_" are notes and dropped. */
function lay(base: unknown, over: unknown): unknown {
  if (over === undefined) return base;
  if (base && over && typeof base === "object" && typeof over === "object" && !Array.isArray(base) && !Array.isArray(over)) {
    const out: Json = { ...(base as Json) };
    for (const [k, v] of Object.entries(over as Json)) if (!k.startsWith("_")) out[k] = lay(out[k], v);
    return out;
  }
  return over;
}
const notes = (v: Json): Json => Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith("_")));

/**
 * The settings the stages read, as one file: the defaults, then the shared sources (footprints with the city's own
 * split settings), then the city's own keys. The stages are the old tools/mapdata ones and read the old file's shape.
 */
export function compose(city: Json): Json {
  const defaults = notes(readJson(join(HERE, "defaults.json")));
  const sources = notes(readJson(join(HERE, "sources.json")));
  const own = notes(city);
  const merged = lay(lay(defaults, sources), own) as Json;
  if (own.v !== 2) throw new Error(`${own.name}: city.json is not v2 (no "v": 2); see tools/maps/README.md`);
  delete merged.v;
  const bounds = own.bounds as number[] | undefined;
  if (!bounds || bounds.length !== 4) throw new Error(`${own.name}: city.json needs bounds [west, south, east, north]`);
  // The south-east corner on the lattice: today's squares put theirs, at east 4,064 and south -4,064, on its middle.
  merged.frame = [2048 - (bounds[2] - 4064) / 64, 2048 + (bounds[1] + 4064) / 64];
  return merged;
}

/**
 * What can be known wrong from a city's own files, thrown before the first stage rather than an hour on: each was a
 * build that died at its vocabulary or its last step on 2026-11-18.
 */
function preflight(name: string, settings: Json, source: string): void {
  const fail = (why: string): never => { throw new Error(`${name}: ${why}`); };
  if ((settings.ruins as Json | undefined)?.rules_from) fail(`city.json's ruins.rules_from names another map's vocabulary, which v2 has no folder for: its tables are tools/maps/rules/tables.json and the city's own rules.json`);
  const world = (settings.world ?? {}) as Json;
  const authored = existsSync(join(source, "world.json")) ? ((readJson(join(source, "world.json")).spawns ?? []) as { name: string }[]) : [];
  const wanted = (world.spawn_places ?? []) as (string | { name: string })[];
  const names = [...new Set([...authored.map((s) => s.name), ...wanted.map((w) => (typeof w === "string" ? w : w.name))])];
  if (names.length > 16) fail(`${names.length} spawn points named (world.json's and spawn_places), and a map file holds 16`);
  const long = names.filter((n) => new TextEncoder().encode(n).length > 48);
  if (long.length > 0) fail(`spawn point names over 48 bytes: ${long.join(", ")}`);
}

/** Where a run reads and writes, and which stages it runs; a test gives its own table and folders. */
export interface CityRun {
  stages?: Stage[];
  /** The city's authored folder; assets/source/maps/<city>. */
  source?: string;
  /** Where the cuts' work folders go; var/mapdata. */
  mapdata?: string;
  /** Where the map and its stamp go; var/maps. */
  maps?: string;
  /** The stages' working directory; the repository. */
  cwd?: string;
  from?: string;
  to?: string;
  only?: string;
  /** Another cut of the city than its city.json's, to compare: its stages run in its own work folder up to the build's, and `current` stays. */
  bounds?: readonly number[];
}

/** `from` copied to `to` with nothing more: a file gone from `from` goes from `to`, and so does `to` when `from` is gone. */
function mirror(from: string, to: string): void {
  if (!existsSync(from)) {
    rmSync(to, { recursive: true, force: true });
    return;
  }
  cpSync(from, to, { recursive: true });
  const prune = (dir: string): void => {
    for (const e of readdirSync(join(to, dir), { withFileTypes: true })) {
      const rel = join(dir, e.name);
      if (!existsSync(join(from, rel))) rmSync(join(to, rel), { recursive: true, force: true });
      else if (e.isDirectory()) prune(rel);
    }
  };
  prune("");
}

/** Whether `<maps>/<city>/stamp.json` names this cut and key, and the map beside it is the file it describes. */
function stampHolds(maps: string, city: string, cut: string, key: string): boolean {
  const path = join(maps, city, "stamp.json");
  const file = join(maps, `${city}.snmap`);
  if (!existsSync(path) || !existsSync(file)) return false;
  try {
    const stamp = readJson(path) as { cut?: string; key?: string; bytes?: number; mtimeMs?: number };
    const made = statSync(file);
    return stamp.cut === cut && stamp.key === key && stamp.bytes === made.size && stamp.mtimeMs === made.mtimeMs;
  } catch {
    return false;
  }
}

/** The fetch job a download in downloads.json is of, by the name fetch.py keeps it under. */
export function jobOf(name: string, settings: Json): string {
  if (name.startsWith("tl_")) return "tiger";
  if (name === ((settings.nlcd ?? {}) as Json).file) return "nlcd";
  return name.includes("/") ? name.split("/")[0]! : name;
}

interface Download { bytes?: number; sha256?: string; md5?: string }

/**
 * The jobs whose downloads differ between two downloads.json records: one fetched, gone or of other bytes. A record
 * without a SHA-256 (an extract recorded before they had one) is held to its MD5.
 */
export function changedJobs(before: Record<string, Download>, after: Record<string, Download>, settings: Json): string[] {
  const same = (a: Download | undefined, b: Download | undefined): boolean => {
    if (!a || !b || a.bytes !== b.bytes) return false;
    if (a.sha256 && b.sha256) return a.sha256 === b.sha256;
    return Boolean(a.md5 && b.md5 && a.md5 === b.md5);
  };
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...new Set([...names].filter((n) => !same(before[n], after[n])).map((n) => jobOf(n, settings)))].sort();
}

/** One run of a city's stages: the CLI's whole work, its folders and stage table open to a test. */
export function runCity(name: string, o: CityRun = {}): { cut: string; work: string; ran: string[]; current: boolean } {
  const stages = o.stages ?? STAGES;
  const cwd = o.cwd ?? ROOT;
  const maps = o.maps ?? join(ROOT, "var/maps");
  const names = stages.map((s) => s.name);
  const only = o.only;
  const from = names.indexOf(only ?? o.from ?? names[0]!);
  // Another cut stops before the build: its map would be written over the city's own.
  const to = names.indexOf(only ?? o.to ?? (o.bounds ? names[names.length - 2]! : names[names.length - 1]!));
  if (o.bounds && names[to] === names[names.length - 1]) throw new Error(`${name}: another cut's stages stop before the build`);
  if (from < 0 || to < 0) throw new Error(`the stages are ${names.join(", ")}`);

  const source = o.source ?? join(ROOT, "assets/source/maps", name);
  const city = readJson(join(source, "city.json"));
  if (o.bounds) city.bounds = [...o.bounds];
  const settings = compose(city);
  preflight(name, settings, source);
  const cut = sha(JSON.stringify([settings.centre, settings.bounds])).slice(0, 10);
  const top = join(o.mapdata ?? join(ROOT, "var/mapdata"), name);
  const work = join(top, cut, name);
  return withCityLock(top, cut, () => {
    mkdirSync(join(work, "ruins"), { recursive: true });
    return stagesOf(name, { stages, names, cwd, maps, source, settings, cut, top, work, from, to, only, other: o.bounds !== undefined });
  });
}

interface Prepared {
  stages: Stage[]; names: string[]; cwd: string; maps: string; source: string; settings: Json;
  cut: string; top: string; work: string; from: number; to: number; only: string | undefined;
  /** Another cut than the city's own: `current` stays. */
  other: boolean;
}

function stagesOf(name: string, p: Prepared): { cut: string; work: string; ran: string[]; current: boolean } {
  const { stages, names, cwd, maps, source, settings, cut, top, work, from, to, only } = p;
  const ran: string[] = [];
  // TIGER's roads and water come a county a file: the counties the cut touches, unless city.json names them.
  const tiger = settings.tiger as Json;
  if (!tiger.counties) {
    const kept = join(top, cut, "counties.json");
    if (!existsSync(kept)) {
      const [lon, lat] = settings.centre as number[];
      const run = Bun.spawnSync(pythonArgs(join(HERE, "counties.py"), String(lon), String(lat), ...(settings.bounds as number[]).map(String)), { cwd: ROOT, stderr: "inherit" });
      if (run.exitCode !== 0) throw new Error("counties.py failed");
      writeFileSync(kept, run.stdout);
    }
    const counties = JSON.parse(readFileSync(kept, "utf8")) as { geoid: string; name: string }[];
    tiger.counties = counties.map((c) => c.geoid);
    tiger.source = `Census TIGER/Line ${tiger.year}, ${counties.map((c) => c.name).join(", ")}`;
  }

  // The work folder's inputs, written only where they changed, so the stages' keys follow what they hold.
  const write = (rel: string, text: string): void => {
    const path = join(work, rel);
    mkdirSync(resolve(path, ".."), { recursive: true });
    if (!existsSync(path) || readFileSync(path, "utf8") !== text) writeFileSync(path, text);
  };
  write("city.json", `${JSON.stringify(settings, null, 2)}\n`);
  // The vocabulary's seed: the shared tables with the city's rules over them, less what vocabulary.py makes (its MADE:
  // the budgets it scales by the city's footprints, its districts and compositions). A file of its own, which the stage
  // reads and never writes: merged into ruins/vocabulary.json, the stage's own output, it was written back over the
  // stage's budgets, and a build that ran without that stage took 1.5 M pieces where Tampa's were 13.4 M.
  const tables = notes(readJson(join(HERE, "rules/tables.json")));
  const rules = existsSync(join(source, "rules.json")) ? notes(readJson(join(source, "rules.json"))) : {};
  const MADE = new Set(["districts", "budgets", "compositions", "composed"]);
  const seeded = Object.fromEntries(Object.entries({ ...tables, ...rules }).filter(([k]) => !MADE.has(k)));
  write("ruins/vocabulary.seed.json", `${JSON.stringify(seeded, null, 2)}\n`);
  // Never a file a stage writes: vocabulary.py reads the authored places and writes ruins/places.json resolved.
  for (const [from, to] of [["places.json", "ruins/places.authored.json"], ["heights.json", "blocks/heights.authored.json"], ["compositions.json", "ruins/compositions.json"], ["districts.json", "ruins/districts.json"],
    ["world.json", "world/authored.json"]] as const) {
    if (existsSync(join(source, from))) write(to, readFileSync(join(source, from), "utf8"));
    else rmSync(join(work, to), { force: true });
  }
  mirror(join(source, "look"), join(work, "look"));
  // The street overlay as written, its files alone: one taken out of the city's folder is taken out here too.
  const overlay = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort() : []);
  for (const f of overlay(join(work, "streets"))) if (!existsSync(join(source, "streets", f))) unlinkSync(join(work, "streets", f));
  for (const f of overlay(join(source, "streets"))) write(join("streets", f), readFileSync(join(source, "streets", f), "utf8"));

  const save = (path: string, value: object): void => {
    const part = `${path}.part`;
    writeFileSync(part, `${JSON.stringify(value, null, 2)}\n`);
    renameSync(part, path);
  };
  const keysPath = join(work, "stages.json");
  const keys = (existsSync(keysPath) ? readJson(keysPath) : {}) as Record<string, string>;
  const ownSections = new Set(stages.flatMap((s) => s.own?.sections ?? []));
  // A section a later stage owns keys from that stage on; of `world`, prepare reads the sea's height alone, which stays
  // in the chain, so moving a spawn point costs the world stage onward and not prepare's half hour.
  const sea = ((settings.world ?? {}) as Json).seaNavd88 ?? null;
  let chain = sha(JSON.stringify({ ...Object.fromEntries(Object.entries(settings).filter(([k]) => !ownSections.has(k))), sea }));
  console.log(`${name}: cut ${cut}, ${(settings.bounds as number[]).join(", ")}; work ${work}`);
  // Each stage's key as the inputs and code stand now, run or not, for `current` below.
  const now: Record<string, string> = {};
  // A stage stands done when its key is today's; the map's stage also needs the stamp beside the map to be its own.
  const done = (s: Stage): boolean => keys[s.name] === now[s.name] && (!s.stamped || stampHolds(maps, name, cut, now[s.name]!));
  for (const stage of stages) {
    const own = stage.own ? [JSON.stringify(stage.own.sections.map((s) => settings[s] ?? null)),
      ...stage.own.files.map((f) => (existsSync(join(source, f)) ? readFileSync(join(source, f)) : `no ${f}`)),
      ...(stage.own.folders ?? []).flatMap((d) => overlay(join(source, d)).flatMap((f) => [`${d}/${f}`, readFileSync(join(source, d, f))]))] : [];
    chain = stageKey(stage, chain, own, keys[stage.name]);
    now[stage.name] = chain;
  }
  const records = (path: string): Record<string, Download> => (existsSync(path) ? readJson(path) : {}) as Record<string, Download>;
  for (let i = from; i <= to; i++) {
    const stage = stages[i]!;
    const key = now[stage.name]!;
    if (done(stage) && !only) {
      console.log(`== ${stage.name}: unchanged`);
      continue;
    }
    if (keys[stage.name] === key && stage.stamped) console.log(`== ${stage.name}: ${name}.snmap is another cut's or build's`);
    // A kit's work folder (tools/maps/kit.ts) has no downloads: a stage that reads them runs after fetch makes them.
    const kitted = join(work, "raw/KIT");
    if (existsSync(kitted) && stage.reads?.length && names.includes("fetch")) {
      console.log(`== ${stage.name} reads the downloads a kit leaves out: fetching them first`);
      // The kit's records as it came, kept until a fetch ends whole: one cut short has rewritten some of them.
      const kept = join(work, "raw/downloads.kit.json");
      if (!existsSync(kept)) save(kept, records(join(work, "downloads.json")));
      const fetched = Bun.spawnSync(stages[names.indexOf("fetch")]!.run(work, name), { cwd, env: process.env, stdout: "inherit", stderr: "inherit" });
      if (fetched.exitCode !== 0) throw new Error(`${name}: fetch failed with ${fetched.exitCode}`);
      // A source served anew under the same request (a newer extract) must not meet layers made from the old one.
      const changed = changedJobs(records(kept), records(join(work, "downloads.json")), settings);
      const first = stages.findIndex((s) => s.reads?.some((j) => changed.includes(j)));
      if (first >= 0) {
        for (const later of stages.slice(first)) delete keys[later.name];
        save(keysPath, keys);
      }
      unlinkSync(kitted);
      unlinkSync(kept);
      if (first >= 0 && first < i) {
        const why = `${changed.join(", ")} fetched again differs from what the kit's layers were made from (downloads.json)`;
        if (first < from || only) throw new Error(`${name}: ${why}; run bun tools/maps/city.ts ${name} --from ${names[first]}`);
        console.log(`== ${why}: from ${names[first]} again`);
        i = first - 1;
        continue;
      }
    }
    // The city's map, which every cut shares, is never made over a stage left out of date by --only or --from.
    const stale = stage.stamped ? stages.slice(0, i).filter((s) => keys[s.name] !== now[s.name]).map((s) => s.name) : [];
    if (stale.length > 0) throw new Error(`${name}: ${stale.join(", ")} out of date for this ${stage.name}, which would stamp ${name}.snmap as current; run bun tools/maps/city.ts ${name} --from ${stale[0]}, or build apart with bun tools/mapworld/build.ts ${work} --out <folder>`);
    const t0 = performance.now();
    console.log(`== ${stage.name}`);
    // This stage and every one after it are out of date from now until each runs again: a run that dies half way must
    // not leave a key standing over half-written layers.
    for (const later of stages.slice(i)) delete keys[later.name];
    save(keysPath, keys);
    const env = stage.stamped ? { ...process.env, SNARK_MAP_STAMP: JSON.stringify({ cut, key }) } : process.env;
    const run = Bun.spawnSync(stage.run(work, name), { cwd, env, stdout: "inherit", stderr: "inherit" });
    ran.push(stage.name);
    if (run.exitCode !== 0) throw new Error(`${name}: ${stage.name} failed with ${run.exitCode}`);
    if (stage.name === "fetch") rmSync(kitted, { force: true });
    if (stage.stamped && !stampHolds(maps, name, cut, key)) throw new Error(`${name}: ${stage.name} left no stamp for cut ${cut} beside ${join(maps, `${name}.snmap`)}`);
    keys[stage.name] = key;
    save(keysPath, keys);
    console.log(`== ${stage.name} done in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  }
  // current: the cut built last, once every stage of it stands done with today's inputs and code (a run --to fetch, or
  // a stage whose key no longer matches, leaves it where it was), so a tool
  // reading it never meets a cut half built. A new link under another name, renamed over the old: no moment without one.
  if (p.other || !stages.every(done)) return { cut, work, ran, current: false };
  const current = join(top, "current");
  const next = `${current}.${process.pid}`;
  symlinkSync(join(cut, name), next);
  renameSync(next, current);
  return { cut, work, ran, current: true };
}

function main(): void {
  const args = process.argv.slice(2);
  const name = args[0];
  if (!name || name.startsWith("-")) {
    console.error("bun tools/maps/city.ts <city> [--from <stage>] [--to <stage>] [--only <stage>] [--bounds west,south,east,north]");
    process.exit(2);
  }
  const opt = (flag: string): string | undefined => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  const bounds = opt("--bounds")?.split(",").map(Number);
  runCity(name, { from: opt("--from"), to: opt("--to"), only: opt("--only"), ...(bounds ? { bounds } : {}) });
}

if (import.meta.main) main();
