// Prints run numbers from grunt traces: bun tools/grunt/report.ts <trace.jsonl> [more traces...] [--json]
// One column per trace. Reads line by line and skips observation records.

import { createReadStream } from "node:fs";
import { basename } from "node:path";
import { createInterface } from "node:readline";
import { SKILLS } from "../../grunt/skills.ts";

type Args = Record<string, unknown>;
type Counts = Map<string, number>;

interface Task {
  kind: "task";
  at: number;
  task: string;
  skill: string;
  args?: Args;
  by?: string;
  status: "started" | "resumed" | "retaken" | "suspended" | "cancelled" | "blocked" | "failed" | "done";
  result?: { summary?: string; data?: { reason?: string } };
}

type RunEvent = { at: number } & (
  | { kind: "survivor"; level: number }
  | { kind: "event"; event: string }
  | { kind: "work"; event: string; goal: unknown; want?: string; what?: Record<string, number> }
  | { kind: "wake"; with: string }
  | { kind: "report"; report: { kind: string } }
  | { kind: "jev"; moment: string; ms: number; error?: string; cost?: number }
  | { kind: "jev-pick"; moment: string; agree: boolean }
);

async function* records<T extends Task | RunEvent>(file: string, kinds: T["kind"][]): AsyncGenerator<T> {
  const wanted = new Set<string>(kinds);
  const input = createReadStream(file, { encoding: "utf8" });
  const lines = createInterface({ input, crlfDelay: Infinity });
  let number = 0;
  try {
    for await (const line of lines) {
      number++;
      // Trace writes these three fields first, so most lines need no JSON decoding.
      const header = /^\{"at":\d+,"t":[\d.eE+-]+,"kind":"(\w+)"/.exec(line);
      if (header && !wanted.has(header[1])) continue;
      if (!line.trim()) continue;
      const record: T = JSON.parse(line);
      if (wanted.has(record.kind)) yield record;
    }
  } catch (error) {
    throw new Error(`${file}, line ${number}: ${error instanceof Error ? error.message : error}`);
  } finally {
    lines.close();
    input.destroy();
  }
}

const sideSkills = new Set(["say", "craft", "level_up", "pin", "eat"]);
const wakeReports = new Set(["task", "danger", "clear", "addressed", "overheard", "critical", "need", "connection"]);

function add(counts: Counts, key: string, amount = 1) {
  counts.set(key, (counts.get(key) ?? 0) + amount);
}

function ranked(counts: Counts) {
  return [...counts].sort(([a, n], [b, m]) => m - n || a.localeCompare(b));
}

function signature(skill: string, args: Args) {
  return JSON.stringify([skill, args], (_key, value) => {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
    }
    return value;
  });
}

interface SkillTime {
  skill: string;
  body: boolean;
  count: number;
  ms: number;
}

async function readTasks(file: string) {
  const skills = new Map<string, SkillTime>();
  const running = new Map<string, SkillTime>();
  const args = new Map<string, Args>();
  const startedBy: Counts = new Map();
  const failures: Counts = new Map();
  const reasons: Counts = new Map();
  let first: number | undefined, last = 0;
  let bodyMs = 0, sideMs = 0, bothMs = 0, idleGap = 0, longestGap = 0;
  let starts = 0, chatLines = 0, errands = 0, blocked = 0, failed = 0, drinksDone = 0;
  const checkTrips = { peek: 0, build: 0 };
  for await (const task of records<Task>(file, ["task"])) {
    const elapsed = first === undefined ? 0 : task.at - last;
    first ??= task.at;
    last = task.at;
    let body = false, side = false;
    for (const active of running.values()) {
      active.ms += elapsed;
      if (active.body) body = true;
      else side = true;
    }
    if (body) bodyMs += elapsed;
    if (side) sideMs += elapsed;
    if (body && side) bothMs += elapsed;
    if (body && elapsed > 0) idleGap = 0;
    if (!body) idleGap += elapsed;
    longestGap = Math.max(longestGap, idleGap);

    const { skill, status } = task;
    if (status === "started" || status === "resumed" || status === "retaken") {
      const time = skills.get(skill) ?? { skill, body: SKILLS[skill]?.body ?? !sideSkills.has(skill), count: 0, ms: 0 };
      skills.set(skill, time);
      running.set(task.task, time);
      if (status !== "started") continue;
      time.count++;
      starts++;
      args.set(task.task, task.args ?? {});
      const by = task.by === "self" ? "worker" : task.by ?? "unknown";
      if (skill === "say") chatLines++;
      if (skill !== "say" || by !== "director") add(startedBy, by);
      if (by === "director" && time.body) errands++;
      if (skill === "peek") checkTrips.peek++;
      if (skill === "build" && task.args?.check === true) checkTrips.build++;
      continue;
    }

    running.delete(task.task);
    if (status === "done") {
      if (skill === "drink") drinksDone++;
      args.delete(task.task);
    }
    if (status !== "blocked" && status !== "failed") continue;
    if (status === "blocked") blocked++;
    else failed++;
    const result = task.result;
    add(reasons, result?.data?.reason || result?.summary?.trim().split(/\s+/, 6).join(" ") || "unknown");
    // A retaken task keeps its original args, even after a terminal result.
    const original = args.get(task.task) ?? task.args;
    if (original) add(failures, signature(skill, original));
  }
  if (first === undefined) throw new Error(`${file}: no task records`);
  const duration = last - first;
  const percent = (ms: number) => duration > 0 ? 100 * ms / duration : null;
  const top = [...skills.values()].sort((a, b) => b.ms - a.ms || a.skill.localeCompare(b.skill)).slice(0, 8);
  const repeatedFailures = ranked(failures).filter(([, count]) => count > 1).map(([key, count]) => {
    const [skill, args]: [string, Args] = JSON.parse(key);
    return { skill, args, count };
  });
  return {
    first, last, minutes: duration / 60_000,
    bodyBusyPct: percent(bodyMs), bodyIdlePct: percent(duration - bodyMs), longestBodyIdleSeconds: longestGap / 1000,
    sideBusyPct: percent(sideMs), bothBusyPct: percent(bothMs),
    skills: top.map(({ skill, count, ms }) => ({ skill, count, seconds: ms / 1000, sharePct: percent(ms) })),
    starts, startedBy: Object.fromEntries(startedBy), chatLines, blocked, failed,
    reasons: ranked(reasons).slice(0, 10).map(([reason, count]) => ({ reason, count })), repeatedFailures,
    errandsPerHour: duration > 0 ? errands * 3_600_000 / duration : null, checkTrips, drinksDone,
  };
}

async function readEvents(file: string, first: number, last: number) {
  const reports: Counts = new Map(), wakes: Counts = new Map(), gains: Counts = new Map();
  const goals: { event: string; goal: unknown; want?: string; minute: number }[] = [];
  // Early-game milestones: the minute each was first reached.
  const milestones: Record<string, number | null> = { "M1 tools": null, "M2 thatch base": null, "M3 wood 4x4": null, "M4 stone 4x4": null, "M5 stocked": null };
  const reach = (key: string, at: number) => void (milestones[key] ??= (at - first) / 60_000);
  const STOCKED: Record<string, number> = { wood: 1000, stone: 1000, thatch: 1000, fiber: 1000, flint: 200 };
  let hasWorkTrace = false, deaths = 0, levelsGained = 0, level: number | undefined;
  const jev = new Map<string, { calls: number; ms: number; errors: number; cost: number; picks: number; agree: number }>();
  const jevOf = (m: string) => jev.get(m) ?? (jev.set(m, { calls: 0, ms: 0, errors: 0, cost: 0, picks: 0, agree: 0 }), jev.get(m)!);
  for await (const record of records<RunEvent>(file, ["report", "wake", "work", "survivor", "event", "jev", "jev-pick"])) {
    if (record.kind === "work" || record.kind === "wake") hasWorkTrace = true;
    if (record.at < first || record.at > last) continue;
    switch (record.kind) {
      case "work":
        if (record.event === "gain") {
          for (const [item, n] of Object.entries(record.what ?? {})) add(gains, item, n);
          if (Object.entries(STOCKED).every(([i, n]) => (gains.get(i) ?? 0) >= n)) reach("M5 stocked", record.at);
        } else if (["set", "met", "stuck"].includes(record.event)) {
          goals.push({ event: record.event, goal: record.goal, ...(record.want ? { want: record.want } : {}), minute: (record.at - first) / 60_000 });
          const want = record.want ?? "";
          if (record.event === "met") {
            if (/pick/.test(want) && /hatchet/.test(want)) reach("M1 tools", record.at);
            if (/^build \w+ in thatch$/.test(want)) reach("M2 thatch base", record.at);
            if (/^build base_4x4 in wood$/.test(want)) reach("M3 wood 4x4", record.at);
            if (/^build base_4x4 in stone$/.test(want)) reach("M4 stone 4x4", record.at);
          }
        }
        break;
      case "wake":
        add(wakes, record.with);
        break;
      case "jev": {
        const j = jevOf(record.moment);
        j.calls++, (j.ms += record.ms), (j.cost += record.cost ?? 0);
        if (record.error) j.errors++;
        break;
      }
      case "jev-pick": {
        const j = jevOf(record.moment);
        j.picks++;
        if (record.agree) j.agree++;
        break;
      }
      case "report":
        if (wakeReports.has(record.report.kind)) add(reports, record.report.kind);
        break;
      case "event":
        if (record.event === "died") deaths++;
        break;
      case "survivor":
        if (Number.isFinite(record.level)) {
          levelsGained += Math.max(0, record.level - (level ?? record.level));
          level = record.level;
        }
        break;
    }
  }
  const counts = hasWorkTrace ? wakes : reports;
  const perHour = (n: number) => last > first ? n * 3_600_000 / (last - first) : null;
  return {
    wakes: {
      estimated: !hasWorkTrace, perHour: perHour([...counts.values()].reduce((sum, n) => sum + n, 0)),
      byKind: Object.fromEntries(ranked(counts).map(([kind, n]) => [kind, perHour(n)])),
    },
    goals: hasWorkTrace ? goals : null, gains: hasWorkTrace ? Object.fromEntries(gains) : null,
    milestones: hasWorkTrace ? milestones : null,
    jev: Object.fromEntries(jev),
    levelsGained: level === undefined ? null : levelsGained, deaths,
  };
}

async function readReport(file: string) {
  const { first, last, ...tasks } = await readTasks(file);
  return { file, ...tasks, ...await readEvents(file, first, last) };
}

type Report = Awaited<ReturnType<typeof readReport>>;
type Cell = string | number | null | undefined;
const dash = "—";
const pct = (n: number | null) => n === null ? dash : `${n.toFixed(2)}%`;
const rate = (n: number | null) => n === null ? dash : n.toFixed(2);

function table(runs: Report[]) {
  const rows: { label: string; cells: string[]; detail?: string }[] = [];
  const row = (label: string, value: (r: Report) => Cell) =>
    rows.push({ label, cells: runs.map((r) => String(value(r) ?? dash)) });
  const group = (label: string) => rows.push({ label, cells: [] });
  const keys = (get: (r: Report) => string[]) => new Set(runs.flatMap(get));
  const names = runs.map((r) => basename(r.file));
  row("Metric", (r) => names.indexOf(basename(r.file)) === names.lastIndexOf(basename(r.file)) ? basename(r.file) : r.file);
  row("Run length (min)", (r) => r.minutes.toFixed(2));
  row("Body busy", (r) => pct(r.bodyBusyPct));
  row("Body idle", (r) => pct(r.bodyIdlePct));
  row("Longest body idle gap (s)", (r) => r.longestBodyIdleSeconds.toFixed(3));
  row("Side busy", (r) => pct(r.sideBusyPct));
  row("Both lanes busy", (r) => pct(r.bothBusyPct));

  group("Top 8 skills (starts / seconds / run)");
  for (const skill of keys((r) => r.skills.map((s) => s.skill))) {
    row(`  ${skill}`, (r) => {
      const s = r.skills.find((s) => s.skill === skill);
      return s && `${s.count} / ${s.seconds.toFixed(3)} / ${pct(s.sharePct)}`;
    });
  }
  row("Tasks started", (r) => r.starts);
  const starters = new Set(["director", "arbiter", "worker", "idle", ...keys((r) => Object.keys(r.startedBy))]);
  for (const by of starters) row(by === "worker" ? "  worker (includes old self)" : `  ${by}`, (r) => r.startedBy[by] ?? 0);
  row("Tribe chat lines", (r) => r.chatLines);
  row("Blocked or failed", (r) => r.blocked + r.failed);
  row("  blocked", (r) => r.blocked);
  row("  failed", (r) => r.failed);
  group("Top 10 reasons");
  for (const reason of keys((r) => r.reasons.map((s) => s.reason))) {
    row(`  ${reason}`, (r) => r.reasons.find((s) => s.reason === reason)?.count);
  }
  row("Repeated failures (skill and args)", (r) => r.repeatedFailures.length);
  const repeats = runs.map((r) => new Map(r.repeatedFailures.map((f) => [signature(f.skill, f.args), f.count])));
  for (const key of new Set(repeats.flatMap((counts) => [...counts.keys()]))) {
    const [skill, args] = JSON.parse(key);
    rows.push({ label: `  ${skill}`, cells: repeats.map((counts) => String(counts.get(key) ?? dash)), detail: JSON.stringify(args) });
  }

  row("Model wakes per hour", (r) => rate(r.wakes.perHour));
  row("  Wake source", (r) => r.wakes.estimated ? "report estimate" : "wake records");
  for (const kind of keys((r) => Object.keys(r.wakes.byKind))) {
    row(`  ${kind}`, (r) => rate(r.minutes > 0 ? r.wakes.byKind[kind] ?? 0 : null));
  }
  row("Director errands per hour", (r) => rate(r.errandsPerHour));
  row("Trips to check", (r) => r.checkTrips.peek + r.checkTrips.build);
  row("  peek", (r) => r.checkTrips.peek);
  row("  build with check", (r) => r.checkTrips.build);
  row("Milestones (minute reached)", () => "");
  for (const key of ["M1 tools", "M2 thatch base", "M3 wood 4x4", "M4 stone 4x4", "M5 stocked"]) {
    row(`  ${key}`, (r) => (r.milestones ? (r.milestones[key] === null ? "not yet" : r.milestones[key]!.toFixed(1)) : null));
  }
  row("Jev (calls / avg ms / errors / picks agreeing with rules)", () => "");
  for (const m of keys((r) => Object.keys(r.jev))) {
    row(`  ${m}`, (r) => {
      const j = r.jev[m];
      return j ? `${j.calls} / ${j.calls ? Math.round(j.ms / j.calls) : 0} / ${j.errors} / ${j.agree} of ${j.picks}` : "—";
    });
  }
  row("  cost ($)", (r) => Object.values(r.jev).reduce((n, j) => n + j.cost, 0).toFixed(5));
  row("Goal events", (r) => r.goals?.length);
  const goalCount = Math.max(...runs.map((r) => r.goals?.length ?? 0));
  for (let i = 0; i < goalCount; i++) {
    row(`  Goal event ${i + 1}`, (r) => {
      const g = r.goals?.[i];
      return g && `${g.minute.toFixed(2)} min  ${g.event}  ${g.want ?? (typeof g.goal === "string" ? g.goal : JSON.stringify(g.goal))}`;
    });
  }
  row("Verified gains", (r) => r.gains && (Object.entries(r.gains).map(([k, n]) => `${k} ${n}`).join(", ") || "0"));
  row("Levels gained", (r) => r.levelsGained);
  row("Deaths", (r) => r.deaths);
  row("Drinks done", (r) => r.drinksDone);

  const widths = runs.map((_, i) => rows.reduce((w, r) => Math.max(w, r.cells[i]?.length ?? 0), 0));
  const labelWidth = rows.reduce((w, r) => Math.max(w, r.label.length), 0);
  return rows.map(({ label, cells, detail }) => {
    if (!cells.length) return label;
    const line = [label.padEnd(labelWidth), ...cells.map((v, i) => v.padStart(widths[i]))].join("  ");
    return detail ? `${line}\n    ${detail}` : line;
  }).join("\n");
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const files = args.filter((a) => a !== "--json");
  try {
    if (!files.length) throw new Error("usage: bun tools/grunt/report.ts <trace.jsonl> [more traces...] [--json]");
    const runs: Report[] = [];
    for (const file of files) runs.push(await readReport(file));
    console.log(args.includes("--json") ? JSON.stringify(runs, null, 2) : table(runs));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
