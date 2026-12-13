// The debug bar's pictures. A regular picture is taken every `every` ms and the last `most` of them are kept, so they
// cover a whole capture. A lag event can ask for an extra picture between two regular ones, at least `gap` ms after the
// last picture; only the last `asked` extras are kept, so extras never push a regular picture out. The port takes and
// frees pictures (port.ts); a test hands the ring a fake.
//
// A picture is not free. To read the frame back the browser waits for the GPU to finish it, and on a GPU that is the
// limit that makes one frame late: 8 of 8 tries, by every way Chrome has (planning/workstreams/frame.md, frame-9). So
// while the page misses its frames a regular picture is taken every `everyBusy` ms, not every `every`, and an extra one
// `gapBusy` ms after the last, not `gap`: such a page has a lag event most seconds, and a picture for each made a late
// frame a second.

import type { DebugPort, Picture } from "./port.ts";

/** A missing bitmap API can fail before the browser returns a promise. */
export function takePicture(port: Pick<DebugPort, "shot">, wide: number, quality: number): ReturnType<DebugPort["shot"]> {
  try {
    return port.shot(wide, quality);
  } catch (err) {
    return { ms: 0, picture: Promise.reject(err) };
  }
}

export interface ShotLimits {
  /** Ms between regular pictures, the least ms between an extra picture and the picture before it, and regular pictures kept. */
  readonly every: number;
  /** While the page misses its frames: ms between regular pictures, and the least ms between an extra picture and the picture before it. */
  readonly everyBusy: number;
  readonly gapBusy: number;
  readonly gap: number;
  readonly most: number;
  /** Extra pictures kept. */
  readonly asked: number;
  /** The most pixels across a picture has, and its JPEG quality. */
  readonly wide: number;
  readonly quality: number;
}

/** 90 regular pictures, one every 2 s, cover 180 s. With 9 extras and the save's full picture a report holds 100 (SHOTS_MOST). */
export const SHOT_LIMITS: ShotLimits = { every: 2000, everyBusy: 10000, gap: 1000, gapBusy: 5000, most: 90, asked: 9, wide: 640, quality: 0.8 };

/** Where the picture was taken from, as a capture keeps it beside the picture (shared/report.ts ReportShot). */
export interface ShotPose {
  place: [number, number, number];
  camera: [number, number, number];
  yaw: number;
  pitch: number;
  hour: number;
  frameMs: number;
  draws: number;
  triangles: number;
}

export interface Shot {
  /** When it was taken on the page's clock, in ms, and the number of the frame it shows. */
  at: number;
  frame: number;
  /** What asked for it, or "" for the regular one. */
  why: string;
  /** True for a picture taken between two regular ones because an event asked. */
  extra: boolean;
  picture: Picture;
  /** Where it was taken from, where the bar said. */
  pose: ShotPose | null;
}

export class ShotRing {
  readonly limits: ShotLimits;
  /** Takes none while set, so a measurement is not disturbed. */
  paused = false;
  /** Pictures on their way, pictures that failed, and the bytes of those kept. */
  making = 0;
  failed = 0;
  bytes = 0;
  private readonly port: Pick<DebugPort, "shot" | "drop">;
  private readonly kept: Shot[] = [];
  /** When the last picture was taken, and what asked for the next, "" for nothing. */
  private last = -Infinity;
  private asked = "";
  /** When the last regular picture was taken, and how many extras are kept. */
  private regular = -Infinity;
  private extras = 0;
  /** Raised by `clear`: a picture that comes after it is freed, not kept. */
  private round = 0;

  constructor(port: Pick<DebugPort, "shot" | "drop">, limits: ShotLimits = SHOT_LIMITS) {
    this.port = port;
    this.limits = limits;
  }

  /** The pictures kept, oldest first. */
  get shots(): readonly Shot[] {
    return this.kept;
  }

  /** Asks for a picture: the next regular one if it is due first, else an extra once `gap` ms have passed. The first reason stands. */
  ask(why: string): void {
    if (!this.paused && this.asked === "") this.asked = why || "asked";
  }

  /** Whether a picture is due at `now`, on the page's clock in ms. `busy` says the page is missing its frames. */
  due(now: number, busy = false): boolean {
    if (this.paused) return false;
    const l = this.limits;
    return now - this.regular >= (busy ? l.everyBusy : l.every) || (this.asked !== "" && now - this.last >= (busy ? l.gapBusy : l.gap));
  }

  /**
   * Takes a picture of frame `frame` at `now`, seen from `pose`: call it straight after the draw. Returns the ms it took on
   * this thread.
   */
  take(now: number, frame: number, pose: ShotPose | null = null): number {
    const why = this.asked, round = this.round, extra = now - this.regular < this.limits.every;
    this.asked = "";
    this.last = now;
    if (!extra) this.regular = now;
    const { ms, picture } = takePicture(this.port, this.limits.wide, this.limits.quality);
    this.making++;
    void picture.then(
      (p) => {
        this.making--;
        if (round === this.round) this.keep({ at: now, frame, why, extra, picture: p, pose });
        else this.port.drop(p);
      },
      () => {
        this.making--;
        this.failed++;
      },
    );
    return ms;
  }

  /** The picture taken nearest `at`, or null where none is kept. */
  nearest(at: number): Shot | null {
    const k = this.kept;
    if (k.length === 0) return null;
    let lo = 0, hi = k.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (k[mid]!.at < at) lo = mid + 1;
      else hi = mid;
    }
    return lo > 0 && at - k[lo - 1]!.at <= k[lo]!.at - at ? k[lo - 1]! : k[lo]!;
  }

  /** Frees every picture kept, and any still on its way when it comes. */
  clear(): void {
    for (const s of this.kept) this.port.drop(s.picture);
    this.kept.length = 0;
    this.bytes = 0;
    this.asked = "";
    this.last = this.regular = -Infinity;
    this.extras = 0;
    this.round++;
  }

  /** Keeps a picture in time order, then frees the oldest regular picture past `most` and the oldest extra past `asked`. */
  private keep(shot: Shot): void {
    const k = this.kept;
    let i = k.length;
    while (i > 0 && k[i - 1]!.at > shot.at) i--;
    k.splice(i, 0, shot);
    this.bytes += shot.picture.bytes;
    if (shot.extra) this.extras++;
    while (this.extras > this.limits.asked) this.free(true);
    while (k.length - this.extras > this.limits.most) this.free(false);
  }

  /** Frees the oldest extra picture, or the oldest regular one. */
  private free(extra: boolean): void {
    const k = this.kept, i = k.findIndex((s) => s.extra === extra);
    if (i < 0) return;
    const old = k.splice(i, 1)[0]!;
    if (extra) this.extras--;
    this.bytes -= old.picture.bytes;
    this.port.drop(old.picture);
  }
}
