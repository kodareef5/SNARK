// `bun run sounds`: how far the sound catalogue (shared/sound/cues.ts) is covered by the cue sheets under assets/source,
// without building anything. Prints the totals and every occasion that is silent though the game fires it; `--all`
// prints every occasion. Exits 1 if the catalogue itself is faulty.

import { relative, sep } from "node:path";
import { coverage, coverageLines } from "../client/core/sound/coverage.ts";
import { CORE_CONTENT } from "../content/core.ts";
import { cueFaults, ownerClass } from "../shared/sound/cues.ts";
import { SOURCE } from "./art/source.ts";
import { findSheets } from "./pack/sound.ts";

const faults = cueFaults();
for (const f of faults) console.error(`catalogue: ${f}`);
const sheets = findSheets();
const ids = sheets.flatMap((s) => Object.keys(s.sheet.sounds).map((name) => `${s.owner}/sound/${name}`));
const defs = new Map(CORE_CONTENT.map((d) => [d.id, d]));
const places = new Map(sheets.map((s) => [s.owner, relative(SOURCE, s.dir).split(sep)[1] ?? ""]));
const classOf = (owner: string): string => ownerClass(defs.get(owner) ?? null, false, places.get(owner) ?? "");
for (const line of coverageLines(coverage(ids, classOf), process.argv.includes("--all"))) console.log(line);
process.exit(faults.length > 0 ? 1 : 0);
