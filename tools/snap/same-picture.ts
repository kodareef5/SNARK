// `bun tools/snap/same-picture.ts --probes a,b [--checks words]`: every picture of the lit probe (tools/probe-lit.ts)
// drawn twice by this tree's renderer, once as it is and once with the renderer's probes `a,b` (gl.ts
// GlRenderer.probes), and the two compared pixel for pixel. A change to a shader's form, made first as a probe, must
// leave every picture the same. `bun tools/snap/same-picture.ts <dir> <dir>` compares two kept sets.
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "../..");

export interface Apart { name: string; pixels: number; off1: number; off2: number; most: number }

/** How far each picture in `b` is from the one of the same name in `a`. A picture missing from either is an error. */
export function compare(a: string, b: string): { rows: Apart[]; missing: string[] } {
  const names = new Set([...readdirSync(a), ...readdirSync(b)].filter((n) => n.endsWith(".rgba")));
  const rows: Apart[] = [], missing: string[] = [];
  for (const name of [...names].sort()) {
    if (!existsSync(join(a, name)) || !existsSync(join(b, name))) {
      missing.push(name);
      continue;
    }
    const x = readFileSync(join(a, name)), y = readFileSync(join(b, name));
    let off1 = 0, off2 = 0, most = 0;
    for (let i = 0; i < x.length; i += 4) {
      let d = 0;
      for (let c = 0; c < 4; c++) d = Math.max(d, Math.abs(x[i + c]! - y[i + c]!));
      if (d >= 1) off1++;
      if (d >= 2) off2++;
      if (d > most) most = d;
    }
    rows.push({ name, pixels: x.length / 4, off1, off2, most });
  }
  return { rows, missing };
}

function report(rows: Apart[], missing: string[]): boolean {
  let pixels = 0, off1 = 0, off2 = 0, most = 0;
  for (const r of rows) {
    pixels += r.pixels;
    off1 += r.off1;
    off2 += r.off2;
    most = Math.max(most, r.most);
    if (r.off1 > 0) console.log(`  ${r.name}: ${r.off1} pixels off, ${r.off2} by 2 or more, at most ${r.most}`);
  }
  for (const m of missing) console.log(`  ${m}: in one set only`);
  console.log(`${rows.length} pictures, ${pixels} pixels: ${off1} off by 1 or more, ${off2} by 2 or more, at most ${most} of 255`);
  return off1 === 0 && missing.length === 0;
}

function probeRun(keep: string, extra: string[]): void {
  rmSync(keep, { recursive: true, force: true });
  const run = Bun.spawnSync(["bun", "tools/probe.ts", "--lit", "--keep", keep, ...extra], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  const out = run.stdout.toString() + run.stderr.toString();
  const failed = out.split("\n").filter((l) => /FAIL|page error/.test(l));
  console.log(`probe ${extra.join(" ") || "as it is"}: ${failed.length ? failed.join("; ") : "every check passed"}`);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const at = (name: string) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
  const probes = at("probes");
  if (!probes && args.length === 2) process.exit(report(...Object.values(compare(args[0]!, args[1]!)) as [Apart[], string[]]) ? 0 : 1);
  if (!probes) throw new Error("usage: --probes a,b [--checks words], or two directories");
  const checks = at("checks") ? ["--checks", at("checks")!] : [];
  const dir = join(ROOT, ".cache/same-picture");
  probeRun(join(dir, "as-is"), checks);
  probeRun(join(dir, "probed"), [...checks, "--probes", probes]);
  const { rows, missing } = compare(join(dir, "as-is"), join(dir, "probed"));
  process.exit(report(rows, missing) ? 0 : 1);
}
