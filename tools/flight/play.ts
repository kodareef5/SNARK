// Plays one scene of the flight lab and prints what it counts.
//
//   bun tools/flight/play.ts [--craft suit] --family slalom --seed 3 [--mode pilot|base|model] [--trace <file>] [--twice]
//   bun tools/flight/play.ts [--craft suit] --scenes slalom:3,duel:4 --sheet <folder>
//
// `--trace` writes a line a tick and each look's scores; `--twice` plays it again and says whether the two plays ended
// the same, which every scene must. `--sheet` writes each scene as `<family>-<seed>.json` and draws it (sheet.py).

import { mkdirSync, writeFileSync } from "node:fs";
import { LAB_SHEET } from "./sheet.ts";
import { LABS } from "./crafts.ts";
import type { Mode } from "./played.ts";
import { PRICES } from "../../shared/flight/pilot.ts";
import { LAB_KITE, LAB_PRICES, LAB_RULES, LAB_TRAITS } from "./lab.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

for (const name of Object.keys(PRICES) as (keyof typeof PRICES)[]) if (arg(`--${name}`) !== undefined) PRICES[name] = LAB_PRICES[name] = Number(arg(`--${name}`));
if (arg("--steps")) LAB_RULES.FlightStepsPerTick = arg("--steps")!;
if (arg("--heliSteps")) LAB_RULES.FlightHeliStepsPerTick = arg("--heliSteps")!;
if (arg("--traits")) LAB_TRAITS.name = arg("--traits") as typeof LAB_TRAITS.name;
if (arg("--kite")) LAB_KITE.mode = arg("--kite") as typeof LAB_KITE.mode;
const craft = LABS[arg("--craft") ?? "suit"];
if (!craft) throw new Error(`no craft ${arg("--craft")}; one of ${Object.keys(LABS).join(", ")}`);
const family = arg("--family") ?? craft.families[0]!;
if (!craft.families.includes(family)) throw new Error(`no family ${family}; one of ${craft.families.join(", ")}`);
const seed = Number(arg("--seed") ?? 1), mode = (arg("--mode") ?? "pilot") as Mode;
if (arg("--sheet")) {
  const dir = arg("--sheet")!, files: string[] = [], tag = LAB_KITE.mode === "all" ? "-kite" : "";
  mkdirSync(dir, { recursive: true });
  LAB_SHEET.on = true;
  for (const p of (arg("--scenes") ?? `${family}:${seed}`).split(",")) {
    const [f, n] = p.split(":");
    if (!craft.families.includes(f!)) throw new Error(`no family ${f}; one of ${craft.families.join(", ")}`);
    LAB_SHEET.last = null;
    console.log(JSON.stringify(craft.play(f!, Number(n), mode)));
    if (!LAB_SHEET.last) continue;
    files.push(`${dir}/${arg("--craft") ?? "suit"}-${f}-${n}${tag}${mode === "pilot" ? "" : `-${mode}`}.json`);
    writeFileSync(files[files.length - 1]!, JSON.stringify(LAB_SHEET.last));
  }
  const drawn = Bun.spawnSync(["python3", `${import.meta.dir}/sheet.py`, ...files], { stdout: "inherit", stderr: "inherit" });
  process.exit(drawn.exitCode ?? 1);
}
const lines: string[] = [];
const out = craft.play(family, seed, mode, arg("--trace") ? lines : undefined);
console.log(JSON.stringify(out));
if (arg("--trace")) writeFileSync(arg("--trace")!, lines.join("\n") + "\n");
if (process.argv.includes("--twice")) {
  const again = craft.play(family, seed, mode);
  console.log(`two plays end the same: ${JSON.stringify(again) === JSON.stringify(out)} (hash ${out.hash} and ${again.hash})`);
}
