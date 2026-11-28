// Finds the modules a server runs and reads its settings around them: which modules load decides which sections of
// GameUserSettings.ini mean anything, so ModulesOff is read first, then the modules, then the files again in full.

import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ModuleDef } from "../api/module.ts";
import { extendModules } from "../settings/catalog.ts";
import { loadConfigFolder, type Report } from "../settings/config.ts";
import type { Rules } from "../settings/rules.ts";

/** The game's own modules: each file at the top of this folder is one, named for its file. */
export const OWN_MODULES = resolve(import.meta.dir, "../../modules");

/**
 * The modules a server runs: the game's own (modules/*.ts) but those `off` names (ModulesOff) or `--no-module` names,
 * then each `--module <file>`, then every file of the config folder's `modules`, each by name.
 */
export async function loadModules(args: readonly string[], folder: string, off = ""): Promise<ModuleDef[]> {
  const skip = new Set([...off.split(/[\s,]+/), ...args.flatMap((a, i) => (a === "--no-module" && args[i + 1] ? [args[i + 1]!] : []))].filter((n) => n !== ""));
  const files: string[] = [];
  const own = existsSync(OWN_MODULES) ? readdirSync(OWN_MODULES).sort().filter((n) => n.endsWith(".ts")) : [];
  for (const name of own) if (!skip.has(name.slice(0, -3))) files.push(resolve(OWN_MODULES, name));
  files.push(...args.flatMap((a, i) => (a === "--module" && args[i + 1] ? [resolve(args[i + 1]!)] : [])));
  const beside = folder === "" ? "" : join(folder, "modules");
  if (beside !== "" && existsSync(beside)) for (const name of readdirSync(beside).sort()) if (name.endsWith(".ts")) files.push(resolve(beside, name));
  const modules: ModuleDef[] = [];
  for (const file of files) {
    const def = ((await import(file)) as { default?: ModuleDef }).default;
    if (!def || typeof def.setup !== "function") throw new Error(`${file} is not a module: it exports no default with a setup`);
    // One of the game's own is named for its file, so it can be left out by that name before it is read.
    if (file.startsWith(OWN_MODULES) && `${def.name}.ts` !== file.slice(OWN_MODULES.length + 1)) throw new Error(`${file}: the game's own module is named for its file, and this one is called ${def.name}`);
    if (skip.has(def.name)) continue;
    modules.push(def);
  }
  if (modules.length > 0) console.log(`modules: ${modules.map((m) => m.name).join(", ")}${skip.size > 0 ? `; left out: ${[...skip].join(", ")}` : ""}`);
  return modules;
}

/** A server's settings and modules as it starts: ModulesOff alone, the modules, their rows, then every file in full. */
export async function startupConfig(folder: string, args: readonly string[]): Promise<{ rules: Rules; report: Report; modules: ModuleDef[] }> {
  const off = loadConfigFolder(folder, args).rules.text("ModulesOff");
  const modules = await loadModules(args, folder, off);
  extendModules(modules);
  const { rules, report } = loadConfigFolder(folder, args);
  return { rules, report, modules };
}
