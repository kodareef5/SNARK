import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "grunt-report-"));
const oldFile = join(dir, "old.jsonl");
const newFile = join(dir, "new.jsonl");

function record(second: number, kind: string, fields: object) {
  return JSON.stringify({ at: 1_000_000 + second * 1000, t: second * 100, kind, ...fields });
}

function task(second: number, task: string, skill: string, status: string, fields: object = {}) {
  return record(second, "task", { task, skill, status, ...fields });
}

function report(...args: string[]): string {
  const cli = join(import.meta.dir, "../../tools/grunt/report.ts");
  return execFileSync(process.execPath, [cli, ...args], { encoding: "utf8" });
}

beforeAll(() => {
  writeFileSync(oldFile, [
    record(-1, "report", { report: { kind: "critical" } }),
    task(0, "p", "peek", "started", { args: { target: "box" }, by: "self" }),
    record(1, "survivor", { level: 4 }),
    task(9, "s", "say", "started", { args: { text: "On my way" }, by: "director" }),
    record(10, "report", { report: { kind: "danger" } }),
    task(15, "p", "peek", "suspended"),
    task(24, "s", "say", "done"),
    task(30, "p", "peek", "resumed"),
    record(35, "report", { report: { kind: "note" } }),
    task(39, "p", "peek", "blocked", { result: { summary: "The box has already been carried away" } }),
    record(42, "event", { event: "died" }),
    task(45, "p", "peek", "retaken"),
    task(51, "p", "peek", "failed", { result: { data: { reason: "gone" }, summary: "Missing box" } }),
    task(54, "d", "drink", "started", { args: {}, by: "director" }),
    record(59, "survivor", { level: 6 }),
    task(60, "d", "drink", "done"),
    record(61, "event", { event: "died" }),
  ].join("\n"));

  writeFileSync(newFile, [
    task(0, "a", "build", "started", { by: "worker", args: { check: true, layout: { x: 2, z: 4 } } }),
    record(0, "work", { event: "set", goal: "bed" }),
    record(15, "work", { event: "gain", goal: "bed", what: { wood: 2 } }),
    record(30, "wake", { with: "need" }),
    task(45, "a", "build", "blocked", { result: { data: { reason: "terrain" } } }),
    record(60, "work", { event: "stuck", goal: "bed" }),
    record(70, "report", { report: { kind: "danger" } }),
    task(75, "b", "build", "started", { by: "director", args: { layout: { z: 4, x: 2 }, check: true } }),
    task(90, "b", "build", "blocked", { result: { data: { reason: "terrain" } } }),
    task(90, "c", "build", "started", { by: "worker", args: {} }),
    record(100, "work", { event: "gain", goal: "bed", what: { wood: 3, hide: 1 } }),
    record(105, "work", { event: "met", goal: "bed" }),
    task(120, "c", "build", "done"),
    record(130, "work", { event: "gain", goal: "bed", what: { wood: 99 } }),
  ].join("\n"));
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("the report times each lane through suspension, resumption and a retry", () => {
  const [run] = JSON.parse(report(oldFile, "--json"));
  expect(run).toMatchObject({
    minutes: 1, bodyBusyPct: 60, bodyIdlePct: 40, longestBodyIdleSeconds: 15,
    sideBusyPct: 25, bothBusyPct: 10, startedBy: { director: 1, worker: 1 },
    chatLines: 1, blocked: 1, failed: 1, checkTrips: { peek: 1, build: 0 },
    errandsPerHour: 60, levelsGained: 2, deaths: 1, drinksDone: 1, goals: null, gains: null,
  });
  expect(run.skills).toEqual([
    { skill: "peek", count: 1, seconds: 30, sharePct: 50 },
    { skill: "say", count: 1, seconds: 15, sharePct: 25 },
    { skill: "drink", count: 1, seconds: 6, sharePct: 10 },
  ]);
  expect(run.reasons).toHaveLength(2);
  expect(run.reasons).toContainEqual({ reason: "The box has already been carried", count: 1 });
  expect(run.reasons).toContainEqual({ reason: "gone", count: 1 });
  expect(run.repeatedFailures).toEqual([{ skill: "peek", args: { target: "box" }, count: 2 }]);
  expect(run.wakes).toMatchObject({ estimated: true, perHour: 60, byKind: { danger: 60 } });
});

test("the report counts wakes, goals, verified gains and repeated checks", () => {
  const [run] = JSON.parse(report(newFile, "--json"));
  expect(run).toMatchObject({
    minutes: 2, startedBy: { director: 1, worker: 2 }, checkTrips: { peek: 0, build: 2 },
    wakes: { estimated: false, perHour: 30, byKind: { need: 30 } }, errandsPerHour: 30,
    gains: { wood: 5, hide: 1 }, blocked: 2, failed: 0,
  });
  expect(run.goals).toEqual([
    { event: "set", goal: "bed", minute: 0 },
    { event: "stuck", goal: "bed", minute: 1 },
    { event: "met", goal: "bed", minute: 1.75 },
  ]);
  expect(run.reasons).toEqual([{ reason: "terrain", count: 2 }]);
  expect(run.repeatedFailures).toEqual([
    { skill: "build", args: { check: true, layout: { x: 2, z: 4 } }, count: 2 },
  ]);
});

test("two traces share rows and the old trace marks missing work and wake estimates", () => {
  const table = report(oldFile, newFile);
  expect(table).toMatch(/old\.jsonl[^\n]*new\.jsonl/);
  expect(table).toMatch(/(?:minute|length)[^\n]*\b1(?:\.0+)?\b[^\n]*\b2(?:\.0+)?\b/i);
  expect(table).toMatch(/Wake source[^\n]*report estimate[^\n]*wake records/);
  expect(table).toMatch(/Goal events[^\S\n]+—[^\S\n]+3\b/);
  expect(table).toMatch(/Verified gains[^\S\n]+—[^\n]*wood 5/);
});
