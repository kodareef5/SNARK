// bun tools/shark/breach.ts [--rows BreachSurgeSpeed=18,BreachGravity=18] [--table-only] [--out DIRECTORY]
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { breachCourse } from "./course.ts";

export function breachNetworkTrial(latency: number) {
  if (!Number.isFinite(latency) || latency < 0 || latency > 1000) throw new Error("RTT must be 0..1000 ms");
  const course = { depth: 8, angle: 60, latency };
  const clean = breachCourse(course), flop = breachCourse({ ...course, flop: true });
  const bridge = breachCourse({ ...course, bridgeZ: clean.exitZ });
  const hull = breachCourse({ ...course, hull: { kind: "core:boat", z: clean.endZ - .7 } });
  for (const [name, row] of [["clean", clean], ["flop", flop]] as const) {
    if (!row.reentered || !row.seated || row.pulseTicks.length < 3 || row.turn < 15 || row.corrections !== 0)
      throw new Error(`Incomplete ${name} at ${latency} ms: ${JSON.stringify(row)}`);
  }
  if (flop.entryWait <= clean.entryWait) throw new Error("Both approaches produced the same water entry");
  for (const [name, row] of [["bridge", bridge], ["hull", hull]] as const) {
    if (!row.hit || !row.down || row.seated || row.corrections > 1) throw new Error(`Incomplete ${name} strike: ${JSON.stringify(row)}`);
  }
  return { species: "great_white_shark", latency, jitter: latency ? 5 : 0, clean, flop, bridge, hull };
}

async function review(rows: string, out: string, tableOnly: boolean) {
  mkdirSync(out, { recursive: true });
  const grid = [];
  for (const depth of [3, 5, 8, 12]) for (const angle of [45, 60, 80]) {
    const clear = breachCourse({ depth, angle, rows });
    const hulls = [];
    for (const kind of ["core:jon_boat", "core:boat", "core:sovereign"]) {
      const trial = clear.launched ? breachCourse({ depth, angle, rows, hull: { kind, z: clear.apexZ } }) : null;
      hulls.push({ kind, placed: trial?.hullPlaced ?? false, cleared: trial?.hullCleared ?? null,
        died: trial?.died ?? false, impactSpeed: trial?.impactSpeed ?? 0, contacts: trial?.hullPlaced ? trial.hullContacts : null });
    }
    grid.push({ ...clear, hulls });
  }
  const head = "depth (m) | look (°) | exit (m/s) | exit (°) | foot apex above water (m) | air (s) | travel (m) | pulses | stamina | hulls cleared";
  const table = [head, ...grid.map(r => [r.depth, r.angle, r.exitSpeed, r.exitAngle, r.apexAboveWater ?? "—", r.seconds ?? "—", r.distance ?? "—",
    r.pulseTicks.length, r.staminaSpent, r.hulls.filter(h => h.cleared).map(h => h.kind).join(", ") || "—"].join(" | "))].join("\n");
  console.log(table);
  writeFileSync(join(out, "table.txt"), table + "\n");
  writeFileSync(join(out, "measurements.json"), JSON.stringify({ rows, grid }, null, 2) + "\n");
  if (!tableOnly) {
    const bar = grid.find(r => r.depth === 8 && r.angle === 60)!;
    if (!bar.launched) throw new Error("The configured shark could not launch from 8 m at 60 degrees");
    const { breachPictures } = await import("./pictures.ts");
    await breachPictures(out, rows, bar);
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const take = (key: string, fallback: string) => {
    const i = args.indexOf(key);
    if (i < 0) return fallback;
    const value = args[i + 1];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${key}`);
    args.splice(i, 2); return value;
  };
  const rows = take("--rows", ""), out = resolve(take("--out", "var/shark/breach"));
  if (args.some(a => a !== "--table-only")) throw new Error("Unknown breach review option: " + args.join(" "));
  await review(rows, out, args.includes("--table-only"));
}
