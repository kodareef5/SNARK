// Two idle workers can take the next pictures in order of urgency. Until a picture is wanted there are none.
import { splitPicture } from "../../../shared/pack/picture.ts";
import { LAST_STEP, stepSize } from "../../../shared/pack/texture.ts";

export interface PictureWork {
  side: number;
  normal: boolean;
  image: Uint8Array<ArrayBuffer>;
  alpha?: Uint8Array<ArrayBuffer>;
}
export type PictureReply = { blocks: Uint8Array<ArrayBuffer> } | { error: string };

interface PictureThread {
  postMessage(work: PictureWork, transfer: ArrayBuffer[]): void;
  addEventListener(type: "message", listener: (event: { data: PictureReply }) => void): void;
  addEventListener(type: "error" | "messageerror", listener: () => void): void;
  terminate(): void;
}
interface Stop {
  readonly aborted: boolean;
  addEventListener(type: "abort", listener: () => void): void;
  removeEventListener(type: "abort", listener: () => void): void;
}
interface Job {
  side: number;
  normal: boolean;
  priority: number;
  pixels: number;
  image: Uint8Array;
  alpha?: Uint8Array;
  resolve(blocks: Uint8Array<ArrayBuffer>): void;
  reject(error: Error): void;
  release(): void;
}
interface Lane {
  thread: PictureThread;
  job: Job | null;
}

const PIXELS = 8 * 1024 * 1024;

export class PictureQueue {
  private readonly waiting: Job[] = [];
  private readonly lanes: Lane[] = [];
  private readonly start: () => PictureThread;
  private pixels = 0;

  constructor(start: () => PictureThread) { this.start = start; }

  async decode(stored: Uint8Array, side: number, normal: boolean, priority: number, signal: Stop): Promise<Uint8Array<ArrayBuffer>> {
    if (signal.aborted) throw new Error("Picture cancelled");
    if (!Number.isInteger(side) || side < 4 || side > stepSize(LAST_STEP) || (side & (side - 1)) !== 0) throw new Error("Invalid picture side");
    const { image, alpha } = splitPicture(stored);
    if (normal && alpha) throw new Error("A normal picture has two grey planes in its primary image");
    return new Promise((resolve, reject) => {
      const cancel = () => {
        const lane = this.lanes.find(l => l.job === job);
        if (lane) this.removeLane(lane);
        else {
          const at = this.waiting.indexOf(job);
          if (at < 0) return;
          this.waiting.splice(at, 1);
        }
        job.release();
        reject(new Error("Picture cancelled"));
        this.dispatch();
      };
      const job: Job = { side, normal, priority, image, alpha, pixels: side * side * (normal || alpha ? 2 : 1),
        resolve, reject, release: () => signal.removeEventListener("abort", cancel) };
      signal.addEventListener("abort", cancel);
      const before = this.waiting.findIndex(other => other.priority < priority);
      this.waiting.splice(before < 0 ? this.waiting.length : before, 0, job);
      this.dispatch();
    });
  }

  private openLane(): Lane {
    const thread = this.start(), lane: Lane = { thread, job: null };
    const failed = () => {
      if (!this.lanes.includes(lane)) return;
      const job = lane.job;
      this.removeLane(lane);
      if (job) { job.release(); job.reject(new Error("Picture worker failed")); }
      this.dispatch();
    };
    thread.addEventListener("error", failed);
    thread.addEventListener("messageerror", failed);
    thread.addEventListener("message", ({ data }) => {
      const job = lane.job;
      if (!job) return;
      lane.job = null;
      this.pixels -= job.pixels;
      job.release();
      if ("error" in data) job.reject(new Error(data.error));
      else if (data.blocks?.byteLength === job.side * job.side) job.resolve(data.blocks);
      else job.reject(new Error("Picture worker returned the wrong block count"));
      this.dispatch();
    });
    this.lanes.push(lane);
    return lane;
  }

  private removeLane(lane: Lane): void {
    if (lane.job) this.pixels -= lane.job.pixels;
    lane.job = null;
    this.lanes.splice(this.lanes.indexOf(lane), 1);
    lane.thread.terminate();
  }

  private dispatch(): void {
    while (this.waiting.length) {
      const job = this.waiting[0]!;
      // A picture larger than the budget may run alone.
      if (this.pixels && this.pixels + job.pixels > PIXELS) return;
      let lane = this.lanes.find(l => !l.job);
      if (!lane && this.lanes.length >= 2) return;
      this.waiting.shift();
      try {
        lane ??= this.openLane();
        lane.job = job;
        this.pixels += job.pixels;
        // A range can share its buffer with cached bytes and with the next part.
        const image = new Uint8Array(job.image), alpha = job.alpha && new Uint8Array(job.alpha);
        lane.thread.postMessage({ side: job.side, normal: job.normal, image, alpha }, alpha ? [image.buffer, alpha.buffer] : [image.buffer]);
      } catch (e) {
        if (lane) this.removeLane(lane);
        job.release();
        job.reject(e instanceof Error ? e : new Error(String(e)));
      }
    }
  }
}
