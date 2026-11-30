// What a crew's models cost: Haiku (the Director, from Pi's session files) and Jev (the decider, from the traces).
// bun tools/grunt/cost.ts <run folder> [--since ISO time]
// The run folder holds sessions/ and traces/, as the round scripts make it.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
if (!dir) throw new Error("usage: bun tools/grunt/cost.ts <run folder> [--since ISO time]");
const sinceArg = process.argv.indexOf("--since");
const since = sinceArg > 0 ? Date.parse(process.argv[sinceArg + 1]!) : -Infinity;

interface Tally { calls: number; input: number; output: number; cacheRead: number; cacheWrite: number; cost: number; first: number; last: number; errors: number; ms: number }
const blank = (): Tally => ({ calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, first: Infinity, last: -Infinity, errors: 0, ms: 0 });
const haiku = new Map<string, Tally>(), jev = new Map<string, Tally>();
const of = (m: Map<string, Tally>, k: string) => m.get(k) ?? (m.set(k, blank()), m.get(k)!);
const lines = (f: string) => readFileSync(f, "utf8").split("\n").filter(Boolean);

// Haiku: each assistant message with usage. The grunt's name is in the extension's "connected ... as" message.
for (const f of readdirSync(join(dir, "sessions")).filter((n) => n.endsWith(".jsonl"))) {
  const text = readFileSync(join(dir, "sessions", f), "utf8");
  const name = /You are connected to \S+ as (\w+)/.exec(text)?.[1] ?? /\/grunt connect \S+ (\w+)/.exec(text)?.[1] ?? "unknown";
  for (const line of lines(join(dir, "sessions", f))) {
    if (!line.includes('"usage"')) continue;
    const r = JSON.parse(line) as { timestamp?: string; message?: { role?: string; usage?: { input: number; output: number; cacheRead: number; cacheWrite: number; cost?: { total: number } } } };
    const u = r.message?.usage, at = Date.parse(r.timestamp ?? "");
    if (r.message?.role !== "assistant" || !u || at < since) continue;
    const t = of(haiku, name);
    t.calls++, (t.input += u.input), (t.output += u.output), (t.cacheRead += u.cacheRead), (t.cacheWrite += u.cacheWrite), (t.cost += u.cost?.total ?? 0);
    (t.first = Math.min(t.first, at)), (t.last = Math.max(t.last, at));
  }
}

// Jev: each decider call in the traces. The grunt's name starts the file name.
for (const f of readdirSync(join(dir, "traces")).filter((n) => n.endsWith(".jsonl"))) {
  const name = f.split("-")[0]!;
  for (const line of lines(join(dir, "traces", f))) {
    if (!line.includes('"kind":"jev"')) continue;
    const r = JSON.parse(line) as { at: number; ms: number; cost?: number; error?: string };
    if (r.at < since) continue;
    const t = of(jev, name);
    t.calls++, (t.cost += r.cost ?? 0), (t.ms += r.ms), (t.errors += r.error ? 1 : 0);
    (t.first = Math.min(t.first, r.at)), (t.last = Math.max(t.last, r.at));
  }
}

const hours = (t: Tally) => Math.max(1 / 60, (t.last - t.first) / 3_600_000);
const usd = (n: number) => `$${n.toFixed(n < 0.01 ? 5 : 3)}`;
const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
console.log("Haiku (Director)");
console.log("  grunt      calls  in     out    cache read  cache write  cost      per hour");
for (const [name, t] of haiku) console.log(`  ${name.padEnd(10)} ${String(t.calls).padEnd(6)} ${k(t.input).padEnd(6)} ${k(t.output).padEnd(6)} ${k(t.cacheRead).padEnd(11)} ${k(t.cacheWrite).padEnd(12)} ${usd(t.cost).padEnd(9)} ${usd(t.cost / hours(t))}`);
console.log("Jev (decider)");
console.log("  grunt      calls  errors  avg ms  cost      per hour");
for (const [name, t] of jev) console.log(`  ${name.padEnd(10)} ${String(t.calls).padEnd(6)} ${String(t.errors).padEnd(7)} ${String(Math.round(t.ms / Math.max(1, t.calls))).padEnd(7)} ${usd(t.cost).padEnd(9)} ${usd(t.cost / hours(t))}`);
const sum = (m: Map<string, Tally>) => [...m.values()].reduce((n, t) => n + t.cost, 0);
console.log(`Total: Haiku ${usd(sum(haiku))}, Jev ${usd(sum(jev))}, together ${usd(sum(haiku) + sum(jev))}`);
