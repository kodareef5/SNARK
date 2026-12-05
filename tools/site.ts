// `bun run site`: the lobby site as plain files in site/dist, for any static host. site/site.json says whose site it
// is and which lists it reads; site/page holds the pages.
//
//   bun run site                      the pages, their stylesheet, their script and their pictures
//   bun run site -- --wiki [folder]   and a built wiki (client/dist/wiki) with the small files it names beside it

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { linkOf } from "../server/site.ts";
import { addressesOf } from "./wiki/links.ts";
import { BASE } from "./wiki/html.ts";

const ROOT = resolve(import.meta.dir, "..");
const PAGES = ["index.html", "host/index.html"];
/** The pictures the pages show, each from where git keeps it. */
const PICTURES = { hero: "docs/media/sunset.webp", emblem: "client/entry/media/snark-emblem.webp" };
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

/** The preferred hosts as both pages show them, or nothing when the site names none. */
export function hostsBlock(hosts: readonly SiteHost[]): string {
  if (hosts.length === 0) return "";
  const rows = hosts.map((h) => `<li><a href="${esc(h.url)}" rel="noopener">${esc(h.name)}</a>${h.note ? `<span>${esc(h.note)}</span>` : ""}</li>`);
  return `<div class="hosts"><h2>Places to rent or run a world</h2><ul>${rows.join("")}</ul></div>`;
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
  }));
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

if (import.meta.main) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--wiki");
  const folder = at >= 0 && args[at + 1] !== undefined && !args[at + 1]!.startsWith("--") ? args[at + 1] : undefined;
  const rest = args.filter((a, i) => i !== at && !(folder !== undefined && i === at + 1));
  try {
    if (rest.length > 0) throw new Error(`${rest.join(" ")}: not an option\nusage: bun run site [-- --wiki [folder]]`);
    const site = siteOf(readJson(join(ROOT, "site/site.json")));
    const built = await buildSite(site, join(ROOT, "site/dist"), at >= 0 ? resolve(folder ?? join(ROOT, "client/dist/wiki")) : undefined);
    console.log(built.said.join("\n"));
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
