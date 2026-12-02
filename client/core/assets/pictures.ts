// Two idle workers can take the next pictures in order of urgency. Until a picture is wanted there are none.
import { splitPicture } from "../../../shared/pack/picture.ts";
import { LAST_STEP, stepSize } from "../../../shared/pack/texture.ts";

export interface PictureWork {
  side: number;
  normal: boolean;
  image: Uint8Array<ArrayBuffer>;
  alpha?: Uint8Array<ArrayBuffer>;
  retry?: boolean;
}
export type PictureReply = { blocks: Uint8Array<ArrayBuffer> } | { error: string; unsupported?: boolean };

export class PictureError extends Error {
  readonly kind: "part" | "codec";
  constructor(kind: "part" | "codec", message: string) { super(message); this.kind = kind; }
}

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
  retry: boolean;
  cancelled: boolean;
  image: Uint8Array;
  alpha?: Uint8Array;
  resolve(blocks: Uint8Array<ArrayBuffer>): void;
  reject(error: Error): void;
  release(): void;
}
interface Lane {
  thread: PictureThread;
  job: Job | null;
  clear?: () => void;
}

const PIXELS = 8 * 1024 * 1024;

export class PictureQueue {
  private readonly waiting: Job[] = [];
  private readonly lanes: Lane[] = [];
  private readonly start: () => PictureThread;
  private readonly deadline?: (expire: () => void) => () => void;
  private pixels = 0;

  constructor(start: () => PictureThread, deadline?: (expire: () => void) => () => void) {
    this.start = start;
    this.deadline = deadline;
  }

  async decode(stored: Uint8Array, side: number, normal: boolean, priority: number, signal: Stop): Promise<Uint8Array<ArrayBuffer>> {
    if (signal.aborted) throw new Error("Picture cancelled");
    if (!Number.isInteger(side) || side < 4 || side > stepSize(LAST_STEP) || (side & (side - 1)) !== 0) throw new PictureError("part", "Invalid picture side");
    let parts: ReturnType<typeof splitPicture>;
    try { parts = splitPicture(stored); } catch (e) { throw new PictureError("part", String(e)); }
    const { image, alpha } = parts;
    if (normal && alpha) throw new PictureError("part", "A normal picture has two grey planes in its primary image");
    return new Promise((resolve, reject) => {
      const cancel = () => {
        job.cancelled = true;
        const at = this.waiting.indexOf(job);
        if (at >= 0) this.waiting.splice(at, 1);
        // An in-flight decode keeps its lane and memory reservation until its reply.
        job.release();
        reject(new Error("Picture cancelled"));
        this.dispatch();
      };
      const job: Job = { side, normal, priority, image, alpha, retry: false, cancelled: false, pixels: side * side * (normal || alpha ? 2 : 1),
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
      if (this.lanes.includes(lane)) this.failed(lane, lane.job, new Error("Picture worker failed"));
    };
    thread.addEventListener("error", failed);
    thread.addEventListener("messageerror", failed);
    thread.addEventListener("message", ({ data }) => {
      const job = lane.job;
      if (!job) return;
      if (!job.cancelled && "error" in data) {
        this.failed(lane, job, new PictureError(job.retry && data.unsupported ? "codec" : "part", data.error));
        return;
      }
      if (!job.cancelled && (!("blocks" in data) || data.blocks.byteLength !== job.side * job.side)) {
        this.failed(lane, job, new Error("Picture worker returned the wrong block count"));
        return;
      }
      lane.clear?.();
      lane.job = null;
      this.pixels -= job.pixels;
      job.release();
      if (!job.cancelled && "blocks" in data) job.resolve(data.blocks);
      this.dispatch();
    });
    this.lanes.push(lane);
    return lane;
  }

  private failed(lane: Lane | undefined, job: Job | null, error: Error): void {
    if (lane) {
      lane.clear?.();
      if (lane.job) this.pixels -= lane.job.pixels;
      lane.job = null;
      this.lanes.splice(this.lanes.indexOf(lane), 1);
      lane.thread.terminate();
    }
    if (job && !job.cancelled) {
      if (!job.retry) {
        job.retry = true;
        this.run(job);
      } else {
        job.release();
        job.reject(error);
      }
    }
    this.dispatch();
  }

  private run(job: Job, lane?: Lane): void {
    try {
      lane ??= this.openLane();
      lane.job = job;
      this.pixels += job.pixels;
      // A range can share its buffer with cached bytes and with the next part.
      const image = new Uint8Array(job.image), alpha = job.alpha && new Uint8Array(job.alpha);
      const active = lane;
      lane.clear = this.deadline?.(() => this.failed(active, job, new Error("Picture worker timed out")));
      lane.thread.postMessage({ side: job.side, normal: job.normal, image, alpha, retry: job.retry }, alpha ? [image.buffer, alpha.buffer] : [image.buffer]);
    } catch (e) {
      this.failed(lane, job, e instanceof Error ? e : new Error(String(e)));
    }
  }

  private dispatch(): void {
    while (this.waiting.length) {
      const job = this.waiting[0]!;
      // A picture larger than the budget may run alone.
      if (this.pixels && this.pixels + job.pixels > PIXELS) return;
      const lane = this.lanes.find(l => !l.job);
      if (!lane && this.lanes.length >= 2) return;
      this.waiting.shift();
      this.run(job, lane);
    }
  }
}
