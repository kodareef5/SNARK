// What a worker of the pool (pool.ts) does with each job: a batch of rollouts or an evaluation of the learner's tasks
// (rollout.ts). A job returns only its results.

import "./native-env.ts";
import "./city-env.ts";
import { evaluate, rollout, type EvalDone, type EvalJob, type RolloutDone, type RolloutJob } from "./rollout.ts";

export type Job = RolloutJob | EvalJob;

export type Done = RolloutDone | EvalDone | { kind: "error"; error: string; rss: number };

export function work(job: Job): Done {
  try {
    return job.kind === "rollout" ? rollout(job) : evaluate(job);
  } catch (err) {
    return { kind: "error", error: err instanceof Error ? (err.stack ?? err.message) : String(err), rss: process.memoryUsage().rss };
  }
}
