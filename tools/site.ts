// `bun run site`: the lobby site as plain files in site/dist, for any static host. site/site.json says whose site it
// is and which lists it reads; site/page holds the page.
//
//   bun run site                      the page with the changelog in it, its stylesheet, scripts, pictures, films and font
//   bun run site -- --wiki [folder]   and a built wiki (client/dist/wiki) with the small files it names beside it
//   bun run site -- --deploy <folder> [--name <worker>] [--domain example.org]...
//                                     and what a Cloudflare deploy reads, in a folder of its own (site/README.md)

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { linkOf } from "../server/site.ts";
import { titleReleases } from "./build-entry.ts";
import { fontFaces, hudFaces } from "./ui/assets.ts";
import { addressesOf } from "./wiki/links.ts";
import { BASE, SOURCE } from "./wiki/html.ts";

const ROOT = resolve(import.meta.dir, "..");
const PAGES = ["index.html"];
/** The pictures the page shows, each from where git keeps it: the title's poster by orientation, and the emblem. */
const PICTURES = { poster: "site/page/media/title.webp", posterTall: "site/page/media/title-portrait.webp", emblem: "client/entry/media/snark-emblem.webp" };
/** The poster's films, wide and tall, each in the kinds a browser may take, in the order it tries them (tools/title/film.ts). */
const FILMS = { film: ["site/page/media/title.webm", "site/page/media/title.mp4"], filmTall: ["site/page/media/title-portrait.webm", "site/page/media/title-portrait.mp4"] };
/** How many of the newest releases the changelog shows open. */
const RELEASES_OPEN = 2;
/** The most one file a wiki names beside itself may weigh and still be copied with it. */
export const WIKI_FILE_MOST = 4 * 1024 * 1024;
/** What a wiki names that is never copied with it, and why. */
const NEVER: readonly (readonly [RegExp, string])[] = [[/^\/studio\.html$/, "the game's 3D view"], [/\.snpk$/, "a pack of the game"]];

export interface SiteHost {
  name: string;
  url: string;
  note: string;
}
/** site/site.json. */
export interface Site {
  name: string;
  tagline: string;
  links: { wiki: string; repository: string; discord: string };
  directories: string[];
  hosts: SiteHost[];
}

const esc = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const web = (v: unknown): v is string => typeof v === "string" && /^https?:\/\//i.test(v) && linkOf(v) === v;
const webOrPath = (v: unknown): v is string => typeof v === "string" && v !== "" && linkOf(v) === v;

/** site.json as the pages take it. Throws, naming everything wrong with it. */
export function siteOf(raw: unknown): Site {
  const wrong: string[] = [];
  const only = (of: Record<string, unknown>, known: readonly string[], where = ""): void => {
    for (const key of Object.keys(of)) if (!known.includes(key)) wrong.push(`${where}"${key}" is not a setting`);
  };
  const words = (v: unknown, name: string, most: number, needed: boolean): string => {
    const ok = typeof v === "string" && v.trim().length <= most && (!needed || v.trim() !== "");
    if (!ok) wrong.push(`${name} is ${needed ? "words" : 'words or ""'}, at most ${most} characters`);
    return ok ? v.trim() : "";
  };
  const said = isRecord(raw) ? raw : {};
  if (!isRecord(raw)) wrong.push("it is { name, tagline, links, directories, hosts }");
  only(said, ["name", "tagline", "links", "directories", "hosts"]);

  const links = { wiki: "", repository: "", discord: "" };
  const given = isRecord(said.links) ? said.links : {};
  if (!isRecord(said.links)) wrong.push("links is { wiki, repository, discord }");
  only(given, Object.keys(links), "links: ");
  for (const key of Object.keys(links) as (keyof typeof links)[]) {
    const v = given[key];
    if (typeof v === "string" && (v === "" || (key === "discord" ? web(v) : webOrPath(v)))) links[key] = v;
    else if (isRecord(said.links)) wrong.push(`links.${key} is an http or https address${key === "discord" ? "" : ", a path of the site (/wiki/)"} or ""`);
  }

  const lists = Array.isArray(said.directories) && said.directories.every(webOrPath) ? (said.directories as string[]) : [];
  if (!Array.isArray(said.directories) || lists.length !== said.directories.length) wrong.push('directories is the addresses or paths of the world lists, like ["/directory"]');

  if (!Array.isArray(said.hosts)) wrong.push("hosts is a list of { name, url, note }, or []");
  const hosts = (Array.isArray(said.hosts) ? said.hosts : []).map((h, i): SiteHost => {
    const host = isRecord(h) ? h : {};
    only(host, ["name", "url", "note"], `host ${i + 1}: `);
    if (!web(host.url)) wrong.push(`host ${i + 1}: url is an http or https address`);
    return { name: words(host.name, `host ${i + 1}: name`, 60, true), url: String(host.url), note: words(host.note, `host ${i + 1}: note`, 160, false) };
  });

  const site: Site = { name: words(said.name, "name", 60, true), tagline: words(said.tagline, "tagline", 160, false), links, directories: lists, hosts };
  if (wrong.length > 0) throw new Error(`site/site.json is not right:\n  ${wrong.join("\n  ")}`);
  return site;
}

/** A page of site/page with each {{word}} replaced by its value, which is HTML. Throws for a word with no value. */
export function fill(page: string, values: Readonly<Record<string, string>>): string {
  return page.replace(/\{\{(\w+)\}\}/g, (_, word: string) => {
    if (!Object.hasOwn(values, word)) throw new Error(`a page of site/page names {{${word}}}, which the build does not fill`);
    return values[word]!;
  });
}

/** The site's links as a page shows them: `links` in order, each a label and where it goes, those going nowhere left out. */
export function linksLine(links: readonly (readonly [label: string, href: string])[]): string {
  return links.filter(([, href]) => href !== "").map(([label, href]) => `<a href="${esc(href)}"${href.startsWith("/") ? "" : ' rel="noopener"'}>${esc(label)}</a>`).join("");
}

/** The preferred hosts as the page shows them under its hosting words, or nothing when the site names none. */
export function hostsBlock(hosts: readonly SiteHost[]): string {
  if (hosts.length === 0) return "";
  const rows = hosts.map((h) => `<li><a href="${esc(h.url)}" rel="noopener">${esc(h.name)}</a>${h.note ? `<span>${esc(h.note)}</span>` : ""}</li>`);
  return `<div class="hosts"><h3>Places to rent or run a world</h3><ul>${rows.join("")}</ul></div>`;
}

/**
 * Where the page's hosting words send a reader: the repository to clone, its licence and its hosting guide. A site
 * whose repository link is a GitHub repository names its own; any other names the game's.
 */
export function sourceOf(repository: string): { repository: string; clone: string; licence: string; guide: string } {
  const at = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+?(?:\.git)?\/?$/.test(repository) ? repository.replace(/(\.git)?\/?$/, "") : SOURCE;
  return { repository: at, clone: `git clone ${at}.git`, licence: `${at}/blob/main/LICENSE`, guide: `${at}/blob/main/deploy/README.md` };
}

/** The changelog as the page shows it, laid out as the title's: each release with its features, the newest `open` of them open. */
export function changelogBlock(releases: ReturnType<typeof titleReleases>, open = RELEASES_OPEN): string {
  // A setting's name between backticks is shown as code.
  const line = (text: string): string => esc(text).replace(/`([^`]+)`/g, "<code>$1</code>");
  return releases.map((r, i) => {
    const groups = r.groups.map((g) => `<h4>${esc(g.feature)}</h4><ul>${g.bullets.map((b) => `<li>${line(b)}</li>`).join("")}</ul>`);
    return `<details${i < open ? " open" : ""}><summary><h3>${esc(r.version)} <time datetime="${esc(r.date)}">${esc(r.date)}</time></h3></summary>${groups.join("")}</details>`;
  }).join("\n");
}

export interface WikiTakes {
  /** The files to copy from the built client, as paths from its root. */
  take: string[];
  left: { address: string; why: string }[];
}

/**
 * What a copy of a built wiki takes from the built client beside it: each file outside /wiki/ that the wiki's pages and
 * stylesheets (`texts`) name, where `size` knows it and it weighs `most` bytes or less. `left` says what it does not take.
 */
export function wikiTakes(texts: Iterable<string>, size: (address: string) => number | undefined, most = WIKI_FILE_MOST): WikiTakes {
  const named = new Set<string>();
  for (const text of texts) {
    for (const address of addressesOf(text)) named.add(address);
    for (const match of text.matchAll(/url\(\s*["']?(\/[^"')\s?#]+)/g)) named.add(decodeURIComponent(match[1]!));
  }
  const out: WikiTakes = { take: [], left: [] };
  for (const address of [...named].sort()) {
    if (address.startsWith(BASE) || address.endsWith("/")) continue;
    const bytes = size(address);
    const why = NEVER.find(([pattern]) => pattern.test(address))?.[1]
      ?? (address.split("/").includes("..") ? "not a plain path"
        : bytes === undefined ? "not in the built client"
        : bytes > most ? `${(bytes / 1048576).toFixed(1)} MB`
        : "");
    if (why) out.left.push({ address, why });
    else out.take.push(address);
  }
  return out;
}

/** A folder as the tool names it: from the repository's top where it is under it. */
const shown = (folder: string): string => (relative(ROOT, folder).startsWith("..") ? folder : relative(ROOT, folder));

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${relative(ROOT, file)} is not JSON: ${e instanceof Error ? e.message : e}`);
  }
}

const hashed = (name: string, bytes: Uint8Array): string => name.replace(/(\.\w+)$/, `.${new Bun.CryptoHasher("sha256").update(bytes).digest("hex").slice(0, 12)}$1`);

export interface Built {
  /** Every file written, as a path under `out`. */
  files: string[];
  bytes: number;
  /** The lines the tool prints: what it wrote and what it left out. */
  said: string[];
}

/** Writes the site to `out`, which it empties first, with the built wiki at `wiki` if one is named. */
export async function buildSite(site: Site, out: string, wiki?: string): Promise<Built> {
  const said: string[] = [];
  const line = (label: string, text: string): void => void said.push(`${label.padEnd(12)} ${text}`);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const own: string[] = [];
  const write = (name: string, bytes: Uint8Array | string): string => {
    mkdirSync(dirname(join(out, name)), { recursive: true });
    writeFileSync(join(out, name), bytes);
    own.push(name);
    return name;
  };

  if (wiki !== undefined) {
    if (!existsSync(join(wiki, "index.html"))) throw new Error(`${wiki} holds no built wiki: build one (bun run wiki), or name its folder after --wiki`);
    const client = dirname(wiki);
    const pages = [...new Bun.Glob("**/*.{html,css}").scanSync({ cwd: wiki, onlyFiles: true })];
    const takes = wikiTakes(pages.map((p) => readFileSync(join(wiki, p), "utf8")), (address) => {
      const file = join(client, address);
      return existsSync(file) && statSync(file).isFile() ? statSync(file).size : undefined;
    });
    cpSync(wiki, join(out, "wiki"), { recursive: true });
    for (const address of takes.take) {
      mkdirSync(dirname(join(out, address)), { recursive: true });
      cpSync(join(client, address), join(out, address));
    }
    const count = [...new Bun.Glob("**/*").scanSync({ cwd: join(out, "wiki"), onlyFiles: true })].length;
    line("wiki", `${count} files from ${shown(wiki)}${takes.take.length ? `, and beside it ${takes.take.join(", ")}` : ""}`);
    if (takes.left.length) line("left out", takes.left.map((l) => `${l.address} (${l.why})`).join(", "));
  }

  const bundle = await Bun.build({ entrypoints: [join(ROOT, "site/page/lobby.ts")], target: "browser", format: "esm", minify: true });
  if (!bundle.success) throw new Error(bundle.logs.map(String).join("\n"));
  const script = new TextEncoder().encode(await bundle.outputs[0]!.text());
  const css = readFileSync(join(ROOT, "site/page/site.css"));
  const pictures = Object.fromEntries(Object.entries(PICTURES).map(([name, from]) => {
    const bytes = readFileSync(join(ROOT, from));
    return [name, write(hashed(`${name}.webp`, bytes), bytes)];
  })) as Record<keyof typeof PICTURES, string>;
  // The films are only named on the scenery: its script asks for one where it will play (site/page/scenery.ts).
  const films = Object.fromEntries(Object.entries(FILMS).map(([name, kinds]) => [name, kinds.map((from) => {
    const bytes = readFileSync(join(ROOT, from));
    return write(hashed(`${name}${extname(from)}`, bytes), bytes);
  }).join(" ")])) as Record<keyof typeof FILMS, string>;
  const sceneryBundle = await Bun.build({ entrypoints: [join(ROOT, "site/page/scenery.ts")], target: "browser", format: "esm", minify: true });
  if (!sceneryBundle.success) throw new Error(sceneryBundle.logs.map(String).join("\n"));
  const scenery = new TextEncoder().encode(await sceneryBundle.outputs[0]!.text());
  // The game's own face at the game's own addresses, with its licence beside it.
  const faces = hudFaces();
  for (const face of faces) write(face.url, face.bytes);
  const fontLicence = write("assets/hud-font-license.txt", readFileSync(join(ROOT, "assets/raw/fonts/barlow/OFL.txt")));
  // The package's version is read, not imported, as the title's build reads it.
  const version = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string }).version;
  const releases = titleReleases(readFileSync(join(ROOT, "CHANGELOG.txt"), "utf8"), version);
  const source = sourceOf(site.links.repository);
  // A link to a path of this site is shown only where the site has something there.
  const there = (href: string): boolean => !href.startsWith("/") || existsSync(join(out, href, href.endsWith("/") ? "index.html" : ""));
  const gone = (["wiki", "repository"] as const).filter((key) => !there(site.links[key]));
  const values = {
    name: esc(site.name),
    tagline: esc(site.tagline),
    directories: esc(site.directories.join(" ")),
    css: write(hashed("site.css", css), css),
    js: write(hashed("lobby.js", script), script),
    ...pictures,
    ...films,
    scenery: write(hashed("scenery.js", scenery), scenery),
    // What the page paints before its stylesheet comes: the face, and the poster by orientation.
    first: `${fontFaces("Barlow", faces, "font-weight: 100 900; font-display: swap;")}\nhtml{background:#0b192c}:root{--poster:url("${pictures.poster}");--poster-tall:url("${pictures.posterTall}")}`,
    font: faces[0]!.url,
    fontLicence,
    release: esc(releases[0]!.version.slice(1)),
    changelog: changelogBlock(releases),
    clone: esc(source.clone),
    source: linksLine([["Source code", source.repository], ["MIT licence", source.licence], ["Hosting guide", source.guide]]),
    hosts: hostsBlock(site.hosts),
    links: linksLine([["Wiki", there(site.links.wiki) ? site.links.wiki : ""], ["Source code", there(site.links.repository) ? site.links.repository : ""], ["Discord", site.links.discord]]),
  };
  for (const page of PAGES) write(page, fill(readFileSync(join(ROOT, "site/page", page), "utf8"), values));

  const files = [...new Bun.Glob("**/*").scanSync({ cwd: out, onlyFiles: true })];
  const bytes = files.reduce((sum, f) => sum + statSync(join(out, f)).size, 0);
  line("site", `${shown(out)}: ${own.join(", ")}`);
  for (const key of gone) line("link", `${key} is not on the pages: the site has nothing at ${site.links[key]}${key === "wiki" ? " (bun run site -- --wiki)" : ""}`);
  line("total", `${(bytes / 1048576).toFixed(1)} MB in ${files.length} files`);
  return { files, bytes, said };
}

/** The first line of a deploy folder's config, by which the tool knows a folder it wrote. */
const DEPLOY_MARK = "// Written by bun run site -- --deploy. Change site/worker/wrangler.jsonc, not this file.";

/** The example Worker's config as a deploy folder takes it: the Worker in one file, the site beside it, its own name and domains. */
export function deployConfig(example: Record<string, unknown>, name?: string, domains: readonly string[] = []): Record<string, unknown> {
  if (name !== undefined && !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) throw new Error(`${name}: a Worker's name is lowercase letters, digits and dashes`);
  for (const domain of domains) if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(domain)) throw new Error(`${domain}: a domain is a host name alone, as example.org`);
  return {
    ...example,
    ...(name ? { name } : {}),
    main: "worker.js",
    assets: { ...(isRecord(example.assets) ? example.assets : {}), directory: "./dist" },
    ...(domains.length ? { routes: domains.map((pattern) => ({ pattern, custom_domain: true })) } : {}),
  };
}

/**
 * Writes what a Cloudflare deploy reads into `folder`: the site built at `dist`, the Worker as one file and its config.
 * Only those are replaced, and `.gitignore` gains the lines it lacks, so what the folder's keeper put there stays. The
 * folder must be new, empty or one this wrote before.
 */
export async function writeDeploy(folder: string, dist: string, name?: string, domains: readonly string[] = []): Promise<string> {
  const config = join(folder, "wrangler.jsonc"), site = join(folder, "dist"), ignore = join(folder, ".gitignore");
  const had = existsSync(folder) ? readdirSync(folder).filter((entry) => entry !== ".git") : [];
  if (had.length && !(existsSync(config) && readFileSync(config, "utf8").startsWith(DEPLOY_MARK))) throw new Error(`${shown(folder)} holds other files: name a new or empty folder`);
  if (resolve(dist) === resolve(site)) throw new Error(`${shown(dist)} is the folder's own copy of the site: build the site elsewhere`);
  const wrangler = deployConfig(Bun.JSONC.parse(readFileSync(join(ROOT, "site/worker/wrangler.jsonc"), "utf8")) as Record<string, unknown>, name, domains);
  const bundle = await Bun.build({ entrypoints: [join(ROOT, "site/worker/main.ts")], target: "browser", format: "esm" });
  if (!bundle.success) throw new Error(bundle.logs.map(String).join("\n"));
  mkdirSync(folder, { recursive: true });
  // The config goes first: a writing that stops part way leaves a folder the next one takes.
  writeFileSync(config, `${DEPLOY_MARK}\n${JSON.stringify(wrangler, null, 2)}\n`);
  rmSync(site, { recursive: true, force: true });
  cpSync(dist, site, { recursive: true });
  writeFileSync(join(folder, "worker.js"), await bundle.outputs[0]!.text());
  // What wrangler leaves where it is run by hand stays out of the repository. The keeper's own lines are kept.
  const lines = existsSync(ignore) ? readFileSync(ignore, "utf8").split("\n").filter((line) => line !== "") : [];
  writeFileSync(ignore, [...lines, ...[".wrangler/", ".dev.vars*", "node_modules/"].filter((line) => !lines.includes(line))].join("\n") + "\n");
  return `${"deploy".padEnd(12)} ${shown(folder)}: dist, worker.js, wrangler.jsonc for the Worker ${wrangler.name}${domains.length ? ` at ${domains.join(", ")}` : ""}`;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const USAGE = "usage: bun run site [-- --wiki [folder]] [--deploy <folder> [--name <worker>] [--domain example.org]...]";
  try {
    let wiki: string | undefined, deploy: string | undefined, name: string | undefined;
    const domains: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const next = args[i + 1] !== undefined && !args[i + 1]!.startsWith("--") ? args[i + 1] : undefined;
      if (args[i] === "--wiki") wiki = resolve(next ?? join(ROOT, "client/dist/wiki"));
      else if (args[i] === "--deploy" && next) deploy = resolve(next);
      else if (args[i] === "--name" && next) name = next;
      else if (args[i] === "--domain" && next) domains.push(next);
      else throw new Error(`${args[i]}: not an option, or it needs a value\n${USAGE}`);
      if (next !== undefined) i++;
    }
    if (!deploy && (name || domains.length)) throw new Error(`--name and --domain go with --deploy\n${USAGE}`);
    const site = siteOf(readJson(join(ROOT, "site/site.json")));
    const built = await buildSite(site, join(ROOT, "site/dist"), wiki);
    console.log(built.said.join("\n"));
    if (deploy) console.log(await writeDeploy(deploy, join(ROOT, "site/dist"), name, domains));
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
