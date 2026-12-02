// Worker processes for the learner's jobs (jobs.ts), each kept alive and running one job at a time; a job's answer is all
// that comes back, never a message a step. As tools/decide/generate.ts's Workers, which this follows.

import { work, type Done, type Job } from "./jobs.ts";

export const MOST_WORKERS = 16;

interface Slot {
  proc: ReturnType<typeof Bun.spawn>;
}

export class Workers {
  readonly size: number;
  private readonly waiting = new Map<Slot, (d: Done) => void>();

  /** A worker holding more than this many bytes after a job is replaced. */
  readonly retire: number;

  constructor(size: number, retire = Infinity) {
    this.size = Math.max(1, Math.min(MOST_WORKERS, size));
    this.retire = retire;
  }

  private spawn(): Slot {
    const slot: Slot = { proc: null as unknown as Slot["proc"] };
    slot.proc = Bun.spawn([process.execPath, import.meta.path, "--worker"], {
      stdio: ["ignore", "ignore", "inherit"],
      ipc: (message) => {
        const done = this.waiting.get(slot);
        this.waiting.delete(slot);
        done?.(message as Done);
      },
      onExit: (_p, code) => {
        const done = this.waiting.get(slot);
        this.waiting.delete(slot);
        done?.({ kind: "error", error: `a worker stopped with code ${code}`, rss: 0 });
      },
    });
    return slot;
  }

  private ask(slot: Slot, job: Job): Promise<Done> {
    return new Promise((resolve) => {
      this.waiting.set(slot, resolve);
      slot.proc.send(job);
    });
  }

  /** Every job's answer in their order; `each` hears of each as it comes. */
  async run(jobs: readonly Job[], each?: (i: number, d: Done) => void): Promise<Done[]> {
    const out: Done[] = new Array(jobs.length);
    let next = 0;
    const lane = async (): Promise<void> => {
      let slot = this.spawn();
      while (next < jobs.length) {
        const i = next++;
        let d = await this.ask(slot, jobs[i]!);
        // A worker that died is replaced and its job tried once more.
        if (d.kind === "error" && d.rss === 0) {
          slot = this.spawn();
          d = await this.ask(slot, jobs[i]!);
        }
        out[i] = d;
        each?.(i, d);
        if (d.rss > this.retire) {
          slot.proc.kill();
          slot = this.spawn();
        }
      }
      slot.proc.kill();
    };
    await Promise.all(Array.from({ length: Math.min(this.size, jobs.length) }, lane));
    return out;
  }
}

/**
 * Workers kept from one call to the next, each always given the same share of the work: a rollout worker keeps its
 * environments between batches (rollout.ts), so worker `i` must get job `i` every time.
 */
export class Kept {
  readonly size: number;
  private readonly slots: Slot[] = [];
  private readonly waiting = new Map<Slot, (d: Done) => void>();

  constructor(size: number) {
    this.size = Math.max(1, Math.min(MOST_WORKERS, size));
    for (let i = 0; i < this.size; i++) {
      const slot: Slot = { proc: null as unknown as Slot["proc"] };
      slot.proc = Bun.spawn([process.execPath, import.meta.path, "--worker"], {
        stdio: ["ignore", "ignore", "inherit"],
        ipc: (message) => {
          const done = this.waiting.get(slot);
          this.waiting.delete(slot);
          done?.(message as Done);
        },
        onExit: (_p, code) => {
          const done = this.waiting.get(slot);
          this.waiting.delete(slot);
          done?.({ kind: "error", error: `a kept worker stopped with code ${code}`, rss: 0 });
        },
      });
      this.slots.push(slot);
    }
  }

  /** Job `i` to worker `i` for each job given (no more than there are workers), every answer in order. */
  each(jobs: readonly Job[]): Promise<Done[]> {
    if (jobs.length > this.size) throw new Error(`${jobs.length} jobs for ${this.size} kept workers`);
    return Promise.all(jobs.map((job, i) => new Promise<Done>((resolve) => {
      const slot = this.slots[i]!;
      this.waiting.set(slot, resolve);
      slot.proc.send(job);
    })));
  }

  close(): void {
    for (const s of this.slots) s.proc.kill();
  }
}

if (import.meta.main && process.argv.includes("--worker")) process.on("message", (job: Job) => process.send!(work(job)));
