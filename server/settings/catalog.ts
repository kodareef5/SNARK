// Every setting an ARK dedicated server reads, in one table. A planned row names the feature it waits for.

import type { ModuleDef, SettingDecl } from "../api/module.ts";
import { ARK_SECTIONS, FEATURES, MULTIPLIER_MAX, NOT_HERE, NOT_OURS, type Kind, type Row } from "./row.ts";
import { MODE_ROWS } from "./rows-mode.ts";
import { SERVER_ROWS } from "./rows-server.ts";

const rows: Row[] = [...SERVER_ROWS, ...MODE_ROWS];
/** The engine's rows, then each module's, in the order the modules extended it. */
export const CATALOG: readonly Row[] = rows;

/** ARK matches keys without regard to case. A command-line flag is distinct from a file key with the same letters. */
export const keyOf = (name: string, flag = false): string => (flag ? "-" : "") + name.toLowerCase();

const byKey = new Map<string, Row>();
for (const row of CATALOG) byKey.set(keyOf(row.name, row.kind === "flag"), row);

export function rowOf(name: string, flag = false): Row | undefined {
  return byKey.get(keyOf(name, flag));
}

/** The module that owns each module row. */
const owners = new Map<Row, string>();
/** Each owner's section, in lower case, and the rows it gave last. */
const extended = new Map<string, { section: string; decls: string }>();

/** The module a row is one of, or "" for the engine's own. */
export const ownerOf = (row: Row): string => owners.get(row) ?? "";

/** The heading of a module's section as its module wrote it, by the heading in lower case, or undefined for none. */
export function moduleSection(lower: string): string | undefined {
  for (const [row] of owners) if (row.section.toLowerCase() === lower) return row.section;
  return undefined;
}

const KIND_OF: Record<SettingDecl["kind"], Kind> = { number: "float", whole: "int", bool: "bool", text: "text", list: "words" };

/** Words with commas between, as a words row keeps them: each trimmed, none empty. */
export const wordsText = (words: string): string =>
  words
    .split(",")
    .map((w) => w.trim())
    .filter((w) => w !== "")
    .join(",");

function rowFromDecl(section: string, d: SettingDecl): Row {
  const kind = KIND_OF[d.kind];
  const whole = kind === "int";
  const def = kind === "words" ? wordsText(Array.isArray(d.default) ? (d.default as readonly string[]).join(",") : String(d.default)) : (d.default as number | boolean | string);
  const numeric = kind === "float" || kind === "int";
  return {
    name: d.name, at: "module", section, kind, def,
    min: numeric ? (d.min ?? 0) : 0, max: numeric ? (d.max ?? (whole ? 2147483647 : MULTIPLIER_MAX)) : kind === "bool" ? 1 : 0,
    status: "live", waits: "", live: d.live ?? false, client: false, retime: "", group: section, doc: d.doc, game: "", note: "",
    public: d.public ?? false, secret: false,
  };
}

/**
 * Adds a module's settings, under `[section]` of GameUserSettings.ini. The same rows again from the same owner change
 * nothing, so many hosts in one process may each extend; other rows from it replace its own. Throws on a fault, a key
 * another owner holds, or a section that is ARK's or another module's: the live file and the console have no sections.
 */
export function extendCatalog(owner: string, section: string, decls: readonly SettingDecl[]): void {
  const said = JSON.stringify({ section, decls });
  const had = extended.get(owner);
  if (had?.decls === said) return;
  const lower = section.toLowerCase();
  if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(section)) throw new Error(`module ${owner}: "${section}" is not a section's name`);
  if (lower in ARK_SECTIONS || NOT_OURS.has(lower)) throw new Error(`module ${owner}: [${section}] is ARK's section`);
  for (const [row, by] of owners) if (by !== owner && row.section.toLowerCase() === lower) throw new Error(`module ${owner}: [${section}] is module ${by}'s section`);
  const made = decls.map((d) => rowFromDecl(section, d));
  const faults: string[] = [];
  const seen = new Set<string>();
  for (const row of made) {
    const key = keyOf(row.name);
    const held = byKey.get(key);
    if (held && owners.get(held) !== owner) faults.push(`${row.name} is ${ownerOf(held) === "" ? "the engine's" : `module ${ownerOf(held)}'s`} setting`);
    if (seen.has(key)) faults.push(`${row.name}: listed twice`);
    seen.add(key);
    faults.push(...rowFaults(row));
  }
  if (faults.length > 0) throw new Error(`module ${owner}'s settings: ${faults.join("; ")}`);
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (owners.get(row) !== owner) continue;
    rows.splice(i, 1);
    owners.delete(row);
    byKey.delete(keyOf(row.name));
  }
  for (const row of made) {
    rows.push(row);
    owners.set(row, owner);
    byKey.set(keyOf(row.name), row);
  }
  extended.set(owner, { section: lower, decls: said });
}

/** Extends the catalogue with every module's settings, in order. */
export function extendModules(defs: readonly ModuleDef[]): void {
  for (const def of defs) if (def.settings) extendCatalog(def.name, def.settings.section, def.settings.rows);
}

/**
 * The settings that take effect and stay read at a start only, each with why, by name (a flag's with its dash). Every
 * other setting that takes effect may change while the server runs: a row added without `live` must be named here.
 */
export const AT_START: Readonly<Record<string, string>> = {
  StorageBoxSlots: "The server sizes each storage box as it loads the save.",
  LargeStorageBoxSlots: "The server sizes each large storage box as it loads the save.",
  TekForgeSlots: "The server sizes each Tek Forge as it loads the save.",
  TekVaultSlots: "The server sizes each Tek Vault as it loads the save.",
  VaultSlots: "The server sizes each vault as it loads the save.",
  Port: "It is the address survivors and the cluster hold for this server.",
  "-port": "It is the address survivors and the cluster hold for this server.",
  "-clusterid": "It fixes which cluster the world belongs to, and its number there.",
  "-ClusterDirOverride": "It is where the cluster keeps its travellers.",
  "-AllowNetworkSave": "It is asked once, as the save is opened.",
  "-ForceRespawnDinos": "It acts once, as the server starts.",
  ServerAutoForceRespawnWildDinosInterval: "It is looked at once, as the server starts.",
  "-WinLiveMaxPlayers": "It gives the seats at a start. MaxPlayers changes them while the server runs.",
  bUseSingleplayerSettings: "It multiplies other settings once, as the files are read.",
  ServerAdminPassword: "It is the lock this page stands behind.",
  ClusterAdminPassword: "It is the lock this page stands behind.",
  DiscordClientSecret: "It stays in the host's files: what this page is given is kept beside the save in plain words.",
  DiscordBotToken: "It stays in the host's files: what this page is given is kept beside the save in plain words.",
  ModulesOff: "A module is set up once, as the server starts, and handlers are added then only.",
};

/** Why a setting may not change while the server runs, or "" if it may. */
export function fixedWhy(row: Row): string {
  if (row.status !== "live") return "does not take effect yet";
  return row.live ? "" : "is read when the server starts: set it in its file and start again";
}

/** Faults in the catalogue itself, one per line. The tests run it, so a row cannot be added half made. */
export function catalogFaults(): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of CATALOG) {
    const key = keyOf(r.name, r.kind === "flag");
    if (seen.has(key)) out.push(`${r.name}: listed twice`);
    seen.add(key);
    out.push(...rowFaults(r));
  }
  return out;
}

/** Faults in one row. */
function rowFaults(r: Row): string[] {
  const out: string[] = [];
  const key = keyOf(r.name, r.kind === "flag");
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(r.name)) out.push(`${r.name}: not a name`);
  if (r.doc.trim() === "" || !r.doc.endsWith(".")) out.push(`${r.name}: needs a meaning, as a sentence`);
  if (r.status === "planned" && !(r.waits in FEATURES)) out.push(`${r.name}: waits for "${r.waits}", which is no feature`);
  if (r.status === "none" && !(r.waits in NOT_HERE)) out.push(`${r.name}: "${r.waits}" is no reason`);
  if (r.status === "todo" && !/^phase \d+$/.test(r.waits)) out.push(`${r.name}: a row to be wired names its phase`);
  if (r.status === "live" && r.waits !== "") out.push(`${r.name}: a live row waits for nothing`);
  const effective = r.status === "live" || r.status === "todo";
  if (!effective && (r.live || r.client || r.retime !== "")) out.push(`${r.name}: only a row that takes effect can be live, told to clients, or re-timed`);
  if (r.kind === "float" || r.kind === "int") {
    const d = r.def as number;
    if (typeof d !== "number" || !(d >= r.min && d <= r.max)) out.push(`${r.name}: its default ${String(r.def)} is outside ${r.min} to ${r.max}`);
    if (r.kind === "int" && !Number.isInteger(d)) out.push(`${r.name}: a whole number has a whole default`);
  } else if (r.kind === "bool") {
    if (typeof r.def !== "boolean") out.push(`${r.name}: a switch defaults to on or off`);
  } else if (r.kind === "text") {
    if (typeof r.def !== "string") out.push(`${r.name}: words default to words`);
  } else if (r.kind === "indexed") {
    if (!Array.isArray(r.def) || r.def.length === 0 || r.def.some((v) => !(v >= r.min && v <= r.max))) out.push(`${r.name}: an indexed setting has a default in range for each index`);
  } else if (r.kind === "flag") {
    if (r.at !== "cli") out.push(`${r.name}: a flag belongs to the command line`);
  } else if (r.kind === "words") {
    if (typeof r.def !== "string" || r.def !== wordsText(r.def)) out.push(`${r.name}: words default to words with commas between`);
  } else if (r.def !== null) out.push(`${r.name}: a list starts empty`);
  if (r.retime !== "" && r.kind !== "float") out.push(`${r.name}: only a multiplier re-times anything`);
  // A speed setting divides a time, so its least value must be above 0.
  if (r.retime === "speed" && !(r.min > 0)) out.push(`${r.name}: what time is divided by has a least value above 0`);
  if (r.at === "mode" && r.kind === "flag") out.push(`${r.name}: Game.ini has no flags`);
  if (r.status === "live" && !r.live && r.at !== "module" && AT_START[key.startsWith("-") ? `-${r.name}` : r.name] === undefined) out.push(`${r.name}: a setting that takes effect may change while the server runs, or AT_START says why not`);
  if ((r.at === "module") !== (r.section !== "")) out.push(`${r.name}: a module's row and only one has a section`);
  return out;
}

export function catalogCounts(of: readonly Row[] = CATALOG): { live: number; todo: number; planned: number; none: number; all: number } {
  const n = { live: 0, todo: 0, planned: 0, none: 0, all: of.length };
  for (const r of of) n[r.status]++;
  return n;
}
