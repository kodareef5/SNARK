// The rollout side of training, as a process the learner (py/ppo.py, py/es.py) starts and talks to: a line of JSON in
// on stdin a command, a line out on stdout its answer, after "@serve ". Its workers (pool.ts Kept) are made once and
// keep their environments, so episodes run on from one batch to the next.
//
//   bun tools/learn/serve.ts --workers 16
//   {"cmd": "spec", "task": "toy:lqr", "config": {}}: the task's sizes and network layout (env.ts Spec)
//   {"cmd": "rollout", "task": "toy:lqr", "config": {}, "envs": 64, "steps": 64, "seed": 1, "net": "<file>", "logstd": [..], "dir": "<folder>"}
//   {"cmd": "eval", "task": "toy:lqr", "config": {}, "seeds": [1, 2], "net": "<file>" | "best" | "random", "params": {"file": "<file>", "members": 32}}

import { createInterface } from "node:readline";
import type { Episode } from "./env.ts";
import { Kept } from "./pool.ts";
import "./native-env.ts";
import "./city-env.ts";
import { TASKS, type EvalDone, type RolloutDone } from "./rollout.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const MARK = "@serve ";
const pool = new Kept(Number(arg("--workers") ?? 16));
const say = (o: object): void => void process.stdout.write(`${MARK}${JSON.stringify(o)}\n`);

type Command = Record<string, unknown> & { cmd: string };

async function rolloutAll(c: Command): Promise<object> {
  const t0 = performance.now();
  const jobs = Array.from({ length: pool.size }, (_, w) => ({
    kind: "rollout" as const, task: c.task as string, config: (c.config ?? {}) as Record<string, unknown>, worker: w, envs: c.envs as number,
    steps: c.steps as number, seed: c.seed as number, net: c.net as string, logstd: c.logstd as number[], out: `${c.dir as string}/batch-${w}.bin`,
  }));
  const done = await pool.each(jobs);
  const episodes: Episode[] = [], ms = { act: 0, env: 0, write: 0 };
  let decisions = 0, rss = 0;
  for (const d of done) {
    if (d.kind !== "rollout") throw new Error(d.kind === "error" ? d.error : `a ${d.kind} answer to a rollout`);
    const r = d as RolloutDone;
    episodes.push(...r.episodes);
    ms.act += r.ms.act;
    ms.env += r.ms.env;
    ms.write += r.ms.write;
    decisions += r.decisions;
    rss = Math.max(rss, r.rss);
  }
  return { files: jobs.map((j) => j.out), episodes, ms, decisions, wall: performance.now() - t0, rss };
}

async function evalAll(c: Command): Promise<object> {
  const t0 = performance.now(), seeds = c.seeds as number[], params = c.params as { file: string; members: number } | undefined;
  const n = pool.size, jobs = [];
  if (params) {
    // Members across the workers, every seed for each.
    for (let w = 0; w < n; w++) {
      const from = Math.floor((w * params.members) / n), to = Math.floor(((w + 1) * params.members) / n);
      if (to > from) jobs.push({ kind: "eval" as const, task: c.task as string, config: (c.config ?? {}) as Record<string, unknown>, seeds, net: c.net as string, params: { ...params, from, to } });
    }
  } else {
    // Seeds across the workers.
    for (let w = 0; w < n; w++) {
      const mine = seeds.filter((_, i) => i % n === w);
      if (mine.length) jobs.push({ kind: "eval" as const, task: c.task as string, config: (c.config ?? {}) as Record<string, unknown>, seeds: mine, net: c.net as string });
    }
  }
  const done = await pool.each(jobs);
  const returns: number[][] = [], episodes: Episode[] = [];
  let decisions = 0;
  if (!params) returns.push(new Array(seeds.length));
  done.forEach((d, w) => {
    if (d.kind !== "eval") throw new Error(d.kind === "error" ? d.error : `a ${d.kind} answer to an eval`);
    const r = d as EvalDone;
    decisions += r.decisions;
    if (params) returns.push(...r.returns);
    else {
      const mine = seeds.map((_, i) => i).filter((i) => i % n === w);
      mine.forEach((i, k) => (returns[0]![i] = r.returns[0]![k]!));
      episodes.push(...r.episodes);
    }
  });
  return { returns, episodes, decisions, wall: performance.now() - t0 };
}

const lines = createInterface({ input: process.stdin });
say({ ready: true, workers: pool.size });
for await (const line of lines) {
  if (!line.trim()) continue;
  const c = JSON.parse(line) as Command;
  try {
    if (c.cmd === "quit") break;
    if (c.cmd === "spec") say(TASKS[c.task as string]!((c.config ?? {}) as Record<string, unknown>).spec);
    else if (c.cmd === "rollout") say(await rolloutAll(c));
    else if (c.cmd === "eval") say(await evalAll(c));
    else say({ error: `no command ${c.cmd}` });
  } catch (err) {
    say({ error: err instanceof Error ? (err.stack ?? err.message) : String(err) });
  }
}
pool.close();
process.exit(0);
